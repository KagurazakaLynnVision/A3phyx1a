import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_R5_SERVER_FILTERS,
  createInitialR5ServersLoadState,
  filterR5Servers,
  mergeR5ServersFetchResult,
  summarizeR5Servers,
  type R5ServerLike,
  type R5ServersPayloadLike,
} from '../src/pages/r5ServerFilters.ts';
import * as r5Filters from '../src/pages/r5ServerFilters.ts';

type TestPing = { label: string; host: string; latencyMs: number | null; ok: boolean; error: string | null };
type TestPayload = R5ServersPayloadLike<R5ServerLike, TestPing>;

// Fixture mirroring REAL_SNAPSHOT_20261231_HTML in src-tauri/src/r5.rs (13 servers, 64 players)
const PUBLIC_SNAPSHOT_13_SERVERS: R5ServerLike[] = [
  { name: '[NA] Karma 1v1 Multi Map 1 [.30 AA]', description: 'KARMA-GAMING.NET', region: 'NA', playersCurrent: 51, playersMax: 51, online: '51/51', map: 'mp_rr_aqueduct', playlist: 'fs_1v1' },
  { name: '[JP]R5JP AA-0.15 Alpha-Release', description: 'Official 1v1', region: 'APAC', playersCurrent: 0, playersMax: 120, online: '0/120', map: 'mp_rr_arena_composite', playlist: 'fs_1v1' },
  { name: 'Tower Defense MOD Playtest', description: 'TD playtest', region: 'OTHER', playersCurrent: 0, playersMax: 6, online: '0/6', map: 'mp_rr_canyonlands_mu2_tt', playlist: 'survival_dev' },
  { name: '[NA] MOVEMENT HUB', description: '', region: 'NA', playersCurrent: 0, playersMax: 100, online: '0/100', map: 'mp_rr_desertlands_64k_x_64k_nx', playlist: 'fs_movementgym' },
  { name: '[CN] PWLA 1v1 Multi Map 2 [.30 AA]', description: 'Mainland China IPs only', region: 'CN', playersCurrent: 0, playersMax: 21, online: '0/21', map: 'mp_rr_arena_composite', playlist: 'fs_1v1' },
  { name: '[CN] PWLA 1v1 Multi Map 1 [.30 AA]', description: 'Mainland China IPs only', region: 'CN', playersCurrent: 0, playersMax: 60, online: '0/60', map: 'mp_rr_arena_phase_runner', playlist: 'fs_1v1' },
  { name: 'EU TTV Deathmatch Christmas Map [0.30 AA - normal]', description: '', region: 'EU', playersCurrent: 8, playersMax: 60, online: '8/60', map: 'mp_rr_desertlands_holiday', playlist: 'fs_realistic_ttv' },
  { name: '[EUW] x76 - Vamp 1v1 and LG duels [.15 AA]', description: '', region: 'EU', playersCurrent: 0, playersMax: 120, online: '0/120', map: 'mp_rr_arena_composite', playlist: 'fs_vamp_1v1' },
  { name: '[CN(Hongkong)] PWLA 1v1 0.2AA', description: 'Mainland China IPs are not allowed', region: 'CN', playersCurrent: 0, playersMax: 28, online: '0/28', map: 'mp_rr_party_crasher', playlist: 'fs_1v1' },
  { name: '[EU] 1v1 .28 aa no shotguns', description: '', region: 'EU', playersCurrent: 0, playersMax: 12, online: '0/12', map: 'mp_rr_canyonlands_64k_x_64k', playlist: 'fs_1v1' },
  { name: '[NA] Karma 1v1 Multi Map 2 [.30 AA]', description: 'KARMA-GAMING.NET', region: 'NA', playersCurrent: 5, playersMax: 51, online: '5/51', map: 'mp_rr_arena_composite', playlist: 'fs_1v1' },
  { name: 'xmas Rankup EU', description: '', region: 'EU', playersCurrent: 0, playersMax: 120, online: '0/120', map: 'mp_rr_desertlands_64k_x_64k', playlist: 'fs_rankupmapmovementpractice' },
  { name: '[EU] Instagib', description: '', region: 'EU', playersCurrent: 0, playersMax: 7, online: '0/7', map: 'mp_rr_aqueduct', playlist: 'fs_dm_fast_instagib' },
];

const DUAL_SOURCE_PARTIAL_FAILURE_PAYLOAD: TestPayload = {
  servers: [],
  pings: [
    { label: 'R5 社区服主站 (Pylon)', host: 'r5r.org', latencyMs: 180, ok: false, error: 'r5r.org/servers 返回 HTTP 503' },
    { label: 'R5Reloaded 官网', host: 'r5reloaded.com', latencyMs: 95, ok: true, error: null },
  ],
  // Exact shape produced by src-tauri/src/r5.rs when error.is_some(): fetched_at = ""
  fetchedAt: '',
  error: 'r5r.org/servers 返回 HTTP 503',
};

