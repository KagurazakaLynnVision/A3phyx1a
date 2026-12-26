import bundledRaw from '../../presets/algs_transactions.json';
import { buildChannelEndpoints } from '../config/endpoints';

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

let cachedDataset: AlgsTransactionsDataset = BUNDLED_ALGS_TRANSACTIONS;

export function getAlgsTransactions(): AlgsTransactionsDataset {
  return cachedDataset;
}

export async function refreshAlgsTransactions(): Promise<AlgsTransactionsDataset> {
  const url = buildChannelEndpoints('jsdelivr', '').algsTransactionsUrl;
  const resp = await fetch(url);
  if (!resp.ok) return cachedDataset;
  const remote = (await resp.json()) as AlgsTransactionsDataset;
  if (
    remote &&
    Array.isArray(remote.teamNameChanges) &&
    Array.isArray(remote.rosterMoves)
  ) {
    cachedDataset = remote;
  }
  return cachedDataset;
}

function normKey(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^()]*\)/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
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
  const renames = dataset.teamNameChanges.filter(
    (r) => keys.has(normKey(r.oldName)) || keys.has(normKey(r.newName)),
  );
  const moves = dataset.rosterMoves.filter((m) => keys.has(normKey(m.teamName)));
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

  let latestOnTeam: AlgsRosterMove | undefined;
  let latestOverall: AlgsRosterMove | undefined;
  let latestOverallAdd: AlgsRosterMove | undefined;
  const stamp = (m: AlgsRosterMove) => m.resolvedAt || m.date || '';

  for (const m of dataset.rosterMoves) {
    if (!playerKeys.has(normKey(m.playerName))) continue;
    const ms = stamp(m);
    if (!latestOverall || ms > stamp(latestOverall)) latestOverall = m;
    if (m.action === 'add' && (!latestOverallAdd || ms > stamp(latestOverallAdd))) {
      latestOverallAdd = m;
    }
    const tk = resolveTeamKey(m.teamName);
    if (tk && allowedTeamKeys.has(tk)) {
      if (!latestOnTeam || ms > stamp(latestOnTeam)) latestOnTeam = m;
    }
  }
  return { latestOnTeam, latestOverall, latestOverallAdd };
}
