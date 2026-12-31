import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  createInitialR5ServersLoadState,
  getR5ServerListAvailability,
  mergeR5ServersFetchResult,
  type R5ServerLike,
  type R5ServersPayloadLike,
} from '../src/pages/r5ServerFilters.ts';

type TestPing = {
  label: string;
  host: string;
  latencyMs: number | null;
  ok: boolean;
  error: string | null;
};

type TestPayload = R5ServersPayloadLike<R5ServerLike, TestPing>;

const SAMPLE_SERVERS: R5ServerLike[] = [
  {
    name: '[CN] PWLA 1v1 Multi Map 2 [.30 AA]',
    description: 'Mainland China IPs only',
    region: 'CN',
    playersCurrent: 13,
    playersMax: 21,
    online: '13/21',
    map: 'mp_rr_arena_composite',
    playlist: 'fs_1v1',
  },
  {
    name: '[NA] Karma 1v1 Multi Map 1 [.30 AA]',
    description: 'KARMA-GAMING.NET',
    region: 'NA',
    playersCurrent: 42,
    playersMax: 51,
    online: '42/51',
    map: 'mp_rr_aqueduct',
    playlist: 'fs_1v1',
  },
  {
    name: '[EU] Instagib',
    description: '',
    region: 'EU',
    playersCurrent: 0,
    playersMax: 7,
    online: '0/7',
    map: 'mp_rr_aqueduct',
    playlist: 'fs_dm_fast_instagib',
  },
];

const SAMPLE_PINGS: TestPing[] = [
  { label: 'R5 社区服主站 (Pylon)', host: 'r5r.org', latencyMs: 145, ok: true, error: null },
  { label: 'R5Reloaded 官网', host: 'r5reloaded.com', latencyMs: 180, ok: false, error: 'timeout' },
];

test('边界反例：res.error 非空且 res.servers 非空时，保留有效返回但不得标为 live（应标为 partial）', () => {
  const initial = createInitialR5ServersLoadState<TestPayload>();
  const partialFromIdle = mergeR5ServersFetchResult(initial, {
    ok: true,
    payload: {
      servers: SAMPLE_SERVERS.slice(0, 2),
      pings: SAMPLE_PINGS,
      fetchedAt: '17:10:00',
      error: '部分上游分页抓取超时，仅返回已解析节点',
    },
  });

  // 保留有效返回的服务器与延迟，不虚构也不丢弃
  assert.equal(partialFromIdle.data?.servers.length, 2);
  assert.equal(partialFromIdle.data?.pings.length, 2);
  assert.equal(partialFromIdle.isStale, false);
  assert.equal(partialFromIdle.lastError, '部分上游分页抓取超时，仅返回已解析节点');
  assert.equal(partialFromIdle.failedAt, '17:10:00');
  // 关键断言：不得标记为 'live'，应明确区分 'partial'
  assert.equal(getR5ServerListAvailability(partialFromIdle), 'partial');
});

test('边界反例：res.error + 非空 servers 且 fetchedAt 为空时，补全 fallback failedAt 且仍为 partial', () => {
  const initial = createInitialR5ServersLoadState<TestPayload>();
  const partialNoTimestamp = mergeR5ServersFetchResult(initial, {
    ok: true,
    payload: {
      servers: SAMPLE_SERVERS.slice(0, 1),
      pings: SAMPLE_PINGS,
      fetchedAt: '',
      error: '上游响应截断',
    },
    failedAt: '17:11:20',
  });

  assert.equal(partialNoTimestamp.data?.servers.length, 1);
  assert.equal(partialNoTimestamp.isStale, false);
  assert.equal(partialNoTimestamp.failedAt, '17:11:20');
  assert.equal(getR5ServerListAvailability(partialNoTimestamp), 'partial');
});

test('状态机区分 current(live) / partial / stale(stale-cache) / unavailable 转换', () => {
  const initial = createInitialR5ServersLoadState<TestPayload>();
  assert.equal(getR5ServerListAvailability(initial), 'idle');

  // 1. 正常完整返回 -> live
  const live = mergeR5ServersFetchResult(initial, {
    ok: true,
    payload: {
      servers: SAMPLE_SERVERS,
      pings: SAMPLE_PINGS,
      fetchedAt: '17:00:00',
      error: '   ', // 空白错误不应误判
    },
  });
  assert.equal(getR5ServerListAvailability(live), 'live');
  assert.equal(live.lastError, null);
  assert.equal(live.failedAt, null);

  // 2. 刷新返回 error + 非空 servers -> partial（保留本次有效返回，不冒充 live，也不混同 stale-cache）
  const partial = mergeR5ServersFetchResult(live, {
    ok: true,
    payload: {
      servers: SAMPLE_SERVERS.slice(0, 2),
      pings: SAMPLE_PINGS,
      fetchedAt: '17:05:00',
      error: '部分数据源异常',
    },
  });
  assert.equal(partial.data?.servers.length, 2);
  assert.equal(partial.isStale, false);
  assert.equal(getR5ServerListAvailability(partial), 'partial');

  // 3. partial 之后刷新完全失败（空列表+错误） -> 保留上次有效返回并降级为 stale-cache
  const staleFromPartial = mergeR5ServersFetchResult(partial, {
    ok: true,
    payload: {
      servers: [],
      pings: SAMPLE_PINGS,
      fetchedAt: '',
      error: 'r5r.org/servers 返回 HTTP 503',
    },
    failedAt: '17:08:00',
  });
  assert.equal(staleFromPartial.data?.servers.length, 2);
  assert.equal(staleFromPartial.isStale, true);
  assert.equal(staleFromPartial.failedAt, '17:08:00');
  assert.equal(getR5ServerListAvailability(staleFromPartial), 'stale-cache');

  // 4. 恢复正常返回 -> live
  const recovered = mergeR5ServersFetchResult(staleFromPartial, {
    ok: true,
    payload: {
      servers: SAMPLE_SERVERS,
      pings: SAMPLE_PINGS,
      fetchedAt: '17:10:00',
      error: null,
    },
  });
  assert.equal(recovered.isStale, false);
  assert.equal(recovered.lastError, null);
  assert.equal(recovered.failedAt, null);
  assert.equal(getR5ServerListAvailability(recovered), 'live');
});

test('UI 契约：R5CommunityPage.tsx 必须显式区分 partial 状态，不将部分数据冒充为完整公开列表', () => {
  const pageSrc = fs.readFileSync(path.resolve('src/pages/R5CommunityPage.tsx'), 'utf8');
  assert.match(pageSrc, /listAvailability === 'partial'/, 'R5CommunityPage must explicitly handle partial availability');
  assert.match(pageSrc, /部分数据/, 'R5CommunityPage must display a partial-data indicator');
  assert.match(pageSrc, /非完整公开/, 'R5CommunityPage must clarify partial counts are not the full public list');
});
