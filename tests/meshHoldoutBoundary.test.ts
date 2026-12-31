import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { runnerImport } from 'vite';
import { FaceFilter, type Detection, type FaceFrame } from '../src/lib/avatar/tracking/faceFrame.ts';
import { FaceTracker, type FaceModel } from '../src/lib/avatar/tracking/faceTracker.ts';

const viteRunnerOptions = {
  configFile: false as const,
  esbuild: { jsx: 'automatic' as const },
};

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

async function encodePngNode(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray): Promise<Uint8Array> {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width, false);
  view.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = deflateSync(raw);
  const chunks = [PNG_SIG, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0))];
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function makeDetection(scores: Record<string, number> = {}, yaw = 0, pitch = 0, roll = 0): NonNullable<Detection> {
  const [x, y, z] = [-pitch, yaw, -roll].map(n => (n * Math.PI) / 180);
  const [a, b, c] = [x, y, z].map(Math.cos);
  const [s, t, u] = [x, y, z].map(Math.sin);
  const names = ['eyeBlink', 'mouthSmile', 'eyeLookUp', 'eyeLookDown', 'eyeLookOut', 'eyeLookIn']
    .flatMap(k => [k + 'Left', k + 'Right'])
    .concat('jawOpen');
  return {
    matrix: [c * b, u * b, -t, 0, c * t * s - u * a, u * t * s + c * a, b * s, 0, c * t * a + u * s, u * t * a - c * s, b * a, 0, 0, 0, 0, 1],
    categories: names.map(categoryName => ({ categoryName, score: scores[categoryName] ?? 0 })),
  };
}

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

test('1. Occlusion / face-loss resets Mesh output cleanly and recovers when face returns', async () => {
  const { module: mesh } = await runnerImport('./src/lib/avatar/mesh/index.ts', viteRunnerOptions);
  const filter = new FaceFilter();

  // Active pose before occlusion
  const active = filter.update(makeDetection({ jawOpen: 0.75, mouthSmileLeft: 0.6, mouthSmileRight: 0.6 }, 24, 12, -8), 100);
  assert.equal(active.valid, true);
  const activeMesh = mesh.mapFaceFrameToMeshParameters(active, { mirror: false, gain: 1 });
  assert.ok(activeMesh.angleX > 20 && activeMesh.mouthOpen > 0.7);

  // Hand occludes face -> Detection becomes null across consecutive frames
  const occ1 = filter.update(null, 150);
  assert.equal(occ1.valid, false);
  assert.equal(occ1.confidence, 0);
  assert.deepEqual(mesh.mapFaceFrameToMeshParameters(occ1, { mirror: false, gain: 1 }), mesh.MESH_NEUTRAL_PARAMETERS);

  // Sustained occlusion eases filter toward neutral without NaN
  let last = occ1;
  for (let ts = 200; ts <= 800; ts += 50) {
    last = filter.update(null, ts);
    assert.equal(last.valid, false);
    assert.deepEqual(mesh.mapFaceFrameToMeshParameters(last), mesh.MESH_NEUTRAL_PARAMETERS);
  }
  assert.ok(Math.abs(last.yaw) < 0.2 && Math.abs(last.jaw) < 0.05);

  // Face returns -> immediately becomes valid and tracks back to target pose
  const back1 = filter.update(makeDetection({ jawOpen: 0.8 }, -20, 6, 4), 850);
  const back2 = filter.update(makeDetection({ jawOpen: 0.8 }, -20, 6, 4), 900);
  assert.equal(back1.valid, true);
  assert.equal(back2.valid, true);
  const recovered = mesh.mapFaceFrameToMeshParameters(back2, { mirror: false, gain: 1 });
  assert.ok(recovered.angleX < -15, `expected recovered angleX < -15, got ${recovered.angleX}`);
  assert.ok(recovered.mouthOpen > 0.7, `expected recovered mouthOpen > 0.7, got ${recovered.mouthOpen}`);
});

