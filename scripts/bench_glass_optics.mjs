#!/usr/bin/env node
/**
 * Real pixel-diff & GPU performance benchmark for Liquid Glass 2.0 (Clear Optics).
 * Uses ONLY Node built-ins + local Vite + local Microsoft Edge via CDP.
 * Zero third-party installs, zero external network calls, zero wallpaper exfiltration.
 *
 * Usage:
 *   node scripts/bench_glass_optics.mjs --phase=before
 *   node scripts/bench_glass_optics.mjs --phase=after
 */
import { spawn } from 'node:child_process';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { tmpdir } from 'node:os';

const ROOT = resolve(import.meta.dirname, '..');
const EDGE_BIN = '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge';
const phaseArg = process.argv.find((a) => a.startsWith('--phase='));
const PHASE = phaseArg ? phaseArg.split('=')[1] : 'before';
const OUT_DIR = resolve(ROOT, 'glass-optics-screenshots-1230');

function getFreePort() {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
    s.on('error', rej);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Minimal pure-Node PNG decoder (supports 8-bit RGB/RGBA non-interlaced PNGs emitted by Chromium CDP)
function decodePng(buf) {
  let off = 8; // skip PNG signature
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idats = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth} colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const out = new Uint8Array(width * height * 4);
  const prev = new Uint8Array(stride);
  const curr = new Uint8Array(stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    for (let x = 0; x < stride; x++) {
      const byte = raw[pos++];
      const a = x >= bpp ? curr[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let val = byte;
      if (filter === 1) val = (byte + a) & 255;
      else if (filter === 2) val = (byte + b) & 255;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 255;
      else if (filter === 4) val = (byte + paeth(a, b, c)) & 255;
      curr[x] = val;
    }
    for (let px = 0; px < width; px++) {
      const dst = (y * width + px) * 4;
      const src = px * bpp;
      out[dst] = curr[src];
      out[dst + 1] = curr[src + 1];
      out[dst + 2] = curr[src + 2];
      out[dst + 3] = bpp === 4 ? curr[src + 3] : 255;
    }
    prev.set(curr);
  }
  return { width, height, data: out };
}

function luma(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function analyzeGlassPixels(bgPng, glassPng, rect, dpr, bezelPx = 12) {
  const bg = decodePng(bgPng);
  const gl = decodePng(glassPng);
  const x0 = Math.max(0, Math.round(rect.x * dpr));
  const y0 = Math.max(0, Math.round(rect.y * dpr));
  const x1 = Math.min(bg.width, Math.round((rect.x + rect.width) * dpr));
  const y1 = Math.min(bg.height, Math.round((rect.y + rect.height) * dpr));
  const bz = Math.max(4, Math.round(bezelPx * dpr));
  const margin = Math.max(2, Math.round(2 * dpr));

  const pxAt = (img, x, y) => {
    const i = (y * img.width + x) * 4;
    return [img.data[i], img.data[i + 1], img.data[i + 2]];
  };

  let centerCount = 0, centerRgbDiff = 0, centerLumaShift = 0;
  let darkCellCount = 0, darkCellWhiteVeil = 0;
  let bgGradCenter = 0, glGradCenter = 0;

  let edgeCount = 0, edgeRgbDiff = 0, edgeDispersionDelta = 0, edgeDispersionSamples = 0;
  let cornerSpecSum = 0, cornerSpecCount = 0;
  let midEdgeLumaSum = 0, midEdgeCount = 0;

  // Inner box (center, safely inside bezel)
  const cx0 = x0 + bz + margin;
  const cx1 = x1 - bz - margin;
  const cy0 = y0 + bz + margin;
  const cy1 = y1 - bz - margin;

  for (let y = y0 + margin; y < y1 - margin; y++) {
    for (let x = x0 + margin; x < x1 - margin; x++) {
      const [br, bgG, bb] = pxAt(bg, x, y);
      const [gr, gg, gb] = pxAt(gl, x, y);
      const diff = (Math.abs(gr - br) + Math.abs(gg - bgG) + Math.abs(gb - bb)) / 3;
      const bL = luma(br, bgG, bb);
      const gL = luma(gr, gg, gb);

      const dxEdge = Math.min(x - x0, x1 - 1 - x);
      const dyEdge = Math.min(y - y0, y1 - 1 - y);
      const dEdge = Math.min(dxEdge, dyEdge);

      if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) {
        centerCount++;
        centerRgbDiff += diff;
        centerLumaShift += (gL - bL);
        if (bL < 45) {
          darkCellCount++;
          darkCellWhiteVeil += Math.max(0, gL - bL);
        }
        // Horizontal + vertical gradient for sharpness retention
        if (x + 1 < cx1 && y + 1 < cy1) {
          const [brx, bgx, bbx] = pxAt(bg, x + 1, y);
          const [bry, bgy, bby] = pxAt(bg, x, y + 1);
          const [grx, ggx, gbx] = pxAt(gl, x + 1, y);
          const [gry, ggy, gby] = pxAt(gl, x, y + 1);
          bgGradCenter += Math.abs(luma(brx, bgx, bbx) - bL) + Math.abs(luma(bry, bgy, bby) - bL);
          glGradCenter += Math.abs(luma(grx, ggx, gbx) - gL) + Math.abs(luma(gry, ggy, gby) - gL);
        }
      } else if (dEdge >= margin && dEdge <= bz) {
        edgeCount++;
        edgeRgbDiff += diff;
        // Chromatic dispersion: compare R-B chroma spread increase on neutral/high-contrast crossings
        const bgChroma = Math.abs(br - bb);
        const glChroma = Math.abs(gr - gb);
        if (bgChroma < 20) {
          edgeDispersionSamples++;
          edgeDispersionDelta += Math.max(0, glChroma - bgChroma);
        }
        // Specular highlight: compare upper-left rim vs straight mid-side rim
        const relX = (x - x0) / Math.max(1, x1 - x0);
        const relY = (y - y0) / Math.max(1, y1 - y0);
        if (dEdge <= Math.max(3, Math.round(3 * dpr))) {
          if ((relX < 0.18 && relY < 0.18) || (relX > 0.82 && relY > 0.82)) {
            cornerSpecSum += (gL - bL);
            cornerSpecCount++;
          } else if (relX > 0.4 && relX < 0.6) {
            midEdgeLumaSum += (gL - bL);
            midEdgeCount++;
          }
        }
      }
    }
  }

  const cMean = centerCount ? centerRgbDiff / centerCount : 0;
  const eMean = edgeCount ? edgeRgbDiff / edgeCount : 0;
  return {
    centerPixels: centerCount,
    edgePixels: edgeCount,
    centerMeanRgbDiff: +cMean.toFixed(2),
    centerLumaShift: +(centerCount ? centerLumaShift / centerCount : 0).toFixed(2),
    centerWhiteVeilOnDark: +(darkCellCount ? darkCellWhiteVeil / darkCellCount : 0).toFixed(2),
    centerSharpnessRatio: +(bgGradCenter > 1 ? glGradCenter / bgGradCenter : 0).toFixed(3),
    edgeMeanRgbDiff: +eMean.toFixed(2),
    edgeToCenterDiffRatio: +(eMean / Math.max(cMean, 1.0)).toFixed(2),
    edgeChromaDispersionDelta: +(edgeDispersionSamples ? edgeDispersionDelta / edgeDispersionSamples : 0).toFixed(2),
    edgeCornerSpecularLift: +(cornerSpecCount ? cornerSpecSum / cornerSpecCount : 0).toFixed(2),
    edgeMidRimLumaShift: +(midEdgeCount ? midEdgeLumaSum / midEdgeCount : 0).toFixed(2),
  };
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
  }
  connect() {
    return new Promise((res, rej) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener('open', () => res());
      this.ws.addEventListener('error', rej);
      this.ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: r, reject: j } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) j(new Error(msg.error.message));
          else r(msg.result);
        }
      });
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  }
  async screenshot(clip) {
    const params = { format: 'png', fromSurface: true };
    if (clip) params.clip = { ...clip, scale: 1 };
    const { data } = await this.send('Page.captureScreenshot', params);
    return Buffer.from(data, 'base64');
  }
  close() {
    this.ws?.close();
  }
}

