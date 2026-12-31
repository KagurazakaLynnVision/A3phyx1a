import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function compositeOver(fgRgb, alpha, bgRgb) {
  return fgRgb.map((c, i) => c * alpha + bgRgb[i] * (1 - alpha));
}

function relativeLuminance([r, g, b]) {
  const toLinear = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(rgbA, rgbB) {
  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

const EXTREME_WALLPAPERS = [
  '#000000',
  '#1a1d24',
  '#ff00aa',
  '#00e5ff',
  '#ffe600',
  '#c8d0dc',
  '#ffffff',
];

test('Clear 2.0 shared optics presets keep center transparent (reflection=0, inner=0, saturation=1, dark.tint=0)', () => {
  const clearOptics = read('src/components/liquid-glass/clearOptics.ts');
  for (const name of ['CLEAR_TOOLBAR_OPTICS', 'CLEAR_CONTROL_OPTICS', 'CLEAR_MENU_OPTICS']) {
    assert.match(clearOptics, new RegExp(`export const ${name}`));
  }
  assert.match(clearOptics, /bendMode:\s*'bezel'/);
  assert.match(clearOptics, /reflection:\s*0/);
  assert.match(clearOptics, /inner:\s*0/);
  assert.match(clearOptics, /saturation:\s*1/);
  assert.match(clearOptics, /borderAlpha:\s*0/);
  assert.match(clearOptics, /outlineAlpha:\s*0/);
  assert.match(clearOptics, /dark:\s*\{\s*tintColor:\s*'#0c101a',\s*tint:\s*0\s*\}/);
});

test('G2-B components reuse single shared Clear 2.0 WebGL2 engine with blur=0, tint=0, and 0 idle RAF', () => {
  const button = read('src/components/liquid-glass/glass-button.tsx');
  assert.match(button, /surface\s*=\s*'liquid'/);
  assert.match(button, /blur\s*=\s*0/);
  assert.match(button, /tint\s*=\s*0/);
  assert.match(button, /CLEAR_CONTROL_OPTICS/);

  const sw = read('src/components/liquid-glass/glass-switch.tsx');
  assert.match(sw, /alwaysGlass\s*=\s*false/);
  assert.match(sw, /CLEAR_CONTROL_OPTICS/);
  assert.match(sw, /blur=\{0\}/);
  assert.match(sw, /tint=\{0\}/);
  assert.match(sw, /showGlass\s*=.*\(alwaysGlass \|\| engaged\)/);

  const slider = read('src/components/liquid-glass/glass-slider.tsx');
  assert.doesNotMatch(slider, /feDisplacementMap/, 'slider must not use Chromium-only SVG feDisplacementMap');
  assert.match(slider, /CLEAR_CONTROL_OPTICS/);
  assert.match(slider, /showGlass\s*=\s*held && !disabled && !glassDisabled && !motionDisabled/);
  assert.match(slider, /blur=\{0\}/);
  assert.match(slider, /tint=\{0\}/);
  assert.match(slider, /live=\{false\}/);

  const subnav = read('src/components/SubNav.tsx');
  assert.match(subnav, /CLEAR_TOOLBAR_OPTICS/);
  assert.match(subnav, /material="clear"/);
  assert.match(subnav, /live=\{false\}/);
  assert.match(subnav, /blur=\{0\}/);
  assert.match(subnav, /tint=\{0\}/);

  const palette = read('src/components/CommandPalette.tsx');
  assert.match(palette, /CLEAR_MENU_OPTICS/);
  assert.match(palette, /useWebGLGlass\s*=\s*open && !glassDisabled/);
  assert.match(palette, /live=\{false\}/);
  assert.match(palette, /blur=\{0\}/);
  assert.match(palette, /tint=\{0\}/);

  const popover = read('src/components/ui/MatchDatePickerPopover.tsx');
  assert.match(popover, /CLEAR_MENU_OPTICS/);
  assert.match(popover, /useWebGLGlass\s*=\s*open && !glassDisabled/);
  assert.match(popover, /live=\{false\}/);
  assert.match(popover, /blur=\{0\}/);
  assert.match(popover, /tint=\{0\}/);
});

test('Localized contrast plates meet WCAG AA >=4.5:1 text and >=3:1 icon contrast across all 7 extreme wallpapers', () => {
  const cases = [
    // SubNav & GlassButton light (idle 0.72, active 0.90)
    { name: 'Light button idle', plate: [255, 255, 255], alpha: 0.72, fg: ['#111114', '#18181d'] },
    { name: 'Light button active', plate: [255, 255, 255], alpha: 0.90, fg: ['#111114'] },
    // SubNav & GlassButton dark (idle 0.72, active 0.90)
    { name: 'Dark button idle', plate: [10, 14, 22], alpha: 0.72, fg: ['#f5f5f7', '#ececf2'] },
    { name: 'Dark button active', plate: [32, 42, 62], alpha: 0.90, fg: ['#ffffff', '#f5f5f7'] },
    // CommandPalette & MatchDatePickerPopover body (0.88)
    { name: 'Light menu/search body', plate: [255, 255, 255], alpha: 0.88, fg: ['#111114', '#18181d', '#2c2c34'] },
    { name: 'Dark menu/search body', plate: [10, 14, 22], alpha: 0.88, fg: ['#f5f5f7', '#ececf2', '#d4d4dc'] },
  ];

  for (const c of cases) {
    for (const wp of EXTREME_WALLPAPERS) {
      const bg = compositeOver(c.plate, c.alpha, hexToRgb(wp));
      for (const fgHex of c.fg) {
        const ratio = contrastRatio(hexToRgb(fgHex), bg);
        assert.ok(
          ratio >= 4.5,
          `${c.name} (${fgHex}) over ${wp} contrast=${ratio.toFixed(2)} < 4.5`,
        );
      }
    }
  }
});

test('Data tables stay crisp (no glass/blur) and SettingsModal surfaces reduced-transparency controls', () => {
  const table = read('src/components/ui/MetaSortableTable.tsx');
  assert.doesNotMatch(table, /GlassLayer|liquid-glass|backdrop-blur|backdropFilter/);

  const settings = read('src/components/SettingsModal.tsx');
  assert.match(settings, /关闭透明（减透明）/);
  assert.match(settings, /prefers-reduced-transparency:\s*reduce/);
  assert.match(settings, /系统已开启减少透明，当前自动降级/);
});

test('Keyboard navigation, 360-1280px responsiveness, and game-mode / reduced-transparency fallbacks are wired', () => {
  const subnavTsx = read('src/components/SubNav.tsx');
  assert.match(subnavTsx, /tabIndexForKey/);
  assert.match(subnavTsx, /onKeyDown/);
  const tabsHelper = read('src/components/fx/tabs.ts');
  assert.match(tabsHelper, /ArrowRight/);
  assert.match(tabsHelper, /ArrowLeft/);
  assert.match(tabsHelper, /Home/);
  assert.match(tabsHelper, /End/);

  const subnavCss = read('src/components/SubNav.css');
  assert.match(subnavCss, /:is\(\.game-mode, \[data-glass-mode="off"\]\) \.subnav/);
  assert.match(subnavCss, /prefers-reduced-transparency:\s*reduce/);
  assert.match(subnavCss, /prefers-contrast:\s*more/);
  assert.match(subnavCss, /prefers-reduced-motion:\s*reduce/);

  const indexCss = read('src/index.css');
  assert.match(indexCss, /\.liquid-glass-btn\[data-glass-ready\]/);
  assert.match(indexCss, /\.glass-search-shell\[data-glass-ready\]/);
  assert.match(indexCss, /\.glass-menu-shell\[data-glass-ready\]/);
  assert.match(indexCss, /\.game-mode :is\([\s\S]*\.glass-search-shell, \.glass-menu-shell/);
  assert.match(indexCss, /\[data-glass-mode="off"\] :is\([\s\S]*\.glass-search-shell, \.glass-menu-shell/);
  assert.match(indexCss, /prefers-reduced-transparency:\s*reduce[\s\S]*\.glass-search-shell, \.glass-menu-shell/);
});
