import { saveCachedLiquipediaDb } from '../data/liquipediaCache';
import { DEFAULT_CROSSHAIR_CONFIG, normalizeCrosshairConfig, type CrosshairConfig } from '../data/crosshairPresets';
import { isValidWeaponTtk } from './weaponStats';
export { isValidWeaponTtk };
import { Channel, invoke } from '@tauri-apps/api/core';
import { assertFeatureEnabled } from '../config/featureFlags';
import nonamePresetJson from '../../presets/noname.json';
import {
  APP_VERSION,
  UpdateChannel,
  buildChannelEndpoints,
  compareSemver,
} from '../config/endpoints';
import type { LiquipediaDatabase, LiquipediaPlayerEntry } from '../data/liquipediaPlayers';
import { PlayerPresetProfile, saveCachedBuiltinPresets } from '../data/playerPresets';
import { HardwareInfo, VideoConfigMap, NONAME_BASE_CONFIG } from '../data/videoPresets';
import { KeybindPatchEntry } from '../data/keybindPresets';

export interface BackupEntry {
  id: string;
  createdAt: string;
  note: string;
  isInitial?: boolean;
}

export interface VideoConfigState {
  backupWarning?: string | null;
  path: string;
  exists: boolean;
  readOnly: boolean;
  hasInitialBackup: boolean;
  backups: BackupEntry[];
  config: VideoConfigMap;
}

export interface KeybindsState {
  backupWarning?: string | null;
  path: string;
  exists: boolean;
  hasInitialBackup: boolean;
  backups: BackupEntry[];
}

export interface CvarPatchEntry {
  key: string;
  value: string;
}

export interface CurrentMouseFovSettings {
  settingsPath: string;
  profilePath: string;
  settingsExists: boolean;
  profileExists: boolean;
  mouseSensitivity: string | null;
  perScopeEnabled: boolean | null;
  zoomedScalars: Array<string | null>;
  fovScale: string | null;
}

export interface SteamAccount {
  steamId3: string;
  personaName: string;
  vdfPath: string;
  launchOptions: string;
}

export interface MapRotationEntry {
  mode: string;
  currentMap: string;
  currentMapEn: string;
  nextMap: string;
  nextMapEn: string;
  remainingSeconds: number;
}

export interface ServerStatusEntry {
  region: string;
  group: 'EA 登录' | 'Apex 匹配' | '跨平台' | '社区区服';
  status: 'UP' | 'SLOW' | 'DOWN';
  responseTimeMs: number;
}

export interface PlayerTracker {
  name: string;
  value: number;
}

export interface TopLegendStat {
  name: string;
  icon?: string | null;
  kills?: number | null;
  damage?: number | null;
  wins?: number | null;
}

export interface SeasonBadgeInfo {
  name: string;
  season?: string | null;
  tier?: string | null;
  value?: number | null;
}

export interface PlayerSnapshot {
  id?: number;
  uid: string;
  name: string;
  platform: 'PC' | 'PS4' | 'X1' | 'SWITCH';
  level: number;
  rankName: string;
  rankDiv: number;
  rankImg?: string | null;
  rankedSeason?: string | null;
  ladderPos?: number | null;
  topPercent?: number | null;
  rp: number;
  rpDelta: number;
  state: 'offline' | 'lobby' | 'inMatch';
  partyFull?: boolean | null;
  lobbyState?: string | null;
  selectedLegend: string;
  selectedLegendIcon?: string | null;
  trackers: PlayerTracker[];
  topLegends?: TopLegendStat[];
  seasonBadges?: SeasonBadgeInfo[];
  mapName?: string;
  timestamp: string;
}

export type NewMatchRecord = Omit<MatchRecord, 'id'>;

export interface MatchRecord {
  screenshotPath?: string | null;
  id: number;
  timestamp: string;
  mapName: string;
  legend: string;
  rpBefore: number;
  rpAfter: number;
  rpDelta: number;
  killsDelta?: number;
  damageDelta?: number;
  teammates?: string[];
}

export interface MicStatus {
  supported: boolean;
  boosted: boolean;
  volumePercent: number | null;
  muted: boolean | null;
  originalPercent: number | null;
  defaultMicName: string | null;
  defaultMicId: string | null;
  virtualMicFound: boolean;
  virtualMicName: string | null;
  virtualMicSwitched: boolean;
  apoInstalled: boolean;
  apoConfigPath: string | null;
  apoActive: boolean;
  lastError: string | null;
}

export interface ApoBolinParams {
  deviceName: string;
  gainDb: number;
  bassDb: number;
  screamDb: number;
  russianMode: boolean;
  voiceProfile: string;
}

export interface R5InstallInfo {
  cfgPath: string;
  label: string;
  launcherPath?: string | null;
  hasBackup: boolean;
  fileSize: number;
}

export interface R5ServerEntry {
  name: string;
  online: string;
  playersCurrent: number;
  playersMax: number;
  map: string;
  playlist: string;
  description: string;
  region: string;
}

export interface R5EndpointPing {
  label: string;
  host: string;
  latencyMs: number | null;
  ok: boolean;
  error?: string | null;
}

export interface R5ServersResult {
  servers: R5ServerEntry[];
  pings: R5EndpointPing[];
  fetchedAt: string;
  error?: string | null;
}

export interface R5ScanResult {
  installs: R5InstallInfo[];
  officialSensitivity: string | null;
  officialBindCount: number;
  officialFovScale?: string | null;
  officialAdsCount?: number;
  supported: boolean;
}

export interface AutoResConfig {
  width: number;
  height: number;
  restoreOnAltTab: boolean;
}

export interface DisplayResStatus {
  supported: boolean;
  autoEnabled: boolean;
  applied: boolean;
  gameRunning: boolean;
  gameForeground: boolean;
  currentWidth: number;
  currentHeight: number;
  currentHz: number;
  targetWidth: number;
  targetHeight: number;
  restoreOnAltTab: boolean;
  lastError: string | null;
}

export interface NvidiaStatus {
  isNvidia: boolean;
  gpuName: string;
  driverVersion: string | null;
  inspectorAvailable: boolean;
  hasBackup: boolean;
  activeMode: 'unknown' | 'default' | 'noname';
  toolsDir?: string;
}

export interface AppSettings {
  alsApiKey: string;
  workerUrl: string;
  updateChannel: UpdateChannel;
  appUpdateUrl: string;
  presetSyncUrl: string;
  streamersSyncUrl: string;
  liquipediaSyncUrl: string;
  autoCheckUpdatesOnLaunch: boolean;
  autoRefreshIntervalHours: number;
  autoTrackEnabled: boolean;
  autoTrackIntervalSec: number;
  transparentRoundedCorners?: boolean;
  numberStyle?: 'default' | 'serif';
}

export interface StreamersSyncResult {
  total: number;
  updated: boolean;
  error?: string;
}

export interface SinglePlayerRefreshResult {
  entry: LiquipediaPlayerEntry;
  changedFields: string[];
  ok: boolean;
  error?: string;
}

export interface TrackerStatus {
  lastError?: string | null;
  active: boolean;
  uid: string;
  platform: string;
  lastRp: number | null;
  lastPoll: string | null;
  gameRunning: boolean;
}

export interface BiliLiveInfo {
  uid: string;
  uname: string;
  roomId: number;
  liveStatus: 0 | 1 | 2;
  title: string;
  areaName: string;
  online: number;
}

export interface MouseTelemetry {
  connected: boolean;
  model: string;
  vendorId?: number | null;
  productId?: number | null;
  connectionMode: 'wireless' | 'wired' | 'none';
  batteryPercent?: number | null;
  batteryVoltageMv?: number | null;
  charging?: boolean | null;
  dpi?: number | null;
  pollingRateHz?: number | null;
  motionSync?: boolean | null;
  liftOffDistanceMm?: number | null;
  rssiDbm?: number | null;
  linkActive?: boolean | null;
  mouseFirmware?: string | null;
  dongleRfFirmware?: string | null;
  dongleUsbFirmware?: string | null;
  serial?: string | null;
}

export interface KeyboardTelemetry {
  connected: boolean;
  model: string;
  vendorId?: number | null;
  productId?: number | null;
}

export interface PeripheralTelemetryResponse {
  supported: boolean;
  mouse: MouseTelemetry;
  keyboard: KeyboardTelemetry;
  error?: string | null;
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  pubDate: string;
  notes: string;
  downloadUrl: string;
  sha256?: string;
  fallbackUrls?: string[];
  sourceUrl: string;
  status: string;
  error?: string | null;
}

export interface UpdateProgressEvent {
  phase: 'connecting' | 'downloading' | 'verifying' | 'installing' | 'done' | 'error';
  downloaded?: number;
  total?: number;
  percent?: number;
  message?: string;
}

export interface LiquipediaSyncResult {
  fetchedAt: string;
  total: number;
  updated: boolean;
  error?: string;
}

export interface RemotePresetInfo {
  version: string;
  updatedAt: string;
  author: string;
  launchOptions: string;
  fov: number;
  resolution: string;
  crosshair: { r: number; g: number; b: number };
  hasUpdate: boolean;
}

export const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const LS_VIDEOCFG = 'apex-studio-mock-videocfg';
const LS_READONLY = 'apex-studio-mock-readonly';
const LS_BACKUP = 'apex-studio-mock-videocfg-backup';
const LS_BACKUP_LIST = 'apex-studio-mock-videocfg-backups';
const LS_KEYBIND_BACKUP_LIST = 'apex-studio-mock-keybind-backups';
const LS_STEAM = 'apex-studio-mock-steam';

