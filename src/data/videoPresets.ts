import nonamePreset from '../../presets/noname.json';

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
  type: 'select' | 'text';
}

export interface HardwareInfo {
  cpu: string;
  gpu: string;
  vramGb: number;
  ramGb: number;
  monitorWidth: number;
  monitorHeight: number;
  refreshRate: number;
  maxRefreshRate?: number;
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
    description: '1920×1440 4:3 拉伸竞技配置，纹理串流预算「很低」(160000)，全阴影与体积光雾关闭，模型细节 0.6。',
    highlights: ['串流预算 160000 (很低)', '材质精度 0 (皮肤清晰)', '光影/阴影/雾效全关'],
    config: { ...NONAME_BASE_CONFIG },
  },
  {
    id: 'ultra_low_clay',
    name: '极低 · 橡皮泥',
    subtitle: '看不清皮肤 · 极限帧数',
    tag: '极限帧数',
    description: '纹理串流预算设为「无」(0 · 橡皮泥) 且纹理质量低 (2)，渲染距离 0.75，适合核显或老显卡压榨最高帧率。',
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
    description: '在保持全特效/光影关闭的前提下，将串流预算设为「很低」(160000) 并保持纹理质量高 (0)，兼顾帧数与皮肤辨识度。',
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
    description: '全部阴影、环境光遮蔽、体积光雾关闭，模型细节提升至中 (0.8) 且开启三线性过滤，远点人物更利落清晰。',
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
    description: '控制显存用于加载贴图的预算。本项目按竞技最佳实践最高设为「很低」(160000)，设为 0 即橡皮泥画质。',
    options: [
      { value: '0', label: '0 · 无（橡皮泥 / 最低）' },
      { value: '160000', label: '160000 · 很低（推荐上限 / 看得清皮肤）' },
    ],
  },
  {
    key: 'setting.mat_picmip',
    label: '纹理质量 (mat_picmip)',
    group: '纹理与模型',
    type: 'select',
    description: '数值越小贴图越清晰：低=2，标准=1，高=0。想看清皮肤请选 0。',
    options: [
      { value: '0', label: '0 · 高（清晰皮肤）' },
      { value: '1', label: '1 · 标准' },
      { value: '2', label: '2 · 低（糊贴图）' },
    ],
  },
  {
    key: 'setting.r_lod_switch_scale',
    label: '模型细节 / 渲染比例',
    group: '纹理与模型',
    type: 'select',
    description: '控制人物与建筑模型切换低模的距离：低=0.6，中=0.8，高=1.0。',
    options: [
      { value: '0.600000', label: '0.600000 · 低（高帧数）' },
      { value: '0.800000', label: '0.800000 · 中（远点清晰）' },
      { value: '1.000000', label: '1.000000 · 高' },
    ],
  },
  {
    key: 'setting.fadeDistScale',
    label: '渲染距离系数',
    group: '纹理与模型',
    type: 'select',
    description: '保持默认 1.0 即可；配置很低可尝试 0.75。',
    options: [
      { value: '0.750000', label: '0.750000 · 降低（老机提帧）' },
      { value: '1.000000', label: '1.000000 · 默认' },
    ],
  },
  {
    key: 'setting.mat_forceaniso',
    label: '纹理贴图过滤 (各向异性)',
    group: '纹理与模型',
    type: 'select',
    description: '关闭或 1 为双/三线性过滤，2/4/8/16 为各向异性过滤。',
    options: [
      { value: '0', label: '0 · 关（无名同款）' },
      { value: '1', label: '1 · 双/三线性' },
      { value: '2', label: '2 · 2x' },
      { value: '4', label: '4 · 4x' },
      { value: '8', label: '8 · 8x' },
      { value: '16', label: '16 · 16x' },
    ],
  },
  {
    key: 'setting.mat_mip_linear',
    label: '三线性贴图过滤',
    group: '纹理与模型',
    type: 'select',
    description: '0 为双线性，1 为三线性及以上。',
    options: [
      { value: '0', label: '0 · 关 / 双线性' },
      { value: '1', label: '1 · 开 / 三线性' },
    ],
  },
  {
    key: 'setting.map_detail_level',
    label: '地图细节等级',
    group: '纹理与模型',
    type: 'select',
    description: '控制地图静态细节丰富度。',
    options: [
      { value: '0', label: '0 · 低' },
      { value: '1', label: '1 · 中（无名同款）' },
      { value: '2', label: '2 · 高' },
    ],
  },
  {
    key: 'setting.shadow_enable',
    label: '总阴影开关',
    group: '光影与雾效',
    type: 'select',
    description: '禁用为 0，启用为 1。竞技玩家建议关闭以提升暗部可视度。',
    options: [
      { value: '0', label: '0 · 禁用' },
      { value: '1', label: '1 · 启用' },
    ],
  },
  {
    key: 'setting.csm_enabled',
    label: '级联阴影贴图 (太阳阴影)',
    group: '光影与雾效',
    type: 'select',
    description: '室外太阳方向阴影，关闭可大幅减少干扰并提帧。',
    options: [
      { value: '0', label: '0 · 禁用' },
      { value: '1', label: '1 · 启用' },
    ],
  },
  {
    key: 'setting.csm_coverage',
    label: '级联阴影范围',
    group: '光影与雾效',
    type: 'select',
    description: '太阳阴影覆盖距离：禁用=0，低=1.0，高=2.0。',
    options: [
      { value: '0', label: '0 · 禁用' },
      { value: '1.0', label: '1.0 · 低' },
      { value: '2.0', label: '2.0 · 高' },
    ],
  },
  {
    key: 'setting.shadow_maxdynamic',
    label: '动态点光源阴影',
    group: '光影与雾效',
    type: 'select',
    description: '禁用为 0，启用为 4。',
    options: [
      { value: '0', label: '0 · 禁用' },
      { value: '4', label: '4 · 启用' },
    ],
  },
  {
    key: 'setting.ssao_enabled',
    label: '环境光遮蔽 (SSAO)',
    group: '光影与雾效',
    type: 'select',
    description: '关闭可让室内角落更明亮、更易发现敌人。',
    options: [
      { value: '0', label: '0 · 禁用' },
      { value: '1', label: '1 · 启用' },
    ],
  },
  {
    key: 'setting.ssao_downsample',
    label: '环境光遮蔽等级',
    group: '光影与雾效',
    type: 'select',
    description: '禁用/极低为 3，低=2，中=1，高=0。',
    options: [
      { value: '3', label: '3 · 禁用' },
      { value: '2', label: '2 · 低' },
      { value: '1', label: '1 · 中' },
      { value: '0', label: '0 · 高' },
    ],
  },
  {
    key: 'setting.volumetric_lighting',
    label: '体积光照',
    group: '光影与雾效',
    type: 'select',
    description: '关闭减少光柱眩光和 GPU 负载。',
    options: [
      { value: '0', label: '0 · 禁用' },
      { value: '1', label: '1 · 启用' },
    ],
  },
  {
    key: 'setting.volumetric_fog',
    label: '体积雾',
    group: '光影与雾效',
    type: 'select',
    description: '关闭让远景视野更干净通透。',
    options: [
      { value: '0', label: '0 · 禁用' },
      { value: '1', label: '1 · 启用' },
    ],
  },
  {
    key: 'setting.cl_particle_fallback_base',
    label: '粒子基础数量',
    group: '粒子与物理',
    type: 'select',
    description: '控制游戏中粒子效果基础数量：低=3，中/高=0。',
    options: [
      { value: '0', label: '0 · 无名同款 / 中高' },
      { value: '3', label: '3 · 低（减少遮挡与掉帧）' },
    ],
  },
  {
    key: 'setting.cl_particle_fallback_multiplier',
    label: '特效细节倍率',
    group: '粒子与物理',
    type: 'select',
    description: '特效细节等级：极低/关闭=0，低=2，中=1.75，高=1。',
    options: [
      { value: '0', label: '0 · 无名同款' },
      { value: '2', label: '2 · 低' },
      { value: '1.75', label: '1.75 · 中' },
      { value: '1', label: '1 · 高' },
    ],
  },
  {
    key: 'setting.particle_cpu_level',
    label: '粒子 CPU 级别',
    group: '粒子与物理',
    type: 'select',
    description: '低=0，中=1.0，高=2.0。',
    options: [
      { value: '0', label: '0 · 低' },
      { value: '1.0', label: '1.0 · 中' },
      { value: '2.0', label: '2.0 · 高' },
    ],
  },
  {
    key: 'setting.r_decals',
    label: '弹孔/冲撞痕迹贴图',
    group: '粒子与物理',
    type: 'select',
    description: '禁用=0，低/高=256。',
    options: [
      { value: '0', label: '0 · 禁用' },
      { value: '256', label: '256 · 开启' },
    ],
  },
  {
    key: 'setting.cl_ragdoll_maxcount',
    label: '布娃娃物理上限',
    group: '粒子与物理',
    type: 'select',
    description: '低=0，中=4，高=8。',
    options: [
      { value: '0', label: '0 · 禁用' },
      { value: '4', label: '4 · 中' },
      { value: '8', label: '8 · 高' },
    ],
  },
  {
    key: 'setting.fullscreen',
    label: '全屏模式',
    group: '显示与同步',
    type: 'select',
    description: '竞技推荐独占全屏 (1)，延迟更低。',
    options: [
      { value: '1', label: '1 · 开启全屏' },
      { value: '0', label: '0 · 窗口/非全屏' },
    ],
  },
  {
    key: 'setting.nowindowborder',
    label: '无边框窗口化',
    group: '显示与同步',
    type: 'select',
    description: '搭配 fullscreen=1 与拉伸分辨率时按预设保持即可。',
    options: [
      { value: '0', label: '0 · 关' },
      { value: '1', label: '1 · 开（无名同款）' },
    ],
  },
  {
    key: 'setting.mat_vsync_mode',
    label: '垂直同步',
    group: '显示与同步',
    type: 'select',
    description: '0=禁用，1=双缓冲，2=三重缓冲，3=自适应。',
    options: [
      { value: '0', label: '0 · 禁用（最低延迟）' },
      { value: '1', label: '1 · 双缓冲' },
      { value: '2', label: '2 · 三重缓冲' },
      { value: '3', label: '3 · 自适应' },
    ],
  },
  {
    key: 'setting.mat_antialias_mode',
    label: 'TSAA 抗锯齿',
    group: '显示与同步',
    type: 'select',
    description: '0=禁用，12=开启 TSAA（开启会让画面略糊）。',
    options: [
      { value: '0', label: '0 · 禁用' },
      { value: '12', label: '12 · 开启 TSAA' },
    ],
  },
  {
    key: 'setting.dvs_enable',
    label: '自适应分辨率帧率目标',
    group: '显示与同步',
    type: 'select',
    description: '通常建议保持关闭 (0)，避免动态糊画质。',
    options: [
      { value: '0', label: '0 · 禁用' },
      { value: '1', label: '1 · 启用' },
    ],
  },
  {
    key: 'setting.defaultres',
    label: '分辨率宽度 (defaultres)',
    group: '显示与同步',
    type: 'text',
    description: '如 1920 / 2560 / 1728 / 1440。拉伸分辨率需先在 N 卡添加自定义分辨率。',
  },
  {
    key: 'setting.defaultresheight',
    label: '分辨率高度 (defaultresheight)',
    group: '显示与同步',
    type: 'text',
    description: '如 1080 / 1440 / 960。',
  },
  {
    key: 'setting.gamma',
    label: '游戏亮度 (gamma)',
    group: '高级与基础',
    type: 'text',
    description: '应用预设时默认自动保留你本机原有的亮度值。',
  },
  {
    key: 'setting.sound_volume',
    label: '主音量 (sound_volume)',
    group: '高级与基础',
    type: 'text',
    description: '应用预设时默认自动保留你本机原有的音量值。',
  },
];

