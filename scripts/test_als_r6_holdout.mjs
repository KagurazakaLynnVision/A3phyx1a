import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createDirectAlsBudget,
  fetchMapAndServersClient,
  resolveAlsMapServerSource,
  sanitizeAlsError,
} from '../src/lib/alsSharedClient.ts';
import { DEFAULT_SHARED_ALS_PROXY_URL } from '../src/config/endpoints.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FAKE_KEY = 'FAKE_R6_HOLDOUT_KEY_DO_NOT_LEAK_991122';
const FAKE_KEY_B = 'FAKE_R6_HOLDOUT_KEY_OTHER_773344';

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

// ============================================================================
// R6-1: 48h HTTP-date Retry-After must pause auto-retry (never drop to 30s)
// ============================================================================

test('R6-1: 48h RFC 9110 HTTP-date Retry-After triggers autoRetryPaused instead of falling back to 30s', async () => {
  const baseMs = Date.parse('2026-12-31T08:00:00.000Z');
  const httpDate48h = new Date(baseMs + 48 * 3600 * 1000).toUTCString(); // +172800s
  const httpDate60s = new Date(baseMs + 60 * 1000).toUTCString();        // +60s
  const pastDate = new Date(baseMs - 60 * 1000).toUTCString();

  // 1. 48h HTTP-date must be treated as excessive -> autoRetryPaused: true
  const s48 = sanitizeAlsError(429, { 'Retry-After': httpDate48h, 'X-ALS-Cache-State': 'expired' }, null, baseMs);
  assert.equal(s48.autoRetryPaused, true, `48h HTTP-date (${httpDate48h}) must set autoRetryPaused=true`);
  assert.equal(s48.retryAfterSec, undefined);
  assert.equal(s48.cacheState, 'expired');

  // 2. Valid short HTTP-date (+60s) must preserve exact 60s wait
  const s60 = sanitizeAlsError(429, { 'Retry-After': httpDate60s }, null, baseMs);
  assert.equal(s60.autoRetryPaused, undefined);
  assert.equal(s60.retryAfterSec, 60);

  // 3. Past HTTP-date and invalid calendar date must not fabricate cooldowns
  const sPast = sanitizeAlsError(429, { 'Retry-After': pastDate }, null, baseMs);
  assert.equal(sPast.autoRetryPaused, undefined);
  assert.equal(sPast.retryAfterSec, undefined);

  const sBadDate = sanitizeAlsError(429, { 'Retry-After': 'Mon, 31 Feb 2027 00:00:00 GMT' }, null, baseMs);
  assert.equal(sBadDate.autoRetryPaused, undefined);
  assert.equal(sBadDate.retryAfterSec, undefined);

  // 4. End-to-end fetchMapAndServersClient with 48h HTTP-date must pause budget beyond 31s
  let nowMs = baseMs;
  let fetchCalls = 0;
  const budget = createDirectAlsBudget({ now: () => nowMs, storage: null });
  const mockFetch = async () => {
    fetchCalls += 1;
    return new Response('Too Many Requests', {
      status: 429,
      headers: { 'Retry-After': httpDate48h },
    });
  };

  const first = await fetchMapAndServersClient(
    { alsApiKey: FAKE_KEY },
    { fetchImpl: mockFetch, now: () => nowMs, budget },
  );
  assert.equal(first.live, false);
  assert.equal(first.autoRetryPaused, true);

  // Advance 35s (past default 30s fallback): client MUST remain paused with 0 new fetches
  nowMs += 35_000;
  const callsAfterFirst = fetchCalls;
  const second = await fetchMapAndServersClient(
    { alsApiKey: FAKE_KEY },
    { fetchImpl: mockFetch, now: () => nowMs, budget },
  );
  assert.equal(second.live, false);
  assert.equal(second.autoRetryPaused, true);
  assert.equal(fetchCalls, callsAfterFirst, '48h HTTP-date pause must NOT expire after 30s');
});

// ============================================================================
// R6-2: 48h Retry-After persists across process/instance restart without key leak
// ============================================================================

test('R6-2: 48h Retry-After (seconds & HTTP-date) survives cross-process budget restart with zero raw key in storage', async () => {
  const baseMs = Date.parse('2026-12-31T08:00:00.000Z');
  let nowMs = baseMs;
  const sharedStorage = createMemoryStorage();

  let fetchCalls = 0;
  const mockFetch = async () => {
    fetchCalls += 1;
    return new Response('Too Many Requests', {
      status: 429,
      headers: { 'Retry-After': '172800' }, // 48h
    });
  };

  // Process A hits 48h Retry-After
  const budgetProcessA = createDirectAlsBudget({ now: () => nowMs, storage: sharedStorage });
  const rA = await fetchMapAndServersClient(
    { alsApiKey: FAKE_KEY },
    { fetchImpl: mockFetch, now: () => nowMs, budget: budgetProcessA },
  );
  assert.equal(rA.autoRetryPaused, true);
  const callsAfterA = fetchCalls;

  // Storage must never store the raw API key
  const dump = sharedStorage.dump();
  assert.equal(dump.includes(FAKE_KEY), false, 'Persisted budget storage leaked raw API key');
  assert.equal(dump.includes(encodeURIComponent(FAKE_KEY)), false, 'Persisted budget storage leaked encoded API key');

  // Process B starts fresh 24h + 1s later sharing the same storage
  nowMs += 86_401 * 1000;
  const budgetProcessB = createDirectAlsBudget({ now: () => nowMs, storage: sharedStorage });
  const rB = await fetchMapAndServersClient(
    { alsApiKey: FAKE_KEY },
    { fetchImpl: mockFetch, now: () => nowMs, budget: budgetProcessB },
  );
  assert.equal(rB.live, false);
  assert.equal(rB.autoRetryPaused, true, '48h autoRetryPaused must survive process restart past 24h');
  assert.equal(fetchCalls, callsAfterA, 'Process B must make 0 upstream calls while 48h pause is persisted');

  // Different key in Process B remains isolated and allowed
  const rOtherKey = budgetProcessB.tryAcquire(FAKE_KEY_B, 1, { nowMs });
  assert.equal(rOtherKey.allowed, true);
});

