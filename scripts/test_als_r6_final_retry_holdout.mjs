import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createDirectAlsBudget,
  fetchMapAndServersClient,
  sanitizeAlsError,
} from '../src/lib/alsSharedClient.ts';
import {
  createPredatorCutoffClient,
} from '../src/lib/predatorCutoffClient.ts';

const FAKE_KEY_A = 'FAKE_FINAL_RETRY_HOLDOUT_KEY_A_112233';
const FAKE_KEY_B = 'FAKE_FINAL_RETRY_HOLDOUT_KEY_B_445566';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return JSON.stringify(Array.from(map.entries()));
    },
  };
}

function makeVerifiedPredatorBody() {
  return {
    season: 'S24',
    split: 'Split 2',
    updatedAt: '2026-06-01T07:55:00.000Z',
    RP: {
      PC: { val: 24500, foundRank: 750, totalMastersAndPreds: 9000 },
    },
  };
}

// ============================================================================
// R6-FINAL-1: /predator HTTP-date Retry-After must honor injected `nowMs`,
// pause auto-retry across /maprotation + /servers, and survive restart
// ============================================================================
test('R6-FINAL-1: /predator +48h HTTP-date Retry-After honors deterministic clock, pauses cross-endpoint budget, and survives restart', async () => {
  // Deterministic fixture clock deliberately in the past relative to wall clock
  const baseMs = Date.parse('2026-06-01T08:00:00.000Z');
  let nowMs = baseMs;
  const storage = createMemoryStorage();
  const budgetA = createDirectAlsBudget({ now: () => nowMs, storage });

  const httpDate48h = new Date(baseMs + 48 * 3600 * 1000).toUTCString(); // Wed, 03 Jun 2026 08:00:00 GMT
  let predatorFetches = 0;
  let mapServerFetches = 0;

  const predatorClient = createPredatorCutoffClient({
    now: () => nowMs,
    budget: budgetA,
    fetchImpl: async () => {
      predatorFetches += 1;
      return new Response('Too Many Requests', {
        status: 429,
        headers: { 'Retry-After': httpDate48h, 'X-ALS-Cache-State': 'expired' },
      });
    },
  });

  const predRes = await predatorClient.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY_A });
  assert.equal(predRes.status, 'rate-limited');
  assert.equal(predRes.autoRetryPaused, true, '/predator +48h HTTP-date must set autoRetryPaused=true using injected clock');
  assert.equal(predRes.retryAfterSec, undefined);
  assert.equal(predatorFetches, 1);

  // Advance 45s (past 30s fallback): /maprotation + /servers on shared budget MUST stay paused with 0 fetches
  nowMs += 45_000;
  const mapRes = await fetchMapAndServersClient(
    { alsApiKey: FAKE_KEY_A },
    {
      now: () => nowMs,
      budget: budgetA,
      fetchImpl: async () => {
        mapServerFetches += 1;
        return new Response('{}', { status: 200 });
      },
    },
  );
  assert.equal(mapRes.live, false);
  assert.equal(mapRes.autoRetryPaused, true, 'Cross-endpoint /maprotation+/servers must inherit autoRetryPaused from /predator');
  assert.equal(mapServerFetches, 0);

  // Process B restarts 25h later sharing the same storage: still paused, zero raw key in storage
  nowMs += 25 * 3600 * 1000;
  const budgetB = createDirectAlsBudget({ now: () => nowMs, storage });
  const predClientB = createPredatorCutoffClient({
    now: () => nowMs,
    budget: budgetB,
    fetchImpl: async () => {
      predatorFetches += 1;
      return new Response('{}', { status: 200 });
    },
  });
  const predResB = await predClientB.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY_A });
  assert.equal(predResB.status, 'rate-limited');
  assert.equal(predResB.autoRetryPaused, true, 'Persisted /predator 48h HTTP-date pause must survive restart');
  assert.equal(predatorFetches, 1);
  assert.equal(storage.dump().includes(FAKE_KEY_A), false, 'Storage must never contain raw API key');
});

