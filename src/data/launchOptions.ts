export type LaunchStatusTag = '实测有效' | '按需谨慎' | '老引擎兼容';

export interface LaunchOptionItem {
  id: string;
  flag: string;
  label: string;
  category: '性能与帧率' | '画面与视野' | '调试与显示' | '语音与杂项';
  description: string;
  statusTag?: LaunchStatusTag;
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
  aspect: '16:9' | '4:3' | '16:10' | '5:4';
  stretched: boolean;
  badge?: string;
}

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
  { id: '1920x1440', label: '1920 × 1440', width: 1920, height: 1440, aspect: '4:3', stretched: true, badge: '无名同款' },
  { id: '1728x1080', label: '1728 × 1080', width: 1728, height: 1080, aspect: '16:10', stretched: true, badge: '热门拉伸' },
  { id: '1440x1080', label: '1440 × 1080', width: 1440, height: 1080, aspect: '4:3', stretched: true },
  { id: '1280x960', label: '1280 × 960', width: 1280, height: 960, aspect: '4:3', stretched: true },
  { id: '1920x1080', label: '1920 × 1080', width: 1920, height: 1080, aspect: '16:9', stretched: false, badge: '原生 1080p' },
  { id: '2560x1440', label: '2560 × 1440', width: 2560, height: 1440, aspect: '16:9', stretched: false, badge: '原生 2K' },
];

export const LAUNCH_OPTIONS_CATALOG: LaunchOptionItem[] = [
  {
    id: 'novid',
    flag: '-novid',
    label: '跳过开场动画 (-novid)',
    category: '性能与帧率',
    description: '跳过启动时的 Respawn / EA Logo 动画，加快进游戏速度。',
    statusTag: '实测有效',
    inNoname: true,
  },
  {
    id: 'fps_max',
    flag: '+fps_max',
    label: '帧率上限 (+fps_max)',
    category: '性能与帧率',
    description: '0 表示解除限制；海外 G-SYNC 玩家常设为「刷新率 - 3」（如 144Hz→141 / 240Hz→237）以保持低延迟与稳帧时间。',
    statusTag: '实测有效',
    hasValue: true,
    defaultValue: '0',
    valuePlaceholder: '0',
    inNoname: true,
    nonameValue: '0',
  },
  {
    id: 'lobby_max_fps',
    flag: '+lobby_max_fps',
    label: '大厅帧率上限 (+lobby_max_fps)',
    category: '性能与帧率',
    description: '单独限制大厅菜单帧率（如 60），避免挂机等队友时显卡满载发热和啸叫。',
    statusTag: '实测有效',
    hasValue: true,
    defaultValue: '60',
    valuePlaceholder: '60',
  },
  {
    id: 'reflex_toggle',
    flag: '+gfx_nvnUseLowLatency',
    label: 'NVIDIA Reflex 开关 (+gfx_nvnUseLowLatency)',
    category: '性能与帧率',
    description: '1=强制开启低延迟；0=强制关闭（部分 G-SYNC 玩家遇到微卡顿排查时使用）。',
    statusTag: '实测有效',
    hasValue: true,
    defaultValue: '1',
    valuePlaceholder: '1',
  },
  {
    id: 'no_render_on_input_thread',
    flag: '-no_render_on_input_thread',
    label: '输入线程分离渲染 (-no_render_on_input_thread)',
    category: '性能与帧率',
    description: '无名置顶动态同款参数，降低渲染阻塞对鼠标输入线程的影响。',
    statusTag: '实测有效',
    inNoname: true,
  },
  {
    id: 'dx12',
    flag: '-anticheat_settings=SettingsDX12.json',
    label: '强制 DX12 模式 (-anticheat_settings=SettingsDX12.json)',
    category: '性能与帧率',
    description: 'Apex 新版 EAC 兼容的 DX12 启动参数（替代旧 -dx12），有助于改善帧时间稳定性。',
    statusTag: '实测有效',
  },
  {
    id: 'preload',
    flag: '-preload',
    label: '预加载资源 (-preload)',
    category: '性能与帧率',
    description: '启动时提前把贴图加载进内存，减少落地瞬间卡顿；机械硬盘或加完反而掉帧/闪退请关闭。',
    statusTag: '按需谨慎',
  },
  {
    id: 'high',
    flag: '-high',
    label: '高进程优先级 (-high)',
    category: '性能与帧率',
    description: '尝试把进程优先级设为高。r/CompetitiveApex 反馈：现代 Win 调度下有时会引发输入异常或顿卡，异常请关闭。',
    statusTag: '按需谨慎',
  },
  {
    id: 'forcenovsync',
    flag: '-forcenovsync',
    label: '强制禁用垂直同步 (-forcenovsync)',
    category: '性能与帧率',
    description: '强制关闭垂直同步以降低画面延迟。',
    statusTag: '老引擎兼容',
  },
  {
    id: 'letterbox',
    flag: '+mat_letterbox_aspect_min',
    label: '4:3 拉伸去黑边 (+mat_letterbox_aspect_min)',
    category: '画面与视野',
    description: '使用 4:3 / 16:10 拉伸分辨率时自动勾选，消除上下/左右黑边。',
    statusTag: '实测有效',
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
    description: '海外竞技玩家常用：设为 1 可弱化受击血雾，让近战跟枪视野更干净。',
    statusTag: '实测有效',
    hasValue: true,
    defaultValue: '1',
    valuePlaceholder: '1',
  },
  {
    id: 'freq',
    flag: '-freq',
    label: '指定显示器刷新率 (-freq)',
    category: '画面与视野',
    description: '显式指定目标刷新率（如 144 / 240 / 360）；大部分现代 Windows/Steam 会自动匹配显示器。',
    statusTag: '老引擎兼容',
    hasValue: true,
    defaultValue: '240',
    valuePlaceholder: '240',
  },
  {
    id: 'fullscreen',
    flag: '-fullscreen',
    label: '强制全屏 (-fullscreen)',
    category: '画面与视野',
    description: '启动时强制进入独占全屏模式。',
    statusTag: '实测有效',
  },
  {
    id: 'noborder',
    flag: '-noborder',
    label: '无边框窗口 (-noborder)',
    category: '画面与视野',
    description: '启动时使用无边框窗口模式（切屏更快，延迟略高于独占全屏）。',
    statusTag: '实测有效',
  },
  {
    id: 'showpos',
    flag: '+cl_showpos',
    label: '显示速度与坐标 (+cl_showpos)',
    category: '调试与显示',
    description: '左上角实时显示移速 (vel)、坐标与视角角度，练习身法必备。',
    statusTag: '实测有效',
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
    statusTag: '实测有效',
    hasValue: true,
    defaultValue: '4',
    valuePlaceholder: '4',
  },
  {
    id: 'dev',
    flag: '-dev',
    label: '开发者跳过提示 (-dev)',
    category: '调试与显示',
    description: '跳过部分初始提示信息并允许更多控制台调试输出（一般只留 -novid 即可）。',
    statusTag: '老引擎兼容',
  },
  {
    id: 'miles_language',
    flag: '+miles_language',
    label: '语音语言 (+miles_language)',
    category: '语音与杂项',
    description: '可选 english / mandarin / japanese，仅改变配音语言，保留中文字幕。',
    statusTag: '实测有效',
    hasValue: true,
    defaultValue: 'english',
    valuePlaceholder: 'english',
  },
  {
    id: 'exec_autoexec',
    flag: '+exec',
    label: '自动加载脚本 (+exec)',
    category: '语音与杂项',
    description: '启动时自动执行 cfg/ 目录下的自定义脚本文件（例如 autoexec.cfg）。',
    statusTag: '实测有效',
    hasValue: true,
    defaultValue: 'autoexec',
    valuePlaceholder: 'autoexec',
  },
  {
    id: 'nojoy',
    flag: '-nojoy',
    label: '禁用手柄轮询 (-nojoy)',
    category: '语音与杂项',
    description: '纯键鼠玩家可减少启动时的手柄检测开销（老 Source 引擎兼容参数）。',
    statusTag: '老引擎兼容',
  },
];