const INSTRUMENT_SCRIPT = `
(() => {
  const stats = {
    webgl2Contexts: 0,
    webglDrawCalls: 0,
    rafCallbacks: 0,
    rafFrameDeltas: [],
    errors: [],
    lastRafTs: 0,
    measuring: false,
  };
  window.__GLASS_BENCH__ = stats;
  window.addEventListener('error', (e) => stats.errors.push(String(e.message || e)));
  window.addEventListener('unhandledrejection', (e) => stats.errors.push(String(e.reason || e)));

  const origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, attrs) {
    if (window.__FORCE_NO_WEBGL2__ && (type === 'webgl2' || type === 'webgl')) return null;
    const ctx = origGetContext.call(this, type, attrs);
    if (type === 'webgl2' && ctx) {
      stats.webgl2Contexts++;
      const origDrawArrays = ctx.drawArrays.bind(ctx);
      ctx.drawArrays = (...args) => { stats.webglDrawCalls++; return origDrawArrays(...args); };
      const origDrawElements = ctx.drawElements.bind(ctx);
      ctx.drawElements = (...args) => { stats.webglDrawCalls++; return origDrawElements(...args); };
    }
    return ctx;
  };

  const origRaf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => origRaf((ts) => {
    if (stats.measuring) {
      stats.rafCallbacks++;
      if (stats.lastRafTs) stats.rafFrameDeltas.push(ts - stats.lastRafTs);
      stats.lastRafTs = ts;
    }
    return cb(ts);
  });
})();
`;

