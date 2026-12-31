import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_R5_SERVER_FILTERS,
  REGION_FILTER_OPTIONS,
  createInitialR5ServersLoadState,
  filterR5Servers,
  hasActiveR5ServerFilters,
  mergeR5ServersFetchResult,
  normalizeR5Region,
  resetR5ServerFilters,
  summarizeR5Servers,
  type R5ServerLike,
  type R5ServersPayloadLike,
} from '../src/pages/r5ServerFilters';

// 离线合成测试夹具：13 台公开服、总计 64 人（含空服与非 CN/APAC/NA/EU 的其他地区），不含任何真实 IP 或联网请求
const FIXTURE_13_SERVERS_64_PLAYERS: R5ServerLike[] = [
  { name: '[Fixture] CN 1v1 Arena #1', description: '1v1 duel practice', region: 'CN', playersCurrent: 12, playersMax: 16, online: '12/16', map: 'mp_rr_canyonlands_64k_x_64k', playlist: 'fs_1v1' },
  { name: '[Fixture] CN TDM Mix #2', description: '混战热身', region: 'cn', playersCurrent: 10, playersMax: 20, online: '10/20', map: 'mp_rr_arena_skygarden', playlist: 'tdm' },
  { name: '[Fixture] CN Empty Warmup #3', description: 'firing range', region: 'CN', playersCurrent: 0, playersMax: 12, online: '0/12', map: 'mp_rr_canyonlands_staging', playlist: 'firing_range' },
  { name: '[Fixture] APAC Flowstate #4', description: 'aim train', region: 'APAC', playersCurrent: 9, playersMax: 16, online: '9/16', map: 'mp_rr_desertlands_mu1', playlist: 'flowstate' },
  { name: '[Fixture] APAC Empty #5', description: '1v1 lobby', region: 'APAC', playersCurrent: 0, playersMax: 16, online: '0/16', map: 'mp_rr_arena_phase_runner', playlist: '1v1' },
  { name: '[Fixture] NA Flowstate #6', description: 'fs_aim', region: 'NA', playersCurrent: 11, playersMax: 24, online: '11/24', map: 'mp_rr_olympus', playlist: 'flowstate' },
  { name: '[Fixture] NA BR Trios #7', description: 'battle royale pubs', region: 'NA', playersCurrent: 8, playersMax: 60, online: '8/60', map: 'mp_rr_tropic_island', playlist: 'br_trios' },
  { name: '[Fixture] NA Empty #8', description: 'tdm idle', region: 'NA', playersCurrent: 0, playersMax: 16, online: '0/16', map: 'mp_rr_arena_habitat', playlist: 'tdm' },
  { name: '[Fixture] EU 1v1 #9', description: 'duel server', region: 'EU', playersCurrent: 7, playersMax: 16, online: '7/16', map: 'mp_rr_arena_skygarden', playlist: '1v1' },
  { name: '[Fixture] EU Empty #10', description: 'range', region: 'EU', playersCurrent: 0, playersMax: 10, online: '0/10', map: 'mp_rr_canyonlands_staging', playlist: 'range' },
  { name: '[Fixture] SA Mixtape #11', description: 'South America TDM', region: 'SA', playersCurrent: 5, playersMax: 16, online: '5/16', map: 'mp_rr_arena_phase_runner', playlist: 'mixtape' },
  { name: '[Fixture] OCE Range #12', description: 'Oceania practice', region: 'OTHER', playersCurrent: 2, playersMax: 16, online: '2/16', map: 'mp_rr_canyonlands_staging', playlist: 'survival' },
  { name: '[Fixture] Unlabeled Region #13', description: 'empty uncategorized', region: '', playersCurrent: 0, playersMax: 16, online: '0/16', map: 'mp_rr_olympus', playlist: 'custom' },
];

test('默认筛选不隐藏空服，完整展示 13 台公开服与 64 名在线玩家', () => {
  assert.equal(DEFAULT_R5_SERVER_FILTERS.onlyNonEmpty, false);
  assert.equal(DEFAULT_R5_SERVER_FILTERS.region, 'ALL');
  assert.equal(DEFAULT_R5_SERVER_FILTERS.mode, 'ALL');
  assert.equal(hasActiveR5ServerFilters(DEFAULT_R5_SERVER_FILTERS), false);

  const filtered = filterR5Servers(FIXTURE_13_SERVERS_64_PLAYERS, DEFAULT_R5_SERVER_FILTERS);
  const stats = summarizeR5Servers(FIXTURE_13_SERVERS_64_PLAYERS, filtered);

  assert.equal(filtered.length, 13);
  assert.equal(stats.totalServers, 13);
  assert.equal(stats.filteredServers, 13);
  assert.equal(stats.totalPlayers, 64);
  assert.equal(stats.filteredPlayers, 64);
  assert.equal(stats.nonEmptyServers, 8);
  assert.equal(stats.emptyServers, 5);

  // 默认按在线人数降序排列
  assert.equal(filtered[0].playersCurrent, 12);
  assert.equal(filtered[filtered.length - 1].playersCurrent, 0);
});

