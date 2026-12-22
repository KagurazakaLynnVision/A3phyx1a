import builtInPlayers from '../../presets/players.json';
import { VideoPresetId } from './videoPresets';

export type ManualSettingCategory = '游戏内设置' | '鼠标驱动' | 'N卡控制面板';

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

export interface PlayerPresetProfile {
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
    videoPresetId: VideoPresetId;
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
  const safeId =
    typeof data.id === 'string' && data.id.trim()
      ? data.id.trim()
      : `custom_${Date.now()}`;
  return {
    id: safeId,
    name: data.name.trim(),
    tag: typeof data.tag === 'string' && data.tag.trim() ? data.tag.trim() : '社区导入',
    region: typeof data.region === 'string' && data.region.trim() ? data.region.trim() : 'CUSTOM',
    sourceLabel: typeof data.sourceLabel === 'string' ? data.sourceLabel : '用户导入预设',
    sourceUrl: typeof data.sourceUrl === 'string' ? data.sourceUrl : undefined,
    verifiedDate: typeof data.verifiedDate === 'string' ? data.verifiedDate : new Date().toISOString().slice(0, 10),
    isCustom: true,
    sensitivityMeta: data.sensitivityMeta,
    peripherals: data.peripherals,
    links: data.links,
    history: Array.isArray(data.history) ? data.history : undefined,
    autoApply: {
      videoPresetId: (data.autoApply?.videoPresetId as VideoPresetId) || 'ultra_low_skin',
      resolutionLabel: data.autoApply?.resolutionLabel || '1920×1080 (16:9)',
      fov: Number(data.autoApply?.fov) || 110,
      launchOptions: data.autoApply?.launchOptions || '',
      launchOptionsVerified: Boolean(data.autoApply?.launchOptionsVerified),
      hasCustomKeybinds: Boolean(data.autoApply?.hasCustomKeybinds),
      hasNvidiaPreset: Boolean(data.autoApply?.hasNvidiaPreset),
    },
    manualInGame: Array.isArray(data.manualInGame) ? data.manualInGame : [],
  };
}