export function recommendVideoPreset(hw: HardwareInfo): {
  presetId: VideoPresetId;
  reason: string;
} {
  if (!hw.isNvidia && hw.vramGb <= 4) {
    return {
      presetId: 'ultra_low_clay',
      reason: `检测到显存约 ${hw.vramGb}GB，建议优先使用「极低 · 橡皮泥」压榨帧数与稳定性。`,
    };
  }
  if (hw.vramGb > 0 && hw.vramGb <= 4) {
    return {
      presetId: 'ultra_low_clay',
      reason: `检测到显卡显存较低（${hw.vramGb}GB），推荐使用「极低 · 橡皮泥」防止显存溢出卡顿。`,
    };
  }
  if (hw.monitorWidth >= 2560 && hw.refreshRate >= 165) {
    return {
      presetId: 'noname',
      reason: `检测到 ${hw.monitorWidth}×${hw.monitorHeight} @ ${hw.refreshRate}Hz 高刷屏，推荐「无名同款」4:3 拉伸或「极低 · 清晰皮肤」。`,
    };
  }
  if (hw.vramGb >= 10 && hw.refreshRate >= 144) {
    return {
      presetId: 'no_shadows',
      reason: `检测到充裕性能（${hw.gpu} · ${hw.vramGb}GB），可优先用「无光影」兼顾远点清晰与高帧。`,
    };
  }
  return {
    presetId: 'ultra_low_skin',
    reason: `检测到 ${hw.gpu}（${hw.vramGb}GB）与 ${hw.monitorWidth}×${hw.monitorHeight} @ ${hw.refreshRate}Hz，最推荐「极低 · 清晰皮肤」。`,
  };
}

export function serializeVideoConfig(config: VideoConfigMap): string {
  const keys = Object.keys(config);
  const lines = keys.map((k) => `\t"${k}"\t\t"${config[k]}"`);
  return `"VideoConfig"\r\n{\r\n${lines.join('\r\n')}\r\n}\r\n`;
}
