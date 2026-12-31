import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const mic = { kind: 'audioinput', deviceId: 'usb', label: 'USB Mic', groupId: 'g1' };
const playback = { kind: 'audiooutput', deviceId: 'play', label: 'CABLE Input (VB-Audio Virtual Cable)' };
const capture = { kind: 'audioinput', deviceId: 'rec', label: 'CABLE Output (VB-Audio Virtual Cable)' };
const devices = [mic, playback, capture];

// No real microphones, speakers, native IPC, storage, or changes to production flags.
async function fixture(t, enabled = false, render = false) {
  const calls = [], tracks = [], contexts = [], gains = [];
  const status = { supported: true, defaultMicName: mic.label, defaultMicId: 'native-usb',
    virtualMicFound: true, virtualMicName: capture.label, lastError: null };
  const fx = { devices, calls, status, tracks, contexts, gains, sampleByte: 128 };
  class Context extends EventTarget {
    state = 'suspended';
    currentTime = 0;
    destination = {};
    constructor() { super(); contexts.push(this); }
    async setSinkId(id) { calls.push(['sink', id]); this.sinkId = id; }
    async resume() { this.state = 'running'; }
    async close() { this.state = 'closed'; }
    node() {
      const param = { value: 1, setTargetAtTime(n) { this.value = n; } };
      return {
        connect() {}, disconnect() {}, gain: param, Q: param, frequency: param,
        getByteTimeDomainData(buf) { buf.fill(fx.sampleByte); },
      };
    }
    createGain = () => { const n = this.node(); gains.push(n); return n; };
    createBiquadFilter = this.node;
    createMediaStreamSource = this.node;
    createWaveShaper = this.node;
    createAnalyser = this.node;
  }
  fx.Context = Context;
  const media = {
    enumerateDevices: async () => fx.devices,
    async getUserMedia({ audio }) {
      const id = audio.deviceId?.exact;
      calls.push(['open', id]);
      const track = Object.assign(new EventTarget(), {
        label: mic.label, readyState: 'live',
        getSettings: () => ({ deviceId: id || 'default', groupId: 'g1' }),
        stop() { this.readyState = 'ended'; },
      });
      tracks.push(track);
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    },
  };
  fx.media = media;
  if (render) {
    // Observe the real button and invoke its handlers without a browser or microphone.
    globalThis.bolinReact = {
      Fragment, createElement(type, props, ...children) {
        if (type === 'button' && props?.['aria-describedby'] === 'bolin-guidance') fx.control = props;
        if (type === 'button' && children[0] === '清除 APO 增益') fx.clear = props;
        return createElement(type, props, ...children);
      }
    };
    t.after(() => { delete globalThis.bolinReact; });
  }
  const server = await createServer({
    configFile: false, esbuild: { jsx: 'transform', jsxFactory: 'bolinReact.createElement', jsxFragment: 'bolinReact.Fragment' },
    optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null },
    plugins: enabled ? [{ name: 'test-bolin', enforce: 'pre', load(id) {
      if (id.endsWith('/feature-flags.json')) return JSON.stringify({
        ...JSON.parse(readFileSync(id, 'utf8')), micGainAndApo: true,
      });
    } }] : [],
  });
  t.after(async () => {
    fx.unbindEscape?.();
    await fx.session?.stopBolinEngine();
    await server.close();
    delete globalThis.window;
    delete navigator.mediaDevices;
  });
  const { bridge } = await server.ssrLoadModule('/src/lib/tauriBridge.ts');
  if (render) {
    const { MysteryToolsPage } = await server.ssrLoadModule('/src/pages/MysteryToolsPage.tsx');
    fx.render = (section = 'bolin') => renderToStaticMarkup(createElement(MysteryToolsPage, { section }));
  }
  const events = new EventTarget();
  globalThis.window = Object.assign(events, {
    AudioContext: Context, setTimeout, clearTimeout, setInterval, clearInterval,
    __TAURI_INTERNALS__: { invoke: async (command, args) => {
      calls.push([command, args]);
      if (command === 'get_mic_status') return { ...status };
      if (command === 'apply_apo_bolin') status.apoActive = true;
      if (command === 'clear_apo_bolin') status.apoActive = false;
      if (command === 'set_mic_boost') status.boosted = args.enabled;
      if (command === 'switch_default_mic_to_virtual') {
        status.virtualMicSwitched = args.enabled;
        status.defaultMicName = args.enabled ? capture.label : mic.label;
        if (fx.switchError && args.enabled) throw Error('部分切换失败');
        if (fx.restoreError && !args.enabled) throw Error('设备离线');
      }
      return { ...status };
    } },
  });
  navigator.mediaDevices = media;
  fx.session = await server.ssrLoadModule('/src/lib/bolinSession.ts');
  fx.bindEscape = (await server.ssrLoadModule('/src/hooks/useBolinEscape.ts')).bindBolinEscape;
  fx.state = fx.session.getBolinSessionState;
  fx.bridge = bridge;
  return fx;
}

