export type RegionFilter = 'ALL' | 'CN' | 'APAC' | 'NA' | 'EU' | 'OTHER';
export type RegionBucket = Exclude<RegionFilter, 'ALL'>;
export type ModeFilter = 'ALL' | '1V1' | 'FLOWSTATE' | 'TDM' | 'RANGE' | 'BR';

export interface R5ServerLike {
  name: string;
  description: string;
  region: string;
  playersCurrent: number;
  playersMax: number;
  online: string;
  map: string;
  playlist: string;
}

export interface R5ServersPayloadLike<
  TServer extends R5ServerLike = R5ServerLike,
  TPing = unknown,
> {
  servers: TServer[];
  pings: TPing[];
  fetchedAt?: string | null;
  error?: string | null;
}

export interface R5ServerFilterState {
  region: RegionFilter;
  mode: ModeFilter;
  query: string;
  onlyNonEmpty: boolean;
  sortByPlayers: boolean;
}

export interface R5ServerStats {
  totalServers: number;
  filteredServers: number;
  totalPlayers: number;
  filteredPlayers: number;
  nonEmptyServers: number;
  emptyServers: number;
  regionCounts: Record<RegionFilter, number>;
}

export interface R5ServersLoadState<TPayload extends R5ServersPayloadLike = R5ServersPayloadLike> {
  data: TPayload | null;
  isStale: boolean;
  lastError: string | null;
  failedAt: string | null;
}

export type R5ServerListAvailability = 'idle' | 'live' | 'partial' | 'stale-cache' | 'unavailable';

export type R5ServersFetchOutcome<TPayload extends R5ServersPayloadLike = R5ServersPayloadLike> =
  | { ok: true; payload: TPayload; failedAt?: string | null }
  | { ok: false; error: unknown; failedAt?: string | null };

export const R5_PUBLIC_SERVER_SOURCE_LABEL = 'r5r.org/servers 公开列表';

export const REGION_FILTER_OPTIONS: ReadonlyArray<readonly [RegionFilter, string]> = [
  ['ALL', '全部'],
  ['CN', '国服 / 香港'],
  ['APAC', '亚太'],
  ['NA', '北美'],
  ['EU', '欧洲'],
  ['OTHER', '其他地区'],
];

export const MODE_FILTER_OPTIONS: ReadonlyArray<readonly [ModeFilter, string]> = [
  ['ALL', '全部模式'],
  ['1V1', '1v1'],
  ['FLOWSTATE', 'Flowstate'],
  ['TDM', '混战/TDM'],
  ['RANGE', '靶场'],
  ['BR', '大逃杀'],
];

export const DEFAULT_R5_SERVER_FILTERS: R5ServerFilterState = {
  region: 'ALL',
  mode: 'ALL',
  query: '',
  onlyNonEmpty: false,
  sortByPlayers: true,
};

export function createInitialR5ServersLoadState<
  TPayload extends R5ServersPayloadLike = R5ServersPayloadLike,
>(): R5ServersLoadState<TPayload> {
  return {
    data: null,
    isStale: false,
    lastError: null,
    failedAt: null,
  };
}

export function normalizeR5Region(region: string | null | undefined): RegionBucket {
  const code = (region ?? '').trim().toUpperCase();
  if (code === 'CN' || code === 'APAC' || code === 'NA' || code === 'EU') {
    return code;
  }
  return 'OTHER';
}

export function matchR5Mode(
  mode: ModeFilter,
  playlist: string,
  name: string,
  desc: string,
): boolean {
  if (mode === 'ALL') return true;
  const hay = `${playlist ?? ''} ${name ?? ''} ${desc ?? ''}`.toLowerCase();
  if (mode === '1V1') return /\b1v1\b|duel|single/.test(hay);
  if (mode === 'FLOWSTATE') return /flowstate|aim ?train|fs_/.test(hay);
  if (mode === 'TDM') return /tdm|deathmatch|control|gun ?run|mixtape|arena|dm\b|混战/.test(hay);
  if (mode === 'RANGE') return /firing|range|survival|靶场|练枪/.test(hay);
  if (mode === 'BR') return /br\b|battle ?royale|trios|duos|rank|pubs|大逃杀|排位/.test(hay);
  return true;
}

export function hasActiveR5ServerFilters(
  filters: Pick<R5ServerFilterState, 'region' | 'mode' | 'query' | 'onlyNonEmpty'>,
): boolean {
  return (
    filters.region !== 'ALL' ||
    filters.mode !== 'ALL' ||
    filters.onlyNonEmpty ||
    filters.query.trim().length > 0
  );
}

export function resetR5ServerFilters(
  sortByPlayers: boolean = DEFAULT_R5_SERVER_FILTERS.sortByPlayers,
): R5ServerFilterState {
  return {
    region: 'ALL',
    mode: 'ALL',
    query: '',
    onlyNonEmpty: false,
    sortByPlayers,
  };
}

function safePlayerCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function filterR5Servers<TServer extends R5ServerLike>(
  servers: readonly TServer[],
  filters: R5ServerFilterState,
): TServer[] {
  const q = filters.query.trim().toLowerCase();
  const rows = servers.filter((s) => {
    if (filters.region !== 'ALL' && normalizeR5Region(s.region) !== filters.region) return false;
    if (filters.onlyNonEmpty && safePlayerCount(s.playersCurrent) <= 0) return false;
    if (!matchR5Mode(filters.mode, s.playlist, s.name, s.description)) return false;
    if (
      q &&
      !`${s.name ?? ''} ${s.map ?? ''} ${s.playlist ?? ''} ${s.description ?? ''} ${s.region ?? ''}`
        .toLowerCase()
        .includes(q)
    ) {
      return false;
    }
    return true;
  });

  if (filters.sortByPlayers) {
    return [...rows].sort(
      (a, b) =>
        safePlayerCount(b.playersCurrent) - safePlayerCount(a.playersCurrent) ||
        safePlayerCount(b.playersMax) - safePlayerCount(a.playersMax),
    );
  }
  return rows;
}

export function summarizeR5Servers<TServer extends R5ServerLike>(
  allServers: readonly TServer[],
  filteredServers: readonly TServer[],
): R5ServerStats {
  const regionCounts: Record<RegionFilter, number> = {
    ALL: allServers.length,
    CN: 0,
    APAC: 0,
    NA: 0,
    EU: 0,
    OTHER: 0,
  };

  let totalPlayers = 0;
  let nonEmptyServers = 0;

  for (const s of allServers) {
    const bucket = normalizeR5Region(s.region);
    regionCounts[bucket] += 1;
    const players = safePlayerCount(s.playersCurrent);
    totalPlayers += players;
    if (players > 0) nonEmptyServers += 1;
  }

  let filteredPlayers = 0;
  for (const s of filteredServers) {
    filteredPlayers += safePlayerCount(s.playersCurrent);
  }

  return {
    totalServers: allServers.length,
    filteredServers: filteredServers.length,
    totalPlayers,
    filteredPlayers,
    nonEmptyServers,
    emptyServers: allServers.length - nonEmptyServers,
    regionCounts,
  };
}

function normalizeOptionalTimestamp(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function getR5ServerListAvailability<TPayload extends R5ServersPayloadLike>(
  state: R5ServersLoadState<TPayload>,
): R5ServerListAvailability {
  if (state.isStale && state.data && state.data.servers.length > 0) {
    return 'stale-cache';
  }
  if (state.lastError && state.data && state.data.servers.length > 0) {
    return 'partial';
  }
  if (state.lastError && (!state.data || state.data.servers.length === 0)) {
    return 'unavailable';
  }
  if (state.data) {
    return 'live';
  }
  return 'idle';
}

export function mergeR5ServersFetchResult<TPayload extends R5ServersPayloadLike>(
  prev: R5ServersLoadState<TPayload>,
  outcome: R5ServersFetchOutcome<TPayload>,
): R5ServersLoadState<TPayload> {
  const prevHasServers = Boolean(prev.data && prev.data.servers.length > 0);

  if (outcome.ok) {
    const res = outcome.payload;
    const errMsg = typeof res.error === 'string' && res.error.trim().length > 0 ? res.error.trim() : null;
    const nextHasServers = Array.isArray(res.servers) && res.servers.length > 0;
    const resFetchedAt = normalizeOptionalTimestamp(res.fetchedAt);
    const fallbackFailedAt = normalizeOptionalTimestamp(outcome.failedAt);

    if (errMsg && !nextHasServers && prevHasServers && prev.data) {
      const nextPings =
        Array.isArray(res.pings) && res.pings.length > 0 ? res.pings : prev.data.pings;
      return {
        data: {
          ...prev.data,
          pings: nextPings,
          error: errMsg,
        },
        isStale: true,
        lastError: errMsg,
        failedAt: resFetchedAt ?? fallbackFailedAt,
      };
    }

    return {
      data: res,
      isStale: false,
      lastError: errMsg,
      failedAt: errMsg ? (resFetchedAt ?? fallbackFailedAt) : null,
    };
  }

  const rawErr = outcome.error instanceof Error ? outcome.error.message : String(outcome.error ?? '');
  const errMsg = rawErr.trim() || '刷新社区服列表失败';
  const failedAt = normalizeOptionalTimestamp(outcome.failedAt);

  if (prevHasServers && prev.data) {
    return {
      data: prev.data,
      isStale: true,
      lastError: errMsg,
      failedAt,
    };
  }

  return {
    data: prev.data,
    isStale: false,
    lastError: errMsg,
    failedAt,
  };
}
