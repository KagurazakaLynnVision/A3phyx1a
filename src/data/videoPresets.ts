import nonamePreset from '../../presets/noname.json' with { type: 'json' };

export interface VideoConfigMap {
  [key: string]: string;
}

export type VideoPresetId = 'noname' | 'ultra_low_clay' | 'ultra_low_skin' | 'no_shadows';

export interface VideoPreset {
  id: VideoPresetId;
  name: string;
  subtitle: string;
  tag: string;
  authorNote?: string;
  description: string;
  highlights: string[];
  config: VideoConfigMap;
}

export interface VideoConfigFieldSchema {
  key: string;
  label: string;
  group: '纹理与模型' | '光影与雾效' | '粒子与物理' | '显示与同步' | '高级与基础';
  description: string;
  options?: { value: string; label: string }[];
  type: 'select' | 'switch' | 'text';
}

export interface HardwareInfo {
  cpu: string | null;
  gpu: string | null;
  vramGb: number | null;
  ramGb: number | null;
  monitorWidth: number | null;
  monitorHeight: number | null;
  refreshRate: number | null;
  maxRefreshRate?: number | null;
  isNvidia: boolean;
  isLaptop: boolean;
}

export interface NormalizedHardwareInfo {
  cpu: string | null;
  gpu: string | null;
  vramGb: number | null;
  ramGb: number | null;
  monitorWidth: number | null;
  monitorHeight: number | null;
  refreshRate: number | null;
  maxRefreshRate: number | null;
  isNvidia: boolean;
  isLaptop: boolean;
}

export const NONAME_BASE_CONFIG: VideoConfigMap = { ...(nonamePreset.videoconfig as VideoConfigMap) };

