// SPDX-License-Identifier: MIT
// Original integer geometry. Keep the pixel rules in sync with crosshair.rs.
export const CROSSHAIR_PRESETS = [
  { id: 'lmb-plus', name: 'LMB 十字' },
  { id: 'lmb-smol-plus', name: '迷你十字' },
  { id: 'lmb-dot', name: 'LMB 圆点' },
  { id: 'dot', name: '极细圆点' },
  { id: 'plus', name: '长十字' },
  { id: 'gap-4', name: '镂空十字' },
  { id: 'ring-outlined', name: '描边圆环' },
  { id: 'circle-open', name: '空心圆环' },
  { id: 'diamond', name: '菱形' },
] as const;

export const HOTKEY_KEYS = ['F6', 'F7', 'F8', 'F9', 'F10', 'Insert', 'Home', 'End'] as const;
export const HOTKEY_MODIFIERS = ['Ctrl', 'Alt', 'Shift'] as const;
export type PresetId = typeof CROSSHAIR_PRESETS[number]['id'] | 'custom';

export interface CrosshairConfig {
  enabled: boolean;
  presetId: PresetId;
  color: string;
  opacity: number;
  outlineEnabled: boolean;
  outlineColor: string;
  outlineWidth: number;
  scale: number;
  thickness: number;
  length: number;
  gap: number;
  dot: boolean;
  dotSize: number;
  offsetX: number;
  offsetY: number;
  monitorIndex: number;
  hotkey: string;
}

export const DEFAULT_CROSSHAIR_CONFIG: CrosshairConfig = {
  enabled: false, presetId: 'lmb-plus', color: '#FFFFFF', opacity: 1,
  outlineEnabled: true, outlineColor: '#000000', outlineWidth: 1,
  scale: 1, thickness: 2, length: 3, gap: 0, dot: false, dotSize: 2,
  offsetX: 0, offsetY: 0, monitorIndex: 0, hotkey: 'F8',
};

export function selectCrosshairPreset(config: CrosshairConfig, presetId: PresetId): CrosshairConfig {
  if (presetId === 'custom') return { ...config, presetId };
  return {
    ...config, presetId, outlineEnabled: presetId !== 'circle-open', outlineWidth: 1,
    thickness: 2, dot: false, dotSize: 2, gap: presetId === 'gap-4' ? 4 : 0,
    length: presetId === 'lmb-smol-plus' ? 2 : presetId === 'plus' ? 5 : presetId === 'gap-4' ? 4 : 3,
  };
}

export function normalizeCrosshairConfig(input: Partial<CrosshairConfig>): CrosshairConfig {
  const d = DEFAULT_CROSSHAIR_CONFIG;
  const presetId = input.presetId === 'custom' || CROSSHAIR_PRESETS.some(p => p.id === input.presetId)
    ? input.presetId ?? d.presetId : d.presetId;
  const defaults = selectCrosshairPreset(d, presetId);
  const c = { ...defaults, ...input };
  const integer = (key: keyof CrosshairConfig, min: number, max: number) => {
    const n = c[key];
    return typeof n === 'number' && Number.isFinite(n)
      ? Math.min(max, Math.max(min, Math.round(n))) : defaults[key] as number;
  };
  const color = (s: string, fallback: string) =>
    typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s) ? s.toUpperCase() : fallback;
  const keys = typeof c.hotkey === 'string' ? c.hotkey.split('+') : [];
  const key = keys.pop();
  const mods = HOTKEY_MODIFIERS.filter(m => keys.includes(m));
  const hotkey = mods.length === keys.length && HOTKEY_KEYS.some(k => k === key)
    ? [...mods, key].join('+') : d.hotkey;
  return {
    enabled: c.enabled === true, presetId, hotkey,
    color: color(c.color, d.color), outlineColor: color(c.outlineColor, d.outlineColor),
    opacity: Number.isFinite(c.opacity) ? Math.min(1, Math.max(0.1, c.opacity)) : d.opacity,
    outlineEnabled: typeof c.outlineEnabled === 'boolean' ? c.outlineEnabled : defaults.outlineEnabled,
    outlineWidth: integer('outlineWidth', 0, 3), scale: integer('scale', 1, 4),
    thickness: integer('thickness', 1, 8), length: integer('length', 1, 24), gap: integer('gap', 0, 24),
    dot: c.dot === true, dotSize: integer('dotSize', 1, 10),
    offsetX: integer('offsetX', -64, 64), offsetY: integer('offsetY', -64, 64),
    monitorIndex: integer('monitorIndex', 0, 65535),
  };
}