test('本地公开快照地区分布、满员/空服与无隐式分页核对（13台/64人）', () => {
  const filtered = filterR5Servers(PUBLIC_SNAPSHOT_13_SERVERS, DEFAULT_R5_SERVER_FILTERS);
  const stats = summarizeR5Servers(PUBLIC_SNAPSHOT_13_SERVERS, filtered);
  assert.equal(filtered.length, 13);
  assert.equal(stats.totalServers, 13);
  assert.equal(stats.totalPlayers, 64);
  assert.equal(stats.nonEmptyServers, 3);
  assert.equal(stats.emptyServers, 10);
  assert.deepEqual(stats.regionCounts, { ALL: 13, CN: 3, APAC: 1, NA: 3, EU: 5, OTHER: 1 });
});

test('P1-1 反例：首次加载双源部分失败（r5r.org 503 + r5reloaded.com 正常）不得被判定为可用 0 台全列表', () => {
  const getAvailability = (r5Filters as Record<string, unknown>).getR5ServerListAvailability as
    | ((state: ReturnType<typeof createInitialR5ServersLoadState<TestPayload>>) => string)
    | undefined;
  assert.equal(typeof getAvailability, 'function', 'r5ServerFilters must export getR5ServerListAvailability');

  const initial = createInitialR5ServersLoadState<TestPayload>();
  const afterPartialFail = mergeR5ServersFetchResult(initial, {
    ok: true,
    payload: DUAL_SOURCE_PARTIAL_FAILURE_PAYLOAD,
    failedAt: '16:30:00',
  } as Parameters<typeof mergeR5ServersFetchResult<TestPayload>>[1]);

  // Dual-source partial failure keeps r5reloaded.com ping visible, records fallback failedAt,
  // and marks server list availability as 'unavailable' (NOT 'live' 0 servers).
  assert.equal(afterPartialFail.data?.pings.length, 2);
  assert.equal(afterPartialFail.data?.pings[1]?.ok, true);
  assert.equal(afterPartialFail.isStale, false);
  assert.equal(afterPartialFail.lastError, 'r5r.org/servers 返回 HTTP 503');
  assert.equal(afterPartialFail.failedAt, '16:30:00');
  assert.equal(getAvailability!(afterPartialFail), 'unavailable');

  // Contrast: legitimate 0-server 200 OK response with error=null MUST be 'live'
  const legitimateEmpty = mergeR5ServersFetchResult(initial, {
    ok: true,
    payload: {
      servers: [],
      pings: [
        { label: 'R5 社区服主站 (Pylon)', host: 'r5r.org', latencyMs: 110, ok: true, error: null },
        { label: 'R5Reloaded 官网', host: 'r5reloaded.com', latencyMs: 90, ok: true, error: null },
      ],
      fetchedAt: '16:31:00',
      error: null,
    },
  });
  assert.equal(getAvailability!(legitimateEmpty), 'live');
});

test('P1-2 反例：刷新遭遇双源部分失败时保留缓存、补全 failedAt，且 UI 不把缓存数量冒充为实时公开全列表', () => {
  const getAvailability = (r5Filters as Record<string, unknown>).getR5ServerListAvailability as
    | ((state: ReturnType<typeof createInitialR5ServersLoadState<TestPayload>>) => string)
    | undefined;
  assert.equal(typeof getAvailability, 'function', 'r5ServerFilters must export getR5ServerListAvailability');

  const initial = createInitialR5ServersLoadState<TestPayload>();
  const live = mergeR5ServersFetchResult(initial, {
    ok: true,
    payload: {
      servers: PUBLIC_SNAPSHOT_13_SERVERS.slice(0, 4),
      pings: [
        { label: 'R5 社区服主站 (Pylon)', host: 'r5r.org', latencyMs: 110, ok: true, error: null },
        { label: 'R5Reloaded 官网', host: 'r5reloaded.com', latencyMs: 95, ok: true, error: null },
      ],
      fetchedAt: '16:25:00',
      error: null,
    },
  });
  assert.equal(getAvailability!(live), 'live');

  // Refresh hits dual-source partial failure (Rust returns fetchedAt: "" + error)
  const stale = mergeR5ServersFetchResult(live, {
    ok: true,
    payload: DUAL_SOURCE_PARTIAL_FAILURE_PAYLOAD,
    failedAt: '16:30:05',
  } as Parameters<typeof mergeR5ServersFetchResult<TestPayload>>[1]);

  assert.equal(stale.isStale, true);
  assert.equal(stale.data?.servers.length, 4);
  assert.equal(stale.data?.fetchedAt, '16:25:00');
  assert.equal(stale.failedAt, '16:30:05');
  assert.equal(getAvailability!(stale), 'stale-cache');

  // Verify R5CommunityPage.tsx wires getR5ServerListAvailability so neither unavailable nor stale-cache
  // masquerades as live full public list.
  const pageSrc = fs.readFileSync(path.resolve('src/pages/R5CommunityPage.tsx'), 'utf8');
  assert.match(pageSrc, /getR5ServerListAvailability/, 'R5CommunityPage must branch on getR5ServerListAvailability');
  assert.match(pageSrc, /stale-cache/, 'R5CommunityPage must distinguish stale-cache summary/footer copy');
  assert.match(pageSrc, /unavailable/, 'R5CommunityPage must distinguish unavailable-error empty state');
});
