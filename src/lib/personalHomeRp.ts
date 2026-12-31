import { rankWindow } from './rankWindow.ts';
import type { MatchRecord, SavedPlayer, TrackerStatus } from './tauriBridge.ts';

export type PlatformId = 'PC' | 'PS4' | 'X1' | 'SWITCH';

export const NON_MATCH_MARKER_NAMES = new Set([
  '初始基准点',
  '段位基线同步',
  '赛季重置',
]);

export const SNAPSHOT_MAP_NAMES = new Set([
  '实时快照',
  '手动快照',
]);

export interface HomeAccountOption {
  key: string;
  uid: string;
  name: string;
  platform: PlatformId;
  label?: string;
  source: 'saved' | 'tracker';
}

export interface PredatorCutoffInfo {
  platform: PlatformId;
  season: string;
  split: string;
  cutoffRp: number | null;
  updatedAt: string | null;
  isBundledSnapshot?: boolean;
  sourceKind?: 'live-api' | 'bundled-snapshot';
  schemaVerified?: boolean;
  seasonSplitVerified?: boolean;
  sourceTimeVerified?: boolean;
  unverifiedReason?: string;
}

export interface CutoffFreshness {
  status: 'live' | 'stale' | 'unknown' | 'unverified';
  isStale: boolean;
  ageHours: number | null;
  parsedAtMs: number | null;
  badge: string;
  detail: string;
}

export type CutoffDeltaStatus =
  | 'below'
  | 'equal'
  | 'above'
  | 'no-account'
  | 'no-rp'
  | 'platform-mismatch'
  | 'season-mismatch'
  | 'unverified-contract'
  | 'cutoff-unavailable';

export interface AccountRpResolution {
  rp: number | null;
  source: 'tracker' | 'history' | 'none';
  updatedAt: string | null;
}

export interface PersonalCutoffDelta {
  status: CutoffDeltaStatus;
  delta: number | null;
  absDelta: number | null;
  currentRp: number | null;
  cutoffRp: number | null;
  platform: PlatformId;
  season: string;
  split: string;
  updatedAt: string | null;
  freshness: CutoffFreshness;
  headline: string;
  subline: string;
}

export interface PersonalMatchItem {
  id: number;
  timestamp: string;
  mapName: string;
  legend: string;
  rpBefore: number;
  rpAfter: number;
  rpDelta: number;
  state: 'pos' | 'neg' | 'even';
  isSnapshot: boolean;
}

export interface PersonalRecentSummary {
  status: 'ready' | 'empty' | 'unavailable';
  items: PersonalMatchItem[];
  count: number;
  positive: number;
  negative: number;
  even: number;
  rate: number | null;
  totalDelta: number;
  hasSnapshotRows: boolean;
}

export interface Personal24hSummary {
  status: 'ready' | 'empty' | 'unknown' | 'unavailable';
  delta24h: number | null;
  matchCount24h: number;
  items: PersonalMatchItem[];
  bars: PersonalMatchItem[];
  maxAbsDelta: number;
  unparseableCount: number;
}

const nf = new Intl.NumberFormat('zh-CN');
const VALID_PLATFORMS = new Set<PlatformId>(['PC', 'PS4', 'X1', 'SWITCH']);

function normalizePlatform(raw: string | null | undefined): PlatformId {
  const upper = String(raw ?? '').trim().toUpperCase() as PlatformId;
  return VALID_PLATFORMS.has(upper) ? upper : 'PC';
}

export function makeAccountKey(platform: string, uid: string): string {
  return `${normalizePlatform(platform)}:${uid.trim()}`;
}

export function buildHomeAccountOptions(
  savedPlayers: readonly SavedPlayer[],
  trackerStatus: TrackerStatus | null,
): HomeAccountOption[] {
  const seen = new Set<string>();
  const out: HomeAccountOption[] = [];

  for (const sp of savedPlayers) {
    const uid = sp.uid.trim();
    if (!uid) continue;
    const platform = normalizePlatform(sp.platform);
    const key = `${platform}:${uid}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      uid,
      name: sp.name.trim() || uid,
      platform,
      label: sp.label,
      source: 'saved',
    });
  }

  if (trackerStatus?.uid?.trim()) {
    const uid = trackerStatus.uid.trim();
    const platform = normalizePlatform(trackerStatus.platform);
    const key = `${platform}:${uid}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({
        key,
        uid,
        name: uid,
        platform,
        label: trackerStatus.active ? '追分中' : '上次追踪',
        source: 'tracker',
      });
    }
  }

  return out;
}