function formatLocalNow(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function makeBackupId(prefix: string): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${prefix}_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}.bak`;
}
const LS_SETTINGS = 'apex-studio-settings';
const LS_LAST_DB_REFRESH = 'apex-studio-last-db-refresh';
const LS_CHANGELOG_CACHE = 'apex-studio-cache-changelog';
const LS_WEAPON_META_CACHE = 'apex-studio-cache-weapon-meta';
const LS_WEAPON_TTK_CACHE = 'apex-studio-cache-weapon-ttk';
const LS_NEWS_CACHE = 'apex-studio-cache-news';
const LS_MOCK_TRACKER = 'apex-studio-mock-tracker';

function hasFields(value: unknown, fields: string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return fields.every(key => {
    const field = (value as Record<string, unknown>)[key];
    return typeof field === 'string' && field.trim().length > 0;
  });
}

function httpUrl(value: unknown) {
  if (typeof value !== 'string') return false;
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

export function isValidNewsData(d: unknown) {
  return hasFields(d, ['updatedAt']) && (d.note === undefined || typeof d.note === 'string')
    && Array.isArray(d.items) && d.items.length > 0
    && d.items.every(i => hasFields(i, ['id', 'title', 'source', 'tag', 'date', 'summary', 'url']) && httpUrl(i.url)
      && ['authorName', 'authorHandle', 'authorAvatar', 'platform', 'originalText', 'image']
        .every(key => i[key] === undefined || typeof i[key] === 'string')
      && (i.verified === undefined || typeof i.verified === 'boolean'))
    && Array.isArray(d.sources)
    && d.sources.every(s => hasFields(s, ['name', 'role', 'url']) && httpUrl(s.url));
}

export function isValidWeaponMeta(d: unknown) {
  return hasFields(d, ['season', 'updatedAt']) && (d.dataNote === undefined || typeof d.dataNote === 'string')
    && Array.isArray(d.tiers) && d.tiers.length > 0
    && d.tiers.every(t => hasFields(t, ['tier', 'label']) && Array.isArray(t.weapons)
      && t.weapons.every(w => hasFields(w, ['name', 'category', 'pickRate', 'trend', 'summary'])
        && ['up', 'down', 'steady'].includes(String(w.trend))))
    && Array.isArray(d.carePackage) && d.carePackage.every(c => hasFields(c, ['name', 'note']));
}

export function isValidChangelog(d: unknown) {
  return Array.isArray(d) && d.length > 0
    && d.every(e => hasFields(e, ['version', 'label', 'date', 'title'])
      && /^v?\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(String(e.version))
      && Array.isArray(e.items) && e.items.every(i => typeof i === 'string'));
}

const hotValidators = {
  news: isValidNewsData,
  weaponMeta: isValidWeaponMeta,
  weaponTtk: isValidWeaponTtk,
  changelog: isValidChangelog,
};
type HotKey = keyof typeof hotValidators;

function olderThan(key: HotKey, candidate: unknown, baseline: unknown) {
  if (key === 'changelog') {
    const tuple = (value: unknown) => (value as { version: string }[])[0].version
      .replace(/^v/, '').split(/[-+]/)[0].split('.').map(Number);
    const a = tuple(candidate);
    const b = tuple(baseline);
    return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) < 0;
  }
  type Dated = { updatedAt: string; items?: unknown[] };
  const a = candidate as Dated;
  const b = baseline as Dated;
  const date = (d: Dated) => String(d.updatedAt ?? (d as { sourceUpdatedAt?: string }).sourceUpdatedAt ?? '').trim().replaceAll('/', '-').replace(' ', 'T');
  return date(a) < date(b) || (key === 'news' && date(a) === date(b)
    && (a.items?.length ?? 0) < (b.items?.length ?? 0));
}

function hotCacheKey(key: HotKey): string {
  if (key === 'changelog') return LS_CHANGELOG_CACHE;
  if (key === 'weaponMeta') return LS_WEAPON_META_CACHE;
  if (key === 'weaponTtk') return LS_WEAPON_TTK_CACHE;
  return LS_NEWS_CACHE;
}

export function loadCachedHotJson<T>(key: HotKey, fallback: T, validate = hotValidators[key]): T {
  const lsKey = hotCacheKey(key);
  try {
    const raw = localStorage.getItem(lsKey);
    if (raw === null) return fallback;
    const parsed = JSON.parse(raw);
    if (validate(parsed)) return fallback && olderThan(key, parsed, fallback) ? fallback : parsed;
  } catch {
    // Corrupt JSON or inaccessible storage.
  }
  try { localStorage.removeItem(lsKey); } catch { /* Storage disabled */ }
  return fallback;
}

export function saveCachedHotJson<T>(key: HotKey, value: T): void {
  const lsKey = hotCacheKey(key);
  try {
    localStorage.setItem(lsKey, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

export function loadLastDbRefreshAt(): number {
  const n = Number(localStorage.getItem(LS_LAST_DB_REFRESH));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function saveLastDbRefreshAt(ts: number = Date.now()): void {
  localStorage.setItem(LS_LAST_DB_REFRESH, String(ts));
}
const LS_NVIDIA_MODE = 'apex-studio-mock-nvidia-mode';
const LS_HISTORY = 'apex-studio-mock-match-history';
const LS_ACTIVE_SQUAD = 'apex-studio-mock-active-squad';
const historyKey = (platform?: string, uid?: string) =>
  platform && uid ? `${LS_HISTORY}:${platform}:${uid}` : LS_HISTORY;
const activeSquadKey = (platform?: string, uid?: string) =>
  platform && uid ? `${LS_ACTIVE_SQUAD}:${platform.trim()}:${uid.trim()}` : LS_ACTIVE_SQUAD;
const MARKER_MAP_NAMES = new Set(['初始基准点', '段位基线同步', '赛季重置']);
function normalizeTeammatesList(list: string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const name = raw.trim();
    if (name && !out.includes(name)) {
      out.push(name);
      if (out.length >= 2) break;
    }
  }
  return out;
}
const LS_SAVED_PLAYERS = 'apex-studio-saved-players';

const MAP_CN: Record<string, string> = {
  "World's Edge": '世界尽头',
  'Storm Point': '风暴点',
  'Olympus': '奥林匹斯',
  'Broken Moon': '破碎月球',
  "Kings Canyon": '诸王峡谷',
  'E-District': '电流区',
  'Skull Town': '骷髅镇',
  'Habitat 4': '栖息地 4',
  'Wattsons Pylon': '沃特森塔',
};

const RANK_CN: Record<string, string> = {
  Rookie: '菜鸟',
  Bronze: '青铜',
  Silver: '白银',
  Gold: '黄金',
  Platinum: '铂金',
  Diamond: '钻石',
  Master: '大师',
  'Apex Predator': '猎杀者',
};

export function translateMap(en: string): string {
  return MAP_CN[en] ?? en;
}

export function translateRank(en: string): string {
  return RANK_CN[en] ?? en;
}

const DEFAULT_ENDPOINTS = buildChannelEndpoints('jsdelivr', '');

export const DEFAULT_SETTINGS: AppSettings = {
  alsApiKey: '',
  workerUrl: '',
  updateChannel: 'jsdelivr',
  appUpdateUrl: DEFAULT_ENDPOINTS.appManifestUrl,
  presetSyncUrl: DEFAULT_ENDPOINTS.nonamePresetUrl,
  streamersSyncUrl: DEFAULT_ENDPOINTS.streamersPresetUrl,
  liquipediaSyncUrl: DEFAULT_ENDPOINTS.liquipediaDbUrl,
  autoCheckUpdatesOnLaunch: true,
  autoRefreshIntervalHours: 12,
  autoTrackEnabled: true,
  autoTrackIntervalSec: 45,
  transparentRoundedCorners: true,
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(LS_SETTINGS);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(next: AppSettings): void {
  localStorage.setItem(LS_SETTINGS, JSON.stringify(next));
}

export const DEFAULT_MATCH_HISTORY: MatchRecord[] = [
  { id: 1, timestamp: '12-21 19:15', mapName: '电流区', legend: '艾什', rpBefore: 9820, rpAfter: 9884, rpDelta: 64, killsDelta: 3, damageDelta: 1120 },
  { id: 2, timestamp: '12-21 19:42', mapName: '电流区', legend: '艾什', rpBefore: 9884, rpAfter: 9844, rpDelta: -40, killsDelta: 0, damageDelta: 310 },
  { id: 3, timestamp: '12-21 20:09', mapName: '世界尽头', legend: '探路者', rpBefore: 9844, rpAfter: 10002, rpDelta: 158, killsDelta: 5, damageDelta: 1840 },
  { id: 4, timestamp: '12-21 20:36', mapName: '世界尽头', legend: '探路者', rpBefore: 10002, rpAfter: 9972, rpDelta: -30, killsDelta: 1, damageDelta: 490 },
  { id: 5, timestamp: '12-21 21:05', mapName: '世界尽头', legend: '艾什', rpBefore: 9972, rpAfter: 10125, rpDelta: 153, killsDelta: 4, damageDelta: 1620 },
  { id: 6, timestamp: '12-22 10:28', mapName: '风暴点', legend: '罗芭', rpBefore: 10125, rpAfter: 10217, rpDelta: 92, killsDelta: 2, damageDelta: 1080 },
  { id: 7, timestamp: '12-22 11:04', mapName: '风暴点', legend: '艾什', rpBefore: 10217, rpAfter: 10320, rpDelta: 103, killsDelta: 4, damageDelta: 1535 },
];

export interface SavedPlayer {
  uid: string;
  name: string;
  platform: 'PC' | 'PS4' | 'X1' | 'SWITCH';
  label?: string;
}

export function loadSavedPlayers(): SavedPlayer[] {
  try {
    const raw = localStorage.getItem(LS_SAVED_PLAYERS);
    if (!raw) {
      return [
        { uid: '2059735707', name: 'iHateTheWorld', platform: 'PC', label: '无名参考' },
      ];
    }
    const parsed = JSON.parse(raw) as SavedPlayer[];
    const cleaned = parsed.filter((p) => p.uid !== '1011154225845' && p.name !== 'Kisssshot');
    if (cleaned.length !== parsed.length) {
      localStorage.setItem(LS_SAVED_PLAYERS, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return [];
  }
}

export function saveSavedPlayers(list: SavedPlayer[]): void {
  localStorage.setItem(LS_SAVED_PLAYERS, JSON.stringify(list));
}

export interface DetectedProcessItem {
  processName: string;
  category: string;
  impact: 'high' | 'medium' | 'low';
  count: number;
  memoryMb: number;
  title: string;
  advice: string;
  settingUri?: string;
}

export interface SystemTweaksStatus {
  supported: boolean;
  hasBackup: boolean;
  backupDate: string | null;
  gameDvrEnabled: number | null;
  appCaptureEnabled: number | null;
  autoGameModeEnabled: number | null;
}

const previewOriginal: SystemTweaksStatus = {
  supported: true, hasBackup: false, backupDate: null,
  gameDvrEnabled: 1, appCaptureEnabled: 1, autoGameModeEnabled: null,
};
let previewTweaks = previewOriginal;

export type DebloatState = 'on' | 'off' | 'unset' | 'mixed' | 'unavailable';
export type DebloatId =
  | 'advertising_id' | 'start_bing_search' | 'start_recommendations' | 'taskbar_widgets'
  | 'taskbar_chat' | 'content_delivery_suggestions' | 'background_apps' | 'tailored_experiences';

export interface DebloatStatus {
  supported: boolean;
  backupDate: string | null;
  states: Partial<Record<DebloatId, DebloatState>>;
  warnings: string[];
}

const previewDebloatOriginal: DebloatStatus = {
  supported: true, backupDate: null, warnings: [],
  states: {
    advertising_id: 'on', start_bing_search: 'mixed', start_recommendations: 'on',
    taskbar_widgets: 'on', taskbar_chat: 'unset', content_delivery_suggestions: 'mixed',
    background_apps: 'on', tailored_experiences: 'off',
  },
};
let previewDebloat = previewDebloatOriginal;

export type LatencyTweakState = 'optimized' | 'default' | 'mixed' | 'unavailable';
export type LatencyTweakId =
  | 'mouse_raw_precision'
  | 'windowed_game_optimizations'
  | 'game_dvr_fse_disable';

export interface LatencyTweaksStatus {
  supported: boolean;
  backupDate: string | null;
  states: Partial<Record<LatencyTweakId, LatencyTweakState>>;
  warnings: string[];
}

const previewLatencyOriginal: LatencyTweaksStatus = {
  supported: true,
  backupDate: null,
  warnings: [],
  states: {
    mouse_raw_precision: 'default',
    windowed_game_optimizations: 'default',
    game_dvr_fse_disable: 'default',
  },
};
let previewLatency = previewLatencyOriginal;

export interface ServerLatencyResult {
  id: string;
  name: string;
  regionGroup: string;
  category?: 'ea' | 'region';
  host: string;
  minMs: number | null;
  avgMs: number | null;
  jitterMs: number | null;
  lossPct: number;
  status: 'good' | 'fair' | 'poor' | 'timeout';
  probeMethod: 'tcp' | 'http';
}

// Keep in sync with src-tauri/src/ping.rs.
const latencyTargets = [
  ['ea-stryder', 'Apex 大厅匹配网关', 'EA-Lobby', 'ea', 'r5-crossplay.r5prod.stryder.respawn.com'],
  ['ea-accounts', 'EA 账号登录网关', 'EA-Auth', 'ea', 'accounts.ea.com'],
  ['ea-signin', 'EA 身份认证服务', 'EA-Auth', 'ea', 'signin.ea.com'],
  ['ea-gateway', 'EA 核心接口网关', 'EA-API', 'ea', 'gateway.ea.com'],
  ['tokyo', '东京 (Tokyo)', 'APAC-N', 'region', 'gamelift.ap-northeast-1.amazonaws.com'],
  ['hongkong', 'Hong Kong, China (中国香港)', 'APAC-S', 'region', 'dynamodb.ap-east-1.amazonaws.com'],
  ['singapore', '新加坡 (Singapore)', 'APAC-S', 'region', 'gamelift.ap-southeast-1.amazonaws.com'],
  ['seoul', '首尔 (Seoul)', 'APAC-N', 'region', 'gamelift.ap-northeast-2.amazonaws.com'],
  ['sydney', '悉尼 (Sydney)', 'APAC-S', 'region', 'gamelift.ap-southeast-2.amazonaws.com'],
  ['oregon', '俄勒冈 (Oregon)', 'NA', 'region', 'gamelift.us-west-2.amazonaws.com'],
  ['virginia', '弗吉尼亚 (Virginia)', 'NA', 'region', 'gamelift.us-east-1.amazonaws.com'],
  ['frankfurt', '法兰克福 (Frankfurt)', 'EMEA', 'region', 'gamelift.eu-central-1.amazonaws.com'],
  ['london', '伦敦 (London)', 'EMEA', 'region', 'gamelift.eu-west-2.amazonaws.com'],
  ['saopaulo', '圣保罗 (São Paulo)', 'SA', 'region', 'gamelift.sa-east-1.amazonaws.com'],
] as const;

async function httpSample(host: string): Promise<number | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 3000);
  try {
    const start = performance.now();
    await fetch(`https://${host}/`, {
      mode: 'no-cors', cache: 'no-store', signal: controller.signal,
    });
    return performance.now() - start;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

