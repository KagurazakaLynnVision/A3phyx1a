import trafficJson from '../../presets/player_traffic.json';

export type FollowerPlatform = 'B站' | 'Twitch' | 'YouTube' | '抖音';

export interface TwitchTrafficInfo {
  login: string;
  avgViewers30d: number;
  peakViewers30d?: number;
  hoursStreamed30d?: number;
  followersGained30d?: number;
  date: string;
}

export interface PlayerFollowerInfo {
  /** Total followers/subscribers summed across all verified platforms */
  count: number;
  /** Platform with the largest count */
  platform: FollowerPlatform;
  /** Verified per-platform counts (unverified platforms intentionally omitted) */
  platforms: Partial<Record<FollowerPlatform, number>>;
  /** Snapshot date per platform so mixed dates are never misrepresented */
  platformDates: Partial<Record<FollowerPlatform, string>>;
  /** Optional TwitchTracker last-30-days daily traffic snapshot */
  twitchTraffic?: TwitchTrafficInfo;
  /** Latest snapshot date across included platforms */
  date: string;
}

interface RawTrafficEntry {
  twitchLogin?: string;
  twitchFollowers?: number;
  twitchFollowersDate?: string;
  avgViewers30d?: number;
  peakViewers30d?: number;
  hoursStreamed30d?: number;
  followersGained30d?: number;
  twitchTrafficDate?: string;
  bilibiliUid?: string;
  bilibiliFollowers?: number;
  bilibiliFollowersDate?: string;
}

const LIVE_TRAFFIC: Record<string, RawTrafficEntry> =
  (trafficJson as { players?: Record<string, RawTrafficEntry> }).players ?? {};

/**
 * Verified YouTube subscriber snapshots (approx public rounded counts, 2026-12-25).
 */
const YOUTUBE_SNAPSHOTS: Record<string, { count: number; date: string }> = {
  iitztimmy: { count: 1_900_000, date: '2026-12-25' },
  faide: { count: 1_300_000, date: '2026-12-25' },
  ras: { count: 824_000, date: '2026-12-25' },
  hiswattson: { count: 522_000, date: '2026-12-25' },
  selly: { count: 491_000, date: '2026-12-25' },
  imperialhal: { count: 382_000, date: '2026-12-25' },
  mande: { count: 256_000, date: '2026-12-25' },
  genburten: { count: 256_000, date: '2026-12-25' },
  yukaf: { count: 157_000, date: '2026-12-25' },
  verhulst: { count: 156_000, date: '2026-12-25' },
  sweetdreams: { count: 130_000, date: '2026-12-25' },
  lykq: { count: 41_800, date: '2026-12-25' },
  roieee: { count: 4_430, date: '2026-12-25' },
};

/**
 * Verified Douyin follower counts captured directly from public Douyin profiles
 * (2026-12-25; main accounts only — secondary alt accounts noted in comments).
 */
const DOUYIN_SNAPSHOTS: Record<string, { count: number; handle: string; date: string }> = {
  apex_qq: { count: 1_095_000, handle: '21306770991', date: '2026-12-25' },
  xiaore: { count: 755_000, handle: '42138439409', date: '2026-12-25' }, // 分身 @小惹Return (69659670534) 10.5万 未重复累加
  pite174: { count: 625_000, handle: 'pite174', date: '2026-12-25' },
  '3mz': { count: 226_000, handle: '598905897', date: '2026-12-25' },
  dandanshu: { count: 133_000, handle: '1939782751', date: '2026-12-25' },
  roieee: { count: 101_000, handle: '44373880040', date: '2026-12-25' },
  noname: { count: 100_000, handle: 'whywasiborn', date: '2026-12-25' },
  lqdud_laodiao: { count: 65_000, handle: 'LQDuD', date: '2026-12-25' },
  hinson_xizhuang: { count: 52_000, handle: 'YPM0815', date: '2026-12-25' },
  kasssa_kasha: { count: 49_000, handle: '75098564777', date: '2026-12-25' },
  eastyy_dengyuandong: { count: 46_000, handle: 'Broke_H1art', date: '2026-12-25' },
  wenxx: { count: 30_000, handle: '76034760270', date: '2026-12-25' },
  ckkongbai: { count: 24_000, handle: 'ckkongbai', date: '2026-12-25' },
  gugu_gusenpai: { count: 18_000, handle: '66151111584', date: '2026-12-25' },
  apex_jr: { count: 6_135, handle: '46300957694', date: '2026-12-25' },
};

