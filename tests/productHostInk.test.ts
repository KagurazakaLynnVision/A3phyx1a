import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const indexCss = readFileSync(resolve(root, 'src/index.css'), 'utf8');
const appTsx = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
const visualCfg = readFileSync(resolve(root, 'tests/visual-cfg.mjs'), 'utf8');

type Rgb = [number, number, number];
interface Rgba { rgb: Rgb; alpha: number; }

function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function blendOver(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  return [
    bg[0] * (1 - alpha) + fg[0] * alpha,
    bg[1] * (1 - alpha) + fg[1] * alpha,
    bg[2] * (1 - alpha) + fg[2] * alpha,
  ];
}

function relLum([r, g, b]: Rgb): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relLum(a);
  const lb = relLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function parseColor(block: string, token: string): Rgba {
  const m = block.match(new RegExp(`${token}:\\s*([^;]+);`));
  assert.ok(m, `Missing token ${token}`);
  const val = m[1].trim();
  if (val.startsWith('#')) return { rgb: hexToRgb(val), alpha: 1 };
  const rgbm = val.match(/^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([\d.]+)\s*\)$/);
  assert.ok(rgbm, `Unsupported color format for ${token}: ${val}`);
  return { rgb: [Number(rgbm[1]), Number(rgbm[2]), Number(rgbm[3])], alpha: Number(rgbm[4]) };
}

test('App.tsx scopes data-host-glass strictly to acknowledged Windows host glass without forcing .dark', () => {
  assert.match(appTsx, /const hostGlassActive = \(productHost \|\| productionHost\) && useRoundedFrame;/);
  assert.match(appTsx, /if \(hostGlassActive\) root\.dataset\.hostGlass = 'on';\s*\n\s*else delete root\.dataset\.hostGlass;/);
  assert.match(appTsx, /return \(\) => \{\s*\n\s*root\.classList\.remove\('tauri-frameless'\);\s*\n\s*delete root\.dataset\.hostGlass;/);
  assert.doesNotMatch(appTsx, /root\.classList\.toggle\('dark'/);
});

test('product-host glass ink tokens are media-guarded, neutral, translucent, and readable on foliage + split backdrops', (t) => {
  const mediaHeader = '@media (prefers-reduced-transparency: no-preference) and (prefers-contrast: no-preference) and (forced-colors: none)';
  assert.ok(indexCss.includes(mediaHeader), 'Expected accessibility media guard around host-glass ink block');

  const blockMarker = 'html.tauri-frameless[data-host-glass="on"]:not(.game-mode, [data-glass-mode="off"]) {';
  const start = indexCss.indexOf(blockMarker);
  assert.ok(start > -1, 'Missing product-host glass token block');
  const block = indexCss.slice(start + blockMarker.length, indexCss.indexOf('}', start));

  const side = parseColor(block, '--shell-side');
  const main = parseColor(block, '--shell-main');
  const ink = parseColor(block, '--shell-ink').rgb;
  const sub = parseColor(block, '--shell-sub').rgb;
  const muted = parseColor(block, '--text-muted').rgb;
  const accent = parseColor(block, '--accent').rgb;
  const accentFg = parseColor(block, '--accent-fg').rgb;
  const plate = parseColor(block, '--read-plate');
  const popover = parseColor(block, '--popover-fill');
  const success = parseColor(block, '--success').rgb;
  const warning = parseColor(block, '--warning').rgb;
  const danger = parseColor(block, '--danger').rgb;
  const inkEdge = parseColor(block, '--ink-edge');

  // Balanced smoked translucency (never thick opaque slab, preserves 2-zone depth)
  assert.ok(side.alpha >= 0.24 && side.alpha <= 0.38, `side alpha ${side.alpha}`);
  assert.ok(main.alpha >= 0.34 && main.alpha <= 0.46, `main alpha ${main.alpha}`);
  assert.ok(main.alpha > side.alpha, 'main film must be slightly deeper than sidebar');

  // Dark subtle micro-shadow edge (never white glowing halo)
  assert.deepEqual(inkEdge.rgb, [0, 0, 0]);
  assert.ok(inkEdge.alpha <= 0.55, `ink-edge alpha ${inkEdge.alpha} must stay restrained`);

  // Primary action button stays high-contrast neutral (non-blue)
  assert.ok(contrastRatio(accentFg, accent) >= 12, 'Primary button contrast >= 12:1');
  assert.ok(Math.abs(accent[2] - accent[0]) <= 12, 'Primary accent must stay neutral, not blue');

  // Foliage & mixed dark/bright split contrast matrix
  const sunlitFoliage = hexToRgb('#5c7045');
  const deepFoliage = hexToRgb('#11251a');
  const splitDark = hexToRgb('#24262b');
  const splitMid = hexToRgb('#afb6cb');
  const splitBright = hexToRgb('#ebeef6');
  const pureWhite = hexToRgb('#ffffff');

  const sideSunlit = blendOver(side.rgb, side.alpha, sunlitFoliage);
  const mainSunlit = blendOver(main.rgb, main.alpha, sunlitFoliage);
  const sideDeep = blendOver(side.rgb, side.alpha, deepFoliage);
  const sideSplitDark = blendOver(side.rgb, side.alpha, splitDark);
  const mainSplitMid = blendOver(main.rgb, main.alpha, splitMid);
  const mainSplitBright = blendOver(main.rgb, main.alpha, splitBright);

  assert.ok(contrastRatio(ink, sideSunlit) >= 7.0);
  assert.ok(contrastRatio(sub, sideSunlit) >= 6.0);
  assert.ok(contrastRatio(ink, mainSunlit) >= 8.0);
  assert.ok(contrastRatio(muted, mainSunlit) >= 6.5);
  assert.ok(contrastRatio(ink, sideDeep) >= 12.0);
  assert.ok(contrastRatio(ink, sideSplitDark) >= 11.0);
  assert.ok(contrastRatio(ink, mainSplitMid) >= 4.5);
  assert.ok(contrastRatio(ink, mainSplitBright) >= 3.0);

  // Localized read-plate & popovers hold AA even over pure white
  const platedWhite = blendOver(plate.rgb, plate.alpha, blendOver(main.rgb, main.alpha, pureWhite));
  const popoverWhite = blendOver(popover.rgb, popover.alpha, pureWhite);
  for (const tone of [ink, sub, success, warning, danger]) {
    assert.ok(contrastRatio(tone, platedWhite) >= 4.5);
    assert.ok(contrastRatio(tone, popoverWhite) >= 4.5);
  }

  t.diagnostic(
    `host-glass film=${side.alpha}/${main.alpha} | sunlit=${contrastRatio(ink, mainSunlit).toFixed(2)} | splitMid=${contrastRatio(ink, mainSplitMid).toFixed(2)} | splitBright=${contrastRatio(ink, mainSplitBright).toFixed(2)} | platedWhite=${contrastRatio(ink, platedWhite).toFixed(2)}`
  );
});

test('visual-cfg.mjs covers foliage, split, preset-0/game-mode restoration, and forced-colors', () => {
  assert.match(visualCfg, /sampleVisualColors/);
  assert.match(visualCfg, /name:'实底',exact:true/);
  assert.match(visualCfg, /forced-colors|forcedColors/);
  assert.match(visualCfg, /must not have white halo text-shadow/);
  assert.match(visualCfg, /restores light theme/);
  assert.match(visualCfg, /restores dark theme/);
});