export const VIDEO_PRESETS: VideoPreset[] = [
  {
    id: 'noname',
    name: '无名同款',
    subtitle: 'iHateTheWorld 原版 42 项配置',
    tag: '主播同款',
    authorNote: '源自 B 站 iHateTheWorld (UID: 2059735707)',
    description: '1920×1440，4:3 拉伸。低纹理预算，关闭阴影和体积雾。',
    highlights: ['串流预算 160000 (很低)', '材质精度 0 (皮肤清晰)', '光影/阴影/雾效全关'],
    config: { ...NONAME_BASE_CONFIG },
  },
  {
    id: 'ultra_low_clay',
    name: '极低 · 橡皮泥',
    subtitle: '看不清皮肤 · 极限帧数',
    tag: '极限帧数',
    description: '关闭纹理串流，缩短渲染距离。适合核显或老显卡。',
    highlights: ['串流预算 0 (橡皮泥)', '纹理质量 2 (低)', '渲染距离 0.75'],
    config: {
      ...NONAME_BASE_CONFIG,
      'setting.stream_memory': '0',
      'setting.mat_picmip': '2',
      'setting.r_lod_switch_scale': '0.600000',
      'setting.fadeDistScale': '0.750000',
      'setting.cl_particle_fallback_base': '3',
      'setting.cl_particle_fallback_multiplier': '2',
      'setting.mat_forceaniso': '1',
      'setting.mat_mip_linear': '0',
      'setting.shadow_enable': '0',
      'setting.shadow_depth_dimen_min': '0',
      'setting.shadow_depth_upres_factor_max': '0',
      'setting.shadow_maxdynamic': '0',
      'setting.ssao_enabled': '0',
      'setting.ssao_downsample': '3',
      'setting.volumetric_lighting': '0',
      'setting.volumetric_fog': '0',
      'setting.csm_enabled': '0',
      'setting.csm_coverage': '0',
      'setting.csm_cascade_res': '0',
      'setting.new_shadow_settings': '0',
      'setting.r_decals': '0',
      'setting.cl_gib_allow': '0',
      'setting.cl_ragdoll_maxcount': '0',
      'setting.cl_ragdoll_self_collision': '0',
      'setting.mat_antialias_mode': '0',
    },
  },
  {
    id: 'ultra_low_skin',
    name: '极低 · 清晰皮肤',
    subtitle: '看得清皮肤 · 竞技主力',
    tag: '最推荐',
    description: '保留高质量贴图，降低纹理预算，关闭光影。',
    highlights: ['串流预算 160000 (很低)', '纹理质量 0 (皮肤清晰)', '粒子效果低 (3 / 2)'],
    config: {
      ...NONAME_BASE_CONFIG,
      'setting.stream_memory': '160000',
      'setting.mat_picmip': '0',
      'setting.r_lod_switch_scale': '0.600000',
      'setting.fadeDistScale': '1.000000',
      'setting.cl_particle_fallback_base': '3',
      'setting.cl_particle_fallback_multiplier': '2',
      'setting.mat_forceaniso': '1',
      'setting.mat_mip_linear': '0',
      'setting.shadow_enable': '0',
      'setting.shadow_depth_dimen_min': '0',
      'setting.shadow_depth_upres_factor_max': '0',
      'setting.shadow_maxdynamic': '0',
      'setting.ssao_enabled': '0',
      'setting.ssao_downsample': '3',
      'setting.volumetric_lighting': '0',
      'setting.volumetric_fog': '0',
      'setting.csm_enabled': '0',
      'setting.csm_coverage': '0',
      'setting.csm_cascade_res': '0',
      'setting.new_shadow_settings': '0',
      'setting.r_decals': '0',
      'setting.cl_gib_allow': '0',
      'setting.cl_ragdoll_maxcount': '0',
      'setting.cl_ragdoll_self_collision': '0',
      'setting.mat_antialias_mode': '0',
    },
  },
  {
    id: 'no_shadows',
    name: '无光影',
    subtitle: '清爽高可读 · 适中模型细节',
    tag: '清晰通透',
    description: '关闭阴影和体积雾，保留中等模型细节和三线性过滤。',
    highlights: ['模型细节 0.8 (中)', '三线性过滤 1 (开)', '全阴影与体积光雾关'],
    config: {
      ...NONAME_BASE_CONFIG,
      'setting.stream_memory': '160000',
      'setting.mat_picmip': '0',
      'setting.r_lod_switch_scale': '0.800000',
      'setting.fadeDistScale': '1.000000',
      'setting.cl_particle_fallback_base': '0',
      'setting.cl_particle_fallback_multiplier': '1',
      'setting.mat_forceaniso': '1',
      'setting.mat_mip_linear': '1',
      'setting.shadow_enable': '0',
      'setting.shadow_depth_dimen_min': '0',
      'setting.shadow_depth_upres_factor_max': '0',
      'setting.shadow_maxdynamic': '0',
      'setting.ssao_enabled': '0',
      'setting.ssao_downsample': '3',
      'setting.volumetric_lighting': '0',
      'setting.volumetric_fog': '0',
      'setting.csm_enabled': '0',
      'setting.csm_coverage': '0',
      'setting.csm_cascade_res': '0',
      'setting.new_shadow_settings': '0',
      'setting.r_decals': '0',
      'setting.cl_gib_allow': '0',
      'setting.cl_ragdoll_maxcount': '0',
      'setting.cl_ragdoll_self_collision': '0',
      'setting.mat_antialias_mode': '0',
    },
  },
];

