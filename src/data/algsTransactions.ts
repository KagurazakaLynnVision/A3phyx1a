import bundledRaw from '../../presets/algs_transactions.json';
import { buildChannelEndpoints, type UpdateChannel } from '../config/endpoints';

export interface AlgsTeamNameChange {
  id: number;
  season: string;
  region: string;
  oldName: string;
  newName: string;
  date: string;
  resolvedAt: string;
  logoLight?: string;
  logoDark?: string;
}

export interface AlgsRosterMove {
  id: number;
  season: string;
  region: string;
  eventName: string;
  teamName: string;
  action: 'add' | 'drop';
  role: string;
  playerName: string;
  date: string;
  resolvedAt: string;
}

export interface AlgsTransactionsDataset {
  source: string;
  sourceUrl: string;
  fetchedAt: string;
  seasons: {
    id: string;
    name: string;
    totalApproved: number;
    teamNameChanges: number;
    rosterMoves: number;
  }[];
  teamNameChangesCount: number;
  totalRosterMovesScanned: number;
  keptRosterMovesCount: number;
  teamNameChanges: AlgsTeamNameChange[];
  rosterMoves: AlgsRosterMove[];
}

export const BUNDLED_ALGS_TRANSACTIONS = bundledRaw as unknown as AlgsTransactionsDataset;

const ALGS_TX_CACHE_KEY = 'apex_studio_algs_tx_v1';

function isValidTxDataset(data: unknown): data is AlgsTransactionsDataset {
  const d = data as Partial<AlgsTransactionsDataset> | null;
  return Boolean(
    d &&
    typeof d.fetchedAt === 'string' &&
    Array.isArray(d.teamNameChanges) &&
    Array.isArray(d.rosterMoves)
  );
}

function loadInitialDataset(): AlgsTransactionsDataset {
  try {
    const raw = window.localStorage.getItem(ALGS_TX_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isValidTxDataset(parsed) && parsed.fetchedAt > (BUNDLED_ALGS_TRANSACTIONS.fetchedAt || '')) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage errors and fall back to bundled dataset.
  }
  return BUNDLED_ALGS_TRANSACTIONS;
}

let cachedDataset: AlgsTransactionsDataset = loadInitialDataset();

export function getAlgsTransactions(): AlgsTransactionsDataset {
  return cachedDataset;
}

export async function refreshAlgsTransactionsWithMeta(
  channel: UpdateChannel = 'jsdelivr',
  workerUrl = '',
): Promise<{ dataset: AlgsTransactionsDataset; updated: boolean }> {
  const urls = Array.from(
    new Set([
      buildChannelEndpoints(channel, workerUrl).algsTransactionsUrl,
      buildChannelEndpoints('jsdelivr', '').algsTransactionsUrl,
      buildChannelEndpoints('github', '').algsTransactionsUrl,
    ].filter(Boolean)),
  );
  for (const url of urls) {
    try {
      const resp = await fetch(url, { cache: 'no-store' });
      if (!resp.ok) continue;
      const remote = await resp.json();
      if (!isValidTxDataset(remote)) continue;
      const prevStamp = cachedDataset.fetchedAt || '';
      const updated = remote.fetchedAt > prevStamp;
      if (updated || remote.fetchedAt === prevStamp) {
        cachedDataset = remote;
        try {
          window.localStorage.setItem(ALGS_TX_CACHE_KEY, JSON.stringify(remote));
        } catch {
          // Ignore quota errors in private/restricted WebView modes.
        }
      }
      return { dataset: cachedDataset, updated };
    } catch {
      // Try next mirror URL.
    }
  }
  return { dataset: cachedDataset, updated: false };
}

export async function refreshAlgsTransactions(
  channel: UpdateChannel = 'jsdelivr',
  workerUrl = '',
): Promise<AlgsTransactionsDataset> {
  const { dataset } = await refreshAlgsTransactionsWithMeta(channel, workerUrl);
  return dataset;
}

function normKey(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^()]*\)/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

