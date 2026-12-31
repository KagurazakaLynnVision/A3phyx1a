import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  OFFICIAL_PREDATOR_ENDPOINT,
  createPredatorCutoffClient,
  parseExplicitSourceTimestamp,
  parsePredatorCutoffPayload,
  selectPredatorCutoffForPlatform,
  type PredatorCutoffFetchResult,
} from '../src/lib/predatorCutoffClient.ts';
import {
  buildHomeAccountOptions,
  computePersonalCutoffDelta,
  resolveAccountCurrentRp,
  type PredatorCutoffInfo,
} from '../src/lib/personalHomeRp.ts';
import type { MatchRecord, SavedPlayer } from '../src/lib/tauriBridge.ts';

const root = resolve(import.meta.dirname, '..');
const readRepo = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

const NOW_MS = Date.parse('2026-12-31T12:00:00Z');
const SOURCE_TS_SEC = Math.floor(Date.parse('2026-12-31T11:30:00Z') / 1000);
const SOURCE_TS_ISO = '2026-12-31T11:30:00.000Z';
const FAKE_KEY = 'FAKE_SYNTHETIC_ALS_PERSONAL_KEY_0001';

const STATIC_PC_FALLBACK: PredatorCutoffInfo = {
  platform: 'PC',
  season: 'S31',
  split: 'Split 2',
  cutoffRp: 17985,
  updatedAt: '2026-12-28 18:39:12 +08:00',
  isBundledSnapshot: true,
  sourceKind: 'bundled-snapshot',
};

const ACC_PC: SavedPlayer = { uid: '10001', name: 'PcMain', platform: 'PC' };
const ACC_PS4: SavedPlayer = { uid: '20002', name: 'Ps4Acc', platform: 'PS4' };
const ACC_X1: SavedPlayer = { uid: '30003', name: 'XboxAcc', platform: 'X1' };
const ACC_SW: SavedPlayer = { uid: '40004', name: 'SwitchAcc', platform: 'SWITCH' };

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

// Synthetic complete-contract fixture (explicitly NOT an observed live API capture)
const SYNTHETIC_COMPLETE_PAYLOAD = {
  season: 'S31',
  split: 'Split 2',
  RP: {
    PC: { val: 24500, foundRank: 750, updateTimestamp: SOURCE_TS_SEC, totalMastersAndPreds: 2100 },
    PS4: { val: 21200, foundRank: 750, updateTimestamp: SOURCE_TS_SEC, totalMastersAndPreds: 1900 },
    X1: { val: 19800, foundRank: 750, updateTimestamp: SOURCE_TS_SEC, totalMastersAndPreds: 1100 },
    SWITCH: { val: 16400, foundRank: 750, updateTimestamp: SOURCE_TS_SEC, totalMastersAndPreds: 820 },
  },
};