test('实用小工具 → bolin之声 renders a visible start control, missing endpoints and return after switching tabs', async t => {
  const f = await fixture(t, false, true);
  f.devices = [mic];
  assert.match(f.render(), /开启 bolin之声/);
  assert.equal(f.control.disabled, false);
  await f.control.onClick();
  assert.match(f.state().lastRouteError, /CABLE Output/);
  assert.match(f.render(), /role="alert"[^>]*>[^<]*CABLE Input/);
  assert.equal(f.tracks.length, 0);
  f.devices = devices;
  await f.control.onClick();
  assert.match(f.render(), /停止并还原/);
  assert.doesNotMatch(f.render('metals'), /停止并还原/);
  assert.equal(f.tracks[0].readyState, 'live');
  assert.match(f.render(), /正在发送到 CABLE Input/);
  assert.equal(f.state().gameInput, capture.label);
  assert.deepEqual(f.calls.filter(([name]) => name !== 'get_mic_status'), [['open','usb'],['sink','play']]);
  await f.session.setBolinBypassed(true);
  assert.match(f.render(), /原声旁路中/);
  await f.control.onClick();
  assert.equal(f.tracks[0].readyState, 'ended');
  assert.equal(f.contexts[0].state, 'closed');
  assert.equal(f.state().sendingToVirtual, false);
});

const tick = () => new Promise(setImmediate);

async function deviceFixture(t) {
  const f = await fixture(t, false, true);
  const events = new EventTarget();
  f.media.addEventListener = events.addEventListener.bind(events);
  f.change = () => events.dispatchEvent(new Event('devicechange'));
  t.after(f.session.subscribeBolinSession(() => {}));
  return f;
}

for (const muted of [false, true]) {
  test(`first click waits for the superseding devicechange status (${muted ? "muted" : "healthy"})`, async t => {
    const f = await deviceFixture(t);
    if (muted) await f.session.refreshBolinMicStatus();
    f.status.muted = muted;
    const gate = Promise.withResolvers();
    const get = f.bridge.getMicStatus;
    let reads = 0;
    f.bridge.getMicStatus = async () => {
      const status = await get();
      if (++reads === 2) await gate.promise;
      return status;
    };
    f.render();
    const start = f.control.onClick();
    f.change();
    await tick();
    const before = [f.state().busy, f.tracks.length];
    gate.resolve();
    await start;
    assert.deepEqual(before, ['starting', 0]);
    assert.equal(f.state().active, !muted);
    assert.equal(f.tracks.length, muted ? 0 : 1);
    if (muted) assert.match(f.state().lastRouteError, /静音/);
    await f.session.stopBolinEngine();
  });
}

test('repeated devicechange waits for the latest enumeration and ignores late older results', async t => {
  const f = await deviceFixture(t);
  const older = Promise.withResolvers();
  const latest = Promise.withResolvers();
  let reads = 0;
  f.media.enumerateDevices = async () => {
    if (++reads === 2) return older.promise;
    if (reads === 3) return latest.promise;
    return devices;
  };
  f.render();
  const start = f.control.onClick();
  f.change();
  f.change();
  await tick();
  assert.equal(f.tracks.length, 0);
  latest.resolve(devices);
  await start;
  older.resolve([]);
  await tick();
  assert.equal(f.state().active, true);
  assert.equal(f.tracks.length, 1);
  assert.equal(f.state().inputDevices.length, 2);
});

for (const status of [false, true]) {
  test(`cancel during the latest (${status ? "native status" : "enumeration"})`, async t => {
    const f = await deviceFixture(t);
    const gate = Promise.withResolvers();
    const target = status ? f.bridge : f.media;
    const method = status ? 'getMicStatus' : 'enumerateDevices';
    const read = target[method];
    let reads = 0;
    target[method] = async () => ++reads === 2 ? gate.promise : read();
    f.render();
    const start = f.control.onClick();
    f.change();
    await tick();
    assert.equal(f.state().busy, 'starting');
    f.render();
    await f.control.onClick();
    await start;
    assert.equal(f.tracks.length, 0);
    f.render();
    await f.control.onClick();
    gate.resolve(status ? { ...f.status, muted: true } : []);
    await tick();
    assert.equal(f.state().active, true);
    assert.equal(f.tracks.length, 1);
    assert.equal(f.state().micStatus.muted, undefined);
    await f.session.stopBolinEngine();
  });
}

test('Esc on publication of the latest status cancels before the start continuation can capture', async t => {
  const f = await deviceFixture(t);
  globalThis.document = { querySelector: () => null, querySelectorAll: () => [] };
  t.after(() => { delete globalThis.document; });
  f.unbindEscape = f.bindEscape(false);
  const gate = Promise.withResolvers();
  const get = f.bridge.getMicStatus;
  let reads = 0;
  f.bridge.getMicStatus = async () => {
    if (++reads === 2) await gate.promise;
    return get();
  };
  t.after(f.session.subscribeBolinSession(s => {
    if (s.busy === 'starting' && s.micStatus && s.inputDevices.length) {
      window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    }
  }));
  f.render();
  const start = f.control.onClick();
  f.change();
  await tick();
  assert.equal(f.state().busy, 'starting');
  gate.resolve();
  await start;
  await tick();
  assert.equal(f.state().busy, null);
  assert.equal(f.state().active, false);
  assert.equal(f.tracks.length, 0);
});

test('devicechange during sink binding blocks activation until the latest mute check', async t => {
  const f = await deviceFixture(t);
  const gate = Promise.withResolvers();
  const get = f.bridge.getMicStatus;
  f.bridge.getMicStatus = async () => {
    if (f.status.muted) await gate.promise;
    return get();
  };
  const bind = f.Context.prototype.setSinkId;
  f.Context.prototype.setSinkId = async function (id) {
    await bind.call(this, id);
    f.status.muted = true;
    f.change();
  };
  f.render();
  const start = f.control.onClick();
  await tick();
  assert.equal(f.state().busy, 'starting');
  assert.equal(f.state().sendingToVirtual, false);
  gate.resolve();
  await start;
  assert.equal(f.state().active, false);
  assert.equal(f.tracks[0].readyState, 'ended');
  assert.match(f.state().lastRouteError, /静音/);
});

