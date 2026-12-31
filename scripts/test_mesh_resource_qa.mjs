import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';

register(new URL('./ts_loader.mjs', import.meta.url));

const {
  assertSafeRelativePath,
  createMeshFolderBundle,
  loadMeshFolderFromFileList,
  exportMeshFolderToDirectory,
  buildMeshAvatarFolderFromRgba,
  renderGeometricCharacterRgba,
  createGeometricAnchorDraft,
  createMeshAvatar,
} = await import('../src/lib/avatar/mesh/index.ts');

// Pure-Node offline PNG encoder (RGBA 8-bit) for real buildMeshAvatarFolderFromRgba testing.
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
async function encodeRgbaToPngNode(width, height, rgba) {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width);
  iv.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = [sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', new Uint8Array(0))];
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const png = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { png.set(c, off); off += c.length; }
  return png;
}

// Build one real, valid v1 mesh-avatar folder fixture from the repo's own geometric generator (128x128 for fast offline runs).
const geomRgba = renderGeometricCharacterRgba(128, 128);
const geomDraft = createGeometricAnchorDraft(128, 128, 'QA Fixture');
const builtFixture = await buildMeshAvatarFolderFromRgba(geomRgba, geomDraft, encodeRgbaToPngNode);
function cloneFixtureFiles() {
  const out = Object.create(null);
  for (const path of builtFixture.bundle.fileList) {
    out[path] = new Uint8Array(builtFixture.bundle.files[path]);
  }
  return out;
}

function createMockGlEnv(t, { failOnBitmapIndex = -1 } = {}) {
  const textures = new Set();
  const buffers = new Set();
  const vaos = new Set();
  const programs = new Set();
  const shaders = new Set();
  const activeBitmaps = new Set();
  const activeUrls = new Map();
  let bitmapCounter = 0;
  let doubleDeleteProgram = 0;

  const gl = new Proxy({
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ACTIVE_UNIFORMS: 0x8b86,
    TEXTURE_2D: 0x0de1,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    BLEND: 0x0be2,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    COLOR_BUFFER_BIT: 0x4000,
    TRIANGLES: 4,
    LINES: 1,
    POINTS: 0,
    UNSIGNED_INT: 0x1405,
    FLOAT: 0x1406,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    createTexture() { const o = { id: textures.size }; textures.add(o); return o; },
    deleteTexture(o) { textures.delete(o); },
    createBuffer() { const o = { id: buffers.size }; buffers.add(o); return o; },
    deleteBuffer(o) { buffers.delete(o); },
    createVertexArray() { const o = { id: vaos.size }; vaos.add(o); return o; },
    deleteVertexArray(o) { vaos.delete(o); },
    createProgram() { const o = { id: programs.size }; programs.add(o); return o; },
    deleteProgram(o) {
      if (!programs.has(o)) doubleDeleteProgram++;
      programs.delete(o);
    },
    createShader() { const o = { id: shaders.size }; shaders.add(o); return o; },
    deleteShader(o) { shaders.delete(o); },
    getShaderParameter: () => true,
    getProgramParameter: (_p, pname) => (pname === 0x8b86 ? 0 : true),
    getAttribLocation: () => 0,
    getUniformLocation: () => ({}),
    getActiveUniform: () => ({ name: 'uTex' }),
  }, {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key === 'string' && key === key.toUpperCase()) return 1;
      return () => {};
    },
  });

  const canvas = {
    width: 128,
    height: 128,
    clientWidth: 128,
    clientHeight: 128,
    getContext: (type) => (type === 'webgl2' ? gl : null),
  };

  const ctx2d = {
    drawImage() {},
    getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
  };

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevCib = globalThis.createImageBitmap;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;

  globalThis.document = {
    createElement: () => ({ width: 128, height: 128, getContext: () => ctx2d }),
  };
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.createImageBitmap = async (blob) => {
    const idx = bitmapCounter++;
    const buf = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    // Simulate async decode yield so sibling Promise.all decodes are in flight.
    await new Promise(r => setTimeout(r, 2));
    if (failOnBitmapIndex === idx) {
      throw new Error(`simulated bitmap decode failure at #${idx}`);
    }
    const bmp = {
      width,
      height,
      closed: false,
      close() {
        this.closed = true;
        activeBitmaps.delete(bmp);
      },
    };
    activeBitmaps.add(bmp);
    return bmp;
  };

  t.mock.method(URL, 'createObjectURL', (blob) => {
    const url = `blob:qa-${activeUrls.size}-${Math.random().toString(36).slice(2)}`;
    activeUrls.set(url, blob);
    return url;
  });
  t.mock.method(URL, 'revokeObjectURL', (url) => {
    activeUrls.delete(url);
  });

  t.after(() => {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.createImageBitmap = prevCib;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  });

  return {
    canvas,
    gl,
    counts: () => ({
      textures: textures.size,
      buffers: buffers.size,
      vaos: vaos.size,
      programs: programs.size,
      shaders: shaders.size,
      bitmaps: activeBitmaps.size,
      urls: activeUrls.size,
      doubleDeleteProgram,
    }),
  };
}