test('1. Platform isolation: PC/PS4/X1/SWITCH compute strictly against own platform and fail closed when missing', async () => {
  let fetchCalls = 0;
  let seenUrl = '';
  let seenAuth = '';

  const client = createPredatorCutoffClient({
    now: () => NOW_MS,
    fetchImpl: async (input, init) => {
      fetchCalls += 1;
      seenUrl = String(input);
      const hdrs = new Headers(init?.headers);
      seenAuth = hdrs.get('Authorization') ?? '';
      return jsonResponse(SYNTHETIC_COMPLETE_PAYLOAD, 200);
    },
  });

  const liveRes = await client.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY });
  assert.equal(fetchCalls, 1);
  assert.equal(seenUrl, OFFICIAL_PREDATOR_ENDPOINT);
  assert.equal(seenUrl.includes(FAKE_KEY), false, 'Personal key must NEVER appear in query string');
  assert.equal(seenAuth, FAKE_KEY, 'Personal key must be sent in Authorization header');
  assert.equal(liveRes.status, 'ok');
  assert.equal(liveRes.live, true);

  const [optPc, optPs4, optX1, optSw] = buildHomeAccountOptions(
    [ACC_PC, ACC_PS4, ACC_X1, ACC_SW],
    null,
  );

  // Each platform gets its own distinct cutoff without cross-platform leakage
  const cases: Array<[typeof optPc, number, number, 'below' | 'above' | 'equal']> = [
    [optPc, 23000, -1500, 'below'],
    [optPs4, 22000, 800, 'above'],
    [optX1, 19800, 0, 'equal'],
    [optSw, 16000, -400, 'below'],
  ];

  for (const [acct, rp, expectedDelta, expectedStatus] of cases) {
    const cutoff = selectPredatorCutoffForPlatform({
      accountPlatform: acct.platform,
      liveResult: liveRes,
      staticFallback: STATIC_PC_FALLBACK,
    });
    assert.equal(cutoff.platform, acct.platform);
    assert.equal(cutoff.updatedAt, SOURCE_TS_ISO);
    const delta = computePersonalCutoffDelta({
      account: acct,
      currentRp: rp,
      cutoff,
      nowMs: NOW_MS,
    });
    assert.equal(delta.status, expectedStatus);
    assert.equal(delta.delta, expectedDelta);
    assert.equal(delta.freshness.status, 'live');
    assert.equal(delta.freshness.badge, '实时');
  }

  // Missing SWITCH in upstream payload MUST NOT borrow PC cutoff
  const partialPayload = {
    season: 'S31',
    split: 'Split 2',
    RP: { PC: { val: 24500, updateTimestamp: SOURCE_TS_SEC } },
  };
  const partialParsed = parsePredatorCutoffPayload(partialPayload);
  const partialLive: PredatorCutoffFetchResult = {
    status: 'ok',
    live: true,
    fromCache: false,
    cacheState: 'fresh',
    platforms: partialParsed.platforms,
  };
  const swCutoff = selectPredatorCutoffForPlatform({
    accountPlatform: 'SWITCH',
    liveResult: partialLive,
    staticFallback: STATIC_PC_FALLBACK,
  });
  assert.equal(swCutoff.platform, 'SWITCH');
  assert.equal(swCutoff.cutoffRp, null);
  const swDelta = computePersonalCutoffDelta({
    account: optSw,
    currentRp: 17000,
    cutoff: swCutoff,
    nowMs: NOW_MS,
  });
  assert.equal(swDelta.status, 'cutoff-unavailable');
  assert.equal(swDelta.delta, null);
  assert.equal(swDelta.freshness.badge, '数据/赛段未验证');
});

test('2. Fail-closed on unknown season/split or missing source timestamp (never fakes fetch time or claims same-season)', async () => {
  const [optPc] = buildHomeAccountOptions([ACC_PC], null);

  // Case A: Upstream has RP + timestamp, but NO season/split (reflects undocumented public API risk)
  const noSeasonClient = createPredatorCutoffClient({
    now: () => NOW_MS,
    fetchImpl: async () =>
      jsonResponse({
        RP: { PC: { val: 24500, updateTimestamp: SOURCE_TS_SEC } },
      }),
  });
  const noSeasonRes = await noSeasonClient.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY });
  assert.equal(noSeasonRes.status, 'unverified-schema');
  assert.equal(noSeasonRes.live, false);
  assert.equal(noSeasonRes.platforms.PC?.seasonSplitVerified, false);
  assert.equal(noSeasonRes.platforms.PC?.sourceTimeVerified, true);
  assert.equal(noSeasonRes.platforms.PC?.schemaVerified, false);

  const noSeasonCutoff = selectPredatorCutoffForPlatform({
    accountPlatform: 'PC',
    liveResult: noSeasonRes,
    staticFallback: STATIC_PC_FALLBACK,
  });
  const noSeasonDelta = computePersonalCutoffDelta({
    account: optPc,
    currentRp: 23000,
    cutoff: noSeasonCutoff,
    nowMs: NOW_MS,
  });
  assert.equal(noSeasonDelta.status, 'unverified-contract');
  assert.equal(noSeasonDelta.delta, null);
  assert.equal(noSeasonDelta.headline, '数据/赛段未验证');
  assert.equal(noSeasonDelta.freshness.status, 'unverified');
  assert.equal(noSeasonDelta.freshness.isStale, true);
  assert.equal(noSeasonDelta.freshness.badge, '数据/赛段未验证');

  // Case B: Upstream has RP + season/split, but NO source timestamp -> NEVER fabricates fetch time
  const noTimeClient = createPredatorCutoffClient({
    now: () => NOW_MS,
    fetchImpl: async () =>
      jsonResponse({
        season: 'S31',
        split: 'Split 2',
        RP: { PC: { val: 24500 } },
      }),
  });
  const noTimeRes = await noTimeClient.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY });
  assert.equal(noTimeRes.status, 'unverified-schema');
  assert.equal(noTimeRes.live, false);
  assert.equal(noTimeRes.platforms.PC?.sourceUpdatedAt, null, 'Must NEVER substitute fetch time for sourceUpdatedAt');
  assert.equal(noTimeRes.platforms.PC?.sourceTimeVerified, false);

  const noTimeCutoff = selectPredatorCutoffForPlatform({
    accountPlatform: 'PC',
    liveResult: noTimeRes,
    staticFallback: STATIC_PC_FALLBACK,
  });
  const noTimeDelta = computePersonalCutoffDelta({
    account: optPc,
    currentRp: 23000,
    cutoff: noTimeCutoff,
    nowMs: NOW_MS,
  });
  assert.equal(noTimeDelta.status, 'unverified-contract');
  assert.equal(noTimeDelta.delta, null);
  assert.equal(noTimeDelta.updatedAt, null);
  assert.equal(noTimeDelta.freshness.badge, '数据/赛段未验证');

  // Invalid source timestamps must be rejected
  assert.equal(parseExplicitSourceTimestamp(0), null);
  assert.equal(parseExplicitSourceTimestamp(-100), null);
  assert.equal(parseExplicitSourceTimestamp('not-a-date'), null);
  assert.equal(parseExplicitSourceTimestamp(SOURCE_TS_SEC), SOURCE_TS_ISO);
});