function buildFollowerRecord(id: string): PlayerFollowerInfo | undefined {
  const live = LIVE_TRAFFIC[id];
  const yt = YOUTUBE_SNAPSHOTS[id];
  const dy = DOUYIN_SNAPSHOTS[id];

  const platforms: Partial<Record<FollowerPlatform, number>> = {};
  const platformDates: Partial<Record<FollowerPlatform, string>> = {};

  if (live?.bilibiliFollowers && live.bilibiliFollowers > 0) {
    platforms.B站 = live.bilibiliFollowers;
    if (live.bilibiliFollowersDate) platformDates.B站 = live.bilibiliFollowersDate;
  }
  if (live?.twitchFollowers && live.twitchFollowers > 0) {
    platforms.Twitch = live.twitchFollowers;
    if (live.twitchFollowersDate) platformDates.Twitch = live.twitchFollowersDate;
  }
  if (yt && yt.count > 0) {
    platforms.YouTube = yt.count;
    platformDates.YouTube = yt.date;
  }
  if (dy && dy.count > 0) {
    platforms.抖音 = dy.count;
    platformDates.抖音 = dy.date;
  }

  const entries = Object.entries(platforms).filter(
    (entry): entry is [FollowerPlatform, number] => typeof entry[1] === 'number' && entry[1] > 0,
  );
  if (entries.length === 0) return undefined;

  const count = entries.reduce((sum, [, n]) => sum + n, 0);
  entries.sort((a, b) => b[1] - a[1]);
  const platform = entries[0][0];

  const dates = Object.values(platformDates).filter((d): d is string => !!d).sort();
  const date = dates[dates.length - 1] ?? '2026-12-25';

  const twitchTraffic: TwitchTrafficInfo | undefined =
    live?.avgViewers30d && live.avgViewers30d > 0 && live.twitchLogin
      ? {
          login: live.twitchLogin,
          avgViewers30d: live.avgViewers30d,
          peakViewers30d: live.peakViewers30d,
          hoursStreamed30d: live.hoursStreamed30d,
          followersGained30d: live.followersGained30d,
          date: live.twitchTrafficDate ?? date,
        }
      : undefined;

  return { count, platform, platforms, platformDates, twitchTraffic, date };
}

const ALL_IDS = new Set<string>([
  ...Object.keys(LIVE_TRAFFIC),
  ...Object.keys(YOUTUBE_SNAPSHOTS),
  ...Object.keys(DOUYIN_SNAPSHOTS),
]);

export const PLAYER_FOLLOWERS: Record<string, PlayerFollowerInfo> = {};
for (const id of ALL_IDS) {
  const rec = buildFollowerRecord(id);
  if (rec) PLAYER_FOLLOWERS[id] = rec;
}

export function formatFollowers(count: number): string {
  if (count >= 10_000) {
    return `${(count / 10_000).toFixed(1)}万`;
  }
  return count.toLocaleString('en-US');
}

export function formatFollowerBadgeLabel(info: PlayerFollowerInfo): string {
  const activePlatforms = Object.keys(info.platforms).filter(
    (k) => (info.platforms[k as FollowerPlatform] ?? 0) > 0,
  );
  if (activePlatforms.length > 1) {
    return `${formatFollowers(info.count)} · 全平台`;
  }
  return `${formatFollowers(info.count)} · ${info.platform}`;
}

export function formatTrafficBadgeLabel(info: PlayerFollowerInfo): string | null {
  const t = info.twitchTraffic;
  if (!t || t.avgViewers30d <= 0) return null;
  return `日均 ${t.avgViewers30d.toLocaleString('en-US')}`;
}

export function formatFollowerBreakdown(info: PlayerFollowerInfo): string {
  const parts = Object.entries(info.platforms)
    .filter((entry): entry is [FollowerPlatform, number] => typeof entry[1] === 'number' && entry[1] > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([plat, n]) => {
      const d = info.platformDates[plat];
      return d ? `${plat} ${formatFollowers(n)} (${d})` : `${plat} ${formatFollowers(n)}`;
    });
  const base = `${parts.join(' + ')}（合计 ${formatFollowers(info.count)}）`;
  const t = info.twitchTraffic;
  if (!t) return base;
  const gained =
    typeof t.followersGained30d === 'number'
      ? ` · 涨粉 ${t.followersGained30d >= 0 ? '+' : ''}${t.followersGained30d.toLocaleString('en-US')}`
      : '';
  const peak = typeof t.peakViewers30d === 'number' ? ` · 峰 ${t.peakViewers30d.toLocaleString('en-US')}` : '';
  const hrs = typeof t.hoursStreamed30d === 'number' ? ` · 播 ${t.hoursStreamed30d}h` : '';
  return `${base}\nTwitch 近 30 天流量 (${t.date})：均观 ${t.avgViewers30d.toLocaleString('en-US')}${peak}${hrs}${gained}`;
}