export function pickDefaultAccountKey(
  options: readonly HomeAccountOption[],
  trackerStatus: TrackerStatus | null,
  preferredKey?: string | null,
): string {
  if (preferredKey && options.some((o) => o.key === preferredKey)) {
    return preferredKey;
  }
  if (trackerStatus?.active && trackerStatus.uid?.trim()) {
    const activeKey = makeAccountKey(trackerStatus.platform, trackerStatus.uid);
    if (options.some((o) => o.key === activeKey)) return activeKey;
  }
  return options[0]?.key ?? '';
}

/**
 * Parses timestamps such as:
 * - "2026-12-28 18:39:12 +08:00"
 * - "2026-12-31 11:15:00"
 * - "2026-12-31 11:15"
 * - ISO-8601 strings
 * Rejects year-less strings like "12-21 19:15" to avoid guessing the year.
 */
export function parseStrictTimestampMs(raw: string | null | undefined): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Format: YYYY-MM-DD HH:mm[:ss] [+HH:MM|-HH:MM|Z]
  const tzMatch = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?\s*([+-]\d{2}:?\d{2}|Z)$/.exec(trimmed);
  if (tzMatch) {
    const [, y, m, d, hh, mm, ss = '00', tzRaw] = tzMatch;
    const tz = tzRaw === 'Z' ? 'Z' : tzRaw.includes(':') ? tzRaw : `${tzRaw.slice(0, 3)}:${tzRaw.slice(3)}`;
    const parsed = Date.parse(`${y}-${m}-${d}T${hh}:${mm}:${ss}${tz}`);
    return Number.isFinite(parsed) ? parsed : null;
  }

  // Format: YYYY-MM-DD HH:mm[:ss] (local wall time)
  const localMatch = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (localMatch) {
    const year = Number(localMatch[1]);
    const month = Number(localMatch[2]);
    const day = Number(localMatch[3]);
    const hour = Number(localMatch[4]);
    const minute = Number(localMatch[5]);
    const second = Number(localMatch[6] ?? '0');
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
      return null;
    }
    const dt = new Date(year, month - 1, day, hour, minute, second, 0);
    if (
      dt.getFullYear() !== year ||
      dt.getMonth() !== month - 1 ||
      dt.getDate() !== day
    ) {
      return null;
    }
    return dt.getTime();
  }

  // Full ISO-8601 with explicit year and time
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

export function evaluateCutoffFreshness(
  updatedAt: string | null | undefined,
  nowMs: number,
  options?: {
    staleThresholdHours?: number;
    isBundledSnapshot?: boolean;
    schemaVerified?: boolean;
    seasonSplitVerified?: boolean;
    sourceTimeVerified?: boolean;
    unverifiedReason?: string;
  },
): CutoffFreshness {
  const threshold = options?.staleThresholdHours ?? 24;
  const isBundled = options?.isBundledSnapshot ?? false;
  const parsedAtMs = parseStrictTimestampMs(updatedAt);

  const isContractUnverified =
    !isBundled &&
    (options?.schemaVerified === false ||
      options?.seasonSplitVerified === false ||
      options?.sourceTimeVerified === false);

  if (isContractUnverified) {
    return {
      status: 'unverified',
      isStale: true,
      ageHours: parsedAtMs != null ? (nowMs - parsedAtMs) / (1000 * 60 * 60) : null,
      parsedAtMs,
      badge: '数据/赛段未验证',
      detail:
        options?.unverifiedReason ??
        '上游响应缺少确证赛段或源时间字段，已按 fail-closed 拒标实时',
    };
  }

  if (parsedAtMs == null) {
    return {
      status: 'unknown',
      isStale: true,
      ageHours: null,
      parsedAtMs: null,
      badge: '时间未知',
      detail: '门槛更新时间缺失或无法解析，暂不视为实时',
    };
  }

  const ageHours = (nowMs - parsedAtMs) / (1000 * 60 * 60);
  if (ageHours > threshold) {
    const ageLabel = ageHours >= 48 ? `${Math.floor(ageHours / 24)} 天前` : `${Math.floor(ageHours)} 小时前`;
    return {
      status: 'stale',
      isStale: true,
      ageHours,
      parsedAtMs,
      badge: isBundled ? '静态快照·已过期' : '已过期',
      detail: `门槛快照更新于 ${ageLabel}，超过 ${threshold} 小时，非实时`,
    };
  }

  if (isBundled) {
    return {
      status: 'stale',
      isStale: true,
      ageHours,
      parsedAtMs,
      badge: '静态快照',
      detail: '内置静态门槛快照，非实时拉取',
    };
  }

  return {
    status: 'live',
    isStale: false,
    ageHours,
    parsedAtMs,
    badge: '实时',
    detail: '',
  };
}

