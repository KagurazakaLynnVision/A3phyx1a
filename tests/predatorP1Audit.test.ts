import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import * as alsShared from '../src/lib/alsSharedClient.ts';
import {
  createPredatorCutoffClient,
  selectPredatorCutoffForPlatform,
} from '../src/lib/predatorCutoffClient.ts';
import type { PredatorCutoffInfo } from '../src/lib/personalHomeRp.ts';

const root = resolve(import.meta.dirname, '..');
const readRepo = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

const NOW_MS = Date.parse('2026-12-31T12:15:00Z');
const SOURCE_TS_SEC = Math.floor(Date.parse('2026-12-31T12:00:00Z') / 1000);
const FAKE_KEY_A = 'FAKE_P1_SHARED_BUDGET_KEY_A';
const FAKE_KEY_B = 'FAKE_P1_SHARED_BUDGET_KEY_B';

const STATIC_PC_FALLBACK: PredatorCutoffInfo = {
  platform: 'PC',
  season: 'S31',
  split: 'Split 2',
  cutoffRp: 17985,
  updatedAt: '2026-12-28 18:39:12 +08:00',
  isBundledSnapshot: true,
  sourceKind: 'bundled-snapshot',
};

const COMPLETE_PREDATOR_PAYLOAD = {
  season: 'S31',
  split: 'Split 2',
  RP: {
    PC: { val: 25100, updateTimestamp: SOURCE_TS_SEC },
    PS4: { val: 21500, updateTimestamp: SOURCE_TS_SEC },
    X1: { val: 19900, updateTimestamp: SOURCE_TS_SEC },
    SWITCH: { val: 16800, updateTimestamp: SOURCE_TS_SEC },
  },
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

test('P1-1: Unified direct-ALS budget shares <= 4 req/s window and 429 cooldown across /maprotation, /servers, and /predator for the same personal key', async () => {
  const createBudget = (alsShared as Record<string, unknown>).createDirectAlsBudget as
    | ((opts?: { now?: () => number; maxRequestsPerWindow?: number; windowMs?: number }) => unknown)
    | undefined;
  assert.equal(
    typeof createBudget,
    'function',
    'alsSharedClient must export createDirectAlsBudget for cross-endpoint budget sharing',
  );

  let nowClock = NOW_MS;
  const sharedBudget = createBudget!({
    now: () => nowClock,
    maxRequestsPerWindow: 4,
    windowMs: 1000,
  });

  let mapCalls = 0;
  let predCalls = 0;

  // 1) /maprotation + /servers receives 429 Retry-After: 45 for FAKE_KEY_A
  const map429 = await alsShared.fetchMapAndServersClient(
    { alsApiKey: FAKE_KEY_A },
    {
      now: () => nowClock,
      budget: sharedBudget as never,
      fetchImpl: async () => {
        mapCalls += 1;
        return jsonResponse({ Error: 'Too Many Requests' }, 429, { 'Retry-After': '45' });
      },
    } as never,
  );
  assert.equal(map429.live, false);
  assert.equal(map429.retryAfterSec, 45);
  assert.equal(mapCalls, 2);

  // 2) /predator using the SAME key MUST immediately respect the shared 429 cooldown (0 network calls)
  const predClient = createPredatorCutoffClient({
    now: () => nowClock,
    budget: sharedBudget as never,
    fetchImpl: async () => {
      predCalls += 1;
      return jsonResponse(COMPLETE_PREDATOR_PAYLOAD, 200);
    },
  } as never);

  const predDuringCooldown = await predClient.fetchCutoffs({
    enabled: true,
    alsApiKey: FAKE_KEY_A,
  });
  assert.equal(predDuringCooldown.status, 'rate-limited');
  assert.equal(predDuringCooldown.retryAfterSec, 45);
  assert.equal(predCalls, 0, '/predator must NOT hit network during shared 429 cooldown from /maprotation');

  // 3) Different personal key (FAKE_KEY_B) is isolated from FAKE_KEY_A's cooldown
  const predOtherKey = await predClient.fetchCutoffs({
    enabled: true,
    alsApiKey: FAKE_KEY_B,
  });
  assert.equal(predOtherKey.status, 'ok');
  assert.equal(predCalls, 1);

  // 4) Sliding window <= 4 req/s across endpoints for FAKE_KEY_B:
  //    predOtherKey consumed 1 slot; map+servers consumes 2 slots (total 3);
  //    a second map+servers needs 2 slots -> would exceed 4/s -> must be throttled with 0 upstream calls!
  let mapCallsB = 0;
  const okMapBody = {
    battle_royale: { current: { map: "World's Edge", remainingSecs: 1000 }, next: { map: 'Olympus' } },
    ranked: { current: { map: 'E-District', remainingSecs: 1000 }, next: { map: "World's Edge" } },
    ltm: { current: { map: 'Skull Town', remainingSecs: 300 }, next: { map: 'Habitat 4' } },
  };
  const okSrvBody = {
    EA_accounts: { 'US-West': { Status: 'UP', ResponseTime: 50 } },
    ApexOauth_Steam: { Tokyo: { Status: 'UP', ResponseTime: 40 } },
    ApexOauth_Crossplay: { Crossplay: { Status: 'UP', ResponseTime: 60 } },
  };

  const mapOk = await alsShared.fetchMapAndServersClient(
    { alsApiKey: FAKE_KEY_B },
    {
      now: () => nowClock,
      budget: sharedBudget as never,
      fetchImpl: async (url) => {
        mapCallsB += 1;
        return jsonResponse(String(url).includes('maprotation') ? okMapBody : okSrvBody, 200);
      },
    } as never,
  );
  assert.equal(mapOk.live, true);
  assert.equal(mapCallsB, 2); // total 3 slots in current 1s window for FAKE_KEY_B

  const mapThrottled = await alsShared.fetchMapAndServersClient(
    { alsApiKey: FAKE_KEY_B },
    {
      now: () => nowClock,
      budget: sharedBudget as never,
      fetchImpl: async () => {
        mapCallsB += 1;
        return jsonResponse(okMapBody, 200);
      },
    } as never,
  );
  assert.equal(mapThrottled.live, false);
  assert.equal(mapCallsB, 2, 'Combined direct-ALS burst exceeding 4 req/s must be blocked before fetch');
});

test('P1-2: Key switch and disable immediately isolate/clear cached predator data and respect explicit TTL', async () => {
  let nowClock = NOW_MS;
  let calls = 0;

  const client = createPredatorCutoffClient({
    now: () => nowClock,
    cacheTtlMs: 300_000, // 5 min explicit TTL
    fetchImpl: async (_input, init) => {
      calls += 1;
      const key = new Headers(init?.headers).get('Authorization');
      const rp = key === FAKE_KEY_A ? 25100 : 26200;
      return jsonResponse({
        season: 'S31',
        split: 'Split 2',
        RP: { PC: { val: rp, updateTimestamp: SOURCE_TS_SEC } },
      });
    },
  });

  // Fetch for key A
  const resA = await client.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY_A });
  assert.equal(resA.status, 'ok');
  assert.equal(resA.platforms.PC?.cutoffRp, 25100);
  assert.equal(calls, 1);

  // Disable feature -> must immediately drop cache so re-enabling does not resurrect stale session data
  const disabled = await client.fetchCutoffs({ enabled: false, alsApiKey: FAKE_KEY_A });
  assert.equal(disabled.status, 'disabled');
  assert.equal(disabled.live, false);
  assert.deepEqual(disabled.platforms, {});
  const fallbackCutoff = selectPredatorCutoffForPlatform({
    accountPlatform: 'PC',
    liveResult: disabled,
    staticFallback: STATIC_PC_FALLBACK,
  });
  assert.equal(fallbackCutoff.isBundledSnapshot, true);
  assert.equal(fallbackCutoff.cutoffRp, 17985);

  // Re-enabling after disable must NOT serve cleared pre-disable cache
  nowClock += 1000;
  const reEnabled = await client.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY_A });
  assert.equal(reEnabled.fromCache, false, 'Disabling must purge prior cached data');
  assert.equal(calls, 2);

  // Switching key A -> key B immediately isolates cache and fetches key B
  nowClock += 1000;
  const resB = await client.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY_B });
  assert.equal(resB.fromCache, false);
  assert.equal(resB.platforms.PC?.cutoffRp, 26200);
  assert.equal(calls, 3);

  // TTL expiration (advance > 5 min) invalidates cache
  nowClock += 300_001;
  const afterTtl = await client.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY_B });
  assert.equal(afterTtl.fromCache, false, 'Expired TTL must not return stale cache');
  assert.equal(calls, 4);
});