const NAME_ALIAS_KEYS: Record<string, string> = {
  '3mz': '3mz',
  pite: 'pite174',
  pite174: 'pite174',
  roieee: 'roieee',
  lqdud: 'lqdud_laodiao',
  xiaokai: 'xiaokai',
  kasssa: 'kasssa_kasha',
  gugu: 'gugu_gusenpai',
  bjjs_012: 'dandanshu',
  hinson: 'hinson_xizhuang',
  eastyy: 'eastyy_dengyuandong',
  dengyuandong: 'eastyy_dengyuandong',
  wenxx: 'wenxx',
  xiaore: 'xiaore',
  小惹: 'xiaore',
  lizhi: 'lizhi',
  荔枝: 'lizhi',
  荔枝kouun: 'lizhi',
  ckkongbai: 'ckkongbai',
  ck: 'ckkongbai',
  iitztimmy: 'iitztimmy',
  imperialhal: 'imperialhal',
  faide: 'faide',
  sweetdreams: 'sweetdreams',
  hiswattson: 'hiswattson',
  mande: 'mande',
  albralelie: 'albralelie',
  genburten: 'genburten',
  verhulst: 'verhulst',
  selly: 'selly',
  yukaf: 'yukaf',
  ras: 'ras',
  zer0: 'zer0',
  reps: 'reps',
  tsm_reps: 'reps',
  lykq: 'lykq',
  lykq8don: 'lykq',
  rejf4: 'lykq',
  koyful: 'koyful',
  sacred: 'sacred',
  zuni: 'zuni',
  ssssshaoooo: 'ssssshaoooo',
  波風水雞: 'ssssshaoooo',
  波风水鸡: 'ssssshaoooo',
  波风水门: 'ssssshaoooo',
  extesyy: 'extesyy',
  shivfps: 'shivfps',
  shiv: 'shivfps',
  aceu: 'aceu',
  crylix: 'crylix',
  crylixblooom: 'crylix',
  euriece: 'euriece',
  monsoon: 'monsoon',
  funfps: 'funfps',
  wxltzy: 'wxltzy',
  gild: 'gild',
  sikezz: 'sikezz',
};

export function getPlayerFollowerInfo(id: string, name?: string): PlayerFollowerInfo | undefined {
  if (PLAYER_FOLLOWERS[id]) return PLAYER_FOLLOWERS[id];
  const lowerId = id.toLowerCase();
  if (PLAYER_FOLLOWERS[lowerId]) return PLAYER_FOLLOWERS[lowerId];
  const aliasFromId = NAME_ALIAS_KEYS[lowerId];
  if (aliasFromId && PLAYER_FOLLOWERS[aliasFromId]) return PLAYER_FOLLOWERS[aliasFromId];
  if (name) {
    const clean = name.split('·')[0].trim().toLowerCase();
    const aliasFromName = NAME_ALIAS_KEYS[clean];
    if (aliasFromName && PLAYER_FOLLOWERS[aliasFromName]) return PLAYER_FOLLOWERS[aliasFromName];
    if (PLAYER_FOLLOWERS[clean]) return PLAYER_FOLLOWERS[clean];
  }
  return undefined;
}

/**
 * Compare two follower records:
 * - 'global' (default): Combined verified total across all platforms high -> low, then unknown.
 * - 'cn': Players with a B站 or 抖音 count first (sorted by total high -> low), then others, then unknown.
 */
export function compareByFollowers(
  a: PlayerFollowerInfo | undefined,
  b: PlayerFollowerInfo | undefined,
  scope: 'cn' | 'global',
): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  if (scope === 'cn') {
    const aCn = (a.platforms.B站 ?? 0) > 0 || (a.platforms.抖音 ?? 0) > 0 ? 1 : 0;
    const bCn = (b.platforms.B站 ?? 0) > 0 || (b.platforms.抖音 ?? 0) > 0 ? 1 : 0;
    if (aCn !== bCn) return bCn - aCn;
  }
  return b.count - a.count;
}

export function compareByDailyTraffic(
  a: PlayerFollowerInfo | undefined,
  b: PlayerFollowerInfo | undefined,
): number {
  const av = a?.twitchTraffic?.avgViewers30d ?? 0;
  const bv = b?.twitchTraffic?.avgViewers30d ?? 0;
  if (av !== bv) return bv - av;
  return compareByFollowers(a, b, 'global');
}
