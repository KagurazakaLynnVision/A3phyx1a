// Run after the Vite build. No server, downloads or real IPC. Optional env vars
// PW_MODULE (absolute Playwright/Core entry), EDGE_PATH, MATERIAL_OUT.
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const dist = resolve('dist-product-host'), out = resolve(process.env.MATERIAL_OUT || 'visual-cfg-render');
const origin = 'http://127.0.0.1:49187';
const walls = {
  black: '#000', white: '#fff', gray: '#808080',
  checker: 'repeating-conic-gradient(white 0 25%,black 0 50%) 0 0 / 32px 32px',
  foliage: 'radial-gradient(ellipse at 24% 36%, #558143, transparent 30%), radial-gradient(ellipse at 68% 85%, #1c5960, transparent 52%), linear-gradient(155deg,#5c7045,#11251a 58%,#102832)',
  split: 'linear-gradient(120deg,#141617 0%,#24262b 31%,#afb6cb 76%,#ebeef6)',
};
const mocks = readFileSync(require.resolve('@tauri-apps/api/mocks').replace(/\.cjs$/, '.js'), 'utf8');
assert.ok(existsSync(resolve(dist,'index.html')), 'Build dist first');
const entry = process.env.PW_MODULE;
const { chromium } = entry ? await import(pathToFileURL(resolve(entry)).href) : require('playwright-core');
const executablePath = process.env.EDGE_PATH || (process.platform === 'darwin'
  ? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' : undefined);
const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : { channel: 'msedge' }), headless: true,
  args: ['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run'],
});
mkdirSync(out, { recursive: true });
const report = { scope:'Edge CSS, simulated OS backgrounds and Tauri IPC. No DWM.', version:browser.version(), views:{}, checks:{}, failures:[] };
const check = (condition, message) => { if (!condition) report.failures.push(message); };

