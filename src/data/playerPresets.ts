import { z } from 'zod';
import builtInPlayers from '../../presets/players.json';
import { VIDEO_PRESETS, VideoPresetId } from './videoPresets';
import type { PerOpticValues } from './controllerLayouts';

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
  earphones?: string;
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
  /** Source equipment list date, separate from collection and settings verification. */
  gearDate?: string;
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

export interface M10sDisplayTipData {
  title: string;
  note: string;
  downloadUrl: string;
  downloadLabel: string;
  items?: readonly string[];
}

export const M10S_DISPLAY_TIP: M10sDisplayTipData = {
  title: 'Sony INZONE M10S 显示器驱动',
  note: '选手未公开具体 OSD 画面参数；M10S 不支持本软件直接写入，请安装索尼官方 INZONE Hub 或在显示器 OSD 菜单中自行调整。',
  downloadUrl: 'https://www.sony.net/inzonehub-support',
  downloadLabel: '下载官方 INZONE Hub 驱动',
};

export const NONAME_M10S_DISPLAY_TIP: M10sDisplayTipData = {
  title: '无名 · Sony INZONE M10S 显示器画面参数（B站置顶动态）',
  note: 'M10S 不支持本软件直接写入，请在索尼官方 INZONE Hub 或显示器 OSD 菜单中对照手动调整。',
  downloadUrl: 'https://www.sony.net/inzonehub-support',
  downloadLabel: '下载官方 INZONE Hub 驱动',
  items: [
    '预设模式：FPS Pro+',
    '暗度平衡：6',
    '低延迟：开',
    '亮度：57',
    '亮度稳定器：关闭',
    '饱和度：30',
    '伽马矫正：2.0',
    '色温：用户定义（红 83 / 绿 90 / 蓝 100）',
    '色调：50',
    '对比度：62',
    '锐利度：100',
  ],
};

export function getM10sDisplayTip(playerId?: string): M10sDisplayTipData {
  return playerId === 'noname' ? NONAME_M10S_DISPLAY_TIP : M10S_DISPLAY_TIP;
}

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

export interface TeamHistoryItem {
  period: string;
  team: string;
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
  teamHistory?: TeamHistoryItem[];
  alternateIds?: string[];
  approxTotalWinnings?: string;
  input?: string;
}

export interface PlayerControllerSens {
  lookSens: number;
  adsSens: number;
  curve: 'linear' | 'classic' | 'steady' | 'fine_aim' | 'high_velocity';
  deadzone?: string;
  isBugSens?: boolean;
  perOpticEnabled?: boolean;
  perOptic?: Partial<PerOpticValues>;
  note?: string;
}

export type ApexSettingsTabKey = 'gameplay' | 'mnk' | 'controller' | 'video' | 'audio';

export interface ApexSettingItem {
  label: string;
  value: string;
  /** Marked true when not shown, unreadable, or scrolled past in source */
  missing?: boolean;
  /** Previous value shown when the player toggled/adjusted during capture */
  changedFrom?: string;
  /** Exact timestamp of the final visible frame before leaving/canceling */
  finalFrame?: string;
  note?: string;
}

export interface ApexSettingsGroup {
  title: string;
  items: ApexSettingItem[];
}

export interface ApexSettingsTabData {
  key: ApexSettingsTabKey;
  label: string;
  lastFrame?: string;
  groups: ApexSettingsGroup[];
}

export interface PlayerInGameSettingsTabs {
  sourceTitle: string;
  sourceUrl: string;
  capturedDate: string;
  note?: string;
  tabs: ApexSettingsTabData[];
}

export interface CcHistoryEntry {
  kind: 'CC' | 'PLQ';
  event: string;
  region: string;
  split: string;
  team: string;
  placement?: string;
  sourceUrl: string;
}

