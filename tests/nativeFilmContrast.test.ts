import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const indexCss = readFileSync(resolve(root, 'src/index.css'), 'utf8');
const apexRailCss = readFileSync(resolve(root, 'src/components/ApexRail.css'), 'utf8');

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

function lum255([r, g, b]: Rgb): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relLum(a);
  const lb = relLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function extractBlock(css: string, header: string): string {
  const parts = css.split('\n' + header + ' {');
  assert.ok(parts.length >= 2, `Missing CSS block: ${header}`);
  return parts[1].split('}')[0];
}

function parseColor(block: string, fallback: string, token: string): Rgba {
  const src = block.includes(token + ':') ? block : fallback;
  const m = src.match(new RegExp(`${token}:\\s*([^;]+);`));
  assert.ok(m, `Missing token ${token}`);
  const val = m[1].trim();
  if (val.startsWith('#')) return { rgb: hexToRgb(val), alpha: 1 };
  const rgbm = val.match(/^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([\d.]+)\s*\)$/);
  assert.ok(rgbm, `Unsupported color format for ${token}: ${val}`);
  return { rgb: [Number(rgbm[1]), Number(rgbm[2]), Number(rgbm[3])], alpha: Number(rgbm[4]) };
}

const rootBlock = extractBlock(indexCss, ':root');
const darkBlock = extractBlock(indexCss, '.dark');
const nativeLightBlock = extractBlock(indexCss, 'html.tauri-frameless');
const nativeDarkBlock = extractBlock(indexCss, 'html.tauri-frameless.dark');

test('native film is thinner than legacy 0.70 on sidebar and preserves sidebar < main alpha hierarchy', () => {
  const dSide = parseColor(nativeDarkBlock, darkBlock, '--shell-side');
  const dMain = parseColor(nativeDarkBlock, darkBlock, '--shell-main');
  const lSide = parseColor(nativeLightBlock, rootBlock, '--shell-side');
  const lMain = parseColor(nativeLightBlock, rootBlock, '--shell-main');

  // Strictly thinner than legacy 0.70 on sidebar so real desktop translucency shines through
  assert.ok(dSide.alpha < 0.70, `Native dark sidebar alpha (${dSide.alpha}) must be < 0.70`);
  assert.ok(lSide.alpha < 0.67, `Native light sidebar alpha (${lSide.alpha}) must be < 0.67`);
  // Sidebar lets strictly more desktop light through than main pane
  assert.ok(dSide.alpha < dMain.alpha, `Native dark sidebar (${dSide.alpha}) must be thinner than main (${dMain.alpha})`);
  assert.ok(lSide.alpha < lMain.alpha, `Native light sidebar (${lSide.alpha}) must be thinner than main (${lMain.alpha})`);
});

