export type LaunchReliability = '实测有效' | '按需谨慎' | '已失效/安慰剂';
export type LaunchUsageLevel = '必选推荐' | '竞技常用' | '小众可选' | '不推荐';
export type LaunchCategory = '性能与帧率' | '画面与视野' | '调试与显示' | '语音与杂项' | '已失效/避坑';

export interface LaunchOptionItem {
  id: string;
  flag: string;
  label: string;
  category: LaunchCategory;
  description: string;
  reliability: LaunchReliability;
  usageLevel: LaunchUsageLevel;
  hasValue?: boolean;
  defaultValue?: string;
  valuePlaceholder?: string;
  inNoname?: boolean;
  nonameValue?: string;
}

export interface ResolutionPreset {
  id: string;
  label: string;
  width: number;
  height: number;
  aspect: '16:9' | '4:3' | '16:10' | '16:11' | '5:4';
  stretched: boolean;
  badge?: string;
}

export const FPS_MAX_STOPS = [0, 60, 120, 144, 240, 279, 300] as const;

export const FOV_MAP: Record<number, string> = Object.fromEntries(
  Array.from({ length: 11 }, (_, i) => {
    const fov = 110 + i;
    const scale = (1.55 + (fov - 110) * 0.01375).toFixed(6);
    return [fov, scale];
  })
);

export function fovToScale(fov: number): string {
  const clamped = Math.max(110, Math.min(120, Math.round(fov)));
  return FOV_MAP[clamped] || (1.55 + (clamped - 110) * 0.01375).toFixed(6);
}

export const RESOLUTION_PRESETS: ResolutionPreset[] = [
  // 16:9
  { id: '1920x1080', label: '1920 × 1080', width: 1920, height: 1080, aspect: '16:9', stretched: false, badge: '1K 原生' },
  { id: '2560x1440', label: '2560 × 1440', width: 2560, height: 1440, aspect: '16:9', stretched: false, badge: '2K 原生' },
  // 16:10
  { id: '1728x1080', label: '1728 × 1080', width: 1728, height: 1080, aspect: '16:10', stretched: true, badge: '1K 16:10 · 热门' },
  { id: '1920x1200', label: '1920 × 1200', width: 1920, height: 1200, aspect: '16:10', stretched: true, badge: 'QQ 同款 · 1K超分' },
  { id: '2304x1440', label: '2304 × 1440', width: 2304, height: 1440, aspect: '16:10', stretched: true, badge: '2K 16:10' },
  { id: '2560x1600', label: '2560 × 1600', width: 2560, height: 1600, aspect: '16:10', stretched: true, badge: 'JR 同款 · 2K超分' },
  // 16:11
  { id: '1568x1080', label: '1568 × 1080', width: 1568, height: 1080, aspect: '16:11', stretched: true, badge: '1K 16:11' },
  { id: '1920x1320', label: '1920 × 1320', width: 1920, height: 1320, aspect: '16:11', stretched: true, badge: '精确 16:11 · 1K超分' },
  { id: '2096x1440', label: '2096 × 1440', width: 2096, height: 1440, aspect: '16:11', stretched: true, badge: '2K 16:11' },
  { id: '2560x1760', label: '2560 × 1760', width: 2560, height: 1760, aspect: '16:11', stretched: true, badge: '精确 16:11 · 2K超分' },
  // 4:3
  { id: '1440x1080', label: '1440 × 1080', width: 1440, height: 1080, aspect: '4:3', stretched: true, badge: '1K 4:3' },
  { id: '1920x1440', label: '1920 × 1440', width: 1920, height: 1440, aspect: '4:3', stretched: true, badge: '无名同款 · 1K需超分' },
  { id: '2560x1920', label: '2560 × 1920', width: 2560, height: 1920, aspect: '4:3', stretched: true, badge: '2K 4:3 · 需超分' },
  { id: '1280x960', label: '1280 × 960', width: 1280, height: 960, aspect: '4:3', stretched: true, badge: '经典流畅' },
];

