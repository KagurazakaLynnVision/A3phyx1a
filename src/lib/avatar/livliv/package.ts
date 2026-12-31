import { isZip, leavesPackage, unzip } from './vendor/src/zip';
import { keyformsFit, readModel } from './vendor/src/runtime/format';

const MiB = 1024 * 1024;
const invalid = '无法读取 LivLiv v4 皮套，请检查压缩包、模型和贴图。';
function check(condition: unknown): asserts condition {
  if (!condition) throw new Error(invalid);
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) {
    value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return value;
});

function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

// Bound the entire archive before the official reader starts inflating. Check both
// names, including ignored directory/metadata entries, and disallow overlapping data.
function directory(data: ArrayBuffer) {
  const view = new DataView(data);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const nameAt = (at: number, size: number) => decoder.decode(new Uint8Array(data, at, size));
  const floor = Math.max(0, data.byteLength - 22 - 65535);
  let end = data.byteLength - 22;
  while (end >= floor && u32(end) !== 0x06054b50) end--;
  check(end >= floor && end + 22 + u16(end + 20) === data.byteLength && !u16(end + 4) && !u16(end + 6));
  const count = u16(end + 10);
  const start = u32(end + 16);
  check(count > 0 && count <= 256 && count === u16(end + 8) && start + u32(end + 12) === end);
  const entries = new Map<string, { crc: number; size: number }>();
  const spans: [number, number][] = [];
  let pos = start;
  let total = 0;
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= end && u32(pos) === 0x02014b50 && !u16(pos + 34));
    const flags = u16(pos + 8);
    const method = u16(pos + 10);
    const crc = u32(pos + 16);
    const packed = u32(pos + 20);
    const size = u32(pos + 24);
    const length = u16(pos + 28);
    const local = u32(pos + 42);
    const name = nameAt(pos + 46, length);
    check(length > 0 && length <= 512 && !leavesPackage(name) && !/[\\:\x00-\x1f\x7f]|\/\//.test(name));
    check(!entries.has(name) && !(flags & ~0x080e) && (method === 0 || method === 8) && (method !== 0 || packed === size));
    check((total += size) <= 64 * MiB && size <= 16 * MiB);
    check(local + 30 <= start && u32(local) === 0x04034b50 && u16(local + 6) === flags && u16(local + 8) === method);
    check(u16(local + 26) === length && nameAt(local + 30, length) === name);
    let stop = local + 30 + length + u16(local + 28) + packed;
    if (!(flags & 8)) {
      check(u32(local + 14) === crc && u32(local + 18) === packed && u32(local + 22) === size);
    } else {
      check(
        (u32(local + 14) === 0 && u32(local + 18) === 0 && u32(local + 22) === 0) ||
        (u32(local + 14) === crc && u32(local + 18) === packed && u32(local + 22) === size),
      );
      const dd16 = stop + 16 <= start && u32(stop) === 0x08074b50 &&
        u32(stop + 4) === crc && u32(stop + 8) === packed && u32(stop + 12) === size;
      const dd12 = !dd16 && stop + 12 <= start &&
        u32(stop) === crc && u32(stop + 4) === packed && u32(stop + 8) === size;
      check(dd16 || dd12);
      stop += dd16 ? 16 : 12;
    }
    check(stop <= start && spans.every(([a, b]) => stop <= a || local >= b));
    spans.push([local, stop]);
    entries.set(name, { crc, size });
    pos += 46 + length + u16(pos + 30) + u16(pos + 32);
  }
  check(pos === end);
  return entries;
}

// Inspect dimensions before browser decoding. Accept static PNG and WebP only.
async function dimensions(blob: Blob, path: string) {
  const view = new DataView(await blob.arrayBuffer());
  const tag = (offset: number) => String.fromCharCode(...new Uint8Array(view.buffer, offset, 4));
  const le = (offset: number) => view.getUint32(offset, true);
  if (path.endsWith('.png')) {
    check(view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a);
    check(view.getUint32(8) === 13 && tag(12) === 'IHDR');
    let hasData = false;
    for (let pos = 8; pos < view.byteLength; ) {
      const type = tag(pos + 4);
      const next = pos + 12 + view.getUint32(pos);
      check(next <= view.byteLength && type !== 'acTL' && (pos === 8 || type !== 'IHDR'));
      if (type === 'IDAT') hasData = true;
      if (type === 'IEND') {
        check(hasData && next === view.byteLength && view.getUint32(pos) === 0);
        return [view.getUint32(16), view.getUint32(20)];
      }
      pos = next;
    }
    throw new Error(invalid);
  }
  check(path.endsWith('.webp') && tag(0) === 'RIFF' && tag(8) === 'WEBP' && le(4) + 8 === view.byteLength);
  let canvas: number[] | undefined;
  let frame: number[] | undefined;
  for (let pos = 12; pos < view.byteLength; ) {
    const type = tag(pos);
    const length = le(pos + 4);
    const data = pos + 8;
    pos = data + length + length % 2;
    check(pos <= view.byteLength && type !== 'ANIM' && type !== 'ANMF');
    if (type === 'VP8X') {
      check(data === 20 && length === 10 && !(view.getUint8(data) & 2));
      canvas = [(le(data + 4) & 0xffffff) + 1, (le(data + 6) >>> 8) + 1];
    } else if (type === 'VP8L') {
      check(!frame && length >= 5 && view.getUint8(data) === 0x2f);
      frame = [(le(data + 1) & 0x3fff) + 1, ((le(data + 1) >>> 14) & 0x3fff) + 1];
    } else if (type === 'VP8 ') {
      check(!frame && length >= 10 && (le(data + 3) & 0xffffff) === 0x2a019d);
      frame = [view.getUint16(data + 6, true) & 0x3fff, view.getUint16(data + 8, true) & 0x3fff];
    }
  }
  check(frame && (!canvas || canvas.every((n, i) => n === frame![i])));
  return frame;
}