/**
 * Resolves the selected account's current RP strictly from that account's own
 * tracker status or match history. Never falls back to another account or leader data.
 */
export function resolveAccountCurrentRp(
  account: HomeAccountOption | null,
  history: readonly MatchRecord[],
  trackerStatus: TrackerStatus | null,
): AccountRpResolution {
  if (!account) {
    return { rp: null, source: 'none', updatedAt: null };
  }

  const trackerMatches = Boolean(
    trackerStatus &&
      trackerStatus.uid.trim() === account.uid &&
      normalizePlatform(trackerStatus.platform) === account.platform &&
      typeof trackerStatus.lastRp === 'number' &&
      Number.isFinite(trackerStatus.lastRp),
  );

  if (trackerMatches && trackerStatus?.active && trackerStatus.lastRp != null) {
    return {
      rp: trackerStatus.lastRp,
      source: 'tracker',
      updatedAt: trackerStatus.lastPoll ?? null,
    };
  }

  for (let i = history.length - 1; i >= 0; i -= 1) {
    const rec = history[i];
    if (typeof rec.rpAfter === 'number' && Number.isFinite(rec.rpAfter)) {
      return {
        rp: rec.rpAfter,
        source: 'history',
        updatedAt: rec.timestamp || null,
      };
    }
  }

  if (trackerMatches && trackerStatus?.lastRp != null) {
    return {
      rp: trackerStatus.lastRp,
      source: 'tracker',
      updatedAt: trackerStatus.lastPoll ?? null,
    };
  }

  return { rp: null, source: 'none', updatedAt: null };
}

function normalizeSeasonSplitToken(season: string, split: string): string {
  const s = season.trim().toUpperCase().replace(/^SEASON\s*/i, 'S');
  const sp = split.trim().toUpperCase().replace(/\s+/g, '');
  return `${s}:${sp}`;
}

function extractSeasonSplitFromAccountTag(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const sMatch = /(?:^|[^a-z0-9])s(?:eason)?\s*(\d+)/i.exec(raw);
  const spMatch = /split\s*([12])/i.exec(raw);
  if (!sMatch) return null;
  const season = `S${sMatch[1]}`;
  const split = spMatch ? `SPLIT${spMatch[1]}` : '';
  return split ? `${season}:${split}` : season;
}

