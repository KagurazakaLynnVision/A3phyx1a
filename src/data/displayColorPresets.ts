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

export type PresetBrand = 'm10s' | 'zowie' | 'standard';
export type PresetKind = 'pro' | 'mode';

export interface DisplayColorPreset {
  name: string;
  badge: string;
  brand: PresetBrand;
  kind: PresetKind;
  source: string;
  tags: string;
  note: string;
  params: DisplayColorParams;
}

export const DISPLAY_COLOR_PRESETS = {
  noname_m10s: {
    name: '无名 · FPS Pro+',
    badge: '选手实测',
    brand: 'm10s',
    kind: 'pro',
    source: 'B站置顶动态 1048231075476668425',
    tags: 'M10S · FPS Pro+ · 暗度平衡 6 · Gamma 2.0 · R83/G90/B100',
    note: 'M10S 暗度平衡 6/10 在此近似映射为黑平衡 10/20，其余亮度/对比度/RGB 均取自置顶公开参数。',
    params: {
      gamma: 2, blackBoost: 10, brightness: 57, contrast: 62, saturation: 30,
      sharpness: 100, redGain: 83, greenGain: 90, blueGain: 100,
    },
  },
  m10s_fps_pro_plus: {
    name: 'M10S · FPS Pro+',
    badge: '原厂档位模拟',
    brand: 'm10s',
    kind: 'mode',
    source: 'Sony INZONE M10S 官方模式风格参考（非原厂固件 LUT）',
    tags: '强化目标轮廓对比 · 暗部提亮 · 偏冷白高清晰',
    note: '模拟 M10S FPS Pro+ 的高对比提暗风格，适合烟雾边缘与室内阴影索敌。',
    params: {
      gamma: 2.05, blackBoost: 11, brightness: 62, contrast: 66, saturation: 46,
      sharpness: 85, redGain: 92, greenGain: 96, blueGain: 100,
    },
  },
  m10s_fps_pro: {
    name: 'M10S · FPS Pro',
    badge: '原厂档位模拟',
    brand: 'm10s',
    kind: 'mode',
    source: 'Sony INZONE M10S 官方 TN 观感模拟模式风格参考',
    tags: '模拟 TN 电竞屏曲线 · 明亮中灰 · 过渡友好',
    note: '参考 M10S 与 Fnatic 联合调校的 TN 观感档位，适合习惯传统电竞屏的玩家。',
    params: {
      gamma: 2.1, blackBoost: 8, brightness: 64, contrast: 56, saturation: 44,
      sharpness: 65, redGain: 95, greenGain: 97, blueGain: 100,
    },
  },
  m10s_game1: {
    name: 'M10S · 游戏 1 (Game 1)',
    badge: '原厂档位模拟',
    brand: 'm10s',
    kind: 'mode',
    source: 'Sony INZONE M10S 均衡游戏模式风格参考',
    tags: '自然色彩 · 轻度暗部补偿 · 兼顾观感',
    note: '相对克制的暗部提亮与对比度，日常与排位兼顾。',
    params: {
      gamma: 2.2, blackBoost: 5, brightness: 58, contrast: 54, saturation: 54,
      sharpness: 40, redGain: 98, greenGain: 99, blueGain: 100,
    },
  },
  qq_zowie: {
    name: 'Apex-QQ · 玩家 2',
    badge: '选手实测',
    brand: 'zowie',
    kind: 'pro',
    source: 'B站视频 BV1zvyTYMEFW (2024-10)',
    tags: 'XL2566K · Gamer 2 · 黑平衡 20 · Color Vibrance 11 + N卡 70%',
    note: '标准色温，Black eQualizer 20/20，锐利度 7/10。饱和度 68 综合参考 Color Vibrance 11/20 与 NVIDIA 数字振动 70%。',
    params: { ...neutral, blackBoost: 20, brightness: 65, contrast: 60, saturation: 68, sharpness: 70 },
  },
  zowie_fps1: {
    name: '卓威 · FPS 1',
    badge: '原厂档位模拟',
    brand: 'zowie',
    kind: 'mode',
    source: 'ZOWIE XL 系列 FPS 1 经典竞技模式风格参考',
    tags: '高黑平衡 15 · 强暗部提亮 · 偏冷高锐',
    note: '经典竞技高提暗取向，侧重近中距室内与角落人物辨识。',
    params: {
      ...neutral, gamma: 2.1, blackBoost: 15, brightness: 76, contrast: 56,
      saturation: 58, sharpness: 70, redGain: 96, greenGain: 98,
    },
  },
  zowie_fps2: {
    name: '卓威 · FPS 2（Apex 向）',
    badge: '原厂档位模拟',
    brand: 'zowie',
    kind: 'mode',
    source: 'ZOWIE XL 系列 FPS 2 野外/大逃杀模式风格参考',
    tags: '黑平衡 12 · 柔和对比 · 远距视野清晰',
    note: '适合 Apex 野外地形与远距离拉枪，避免高对比下高光过曝。',
    params: {
      ...neutral, blackBoost: 12, brightness: 70, contrast: 52,
      saturation: 62, sharpness: 60, redGain: 98, greenGain: 99,
    },
  },
  zowie_standard: {
    name: '卓威 · 标准 (Standard)',
    badge: '原厂档位模拟',
    brand: 'zowie',
    kind: 'mode',
    source: 'ZOWIE XL 系列标准模式风格参考',
    tags: '黑平衡 0 · 标准色温 · 低锐化',
    note: '接近原生 TN/IPS 标准显示，适合作为手动微调起点。',
    params: { ...neutral, brightness: 55, sharpness: 50 },
  },
  default: {
    name: '标准原色 (sRGB)',
    badge: '原色基准',
    brand: 'standard',
    kind: 'mode',
    source: '无偏移 sRGB 基准曲线',
    tags: 'Gamma 2.2 · 原生色彩 · 对比参照',
    note: '',
    params: neutral,
  },
} satisfies Record<string, DisplayColorPreset>;

export type PresetId = keyof typeof DISPLAY_COLOR_PRESETS;

export function resolvePresetId(raw: string): PresetId | null {
  if (raw === 'zowie_fps') return 'zowie_fps2';
  return raw in DISPLAY_COLOR_PRESETS ? (raw as PresetId) : null;
}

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