test('a failed latest native read cannot authorize capture from a cached status', async t => {
  const f = await deviceFixture(t);
  await f.session.refreshBolinMicStatus();
  f.bridge.getMicStatus = async () => { throw Error('检测失败'); };
  f.render();
  await f.control.onClick();
  assert.equal(f.tracks.length, 0);
  assert.match(f.state().lastRouteError, /检测失败/);
});

test('Esc and the card retry native restoration independently while close remains pending', async t => {
  const f = await fixture(t, false, true);
  globalThis.document = { querySelector: () => null, querySelectorAll: () => [] };
  t.after(() => { delete globalThis.document; });
  f.unbindEscape = f.bindEscape(false);
  const escape = () => window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  f.render();
  await f.control.onClick();
  const close = Promise.withResolvers();
  let closes = 0;
  f.contexts[0].close = () => { closes++; return close.promise; };
  f.status.virtualMicSwitched = true;
  f.status.defaultMicName = capture.label;
  await f.session.refreshBolinMicStatus();
  const attempts = () => f.calls.filter(([name]) => name === 'switch_default_mic_to_virtual').length;
  const published = [];
  t.after(f.session.subscribeBolinSession(s => published.push(s)));
  f.restoreError = true;
  escape();
  await tick();
  assert.equal(f.tracks[0].readyState, 'ended');
  assert.equal(published.at(-1).restorePending, true);
  assert.match(published.at(-1).lastRouteError, /设备离线/);
  assert.match(f.render(), /重试还原/);
  assert.equal(f.control.disabled, false);
  f.unbindEscape();
  f.unbindEscape = f.bindEscape(true);
  escape();
  await tick();
  assert.equal(attempts(), 1);
  f.unbindEscape();
  f.unbindEscape = f.bindEscape(false);
  escape();
  escape();
  await tick();
  assert.equal(attempts(), 2);
  assert.equal(f.state().restorePending, true);
  await f.session.refreshBolinMicStatus();
  f.restoreError = false;
  f.render();
  await f.control.onClick();
  assert.equal(attempts(), 3);
  assert.equal(published.at(-1).restorePending, false);
  assert.equal(f.state().lastRouteError, null);
  assert.equal(f.state().busy, 'stopping');
  f.render();
  assert.equal(f.control.disabled, true);
  await f.session.startBolinEngine();
  assert.equal(f.tracks.length, 1);
  assert.equal(closes, 1);
  close.resolve();
  await tick();
  assert.equal(f.state().busy, null);
  assert.equal(attempts(), 3);
});

test('close finishing during a retry keeps startup locked until the native write settles', async t => {
  const f = await fixture(t, false, true);
  f.render();
  await f.control.onClick();
  const close = Promise.withResolvers();
  const write = Promise.withResolvers();
  f.contexts[0].close = () => close.promise;
  f.status.virtualMicSwitched = true;
  await f.session.refreshBolinMicStatus();
  f.restoreError = true;
  const stop = f.session.stopBolinEngine();
  await tick();
  f.restoreError = false;
  const restore = f.bridge.switchDefaultMicToVirtual;
  f.bridge.switchDefaultMicToVirtual = async enabled => {
    await write.promise;
    return restore(enabled);
  };
  f.render();
  const retry = f.control.onClick();
  close.resolve();
  await tick();
  assert.equal(f.state().busy, 'stopping');
  await f.session.startBolinEngine();
  assert.equal(f.tracks.length, 1);
  write.resolve();
  await Promise.all([retry, stop]);
  assert.equal(f.state().busy, null);
  assert.equal(f.state().restorePending, false);
  await f.session.startBolinEngine();
  assert.equal(f.state().active, true);
});

test('app Esc after leaving Bolin respects one modal per press and ignores closed or exiting nodes', async t => {
  const f = await fixture(t, false, true);
  let dialog = null;
  globalThis.document = {
    querySelector: selector => selector === 'dialog[open]' && dialog?.open ? dialog : null,
    querySelectorAll: selector => selector === '[role="dialog"][aria-modal="true"]' && dialog ? [dialog] : [],
  };
  t.after(() => { delete globalThis.document; });
  const press = (options = {}) => window.dispatchEvent(Object.assign(
    new Event('keydown', { cancelable: true }), { key: 'Escape', ...options },
  ));
  const idle = async () => {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.state().busy, null);
  };
  f.unbindEscape = f.bindEscape(false);
  for (const tagName of ['DIALOG', 'DIV']) {
    await f.session.startBolinEngine();
    assert.doesNotMatch(f.render('metals'), /停止并还原/);
    const track = f.tracks.at(-1);
    const context = f.contexts.at(-1);
    dialog = {
      tagName,
      open: true,
      hasAttribute: name => name === 'data-exiting' && tagName === 'DIV' && !dialog.open,
    };
    window.addEventListener('keydown', () => { dialog.open = false; }, { once: true });
    press();
    assert.equal(dialog.open, false);
    assert.equal(f.state().active, true);
    press({ repeat: true });
    press({ isComposing: true });
    press({ key: 'Enter' });
    assert.equal(track.readyState, 'live');
    press();
    assert.equal(track.readyState, 'ended');
    assert.equal(context.state, 'closed');
    press();
    await idle();
    assert.equal(f.state().active, false);
    dialog = null;
  }
  await f.session.startBolinEngine();
  await f.session.setBolinBypassed(true);
  f.unbindEscape();
  f.unbindEscape = f.bindEscape(true);
  press();
  assert.equal(f.state().bypassed, true);
  f.unbindEscape();
  f.unbindEscape = f.bindEscape(false);
  press();
  await idle();
  assert.equal(f.tracks.at(-1).readyState, 'ended');
  assert.equal(f.state().bypassed, false);
});