test('1. folderModel input security: rejects path traversal, size bombs, prototype pollution, non-PNG & APNG', async () => {
  for (const badPath of ['../rig.json', '/rig.json', 'built\\base.png', 'a:b.png', 'a//b.png', 'a/\x00b.png', 'a/./b.png', 'x'.repeat(513)]) {
    assert.throws(() => assertSafeRelativePath(badPath), /Unsafe folder file path/);
  }

  // Oversized single file (> 16 MiB) rejected even when total < 64 MiB
  {
    const files = cloneFixtureFiles();
    files['source.png'] = new Uint8Array(16 * 1024 * 1024 + 1);
    assert.throws(() => createMeshFolderBundle(files), /exceeds maximum size/);
  }

  // Oversized JSON (> 2 MiB) rejected in decodeJson
  {
    const files = cloneFixtureFiles();
    const bigAvatar = JSON.stringify({ format: 'mesh-avatar', version: 1, name: 'x'.repeat(2 * 1024 * 1024 + 32) });
    files['avatar.json'] = new TextEncoder().encode(bigAvatar);
    assert.throws(() => createMeshFolderBundle(files), /JSON exceeds maximum size/);
  }

  // Prototype pollution key rejected
  {
    const files = cloneFixtureFiles();
    files['avatar.json'] = new TextEncoder().encode('{"format":"mesh-avatar","version":1,"name":"ok","__proto__":{"pwn":1}}');
    assert.throws(() => createMeshFolderBundle(files), /disallowed key __proto__/);
    assert.equal(({}).pwn, undefined);
  }

  // Non-PNG disguised as built/base.png rejected
  {
    const files = cloneFixtureFiles();
    files['built/base.png'] = new TextEncoder().encode('<svg onload=alert(1)>');
    assert.throws(() => createMeshFolderBundle(files), /invalid PNG/);
  }

  // PNG decompression bomb (IHDR 8192x8192) rejected before createImageBitmap
  {
    const files = cloneFixtureFiles();
    const bomb = new Uint8Array(files['built/base.png']);
    const dv = new DataView(bomb.buffer, bomb.byteOffset, bomb.byteLength);
    dv.setUint32(16, 8192);
    dv.setUint32(20, 8192);
    files['built/base.png'] = bomb;
    assert.throws(() => createMeshFolderBundle(files), /PNG dimensions out of bounds/);
  }

  // Animated PNG (acTL chunk) rejected
  {
    const files = cloneFixtureFiles();
    const orig = files['built/base.png'];
    const actl = pngChunk('acTL', new Uint8Array(8));
    // Splice acTL right after IHDR (8 + 25 = 33)
    const apng = new Uint8Array(orig.length + actl.length);
    apng.set(orig.subarray(0, 33), 0);
    apng.set(actl, 33);
    apng.set(orig.subarray(33), 33 + actl.length);
    files['built/base.png'] = apng;
    assert.throws(() => createMeshFolderBundle(files), /animated PNG is not allowed/);
  }

  // FileList reload ignores macOS metadata (.DS_Store / __MACOSX) and rejects duplicates
  const entries = builtFixture.bundle.fileList.map(path => ({
    name: path.split('/').at(-1),
    webkitRelativePath: `my-avatar/${path}`,
    size: builtFixture.bundle.files[path].byteLength,
    async arrayBuffer() { return builtFixture.bundle.files[path].slice().buffer; },
  }));
  entries.push({
    name: '.DS_Store',
    webkitRelativePath: 'my-avatar/.DS_Store',
    size: 4,
    async arrayBuffer() { return new Uint8Array([1, 2, 3, 4]).buffer; },
  });
  const loaded = await loadMeshFolderFromFileList(entries);
  assert.equal(loaded.manifest.name, builtFixture.bundle.manifest.name);
  loaded.release();

  const dupEntries = [...entries, entries[0]];
  await assert.rejects(() => loadMeshFolderFromFileList(dupEntries), /Duplicate folder file path/);
});

test('2. folderModel ObjectURL release and post-release safety', async t => {
  const { counts } = createMockGlEnv(t);
  const bundle = createMeshFolderBundle(cloneFixtureFiles());
  // Trigger lazy ObjectURL creation
  const baseUrl = bundle.assets['base.png'];
  assert.ok(baseUrl.startsWith('blob:'));
  assert.equal(counts().urls, 1);
  bundle.release();
  assert.equal(counts().urls, 0);
  // Accessing asset getter after release must throw rather than leaking a new URL
  assert.throws(() => bundle.assets['hairmask.png'], /released/);
  assert.equal(counts().urls, 0);
});