interface AlgsTransactionsIndex {
  fetchedAt: string;
  teamNameChanges: readonly AlgsTeamNameChange[];
  teamNameChangesLength: number;
  rosterMoves: readonly AlgsRosterMove[];
  rosterMovesLength: number;
  renamesByTeamKey: Map<string, number[]>;
  movesByTeamKey: Map<string, number[]>;
  movesByPlayerKey: Map<string, number[]>;
  moveStamps: string[];
}

const datasetIndexCache = new WeakMap<AlgsTransactionsDataset, AlgsTransactionsIndex>();

function getTransactionsIndex(dataset: AlgsTransactionsDataset): AlgsTransactionsIndex {
  const cached = datasetIndexCache.get(dataset);
  if (
    cached &&
    cached.fetchedAt === dataset.fetchedAt &&
    cached.teamNameChanges === dataset.teamNameChanges &&
    cached.teamNameChangesLength === dataset.teamNameChanges.length &&
    cached.rosterMoves === dataset.rosterMoves &&
    cached.rosterMovesLength === dataset.rosterMoves.length
  ) {
    return cached;
  }

  const renamesByTeamKey = new Map<string, number[]>();
  const addRenameIndex = (key: string, idx: number) => {
    if (!key) return;
    const bucket = renamesByTeamKey.get(key);
    if (bucket) bucket.push(idx);
    else renamesByTeamKey.set(key, [idx]);
  };
  for (let i = 0; i < dataset.teamNameChanges.length; i += 1) {
    const r = dataset.teamNameChanges[i];
    const oldKey = normKey(r.oldName);
    const newKey = normKey(r.newName);
    addRenameIndex(oldKey, i);
    if (newKey && newKey !== oldKey) addRenameIndex(newKey, i);
  }

  const movesByTeamKey = new Map<string, number[]>();
  const movesByPlayerKey = new Map<string, number[]>();
  const moveStamps = new Array<string>(dataset.rosterMoves.length);
  for (let i = 0; i < dataset.rosterMoves.length; i += 1) {
    const m = dataset.rosterMoves[i];
    moveStamps[i] = m.resolvedAt || m.date || '';
    const tk = normKey(m.teamName);
    if (tk) {
      const tBucket = movesByTeamKey.get(tk);
      if (tBucket) tBucket.push(i);
      else movesByTeamKey.set(tk, [i]);
    }
    const pk = normKey(m.playerName);
    if (pk.length >= 2) {
      const pBucket = movesByPlayerKey.get(pk);
      if (pBucket) pBucket.push(i);
      else movesByPlayerKey.set(pk, [i]);
    }
  }

  const next: AlgsTransactionsIndex = {
    fetchedAt: dataset.fetchedAt,
    teamNameChanges: dataset.teamNameChanges,
    teamNameChangesLength: dataset.teamNameChanges.length,
    rosterMoves: dataset.rosterMoves,
    rosterMovesLength: dataset.rosterMoves.length,
    renamesByTeamKey,
    movesByTeamKey,
    movesByPlayerKey,
    moveStamps,
  };
  datasetIndexCache.set(dataset, next);
  return next;
}

function collectIndexedItems<T>(
  source: readonly T[],
  byKey: ReadonlyMap<string, number[]>,
  keys: ReadonlySet<string>,
): T[] {
  let singleBucket: number[] | undefined;
  let merged: Set<number> | undefined;
  for (const k of keys) {
    const bucket = byKey.get(k);
    if (!bucket || bucket.length === 0) continue;
    if (!singleBucket && !merged) {
      singleBucket = bucket;
    } else {
      if (!merged) {
        merged = new Set(singleBucket);
        singleBucket = undefined;
      }
      for (const idx of bucket) merged.add(idx);
    }
  }
  if (singleBucket) {
    return singleBucket.map((idx) => source[idx]);
  }
  if (!merged) return [];
  return Array.from(merged)
    .sort((a, b) => a - b)
    .map((idx) => source[idx]);
}

export function hasOfficialTeamRename(
  teamKeys: Iterable<string>,
  dataset: AlgsTransactionsDataset = cachedDataset,
): boolean {
  const index = getTransactionsIndex(dataset);
  for (const k of teamKeys) {
    const n = normKey(k);
    if (n && index.renamesByTeamKey.has(n)) return true;
  }
  return false;
}

