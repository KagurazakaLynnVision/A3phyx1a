// Independent R6 holdout acceptance tests for LivLiv (pure synthetic fixtures, offline, no camera/GPU/model).
// Covers: malicious archive handling, texture size limits, expression interpolation/tracking, and transparent output.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { build } from 'esbuild';

const rootDir = 'src/lib/avatar';
const { outputFiles } = await build({
  stdin: {
    contents: `
      export * from './livliv/package';
      export * from './livliv/driver';
      export * from './livliv/vendor/src/index';
      export * from './tracking/faceFrame';
    `,
    resolveDir: rootDir,
  },
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
});

const { readLivLiv, faceDriver, defaultParams, Player, FaceFilter } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

const load = bytes => readLivLiv(new Blob([bytes]), new AbortController().signal);

// --- Synthetic fixture builders (zero external files/network) ---
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) {
    value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return value;
});
function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, c]);
}

function makePng(width = 16, height = 16, { apng = false, trailing = false } = {}) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const chunks = [pngChunk('IHDR', ihdr)];
  if (apng) {
    const actl = Buffer.alloc(8);
    actl.writeUInt32BE(2, 0); // num_frames = 2
    chunks.push(pngChunk('acTL', actl));
  }
  chunks.push(pngChunk('IDAT', Buffer.from([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01])));
  chunks.push(pngChunk('IEND', Buffer.alloc(0)));
  if (trailing) chunks.push(Buffer.from([0x00]));
  return Buffer.concat([sig, ...chunks]);
}

