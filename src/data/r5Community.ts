export const R5_DOWNLOAD_URL = 'https://r5reloaded.com/download';

export const R5_LAUNCH_OPTIONS = [
  { command: '-language schinese', label: '中文界面', defaultOn: true },
  { command: '+mat_letterbox_aspect_threshold 0', label: '4:3 / 16:10 去黑边阈值', defaultOn: true },
  { command: '+mat_letterbox_aspect_goal 0', label: '4:3 / 16:10 去黑边目标值', defaultOn: true },
  { command: '-novid', label: '跳过开场动画', defaultOn: true },
  { command: '+fps_max', label: '帧率上限', defaultOn: false, defaultPreset: '0', presets: [0, 144, 165, 240, 300] },
  { command: '-freq', label: '锁定刷新率 (Hz)', defaultOn: false, defaultPreset: '240', presets: [144, 165, 240, 360, 480] },
  { command: '-fullscreen', label: '独占全屏', defaultOn: false },
  { command: '-noborder', label: '无边框窗口（切屏更快）', defaultOn: false },
  { command: '-forcenovsync', label: '强制关闭垂直同步', defaultOn: false },
  { command: '+exec autoexec', label: '自动执行 autoexec.cfg', defaultOn: false },
] as const;

export const R5_SETUP_STEPS = [
  '从官网下载 R5Reloaded 启动器，安装到独立目录，切勿覆盖官服文件夹。在启动器内下载游戏本体，并提前准备好 EA App。',
  '打开 Settings → Advanced Settings，在启动项中添加 -language schinese 开启中文界面。',
  '在 Graphics Settings 选择目标分辨率（如 1920×1440，4:3），在启动项中加入 +mat_letterbox_aspect_threshold 0 +mat_letterbox_aspect_goal 0 -novid。',
  '启动游戏进入社区服。如果仍为窗口模式或有黑边，按 Alt + Enter 切换全屏。',
];

export const R5_LOW_SHADOW_SNIPPET = String.raw`unbindall_ignoreGamepad
mouse_sensitivity "你的灵敏度"
// 将官服 Saved Games\\Respawn\\Apex\\local\\settings.cfg 中的按键绑定粘贴到此处

//taken from @k9livv's visual clutter config

//bullets
r_particle_timescale 2
r_drawtracers "0"

//light
light_maxcone 0
r_lightmap "0"
"r_drawstaticlight" "1"
mat_disable_bloom "1"`;

export function getR5LowShadowSnippet(sensitivity: string) {
  const value = sensitivity.trim();
  return /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)
    ? R5_LOW_SHADOW_SNIPPET.replace('"你的灵敏度"', `"${value}"`)
    : R5_LOW_SHADOW_SNIPPET;
}

export const R5_REFERENCES = [
  { label: 'R5Reloaded 官方下载', url: R5_DOWNLOAD_URL },
  { label: 'xXx_Movement · 安装与启动项 · BV1U28XzdEpS · 2025-07-29', url: 'https://www.bilibili.com/video/BV1U28XzdEpS' },
  { label: 'Rn422 · 低光影配置 · BV1ERL66QEy1 · 2026-05-20', url: 'https://www.bilibili.com/video/BV1ERL66QEy1' },
  { label: '低光影配置全文 · 哔哩哔哩动态', url: 'https://www.bilibili.com/opus/1204188991654461446' },
];