export const LAUNCH_OPTIONS_CATALOG: LaunchOptionItem[] = [
  // ===== 性能与帧率 =====
  {
    id: 'novid',
    flag: '-novid',
    label: '跳过开场动画 (-novid)',
    category: '性能与帧率',
    description: '跳过启动时的 Respawn / EA Logo 动画，加快进游戏速度。',
    reliability: '实测有效',
    usageLevel: '必选推荐',
    inNoname: true,
  },
  {
    id: 'no_render_on_input_thread',
    flag: '-no_render_on_input_thread',
    label: '输入线程分离渲染 (-no_render_on_input_thread)',
    category: '性能与帧率',
    description: '无名置顶动态同款参数，降低渲染阻塞对鼠标输入线程的影响。',
    reliability: '实测有效',
    usageLevel: '竞技常用',
    inNoname: true,
  },
  {
    id: 'lobby_max_fps',
    flag: '+lobby_max_fps',
    label: '大厅帧率上限 (+lobby_max_fps)',
    category: '性能与帧率',
    description: '单独限制大厅菜单帧率（如 60），避免挂机等队友时显卡满载发热和啸叫。',
    reliability: '实测有效',
    usageLevel: '竞技常用',
    hasValue: true,
    defaultValue: '60',
    valuePlaceholder: '60',
  },
  {
    id: 'reflex_toggle',
    flag: '+gfx_nvnUseLowLatency',
    label: 'NVIDIA Reflex 开关 (+gfx_nvnUseLowLatency)',
    category: '性能与帧率',
    description: '1=强制开启低延迟；0=强制关闭（部分 G-SYNC 玩家排查微卡顿时使用）。',
    reliability: '实测有效',
    usageLevel: '竞技常用',
    hasValue: true,
    defaultValue: '1',
    valuePlaceholder: '1',
  },
  {
    id: 'dx12',
    flag: '-anticheat_settings=SettingsDX12.json',
    label: '强制 DX12 模式 (-anticheat_settings=SettingsDX12.json)',
    category: '性能与帧率',
    description: 'Apex 新版 EAC 兼容的 DX12 启动参数（替代旧 -dx12），改善帧时间稳定性。',
    reliability: '实测有效',
    usageLevel: '竞技常用',
  },
  {
    id: 'dx12_legacy',
    flag: '-eac_launcher_settings SettingsDX12.json',
    label: '旧版 DX12 引导 (-eac_launcher_settings)',
    category: '性能与帧率',
    description: '早期 EAC DX12 参数格式，新版建议优先用上面的 -anticheat_settings。',
    reliability: '按需谨慎',
    usageLevel: '小众可选',
  },
  {
    id: 'high',
    flag: '-high',
    label: '高进程优先级 (-high)',
    category: '性能与帧率',
    description: '尝试将进程优先级设为高。r/CompetitiveApex 反馈：现代 Win 调度下有时会引发输入异常或顿卡，异常请关闭。',
    reliability: '按需谨慎',
    usageLevel: '小众可选',
  },
  {
    id: 'preload',
    flag: '-preload',
    label: '预加载资源 (-preload)',
    category: '性能与帧率',
    description: '启动时提前加载贴图减少落地顿卡；机械硬盘或加完反而掉帧/闪退请关闭。',
    reliability: '按需谨慎',
    usageLevel: '小众可选',
  },
  {
    id: 'forcenovsync',
    flag: '-forcenovsync',
    label: '强制禁用垂直同步 (-forcenovsync)',
    category: '性能与帧率',
    description: '尝试强制关闭垂直同步；现代版本通常已在游戏内与 N 卡驱动控制。',
    reliability: '按需谨慎',
    usageLevel: '小众可选',
  },

  // ===== 画面与视野 =====
  {
    id: 'letterbox',
    flag: '+mat_letterbox_aspect_min',
    label: '4:3 拉伸去黑边 (+mat_letterbox_aspect_min)',
    category: '画面与视野',
    description: '使用 4:3 / 16:10 拉伸分辨率时自动勾选，消除上下/左右黑边。',
    reliability: '实测有效',
    usageLevel: '竞技常用',
    hasValue: true,
    defaultValue: '1.0',
    valuePlaceholder: '1.0',
    inNoname: true,
    nonameValue: '1.0',
  },
  {
    id: 'softened_locale',
    flag: '+cl_is_softened_locale',
    label: '减少血液飞溅特效 (+cl_is_softened_locale)',
    category: '画面与视野',
    description: '设为 1 可弱化受击血雾特效，近战跟枪视野更干净。',
    reliability: '实测有效',
    usageLevel: '竞技常用',
    hasValue: true,
    defaultValue: '1',
    valuePlaceholder: '1',
  },
  {
    id: 'fullscreen',
    flag: '-fullscreen',
    label: '强制全屏 (-fullscreen)',
    category: '画面与视野',
    description: '启动时强制进入独占全屏模式，输入延迟最低。',
    reliability: '实测有效',
    usageLevel: '小众可选',
  },
  {
    id: 'noborder',
    flag: '-noborder',
    label: '无边框窗口 (-noborder)',
    category: '画面与视野',
    description: '启动时使用无边框窗口模式（切屏快，延迟略高于独占全屏）。',
    reliability: '实测有效',
    usageLevel: '小众可选',
  },
  {
    id: 'windowed',
    flag: '-windowed',
    label: '窗口化启动 (-windowed)',
    category: '画面与视野',
    description: '强制以窗口模式启动，一般仅用于排错或副屏多开。',
    reliability: '实测有效',
    usageLevel: '小众可选',
  },
  {
    id: 'freq',
    flag: '-freq',
    label: '指定显示器刷新率 (-freq)',
    category: '画面与视野',
    description: '显式指定目标刷新率（如 144 / 240）；大多数现代 Windows/Steam 已自动识别。',
    reliability: '按需谨慎',
    usageLevel: '小众可选',
    hasValue: true,
    defaultValue: '240',
    valuePlaceholder: '240',
  },
  {
    id: 'refresh',
    flag: '-refresh',
    label: '刷新率别名 (-refresh)',
    category: '画面与视野',
    description: '与 -freq 等效的老参数，仅需留一个或都不填。',
    reliability: '按需谨慎',
    usageLevel: '小众可选',
    hasValue: true,
    defaultValue: '240',
    valuePlaceholder: '240',
  },

  // ===== 调试与显示 =====
  {
    id: 'showpos',
    flag: '+cl_showpos',
    label: '显示速度与坐标 (+cl_showpos)',
    category: '调试与显示',
    description: '左上角实时显示移速 (vel)、坐标与视角角度，练习身法必备。',
    reliability: '实测有效',
    usageLevel: '竞技常用',
    hasValue: true,
    defaultValue: '1',
    valuePlaceholder: '1',
    inNoname: true,
    nonameValue: '1',
  },
  {
    id: 'showfps',
    flag: '+cl_showfps',
    label: '详细帧率监控 (+cl_showfps)',
    category: '调试与显示',
    description: '右上角显示 FPS、Ping、丢包率与帧时间。',
    reliability: '实测有效',
    usageLevel: '竞技常用',
    hasValue: true,
    defaultValue: '4',
    valuePlaceholder: '4',
  },
  {
    id: 'dev',
    flag: '-dev',
    label: '开发者跳过提示 (-dev)',
    category: '调试与显示',
    description: '跳过开场动画并开启部分控制台输出（部分 N 卡启动可能闪屏，仅需跳过动画优先用 -novid）。',
    reliability: '实测有效',
    usageLevel: '小众可选',
  },

  // ===== 语音与杂项 =====
  {
    id: 'miles_language',
    flag: '+miles_language',
    label: '语音语言 (+miles_language)',
    category: '语音与杂项',
    description: '可选 english / mandarin / japanese，仅改变配音语言，保留中文字幕。',
    reliability: '实测有效',
    usageLevel: '竞技常用',
    hasValue: true,
    defaultValue: 'english',
    valuePlaceholder: 'english',
  },
  {
    id: 'exec_autoexec',
    flag: '+exec',
    label: '自动加载脚本 (+exec)',
    category: '语音与杂项',
    description: '启动时自动执行 cfg/ 目录下的自定义脚本（如 autoexec.cfg）。',
    reliability: '实测有效',
    usageLevel: '竞技常用',
    hasValue: true,
    defaultValue: 'autoexec',
    valuePlaceholder: 'autoexec',
  },
  {
    id: 'rawinput',
    flag: '+m_rawinput',
    label: '鼠标原始输入 (+m_rawinput)',
    category: '语音与杂项',
    description: '强制绕过 Windows 指针加速读取鼠标原始输入（通常游戏内已默认开启）。',
    reliability: '实测有效',
    usageLevel: '小众可选',
    hasValue: true,
    defaultValue: '1',
    valuePlaceholder: '1',
  },
  {
    id: 'fps_max_unlimited',
    flag: '+fps_max unlimited',
    label: '不限帧别名 (+fps_max unlimited)',
    category: '性能与帧率',
    description: '与上方 +fps_max 0 等效，部分玩家习惯使用英文写法解锁帧率上限（引擎上限约 300）。',
    reliability: '实测有效',
    usageLevel: '小众可选',
  },
  {
    id: 'mat_queue_mode',
    flag: '+mat_queue_mode',
    label: '渲染线程队列 (+mat_queue_mode)',
    category: '性能与帧率',
    description: '老 Source 多核渲染队列模式（-1 自动 / 2 强制多线程）；DX12 下通常已自动接管，如闪退请关闭。',
    reliability: '按需谨慎',
    usageLevel: '小众可选',
    hasValue: true,
    defaultValue: '2',
    valuePlaceholder: '2',
  },
  {
    id: 'nojoy',
    flag: '-nojoy',
    label: '禁用手柄轮询 (-nojoy)',
    category: '语音与杂项',
    description: '⚠️ 手柄玩家请勿勾选！仅纯键鼠玩家用于减少启动时的手柄检测开销（收益极小）。',
    reliability: '按需谨慎',
    usageLevel: '小众可选',
  },
  {
    id: 'steam_flag',
    flag: '-steam',
    label: '显式 Steam 启动 (-steam)',
    category: '语音与杂项',
    description: '部分多启动器或快捷方式启动异常时，强制走 Steam 运行环境。',
    reliability: '实测有效',
    usageLevel: '小众可选',
  },
  {
    id: 'miles_occlusion',
    flag: '+miles_occlusion',
    label: '音频遮挡开关 (+miles_occlusion)',
    category: '语音与杂项',
    description: '0=尝试关闭墙体声音遮挡；新版音频系统已大幅改版，实际差异因环境而异。',
    reliability: '按需谨慎',
    usageLevel: '小众可选',
    hasValue: true,
    defaultValue: '0',
    valuePlaceholder: '0',
  },
  {
    id: 'r_lod_switch_scale',
    flag: '+r_lod_switch_scale',
    label: '模型 LOD 切换比例 (+r_lod_switch_scale)',
    category: '画面与视野',
    description: '控制远景模型精度切换距离（0.6–1.0），数值越低远景越简化，过低会影响远处辨认。',
    reliability: '按需谨慎',
    usageLevel: '小众可选',
    hasValue: true,
    defaultValue: '0.6',
    valuePlaceholder: '0.6',
  },
  {
    id: 'allow_third_party',
    flag: '-allow_third_party_software',
    label: '兼容第三方捕获 (-allow_third_party_software)',
    category: '调试与显示',
    description: '仅在 OBS 游戏捕获黑屏或兼容软件被拦时排查使用，正常玩家无需开启。',
    reliability: '按需谨慎',
    usageLevel: '小众可选',
  },

  // ===== 已失效 / 避坑 =====
  {
    id: 'dlss5_meme',
    flag: '+graphic_DLSS5',
    label: '网传假参数 (+graphic_DLSS5)',
    category: '已失效/避坑',
    description: '近期社媒流传的 AI 整活视频产物（非官方参数）；Apex 引擎无原生 DLSS 支持，填入不会生效。',
    reliability: '已失效/安慰剂',
    usageLevel: '不推荐',
  },
  {
    id: 'threads',
    flag: '-threads',
    label: '强制 CPU 线程数 (-threads)',
    category: '已失效/避坑',
    description: '社区实测为流传最广的安慰剂参数：Respawn 引擎自动调度多核，填错反而可能掉帧或闪退。',
    reliability: '已失效/安慰剂',
    usageLevel: '不推荐',
    hasValue: true,
    defaultValue: '8',
    valuePlaceholder: '8',
  },
  {
    id: 'cl_forcepreload',
    flag: '+cl_forcepreload',
    label: '旧版强制预载 (+cl_forcepreload)',
    category: '已失效/避坑',
    description: '与现代流式贴图加载冲突，在 SSD 上容易反而诱发团战微卡顿。',
    reliability: '已失效/安慰剂',
    usageLevel: '不推荐',
    hasValue: true,
    defaultValue: '1',
    valuePlaceholder: '1',
  },
  {
    id: 'noforcemaccel',
    flag: '-noforcemaccel',
    label: 'CS1.6 去加速 (-noforcemaccel)',
    category: '已失效/避坑',
    description: '古早 CS 1.6 / 老 Source 参数，在 Apex 中完全无效；如需原始输入请用 +m_rawinput 1。',
    reliability: '已失效/安慰剂',
    usageLevel: '不推荐',
  },
  {
    id: 'miles_channels',
    flag: '+miles_channels',
    label: '强制声道数 (+miles_channels)',
    category: '已失效/避坑',
    description: '新版 Apex 已交由 Windows / 引擎原生音频路由管理，启动项强制指定已废弃。',
    reliability: '已失效/安慰剂',
    usageLevel: '不推荐',
    hasValue: true,
    defaultValue: '2',
    valuePlaceholder: '2',
  },
  {
    id: 'miles_max_sounds',
    flag: '+miles_max_sounds_per_server_frame',
    label: '每帧最大音效数 (+miles_max_sounds_per_server_frame)',
    category: '已失效/避坑',
    description: '早期流传的“修脚步声消失”参数，后续版本实测对当前音频系统基本无效果。',
    reliability: '已失效/安慰剂',
    usageLevel: '不推荐',
    hasValue: true,
    defaultValue: '128',
    valuePlaceholder: '128',
  },
  {
    id: 'dxlevel95',
    flag: '-dxlevel',
    label: '强制 DX9 (-dxlevel 95)',
    category: '已失效/避坑',
    description: 'Apex 已彻底移除 DX9 支持，完全失效。',
    reliability: '已失效/安慰剂',
    usageLevel: '不推荐',
    hasValue: true,
    defaultValue: '95',
    valuePlaceholder: '95',
  },
  {
    id: 'letterbox_goal',
    flag: '+mat_letterbox_aspect_goal',
    label: '旧版黑边目标比例 (+mat_letterbox_aspect_goal)',
    category: '已失效/避坑',
    description: '老比例参数，目前拉伸去黑边只需使用 +mat_letterbox_aspect_min 1.0。',
    reliability: '已失效/安慰剂',
    usageLevel: '不推荐',
    hasValue: true,
    defaultValue: '1.0',
    valuePlaceholder: '1.0',
  },
  {
    id: 'mat_compressedtextures',
    flag: '+mat_compressedtextures',
    label: '强制贴图压缩 (+mat_compressedtextures)',
    category: '已失效/避坑',
    description: '老 Source 贴图参数，新版 Apex 已由纹理串流预算统一管理，基本被忽略。',
    reliability: '已失效/安慰剂',
    usageLevel: '不推荐',
    hasValue: true,
    defaultValue: '1',
    valuePlaceholder: '1',
  },
  {
    id: 'nod3d9ex',
    flag: '-nod3d9ex',
    label: '旧版 DX9 扩展 (-nod3d9ex)',
    category: '已失效/避坑',
    description: 'Apex 已彻底移除 DX9 渲染管线，完全无效。',
    reliability: '已失效/安慰剂',
    usageLevel: '不推荐',
  },
  {
    id: 'useforcedmparms',
    flag: '-useforcedmparms',
    label: 'CS1.6 鼠标参数 (-useforcedmparms)',
    category: '已失效/避坑',
    description: '古早 CS 参数，在 Apex 中无效；请使用 +m_rawinput 1。',
    reliability: '已失效/安慰剂',
    usageLevel: '不推荐',
  },
  {
    id: 'noforcemspd',
    flag: '-noforcemspd',
    label: 'CS1.6 鼠标速度 (-noforcemspd)',
    category: '已失效/避坑',
    description: '与 -noforcemaccel 一样属于失效的老 Source 引擎残留参数。',
    reliability: '已失效/安慰剂',
    usageLevel: '不推荐',
  },
  {
    id: 'cl_interp',
    flag: '+cl_interp',
    label: '客户端插值 (+cl_interp)',
    category: '已失效/避坑',
    description: 'Apex 服务端锁定网络 Tick 与插值参数，客户端启动项修改不会生效。',
    reliability: '已失效/安慰剂',
    usageLevel: '不推荐',
    hasValue: true,
    defaultValue: '0',
    valuePlaceholder: '0',
  },
];