export function computePersonalCutoffDelta(params: {
  account: HomeAccountOption | null;
  currentRp: number | null;
  accountSeasonTag?: string | null;
  cutoff: PredatorCutoffInfo;
  nowMs: number;
  staleThresholdHours?: number;
}): PersonalCutoffDelta {
  const { account, currentRp, accountSeasonTag, cutoff, nowMs, staleThresholdHours } = params;
  const isLiveApi = cutoff.sourceKind === 'live-api' && !cutoff.isBundledSnapshot;
  const hasMissingLiveSeasonSplit =
    isLiveApi && (!cutoff.season.trim() || !cutoff.split.trim());
  const isUnverifiedLiveContract =
    !cutoff.isBundledSnapshot &&
    (cutoff.schemaVerified === false ||
      cutoff.seasonSplitVerified === false ||
      cutoff.sourceTimeVerified === false ||
      hasMissingLiveSeasonSplit);

  const freshness = evaluateCutoffFreshness(cutoff.updatedAt, nowMs, {
    staleThresholdHours,
    isBundledSnapshot: cutoff.isBundledSnapshot,
    schemaVerified: isUnverifiedLiveContract ? false : cutoff.schemaVerified,
    seasonSplitVerified: hasMissingLiveSeasonSplit ? false : cutoff.seasonSplitVerified,
    sourceTimeVerified: cutoff.sourceTimeVerified,
    unverifiedReason: cutoff.unverifiedReason,
  });

  const base = {
    currentRp,
    cutoffRp: cutoff.cutoffRp,
    platform: cutoff.platform,
    season: cutoff.season,
    split: cutoff.split,
    updatedAt: cutoff.updatedAt,
    freshness,
  };

  if (!account) {
    return {
      ...base,
      status: 'no-account',
      delta: null,
      absDelta: null,
      headline: '未绑定账号',
      subline: '前往战绩页绑定后计算与猎杀门槛差值',
    };
  }

  if (account.platform !== cutoff.platform) {
    return {
      ...base,
      status: 'platform-mismatch',
      delta: null,
      absDelta: null,
      headline: '跨平台不计算',
      subline: `账号为 ${account.platform}，门槛仅适用 ${cutoff.platform}`,
    };
  }

  if (cutoff.cutoffRp == null || !Number.isFinite(cutoff.cutoffRp)) {
    return {
      ...base,
      status: 'cutoff-unavailable',
      delta: null,
      absDelta: null,
      headline: '门槛暂不可用',
      subline: currentRp != null ? `当前 ${nf.format(currentRp)} RP · 缺少当前赛段门槛` : '缺少当前赛段门槛数据',
    };
  }

  if (isUnverifiedLiveContract) {
    return {
      ...base,
      status: 'unverified-contract',
      delta: null,
      absDelta: null,
      headline: '数据/赛段未验证',
      subline:
        cutoff.unverifiedReason ??
        '上游未确证赛段或源更新时间，不宣称同比差值',
    };
  }

  if (accountSeasonTag) {
    const acctToken = extractSeasonSplitFromAccountTag(accountSeasonTag);
    const cutoffFull = normalizeSeasonSplitToken(cutoff.season, cutoff.split);
    const cutoffSeasonOnly = cutoff.season.trim().toUpperCase();
    if (acctToken && acctToken !== cutoffFull && acctToken !== cutoffSeasonOnly) {
      return {
        ...base,
        status: 'season-mismatch',
        delta: null,
        absDelta: null,
        headline: '跨赛段不计算',
        subline: `账号赛季 ${accountSeasonTag} 与门槛赛段不一致`,
      };
    }
  }

  if (currentRp == null || !Number.isFinite(currentRp)) {
    return {
      ...base,
      status: 'no-rp',
      delta: null,
      absDelta: null,
      headline: '暂无个人 RP',
      subline: `门槛 ${nf.format(cutoff.cutoffRp)} RP · 战绩页查分后更新`,
    };
  }

  const delta = currentRp - cutoff.cutoffRp;
  const absDelta = Math.abs(delta);
  if (delta < 0) {
    return {
      ...base,
      status: 'below',
      delta,
      absDelta,
      headline: `差 ${nf.format(absDelta)} RP`,
      subline: `当前 ${nf.format(currentRp)} · 门槛 ${nf.format(cutoff.cutoffRp)}`,
    };
  }
  if (delta > 0) {
    return {
      ...base,
      status: 'above',
      delta,
      absDelta,
      headline: `高出 ${nf.format(absDelta)} RP`,
      subline: `当前 ${nf.format(currentRp)} · 门槛 ${nf.format(cutoff.cutoffRp)}`,
    };
  }
  return {
    ...base,
    status: 'equal',
    delta: 0,
    absDelta: 0,
    headline: '持平 0 RP',
    subline: `当前 ${nf.format(currentRp)} · 门槛 ${nf.format(cutoff.cutoffRp)}`,
  };
}

export function isRealPersonalMatchRecord(record: MatchRecord): boolean {
  if (!record || typeof record !== 'object') return false;
  if (NON_MATCH_MARKER_NAMES.has(record.mapName)) return false;
  if (typeof record.rpDelta !== 'number' || !Number.isFinite(record.rpDelta)) return false;
  if (typeof record.rpAfter !== 'number' || !Number.isFinite(record.rpAfter)) return false;
  return true;
}