test('P1-3: HomePage effect uses minimal primitive dependencies (no whole settings object) and immediate render-time key/disable isolation', () => {
  const homeTsx = readRepo('src/pages/HomePage.tsx');
  assert.equal(
    /\[hasSelectedAccount,\s*settings\]/.test(homeTsx),
    false,
    'HomePage predator effect must NOT depend on whole settings object',
  );
  assert.match(
    homeTsx,
    /\[hasSelectedAccount,\s*livePredatorEnabled,\s*personalAlsKey\]/,
    'HomePage predator effect should depend only on minimal primitive values',
  );
  assert.match(
    homeTsx,
    /livePredatorState/,
    'HomePage should bind cached live predator result to its key token for immediate render-frame isolation',
  );
});

test('P1-4: Rust backend unifies direct-ALS rate budget & 429 cooldown across map/servers, search_player, and predator (and no new settings UI entry)', () => {
  const alsRs = readRepo('src-tauri/src/als.rs');
  assert.equal(
    alsRs.includes('PREDATOR_LAST_REQ'),
    false,
    'Rust als.rs must replace isolated PREDATOR_LAST_REQ with unified direct-ALS budget',
  );
  assert.match(alsRs, /DIRECT_ALS_BUDGET/);
  assert.match(alsRs, /try_consume_direct_als_budget/);
  assert.match(alsRs, /record_direct_als_rate_limit/);

  const bridgeTs = readRepo('src/lib/tauriBridge.ts');
  assert.match(bridgeTs, /defaultDirectAlsBudget/);
  assert.match(bridgeTs, /livePredatorCutoffEnabled:\s*false/);
});
