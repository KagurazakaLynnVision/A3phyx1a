// Red-Green test suite for MeshAvatarStage WebGL2 context ownership & instance-generation lifecycle.
// Zero external dependencies, offline, runs directly on Node 24 against the real TypeScript module:
//   src/components/avatar/meshWebglLifecycle.ts
// Run: node --test scripts/test_mesh_webgl_ownership.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CONTEXT_LOST_ERROR_MESSAGE,
  createMeshStageController,
  scheduleCanvasUnmountRelease,
} from '../src/components/avatar/meshWebglLifecycle.ts';

const MAX_ACTIVE_CONTEXTS = 16;

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

function createWebGLEnv({
  enforceCap = true,
  maxActive = MAX_ACTIVE_CONTEXTS,
  supportLoseContext = true,
  throwOnGetExtension = false,
} = {}) {
  const uniqueContexts = new Set();
  let maxActiveUnique = 0;
  let totalGetContextCalls = 0;
  let loseContextCalls = 0;

  const activeUniqueContexts = () =>
    [...uniqueContexts].filter((gl) => !gl.isContextLost());

  const lostUniqueContexts = () =>
    [...uniqueContexts].filter((gl) => gl.isContextLost());

  class MockWebGL2Context {
    constructor(canvas) {
      this.canvas = canvas;
      this._lost = false;
      this.textures = new Set();
      this.buffers = new Set();
      this.vaos = new Set();
      this.programs = new Set();
      this._nextId = 1;
    }
    isContextLost() {
      return this._lost;
    }
    getExtension(name) {
      if (name !== 'WEBGL_lose_context') return null;
      if (throwOnGetExtension) {
        throw new Error('WEBGL_lose_context extension access denied');
      }
      if (!supportLoseContext) return null;
      return {
        loseContext: () => {
          loseContextCalls += 1;
          if (this._lost) return;
          this._lost = true;
          this.textures.clear();
          this.buffers.clear();
          this.vaos.clear();
          this.programs.clear();
          this.canvas.dispatchEvent({
            type: 'webglcontextlost',
            defaultPrevented: false,
            preventDefault() {
              this.defaultPrevented = true;
            },
          });
        },
        restoreContext: () => {
          this._lost = false;
          this.canvas.dispatchEvent({ type: 'webglcontextrestored' });
        },
      };
    }
    createTexture() { const o = { id: this._nextId++ }; this.textures.add(o); return o; }
    deleteTexture(o) { this.textures.delete(o); }
    createBuffer() { const o = { id: this._nextId++ }; this.buffers.add(o); return o; }
    deleteBuffer(o) { this.buffers.delete(o); }
    createVertexArray() { const o = { id: this._nextId++ }; this.vaos.add(o); return o; }
    deleteVertexArray(o) { this.vaos.delete(o); }
    createProgram() { const o = { id: this._nextId++ }; this.programs.add(o); return o; }
    deleteProgram(o) { this.programs.delete(o); }
    liveGpuObjects() {
      return this.textures.size + this.buffers.size + this.vaos.size + this.programs.size;
    }
  }

  class MockCanvas {
    constructor({ connected = true } = {}) {
      this.isConnected = connected;
      this._gl = null;
      this._listeners = new Map();
      this.getContextCalls = 0;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }
    dispatchEvent(event) {
      for (const fn of [...(this._listeners.get(event.type) ?? [])]) {
        fn(event);
      }
    }
    getContext(kind) {
      totalGetContextCalls += 1;
      this.getContextCalls += 1;
      if (kind !== 'webgl2') return null;
      if (this._gl) return this._gl;
      if (enforceCap && activeUniqueContexts().length >= maxActive) {
        return null;
      }
      const gl = new MockWebGL2Context(this);
      this._gl = gl;
      uniqueContexts.add(gl);
      maxActiveUnique = Math.max(maxActiveUnique, activeUniqueContexts().length);
      return gl;
    }
  }

  function buildFakeAvatar(canvas, label = 'avatar') {
    const gl = canvas.getContext('webgl2');
    if (!gl) throw new Error('WebGL2 is not available');
    const prog = gl.createProgram();
    const tex = gl.createTexture();
    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    let destroyed = false;
    let destroyCount = 0;
    let params = { angleX: 0 };

    return {
      label,
      gl,
      get destroyed() {
        return destroyed;
      },
      get destroyCount() {
        return destroyCount;
      },
      setAutoIdle() {},
      setAutoMotion() {},
      setParameters(v) {
        params = { ...v };
      },
      getParameters() {
        return { ...params };
      },
      advance() {},
      destroy() {
        if (destroyed) return;
        destroyed = true;
        destroyCount += 1;
        gl.deleteTexture(tex);
        gl.deleteVertexArray(vao);
        gl.deleteBuffer(buf);
        gl.deleteProgram(prog);
      },
    };
  }

  function stats() {
    let liveGpuObjects = 0;
    for (const gl of uniqueContexts) {
      liveGpuObjects += gl.liveGpuObjects();
    }
    return {
      totalUniqueContexts: uniqueContexts.size,
      activeUniqueContexts: activeUniqueContexts().length,
      lostUniqueContexts: lostUniqueContexts().length,
      maxActiveUnique,
      totalGetContextCalls,
      loseContextCalls,
      liveGpuObjects,
    };
  }

  return { MockCanvas, buildFakeAvatar, stats, uniqueContexts };
}