export const VIDEO_CONFIG_SCHEMA: VideoConfigFieldSchema[] = [
  {
    key: 'setting.stream_memory',
    label: '纹理串流预算',
    group: '纹理与模型',
    type: 'select',
    description: '分配给贴图的显存预算。选「无」时，皮肤和场景贴图会变模糊。',
    options: [
      { value: '0', label: '无' },
      { value: '160000', label: '很低' },
    ],
  },
  {
    key: 'setting.mat_picmip',
    label: '纹理质量',
    group: '纹理与模型',
    type: 'select',
    description: '越高越清晰。配置文件中的数值越小，画质越高。',
    options: [
      { value: '2', label: '低' },
      { value: '1', label: '标准' },
      { value: '0', label: '高' },
    ],
  },
  {
    key: 'setting.r_lod_switch_scale',
    label: '模型细节',
    group: '纹理与模型',
    type: 'select',
    description: '档位越高，人物和建筑在更远处仍会保留细节。',
    options: [
      { value: '0.600000', label: '低' },
      { value: '0.800000', label: '中' },
      { value: '1.000000', label: '高' },
    ],
  },
  {
    key: 'setting.fadeDistScale',
    label: '渲染距离',
    group: '纹理与模型',
    type: 'select',
    description: '降低后，远处物体会更早淡出。',
    options: [
      { value: '0.750000', label: '降低' },
      { value: '1.000000', label: '默认' },
    ],
  },
  {
    key: 'setting.mat_forceaniso',
    label: '各向异性过滤',
    group: '纹理与模型',
    type: 'select',
    description: '倍率越高，斜视地面或墙面时纹理越清晰。',
    options: [
      { value: '0', label: '关闭' },
      { value: '1', label: '双线性或三线性' },
      { value: '2', label: '2×' },
      { value: '4', label: '4×' },
      { value: '8', label: '8×' },
      { value: '16', label: '16×' },
    ],
  },
  {
    key: 'setting.mat_mip_linear',
    label: '贴图过滤',
    group: '纹理与模型',
    type: 'select',
    description: '三线性过滤能减轻远近纹理切换时的分界。',
    options: [
      { value: '0', label: '双线性' },
      { value: '1', label: '三线性' },
    ],
  },
  {
    key: 'setting.map_detail_level',
    label: '地图细节',
    group: '纹理与模型',
    type: 'select',
    description: '控制地图中静态物体的细节。',
    options: [
      { value: '0', label: '低' },
      { value: '1', label: '中' },
      { value: '2', label: '高' },
    ],
  },
  {
    key: 'setting.shadow_enable',
    label: '阴影',
    group: '光影与雾效',
    type: 'switch',
    description: '控制场景阴影的总开关。',
    options: [
      { value: '0', label: '关' },
      { value: '1', label: '开' },
    ],
  },
  {
    key: 'setting.csm_enabled',
    label: '太阳阴影',
    group: '光影与雾效',
    type: 'switch',
    description: '控制室外阳光投下的级联阴影。',
    options: [
      { value: '0', label: '关' },
      { value: '1', label: '开' },
    ],
  },
  {
    key: 'setting.csm_coverage',
    label: '太阳阴影范围',
    group: '光影与雾效',
    type: 'select',
    description: '范围越大，远处也能看到太阳阴影。',
    options: [
      { value: '0', label: '关闭' },
      { value: '1.0', label: '低' },
      { value: '2.0', label: '高' },
    ],
  },
  {
    key: 'setting.shadow_maxdynamic',
    label: '动态光源阴影',
    group: '光影与雾效',
    type: 'switch',
    description: '控制局部光源产生的动态阴影。',
    options: [
      { value: '0', label: '关' },
      { value: '4', label: '开' },
    ],
  },
  {
    key: 'setting.ssao_enabled',
    label: '环境光遮蔽',
    group: '光影与雾效',
    type: 'switch',
    description: '开启后，墙角和物体相接处会更暗。',
    options: [
      { value: '0', label: '关' },
      { value: '1', label: '开' },
    ],
  },
  {
    key: 'setting.ssao_downsample',
    label: '遮蔽质量',
    group: '光影与雾效',
    type: 'select',
    description: '控制环境光遮蔽的精细程度。',
    options: [
      { value: '3', label: '关闭' },
      { value: '2', label: '低' },
      { value: '1', label: '中' },
      { value: '0', label: '高' },
    ],
  },
  {
    key: 'setting.volumetric_lighting',
    label: '体积光',
    group: '光影与雾效',
    type: 'switch',
    description: '控制穿过场景的可见光束。',
    options: [
      { value: '0', label: '关' },
      { value: '1', label: '开' },
    ],
  },
  {
    key: 'setting.volumetric_fog',
    label: '体积雾',
    group: '光影与雾效',
    type: 'switch',
    description: '关闭后，远处的雾效会减少。',
    options: [
      { value: '0', label: '关' },
      { value: '1', label: '开' },
    ],
  },
  {
    key: 'setting.cl_particle_fallback_base',
    label: '粒子数量',
    group: '粒子与物理',
    type: 'select',
    description: '降低爆炸等特效的粒子数量，减少遮挡。',
    options: [
      { value: '3', label: '低' },
      { value: '0', label: '中高' },
    ],
  },
  {
    key: 'setting.cl_particle_fallback_multiplier',
    label: '特效细节',
    group: '粒子与物理',
    type: 'select',
    description: '控制粒子特效的复杂程度。',
    options: [
      { value: '0', label: '无名预设' },
      { value: '2', label: '低' },
      { value: '1.75', label: '中' },
      { value: '1', label: '高' },
    ],
  },
  {
    key: 'setting.particle_cpu_level',
    label: '粒子计算质量',
    group: '粒子与物理',
    type: 'select',
    description: '降低后可减少处理粒子效果的 CPU 开销。',
    options: [
      { value: '0', label: '低' },
      { value: '1.0', label: '中' },
      { value: '2.0', label: '高' },
    ],
  },
  {
    key: 'setting.r_decals',
    label: '弹孔与撞击痕迹',
    group: '粒子与物理',
    type: 'switch',
    description: '控制表面是否保留弹孔和撞击痕迹。',
    options: [
      { value: '0', label: '关' },
      { value: '256', label: '开' },
    ],
  },
  {
    key: 'setting.cl_ragdoll_maxcount',
    label: '布娃娃物理',
    group: '粒子与物理',
    type: 'select',
    description: '控制同时模拟物理效果的角色数量。',
    options: [
      { value: '0', label: '关闭' },
      { value: '4', label: '中' },
      { value: '8', label: '高' },
    ],
  },
  {
    key: 'setting.fullscreen',
    label: '显示模式',
    group: '显示与同步',
    type: 'select',
    description: '切换全屏与窗口显示。',
    options: [
      { value: '1', label: '全屏' },
      { value: '0', label: '窗口' },
    ],
  },
  {
    key: 'setting.nowindowborder',
    label: '无边框',
    group: '显示与同步',
    type: 'switch',
    description: '隐藏游戏窗口的系统边框。',
    options: [
      { value: '0', label: '关' },
      { value: '1', label: '开' },
    ],
  },
  {
    key: 'setting.mat_vsync_mode',
    label: '垂直同步',
    group: '显示与同步',
    type: 'select',
    description: '同步屏幕刷新与画面输出，减少撕裂，可能增加输入延迟。',
    options: [
      { value: '0', label: '关闭' },
      { value: '1', label: '双缓冲' },
      { value: '2', label: '三重缓冲' },
      { value: '3', label: '自适应' },
    ],
  },
  {
    key: 'setting.mat_antialias_mode',
    label: 'TSAA 抗锯齿',
    group: '显示与同步',
    type: 'switch',
    description: '平滑画面边缘，可能让细节稍显模糊。',
    options: [
      { value: '0', label: '关' },
      { value: '12', label: '开' },
    ],
  },
  {
    key: 'setting.dvs_enable',
    label: '自适应分辨率',
    group: '显示与同步',
    type: 'switch',
    description: '为维持目标帧率，游戏可动态降低渲染分辨率。',
    options: [
      { value: '0', label: '关' },
      { value: '1', label: '开' },
    ],
  },
  {
    key: 'setting.defaultres',
    label: '分辨率宽度',
    group: '显示与同步',
    type: 'text',
    description: '单位为像素。使用拉伸分辨率前请确认显卡支持该模式。',
  },
  {
    key: 'setting.defaultresheight',
    label: '分辨率高度',
    group: '显示与同步',
    type: 'text',
    description: '单位为像素，例如 1080 或 1440。',
  },
  {
    key: 'setting.gamma',
    label: '游戏亮度',
    group: '高级与基础',
    type: 'text',
    description: '调整游戏画面的明暗。',
  },
  {
    key: 'setting.sound_volume',
    label: '主音量',
    group: '高级与基础',
    type: 'text',
    description: '调整游戏的整体音量。',
  },
];