export type CrosshairMode = 'noname' | 'black' | 'neon_green' | 'magenta' | 'custom';

export interface LaunchBuilderState {
  customExtra?: string;
  enabledIds: Record<string, boolean>;
  values: Record<string, string>;
  enableFpsMax: boolean;
  fpsMax: number;
  resolutionId: string;
  includeResolutionFlags: boolean;
  enableFov: boolean;
  fov: number;
  enableCrosshair: boolean;
  crosshairMode: CrosshairMode;
  crosshair: { r: number; g: number; b: number };
}

export const BLACK_CROSSHAIR_LAUNCH = '+reticle_color 2147483648-2147483648-2147483648';

export function createNonameLaunchState(): LaunchBuilderState {
  const enabledIds: Record<string, boolean> = {};
  const values: Record<string, string> = {};
  for (const item of LAUNCH_OPTIONS_CATALOG) {
    enabledIds[item.id] = Boolean(item.inNoname);
    if (item.hasValue) {
      values[item.id] = item.nonameValue ?? item.defaultValue ?? '';
    }
  }
  return {
    enabledIds,
    values,
    enableFpsMax: true,
    fpsMax: 0,
    resolutionId: '1920x1440',
    includeResolutionFlags: false,
    enableFov: true,
    fov: 116,
    enableCrosshair: false,
    crosshairMode: 'noname',
    crosshair: { r: 28, g: 234, b: 255 },
  };
}