async function probeHttpRegion([id, name, regionGroup, category, host]: typeof latencyTargets[number]): Promise<ServerLatencyResult> {
  await httpSample(host); // Warm up DNS and TLS outside the measured samples.
  const samples = [await httpSample(host), await httpSample(host)].filter((ms): ms is number => ms !== null);
  const avgMs = samples.length ? Math.round(samples.reduce((a, b) => a + b) / samples.length) : null;
  const [good, fair] = category === 'ea' ? [150, 300] : [65, 130];
  return {
    id, name, regionGroup, category, host, avgMs,
    minMs: samples.length ? Math.round(Math.min(...samples)) : null,
    jitterMs: samples.length ? Math.round(Math.max(...samples) - Math.min(...samples)) : null,
    lossPct: (2 - samples.length) * 50,
    status: avgMs === null ? 'timeout' : avgMs <= good ? 'good' : avgMs <= fair ? 'fair' : 'poor',
    probeMethod: 'http',
  };
}

export type DisplayColorProfile = Omit<import('../data/displayColorPresets').DisplayColorParams, 'sharpness'> & {
  presetId: string;
  useNvidiaDvc?: boolean;
};

export interface RecoveryFailure {
  kind: string;
  target: string;
  reason: string;
  manualSteps: string;
}

export interface RecoveryReport {
  attempted: boolean;
  hasIssues: boolean;
  restoredCount: number;
  remainingCount: number;
  stateFilePath?: string | null;
  corruptedStateError?: string | null;
  failures: RecoveryFailure[];
  manualInstructions: string[];
}

export interface DisplayFilterStatus {
  activePresetId: string;
  supported: boolean;
  applied: boolean;
  autoEnabled: boolean;
  gameRunning: boolean;
  lastError: string | null;
  dvcSupported?: boolean;
  dvcApplied?: boolean;
  dvcCurrent?: number | null;
  dvcLastError?: string | null;
}

async function displayFilter(command: string, args?: { enabled?: boolean; profile: DisplayColorProfile }): Promise<DisplayFilterStatus> {
  if (isTauri()) return invoke<DisplayFilterStatus>(command, args);
  return {
    activePresetId: '',
    supported: false,
    applied: false,
    autoEnabled: false,
    gameRunning: false,
    lastError: null,
    dvcSupported: false,
    dvcApplied: false,
    dvcCurrent: null,
    dvcLastError: null,
  };
}

export interface CrosshairStatus {
  supported: boolean;
  config: CrosshairConfig;
  visible: boolean;
  lastError: string | null;
}

export interface CrosshairMonitor {
  index: number;
  primary: boolean;
  left: number;
  top: number;
  width: number;
  height: number;
}

let previewCrosshair: CrosshairStatus = {
  supported: false, config: DEFAULT_CROSSHAIR_CONFIG, visible: false, lastError: null,
};

export interface DuckEvent {
  ready?: boolean;
  ended?: boolean;
  error?: string;
  lines?: string[];
  exited?: boolean;
}

