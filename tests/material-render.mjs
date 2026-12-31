// Run after the Vite build. No server, downloads or real IPC. Optional env vars
// PW_MODULE (absolute Playwright/Core entry), EDGE_PATH, MATERIAL_OUT.
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const dist = resolve('dist'), out = resolve(process.env.MATERIAL_OUT || 'material-render');
const origin = 'http://127.0.0.1:49187';
const walls = {
  black: '#000', white: '#fff', gray: '#808080',
  checker: 'repeating-conic-gradient(white 0 25%,black 0 50%) 0 0 / 32px 32px',
  foliage: 'radial-gradient(ellipse at 24% 36%, #558143, transparent 30%), radial-gradient(ellipse at 68% 85%, #1c5960, transparent 52%), linear-gradient(155deg,#5c7045,#11251a 58%,#102832)',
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
const report = { scope:'Edge CSS, simulated OS backgrounds and Tauri IPC. No DWM.', version:browser.version(), views:{}, failures:[] };
const check = (condition, message) => { if (!condition) report.failures.push(message); };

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
  mockWindows('main');
  mockConvertFileSrc();
  mockIPC((cmd,args) => {
    switch (cmd) {
      case 'plugin:window|is_maximized': return false;
      case 'plugin:window|set_effects': if (mode==='failed' && args.value) throw Error('disabled'); return;
      case 'set_main_native_glass': return mode !== 'failed' && args.enable;
      case 'get_game_process_status': return {running:false};
      case 'get_system_restore_report': return {hasIssues:false,failures:[]};
      case 'get_tracker_status': return null;
      case 'get_system_utilization': return {cpuPercent:null,ramPercent:null,gpuPercent:null,sampledAtMs:Date.now()};
      case 'get_videoconfig_state': return {config:{'setting.gamma':'1'},path:'QA/videoconfig.txt',exists:true,readOnly:true,backups:[],hasInitialBackup:false};
      case 'list_steam_accounts': return {accounts:[],steamRunning:false};
      case 'get_hardware_info': return null;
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
    if(['native','classic'].includes(mode)) await p.waitForSelector('html.tauri-frameless .app-titlebar');
    else if(!phone) await p.waitForSelector('html[data-glass-mode=off]:not(.tauri-frameless) .app-titlebar');
    await p.evaluate(()=>document.fonts.ready);
    return p;
  } catch(e) { await context.close(); throw e; }
}

// Compare computed foreground paint with pixels captured with only glyphs and
// SVGs hidden. Sample inside visible line boxes, omitting borders and corners.
// This is a regression screen. It cannot certify antialiasing, charts or all states.
async function measure({back,alpha}) {
  async function pixels(data) {
    const img=new Image(); img.src='data:image/png;base64,'+data; await img.decode();
    const canvas=document.createElement('canvas'); canvas.width=img.width; canvas.height=img.height;
    if(img.width!==innerWidth || img.height!==innerHeight) throw Error('Expected 1:1 CSS pixels');
    const ctx=canvas.getContext('2d'); ctx.drawImage(img,0,0);
    return ctx.getImageData(0,0,img.width,img.height).data;
  }
  const bg=await pixels(back), surface=await pixels(alpha);
  const color=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
  const lum=rgb=>rgb.slice(0,3).reduce((sum,c,i)=>{
    const v=c/255;
    return sum+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  },0);
  const rows=[];
  function sample(el,box,label,icon) {
    const style=getComputedStyle(el);
    if(style.visibility!=='visible'||box.width<=1||box.height<=1) return;
    let opacity=1;
    for(let a=el;a;a=a.parentElement) {
      const s=getComputedStyle(a); opacity*=+s.opacity;
      if(!opacity || s.clipPath==='inset(50%)' || a.classList.contains('sr-only') && a.offsetWidth<=1) return;
    }
    const x=box.left+box.width/2,y=box.top+box.height/2;
    const hit=document.elementFromPoint(x,y);
    if(!hit || !(hit.contains(el)||el.contains(hit)||hit.closest('button')?.contains(el))) return;
    color.clearRect(0,0,1,1); color.fillStyle=style.color; color.fillRect(0,0,1,1);
    const rgb=Array.from(color.getImageData(0,0,1,1).data);
    opacity*=rgb[3]/255;
    const size=parseFloat(style.fontSize);
    const target=icon||size>=24||(+style.fontWeight>=700&&size>=18.67)?3:4.5;
    let ratio=Infinity,minAlpha=255;
    for(let j=Math.max(0,Math.floor(y-box.height*.25));j<=Math.min(innerHeight-1,Math.floor(y+box.height*.25));j+=2)
      for(let i=Math.max(0,Math.floor(x-box.width*.44));i<=Math.min(innerWidth-1,Math.floor(x+box.width*.44));i+=2) {
        const n=4*(j*innerWidth+i), wall=[bg[n],bg[n+1],bg[n+2]];
        minAlpha=Math.min(minAlpha,surface[n+3]);
        const a=lum(wall), b=lum(wall.map((v,k)=>v+(rgb[k]-v)*opacity));
        ratio=Math.min(ratio,(Math.max(a,b)+.05)/(Math.min(a,b)+.05));
      }
    rows.push({label,icon,size,weight:style.fontWeight,ink:style.color,x:Math.round(x),y:Math.round(y),
      ratio,target,minAlpha:minAlpha/255,disabled:!!el.closest(':disabled,[aria-disabled=true]')});
  }
  const walker=document.createTreeWalker(document.querySelector('.gemini-ambient'),NodeFilter.SHOW_TEXT);
  for(let n=walker.nextNode();n;n=walker.nextNode()) {
    if(!n.data.trim() || n.parentElement.closest('svg,option,script,style')) continue;
    const r=document.createRange();r.selectNodeContents(n);
    for(const b of r.getClientRects()) sample(n.parentElement,b,n.data.trim().slice(0,32),false);
  }
  for(const svg of document.querySelectorAll('.gemini-ambient svg.lucide'))
    sample(svg,svg.getBoundingClientRect(),svg.getAttribute('class'),true);
  let plates=0,clear=0,blue=0;
  for(let i=0;i<surface.length;i+=4) {
    if(surface[i+3]>=128) plates++;
    if(surface[i+3]<=55) clear++;
    if(i<innerWidth*8 && surface[i+2]>surface[i]+32 && surface[i+2]>surface[i+1]+20 && surface[i+3]>20) blue++;
  }
  return {plateFraction:4*plates/surface.length,thinFraction:4*clear/surface.length,blue,rows};
}

const shot=(p,name)=>p.screenshot({path:resolve(out,name+'.png'),animations:'disabled'});
const setWall=(p,wall)=>p.evaluate(value=>{
  const s=document.documentElement.style;
  if(value) s.setProperty('background',value,'important'); else s.removeProperty('background');
},wall);

async function audit(p,name,keys) {
  await setWall(p,null);
  const hide='body * { -webkit-text-fill-color:transparent!important; text-shadow:none!important } body svg { visibility:hidden!important }';
  const mask=await p.addStyleTag({content:hide});
  const alpha=(await p.screenshot({omitBackground:true,animations:'disabled',path:resolve(out,name+'-surface.png')})).toString('base64');
  await mask.evaluate(e=>e.remove());
  for(const key of keys) {
    const id=name+'-'+key;
    await setWall(p,walls[key]);
    await shot(p,id);
    const h=await p.addStyleTag({content:hide});
    const back=(await p.screenshot({animations:'disabled'})).toString('base64');
    await h.evaluate(e=>e.remove());
    const result=await p.evaluate(measure,{alpha,back});
    report.views[id]=result;
    const bad=result.rows.filter(r=>r.ratio<r.target||r.minAlpha<.5);
    result.lowOrBare=bad.length;
    check(!bad.length,id+' low contrast or missing local coverage: '+bad.map(r=>r.label).join(', '));
    check(!result.blue,id+' blue pixels in top two rows');
    if(name.endsWith('-home')) {
      check(result.thinFraction>.45,id+' insufficient low-tint space');
      check(result.rows.filter(r=>r.icon).length>=20 && result.rows.filter(r=>!r.icon).length>=40,id+' incomplete sample');
      for(const label of ['小水怪实验室','地图与练枪','一键切换画面','免费开源，请勿付费','快速检索','个人排位指标'])
        check(result.rows.some(r=>r.label===label),id+' missing '+label);
    }
  }
}

async function geometry(p,id,mode) {
  const stats=await p.evaluate(()=>{
    const rect=s=>document.querySelector(s)?.getBoundingClientRect().toJSON();
    const main=document.querySelector('.app-scroll');
    return {width:innerWidth,overflow:Math.max(main.scrollWidth-main.clientWidth,document.documentElement.scrollWidth-innerWidth),
      rail:rect('.aq-rail'),title:rect('.app-titlebar'),row:rect('.aq-rail nav button'),launcher:rect('.apex-launcher-start'),
      dock:rect('.liquid-glass-pill'),targets:[...document.querySelectorAll('.dock-tabs button')].map(e=>[e.offsetWidth,e.offsetHeight]),
      film:document.documentElement.classList.contains('tauri-frameless'),mode:document.documentElement.dataset.glassMode,
      canvas:getComputedStyle(document.querySelector('.gemini-ambient')).backgroundColor};
  });
  report.views[id]=stats;
  check(!stats.overflow,id+' overflow');
  if(mode==='phone') {
    check(!stats.rail?.width && stats.dock?.width>0 && !stats.film,id+' mobile navigation');
    check(stats.targets.length===8 && stats.targets.every(([w,h])=>w>=44&&h>=44),id+' touch targets');
  } else if(mode==='native') {
    const fraction=stats.rail.width/stats.width;
    check(fraction>=.226&&fraction<=.236&&!stats.dock.width&&stats.title.height===36&&stats.row.height===32,id+' geometry');
    check(stats.launcher.width===176&&stats.launcher.height===36,id+' launcher');
  } else if(mode!=='classic') {
    check(!stats.film&&stats.mode==='off'&&/^rgb\(/.test(stats.canvas),id+' opaque fallback');
  }
  await shot(p,id);
}

async function tabTo(p,selector,id) {
  for(let i=0;i<25;i++) {
    await p.keyboard.press('Tab');
    if(await p.evaluate(sel=>document.activeElement.matches(sel),selector)) {
      const state=await p.evaluate(()=>{
        const e=document.activeElement,s=getComputedStyle(e),r=e.getBoundingClientRect();
        return {visible:e.matches(':focus-visible'),outline:s.outline,ring:parseFloat(s.outlineWidth),offset:s.outlineOffset,
          exposed:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
      });
      report.views[id]=state;
      check(state.visible&&state.ring>=2&&state.exposed,id+' keyboard focus');
      await shot(p,id); return;
    }
  }
  throw Error('Tab could not reach '+selector);
}

async function run(theme,width,height,mode) {
  const id=[theme,width,mode].join('-');
  let p;
  try {
    p=await open(theme,width,height,mode);
    if(['classic','native'].includes(mode)) await setWall(p,walls.foliage);
    await geometry(p,id,mode);
    if(mode==='phone') {
      await p.locator('.home-search-btn').tap();
      await p.waitForSelector('[role=dialog] input:focus');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.home-search-btn:focus');
      await p.locator('.dock-tabs [aria-label="游戏配置"]').tap();
      await p.waitForSelector('.video-page-title');
      await geometry(p,id+'-video',mode);
    }
    if(mode==='forced') await tabTo(p,'.aq-search',id+'-focus');
    if(mode==='classic') await audit(p,id+'-sidebar',[theme==='dark'?'white':'black']);
    if(mode!=='native'||width!==1280) return;
    await audit(p,theme+'-home',Object.keys(walls));
    await tabTo(p,'.aq-search',id+'-focus');
    await p.keyboard.press('Enter');
    await p.waitForSelector('[role=dialog] input:focus');
    await shot(p,id+'-search');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.aq-search:focus');
    await tabTo(p,'.aq-rail nav [aria-label="游戏配置"]',id+'-row-focus');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.video-page-title');
    await p.waitForSelector('.video-btn-primary:enabled');
    await p.keyboard.press('Tab'); // move focus away from the selected row
    await audit(p,theme+'-video',[theme==='dark'?'white':'black','foliage']);
    await p.locator('.aq-head button').click();
    await p.waitForSelector('.aq-rail[data-compact=true]');
    await p.mouse.move(800,4);
    await shot(p,id+'-compact');
    await p.locator('.app-status button[aria-pressed]').click();
    await p.waitForSelector('html.game-mode[data-glass-mode=off]:not(.tauri-frameless)');
    await setWall(p,null);
    await geometry(p,id+'-game','game');
  } catch(e) { check(false,id+' '+e.message); }
  finally { await p?.context().close(); }
}

try {
  for(const t of ['dark','light']) {
    for(const [w,h] of [[1280,800],[960,640],[930,639]]) await run(t,w,h,'native');
    for(const w of [360,390]) await run(t,w,844,'phone');
    for(const m of ['forced','classic','off','failed']) await run(t,1280,800,m);
  }
} finally {
  await browser.close();
  writeFileSync(resolve(out,'results.json'),JSON.stringify(report,null,2));
}
assert.deepEqual(report.failures,[]);
console.log('Offline Edge CSS checks passed. No native composition tested.');
