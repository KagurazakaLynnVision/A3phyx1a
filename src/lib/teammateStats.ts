import { formatSeasonLabel, type SeasonRankRecord } from './rankProfile.ts';
import type { SummaryRecord } from './summary';
import type { MatchRecord } from './tauriBridge';

export const TEAMMATE_ALIAS_KEY = 'apex-studio-teammate-aliases-v1';
export const MATCH_SEASONS_KEY_PREFIX = 'apex-studio-match-seasons-v1:';
export const TEAMMATE_ALIAS_EVENT = 'apex-teammate-aliases-updated';

const AUTO_MATCH_WINDOW_MS = 20 * 60 * 1000;
const CURRENT_SEASON_FALLBACK_MS = 45 * 24 * 60 * 60 * 1000;

export type TeammateDirectory = Record<string, { label: string; primaryUid?: string }>;

export interface SquadManualLike {
  id: string;
  timestamp: string;
  rpDelta: number;
  teammates: string[];
  seasonKey?: string;
  seasonLabel?: string;
  note?: string;
}

const isValidUid = (id: unknown): id is string => typeof id === 'string' && /^\d{15,22}$/.test(id);

export function loadTeammateDirectory(): TeammateDirectory {
  try {
    const raw = JSON.parse(localStorage.getItem(TEAMMATE_ALIAS_KEY) || '{}') as Record<string, unknown>;
    const dir: TeammateDirectory = {};
    for (const [uid, entry] of Object.entries(raw)) {
      if (!isValidUid(uid) || !entry || typeof entry !== 'object') continue;
      const obj = entry as { label?: unknown; name?: unknown; primaryUid?: unknown };
      // SummaryMonitor writes `label`; keep fallback to legacy `name` if ever present.
      const label = typeof obj.label === 'string' ? obj.label : typeof obj.name === 'string' ? obj.name : '';
      const primaryUid = isValidUid(obj.primaryUid) ? obj.primaryUid : undefined;
      dir[uid] = { label: label.trim(), primaryUid };
    }
    return dir;
  } catch {
    return {};
  }
}

export function resolvePrimaryUid(uid: string, directory: TeammateDirectory): string {
  let cur = uid;
  const visited = new Set<string>();
  while (directory[cur]?.primaryUid && !visited.has(cur)) {
    visited.add(cur);
    cur = directory[cur].primaryUid!;
  }
  return cur;
}