function makeWebp(width = 16, height = 16, { vp8x = null, anim = false } = {}) {
  const chunks = [];
  if (vp8x) {
    const payload = Buffer.alloc(10);
    payload[0] = vp8x.flags ?? 0;
    const cw = (vp8x.width ?? width) - 1;
    const ch = (vp8x.height ?? height) - 1;
    payload[4] = cw & 0xff;
    payload[5] = (cw >>> 8) & 0xff;
    payload[6] = (cw >>> 16) & 0xff;
    payload[7] = ch & 0xff;
    payload[8] = (ch >>> 8) & 0xff;
    payload[9] = (ch >>> 16) & 0xff;
    const hdr = Buffer.alloc(8);
    hdr.write('VP8X', 0, 4, 'ascii');
    hdr.writeUInt32LE(10, 4);
    chunks.push(hdr, payload);
  }
  if (anim) {
    const hdr = Buffer.alloc(8);
    hdr.write('ANIM', 0, 4, 'ascii');
    hdr.writeUInt32LE(6, 4);
    chunks.push(hdr, Buffer.alloc(6));
  }
  // Minimal VP8L header (signature 0x2f + 14-bit width-1 + 14-bit height-1)
  const vp8l = Buffer.alloc(6);
  vp8l[0] = 0x2f;
  const bits = (((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14)) >>> 0;
  vp8l.writeUInt32LE(bits, 1);
  const vhdr = Buffer.alloc(8);
  vhdr.write('VP8L', 0, 4, 'ascii');
  vhdr.writeUInt32LE(vp8l.length, 4);
  chunks.push(vhdr, vp8l);

  const body = Buffer.concat([Buffer.from('WEBP', 'ascii'), ...chunks]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 4, 'ascii');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const method = entry.method ?? 0;
    const flags = entry.flags ?? 0;
    const compressed = entry.compressed ?? (method === 8 ? deflateRawSync(raw) : raw);
    const crc = entry.crc ?? crc32(raw);
    const packed = entry.packed ?? compressed.length;
    const size = entry.size ?? raw.length;
    const localOffset = entry.localOffset ?? offset;

    if (!entry.skipLocal) {
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(20, 4);
      lh.writeUInt16LE(flags, 6);
      lh.writeUInt16LE(method, 8);
      lh.writeUInt32LE(crc, 14);
      lh.writeUInt32LE(packed, 18);
      lh.writeUInt32LE(size, 22);
      lh.writeUInt16LE(nameBuf.length, 26);
      const block = Buffer.concat([lh, nameBuf, compressed]);
      locals.push(block);
      offset += block.length;
    }

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(packed, 20);
    cd.writeUInt32LE(size, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(localOffset, 42);
    centrals.push(Buffer.concat([cd, nameBuf]));
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

function validModel(overrides = {}) {
  return {
    format: 'livliv-model',
    version: 4,
    name: 'HoldoutAvatar',
    meta: { generator: { name: 'r6-holdout' } },
    canvas: [64, 64],
    anchors: {
      head: { cx: 32, cy: 32, rx: 16, ry: 16 },
      face: [16, 16, 48, 48],
      neck_y: 48,
      top_y: 8,
      bottom_y: 64,
      hair_root_y: 12,
    },
    layers: [
      { id: 'head', group: 'head', role: 'head', x: 0, y: 0, w: 16, h: 16, texture: 'textures/head.png' },
      {
        id: 'mouth',
        group: 'head',
        role: 'mouth',
        x: 0,
        y: 16,
        w: 16,
        h: 16,
        texture: 'textures/head.png',
        frames: ['textures/head.png', 'textures/head.png', 'textures/head.png'],
        visemes: ['closed', 'half', 'open'],
      },
    ],
    ...overrides,
  };
}

function makeDetection({
  yawRad = 0,
  eyeBlinkLeft = 0,
  eyeBlinkRight = 0,
  jawOpen = 0,
  mouthSmile = 0,
} = {}) {
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  // Column-major Ry(yawRad): m[0]=c, m[2]=-s, m[5]=1, m[8]=s, m[10]=c, m[15]=1
  const matrix = [
    c, 0, -s, 0,
    0, 1, 0, 0,
    s, 0, c, 0,
    0, 0, 0, 1,
  ];
  return {
    matrix,
    categories: [
      { categoryName: 'eyeBlinkLeft', score: eyeBlinkLeft },
      { categoryName: 'eyeBlinkRight', score: eyeBlinkRight },
      { categoryName: 'eyeLookOutLeft', score: 0 },
      { categoryName: 'eyeLookInLeft', score: 0 },
      { categoryName: 'eyeLookInRight', score: 0 },
      { categoryName: 'eyeLookOutRight', score: 0 },
      { categoryName: 'eyeLookUpLeft', score: 0 },
      { categoryName: 'eyeLookUpRight', score: 0 },
      { categoryName: 'eyeLookDownLeft', score: 0 },
      { categoryName: 'eyeLookDownRight', score: 0 },
      { categoryName: 'jawOpen', score: jawOpen },
      { categoryName: 'mouthSmileLeft', score: mouthSmile },
      { categoryName: 'mouthSmileRight', score: mouthSmile },
    ],
  };
}

// =========================================================================
// 1. Malicious Archive Handling
// =========================================================================
test('malicious archive: rejects overlapping ZIP local spans, unsupported method, encrypted flag, multi-manifest, outside-root file, and neck div-by-zero', async () => {
  const modelJson = JSON.stringify(validModel());
  const png = makePng(16, 16);

  // Positive control: synthetic valid v4 package passes
  const validFiles = await load(buildZip([
    { name: 'model.json', data: modelJson },
    { name: 'textures/head.png', data: png },
  ]));
  assert.equal(validFiles.size, 2);

  // 1a. Overlapping local file headers (second CD points to offset 0)
  const overlapZip = buildZip([
    { name: 'model.json', data: modelJson },
    { name: 'textures/head.png', data: png, localOffset: 0, skipLocal: true },
  ]);
  await assert.rejects(load(overlapZip), /LivLiv/);

  // 1b. Unsupported compression method (9 = Deflate64)
  const badMethodZip = buildZip([
    { name: 'model.json', data: modelJson, method: 9 },
    { name: 'textures/head.png', data: png },
  ]);
  await assert.rejects(load(badMethodZip), /LivLiv/);

  // 1c. Encrypted entry flag (bit 0)
  const encryptedZip = buildZip([
    { name: 'model.json', data: modelJson, flags: 1 },
    { name: 'textures/head.png', data: png },
  ]);
  await assert.rejects(load(encryptedZip), /LivLiv/);

  // 1d. Multiple model.json manifests
  const multiManifestZip = buildZip([
    { name: 'a/model.json', data: modelJson },
    { name: 'a/textures/head.png', data: png },
    { name: 'b/model.json', data: modelJson },
  ]);
  await assert.rejects(load(multiManifestZip), /LivLiv/);

  // 1e. Sibling file outside manifest root
  const outsideRootZip = buildZip([
    { name: 'pkg/model.json', data: modelJson },
    { name: 'pkg/textures/head.png', data: png },
    { name: 'other/evil.png', data: png },
  ]);
  await assert.rejects(load(outsideRootZip), /LivLiv/);

  // 1f. Neck anchor division-by-zero (bottom_y === neck_y without full_body)
  const neckDivZeroZip = buildZip([
    {
      name: 'model.json',
      data: JSON.stringify(validModel({
        anchors: {
          head: { cx: 32, cy: 32, rx: 16, ry: 16 },
          face: [16, 16, 48, 48],
          neck_y: 48,
          top_y: 8,
          bottom_y: 48,
          hair_root_y: 12,
        },
      })),
    },
    { name: 'textures/head.png', data: png },
  ]);
  await assert.rejects(load(neckDivZeroZip), /LivLiv/);
});

// =========================================================================
// 2. Texture Size Limits & Format Validation
// =========================================================================
test('texture limits: rejects >4096 canvas, >16MiB pixel budget across layers, dimension mismatch, APNG, and animated/mismatched WebP; accepts valid static WebP', async () => {
  // 2a. Canvas > 4096
  const bigCanvas = validModel({ canvas: [4097, 64] });
  await assert.rejects(load(buildZip([
    { name: 'model.json', data: JSON.stringify(bigCanvas) },
    { name: 'textures/head.png', data: makePng(16, 16) },
  ])), /LivLiv/);

  // 2b. Total layer pixel budget overflow (> 16 MiB = 16,777,216 px)
  // One 4096x4096 layer (16,777,216 px) + one 1x1 layer = 16,777,217 px > 16 MiB
  const pixelOverflowModel = validModel({
    name: 'PixelBomb',
    canvas: [4096, 4096],
    anchors: {
      head: { cx: 2048, cy: 2048, rx: 512, ry: 512 },
      face: [1536, 1536, 2560, 2560],
      neck_y: 3000,
      top_y: 100,
      bottom_y: 4096,
      hair_root_y: 500,
    },
    layers: [
      { id: 'bg', group: 'head', role: 'head', x: 0, y: 0, w: 4096, h: 4096, texture: 'textures/big.png' },
      { id: 'dot', group: 'body', role: 'body', x: 0, y: 0, w: 1, h: 1, texture: 'textures/dot.png' },
    ],
  });
  await assert.rejects(load(buildZip([
    { name: 'model.json', data: JSON.stringify(pixelOverflowModel) },
    { name: 'textures/big.png', data: makePng(4096, 4096) },
    { name: 'textures/dot.png', data: makePng(1, 1) },
  ])), /LivLiv/);

  // 2c. Layer w/h mismatch vs actual PNG dimensions
  await assert.rejects(load(buildZip([
    { name: 'model.json', data: JSON.stringify(validModel()) },
    { name: 'textures/head.png', data: makePng(32, 16) },
  ])), /LivLiv/);

  // 2d. APNG disguised as .png (acTL chunk) & trailing bytes after IEND
  await assert.rejects(load(buildZip([
    { name: 'model.json', data: JSON.stringify(validModel()) },
    { name: 'textures/head.png', data: makePng(16, 16, { apng: true }) },
  ])), /LivLiv/);
  await assert.rejects(load(buildZip([
    { name: 'model.json', data: JSON.stringify(validModel()) },
    { name: 'textures/head.png', data: makePng(16, 16, { trailing: true }) },
  ])), /LivLiv/);

  // 2e. Animated WebP (ANIM chunk, VP8X anim bit) and VP8X/VP8L dimension mismatch
  const webpModel = validModel({
    layers: [
      { id: 'head', group: 'head', role: 'head', x: 0, y: 0, w: 16, h: 16, texture: 'textures/head.webp' },
      {
        id: 'mouth', group: 'head', role: 'mouth', x: 0, y: 16, w: 16, h: 16, texture: 'textures/head.webp',
        frames: ['textures/head.webp', 'textures/head.webp', 'textures/head.webp'], visemes: ['closed', 'half', 'open'],
      },
    ],
  });
  await assert.rejects(load(buildZip([
    { name: 'model.json', data: JSON.stringify(webpModel) },
    { name: 'textures/head.webp', data: makeWebp(16, 16, { anim: true }) },
  ])), /LivLiv/);
  await assert.rejects(load(buildZip([
    { name: 'model.json', data: JSON.stringify(webpModel) },
    { name: 'textures/head.webp', data: makeWebp(16, 16, { vp8x: { flags: 2, width: 16, height: 16 } }) },
  ])), /LivLiv/);
  await assert.rejects(load(buildZip([
    { name: 'model.json', data: JSON.stringify(webpModel) },
    { name: 'textures/head.webp', data: makeWebp(16, 16, { vp8x: { flags: 0, width: 32, height: 16 } }) },
  ])), /LivLiv/);

  // 2f. Positive control: valid static VP8L WebP passes
  const okFiles = await load(buildZip([
    { name: 'model.json', data: JSON.stringify(webpModel) },
    { name: 'textures/head.webp', data: makeWebp(16, 16) },
  ]));
  assert.equal(okFiles.size, 2);
});

// =========================================================================
// 3. Expression Interpolation & Tracking Fail-Safety
// =========================================================================
test('expression interpolation: exponential damping on valid/loss frames, calibration, and NaN score fail-safe', () => {
  const filter = new FaceFilter();
  // First valid frame snaps directly (prev.timestampMs < 0 -> alpha = 1)
  const f1 = filter.update(makeDetection({ jawOpen: 0, mouthSmile: 0 }), 100);
  assert.equal(f1.valid, true);
  assert.equal(f1.jaw, 0);

  // Step jaw to 1.0 after dt = 42ms -> alpha = 1 - e^-1 ≈ 0.63212
  const f2 = filter.update(makeDetection({ jawOpen: 1, mouthSmile: 0.5 }), 142);
  assert.equal(f2.valid, true);
  const expectedAlpha = 1 - Math.exp(-1);
  assert.ok(Math.abs(f2.jaw - expectedAlpha) < 1e-6, `expected ${expectedAlpha}, got ${f2.jaw}`);
  assert.ok(Math.abs(f2.smile - 0.5 * expectedAlpha) < 1e-6);

  // Face loss eases smoothly toward neutral with tau = 110ms
  const f3 = filter.update(null, 252);
  assert.equal(f3.valid, false);
  assert.equal(f3.confidence, 0);
  assert.ok(f3.jaw > 0 && f3.jaw < f2.jaw, 'face loss must damp smoothly toward neutral');

  // NaN blendshape score fails safe (treated as invalid detection, remains finite)
  const f4 = filter.update(makeDetection({ jawOpen: Number.NaN }), 300);
  assert.equal(f4.valid, false);
  assert.ok(Number.isFinite(f4.jaw) && Number.isFinite(f4.smile));
});

test('P1 counterexample: FaceFilter must not permanently poison timestampMs or motion on non-finite now (NaN / Infinity)', () => {
  for (const badNow of [Number.NaN, Number.POSITIVE_INFINITY]) {
    const filter = new FaceFilter();
    filter.update(makeDetection({ jawOpen: 0.2 }), 100);

    // Inject non-finite timestamp (e.g., corrupted clock / rAF timestamp)
    const poisoned = filter.update(makeDetection({ jawOpen: 0.8 }), badNow);
    assert.ok(Number.isFinite(poisoned.timestampMs), `timestampMs must stay finite on ${badNow}`);
    assert.ok(Number.isFinite(poisoned.jaw), `jaw must stay finite on ${badNow}`);

    // Subsequent valid frame must remain finite and drive faceDriver cleanly
    const recovered = filter.update(makeDetection({ jawOpen: 0.9, mouthSmile: 0.4 }), 200);
    assert.ok(Number.isFinite(recovered.timestampMs), `subsequent timestampMs must stay finite after ${badNow}`);
    assert.ok(Number.isFinite(recovered.jaw) && recovered.jaw > 0, `subsequent jaw must stay finite after ${badNow}`);

    const latest = { current: recovered };
    const driver = faceDriver(latest);
    const frame = { params: defaultParams(), tracked: false };
    driver.update(frame);
    assert.equal(frame.tracked, true, `faceDriver must not freeze permanently after ${badNow}`);
    assert.ok(Number.isFinite(frame.params.mouthOpen) && frame.params.mouthOpen > 0);

    // reset() must also remain finite even if passed a non-finite timestamp
    const afterBadReset = filter.reset(badNow);
    assert.ok(Number.isFinite(afterBadReset.timestampMs), `reset(${badNow}) must keep timestampMs finite`);
    const afterGoodReset = filter.reset(300);
    assert.ok(Number.isFinite(afterGoodReset.timestampMs), `reset(300) after ${badNow} must stay finite`);
  }
});

// =========================================================================
// 4. Transparent Output Verification
// =========================================================================
test('transparent output: WebGL2 requests alpha/premultipliedAlpha, clears to (0,0,0,0), uses premultiplied blend, and LivLivPanel canvas has no opaque bg', async t => {
  const panelSource = await readFile('src/components/LivLivPanel.tsx', 'utf8');
  assert.ok(!/<canvas[^>]*\bbg-/.test(panelSource), 'LivLivPanel <canvas> must not set an opaque Tailwind bg-* class');
  assert.ok(!/background\s*:/.test(panelSource), 'LivLivPanel must not override Player default transparent background');

  const files = await load(buildZip([
    { name: 'model.json', data: JSON.stringify(validModel()) },
    { name: 'textures/head.png', data: makePng(16, 16) },
  ]));

  let contextOpts = null;
  const clearColors = [];
  const blendFuncs = [];
  const gl = new Proxy({
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 771,
    ZERO: 0,
    getShaderParameter: () => true,
    getParameter: () => 4096,
    clearColor: (...rgba) => clearColors.push(rgba),
    blendFunc: (src, dst) => blendFuncs.push([src, dst]),
    getExtension: () => ({ loseContext() {} }),
    isContextLost: () => false,
    drawingBufferWidth: 64,
    drawingBufferHeight: 64,
  }, {
    get(target, key) {
      if (key in target) return target[key];
      if (key.startsWith('create')) return () => ({});
      if (key === key.toUpperCase()) return 1;
      return () => {};
    },
  });

  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 64,
    clientHeight: 64,
    getContext(_type, opts) {
      contextOpts = opts;
      return gl;
    },
  });
  const hooks = new EventTarget();
  const objects = new Map();
  const ctx2d = {
    drawImage() {},
    getImageData: (_x, _y, w, h) => ({ data: new Uint8Array(w * h * 4).fill(255) }),
  };
  const globals = {
    document: Object.assign(new EventTarget(), { createElement: () => ({ getContext: () => ctx2d }) }),
    window: { devicePixelRatio: 1 },
    addEventListener: hooks.addEventListener.bind(hooks),
    removeEventListener: hooks.removeEventListener.bind(hooks),
    cancelAnimationFrame() {},
    Image: class {
      set src(url) {
        objects.get(url).arrayBuffer().then(bytes => {
          this.naturalWidth = new DataView(bytes).getUint32(16);
          this.naturalHeight = new DataView(bytes).getUint32(20);
          this.onload();
        });
      }
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    globalThis[key] = value;
    t.after(() => { delete globalThis[key]; });
  }
  t.mock.method(URL, 'createObjectURL', blob => {
    const url = 'blob:' + objects.size;
    objects.set(url, blob);
    return url;
  });
  t.mock.method(URL, 'revokeObjectURL', url => objects.delete(url));
  t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected fetch'));

  const player = new Player(canvas, { autoplay: false, idle: false, followPointer: false });
  await player.load(files);
  assert.equal(contextOpts?.alpha, true, 'WebGL2 context must enable alpha');
  assert.equal(contextOpts?.premultipliedAlpha, true, 'WebGL2 context must enable premultipliedAlpha');
  assert.equal(contextOpts?.preserveDrawingBuffer, true, 'WebGL2 context must enable preserveDrawingBuffer');
  assert.ok(clearColors.some(([r, g, b, a]) => r === 0 && g === 0 && b === 0 && a === 0), 'render must clear to transparent (0,0,0,0)');
  assert.ok(clearColors.every(([, , , a]) => a === 0), 'no opaque background clear color allowed');
  assert.ok(blendFuncs.some(([src, dst]) => src === gl.ONE && dst === gl.ONE_MINUS_SRC_ALPHA), 'premultiplied alpha blend required');

  const clearsBeforeDispose = clearColors.length;
  player.dispose({ release: true });
  assert.ok(clearColors.length > clearsBeforeDispose, 'dispose must clear canvas back to transparent');
  assert.deepEqual(clearColors.at(-1), [0, 0, 0, 0]);
});