test('2. Blink fast recovery closes cleanly within 100ms and recovers >0.7 in 50ms / >0.9 in 100ms', async () => {
  const { module: mesh } = await runnerImport('./src/lib/avatar/mesh/index.ts', viteRunnerOptions);
  const filter = new FaceFilter();

  // Open eyes baseline at t = 0
  const open0 = filter.update(makeDetection({ eyeBlinkLeft: 0, eyeBlinkRight: 0 }), 0);
  const mappedOpen0 = mesh.mapFaceFrameToMeshParameters(open0, { mirror: false });
  assert.equal(mappedOpen0.eyeLOpen, 1);
  assert.equal(mappedOpen0.eyeROpen, 1);

  // Fast 20fps blink: 2 closed frames (50ms, 100ms), then immediate reopen (150ms, 200ms)
  filter.update(makeDetection({ eyeBlinkLeft: 1, eyeBlinkRight: 1 }), 50);
  const closed100 = filter.update(makeDetection({ eyeBlinkLeft: 1, eyeBlinkRight: 1 }), 100);
  const mappedClosed = mesh.mapFaceFrameToMeshParameters(closed100, { mirror: false });
  assert.equal(mappedClosed.eyeLOpen, 0, 'both eyes should snap closed within 100ms');
  assert.equal(mappedClosed.eyeROpen, 0, 'both eyes should snap closed within 100ms');

  const reopen50 = filter.update(makeDetection({ eyeBlinkLeft: 0, eyeBlinkRight: 0 }), 150);
  const mappedReopen50 = mesh.mapFaceFrameToMeshParameters(reopen50, { mirror: false });
  assert.ok(mappedReopen50.eyeLOpen > 0.7, `expected fast 50ms blink recovery > 0.7, got ${mappedReopen50.eyeLOpen}`);
  assert.ok(mappedReopen50.eyeROpen > 0.7, `expected fast 50ms blink recovery > 0.7, got ${mappedReopen50.eyeROpen}`);

  const reopen100 = filter.update(makeDetection({ eyeBlinkLeft: 0, eyeBlinkRight: 0 }), 200);
  const mappedReopen100 = mesh.mapFaceFrameToMeshParameters(reopen100, { mirror: false });
  assert.ok(mappedReopen100.eyeLOpen > 0.9, `expected 100ms blink recovery > 0.9, got ${mappedReopen100.eyeLOpen}`);
  assert.ok(mappedReopen100.eyeROpen > 0.9, `expected 100ms blink recovery > 0.9, got ${mappedReopen100.eyeROpen}`);
});

test('3. Extreme head angles, gimbal lock, and non-finite timestamp guard (P1 counterexample #1)', async () => {
  const { module: mesh } = await runnerImport('./src/lib/avatar/mesh/index.ts', viteRunnerOptions);
  const filter = new FaceFilter();

  // Extreme ±89 deg angles with max gain=2 stay strictly clamped within Mesh runtime bounds
  const extreme = filter.update(makeDetection({ jawOpen: 1.5, mouthSmileLeft: 1.5, mouthSmileRight: 1.5 }, 89, -89, 89), 100);
  assert.equal(extreme.valid, true);
  const mappedExtreme = mesh.mapFaceFrameToMeshParameters(extreme, { mirror: true, gain: 2, mouthGain: 2.2 });
  for (const [k, v] of Object.entries(mappedExtreme)) {
    assert.ok(Number.isFinite(v), `${k} must be finite, got ${v}`);
  }
  assert.ok(mappedExtreme.angleX >= -30 && mappedExtreme.angleX <= 30);
  assert.ok(mappedExtreme.angleY >= -30 && mappedExtreme.angleY <= 30);
  assert.ok(mappedExtreme.angleZ >= -30 && mappedExtreme.angleZ <= 30);
  assert.ok(mappedExtreme.bodyAngleX >= -10 && mappedExtreme.bodyAngleX <= 10);
  assert.ok(mappedExtreme.bodyAngleZ >= -10 && mappedExtreme.bodyAngleZ <= 10);

  // Exact ±90 deg gimbal lock matrix is safely rejected as invalid (never produces NaN)
  const gimbalLock = filter.update(makeDetection({}, 90, 0, 0), 150);
  assert.equal(gimbalLock.valid, false);
  assert.ok(Number.isFinite(gimbalLock.yaw) && Number.isFinite(gimbalLock.pitch) && Number.isFinite(gimbalLock.roll));

  // P1 COUNTEREXAMPLE #1:
  // A non-finite timestamp (NaN / Infinity) passed to FaceFilter.update() or reset() must NOT
  // permanently poison timestampMs or motion channels into NaN on subsequent valid frames.
  const afterNanUpdate = filter.update(makeDetection({ jawOpen: 0.5 }, 20, 10, -5), Number.NaN);
  assert.ok(Number.isFinite(afterNanUpdate.timestampMs), `timestampMs poisoned to ${afterNanUpdate.timestampMs}`);
  assert.ok(Number.isFinite(afterNanUpdate.yaw), `yaw poisoned to ${afterNanUpdate.yaw}`);

  const afterRecovery = filter.update(makeDetection({ jawOpen: 0.6 }, 25, 0, 0), 500);
  assert.equal(afterRecovery.valid, true);
  assert.ok(Number.isFinite(afterRecovery.timestampMs), `recovered timestampMs must be finite, got ${afterRecovery.timestampMs}`);
  assert.ok(Number.isFinite(afterRecovery.yaw) && afterRecovery.yaw > 5, `filter must not stay permanently NaN-poisoned, got yaw=${afterRecovery.yaw}`);

  const afterNanReset = filter.reset(Number.NaN);
  assert.ok(Number.isFinite(afterNanReset.timestampMs), `reset(NaN) poisoned timestampMs to ${afterNanReset.timestampMs}`);
  const afterResetRecovery = filter.update(makeDetection({}, 18, 0, 0), 700);
  assert.ok(Number.isFinite(afterResetRecovery.yaw) && afterResetRecovery.yaw > 5, `post-reset frame must stay finite, got yaw=${afterResetRecovery.yaw}`);
});

