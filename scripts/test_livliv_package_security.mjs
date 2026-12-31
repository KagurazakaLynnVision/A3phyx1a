// Offline security boundary tests for src/lib/avatar/livliv/package.ts
// Uses Node built-in module.registerHooks (zero external deps, no network, no real files).
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

// Shared spy state for vendor mocks
const state = {
  isZipCalls: 0,
  unzipCalls: 0,
  customUnzip: null,
  keyformsFitCalls: 0,
};

globalThis.__LIVLIV_TEST_STATE__ = state;

const zipMockSource = `
import { inflateRawSync } from 'node:zlib';
const st = globalThis.__LIVLIV_TEST_STATE__;
export async function isZip(blob) {
  st.isZipCalls++;
  if (blob.size < 4) return false;
  const buf = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  return buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}
export function leavesPackage(name) {
  return name.startsWith('/') || name.split('/').some(seg => seg === '..');
}
export async function unzip(blob, signal) {
  st.unzipCalls++;
  if (st.customUnzip) return st.customUnzip(blob, signal);
  const buf = Buffer.from(await blob.arrayBuffer());
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('no eocd');
  const count = buf.readUInt16LE(end + 10);
  let pos = buf.readUInt32LE(end + 16);
  const out = new Map();
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(pos + 10);
    const packed = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const local = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtraLen = buf.readUInt16LE(local + 28);
    const dataStart = local + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + packed);
    const content = method === 0 ? raw : inflateRawSync(raw);
    out.set(name, new Blob([content]));
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
`;

const formatMockSource = `
const st = globalThis.__LIVLIV_TEST_STATE__;
export function readModel(raw) {
  return raw;
}
export function keyformsFit(obj) {
  st.keyformsFitCalls++;
  return Boolean(obj && typeof obj === 'object');
}
`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/vendor/src/zip')) {
      return {
        url: 'data:text/javascript;base64,' + Buffer.from(zipMockSource).toString('base64'),
        shortCircuit: true,
      };
    }
    if (specifier.endsWith('/vendor/src/runtime/format')) {
      return {
        url: 'data:text/javascript;base64,' + Buffer.from(formatMockSource).toString('base64'),
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { readLivLiv } = await import('../src/lib/avatar/livliv/package.ts');

// Helpers: CRC32, minimal valid PNG, and in-memory ZIP builder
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

function makePng(width = 16, height = 16) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, c]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = chunk('IDAT', Buffer.from([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]));
  const iend = chunk('IEND', Buffer.alloc(0));
  return Buffer.concat([sig, chunk('IHDR', ihdr), idat, iend]);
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

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(flags, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(flags & 8 ? 0 : crc, 14);
    lh.writeUInt32LE(flags & 8 ? 0 : packed, 18);
    lh.writeUInt32LE(flags & 8 ? 0 : size, 22);
    lh.writeUInt16LE(nameBuf.length, 26);

    const dd = entry.dataDescriptor ?? Buffer.alloc(0);
    const localBlock = Buffer.concat([lh, nameBuf, compressed, dd]);
    locals.push(localBlock);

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
    cd.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([cd, nameBuf]));

    offset += localBlock.length;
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
    name: 'TestAvatar',
    meta: { generator: { name: 'livliv-test' } },
    canvas: [64, 64],
    anchors: { neck_y: 40, bottom_y: 64 },
    layers: [
      { id: 'head', role: 'head', x: 0, y: 0, w: 16, h: 16, texture: 'head.png' },
      {
        id: 'mouth',
        role: 'mouth',
        x: 0,
        y: 16,
        w: 16,
        h: 16,
        texture: 'head.png',
        frames: ['head.png', 'head.png', 'head.png'],
        visemes: ['closed', 'half', 'open'],
      },
    ],
    ...overrides,
  };
}

function resetState() {
  state.isZipCalls = 0;
  state.unzipCalls = 0;
  state.customUnzip = null;
  state.keyformsFitCalls = 0;
}

test('baseline: valid v4 package with keyforms passes', async () => {
  resetState();
  const zip = buildZip([
    { name: 'pkg/model.json', data: JSON.stringify(validModel({ keyforms: 'keyforms.json' })) },
    { name: 'pkg/head.png', data: makePng(16, 16) },
    { name: 'pkg/keyforms.json', data: JSON.stringify({ meshes: [] }) },
  ]);
  const files = await readLivLiv(new Blob([zip]), new AbortController().signal);
  assert.equal(files.size, 3);
  assert.ok(files.has('model.json'));
  assert.ok(files.has('head.png'));
  assert.ok(files.has('keyforms.json'));
});

test('P1-2a: STORED (method=0) with packed !== size is rejected before unzip', async () => {
  resetState();
  const png = makePng(16, 16);
  const zip = buildZip([
    { name: 'model.json', data: JSON.stringify(validModel()), method: 0, packed: 10, size: 20 },
    { name: 'head.png', data: png },
  ]);
  await assert.rejects(readLivLiv(new Blob([zip]), new AbortController().signal), /LivLiv/);
  assert.equal(state.unzipCalls, 0, 'directory() must reject STORED packed !== size before calling unzip');
});