test('3. 401/403/429 handling, Retry-After backoff, excessive Retry-After auto-retry pause, and zero secret leakage', async () => {
  // 401 / 403
  for (const code of [401, 403] as const) {
    const authClient = createPredatorCutoffClient({
      now: () => NOW_MS,
      fetchImpl: async () =>
        jsonResponse({ Error: `Unauthorized for key ${FAKE_KEY}` }, code),
    });
    const res = await authClient.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY });
    assert.equal(res.status, 'auth-error');
    assert.equal(res.live, false);
    assert.equal((res.error ?? '').includes(FAKE_KEY), false, 'Error must NEVER leak personal key');
  }

  // 429 with valid Retry-After: 45s -> enforces cooldown with 0 extra network calls
  let nowClock = NOW_MS;
  let calls429 = 0;
  const rlClient = createPredatorCutoffClient({
    now: () => nowClock,
    fetchImpl: async () => {
      calls429 += 1;
      if (calls429 === 1) {
        return jsonResponse(
          { Error: `Rate limit ${FAKE_KEY}` },
          429,
          { 'Retry-After': '45' },
        );
      }
      return jsonResponse(SYNTHETIC_COMPLETE_PAYLOAD, 200);
    },
  });

  const first429 = await rlClient.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY });
  assert.equal(first429.status, 'rate-limited');
  assert.equal(first429.live, false);
  assert.equal(first429.retryAfterSec, 45);
  assert.equal((first429.error ?? '').includes(FAKE_KEY), false);
  assert.equal(calls429, 1);

  // Within cooldown (20s later) -> MUST NOT hit network
  nowClock += 20_000;
  const duringCooldown = await rlClient.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY });
  assert.equal(duringCooldown.status, 'rate-limited');
  assert.equal(duringCooldown.retryAfterSec, 25);
  assert.equal(calls429, 1, 'Must not call network during 429 cooldown');

  // After cooldown expires (30s later -> total 50s) -> allowed to fetch again
  nowClock += 30_000;
  const recovered = await rlClient.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY });
  assert.equal(recovered.status, 'ok');
  assert.equal(recovered.live, true);
  assert.equal(calls429, 2);

  // 429 with excessive Retry-After (>3600s) -> pauses auto-retry cleanly
  let callsExcessive = 0;
  const pausedClient = createPredatorCutoffClient({
    now: () => NOW_MS,
    fetchImpl: async () => {
      callsExcessive += 1;
      return jsonResponse({}, 429, { 'Retry-After': '9999999' });
    },
  });
  const exc1 = await pausedClient.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY });
  assert.equal(exc1.status, 'rate-limited');
  assert.equal(exc1.autoRetryPaused, true);
  assert.equal(exc1.retryAfterSec, undefined);
  assert.equal((exc1.error ?? '').includes('9999999'), false);
  const exc2 = await pausedClient.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY });
  assert.equal(exc2.autoRetryPaused, true);
  assert.equal(callsExcessive, 1, 'Auto-retry paused must block subsequent automatic calls');
});