// ============================================================================
// R6-3: Client disconnection relay — pre-aborted signal must not burn quota
// ============================================================================

test('R6-3: pre-aborted AbortSignal makes 0 fetches and consumes 0 direct-ALS budget quota', async () => {
  const baseMs = Date.parse('2026-12-31T08:00:00.000Z');
  const budget = createDirectAlsBudget({ now: () => baseMs, storage: null });
  let fetchCalls = 0;
  const ac = new AbortController();
  ac.abort();

  const res = await fetchMapAndServersClient(
    { alsApiKey: FAKE_KEY },
    {
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response('{}', { status: 200 });
      },
      now: () => baseMs,
      signal: ac.signal,
      budget,
    },
  );
  assert.equal(res.live, false);
  assert.equal(fetchCalls, 0, 'Pre-aborted signal must not invoke fetch');
  assert.equal(budget.getState(FAKE_KEY, baseMs).usedInWindow, 0, 'Pre-aborted signal must not burn quota');
});

// ============================================================================
// R6-4: Key priority, shared-disabled default & zero-leakage contracts (TS/TSX/Rust)
// ============================================================================

test('R6-4a: shared proxy is disabled by default and priority strictly enforces custom > personal > shared > demo', () => {
  assert.equal(DEFAULT_SHARED_ALS_PROXY_URL, '', 'Shared ALS proxy must be disabled (empty) by default');
  assert.equal(resolveAlsMapServerSource({}).mode, 'demo');
  assert.equal(
    resolveAlsMapServerSource({
      workerUrl: 'https://custom.example.invalid/als/',
      alsApiKey: FAKE_KEY,
      sharedAlsProxyUrl: 'https://shared.example.invalid',
    }).mode,
    'custom-proxy',
  );
  assert.equal(
    resolveAlsMapServerSource({
      workerUrl: 'https://user:pass@custom.example.invalid',
      alsApiKey: FAKE_KEY,
      sharedAlsProxyUrl: 'https://shared.example.invalid',
    }).mode,
    'personal-key',
  );
  assert.equal(
    resolveAlsMapServerSource({
      sharedAlsProxyUrl: 'https://shared.example.invalid/',
    }).mode,
    'shared-proxy',
  );
});

test('R6-4b: src-tauri/src/als.rs must never send personal key in ?auth= query string, must disable redirects, and must parse HTTP-date Retry-After', () => {
  const alsRs = readFileSync(path.join(REPO_ROOT, 'src-tauri', 'src', 'als.rs'), 'utf8');

  // search_player must NOT pass ("auth", key) in query string
  assert.equal(
    alsRs.includes('("auth", key)'),
    false,
    'src-tauri/src/als.rs search_player must send Authorization header, never ?auth= query parameter',
  );

  // HTTP-date Retry-After parser must exist in als.rs
  assert.match(
    alsRs,
    /parse_from_rfc2822|parse_http_date/,
    'src-tauri/src/als.rs must parse RFC 9110 HTTP-date Retry-After headers',
  );

  // All 3 reqwest::Client::builder() sites must disable redirects
  const builderCount = (alsRs.match(/reqwest::Client::builder\(\)/g) || []).length;
  const noRedirectCount = (alsRs.match(/\.redirect\(reqwest::redirect::Policy::none\(\)\)/g) || []).length;
  assert.equal(
    noRedirectCount,
    builderCount,
    `All ${builderCount} reqwest::Client::builder() sites in als.rs must disable redirects (found ${noRedirectCount})`,
  );
});

test('R6-4c: src/components/AlsApiKeyGuide.tsx must redact personal API key if catch(err) formats an error message', () => {
  const guideTsx = readFileSync(path.join(REPO_ROOT, 'src', 'components', 'AlsApiKeyGuide.tsx'), 'utf8');
  assert.equal(
    /setTestState\(\{\s*status:\s*'error',\s*detail:\s*String\(err\)\s*\}\)/.test(guideTsx),
    false,
    'AlsApiKeyGuide.tsx must not render raw String(err) without redacting the user API key',
  );
});
