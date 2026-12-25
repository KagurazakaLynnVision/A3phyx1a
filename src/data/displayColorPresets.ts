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
  /** Optional endpoint-preserving split-tone fields (0 / undefined = exact legacy curve). */
  shadowIndigo?: number;
  shadowToe?: number;
  midRed?: number;
  midGreen?: number;
  midBlue?: number;
}

const neutral: DisplayColorParams = {
  gamma: 2.2, blackBoost: 0, brightness: 50, contrast: 50, saturation: 50,
  sharpness: 0, redGain: 100, greenGain: 100, blueGain: 100,
};

export type PresetBrand = 'm10s' | 'zowie' | 'scene' | 'standard';
export type PresetKind = 'pro' | 'mode' | 'scene';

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
  old_broken_moon: {
    name: '老版本残月 · S15 日光还原',
    badge: '6组实测拟合',
    brand: 'scene',
    kind: 'scene',
    source: 'Apex Wiki 官方 S21 ↔ S15 同点位 6 组实拍图拟合（qRMSE 0.128 → 0.020）+ gpt-6.3-astra 联合标定',
    tags: '暖中性日光 · 提亮暗岩 · 降青紫 · 数字振动 31 · 纯黑白端点保护',
    note: '基于官方 6 组 S21 新残月→S15 旧残月配对图（Breaker Wharf / Cliffside / Solar Pods / Spaceport 等）实测：真正变化是暗青冷岩→暖中性明亮日光（均值 R 0.303→0.434、G 0.356→0.438、B 0.401→0.424，饱和度 0.299→0.187）。1D LUT + NVAPI 数字振动 31 可高精度还原整体影调与暖岩色温并保持纯黑白端点；若要进一步获得「局部阴影/高光分离、Clarity、HDR Toning」，请关闭桌面滤镜并改用下方「Alt+F3 游戏滤镜」（注意二者勿叠开；局部紫树换绿属语义遮罩范畴，零注入均无法实现）。',
    params: {
      gamma: 2.1, blackBoost: 0, brightness: 86, contrast: 100, saturation: 31,
      sharpness: 10, redGain: 100, greenGain: 100, blueGain: 100,
      shadowIndigo: 0, shadowToe: 0, midRed: 0.066, midGreen: -0.001, midBlue: -0.068,
    },
  },
  broken_moon_cold_haze: {
    name: '残月 · 冷雾蓝灰风格',
    badge: 'Astra 风格档',
    brand: 'scene',
    kind: 'scene',
    source: 'gpt-6.3-astra 分区冷色调 LUT（高光保持纯白，避免旧版全局压青）',
    tags: '靛蓝暗部 · 钢蓝中间调空气感 · 高光中性 · 数字振动 41',
    note: '偏爱阴冷钢蓝空气感的独立风格档。使用端点严格保护的 1D 分区 LUT：暗部偏靛紫、中间调呈冷钢蓝，高光与白色准星收敛回纯白，避免旧版整屏泛青发灰。',
    params: {
      gamma: 2.12, blackBoost: 2, brightness: 54, contrast: 53, saturation: 41,
      sharpness: 12, redGain: 100, greenGain: 100, blueGain: 100,
      shadowIndigo: 65, shadowToe: 22, midRed: -0.0435, midGreen: 0, midBlue: 0.0493,
    },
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

// Match display_filter.rs bit-for-bit, including rounding and strict monotonicity for split-tone presets.
export function channelTable(p: DisplayColorParams, gain: number, ch: 0 | 1 | 2 = 0) {
  const sIndigo = Math.max(0, Math.min(100, Number.isFinite(p.shadowIndigo) ? p.shadowIndigo! : 0));
  const sToe = Math.max(0, Math.min(100, Number.isFinite(p.shadowToe) ? p.shadowToe! : 0));
  const mids = [
    Math.max(-0.15, Math.min(0.15, Number.isFinite(p.midRed) ? p.midRed! : 0)),
    Math.max(-0.15, Math.min(0.15, Number.isFinite(p.midGreen) ? p.midGreen! : 0)),
    Math.max(-0.15, Math.min(0.15, Number.isFinite(p.midBlue) ? p.midBlue! : 0)),
  ];
  const advanced = sIndigo !== 0 || sToe !== 0 || mids[0] !== 0 || mids[1] !== 0 || mids[2] !== 0;

  if (!advanced) {
    let previous = 0;
    return Array.from({ length: 256 }, (_, i) => {
      if (!i) return 0;
      const x = i / 255;
      const lifted = x ** (p.gamma / 2.2) + 0.007 * p.blackBoost * (1 - x) ** 3 * Math.sqrt(x);
      const y = ((lifted - 0.5) * (1 + (p.contrast - 50) * 0.005) + 0.5)
        * (1 + (p.brightness - 50) * 0.004) * gain / 100;
      previous = Math.max(previous, Math.round(Math.min(1, Math.max(0, y)) * 65535));
      return previous / 65535;
    }).join(' ');
  }

  const exponent = Math.max(1.5, Math.min(2.8, p.gamma)) / 2.2;
  const boost = Math.max(0, Math.min(20, p.blackBoost));
  const brightness = Math.max(0, Math.min(100, p.brightness));
  const contrast = Math.max(0, Math.min(100, p.contrast));
  const indigoWeights = [-0.020, -0.060, 0.080];
  const gNorm = Math.max(0.45, Math.min(1.15, gain / 100));
  let previous = 0;
  return Array.from({ length: 256 }, (_, i) => {
    let val: number;
    if (i === 0) {
      val = 0;
    } else if (i === 255) {
      val = 65535;
    } else {
      const x = i / 255;
      const u = x ** exponent;
      const bell = 4 * u * (1 - u);
      const sCurve = bell * (u - 0.5);
      const toe = (256 / 27) * u * (1 - u) ** 3;
      const mid = bell * bell;
      const shadow = (3125 / 256) * u * (1 - u) ** 4;
      const z = Math.max(0, Math.min(1, (u - 0.72) / 0.25));
      const protect = 1 - z * z * (3 - 2 * z);
      const base = u
        + (brightness - 50) * 0.003 * bell
        + (contrast - 50) * 0.005 * sCurve
        + boost * 0.0015 * toe
        + sToe * 0.0006 * toe;
      const y = base + protect * (
        mids[ch] * mid
        + indigoWeights[ch] * (sIndigo / 100) * shadow
        + (gNorm - 1) * u * bell
      );
      const raw = Math.round(Math.min(1, Math.max(0, y)) * 65535);
      val = Math.min(65535 - (255 - i), Math.max(previous + 1, raw));
    }
    previous = val;
    return val / 65535;
  }).join(' ');
}

export interface FreestyleRecipe {
  name: string;
  temperature: number;
  tintColor: number;
  tintIntensity: number;
  vibrance: number;
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  gamma: number;
  summary: string;
}

/**
 * Generates an estimated NVIDIA Freestyle (Alt+F3) manual recipe.
 * Uses the 7-frame pixel-calibrated recipe only when Old Broken Moon sliders are untouched;
 * otherwise maps deterministically from the current slider values.
 */
export function buildFreestyleRecipe(presetId: PresetId, p: DisplayColorParams): FreestyleRecipe {
  const name = DISPLAY_COLOR_PRESETS[presetId]?.name ?? presetId;
  if (presetId === 'old_broken_moon') {
    return {
      name,
      temperature: 18,
      tintColor: 10,
      tintIntensity: 3,
      vibrance: -24,
      exposure: 8,
      contrast: 12,
      highlights: -24,
      shadows: 32,
      gamma: 10,
      summary: '① 亮度/对比度：曝光 +8% · 对比度 +12% · 高光 -24% · 阴影 +32% · Gamma +10% ｜ ② 颜色：色调颜色 10% · 色调强度 3% · 色温 +18 · 自然饱和度 -24 ｜ ③ 详细信息：锐化 10% · 清晰度 +8% · HDR 色调 +18% · 泛光 0%',
    };
  }
  if (presetId === 'broken_moon_cold_haze') {
    return {
      name,
      temperature: -12,
      tintColor: 72,
      tintIntensity: 8,
      vibrance: -10,
      exposure: 2,
      contrast: 3,
      highlights: -8,
      shadows: 12,
      gamma: 3,
      summary: '① 亮度/对比度：曝光 +2% · 对比度 +3% · 高光 -8% · 阴影 +12% · Gamma +3% ｜ ② 颜色：色调颜色 72% · 色调强度 8% · 色温 -12 · 自然饱和度 -10（若白色准星发蓝紫，请把色调强度降至 5%）',
    };
  }
  const warmth = Math.round(((p.redGain - p.blueGain) / 50) * 35);
  const tintIntensity = Math.min(40, Math.round(Math.abs(p.blueGain - p.redGain) * 0.8));
  const tintColor = p.blueGain >= p.redGain ? 205 : 35;
  const vibrance = Math.round((p.saturation - 50) * 1.4);
  const exposure = Math.round((p.brightness - 50) * 0.6);
  const contrast = Math.round((p.contrast - 50) * 1.2);
  const shadows = Math.round(p.blackBoost * 2.4);
  const highlights = contrast > 0 ? Math.round(-contrast * 0.3) : Math.round(contrast * 0.5);
  const gamma = Math.round((2.2 - p.gamma) * 30);
  return {
    name,
    temperature: warmth,
    tintColor,
    tintIntensity,
    vibrance,
    exposure,
    contrast,
    highlights,
    shadows,
    gamma,
    summary: `颜色：色温 ${warmth} · 色调颜色 ${tintColor}° · 色调强度 ${tintIntensity}% · 鲜明度 ${vibrance} ｜ 亮度/对比度：曝光 ${exposure} · 对比度 ${contrast}% · 高光 ${highlights}% · 阴影 ${shadows}% · Gamma ${gamma}`,
  };
}
