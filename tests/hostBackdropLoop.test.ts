import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import { bindHostBackdrop, createBackdropController } from '../src/lib/hostBackdrop.ts';

type Listener = () => void;

function createFakeDom(initial = { focused: true, hidden: false, policyMatches: true }) {
  const windowListeners = new Map<string, Set<Listener>>();
  const docListeners = new Map<string, Set<Listener>>();
  const policyListeners = new Set<Listener>();
  const classes = new Set<string>(['tauri-frameless']);
  const dataset: Record<string, string | undefined> = { hostGlass: '1' };

  const add = (map: Map<string, Set<Listener>>, type: string, fn: Listener) => {
    let set = map.get(type);
    if (!set) map.set(type, (set = new Set()));
    set.add(fn);
  };
  const remove = (map: Map<string, Set<Listener>>, type: string, fn: Listener) => {
    map.get(type)?.delete(fn);
  };
  const emit = (map: Map<string, Set<Listener>>, type: string) => {
    for (const fn of [...(map.get(type) ?? [])]) fn();
  };

  const state = { ...initial };
  const mediaQuery = {
    get matches() {
      return state.policyMatches;
    },
    addEventListener(_type: string, fn: Listener) {
      policyListeners.add(fn);
    },
    removeEventListener(_type: string, fn: Listener) {
      policyListeners.delete(fn);
    },
    setMatches(v: boolean) {
      state.policyMatches = v;
      for (const fn of [...policyListeners]) fn();
    },
  };

  const fakeWindow = {
    addEventListener: (type: string, fn: Listener) => add(windowListeners, type, fn),
    removeEventListener: (type: string, fn: Listener) => remove(windowListeners, type, fn),
    dispatchWindow: (type: string) => emit(windowListeners, type),
    matchMedia: () => mediaQuery,
  };

  const fakeDocument = {
    get hidden() {
      return state.hidden;
    },
    hasFocus: () => state.focused,
    documentElement: {
      classList: {
        remove: (name: string) => classes.delete(name),
        has: (name: string) => classes.has(name),
      },
      dataset,
    },
    querySelector: () => null,
    addEventListener: (type: string, fn: Listener) => add(docListeners, type, fn),
    removeEventListener: (type: string, fn: Listener) => remove(docListeners, type, fn),
    dispatchDoc: (type: string) => emit(docListeners, type),
  };

  class FakeMutationObserver {
    observe() {}
    disconnect() {}
  }

  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevMO = (globalThis as Record<string, unknown>).MutationObserver;
  (globalThis as Record<string, unknown>).window = fakeWindow;
  (globalThis as Record<string, unknown>).document = fakeDocument;
  (globalThis as Record<string, unknown>).MutationObserver = FakeMutationObserver;

  return {
    state,
    classes,
    dataset,
    mediaQuery,
    fakeWindow,
    fakeDocument,
    restore() {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).MutationObserver = prevMO;
    },
  };
}

test('repeated async backdrop-off events never trigger an infinite sync(false) IPC loop', async t => {
  const dom = createFakeDom();
  t.after(() => dom.restore());

  const calls: Array<{ enable: boolean; compact: boolean }> = [];
  const readyLog: boolean[] = [];

  const send = createBackdropController(async (enable, compact) => {
    calls.push({ enable, compact });
    if (!enable) {
      // Simulate native restoreError latched: every disable fails and emits backdrop-off asynchronously.
      queueMicrotask(() => dom.fakeWindow.dispatchWindow('backdrop-off'));
      throw new Error('E_HANDLE restoreError latched');
    }
    return true;
  });

  const teardown = bindHostBackdrop(true, ready => readyLog.push(ready), send);
  await tick();
  assert.deepEqual(calls, [{ enable: true, compact: false }]);
  assert.equal(readyLog.at(-1), true);

  // Fire 50 asynchronous backdrop-off notifications directly from native.
  for (let i = 0; i < 50; i += 1) {
    dom.fakeWindow.dispatchWindow('backdrop-off');
    await tick();
  }
  assert.equal(calls.length, 1, 'backdrop-off must never echo sync(false) back to native');
  assert.equal(readyLog.at(-1), false);
  assert.equal(dom.classes.has('tauri-frameless'), false);
  assert.equal(dom.dataset.hostGlass, undefined);

  // Teardown after backdrop-off must not hammer failing disable again.
  teardown?.();
  await tick();
  assert.equal(calls.length, 1);
});

