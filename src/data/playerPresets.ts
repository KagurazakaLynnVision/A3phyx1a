import builtInPlayers from '../../presets/players.json';
import { buildKeybindPatchEntries, loadAllKeybindPresets } from './keybindPresets';
import { VIDEO_PRESETS, VideoPresetId } from './videoPresets';

export type ManualSettingCategory = '游戏内设置' | '鼠标驱动' | 'N卡控制面板' | '卓威显示器 OSD';

export interface ManualSettingItem {
  category: ManualSettingCategory;
  label: string;
  value: string;
  pathHint: string;
  note?: string;
}

export interface PlayerPeripherals {
  mouse?: string;
  skates?: string;
  mousepad?: string;
  keyboard?: string;
  monitor?: string;
  headset?: string;
  controller?: string;
  resolution?: string;
  updatedAt?: string;
}

export interface PlayerSensitivityMeta {
  dpi?: number;
  sens?: number;
  ads?: string;
  edpi?: number;
  pollingRate?: string;
}

export interface PlayerArchiveSnapshot {
  date: string;
  source: string;
  sourceUrl?: string;
  summary: string;
  note?: string;
}

export interface PlayerProfileLinks {
  bilibili?: string;
  bilibiliUid?: string;
  bilibiliLabel?: string;
  liveRoomUrl?: string;
  twitch?: string;
  youtube?: string;
  liquipedia?: string;
  algs?: string;
  douyu?: string;
  huya?: string;
  twitter?: string;
}

export const M10S_DISPLAY_TIP = {
  title: 'Sony INZONE M10S 画面参数参考（仅提示 · 无硬件接口）',
  note: '未安装 INZONE Hub 时无公开本地控制接口，以下参数仅作显示参考，请在显示器 OSD 菜单或 INZONE Hub 中手动设置。',
  items: [
    '图像模式：FPS Pro / FPS Pro+（与 Fnatic 联合调校，强化敌人轮廓）',
    '画面尺寸：27 寸全屏 或 24.5 寸模式（推荐对齐底部）',
    '黑平衡 (Black Equalizer)：开启 / 适度提亮暗部，避免高光过曝',
    '亮度参考：70%–90%（OLED 强光/护眼按环境光微调）',
    'VRR / G-SYNC：开启（极少数场景若闪烁再关闭）',
  ],
};

export const ZOWIE_QQ_DISPLAY_TIP = {
  title: 'Apex-QQ · ZOWIE XL2566K 历史画面参数参考（2024-10 视频期）',
  note: '仅参考 · 不支持一键导入，需在卓威显示器 OSD 或 XL Setting to Share 中手动对照设置',
  items: [
    '显示器型号：ZOWIE XL2566K（360Hz）',
    '模式：玩家2 (Gamer 2)',
    'Black eQualizer (黑平衡)：20',
    '色彩自然饱和度 (Color Vibrance)：11',
    '低蓝光 (Low Blue Light)：0',
    '色温 (Color Temperature)：标准',
    'DyAc+：高',
    '亮度：65',
    '对比度：60',
    '锐利度：7',
    'AMA：关闭',
    'NVIDIA 控制面板颜色：亮度 50%、灰度 1.0、颜色饱和度（数字振动）70%',
    '2024-10 游戏画面：1728×1080（16:10 全屏 360Hz）、亮度 62%、FOV 110',
  ],
  sourceUrl: 'https://www.bilibili.com/video/BV1zvyTYMEFW',
  verifiedDate: '2024-10-17',
};

export function isApexQqProfile(playerId?: string): boolean {
  return playerId === 'apex_qq';
}

export function hasM10sMonitor(monitor?: string): boolean {
  return Boolean(monitor && /m10s/i.test(monitor));
}

export interface PlayerHonorTitle {
  event: string;
  result: string;
  team?: string;
  date?: string;
  isMvp?: boolean;
  sourceUrl?: string;
}

export interface PlayerHonors {
  isChampion?: boolean;
  championCount?: number;
  mvpCount?: number;
  bestChampionship?: string;
  bestPlayoffs?: string;
  titles?: PlayerHonorTitle[];
  sourceUrl?: string;
  note?: string;
}

export interface PlayerBioInfo {
  realName?: string;
  romanizedName?: string;
  nationality?: string;
  born?: string;
  status?: string;
  yearsActive?: string;
  team?: string;
  alternateIds?: string[];
  approxTotalWinnings?: string;
  input?: string;
}