test('4. Offline/network error, request cancellation, and static snapshot fallback (never marked live)', async () => {
  // Network error -> static fallback, never marked live
  const offlineClient = createPredatorCutoffClient({
    now: () => NOW_MS,
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch (offline)');
    },
  });
  const netRes = await offlineClient.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY });
  assert.equal(netRes.status, 'network-error');
  assert.equal(netRes.live, false);

  const [optPc, optPs4] = buildHomeAccountOptions([ACC_PC, ACC_PS4], null);
  const fallbackCutoff = selectPredatorCutoffForPlatform({
    accountPlatform: 'PC',
    liveResult: netRes,
    staticFallback: STATIC_PC_FALLBACK,
  });
  assert.equal(fallbackCutoff.isBundledSnapshot, true);
  const pcDelta = computePersonalCutoffDelta({
    account: optPc,
    currentRp: 17000,
    cutoff: fallbackCutoff,
    nowMs: NOW_MS,
  });
  assert.equal(pcDelta.status, 'below');
  assert.equal(pcDelta.delta, -985);
  assert.equal(pcDelta.freshness.isStale, true);
  assert.notEqual(pcDelta.freshness.status, 'live');
  assert.equal(pcDelta.freshness.badge, '静态快照·已过期');

  // PS4 on static PC fallback -> platform mismatch (no false PC delta)
  const ps4FallbackDelta = computePersonalCutoffDelta({
    account: optPs4,
    currentRp: 17000,
    cutoff: selectPredatorCutoffForPlatform({
      accountPlatform: 'PS4',
      liveResult: netRes,
      staticFallback: STATIC_PC_FALLBACK,
    }),
    nowMs: NOW_MS,
  });
  assert.equal(ps4FallbackDelta.status, 'platform-mismatch');
  assert.equal(ps4FallbackDelta.delta, null);

  // Feature disabled or key missing -> ZERO network requests
  let zeroCalls = 0;
  const gatedClient = createPredatorCutoffClient({
    now: () => NOW_MS,
    fetchImpl: async () => {
      zeroCalls += 1;
      return jsonResponse(SYNTHETIC_COMPLETE_PAYLOAD);
    },
  });
  const disabledRes = await gatedClient.fetchCutoffs({ enabled: false, alsApiKey: FAKE_KEY });
  assert.equal(disabledRes.status, 'disabled');
  assert.equal(disabledRes.live, false);
  const unconfiguredRes = await gatedClient.fetchCutoffs({ enabled: true, alsApiKey: '   ' });
  assert.equal(unconfiguredRes.status, 'unconfigured');
  assert.equal(unconfiguredRes.live, false);
  assert.equal(zeroCalls, 0, 'Disabled or unconfigured feature must make zero network requests');

  // AbortSignal cancellation aborts underlying fetch cleanly
  let underlyingAborted = false;
  const cancelClient = createPredatorCutoffClient({
    now: () => NOW_MS,
    fetchImpl: (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          underlyingAborted = true;
          const e = new Error('aborted');
          e.name = 'AbortError';
          reject(e);
        });
      }),
  });
  const ac = new AbortController();
  const pending = cancelClient.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY }, { signal: ac.signal });
  ac.abort();
  const abortedRes = await pending;
  assert.equal(abortedRes.status, 'aborted');
  assert.equal(underlyingAborted, true);
});

