// Single source of truth for navigation. No runtime imports, so node tests can load it.
export type NavTab = 'home' | 'video' | 'launch' | 'keybinds' | 'prodb' | 'matches' | 'news' | 'maps' | 'stats' | 'system' | 'r5' | 'tools' | 'warmup';
/** `warmup` is an alias for a tool, not a page. */
export type RouteTab = Exclude<NavTab, 'warmup'>;
export type VideoSection = 'cfg' | 'color' | 'nvidia';
export type NavTarget = NavTab | 'nvidia';

export type ToolId =
  | 'heirloom' | 'metals'
  | 'sensitivity' | 'battery' | 'mouse' | 'crosshair' | 'schulte'
  | 'autoduck' | 'soundboard' | 'decibel' | 'bolin'
  | 'stream' | 'death';

/** `keywords` keeps every former name searchable. */
export const ROUTES: Record<RouteTab, { label: string; desc: string; keywords: string }> = {
  home: { label: '首页', desc: '常用功能一眼直达', keywords: '主页 概览' },
  video: { label: '画质与调色', desc: '高帧画质 · 画面色彩增强', keywords: '画质 CFG 游戏配置 优化与设置' },
  launch: { label: '启动项', desc: '分辨率 / 视野 / 跳过片头', keywords: '启动项设置 游戏配置 优化与设置' },
  keybinds: { label: '键位备份', desc: '键鼠、手柄键位一键备份', keywords: '游戏配置 优化与设置' },
  system: { label: '系统优化', desc: '防掉帧 · 清理拖慢项', keywords: '系统减负 系统与电源优化 优化与设置' },
  stats: { label: '战绩与追分', desc: '排位掉分/上分自动记录', keywords: '数据与社区' },
  maps: { label: '地图与延迟', desc: '当前地图轮换与各服测速', keywords: '地图与练枪 数据与社区' },
  r5: { label: 'R5 练枪服', desc: '社区练枪服与官服键位同步', keywords: '地图与练枪 数据与社区' },
  prodb: { label: '职业选手库', desc: '选手参数、外设与直播间', keywords: '选手与赛事 数据与社区' },
  matches: { label: '赛事积分榜', desc: '职业赛赛程与积分', keywords: '选手与赛事 数据与社区' },
  news: { label: '版本资讯', desc: '武器强度、传奇胜率与更新', keywords: '版本与武器榜 数据与社区' },
  tools: { label: '工具箱', desc: '保底 · 灵敏度 · 准星 · 娱乐', keywords: '实用小工具 神秘小工具 数据与社区' },
};

export type GroupId = 'home' | 'game' | 'system' | 'stats' | 'range' | 'pro' | 'news' | 'tools';
export interface NavGroup { id: GroupId; label: string; desc: string; tabs: readonly [RouteTab, ...RouteTab[]] }

export const NAV_GROUPS: readonly NavGroup[] = [
  { id: 'home', label: '首页', desc: ROUTES.home.desc, tabs: ['home'] },
  { id: 'game', label: '游戏配置', desc: '画质、启动项与键位', tabs: ['video', 'launch', 'keybinds'] },
  { id: 'system', label: '系统优化', desc: ROUTES.system.desc, tabs: ['system'] },
  { id: 'stats', label: '战绩与追分', desc: ROUTES.stats.desc, tabs: ['stats'] },
  { id: 'range', label: '地图与练枪', desc: '地图轮换、测速与练枪服', tabs: ['maps', 'r5'] },
  { id: 'pro', label: '选手与赛事', desc: '选手资料与赛事积分', tabs: ['prodb', 'matches'] },
  { id: 'news', label: '版本资讯', desc: ROUTES.news.desc, tabs: ['news'] },
  { id: 'tools', label: '工具箱', desc: ROUTES.tools.desc, tabs: ['tools'] },
];

export function groupOf(tab: NavTab): NavGroup {
  const route = tab === 'warmup' ? 'tools' : tab;
  return NAV_GROUPS.find(group => group.tabs.includes(route))!;
}

/** Clicking the group you are already in keeps the current page. */
export function groupTarget(group: NavGroup, active: NavTab): RouteTab {
  return group.tabs.find(tab => tab === active) ?? group.tabs[0];
}

export const VIDEO_SECTIONS: readonly { id: VideoSection; label: string; keywords: string }[] = [
  { id: 'cfg', label: '画质 CFG', keywords: 'videoconfig 预设' },
  { id: 'color', label: '调色滤镜', keywords: '显示器调色与滤镜 色彩 锐化' },
  { id: 'nvidia', label: 'N 卡 3D', keywords: 'N卡 3D 优化 英伟达 驱动 nvidia nip nis' },
];