export interface PlayerPresetProfile {
  bio?: PlayerBioInfo;
  avatarUrl?: string;
  honors?: PlayerHonors;
  id: string;
  name: string;
  tag: string;
  region: string;
  sourceLabel: string;
  sourceUrl?: string;
  verifiedDate: string;
  isCustom?: boolean;
  sensitivityMeta?: PlayerSensitivityMeta;
  peripherals?: PlayerPeripherals;
  links?: PlayerProfileLinks;
  history?: PlayerArchiveSnapshot[];
  autoApply: {
    videoPresetId: VideoPresetId | '';
    resolutionLabel: string;
    fov: number;
    launchOptions: string;
    launchOptionsVerified?: boolean;
    hasCustomKeybinds: boolean;
    hasNvidiaPreset: boolean;
  };
  manualInGame: ManualSettingItem[];
}

const LS_CUSTOM_PLAYERS = 'apex-studio-custom-player-presets';
const LS_BUILTIN_CACHE = 'apex-studio-builtin-players-cache';
const LS_ACTIVE_PLAYER = 'apex-studio-active-player-id';

export const BUILTIN_PLAYER_PRESETS: PlayerPresetProfile[] = builtInPlayers as PlayerPresetProfile[];

export function getBuiltinAvatarUrl(id: string) {
  return BUILTIN_PLAYER_PRESETS.find((player) => player.id === id)?.avatarUrl;
}

export function loadEffectiveBuiltinPresets(): PlayerPresetProfile[] {
  try {
    const raw = localStorage.getItem(LS_BUILTIN_CACHE);
    if (!raw) return BUILTIN_PLAYER_PRESETS;
    const arr = JSON.parse(raw);
    if (Array.isArray(arr) && arr.length > 0) {
      const merged = new Map<string, PlayerPresetProfile>();
      for (const p of BUILTIN_PLAYER_PRESETS) merged.set(p.id, p);
      for (const p of arr as PlayerPresetProfile[]) {
        if (p && typeof p.id === 'string' && typeof p.name === 'string') {
          merged.set(p.id, p);
        }
      }
      return Array.from(merged.values());
    }
  } catch {
    // Fallback to bundled JSON
  }
  return BUILTIN_PLAYER_PRESETS;
}

export function saveCachedBuiltinPresets(list: PlayerPresetProfile[]): void {
  localStorage.setItem(LS_BUILTIN_CACHE, JSON.stringify(list));
}