test('real user focus and reduced-transparency recovery retry once and restore ready state', async t => {
  const dom = createFakeDom({ focused: true, hidden: false, policyMatches: true });
  t.after(() => dom.restore());

  const calls: boolean[] = [];
  const readyLog: boolean[] = [];
  let failNextDisable = true;

  const send = createBackdropController(async enable => {
    calls.push(enable);
    if (!enable && failNextDisable) {
      failNextDisable = false;
      queueMicrotask(() => dom.fakeWindow.dispatchWindow('backdrop-off'));
      throw new Error('E_HANDLE restoreError');
    }
    return enable;
  });

  const teardown = bindHostBackdrop(true, ready => readyLog.push(ready), send);
  await tick();
  assert.deepEqual(calls, [true]);
  assert.equal(readyLog.at(-1), true);

  // Blur revokes once, native disable fails and emits backdrop-off (must terminate cleanly!).
  dom.state.focused = false;
  dom.fakeWindow.dispatchWindow('blur');
  await tick();
  await tick();
  assert.deepEqual(calls, [true, false]);
  assert.equal(readyLog.at(-1), false);

  // Duplicate blur without a new enable intent must not re-send disable.
  dom.fakeWindow.dispatchWindow('blur');
  await tick();
  assert.deepEqual(calls, [true, false]);

  // Real new user focus retries once and succeeds.
  dom.state.focused = true;
  dom.fakeWindow.dispatchWindow('focus');
  await tick();
  assert.deepEqual(calls, [true, false, true]);
  assert.equal(readyLog.at(-1), true);

  // Reduced-transparency toggled on -> revokes once; toggled off -> recovers once.
  dom.mediaQuery.setMatches(false);
  await tick();
  assert.deepEqual(calls, [true, false, true, false]);
  assert.equal(readyLog.at(-1), false);

  dom.mediaQuery.setMatches(true);
  await tick();
  assert.deepEqual(calls, [true, false, true, false, true]);
  assert.equal(readyLog.at(-1), true);

  teardown?.();
  await tick();
  assert.deepEqual(calls, [true, false, true, false, true, false]);
});

test('late enable success after backdrop-off revokes once and terminates even if disable fails', async t => {
  const dom = createFakeDom();
  t.after(() => dom.restore());

  const pendingEnable = Promise.withResolvers<boolean>();
  const calls: boolean[] = [];
  const readyLog: boolean[] = [];

  const send = createBackdropController(async enable => {
    calls.push(enable);
    if (enable) return pendingEnable.promise;
    queueMicrotask(() => dom.fakeWindow.dispatchWindow('backdrop-off'));
    throw new Error('E_HANDLE restoreError');
  });

  const teardown = bindHostBackdrop(true, ready => readyLog.push(ready), send);
  await tick();
  assert.deepEqual(calls, [true]);

  // Native emits backdrop-off while enable is still in flight.
  dom.fakeWindow.dispatchWindow('backdrop-off');
  await tick();
  assert.deepEqual(calls, [true], 'in-flight backdrop-off must not send disable immediately');
  assert.equal(readyLog.at(-1), false);

  // Enable unexpectedly resolves true: frontend revokes that fresh attach ONCE;
  // failing disable emits backdrop-off, which must NOT trigger another disable.
  pendingEnable.resolve(true);
  await tick();
  await tick();
  assert.deepEqual(calls, [true, false]);
  assert.equal(readyLog.at(-1), false);

  teardown?.();
  await tick();
  assert.deepEqual(calls, [true, false]);
});