// Inject a crisp local self-made high-frequency checkerboard + color grid + diagonals directly into .gemini-ambient
const INJECT_GRID_SCRIPT = `
(() => {
  const ambient = document.querySelector('.gemini-ambient');
  if (!ambient) return false;
  let canvas = document.getElementById('__bench-hf-grid');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = '__bench-hf-grid';
    canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:0;pointer-events:none;';
    ambient.prepend(canvas);
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  // High-frequency 24px checkerboard + colorful spectrum bands + crisp 1px grid + 45deg diagonals
  const cell = 24;
  for (let y = 0; y < h; y += cell) {
    for (let x = 0; x < w; x += cell) {
      const alt = ((x / cell) + (y / cell)) % 2 === 0;
      ctx.fillStyle = alt ? '#f8fafc' : '#111827';
      ctx.fillRect(x, y, cell, cell);
    }
  }
  // Vivid chromatic stripes along vertical bands to test edge refraction & dispersion
  const bands = [
    { x: 0, w: 80, color: 'rgba(6, 182, 212, 0.34)' },
    { x: 80, w: 80, color: 'rgba(244, 63, 94, 0.32)' },
    { x: 160, w: 90, color: 'rgba(245, 158, 11, 0.34)' },
    { x: 250, w: 90, color: 'rgba(99, 102, 241, 0.32)' },
  ];
  for (const b of bands) {
    ctx.fillStyle = b.color;
    ctx.fillRect(b.x, 0, b.w, h);
  }
  // Horizontal vivid band behind the bottom Dock as well
  const grad = ctx.createLinearGradient(0, h - 110, w, h);
  grad.addColorStop(0, 'rgba(6, 182, 212, 0.42)');
  grad.addColorStop(0.35, 'rgba(244, 63, 94, 0.40)');
  grad.addColorStop(0.7, 'rgba(245, 158, 11, 0.42)');
  grad.addColorStop(1, 'rgba(99, 102, 241, 0.42)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, h - 110, w, 110);

  // Crisp 2px diagonal lines across the whole viewport
  ctx.strokeStyle = '#00f5d4';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let d = -h; d < w + h; d += 48) {
    ctx.moveTo(d, 0);
    ctx.lineTo(d + h, h);
  }
  ctx.stroke();

  // Make .app-scroll transparent so the high-frequency grid shows through behind Dock too
  const main = document.querySelector('.app-scroll');
  if (main) main.style.opacity = '0.08';

  // Force GlassLayer snapshot refresh by firing resize + scroll
  window.dispatchEvent(new Event('resize'));
  return true;
})();
`;

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {}
    await sleep(200);
  }
  throw new Error(`Server did not become ready at ${url}`);
}

async function openTab(cdpPort, url, { width, height, dpr = 1, beforeScript = '' }) {
  const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
  const target = targets.find((t) => t.type === 'page') || targets[0];
  const client = new CDPClient(target.webSocketDebuggerUrl);
  await client.connect();
  await client.send('Page.enable');
  await client.send('Runtime.enable');
  await client.send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: dpr, mobile: false,
  });
  await client.send('Page.addScriptToEvaluateOnNewDocument', {
    source: INSTRUMENT_SCRIPT + '\n' + beforeScript,
  });
  await client.send('Page.navigate', { url });
  await sleep(1400);
  return client;
}

