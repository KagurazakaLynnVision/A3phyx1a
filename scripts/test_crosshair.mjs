import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CROSSHAIR_PRESETS, DEFAULT_CROSSHAIR_CONFIG, HOTKEY_KEYS,
  normalizeCrosshairConfig, rasterizeCrosshair, selectCrosshairPreset,
} from '../src/data/crosshairPresets.ts';

function pixel({ width, rgba }, x, y) {
  const i = (width * y + x) * 4;
  return Array.from(rgba.subarray(i, i + 4));
}

function symmetric(image) {
  const { width: n, height, rgba } = image;
  assert.equal(height, n);
  assert.equal(rgba.length, n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const p = pixel(image, x, y);
      assert.deepEqual(pixel(image, n - x - 1, y), p);
      assert.deepEqual(pixel(image, x, n - y - 1), p);
      assert.deepEqual(pixel(image, y, x), p);
    }
  }
}

test('nine preset sizes, foreground and outline pixel counts, mirror and diagonal symmetry', () => {
  const expected = {
    'lmb-plus': [10, 28, 36],
    'lmb-smol-plus': [8, 20, 28],
    'lmb-dot': [6, 12, 20],
    dot: [6, 4, 12],
    plus: [14, 44, 52],
    'gap-4': [20, 32, 60],
    'ring-outlined': [14, 60, 80],
    'circle-open': [12, 60, 0],
    diamond: [8, 24, 28],
  };
  assert.deepEqual(CROSSHAIR_PRESETS.map(p => p.id), Object.keys(expected));
  for (const { id } of CROSSHAIR_PRESETS) {
    const image = rasterizeCrosshair(selectCrosshairPreset(DEFAULT_CROSSHAIR_CONFIG, id));
    assert.deepEqual(image, rasterizeCrosshair({ presetId: id }));
    assert.ok(image.rgba instanceof Uint8Array);
    symmetric(image);
    let fill = 0, stroke = 0;
    for (let i = 0; i < image.rgba.length; i += 4) {
      if (image.rgba[i + 3]) image.rgba[i] ? fill++ : stroke++;
    }
    assert.deepEqual([image.width, fill, stroke], expected[id], id);
    if (id.includes('ring') || id.includes('circle')) assert.deepEqual(pixel(image, 6, 6), [0, 0, 0, 0]);
    if (id === 'gap-4') {
      assert.deepEqual(Array.from({ length: 20 }, (_, x) => pixel(image, x, 9)[0] ? '#' : '.').join(''), '....####....####....');
    }
  }
});

test('default LMB is an 8×8 solid 2px cross enclosed by exactly one pixel of outline', () => {
  const image = rasterizeCrosshair(DEFAULT_CROSSHAIR_CONFIG);
  assert.equal(DEFAULT_CROSSHAIR_CONFIG.presetId, 'lmb-plus');
  assert.equal(image.width, 10);
  for (let y = 0; y < 10; y++) {
    for (let x = 0; x < 10; x++) {
      const near = Math.min(Math.abs(x - 4.5), Math.abs(y - 4.5));
      const far = Math.max(Math.abs(x - 4.5), Math.abs(y - 4.5));
      const fill = near === 0.5 && far <= 3.5;
      assert.deepEqual(pixel(image, x, y), fill ? [255, 255, 255, 255] : [0, 0, 0, near <= 1.5 ? 255 : 0]);
    }
  }
});

test('odd/even custom strokes and gaps stay on the pixel grid', () => {
  for (const thickness of [1, 2, 3, 4]) {
    for (const gap of [0, 3, 4]) {
      const c = { presetId: 'custom', thickness, length: 4, gap, outlineEnabled: false };
      const image = rasterizeCrosshair(c);
      const effectiveGap = gap && gap + (gap + thickness) % 2;
      assert.equal(image.width, 8 + (effectiveGap || thickness));
      symmetric(image);
      const mid = Math.floor(image.width / 2);
      assert.equal(pixel(image, mid, mid)[3], gap ? 0 : 255);
      const withDot = rasterizeCrosshair({ ...c, dot: true, dotSize: thickness });
      symmetric(withDot);
      assert.equal(pixel(withDot, mid, mid)[3], 255);
    }
  }
  const mixed = rasterizeCrosshair({ presetId: 'custom', gap: 6, dot: true, dotSize: 1, outlineEnabled: false });
  assert.equal(pixel(mixed, 5, 5)[3], 255);
  assert.equal(pixel(mixed, 6, 6)[3], 0);
});

test('straight RGBA, opacity rounding, and exact nearest-neighbour scale independent of positioning', () => {
  const c = { color: '#FE8040', outlineColor: '#1234ab', opacity: 0.5 };
  const base = rasterizeCrosshair(c);
  assert.deepEqual(pixel(base, 4, 4), [254, 128, 64, 128]);
  assert.deepEqual(pixel(base, 0, 4), [18, 52, 171, 128]);
  assert.deepEqual(pixel(base, 0, 0), [0, 0, 0, 0]);
  for (const scale of [1, 2, 3, 4]) {
    const scaled = rasterizeCrosshair({ ...c, scale, offsetX: -64, offsetY: 64 });
    assert.equal(scaled.width, 10 * scale);
    for (let y = 0; y < scaled.height; y++) {
      for (let x = 0; x < scaled.width; x++) {
        assert.deepEqual(pixel(scaled, x, y), pixel(base, Math.floor(x / scale), Math.floor(y / scale)));
      }
    }
  }
});

test('bounded custom controls, invalid colors and malformed hotkeys', () => {
  const input = Object.freeze({
    presetId: 'custom', color: 'red', outlineColor: '#fff', scale: 99, opacity: -5,
    offsetX: -99, offsetY: 100, outlineWidth: 6, thickness: 0, length: 500, gap: 999,
    dot: true, dotSize: -1, hotkey: 'Ctrl+Ctrl+F6', monitorIndex: -5,
  });
  assert.deepEqual(normalizeCrosshairConfig(input), {
    ...DEFAULT_CROSSHAIR_CONFIG, presetId: 'custom', scale: 4, opacity: 0.1,
    offsetX: -64, offsetY: 64, outlineWidth: 3, thickness: 1, length: 24, gap: 24, dot: true, dotSize: 1,
  });
  assert.equal(rasterizeCrosshair(input).width, 316);
  assert.equal(rasterizeCrosshair({ scale: 1.7 }).width, 20);
  assert.equal(rasterizeCrosshair({ scale: 0, outlineWidth: -1 }).width, 8);
  assert.equal(pixel(rasterizeCrosshair({ opacity: 0 }), 4, 4)[3], 26);
  assert.equal(normalizeCrosshairConfig({ opacity: 2 }).opacity, 1);
  assert.equal(normalizeCrosshairConfig({ scale: Infinity, opacity: NaN }).opacity, 1);
  assert.equal(normalizeCrosshairConfig({ hotkey: 'Alt+F5' }).hotkey, 'F8');
  for (const key of HOTKEY_KEYS) {
    assert.equal(normalizeCrosshairConfig({ hotkey: 'Shift+Alt+Ctrl+' + key }).hotkey, 'Ctrl+Alt+Shift+' + key);
  }
});