export function loadCustomPlayerPresets(): PlayerPresetProfile[] {
  try {
    const raw = localStorage.getItem(LS_CUSTOM_PLAYERS);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveCustomPlayerPresets(list: PlayerPresetProfile[]): void {
  localStorage.setItem(LS_CUSTOM_PLAYERS, JSON.stringify(list));
}

export function loadAllPlayerPresets(): PlayerPresetProfile[] {
  const byId = new Map<string, PlayerPresetProfile>();
  for (const p of loadEffectiveBuiltinPresets()) byId.set(p.id, p);
  for (const p of loadCustomPlayerPresets()) byId.set(p.id, p);
  return Array.from(byId.values());
}

export function loadActivePlayerId(): string {
  return localStorage.getItem(LS_ACTIVE_PLAYER) || 'noname';
}

export function saveActivePlayerId(id: string): void {
  localStorage.setItem(LS_ACTIVE_PLAYER, id);
}

export function exportPresetJson(profile: PlayerPresetProfile): string {
  return JSON.stringify(profile, null, 2);
}

export function parseImportedPresetJson(raw: string): PlayerPresetProfile {
  const data = JSON.parse(raw) as Partial<PlayerPresetProfile>;
  if (!data || typeof data.name !== 'string' || !data.name.trim()) {
    throw new Error('预设 JSON 缺少有效的 name 字段');
  }
  let avatarUrl: string | undefined;
  if (typeof data.avatarUrl === 'string' && /^https?:\/\//i.test(data.avatarUrl.trim())) {
    try {
      avatarUrl = new URL(data.avatarUrl.trim()).href;
    } catch {
      // Ignore malformed optional portraits.
    }
  }
  const safeId =
    typeof data.id === 'string' && data.id.trim()
      ? data.id.trim()
      : `custom_${Date.now()}`;
  return {
    id: safeId,
    avatarUrl,
    name: data.name.trim(),
    tag: typeof data.tag === 'string' && data.tag.trim() ? data.tag.trim() : '社区导入',
    region: typeof data.region === 'string' && data.region.trim() ? data.region.trim() : 'CUSTOM',
    sourceLabel: typeof data.sourceLabel === 'string' ? data.sourceLabel : '用户导入预设',
    sourceUrl: typeof data.sourceUrl === 'string' ? data.sourceUrl : undefined,
    verifiedDate: typeof data.verifiedDate === 'string' ? data.verifiedDate : '',
    isCustom: true,
    sensitivityMeta: data.sensitivityMeta,
    peripherals: data.peripherals,
    links: data.links,
    history: Array.isArray(data.history) ? data.history : undefined,
    autoApply: {
      videoPresetId: (data.autoApply?.videoPresetId as VideoPresetId) || '',
      resolutionLabel: data.autoApply?.resolutionLabel || '',
      fov: Number(data.autoApply?.fov) || 0,
      launchOptions: data.autoApply?.launchOptions || '',
      launchOptionsVerified: data.autoApply?.launchOptionsVerified === true,
      hasCustomKeybinds: data.autoApply?.hasCustomKeybinds === true,
      hasNvidiaPreset: data.autoApply?.hasNvidiaPreset === true,
    },
    manualInGame: Array.isArray(data.manualInGame) ? data.manualInGame : [],
  };
}

export function getPlayerFreshnessWarning(verifiedDate?: string): string | null {
  const unknown = '未标注记录日期，请确认是否仍为该选手当前配置';
  if (!verifiedDate || !/^\d{4}-\d{2}(-\d{2})?$/.test(verifiedDate)) return unknown;

  // Match PlayerDetailModal's UTC convention for month-only records.
  const date = verifiedDate.length === 7 ? verifiedDate + '-01' : verifiedDate;
  const timestamp = Date.parse(date);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) return unknown;

  const days = Math.floor((Date.now() - timestamp) / 86_400_000);
  if (days < 0) return unknown;
  if (days > 365) return `记录于 ${verifiedDate}（约 ${Math.floor(days / 365)} 年前，时间过久，可能已更换设置）`;
  if (days > 180) return `记录于 ${verifiedDate}（约 ${Math.floor(days / 30)} 个月前，建议对照最新直播间）`;
  return null;
}

export function getPlayerSwitchPlan(player?: PlayerPresetProfile) {
  const shortName = player?.name.split('·')[0].trim() || player?.id || '未知选手';
  // Liquipedia imports synthesize a CFG, FOV and default resolution for display.
  const auto = player?.id.startsWith('lp_')
    ? { ...player.autoApply, videoPresetId: '', fov: 0, resolutionLabel: player.peripherals?.resolution }
    : player?.autoApply;
  const noname = player?.id === 'noname' && !player.isCustom;
  const video = VIDEO_PRESETS.find(p => p.id === auto?.videoPresetId && (p.id !== 'noname' || noname));
  const nvidia = noname && auto?.hasNvidiaPreset === true;
  const keybindId = player?.id === 'pite174' && !player.isCustom ? 'pite174_2302' : player?.id;
  const preset = auto?.hasCustomKeybinds === true
    ? loadAllKeybindPresets().find(p => p.id === keybindId && (p.id !== 'noname' || noname))
    : undefined;
  const entries = Array.isArray(preset?.keybinds) ? buildKeybindPatchEntries(preset.keybinds) : [];

  // A label with multiple alternatives cannot identify a single display mode.
  const resolution = String(auto?.resolutionLabel ?? '').trim()
    .match(/^([1-9]\d{2,4})\s*[×xX]\s*([1-9]\d{2,4})(?:\s*[(（][^×xX]*[)）])?$/);
  const launch = auto?.launchOptionsVerified === true && typeof auto.launchOptions === 'string'
    ? auto.launchOptions.trim() : '';
  // FOV is only writable through an actual verified Steam command.
  const scale = launch.match(/(?:^|\s)\+cl_fovScale\s+"?([\d.]+)"?(?=\s|$)/i)?.[1];
  const available: string[] = [];
  const missing: string[] = [];
  const backups: string[] = [];
  if (video || resolution) backups.push('videoconfig.txt（保留音量与亮度，写入后锁定只读）');
  if (video) available.push(`画质 CFG：${video.name}`);
  else missing.push('画质 CFG');
  if (resolution) available.push(`分辨率：${resolution[1]}×${resolution[2]}`);
  else missing.push('明确的分辨率');
  if (launch) {
    available.push(`Steam 启动项：${launch}`);
    backups.push('localconfig.vdf');
  } else missing.push('已验证的 Steam 启动项');
  if (scale) available.push(`FOV：${auto?.fov || '按启动项设置'}（cl_fovScale ${scale}）`);
  else missing.push(auto?.fov ? `FOV 自动配置（参考值 ${auto.fov}，需手调）` : 'FOV');
  if (nvidia) available.push('NVIDIA Apex 专属 14 项 3D 配置');
  else missing.push('N 卡预设');

  const freshnessWarning = player ? getPlayerFreshnessWarning(player.verifiedDate) : null;
  return { shortName, freshnessWarning, video, resolution, launch, scale, nvidia, available, missing, backups, entries };
}