const UNKNOWN_HARDWARE_LABEL_RE = /^(unknown(\s+(cpu|gpu|device|display|monitor))?|n\/?a|none|null|undefined|未知)$/i;

function sanitizeHardwareLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || UNKNOWN_HARDWARE_LABEL_RE.test(trimmed)) return null;
  return trimmed;
}

function sanitizePositiveMetric(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

export function normalizeHardwareInfo(hw?: Partial<HardwareInfo> | null): NormalizedHardwareInfo {
  const monitorWidth = sanitizePositiveMetric(hw?.monitorWidth);
  const monitorHeight = sanitizePositiveMetric(hw?.monitorHeight);
  const refreshRate = sanitizePositiveMetric(hw?.refreshRate);
  const maxRefreshRate = sanitizePositiveMetric(hw?.maxRefreshRate);
  return {
    cpu: sanitizeHardwareLabel(hw?.cpu),
    gpu: sanitizeHardwareLabel(hw?.gpu),
    vramGb: sanitizePositiveMetric(hw?.vramGb),
    ramGb: sanitizePositiveMetric(hw?.ramGb),
    monitorWidth,
    monitorHeight,
    refreshRate,
    maxRefreshRate,
    isNvidia: Boolean(hw?.isNvidia),
    isLaptop: Boolean(hw?.isLaptop),
  };
}

export function formatCpuDisplay(hw?: Partial<HardwareInfo> | null): string {
  const { cpu } = normalizeHardwareInfo(hw);
  return cpu ? cpu.split(' (')[0] : '未知';
}

export function formatGpuDisplay(hw?: Partial<HardwareInfo> | null): string {
  const { gpu, vramGb } = normalizeHardwareInfo(hw);
  const shortGpu = gpu ? gpu.replace(/^NVIDIA GeForce\s+/i, '') : null;
  if (shortGpu && vramGb !== null) return `${shortGpu} · ${vramGb}G`;
  if (shortGpu) return `${shortGpu} · 显存未知`;
  if (vramGb !== null) return `显卡未知 · ${vramGb}G`;
  return '未知';
}

export function formatDisplaySpec(hw?: Partial<HardwareInfo> | null): string {
  const { monitorWidth, monitorHeight, refreshRate } = normalizeHardwareInfo(hw);
  const hasSize = monitorWidth !== null && monitorHeight !== null;
  if (hasSize && refreshRate !== null) return `${monitorWidth}×${monitorHeight} @ ${refreshRate}Hz`;
  if (hasSize) return `${monitorWidth}×${monitorHeight} · 刷新率未知`;
  if (refreshRate !== null) return `尺寸未知 @ ${refreshRate}Hz`;
  return '未知';
}

export function formatRamDisplay(hw?: Partial<HardwareInfo> | null): string {
  const { ramGb } = normalizeHardwareInfo(hw);
  return ramGb !== null ? `${ramGb} GB` : '未知';
}

export function recommendVideoPreset(hw: HardwareInfo): {
  presetId: VideoPresetId;
  reason: string;
} {
  const norm = normalizeHardwareInfo(hw);
  if (!norm.isNvidia && norm.vramGb !== null && norm.vramGb <= 4) {
    return {
      presetId: 'ultra_low_clay',
      reason: `检测到显存约 ${norm.vramGb}GB，建议优先使用「极低 · 橡皮泥」压榨帧数与稳定性。`,
    };
  }
  if (norm.vramGb !== null && norm.vramGb <= 4) {
    return {
      presetId: 'ultra_low_clay',
      reason: `检测到显卡显存较低（${norm.vramGb}GB），推荐使用「极低 · 橡皮泥」防止显存溢出卡顿。`,
    };
  }
  if (
    norm.monitorWidth !== null &&
    norm.monitorHeight !== null &&
    norm.refreshRate !== null &&
    norm.monitorWidth >= 2560 &&
    norm.refreshRate >= 165
  ) {
    return {
      presetId: 'noname',
      reason: `检测到 ${norm.monitorWidth}×${norm.monitorHeight} @ ${norm.refreshRate}Hz 高刷屏，推荐「无名同款」4:3 拉伸或「极低 · 清晰皮肤」。`,
    };
  }
  if (norm.vramGb !== null && norm.refreshRate !== null && norm.vramGb >= 10 && norm.refreshRate >= 144) {
    const gpuPart = norm.gpu ? `${norm.gpu} · ${norm.vramGb}GB` : `显存 ${norm.vramGb}GB`;
    return {
      presetId: 'no_shadows',
      reason: `检测到充裕性能（${gpuPart}），可优先用「无光影」兼顾远点清晰与高帧。`,
    };
  }
  const parts: string[] = [];
  if (norm.gpu || norm.vramGb !== null) {
    parts.push(
      norm.gpu && norm.vramGb !== null
        ? `${norm.gpu}（${norm.vramGb}GB）`
        : norm.gpu ?? `显存 ${norm.vramGb}GB`,
    );
  }
  const displaySpec = formatDisplaySpec(norm);
  if (displaySpec !== '未知') {
    parts.push(displaySpec);
  }
  if (parts.length === 0) {
    return {
      presetId: 'ultra_low_skin',
      reason: '未读取到完整显卡或显示器信息，默认推荐「极低 · 清晰皮肤」以兼顾帧率与画面可读性。',
    };
  }
  return {
    presetId: 'ultra_low_skin',
    reason: `检测到 ${parts.join(' 与 ')}，最推荐「极低 · 清晰皮肤」。`,
  };
}

export function serializeVideoConfig(config: VideoConfigMap): string {
  const keys = Object.keys(config);
  const lines = keys.map((k) => `\t"${k}"\t\t"${config[k]}"`);
  return `"VideoConfig"\r\n{\r\n${lines.join('\r\n')}\r\n}\r\n`;
}