function geometry(c: CrosshairConfig) {
  switch (c.presetId) {
    case 'lmb-smol-plus': return { span: 6, thickness: 2, gap: 0 };
    case 'lmb-dot': case 'dot': return { span: 4, thickness: 0, gap: 0 };
    case 'plus': case 'ring-outlined': case 'circle-open': return { span: 12, thickness: 2, gap: 0 };
    case 'gap-4': return { span: 18, thickness: 2, gap: 4 };
    case 'diamond': return { span: 6, thickness: 0, gap: 0 };
    case 'custom': {
      // A symmetric gap must share the stroke's parity. Round outwards by at most one pixel.
      const gap = c.gap && c.gap + ((c.gap + c.thickness) % 2);
      const span = Math.max(2 * c.length + (gap || c.thickness), c.thickness, c.dot ? c.dotSize : 0);
      return { span, thickness: c.thickness, gap };
    }
    default: return { span: 8, thickness: 2, gap: 0 };
  }
}

export function rasterizeCrosshair(input: Partial<CrosshairConfig>) {
  const c = normalizeCrosshairConfig(input);
  const { span, thickness, gap } = geometry(c);
  const border = c.outlineEnabled && c.presetId !== 'circle-open' ? c.outlineWidth : 0;
  const n = span + border * 2;
  const mask = new Uint8Array(n * n);
  const reach = c.presetId === 'gap-4' ? 12 : c.presetId === 'custom' ? 2 * c.length + (gap || thickness) : span;
  // Doubled pixel-centre coordinates avoid fractional coverage. Incompatible
  // dot/stroke parity uses the upper/left of the two nearest pixel positions.
  function inside(x: number, y: number) {
    const r2 = x * x + y * y;
    switch (c.presetId) {
      case 'lmb-dot': return r2 <= 16;
      case 'dot': return r2 <= 4;
      case 'ring-outlined': case 'circle-open': return r2 <= 144 && r2 > 64;
      case 'diamond': return Math.abs(x) + Math.abs(y) <= 6;
    }
    const centered = (p: number, size: number) => Math.abs(p + ((span + size) % 2)) < size;
    const arm = (p: number) => {
      const distance = Math.abs(p + ((span + reach) % 2));
      return distance >= gap && distance < reach;
    };
    return (centered(x, thickness) && arm(y)) || (centered(y, thickness) && arm(x))
      || (c.presetId === 'custom' && c.dot && centered(x, c.dotSize) && centered(y, c.dotSize));
  }
  for (let y = border; y < n - border; y++) {
    for (let x = border; x < n - border; x++) {
      if (!inside(2 * x + 1 - n, 2 * y + 1 - n)) continue;
      for (let row = y - border; row <= y + border; row++) {
        const start = row * n + x - border;
        for (let i = start; i <= start + 2 * border; i++) mask[i] ||= 1;
      }
      mask[y * n + x] = 2;
    }
  }
  const width = n * c.scale;
  const rgba = new Uint8Array(width * width * 4);
  const pixel = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).concat(Math.round(255 * c.opacity));
  const palette = [[0, 0, 0, 0], pixel(c.outlineColor), pixel(c.color)];
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const value = mask[Math.floor(y / c.scale) * n + Math.floor(x / c.scale)];
      if (value) rgba.set(palette[value], (y * width + x) * 4);
    }
  }
  return { width, height: width, rgba };
}