test('3. createMeshAvatar failure recovery: mid-flight ImageBitmap failure closes all bitmaps and leaves 0 GL leaks', async t => {
  const env = createMockGlEnv(t, { failOnBitmapIndex: 3 });
  t.mock.method(globalThis, 'fetch', () => assert.fail('archive mode must not call fetch'));
  const bundle = createMeshFolderBundle(cloneFixtureFiles());
  await assert.rejects(
    () => createMeshAvatar(env.canvas, { rig: bundle.rig, assets: bundle.assets, manual: true }),
    /simulated bitmap decode failure/,
  );
  // Give any sibling in-flight decodes time to settle and self-close
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(env.counts(), {
    textures: 0, buffers: 0, vaos: 0, programs: 0, shaders: 0, bitmaps: 0, urls: 0, doubleDeleteProgram: 0,
  });
  bundle.release();
});

test('4. repeated loading (5x create/advance/destroy + double-destroy idempotency + zero leaks)', async t => {
  const env = createMockGlEnv(t);
  t.mock.method(globalThis, 'fetch', () => assert.fail('archive mode must not call fetch'));

  for (let round = 0; round < 5; round++) {
    const bundle = createMeshFolderBundle(cloneFixtureFiles(), `Round ${round}`);
    const avatar = await createMeshAvatar(env.canvas, { rig: bundle.rig, assets: bundle.assets, manual: true });
    avatar.setAutoIdle(false);
    avatar.setAutoMotion(false);
    avatar.setParameters({ angleX: 15, mouthOpen: 0.6, eyeROpen: 0.2, eyeLOpen: 0.8 }, 1);
    avatar.advance(0.05, 60);
    const params = avatar.getParameters();
    assert.ok(Number.isFinite(params.angleX) && Math.abs(params.angleX - 15) < 1e-3);
    assert.ok(env.counts().textures > 0 && env.counts().programs === 2);

    // Destroy twice to verify idempotency (no double-delete of GL programs)
    avatar.destroy();
    avatar.destroy();
    bundle.release();

    assert.deepEqual(env.counts(), {
      textures: 0, buffers: 0, vaos: 0, programs: 0, shaders: 0, bitmaps: 0, urls: 0, doubleDeleteProgram: 0,
    });
  }
});

test('5. URL/cache mode transient failure does not poison jsonCache on retry', async t => {
  const env = createMockGlEnv(t);
  let fetchCount = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    fetchCount++;
    if (fetchCount === 1) return { ok: false, status: 500, json: async () => ({}) };
    return {
      ok: true,
      json: async () => JSON.parse(new TextDecoder().decode(builtFixture.bundle.files['built/layers.json'])),
    };
  });
  const prevImage = globalThis.Image;
  globalThis.Image = class {
    set src(_v) {
      queueMicrotask(() => {
        this.width = 128;
        this.height = 128;
        this.onload?.();
      });
    }
  };
  t.after(() => { globalThis.Image = prevImage; });

  const urlBase = `https://offline-mock.invalid/retry-${Date.now()}`;
  await assert.rejects(
    () => createMeshAvatar(env.canvas, { rig: builtFixture.rig, assetsBase: urlBase, manual: true }),
    /failed to load/,
  );
  // Retry with same assetsBase must re-fetch instead of returning cached rejection
  const avatar = await createMeshAvatar(env.canvas, { rig: builtFixture.rig, assetsBase: urlBase, manual: true });
  assert.equal(fetchCount >= 2, true);
  avatar.destroy();
  assert.deepEqual(env.counts(), {
    textures: 0, buffers: 0, vaos: 0, programs: 0, shaders: 0, bitmaps: 0, urls: 0, doubleDeleteProgram: 0,
  });
});

test('6. exportMeshFolderToDirectory writes all validated files cleanly', async () => {
  const written = new Map();
  function makeDir(prefix = '') {
    return {
      async getDirectoryHandle(name) { return makeDir(prefix ? `${prefix}/${name}` : name); },
      async getFileHandle(name) {
        const key = prefix ? `${prefix}/${name}` : name;
        return {
          async createWritable() {
            let buf = null;
            return {
              async write(data) { buf = new Uint8Array(data); },
              async close() { written.set(key, buf); },
            };
          },
        };
      },
    };
  }
  const bundle = createMeshFolderBundle(cloneFixtureFiles());
  const list = await exportMeshFolderToDirectory(bundle, makeDir());
  assert.equal(list.length, bundle.fileList.length);
  assert.equal(written.size, bundle.fileList.length);
  bundle.release();
});