// ============================================================================
// R6-FINAL-2: DirectAlsBudget.recordRateLimit must never let NaN/negative/0
// poison or shorten an active cooldown or wipe persisted storage across restart
// ============================================================================
test('R6-FINAL-2: DirectAlsBudget.recordRateLimit resists NaN/negative/zero retryAfterSec and NaN nowMs across restart', () => {
  const baseMs = Date.parse('2026-06-01T08:00:00.000Z');
  let nowMs = baseMs;
  const storage = createMemoryStorage();
  const budgetA = createDirectAlsBudget({ now: () => nowMs, storage });

  // Establish a valid 600s cooldown on Key A
  budgetA.recordRateLimit(FAKE_KEY_A, { retryAfterSec: 600, nowMs });
  const expectedUntil = baseMs + 600_000;
  assert.equal(budgetA.getState(FAKE_KEY_A, nowMs).cooldownUntilMs, expectedUntil);

  // Malformed NaN / negative / zero inputs must NEVER corrupt or shorten existing cooldown
  budgetA.recordRateLimit(FAKE_KEY_A, { retryAfterSec: Number.NaN, nowMs });
  budgetA.recordRateLimit(FAKE_KEY_A, { retryAfterSec: -30, nowMs });
  budgetA.recordRateLimit(FAKE_KEY_A, { retryAfterSec: 0, nowMs });
  budgetA.recordRateLimit(FAKE_KEY_A, { retryAfterSec: 60, nowMs: Number.NaN });

  const stateAfterPoison = budgetA.getState(FAKE_KEY_A, nowMs + 10_000);
  assert.equal(Number.isFinite(stateAfterPoison.cooldownUntilMs), true, 'cooldownUntilMs must never become NaN');
  assert.equal(stateAfterPoison.cooldownUntilMs, expectedUntil, 'Malformed recordRateLimit must preserve existing 600s cooldown');

  // Restart into Process B with same storage: 600s cooldown must still be intact
  const budgetB = createDirectAlsBudget({ now: () => nowMs + 10_000, storage });
  const acqB = budgetB.tryAcquire(FAKE_KEY_A, 1, { nowMs: nowMs + 10_000 });
  assert.equal(acqB.allowed, false);
  assert.equal(acqB.reason, 'cooldown');
  assert.equal(acqB.retryAfterSec, 590);

  // Cold key with malformed retryAfterSec (NaN / -15 / 0) must fall back to conservative 30s (not 1s or NaN)
  budgetB.recordRateLimit(FAKE_KEY_B, { retryAfterSec: Number.NaN, nowMs });
  assert.equal(budgetB.getState(FAKE_KEY_B, nowMs).cooldownUntilMs, baseMs + 30_000);

  const budgetC = createDirectAlsBudget({ now: () => nowMs, storage: null });
  budgetC.recordRateLimit(FAKE_KEY_B, { retryAfterSec: -15, nowMs });
  assert.equal(budgetC.getState(FAKE_KEY_B, nowMs).cooldownUntilMs, baseMs + 30_000);
});

// ============================================================================
// R6-FINAL-3: RFC 9110 obsolete HTTP-date formats (RFC 850 & asctime) and
// weekday-mismatched / malformed Retry-After handling
// ============================================================================
test('R6-FINAL-3: sanitizeAlsError parses RFC 850 & asctime HTTP-dates and rejects weekday-mismatched or malformed dates', () => {
  const baseMs = Date.parse('2026-12-31T08:00:00.000Z');

  // Valid RFC 850 (+48h -> Saturday, 02-Jan-27 08:00:00 GMT) must trigger autoRetryPaused
  const rfc850_48h = sanitizeAlsError(429, { 'Retry-After': 'Saturday, 02-Jan-27 08:00:00 GMT' }, null, baseMs);
  assert.equal(rfc850_48h.autoRetryPaused, true, 'RFC 850 +48h HTTP-date must set autoRetryPaused=true');
  assert.equal(rfc850_48h.retryAfterSec, undefined);

  // Valid asctime (+60s -> Thu Dec 31 08:01:00 2026) must parse to 60s
  const asctime_60s = sanitizeAlsError(429, { 'Retry-After': 'Thu Dec 31 08:01:00 2026' }, null, baseMs);
  assert.equal(asctime_60s.autoRetryPaused, undefined);
  assert.equal(asctime_60s.retryAfterSec, 60, 'asctime +60s HTTP-date must parse to 60s');

  // Malformed weekday mismatch (02 Jan 2027 is Saturday, NOT Monday) must be rejected as malformed
  const wrongWeekday = sanitizeAlsError(429, { 'Retry-After': 'Mon, 02 Jan 2027 08:00:00 GMT' }, null, baseMs);
  assert.equal(wrongWeekday.autoRetryPaused, undefined, 'Weekday-mismatched HTTP-date must be rejected');
  assert.equal(wrongWeekday.retryAfterSec, undefined, 'Weekday-mismatched HTTP-date must not fabricate retryAfterSec');

  // Negative, zero, NaN, and expired HTTP-date must not fabricate bogus cooldowns
  for (const bad of ['-60', '0', 'NaN', 'Infinity', 'not-a-date', 'Thu, 31 Dec 2026 07:59:00 GMT']) {
    const res = sanitizeAlsError(429, { 'Retry-After': bad }, null, baseMs);
    assert.equal(res.retryAfterSec, undefined, `Malformed/expired Retry-After "${bad}" must not produce retryAfterSec`);
    assert.equal(res.autoRetryPaused, undefined, `Malformed/expired Retry-After "${bad}" must not pause auto-retry`);
  }
});