async function measureSurface(client, { name, selector, hideForegroundSelector, bezelPx, dpr = 1, savePrefix }) {
  await client.eval(INJECT_GRID_SCRIPT);
  await sleep(500);

  const info = await client.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      rect: { x: r.left, y: r.top, width: r.width, height: r.height },
      hasGlassReady: el.hasAttribute('data-glass-ready'),
      hasGlassHost: el.hasAttribute('data-glass-host'),
      canvasCount: el.querySelectorAll('canvas').length,
      backdropFilter: cs.backdropFilter,
      glassMode: document.documentElement.dataset.glassMode || '',
      theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
    };
  })()`);
  if (!info || info.rect.width < 10) return { name, missing: true };

  // 1. Composite screenshot (with text/icons visible)
  const compositePng = await client.screenshot();
  if (savePrefix) await writeFile(resolve(OUT_DIR, `${savePrefix}-composite.png`), compositePng);

  // 2. Pure optical glass screenshot (hide foreground text/buttons only, keep glass canvas + lens + mist!)
  await client.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    for (const c of el.querySelectorAll(${JSON.stringify(hideForegroundSelector)})) {
      c.dataset.__prevVis = c.style.visibility;
      c.style.visibility = 'hidden';
    }
  })()`);
  await sleep(150);
  const pureGlassPng = await client.screenshot();
  if (savePrefix) await writeFile(resolve(OUT_DIR, `${savePrefix}-pureglass.png`), pureGlassPng);

  // 3. Pure background reference screenshot (hide the entire glass host)
  await client.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    el.dataset.__prevHostVis = el.style.visibility;
    el.style.visibility = 'hidden';
  })()`);
  await sleep(150);
  const bgOnlyPng = await client.screenshot();

  // Restore visibility
  await client.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    el.style.visibility = el.dataset.__prevHostVis || '';
    for (const c of el.querySelectorAll(${JSON.stringify(hideForegroundSelector)})) {
      c.style.visibility = c.dataset.__prevVis || '';
    }
  })()`);
  await sleep(150);

  const optics = analyzeGlassPixels(bgOnlyPng, pureGlassPng, info.rect, dpr, bezelPx);
  return { name, ...info, optics };
}

