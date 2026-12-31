import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

const indexCss = read('src/index.css');
const appTsx = read('src/App.tsx');
const apexRailTsx = read('src/components/ApexRail.tsx');
const sidebarTsx = read('src/components/Sidebar.tsx');
const subNavTsx = read('src/components/SubNav.tsx');
const dockTsx = read('src/components/LiquidGlassDock.tsx');
const engineTs = read('src/components/liquid-glass/engine.ts');
const glassLayerTsx = read('src/components/liquid-glass/glass-layer.tsx');
const useGlassPrefTs = read('src/hooks/useGlassPreference.ts');
const tauriConfRaw = read('src-tauri/tauri.conf.json');
const cargoToml = read('src-tauri/Cargo.toml');
const libRs = read('src-tauri/src/lib.rs');

type Rgb = [number, number, number];
type GlassMode = 'auto' | 'css' | 'off';

interface Rgba {
  rgb: Rgb;
  alpha: number;
}

interface ResolveGlassModeInput {
  stored: string | null | undefined;
  isGameMode: boolean;
  reducedTransparency: boolean;
  isDesktop: boolean;
}

function loadResolveGlassModeFromSource(): (input: ResolveGlassModeInput) => GlassMode {
  const m = useGlassPrefTs.match(/export function resolveGlassMode\([\s\S]*?\):\s*GlassMode\s*\{[\s\S]*?\n\}/);
  assert.ok(m, 'Expected resolveGlassMode function in src/hooks/useGlassPreference.ts');
  const js = stripTypeScriptTypes(m[0].replace(/^export\s+/, ''));
  const sandbox: { fn?: (input: ResolveGlassModeInput) => GlassMode } = {};
  vm.runInNewContext(`${js}\nfn = resolveGlassMode;`, sandbox);
  assert.equal(typeof sandbox.fn, 'function');
  return sandbox.fn;
}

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

function extractThemeBlock(css: string, selector: ':root' | '.dark'): string {
  const re = selector === ':root'
    ? /:root\s*\{([\s\S]*?)\n\}/
    : /\.dark\s*\{([\s\S]*?)\n\}/;
  const m = css.match(re);
  assert.ok(m, `Expected ${selector} block in src/index.css`);
  return m[1];
}

function parseCssColor(block: string, token: string): Rgba {
  const m = block.match(new RegExp(`${token}:\\s*([^;]+);`));
  assert.ok(m, `Expected token ${token} in theme block`);
  const val = m[1].trim();
  if (val.startsWith('#')) {
    return { rgb: hexToRgb(val), alpha: 1 };
  }
  const rgbMatch = val.match(/^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([\d.]+)\s*\)$/);
  assert.ok(rgbMatch, `Unsupported color format for ${token}: ${val}`);
  return {
    rgb: [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])],
    alpha: Number(rgbMatch[4]),
  };
}

function walkFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, acc);
    } else if (/\.(ts|tsx|css)$/.test(entry)) {
      acc.push(full);
    }
  }
  return acc;
}

const lightBlock = extractThemeBlock(indexCss, ':root');
const darkBlock = extractThemeBlock(indexCss, '.dark');

test('1. Contrast matrix: mild same-polarity wallpapers and popovers meet WCAG AA (>= 4.5:1)', () => {
  const lMain = parseCssColor(lightBlock, '--shell-main');
  const lSide = parseCssColor(lightBlock, '--shell-side');
  const lPop = parseCssColor(lightBlock, '--popover-fill');
  const lInk = parseCssColor(lightBlock, '--shell-ink').rgb;
  const lSub = parseCssColor(lightBlock, '--shell-sub').rgb;

  const dMain = parseCssColor(darkBlock, '--shell-main');
  const dSide = parseCssColor(darkBlock, '--shell-side');
  const dPop = parseCssColor(darkBlock, '--popover-fill');
  const dInk = parseCssColor(darkBlock, '--shell-ink').rgb;
  const dSub = parseCssColor(darkBlock, '--shell-sub').rgb;

  // Mild same-polarity wallpapers pass AA
  const lightWall = hexToRgb('#d8dde6');
  const darkWall = hexToRgb('#2c3440');
  assert.ok(contrastRatio(lInk, blendOver(lMain.rgb, lMain.alpha, lightWall)) >= 4.5);
  assert.ok(contrastRatio(lSub, blendOver(lSide.rgb, lSide.alpha, lightWall)) >= 4.5);
  assert.ok(contrastRatio(dInk, blendOver(dMain.rgb, dMain.alpha, darkWall)) >= 4.5);
  assert.ok(contrastRatio(dSub, blendOver(dSide.rgb, dSide.alpha, darkWall)) >= 4.5);

  // Popovers hold >= 4.5:1 even against opposite-polarity extreme wallpapers
  const pureBlack = hexToRgb('#000000');
  const pureWhite = hexToRgb('#ffffff');
  assert.ok(contrastRatio(lInk, blendOver(lPop.rgb, lPop.alpha, pureBlack)) >= 4.5);
  assert.ok(contrastRatio(lSub, blendOver(lPop.rgb, lPop.alpha, pureBlack)) >= 4.5);
  assert.ok(contrastRatio(dInk, blendOver(dPop.rgb, dPop.alpha, pureWhite)) >= 4.5);
  assert.ok(contrastRatio(dSub, blendOver(dPop.rgb, dPop.alpha, pureWhite)) >= 4.5);
});

