import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { FEATURED_LIVE_CHANNELS } from '../src/data/streamerTraffic.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const LIVE_STREAMERS_BAR_PATH = path.join(REPO_ROOT, 'src/components/LiveStreamersBar.tsx');
const TWITCH_CHANNELS = FEATURED_LIVE_CHANNELS.filter(c => c.platform === 'Twitch');

/**
 * Minimal deterministic fake clock for Date.now / setTimeout / clearTimeout.
 */
function createFakeClock(initialNow = 1_700_000_000_000) {
  let now = initialNow;
  let nextTimerId = 1;
  const timers = new Map();

  const origDateNow = Date.now;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origWindow = globalThis.window;

  const fakeSetTimeout = (fn, delay = 0, ...args) => {
    const id = nextTimerId++;
    timers.set(id, { fn, args, dueAt: now + Math.max(0, Number(delay) || 0) });
    return id;
  };
  const fakeClearTimeout = id => {
    timers.delete(id);
  };

  Date.now = () => now;
  globalThis.setTimeout = fakeSetTimeout;
  globalThis.clearTimeout = fakeClearTimeout;
  globalThis.window = { setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout };

  return {
    now: () => now,
    advance(ms) {
      const target = now + ms;
      while (true) {
        let nextId = null;
        let nextDue = Infinity;
        for (const [id, entry] of timers.entries()) {
          if (entry.dueAt <= target && entry.dueAt < nextDue) {
            nextDue = entry.dueAt;
            nextId = id;
          }
        }
        if (nextId === null) break;
        const entry = timers.get(nextId);
        timers.delete(nextId);
        now = entry.dueAt;
        entry.fn(...entry.args);
      }
      now = target;
    },
    pendingTimerCount: () => timers.size,
    restore() {
      Date.now = origDateNow;
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
      if (origWindow === undefined) {
        delete globalThis.window;
      } else {
        globalThis.window = origWindow;
      }
    },
  };
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

/**
 * Minimal React hooks runtime (useState, useRef, useEffect with deps + cleanup)
 * to execute the real `useTwitchLiveStatus` hook extracted verbatim from LiveStreamersBar.tsx.
 */
function createHooksHarness(loadModuleFn) {
  let currentInstance = null;

  const reactShim = {
    useState(initial) {
      const inst = currentInstance;
      const idx = inst.cursor++;
      if (!(idx in inst.hooks)) {
        inst.hooks[idx] = typeof initial === 'function' ? initial() : initial;
      }
      const setState = action => {
        const prev = inst.hooks[idx];
        const next = typeof action === 'function' ? action(prev) : action;
        if (!Object.is(prev, next)) {
          inst.hooks[idx] = next;
          if (inst.mounted) inst.scheduleRender();
        }
      };
      return [inst.hooks[idx], setState];
    },
    useRef(initial) {
      const inst = currentInstance;
      const idx = inst.cursor++;
      if (!(idx in inst.hooks)) {
        inst.hooks[idx] = { current: initial };
      }
      return inst.hooks[idx];
    },
    useEffect(effect, deps) {
      const inst = currentInstance;
      const idx = inst.cursor++;
      const prev = inst.hooks[idx];
      const changed =
        !prev ||
        !deps ||
        !prev.deps ||
        deps.length !== prev.deps.length ||
        deps.some((d, i) => !Object.is(d, prev.deps[i]));
      if (changed) {
        inst.pendingEffects.push({ idx, effect, deps, prevCleanup: prev?.cleanup });
      }
    },
  };

  let throttled = false;
  const throttleListeners = new Set();
  const runtimeShim = {
    isBackgroundThrottled: () => throttled,
    subscribeThrottleState: cb => {
      throttleListeners.add(cb);
      return () => throttleListeners.delete(cb);
    },
  };

  const mod = loadModuleFn(reactShim, runtimeShim);

  function mount(initialOnLiveTwitchChange) {
    const inst = {
      mounted: true,
      hooks: [],
      cursor: 0,
      pendingEffects: [],
      callback: initialOnLiveTwitchChange,
      result: null,
      rendering: false,
      needsRerender: false,
      render() {
        if (!inst.mounted) return;
        if (inst.rendering) {
          inst.needsRerender = true;
          return;
        }
        inst.rendering = true;
        try {
          do {
            inst.needsRerender = false;
            inst.cursor = 0;
            inst.pendingEffects = [];
            currentInstance = inst;
            inst.result = mod.useTwitchLiveStatus(inst.callback);
            currentInstance = null;

            const effects = inst.pendingEffects;
            inst.pendingEffects = [];
            for (const item of effects) {
              if (typeof item.prevCleanup === 'function') {
                item.prevCleanup();
              }
              const cleanup = item.effect();
              inst.hooks[item.idx] = { deps: item.deps, cleanup };
            }
          } while (inst.needsRerender && inst.mounted);
        } finally {
          currentInstance = null;
          inst.rendering = false;
        }
      },
      scheduleRender() {
        inst.render();
      },
      rerender(nextOnLiveTwitchChange) {
        inst.callback = nextOnLiveTwitchChange;
        inst.render();
      },
      unmount() {
        if (!inst.mounted) return;
        inst.mounted = false;
        for (const h of inst.hooks) {
          if (h && typeof h.cleanup === 'function') {
            h.cleanup();
          }
        }
      },
    };
    inst.render();
    return inst;
  }

  return {
    mod,
    mount,
    setThrottled(next) {
      if (throttled === next) return;
      throttled = next;
      for (const listener of [...throttleListeners]) {
        listener(next);
      }
    },
  };
}

/**
 * Loads the real TypeScript logic from `src/components/LiveStreamersBar.tsx`
 * (excluding JSX-only render components) using Node 24's built-in `stripTypeScriptTypes`.
 */
function loadRealLiveStreamersBarModule(reactShim, runtimeShim) {
  const source = fs.readFileSync(LIVE_STREAMERS_BAR_PATH, 'utf8');

  // Extract from `const labels` through `useTwitchLiveStatus` (skipping JSX `StackedAvatar` and `LiveStreamersBar`)
  const labelsStart = source.indexOf('const labels =');
  const stackedStart = source.indexOf('function StackedAvatar(');
  const checkStart = source.indexOf('async function checkTwitch(');
  const componentStart = source.indexOf('export function LiveStreamersBar(');

  assert.ok(labelsStart !== -1, 'Expected `const labels` in LiveStreamersBar.tsx');
  assert.ok(stackedStart !== -1, 'Expected `function StackedAvatar` in LiveStreamersBar.tsx');
  assert.ok(checkStart !== -1, 'Expected `async function checkTwitch` in LiveStreamersBar.tsx');
  assert.ok(componentStart !== -1, 'Expected `export function LiveStreamersBar` in LiveStreamersBar.tsx');

  const tsChunk =
    source.slice(labelsStart, stackedStart) +
    '\n' +
    source.slice(checkStart, componentStart);

  const jsCode = stripTypeScriptTypes(tsChunk, { mode: 'strip' })
    .replaceAll('export function ', 'function ');

  const factory = new Function(
    'useEffect',
    'useRef',
    'useState',
    'FEATURED_LIVE_CHANNELS',
    'isBackgroundThrottled',
    'subscribeThrottleState',
    `${jsCode}\nreturn { useTwitchLiveStatus, resetTwitchCacheForTest, TWITCH_CACHE_TTL_MS };`
  );

  return factory(
    reactShim.useEffect,
    reactShim.useRef,
    reactShim.useState,
    FEATURED_LIVE_CHANNELS,
    runtimeShim.isBackgroundThrottled,
    runtimeShim.subscribeThrottleState
  );
}

function createDeferredFetchMock() {
  const origFetch = globalThis.fetch;
  const requests = [];

  globalThis.fetch = (url, init = {}) => {
    const login = String(url).split('/').pop();
    const signal = init.signal;
    let resolvePromise;
    let rejectPromise;
    const promise = new Promise((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });

    const record = {
      url: String(url),
      login,
      signal,
      aborted: Boolean(signal?.aborted),
      settled: false,
      resolveText(text, ok = true) {
        record.settled = true;
        resolvePromise({
          ok,
          text: async () => text,
        });
      },
      rejectError(err) {
        record.settled = true;
        rejectPromise(err);
      },
      ignoreAbort: false,
    };

    if (signal) {
      signal.addEventListener('abort', () => {
        record.aborted = true;
        if (!record.ignoreAbort && !record.settled) {
          record.settled = true;
          rejectPromise(new DOMException('Aborted', 'AbortError'));
        }
      });
    }

    requests.push(record);
    return promise;
  };

  return {
    requests,
    resolveBatch(batch, responder) {
      for (const req of batch) {
        const text = typeof responder === 'function' ? responder(req.login) : responder;
        req.resolveText(text);
      }
    },
    restore() {
      globalThis.fetch = origFetch;
    },
  };
}

test('1. TTL 普通重挂不重复：60s 内重挂命中缓存不重发，超过 60s 后重新请求', async () => {
  const clock = createFakeClock(1_000_000);
  const fetchMock = createDeferredFetchMock();
  const harness = createHooksHarness(loadRealLiveStreamersBarModule);
  harness.mod.resetTwitchCacheForTest();

  try {
    const cb1Calls = [];
    const inst1 = harness.mount(ids => cb1Calls.push(ids));
    assert.equal(fetchMock.requests.length, TWITCH_CHANNELS.length);
    assert.equal(inst1.result.checking, true);

    clock.advance(100);
    fetchMock.resolveBatch(fetchMock.requests, login =>
      login === 'imperialhal__' ? '2 hours, 10 minutes' : `${login} is offline`
    );
    await flushMicrotasks();

    assert.equal(inst1.result.checking, false);
    assert.deepEqual(cb1Calls, [['imperialhal']]);
    assert.equal(inst1.result.twitch.imperialhal.status, 'live');
    assert.equal(inst1.result.twitch.mande.status, 'offline');

    // Unmount and remount within 60s TTL (at +30s)
    inst1.unmount();
    clock.advance(30_000);

    const cb2Calls = [];
    const inst2 = harness.mount(ids => cb2Calls.push(ids));
    assert.equal(fetchMock.requests.length, TWITCH_CHANNELS.length, '60s 内重挂不得重复发起 fetch');
    assert.equal(inst2.result.checking, false);
    assert.deepEqual(cb2Calls, [['imperialhal']]);
    assert.equal(inst2.result.twitch.imperialhal.status, 'live');

    // Advance past 60s TTL (total +60_001ms since fetchedAt) and remount
    inst2.unmount();
    clock.advance(30_001);

    const cb3Calls = [];
    const inst3 = harness.mount(ids => cb3Calls.push(ids));
    assert.equal(fetchMock.requests.length, TWITCH_CHANNELS.length * 2, '超过 60s TTL 后重挂应重新发起 fetch');
    assert.equal(inst3.result.checking, true);

    fetchMock.resolveBatch(fetchMock.requests.slice(TWITCH_CHANNELS.length), login =>
      login === 'mande' ? '45 minutes' : `${login} is offline`
    );
    await flushMicrotasks();

    assert.equal(inst3.result.checking, false);
    assert.deepEqual(cb3Calls, [['mande']]);
    inst3.unmount();
  } finally {
    fetchMock.restore();
    clock.restore();
  }
});

test('2. 手动立即刷新：60s 缓存期内点击手动刷新立即绕过缓存发请求并更新状态', async () => {
  const clock = createFakeClock(2_000_000);
  const fetchMock = createDeferredFetchMock();
  const harness = createHooksHarness(loadRealLiveStreamersBarModule);
  harness.mod.resetTwitchCacheForTest();

  try {
    const cbCalls = [];
    const inst = harness.mount(ids => cbCalls.push(ids));
    fetchMock.resolveBatch(fetchMock.requests, () => 'offline');
    await flushMicrotasks();

    assert.equal(inst.result.checking, false);
    assert.deepEqual(cbCalls, [[]]);

    // Only 5s elapsed (well within 60s TTL)
    clock.advance(5_000);
    inst.result.triggerRefresh();

    assert.equal(inst.result.checking, true);
    assert.equal(fetchMock.requests.length, TWITCH_CHANNELS.length * 2, '手动刷新应立即绕过 60s 缓存');

    fetchMock.resolveBatch(fetchMock.requests.slice(TWITCH_CHANNELS.length), login =>
      login === 'iitztimmy' ? '1 hour, 5 minutes' : 'offline'
    );
    await flushMicrotasks();

    assert.equal(inst.result.checking, false);
    assert.equal(inst.result.twitch.iitztimmy.status, 'live');
    assert.deepEqual(cbCalls, [[], ['iitztimmy']]);
    inst.unmount();
  } finally {
    fetchMock.restore();
    clock.restore();
  }
});

test('3 & 4. 手动刷新中途节流 abort、恢复前台补一次、完成后不再重复，且旧结果不覆盖新结果', async () => {
  const clock = createFakeClock(3_000_000);
  const fetchMock = createDeferredFetchMock();
  const harness = createHooksHarness(loadRealLiveStreamersBarModule);
  harness.mod.resetTwitchCacheForTest();

  try {
    const cbCalls = [];
    const inst = harness.mount(ids => cbCalls.push(ids));

    // Initial run completes at t = 3_000_050 with imperialhal live
    clock.advance(50);
    fetchMock.resolveBatch(fetchMock.requests, login =>
      login === 'imperialhal__' ? '3 hours' : 'offline'
    );
    await flushMicrotasks();
    assert.deepEqual(cbCalls, [['imperialhal']]);

    // At +10s (within 60s TTL), user triggers manual refresh
    clock.advance(10_000);
    inst.result.triggerRefresh();
    const abortedBatch = fetchMock.requests.slice(TWITCH_CHANNELS.length);
    assert.equal(abortedBatch.length, TWITCH_CHANNELS.length);
    assert.equal(inst.result.checking, true);

    // Simulate one slow/misbehaving request that ignores AbortSignal so it can resolve late
    const staleSlowReq = abortedBatch.find(r => r.login === 'faide');
    assert.ok(staleSlowReq);
    staleSlowReq.ignoreAbort = true;

    // Enter background / game mode mid-flight -> must abort all in-flight controllers
    harness.setThrottled(true);
    assert.equal(inst.result.checking, false);
    for (const req of abortedBatch) {
      assert.equal(req.signal.aborted, true, `中途节流必须 abort ${req.login}`);
      assert.equal(req.aborted, true);
    }
    await flushMicrotasks();
    assert.deepEqual(cbCalls, [['imperialhal']], '中途 abort 不应触发新的 onLiveTwitchChange');

    // Return to foreground at +20s (still within old 60s TTL from t=50!)
    clock.advance(10_000);
    harness.setThrottled(false);

    const recoveryBatch = fetchMock.requests.slice(TWITCH_CHANNELS.length * 2);
    assert.equal(
      recoveryBatch.length,
      TWITCH_CHANNELS.length,
      '恢复前台后虽仍在旧 60s TTL 内，必须补一次手动刷新而非命中旧缓存'
    );
    assert.equal(inst.result.checking, true);

    // Complete recovery batch with faide offline and mande live
    fetchMock.resolveBatch(recoveryBatch, login =>
      login === 'mande' ? '20 minutes' : 'offline'
    );
    await flushMicrotasks();

    assert.equal(inst.result.checking, false);
    assert.equal(inst.result.twitch.faide.status, 'offline');
    assert.equal(inst.result.twitch.mande.status, 'live');
    assert.deepEqual(cbCalls, [['imperialhal'], ['mande']]);

    // Now the stale slow request from the aborted batch resolves late claiming faide is LIVE!
    staleSlowReq.resolveText('9 hours, 9 minutes');
    await flushMicrotasks();

    assert.equal(
      inst.result.twitch.faide.status,
      'offline',
      '被中断的旧请求晚到达结果不得覆盖新结果'
    );
    assert.deepEqual(cbCalls, [['imperialhal'], ['mande']], '旧请求晚到达不得再次触发回调');

    // Subsequent background -> foreground cycle within new 60s TTL should NOT re-fetch
    // because the manual refresh intent was cleared upon recovery completion
    clock.advance(5_000);
    harness.setThrottled(true);
    harness.setThrottled(false);
    assert.equal(
      fetchMock.requests.length,
      TWITCH_CHANNELS.length * 3,
      '补刷完成后已清除刷新意图，再次切后台恢复在 60s TTL 内应命中新缓存而不重发'
    );
    assert.equal(inst.result.twitch.mande.status, 'live');
    inst.unmount();
  } finally {
    fetchMock.restore();
    clock.restore();
  }
});

test('5. 父回调变化不重发：onLiveTwitchChange 引用变化不触发重发，且完成时调用最新回调', async () => {
  const clock = createFakeClock(4_000_000);
  const fetchMock = createDeferredFetchMock();
  const harness = createHooksHarness(loadRealLiveStreamersBarModule);
  harness.mod.resetTwitchCacheForTest();

  try {
    const cb1Calls = [];
    const cb2Calls = [];
    const cb3Calls = [];

    const inst = harness.mount(ids => cb1Calls.push(ids));
    assert.equal(fetchMock.requests.length, TWITCH_CHANNELS.length);

    // Parent re-renders with a new callback reference while request is in-flight
    inst.rerender(ids => cb2Calls.push(ids));
    assert.equal(
      fetchMock.requests.length,
      TWITCH_CHANNELS.length,
      '在途期间父回调变化不得触发重发'
    );

    // Resolve initial batch -> must call latest callback (cb2), NOT cb1
    fetchMock.resolveBatch(fetchMock.requests, login =>
      login === 'hiswattson' ? '15 minutes' : 'offline'
    );
    await flushMicrotasks();

    assert.deepEqual(cb1Calls, [], '旧回调不应被调用');
    assert.deepEqual(cb2Calls, [['hiswattson']], '应调用最新父回调');

    // Parent re-renders again with cb3 after completion (within TTL) -> must NOT re-fetch
    inst.rerender(ids => cb3Calls.push(ids));
    assert.equal(
      fetchMock.requests.length,
      TWITCH_CHANNELS.length,
      '完成后父回调变化不得触发重发'
    );
    assert.deepEqual(cb3Calls, []);
    inst.unmount();
  } finally {
    fetchMock.restore();
    clock.restore();
  }
});

test('6. 假时钟 3000ms 超时边界：单频道超时自动 abort 为 unknown，不阻塞整体完成与意图清理', async () => {
  const clock = createFakeClock(5_000_000);
  const fetchMock = createDeferredFetchMock();
  const harness = createHooksHarness(loadRealLiveStreamersBarModule);
  harness.mod.resetTwitchCacheForTest();

  try {
    const cbCalls = [];
    const inst = harness.mount(ids => cbCalls.push(ids));

    // Resolve all channels EXCEPT sweetdreams
    for (const req of fetchMock.requests) {
      if (req.login !== 'sweetdreams') {
        req.resolveText(req.login === 'imperialhal__' ? '1 hour' : 'offline');
      }
    }
    await flushMicrotasks();
    assert.equal(inst.result.checking, true);

    // Advance fake clock by 3000ms -> sweetdreams times out and aborts
    clock.advance(3_000);
    await flushMicrotasks();

    const timedOutReq = fetchMock.requests.find(r => r.login === 'sweetdreams');
    assert.equal(timedOutReq.aborted, true);
    assert.equal(inst.result.checking, false);
    assert.equal(inst.result.twitch.sweetdreams.status, 'unknown');
    assert.equal(inst.result.twitch.imperialhal.status, 'live');
    assert.deepEqual(cbCalls, [['imperialhal']]);
    inst.unmount();
  } finally {
    fetchMock.restore();
    clock.restore();
  }
});