function toPersonalMatchItem(record: MatchRecord): PersonalMatchItem {
  const state: 'pos' | 'neg' | 'even' =
    record.rpDelta > 0 ? 'pos' : record.rpDelta < 0 ? 'neg' : 'even';
  return {
    id: record.id,
    timestamp: record.timestamp,
    mapName: record.mapName || '未知地图',
    legend: record.legend || '未知传奇',
    rpBefore: record.rpBefore,
    rpAfter: record.rpAfter,
    rpDelta: record.rpDelta,
    state,
    isSnapshot: SNAPSHOT_MAP_NAMES.has(record.mapName),
  };
}

export function computePersonalRecentSummary(
  history: readonly MatchRecord[] | null,
  limit = 24,
): PersonalRecentSummary {
  if (history === null) {
    return {
      status: 'unavailable',
      items: [],
      count: 0,
      positive: 0,
      negative: 0,
      even: 0,
      rate: null,
      totalDelta: 0,
      hasSnapshotRows: false,
    };
  }

  const realRecords = history.filter(isRealPersonalMatchRecord);
  const sliced = realRecords.slice(-limit).map(toPersonalMatchItem);
  if (sliced.length === 0) {
    return {
      status: 'empty',
      items: [],
      count: 0,
      positive: 0,
      negative: 0,
      even: 0,
      rate: null,
      totalDelta: 0,
      hasSnapshotRows: false,
    };
  }

  const win = rankWindow(sliced.map((item) => item.rpDelta));
  const totalDelta = sliced.reduce((sum, item) => sum + item.rpDelta, 0);
  return {
    status: 'ready',
    items: sliced,
    count: sliced.length,
    positive: win.positive,
    negative: win.negative,
    even: win.even,
    rate: win.rate,
    totalDelta,
    hasSnapshotRows: sliced.some((item) => item.isSnapshot),
  };
}

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

export function computePersonal24hSummary(
  history: readonly MatchRecord[] | null,
  nowMs: number,
  barLimit = 12,
): Personal24hSummary {
  if (history === null) {
    return {
      status: 'unavailable',
      delta24h: null,
      matchCount24h: 0,
      items: [],
      bars: [],
      maxAbsDelta: 1,
      unparseableCount: 0,
    };
  }

  const realRecords = history.filter(isRealPersonalMatchRecord);
  const windowStart = nowMs - TWENTY_FOUR_HOURS_MS;
  const windowEnd = nowMs + CLOCK_SKEW_TOLERANCE_MS;

  const inWindow: PersonalMatchItem[] = [];
  let unparseableCount = 0;

  for (const rec of realRecords) {
    const tsMs = parseStrictTimestampMs(rec.timestamp);
    if (tsMs == null) {
      unparseableCount += 1;
      continue;
    }
    if (tsMs >= windowStart && tsMs <= windowEnd) {
      inWindow.push(toPersonalMatchItem(rec));
    }
  }

  if (inWindow.length === 0) {
    return {
      status: unparseableCount > 0 ? 'unknown' : 'empty',
      delta24h: null,
      matchCount24h: 0,
      items: [],
      bars: [],
      maxAbsDelta: 1,
      unparseableCount,
    };
  }

  const delta24h = inWindow.reduce((sum, item) => sum + item.rpDelta, 0);
  const bars = inWindow.slice(-barLimit);
  const maxAbsDelta = Math.max(1, ...bars.map((b) => Math.abs(b.rpDelta)));

  return {
    status: 'ready',
    delta24h,
    matchCount24h: inWindow.length,
    items: inWindow,
    bars,
    maxAbsDelta,
    unparseableCount,
  };
}

export function formatShortUpdatedAt(raw: string | null | undefined): string {
  if (!raw) return '时间未知';
  const trimmed = raw.trim();
  // "2026-12-28 18:39:12 +08:00" -> "12-28 18:39"
  const m = /^\d{4}-(\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(trimmed);
  if (m) return `${m[1]} ${m[2]}`;
  return trimmed;
}