test('2. Readability gap & --read-plate remediation proof on extreme opposite-polarity wallpapers', () => {
  const lSide = parseCssColor(lightBlock, '--shell-side');
  const lPlate = parseCssColor(lightBlock, '--read-plate');
  const lSub = parseCssColor(lightBlock, '--shell-sub').rgb;

  const dMain = parseCssColor(darkBlock, '--shell-main');
  const dSide = parseCssColor(darkBlock, '--shell-side');
  const dPlate = parseCssColor(darkBlock, '--read-plate');
  const dInk = parseCssColor(darkBlock, '--shell-ink').rgb;
  const dSub = parseCssColor(darkBlock, '--shell-sub').rgb;

  const pureBlack = hexToRgb('#000000');
  const pureWhite = hexToRgb('#ffffff');

  // The original Web preview tokens alone are unsafe over arbitrary desktops.
  const darkSideOverWhite = blendOver(dSide.rgb, dSide.alpha, pureWhite);
  const darkMainOverWhite = blendOver(dMain.rgb, dMain.alpha, pureWhite);
  const lightSideOverBlack = blendOver(lSide.rgb, lSide.alpha, pureBlack);

  assert.ok(contrastRatio(dInk, darkSideOverWhite) < 4.5, 'Expected dark --shell-side ink over #fff to fail AA without read-plate');
  assert.ok(contrastRatio(dSub, darkSideOverWhite) < 4.5, 'Expected dark --shell-side sub over #fff to fail AA without read-plate');
  assert.ok(contrastRatio(dSub, darkMainOverWhite) < 4.5, 'Expected dark --shell-main sub over #fff to fail AA without read-plate');
  assert.ok(contrastRatio(lSub, lightSideOverBlack) < 4.5, 'Expected light --shell-side sub over #000 to fail AA without read-plate');

  assert.match(indexCss, /html\.tauri-frameless \.app-scroll\s*\{[^}]*--bg-card: var\(--read-plate\)/);
  assert.match(indexCss, /\.home-status-grid, \.home-kpi-strip[^}]*background-color: var\(--read-plate\)/);

  const platedDarkSide = blendOver(dPlate.rgb, dPlate.alpha, darkSideOverWhite);
  const platedDarkMain = blendOver(dPlate.rgb, dPlate.alpha, darkMainOverWhite);
  const platedLightSide = blendOver(lPlate.rgb, lPlate.alpha, lightSideOverBlack);

  assert.ok(contrastRatio(dInk, platedDarkSide) >= 4.5, 'Plated dark sidebar ink over #fff must pass AA');
  assert.ok(contrastRatio(dSub, platedDarkSide) >= 4.5, 'Plated dark sidebar sub over #fff must pass AA');
  assert.ok(contrastRatio(dSub, platedDarkMain) >= 4.5, 'Plated dark main sub over #fff must pass AA');
  assert.ok(contrastRatio(lSub, platedLightSide) >= 4.5, 'Plated light sidebar sub over #000 must pass AA');
});

