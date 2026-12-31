import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import {
  CHART_ACCENT_KEYS,
  GRAPHIC_CONTRAST_MIN,
  TEXT_CONTRAST_MIN,
  compositeOver,
  contrastRatio,
  ensureContrastColor,
  hexToRgb,
  parseCssColor,
  resolveWeaponChartPalette,
  type ChartAccentKey,
  type ChartThemeMode,
  type Rgb,
} from '../src/components/weaponRankChartContrast.ts';
import type { WeaponTtkData } from '../src/lib/weaponStats.ts';

const root = resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

const indexCss = read('src/index.css');
const chartCss = read('src/components/WeaponRankBarChart.css');
const chartTsx = read('src/components/WeaponRankBarChart.tsx');
const realTtkData = JSON.parse(read('presets/weapon_ttk.json')) as WeaponTtkData;

function getBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`));
  return m ? m[1] : '';
}

function getToken(blocks: string[], token: string): string {
  for (const b of blocks) {
    const m = b.match(new RegExp(`${token}:\\s*([^;]+);`));
    if (m) return m[1].trim();
  }
  throw new Error(`Missing CSS token: ${token}`);
}

test('1. 七种强调色 × 亮暗主题 × 标准/亮暗灰桌面模拟背景：条形对轨道 ≥ 3:1，所有排行文本 ≥ 4.5:1', (t) => {
  const lightBase = getBlock(indexCss, ':root');
  const darkBase = getBlock(indexCss, '.dark');
  const lightGlass = getBlock(indexCss, 'html.tauri-frameless');
  const darkGlass = getBlock(indexCss, 'html.tauri-frameless.dark');

  const chartLightBase = getBlock(chartCss, '.weapon-rank-chart');
  const chartDarkBase = getBlock(chartCss, '.dark .weapon-rank-chart');
  const chartLightGlass = getBlock(chartCss, 'html.tauri-frameless .weapon-rank-chart');
  const chartDarkGlass = getBlock(chartCss, 'html.tauri-frameless.dark .weapon-rank-chart');

  const backdrops = [
    { name: 'web', desk: null },
    { name: 'frameless-light-desk', desk: hexToRgb('#ffffff') },
    { name: 'frameless-dark-desk', desk: hexToRgb('#000000') },
    { name: 'frameless-mid-desk', desk: hexToRgb('#808080') },
  ] as const;

  let minTopBar = Infinity;
  let minRegBar = Infinity;
  let minText = Infinity;
  let checked = 0;

  for (const theme of ['light', 'dark'] as const satisfies readonly ChartThemeMode[]) {
    const idxBase = theme === 'dark' ? darkBase : lightBase;
    const idxGlass = theme === 'dark' ? darkGlass : lightGlass;
    const cBase = theme === 'dark' ? [chartDarkBase, chartLightBase] : [chartLightBase];
    const cGlass = theme === 'dark' ? chartDarkGlass : chartLightGlass;

    for (const accent of CHART_ACCENT_KEYS) {
      const idxAcc = getBlock(
        indexCss,
        theme === 'dark'
          ? `.dark[data-accent="${accent}"]`
          : `:root:not(.dark)[data-accent="${accent}"]`,
      );
      const cAcc = getBlock(
        chartCss,
        theme === 'dark'
          ? `.dark[data-accent="${accent}"] .weapon-rank-chart`
          : `:root:not(.dark)[data-accent="${accent}"] .weapon-rank-chart`,
      );

      for (const backdrop of backdrops) {
        let surfaceBg: Rgb;
        if (backdrop.desk === null) {
          const canvas = parseCssColor(getToken([idxAcc, idxBase], '--bg-canvas'))!;
          const card = parseCssColor(getToken([idxAcc, idxBase], '--bg-card'))!;
          surfaceBg = compositeOver(card.rgb, card.alpha, canvas.rgb);
        } else {
          const shellMain = parseCssColor(getToken([idxGlass, idxBase], '--shell-main'))!;
          const localPlate = parseCssColor(getToken([cGlass], '--wrc-surface'))!;
          // Preserve translucent glass material in frameless mode (never solid opaque)
          assert.ok(localPlate.alpha < 0.9, `Expected translucent local plate for ${theme}`);
          const under = compositeOver(shellMain.rgb, shellMain.alpha, backdrop.desk);
          surfaceBg = compositeOver(localPlate.rgb, localPlate.alpha, under);
        }

        const tokenBlocks = [cAcc, ...cBase];
        const trackRaw = parseCssColor(getToken(tokenBlocks, '--wrc-track'))!;
        const trackBg = compositeOver(trackRaw.rgb, trackRaw.alpha, surfaceBg);

        const barTopRaw = parseCssColor(getToken(tokenBlocks, '--wrc-bar-top'))!;
        const barRegRaw = parseCssColor(getToken(tokenBlocks, '--wrc-bar-regular'))!;
        const barTopBg = compositeOver(barTopRaw.rgb, barTopRaw.alpha, trackBg);
        const barRegBg = compositeOver(barRegRaw.rgb, barRegRaw.alpha, trackBg);

        const rTopBar = contrastRatio(barTopBg, trackBg);
        const rRegBar = contrastRatio(barRegBg, trackBg);
        const label = `${theme}/${accent}/${backdrop.name}`;

        assert.ok(
          rTopBar >= GRAPHIC_CONTRAST_MIN,
          `Top bar contrast too low for ${label}: ${rTopBar.toFixed(2)}:1`,
        );
        assert.ok(
          rRegBar >= GRAPHIC_CONTRAST_MIN,
          `Regular bar contrast too low for ${label}: ${rRegBar.toFixed(2)}:1`,
        );
        minTopBar = Math.min(minTopBar, rTopBar);
        minRegBar = Math.min(minRegBar, rRegBar);

        const textCol = parseCssColor(getToken(tokenBlocks, '--wrc-text'))!.rgb;
        const mutedCol = parseCssColor(getToken(tokenBlocks, '--wrc-text-muted'))!.rgb;
        const rankTopCol = parseCssColor(getToken(tokenBlocks, '--wrc-rank-top'))!.rgb;
        const linkCol = parseCssColor(getToken(tokenBlocks, '--wrc-link'))!.rgb;

        const pillBgRaw = parseCssColor(getToken(tokenBlocks, '--wrc-pill-active-bg'))!;
        const pillBg = compositeOver(pillBgRaw.rgb, pillBgRaw.alpha, surfaceBg);
        const pillFg = parseCssColor(getToken(tokenBlocks, '--wrc-pill-active-fg'))!.rgb;

        const badgeBgRaw = parseCssColor(getToken(tokenBlocks, '--wrc-badge-bg'))!;
        const badgeBg = compositeOver(badgeBgRaw.rgb, badgeBgRaw.alpha, surfaceBg);
        const badgeFg = parseCssColor(getToken(tokenBlocks, '--wrc-badge-fg'))!.rgb;

        for (const [role, fg, bg] of [
          ['text', textCol, surfaceBg],
          ['muted', mutedCol, surfaceBg],
          ['rankTop', rankTopCol, surfaceBg],
          ['link', linkCol, surfaceBg],
          ['pillActive', pillFg, pillBg],
          ['badge', badgeFg, badgeBg],
        ] as const) {
          const ratio = contrastRatio(fg, bg);
          assert.ok(
            ratio >= TEXT_CONTRAST_MIN,
            `Text contrast (${role}) too low for ${label}: ${ratio.toFixed(2)}:1`,
          );
          minText = Math.min(minText, ratio);
        }
        checked += 1;
      }
    }
  }

  assert.equal(checked, 56);
  t.diagnostic(
    `56 combos verified: minTopBar=${minTopBar.toFixed(2)}:1, minRegBar=${minRegBar.toFixed(2)}:1, minText=${minText.toFixed(2)}:1`,
  );
});

test('2. 高对比度安全回退纯函数：复现 #283C52 对 #2E2E31 低对比度并自动回退达标', () => {
  const brokenBar = hexToRgb('#283c52');
  const darkTrack = hexToRgb('#2e2e31');
  const originalRatio = contrastRatio(brokenBar, darkTrack);
  assert.ok(originalRatio < 1.3, `Expected Astra P1 baseline ~1.20:1, got ${originalRatio.toFixed(2)}:1`);

  const fixedBarHex = ensureContrastColor('#283c52', darkTrack, GRAPHIC_CONTRAST_MIN, '#9494a0');
  const fixedBarRatio = contrastRatio(hexToRgb(fixedBarHex), darkTrack);
  assert.ok(fixedBarRatio >= GRAPHIC_CONTRAST_MIN, `Expected fallback >= 3.0:1, got ${fixedBarRatio.toFixed(2)}:1`);

  const fixedTextHex = ensureContrastColor('#283c52', darkTrack, TEXT_CONTRAST_MIN, '#f5f5f7');
  const fixedTextRatio = contrastRatio(hexToRgb(fixedTextHex), darkTrack);
  assert.ok(fixedTextRatio >= TEXT_CONTRAST_MIN, `Expected text fallback >= 4.5:1, got ${fixedTextRatio.toFixed(2)}:1`);

  // Verify resolveWeaponChartPalette across extreme surfaces
  for (const theme of ['light', 'dark'] as const) {
    const surface = theme === 'dark' ? hexToRgb('#1a1d23') : hexToRgb('#eceeef');
    const track = theme === 'dark' ? hexToRgb('#161a22') : hexToRgb('#e4e8f0');
    for (const accent of CHART_ACCENT_KEYS as readonly ChartAccentKey[]) {
      const palette = resolveWeaponChartPalette(theme, accent, surface, track);
      assert.ok(contrastRatio(hexToRgb(palette.barTop), track) >= GRAPHIC_CONTRAST_MIN);
      assert.ok(contrastRatio(hexToRgb(palette.barRegular), track) >= GRAPHIC_CONTRAST_MIN);
      assert.ok(contrastRatio(hexToRgb(palette.rankTop), surface) >= TEXT_CONTRAST_MIN);
      assert.ok(contrastRatio(hexToRgb(palette.text), surface) >= TEXT_CONTRAST_MIN);
      assert.ok(contrastRatio(hexToRgb(palette.textMuted), surface) >= TEXT_CONTRAST_MIN);
    }
  }
});

test('3. 真实 SSR 渲染 WeaponRankBarChart：保留排行/数值/导航、无数据态、键盘语义与 reduced-motion', async (t) => {
  const server = await createServer({
    root,
    configFile: false,
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
  });
  t.after(async () => {
    await server.close();
  });

  const { WeaponRankBarChart } = await server.ssrLoadModule('/src/components/WeaponRankBarChart.tsx');

  // Full dataset render
  const html = renderToStaticMarkup(
    createElement(WeaponRankBarChart, {
      ttkData: realTtkData,
      healthBaseline: 200,
      onChangeHealth: () => {},
      catFilter: '全部',
      renderWeaponIcon: (name: string) => createElement('span', { 'data-icon': name }),
      onSelectWeapon: () => {},
    }),
  );

  assert.match(html, /weapon-rank-chart/);
  assert.match(html, /gemini-surface/);
  assert.match(html, /aria-label="武器排行条形统计图"/);
  assert.match(html, /role="group" aria-label="护甲基准"/);
  assert.match(html, /role="group" aria-label="排行指标"/);
  assert.match(html, /aria-pressed="true"[^>]*>紫甲 200/);
  assert.match(html, /weapon-rank-chart-track/);
  assert.match(html, /weapon-rank-chart-fill[^>]*motion-reduce:transition-none/);
  assert.match(html, /data-top="true"/);
  assert.match(html, /data-top="false"/);
  assert.match(html, /DPS/);

  // Empty state render
  const emptyHtml = renderToStaticMarkup(
    createElement(WeaponRankBarChart, {
      ttkData: realTtkData,
      healthBaseline: 200,
      onChangeHealth: () => {},
      catFilter: '不存在的分类',
      renderWeaponIcon: () => null,
      onSelectWeapon: () => {},
    }),
  );
  assert.match(emptyHtml, /role="status"[^>]*>该分类暂无实测条目/);

  // Regression guards: no low-contrast --accent-soft bar fill or --accent rank text
  assert.doesNotMatch(chartTsx, /backgroundColor:\s*top\s*\?\s*'var\(--accent\)'\s*:\s*'var\(--accent-soft\)'/);
  assert.doesNotMatch(chartTsx, /color:\s*top\s*\?\s*'var\(--accent\)'/);
  assert.match(chartCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(chartCss, /html\.game-mode \.weapon-rank-chart-fill/);
  assert.match(chartCss, /:focus-visible/);
});
