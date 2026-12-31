import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const materialH = readFileSync(resolve(root, 'src-tauri/host-backdrop/material.h'), 'utf8');
const hostCpp = readFileSync(resolve(root, 'src-tauri/host-backdrop/host.cpp'), 'utf8');
const hostBackdropRs = readFileSync(resolve(root, 'src-tauri/src/host_backdrop.rs'), 'utf8');

test('material.h keeps strict owner() verification in detach and restore before DWM calls', () => {
  assert.match(
    materialH,
    /bool owner\(HWND hwnd\) noexcept \{[\s\S]*?IsWindow\(hwnd\)[\s\S]*?GetAncestor\(hwnd, GA_ROOT\) == hwnd[\s\S]*?GetWindowThreadProcessId\(hwnd, &pid\) == GetCurrentThreadId\(\)[\s\S]*?pid == GetCurrentProcessId\(\)/,
    'owner() must keep full window/root/thread/process checks',
  );
  assert.match(
    materialH,
    /HRESULT detach\(HWND hwnd, int exiting\) noexcept \{\s*if \(!owner\(hwnd\) \|\| \(active && active->hwnd != hwnd\)\) return E_ACCESSDENIED;/,
    'detach() must strictly reject invalid, reused, or foreign HWNDs',
  );
  const restoreIdx = materialH.indexOf('HRESULT restore(bool provenDestroyed = false) noexcept');
  assert.ok(restoreIdx >= 0);
  const restoreBody = materialH.slice(restoreIdx, restoreIdx + 1200);
  const destroyedGuardIdx = restoreBody.indexOf('if (provenDestroyed || destroyed) {');
  const ownerGuardIdx = restoreBody.indexOf('if (!owner(hwnd)) return E_HANDLE;');
  const firstDwmIdx = restoreBody.indexOf('DwmSetWindowAttribute(');
  assert.ok(destroyedGuardIdx > 0, 'restore() must guard provenDestroyed || destroyed before owner(hwnd)');
  assert.ok(ownerGuardIdx > destroyedGuardIdx, 'owner(hwnd) check must come after provenDestroyed guard');
  assert.ok(firstDwmIdx > ownerGuardIdx, 'restore() must never invoke DwmSetWindowAttribute before owner(hwnd)');
});

test('material.h splits owned cleanup, catches ShutdownQueueAsync exceptions, and preserves first HRESULT', () => {
  assert.match(
    materialH,
    /HRESULT cleanupOwnedResources\(bool exiting, bool provenDestroyed = false\) noexcept \{\s*HRESULT result = release\(provenDestroyed\);\s*auto record = \[&\]\(HRESULT hr\) \{ if \(FAILED\(hr\) && SUCCEEDED\(result\)\) result = hr; \};\s*if \(exiting && initialized\) \{\s*if \(ownQueue\) \{\s*try \{[\s\S]*?auto shutdown = ownQueue\.ShutdownQueueAsync\(\);\s*\} catch \(\.\.\.\) \{\s*record\(winrt::to_hresult\(\)\);\s*\}\s*ownQueue = nullptr;\s*\}\s*winrt::uninit_apartment\(\);\s*initialized = false;\s*\}\s*return result;\s*\}/,
    'cleanupOwnedResources must catch ShutdownQueueAsync throws, preserve first HRESULT, clear ownQueue, and uninit our own STA',
  );
  assert.match(
    materialH,
    /return guarded\(hwnd, \[&\] \{\s*check_hresult\(cleanupOwnedResources\(exiting != 0\)\);\s*\}\);/,
    'non-destroyed detach() must call cleanupOwnedResources with provenDestroyed=false and propagate failing HRESULT',
  );
});

test('material.h records destroy evidence only from verified WM_DESTROY and skips DWM even on reused HWND', () => {
  assert.match(
    materialH,
    /bool changedSystem\{\}, changedHost\{\}, changedBorder\{\}, changedCorner\{\}, destroyed\{\};/,
    'Material must carry a destroyed evidence bit',
  );
  assert.match(
    materialH,
    /if \(!SetWindowSubclass\(hwnd, lifecycle, 1, 0\)\) throw winrt::hresult_error\(E_FAIL\);\s*subclassedHwnd = hwnd;/,
    'attach() must record subclassedHwnd only after SetWindowSubclass succeeds',
  );
  assert.match(
    materialH,
    /if \(msg == WM_DESTROY\) \{\s*const bool isOwned = \(subclassedHwnd == hwnd\) \|\| \(active && active->hwnd == hwnd\);\s*RemoveWindowSubclass\(hwnd, lifecycle, id\);\s*if \(isOwned && subclassedHwnd == hwnd\) subclassedHwnd = nullptr;\s*if \(isOwned\) \{\s*if \(active && active->hwnd == hwnd\) active->destroyed = true;\s*if \(busy\) \{\s*interrupted = destroying = pendingDisable = pendingExit = deferredDestroyVerified = true;\s*deferredDestroyHwnd = hwnd;\s*\} else \{\s*busy = true;\s*cleanupOwnedResources\(true, true\);\s*busy = false;\s*\}\s*\}/,
    'WM_DESTROY must only mark destroyed / defer destroy for verified owned HWNDs',
  );
  assert.match(
    materialH,
    /\} catch \(\.\.\.\) \{\s*result = winrt::to_hresult\(\);\s*const bool provenDestroyed = \(deferredDestroyVerified && deferredDestroyHwnd == hwnd\) \|\|\s*\(active && active->hwnd == hwnd && active->destroyed\);\s*release\(provenDestroyed\);\s*\}/,
    'guarded() catch must pass provenDestroyed to release() so reused HWNDs never receive DWM writes',
  );
  assert.match(
    materialH,
    /const bool doDeferredDestroy = doExit && deferredDestroyVerified && deferredDestroyHwnd == hwnd;[\s\S]*?destroying = false;\s*pendingExit = false;\s*pendingDisable = false;\s*deferredDestroyVerified = false;\s*deferredDestroyHwnd = nullptr;[\s\S]*?if \(doDeferredDestroy\) \{\s*busy = true;\s*disableHr = cleanupOwnedResources\(true, true\);\s*busy = false;\s*\}/,
    'guarded() must clear all pending flags before running deferred owned cleanup with provenDestroyed=true',
  );
  // Ensure destroyed bit is only ever assigned true inside lifecycle(WM_DESTROY).
  const destroyedAssignments = materialH.match(/destroyed\s*=/g) ?? [];
  assert.equal(destroyedAssignments.length, 1, 'active->destroyed must only be set true once in WM_DESTROY');
});

test('offline model: proven destroyed HWND reuse, guarded catch throw, and throwing ShutdownQueueAsync', () => {
  const S_OK = 0;
  const E_HANDLE = -2147024890;
  const E_ACCESSDENIED = -2147024891;
  const E_FAIL = -2147467259;
  const E_UNEXPECTED = -2147418113;

  function makeEnv(opts: { ownerResult?: boolean; shutdownThrowHr?: number | null; targetThrowHr?: number | null }) {
    let dwmWrites = 0;
    let targetClosed = 0;
    let queueShutdowns = 0;
    let uninitCalls = 0;
    const state = {
      initialized: true,
      busy: false,
      ownQueue: true,
      subclassedHwnd: 0x100 as number | null,
      deferredDestroyHwnd: null as number | null,
      interrupted: false,
      destroying: false,
      pendingDisable: false,
      pendingExit: false,
      deferredDestroyVerified: false,
      restoreError: S_OK,
      active: { hwnd: 0x100, destroyed: false } as { hwnd: number; destroyed: boolean } | null,
    };
    const owner = () => opts.ownerResult ?? true;
    const record = (cur: number, hr: number) => (hr < 0 && cur >= 0 ? hr : cur);

    const restore = (m: { hwnd: number; destroyed: boolean }, provenDestroyed: boolean) => {
      let result = S_OK;
      targetClosed += 1;
      if (opts.targetThrowHr) result = record(result, opts.targetThrowHr);
      if (provenDestroyed || m.destroyed) {
        return record(result, E_HANDLE);
      }
      if (!owner()) return E_HANDLE;
      dwmWrites += 1;
      return result;
    };

    const release = (provenDestroyed = false) => {
      if (state.active) {
        const skipDwm = provenDestroyed || state.active.destroyed;
        state.restoreError = restore(state.active, skipDwm);
        state.active = null;
      }
      return state.restoreError;
    };

    const cleanupOwnedResources = (exiting: boolean, provenDestroyed = false) => {
      let result = release(provenDestroyed);
      if (exiting && state.initialized) {
        if (state.ownQueue) {
          queueShutdowns += 1;
          if (opts.shutdownThrowHr) result = record(result, opts.shutdownThrowHr);
          state.ownQueue = false;
        }
        uninitCalls += 1;
        state.initialized = false;
      }
      return result;
    };

    const wmDestroy = (hwnd: number) => {
      const isOwned = state.subclassedHwnd === hwnd || (state.active !== null && state.active.hwnd === hwnd);
      if (isOwned && state.subclassedHwnd === hwnd) state.subclassedHwnd = null;
      if (isOwned) {
        if (state.active && state.active.hwnd === hwnd) state.active.destroyed = true;
        if (state.busy) {
          state.interrupted = state.destroying = state.pendingDisable = state.pendingExit = state.deferredDestroyVerified = true;
          state.deferredDestroyHwnd = hwnd;
        } else {
          state.busy = true;
          cleanupOwnedResources(true, true);
          state.busy = false;
        }
      }
    };

    const guarded = (hwnd: number, action: () => void) => {
      if (!owner() || (state.active && state.active.hwnd !== hwnd)) return E_ACCESSDENIED;
      state.busy = true;
      state.interrupted = false;
      let result = S_OK;
      try {
        action();
        if (state.interrupted && state.active) throw E_FAIL;
      } catch (err) {
        result = typeof err === 'number' ? err : E_FAIL;
        const provenDestroyed =
          (state.deferredDestroyVerified && state.deferredDestroyHwnd === hwnd) ||
          (state.active !== null && state.active.hwnd === hwnd && state.active.destroyed);
        release(provenDestroyed);
      }
      state.busy = false;
      const doExit = state.destroying || state.pendingExit;
      const doDisable = doExit || state.pendingDisable;
      const doDeferredDestroy = doExit && state.deferredDestroyVerified && state.deferredDestroyHwnd === hwnd;
      if (doDisable) {
        state.destroying = state.pendingExit = state.pendingDisable = state.deferredDestroyVerified = false;
        state.deferredDestroyHwnd = null;
        let disableHr = S_OK;
        if (doDeferredDestroy) {
          state.busy = true;
          disableHr = cleanupOwnedResources(true, true);
          state.busy = false;
        } else {
          disableHr = E_ACCESSDENIED;
        }
        if (disableHr < 0) result = disableHr;
      }
      return result;
    };

    const detach = (hwnd: number, exiting: boolean) => {
      if (!owner() || (state.active && state.active.hwnd !== hwnd)) return E_ACCESSDENIED;
      return cleanupOwnedResources(exiting, false);
    };

    return {
      state,
      wmDestroy,
      guarded,
      detach,
      cleanupOwnedResources,
      metrics: () => ({ dwmWrites, targetClosed, queueShutdowns, uninitCalls }),
    };
  }

  // Case 1: WM_DESTROY during busy + immediate HWND reuse (owner()==true) must do 0 DWM writes.
  {
    const env = makeEnv({ ownerResult: true });
    const hr = env.guarded(0x100, () => {
      env.wmDestroy(0x100);
    });
    assert.equal(hr, E_HANDLE);
    assert.deepEqual(env.metrics(), { dwmWrites: 0, targetClosed: 1, queueShutdowns: 1, uninitCalls: 1 });
    assert.equal(env.state.active, null);
    assert.equal(env.state.ownQueue, false);
    assert.equal(env.state.initialized, false);
  }

  // Case 2: WM_DESTROY during busy + action throws into guarded() catch + HWND reuse => 0 DWM writes.
  {
    const env = makeEnv({ ownerResult: true });
    const hr = env.guarded(0x100, () => {
      env.wmDestroy(0x100);
      throw E_UNEXPECTED;
    });
    assert.equal(hr, E_HANDLE);
    assert.deepEqual(env.metrics(), { dwmWrites: 0, targetClosed: 1, queueShutdowns: 1, uninitCalls: 1 });
  }

  // Case 3: ShutdownQueueAsync throws => no terminate, preserves FIRST failing HRESULT, completes cleanup.
  {
    const env = makeEnv({ targetThrowHr: E_FAIL, shutdownThrowHr: E_UNEXPECTED });
    const hr = env.cleanupOwnedResources(true, true);
    assert.equal(hr, E_FAIL);
    assert.deepEqual(env.metrics(), { dwmWrites: 0, targetClosed: 1, queueShutdowns: 1, uninitCalls: 1 });
  }

  // Case 4: ShutdownQueueAsync throws after clean provenDestroyed target close => preserves E_HANDLE (first failure).
  {
    const env = makeEnv({ shutdownThrowHr: E_UNEXPECTED });
    const hr = env.cleanupOwnedResources(true, true);
    assert.equal(hr, E_HANDLE);
    assert.deepEqual(env.metrics(), { dwmWrites: 0, targetClosed: 1, queueShutdowns: 1, uninitCalls: 1 });
  }

  // Case 5: External detach on foreign HWND is rejected without releasing owned resources.
  {
    const env = makeEnv({ ownerResult: true });
    const hr = env.detach(0x999, true);
    assert.equal(hr, E_ACCESSDENIED);
    assert.deepEqual(env.metrics(), { dwmWrites: 0, targetClosed: 0, queueShutdowns: 0, uninitCalls: 0 });
    assert.notEqual(env.state.active, null);
  }
});

test('host.cpp keeps frozen material parameters untouched', () => {
  assert.match(
    hostCpp,
    /return setMaterial\(hwnd, \{0, 8, 3, -10, 5, 100, compact != 0\}\);/,
    'frozen reference material parameters must remain unchanged',
  );
});

test('host_backdrop.rs prevents recursive invalidation and preserves owner() & failed disable semantics', () => {
  assert.match(
    hostBackdropRs,
    /static INVALIDATING: Cell<bool> = const \{ Cell::new\(false\) \};/,
    'host_backdrop.rs must define a thread-local INVALIDATING reentrancy guard',
  );
  assert.match(
    hostBackdropRs,
    /struct ResetFlag<'a>\(&'a Cell<bool>\);\s*impl Drop for ResetFlag<'_>/,
    'INVALIDATING must be reset via RAII Drop even on panic',
  );
  assert.match(
    hostBackdropRs,
    /extern "C" fn backdrop_invalidated\(\) \{\s*invalidate\(\);\s*let entered = INVALIDATING\.with/,
    'backdrop_invalidated() must bump revision and guard against reentrant signal()',
  );
  assert.match(
    hostBackdropRs,
    /fn note_disable_result\(hr: i32, exiting: bool\) -> i32 \{\s*if hr != 0 && !exiting \{[\s\S]*?backdrop_invalidated\(\);[\s\S]*?\}\s*hr\s*\}/,
    'note_disable_result must invalidate on nonzero non-exiting hr and return real hr',
  );
  assert.match(
    hostBackdropRs,
    /fn owner\(win: &WebviewWindow\) -> Option<Hwnd>/,
    'host_backdrop.rs owner() check must remain intact',
  );
});
