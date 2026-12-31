import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const mic = { kind: 'audioinput', deviceId: 'usb', label: 'USB Mic', groupId: 'g1' };
const playback = { kind: 'audiooutput', deviceId: 'play', label: 'CABLE Input (VB-Audio Virtual Cable)' };
const capture = { kind: 'audioinput', deviceId: 'rec', label: 'CABLE Output (VB-Audio Virtual Cable)' };
const devices = [mic, playback, capture];

async function fixture(t, micGainAndApo = true) {
  const calls = [], tracks = [], contexts = [];
  const status = {
    supported: true,
    defaultMicName: mic.label,
    defaultMicId: 'native-usb',
    virtualMicFound: true,
    virtualMicName: capture.label,
    boosted: false,
    lastError: null,
  };
  const fx = { devices, calls, status, tracks, contexts, boostRestoreError: false };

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
      return { connect() {}, disconnect() {}, gain: param, Q: param, frequency: param, getByteTimeDomainData(b) { b.fill(128); } };
    }
    createGain = this.node;
    createBiquadFilter = this.node;
    createMediaStreamSource = this.node;
    createWaveShaper = this.node;
    createAnalyser = this.node;
  }

  const media = {
    enumerateDevices: async () => fx.devices,
    async getUserMedia({ audio }) {
      const id = audio.deviceId?.exact;
      calls.push(['open', id]);
      const track = Object.assign(new EventTarget(), {
        label: mic.label,
        readyState: 'live',
        getSettings: () => ({ deviceId: id || 'default', groupId: 'g1' }),
        stop() { this.readyState = 'ended'; },
      });
      tracks.push(track);
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    },
  };

  globalThis.bolinReact = {
    Fragment,
    createElement(type, props, ...children) {
      if (type === 'button' && props?.['aria-describedby'] === 'bolin-guidance') fx.control = props;
      return createElement(type, props, ...children);
    },
  };
  t.after(() => { delete globalThis.bolinReact; });

  const server = await createServer({
    configFile: false,
    esbuild: { jsx: 'transform', jsxFactory: 'bolinReact.createElement', jsxFragment: 'bolinReact.Fragment' },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
    plugins: [{
      name: 'r6-holdout-virtual-fixtures',
      enforce: 'pre',
      resolveId(id) {
        if (id.endsWith('feature-flags.json')) return '\0virtual:feature-flags.json';
        if (id.endsWith('presets/noname.json')) return '\0virtual:noname.json';
        if (id.endsWith('presets/players.json')) return '\0virtual:players.json';
        return null;
      },
      load(id) {
        if (id === '\0virtual:feature-flags.json') {
          return JSON.stringify({ micGainAndApo, displayColorFilter: false, displayResolutionSwitch: false });
        }
        if (id === '\0virtual:noname.json') return JSON.stringify({});
        if (id === '\0virtual:players.json') return JSON.stringify([]);
        return null;
      },
    }],
  });

  t.after(async () => {
    fx.unbindEscape?.();
    await fx.session?.stopBolinEngine();
    await server.close();
    delete globalThis.window;
    delete navigator.mediaDevices;
  });

  globalThis.window = Object.assign(new EventTarget(), {
    AudioContext: Context,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    __TAURI_INTERNALS__: {
      invoke: async (command, args) => {
        calls.push([command, args]);
        if (command === 'get_mic_status') return { ...status };
        if (command === 'set_mic_boost') {
          if (!args.enabled && fx.boostRestoreError) throw new Error('设备离线');
          status.boosted = args.enabled;
        }
        return { ...status };
      },
    },
  });
  navigator.mediaDevices = media;

  fx.session = await server.ssrLoadModule('/src/lib/bolinSession.ts');
  fx.bindEscape = (await server.ssrLoadModule('/src/hooks/useBolinEscape.ts')).bindBolinEscape;
  const { BolinVoiceCard } = await server.ssrLoadModule('/src/components/BolinVoiceCard.tsx');
  fx.render = () => renderToStaticMarkup(createElement(BolinVoiceCard));
  fx.state = fx.session.getBolinSessionState;
  return fx;
}

test('R6-CE-01: failed setBolinBoost(false) avoids duplicate restore IPC & duplicated error text, shows retry control, and recovers via Esc/button', async t => {
  const f = await fixture(t, true);
  globalThis.document = { querySelector: () => null, querySelectorAll: () => [] };
  t.after(() => { delete globalThis.document; });

  await f.session.setBolinBoost(true);
  assert.equal(f.status.boosted, true);

  f.boostRestoreError = true;
  await assert.rejects(f.session.setBolinBoost(false), /设备离线/);

  const restoreCalls = () =>
    f.calls.filter(([name, args]) => name === 'set_mic_boost' && args?.enabled === false).length;

  // Counterexample assertion: must NOT fire a duplicate failing set_mic_boost(false) IPC immediately
  assert.equal(restoreCalls(), 1, 'failed setBolinBoost(false) must not immediately trigger a second failing set_mic_boost(false) IPC');
  assert.equal(f.state().restorePending, true);
  assert.equal(f.state().busy, null);
  assert.equal((f.state().lastRouteError?.match(/设备离线/g) || []).length, 1, 'error message must not duplicate 设备离线');

  const html = f.render();
  assert.match(html, /重试还原/);
  assert.match(html, /role="alert"[^>]*>[^<]*设备离线/);
  assert.equal(f.control.disabled, false);

  // Device recovers -> retry via control restores cleanly in 1 additional IPC
  f.boostRestoreError = false;
  await f.control.onClick();
  assert.equal(restoreCalls(), 2);
  assert.equal(f.state().restorePending, false);
  assert.equal(f.state().lastRouteError, null);
  assert.equal(f.status.boosted, false);
  assert.match(f.render(), /开启 bolin之声/);
});

test('R6-V-02: cable route device loss stops capture, preserves visible recovery control, and restarts cleanly after redetect', async t => {
  const f = await fixture(t, false);
  await f.session.startBolinEngine();
  assert.equal(f.state().active, true);
  assert.equal(f.state().sendingToVirtual, true);
  assert.match(f.render(), /停止并还原/);

  // Simulate physical mic disconnect
  f.devices = [playback, capture];
  await f.session.refreshBolinDevices();
  assert.equal(f.state().active, false);
  assert.equal(f.state().sendingToVirtual, false);
  assert.equal(f.tracks[0].readyState, 'ended');
  assert.equal(f.contexts[0].state, 'closed');
  assert.match(f.state().lastRouteError || '', /断开/);
  const lostHtml = f.render();
  assert.match(lostHtml, /开启 bolin之声/);
  assert.match(lostHtml, /role="alert"[^>]*>[^<]*断开/);
  assert.equal(f.control.disabled, false);

  // Reconnect mic -> redetect clears error -> restart succeeds
  f.devices = devices;
  await f.session.redetectBolinDevices();
  assert.equal(f.state().lastRouteError, null);
  await f.control.onClick();
  assert.equal(f.state().active, true);
  assert.equal(f.tracks[1].readyState, 'live');
  assert.match(f.render(), /正在发送到 CABLE Input/);
});