function createStageHarness() {
  let status = 'idle';
  let errorMessage = '';
  let avatar = null;
  let readyCount = 0;
  const controller = createMeshStageController({
    onStatusChange: (s) => {
      status = s;
    },
    onErrorMessageChange: (m) => {
      errorMessage = m;
    },
    onAvatarChange: (a) => {
      avatar = a;
    },
    onReady: () => {
      readyCount += 1;
    },
  });
  return {
    controller,
    get status() {
      return status;
    },
    get errorMessage() {
      return errorMessage;
    },
    get avatar() {
      return avatar;
    },
    get readyCount() {
      return readyCount;
    },
  };
}

// ============================================================================
// RED TESTS: Verify legacy / naive bugs fail reproducibly before our fix
// ============================================================================

test('RED-1: Legacy unmount without loseContext exhausts 16-context cap before 30 toggle cycles', () => {
  const env = createWebGLEnv({ enforceCap: true, maxActive: MAX_ACTIVE_CONTEXTS });
  let failedCycle = null;

  for (let i = 1; i <= 30; i++) {
    const canvas = new env.MockCanvas({ connected: true });
    try {
      const av = env.buildFakeAvatar(canvas, `legacy-${i}`);
      av.destroy();
      canvas.isConnected = false;
    } catch {
      failedCycle = i;
      break;
    }
  }

  assert.equal(failedCycle, MAX_ACTIVE_CONTEXTS + 1);
  assert.equal(env.stats().activeUniqueContexts, MAX_ACTIVE_CONTEXTS);
});