export type CrosshairMode = 'noname' | 'black' | 'neon_green' | 'magenta' | 'custom';

export interface LaunchBuilderState {
  enabledIds: Record<string, boolean>;
  values: Record<string, string>;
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
    resolutionId: '1920x1440',
    includeResolutionFlags: false,
    enableFov: true,
    fov: 116,
    enableCrosshair: false,
    crosshairMode: 'noname',
    crosshair: { r: 28, g: 234, b: 255 },
  };
}

export function buildLaunchOptionsString(state: LaunchBuilderState): string {
  const tokens: string[] = [];
  for (const item of LAUNCH_OPTIONS_CATALOG) {
    if (!state.enabledIds[item.id]) continue;
    if (item.hasValue) {
      const val = (state.values[item.id] ?? item.defaultValue ?? '').trim();
      if (val) tokens.push(`${item.flag} ${val}`);
    } else {
      tokens.push(item.flag);
    }
  }
  if (state.enableFov) {
    tokens.push(`+cl_fovScale "${fovToScale(state.fov)}"`);
  }
  if (state.includeResolutionFlags) {
    const res = RESOLUTION_PRESETS.find((r) => r.id === state.resolutionId);
    if (res) {
      tokens.push(`-w ${res.width} -h ${res.height}`);
    }
  }
  if (state.enableCrosshair) {
    if (state.crosshairMode === 'black') {
      tokens.push(BLACK_CROSSHAIR_LAUNCH);
    } else if (state.crosshairMode === 'noname') {
      tokens.push('+reticle_color "28 234 255"');
    } else if (state.crosshairMode === 'neon_green') {
      tokens.push('+reticle_color "0 255 0"');
    } else if (state.crosshairMode === 'magenta') {
      tokens.push('+reticle_color "255 0 255"');
    } else {
      tokens.push(`+reticle_color "${state.crosshair.r} ${state.crosshair.g} ${state.crosshair.b}"`);
    }
  }
  return tokens.join(' ');
}