export interface PlayerPresetProfile {
  bio?: PlayerBioInfo;
  controllerSens?: PlayerControllerSens;
  inGameSettingsTabs?: PlayerInGameSettingsTabs;
  /** Explicit current ALGS Pro League / signed PL roster status (including substitutes) */
  isPro?: boolean;
  /** Verified current ALGS Challenger Circuit (挑战者赛) status — distinct from Content Creator / 主播 and past CC history */
  isCC?: boolean;
  /** Content creator / streamer (主播), can coexist with isCC or retired PRO */
  isCreator?: boolean;
  /** Exact competition handles used on Liquipedia / Battlefy for strict CC verification */
  algsAliases?: string[];
  ccHistory?: CcHistoryEntry[];
  ccVerifiedBy?: 'liquipedia' | 'battlefy' | 'manual_evidence';
  avatarUrl?: string;
  photoUrl?: string;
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
const LS_BUILTIN_CACHE = 'apex-studio-builtin-players-cache-v2';
const LS_ACTIVE_PLAYER = 'apex-studio-active-player-id';

export const BUILTIN_PLAYER_PRESETS: PlayerPresetProfile[] = builtInPlayers as PlayerPresetProfile[];

export function getBuiltinAvatarUrl(id: string) {
  return BUILTIN_PLAYER_PRESETS.find((player) => player.id === id)?.avatarUrl;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidPlayerPreset(p: unknown): p is PlayerPresetProfile {
  if (!p || typeof p !== 'object') return false;
  const r = p as Record<string, unknown>;
  const auto = r.autoApply as Record<string, unknown> | undefined;
  return (
    typeof r.id === 'string' &&
    typeof r.name === 'string' &&
    !!auto &&
    typeof auto.launchOptions === 'string' &&
    typeof auto.resolutionLabel === 'string' &&
    Number.isFinite(auto.fov) &&
    Array.isArray(r.manualInGame)
  );
}

export function loadEffectiveBuiltinPresets(): PlayerPresetProfile[] {
  try {
    const raw = localStorage.getItem(LS_BUILTIN_CACHE);
    if (!raw) return BUILTIN_PLAYER_PRESETS;
    const arr = JSON.parse(raw);
    if (Array.isArray(arr) && arr.length > 0) {
      const merged = new Map<string, PlayerPresetProfile>();
      for (const p of BUILTIN_PLAYER_PRESETS) merged.set(p.id, p);
      for (const p of arr) {
        if (!isValidPlayerPreset(p)) continue;
        const bundled = merged.get(p.id);
        if (!bundled) {
          merged.set(p.id, p);
        } else {
          const remoteDate = typeof p.verifiedDate === 'string' ? p.verifiedDate : '';
          const bundledDate = typeof bundled.verifiedDate === 'string' ? bundled.verifiedDate : '';
          // Only let remote cache override bundled JSON when remote verifiedDate is a valid
          // ISO date strictly newer than bundled, preserving bundled optional fields.
          if (ISO_DATE_RE.test(remoteDate) && ISO_DATE_RE.test(bundledDate) && remoteDate > bundledDate) {
            merged.set(p.id, {
              ...bundled,
              ...p,
              inGameSettingsTabs: p.inGameSettingsTabs ?? bundled.inGameSettingsTabs,
            });
          }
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
  const valid = Array.isArray(list) ? list.filter(isValidPlayerPreset) : [];
  if (valid.length > 0) {
    localStorage.setItem(LS_BUILTIN_CACHE, JSON.stringify(valid));
  }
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

const ManualSettingCategorySchema = z.enum(['游戏内设置', '鼠标驱动', 'N卡控制面板', '卓威显示器 OSD']);

const ManualSettingItemSchema = z.object({
  category: ManualSettingCategorySchema,
  label: z.string().trim().min(1),
  value: z.string(),
  pathHint: z.string().default(''),
  note: z.string().optional(),
});

const ImportedPresetSchema = z.object({
  id: z.string().trim().min(1).optional(),
  avatarUrl: z.string().optional(),
  name: z.string({ error: '预设 JSON 缺少有效的 name 字段' }).trim().min(1, '预设 JSON 缺少有效的 name 字段').max(80, '预设名称不能超过 80 个字符'),
  tag: z.string().optional(),
  region: z.string().optional(),
  sourceLabel: z.string().optional(),
  sourceUrl: z.string().optional(),
  verifiedDate: z.string().optional(),
  sensitivityMeta: z.record(z.string(), z.unknown()).optional(),
  peripherals: z.record(z.string(), z.unknown()).optional(),
  links: z.record(z.string(), z.unknown()).optional(),
  history: z.array(z.unknown()).optional(),
  autoApply: z
    .object({
      videoPresetId: z.string().optional(),
      resolutionLabel: z.string().optional(),
      fov: z.coerce.number().finite('FOV 必须是有效数字').min(0, 'FOV 不能小于 0').max(180, 'FOV 不能超过 180').optional(),
      launchOptions: z.string().optional(),
      launchOptionsVerified: z.boolean().optional(),
      hasCustomKeybinds: z.boolean().optional(),
      hasNvidiaPreset: z.boolean().optional(),
    })
    .optional(),
  manualInGame: z.array(ManualSettingItemSchema).optional(),
});

export function parseImportedPresetJson(raw: string): PlayerPresetProfile {
  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(raw);
  } catch {
    throw new Error('JSON 格式错误，无法解析预设文件');
  }
  const result = ImportedPresetSchema.safeParse(parsedRaw);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path?.length ? `（${first.path.join('.')}）` : '';
    throw new Error(`${first?.message || '预设 JSON 校验失败'}${path}`);
  }
  const data = result.data;
  let avatarUrl: string | undefined;
  if (typeof data.avatarUrl === 'string' && /^https?:\/\//i.test(data.avatarUrl.trim())) {
    try {
      avatarUrl = new URL(data.avatarUrl.trim()).href;
    } catch {
      // Ignore malformed optional portraits.
    }
  }
  let sourceUrl: string | undefined;
  if (typeof data.sourceUrl === 'string' && /^https?:\/\//i.test(data.sourceUrl.trim())) {
    try {
      sourceUrl = new URL(data.sourceUrl.trim()).href;
    } catch {
      // Ignore malformed optional links.
    }
  }
  const safeId =
    data.id && data.id.trim()
      ? data.id.trim()
      : `custom_${Date.now()}`;
  return {
    id: safeId,
    avatarUrl,
    name: data.name.trim(),
    tag: data.tag && data.tag.trim() ? data.tag.trim() : '社区导入',
    region: data.region && data.region.trim() ? data.region.trim() : 'CUSTOM',
    sourceLabel: data.sourceLabel ?? '用户导入预设',
    sourceUrl,
    verifiedDate: data.verifiedDate ?? '',
    isCustom: true,
    sensitivityMeta: data.sensitivityMeta as PlayerPresetProfile['sensitivityMeta'],
    peripherals: data.peripherals as PlayerPresetProfile['peripherals'],
    links: data.links as PlayerPresetProfile['links'],
    history: data.history as PlayerPresetProfile['history'],
    autoApply: {
      videoPresetId: (data.autoApply?.videoPresetId as VideoPresetId) || '',
      resolutionLabel: data.autoApply?.resolutionLabel || '',
      fov: data.autoApply?.fov ?? 0,
      launchOptions: data.autoApply?.launchOptions || '',
      launchOptionsVerified: data.autoApply?.launchOptionsVerified === true,
      hasCustomKeybinds: data.autoApply?.hasCustomKeybinds === true,
      hasNvidiaPreset: data.autoApply?.hasNvidiaPreset === true,
    },
    manualInGame: (data.manualInGame ?? []) as ManualSettingItem[],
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
  return { shortName, freshnessWarning, video, resolution, launch, scale, nvidia, available, missing, backups };
}