async function run() {
  await mkdir(OUT_DIR, { recursive: true });
  const vitePort = await getFreePort();
  const cdpPort = await getFreePort();
  const userDataDir = resolve(tmpdir(), `edge-glass-bench-${Date.now()}`);

  const vite = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const edge = spawn(EDGE_BIN, [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  const url = `http://127.0.0.1:${vitePort}/`;
  const report = { phase: PHASE, timestamp: new Date().toISOString(), results: {} };

  try {
    await waitForServer(url, 20000);
    await waitForServer(`http://127.0.0.1:${cdpPort}/json/version`, 15000);

    // ---- 1. Desktop 1440x900: ApexRail (Light & Dark) + Width Transition + Idle RAF ----
    const client = await openTab(cdpPort, url, { width: 1440, height: 900, dpr: 1 });
    await client.eval(`localStorage.setItem('apex-theme', 'light'); document.documentElement.classList.remove('dark');`);
    await sleep(300);

    report.results.railLight = await measureSurface(client, {
      name: 'ApexRail (Light)',
      selector: '.aq-rail',
      hideForegroundSelector: ':scope > :not(canvas):not(.aq-lens)',
      bezelPx: 14,
      savePrefix: `${PHASE}-rail-light`,
    });

    // Measure idle RAF for 1000ms while completely static
    await sleep(700);
    const idleMetrics = await client.eval(`(async () => {
      const s = window.__GLASS_BENCH__;
      const drawStart = s.webglDrawCalls;
      s.rafCallbacks = 0;
      s.rafFrameDeltas = [];
      s.lastRafTs = 0;
      s.measuring = true;
      await new Promise(r => setTimeout(r, 1000));
      s.measuring = false;
      return {
        idleRafCallbacks1s: s.rafCallbacks,
        idleDrawCalls1s: s.webglDrawCalls - drawStart,
        webgl2Contexts: s.webgl2Contexts,
        errors: s.errors.slice(),
      };
    })()`);
    report.results.idleDesktop = idleMetrics;

    // Measure ApexRail compact <-> expanded width transition & GPU frame times
    const widthTransition = await client.eval(`(async () => {
      const s = window.__GLASS_BENCH__;
      const rail = document.querySelector('.aq-rail');
      const toggle = rail?.querySelector('.aq-head button');
      if (!rail || !toggle) return { missing: true };
      const widths = [];
      const drawStart = s.webglDrawCalls;
      s.rafCallbacks = 0;
      s.rafFrameDeltas = [];
      s.lastRafTs = 0;
      s.measuring = true;
      const wBefore = Math.round(rail.getBoundingClientRect().width);
      toggle.click();
      const t0 = performance.now();
      while (performance.now() - t0 < 550) {
        widths.push(Math.round(rail.getBoundingClientRect().width));
        await new Promise(r => setTimeout(r, 25));
      }
      const wCompact = Math.round(rail.getBoundingClientRect().width);
      toggle.click();
      const t1 = performance.now();
      while (performance.now() - t1 < 550) {
        widths.push(Math.round(rail.getBoundingClientRect().width));
        await new Promise(r => setTimeout(r, 25));
      }
      s.measuring = false;
      const wAfter = Math.round(rail.getBoundingClientRect().width);
      const deltas = s.rafFrameDeltas.filter(d => d > 0 && d < 200).sort((a, b) => a - b);
      const avgMs = deltas.length ? deltas.reduce((a, b) => a + b, 0) / deltas.length : 0;
      const p95Ms = deltas.length ? deltas[Math.floor(deltas.length * 0.95)] : 0;
      return {
        wBefore, wCompact, wAfter,
        uniqueWidthsSampled: [...new Set(widths)].length,
        activeRafCallbacks: s.rafCallbacks,
        activeDrawCalls: s.webglDrawCalls - drawStart,
        avgFrameMs: +avgMs.toFixed(2),
        p95FrameMs: +p95Ms.toFixed(2),
        webgl2Contexts: s.webgl2Contexts,
      };
    })()`);
    report.results.railWidthTransition = widthTransition;

    // Dark mode ApexRail
    await client.eval(`document.documentElement.classList.add('dark'); window.dispatchEvent(new Event('resize'));`);
    await sleep(400);
    report.results.railDark = await measureSurface(client, {
      name: 'ApexRail (Dark)',
      selector: '.aq-rail',
      hideForegroundSelector: ':scope > :not(canvas):not(.aq-lens)',
      bezelPx: 14,
      savePrefix: `${PHASE}-rail-dark`,
    });

    // ---- 2. Dock (960x720 where LiquidGlassDock is visible, Light & Dark) ----
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 960, height: 720, deviceScaleFactor: 1, mobile: false,
    });
    await client.eval(`document.documentElement.classList.remove('dark'); window.dispatchEvent(new Event('resize'));`);
    await sleep(600);

    report.results.dockLight = await measureSurface(client, {
      name: 'LiquidGlassDock (Light)',
      selector: 'nav.liquid-glass-pill',
      hideForegroundSelector: ':scope > :not(canvas):not(.dock-mist)',
      bezelPx: 10,
      savePrefix: `${PHASE}-dock-light`,
    });

    // Dock pill width/spring move test + idle check
    const dockMotion = await client.eval(`(async () => {
      const s = window.__GLASS_BENCH__;
      const dock = document.querySelector('nav.liquid-glass-pill');
      const lens = dock?.querySelector('.liquid-glass-lens');
      const btns = [...(dock?.querySelectorAll('button[data-tab]') || [])];
      if (!dock || !lens || btns.length < 3) return { missing: true };
      const drawStart = s.webglDrawCalls;
      s.rafCallbacks = 0;
      s.rafFrameDeltas = [];
      s.lastRafTs = 0;
      s.measuring = true;
      const lensSamples = [];
      btns[2].click();
      const t0 = performance.now();
      while (performance.now() - t0 < 450) {
        const r = lens.getBoundingClientRect();
        lensSamples.push({ x: Math.round(r.left), w: Math.round(r.width) });
        await new Promise(r => setTimeout(r, 20));
      }
      btns[0].click();
      await new Promise(r => setTimeout(r, 450));
      s.measuring = false;
      const deltas = s.rafFrameDeltas.filter(d => d > 0 && d < 200).sort((a, b) => a - b);
      const avgMs = deltas.length ? deltas.reduce((a, b) => a + b, 0) / deltas.length : 0;
      const p95Ms = deltas.length ? deltas[Math.floor(deltas.length * 0.95)] : 0;
      // Wait and verify idle RAF returns to 0
      await new Promise(r => setTimeout(r, 600));
      s.rafCallbacks = 0;
      const idleDrawStart = s.webglDrawCalls;
      s.measuring = true;
      await new Promise(r => setTimeout(r, 800));
      s.measuring = false;
      return {
        distinctPillPositions: new Set(lensSamples.map(p => p.x)).size,
        minPillWidth: Math.min(...lensSamples.map(p => p.w)),
        maxPillWidth: Math.max(...lensSamples.map(p => p.w)),
        activeDrawCalls: s.webglDrawCalls - drawStart,
        avgFrameMs: +avgMs.toFixed(2),
        p95FrameMs: +p95Ms.toFixed(2),
        idleRafAfter800ms: s.rafCallbacks,
        idleDrawCallsAfter800ms: s.webglDrawCalls - idleDrawStart,
        webgl2Contexts: s.webgl2Contexts,
      };
    })()`);
    report.results.dockMotion = dockMotion;

    await client.eval(`document.documentElement.classList.add('dark'); window.dispatchEvent(new Event('resize'));`);
    await sleep(400);
    report.results.dockDark = await measureSurface(client, {
      name: 'LiquidGlassDock (Dark)',
      selector: 'nav.liquid-glass-pill',
      hideForegroundSelector: ':scope > :not(canvas):not(.dock-mist)',
      bezelPx: 10,
      savePrefix: `${PHASE}-dock-dark`,
    });

    // ---- 3. Mode & Fallback Checks (Game Mode, Reduced Motion, Reduced Transparency) ----
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
    });
    await sleep(300);

    // Game mode
    const gameModeCheck = await client.eval(`(async () => {
      document.documentElement.classList.add('game-mode');
      await new Promise(r => setTimeout(r, 300));
      const s = window.__GLASS_BENCH__;
      s.rafCallbacks = 0;
      const d0 = s.webglDrawCalls;
      s.measuring = true;
      await new Promise(r => setTimeout(r, 500));
      s.measuring = false;
      const lens = document.querySelector('.aq-lens');
      const rail = document.querySelector('.aq-rail');
      const out = {
        glassReady: rail?.hasAttribute('data-glass-ready') ?? false,
        lensBackdropFilter: lens ? getComputedStyle(lens).backdropFilter : 'none',
        idleRafInGameMode: s.rafCallbacks,
        drawCallsInGameMode: s.webglDrawCalls - d0,
      };
      document.documentElement.classList.remove('game-mode');
      return out;
    })()`);
    report.results.gameModeCheck = gameModeCheck;

    // Reduced transparency
    await client.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
    });
    await sleep(350);
    report.results.reducedTransparencyCheck = await client.eval(`(() => {
      const rail = document.querySelector('.aq-rail');
      const lens = document.querySelector('.aq-lens');
      return {
        glassMode: document.documentElement.dataset.glassMode,
        railGlassCanvas: rail?.querySelectorAll('canvas').length ?? 0,
        lensBackdropFilter: lens ? getComputedStyle(lens).backdropFilter : 'none',
      };
    })()`);

    // Reduced motion
    await client.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-transparency', value: 'no-preference' },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ],
    });
    await sleep(350);
    report.results.reducedMotionCheck = await client.eval(`(() => {
      const rail = document.querySelector('.aq-rail');
      return {
        railTransitionDuration: rail ? getComputedStyle(rail).transitionDuration : '',
      };
    })()`);
    await client.send('Emulation.setEmulatedMedia', { features: [] });
    client.close();

    // ---- 4. WebView / No-WebGL2 Fallback Check (fresh navigation with WebGL2 disabled) ----
    const fbClient = await openTab(cdpPort, url, {
      width: 1440, height: 900, dpr: 1,
      beforeScript: 'window.__FORCE_NO_WEBGL2__ = true;',
    });
    await sleep(400);
    report.results.noWebglFallback = await fbClient.eval(`(() => {
      const rail = document.querySelector('.aq-rail');
      const lens = document.querySelector('.aq-lens');
      return {
        webgl2Contexts: window.__GLASS_BENCH__.webgl2Contexts,
        errors: window.__GLASS_BENCH__.errors.slice(),
        railGlassReady: rail?.hasAttribute('data-glass-ready') ?? false,
        lensVisible: lens ? getComputedStyle(lens).display !== 'none' : false,
        lensBg: lens ? getComputedStyle(lens).backgroundColor : '',
      };
    })()`);
    fbClient.close();

    await writeFile(resolve(OUT_DIR, `metrics-${PHASE}.json`), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    edge.kill('SIGKILL');
    vite.kill('SIGKILL');
    await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