test('4. MeshAvatarStage clamps manualOverride and auto-recovers on webglcontextrestored without listener leaks (P1 counterexamples #2 & #3)', async () => {
  const stageSrc = readFileSync('src/components/avatar/MeshAvatarStage.tsx', 'utf8');
  assert.match(stageSrc, /webglcontextrestored/, 'MeshAvatarStage.tsx must listen for webglcontextrestored to recover after context loss');

  const [{ module: stageMod }, { module: lifecycleMod }] = await Promise.all([
    runnerImport('./src/components/avatar/MeshAvatarStage.tsx', viteRunnerOptions),
    runnerImport('./src/components/avatar/meshWebglLifecycle.ts', viteRunnerOptions),
  ]);

  // P1 COUNTEREXAMPLE #2: extreme/NaN manualOverride must be clamped before reaching avatar.setParameters
  assert.equal(typeof stageMod.resolveMeshStageParameters, 'function', 'MeshAvatarStage must export resolveMeshStageParameters');
  const clamped = stageMod.resolveMeshStageParameters(
    null,
    { mirror: true, gain: 1 },
    { angleX: 999, angleY: -999, angleZ: Number.NaN, eyeROpen: -5, eyeLOpen: 9, mouthOpen: Number.POSITIVE_INFINITY },
  );
  assert.equal(clamped.angleX, 30);
  assert.equal(clamped.angleY, -30);
  assert.equal(clamped.angleZ, -30);
  assert.equal(clamped.eyeROpen, 0);
  assert.equal(clamped.eyeLOpen, 1.25);
  assert.equal(clamped.mouthOpen, 0);

  // P1 COUNTEREXAMPLE #3: webglcontextlost -> webglcontextrestored auto-recovery & zero post-unmount resurrection
  assert.equal(typeof stageMod.bindMeshStageCanvasMount, 'function', 'MeshAvatarStage must export bindMeshStageCanvasMount');

  const listeners = new Map<string, Set<(e: Event) => void>>();
  const canvas = {
    isConnected: true,
    getContext: () => ({ isContextLost: () => false, getExtension: () => ({ loseContext: () => {} }) }),
    addEventListener(type: string, fn: (e: Event) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (e: Event) => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type: string, event: { preventDefault?: () => void } = {}) {
      for (const fn of Array.from(listeners.get(type) ?? [])) {
        fn(event as Event);
      }
    },
  };

  const statuses: string[] = [];
  const errors: string[] = [];
  let createdCount = 0;
  let destroyedCount = 0;
  let activeAvatar: { id: number } | null = null;
  const microtasks: (() => void)[] = [];

  const controller = lifecycleMod.createMeshStageController(
    {
      onStatusChange: (s: string) => statuses.push(s),
      onErrorMessageChange: (m: string) => errors.push(m),
      onAvatarChange: (a: { id: number } | null) => {
        activeAvatar = a;
      },
    },
    (fn: () => void) => microtasks.push(fn),
  );

  const createAvatar = async () => {
    const id = ++createdCount;
    return {
      id,
      destroy() {
        destroyedCount += 1;
      },
      setAutoIdle() {},
      setAutoMotion() {},
      setParameters() {},
      getParameters() {
        return {};
      },
      advance() {},
    };
  };

  const cleanup = stageMod.bindMeshStageCanvasMount(controller, canvas, createAvatar);
  await flush();
  assert.equal(statuses.at(-1), 'ready');
  assert.equal(createdCount, 1);
  assert.equal(activeAvatar?.id, 1);

  // Fire webglcontextlost -> preventDefault called, avatar destroyed, status becomes error
  let prevented = false;
  canvas.dispatch('webglcontextlost', {
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(destroyedCount, 1);
  assert.equal(activeAvatar, null);
  assert.equal(statuses.at(-1), 'error');
  assert.ok(errors.at(-1)?.includes('WebGL2'));

  // Fire webglcontextrestored -> automatically remounts and reaches ready with fresh instance #2
  canvas.dispatch('webglcontextrestored', {});
  await flush();
  assert.equal(createdCount, 2, 'webglcontextrestored must recreate avatar instance');
  assert.equal(activeAvatar?.id, 2);
  assert.equal(statuses.at(-1), 'ready');
  assert.equal(errors.at(-1), '');

  // Unmount cleanup must destroy instance #2 and remove BOTH lost & restored listeners
  canvas.isConnected = false;
  cleanup();
  assert.equal(destroyedCount, 2);
  assert.equal(activeAvatar, null);
  assert.equal(listeners.get('webglcontextlost')?.size ?? 0, 0, 'webglcontextlost listener leaked');
  assert.equal(listeners.get('webglcontextrestored')?.size ?? 0, 0, 'webglcontextrestored listener leaked');

  // Late webglcontextrestored after unmount must NOT resurrect a detached canvas
  canvas.dispatch('webglcontextrestored', {});
  await flush();
  assert.equal(createdCount, 2, 'late webglcontextrestored after unmount must not recreate avatar');
});

test('5. Camera close / stop releases tracks, model, RAF, rVFC and resets Mesh parameters to neutral', async (t: TestContext) => {
  const { module: mesh } = await runnerImport('./src/lib/avatar/mesh/index.ts', viteRunnerOptions);
  let now = 0;
  let raf: FrameRequestCallback | undefined;
  let vfcCb: ((n: number, meta: { presentedFrames: number }) => void) | undefined;
  let presented = 0;
  let vfcCancelled = 0;

  const win = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  const video = Object.assign(new EventTarget(), {
    currentTime: 0,
    readyState: 2,
    pause: t.mock.fn(),
    play: async () => {},
    srcObject: null as unknown,
    requestVideoFrameCallback(cb: (n: number, meta: { presentedFrames: number }) => void) {
      vfcCb = cb;
      return presented + 1;
    },
    cancelVideoFrameCallback() {
      vfcCancelled += 1;
      vfcCb = undefined;
    },
  });
  const doc = Object.assign(new EventTarget(), {
    hidden: false,
    documentElement: { classList: { contains: () => false } },
    createElement: () => video,
  });
  t.mock.method(performance, 'now', () => now);
  Object.assign(globalThis, {
    window: win,
    document: doc,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame(cb: FrameRequestCallback) {
      raf = cb;
      return 1;
    },
    cancelAnimationFrame() {
      raf = undefined;
    },
  });

  const track = Object.assign(new EventTarget(), { stop: t.mock.fn(), readyState: 'live' });
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  Object.assign(navigator, { mediaDevices: { getUserMedia: async () => stream } });

  const pendingLate = Promise.withResolvers<Detection>();
  let callIndex = 0;
  const model: FaceModel & { close: ReturnType<typeof t.mock.fn> } = {
    detect: async () => {
      callIndex += 1;
      if (callIndex === 1) return makeDetection({ jawOpen: 0.9 }, 26, 8, -6);
      return pendingLate.promise;
    },
    close: t.mock.fn(),
  };

  let latestFrame: FaceFrame | null = null;
  const states: string[] = [];
  const tracker = new FaceTracker(async () => model, s => states.push(s), f => {
    latestFrame = f;
  });

  t.after(() => {
    tracker.stop();
    Reflect.deleteProperty(navigator, 'mediaDevices');
    for (const key of ['window', 'document', 'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame']) {
      Reflect.deleteProperty(globalThis, key);
    }
  });

  await tracker.start();
  assert.equal(states.at(-1), 'running');

  // Frame 1: active face tracking drives non-neutral Mesh parameters
  presented += 1;
  vfcCb!(0, { presentedFrames: presented });
  now = 0;
  raf!(0);
  await flush();
  const liveParams = mesh.mapFaceFrameToMeshParameters(latestFrame, { mirror: false });
  assert.ok(liveParams.angleX > 20 && liveParams.mouthOpen > 0.8);

  // Start a second in-flight detect, then close camera immediately
  presented += 1;
  vfcCb!(60, { presentedFrames: presented });
  now = 60;
  raf!(60);
  await flush();

  tracker.stop();
  assert.equal(states.at(-1), 'off');
  assert.equal(track.stop.mock.callCount(), 1);
  assert.equal(model.close.mock.callCount(), 1);
  assert.equal(video.srcObject, null);
  assert.equal(raf, undefined);
  assert.equal(vfcCb, undefined);
  assert.ok(vfcCancelled >= 1);
  assert.deepEqual(mesh.mapFaceFrameToMeshParameters(latestFrame, { mirror: false }), mesh.MESH_NEUTRAL_PARAMETERS);

  // Late in-flight detect settling after stop must be ignored and keep Mesh neutral
  pendingLate.resolve(makeDetection({ jawOpen: 1 }, -28, 12, 10));
  await flush();
  assert.deepEqual(mesh.mapFaceFrameToMeshParameters(latestFrame, { mirror: false }), mesh.MESH_NEUTRAL_PARAMETERS);
});

test('6. Offline synthetic input cycles (presets + occlusion + blink + extremes) leak 0 GL/Bitmap/ObjectURL resources and make 0 network calls', async (t: TestContext) => {
  const { module: mesh } = await runnerImport('./src/lib/avatar/mesh/index.ts', viteRunnerOptions);

  const liveTextures = new Set<object>();
  const liveBuffers = new Set<object>();
  const liveVaos = new Set<object>();
  const livePrograms = new Set<object>();
  const liveShaders = new Set<object>();
  const liveBitmaps = new Set<object>();
  const liveUrls = new Set<string>();
  let urlCounter = 0;
  let fetchCalls = 0;

  const createMockGl = () => ({
    BLEND: 1,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 2,
    TEXTURE_2D: 3,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 4,
    RGBA: 5,
    UNSIGNED_BYTE: 6,
    LINEAR_MIPMAP_LINEAR: 7,
    LINEAR: 8,
    CLAMP_TO_EDGE: 9,
    TEXTURE_MIN_FILTER: 10,
    TEXTURE_MAG_FILTER: 11,
    TEXTURE_WRAP_S: 12,
    TEXTURE_WRAP_T: 13,
    ARRAY_BUFFER: 14,
    ELEMENT_ARRAY_BUFFER: 15,
    DYNAMIC_DRAW: 16,
    STATIC_DRAW: 17,
    FLOAT: 18,
    COLOR_BUFFER_BIT: 19,
    TEXTURE0: 20,
    TRIANGLES: 21,
    UNSIGNED_INT: 22,
    VERTEX_SHADER: 23,
    FRAGMENT_SHADER: 24,
    COMPILE_STATUS: 25,
    LINK_STATUS: 26,
    ACTIVE_UNIFORMS: 27,
    enable() {},
    blendFunc() {},
    createProgram() {
      const p = {};
      livePrograms.add(p);
      return p;
    },
    deleteProgram(p: object) {
      livePrograms.delete(p);
    },
    createShader() {
      const s = {};
      liveShaders.add(s);
      return s;
    },
    deleteShader(s: object) {
      liveShaders.delete(s);
    },
    shaderSource() {},
    compileShader() {},
    getShaderParameter() {
      return true;
    },
    getShaderInfoLog() {
      return '';
    },
    attachShader() {},
    bindAttribLocation() {},
    linkProgram() {},
    getProgramParameter(_p: object, param: number) {
      return param === 27 ? 0 : true;
    },
    getProgramInfoLog() {
      return '';
    },
    getActiveUniform() {
      return { name: 'uMock' };
    },
    getUniformLocation() {
      return {};
    },
    getAttribLocation() {
      return 0;
    },
    createTexture() {
      const tex = {};
      liveTextures.add(tex);
      return tex;
    },
    deleteTexture(tex: object) {
      liveTextures.delete(tex);
    },
    bindTexture() {},
    pixelStorei() {},
    texImage2D() {},
    generateMipmap() {},
    texParameteri() {},
    createVertexArray() {
      const vao = {};
      liveVaos.add(vao);
      return vao;
    },
    deleteVertexArray(vao: object) {
      liveVaos.delete(vao);
    },
    bindVertexArray() {},
    createBuffer() {
      const buf = {};
      liveBuffers.add(buf);
      return buf;
    },
    deleteBuffer(buf: object) {
      liveBuffers.delete(buf);
    },
    bindBuffer() {},
    bufferData() {},
    bufferSubData() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    viewport() {},
    clearColor() {},
    clear() {},
    useProgram() {},
    activeTexture() {},
    uniform1i() {},
    uniform1f() {},
    uniform1fv() {},
    uniform2fv() {},
    uniform3f() {},
    uniform4f() {},
    uniform4fv() {},
    uniformMatrix3fv() {},
    drawElements() {},
  });

  const makeMockCanvas = (width = 128, height = 128) => ({
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    getContext(kind: string) {
      if (kind === 'webgl2') return createMockGl();
      if (kind === '2d') {
        return {
          drawImage() {},
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4).fill(255),
          }),
        };
      }
      return null;
    },
  });

  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const origCreateBitmap = globalThis.createImageBitmap;
  const origFetch = globalThis.fetch;
  const origCancelRaf = globalThis.cancelAnimationFrame;
  const origCreateObjUrl = URL.createObjectURL;
  const origRevokeObjUrl = URL.revokeObjectURL;

  Object.assign(globalThis, {
    window: { devicePixelRatio: 1 },
    document: { createElement: () => makeMockCanvas(128, 128) },
    cancelAnimationFrame: () => {},
    createImageBitmap: async () => {
      const bmp = {
        width: 128,
        height: 128,
        close() {
          liveBitmaps.delete(bmp);
        },
      };
      liveBitmaps.add(bmp);
      return bmp;
    },
    fetch: async () => {
      fetchCalls += 1;
      throw new Error('Unexpected network fetch in offline synthetic test');
    },
  });
  URL.createObjectURL = () => {
    const u = `blob:offline-${++urlCounter}`;
    liveUrls.add(u);
    return u;
  };
  URL.revokeObjectURL = (u: string) => {
    liveUrls.delete(u);
  };

  t.after(() => {
    Object.assign(globalThis, {
      document: origDoc,
      window: origWin,
      createImageBitmap: origCreateBitmap,
      fetch: origFetch,
      cancelAnimationFrame: origCancelRaf,
    });
    URL.createObjectURL = origCreateObjUrl;
    URL.revokeObjectURL = origRevokeObjUrl;
  });

  const source = mesh.renderGeometricCharacterRgba(128, 128);
  const draft = mesh.createGeometricAnchorDraft(128, 128);

  for (let cycle = 0; cycle < 3; cycle++) {
    const built = await mesh.buildMeshAvatarFolderFromRgba(source, draft, encodePngNode);
    const canvas = makeMockCanvas(128, 128);
    const avatar = await mesh.createMeshAvatar(canvas as unknown as HTMLCanvasElement, {
      rig: built.bundle.rig,
      assets: built.bundle.assets,
      manual: true,
    });
    avatar.setAutoIdle(false);
    avatar.setAutoMotion(false);

    // Drive every synthetic preset + occlusion + extreme frame
    for (const preset of mesh.SYNTHETIC_FACE_PRESETS) {
      avatar.setParameters(mesh.mapFaceFrameToMeshParameters(preset.frame, { mirror: true, gain: 1.2 }), 1);
      avatar.advance(1 / 30, 30);
    }
    avatar.setParameters(mesh.mapFaceFrameToMeshParameters({ ...mesh.SYNTHETIC_FACE_PRESETS[4].frame, valid: false }), 1);
    avatar.advance(1 / 30, 30);
    const neutralOut = avatar.getParameters();
    assert.equal(neutralOut.angleX, 0);
    assert.equal(neutralOut.eyeROpen, 1);
    assert.equal(neutralOut.eyeLOpen, 1);

    avatar.destroy();
    avatar.destroy(); // idempotent double destroy
    built.bundle.release();
    built.bundle.release(); // idempotent double release
  }

  assert.equal(fetchCalls, 0, 'offline synthetic input must perform 0 network calls');
  assert.equal(liveTextures.size, 0, `leaked ${liveTextures.size} GL textures`);
  assert.equal(liveBuffers.size, 0, `leaked ${liveBuffers.size} GL buffers`);
  assert.equal(liveVaos.size, 0, `leaked ${liveVaos.size} GL VAOs`);
  assert.equal(livePrograms.size, 0, `leaked ${livePrograms.size} GL programs`);
  assert.equal(liveShaders.size, 0, `leaked ${liveShaders.size} GL shaders`);
  assert.equal(liveBitmaps.size, 0, `leaked ${liveBitmaps.size} ImageBitmaps`);
  assert.equal(liveUrls.size, 0, `leaked ${liveUrls.size} ObjectURLs`);
});