export const bridge = {
  async getSystemRestoreReport(): Promise<RecoveryReport | null> {
    if (!isTauri()) return null;
    return invoke<RecoveryReport>('get_system_restore_report');
  },
  async startAutoDuck(onEvent: (event: DuckEvent) => void): Promise<void> {
    if (!isTauri()) return onEvent({ ready: true });
    const events = new Channel<DuckEvent>();
    events.onmessage = onEvent;
    return invoke('start_auto_duck', { events });
  },
  async stopAutoDuck(): Promise<void> {
    if (isTauri()) await invoke('stop_auto_duck');
  },
  async setAutoDuck(percent: number | null, chime: boolean): Promise<void> {
    if (isTauri()) await invoke('set_auto_duck', { percent, chime });
  },
  async exportOverlay(kind: 'avatar' | 'gamepad', html: string): Promise<string> {
    if (isTauri()) return invoke('export_overlay', { kind, html });
    const link = document.createElement('a');
    link.download = `apex-${kind}.html`;
    link.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    return '';
  },
  async getCrosshairStatus(): Promise<CrosshairStatus> {
    return isTauri() ? invoke('get_crosshair_status') : previewCrosshair;
  },
  async setCrosshairConfig(config: CrosshairConfig): Promise<CrosshairStatus> {
    const normalized = normalizeCrosshairConfig(config);
    if (isTauri()) return invoke('set_crosshair_config', { config: normalized });
    previewCrosshair = { ...previewCrosshair, config: { ...normalized, enabled: false } };
    return previewCrosshair;
  },
  async setCrosshairEnabled(enabled: boolean): Promise<CrosshairStatus> {
    return isTauri() ? invoke('set_crosshair_enabled', { enabled }) : previewCrosshair;
  },
  async listCrosshairMonitors(): Promise<CrosshairMonitor[]> {
    return isTauri() ? invoke('list_crosshair_monitors') : [];
  },
  getDisplayFilterStatus: () => displayFilter('get_display_filter_status'),
  async applyDisplayColorFilter(profile: DisplayColorProfile): Promise<DisplayFilterStatus> {
    assertFeatureEnabled('displayColorFilter');
    return displayFilter('apply_display_color_filter', { profile });
  },
  restoreDisplayFilter: () => displayFilter('restore_display_filter'),
  async setDisplayFilterAuto(enabled: boolean, profile: DisplayColorProfile): Promise<DisplayFilterStatus> {
    if (enabled) assertFeatureEnabled('displayColorFilter');
    return displayFilter('set_display_filter_auto', { enabled, profile });
  },

  async probeServerLatency(): Promise<ServerLatencyResult[]> {
    if (isTauri()) return invoke<ServerLatencyResult[]>('probe_server_latency');
    return Promise.all(latencyTargets.map(probeHttpRegion));
  },

  async scanRunningBloatware(): Promise<DetectedProcessItem[]> {
    return isTauri() ? invoke<DetectedProcessItem[]>('scan_running_bloatware') : [];
  },

  async openWindowsSetting(uri: string): Promise<void> {
    if (!isTauri()) throw new Error('网页预览无法打开设置，请使用 Windows 桌面端');
    await invoke('open_windows_setting', { uri });
  },

  async getSystemTweaksStatus(): Promise<SystemTweaksStatus> {
    return isTauri() ? invoke<SystemTweaksStatus>('get_system_tweaks_status') : previewTweaks;
  },

  async applySafeSystemTweaks(): Promise<SystemTweaksStatus> {
    assertFeatureEnabled('systemTweaksAndRegistry');
    if (isTauri()) return invoke<SystemTweaksStatus>('apply_safe_system_tweaks');
    previewTweaks = {
      supported: true, hasBackup: true, backupDate: previewTweaks.backupDate ?? new Date().toISOString(),
      gameDvrEnabled: 0, appCaptureEnabled: 0, autoGameModeEnabled: 1,
    };
    return previewTweaks;
  },

  async restoreSafeSystemTweaks(): Promise<SystemTweaksStatus> {
    if (isTauri()) return invoke<SystemTweaksStatus>('restore_safe_system_tweaks');
    if (!previewTweaks.hasBackup) throw new Error('没有可还原的备份');
    previewTweaks = previewOriginal;
    return previewTweaks;
  },

  async getDebloatStatus(): Promise<DebloatStatus> {
    return isTauri() ? invoke<DebloatStatus>('get_debloat_status') : previewDebloat;
  },

  async applySafeDebloatTweaks(selected: DebloatId[]): Promise<DebloatStatus> {
    assertFeatureEnabled('systemTweaksAndRegistry');
    if (isTauri()) return invoke<DebloatStatus>('apply_safe_debloat_tweaks', { selected });
    if (!selected.length || selected.some(id => !Object.hasOwn(previewDebloat.states, id))) {
      throw new Error('请选择有效的降噪项');
    }
    if (selected.every(id => previewDebloat.states[id] === 'off')) return previewDebloat;
    const states = { ...previewDebloat.states };
    for (const id of selected) states[id] = 'off';
    previewDebloat = { ...previewDebloat, states, backupDate: previewDebloat.backupDate ?? new Date().toISOString() };
    return previewDebloat;
  },

  async restoreSafeDebloatTweaks(): Promise<DebloatStatus> {
    if (isTauri()) return invoke<DebloatStatus>('restore_safe_debloat_tweaks');
    if (!previewDebloat.backupDate) throw new Error('没有可还原的降噪备份');
    previewDebloat = previewDebloatOriginal;
    return previewDebloat;
  },

  async getLatencyTweaksStatus(): Promise<LatencyTweaksStatus> {
    return isTauri() ? invoke<LatencyTweaksStatus>('get_latency_tweaks_status') : previewLatency;
  },

  async applySafeLatencyTweaks(selected: LatencyTweakId[]): Promise<LatencyTweaksStatus> {
    assertFeatureEnabled('systemTweaksAndRegistry');
    if (isTauri()) return invoke<LatencyTweaksStatus>('apply_safe_latency_tweaks', { selected });
    if (!selected.length || selected.some(id => !Object.hasOwn(previewLatency.states, id))) {
      throw new Error('请选择有效的低延迟优化项');
    }
    if (selected.every(id => previewLatency.states[id] === 'optimized')) return previewLatency;
    const states = { ...previewLatency.states };
    for (const id of selected) states[id] = 'optimized';
    previewLatency = {
      ...previewLatency,
      states,
      backupDate: previewLatency.backupDate ?? new Date().toISOString(),
    };
    return previewLatency;
  },

  async restoreSafeLatencyTweaks(): Promise<LatencyTweaksStatus> {
    if (isTauri()) return invoke<LatencyTweaksStatus>('restore_safe_latency_tweaks');
    if (!previewLatency.backupDate) throw new Error('没有可还原的低延迟备份');
    previewLatency = previewLatencyOriginal;
    return previewLatency;
  },

  async getHardwareInfo(): Promise<HardwareInfo> {
    if (isTauri()) {
      return invoke<HardwareInfo>('get_hardware_info');
    }
    return {
      cpu: 'AMD Ryzen 7 7800X3D (预览模拟)',
      gpu: 'NVIDIA GeForce RTX 4070 Ti Super',
      vramGb: 16,
      ramGb: 32,
      monitorWidth: 2560,
      monitorHeight: 1440,
      refreshRate: 240,
      maxRefreshRate: 240,
      isNvidia: true,
      isLaptop: false,
    };
  },

  async getVideoConfigState(): Promise<VideoConfigState> {
    if (isTauri()) {
      return invoke<VideoConfigState>('get_videoconfig_state');
    }
    const raw = localStorage.getItem(LS_VIDEOCFG);
    const config: VideoConfigMap = raw ? JSON.parse(raw) : { ...NONAME_BASE_CONFIG };
    const readOnly = localStorage.getItem(LS_READONLY) !== '0';
    let backups: BackupEntry[] = [];
    try {
      const listRaw = localStorage.getItem(LS_BACKUP_LIST);
      if (listRaw) backups = JSON.parse(listRaw);
    } catch {
      backups = [];
    }
    const hasInitialBackup = backups.some((b) => b.isInitial) || Boolean(localStorage.getItem(LS_BACKUP));
    return {
      path: 'C:\\Users\\Demo\\Saved Games\\Respawn\\Apex\\local\\videoconfig.txt',
      exists: true,
      readOnly,
      hasInitialBackup,
      backups,
      config,
    };
  },

  async backupVideoConfigNow(note = '手动备份画质配置'): Promise<VideoConfigState> {
    if (isTauri()) {
      return invoke<VideoConfigState>('backup_videoconfig_now', { note });
    }
    const current = localStorage.getItem(LS_VIDEOCFG) ?? JSON.stringify(NONAME_BASE_CONFIG);
    const listRaw = localStorage.getItem(LS_BACKUP_LIST);
    const backups: (BackupEntry & { payload?: string })[] = listRaw ? JSON.parse(listRaw) : [];
    const entry = {
      id: makeBackupId('videoconfig'),
      createdAt: formatLocalNow(),
      note,
      isInitial: false,
      payload: current,
    };
    const next = [entry, ...backups].slice(0, 30);
    localStorage.setItem(LS_BACKUP_LIST, JSON.stringify(next));
    return this.getVideoConfigState();
  },

  async applyVideoConfig(config: VideoConfigMap, setReadOnly: boolean, preserveAudioGamma: boolean): Promise<VideoConfigState> {
    if (isTauri()) {
      return invoke<VideoConfigState>('apply_videoconfig', {
        config,
        setReadOnly,
        preserveAudioGamma,
      });
    }
    const current = localStorage.getItem(LS_VIDEOCFG) ?? JSON.stringify(NONAME_BASE_CONFIG);
    const listRaw = localStorage.getItem(LS_BACKUP_LIST);
    const backups: (BackupEntry & { payload?: string })[] = listRaw ? JSON.parse(listRaw) : [];
    if (!localStorage.getItem(LS_BACKUP)) {
      localStorage.setItem(LS_BACKUP, current);
      backups.unshift({
        id: 'videoconfig.initial.bak',
        createdAt: formatLocalNow(),
        note: '首次原始备份（受保护）',
        isInitial: true,
        payload: current,
      });
    }
    backups.unshift({
      id: makeBackupId('videoconfig'),
      createdAt: formatLocalNow(),
      note: '应用画质预设前自动备份',
      isInitial: false,
      payload: current,
    });
    localStorage.setItem(LS_BACKUP_LIST, JSON.stringify(backups.slice(0, 30)));
    let next = { ...config };
    if (preserveAudioGamma) {
      const prevRaw = localStorage.getItem(LS_VIDEOCFG);
      if (prevRaw) {
        const prev = JSON.parse(prevRaw) as VideoConfigMap;
        if (prev['setting.sound_volume']) next['setting.sound_volume'] = prev['setting.sound_volume'];
        if (prev['setting.gamma']) next['setting.gamma'] = prev['setting.gamma'];
      }
    }
    localStorage.setItem(LS_VIDEOCFG, JSON.stringify(next));
    localStorage.setItem(LS_READONLY, setReadOnly ? '1' : '0');
    return this.getVideoConfigState();
  },

  async restoreVideoConfigById(backupId: string): Promise<VideoConfigState> {
    if (isTauri()) {
      return invoke<VideoConfigState>('restore_videoconfig_by_id', { backupId });
    }
    const listRaw = localStorage.getItem(LS_BACKUP_LIST);
    const backups: (BackupEntry & { payload?: string })[] = listRaw ? JSON.parse(listRaw) : [];
    const target = backups.find((b) => b.id === backupId);
    if (target?.payload) {
      localStorage.setItem(LS_VIDEOCFG, target.payload);
      localStorage.setItem(LS_READONLY, '1');
    } else if (backupId === 'videoconfig.initial.bak') {
      const backup = localStorage.getItem(LS_BACKUP);
      if (backup) localStorage.setItem(LS_VIDEOCFG, backup);
    }
    return this.getVideoConfigState();
  },

  async restoreVideoConfigBackup(): Promise<VideoConfigState> {
    if (isTauri()) {
      return invoke<VideoConfigState>('restore_videoconfig_backup');
    }
    return this.restoreVideoConfigById('videoconfig.initial.bak');
  },

  async getKeybindsState(): Promise<KeybindsState> {
    if (isTauri()) {
      return invoke<KeybindsState>('get_keybinds_state');
    }
    let backups: BackupEntry[] = [];
    try {
      const listRaw = localStorage.getItem(LS_KEYBIND_BACKUP_LIST);
      if (listRaw) backups = JSON.parse(listRaw);
    } catch {
      backups = [];
    }
    return {
      path: 'C:\\Users\\Demo\\Saved Games\\Respawn\\Apex\\local\\settings.cfg',
      exists: true,
      hasInitialBackup: backups.some((b) => b.isInitial),
      backups,
    };
  },

  async backupKeybindsNow(note = '手动备份键位'): Promise<KeybindsState> {
    if (isTauri()) {
      return invoke<KeybindsState>('backup_keybinds_now', { note });
    }
    const listRaw = localStorage.getItem(LS_KEYBIND_BACKUP_LIST);
    const backups: BackupEntry[] = listRaw ? JSON.parse(listRaw) : [];
    const entry: BackupEntry = {
      id: makeBackupId('settings'),
      createdAt: formatLocalNow(),
      note,
      isInitial: backups.length === 0,
    };
    localStorage.setItem(LS_KEYBIND_BACKUP_LIST, JSON.stringify([entry, ...backups].slice(0, 30)));
    return this.getKeybindsState();
  },

  async applyKeybinds(entries: KeybindPatchEntry[]): Promise<KeybindsState> {
    if (isTauri()) {
      return invoke<KeybindsState>('apply_keybinds', { entries });
    }
    const listRaw = localStorage.getItem(LS_KEYBIND_BACKUP_LIST);
    const backups: BackupEntry[] = listRaw ? JSON.parse(listRaw) : [];
    if (!backups.some((b) => b.isInitial)) {
      backups.unshift({
        id: 'settings.initial.bak',
        createdAt: formatLocalNow(),
        note: '首次原始键位备份（受保护）',
        isInitial: true,
      });
    }
    backups.unshift({
      id: makeBackupId('settings'),
      createdAt: formatLocalNow(),
      note: '套用无名键位前自动备份',
      isInitial: false,
    });
    localStorage.setItem(LS_KEYBIND_BACKUP_LIST, JSON.stringify(backups.slice(0, 30)));
    return this.getKeybindsState();
  },

  async restoreKeybindsById(backupId: string): Promise<KeybindsState> {
    if (isTauri()) {
      return invoke<KeybindsState>('restore_keybinds_by_id', { backupId });
    }
    return this.getKeybindsState();
  },

  async readMouseFovSettings(): Promise<CurrentMouseFovSettings> {
    if (!isTauri()) throw new Error('网页预览无法读取 Apex 配置，请使用桌面端');
    return invoke<CurrentMouseFovSettings>('read_mouse_fov_settings');
  },

  async applyAdsScalars(entries: CvarPatchEntry[]): Promise<KeybindsState> {
    if (!isTauri()) throw new Error('网页预览无法写入 settings.cfg，请使用桌面端');
    return invoke<KeybindsState>('apply_ads_scalars', { entries });
  },

  async setVideoConfigReadOnly(readOnly: boolean): Promise<boolean> {
    if (isTauri()) {
      return invoke<boolean>('set_videoconfig_readonly', { readOnly });
    }
    localStorage.setItem(LS_READONLY, readOnly ? '1' : '0');
    return readOnly;
  },

  async listSteamAccounts(): Promise<{ accounts: SteamAccount[]; steamRunning: boolean }> {
    if (isTauri()) {
      return invoke<{ accounts: SteamAccount[]; steamRunning: boolean }>('list_steam_accounts');
    }
    const savedLaunch = localStorage.getItem(LS_STEAM) ?? nonamePresetJson.launchOptions;
    return {
      steamRunning: true,
      accounts: [
        {
          steamId3: '1122334455',
          personaName: '演示 Steam 账号',
          vdfPath: 'C:\\Program Files (x86)\\Steam\\userdata\\1122334455\\config\\localconfig.vdf',
          launchOptions: savedLaunch,
        },
      ],
    };
  },

  async applySteamLaunchOptions(steamId3: string, launchOptions: string, restartSteam: boolean): Promise<string> {
    if (isTauri()) {
      return invoke<string>('apply_steam_launch_options', {
        steamId3,
        launchOptions,
        restartSteam,
      });
    }
    localStorage.setItem(LS_STEAM, launchOptions);
    return restartSteam
      ? '预览模式：已模拟安全关闭 Steam → 写入 localconfig.vdf → 重启 Steam。'
      : '预览模式：已保存启动项至本地预览状态。';
  },

  async getMapAndServers(settings: AppSettings): Promise<{
    maps: MapRotationEntry[];
    servers: ServerStatusEntry[];
    live: boolean;
    error?: string;
  }> {
    const error = '地图或服务器请求失败，请检查网络、ALS Key 或代理状态';
    if (isTauri()) {
      try {
        return await invoke('get_map_and_servers', {
          apiKey: settings.alsApiKey,
          workerUrl: settings.workerUrl,
        });
      } catch {
        return { maps: [], servers: [], live: false, error };
      }
    }

    const endpointBase = settings.workerUrl.trim().replace(/\/$/, '');
    const apiKey = settings.alsApiKey.trim();
    if (endpointBase || apiKey) {
      try {
        const mapUrl = endpointBase
          ? `${endpointBase}/maprotation`
          : `https://api.mozambiquehe.re/maprotation?version=2&auth=${encodeURIComponent(apiKey)}`;
        const srvUrl = endpointBase
          ? `${endpointBase}/servers`
          : `https://api.mozambiquehe.re/servers?auth=${encodeURIComponent(apiKey)}`;

        const signal = AbortSignal.timeout(12_000);
        const [mr, sr] = await Promise.all([fetch(mapUrl, { signal }), fetch(srvUrl, { signal })]);
        if (mr.ok && sr.ok) {
          const md = await mr.json();
          const sd = await sr.json();
          if (!md?.battle_royale?.current?.map || !sd || sd.Error) throw new Error(error);
          const maps: MapRotationEntry[] = [
            {
              mode: '匹配模式',
              currentMap: translateMap(md.battle_royale?.current?.map ?? 'Unknown'),
              currentMapEn: md.battle_royale?.current?.map ?? 'Unknown',
              nextMap: translateMap(md.battle_royale?.next?.map ?? 'Unknown'),
              nextMapEn: md.battle_royale?.next?.map ?? 'Unknown',
              remainingSeconds: md.battle_royale?.current?.remainingSecs ?? 0,
            },
            {
              mode: '排位模式',
              currentMap: translateMap(md.ranked?.current?.map ?? 'Unknown'),
              currentMapEn: md.ranked?.current?.map ?? 'Unknown',
              nextMap: translateMap(md.ranked?.next?.map ?? 'Unknown'),
              nextMapEn: md.ranked?.next?.map ?? 'Unknown',
              remainingSeconds: md.ranked?.current?.remainingSecs ?? 0,
            },
            {
              mode: '混战 / 限时模式',
              currentMap: translateMap(md.ltm?.current?.map ?? 'Unknown'),
              currentMapEn: md.ltm?.current?.map ?? 'Unknown',
              nextMap: translateMap(md.ltm?.next?.map ?? 'Unknown'),
              nextMapEn: md.ltm?.next?.map ?? 'Unknown',
              remainingSeconds: md.ltm?.current?.remainingSecs ?? 0,
            },
          ];

          const servers: ServerStatusEntry[] = [];
          const pickRegion = (obj: Record<string, { Status?: string; ResponseTime?: number }> | undefined, group: ServerStatusEntry['group']) => {
            if (!obj) return;
            for (const [k, v] of Object.entries(obj)) {
              const st = v?.Status === 'UP' ? 'UP' : v?.Status === 'SLOW' ? 'SLOW' : 'DOWN';
              servers.push({ region: k, group, status: st, responseTimeMs: v?.ResponseTime ?? 0 });
            }
          };
          pickRegion(sd.EA_accounts, 'EA 登录');
          pickRegion(sd.ApexOauth_Steam, 'Apex 匹配');
          pickRegion(sd.ApexOauth_Crossplay, '跨平台');
          return { maps, servers: servers.slice(0, 12), live: true };
        }
      } catch {
        // Only unconfigured clients should see demo data.
      }
      return { maps: [], servers: [], live: false, error };
    }

    return {
      live: false,
      maps: [
        { mode: '匹配模式', currentMap: '世界尽头', currentMapEn: "World's Edge", nextMap: '风暴点', nextMapEn: 'Storm Point', remainingSeconds: 3167 },
        { mode: '排位模式', currentMap: '电流区', currentMapEn: 'E-District', nextMap: '世界尽头', nextMapEn: "World's Edge", remainingSeconds: 3167 },
        { mode: '外卡模式', currentMap: '电流区', currentMapEn: 'E-District', nextMap: '破碎月球', nextMapEn: 'Broken Moon', remainingSeconds: 3167 },
        { mode: '限时模式 · 混战', currentMap: '沃特森塔', currentMapEn: "Wattson's Pylon", nextMap: '骷髅镇 (团队死斗)', nextMapEn: 'Skull Town', remainingSeconds: 467 },
      ],
      servers: [
        { region: 'Tokyo (东京)', group: 'Apex 匹配', status: 'UP', responseTimeMs: 48 },
        { region: 'Singapore (新加坡)', group: 'Apex 匹配', status: 'UP', responseTimeMs: 62 },
        { region: 'Hong Kong, China (中国香港)', group: 'Apex 匹配', status: 'SLOW', responseTimeMs: 118 },
        { region: 'US West (美西)', group: 'Apex 匹配', status: 'UP', responseTimeMs: 152 },
        { region: 'EA Login (亚太)', group: 'EA 登录', status: 'UP', responseTimeMs: 54 },
        { region: 'EA Accounts (全球)', group: 'EA 登录', status: 'UP', responseTimeMs: 81 },
        { region: 'Steam Auth', group: 'Apex 匹配', status: 'UP', responseTimeMs: 42 },
        { region: 'Crossplay 服务', group: '跨平台', status: 'UP', responseTimeMs: 69 },
      ],
    };
  },

  async searchPlayer(
    query: string,
    platform: 'PC' | 'PS4' | 'X1' | 'SWITCH',
    settings: AppSettings,
  ): Promise<{ player: PlayerSnapshot | null; live: boolean; error?: string }> {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      return { player: null, live: false, error: '请输入 EA ID 或纯数字 UID' };
    }
    if (isTauri()) {
      try {
        const res = await invoke<{ player: PlayerSnapshot; live: boolean }>('search_player_stats', {
          query: cleanQuery,
          platform,
          apiKey: settings.alsApiKey,
        });
        return res;
      } catch (err) {
        return { player: null, live: false, error: String(err) };
      }
    }
    const key = settings.alsApiKey.trim();
    if (!key) {
      return {
        player: null,
        live: false,
        error: '尚未填入免费 ALS API Key，请在本页上方点击「免费获取 API Key」申请并粘贴保存后再查实时战绩。',
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    const isSteam64 = /^7656119\d{10}$/.test(cleanQuery);
    try {
      const isUid = /^\d{6,}$/.test(cleanQuery);
      const param = isUid
        ? `uid=${encodeURIComponent(cleanQuery)}`
        : `player=${encodeURIComponent(cleanQuery)}`;
      const url = `https://api.mozambiquehe.re/bridge?${param}&platform=${platform}&auth=${encodeURIComponent(key)}`;
      const resp = await fetch(url, { signal: controller.signal });
      let data: Record<string, unknown> = {};
      try {
        data = (await resp.json()) as Record<string, unknown>;
      } catch {
        // non-JSON response
      }
      if (!resp.ok) {
        const apiErr = typeof data.Error === 'string' ? `（${data.Error}）` : '';
        if (isSteam64) {
          return {
            player: null,
            live: false,
            error: `ALS 接口返回 HTTP ${resp.status}。你输入的是 17 位 Steam64 ID，API 可能不支持直接查询；请点右侧「在 ALS 官网直查」查看对应 EA 名称/UID 后重试。${apiErr}`,
          };
        }
        return {
          player: null,
          live: false,
          error: `ALS 接口返回 HTTP ${resp.status}${apiErr}`,
        };
      }
      if (typeof data.Error === 'string' && data.Error) {
        return {
          player: null,
          live: false,
          error: isSteam64
            ? `ALS 接口无法直接用 17 位 Steam64 ID 返回数据（${data.Error}）。请点右侧「在 ALS 官网直查」查看对应的 EA 名称/UID。`
            : `ALS 接口报错：${data.Error}`,
        };
      }
      const g = (data.global ?? {}) as Record<string, unknown>;
      const rank = (g.rank ?? {}) as Record<string, unknown>;
      if (typeof rank.rankScore !== 'number' || !Number.isFinite(rank.rankScore)) {
        return { player: null, live: false, error: 'ALS 返回的 RP 分数缺失或无效' };
      }
      const rt = (data.realtime ?? {}) as Record<string, unknown>;
      const legends = (data.legends ?? {}) as {
        selected?: {
          LegendName?: string;
          ImgAssets?: { icon?: string };
          imgAssets?: { icon?: string };
          data?: Array<{ name?: string; value?: number }>;
        };
        all?: Record<
          string,
          {
            ImgAssets?: { icon?: string };
            imgAssets?: { icon?: string };
            data?: Array<{ name?: string; key?: string; value?: number }>;
          }
        >;
      };
      const legendName = legends.selected?.LegendName ?? '未知传奇';
      const selectedLegendIcon = legends.selected?.ImgAssets?.icon ?? legends.selected?.imgAssets?.icon ?? null;
      const trackers: PlayerTracker[] = (legends.selected?.data ?? []).slice(0, 3).map((t) => ({
        name: t.name ?? '追踪器',
        value: Number(t.value ?? 0),
      }));

      const topLegends: TopLegendStat[] = Object.entries(legends.all ?? {})
        .map(([name, info]) => {
          let kills: number | null = null;
          let damage: number | null = null;
          let wins: number | null = null;
          for (const t of info.data ?? []) {
            const k = (t.key ?? '').toLowerCase();
            const n = (t.name ?? '').toLowerCase();
            const v = typeof t.value === 'number' ? t.value : Number(t.value ?? 0);
            if (kills === null && (k.includes('kill') || n.includes('kill'))) kills = v;
            else if (damage === null && (k.includes('damage') || n.includes('damage'))) damage = v;
            else if (wins === null && (k.includes('win') || n.includes('win'))) wins = v;
          }
          return {
            name,
            icon: info.ImgAssets?.icon ?? info.imgAssets?.icon ?? null,
            kills,
            damage,
            wins,
          };
        })
        .filter((l) => (l.kills ?? 0) > 0 || (l.damage ?? 0) > 0 || (l.wins ?? 0) > 0)
        .sort((a, b) => (b.kills ?? -1) - (a.kills ?? -1) || (b.damage ?? -1) - (a.damage ?? -1))
        .slice(0, 3);

      const rawBadges = Array.isArray(g.badges) ? (g.badges as Array<{ name?: string; value?: number }>) : [];
      const seasonBadges: SeasonBadgeInfo[] = [];
      for (const b of rawBadges) {
        const name = String(b.name ?? '');
        const low = name.toLowerCase();
        if (!low.includes('season') && !low.includes('ranked')) continue;
        const tier = low.includes('predator')
          ? 'predator'
          : low.includes('master')
            ? 'master'
            : low.includes('diamond')
              ? 'diamond'
              : low.includes('platinum')
                ? 'platinum'
                : low.includes('gold')
                  ? 'gold'
                  : low.includes('silver')
                    ? 'silver'
                    : low.includes('bronze')
                      ? 'bronze'
                      : null;
        if (tier) {
          seasonBadges.push({ name, tier, value: typeof b.value === 'number' ? b.value : null });
        }
      }

      const rankImg = typeof rank.rankImg === 'string' && rank.rankImg.startsWith('https://') ? rank.rankImg : null;
      const rankedSeason = typeof rank.rankedSeason === 'string' && rank.rankedSeason.trim() ? rank.rankedSeason : null;
      const ladderPos = typeof rank.ladderPosPlatform === 'number' && rank.ladderPosPlatform > 0 ? rank.ladderPosPlatform : null;
      const topPercent = typeof rank.ALStopPercent === 'number' && rank.ALStopPercent > 0 ? rank.ALStopPercent : null;

      return {
        live: true,
        player: {
          uid: String(g.uid ?? cleanQuery),
          name: String(g.name ?? cleanQuery),
          platform,
          level: Number(g.level ?? 0),
          rankName: translateRank(String(rank.rankName ?? 'Unranked')),
          rankDiv: Number(rank.rankDiv ?? 0),
          rankImg,
          rankedSeason,
          ladderPos,
          topPercent,
          rp: rank.rankScore,
          rpDelta: 0,
          state: rt.isInGame === 1 ? 'inMatch' : rt.isOnline === 1 ? 'lobby' : 'offline',
          partyFull: typeof rt.partyFull === 'number' ? rt.partyFull === 1 : null,
          lobbyState: typeof rt.lobbyState === 'string' ? rt.lobbyState : null,
          selectedLegend: legendName,
          selectedLegendIcon,
          trackers,
          topLegends,
          seasonBadges,
          timestamp: new Date().toLocaleString('zh-CN'),
        },
      };
    } catch (err) {
      return {
        player: null,
        live: false,
        error: `浏览器直连 ALS 接口失败（可能是跨域 CORS、网络阻断或 Key 无效；建议在 Windows 客户端内使用）：${String(err)}`,
      };
    } finally {
      clearTimeout(timeout);
    }
  },

  async getMatchHistory(platform?: string, uid?: string): Promise<MatchRecord[]> {
    if (isTauri()) {
      return invoke<MatchRecord[]>('get_match_history', { platform, uid });
    }
    const raw = localStorage.getItem(historyKey(platform, uid));
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  async captureMatchScreenshot(platform: string, uid: string, matchId: number): Promise<string> {
    if (!isTauri()) throw new Error('仅 Windows 桌面端支持抓拍');
    return invoke('capture_match_screenshot', { platform, uid, matchId });
  },

  async uploadMatchScreenshot(platform: string, uid: string, matchId: number, dataBase64: string): Promise<string> {
    if (isTauri()) return invoke('upload_match_screenshot', { platform, uid, matchId, dataBase64 });
    const raw = dataBase64.replace(/^data:image\/(png|jpeg);base64,/, '');
    if (raw.length > 11184812 || atob(raw).length > 8388608) throw new Error('截图超过 8 MB');
    const type = raw.startsWith('iVBORw0KGgo') ? 'png' : raw.startsWith('/9j/') ? 'jpeg' : null;
    if (!type) throw new Error('请上传 PNG 或 JPEG 图片');
    const rows = await this.getMatchHistory(platform, uid);
    const row = rows.find(r => r.id === matchId);
    if (!row) throw new Error('未找到对局');
    const key = 'apex-shot-' + crypto.randomUUID();
    const previous = row.screenshotPath;
    localStorage.setItem(key, `data:image/${type};base64,${raw}`);
    row.screenshotPath = key;
    try {
      localStorage.setItem(historyKey(platform, uid), JSON.stringify(rows));
    } catch (error) {
      localStorage.removeItem(key);
      throw error;
    }
    if (previous?.startsWith('apex-shot-')) localStorage.removeItem(previous);
    return key;
  },

  async getMatchScreenshot(filename: string): Promise<string> {
    if (isTauri()) return invoke('get_match_screenshot', { filename });
    const url = filename.startsWith('apex-shot-') && localStorage.getItem(filename);
    if (!url || !/^data:image\/(png|jpeg);base64,/.test(url)) throw new Error('截图不存在');
    return url;
  },

  async clearMatchHistory(platform: string, uid: string): Promise<number> {
    if (isTauri()) return invoke<number>('clear_match_history', { platform, uid });
    const records = await this.getMatchHistory(platform, uid);
    for (const row of records) {
      if (row.screenshotPath?.startsWith('apex-shot-')) localStorage.removeItem(row.screenshotPath);
    }
    localStorage.removeItem(historyKey(platform, uid));
    return records.length;
  },

  async getGameProcessStatus(): Promise<{ running: boolean; exeName: string | null }> {
    if (isTauri()) {
      return invoke('get_game_process_status');
    }
    return { running: false, exeName: null };
  },

  async getActiveSquad(platform: string, uid: string): Promise<string[]> {
    if (isTauri()) {
      return invoke<string[]>('get_active_squad', { platform, uid });
    }
    try {
      const raw = localStorage.getItem(activeSquadKey(platform, uid));
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? normalizeTeammatesList(parsed.filter((v): v is string => typeof v === 'string')) : [];
    } catch {
      return [];
    }
  },

  async setActiveSquad(platform: string, uid: string, teammates: string[]): Promise<string[]> {
    const normalized = normalizeTeammatesList(teammates);
    if (isTauri()) {
      return invoke<string[]>('set_active_squad', { platform, uid, teammates: normalized });
    }
    localStorage.setItem(activeSquadKey(platform, uid), JSON.stringify(normalized));
    return normalized;
  },

  async setMatchTeammates(platform: string, uid: string, matchId: number, teammates: string[]): Promise<string[]> {
    const normalized = normalizeTeammatesList(teammates);
    if (isTauri()) {
      return invoke<string[]>('set_match_teammates', { platform, uid, matchId, teammates: normalized });
    }
    const rows = await this.getMatchHistory(platform, uid);
    const next = rows.map((r) => (r.id === matchId ? { ...r, teammates: normalized } : r));
    localStorage.setItem(historyKey(platform, uid), JSON.stringify(next));
    return normalized;
  },

  async recordMatchSnapshot(record: NewMatchRecord, platform?: string, uid?: string): Promise<MatchRecord[]> {
    if (isTauri()) {
      return invoke('record_match_snapshot', { record, platform, uid });
    }
    const list = await this.getMatchHistory(platform, uid);
    const last = list[list.length - 1];
    if (last && (last.rpAfter === record.rpAfter || record.mapName === '初始基准点')) {
      return list;
    }
    const actualBefore = last ? last.rpAfter : record.rpBefore;
    const actualDelta = record.rpAfter - actualBefore;
    const mapName = record.mapName !== '手动快照' && !MARKER_MAP_NAMES.has(record.mapName) && Math.abs(actualDelta) > 600
      ? '赛季重置'
      : record.mapName;
    const stampedTeammates = MARKER_MAP_NAMES.has(mapName)
      ? []
      : Array.isArray(record.teammates)
        ? normalizeTeammatesList(record.teammates)
        : platform && uid
          ? await this.getActiveSquad(platform, uid)
          : [];
    const next = [
      ...list,
      {
        ...record,
        mapName,
        rpBefore: actualBefore,
        rpDelta: actualDelta,
        teammates: stampedTeammates,
        id: Date.now(),
      },
    ];
    localStorage.setItem(historyKey(platform, uid), JSON.stringify(next));
    return next;
  },

  async getNvidiaStatus(): Promise<NvidiaStatus> {
    if (isTauri()) {
      return invoke<NvidiaStatus>('get_nvidia_status');
    }
    const active = (localStorage.getItem(LS_NVIDIA_MODE) as NvidiaStatus['activeMode']) ?? 'unknown';
    return {
      isNvidia: true,
      gpuName: 'NVIDIA GeForce RTX 4070 Ti Super',
      driverVersion: '576.xx (预览模拟)',
      inspectorAvailable: true,
      hasBackup: active !== 'unknown',
      activeMode: active,
      toolsDir: '预览模式（仅 Windows 桌面版使用）',
    };
  },

  async applyNvidiaPreset(mode: 'default' | 'noname' | 'sharpen' | 'sharpen_off', nipXml: string): Promise<string> {
    if (mode === 'sharpen') assertFeatureEnabled('displayColorFilter');
    if (isTauri()) {
      return invoke<string>('apply_nvidia_preset', { mode, nipXml });
    }
    if (mode === 'default' || mode === 'noname') {
      localStorage.setItem(LS_NVIDIA_MODE, mode);
    }
    if (mode === 'sharpen') {
      return '预览模式：已生成 Apex 专属 N 卡驱动级 NIS 2.0 锐化配置 (.nip)。';
    }
    if (mode === 'sharpen_off') {
      return '预览模式：已关闭 Apex 专属 N 卡驱动级锐化配置 (.nip)。';
    }
    return mode === 'noname'
      ? '预览模式：已生成并模拟导入无名同款 Apex 专属 14 项 3D 配置 (.nip)。'
      : '预览模式：已模拟恢复 Apex 专属 14 项 NVIDIA 官方默认设置。';
  },

  async downloadNvidiaInspector(): Promise<string> {
    if (isTauri()) {
      return invoke<string>('download_nvidia_inspector');
    }
    return '预览模式：Windows 桌面版会从此按钮自动下载官方开源 nvidiaProfileInspector.exe（0.4 MB · MIT）。';
  },

  async openNvidiaToolsDir(): Promise<string> {
    if (isTauri()) {
      return invoke<string>('open_nvidia_tools_dir');
    }
    return '预览模式：仅 Windows 桌面版支持打开本地 tools 目录。';
  },

  async getDisplayResStatus(): Promise<DisplayResStatus> {
    if (isTauri()) {
      return invoke<DisplayResStatus>('get_display_res_status');
    }
    return {
      supported: false,
      autoEnabled: false,
      applied: false,
      gameRunning: false,
      gameForeground: false,
      currentWidth: 2560,
      currentHeight: 1440,
      currentHz: 479,
      targetWidth: 1920,
      targetHeight: 1440,
      restoreOnAltTab: true,
      lastError: null,
    };
  },

  async applyDisplayResNow(config: AutoResConfig): Promise<DisplayResStatus> {
    assertFeatureEnabled('displayResolutionSwitch');
    if (isTauri()) {
      return invoke<DisplayResStatus>('apply_display_res_now', { config });
    }
    return {
      supported: false,
      autoEnabled: false,
      applied: true,
      gameRunning: false,
      gameForeground: false,
      currentWidth: config.width,
      currentHeight: config.height,
      currentHz: 479,
      targetWidth: config.width,
      targetHeight: config.height,
      restoreOnAltTab: config.restoreOnAltTab,
      lastError: null,
    };
  },

  async restoreDisplayResNow(): Promise<DisplayResStatus> {
    if (isTauri()) {
      return invoke<DisplayResStatus>('restore_display_res_now');
    }
    return {
      supported: false,
      autoEnabled: false,
      applied: false,
      gameRunning: false,
      gameForeground: false,
      currentWidth: 2560,
      currentHeight: 1440,
      currentHz: 479,
      targetWidth: 1920,
      targetHeight: 1440,
      restoreOnAltTab: true,
      lastError: null,
    };
  },

  async setDisplayResAuto(enabled: boolean, config: AutoResConfig): Promise<DisplayResStatus> {
    if (enabled) assertFeatureEnabled('displayResolutionSwitch');
    if (isTauri()) {
      return invoke<DisplayResStatus>('set_display_res_auto', { enabled, config });
    }
    return {
      supported: false,
      autoEnabled: enabled,
      applied: false,
      gameRunning: false,
      gameForeground: false,
      currentWidth: 2560,
      currentHeight: 1440,
      currentHz: 479,
      targetWidth: config.width,
      targetHeight: config.height,
      restoreOnAltTab: config.restoreOnAltTab,
      lastError: null,
    };
  },

  async scanR5Installs(): Promise<R5ScanResult> {
    if (isTauri()) {
      return invoke<R5ScanResult>('scan_r5_installs');
    }
    return {
      installs: [
        {
          cfgPath: 'E:\\R5Reloaded\\R5R Library\\LIVE\\cfg\\config_default_pc.cfg',
          label: 'E:\\R5Reloaded\\R5R Library\\LIVE',
          hasBackup: false,
          fileSize: 5779,
        },
      ],
      officialSensitivity: '0.89',
      officialBindCount: 68,
      officialFovScale: '1.55',
      officialAdsCount: 8,
      supported: false,
    };
  },

  async applyR5LowShadow(
    cfgPath: string,
    sensitivity: string,
    copyOfficialBinds: boolean,
    copyOfficialFeel: boolean,
    snippetBody: string,
  ): Promise<string> {
    if (isTauri()) {
      return invoke<string>('apply_r5_low_shadow', {
        cfgPath,
        sensitivity,
        copyOfficialBinds,
        copyOfficialFeel,
        snippetBody,
      });
    }
    return `预览模式：将自动备份并写入 ${cfgPath}（灵敏度 ${sensitivity || '0.89'}，${copyOfficialBinds ? '已同步官服键位' : '未同步官服键位'}，${copyOfficialFeel ? '已同步 FOV 与倍镜灵敏度' : '未同步 FOV/倍镜'}）。`;
  },

  async restoreR5Cfg(cfgPath: string): Promise<string> {
    if (isTauri()) {
      return invoke<string>('restore_r5_cfg', { cfgPath });
    }
    return `预览模式：将从备份还原 ${cfgPath}。`;
  },

  async syncR5OfficialBinds(cfgPath: string): Promise<string> {
    if (isTauri()) {
      return invoke<string>('sync_r5_official_binds', { cfgPath });
    }
    return `预览模式：将仅从官服 settings.cfg 无损搬运 68 条 bind_US_standard 键位到 ${cfgPath}（不覆盖其他配置）。`;
  },

  async applyR5LaunchOptions(cfgPath: string, launchOptions: string): Promise<string> {
    if (isTauri()) {
      return invoke<string>('apply_r5_launch_options', { cfgPath, launchOptions });
    }
    return `预览模式：已自动写入 R5 启动项（startup_retail.cfg）：${launchOptions}`;
  },

  async launchR5Launcher(launcherPath: string): Promise<string> {
    if (isTauri()) {
      return invoke<string>('launch_r5_launcher', { launcherPath });
    }
    return `预览模式：将安全启动 ${launcherPath}（真机前会先校验官服未运行）。`;
  },

  async openR5CfgDir(cfgPath: string): Promise<string> {
    if (isTauri()) {
      return invoke<string>('open_r5_cfg_dir', { cfgPath });
    }
    return `预览模式：将打开目录 ${cfgPath}`;
  },

  async fetchR5ServersAndPing(): Promise<R5ServersResult> {
    if (isTauri()) {
      return invoke<R5ServersResult>('fetch_r5_servers_and_ping');
    }
    return {
      servers: [
        { name: '[CN] PWLA 1v1 Multi Map 2 [.30 AA]', online: '13/21', playersCurrent: 13, playersMax: 21, map: 'mp_rr_arena_composite', playlist: 'fs_1v1', description: '预览示例', region: 'CN' },
        { name: '[CN(Hongkong)] PWLA 1v1 0.2AA', online: '9/28', playersCurrent: 9, playersMax: 28, map: 'mp_rr_party_crasher', playlist: 'fs_1v1', description: '预览示例', region: 'CN' },
        { name: '[JP]R5JP AA-0.15 Preview-Release', online: '0/120', playersCurrent: 0, playersMax: 120, map: 'mp_rr_aqueduct', playlist: 'fs_1v1', description: '预览示例', region: 'APAC' },
        { name: '[NA] Karma 1v1 Multi Map 1 [.30 AA]', online: '42/51', playersCurrent: 42, playersMax: 51, map: 'mp_rr_aqueduct', playlist: 'fs_1v1', description: '预览示例', region: 'NA' },
      ],
      pings: [
        { label: 'R5 社区服主站 (Pylon)', host: 'r5r.org', latencyMs: 168, ok: true, error: null },
        { label: 'R5Reloaded 官网', host: 'r5reloaded.com', latencyMs: 192, ok: true, error: null },
      ],
      fetchedAt: new Date().toTimeString().slice(0, 8),
      error: null,
    };
  },

  async probeR5CustomHost(host: string): Promise<R5EndpointPing> {
    if (isTauri()) {
      return invoke<R5EndpointPing>('probe_r5_custom_host', { host });
    }
    return { label: '自定义社区服', host, latencyMs: 42, ok: true, error: null };
  },

  async getMicStatus(): Promise<MicStatus> {
    if (isTauri()) {
      return invoke<MicStatus>('get_mic_status');
    }
    return {
      supported: false,
      boosted: false,
      volumePercent: 68,
      muted: false,
      originalPercent: null,
      defaultMicName: null,
      defaultMicId: null,
      virtualMicFound: false,
      virtualMicName: null,
      virtualMicSwitched: false,
      apoInstalled: false,
      apoConfigPath: null,
      apoActive: false,
      lastError: null,
    };
  },

  async setMicBoost(enabled: boolean): Promise<MicStatus> {
    if (enabled) assertFeatureEnabled('micGainAndApo');
    if (isTauri()) {
      return invoke<MicStatus>('set_mic_boost', { enabled });
    }
    return {
      supported: false,
      boosted: enabled,
      volumePercent: enabled ? 100 : 68,
      muted: false,
      originalPercent: enabled ? 68 : null,
      defaultMicName: null,
      defaultMicId: null,
      virtualMicFound: false,
      virtualMicName: null,
      virtualMicSwitched: false,
      apoInstalled: false,
      apoConfigPath: null,
      apoActive: false,
      lastError: null,
    };
  },

  async applyApoBolin(params: ApoBolinParams): Promise<MicStatus> {
    assertFeatureEnabled('micGainAndApo');
    if (!isTauri()) {
      throw new Error('Equalizer APO 热更新仅支持 Windows 桌面端');
    }
    return invoke<MicStatus>('apply_apo_bolin', { params });
  },

  async clearApoBolin(): Promise<MicStatus> {
    if (!isTauri()) {
      return this.getMicStatus();
    }
    return invoke<MicStatus>('clear_apo_bolin');
  },

  async switchDefaultMicToVirtual(enabled: boolean): Promise<MicStatus> {
    if (enabled) assertFeatureEnabled('micGainAndApo');
    if (!isTauri()) {
      throw new Error('切换系统默认麦克风仅支持 Windows 桌面端');
    }
    return invoke<MicStatus>('switch_default_mic_to_virtual', { enabled });
  },

  async openMicSettings(): Promise<void> {
    if (!isTauri()) {
      throw new Error('仅 Windows 桌面端支持打开系统麦克风属性面板');
    }
    return invoke<void>('open_mic_settings');
  },

  async getPeripheralTelemetry(): Promise<PeripheralTelemetryResponse> {
    if (!isTauri()) {
      return {
        supported: false,
        mouse: { connected: false, model: '', connectionMode: 'none' },
        keyboard: { connected: false, model: '' },
        error: '网页预览无法直接读取 USB HID，请使用 Windows 桌面端',
      };
    }
    return invoke<PeripheralTelemetryResponse>('get_peripheral_telemetry');
  },

  async checkAppUpdate(manifestUrl: string, workerUrl = ''): Promise<AppUpdateInfo> {
    const fetchOne = async (url: string): Promise<AppUpdateInfo> => {
      const trimmed = url.trim();
      if (!trimmed) {
        return {
          currentVersion: APP_VERSION,
          latestVersion: APP_VERSION,
          hasUpdate: false,
          pubDate: '',
          notes: '',
          downloadUrl: '',
          sourceUrl: '',
          status: 'unconfigured',
          error: '未配置更新清单端口地址',
        };
      }

      if (isTauri()) {
        return invoke<AppUpdateInfo>('check_app_update', {
          manifestUrl: trimmed,
          currentVersion: APP_VERSION,
        });
      }

      try {
        const resp = await fetch(trimmed, { cache: 'no-store', signal: AbortSignal.timeout(12_000) });
        if (!resp.ok) {
          return {
            currentVersion: APP_VERSION,
            latestVersion: APP_VERSION,
            hasUpdate: false,
            pubDate: '',
            notes: '',
            downloadUrl: '',
            sourceUrl: trimmed,
            status: resp.status === 404 ? 'not_found' : 'http_error',
            error:
              resp.status === 404
                ? '端口返回 404（若尚未发布 GitHub 仓库，属正常预留状态）'
                : `更新源返回 HTTP ${resp.status}`,
          };
        }
        const data = await resp.json();
        const rawVer = String(data.version ?? data.tag_name ?? '').trim().replace(/^v/i, '');
        if (!rawVer) {
          return {
            currentVersion: APP_VERSION,
            latestVersion: APP_VERSION,
            hasUpdate: false,
            pubDate: '',
            notes: '',
            downloadUrl: '',
            sourceUrl: trimmed,
            status: 'invalid_manifest',
            error: '更新清单缺少 version / tag_name 字段',
          };
        }
        const assets: Array<{ browser_download_url?: string; digest?: string }> = Array.isArray(data.assets) ? data.assets : [];
        const winAsset = assets.find((a) => /\.(exe|msi)$/i.test(a.browser_download_url ?? ''));
        const downloadUrl =
          data.platforms?.['windows-x86_64']?.url ??
          winAsset?.browser_download_url ??
          data.download_url ??
          data.html_url ??
          '';
        const sha256 = String(
          data.platforms?.['windows-x86_64']?.sha256 ?? data.sha256 ?? winAsset?.digest?.replace(/^sha256:/, '') ?? '',
        ).trim().toLowerCase();
        const rawFallbacks = data.platforms?.['windows-x86_64']?.fallback_urls ?? data.fallback_urls ?? data.mirrors;
        const fallbackUrls = Array.isArray(rawFallbacks)
          ? rawFallbacks.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
          : undefined;
        const hasUpdate = compareSemver(rawVer, APP_VERSION) > 0;
        return {
          currentVersion: APP_VERSION,
          latestVersion: rawVer,
          hasUpdate,
          pubDate: String(data.pub_date ?? data.published_at ?? ''),
          notes: String(data.notes ?? data.body ?? ''),
          downloadUrl: String(downloadUrl),
          sha256,
          fallbackUrls,
          sourceUrl: trimmed,
          status: hasUpdate ? 'update_available' : 'up_to_date',
          error: null,
        };
      } catch {
        return {
          currentVersion: APP_VERSION,
          latestVersion: APP_VERSION,
          hasUpdate: false,
          pubDate: '',
          notes: '',
          downloadUrl: '',
          sha256: '',
          sourceUrl: trimmed,
          status: 'unreachable',
          error: '无法连接更新源（离线或占位端口尚未绑定真实仓库）',
        };
      }
    };

    const primary = await fetchOne(manifestUrl);
    const cleanWorker = workerUrl.trim().replace(/\/$/, '');
    const candidates: string[] = [];
    if (cleanWorker) {
      candidates.push(buildChannelEndpoints('worker', cleanWorker).appManifestUrl);
    }
    candidates.push(buildChannelEndpoints('jsdelivr', '').appManifestUrl);
    candidates.push(buildChannelEndpoints('github', '').appManifestUrl);

    const uniqueFallbacks = candidates.filter((u, idx) => u !== manifestUrl.trim() && candidates.indexOf(u) === idx);
    let best = primary;
    if (!best.hasUpdate) {
      for (const fallbackUrl of uniqueFallbacks) {
        const fallback = await fetchOne(fallbackUrl);
        if (
          fallback.hasUpdate &&
          (!best.hasUpdate || compareSemver(fallback.latestVersion, best.latestVersion) > 0)
        ) {
          best = fallback;
          break;
        }
        if (best.status !== 'up_to_date' && fallback.status === 'up_to_date') {
          best = fallback;
        } else if (
          fallback.status === 'up_to_date' &&
          best.status === 'up_to_date' &&
          compareSemver(fallback.latestVersion, best.latestVersion) > 0
        ) {
          best = fallback;
        }
      }
    }
    return best;
  },

  async installAppUpdate(
    url: string,
    sha256: string,
    onProgress: (ev: UpdateProgressEvent) => void,
    fallbackUrls: string[] = [],
  ): Promise<string> {
    if (isTauri()) {
      const events = new Channel<UpdateProgressEvent>();
      events.onmessage = onProgress;
      return invoke<string>('install_app_update', {
        url,
        expectedSha256: sha256,
        fallbackUrls,
        events,
      });
    }
    onProgress({ phase: 'downloading', downloaded: 4_800_000, total: 9_600_000, percent: 50 });
    await new Promise((r) => setTimeout(r, 250));
    onProgress({ phase: 'verifying', downloaded: 9_600_000, total: 9_600_000, percent: 100 });
    await new Promise((r) => setTimeout(r, 200));
    onProgress({ phase: 'installing', downloaded: 9_600_000, total: 9_600_000, percent: 100, message: '正在静默安装并自动重启，完成后立即可用…' });
    await new Promise((r) => setTimeout(r, 200));
    onProgress({ phase: 'done', percent: 100 });
    return '预览模式：Windows 桌面版会自动下载、校验 SHA-256、静默覆盖安装并自动重启到最新可用状态。';
  },

  async syncStreamersRemote(syncUrl: string): Promise<StreamersSyncResult> {
    const trimmed = syncUrl.trim();
    if (!trimmed) {
      return { total: 0, updated: false, error: '未配置主播合集热更端口' };
    }
    try {
      let data: unknown;
      if (isTauri()) {
        data = await invoke('fetch_remote_json', { url: trimmed });
      } else {
        const resp = await fetch(trimmed, { cache: 'no-store' });
        if (!resp.ok) {
          return {
            total: 0,
            updated: false,
            error: resp.status === 404 ? '主播预设端口返回 404（待发布仓库后生效）' : `HTTP ${resp.status}`,
          };
        }
        data = await resp.json();
      }
      if (!Array.isArray(data) || data.length === 0) {
        return { total: 0, updated: false, error: '远程主播合集格式无效' };
      }
      const list = data as PlayerPresetProfile[];
      saveCachedBuiltinPresets(list);
      return { total: list.length, updated: true };
    } catch (err) {
      return { total: 0, updated: false, error: String(err) };
    }
  },

  async refreshSingleLiquipediaPlayer(
    entry: LiquipediaPlayerEntry,
  ): Promise<SinglePlayerRefreshResult> {
    const pageTitle = entry.wikiTitle || entry.name;
    const url = `https://liquipedia.net/apexlegends/api.php?action=parse&page=${encodeURIComponent(
      pageTitle,
    )}&prop=wikitext&format=json&origin=*`;
    try {
      let data: { parse?: { wikitext?: { '*'?: string } }; error?: { info?: string } };
      if (isTauri()) {
        data = await invoke('fetch_remote_json', { url });
      } else {
        const resp = await fetch(url, { cache: 'no-store' });
        if (!resp.ok) {
          return {
            entry,
            changedFields: [],
            ok: false,
            error: `Liquipedia 返回 HTTP ${resp.status}`,
          };
        }
        data = await resp.json();
      }
      if (data?.error?.info) {
        return { entry, changedFields: [], ok: false, error: data.error.info };
      }
      const wikitext = data?.parse?.wikitext?.['*'];
      if (!wikitext) {
        return { entry, changedFields: [], ok: false, error: '未解析到选手维基正文' };
      }
      const { parseLiquipediaWikitext, updateSingleCachedLiquipediaPlayer } = await import('../data/liquipediaPlayers');
      const { entry: parsed, changedFields } = parseLiquipediaWikitext(wikitext, entry);
      updateSingleCachedLiquipediaPlayer(parsed);
      return { entry: parsed, changedFields, ok: true };
    } catch (err) {
      return { entry, changedFields: [], ok: false, error: String(err) };
    }
  },

  async syncLiquipediaRemote(syncUrl: string): Promise<LiquipediaSyncResult> {
    const trimmed = syncUrl.trim();
    if (!trimmed) {
      return { fetchedAt: '', total: 0, updated: false, error: '未配置液体百科选手库热更端口' };
    }
    try {
      let data: Partial<LiquipediaDatabase>;
      if (isTauri()) {
        data = await invoke<Partial<LiquipediaDatabase>>('fetch_remote_json', { url: trimmed });
      } else {
        const resp = await fetch(trimmed, { cache: 'no-store' });
        if (!resp.ok) {
          return {
            fetchedAt: '',
            total: 0,
            updated: false,
            error: resp.status === 404 ? '端口返回 404（待发布仓库后生效）' : `HTTP ${resp.status}`,
          };
        }
        data = (await resp.json()) as Partial<LiquipediaDatabase>;
      }
      if (!data || !Array.isArray(data.players) || data.players.length === 0) {
        return { fetchedAt: '', total: 0, updated: false, error: '远程选手库格式无效' };
      }
      const normalized = {
        source: data.source ?? 'Liquipedia',
        license: data.license ?? 'CC-BY-SA-3.0',
        sourceUrl: data.sourceUrl ?? 'https://liquipedia.net/apexlegends/',
        fetchedAt: data.fetchedAt ?? new Date().toISOString(),
        total: data.total ?? data.players.length,
        enrichedHardwareCount: data.enrichedHardwareCount ?? 0,
        players: data.players,
      } as LiquipediaDatabase;
      saveCachedLiquipediaDb(normalized);
      return {
        fetchedAt: normalized.fetchedAt,
        total: normalized.total,
        updated: true,
      };
    } catch (err) {
      return {
        fetchedAt: '',
        total: 0,
        updated: false,
        error: String(err),
      };
    }
  },

  async checkBilibiliLiveStatuses(
    uids: string[],
    workerUrl: string,
  ): Promise<Record<string, BiliLiveInfo>> {
    const cleanUids = uids
      .map((u) => u.trim())
      .filter((u) => /^\d+$/.test(u));
    if (cleanUids.length === 0) return {};

    let rawJson: { data?: Record<string, Record<string, unknown>> } | null = null;
    try {
      if (isTauri()) {
        rawJson = await invoke('check_bilibili_live_status', {
          uids: cleanUids.map((u) => Number(u)),
        });
      } else {
        const cleanWorker = workerUrl.trim().replace(/\/$/, '');
        if (cleanWorker) {
          const resp = await fetch(
            `${cleanWorker}/live/bilibili?uids=${encodeURIComponent(cleanUids.join(','))}`,
            { cache: 'no-store' },
          );
          if (resp.ok) rawJson = await resp.json();
        }
      }
    } catch {
      return {};
    }

    const out: Record<string, BiliLiveInfo> = {};
    const data = rawJson?.data;
    if (!data || typeof data !== 'object') return out;
    for (const [uid, info] of Object.entries(data)) {
      if (!info || typeof info !== 'object') continue;
      const st = Number(info.live_status ?? 0);
      out[uid] = {
        uid,
        uname: String(info.uname ?? ''),
        roomId: Number(info.room_id ?? 0),
        liveStatus: st === 1 ? 1 : st === 2 ? 2 : 0,
        title: String(info.title ?? ''),
        areaName: String(info.area_v2_name ?? info.area_name ?? ''),
        online: Number(info.online ?? 0),
      };
    }
    return out;
  },

  async getTrackerStatus(): Promise<TrackerStatus> {
    if (isTauri()) {
      return invoke<TrackerStatus>('get_tracker_status');
    }
    try {
      const raw = localStorage.getItem(LS_MOCK_TRACKER);
      if (raw) return JSON.parse(raw) as TrackerStatus;
    } catch {
      // ignore
    }
    return {
      active: false,
      uid: '',
      platform: 'PC',
      lastRp: null,
      lastPoll: null,
      gameRunning: false,
    };
  },

  async startAutoTracker(
    uid: string,
    platform: string,
    apiKey: string,
    intervalSec: number,
    autoCapture = false,
  ): Promise<TrackerStatus> {
    if (isTauri()) {
      return invoke<TrackerStatus>('start_auto_tracker', {
        uid,
        platform,
        apiKey,
        intervalSec,
        autoCapture,
      });
    }
    const status: TrackerStatus = {
      active: true,
      uid: uid.trim(),
      platform,
      lastRp: null,
      lastPoll: formatLocalNow().slice(11),
      gameRunning: false,
    };
    localStorage.setItem(LS_MOCK_TRACKER, JSON.stringify(status));
    return status;
  },

  async stopAutoTracker(): Promise<TrackerStatus> {
    if (isTauri()) {
      return invoke<TrackerStatus>('stop_auto_tracker');
    }
    const current = await this.getTrackerStatus();
    const status: TrackerStatus = { ...current, active: false };
    localStorage.setItem(LS_MOCK_TRACKER, JSON.stringify(status));
    return status;
  },

  async fetchHotJson<T>(
    url: string,
    cacheKey: HotKey,
    validate: (data: unknown) => boolean,
    current?: T,
  ): Promise<{ data: T | null; updated: boolean; status: 'updated' | 'unchanged' | 'failed'; error?: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const trimmed = url.trim();
      if (!trimmed) throw new Error('未配置远程地址');
      const { signal } = controller;
      const data = isTauri()
        ? await Promise.race([
            invoke('fetch_remote_json', { url: trimmed }),
            new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('请求超时')))),
          ])
        : await fetch(trimmed, { cache: 'no-store', signal }).then(resp => {
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            return resp.json();
          });
      if (!validate(data)) throw new Error('远程 JSON 格式不合法');
      const latest = loadCachedHotJson(cacheKey, current, validate);
      if (latest && olderThan(cacheKey, data, latest)) throw new Error('远程数据早于本地版本');
      // Rust may serialize object fields in a different order.
      const canonical = (value: unknown) => JSON.stringify(value, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
      const updated = canonical(data) !== canonical(current ?? latest);
      saveCachedHotJson(cacheKey, data);
      return { data: data as T, updated, status: updated ? 'updated' : 'unchanged' };
    } catch (err) {
      return { data: null, updated: false, status: 'failed', error: String(err) };
    } finally {
      clearTimeout(timer);
    }
  },

  async openExternalUrl(url: string): Promise<void> {
    const trimmed = url.trim();
    if (!trimmed) return;
    if (isTauri()) {
      await invoke('open_external_url', { url: trimmed });
      return;
    }
    if (!/^https?:\/\//i.test(trimmed)) throw new Error('仅允许打开 HTTP 或 HTTPS 链接');
    window.open(trimmed, '_blank', 'noopener,noreferrer');
  },

  async checkRemoteNonamePreset(syncUrl: string): Promise<RemotePresetInfo> {
    try {
      let data: Partial<{
        version: string;
        source: { updatedAt?: string; author?: string };
        launchOptions: string;
        fov: number;
        resolution: { label?: string };
        crosshair: { r: number; g: number; b: number };
      }> | null = null;
      if (isTauri()) {
        data = await invoke('fetch_remote_json', { url: syncUrl.trim() });
      } else {
        const resp = await fetch(syncUrl, { cache: 'no-store' });
        if (resp.ok) {
          data = await resp.json();
        }
      }
      if (data) {
        return {
          version: data.version ?? nonamePresetJson.version,
          updatedAt: data.source?.updatedAt ?? nonamePresetJson.source.updatedAt,
          author: data.source?.author ?? 'iHateTheWorld',
          launchOptions: data.launchOptions ?? nonamePresetJson.launchOptions,
          fov: data.fov ?? nonamePresetJson.fov,
          resolution: data.resolution?.label ?? nonamePresetJson.resolution.label,
          crosshair: data.crosshair ?? nonamePresetJson.crosshair,
          hasUpdate: data.version !== nonamePresetJson.version,
        };
      }
    } catch {
      // Offline or placeholder repo URL
    }
    return {
      version: nonamePresetJson.version,
      updatedAt: nonamePresetJson.source.updatedAt,
      author: nonamePresetJson.source.author,
      launchOptions: nonamePresetJson.launchOptions,
      fov: nonamePresetJson.fov,
      resolution: nonamePresetJson.resolution.label,
      crosshair: nonamePresetJson.crosshair,
      hasUpdate: false,
    };
  },
};