test('RED-2: Legacy onContextLost without generation invalidation lets late creation overwrite error -> ready', async () => {
  const env = createWebGLEnv();
  const canvas = new env.MockCanvas({ connected: true });
  const deferred = createDeferred();

  // Exact legacy logic from old MeshAvatarStage.tsx
  let cancelled = false;
  let instance = null;
  let status = 'loading';
  const onContextLost = (event) => {
    event.preventDefault();
    if (cancelled) return;
    if (instance) {
      instance.destroy();
      instance = null;
    }
    status = 'error';
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  const run = (async () => {
    const avatar = await deferred.promise;
    if (cancelled) {
      avatar.destroy();
      return;
    }
    instance = avatar;
    status = 'ready';
  })();

  canvas.dispatchEvent({ type: 'webglcontextlost', preventDefault() {} });
  assert.equal(status, 'error');

  deferred.resolve(env.buildFakeAvatar(canvas, 'late-after-loss'));
  await run;

  // Legacy bug: status wrongly flipped back to 'ready'!
  assert.equal(status, 'ready');
  instance.destroy();
});

test('RED-3: Naive cleanup calling canvas.getContext("webgl2") during init unmount creates spurious context', () => {
  const env = createWebGLEnv();
  const canvas = new env.MockCanvas({ connected: true });

  // Unmount before createMeshAvatar ever called getContext('webgl2')
  canvas.isConnected = false;
  canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();

  // Bug: a brand-new WebGL2 context was created just to lose it!
  assert.equal(env.stats().totalUniqueContexts, 1);
  assert.equal(canvas.getContextCalls, 1);
});

test('RED-4: Naive loseContext in bundle cleanup breaks same-canvas bundle replacement', () => {
  const env = createWebGLEnv();
  const canvas = new env.MockCanvas({ connected: true });

  const a = env.buildFakeAvatar(canvas, 'A');
  a.destroy();
  a.gl.getExtension('WEBGL_lose_context').loseContext();

  const b = env.buildFakeAvatar(canvas, 'B');
  assert.equal(b.gl, a.gl);
  assert.equal(b.gl.isContextLost(), true, 'Context is already lost on bundle B!');
  b.destroy();
});

// ============================================================================
// GREEN TESTS: Verify production meshWebglLifecycle.ts across all 7+ scenarios
// ============================================================================

test('GREEN-1: StrictMode double-mount reuses single WebGL2 context safely and loses on real unmount', async () => {
  const env = createWebGLEnv();
  const canvas = new env.MockCanvas({ connected: true });
  const stage = createStageHarness();

  const d1 = createDeferred();
  const d2 = createDeferred();

  // Mount 1
  const cleanup1 = stage.controller.mountBundle(canvas, () => d1.promise);
  // StrictMode simulated unmount 1 (canvas remains connected in DOM)
  cleanup1();
  // StrictMode simulated remount 2 (synchronously acquires new ownership token)
  const cleanup2 = stage.controller.mountBundle(canvas, () => d2.promise);

  await flushMicrotasks();

  // Resolve Mount 2 first, then Mount 1 late
  const av2 = env.buildFakeAvatar(canvas, 'strict-2');
  d2.resolve(av2);
  await flushMicrotasks();

  assert.equal(stage.status, 'ready');
  assert.equal(stage.avatar, av2);
  assert.equal(av2.gl.isContextLost(), false);
  assert.equal(env.stats().totalUniqueContexts, 1);
  assert.equal(env.stats().activeUniqueContexts, 1);
  assert.equal(env.stats().lostUniqueContexts, 0);

  // Late resolution of Mount 1 must self-destruct without losing Mount 2's context
  const av1 = env.buildFakeAvatar(canvas, 'strict-1');
  d1.resolve(av1);
  await flushMicrotasks();

  assert.equal(av1.destroyed, true);
  assert.equal(av2.destroyed, false);
  assert.equal(stage.avatar, av2);
  assert.equal(av2.gl.isContextLost(), false);
  assert.equal(env.stats().totalUniqueContexts, 1);
  assert.equal(env.stats().activeUniqueContexts, 1);

  // Real unmount: detach canvas from DOM
  canvas.isConnected = false;
  cleanup2();
  scheduleCanvasUnmountRelease(canvas);
  await flushMicrotasks();

  assert.equal(av2.destroyed, true);
  assert.equal(stage.avatar, null);
  assert.equal(env.stats().totalUniqueContexts, 1);
  assert.equal(env.stats().activeUniqueContexts, 0);
  assert.equal(env.stats().lostUniqueContexts, 1);
  assert.equal(env.stats().liveGpuObjects, 0);
});

test('GREEN-2: Same-canvas 30 consecutive bundle replacements reuse 1 unique context and release cleanly', async () => {
  const env = createWebGLEnv();
  const canvas = new env.MockCanvas({ connected: true });
  const stage = createStageHarness();

  const createdAvatars = [];
  let cleanup = null;

  for (let i = 1; i <= 30; i++) {
    if (cleanup) cleanup();
    cleanup = stage.controller.mountBundle(canvas, async (c) => {
      const av = env.buildFakeAvatar(c, `bundle-${i}`);
      createdAvatars.push(av);
      return av;
    });
    await flushMicrotasks();

    assert.equal(stage.status, 'ready');
    assert.equal(stage.avatar, createdAvatars[i - 1]);
    assert.equal(env.stats().totalUniqueContexts, 1);
    assert.equal(env.stats().activeUniqueContexts, 1);
    assert.equal(env.stats().lostUniqueContexts, 0);
  }

  // All 29 previous avatars destroyed, only #30 active
  for (let i = 0; i < 29; i++) {
    assert.equal(createdAvatars[i].destroyed, true);
  }
  assert.equal(createdAvatars[29].destroyed, false);
  assert.equal(stage.readyCount, 30);

  // Final unmount
  canvas.isConnected = false;
  cleanup();
  scheduleCanvasUnmountRelease(canvas);
  await flushMicrotasks();

  assert.equal(createdAvatars[29].destroyed, true);
  assert.equal(env.stats().totalUniqueContexts, 1);
  assert.equal(env.stats().activeUniqueContexts, 0);
  assert.equal(env.stats().lostUniqueContexts, 1);
  assert.equal(env.stats().liveGpuObjects, 0);
});

test('GREEN-3: 30 mount/unmount toggle cycles stay at max 1 active unique context and end at 0', async () => {
  const env = createWebGLEnv({ enforceCap: true, maxActive: MAX_ACTIVE_CONTEXTS });

  for (let i = 1; i <= 30; i++) {
    const canvas = new env.MockCanvas({ connected: true });
    const stage = createStageHarness();
    let avRef = null;

    const cleanup = stage.controller.mountBundle(canvas, async (c) => {
      avRef = env.buildFakeAvatar(c, `toggle-${i}`);
      return avRef;
    });
    await flushMicrotasks();

    assert.equal(stage.status, 'ready');
    assert.equal(env.stats().activeUniqueContexts, 1);

    canvas.isConnected = false;
    cleanup();
    scheduleCanvasUnmountRelease(canvas);
    await flushMicrotasks();

    assert.equal(avRef.destroyed, true);
    assert.equal(env.stats().activeUniqueContexts, 0);
    assert.equal(env.stats().liveGpuObjects, 0);
  }

  const s = env.stats();
  assert.equal(s.totalUniqueContexts, 30);
  assert.equal(s.maxActiveUnique, 1);
  assert.equal(s.activeUniqueContexts, 0);
  assert.equal(s.lostUniqueContexts, 30);
  assert.equal(s.liveGpuObjects, 0);
});

test('GREEN-4: Bundle A arrives late after Bundle B finishes first (and after unmount variant)', async () => {
  const env = createWebGLEnv();
  const canvas = new env.MockCanvas({ connected: true });
  const stage = createStageHarness();

  const deferredA = createDeferred();
  const deferredB = createDeferred();

  const cleanupA = stage.controller.mountBundle(canvas, () => deferredA.promise);
  cleanupA();
  const cleanupB = stage.controller.mountBundle(canvas, () => deferredB.promise);
  await flushMicrotasks();

  // B finishes first
  const avatarB = env.buildFakeAvatar(canvas, 'B');
  deferredB.resolve(avatarB);
  await flushMicrotasks();

  assert.equal(stage.status, 'ready');
  assert.equal(stage.avatar, avatarB);
  assert.equal(avatarB.destroyed, false);
  assert.equal(avatarB.gl.isContextLost(), false);

  // A arrives late
  const avatarA = env.buildFakeAvatar(canvas, 'A');
  deferredA.resolve(avatarA);
  await flushMicrotasks();

  assert.equal(avatarA.destroyed, true, 'Late A must be destroyed immediately');
  assert.equal(avatarB.destroyed, false, 'Active B must remain alive');
  assert.equal(stage.avatar, avatarB);
  assert.equal(stage.status, 'ready');
  assert.equal(avatarB.gl.isContextLost(), false, 'Late A must not lose B context');
  assert.equal(env.stats().totalUniqueContexts, 1);
  assert.equal(env.stats().activeUniqueContexts, 1);

  // Cleanup B & unmount
  canvas.isConnected = false;
  cleanupB();
  scheduleCanvasUnmountRelease(canvas);
  await flushMicrotasks();

  assert.equal(avatarB.destroyed, true);
  assert.equal(env.stats().activeUniqueContexts, 0);
  assert.equal(env.stats().lostUniqueContexts, 1);
  assert.equal(env.stats().liveGpuObjects, 0);
});

test('GREEN-5: webglcontextlost during async creation invalidates generation and destroys late avatar', async () => {
  const env = createWebGLEnv();
  const canvas = new env.MockCanvas({ connected: true });
  const stage = createStageHarness();

  const deferred = createDeferred();
  const cleanup = stage.controller.mountBundle(canvas, async (c) => {
    // Acquire context before awaiting remaining assets
    const gl = c.getContext('webgl2');
    assert.ok(gl);
    return deferred.promise;
  });

  await flushMicrotasks();
  assert.equal(stage.status, 'loading');

  // Fire webglcontextlost mid-creation
  const lostEvent = {
    type: 'webglcontextlost',
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
  canvas.dispatchEvent(lostEvent);

  assert.equal(lostEvent.defaultPrevented, true);
  assert.equal(stage.status, 'error');
  assert.equal(stage.errorMessage, CONTEXT_LOST_ERROR_MESSAGE);

  // Pending creation now resolves late
  const lateAvatar = env.buildFakeAvatar(canvas, 'late-after-contextlost');
  deferred.resolve(lateAvatar);
  await flushMicrotasks();

  assert.equal(lateAvatar.destroyed, true, 'Late avatar after contextlost must be destroyed');
  assert.equal(stage.avatar, null);
  assert.equal(stage.status, 'error', 'Status must remain error, never flip back to ready');
  assert.equal(stage.errorMessage, CONTEXT_LOST_ERROR_MESSAGE);
  assert.equal(stage.readyCount, 0);

  canvas.isConnected = false;
  cleanup();
  scheduleCanvasUnmountRelease(canvas);
  await flushMicrotasks();
  assert.equal(env.stats().liveGpuObjects, 0);
});

test('GREEN-6a: Unmount during init BEFORE getContext creates 0 contexts at cleanup, then releases late context', async () => {
  const env = createWebGLEnv();
  const canvas = new env.MockCanvas({ connected: true });
  const stage = createStageHarness();

  const deferred = createDeferred();
  const cleanup = stage.controller.mountBundle(canvas, async (c) => {
    await deferred.promise;
    // Context is only created AFTER unmount!
    return env.buildFakeAvatar(c, 'late-after-unmount');
  });

  // Unmount & detach before getContext was ever called
  canvas.isConnected = false;
  cleanup();
  scheduleCanvasUnmountRelease(canvas);
  await flushMicrotasks();

  // Critical invariant: cleanup MUST NOT call canvas.getContext('webgl2')!
  assert.equal(canvas.getContextCalls, 0);
  assert.equal(env.stats().totalUniqueContexts, 0);
  assert.equal(env.stats().activeUniqueContexts, 0);

  // Now late async creation finishes after unmount
  deferred.resolve();
  await flushMicrotasks();

  assert.equal(stage.avatar, null);
  assert.equal(env.stats().totalUniqueContexts, 1);
  assert.equal(env.stats().activeUniqueContexts, 0, 'Late context on detached canvas must be lost');
  assert.equal(env.stats().lostUniqueContexts, 1);
  assert.equal(env.stats().liveGpuObjects, 0);
});

test('GREEN-6b: Unmount during init that rejects before getContext creates 0 contexts ever', async () => {
  const env = createWebGLEnv();
  const canvas = new env.MockCanvas({ connected: true });
  const stage = createStageHarness();

  const deferred = createDeferred();
  const cleanup = stage.controller.mountBundle(canvas, () => deferred.promise);

  canvas.isConnected = false;
  cleanup();
  scheduleCanvasUnmountRelease(canvas);
  await flushMicrotasks();

  deferred.reject(new Error('network aborted'));
  await flushMicrotasks();

  assert.equal(canvas.getContextCalls, 0);
  assert.equal(env.stats().totalUniqueContexts, 0);
  assert.equal(env.stats().activeUniqueContexts, 0);
  assert.equal(stage.status, 'loading', 'Stale rejection after unmount must not set error');
});

test('GREEN-6c: Unmount during init AFTER getContext loses existing context without creating a second one', async () => {
  const env = createWebGLEnv();
  const canvas = new env.MockCanvas({ connected: true });
  const stage = createStageHarness();

  const deferred = createDeferred();
  let createdAvatar = null;
  const cleanup = stage.controller.mountBundle(canvas, async (c) => {
    // getContext happens before unmount
    const av = env.buildFakeAvatar(c, 'mid-init');
    createdAvatar = av;
    await deferred.promise;
    return av;
  });

  await flushMicrotasks();
  assert.equal(env.stats().totalUniqueContexts, 1);
  assert.equal(env.stats().activeUniqueContexts, 1);

  const callsBeforeUnmount = canvas.getContextCalls;
  canvas.isConnected = false;
  cleanup();
  scheduleCanvasUnmountRelease(canvas);
  await flushMicrotasks();

  assert.equal(canvas.getContextCalls, callsBeforeUnmount, 'Cleanup must not call getContext');
  assert.equal(env.stats().totalUniqueContexts, 1);
  assert.equal(env.stats().activeUniqueContexts, 0);
  assert.equal(env.stats().lostUniqueContexts, 1);

  deferred.resolve();
  await flushMicrotasks();

  assert.equal(createdAvatar.destroyed, true);
  assert.equal(env.stats().liveGpuObjects, 0);
});

test('GREEN-7: Unsupported or throwing WEBGL_lose_context extension degrades gracefully without errors', async () => {
  for (const opts of [
    { supportLoseContext: false, throwOnGetExtension: false },
    { supportLoseContext: false, throwOnGetExtension: true },
  ]) {
    const env = createWebGLEnv(opts);
    const canvas = new env.MockCanvas({ connected: true });
    const stage = createStageHarness();
    let created = null;

    const cleanup = stage.controller.mountBundle(canvas, async (c) => {
      created = env.buildFakeAvatar(c, 'no-ext');
      return created;
    });
    await flushMicrotasks();
    assert.equal(stage.status, 'ready');

    canvas.isConnected = false;
    assert.doesNotThrow(() => {
      cleanup();
      scheduleCanvasUnmountRelease(canvas);
    });
    await flushMicrotasks();

    assert.equal(created.destroyed, true);
    assert.equal(env.stats().totalUniqueContexts, 1);
    assert.equal(env.stats().liveGpuObjects, 0);
  }
});

test('GREEN-8: Bundle -> null (while connected) preserves context, then unmount releases it; null-only unmount creates 0 contexts', async () => {
  // Case A: bundle -> null -> unmount
  {
    const env = createWebGLEnv();
    const canvas = new env.MockCanvas({ connected: true });
    const stage = createStageHarness();

    const cleanup = stage.controller.mountBundle(canvas, async (c) =>
      env.buildFakeAvatar(c, 'A'),
    );
    await flushMicrotasks();
    assert.equal(env.stats().activeUniqueContexts, 1);

    // Bundle becomes null while canvas is still in DOM
    cleanup();
    await flushMicrotasks();
    assert.equal(env.stats().activeUniqueContexts, 1, 'Connected canvas keeps context when bundle becomes null');

    // Now component unmounts while bundle is null
    canvas.isConnected = false;
    scheduleCanvasUnmountRelease(canvas);
    await flushMicrotasks();
    assert.equal(env.stats().activeUniqueContexts, 0);
    assert.equal(env.stats().lostUniqueContexts, 1);
    assert.equal(env.stats().liveGpuObjects, 0);
  }

  // Case B: null from start -> unmount
  {
    const env = createWebGLEnv();
    const canvas = new env.MockCanvas({ connected: false });
    scheduleCanvasUnmountRelease(canvas);
    await flushMicrotasks();
    assert.equal(canvas.getContextCalls, 0);
    assert.equal(env.stats().totalUniqueContexts, 0);
  }
});

test('GREEN-4b: Bundle A resolves late after Bundle B already unmounted and releases late context', async () => {
  const env = createWebGLEnv();
  const canvas = new env.MockCanvas({ connected: true });
  const stage = createStageHarness();
  const dA = createDeferred();
  const dB = createDeferred();

  const cleanupA = stage.controller.mountBundle(canvas, async (c) => {
    await dA.promise;
    return env.buildFakeAvatar(c, 'late-A-after-B-unmount');
  });
  cleanupA();
  const cleanupB = stage.controller.mountBundle(canvas, () => dB.promise);

  canvas.isConnected = false;
  cleanupB();
  scheduleCanvasUnmountRelease(canvas);
  await flushMicrotasks();
  assert.equal(env.stats().totalUniqueContexts, 0);

  dA.resolve();
  await flushMicrotasks();

  assert.equal(env.stats().totalUniqueContexts, 1);
  assert.equal(env.stats().activeUniqueContexts, 0);
  assert.equal(env.stats().lostUniqueContexts, 1);
  assert.equal(env.stats().liveGpuObjects, 0);
});
