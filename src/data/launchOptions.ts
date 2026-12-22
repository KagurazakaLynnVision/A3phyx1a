export interface LaunchOptionItem {
  id: string;
  flag: string;
  label: string;
  category: '性能与帧率' | '画面与视野' | '调试与显示' | '语音与杂项';
  description: string;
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
    inNoname: true,
  },
  {
    id: 'fps_max',
    flag: '+fps_max',
    label: '帧率上限 (+fps_max)',
    category: '性能与帧率',
    description: '0 表示解除帧率限制；若帧率波动明显，可设为显示器刷新率或稳定值（如 190 / 240）。',
    hasValue: true,
    defaultValue: '0',
    valuePlaceholder: '0',
    inNoname: true,
    nonameValue: '0',
  },
  {
    id: 'no_render_on_input_thread',
    flag: '-no_render_on_input_thread',
    label: '输入线程分离渲染 (-no_render_on_input_thread)',
    category: '性能与帧率',
    description: '无名置顶动态同款参数，降低渲染阻塞对鼠标输入线程的影响。',
    inNoname: true,
  },
  {
    id: 'high',
    flag: '-high',
    label: '高进程优先级 (-high)',
    category: '性能与帧率',
    description: '启动时尝试将游戏进程优先级设为高（部分平台效果因 CPU 调度而异）。',
  },
  {
    id: 'forcenovsync',
    flag: '-forcenovsync',
    label: '强制禁用垂直同步 (-forcenovsync)',
    category: '性能与帧率',
    description: '强制关闭垂直同步以降低画面延迟。',
  },
  {
    id: 'dx12',
    flag: '-dx12',
    label: '指定 DX12 启动 (-dx12)',
    category: '性能与帧率',
    description: '强制以 DirectX 12 模式启动（部分新版本已默认 DX12）。',
  },
  {
    id: 'letterbox',
    flag: '+mat_letterbox_aspect_min',
    label: '4:3 拉伸去黑边 (+mat_letterbox_aspect_min)',
    category: '画面与视野',
    description: '使用 4:3 / 16:10 拉伸分辨率时自动勾选，消除上下/左右黑边。',
    hasValue: true,
    defaultValue: '1.0',
    valuePlaceholder: '1.0',
    inNoname: true,
    nonameValue: '1.0',
  },
  {
    id: 'fullscreen',
    flag: '-fullscreen',
    label: '强制全屏 (-fullscreen)',
    category: '画面与视野',
    description: '启动时强制进入独占全屏模式。',
  },
  {
    id: 'noborder',
    flag: '-noborder',
    label: '无边框窗口 (-noborder)',
    category: '画面与视野',
    description: '启动时使用无边框窗口模式（切屏更快，延迟略高于独占全屏）。',
  },
  {
    id: 'showpos',
    flag: '+cl_showpos',
    label: '显示速度与坐标 (+cl_showpos)',
    category: '调试与显示',
    description: '左上角实时显示移速 (vel)、坐标与视角角度，练习身法必备。',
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
    hasValue: true,
    defaultValue: '4',
    valuePlaceholder: '4',
  },
  {
    id: 'dev',
    flag: '-dev',
    label: '开发者跳过提示 (-dev)',
    category: '调试与显示',
    description: '跳过部分初始提示信息并允许更多控制台调试输出。',
  },
  {
    id: 'miles_language',
    flag: '+miles_language',
    label: '语音语言 (+miles_language)',
    category: '语音与杂项',
    description: '可选 english / mandarin / japanese，仅改变配音语言，保留中文字幕。',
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
    hasValue: true,
    defaultValue: 'autoexec',
    valuePlaceholder: 'autoexec',
  },
];

export interface LaunchBuilderState {
  enabledIds: Record<string, boolean>;
  values: Record<string, string>;
  resolutionId: string;
  includeResolutionFlags: boolean;
  enableFov: boolean;
  fov: number;
  enableCrosshair: boolean;
  crosshair: { r: number; g: number; b: number };
}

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
    tokens.push(`+reticle_color "${state.crosshair.r} ${state.crosshair.g} ${state.crosshair.b}"`);
  }
  return tokens.join(' ');
}