// ============================================================================
// R6-FINAL-4: Fresh /predator cache serves during cross-endpoint malformed 429
// cooldown, while expired cache + restart stays blocked until cooldown elapses
// ============================================================================
test('R6-FINAL-4: fresh /predator cache serves during malformed-Retry-After cooldown; expired cache & restart enforce 30s fallback across endpoints', async () => {
  const baseMs = Date.parse('2026-06-01T08:00:00.000Z');
  let nowMs = baseMs;
  const storage = createMemoryStorage();
  const budgetA = createDirectAlsBudget({ now: () => nowMs, storage });

  let predatorFetches = 0;
  let mapServerFetches = 0;

  const predClientA = createPredatorCutoffClient({
    now: () => nowMs,
    cacheTtlMs: 10_000,
    budget: budgetA,
    fetchImpl: async () => {
      predatorFetches += 1;
      return new Response(JSON.stringify(makeVerifiedPredatorBody()), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  // 1. Populate /predator cache at t=0
  const warm = await predClientA.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY_A });
  assert.equal(warm.status, 'ok');
  assert.equal(warm.fromCache, false);
  assert.equal(predatorFetches, 1);

  // 2. At t=2s, /maprotation + /servers receives 429 with malformed Retry-After: "NaN"
  nowMs += 2_000;
  const map429 = await fetchMapAndServersClient(
    { alsApiKey: FAKE_KEY_A },
    {
      now: () => nowMs,
      budget: budgetA,
      fetchImpl: async () => {
        mapServerFetches += 1;
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': 'NaN', 'X-ALS-Cache-State': 'expired' },
        });
      },
    },
  );
  assert.equal(map429.live, false);
  assert.equal(map429.cacheState, 'expired');
  assert.equal(map429.retryAfterSec, undefined);
  assert.equal(mapServerFetches, 2);

  // 3. At t=5s (cache still fresh < 10s), /predator returns cached result with 0 network calls
  nowMs += 3_000;
  const cachedHit = await predClientA.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY_A });
  assert.equal(cachedHit.status, 'ok');
  assert.equal(cachedHit.fromCache, true);
  assert.equal(predatorFetches, 1);

  // 4. At t=12s (cache expired >= 10s, 30s fallback cooldown still has 20s left),
  //    both same instance and restarted instance MUST block with 0 upstream calls
  nowMs += 7_000;
  const expiredBlocked = await predClientA.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY_A });
  assert.equal(expiredBlocked.status, 'rate-limited');
  assert.equal(expiredBlocked.retryAfterSec, 20);
  assert.equal(predatorFetches, 1);

  const budgetB = createDirectAlsBudget({ now: () => nowMs, storage });
  const predClientB = createPredatorCutoffClient({
    now: () => nowMs,
    cacheTtlMs: 10_000,
    budget: budgetB,
    fetchImpl: async () => {
      predatorFetches += 1;
      return new Response(JSON.stringify(makeVerifiedPredatorBody()), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  const restartBlocked = await predClientB.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY_A });
  assert.equal(restartBlocked.status, 'rate-limited');
  assert.equal(restartBlocked.retryAfterSec, 20);
  assert.equal(predatorFetches, 1);

  // 5. Different key FAKE_KEY_B remains isolated and succeeds immediately
  const otherKeyOk = await predClientB.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY_B });
  assert.equal(otherKeyOk.status, 'ok');
  assert.equal(predatorFetches, 2);

  // 6. After 30s cooldown elapses (t=33s), FAKE_KEY_A recovers cleanly
  nowMs += 21_000;
  const recovered = await predClientB.fetchCutoffs({ enabled: true, alsApiKey: FAKE_KEY_A });
  assert.equal(recovered.status, 'ok');
  assert.equal(predatorFetches, 3);
});