test('single-layer film architecture: no double-stacked sidebar tint in CSS fallback or native mode', () => {
  assert.match(apexRailCss, /\.aq-lens\s*\{[^}]*background:\s*transparent;/);
  assert.match(indexCss, /html\.tauri-frameless \.aq-rail > \.aq-lens\s*\{\s*display:\s*none;\s*\}/);
  assert.match(indexCss, /html\.tauri-frameless,\s*html\.tauri-frameless body,\s*html\.tauri-frameless #root\s*\{\s*background:\s*transparent !important;/);
});

test('empirical contrast comparison: low-tint clear film on foliage + localized read-plate AA on extreme backdrops', (t) => {
  const foliage = hexToRgb('#38562b'); // representative dark-green canopy from original-frame-18.3
  const sunlit = hexToRgb('#5c7045');  // sunlit top canopy from original-frame-18.3
  const pureWhite = hexToRgb('#ffffff');
  const pureBlack = hexToRgb('#000000');

  // Adopted low-tint native dark film: lets >80% real foliage through, passes bare AA on foliage,
  // and relies on localized --read-plate for extreme opposite-polarity (#ffffff) backdrops.
  const dSide = parseColor(nativeDarkBlock, darkBlock, '--shell-side');
  const dMain = parseColor(nativeDarkBlock, darkBlock, '--shell-main');
  const dPlate = parseColor(nativeDarkBlock, darkBlock, '--read-plate');
  const dSub = parseColor(nativeDarkBlock, darkBlock, '--shell-sub').rgb;
  const dCur = parseColor(nativeDarkBlock, darkBlock, '--row-current');

  assert.ok(dSide.alpha <= 0.16 && dMain.alpha <= 0.20, `Expected low-tint dark film, got ${dSide.alpha}/${dMain.alpha}`);
  const dSideFoliage = blendOver(dSide.rgb, dSide.alpha, foliage);
  const dMainFoliage = blendOver(dMain.rgb, dMain.alpha, foliage);
  assert.ok(contrastRatio(dSub, dSideFoliage) >= 4.5, 'Low-tint dark sidebar must pass bare AA over foliage');
  assert.ok(contrastRatio(dSub, dMainFoliage) >= 4.5, 'Low-tint dark main must pass bare AA over foliage');

  const dSideWhitePlated = blendOver(dCur.rgb, dCur.alpha, blendOver(dPlate.rgb, dPlate.alpha, blendOver(dSide.rgb, dSide.alpha, pureWhite)).map(Math.round) as Rgb).map(Math.round) as Rgb;
  const dMainWhitePlated = blendOver(dCur.rgb, dCur.alpha, blendOver(dPlate.rgb, dPlate.alpha, blendOver(dMain.rgb, dMain.alpha, pureWhite)).map(Math.round) as Rgb).map(Math.round) as Rgb;
  assert.ok(contrastRatio(dSub, dSideWhitePlated) >= 4.5, 'Plated native dark sidebar must pass AA over #fff');
  assert.ok(contrastRatio(dSub, dMainWhitePlated) >= 4.5, 'Plated native dark main must pass AA over #fff');

  const sideFolLum = lum255(dSideFoliage);
  const mainFolLum = lum255(dMainFoliage);
  const sideSunLum = lum255(blendOver(dSide.rgb, dSide.alpha, sunlit));
  const mainSunLum = lum255(blendOver(dMain.rgb, dMain.alpha, sunlit));
  assert.ok(sideFolLum > mainFolLum, `Expected sidebar brighter than main on foliage (${sideFolLum.toFixed(1)} vs ${mainFolLum.toFixed(1)})`);
  assert.ok(sideSunLum > mainSunLum, `Expected sidebar brighter than main on sunlit canopy (${sideSunLum.toFixed(1)} vs ${mainSunLum.toFixed(1)})`);

  // Adopted low-tint native light film: passes plated AA on pure black (#000000)
  const lSide = parseColor(nativeLightBlock, rootBlock, '--shell-side');
  const lMain = parseColor(nativeLightBlock, rootBlock, '--shell-main');
  const lPlate = parseColor(nativeLightBlock, rootBlock, '--read-plate');
  const lSub = parseColor(nativeLightBlock, rootBlock, '--shell-sub').rgb;
  const lDown = parseColor(nativeLightBlock, rootBlock, '--row-down');
  assert.ok(lSide.alpha <= 0.16 && lMain.alpha <= 0.20, `Expected low-tint light film, got ${lSide.alpha}/${lMain.alpha}`);
  const lSideBlackPlated = blendOver(lDown.rgb, lDown.alpha, blendOver(lPlate.rgb, lPlate.alpha, blendOver(lSide.rgb, lSide.alpha, pureBlack)).map(Math.round) as Rgb).map(Math.round) as Rgb;
  const lMainBlackPlated = blendOver(lDown.rgb, lDown.alpha, blendOver(lPlate.rgb, lPlate.alpha, blendOver(lMain.rgb, lMain.alpha, pureBlack)).map(Math.round) as Rgb).map(Math.round) as Rgb;
  assert.ok(contrastRatio(lSub, lSideBlackPlated) >= 4.5, 'Plated native light sidebar must pass AA over #000');
  assert.ok(contrastRatio(lSub, lMainBlackPlated) >= 4.5, 'Plated native light main must pass AA over #000');

  t.diagnostic(`Low-tint dark ${dSide.alpha}/${dMain.alpha}: foliageSide=${contrastRatio(dSub, dSideFoliage).toFixed(2)} platedWhiteSide=${contrastRatio(dSub, dSideWhitePlated).toFixed(2)} | Low-tint light ${lSide.alpha}/${lMain.alpha}: platedBlackSide=${contrastRatio(lSub, lSideBlackPlated).toFixed(2)}`);
});