test('P1-2b: post-unzip size mismatch / oversized blob is rejected before reading arrayBuffer for crc32', async () => {
  resetState();
  const png = makePng(16, 16);
  const modelBytes = Buffer.from(JSON.stringify(validModel()));
  const zip = buildZip([
    { name: 'model.json', data: modelBytes, method: 8 },
    { name: 'head.png', data: png, method: 8 },
  ]);
  let bombBufferRead = false;
  // Simulate an unbounded vendor unzip returning a Blob much larger than declared in CD
  state.customUnzip = async () => new Map([
    ['model.json', new Blob([modelBytes])],
    ['head.png', {
      size: 20 * 1024 * 1024, // 20 MiB > declared png.length and > 16 MiB cap
      async arrayBuffer() {
        bombBufferRead = true;
        return new ArrayBuffer(0);
      },
    }],
  ]);
  await assert.rejects(readLivLiv(new Blob([zip]), new AbortController().signal), /LivLiv/);
  assert.equal(bombBufferRead, false, 'must reject oversized/mismatched blob before arrayBuffer()/crc32');
});

test('P1-2c: flags & 8 (Data Descriptor) with mismatched DD size/CRC is rejected before unzip', async () => {
  resetState();
  const modelBytes = Buffer.from(JSON.stringify(validModel()));
  const badDd = Buffer.alloc(16);
  badDd.writeUInt32LE(0x08074b50, 0); // DD sig
  badDd.writeUInt32LE(0xdeadbeef, 4); // wrong CRC
  badDd.writeUInt32LE(modelBytes.length, 8);
  badDd.writeUInt32LE(modelBytes.length, 12);
  const zip = buildZip([
    { name: 'model.json', data: modelBytes, method: 0, flags: 8, dataDescriptor: badDd },
    { name: 'head.png', data: makePng(16, 16) },
  ]);
  await assert.rejects(readLivLiv(new Blob([zip]), new AbortController().signal), /LivLiv/);
  assert.equal(state.unzipCalls, 0, 'directory() must reject invalid Data Descriptor before unzip');
});

test('P1-3a: model.keyforms > 1 MiB is rejected', async () => {
  resetState();
  const bigKeyforms = JSON.stringify({ pad: 'a'.repeat(1024 * 1024 + 64) });
  const zip = buildZip([
    { name: 'model.json', data: JSON.stringify(validModel({ keyforms: 'keyforms.json' })) },
    { name: 'head.png', data: makePng(16, 16) },
    { name: 'keyforms.json', data: bigKeyforms, method: 8 },
  ]);
  await assert.rejects(readLivLiv(new Blob([zip]), new AbortController().signal), /LivLiv/);
  assert.equal(state.keyformsFitCalls, 0, 'oversized keyforms must be rejected before keyformsFit');
});

test('P1-3b: model.keyforms prototype pollution keys (__proto__/constructor/prototype) are rejected', async () => {
  for (const badJson of [
    '{"__proto__":{"polluted":true}}',
    '{"constructor":{"prototype":{"polluted":true}}}',
    '{"nested":{"prototype":1}}',
  ]) {
    resetState();
    const zip = buildZip([
      { name: 'model.json', data: JSON.stringify(validModel({ keyforms: 'keyforms.json' })) },
      { name: 'head.png', data: makePng(16, 16) },
      { name: 'keyforms.json', data: badJson },
    ]);
    await assert.rejects(readLivLiv(new Blob([zip]), new AbortController().signal), /LivLiv/);
    assert.equal(({}).polluted, undefined);
    assert.equal(state.keyformsFitCalls, 0, 'polluted keyforms must be rejected before keyformsFit');
  }
});

test('P1-3c: model.keyforms colliding with model.json is rejected', async () => {
  resetState();
  const zip = buildZip([
    { name: 'model.json', data: JSON.stringify(validModel({ keyforms: 'model.json' })) },
    { name: 'head.png', data: makePng(16, 16) },
  ]);
  await assert.rejects(readLivLiv(new Blob([zip]), new AbortController().signal), /LivLiv/);
  assert.equal(state.keyformsFitCalls, 0, 'keyforms pointing to model.json must be rejected');
});

test('P2-1a: 32 MiB fake ZIP without EOCD is rejected rapidly via 64 KiB floor', async () => {
  resetState();
  const fake = Buffer.alloc(31 * 1024 * 1024);
  fake.writeUInt32LE(0x04034b50, 0); // PK\x03\x04 so isZip passes
  const t0 = performance.now();
  await assert.rejects(readLivLiv(new Blob([fake]), new AbortController().signal), /LivLiv/);
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 150, `EOCD scan took too long without 64 KiB floor: ${elapsed.toFixed(1)}ms`);
});

test('P2-1b: pre-aborted AbortSignal throws AbortError before isZip / arrayBuffer / unzip', async () => {
  resetState();
  const fakeBlob = new Blob([Buffer.from('PK\x03\x04test')]);
  await assert.rejects(readLivLiv(fakeBlob, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(state.isZipCalls, 0, 'pre-aborted signal must not call isZip');
  assert.equal(state.unzipCalls, 0, 'pre-aborted signal must not call unzip');
});

test('P2-2: layer with w=0 or h=0 is rejected explicitly', async () => {
  resetState();
  const badModel = validModel();
  badModel.layers[0].w = 0;
  const zip = buildZip([
    { name: 'model.json', data: JSON.stringify(badModel) },
    { name: 'head.png', data: makePng(16, 16) },
  ]);
  await assert.rejects(readLivLiv(new Blob([zip]), new AbortController().signal), /LivLiv/);
});