test('5. Caching, in-flight deduplication, conservative <= 4 req/s throttle, and stale-response race guard', async () => {
  let nowClock = NOW_MS;
  let networkCalls = 0;
  let releaseFirst!: (r: Response) => void;

  const client = createPredatorCutoffClient({
    now: () => nowClock,
    cacheTtlMs: 60_000,
    minIntervalMs: 250,
    fetchImpl: () => {
      networkCalls += 1;
      if (networkCalls === 1) {
        return new Promise<Response>((resolve) => {
          releaseFirst = resolve;
        });
      }
      return Promise.resolve(jsonResponse(SYNTHETIC_COMPLETE_PAYLOAD, 200));
    },
  });

  // Concurrent callers deduplicate into 1 upstream request; aborting caller 1 keeps caller 2 alive
  const ac1 = new AbortController();
  const p1 = client.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY }, { signal: ac1.signal });
  const p2 = client.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY });
  assert.equal(networkCalls, 1);

  ac1.abort();
  assert.equal((await p1).status, 'aborted');
  releaseFirst(jsonResponse(SYNTHETIC_COMPLETE_PAYLOAD, 200));
  const r2 = await p2;
  assert.equal(r2.status, 'ok');
  assert.equal(r2.fromCache, false);

  // Subsequent account switches / re-renders within TTL hit cache with ZERO extra requests
  for (let i = 0; i < 5; i += 1) {
    const cached = await client.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY });
    assert.equal(cached.status, 'ok');
    assert.equal(cached.fromCache, true);
  }
  assert.equal(networkCalls, 1, 'Account switches and re-renders must reuse TTL cache');

  // Conservative throttle: forced refresh within 250ms returns cached / throttled without hitting network
  nowClock += 100; // < 250ms minIntervalMs
  const throttled = await client.fetchCutoffs(
    { enabled: true, alsApiKey: FAKE_KEY },
    { forceRefresh: true },
  );
  assert.equal(networkCalls, 1, 'Must enforce >= 250ms min interval (<= 4 req/s)');
  assert.equal(throttled.fromCache, true);

  // Stale-response race simulation (old request resolves AFTER newer request/account switch)
  let seq = 0;
  let committedKey = '';
  let committedRp: number | null = null;
  let resolveSlowAccountA!: (rows: MatchRecord[]) => void;

  const slowHistoryA = new Promise<MatchRecord[]>((resolve) => {
    resolveSlowAccountA = resolve;
  });
  const fastHistoryB = Promise.resolve<MatchRecord[]>([
    { id: 2, timestamp: '2026-12-31 11:00', mapName: '电流区', legend: '艾什', rpBefore: 20000, rpAfter: 20500, rpDelta: 500 },
  ]);

  const [optPc, optPs4] = buildHomeAccountOptions([ACC_PC, ACC_PS4], null);

  // Trigger Account A (slow)
  const reqA = ++seq;
  const runA = slowHistoryA.then((rows) => {
    if (seq !== reqA) return; // stale guard drops late response
    committedKey = optPc.key;
    committedRp = resolveAccountCurrentRp(optPc, rows, null).rp;
  });

  // Immediately switch to Account B (fast)
  const reqB = ++seq;
  const runB = fastHistoryB.then((rows) => {
    if (seq !== reqB) return;
    committedKey = optPs4.key;
    committedRp = resolveAccountCurrentRp(optPs4, rows, null).rp;
  });

  await runB;
  assert.equal(committedKey, optPs4.key);
  assert.equal(committedRp, 20500);

  // Now slow Account A resolves late -> MUST NOT overwrite Account B
  resolveSlowAccountA([
    { id: 1, timestamp: '2026-12-31 10:00', mapName: '世界尽头', legend: '探路者', rpBefore: 14000, rpAfter: 14200, rpDelta: 200 },
  ]);
  await runA;
  assert.equal(committedKey, optPs4.key, 'Late response from previous account must not overwrite current account');
  assert.equal(committedRp, 20500, 'Late RP from previous account must not leak into current account');
});

test('6. Security & isolation static audit: fixed HTTPS endpoint, no shared proxy expansion, minimal Tauri permissions', () => {
  const endpointsTs = readRepo('src/config/endpoints.ts');
  assert.match(endpointsTs, /DEFAULT_SHARED_ALS_PROXY_URL = ''/);
  assert.match(endpointsTs, /SHARED_ALS_CONFIRMED_ENDPOINTS = \['\/maprotation', '\/servers'\] as const/);

  const alsRs = readRepo('src-tauri/src/als.rs');
  assert.match(alsRs, /const OFFICIAL_PREDATOR_URL: &str = "https:\/\/api\.apexlegendsstatus\.com\/predator";/);
  assert.match(alsRs, /const DIRECT_ALS_MAX_REQS_PER_SEC: usize = 4;/);
  assert.match(alsRs, /pub async fn fetch_predator_cutoff\(api_key: &str\)/);
  assert.match(alsRs, /\.redirect\(reqwest::redirect::Policy::none\(\)\)/);
  assert.match(alsRs, /\.header\("Authorization", key\)/);

  const libRs = readRepo('src-tauri/src/lib.rs');
  assert.match(libRs, /async fn get_predator_cutoff\(api_key: String\)/);
  assert.match(libRs, /get_predator_cutoff,/);

  const capJson = readRepo('src-tauri/capabilities/default.json');
  assert.equal(capJson.includes('http:'), false, 'Must not expand Tauri HTTP plugin capabilities');
  assert.equal(capJson.includes('shell:'), false, 'Must not expand shell capabilities');

  const bridgeTs = readRepo('src/lib/tauriBridge.ts');
  assert.match(bridgeTs, /livePredatorCutoffEnabled:\s*false/);
  assert.match(bridgeTs, /async getPredatorCutoff\(/);

  const homeTsx = readRepo('src/pages/HomePage.tsx');
  assert.match(homeTsx, /predatorReqSeqRef/);
  assert.match(homeTsx, /selectPredatorCutoffForPlatform/);
  assert.match(homeTsx, /new AbortController\(\)/);
});