export function getOfficialTeamActivity(
  teamKeys: Iterable<string>,
  dataset: AlgsTransactionsDataset = cachedDataset,
): { renames: AlgsTeamNameChange[]; moves: AlgsRosterMove[] } {
  const keys = new Set<string>();
  for (const k of teamKeys) {
    const n = normKey(k);
    if (n) keys.add(n);
  }
  if (keys.size === 0) return { renames: [], moves: [] };
  const index = getTransactionsIndex(dataset);
  const renames = collectIndexedItems(dataset.teamNameChanges, index.renamesByTeamKey, keys);
  const moves = collectIndexedItems(dataset.rosterMoves, index.movesByTeamKey, keys);
  return { renames, moves };
}

export function formatAlgsRoleZh(role: string): string {
  const r = role.trim().toLowerCase();
  if (r === 'player') return '选手';
  if (r === 'coach') return '教练';
  if (r === 'sub' || r === 'substitute') return '替补';
  if (r === 'manager') return '经理';
  if (r === 'analyst') return '分析师';
  return role || '成员';
}

export interface OfficialPlayerTeamStatus {
  latestOnTeam?: AlgsRosterMove;
  latestOverall?: AlgsRosterMove;
  latestOverallAdd?: AlgsRosterMove;
}

/**
 * Looks up a player's official ALGS transaction history (algs.ea.com)
 * to determine whether they were officially dropped from or transferred
 * away from a given team lineage, overriding stale preset/wiki caches.
 */
export function getOfficialPlayerMoveOnTeam(
  aliases: Iterable<string>,
  allowedTeamKeys: ReadonlySet<string>,
  resolveTeamKey: (teamName: string) => string,
  dataset: AlgsTransactionsDataset = cachedDataset,
): OfficialPlayerTeamStatus {
  const playerKeys = new Set<string>();
  for (const a of aliases) {
    const n = normKey(a);
    if (n.length >= 2) playerKeys.add(n);
  }
  if (playerKeys.size === 0 || allowedTeamKeys.size === 0) return {};

  const index = getTransactionsIndex(dataset);
  let latestOnTeam: AlgsRosterMove | undefined;
  let latestOnTeamStamp = '';
  let latestOnTeamIdx = Number.POSITIVE_INFINITY;
  let latestOverall: AlgsRosterMove | undefined;
  let latestOverallStamp = '';
  let latestOverallIdx = Number.POSITIVE_INFINITY;
  let latestOverallAdd: AlgsRosterMove | undefined;
  let latestOverallAddStamp = '';
  let latestOverallAddIdx = Number.POSITIVE_INFINITY;

  for (const pk of playerKeys) {
    const bucket = index.movesByPlayerKey.get(pk);
    if (!bucket) continue;
    for (let b = 0; b < bucket.length; b += 1) {
      const idx = bucket[b];
      const m = dataset.rosterMoves[idx];
      const ms = index.moveStamps[idx];
      if (!latestOverall || ms > latestOverallStamp || (ms === latestOverallStamp && idx < latestOverallIdx)) {
        latestOverall = m;
        latestOverallStamp = ms;
        latestOverallIdx = idx;
      }
      if (
        m.action === 'add' &&
        (!latestOverallAdd || ms > latestOverallAddStamp || (ms === latestOverallAddStamp && idx < latestOverallAddIdx))
      ) {
        latestOverallAdd = m;
        latestOverallAddStamp = ms;
        latestOverallAddIdx = idx;
      }
      const tk = resolveTeamKey(m.teamName);
      if (tk && allowedTeamKeys.has(tk)) {
        if (!latestOnTeam || ms > latestOnTeamStamp || (ms === latestOnTeamStamp && idx < latestOnTeamIdx)) {
          latestOnTeam = m;
          latestOnTeamStamp = ms;
          latestOnTeamIdx = idx;
        }
      }
    }
  }
  return { latestOnTeam, latestOverall, latestOverallAdd };
}
