// node --test scripts/test_livliv.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { build } from 'esbuild';

const dir = 'src/lib/avatar/livliv';
const fixture = await readFile(dir + '/drop.livliv');
const { outputFiles } = await build({
  stdin: {
    contents: `
      export * from './package';
      export * from './driver';
      export * from './vendor/src/index';
      export { readModel } from './vendor/src/runtime/format';
    `,
    resolveDir: dir,
  },
  platform: 'node', format: 'esm', bundle: true, write: false,
});
const { readLivLiv, faceDriver, VERSION, defaultParams, readModel, Player } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const load = bytes => readLivLiv(new Blob([bytes]), new AbortController().signal);

test('pinned source, notices, and fixture match the local manifest', async () => {
  const manifest = JSON.parse(await readFile(dir + '/MANIFEST.json'));
  assert.equal(VERSION, '0.7.5');
  for (const entry of manifest.files) {
    const bytes = await readFile(dir + '/' + entry.path);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, entry.path);
  }
});

test('official v4 reader accepts the original layered geometry and its texture references', async () => {
  const files = await load(fixture);
  const model = readModel(JSON.parse(await files.get('model.json').text()));
  assert.equal(model.format, 'livliv-model');
  assert.equal(model.version, 4);
  assert.equal(files.size, 14);
  const ids = new Set(model.layers.map(layer => layer.id));
  assert.equal(ids.size, model.layers.length);
  for (const layer of model.layers) {
    assert.ok(!layer.clip || ids.has(layer.clip));
    assert.ok(files.has(layer.texture));
  }
  assert.deepEqual(model.layers.find(layer => layer.role === 'mouth').visemes, ['closed', 'half', 'open']);
  for (const side of ['L', 'R']) {
    for (const role of ['lid', 'eye', 'iris']) assert.ok(ids.has(role + '_' + side));
  }
});

test('refuses unsafe, corrupt and oversized ZIPs, and honors abort', async () => {
  const bad = [
    Buffer.from('not a zip'), fixture.subarray(0, -1), Buffer.alloc(32 * 1024 * 1024 + 1),
  ];
  const central = fixture.indexOf(Buffer.from('504b0102', 'hex'));
  function mutate(edit) {
    const copy = Buffer.from(fixture);
    edit(copy);
    bad.push(copy);
  }
  mutate(b => b.write('../bad.zip', central + 46));
  mutate(b => b.write('../bad.zip', 30));
  mutate(b => b.writeUInt16LE(1, central + 8));
  mutate(b => b.writeUInt32LE(0xffffffff, central + 24));
  mutate(b => b.writeUInt32LE(0, central + 42 + 46 + 10));
  mutate(b => { b[45] ^= 1; });
  mutate(b => b.writeUInt16LE(257, b.length - 12));
  mutate(b => b.writeUInt32LE(0xffffffff, b.length - 6));
  for (const input of bad) await assert.rejects(load(input), /LivLiv/);
  await assert.rejects(readLivLiv(new Blob([fixture]), AbortSignal.abort()), { name: 'AbortError' });
});

const neutral = {
  valid: true, timestampMs: 0, confidence: 1, yaw: 0, pitch: 0, roll: 0, eyeOpenLeft: 1,
  eyeOpenRight: 1, gazeX: 0, gazeY: 0, jaw: 0, smile: 0,
};

test('driver clamps motion, swaps subject eyes to image sides and resets on loss', () => {
  const latest = { current: null };
  const driver = faceDriver(latest);
  function pose(sample) {
    latest.current = sample;
    const frame = { params: defaultParams(), tracked: false };
    driver.update(frame);
    return frame.params;
  }
  assert.deepEqual(pose({ ...neutral, yaw: 60, pitch: 25, roll: -45, eyeOpenLeft: 0, eyeOpenRight: .7,
    gazeX: -.8, gazeY: 2, jaw: 1.2, smile: .5 }), {
    ...defaultParams(), angleX: 30, angleY: 25, angleZ: -30, eyeLOpen: .7, eyeROpen: 0,
    eyeBallX: -.8, eyeBallY: 1, mouthOpen: 1, smile: .5,
  });
  for (const sample of [null, { ...neutral, valid: false, jaw: 1 }, { ...neutral, yaw: NaN }]) {
    assert.deepEqual(pose(sample), defaultParams());
  }
});

test('real Player load, deformation and disposal with instrumented DOM/GL boundaries', async t => {
  const files = await load(fixture);
  const latest = { current: neutral };
  const canvas = new EventTarget();
  const hooks = new EventTarget();
  const textures = new Set();
  const objects = new Map();
  let released = false;
  const gl = new Proxy({
    getShaderParameter: () => true, getParameter: () => 4096,
    createTexture: () => {
      const texture = {};
      textures.add(texture);
      return texture;
    },
    deleteTexture: texture => textures.delete(texture),
    getExtension: name => name === 'WEBGL_lose_context' ? { loseContext() { released = true; } } : null,
    isContextLost: () => released, drawingBufferWidth: 256, drawingBufferHeight: 256,
  }, {
    get(target, key) {
      if (key in target) return target[key];
      if (key.startsWith('create')) return () => ({});
      if (key === key.toUpperCase()) return 1;
      return () => {};
    },
  });
  Object.assign(canvas, { clientWidth: 256, clientHeight: 256, getContext: () => gl });
  const context = {
    drawImage() {},
    getImageData: (_x, _y, w, h) => ({ data: new Uint8Array(w * h * 4).fill(255) }),
  };
  const globals = {
    document: Object.assign(new EventTarget(), { createElement: () => ({ getContext: () => context }) }),
    window: { devicePixelRatio: 1 },
    addEventListener: hooks.addEventListener.bind(hooks), removeEventListener: hooks.removeEventListener.bind(hooks),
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
  player.use(faceDriver(latest));
  await player.load(files);
  assert.equal(objects.size, 0);
  const puppet = player.puppet;
  const eye = puppet.layers.find(layer => layer.def.role === 'eye_L');
  const lid = puppet.layers.find(layer => layer.def.role === 'lid_L');
  const before = eye.out.slice();
  latest.current = { ...neutral, pitch: 27 };
  player.resize();
  const meanY = mesh => mesh.reduce((sum, n, i) => i % 2 ? sum + n : sum, 0) * 2 / mesh.length;
  assert.ok(before.every(Number.isFinite) && eye.out.every(Number.isFinite));
  assert.ok(meanY(eye.out) < meanY(before), 'pitch lifts eye mesh');
  latest.current = { ...neutral, eyeOpenRight: 0, jaw: 1 };
  player.resize();
  assert.equal(player.getPose().params.eyeLOpen, 0);
  assert.equal(puppet.mouthFrame, 2);
  assert.ok(puppet.shown(lid));
  assert.ok(textures.size > 0);
  player.dispose({ release: true });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(textures.size, 0);
  assert.equal(released, true);
});
