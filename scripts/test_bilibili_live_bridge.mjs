import { test, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

let invokeHandler = async () => {
  throw new Error('invokeHandler not configured');
};

globalThis.__TEST_TAURI_INVOKE__ = (cmd, args) => invokeHandler(cmd, args);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === '@tauri-apps/api/core' ||
      specifier === '../config/endpoints' ||
      specifier.startsWith('../data/') ||
      specifier === './weaponStats' ||
      specifier === '../config/featureFlags' ||
      specifier === '../../presets/noname.json' ||
      specifier === './appUpdate' ||
      specifier === './alsSharedClient' ||
      specifier === './packLedgerClient'
    ) {
      return {
        shortCircuit: true,
        url: `test-stub:///${encodeURIComponent(specifier)}`,
      };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('test-stub:///')) {
      const specifier = decodeURIComponent(url.slice('test-stub:///'.length));
      if (specifier === '@tauri-apps/api/core') {
        return {
          shortCircuit: true,
          format: 'module',
          source: `
            export class Channel { constructor() { this.onmessage = null; } }
            export const invoke = (...args) => globalThis.__TEST_TAURI_INVOKE__(...args);
          `,
        };
      }
      if (specifier === '../../presets/noname.json') {
        return {
          shortCircuit: true,
          format: 'module',
          source: `export default { version: '1.0.0', source: { updatedAt: '', author: '' }, launchOptions: '', fov: 110, resolution: { label: '' }, crosshair: { r: 0, g: 255, b: 0 } };`,
        };
      }
      if (specifier === '../data/crosshairPresets') {
        return {
          shortCircuit: true,
          format: 'module',
          source: `export const DEFAULT_CROSSHAIR_CONFIG = {}; export const normalizeCrosshairConfig = (c) => c;`,
        };
      }
      if (specifier === '../data/videoPresets') {
        return {
          shortCircuit: true,
          format: 'module',
          source: `export const NONAME_BASE_CONFIG = {}; export const HardwareInfo = undefined; export const VideoConfigMap = undefined;`,
        };
      }
      if (specifier === '../data/playerPresets') {
        return {
          shortCircuit: true,
          format: 'module',
          source: `export const PlayerPresetProfile = undefined; export const saveCachedBuiltinPresets = () => {};`,
        };
      }
      if (specifier === '../data/keybindPresets') {
        return {
          shortCircuit: true,
          format: 'module',
          source: `export const KeybindPatchEntry = undefined;`,
        };
      }
      if (specifier === '../config/endpoints') {
        return {
          shortCircuit: true,
          format: 'module',
          source: `
            export const APP_VERSION = '0.1.25';
            export const DEFAULT_SHARED_ALS_PROXY_URL = '';
            export const UpdateChannel = undefined;
            export const buildChannelEndpoints = () => ({
              appManifestUrl: '',
              nonamePresetUrl: '',
              streamersPresetUrl: '',
              liquipediaDbUrl: '',
            });
          `,
        };
      }
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          export const saveCachedLiquipediaDb = () => {};
          export const isValidWeaponTtk = () => true;
          export const assertFeatureEnabled = () => {};
          export const assertAutoInstallAllowed = () => {};
          export const buildManifestCheckCandidates = () => [];
          export const fetchMapAndServersClient = async () => ({});
          export const resolveAlsMapServerSource = () => ({ mode: 'none' });
          export const saveCachedBuiltinPresets = () => {};
          export const getDefaultPackLedgerBackend = () => ({});
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const { bridge } = await import('../src/lib/tauriBridge.ts');

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeOkResponse(payload) {
  return {
    ok: true,
    status: 200,
    async json() {
      return payload;
    },
  };
}

function setTauriMode(enabled) {
  if (enabled) {
    globalThis.window = { __TAURI_INTERNALS__: {} };
  } else {
    delete globalThis.window;
  }
}

describe('bridge.checkBilibiliLiveStatuses', () => {
  test('invalid and duplicate UIDs are normalized, deduplicated, and sorted', async () => {
    setTauriMode(false);
    const urls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      urls.push(String(url));
      return makeOkResponse({
        code: 0,
        data: {
          '100': { uname: 'A', room_id: 1, live_status: 1, title: 'Live A', area_v2_name: 'Apex', online: 50 },
          '200': { uname: 'B', room_id: 2, live_status: 0, title: 'Off B', area_name: 'Apex', online: 0 },
        },
      });
    };

    try {
      const emptyRes = await bridge.checkBilibiliLiveStatuses(
        ['', '   ', 'abc', '-10', '0', '000', '12.34', '9007199254740992'],
        'https://worker.example/',
      );
      assert.deepEqual(emptyRes, {});
      assert.equal(urls.length, 0);

      const res = await bridge.checkBilibiliLiveStatuses(
        [' 200 ', '100', '100', '0200', 'bad', '0'],
        'https://worker.example/',
      );
      assert.equal(urls.length, 1);
      assert.equal(urls[0], 'https://worker.example/live/bilibili?uids=100%2C200');
      assert.equal(res['100'].liveStatus, 1);
      assert.equal(res['200'].liveStatus, 0);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('concurrent calls with the same normalized UID set are deduplicated', async () => {
    setTauriMode(false);
    const deferred = createDeferred();
    let fetchCount = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      fetchCount += 1;
      return deferred.promise;
    };

    try {
      const p1 = bridge.checkBilibiliLiveStatuses(['200', '100', '100'], 'https://worker.example');
      const p2 = bridge.checkBilibiliLiveStatuses([' 100 ', '0200'], 'https://worker.example/');
      assert.equal(fetchCount, 1);

      deferred.resolve(makeOkResponse({
        code: 0,
        data: {
          '100': { uname: 'A', room_id: 1, live_status: 1, title: 'On', area_v2_name: 'Apex', online: 10 },
        },
      }));

      const [r1, r2] = await Promise.all([p1, p2]);
      assert.equal(r1['100'].liveStatus, 1);
      assert.equal(r2['100'].liveStatus, 1);
      // Returned maps should be isolated copies so mutating one does not affect the other.
      r1['100'].title = 'mutated';
      assert.equal(r2['100'].title, 'On');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('concurrent calls with different UID sets or worker URLs are not merged', async () => {
    setTauriMode(false);
    const calls = [];
    const d1 = createDeferred();
    const d2 = createDeferred();
    const d3 = createDeferred();
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      if (calls.length === 1) return d1.promise;
      if (calls.length === 2) return d2.promise;
      return d3.promise;
    };

    try {
      const p1 = bridge.checkBilibiliLiveStatuses(['100'], 'https://w1.example');
      const p2 = bridge.checkBilibiliLiveStatuses(['200'], 'https://w1.example');
      const p3 = bridge.checkBilibiliLiveStatuses(['100'], 'https://w2.example');
      assert.equal(calls.length, 3);

      d1.resolve(makeOkResponse({ data: { '100': { live_status: 1, uname: 'U1' } } }));
      d2.resolve(makeOkResponse({ data: { '200': { live_status: 2, uname: 'U2' } } }));
      d3.resolve(makeOkResponse({ data: { '100': { live_status: 0, uname: 'U1-w2' } } }));

      const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
      assert.equal(r1['100'].liveStatus, 1);
      assert.equal(r2['200'].liveStatus, 2);
      assert.equal(r3['100'].liveStatus, 0);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('cancelling one consumer does not cancel other consumers sharing the same request', async () => {
    setTauriMode(false);
    const deferred = createDeferred();
    let capturedSignal = null;
    let fetchCount = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      fetchCount += 1;
      capturedSignal = init?.signal ?? null;
      return deferred.promise;
    };

    try {
      const c1 = new AbortController();
      const c2 = new AbortController();
      const p1 = bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example', { signal: c1.signal });
      const p2 = bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example', { signal: c2.signal });

      assert.equal(fetchCount, 1);
      assert.ok(capturedSignal, 'fetch should receive an AbortSignal');

      c1.abort();
      const r1 = await p1;
      assert.deepEqual(r1, {});
      assert.equal(capturedSignal.aborted, false, 'upstream request must stay alive for remaining consumer');

      deferred.resolve(makeOkResponse({
        code: 0,
        data: { '100': { uname: 'Live', room_id: 7, live_status: 1, title: 'T', online: 99 } },
      }));
      const r2 = await p2;
      assert.equal(r2['100'].liveStatus, 1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('cancelling all consumers aborts the underlying fetch and pre-aborted signal skips fetch', async () => {
    setTauriMode(false);
    let capturedSignal = null;
    let fetchCount = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      fetchCount += 1;
      capturedSignal = init?.signal ?? null;
      return new Promise(() => {});
    };

    try {
      const preAborted = new AbortController();
      preAborted.abort();
      const preRes = await bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example', { signal: preAborted.signal });
      assert.deepEqual(preRes, {});
      assert.equal(fetchCount, 0);

      const c1 = new AbortController();
      const c2 = new AbortController();
      const p1 = bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example', { signal: c1.signal });
      const p2 = bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example', { signal: c2.signal });
      assert.equal(fetchCount, 1);

      c1.abort();
      assert.deepEqual(await p1, {});
      assert.equal(capturedSignal.aborted, false);

      c2.abort();
      assert.deepEqual(await p2, {});
      assert.equal(capturedSignal.aborted, true, 'underlying fetch must abort when last consumer cancels');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('retries cleanly after a network or HTTP failure without caching failure', async () => {
    setTauriMode(false);
    let attempt = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('network down');
      if (attempt === 2) return { ok: false, status: 503, async json() { return {}; } };
      return makeOkResponse({
        code: 0,
        data: { '100': { uname: 'Recovered', room_id: 1, live_status: 1, title: 'Back', online: 5 } },
      });
    };

    try {
      const r1 = await bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example');
      assert.deepEqual(r1, {});

      const r2 = await bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example');
      assert.deepEqual(r2, {});

      const r3 = await bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example');
      assert.equal(attempt, 3);
      assert.equal(r3['100'].liveStatus, 1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('timeout with fake clock returns empty map, aborts fetch, and allows subsequent retry', async (t) => {
    setTauriMode(false);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const signals = [];
    let attempt = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      attempt += 1;
      signals.push(init?.signal ?? null);
      if (attempt === 1) {
        return new Promise(() => {});
      }
      return makeOkResponse({
        code: 0,
        data: { '100': { uname: 'AfterTimeout', room_id: 1, live_status: 1, title: 'OK', online: 1 } },
      });
    };

    try {
      const p1 = bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example', { timeoutMs: 2500 });
      t.mock.timers.tick(2500);
      const r1 = await p1;
      assert.deepEqual(r1, {});
      assert.equal(signals[0]?.aborted, true, 'timed-out fetch must be aborted');

      const r2 = await bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example', { timeoutMs: 2500 });
      assert.equal(attempt, 2);
      assert.equal(r2['100'].liveStatus, 1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('shorter-timeout consumer does not abort longer-timeout consumer on the same set', async (t) => {
    setTauriMode(false);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const deferred = createDeferred();
    let capturedSignal = null;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      capturedSignal = init?.signal ?? null;
      return deferred.promise;
    };

    try {
      const pShort = bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example', { timeoutMs: 1000 });
      const pLong = bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example', { timeoutMs: 5000 });

      t.mock.timers.tick(1000);
      assert.deepEqual(await pShort, {});
      assert.equal(capturedSignal?.aborted, false);

      deferred.resolve(makeOkResponse({
        code: 0,
        data: { '100': { uname: 'LongOK', room_id: 1, live_status: 1, title: 'OK', online: 12 } },
      }));
      const rLong = await pLong;
      assert.equal(rLong['100'].liveStatus, 1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('late return from timed-out Tauri invoke does not pollute or evict a newer retry', async (t) => {
    setTauriMode(true);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const d1 = createDeferred();
    const d2 = createDeferred();
    const invokedUids = [];
    invokeHandler = async (cmd, args) => {
      assert.equal(cmd, 'check_bilibili_live_status');
      invokedUids.push(args.uids);
      return invokedUids.length === 1 ? d1.promise : d2.promise;
    };

    try {
      const p1 = bridge.checkBilibiliLiveStatuses(['200', '100', '100'], '', { timeoutMs: 1000 });
      assert.deepEqual(invokedUids[0], [100, 200]);

      t.mock.timers.tick(1000);
      const r1 = await p1;
      assert.deepEqual(r1, {});

      // Start retry (call 2)
      const p2a = bridge.checkBilibiliLiveStatuses(['100', '200'], '', { timeoutMs: 5000 });
      assert.equal(invokedUids.length, 2);

      // Late return from call 1 arrives while call 2 is still in flight
      d1.resolve({
        code: 0,
        data: { '100': { uname: 'Stale', room_id: 1, live_status: 0, title: 'Old', online: 0 } },
      });
      await Promise.resolve();
      await Promise.resolve();

      // Another consumer joining call 2 must still dedupe onto call 2 (not start call 3)
      const p2b = bridge.checkBilibiliLiveStatuses(['200', '100'], '', { timeoutMs: 5000 });
      assert.equal(invokedUids.length, 2);

      d2.resolve({
        code: 0,
        data: { '100': { uname: 'Fresh', room_id: 1, live_status: 1, title: 'New', online: 88 } },
      });

      const [r2a, r2b] = await Promise.all([p2a, p2b]);
      assert.equal(r2a['100'].liveStatus, 1);
      assert.equal(r2a['100'].title, 'New');
      assert.equal(r2b['100'].liveStatus, 1);
      assert.equal(r2b['100'].title, 'New');
    } finally {
      setTauriMode(false);
    }
  });

  test('empty, API error, array data, or invalid live_status are never coerced to offline (0)', async () => {
    setTauriMode(false);
    const payloads = [
      { code: -412, data: { '100': { live_status: 0, uname: 'Blocked' } } },
      { code: 0, data: [] },
      {
        code: 0,
        data: {
          '100': { uname: 'MissingStatus', room_id: 1 },
          '101': { uname: 'NullStatus', room_id: 2, live_status: null },
          '102': { uname: 'InvalidNum', room_id: 3, live_status: 99 },
          '103': { uname: 'BoolStatus', room_id: 4, live_status: false },
          '104': { uname: 'ExplicitOffline', room_id: 5, live_status: 0 },
          '105': { uname: 'ExplicitLive', room_id: 6, live_status: 1 },
          '106': { uname: 'ExplicitReplay', room_id: 7, live_status: 2 },
        },
      },
    ];
    let idx = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => makeOkResponse(payloads[idx++]);

    try {
      assert.deepEqual(await bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example'), {});
      assert.deepEqual(await bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example'), {});

      const r3 = await bridge.checkBilibiliLiveStatuses(
        ['100', '101', '102', '103', '104', '105', '106'],
        'https://worker.example',
      );
      assert.equal(r3['100'], undefined);
      assert.equal(r3['101'], undefined);
      assert.equal(r3['102'], undefined);
      assert.equal(r3['103'], undefined);
      assert.equal(r3['104'].liveStatus, 0);
      assert.equal(r3['105'].liveStatus, 1);
      assert.equal(r3['106'].liveStatus, 2);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('legacy 2-argument call preserves compatibility and applies default 10s timeout', async (t) => {
    setTauriMode(false);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let settled = false;
    let capturedSignal = null;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      capturedSignal = init?.signal ?? null;
      return new Promise(() => {});
    };

    try {
      const p = bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example').then((res) => {
        settled = true;
        return res;
      });
      t.mock.timers.tick(9999);
      await Promise.resolve();
      assert.equal(settled, false);

      t.mock.timers.tick(1);
      const res = await p;
      assert.deepEqual(res, {});
      assert.equal(capturedSignal?.aborted, true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('late web fetch rejection after abort does not affect subsequent calls', async () => {
    setTauriMode(false);
    const d1 = createDeferred();
    const d2 = createDeferred();
    let calls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      calls += 1;
      return calls === 1 ? d1.promise : d2.promise;
    };

    try {
      const c1 = new AbortController();
      const p1 = bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example', { signal: c1.signal });
      c1.abort();
      assert.deepEqual(await p1, {});

      const p2 = bridge.checkBilibiliLiveStatuses(['100'], 'https://worker.example');
      assert.equal(calls, 2);

      // Late rejection from call 1 must not trigger unhandledRejection or affect call 2
      d1.reject(new Error('late network error'));
      await Promise.resolve();
      await Promise.resolve();

      d2.resolve(makeOkResponse({
        code: 0,
        data: { '100': { uname: 'FreshWeb', room_id: 9, live_status: 1, title: 'Live', online: 7 } },
      }));
      const r2 = await p2;
      assert.equal(r2['100'].liveStatus, 1);
      assert.equal(r2['100'].uname, 'FreshWeb');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