test('an open Radix popover owns Esc, but a closed popover waiting for animation does not', async t => {
  const f = await fixture(t);
  let open = true;
  globalThis.document = {
    querySelector: selector => selector === '[role="dialog"][data-state="open"]' && open ? {} : null,
    querySelectorAll: () => [],
  };
  t.after(() => { delete globalThis.document; });
  f.unbindEscape = f.bindEscape(false);
  await f.session.startBolinEngine();
  const press = () => window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  window.addEventListener('keydown', () => { open = false; }, { once: true });
  press();
  assert.equal(f.tracks[0].readyState, 'live');
  press();
  assert.equal(f.tracks[0].readyState, 'ended');
});

test('Esc cancels pending capture and a late track cannot revive a stopped session', async t => {
  const f = await fixture(t);
  f.unbindEscape = f.bindEscape(false);
  globalThis.document = { querySelector: () => null, querySelectorAll: () => [] };
  t.after(() => { delete globalThis.document; });
  const pending = Promise.withResolvers();
  const ready = Promise.withResolvers();
  const open = f.media.getUserMedia;
  f.media.getUserMedia = async args => {
    ready.resolve();
    await pending.promise;
    return open(args);
  };
  const start = f.session.startBolinEngine();
  await ready.promise;
  window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  assert.equal(f.state().busy, 'stopping');
  pending.resolve();
  await start;
  assert.equal(f.state().active, false);
  assert.equal(f.tracks[0].readyState, 'ended');
  assert.equal(f.contexts.length, 0);
});