export interface LaunchOptionToken {
  flag: string;
  note: string;
}

const flagNotes = new Map<string, string>([
  ['-novid', '跳过开场动画'],
  ['-dev', '跳过开场/调试'],
  ['-no_render_on_input_thread', '降低输入延迟'],
  ['+mat_letterbox_aspect_min', '拉伸去黑边'],
  ['+mat_letterbox_aspect_goal', '强制铺满去黑边'],
  ['+cl_showpos', '显速度与坐标'],
  ['+cl_showfps', '左上角显帧率'],
  ['-high', '高进程优先级'],
  ['-fullscreen', '独占全屏'],
  ['-noborder', '无边框窗口'],
  ['-windowed', '窗口模式'],
  ['+exec', '加载自动配置'],
  ['-language', '强制游戏语言'],
  ['-freq', '指定刷新率'],
  ['-refresh', '指定刷新率'],
  ['-w', '画面宽度'],
  ['-h', '画面高度'],
  ['+cl_fovScale', '视野缩放'],
  ['+gfx_nvnUseLowLatency', '低延迟模式'],
  ['-anticheat_settings=SettingsDX12.json', '强制 DX12'],
  ['-eac_launcher_settings', '旧版 DX12'],
  ['-forcenovsync', '禁用垂直同步'],
  ['+r_lod_switch_scale', '模型细节切换'],
  ['-noforcemaccel', '关闭鼠标加速'],
  ['-useforcedmparms', '系统鼠标参数'],
  ['-noforcemspd', '系统鼠标速度'],
]);