function parseRgba(css) {
  const m = String(css || '').match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
  if (!m) return null;
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
}
function blendOver(fg, bg) {
  return {
    r: bg.r * (1 - fg.a) + fg.r * fg.a,
    g: bg.g * (1 - fg.a) + fg.g * fg.a,
    b: bg.b * (1 - fg.a) + fg.b * fg.a,
    a: 1,
  };
}
function relLum({ r, g, b }) {
  const lin = c => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function contrast(fg, bg) {
  const la = relLum(fg), lb = relLum(bg);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// Use the app's actual title bar and glass readiness path. Stub only the host.
function init({theme,mode}) {
  localStorage.setItem('apex-studio-theme-mode',theme);
  localStorage.setItem('apex-studio-settings',JSON.stringify({autoRefreshIntervalHours:0,autoCheckUpdatesOnLaunch:false}));
  if (mode === 'off') localStorage.setItem('apex-glass-mode','off');
  if (mode === 'classic') {
    localStorage.setItem('apex-studio-quay','0');
    localStorage.setItem('apex-studio-sidebar-floating','0');
  }
  if (mode === 'phone') return;
  Object.defineProperty(navigator,'platform',{value:'Win32'});
  mockWindows('main');
  mockConvertFileSrc();
  mockIPC((cmd,args) => {
    switch (cmd) {
      case 'plugin:window|is_maximized': return false;
      case 'plugin:window|set_effects': if (mode==='failed' && args.value) throw Error('disabled'); return;
      case 'set_main_native_glass': return mode !== 'failed' && [1,2].includes(args.preset);
      case 'get_game_process_status': return {running:false};
      case 'get_system_restore_report': return {hasIssues:false,failures:[]};
      case 'get_tracker_status': return null;
      case 'get_system_utilization': return {cpuPercent:24,ramPercent:48,gpuPercent:45,sampledAtMs:Date.now()};
      case 'get_videoconfig_state': return {config:{'setting.gamma':'1'},path:'QA/videoconfig.txt',exists:true,readOnly:true,backups:[],hasInitialBackup:true};
      case 'list_steam_accounts': return {accounts:[],steamRunning:false};
      case 'get_hardware_info': return {cpu:'AMD Ryzen 7 7800X3D',gpu:'NVIDIA GeForce RTX 4070',vramGb:12,ramGb:32,monitorWidth:2560,monitorHeight:1440,refreshRate:240,isNvidia:true,isLaptop:false};
      default: throw Error('Offline fixture: '+cmd);
    }
  },{shouldMockEvents:true});
}

async function open(theme,width,height,mode='native') {
  const phone = mode==='phone';
  const context = await browser.newContext({viewport:{width,height},deviceScaleFactor:1,
    colorScheme:theme,forcedColors:mode==='forced'?'active':'none',reducedMotion:'reduce',
    serviceWorkers:'block',hasTouch:phone,isMobile:phone});
  try {
    await context.route('**/*',async route=>{
      const u=new URL(route.request().url());
      const file=resolve(dist,'.'+(u.pathname==='/'?'/index.html':decodeURIComponent(u.pathname)));
      if(u.origin!==origin || !file.startsWith(dist+sep) || !existsSync(file)) return route.abort('blockedbyclient');
      return route.fulfill({path:file});
    });
    // The installed Tauri mock module is standalone. Keep its bindings private.
    await context.addInitScript({content:`(()=>{\n${mocks.replace(/^export \{.*\};?$/m,'')}\n(${init})(${JSON.stringify({theme,mode})})})()`});
    const p=await context.newPage();
    p.on('pageerror',e=>check(false,`${theme}/${mode}/${width}: ${e.message}`));
    await p.goto(origin);
    await p.waitForSelector('.home-status-grid');
    await p.waitForFunction(t=>document.documentElement.classList.contains('dark')===(t==='dark'),theme);
    p.setDefaultTimeout(7000);
    if(['native','classic'].includes(mode)) {
      await p.getByRole('button',{name:'2 柔雾'}).click();
      await p.waitForSelector('html.tauri-frameless .app-titlebar');
    }
    else if(!phone) await p.waitForSelector('html[data-glass-mode=off]:not(.tauri-frameless) .app-titlebar');
    await p.evaluate(()=>document.fonts.ready);
    return p;
  } catch(e) { await context.close(); throw e; }
}

async function sampleVisualColors(p) {
  return p.evaluate(() => {
    const q = s => document.querySelector(s);
    const cs = s => {
      const el = q(s);
      if (!el) return null;
      const st = getComputedStyle(el);
      return { color: st.color, bg: st.backgroundColor, shadow: st.textShadow, filter: st.filter };
    };
    const root = document.documentElement;
    return {
      darkClass: root.classList.contains('dark'),
      frameless: root.classList.contains('tauri-frameless'),
      gameMode: root.classList.contains('game-mode'),
      hostGlass: root.dataset.hostGlass || '',
      glassMode: root.dataset.glassMode || '',
      shellSideBg: getComputedStyle(q('.aq-rail')).backgroundColor,
      shellMainBg: getComputedStyle(q('.app-scroll')).backgroundColor,
      ambientBg: getComputedStyle(q('.gemini-ambient')).backgroundColor,
      nav: cs('.aq-rail nav button:not([aria-current])'),
      title: cs('.video-page-title'),
      sub: cs('.video-page-sub'),
      preset: cs('.video-preset-name'),
      hwVal: cs('.video-hw-spec-val'),
      utilVal: cs('.util-inline-value'),
      primaryBtn: cs('.video-btn-primary'),
      subnavTab: cs('.subnav button[aria-current]'),
    };
  });
}

// Synthetic fields only, no photos or desktop capture. Exercise the actual product build.
try {
  for (const theme of ['light','dark']) for (const [w,h] of [[1240,820],[960,640]]) {
    const p=await open(theme,w,h);
    const prefix=theme+'-'+w;
    const shot=async name=>{
      await p.mouse.move(3,3);
      await p.screenshot({path:resolve(out,prefix+'-'+name+'.png'),animations:'disabled'});
    };
    try {
      const wall=value=>p.evaluate(bg=>document.documentElement.style.setProperty('background',bg,'important'),value);
      await wall(walls.foliage);
      await p.locator('.aq-rail nav [aria-label="游戏配置"]').click();
      await p.waitForSelector('.video-hw-specs');
      await p.waitForSelector('.util-inline-value');
      await shot('cfg');
      const stats=await p.evaluate(()=>{
        const q=s=>document.querySelector(s);
        const rect=s=>q(s).getBoundingClientRect().toJSON();
        const bg=s=>getComputedStyle(q(s)).backgroundColor;
        return {
          overflow:q('main').scrollWidth-q('main').clientWidth,
          title:rect('.app-titlebar'),qa:rect('.host-presets'),launch:rect('.apex-launcher-compact'),
          active:q('.host-presets [aria-pressed=true]').textContent,
          tabs:rect('.subnav'),hardware:rect('.video-status-split'),
          figures:[...document.querySelectorAll('.util-inline-value')].map(e=>e.textContent),
          nav:getComputedStyle(q('.aq-rail nav button:not([aria-current])'),'::before').content,
          paints:['.video-preset-grid','.video-status-split','.manual-checklist','.video-page > section.gemini-surface','.subnav button:not([aria-current])'].map(bg),
        };
      });
      const glassColors = await sampleVisualColors(p);
      report.views[prefix]=stats;

      // 1. Verify glass ink decoupling without forcing global .dark
      check(glassColors.darkClass === (theme === 'dark'), `${prefix} must preserve user .dark class`);
      check(glassColors.hostGlass === 'on' && glassColors.frameless, `${prefix} hostGlass active`);
      const sideFilm = parseRgba(glassColors.shellSideBg);
      const mainFilm = parseRgba(glassColors.shellMainBg);
      check(sideFilm && sideFilm.a >= 0.20 && sideFilm.a <= 0.45, `${prefix} side film alpha ${sideFilm?.a}`);
      check(mainFilm && mainFilm.a >= 0.30 && mainFilm.a <= 0.50 && mainFilm.a > sideFilm.a, `${prefix} main film alpha ${mainFilm?.a}`);

      // Contrast over representative foliage (sunlit canopy #5c7045 and deep foliage #11251a)
      const foliageLight = { r: 92, g: 112, b: 69, a: 1 };
      const foliageDark = { r: 17, g: 37, b: 26, a: 1 };
      const splitDark = { r: 36, g: 38, b: 43, a: 1 };
      const splitMid = { r: 175, g: 182, b: 203, a: 1 };
      const splitBright = { r: 235, g: 238, b: 246, a: 1 };

      const sideFoliage = blendOver(sideFilm, foliageLight);
      const mainFoliage = blendOver(mainFilm, foliageLight);
      const sideSplitDark = blendOver(sideFilm, splitDark);
      const mainSplitMid = blendOver(mainFilm, splitMid);
      const mainSplitBright = blendOver(mainFilm, splitBright);

      const navFg = parseRgba(glassColors.nav.color);
      const titleFg = parseRgba(glassColors.title.color);
      const subFg = parseRgba(glassColors.sub.color);
      const presetFg = parseRgba(glassColors.preset.color);
      const hwFg = parseRgba(glassColors.hwVal.color);
      const utilFg = parseRgba(glassColors.utilVal.color);
      const btnFg = parseRgba(glassColors.primaryBtn.color);
      const btnBg = parseRgba(glassColors.primaryBtn.bg);

      const cr = {
        navFoliage: Number(contrast(navFg, sideFoliage).toFixed(2)),
        navDarkFoliage: Number(contrast(navFg, blendOver(sideFilm, foliageDark)).toFixed(2)),
        navSplitDark: Number(contrast(navFg, sideSplitDark).toFixed(2)),
        titleFoliage: Number(contrast(titleFg, mainFoliage).toFixed(2)),
        subFoliage: Number(contrast(subFg, mainFoliage).toFixed(2)),
        presetFoliage: Number(contrast(presetFg, mainFoliage).toFixed(2)),
        hwFoliage: Number(contrast(hwFg, mainFoliage).toFixed(2)),
        utilFoliage: Number(contrast(utilFg, mainFoliage).toFixed(2)),
        titleSplitMid: Number(contrast(titleFg, mainSplitMid).toFixed(2)),
        titleSplitBright: Number(contrast(titleFg, mainSplitBright).toFixed(2)),
        primaryBtn: Number(contrast(btnFg, btnBg).toFixed(2)),
      };
      report.checks[prefix + '-glass'] = {
        darkClass: glassColors.darkClass,
        hostGlass: glassColors.hostGlass,
        titleColor: glassColors.title.color,
        titleShadow: glassColors.title.shadow,
        contrasts: cr,
      };

      // Light ink (warm-white/light-gray) with restrained dark micro-shadow (no white halo!)
      check(relLum(titleFg) > 0.75 && relLum(navFg) > 0.75, `${prefix} active host-glass ink must be light`);
      check(!/255,\s*255,\s*255/.test(glassColors.title.shadow), `${prefix} must not have white halo text-shadow`);
      check(cr.navFoliage >= 4.5 && cr.navSplitDark >= 4.5, `${prefix} nav contrast ${cr.navFoliage}/${cr.navSplitDark}`);
      check(cr.titleFoliage >= 4.5 && cr.subFoliage >= 4.5 && cr.presetFoliage >= 4.5, `${prefix} main foliage contrast ${cr.titleFoliage}/${cr.subFoliage}/${cr.presetFoliage}`);
      check(cr.hwFoliage >= 4.5 && cr.utilFoliage >= 4.5, `${prefix} hardware/util contrast ${cr.hwFoliage}/${cr.utilFoliage}`);
      check(cr.titleSplitMid >= 4.5 && cr.titleSplitBright >= 3.0, `${prefix} split bright contrast ${cr.titleSplitMid}/${cr.titleSplitBright}`);
      check(cr.primaryBtn >= 4.5, `${prefix} primary button contrast ${cr.primaryBtn}`);

      check(stats.overflow<=0 && stats.hardware.height<250 && stats.tabs.y<58,prefix+' density');
      check(stats.figures.length===3 && stats.active==='2 柔雾',prefix+' data/QA');
      check(stats.nav==='none' && stats.paints.every(c=>c==='rgba(0, 0, 0, 0)'),prefix+' opaque backing');

      // 2. Mixed dark/bright split backdrop screenshot
      await wall(walls.split);
      await shot('split');

      // 3. Keyboard subnav check + preset 1
      await p.locator('.subnav button').first().focus();
      await p.keyboard.press('ArrowRight');
      await p.waitForSelector('.subnav[data-state="video:color"]');
      await p.keyboard.press('ArrowLeft');
      await p.waitForSelector('.video-page-title');
      await p.getByRole('button',{name:'1 轻透'}).click();
      await p.waitForSelector('.host-presets button:nth-of-type(2)[aria-pressed=true]');

      // 4. Preset 0 (实底) restores user's original light/dark theme cleanly
      await p.getByRole('button',{name:'实底',exact:true}).click();
      await p.waitForSelector('html:not(.tauri-frameless) .app-titlebar');
      await p.evaluate(()=>document.documentElement.style.removeProperty('background'));
      const preset0Colors = await sampleVisualColors(p);
      const p0TitleFg = parseRgba(preset0Colors.title.color);
      const p0Bg = parseRgba(preset0Colors.ambientBg);
      const p0Cr = Number(contrast(p0TitleFg, p0Bg).toFixed(2));
      report.checks[prefix + '-preset0'] = {
        darkClass: preset0Colors.darkClass,
        hostGlass: preset0Colors.hostGlass,
        titleColor: preset0Colors.title.color,
        ambientBg: preset0Colors.ambientBg,
        shadow: preset0Colors.title.shadow,
        contrast: p0Cr,
      };
      check(preset0Colors.hostGlass === '' && !preset0Colors.frameless, `${prefix} preset 0 clears hostGlass`);
      check(preset0Colors.title.shadow === 'none', `${prefix} preset 0 removes text-shadow`);
      check(p0Cr >= 7.0, `${prefix} preset 0 contrast ${p0Cr}`);
      if (theme === 'light') {
        check(relLum(p0Bg) > 0.8 && relLum(p0TitleFg) < 0.15, `${prefix} preset 0 restores light theme`);
      } else {
        check(relLum(p0Bg) < 0.08 && relLum(p0TitleFg) > 0.8, `${prefix} preset 0 restores dark theme`);
      }

      // Re-enable glass then test game-mode toggle restoration
      await p.getByRole('button',{name:'2 柔雾'}).click();
      await p.waitForSelector('html.tauri-frameless[data-host-glass="on"] .app-titlebar');
      await p.locator('.title-actions button[title*="游戏中自动"]').click();
      await p.waitForSelector('html.game-mode:not(.tauri-frameless)');
      const gameColors = await sampleVisualColors(p);
      const gTitleFg = parseRgba(gameColors.title.color);
      const gBg = parseRgba(gameColors.ambientBg);
      const gCr = Number(contrast(gTitleFg, gBg).toFixed(2));
      report.checks[prefix + '-gamemode'] = {
        darkClass: gameColors.darkClass,
        hostGlass: gameColors.hostGlass,
        titleColor: gameColors.title.color,
        ambientBg: gameColors.ambientBg,
        shadow: gameColors.title.shadow,
        contrast: gCr,
      };
      check(gameColors.hostGlass === '' && gameColors.gameMode && !gameColors.frameless, `${prefix} game-mode clears hostGlass`);
      check(gameColors.title.shadow === 'none', `${prefix} game-mode removes text-shadow`);
      check(gCr >= 7.0, `${prefix} game-mode contrast ${gCr}`);
      if (theme === 'light') {
        check(relLum(gBg) > 0.8 && relLum(gTitleFg) < 0.15, `${prefix} game-mode restores light theme`);
      } else {
        check(relLum(gBg) < 0.08 && relLum(gTitleFg) > 0.8, `${prefix} game-mode restores dark theme`);
      }
      await shot('off');
    } catch(error) { report.failures.push(prefix+' '+error.message); }
    finally { await p.context().close(); }
  }

  // 5. forced-colors: active check (no text-shadow, no filter, no host-glass ink hijack)
  for (const theme of ['light', 'dark']) {
    const p = await open(theme, 1240, 820, 'forced');
    try {
      await p.locator('.aq-rail nav [aria-label="游戏配置"]').click();
      await p.waitForSelector('.video-hw-specs');
      const fc = await sampleVisualColors(p);
      report.checks[`forced-${theme}`] = {
        shadow: fc.title.shadow,
        navShadow: fc.nav.shadow,
        ambientBg: fc.ambientBg,
      };
      check(fc.title.shadow === 'none' && fc.nav.shadow === 'none', `forced-${theme} must disable text-shadow`);
      check(fc.hostGlass === '' && !fc.frameless && await p.getByRole('button',{name:'2 柔雾'}).isDisabled(), `forced-${theme} must fail closed`);
    } catch (error) { report.failures.push(`forced-${theme} ${error.message}`); }
    finally { await p.context().close(); }
  }
} finally {
  await browser.close();
  writeFileSync(resolve(out,'results.json'),JSON.stringify(report,null,2));
}
assert.deepEqual(report.failures,[]);