test('beforeunload restores the mocked default and boost once', async t => {
  const f = await fixture(t, true);
  await f.session.setBolinBoost(true);
  f.session.updateBolinConfig({ autoSwitchDefaultMic: true });
  await f.session.startBolinEngine();
  window.dispatchEvent(new Event('beforeunload'));
  window.dispatchEvent(new Event('beforeunload'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.state().busy, null);
  assert.equal(f.status.virtualMicSwitched, false);
  assert.equal(f.status.boosted, false);
  assert.equal(f.tracks[0].readyState, 'ended');
  assert.equal(f.contexts[0].state, 'closed');
  assert.deepEqual(f.calls.filter(([, args]) => args?.enabled === false).map(([name]) => name),
    ['switch_default_mic_to_virtual', 'set_mic_boost']);
});

test('rejects remote, ambiguous, single-ended and default aliases before opening microphone', async t => {
  const f = await fixture(t);
  for (const bad of [
    [mic,capture], [mic,playback], [mic,capture,{ ...playback, deviceId: 'default' }],
    [...devices,{ ...capture, deviceId: 'second' }], [mic,capture,{ ...playback,label:'ToDesk '+playback.label }],
  ]) {
    f.devices = bad;
    await assert.rejects(f.session.startBolinEngine(), /VB-Cable/);
  }
  f.devices = devices;
  f.status.defaultMicName = capture.label;
  await assert.rejects(f.session.startBolinEngine(), /回授/);
  f.session.updateBolinConfig({ inputId: 'rec' });
  await assert.rejects(f.session.startBolinEngine(), /回授/);
  assert.equal(f.tracks.length, 0);
});

test('permission-gated enumeration pins the physical input before binding output, dropouts stop the session', async t => {
  const f = await fixture(t);
  f.media.enumerateDevices = async () => f.tracks.length ? devices : [];
  await f.session.startBolinEngine();
  assert.deepEqual(f.calls.slice(-3), [['open',undefined], ['open','usb'], ['sink','play']]);
  assert.equal(f.tracks[0].readyState, 'ended');
  f.session.updateBolinConfig({ outputMode: 'local' });
  assert.equal(f.state().resolvedRoute, 'cable');
  f.media.enumerateDevices = async () => [mic,playback];
  await f.session.refreshBolinDevices();
  assert.equal(f.state().active, false);
  assert.match(f.state().lastRouteError, /断开/);
  assert.equal(f.tracks[1].readyState, 'ended');
});

test('missing sink support, failed sink switch and mismatched sink cannot send to speakers', async t => {
  const f = await fixture(t);
  for (const bind of [undefined, async () => { throw Error('sink rejected'); }, async () => {}]) {
    f.Context.prototype.setSinkId = bind;
    await assert.rejects(f.session.startBolinEngine(), /WebView2|sink rejected|扬声器/);
    assert.equal(f.state().sendingToVirtual, false);
    assert.equal(f.state().active, false);
    assert.ok(f.tracks.every(track => track.readyState === 'ended'));
    assert.ok(f.contexts.every(ctx => ctx.state === 'closed'));
  }
  await assert.rejects(f.session.playBolinTestTone(), /VB-Cable/);
});

test('browser cannot report game output, local preview is explicit, limited and never switches defaults', async t => {
  const f = await fixture(t);
  delete window.__TAURI_INTERNALS__;
  await assert.rejects(f.session.startBolinEngine(), /Windows/);
  f.session.updateBolinConfig({ outputMode: 'local', safeLimiter: false });
  await f.session.startBolinEngine();
  assert.equal(f.state().config.safeLimiter, true);
  assert.equal(f.state().resolvedRoute, 'local');
  assert.equal(f.state().sendingToVirtual, false);
  assert.equal(f.state().gameInput, '');
  assert.deepEqual(f.calls, [['open',undefined],['open','usb']]);
});

test('stop during permission prompt disposes late microphone without activating', async t => {
  const f = await fixture(t);
  const pending = Promise.withResolvers();
  const ready = Promise.withResolvers();
  const open = f.media.getUserMedia;
  f.media.getUserMedia = async args => { ready.resolve(); await pending.promise; return open(args); };
  const start = f.session.startBolinEngine();
  await ready.promise;
  await f.session.stopBolinEngine();
  pending.resolve();
  await start;
  assert.equal(f.state().active, false);
  assert.equal(f.tracks[0].readyState, 'ended');
  assert.equal(f.contexts.length, 0);
});

test('opt-in auto-switch follows sink confirmation, bypass restores defaults and boost, failed restore is retryable', async t => {
  const f = await fixture(t, true);
  await f.session.setBolinBoost(true);
  f.session.updateBolinConfig({ autoSwitchDefaultMic: true });
  await f.session.startBolinEngine();
  assert.deepEqual(f.calls.slice(-2), [['sink','play'], ['switch_default_mic_to_virtual',{enabled:true,captureName:capture.label}]]);
  await f.session.setBolinBypassed(true);
  assert.equal(f.status.boosted, false);
  assert.equal(f.status.virtualMicSwitched, false);
  await f.session.setBolinBypassed(false);
  assert.equal(f.status.virtualMicSwitched, true);
  f.restoreError = true;
  await f.session.stopBolinEngine();
  assert.equal(f.state().restorePending, true);
  assert.match(f.state().lastRouteError, /设备离线/);
  f.restoreError = false;
  await f.session.stopBolinEngine();
  assert.equal(f.state().restorePending, false);
  f.switchError = true;
  await assert.rejects(f.session.startBolinEngine(), /部分切换失败/);
  assert.equal(f.status.virtualMicSwitched, false);
  assert.equal(f.state().active, false);
});

test('APO requires permission, writes only the native default, restores on bypass, failure and stop', async t => {
  const f = await fixture(t, true);
  f.status.apoInstalled = true;
  f.session.updateBolinConfig({ outputMode: 'apo' });
  await f.session.startBolinEngine();
  assert.equal(f.calls.at(-1)[1].params.deviceId, 'native-usb');
  assert.equal(f.status.apoActive, true);
  assert.equal(f.tracks.length, 0);
  await f.session.setBolinBypassed(true);
  assert.equal(f.status.apoActive, false);
  await f.session.setBolinBypassed(false);
  await f.session.stopBolinEngine();
  assert.equal(f.status.apoActive, false);
  f.bridge.applyApoBolin = async () => { throw Error('写入失败'); };
  await assert.rejects(f.session.startBolinEngine(), /写入失败/);
  assert.equal(f.state().active, false);
  assert.equal(f.calls.at(-1)[0], 'clear_apo_bolin');
});

test('muted endpoints and blocked APO never open a microphone or issue gated writes', async t => {
  const f = await fixture(t);
  f.status.cableError = 'CABLE Output 已静音';
  await assert.rejects(f.session.startBolinEngine(), /CABLE Output 已静音/);
  f.status.cableError = null;
  f.status.volumePercent = 0;
  await assert.rejects(f.session.startBolinEngine(), /级别/);
  f.status.apoInstalled = true;
  f.session.updateBolinConfig({ outputMode: 'apo' });
  await assert.rejects(f.session.startBolinEngine(), /未开放 APO/);
  assert.ok(f.calls.every(([name]) => name === 'get_mic_status'));
  assert.equal(f.tracks.length, 0);
});

test('permission denial explains recovery, and binding loss immediately disconnects', async t => {
  const f = await fixture(t);
  const open = f.media.getUserMedia;
  f.media.getUserMedia = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
  await assert.rejects(f.session.startBolinEngine(), /Denied/);
  assert.match(f.state().lastRouteError, /允许桌面应用访问麦克风/);
  f.media.getUserMedia = open;
  await f.session.redetectBolinDevices();
  assert.equal(f.state().lastRouteError, null);
  await f.session.startBolinEngine();
  const ctx = f.contexts[0];
  ctx.sinkId = '';
  ctx.dispatchEvent(new Event('sinkchange'));
  assert.equal(f.state().sendingToVirtual, false);
  assert.equal(f.tracks[0].readyState, 'ended');
  assert.match(f.state().lastRouteError, /输出设备已变化/);
});

test('beforeunload during native switch waits for the late switch before restoring it', async t => {
  const f = await fixture(t, true);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const done = Promise.withResolvers();
  const switchDefault = f.bridge.switchDefaultMicToVirtual;
  f.bridge.switchDefaultMicToVirtual = async (enable, name) => {
    if (enable) { entered.resolve(); await release.promise; }
    return switchDefault(enable, name);
  };
  f.session.updateBolinConfig({ autoSwitchDefaultMic: true });
  const start = f.session.startBolinEngine();
  await entered.promise;
  const unsubscribe = f.session.subscribeBolinSession(s => {
    if (!s.busy && !s.active) done.resolve();
  });
  window.dispatchEvent(new Event('beforeunload'));
  assert.equal(f.tracks[0].readyState, 'ended');
  release.resolve();
  await Promise.all([start, done.promise]);
  unsubscribe();
  assert.equal(f.state().active, false);
  assert.equal(f.status.virtualMicSwitched, false);
  assert.deepEqual(f.calls.slice(-2).map(c => c[1].enabled), [true, false]);
});

test('double start opens once and a cancelled prompt returning after restart only stops its own track', async t => {
  const f = await fixture(t, false, true);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const open = f.media.getUserMedia;
  let requests = 0;
  f.media.getUserMedia = async args => {
    if (++requests === 1) {
      entered.resolve();
      await release.promise;
    }
    return open(args);
  };
  f.render();
  const first = f.control.onClick();
  const duplicate = f.control.onClick();
  await entered.promise;
  assert.equal(requests, 1);
  await f.session.stopBolinEngine();
  await f.session.startBolinEngine();
  release.resolve();
  await Promise.all([first, duplicate]);
  assert.equal(requests, 2);
  assert.deepEqual(f.tracks.map(track => track.readyState), ['live', 'ended']);
  assert.equal(f.contexts.length, 1);
  assert.equal(f.state().active, true);
  await f.session.stopBolinEngine();
  assert.equal(f.tracks[0].readyState, 'ended');
});

test('input removal while binding the sink cancels startup before switching the default', async t => {
  const f = await fixture(t, true);
  f.session.updateBolinConfig({ autoSwitchDefaultMic: true });
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const bind = f.Context.prototype.setSinkId;
  f.Context.prototype.setSinkId = async function (id) {
    entered.resolve();
    await release.promise;
    await bind.call(this, id);
  };
  const start = f.session.startBolinEngine();
  await entered.promise;
  f.devices = [playback, capture];
  await f.session.refreshBolinDevices();
  release.resolve();
  await start;
  assert.equal(f.tracks[0].readyState, 'ended');
  assert.equal(f.state().active, false);
  assert.equal(f.calls.some(([name]) => name === 'switch_default_mic_to_virtual'), false);
});

test('a default device change during APO apply cancels startup and clears after the late write', async t => {
  const f = await fixture(t, true);
  f.status.apoInstalled = true;
  f.session.updateBolinConfig({ outputMode: 'apo' });
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const apply = f.bridge.applyApoBolin;
  f.bridge.applyApoBolin = async params => {
    entered.resolve();
    await release.promise;
    return apply(params);
  };
  const start = f.session.startBolinEngine();
  await entered.promise;
  f.status.defaultMicId = 'other';
  const refresh = f.session.refreshBolinMicStatus();
  await new Promise(resolve => setImmediate(resolve));
  release.resolve();
  await Promise.all([start, refresh]);
  assert.equal(f.state().active, false);
  assert.equal(f.status.apoActive, false);
  assert.deepEqual(f.calls.slice(-2).map(([name]) => name), ['apply_apo_bolin', 'clear_apo_bolin']);
});

test('a pending AudioContext close cannot delay restoring the default mic or allow a second startup', async t => {
  const f = await fixture(t, true);
  f.session.updateBolinConfig({ autoSwitchDefaultMic: true });
  await f.session.startBolinEngine();
  const release = Promise.withResolvers();
  const ctx = f.contexts[0];
  const close = ctx.close;
  ctx.close = async () => {
    await release.promise;
    await close.call(ctx);
  };
  const stop = f.session.stopBolinEngine();
  await f.session.startBolinEngine();
  await new Promise(resolve => setImmediate(resolve));
  const switched = f.status.virtualMicSwitched;
  const busy = f.state().busy;
  release.resolve();
  await stop;
  assert.equal(switched, false);
  assert.equal(busy, 'stopping');
  assert.equal(f.tracks.length, 1);
  assert.equal(f.tracks[0].readyState, 'ended');
  assert.equal(ctx.state, 'closed');
});

test('manual APO clear finishes before a new session can apply its settings', async t => {
  const f = await fixture(t, true, true);
  f.status.apoInstalled = true;
  await f.session.refreshBolinMicStatus();
  f.session.updateBolinConfig({ outputMode: 'apo' });
  f.render();
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const clear = f.bridge.clearApoBolin;
  f.bridge.clearApoBolin = async () => {
    entered.resolve();
    await release.promise;
    return clear();
  };
  f.clear.onClick();
  await entered.promise;
  const start = f.session.startBolinEngine();
  await new Promise(resolve => setImmediate(resolve));
  release.resolve();
  await start;
  assert.equal(f.status.apoActive, true);
  assert.equal(f.state().active, true);
  assert.deepEqual(f.calls.map(([name]) => name).filter(name => name.endsWith('_apo_bolin')),
    ['clear_apo_bolin', 'apply_apo_bolin']);
});

test('a status read begun before an APO write cannot overwrite the confirmed result', async t => {
  const f = await fixture(t, true);
  f.status.apoInstalled = true;
  f.session.updateBolinConfig({ outputMode: 'apo' });
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const apply = f.bridge.applyApoBolin;
  f.bridge.applyApoBolin = async params => {
    entered.resolve();
    await release.promise;
    return apply(params);
  };
  const start = f.session.startBolinEngine();
  await entered.promise;
  const read = Promise.withResolvers();
  const beforeWrite = { ...f.status, apoActive: false };
  f.bridge.getMicStatus = () => read.promise;
  const refresh = f.session.refreshBolinMicStatus();
  release.resolve();
  await start;
  read.resolve(beforeWrite);
  await refresh;
  assert.equal(f.state().micStatus.apoActive, true);
});

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('duplicate stopBolinEngine shares the in-flight restore promise instead of returning early', async t => {
  const f = await fixture(t, true);
  f.status.apoInstalled = true;
  f.session.updateBolinConfig({ outputMode: 'apo' });
  await f.session.startBolinEngine();
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const clear = f.bridge.clearApoBolin;
  let clearCalls = 0;
  f.bridge.clearApoBolin = async () => {
    clearCalls++;
    entered.resolve();
    await release.promise;
    return clear();
  };
  const stop1 = f.session.stopBolinEngine();
  await entered.promise;
  let stop2Done = false;
  const stop2 = f.session.stopBolinEngine().then(() => { stop2Done = true; });
  await tick();
  assert.equal(stop2Done, false, 'second stopBolinEngine must await the in-flight restore promise');
  assert.equal(clearCalls, 1, 'duplicate stop must not trigger a second clear_apo_bolin');
  release.resolve();
  await Promise.all([stop1, stop2]);
  assert.equal(stop2Done, true);
  assert.equal(clearCalls, 1);
  assert.equal(f.state().busy, null);
  assert.equal(f.status.apoActive, false);
});

test('hung APO native write reports stalled restoration in finite time without concurrent clear or fake recovery', async t => {
  const f = await fixture(t, true, true);
  f.session.setBolinRestoreStallTimeoutMs?.(25);
  f.status.apoInstalled = true;
  f.session.updateBolinConfig({ outputMode: 'apo' });
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const apply = f.bridge.applyApoBolin;
  let applyCalls = 0;
  f.bridge.applyApoBolin = async params => {
    applyCalls++;
    entered.resolve();
    await release.promise;
    return apply(params);
  };
  const start = f.session.startBolinEngine();
  await entered.promise;
  let stop1Done = false;
  let stop2Done = false;
  const stop1 = f.session.stopBolinEngine().then(() => { stop1Done = true; });
  const stop2 = f.session.stopBolinEngine().then(() => { stop2Done = true; });
  try {
    await delay(60);
    assert.equal(stop1Done, false, 'stop must not fake completion via Promise.race while native write is hung');
    assert.equal(stop2Done, false, 'duplicate stop must stay pending while native write is hung');
    assert.equal(f.state().busy, 'stopping');
    assert.equal(f.state().restoreStalled, true);
    assert.match(f.state().lastRouteError || '', /还原尚未完成，等待原生操作结束/);
    f.media.enumerateDevices = async () => { throw Error('设备枚举失败'); };
    await f.session.refreshBolinDevices();
    assert.match(f.state().lastRouteError || '', /还原尚未完成，等待原生操作结束/);
    assert.match(f.state().lastRouteError || '', /不要重启|不要.*手动修改/);
    f.media.enumerateDevices = async () => f.devices;
    const html = f.render();
    assert.match(html, /等待原生操作结束/);
    assert.equal(f.control.disabled, true);
    assert.equal(f.calls.some(([name]) => name === 'clear_apo_bolin'), false,
      'must not run clear_apo_bolin concurrently before the hung native write settles');
    await f.session.startBolinEngine();
    await f.session.setBolinBoost(true);
    await assert.rejects(f.session.clearBolinApo(), /请先停止并完成还原/);
    assert.equal(applyCalls, 1, 'hung state must block new APO writes');
    assert.equal(f.calls.some(([name]) => name === 'set_mic_boost'), false, 'hung state must block boost writes');
  } finally {
    release.resolve();
    await Promise.allSettled([start, stop1, stop2]);
  }
});

for (const outcome of ['success', 'failure']) {
  test(`late-returning APO write (${outcome}) runs sequential clear_apo_bolin and allows restart`, async t => {
    const f = await fixture(t, true);
    f.session.setBolinRestoreStallTimeoutMs?.(25);
    f.status.apoInstalled = true;
    f.session.updateBolinConfig({ outputMode: 'apo' });
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const apply = f.bridge.applyApoBolin;
    f.bridge.applyApoBolin = async params => {
      entered.resolve();
      await release.promise;
      if (outcome === 'failure') throw Error('晚返回 APO 写入失败');
      return apply(params);
    };
    const start = f.session.startBolinEngine();
    await entered.promise;
    const stop = f.session.stopBolinEngine();
    await delay(60);
    assert.equal(f.state().restoreStalled, true);
    assert.equal(f.calls.some(([name]) => name === 'clear_apo_bolin'), false);
    release.resolve();
    await Promise.allSettled([start, stop]);
    assert.equal(f.state().restoreStalled, false);
    assert.equal(f.state().restorePending, false);
    assert.equal(f.state().busy, null);
    assert.equal(f.state().active, false);
    assert.equal(f.status.apoActive, false);
    assert.equal(f.state().lastRouteError, null);
    const apoCalls = f.calls.map(([name]) => name).filter(name => name.endsWith('_apo_bolin'));
    assert.equal(apoCalls.at(-1), 'clear_apo_bolin');
    if (outcome === 'success') assert.deepEqual(apoCalls.slice(-2), ['apply_apo_bolin', 'clear_apo_bolin']);
    f.bridge.applyApoBolin = apply;
    await f.session.startBolinEngine();
    assert.equal(f.state().active, true);
    assert.equal(f.status.apoActive, true);
  });
}

test('late-returning APO write followed by clear_apo_bolin failure stays retryable and blocks restart until restored', async t => {
  const f = await fixture(t, true, true);
  f.session.setBolinRestoreStallTimeoutMs?.(25);
  f.status.apoInstalled = true;
  f.session.updateBolinConfig({ outputMode: 'apo' });
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const apply = f.bridge.applyApoBolin;
  const clear = f.bridge.clearApoBolin;
  f.bridge.applyApoBolin = async params => {
    entered.resolve();
    await release.promise;
    return apply(params);
  };
  let failClear = true;
  f.bridge.clearApoBolin = async () => {
    if (failClear) throw Error('config.txt 无写权限');
    return clear();
  };
  const start = f.session.startBolinEngine();
  await entered.promise;
  const stop = f.session.stopBolinEngine();
  await delay(60);
  assert.equal(f.state().restoreStalled, true);
  release.resolve();
  await Promise.allSettled([start, stop]);
  assert.equal(f.state().restoreStalled, false);
  assert.equal(f.state().restorePending, true);
  assert.equal(f.state().busy, null);
  assert.match(f.state().lastRouteError || '', /无写权限/);
  assert.match(f.render(), /重试还原/);
  assert.equal(f.control.disabled, false);
  f.bridge.applyApoBolin = apply;
  const beforeRestartCalls = f.calls.filter(([name]) => name === 'apply_apo_bolin').length;
  await f.session.startBolinEngine();
  assert.equal(f.state().active, false);
  assert.equal(f.calls.filter(([name]) => name === 'apply_apo_bolin').length, beforeRestartCalls);
  failClear = false;
  f.render();
  await f.control.onClick();
  assert.equal(f.state().restorePending, false);
  assert.equal(f.state().lastRouteError, null);
  assert.equal(f.status.apoActive, false);
  await f.session.startBolinEngine();
  assert.equal(f.state().active, true);
});

test('feature-flags.json keeps micGainAndApo disabled by default', () => {
  const flags = JSON.parse(readFileSync(new URL('../feature-flags.json', import.meta.url), 'utf8'));
  assert.equal(flags.micGainAndApo, false);
});

test('CE-01: preflight rejects unplugged saved inputId and missing physical default before getUserMedia', async t => {
  const f = await fixture(t, false, true);
  await f.session.redetectBolinDevices();
  f.session.updateBolinConfig({ inputId: 'unplugged-usb' });
  assert.match(f.session.bolinPreflight() || '', /不可用|重新选择/);
  await assert.rejects(f.session.startBolinEngine(), /不可用|重新选择/);
  assert.equal(f.tracks.length, 0);

  f.session.updateBolinConfig({ inputId: '' });
  f.status.defaultMicName = '';
  f.devices = [playback, capture];
  await f.session.redetectBolinDevices();
  assert.match(f.session.bolinPreflight() || '', /物理麦克风/);
  await assert.rejects(f.session.startBolinEngine(), /物理麦克风/);
  assert.equal(f.tracks.length, 0);
});

test('CE-02: muting physical mic during active cable session surfaces alert and clears when unmuted', async t => {
  const f = await fixture(t, false, true);
  await f.session.startBolinEngine();
  assert.equal(f.state().active, true);
  assert.equal(f.state().lastRouteError, null);

  f.status.muted = true;
  await f.session.refreshBolinMicStatus();
  assert.match(f.state().lastRouteError || '', /静音|0%/);
  assert.match(f.render(), /role="alert"[^>]*>[^<]*(静音|0%)/);

  f.status.muted = false;
  await f.session.refreshBolinMicStatus();
  assert.equal(f.state().lastRouteError, null);
});

test('CE-03: failed restore during setBolinBypassed(true) avoids duplicate native restore IPC and duplicated error text', async t => {
  const f = await fixture(t, true, true);
  f.session.updateBolinConfig({ autoSwitchDefaultMic: true });
  await f.session.startBolinEngine();
  f.restoreError = true;
  await f.session.setBolinBypassed(true);
  const restoreCalls = () =>
    f.calls.filter(([name, args]) => name === 'switch_default_mic_to_virtual' && args?.enabled === false).length;
  assert.equal(restoreCalls(), 1, 'bypass restore failure must not immediately trigger a second failing restore IPC');
  assert.equal(f.state().active, false);
  assert.equal(f.state().restorePending, true);
  assert.equal((f.state().lastRouteError?.match(/设备离线/g) || []).length, 1);

  f.restoreError = false;
  f.render();
  await f.control.onClick();
  assert.equal(restoreCalls(), 2);
  assert.equal(f.state().restorePending, false);
  assert.equal(f.state().lastRouteError, null);
});

test('CE-04: background timer throttling opens noise gate to prevent clipping speech and resumes normal gating when foreground returns', async t => {
  const f = await fixture(t);
  let gateCb = null;
  window.setInterval = (fn) => { gateCb = fn; return 1; };
  window.clearInterval = () => { gateCb = null; };
  let nowMs = 1000;
  const origNow = performance.now.bind(performance);
  performance.now = () => nowMs;
  t.after(() => { performance.now = origNow; });

  f.session.updateBolinConfig({ gateEnabled: true, gateThresholdDb: -38 });
  await f.session.startBolinEngine();
  assert.ok(gateCb, 'gate loop interval should be registered');

  // 1) Normal foreground (10ms tick) with silence closes the noise gate
  nowMs += 10;
  f.sampleByte = 128;
  gateCb();
  assert.equal(f.state().gateOpen, false);
  assert.equal(f.gains[0].gain.value, 0);

  // 2) Background throttled tick (1000ms) forces gate open so speech onset is not swallowed
  nowMs += 1000;
  f.sampleByte = 128;
  gateCb();
  assert.equal(f.state().gateOpen, true);
  assert.equal(f.gains[0].gain.value, 1);

  // 3) Foreground / visible recovery (10ms tick) restores normal noise gate behavior
  nowMs += 10;
  f.sampleByte = 128;
  gateCb();
  assert.equal(f.state().gateOpen, false);
  assert.equal(f.gains[0].gain.value, 0);

  // 4) Foreground speech opens the gate
  nowMs += 10;
  f.sampleByte = 220;
  gateCb();
  assert.equal(f.state().gateOpen, true);
  assert.equal(f.gains[0].gain.value, 1);
});