test('其他地区（OTHER）正确归类未知/空地区，且各地区计数之和等于全部', () => {
  assert.ok(REGION_FILTER_OPTIONS.some(([id]) => id === 'OTHER'));
  assert.equal(normalizeR5Region('cn'), 'CN');
  assert.equal(normalizeR5Region('SA'), 'OTHER');
  assert.equal(normalizeR5Region(''), 'OTHER');
  assert.equal(normalizeR5Region(undefined), 'OTHER');

  const stats = summarizeR5Servers(FIXTURE_13_SERVERS_64_PLAYERS, FIXTURE_13_SERVERS_64_PLAYERS);
  const sumOfBuckets =
    stats.regionCounts.CN +
    stats.regionCounts.APAC +
    stats.regionCounts.NA +
    stats.regionCounts.EU +
    stats.regionCounts.OTHER;

  assert.equal(stats.regionCounts.OTHER, 3);
  assert.equal(sumOfBuckets, stats.regionCounts.ALL);
  assert.equal(sumOfBuckets, 13);

  const otherOnly = filterR5Servers(FIXTURE_13_SERVERS_64_PLAYERS, {
    ...DEFAULT_R5_SERVER_FILTERS,
    region: 'OTHER',
  });
  assert.equal(otherOnly.length, 3);
  assert.deepEqual(
    otherOnly.map((s) => s.name),
    ['[Fixture] SA Mixtape #11', '[Fixture] OCE Range #12', '[Fixture] Unlabeled Region #13'],
  );
});

test('筛选激活状态、只看有人与清除筛选逻辑正确', () => {
  const activeFilter = {
    ...DEFAULT_R5_SERVER_FILTERS,
    region: 'NA' as const,
    onlyNonEmpty: true,
    query: 'flowstate',
    sortByPlayers: false,
  };
  assert.equal(hasActiveR5ServerFilters(activeFilter), true);

  const filtered = filterR5Servers(FIXTURE_13_SERVERS_64_PLAYERS, activeFilter);
  const stats = summarizeR5Servers(FIXTURE_13_SERVERS_64_PLAYERS, filtered);
  assert.equal(stats.totalServers, 13);
  assert.equal(stats.filteredServers, 1);
  assert.equal(stats.totalPlayers, 64);
  assert.equal(stats.filteredPlayers, 11);

  const reset = resetR5ServerFilters(activeFilter.sortByPlayers);
  assert.equal(hasActiveR5ServerFilters(reset), false);
  assert.equal(reset.region, 'ALL');
  assert.equal(reset.mode, 'ALL');
  assert.equal(reset.query, '');
  assert.equal(reset.onlyNonEmpty, false);
  assert.equal(reset.sortByPlayers, false);
});

test('刷新失败（返回错误空列表或抛出异常）时保留上次列表并显式标记旧数据', () => {
  type TestPayload = R5ServersPayloadLike<R5ServerLike, { host: string; ok: boolean }>;

  const initial = createInitialR5ServersLoadState<TestPayload>();
  const firstPayload: TestPayload = {
    servers: FIXTURE_13_SERVERS_64_PLAYERS,
    pings: [{ host: 'r5r.org', ok: true }],
    fetchedAt: '09:17:00',
    error: null,
  };

  // 1. 首次成功加载
  const loaded = mergeR5ServersFetchResult(initial, { ok: true, payload: firstPayload });
  assert.equal(loaded.isStale, false);
  assert.equal(loaded.lastError, null);
  assert.equal(loaded.data?.servers.length, 13);
  assert.equal(loaded.data?.fetchedAt, '09:17:00');

  // 2. 二次刷新返回带 error 的空列表 -> 保留上次 13 台与 09:17:00 时间戳，标记 isStale=true
  const staleFromErrorPayload = mergeR5ServersFetchResult(loaded, {
    ok: true,
    payload: {
      servers: [],
      pings: [{ host: 'r5r.org', ok: false }],
      fetchedAt: '09:20:00',
      error: '请求 r5r.org 超时',
    },
  });
  assert.equal(staleFromErrorPayload.isStale, true);
  assert.equal(staleFromErrorPayload.lastError, '请求 r5r.org 超时');
  assert.equal(staleFromErrorPayload.failedAt, '09:20:00');
  assert.equal(staleFromErrorPayload.data?.servers.length, 13);
  assert.equal(staleFromErrorPayload.data?.fetchedAt, '09:17:00');
  assert.equal(staleFromErrorPayload.data?.pings[0]?.ok, false);

  // 3. 刷新直接抛出异常 -> 同样保留上次 13 台，标记 isStale=true
  const staleFromThrow = mergeR5ServersFetchResult(loaded, {
    ok: false,
    error: new Error('network offline'),
    failedAt: '09:21:00',
  });
  assert.equal(staleFromThrow.isStale, true);
  assert.equal(staleFromThrow.lastError, 'network offline');
  assert.equal(staleFromThrow.failedAt, '09:21:00');
  assert.equal(staleFromThrow.data?.servers.length, 13);
  assert.equal(staleFromThrow.data?.fetchedAt, '09:17:00');

  // 4. 恢复成功 -> 清除旧数据标记与错误
  const recovered = mergeR5ServersFetchResult(staleFromThrow, {
    ok: true,
    payload: {
      servers: FIXTURE_13_SERVERS_64_PLAYERS,
      pings: [{ host: 'r5r.org', ok: true }],
      fetchedAt: '09:22:00',
      error: null,
    },
  });
  assert.equal(recovered.isStale, false);
  assert.equal(recovered.lastError, null);
  assert.equal(recovered.data?.fetchedAt, '09:22:00');

  // 5. 首次加载即失败（无上次列表）-> 不伪造服务器，不标记旧数据
  const firstFail = mergeR5ServersFetchResult(initial, {
    ok: false,
    error: 'DNS 解析失败',
    failedAt: '09:15:00',
  });
  assert.equal(firstFail.isStale, false);
  assert.equal(firstFail.data, null);
  assert.equal(firstFail.lastError, 'DNS 解析失败');
});
