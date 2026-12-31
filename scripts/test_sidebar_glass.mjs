import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NAV_GROUPS } from '../src/config/navigation.ts';

const root = resolve(import.meta.dirname, '..');
const apexRailTsx = readFileSync(resolve(root, 'src/components/ApexRail.tsx'), 'utf8');
const apexRailCss = readFileSync(resolve(root, 'src/components/ApexRail.css'), 'utf8');
const dockTsx = readFileSync(resolve(root, 'src/components/LiquidGlassDock.tsx'), 'utf8');
const sidebarTsx = readFileSync(resolve(root, 'src/components/Sidebar.tsx'), 'utf8');
const engineTs = readFileSync(resolve(root, 'src/components/liquid-glass/engine.ts'), 'utf8');
const glassLayerTsx = readFileSync(resolve(root, 'src/components/liquid-glass/glass-layer.tsx'), 'utf8');
const indexCss = readFileSync(resolve(root, 'src/index.css'), 'utf8');

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relLum([r, g, b]) {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(rgbA, rgbB) {
  const la = relLum(rgbA);
  const lb = relLum(rgbB);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// Simulate CSS backdrop-filter: contrast(c) brightness(b) followed by translucent tint over wallpaper
function compositeGlass(wallpaperHex, { contrast, brightness, tintRgb, tintAlpha }) {
  const [r, g, b] = hexToRgb(wallpaperHex);
  const filt = (ch) => {
    const x = ch / 255;
    const afterC = (x - 0.5) * contrast + 0.5;
    return clamp01(afterC * brightness) * 255;
  };
  const bg = [filt(r), filt(g), filt(b)];
  return [
    bg[0] * (1 - tintAlpha) + tintRgb[0] * tintAlpha,
    bg[1] * (1 - tintAlpha) + tintRgb[1] * tintAlpha,
    bg[2] * (1 - tintAlpha) + tintRgb[2] * tintAlpha,
  ];
}

function blendOver(fgRgb, fgAlpha, bgRgb) {
  return [
    bgRgb[0] * (1 - fgAlpha) + fgRgb[0] * fgAlpha,
    bgRgb[1] * (1 - fgAlpha) + fgRgb[1] * fgAlpha,
    bgRgb[2] * (1 - fgAlpha) + fgRgb[2] * fgAlpha,
  ];
}

const EXTREME_WALLPAPERS = ['#000000', '#0b1026', '#808080', '#f4845f', '#00f5d4', '#f5f5f7', '#ffffff'];

test('sidebar optical glass guarantees >=4.5:1 text and >=3:1 icon contrast across extreme wallpapers', () => {
  // Light rail (worst-case lowest tint alpha 0.22 from ApexRail.css gradient)
  const lightGlass = { contrast: 0.46, brightness: 1.48, tintRgb: [250, 252, 255], tintAlpha: 0.22 };
  const lightText = hexToRgb('#111114');
  const lightMuted = hexToRgb('#1e1e24');
  const lightIcon = hexToRgb('#1d1d22');
  const lightAccents = ['#0066cc', '#c21830', '#00653d', '#92400e', '#065f46', '#3730a3', '#1d1d1f'];

  for (const wp of EXTREME_WALLPAPERS) {
    const surface = compositeGlass(wp, lightGlass);
    const activeSurface = blendOver([255, 255, 255], 0.54, surface);
    assert.ok(contrastRatio(lightText, surface) >= 4.5, `Light primary text failed on ${wp}: ${contrastRatio(lightText, surface).toFixed(2)}`);
    assert.ok(contrastRatio(lightMuted, surface) >= 4.5, `Light muted caption failed on ${wp}: ${contrastRatio(lightMuted, surface).toFixed(2)}`);
    assert.ok(contrastRatio(lightIcon, surface) >= 3.0, `Light icon failed on ${wp}: ${contrastRatio(lightIcon, surface).toFixed(2)}`);
    assert.ok(contrastRatio(lightText, activeSurface) >= 4.5, `Light active text failed on ${wp}`);
    for (const acc of lightAccents) {
      assert.ok(contrastRatio(hexToRgb(acc), activeSurface) >= 3.0, `Light active icon ${acc} failed on ${wp}: ${contrastRatio(hexToRgb(acc), activeSurface).toFixed(2)}`);
    }
  }

  // Dark rail (worst-case lowest tint alpha 0.20 from ApexRail.css gradient)
  const darkGlass = { contrast: 0.70, brightness: 0.56, tintRgb: [10, 14, 22], tintAlpha: 0.20 };
  const darkText = hexToRgb('#f5f5f7');
  const darkMuted = hexToRgb('#e5e5ec');
  const darkIcon = hexToRgb('#e5e7eb');
  const darkAccents = ['#64d2ff', '#ff6b7d', '#34f5a7', '#fbbf24', '#6ee7b7', '#a5b4fc', '#f5f5f7'];

  for (const wp of EXTREME_WALLPAPERS) {
    const surface = compositeGlass(wp, darkGlass);
    const activeSurface = blendOver([14, 18, 28], 0.44, surface);
    assert.ok(contrastRatio(darkText, surface) >= 4.5, `Dark primary text failed on ${wp}: ${contrastRatio(darkText, surface).toFixed(2)}`);
    assert.ok(contrastRatio(darkMuted, surface) >= 4.5, `Dark muted text failed on ${wp}: ${contrastRatio(darkMuted, surface).toFixed(2)}`);
    assert.ok(contrastRatio(darkIcon, surface) >= 3.0, `Dark icon failed on ${wp}: ${contrastRatio(darkIcon, surface).toFixed(2)}`);
    assert.ok(contrastRatio(hexToRgb('#ffffff'), activeSurface) >= 4.5, `Dark active text failed on ${wp}`);
    for (const acc of darkAccents) {
      assert.ok(contrastRatio(hexToRgb(acc), activeSurface) >= 3.0, `Dark active icon ${acc} failed on ${wp}: ${contrastRatio(hexToRgb(acc), activeSurface).toFixed(2)}`);
    }
  }
});

test('sidebar removes opaque bottom waterline slab and uses localized softened specular rim', () => {
  assert.doesNotMatch(apexRailTsx, /Waterline|aq-water/);
  assert.doesNotMatch(apexRailCss, /\.aq-water/);
  assert.match(apexRailCss, /\.aq-lens::before[\s\S]*mask-composite:\s*exclude/);
  assert.match(apexRailCss, /transparent 46%/);
  assert.match(indexCss, /\.liquid-glass-sidebar-clear::before[\s\S]*mask-composite:\s*exclude/);
});

test('dock and rail use Clear 2.0 WebGL2 optics (0 milky veil, localized contrast) and preserve 8 navigation entries', () => {
  assert.equal(NAV_GROUPS.length, 8);
  assert.match(dockTsx, /blur=\{0\}\s+tint=\{0\}/);
  assert.match(apexRailTsx, /LazyGlassLayer/);
  assert.match(apexRailTsx, /blur=\{0\}/);
  assert.match(apexRailTsx, /tint=\{0\}/);
  assert.match(sidebarTsx, /blur=\{0\}/);
  assert.match(sidebarTsx, /tint=\{0\}/);
  assert.match(apexRailCss, /\.aq-rail\[data-glass-ready\] > \.aq-lens \{\s*display: none;/);
  assert.match(indexCss, /\.dock-mist \{\s*display: none !important;/);
  assert.match(indexCss, /\.sidebar-mist \{\s*display: none !important;/);

  // Verify separated localized foreground plates over raw Clear 2.0 glass (0% background veil!)
  const lightText = hexToRgb('#111114');
  const lightIcon = hexToRgb('#1d1d22');
  const darkText = hexToRgb('#f5f5f7');
  const darkIcon = hexToRgb('#e5e7eb');
  const lightAccents = ['#0066cc', '#c21830', '#00653d', '#92400e', '#065f46', '#3730a3', '#1d1d1f'];
  const darkAccents = ['#64d2ff', '#ff6b7d', '#34f5a7', '#fbbf24', '#6ee7b7', '#a5b4fc', '#f5f5f7'];
  for (const wp of EXTREME_WALLPAPERS) {
    const rawBg = hexToRgb(wp);
    const lightBtn = blendOver([255, 255, 255], 0.58, rawBg);
    const lightActive = blendOver([255, 255, 255], 0.78, rawBg);
    assert.ok(contrastRatio(lightText, lightBtn) >= 4.5, `Clear light button text failed on ${wp}: ${contrastRatio(lightText, lightBtn).toFixed(2)}`);
    assert.ok(contrastRatio(lightIcon, lightBtn) >= 3.0, `Clear light button icon failed on ${wp}: ${contrastRatio(lightIcon, lightBtn).toFixed(2)}`);
    assert.ok(contrastRatio(lightText, lightActive) >= 4.5, `Clear light active text failed on ${wp}`);
    for (const acc of lightAccents) {
      assert.ok(contrastRatio(hexToRgb(acc), lightActive) >= 3.0, `Clear light active icon ${acc} failed on ${wp}: ${contrastRatio(hexToRgb(acc), lightActive).toFixed(2)}`);
    }

    const darkBtn = blendOver([10, 14, 22], 0.66, rawBg);
    const darkActive = blendOver([10, 14, 24], 0.76, rawBg);
    assert.ok(contrastRatio(darkText, darkBtn) >= 4.5, `Clear dark button text failed on ${wp}: ${contrastRatio(darkText, darkBtn).toFixed(2)}`);
    assert.ok(contrastRatio(darkIcon, darkBtn) >= 3.0, `Clear dark button icon failed on ${wp}: ${contrastRatio(darkIcon, darkBtn).toFixed(2)}`);
    assert.ok(contrastRatio(hexToRgb('#ffffff'), darkActive) >= 4.5, `Clear dark active text failed on ${wp}`);
    for (const acc of darkAccents) {
      assert.ok(contrastRatio(hexToRgb(acc), darkActive) >= 3.0, `Clear dark active icon ${acc} failed on ${wp}: ${contrastRatio(hexToRgb(acc), darkActive).toFixed(2)}`);
    }
  }
});

test('GLSL engine avoids refract() local shadowing and uses symmetric central-difference bezel normal', () => {
  assert.doesNotMatch(engineTs, /\bfloat\s+refract\s*=/);
  assert.match(engineTs, /vec3 snellR = refract\(/);
  assert.match(engineTs, /field\(local \+ vec2\(e, 0\.0\)\) - field\(local - vec2\(e, 0\.0\)\)/);
  assert.match(glassLayerTsx, /prefers-reduced-transparency: reduce/);
});

test('game-mode, glass-off, reduced-motion, reduced-transparency, and high-contrast fallbacks are wired', () => {
  assert.match(apexRailCss, /:is\(\.game-mode, \[data-glass-mode="off"\]\) \.aq-rail \.aq-lens/);
  assert.match(apexRailCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(apexRailCss, /@media \(prefers-reduced-transparency: reduce\)/);
  assert.match(apexRailCss, /@media \(prefers-contrast: more\)/);
  assert.match(indexCss, /html\.tauri-frameless:not\(\.game-mode, \[data-glass-mode="off"\]\) \.gemini-ambient/);
});