/** Top-of-page sub tabs for a group. `key` is what history records. */
export function subPages(group: NavGroup): { key: HistoryKey; label: string; tab: RouteTab }[] {
  if (group.id === 'game') {
    return [
      ...VIDEO_SECTIONS.map(s => ({ key: `video:${s.id}` as const, label: s.label, tab: 'video' as const })),
      { key: 'launch', label: ROUTES.launch.label, tab: 'launch' },
      { key: 'keybinds', label: ROUTES.keybinds.label, tab: 'keybinds' },
    ];
  }
  if (group.tabs.length < 2) return [];
  return group.tabs.map(tab => ({ key: tab as HistoryKey, label: ROUTES[tab].label, tab }));
}

export type HistoryKey = Exclude<RouteTab, 'video'> | `video:${VideoSection}`;
export interface NavHistory { stack: HistoryKey[]; idx: number; section: VideoSection }

export function tabOf(key: HistoryKey): RouteTab {
  return key.startsWith('video:') ? 'video' : (key as RouteTab);
}

export function initialHistory(tab: RouteTab): NavHistory {
  return { stack: [tab === 'video' ? 'video:cfg' : tab], idx: 0, section: 'cfg' };
}

/** `video` returns to the last picture section; `nvidia` and `video:x` pick one. */
export function push(history: NavHistory, target: NavTarget | HistoryKey): NavHistory {
  let key: HistoryKey;
  let section = history.section;
  if (target === 'nvidia') key = 'video:nvidia';
  else if (target === 'warmup') key = 'tools';
  else if (target === 'video') key = `video:${section}`;
  else key = target;
  if (key.startsWith('video:')) section = key.slice(6) as VideoSection;
  if (history.stack[history.idx] === key) return history;
  const stack = history.stack.slice(0, history.idx + 1).concat(key).slice(-30);
  return { stack, idx: stack.length - 1, section };
}

export function step(history: NavHistory, delta: -1 | 1): NavHistory {
  const idx = history.idx + delta;
  if (idx < 0 || idx >= history.stack.length) return history;
  const key = history.stack[idx];
  const section = key.startsWith('video:') ? (key.slice(6) as VideoSection) : history.section;
  return { stack: history.stack, idx, section };
}

export const TOOLS: Record<ToolId, { label: string; keywords: string }> = {
  heirloom: { label: '传家宝保底', keywords: '传家宝 500 箱保底 开箱 出金 出红 pack heirloom' },
  metals: { label: '金属计算器', keywords: '金属与活动计算器 充钱 制造金属 金币 里程碑 metals' },
  sensitivity: { label: '灵敏度换算', keywords: 'dpi sens edpi cm360' },
  battery: { label: '鼠标续航', keywords: '电量 续航 提醒 battery ulx' },
  mouse: { label: '鼠标断触', keywords: '丢帧测试 断点 回报率 hz 双击 mouse' },
  crosshair: { label: '外置准星', keywords: '准星 十字 桌面 overlay crosshair kovaak' },
  schulte: { label: '舒尔特方格', keywords: '热身 反应 注意力 schulte warmup' },
  autoduck: { label: '倒地降音', keywords: '音量 击倒 autoduck' },
  soundboard: { label: '事件音效', keywords: '事件触发放歌 音效 bgm 击杀 阵亡 sound' },
  decibel: { label: '分贝检测', keywords: '音量分贝检测 噪音 底噪 峰值 dbfs spl' },
  bolin: { label: 'bolin之声', keywords: '炸麦 麦克风 变声 失真 vb-cable' },
  stream: { label: '直播工坊', keywords: 'OBS PNGTuber 皮套 手柄' },
  death: { label: '死后刷抖音', keywords: '死后自动刷抖音 淘汰 摸鱼 douyin' },
};

export const TOOL_GROUPS: readonly { label: string; tools: readonly ToolId[] }[] = [
  { label: '开箱与充值', tools: ['heirloom', 'metals'] },
  { label: '鼠标与瞄准', tools: ['sensitivity', 'battery', 'mouse', 'crosshair', 'schulte'] },
  { label: '声音', tools: ['autoduck', 'soundboard', 'decibel', 'bolin'] },
  { label: '直播与娱乐', tools: ['stream', 'death'] },
];

/** Palette pins. Old saved data holds page ids only, which stay valid. */
export type PinId = RouteTab | `tool:${ToolId}`;
export function parsePins(raw: string | null): PinId[] {
  try {
    const saved: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(saved)) return [];
    const known = new Set<string>([...Object.keys(ROUTES), ...Object.keys(TOOLS).map(id => `tool:${id}`)]);
    return Array.from(new Set(saved.filter((x): x is PinId => typeof x === 'string' && known.has(x))));
  } catch {
    return [];
  }
}

export function searchRoutes(query: string): RouteTab[] {
  const norm = (value: string) => value.toLowerCase().replace(/\s/g, '');
  const term = norm(query);
  if (!term) return [];
  return NAV_GROUPS.flatMap(group => group.tabs.filter(tab => {
    const route = ROUTES[tab];
    return [route.label, route.desc, route.keywords, tab, group.label].some(v => norm(v).includes(term));
  }));
}