for (const item of LAUNCH_OPTIONS_CATALOG) {
  const name = item.flag.split(' ')[0];
  if (!flagNotes.has(name)) {
    flagNotes.set(name, item.label.split(' (')[0].trim().slice(0, 10));
  }
}

function launchNote(flag: string): string {
  const [name, value] = flag.split(/\s+/, 2);
  if (name === '+fps_max') {
    const n = Number(value?.replace(/"/g, ''));
    if (n === 0 || value === 'unlimited') return '不限帧率';
    if (!Number.isFinite(n)) return '帧率上限';
    return n >= 279 ? `锁帧 ${n}·慎用` : `锁帧 ${n}`;
  }
  if (name === '+reticle_color') {
    return flag === BLACK_CROSSHAIR_LAUNCH ? '纯黑准星' : '自定义准星色';
  }
  return flagNotes.get(name) ?? '自定义参数';
}

export function buildLaunchOptionTokens(state: LaunchBuilderState): LaunchOptionToken[] {
  const tokens: LaunchOptionToken[] = [];
  function add(flag: string, note = launchNote(flag)) {
    tokens.push({ flag, note });
  }
  if (state.enableFpsMax) {
    add(`+fps_max ${Math.max(0, Math.round(state.fpsMax))}`);
  }
  for (const item of LAUNCH_OPTIONS_CATALOG) {
    if (!state.enabledIds[item.id]) continue;
    if (item.hasValue) {
      const val = (state.values[item.id] ?? item.defaultValue ?? '').trim();
      if (val) add(`${item.flag} ${val}`);
    } else {
      add(item.flag);
    }
  }
  if (state.enableFov) {
    add(`+cl_fovScale "${fovToScale(state.fov)}"`, `视野 ${state.fov}°`);
  }
  if (state.includeResolutionFlags) {
    const res = RESOLUTION_PRESETS.find((r) => r.id === state.resolutionId);
    if (res) {
      add(`-w ${res.width}`);
      add(`-h ${res.height}`);
    }
  }
  if (state.enableCrosshair) {
    if (state.crosshairMode === 'black') {
      add(BLACK_CROSSHAIR_LAUNCH);
    } else if (state.crosshairMode === 'noname') {
      add('+reticle_color "28 234 255"');
    } else if (state.crosshairMode === 'neon_green') {
      add('+reticle_color "0 255 0"');
    } else if (state.crosshairMode === 'magenta') {
      add('+reticle_color "255 0 255"');
    } else {
      add(`+reticle_color "${state.crosshair.r} ${state.crosshair.g} ${state.crosshair.b}"`);
    }
  }
  // Only start a new flag outside quotes. Signed numeric arguments stay with their flag.
  const extra = state.customExtra?.trim() ?? '';
  let start = 0;
  let quoted = false;
  for (let i = 0; i < extra.length; i++) {
    if (extra[i] === '\\' && extra[i + 1] === '"') {
      i++;
    } else if (extra[i] === '"') {
      quoted = !quoted;
    } else if (!quoted && /\s/.test(extra[i]) && /^[+-][a-z_-]/i.test(extra.slice(i + 1))) {
      add(extra.slice(start, i).trimEnd());
      start = i + 1;
    }
  }
  if (extra) add(extra.slice(start));
  return tokens;
}

export function buildLaunchOptionsString(state: LaunchBuilderState): string {
  return buildLaunchOptionTokens(state).map((t) => t.flag).join(" ");
}