test('3. Native Tauri window boundary: transparent frameless configured, OS effects via existing Tauri API', () => {
  const conf = JSON.parse(tauriConfRaw) as {
    app?: { windows?: Array<{ transparent?: boolean; decorations?: boolean; shadow?: boolean }> };
  };
  const win = conf.app?.windows?.[0];
  assert.ok(win, 'Expected primary window in tauri.conf.json');
  assert.equal(win.transparent, true);
  assert.equal(win.decorations, false);
  assert.equal(win.shadow, false);

  const native = read('src/lib/nativeGlass.ts');
  assert.match(native, /win\.setEffects\(/);
  assert.match(native, /win\.clearEffects\(/);
  // No direct crate or additional Rust command required.
  const hasVibrancyDep = /window-vibrancy|windows-sys|objc2|cocoa/.test(cargoToml);
  const hasNativeBlurCall = /apply_vibrancy|apply_mica|apply_acrylic|DwmSetWindowAttribute|NSVisualEffectView/.test(libRs);
  assert.equal(hasVibrancyDep, false, 'Audit boundary: Cargo.toml has no native vibrancy crate yet');
  assert.equal(hasNativeBlurCall, false, 'Audit boundary: lib.rs has no native OS blur call yet');

  // Confirm html.tauri-frameless transparent shell hooks exist in frontend
  assert.match(appTsx, /tauri-frameless/);
  assert.match(indexCss, /html\.tauri-frameless[\s\S]*background:\s*transparent\s*!important;/);
});

test('4. GPU & frame-saving contract: resolveGlassMode, pause gates, live={false}, and cursorLight audit', () => {
  const resolveGlassMode = loadResolveGlassModeFromSource();

  // Game mode and reduced transparency force 'off' regardless of stored preference
  assert.equal(resolveGlassMode({ stored: 'auto', isGameMode: true, reducedTransparency: false, isDesktop: true }), 'off');
  assert.equal(resolveGlassMode({ stored: 'css', isGameMode: true, reducedTransparency: false, isDesktop: true }), 'off');
  assert.equal(resolveGlassMode({ stored: 'auto', isGameMode: false, reducedTransparency: true, isDesktop: true }), 'off');
  // Explicit user 'off' or 'css' overrides desktop 'auto'
  assert.equal(resolveGlassMode({ stored: 'off', isGameMode: false, reducedTransparency: false, isDesktop: true }), 'off');
  assert.equal(resolveGlassMode({ stored: 'css', isGameMode: false, reducedTransparency: false, isDesktop: true }), 'css');
  // Non-desktop falls back to 'css'; desktop defaults to 'auto'
  assert.equal(resolveGlassMode({ stored: 'auto', isGameMode: false, reducedTransparency: false, isDesktop: false }), 'css');
  assert.equal(resolveGlassMode({ stored: null, isGameMode: false, reducedTransparency: false, isDesktop: true }), 'auto');

  // Engine pause / zero-idle / visibilitychange / snapshot throttle guards
  assert.match(engineTs, /const isEnginePaused = \(\) =>/);
  assert.match(engineTs, /document\.hidden/);
  assert.match(engineTs, /visibilitychange/);
  assert.match(engineTs, /stopIfIdle/);
  assert.match(engineTs, /REPAINT_EVERY\s*=\s*120/);
  assert.match(engineTs, /AROUND_EVERY\s*=\s*400/);

  // All 4 shell hosts keep live={false} to avoid per-frame DOM snapshotting
  for (const [name, src] of [
    ['ApexRail.tsx', apexRailTsx],
    ['Sidebar.tsx', sidebarTsx],
    ['SubNav.tsx', subNavTsx],
    ['LiquidGlassDock.tsx', dockTsx],
  ] as const) {
    assert.match(src, /live=\{false\}/, `${name} must keep live={false}`);
  }

  assert.match(apexRailTsx, /cursorLight:\s*false/);
  assert.match(sidebarTsx, /cursorLight:\s*false/);
});

test('5. WebGL2 DOM-snapshot opacity boundary & zero-copy provenance guard', () => {
  // WebGL2 layer snapshots DOM via drawDom and fills empty backdrop with opaque surfaceColorOf
  assert.match(glassLayerTsx, /drawDom\(/);
  assert.match(engineTs, /surfaceColorOf\(/);

  // Zero copied reference URLs or proprietary Mingo/Zoes strings in src/
  const srcFiles = walkFiles(resolve(root, 'src'));
  for (const file of srcFiles) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /\bzoes\b/i, `Unexpected reference brand string in ${file}`);
  }
});

test('6. Clear low-tint native shell: transparency bounds, localized read-plate AA, and neutral rim', (t) => {
  // Neutral rim & zero blue top-border CSS hardening
  assert.match(indexCss, /html\.tauri-frameless \.app-titlebar\s*\{[^}]*border-top:\s*none;/);
  assert.match(indexCss, /html\.tauri-frameless:not\(\.game-mode, \[data-glass-mode="off"\]\) \.gemini-ambient\s*\{[^}]*border-color:\s*var\(--shell-rim\);[^}]*box-shadow:\s*inset 0 1px 0 var\(--shell-rim-top\);/);
  assert.match(indexCss, /html\.tauri-frameless :is\(\.app-titlebar > div > span, \.aq-group-label\)\s*\{\s*opacity:\s*1;\s*\}/);

  for (const dark of [false, true]) {
    const base = dark ? darkBlock : lightBlock;
    const selector = dark ? 'html.tauri-frameless.dark' : 'html.tauri-frameless';
    const native = indexCss.split('\n' + selector + ' {')[1].split('}')[0];
    const get = (name: string) => parseCssColor(native.includes(name + ':') ? native : base, name);
    const over = (name: string, bg: Rgb) => {
      const { rgb, alpha } = get(name);
      return blendOver(rgb, alpha, bg).map(Math.round) as Rgb;
    };

    // 1. True Clear low-tint shell: keep full-window tint low so OS wallpaper texture shows through
    const sideAlpha = get('--shell-side').alpha;
    const mainAlpha = get('--shell-main').alpha;
    assert.ok(sideAlpha >= 0.08 && sideAlpha <= 0.16, `${selector} --shell-side alpha ${sideAlpha} out of [0.08, 0.16]`);
    assert.ok(mainAlpha >= 0.10 && mainAlpha <= 0.20, `${selector} --shell-main alpha ${mainAlpha} out of [0.10, 0.20]`);
    assert.ok(mainAlpha > sideAlpha, `${selector} --shell-main (${mainAlpha}) must be slightly deeper than --shell-side (${sideAlpha})`);

    // Neutral white/silver rim (R === G === B)
    const rim = get('--shell-rim').rgb;
    const rimTop = get('--shell-rim-top').rgb;
    assert.ok(rim[0] === rim[1] && rim[1] === rim[2], `${selector} --shell-rim must be neutral`);
    assert.ok(rimTop[0] === rimTop[1] && rimTop[1] === rimTop[2], `${selector} --shell-rim-top must be neutral`);

    // 2. Same-polarity & Mingo foliage backdrops: bare unplated shell passes WCAG AA (>= 4.5:1)
    const samePolarityWalls = dark
      ? ['#1b291e', '#2d4a30', '#1f2730']
      : ['#d8dde6', '#eef2f6', '#b8d4a6'];
    let minBare = Infinity;
    for (const wall of samePolarityWalls) {
      for (const area of ['--shell-side', '--shell-main']) {
        const bare = over(area, hexToRgb(wall));
        for (const text of ['--shell-ink', '--shell-sub']) {
          const ratio = contrastRatio(get(text).rgb, bare);
          assert.ok(ratio >= 4.5, `Bare ${selector} ${wall} ${area} ${text}: ${ratio.toFixed(2)}`);
          minBare = Math.min(minBare, ratio);
        }
      }
    }

    // 3. Extreme opposite-polarity, mid-gray, and saturated backdrops: localized --read-plate & --popover-fill hold AA
    let minPlate = Infinity;
    for (const wall of ['#000000', '#ffffff', '#808080', '#cfe8ff', '#6fa84b', '#ff00aa', '#00e5ff']) {
      for (const area of ['--shell-side', '--shell-main']) {
        const bare = over(area, hexToRgb(wall));
        const plate = over('--read-plate', bare);
        for (const state of ['', '--row-hover', '--row-current', '--row-down', '--field-fill']) {
          const bg = state ? over(state, plate) : plate;
          for (const text of ['--shell-ink', '--shell-sub']) {
            const ratio = contrastRatio(get(text).rgb, bg);
            assert.ok(ratio >= 4.5, `Plated ${selector} ${wall} ${area} ${state} ${text}: ${ratio.toFixed(2)}`);
            minPlate = Math.min(minPlate, ratio);
          }
        }
        for (const tone of ['--success', '--warning', '--danger']) {
          const ratio = contrastRatio(get(tone).rgb, plate);
          assert.ok(ratio >= 4.5, `Plated tone ${selector} ${wall} ${area} ${tone}: ${ratio.toFixed(2)}`);
          minPlate = Math.min(minPlate, ratio);
        }
      }
      const pop = over('--popover-fill', hexToRgb(wall));
      for (const text of ['--shell-ink', '--shell-sub']) {
        const ratio = contrastRatio(get(text).rgb, pop);
        assert.ok(ratio >= 4.5, `Popover ${selector} ${wall} ${text}: ${ratio.toFixed(2)}`);
        minPlate = Math.min(minPlate, ratio);
      }
    }
    t.diagnostic(`${selector}: side=${sideAlpha} main=${mainAlpha} minBareSamePolarity=${minBare.toFixed(2)} minPlatedExtreme=${minPlate.toFixed(2)}`);
  }
});
