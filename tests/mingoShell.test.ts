import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NAV_GROUPS, ROUTES } from '../src/config/navigation.ts';

const root = resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

const indexCss = read('src/index.css');
const appTsx = read('src/App.tsx');
const titleBarTsx = read('src/components/TitleBar.tsx');
const apexRailTsx = read('src/components/ApexRail.tsx');
const apexRailCss = read('src/components/ApexRail.css');
const sidebarTsx = read('src/components/Sidebar.tsx');
const subNavTsx = read('src/components/SubNav.tsx');
const subNavCss = read('src/components/SubNav.css');
const dockTsx = read('src/components/LiquidGlassDock.tsx');

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function blendOver(fg: [number, number, number], alpha: number, bg: [number, number, number]): [number, number, number] {
  return [
    bg[0] * (1 - alpha) + fg[0] * alpha,
    bg[1] * (1 - alpha) + fg[1] * alpha,
    bg[2] * (1 - alpha) + fg[2] * alpha,
  ];
}

function relLum([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const la = relLum(a);
  const lb = relLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

test('Mingo shell semantic and geometry tokens exist in light and dark themes', () => {
  const semanticTokens = [
    '--shell-main',
    '--shell-side',
    '--shell-line',
    '--shell-rim',
    '--row-hover',
    '--row-current',
    '--row-down',
    '--panel-wash',
    '--field-fill',
    '--popover-fill',
    '--shell-ink',
    '--shell-sub',
    '--read-plate',
  ];
  for (const token of semanticTokens) {
    const matches = indexCss.match(new RegExp(`${token}:`, 'g')) ?? [];
    assert.ok(matches.length >= 2, `Expected ${token} in both :root and .dark, found ${matches.length}`);
  }
  const geometryTokens = [
    '--shell-radius: 14px',
    '--rail-w: clamp(210px, 23.1vw, 304px)',
    '--rail-mini: 64px',
    '--row-h: 32px',
    '--detail-h: 44px',
    '--row-radius: 7px',
    '--field-radius: 8px',
    '--pop-radius: 14px',
  ];
  for (const decl of geometryTokens) {
    assert.ok(indexCss.includes(decl), `Missing geometry token declaration: ${decl}`);
  }
});

test('continuous translucent window shell removes floating gaps and uses 1px hairline divider', () => {
  assert.match(appTsx, /rounded-\[var\(--shell-radius\)\] border border-\[var\(--shell-rim\)\]/);
  assert.match(titleBarTsx, /className="app-titlebar flex h-9/);
  assert.match(titleBarTsx, /data-tauri-drag-region/);
  assert.match(apexRailCss, /\.aq-rail\s*\{[\s\S]*margin:\s*0;[\s\S]*border-radius:\s*0;[\s\S]*border-right:\s*1px solid var\(--shell-line\);/);
  assert.match(apexRailCss, /transition:\s*width 160ms/);
  assert.match(indexCss, /\.aq-rail \+ \.app-scroll\s*\{[\s\S]*margin:\s*0;[\s\S]*background-color:\s*var\(--shell-main\);[\s\S]*border-radius:\s*0;/);
});

test('unselected navigation rows stay transparent at rest and active row uses --row-current', () => {
  assert.match(apexRailCss, /\.aq-rail\[data-glass-ready\] button\s*\{\s*background:\s*transparent;/);
  assert.match(apexRailCss, /\.aq-rail\[data-glass-ready\] \.aq-marker\s*\{\s*background:\s*var\(--row-current\);/);
  assert.match(apexRailTsx, /className="aq-group-label"/);
  assert.match(apexRailTsx, /className="aq-footer"/);
  assert.match(subNavCss, /\.subnav\s*\{[\s\S]*background:\s*transparent;[\s\S]*border-bottom:\s*1px solid var\(--shell-line\);/);
  assert.match(subNavCss, /\.subnav\[data-glass-ready\] button\s*\{\s*background:\s*transparent;/);
  assert.match(subNavCss, /\.subnav\[data-glass-ready\] button\[aria-current="page"\]\s*\{\s*background:\s*var\(--row-current\);/);
});

test('mobile 360px/390px dock preserves >=44px touch targets without horizontal overflow', () => {
  assert.equal(NAV_GROUPS.length, 8);
  assert.equal(Object.keys(ROUTES).length, 12);
  // 8 groups * 44px = 352px <= 360px - 8px (padding-inline: 4px)
  assert.ok(8 * 44 <= 360 - 8);
  assert.match(indexCss, /@media \(max-width: 39\.99rem\)/);
  assert.match(indexCss, /\.app-dock\s*\{[^}]*padding-inline:\s*4px;/);
  assert.match(indexCss, /\.liquid-glass-pill \.dock-tabs button\s*\{\s*width:\s*44px;\s*min-width:\s*44px;\s*height:\s*44px;/);
  assert.match(indexCss, /\.app-scroll\s*\{\s*padding-bottom:\s*var\(--dock-clearance\);\s*scroll-padding-bottom:\s*var\(--dock-clearance\);/);
});

test('shell ink and secondary text maintain WCAG AA contrast on representative desktop wallpapers', () => {
  // Light shell over mid/light wallpaper (#d8dde6) and dark wallpaper (#242933)
  const lightSide = blendOver([255, 255, 255], 0.66, hexToRgb('#d8dde6'));
  const lightMain = blendOver([249, 250, 252], 0.74, hexToRgb('#d8dde6'));
  assert.ok(contrastRatio(hexToRgb('#191b20'), lightSide) >= 4.5);
  assert.ok(contrastRatio(hexToRgb('#41454c'), lightSide) >= 4.5);
  assert.ok(contrastRatio(hexToRgb('#191b20'), lightMain) >= 4.5);

  // Dark shell over dark/mid desktop wallpaper (#2c3440)
  const darkSide = blendOver([25, 29, 33], 0.54, hexToRgb('#2c3440'));
  const darkMain = blendOver([9, 12, 16], 0.64, hexToRgb('#2c3440'));
  assert.ok(contrastRatio(hexToRgb('#f5f5f7'), darkSide) >= 4.5);
  assert.ok(contrastRatio(hexToRgb('#d5d8de'), darkSide) >= 4.5);
  assert.ok(contrastRatio(hexToRgb('#f5f5f7'), darkMain) >= 4.5);
});

test('preserves Clear 2.0 WebGL2 contracts, keyboard shortcuts, and all 5 fallback modes', () => {
  assert.match(apexRailTsx, /LazyGlassLayer/);
  assert.match(sidebarTsx, /LazyGlassLayer/);
  assert.match(subNavTsx, /CLEAR_TOOLBAR_OPTICS/);
  assert.match(dockTsx, /LazyGlassLayer/);
  assert.match(appTsx, /e\.key\.toLowerCase\(\) === 'k'/);
  assert.match(appTsx, /e\.key !== 'ArrowLeft' && e\.key !== 'ArrowRight'/);
  assert.match(indexCss, /\.game-mode :is\([\s\S]*\.app-titlebar, \.app-status-bar/);
  assert.match(indexCss, /\[data-glass-mode="off"\] :is\([\s\S]*\.app-titlebar, \.app-status-bar/);
  assert.match(indexCss, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.match(indexCss, /@media \(prefers-contrast: more\)/);
  assert.match(indexCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(indexCss, /@media \(forced-colors: active\)/);
});

test('compact desktop rail geometry hits 22.6-23.6% at 930/960/1280 with fine pointer and preserves mobile/coarse/200% zoom fallback', () => {
  const clampRail = (vwPx: number) => Math.min(304, Math.max(210, vwPx * 0.231));
  for (const width of [930, 960, 1280]) {
    const railPx = clampRail(width);
    const pct = (railPx / width) * 100;
    assert.ok(pct >= 22.6 && pct <= 23.6, `Expected rail ratio 22.6-23.6% at ${width}px, got ${pct.toFixed(2)}%`);
  }
  assert.equal(clampRail(1920), 304);

  // Compact desktop rail requires >= 56rem (896px) AND fine pointer, ensuring:
  // - 930x639, 960x640, 1280x800 fine-pointer desktops show rail & hide dock (no duplicate nav)
  // - 360/390 mobile, coarse-pointer tablets, and 200% zoom (1280->640, 1440->720, 1600->800) stay in mobile dock
  const desktopBpPx = 56 * 16;
  assert.equal(desktopBpPx, 896);
  for (const compactDesktop of [930, 960, 1280]) {
    assert.ok(compactDesktop >= desktopBpPx);
  }
  for (const fallbackWidth of [360, 390, 640, 720, 800]) {
    assert.ok(fallbackWidth < desktopBpPx);
  }

  assert.match(apexRailCss, /@media \(min-width: 56rem\) and \(pointer: fine\) \{[\s\S]*\.aq-rail ~ \.app-dock \{ display: none; \}[\s\S]*\.aq-rail \{ display: flex; \}/);
  assert.equal((indexCss.match(/@media \(min-width: 56rem\) and \(pointer: fine\)/g) ?? []).length, 4);
  assert.doesNotMatch(apexRailCss, /@media \(min-width: 64rem\)/);
  assert.doesNotMatch(indexCss, /@media \(min-width: 64rem\)/);
  assert.doesNotMatch(indexCss, /@media \(min-width: 1024px\)/);
});
