export interface DisplayColorParams {
  gamma: number;
  blackBoost: number;
  brightness: number;
  contrast: number;
  saturation: number;
  sharpness: number;
  redGain: number;
  greenGain: number;
  blueGain: number;
}

const neutral: DisplayColorParams = {
  gamma: 2.2, blackBoost: 0, brightness: 50, contrast: 50, saturation: 50,
  sharpness: 0, redGain: 100, greenGain: 100, blueGain: 100,
};

export const DISPLAY_COLOR_PRESETS = {
  noname_m10s: {
    name: '无名 · M10S', badge: 'Sony INZONE M10S', source: 'B站置顶动态 1048231075476668425',
    tags: 'FPS Pro+ · 暗度平衡 6 · Gamma 2.0',
    note: 'M10S 暗度平衡 6/10 在此近似映射为黑平衡 10/20。',
    params: { gamma: 2, blackBoost: 10, brightness: 57, contrast: 62, saturation: 30,
      sharpness: 100, redGain: 83, greenGain: 90, blueGain: 100 },
  },
  qq_zowie: {
    name: 'Apex-QQ · 卓威', badge: 'ZOWIE XL2566K', source: 'B站视频 BV1zvyTYMEFW (2024-10)',
    tags: 'Gamer 2 · 黑平衡 20 · 数字振动 70%',
    note: '标准色温，Black eQualizer 20/20，锐利度 7/10。饱和度 68 综合参考 Color Vibrance 11/20 和 NVIDIA 数字振动 70%。',
    params: { ...neutral, blackBoost: 20, brightness: 65, contrast: 60, saturation: 68, sharpness: 70 },
  },
  zowie_fps: {
    name: '卓威通用 FPS', badge: 'ZOWIE XL 参考', source: '社区常见竞技基准（非特定选手）',
    tags: '黑平衡 12 · 适度提亮暗部', note: '',
    params: { ...neutral, blackBoost: 12, brightness: 70, contrast: 52, saturation: 60,
      sharpness: 60, redGain: 98, greenGain: 99 },
  },
  default: {
    name: '标准原色 (sRGB)', badge: 'sRGB', source: '标准参考', tags: 'Gamma 2.2 · 原色对照',
    note: '', params: neutral,
  },
};
export type PresetId = keyof typeof DISPLAY_COLOR_PRESETS;

// Match display_filter.rs, including rounding and monotonicity.
export function channelTable(p: DisplayColorParams, gain: number) {
  let previous = 0;
  return Array.from({ length: 256 }, (_, i) => {
    if (!i) return 0;
    const x = i / 255;
    const lifted = x ** (p.gamma / 2.2) + 0.007 * p.blackBoost * (1 - x) ** 3 * Math.sqrt(x);
    const y = ((lifted - 0.5) * (1 + (p.contrast - 50) * 0.005) + 0.5)
      * (1 + (p.brightness - 50) * 0.004) * gain / 100;
    previous = Math.max(previous, Math.round(Math.min(1, y) * 65535));
    return previous / 65535;
  }).join(' ');
}