async function parseJson(blob: Blob) {
  check(blob.size <= MiB);
  return JSON.parse(await blob.text(), (key, value) => {
    check(!['__proto__', 'constructor', 'prototype'].includes(key));
    return value;
  });
}

async function checkedFiles(archive: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  check(archive.size <= 32 * MiB && await isZip(archive));
  signal.throwIfAborted();
  const bytes = await archive.arrayBuffer();
  signal.throwIfAborted();
  const entries = directory(bytes);
  const files = await unzip(new Blob([bytes]), signal);
  signal.throwIfAborted();
  check(files.size === entries.size);
  const manifests = [...files.keys()].filter(path => path === 'model.json' || path.endsWith('/model.json'));
  check(manifests.length === 1);
  const root = manifests[0].slice(0, -'model.json'.length);
  const selected = new Map<string, Blob>();
  let inflated = 0;
  for (const [path, blob] of files) {
    signal.throwIfAborted();
    const entry = entries.get(path);
    check(entry && path.startsWith(root) && blob.size === entry.size && blob.size <= 16 * MiB && (inflated += blob.size) <= 64 * MiB);
    check(crc32(new Uint8Array(await blob.arrayBuffer())) === entry.crc);
    selected.set(path.slice(root.length), blob);
  }
  const manifest = selected.get('model.json')!;
  const raw = await parseJson(manifest);
  check(raw.format === 'livliv-model' && raw.version === 4 && typeof raw.name === 'string' && raw.name.length > 0 && raw.name.length <= 64);
  const generator = raw.meta?.generator?.name;
  check(typeof generator === 'string' && generator.length > 0 && generator.length <= 48);
  const model = readModel(raw);
  // The renderer interpolates at the neck using bottom_y - neck_y.
  check(model.anchors.body || model.anchors.bottom_y !== model.anchors.neck_y);
  const [width, height] = model.canvas;
  check([width, height].every(n => Number.isInteger(n) && n >= 16 && n <= 4096));
  check(model.layers.length <= 128 && Boolean(model.anchors.body) === Boolean(raw.requires?.includes('full_body')));
  const ids = new Set(model.layers.map(layer => layer.id));
  check(ids.size === model.layers.length);
  const result = new Map([['model.json', manifest]]);
  let pixels = 0;
  let images = 0;
  for (const layer of model.layers) {
    const { x, y, w, h } = layer;
    check([x, y, w, h].every(Number.isInteger) && x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= width && y + h <= height);
    check(/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(layer.id) && !layer.webp && (!layer.clip || ids.has(layer.clip)));
    check(!layer.frames || (layer.frames.length <= 16 && layer.frames.length === layer.visemes?.length));
    if (layer.role === 'mouth') check(['closed', 'half', 'open'].every(v => layer.visemes?.includes(v)));
    for (const path of [layer.texture, ...(layer.frames ?? []), layer.mask, layer.talk, layer.brow_tex]) {
      if (path === undefined) continue;
      signal.throwIfAborted();
      check(++images <= 256 && (pixels += w * h) <= 16 * MiB);
      const blob = selected.get(path);
      check(blob);
      const [actualWidth, actualHeight] = await dimensions(blob, path);
      check(actualWidth === w && actualHeight === h);
      result.set(path, blob);
    }
  }
  if (model.keyforms) {
    check(typeof model.keyforms === 'string' && !result.has(model.keyforms));
    const blob = selected.get(model.keyforms);
    check(blob && keyformsFit(await parseJson(blob)));
    result.set(model.keyforms, blob);
  }
  signal.throwIfAborted();
  return result;
}

export async function readLivLiv(archive: Blob, signal: AbortSignal) {
  try {
    return await checkedFiles(archive, signal);
  } catch {
    signal.throwIfAborted();
    throw new Error(invalid);
  }
}
