import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createServer } from 'vite';

async function fixture(t) {
  const server = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
    plugins: [{
      name: 'enable-test-boost',
      enforce: 'pre',
      load(id) {
        if (id.endsWith('/feature-flags.json')) return '{"micGainAndApo":true}';
      },
    }],
  });
  const writes = [];
  const status = { supported: true, boosted: false, lastError: null };
  const mock = { writes, status };
  globalThis.window = Object.assign(new EventTarget(), {
    setTimeout, clearTimeout, setInterval, clearInterval,
    __TAURI_INTERNALS__: {
      async invoke(command, args) {
        if (command === 'get_mic_status') return { ...status };
        assert.equal(command, 'set_mic_boost');
        writes.push(args.enabled);
        await mock.beforeWrite?.(args.enabled);
        status.boosted = args.enabled;
        return { ...status };
      },
    },
  });
  t.after(async () => {
    try {
      await mock.session?.stopBolinEngine();
    } finally {
      delete globalThis.window;
      await server.close();
    }
  });
  mock.session = await server.ssrLoadModule('/src/lib/bolinSession.ts');
  return mock;
}

test('same-tick stop restores a boost still queued when stop is called', async t => {
  const { session, writes, status } = await fixture(t);
  const enable = session.setBolinBoost(true);
  const stop = session.stopBolinEngine();
  assert.deepEqual(writes, []);
  await Promise.all([enable, stop]);
  assert.deepEqual([...writes], [true, false]);
  assert.equal(status.boosted, false);
  assert.equal(session.getBolinSessionState().micStatus.boosted, false);
});

test('stop waits for a delayed enable and its restoration', async t => {
  const mock = await fixture(t);
  const release = Promise.withResolvers();
  mock.beforeWrite = enabled => enabled ? release.promise : undefined;
  const enable = mock.session.setBolinBoost(true);
  let stopped = false;
  const stop = mock.session.stopBolinEngine().then(() => { stopped = true; });
  try {
    await nextTurn();
    assert.deepEqual(mock.writes, [true]);
    assert.equal(stopped, false);
  } finally {
    release.resolve();
    await Promise.all([enable, stop]);
  }
  assert.deepEqual(mock.writes, [true, false]);
  assert.equal(mock.status.boosted, false);
});

test('both concurrent stops wait for a single restore', async t => {
  const mock = await fixture(t);
  const release = Promise.withResolvers();
  mock.beforeWrite = enabled => enabled ? undefined : release.promise;
  const enable = mock.session.setBolinBoost(true);
  let completed = 0;
  const first = mock.session.stopBolinEngine().then(() => { completed++; });
  const second = mock.session.stopBolinEngine().then(() => { completed++; });
  try {
    await nextTurn();
    assert.deepEqual([...mock.writes], [true, false]);
    assert.equal(completed, 0);
  } finally {
    release.resolve();
    await Promise.all([enable, first, second]);
  }
  assert.equal(completed, 2);
  assert.deepEqual(mock.writes, [true, false]);
  assert.equal(mock.status.boosted, false);
});

test('a delayed AudioContext.close does not hold up boost restoration', async t => {
  const { session, writes, status } = await fixture(t);
  const close = Promise.withResolvers();
  let closing = false;
  const track = Object.assign(new EventTarget(), {
    kind: 'audioinput', deviceId: 'usb', label: 'USB Mic', readyState: 'live',
    getSettings: () => ({ deviceId: 'usb' }), stop() {},
  });
  navigator.mediaDevices = {
    enumerateDevices: async () => [track],
    getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }),
  };
  t.after(() => { delete navigator.mediaDevices; });
  window.AudioContext = class extends EventTarget {
    state = 'running';
    async resume() {}
    close() {
      closing = true;
      return close.promise;
    }
    createGain() {
      const param = { setTargetAtTime() {} };
      return { gain: param, frequency: param, Q: param, connect() {}, disconnect() {} };
    }
    createAnalyser = this.createGain;
    createBiquadFilter = this.createGain;
    createMediaStreamSource = this.createGain;
    createWaveShaper = this.createGain;
  };
  await session.setBolinBoost(true);
  session.updateBolinConfig({ outputMode: 'local' });
  await session.startBolinEngine();
  assert.equal(session.getBolinSessionState().active, true);
  const stop = session.stopBolinEngine();
  try {
    await nextTurn();
    assert.equal(closing, true);
    assert.deepEqual(writes, [true, false]);
    assert.equal(status.boosted, false);
    assert.equal(session.getBolinSessionState().busy, 'stopping');
  } finally {
    close.resolve();
    await stop;
  }
  assert.equal(session.getBolinSessionState().busy, null);
});

test('30 idle stops after the queue drains cause no writes or state changes', async t => {
  const { session, writes } = await fixture(t);
  await session.setBolinBoost(true);
  await session.stopBolinEngine();
  const idle = session.getBolinSessionState();
  for (let i = 0; i < 30; i++) await session.stopBolinEngine();
  assert.deepEqual(writes, [true, false]);
  assert.equal(session.getBolinSessionState(), idle);
});

test('failed restoration stays pending until a later stop retries it', async t => {
  const mock = await fixture(t);
  mock.beforeWrite = enabled => {
    if (!enabled && mock.writes.length === 2) throw new Error('restore failed');
  };
  await mock.session.setBolinBoost(true);
  await mock.session.stopBolinEngine();
  assert.equal(mock.session.getBolinSessionState().restorePending, true);
  assert.equal(mock.status.boosted, true);
  await mock.session.stopBolinEngine();
  assert.deepEqual(mock.writes, [true, false, false]);
  assert.equal(mock.status.boosted, false);
  assert.equal(mock.session.getBolinSessionState().restorePending, false);
});