export function loadMatchSeasonMap(accountKey?: string): Record<string, string> {
  if (!accountKey) return {};
  try {
    const raw = JSON.parse(localStorage.getItem(MATCH_SEASONS_KEY_PREFIX + accountKey) || '{}');
    return raw && typeof raw === 'object' ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveMatchSeasonMap(accountKey: string, map: Record<string, string>): void {
  if (!accountKey) return;
  try {
    localStorage.setItem(MATCH_SEASONS_KEY_PREFIX + accountKey, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function parseMatchTimestampMs(timestamp: string): number {
  if (!timestamp) return NaN;
  const iso = timestamp.trim().replace(' ', 'T');
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : NaN;
}

export function resolveSeasonInfo(
  matchId: string | number | undefined,
  timestamp: string,
  seasonMap: Record<string, string>,
  currentSeason?: string | null,
  seasonRecords?: SeasonRankRecord[],
  nowMs = Date.now(),
): { key: string; label: string } {
  const mapped = matchId !== undefined ? seasonMap[String(matchId)] : undefined;
  if (mapped) {
    return { key: mapped.trim().toLowerCase(), label: formatSeasonLabel(mapped) };
  }

  const ts = parseMatchTimestampMs(timestamp);
  if (Number.isFinite(ts) && seasonRecords && seasonRecords.length > 0) {
    // Match exact day/month against any recorded season snapshot if close (within 2 days)
    const exact = seasonRecords
      .map((s) => ({ s, diff: Math.abs(Date.parse(s.updatedAt.replace(' ', 'T')) - ts) }))
      .filter((x) => Number.isFinite(x.diff) && x.diff <= 7 * 24 * 60 * 60 * 1000)
      .sort((a, b) => a.diff - b.diff)[0];
    if (exact) {
      return { key: exact.s.seasonKey.toLowerCase(), label: exact.s.seasonLabel };
    }
  }

  if (currentSeason && Number.isFinite(ts) && Math.abs(nowMs - ts) <= CURRENT_SEASON_FALLBACK_MS) {
    return { key: currentSeason.trim().toLowerCase(), label: formatSeasonLabel(currentSeason) };
  }

  if (Number.isFinite(ts)) {
    const d = new Date(ts);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    return { key: `ym:${y}-${m}`, label: `${y}年${m}月` };
  }

  return { key: 'unknown', label: '未分组赛季' };
}

export interface AutoMatchedGame {
  matchId: number;
  timestamp: string;
  rpDelta: number;
  seasonKey: string;
  seasonLabel: string;
  /** Matched OCR summary record if any */
  summaryPath?: string;
  summaryUids: string[];
  /** Canonical teammate participants on this match (deduped) */
  participants: Array<{
    key: string;
    name: string;
    uids: string[];
    source: 'ocr' | 'manual' | 'both';
  }>;
}

export interface TeammateSeasonBreakdown {
  seasonKey: string;
  seasonLabel: string;
  games: number;
  totalRp: number;
  gainRp: number;
  lossRp: number;
  avgRp: number;
  winRate: number;
}

export interface TeammateComputedStat {
  key: string;
  name: string;
  uids: string[];
  games: number;
  autoOcrGames: number;
  manualGames: number;
  totalRp: number;
  gainRp: number;
  lossRp: number;
  avgRp: number;
  positiveGames: number;
  negativeGames: number;
  winRate: number;
  bestRp: number;
  worstRp: number;
  bySeason: TeammateSeasonBreakdown[];
}

export interface TeammateStatsResult {
  stats: TeammateComputedStat[];
  seasons: Array<{ key: string; label: string; games: number; latestTs: number }>;
  matchedGames: AutoMatchedGame[];
  ocrLinkedCount: number;
  totalRealMatches: number;
  knownUidCount: number;
  manualEntryCount: number;
}

function fileBasename(p?: string | null): string {
  if (!p) return '';
  return p.split(/[\\/]/).pop()?.toLowerCase() ?? '';
}

function ocrCardNamesForTeammates(rec: SummaryRecord): string[] {
  if (!rec.cards || rec.cards.length === 0) return [];
  const mySlot = rec.slot ?? 1;
  return rec.cards
    .filter((_, idx) => idx !== mySlot)
    .map((c) => c?.name?.trim() || '')
    .filter(Boolean);
}

/**
 * Automatically pairs MatchRecord (RP deltas from ALS status polling) with SummaryRecord
 * (screenshot OCR teammate UIDs) using exact screenshot path first, then closest 1-to-1
 * timestamp match within 20 minutes. Also merges manual tags & quick entries without double-counting.
 */
export function computeTeammateStats(params: {
  history: MatchRecord[];
  summaryRecords: SummaryRecord[];
  directory: TeammateDirectory;
  friends: string[];
  matchTags: Record<string, string[]>;
  manualEntries: SquadManualLike[];
  seasonMap: Record<string, string>;
  currentSeason?: string | null;
  seasonRecords?: SeasonRankRecord[];
  selectedSeasonKey?: string;
  nowMs?: number;
}): TeammateStatsResult {
  const {
    history,
    summaryRecords,
    directory,
    friends,
    matchTags,
    manualEntries,
    seasonMap,
    currentSeason,
    seasonRecords,
    selectedSeasonKey = 'all',
    nowMs = Date.now(),
  } = params;

  const realMatches = history.filter((m) => m && m.mapName !== '初始基准点');

  // Map friend label -> primaryUid when known so OCR UID and manual tag merge cleanly
  const labelToPrimary = new Map<string, string>();
  for (const rawUid of Object.keys(directory)) {
    const root = resolvePrimaryUid(rawUid, directory);
    const label = directory[root]?.label?.trim();
    if (label && !labelToPrimary.has(label.toLowerCase())) {
      labelToPrimary.set(label.toLowerCase(), root);
    }
  }

  // Only OCR records that carry at least 1 valid teammate UID
  const ocrWithUids = summaryRecords.filter(
    (r) => r && Array.isArray(r.ids) && r.ids.some((id) => isValidUid(id)),
  );

  // Pair matches <-> OCR screenshots (exact filename first, then closest 1-to-1 within 20 min)
  const usedOcrPaths = new Set<string>();
  const matchToOcr = new Map<number, SummaryRecord>();

  // Pass 1: exact screenshot file match
  for (const m of realMatches) {
    const base = fileBasename(m.screenshotPath);
    if (!base) continue;
    const exact = ocrWithUids.find((r) => !usedOcrPaths.has(r.path) && fileBasename(r.path) === base);
    if (exact) {
      usedOcrPaths.add(exact.path);
      matchToOcr.set(m.id, exact);
    }
  }

  // Pass 2: greedy smallest time-diff within 20 minutes
  const candidatePairs: Array<{ match: MatchRecord; ocr: SummaryRecord; diff: number }> = [];
  for (const m of realMatches) {
    if (matchToOcr.has(m.id)) continue;
    const mt = parseMatchTimestampMs(m.timestamp);
    if (!Number.isFinite(mt)) continue;
    for (const ocr of ocrWithUids) {
      if (usedOcrPaths.has(ocr.path)) continue;
      const diff = Math.abs(mt - ocr.time);
      if (diff <= AUTO_MATCH_WINDOW_MS) {
        candidatePairs.push({ match: m, ocr, diff });
      }
    }
  }
  candidatePairs.sort((a, b) => a.diff - b.diff);
  for (const pair of candidatePairs) {
    if (matchToOcr.has(pair.match.id) || usedOcrPaths.has(pair.ocr.path)) continue;
    matchToOcr.set(pair.match.id, pair.ocr);
    usedOcrPaths.add(pair.ocr.path);
  }

  // Collect matched games & available seasons
  const seasonsMap = new Map<string, { key: string; label: string; games: number; latestTs: number }>();
  const touchSeason = (key: string, label: string, ts: number) => {
    const prev = seasonsMap.get(key);
    seasonsMap.set(key, {
      key,
      label,
      games: (prev?.games ?? 0) + 1,
      latestTs: Math.max(prev?.latestTs ?? 0, Number.isFinite(ts) ? ts : 0),
    });
  };

  const knownUids = new Set<string>();
  const matchedGames: AutoMatchedGame[] = [];

  for (const m of realMatches) {
    const ocr = matchToOcr.get(m.id);
    const manualNames = matchTags[String(m.id)] ?? [];
    const ocrIds = ocr ? Array.from(new Set(ocr.ids.filter(isValidUid))) : [];
    const ocrNames = ocr ? ocrCardNamesForTeammates(ocr) : [];

    const byKey = new Map<string, { key: string; name: string; uids: Set<string>; source: 'ocr' | 'manual' | 'both' }>();

    ocrIds.forEach((rawUid, idx) => {
      const root = resolvePrimaryUid(rawUid, directory);
      knownUids.add(root);
      const alias = directory[root]?.label?.trim();
      const ocrGuess = ocrNames[idx];
      const name = alias || ocrGuess || `UID · ${rawUid.slice(-6)}`;
      const existing = byKey.get(root);
      if (existing) {
        existing.uids.add(rawUid);
        if (!alias && ocrGuess && existing.name.startsWith('UID ·')) existing.name = ocrGuess;
      } else {
        byKey.set(root, { key: root, name, uids: new Set([rawUid]), source: 'ocr' });
      }
    });

    for (const rawName of manualNames) {
      const name = rawName.trim();
      if (!name) continue;
      const mappedUid = labelToPrimary.get(name.toLowerCase());
      const key = mappedUid ?? `name:${name.toLowerCase()}`;
      const existing = byKey.get(key);
      if (existing) {
        existing.source = 'both';
        if (existing.name.startsWith('UID ·')) existing.name = name;
      } else {
        byKey.set(key, { key, name, uids: new Set(mappedUid ? [mappedUid] : []), source: 'manual' });
      }
    }

    if (byKey.size === 0) continue;

    const sInfo = resolveSeasonInfo(m.id, m.timestamp, seasonMap, currentSeason, seasonRecords, nowMs);
    touchSeason(sInfo.key, sInfo.label, parseMatchTimestampMs(m.timestamp));

    matchedGames.push({
      matchId: m.id,
      timestamp: m.timestamp,
      rpDelta: m.rpDelta,
      seasonKey: sInfo.key,
      seasonLabel: sInfo.label,
      summaryPath: ocr?.path,
      summaryUids: ocrIds,
      participants: Array.from(byKey.values()).map((p) => ({
        key: p.key,
        name: p.name,
        uids: Array.from(p.uids),
        source: p.source,
      })),
    });
  }

  // Also include friend UIDs seen in OCR directory even if manual matches only
  for (const uid of Object.keys(directory)) {
    knownUids.add(resolvePrimaryUid(uid, directory));
  }

  // Aggregate per teammate (respecting selectedSeasonKey filter for headline totals, always keeping bySeason breakdown)
  interface MutableFriend {
    key: string;
    name: string;
    uids: Set<string>;
    filteredRps: number[];
    autoOcrGames: number;
    manualGames: number;
    seasons: Map<string, { label: string; rps: number[] }>;
  }

  const agg = new Map<string, MutableFriend>();
  const ensureFriend = (key: string, name: string, uids: string[] = []): MutableFriend => {
    let f = agg.get(key);
    if (!f) {
      f = { key, name, uids: new Set(), filteredRps: [], autoOcrGames: 0, manualGames: 0, seasons: new Map() };
      agg.set(key, f);
    } else if (f.name.startsWith('UID ·') && !name.startsWith('UID ·')) {
      f.name = name;
    }
    uids.forEach((u) => f!.uids.add(u));
    return f;
  };

  // Seed friend list names only if they have matches later (or keep clean)
  for (const g of matchedGames) {
    const include = selectedSeasonKey === 'all' || g.seasonKey === selectedSeasonKey;
    for (const p of g.participants) {
      const f = ensureFriend(p.key, p.name, p.uids);
      const sb = f.seasons.get(g.seasonKey) ?? { label: g.seasonLabel, rps: [] };
      sb.rps.push(g.rpDelta);
      f.seasons.set(g.seasonKey, sb);
      if (include) {
        f.filteredRps.push(g.rpDelta);
        if (p.source === 'ocr' || p.source === 'both') f.autoOcrGames++;
        else f.manualGames++;
      }
    }
  }

  // Include quick manual entries
  for (const manual of manualEntries) {
    const sInfo = manual.seasonKey
      ? { key: manual.seasonKey, label: manual.seasonLabel || formatSeasonLabel(manual.seasonKey) }
      : resolveSeasonInfo(undefined, manual.timestamp, {}, currentSeason, seasonRecords, nowMs);
    touchSeason(sInfo.key, sInfo.label, parseMatchTimestampMs(manual.timestamp));
    const include = selectedSeasonKey === 'all' || sInfo.key === selectedSeasonKey;
    for (const rawName of manual.teammates) {
      const name = rawName.trim();
      if (!name) continue;
      const mappedUid = labelToPrimary.get(name.toLowerCase());
      const key = mappedUid ?? `name:${name.toLowerCase()}`;
      const f = ensureFriend(key, name, mappedUid ? [mappedUid] : []);
      const sb = f.seasons.get(sInfo.key) ?? { label: sInfo.label, rps: [] };
      sb.rps.push(manual.rpDelta);
      f.seasons.set(sInfo.key, sb);
      if (include) {
        f.filteredRps.push(manual.rpDelta);
        f.manualGames++;
      }
    }
  }

  // Ignore unused friends variable linting while keeping signature intuitive
  void friends;

  const stats: TeammateComputedStat[] = [];
  for (const f of agg.values()) {
    if (f.filteredRps.length === 0) continue;
    let totalRp = 0;
    let gainRp = 0;
    let lossRp = 0;
    let positiveGames = 0;
    let negativeGames = 0;
    let bestRp = -Infinity;
    let worstRp = Infinity;
    for (const rp of f.filteredRps) {
      totalRp += rp;
      if (rp > 0) {
        gainRp += rp;
        positiveGames++;
      } else if (rp < 0) {
        lossRp += Math.abs(rp);
        negativeGames++;
      }
      if (rp > bestRp) bestRp = rp;
      if (rp < worstRp) worstRp = rp;
    }

    const bySeason: TeammateSeasonBreakdown[] = Array.from(f.seasons.entries())
      .map(([seasonKey, { label, rps }]) => {
        const sTotal = rps.reduce((a, b) => a + b, 0);
        const sGain = rps.filter((v) => v > 0).reduce((a, b) => a + b, 0);
        const sLoss = rps.filter((v) => v < 0).reduce((a, b) => a + Math.abs(b), 0);
        const sPos = rps.filter((v) => v > 0).length;
        return {
          seasonKey,
          seasonLabel: label,
          games: rps.length,
          totalRp: sTotal,
          gainRp: sGain,
          lossRp: sLoss,
          avgRp: Math.round(sTotal / rps.length),
          winRate: Math.round((sPos / rps.length) * 100),
        };
      })
      .sort((a, b) => b.seasonKey.localeCompare(a.seasonKey));

    stats.push({
      key: f.key,
      name: f.name,
      uids: Array.from(f.uids),
      games: f.filteredRps.length,
      autoOcrGames: f.autoOcrGames,
      manualGames: f.manualGames,
      totalRp,
      gainRp,
      lossRp,
      avgRp: Math.round(totalRp / f.filteredRps.length),
      positiveGames,
      negativeGames,
      winRate: Math.round((positiveGames / f.filteredRps.length) * 100),
      bestRp,
      worstRp,
      bySeason,
    });
  }

  const seasons = Array.from(seasonsMap.values()).sort(
    (a, b) => b.latestTs - a.latestTs || b.key.localeCompare(a.key),
  );

  return {
    stats,
    seasons,
    matchedGames,
    ocrLinkedCount: matchedGames.filter((g) => g.summaryUids.length > 0).length,
    totalRealMatches: realMatches.length,
    knownUidCount: knownUids.size,
    manualEntryCount: manualEntries.length,
  };
}
