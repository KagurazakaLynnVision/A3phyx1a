import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  ALLOWED_UPSTREAM_HOSTS,
  AlsRateLimitCoordinator,
  COORDINATOR_SINGLETON_NAME,
  DEFAULT_UPSTREAM_HOST,
  GLOBAL_MAX_UPSTREAM_PER_WINDOW,
  GLOBAL_WINDOW_MS,
  IpRateLimiter,
  UPSTREAM_ORIGIN,
  buildCanonicalCacheKey,
  computeMapRotationTtl,
  createAlsProxyHandler,
  resolveUpstreamOrigin,
} from '../worker/als-proxy.js';

const FAKE_KEY = 'FAKE_ALS_KEY_OFFLINE_TEST_ONLY_987654321';
const ALLOWED_ORIGIN = 'http://localhost:5173';
const DISALLOWED_ORIGIN = 'null';
const LEGACY_HOST = 'api.mozambiquehe.re';

function createFakeClock(startMs = 1_735_560_000_000) {
  let currentMs = startMs;
  return {
    now: () => currentMs,
    advance: (deltaMs) => {
      currentMs += deltaMs;
      return currentMs;
    },
    set: (nextMs) => {
      currentMs = nextMs;
      return currentMs;
    },
  };
}

class MockDurableStorage {
  constructor() {
    this.map = new Map();
  }

  async get(key) {
    const value = this.map.get(key);
    return value === undefined ? undefined : structuredClone(value);
  }

  async put(key, value) {
    this.map.set(key, structuredClone(value));
  }

  dumpStrings() {
    return JSON.stringify(Array.from(this.map.entries()));
  }
}

class MockEdgeCache {
  constructor(clock) {
    this.clock = clock;
    this.entries = new Map();
    this.keysSeen = [];
  }

  async match(request) {
    const key = typeof request === 'string' ? request : request.url;
    this.keysSeen.push(key);
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.clock.now() >= entry.expiresAtMs) {
      this.entries.delete(key);
      return undefined;
    }
    return new Response(entry.body, {
      status: entry.status,
      headers: new Headers(entry.headers),
    });
  }

  async put(request, response) {
    const key = typeof request === 'string' ? request : request.url;
    this.keysSeen.push(key);
    const cc = response.headers.get('Cache-Control') || '';
    const match = /max-age=(\d+)/i.exec(cc);
    const maxAgeSec = match ? Number(match[1]) : 0;
    if (maxAgeSec <= 0) return;
    const body = await response.clone().text();
    this.entries.set(key, {
      body,
      status: response.status,
      headers: Array.from(response.headers.entries()),
      expiresAtMs: this.clock.now() + maxAgeSec * 1000,
    });
  }
}

function validMapPayload(overrides = {}) {
  return {
    battle_royale: {
      current: { map: "World's Edge", remainingSecs: 1800, ...(overrides.br || {}) },
      next: { map: 'Storm Point' },
    },
    ranked: {
      current: { map: 'E-District', remainingSecs: 3600, ...(overrides.ranked || {}) },
      next: { map: "World's Edge" },
    },
    ltm: {
      current: { map: 'Skull Town', remainingSecs: 420, ...(overrides.ltm || {}) },
      next: { map: 'Habitat 4' },
    },
  };
}

function validServersPayload() {
  return {
    EA_accounts: { Tokyo: { Status: 'UP', ResponseTime: 42 } },
    ApexOauth_Steam: { Tokyo: { Status: 'UP', ResponseTime: 38 } },
    ApexOauth_Crossplay: { Tokyo: { Status: 'UP', ResponseTime: 51 } },
  };
}

function validNewsPayload() {
  return [
    {
      title: 'Apex Patch Notes',
      link: `${UPSTREAM_ORIGIN}/news`,
      short_desc: 'Offline test fixture',
    },
  ];
}

function createHarness(options = {}) {
  const clock = options.clock || createFakeClock();
  const storage = options.storage || new MockDurableStorage();
  const logs = [];
  const upstreamCalls = [];
  const coordinatorIdsRequested = [];

  const mockFetch = async (url, init = {}) => {
    const urlStr = String(url);
    const hdrs = new Headers(init.headers || {});
    // Hard invariant across EVERY test: outbound URL must NEVER carry the API key or ?auth=
    assert.equal(urlStr.includes(FAKE_KEY), false, 'Outbound URL leaked fake key');
    assert.equal(new URL(urlStr).searchParams.has('auth'), false, 'Outbound URL must never carry auth query param');

    upstreamCalls.push({
      ts: clock.now(),
      url: urlStr,
      method: init.method || 'GET',
      redirect: init.redirect,
      headers: hdrs,
    });
    if (typeof options.onUpstream === 'function') {
      return options.onUpstream(urlStr, init, upstreamCalls.length);
    }
    const u = new URL(urlStr);
    if (u.pathname === '/maprotation') {
      return new Response(JSON.stringify(validMapPayload()), { status: 200 });
    }
    if (u.pathname === '/servers') {
      return new Response(JSON.stringify(validServersPayload()), { status: 200 });
    }
    if (u.pathname === '/news') {
      return new Response(JSON.stringify(validNewsPayload()), { status: 200 });
    }
    return new Response(JSON.stringify({ Error: 'Unexpected path' }), { status: 404 });
  };

  let coordinatorInstance = null;
  const doState = {
    storage,
    blockConcurrencyWhile: async (fn) => fn(),
  };

  const makeCoordinatorEnv = () => ({
    ALS_API_KEY: options.apiKey !== undefined ? options.apiKey : FAKE_KEY,
    ALS_AUTH_MODE: options.authMode,
    ALS_UPSTREAM_HOST: options.upstreamHost,
    ALS_ENABLE_NEWS: options.enableNews,
    __alsDeps: {
      now: clock.now,
      fetchImpl: mockFetch,
      logger: (entry) => logs.push(entry),
      ...(options.coordinatorDeps || {}),
    },
  });

  const getCoordinator = () => {
    if (!coordinatorInstance) {
      coordinatorInstance = new AlsRateLimitCoordinator(doState, makeCoordinatorEnv());
    }
    return coordinatorInstance;
  };

  const restartCoordinator = () => {
    // Wipes in-memory coordinator state while keeping persistent DO storage intact.
    coordinatorInstance = new AlsRateLimitCoordinator(doState, makeCoordinatorEnv());
    return coordinatorInstance;
  };

  const coordinatorNamespace = {
    idFromName(name) {
      coordinatorIdsRequested.push(name);
      return `do-id:${name}`;
    },
    get(id) {
      assert.equal(id, `do-id:${COORDINATOR_SINGLETON_NAME}`);
      return {
        fetch: (input, init) => {
          const req = input instanceof Request ? input : new Request(input, init);
          return getCoordinator().fetch(req);
        },
      };
    },
  };

  const createRegion = (regionName) => {
    const cache = new MockEdgeCache(clock);
    const ipLimiter = new IpRateLimiter();
    const handler = createAlsProxyHandler({
      now: clock.now,
      cache,
      logger: (entry) => logs.push({ ...entry, _regionTestTag: regionName }),
      ipLimiter,
    });
    const env = {
      ALS_API_KEY: options.apiKey !== undefined ? options.apiKey : FAKE_KEY,
      ALLOWED_ORIGINS: options.allowedOrigins ?? ALLOWED_ORIGIN,
      IP_RATE_LIMIT_MAX: options.ipLimitMax ?? '30',
      IP_RATE_LIMIT_WINDOW_MS: options.ipWindowMs ?? '60000',
      ALS_AUTH_MODE: options.authMode,
      ALS_UPSTREAM_HOST: options.upstreamHost,
      ALS_ENABLE_NEWS: options.enableNews,
      ALS_COORDINATOR: options.coordinatorNs !== undefined ? options.coordinatorNs : coordinatorNamespace,
    };
    const request = async (pathAndQuery, init = {}) => {
      const req = new Request(`${ALLOWED_ORIGIN}${pathAndQuery}`, init);
      const pending = [];
      const ctx = { waitUntil: (p) => pending.push(p) };
      const resp = await handler.fetch(req, env, ctx);
      await Promise.all(pending);
      return resp;
    };
    return { regionName, cache, handler, env, request };
  };

  return {
    clock,
    storage,
    logs,
    upstreamCalls,
    coordinatorIdsRequested,
    getCoordinator,
    restartCoordinator,
    createRegion,
  };
}

function assertNoSecretLeakage(harness, responsesTextList = []) {
  const encodedKey = encodeURIComponent(FAKE_KEY);
  for (const text of responsesTextList) {
    assert.equal(text.includes(FAKE_KEY), false, 'Response body leaked raw fake key');
    assert.equal(text.includes(encodedKey), false, 'Response body leaked encoded fake key');
  }
  const logsDump = JSON.stringify(harness.logs);
  assert.equal(logsDump.includes(FAKE_KEY), false, 'Logs leaked raw fake key');
  assert.equal(logsDump.includes(encodedKey), false, 'Logs leaked encoded fake key');
  const storageDump = harness.storage.dumpStrings();
  assert.equal(storageDump.includes(FAKE_KEY), false, 'DO storage leaked raw fake key');
  assert.equal(storageDump.includes(encodedKey), false, 'DO storage leaked encoded fake key');
}

function assertSafeLogSchema(logs) {
  const allowedKeys = new Set(['route', 'status', 'durationMs', 'cacheStatus', 'code', '_regionTestTag']);
  for (const entry of logs) {
    for (const key of Object.keys(entry)) {
      assert.ok(allowedKeys.has(key), `Unexpected log key: ${key}`);
    }
    assert.equal(typeof entry.route, 'string');
    assert.equal(entry.route.includes('?'), false, 'Log route must never include query string');
    assert.equal(entry.route.includes('http'), false, 'Log route must never include full URL');
    assert.equal(typeof entry.status, 'number');
    assert.equal(typeof entry.durationMs, 'number');
    assert.equal(typeof entry.cacheStatus, 'string');
  }
}

// ============================================================================
// Group 1: Global Quota (rolling 1,000 ms <= 5, cross-region, failures, restart)
// ============================================================================

test('Group 1: single global coordinator caps rolling 1,000 ms upstream calls at 5 across regions, failures, retries, second boundaries, and coordinator restarts', async () => {
  let attempt = 0;
  const harness = createHarness({
    onUpstream: async (url) => {
      attempt += 1;
      if (attempt === 1) return new Response('upstream boom', { status: 500 });
      if (attempt === 2) throw new Error(`socket failed for ${FAKE_KEY}`);
      if (attempt === 3) return new Response('', { status: 302, headers: { Location: UPSTREAM_ORIGIN } });
      if (attempt === 4) return new Response('not-json', { status: 200 });
      if (attempt === 5) {
        const u = new URL(url);
        if (u.pathname === '/news') return new Response(JSON.stringify(validNewsPayload()), { status: 200 });
        return new Response(JSON.stringify(validServersPayload()), { status: 200 });
      }
      return new Response(JSON.stringify(validMapPayload()), { status: 200 });
    },
  });

  const tokyo = harness.createRegion('tokyo');
  const frankfurt = harness.createRegion('frankfurt');
  const usWest = harness.createRegion('us-west');
  const newsJob = harness.createRegion('news-sync');

  const responseTexts = [];

  // t = 0ms: call #1 (500 error) from Tokyo -> counts toward quota
  let r = await tokyo.request('/maprotation', { headers: { 'CF-Connecting-IP': '10.0.0.1' } });
  assert.equal(r.status, 502);
  responseTexts.push(await r.text());

  // t = 150ms: call #2 (network throw) from Frankfurt -> counts toward quota
  harness.clock.advance(150);
  r = await frankfurt.request('/maprotation', { headers: { 'CF-Connecting-IP': '10.0.0.2' } });
  assert.equal(r.status, 502);
  responseTexts.push(await r.text());

  // t = 350ms: call #3 (302 redirect) from US-West -> counts toward quota
  harness.clock.advance(200);
  r = await usWest.request('/servers', { headers: { 'CF-Connecting-IP': '10.0.0.3' } });
  assert.equal(r.status, 502);
  responseTexts.push(await r.text());

  // t = 650ms: call #4 (malformed JSON) retry from Tokyo -> counts toward quota
  harness.clock.advance(300);
  r = await tokyo.request('/servers', { headers: { 'CF-Connecting-IP': '10.0.0.1' } });
  assert.equal(r.status, 502);
  responseTexts.push(await r.text());

  // t = 900ms: call #5 (news sync job succeeds) -> 5th slot in [0, 900]
  harness.clock.advance(250);
  r = await newsJob.request('/news', { headers: { 'CF-Connecting-IP': '10.0.0.4' } });
  assert.equal(r.status, 200);
  responseTexts.push(await r.text());

  assert.equal(harness.upstreamCalls.length, GLOBAL_MAX_UPSTREAM_PER_WINDOW);
  assert.ok(harness.coordinatorIdsRequested.every((id) => id === COORDINATOR_SINGLETON_NAME));

  // t = 950ms: 6th upstream attempt MUST be rejected with 429 + Retry-After, zero upstream call
  harness.clock.advance(50);
  r = await frankfurt.request('/maprotation', { headers: { 'CF-Connecting-IP': '10.0.0.2' } });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('Cache-Control'), 'no-store');
  assert.ok(Number(r.headers.get('Retry-After')) >= 1);
  responseTexts.push(await r.text());
  assert.equal(harness.upstreamCalls.length, 5);

  // Simulate coordinator restart at t = 990ms (wipes in-memory state, keeps DO storage)
  harness.clock.advance(40);
  harness.restartCoordinator();

  // Still inside [0, 990] rolling 1,000 ms window -> MUST STILL be rate-limited!
  r = await usWest.request('/maprotation', { headers: { 'CF-Connecting-IP': '10.0.0.3' } });
  assert.equal(r.status, 429);
  responseTexts.push(await r.text());
  assert.equal(harness.upstreamCalls.length, 5);

  // Advance to t = 1000ms: call #1 (at t=0) ages out, allowing exactly 1 new call (#6 at t=1000)
  harness.clock.advance(10);
  r = await tokyo.request('/maprotation', { headers: { 'CF-Connecting-IP': '10.0.0.1' } });
  assert.equal(r.status, 200);
  responseTexts.push(await r.text());
  assert.equal(harness.upstreamCalls.length, 6);

  // At t = 1100ms, calls at [150, 350, 650, 900, 1000] are all within 1,000 ms -> 5 calls active -> blocked!
  harness.clock.advance(100);
  r = await frankfurt.request('/servers', { headers: { 'CF-Connecting-IP': '10.0.0.2' } });
  assert.equal(r.status, 429);
  responseTexts.push(await r.text());
  assert.equal(harness.upstreamCalls.length, 6);

  // Verify invariant: in ANY 1,000 ms rolling window, upstream calls <= 5.
  const callTimes = harness.upstreamCalls.map((c) => c.ts);
  for (let i = 0; i < callTimes.length; i += 1) {
    const windowStart = callTimes[i];
    const countInWindow = callTimes.filter((t) => t >= windowStart && t < windowStart + GLOBAL_WINDOW_MS).length;
    assert.ok(countInWindow <= GLOBAL_MAX_UPSTREAM_PER_WINDOW, `Exceeded 5 calls in 1000ms window starting at ${windowStart}`);
  }

  assertNoSecretLeakage(harness, responseTexts);
  assertSafeLogSchema(harness.logs);
});

test('Group 1b: unavailable or failing Durable Object coordinator fails closed with sanitized 503 and zero upstream calls', async () => {
  const missingHarness = createHarness({ coordinatorNs: null });
  const regionMissing = missingHarness.createRegion('tokyo');
  const r1 = await regionMissing.request('/maprotation');
  assert.equal(r1.status, 503);
  const body1 = await r1.json();
  assert.equal(body1.code, 'COORDINATOR_UNAVAILABLE');
  assert.equal(body1.cacheState, 'unavailable');
  assert.equal(missingHarness.upstreamCalls.length, 0);

  const throwingHarness = createHarness({
    coordinatorNs: {
      idFromName: () => 'id',
      get: () => ({
        fetch: async () => {
          throw new Error(`DO crashed with ${FAKE_KEY}`);
        },
      }),
    },
  });
  const regionThrow = throwingHarness.createRegion('frankfurt');
  const r2 = await regionThrow.request('/servers');
  assert.equal(r2.status, 503);
  const text2 = await r2.text();
  assert.equal(JSON.parse(text2).code, 'COORDINATOR_UNAVAILABLE');
  assert.equal(throwingHarness.upstreamCalls.length, 0);
  assertNoSecretLeakage(throwingHarness, [text2]);
});

test('Group 1c: concurrent multi-endpoint misses serialize quota reservation and never exceed 5 calls/1000ms', async () => {
  const harness = createHarness({
    onUpstream: async (url) => {
      const u = new URL(url);
      if (u.pathname === '/maprotation') return new Response(JSON.stringify(validMapPayload()), { status: 200 });
      if (u.pathname === '/servers') return new Response(JSON.stringify(validServersPayload()), { status: 200 });
      return new Response(JSON.stringify(validNewsPayload()), { status: 200 });
    },
  });
  const t0 = harness.clock.now();
  await harness.storage.put('upstream_timestamps', [t0 - 400, t0 - 300, t0 - 200, t0 - 100]);

  const tokyo = harness.createRegion('tokyo');
  const frankfurt = harness.createRegion('frankfurt');
  const usWest = harness.createRegion('us-west');

  const results = await Promise.all([
    tokyo.request('/maprotation'),
    frankfurt.request('/servers'),
    usWest.request('/news'),
  ]);

  const statuses = results.map((r) => r.status).sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 429, 429]);
  assert.equal(harness.upstreamCalls.length, 1, 'Only 1 remaining slot in rolling 1000ms window may hit upstream');
});

// ============================================================================
// Group 2: Caching, 100-Request Coalescing, 60/600s TTL, Map Rotation TTL
// ============================================================================

test('Group 2a: 100 concurrent cold requests across 4 regions coalesce into exactly 1 upstream fetch', async () => {
  let releaseUpstream;
  const upstreamGate = new Promise((resolve) => {
    releaseUpstream = resolve;
  });

  const harness = createHarness({
    ipLimitMax: '200',
    onUpstream: async () => {
      await upstreamGate;
      return new Response(JSON.stringify(validMapPayload()), { status: 200 });
    },
  });

  const regions = [
    harness.createRegion('tokyo'),
    harness.createRegion('singapore'),
    harness.createRegion('frankfurt'),
    harness.createRegion('us-west'),
  ];

  const promises = [];
  for (let i = 0; i < 100; i += 1) {
    const region = regions[i % regions.length];
    promises.push(
      region.request('/maprotation', {
        headers: { 'CF-Connecting-IP': `10.1.0.${i + 1}` },
      }),
    );
  }

  await new Promise((r) => setTimeout(r, 10));
  releaseUpstream();

  const responses = await Promise.all(promises);
  assert.equal(harness.upstreamCalls.length, 1, '100 concurrent cold requests must trigger only 1 upstream call');

  let missCount = 0;
  let coalescedCount = 0;
  for (const resp of responses) {
    assert.equal(resp.status, 200);
    assert.equal(resp.headers.get('X-ALS-Cache-State'), 'fresh');
    const cacheHeader = resp.headers.get('X-ALS-Cache');
    if (cacheHeader === 'MISS') missCount += 1;
    if (cacheHeader === 'COALESCED') coalescedCount += 1;
    const data = await resp.json();
    assert.equal(data.battle_royale.current.map, "World's Edge");
  }
  assert.equal(missCount, 1);
  assert.equal(coalescedCount, 99);
});

test('Group 2b: 60s (/servers) and 600s (/news) cache TTLs expire accurately and failed responses are never cached', async () => {
  let failServers = true;
  const harness = createHarness({
    onUpstream: async (url) => {
      const u = new URL(url);
      if (u.pathname === '/servers') {
        if (failServers) {
          return new Response(JSON.stringify({ Error: 'Temporary outage' }), { status: 200 });
        }
        return new Response(JSON.stringify(validServersPayload()), { status: 200 });
      }
      return new Response(JSON.stringify(validNewsPayload()), { status: 200 });
    },
  });

  const tokyo = harness.createRegion('tokyo');
  const eu = harness.createRegion('frankfurt');

  // ALS { Error: ... } payload must return 502 and NEVER be cached
  let r = await tokyo.request('/servers');
  assert.equal(r.status, 502);
  assert.equal(r.headers.get('Cache-Control'), 'no-store');
  assert.equal(harness.upstreamCalls.length, 1);

  // Subsequent request immediately retries upstream because failed response was not cached
  failServers = false;
  r = await tokyo.request('/servers');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Cache-Control'), 'public, max-age=60');
  assert.equal(harness.upstreamCalls.length, 2);

  // Edge cache hit at +59s in Tokyo, coordinator cache hit at +59s in EU -> still 2 upstream calls
  harness.clock.advance(59_000);
  r = await tokyo.request('/servers');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('X-ALS-Cache'), 'HIT-EDGE');
  r = await eu.request('/servers');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('X-ALS-Cache'), 'HIT-COORDINATOR');
  assert.equal(harness.upstreamCalls.length, 2);

  // At +60s, /servers expires and re-fetches once
  harness.clock.advance(1_000);
  r = await tokyo.request('/servers');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('X-ALS-Cache'), 'MISS');
  assert.equal(harness.upstreamCalls.length, 3);

  // /news caches for 600s
  r = await tokyo.request('/news');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Cache-Control'), 'public, max-age=600');
  assert.equal(r.headers.get('X-ALS-Endpoint-Status'), 'unverified');
  assert.equal(harness.upstreamCalls.length, 4);

  harness.clock.advance(599_000);
  r = await tokyo.request('/news');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('X-ALS-Cache'), 'HIT-EDGE');
  assert.equal(harness.upstreamCalls.length, 4);

  harness.clock.advance(1_000);
  r = await tokyo.request('/news');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('X-ALS-Cache'), 'MISS');
  assert.equal(harness.upstreamCalls.length, 5);
});

test('Group 2c: /maprotation TTL is capped by nearest map rotation remainingSecs (including 0s boundary) and exposes X-ALS-Fetched-At', async () => {
  assert.equal(computeMapRotationTtl(validMapPayload({ br: { remainingSecs: 120 }, ranked: { remainingSecs: 18 }, ltm: { remainingSecs: 45 } })), 18);
  assert.equal(computeMapRotationTtl(validMapPayload({ br: { remainingSecs: 3167 }, ranked: { remainingSecs: 3167 }, ltm: { remainingSecs: 467 } })), 60);
  assert.equal(computeMapRotationTtl(validMapPayload({ br: { remainingSecs: 0 }, ranked: { remainingSecs: 3167 }, ltm: { remainingSecs: 467 } })), 1);

  const harness = createHarness({
    onUpstream: async () => new Response(
      JSON.stringify(validMapPayload({ br: { remainingSecs: 120 }, ranked: { remainingSecs: 18 }, ltm: { remainingSecs: 45 } })),
      { status: 200 },
    ),
  });

  const tokyo = harness.createRegion('tokyo');
  let r = await tokyo.request('/maprotation');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Cache-Control'), 'public, max-age=18');
  assert.equal(r.headers.get('X-ALS-TTL'), '18');
  assert.ok(r.headers.get('X-ALS-Fetched-At'));
  assert.equal(harness.upstreamCalls.length, 1);

  harness.clock.advance(17_000);
  r = await tokyo.request('/maprotation');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('X-ALS-Cache'), 'HIT-EDGE');
  assert.equal(harness.upstreamCalls.length, 1);

  harness.clock.advance(1_000);
  r = await tokyo.request('/maprotation');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('X-ALS-Cache'), 'MISS');
  assert.equal(harness.upstreamCalls.length, 2);
});

// ============================================================================
// Group 3: Security, Leak Prevention, Whitelists, IP Limit, Header Isolation
// ============================================================================

test('Group 3a: rejects missing secret, illegal methods, /bridge, /leaderboard, /games, unknown paths, query params, and disallowed origins with zero upstream calls', async () => {
  const noKeyHarness = createHarness({ apiKey: '' });
  const rNoKey = await noKeyHarness.createRegion('tokyo').request('/maprotation');
  assert.equal(rNoKey.status, 503);
  const noKeyBody = await rNoKey.text();
  assert.equal(JSON.parse(noKeyBody).code, 'UPSTREAM_NOT_CONFIGURED');
  assert.equal(noKeyBody.includes('ALS_API_KEY'), false, '503 must not expose secret env var name');
  assert.equal(noKeyHarness.upstreamCalls.length, 0);

  const harness = createHarness();
  const region = harness.createRegion('tokyo');

  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD']) {
    const r = await region.request('/maprotation', { method });
    assert.equal(r.status, 405, `Method ${method} must be rejected`);
    assert.equal(r.headers.get('Allow'), 'GET, OPTIONS');
  }

  const rOptOk = await region.request('/maprotation', {
    method: 'OPTIONS',
    headers: { Origin: ALLOWED_ORIGIN },
  });
  assert.equal(rOptOk.status, 204);
  assert.equal(rOptOk.headers.get('Access-Control-Allow-Origin'), ALLOWED_ORIGIN);
  assert.equal(rOptOk.headers.get('Vary'), 'Origin');

  const rOptBad = await region.request('/maprotation', {
    method: 'OPTIONS',
    headers: { Origin: DISALLOWED_ORIGIN },
  });
  assert.equal(rOptBad.status, 403);
  const rGetBad = await region.request('/maprotation', {
    method: 'GET',
    headers: { Origin: DISALLOWED_ORIGIN },
  });
  assert.equal(rGetBad.status, 403);

  // Explicitly closed endpoints: /bridge, /leaderboard, /games, legacy routes, unknown paths
  for (const badPath of [
    '/bridge',
    '/leaderboard',
    '/games',
    '/games?uid=123',
    '/predator',
    '/update/latest.json',
    '/presets/noname.json',
    '/live/bilibili',
    '/admin',
  ]) {
    const r = await region.request(badPath);
    assert.equal(r.status, 404, `Path ${badPath} must return 404`);
  }

  for (const badQuery of ['/maprotation?version=2', '/maprotation?bust=1', `/servers?auth=${FAKE_KEY}`, '/news?']) {
    const r = await region.request(badQuery);
    assert.equal(r.status, 400, `Query URL ${badQuery} must return 400`);
  }

  assert.equal(harness.upstreamCalls.length, 0, 'All invalid requests must result in zero upstream calls');
  assertSafeLogSchema(harness.logs);
});

test('Group 3c: only allowed browser origins can read ALS cache and retry metadata', async () => {
  const harness = createHarness();
  const region = harness.createRegion('tokyo');
  const required = ['retry-after', 'x-als-age', 'x-als-cache-state', 'x-als-fetched-at', 'x-als-last-fetched-at'].sort();
  for (const method of ['OPTIONS', 'GET', 'GET']) {
    const r = await region.request('/maprotation', { method, headers: { Origin: ALLOWED_ORIGIN } });
    assert.equal(r.status, method === 'OPTIONS' ? 204 : 200);
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), ALLOWED_ORIGIN);
    const exposed = (r.headers.get('Access-Control-Expose-Headers') ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean).sort();
    assert.deepEqual(exposed, required, 'exactly the four metadata headers, no wildcard or secrets');
  }
  const deny = await region.request('/maprotation', { headers: { Origin: DISALLOWED_ORIGIN } });
  assert.equal(deny.status, 403);
  assert.equal(deny.headers.get('Access-Control-Expose-Headers'), null);
  assert.equal(deny.headers.get('Access-Control-Allow-Origin'), null);
  const desktop = await region.request('/maprotation');
  assert.equal(desktop.headers.get('Access-Control-Expose-Headers'), null);
  const limitedHarness = createHarness({ onUpstream: async () => new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '7' } }) });
  const limited = await limitedHarness.createRegion('tokyo').request('/servers', { headers: { Origin: ALLOWED_ORIGIN } });
  assert.equal(limited.status, 503);
  assert.equal(limited.headers.get('Retry-After'), '7');
  assert.equal(limited.headers.get('X-ALS-Cache-State'), 'unavailable');
  assert.deepEqual(limited.headers.get('Access-Control-Expose-Headers').split(',').map(x => x.trim().toLowerCase()).sort(), required);
});

test('Group 3b: per-IP entry rate limit (default 30/min), desktop no-Origin support, and zero user-header forwarding', async () => {
  const harness = createHarness();
  const region = harness.createRegion('tokyo');

  const first = await region.request('/servers', {
    headers: {
      'CF-Connecting-IP': '198.51.100.10',
      Cookie: 'session=secret-cookie',
      Authorization: 'Bearer client-token',
      'X-Client-Secret': 'do-not-forward',
    },
  });
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('Access-Control-Allow-Origin'), null, 'No-Origin desktop request should not get ACAO');
  assert.equal(harness.upstreamCalls.length, 1);

  const outbound = harness.upstreamCalls[0];
  assert.equal(outbound.redirect, 'manual');
  assert.equal(outbound.headers.get('cookie'), null);
  assert.equal(outbound.headers.get('x-client-secret'), null);
  // Server MUST overwrite Authorization with ALS_API_KEY (never forward client token).
  assert.equal(outbound.headers.get('authorization'), FAKE_KEY);

  for (let i = 0; i < 29; i += 1) {
    const r = await region.request('/servers', {
      headers: { 'CF-Connecting-IP': '198.51.100.10' },
    });
    assert.equal(r.status, 200);
  }

  const limited = await region.request('/servers', {
    headers: { 'CF-Connecting-IP': '198.51.100.10' },
  });
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).code, 'IP_RATE_LIMITED');
  assert.ok(Number(limited.headers.get('Retry-After')) >= 1);

  const otherIp = await region.request('/servers', {
    headers: { 'CF-Connecting-IP': '198.51.100.11' },
  });
  assert.equal(otherIp.status, 200);
  assert.equal(harness.upstreamCalls.length, 1, 'Served from edge cache without additional upstream call');
});

test('Group 3c: upstream fake-key echo (200 or 500) and credentialed news links are rejected with zero leakage', async () => {
  let mode = 'echo-500';
  const harness = createHarness({
    onUpstream: async () => {
      if (mode === 'echo-500') {
        return new Response(`Upstream error with key=${FAKE_KEY}`, { status: 500 });
      }
      if (mode === 'echo-200') {
        const poisoned = validMapPayload();
        poisoned.battle_royale.current.map = `Echo ${FAKE_KEY}`;
        return new Response(JSON.stringify(poisoned), { status: 200 });
      }
      if (mode === 'cred-news-secret') {
        return new Response(
          JSON.stringify([{ title: 'News', link: `${UPSTREAM_ORIGIN}/news?auth=${FAKE_KEY}` }]),
          { status: 200 },
        );
      }
      if (mode === 'cred-news-other') {
        return new Response(
          JSON.stringify([{ title: 'News', link: `${UPSTREAM_ORIGIN}/news?auth=other-credential-token` }]),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify(validServersPayload()), { status: 200 });
    },
  });

  const region = harness.createRegion('tokyo');
  const texts = [];

  mode = 'echo-500';
  let r = await region.request('/maprotation');
  assert.equal(r.status, 502);
  texts.push(await r.text());

  mode = 'echo-200';
  r = await region.request('/maprotation');
  assert.equal(r.status, 502);
  const t200 = await r.text();
  assert.equal(JSON.parse(t200).code, 'UPSTREAM_PAYLOAD_REJECTED');
  texts.push(t200);

  mode = 'cred-news-secret';
  r = await region.request('/news');
  assert.equal(r.status, 502);
  const tNewsSecret = await r.text();
  assert.equal(JSON.parse(tNewsSecret).code, 'UPSTREAM_PAYLOAD_REJECTED');
  texts.push(tNewsSecret);

  mode = 'cred-news-other';
  r = await region.request('/news');
  assert.equal(r.status, 502);
  const tNewsOther = await r.text();
  assert.equal(JSON.parse(tNewsOther).code, 'UPSTREAM_INVALID_PAYLOAD');
  texts.push(tNewsOther);

  const canonicalKey = buildCanonicalCacheKey('/maprotation').url;
  assert.equal(canonicalKey.includes('?'), false);
  assert.equal(canonicalKey.includes(FAKE_KEY), false);
  assert.ok(region.cache.keysSeen.every((k) => !k.includes(FAKE_KEY) && !k.includes('?')));

  assertNoSecretLeakage(harness, texts);
  assertSafeLogSchema(harness.logs);
});

// ============================================================================
// Group 4: Future Deployment Template (worker/wrangler.toml) Static Audit
// ============================================================================

test('Group 4: worker/wrangler.toml is an unenabled header-auth template targeting official host with /news disabled and zero secrets', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const toml = readFileSync(path.join(repoRoot, 'worker', 'wrangler.toml'), 'utf8');

  assert.match(toml, /^name\s*=\s*"xiaoshuiguai-als-proxy"/m);
  assert.match(toml, /^main\s*=\s*"als-proxy\.js"/m);
  assert.match(toml, /^workers_dev\s*=\s*false/m);
  assert.match(toml, /^ALS_UPSTREAM_HOST\s*=\s*"api\.apexlegendsstatus\.com"/m);
  assert.match(toml, /^ALS_AUTH_MODE\s*=\s*"header"/m);
  assert.match(toml, /^ALS_ENABLE_NEWS\s*=\s*"false"/m);
  assert.match(toml, /name\s*=\s*"ALS_COORDINATOR"/);
  assert.match(toml, /class_name\s*=\s*"AlsRateLimitCoordinator"/);
  assert.equal(/^routes\s*=/m.test(toml), false, 'routes must remain commented out in unenabled template');
  assert.equal(/^ALS_API_KEY\s*=/m.test(toml), false, 'ALS_API_KEY must never be placed in wrangler.toml');
});

// ============================================================================
// Group 5: Header-Only Auth Enforcement & Official / Legacy Host Compatibility
// ============================================================================

test('Group 5: enforces Authorization header auth (forbids query auth) and supports official + legacy host allowlist only', async () => {
  assert.deepEqual(ALLOWED_UPSTREAM_HOSTS, [DEFAULT_UPSTREAM_HOST, LEGACY_HOST]);
  assert.equal(DEFAULT_UPSTREAM_HOST, 'api.apexlegendsstatus.com');
  assert.equal(resolveUpstreamOrigin(undefined), UPSTREAM_ORIGIN);
  assert.equal(resolveUpstreamOrigin(LEGACY_HOST), `https://${LEGACY_HOST}`);
  assert.equal(resolveUpstreamOrigin('evil.example.invalid'), null);

  // 1. Default official host uses Authorization header and zero auth query param
  const officialHarness = createHarness();
  const r1 = await officialHarness.createRegion('tokyo').request('/maprotation');
  assert.equal(r1.status, 200);
  assert.equal(officialHarness.upstreamCalls.length, 1);
  assert.equal(officialHarness.upstreamCalls[0].url, `${UPSTREAM_ORIGIN}/maprotation?version=2`);
  assert.equal(officialHarness.upstreamCalls[0].headers.get('authorization'), FAKE_KEY);

  // 2. Legacy mozambiquehe.re host compatibility also uses Authorization header and zero auth query param
  const legacyHarness = createHarness({ upstreamHost: LEGACY_HOST });
  const r2 = await legacyHarness.createRegion('tokyo').request('/servers');
  assert.equal(r2.status, 200);
  assert.equal(legacyHarness.upstreamCalls.length, 1);
  assert.equal(legacyHarness.upstreamCalls[0].url, `https://${LEGACY_HOST}/servers`);
  assert.equal(legacyHarness.upstreamCalls[0].headers.get('authorization'), FAKE_KEY);

  // 3. Disallowed host fails closed with 503 and zero upstream calls
  const badHostHarness = createHarness({ upstreamHost: 'untrusted.example.invalid' });
  const r3 = await badHostHarness.createRegion('tokyo').request('/servers');
  assert.equal(r3.status, 503);
  assert.equal((await r3.json()).code, 'UPSTREAM_HOST_INVALID');
  assert.equal(badHostHarness.upstreamCalls.length, 0);

  // 4. Attempting to re-enable query auth mode fails closed with 503 and zero upstream calls
  const queryAuthHarness = createHarness({ authMode: 'query' });
  const r4 = await queryAuthHarness.createRegion('tokyo').request('/maprotation');
  assert.equal(r4.status, 503);
  assert.equal((await r4.json()).code, 'AUTH_MODE_NOT_ALLOWED');
  assert.equal(queryAuthHarness.upstreamCalls.length, 0);
});

// ============================================================================
// Group 6: Mock Upstream 429 — Zero Auto-Retry Spike & Clear Stale/Unavailable
// ============================================================================

test('Group 6a: mock upstream 429 on cold cache triggers zero auto-retry spike and clearly marks cache unavailable', async () => {
  let releaseUpstream;
  const gate = new Promise((resolve) => {
    releaseUpstream = resolve;
  });

  const harness = createHarness({
    onUpstream: async () => {
      await gate;
      return new Response(`Rate limit hit for ${FAKE_KEY}`, {
        status: 429,
        headers: { 'Retry-After': '7' },
      });
    },
  });

  const tokyo = harness.createRegion('tokyo');
  const frankfurt = harness.createRegion('frankfurt');

  // 10 concurrent cold requests during upstream 429
  const promises = [];
  for (let i = 0; i < 10; i += 1) {
    const region = i % 2 === 0 ? tokyo : frankfurt;
    promises.push(
      region.request('/servers', { headers: { 'CF-Connecting-IP': `10.2.0.${i + 1}` } }),
    );
  }
  await new Promise((r) => setTimeout(r, 10));
  releaseUpstream();

  const responses = await Promise.all(promises);
  // Zero auto-retry spike: exactly 1 upstream request total across all 10 callers!
  assert.equal(harness.upstreamCalls.length, 1, 'Upstream 429 must never trigger automatic retries');

  const texts = [];
  for (const resp of responses) {
    assert.equal(resp.status, 503);
    assert.equal(resp.headers.get('Cache-Control'), 'no-store');
    assert.equal(resp.headers.get('Retry-After'), '7');
    assert.equal(resp.headers.get('X-ALS-Cache'), 'UNAVAILABLE-UPSTREAM-429');
    assert.equal(resp.headers.get('X-ALS-Cache-State'), 'unavailable');
    const txt = await resp.text();
    texts.push(txt);
    const body = JSON.parse(txt);
    assert.equal(body.code, 'UPSTREAM_RATE_LIMITED');
    assert.equal(body.cacheState, 'unavailable');
    assert.equal(body.retryAfter, 7);
  }

  // Quota slot was consumed by the 429 attempt.
  const storedTimestamps = await harness.storage.get('upstream_timestamps');
  assert.equal(storedTimestamps.length, 1);

  assertNoSecretLeakage(harness, texts);
  assertSafeLogSchema(harness.logs);
});

test('Group 6b: mock upstream 429 after cache expiration triggers zero retry spike and explicitly marks cache expired (not fresh)', async () => {
  let upstream429 = false;
  const harness = createHarness({
    onUpstream: async () => {
      if (upstream429) {
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': '12' },
        });
      }
      return new Response(JSON.stringify(validServersPayload()), { status: 200 });
    },
  });

  const tokyo = harness.createRegion('tokyo');

  // Prime cache at t = 0
  const initial = await tokyo.request('/servers');
  assert.equal(initial.status, 200);
  const initialFetchedAt = initial.headers.get('X-ALS-Fetched-At');
  assert.ok(initialFetchedAt);
  assert.equal(harness.upstreamCalls.length, 1);

  // Advance past 60s TTL -> cache is now expired; upstream returns 429
  harness.clock.advance(61_000);
  upstream429 = true;

  const expiredResp = await tokyo.request('/servers');
  assert.equal(harness.upstreamCalls.length, 2, 'Exactly one refresh attempt with zero automatic retries');
  assert.equal(expiredResp.status, 503);
  assert.equal(expiredResp.headers.get('Cache-Control'), 'no-store');
  assert.equal(expiredResp.headers.get('Retry-After'), '12');
  assert.equal(expiredResp.headers.get('X-ALS-Cache'), 'EXPIRED-UPSTREAM-429');
  assert.equal(expiredResp.headers.get('X-ALS-Cache-State'), 'expired');
  assert.equal(expiredResp.headers.get('X-ALS-Last-Fetched-At'), initialFetchedAt);

  const body = await expiredResp.json();
  assert.equal(body.code, 'UPSTREAM_RATE_LIMITED');
  assert.equal(body.cacheState, 'expired');
  assert.equal(body.lastFetchedAt, initialFetchedAt);
  assert.equal(body.retryAfter, 12);
});

// ============================================================================
// Group 7: /news Unverified Status & Disable Gate
// ============================================================================

test('Group 7: /news is explicitly marked unverified and can be disabled with zero upstream calls', async () => {
  const disabledHarness = createHarness({ enableNews: 'false' });
  const rDisabled = await disabledHarness.createRegion('tokyo').request('/news');
  assert.equal(rDisabled.status, 503);
  assert.equal(rDisabled.headers.get('X-ALS-Endpoint-Status'), 'unverified-disabled');
  assert.equal((await rDisabled.json()).code, 'ENDPOINT_UNVERIFIED_DISABLED');
  assert.equal(disabledHarness.upstreamCalls.length, 0);

  const enabledHarness = createHarness({ enableNews: 'true' });
  const rEnabled = await enabledHarness.createRegion('tokyo').request('/news');
  assert.equal(rEnabled.status, 200);
  assert.equal(rEnabled.headers.get('X-ALS-Endpoint-Status'), 'unverified');
  assert.equal(enabledHarness.upstreamCalls.length, 1);
});

// ============================================================================
// Group 8: P1-2 Upstream 429 Global Cooldown (Persisted, Zero Quota Burn)
// ============================================================================

test('Group 8a: upstream 429 Retry-After=60 limits 10 requests over 20s to 1 upstream call, burns zero extra quota, preserves CORS/sanitization, and recovers after expiry', async () => {
  let upstreamCount = 0;
  const harness = createHarness({
    onUpstream: async () => {
      upstreamCount += 1;
      if (upstreamCount === 1) {
        return new Response(`Upstream 429 secret=${FAKE_KEY} private-detail-do-not-leak`, {
          status: 429,
          headers: { 'Retry-After': '60' },
        });
      }
      return new Response(JSON.stringify(validServersPayload()), { status: 200 });
    },
  });

  const tokyo = harness.createRegion('tokyo');
  const frankfurt = harness.createRegion('frankfurt');
  const requiredExpose = ['retry-after', 'x-als-age', 'x-als-cache-state', 'x-als-fetched-at', 'x-als-last-fetched-at'].sort();
  const responseTexts = [];

  // 10 requests over 20 seconds (t = 0s, 2s, ..., 18s)
  for (let i = 0; i < 10; i += 1) {
    if (i > 0) {
      harness.clock.advance(2_000);
    }
    const region = i % 2 === 0 ? tokyo : frankfurt;
    const resp = await region.request('/servers', {
      headers: {
        Origin: ALLOWED_ORIGIN,
        'CF-Connecting-IP': `10.8.0.${i + 1}`,
      },
    });
    assert.equal(resp.status, 503);
    assert.equal(resp.headers.get('Cache-Control'), 'no-store');
    assert.equal(resp.headers.get('Access-Control-Allow-Origin'), ALLOWED_ORIGIN);
    const exposed = (resp.headers.get('Access-Control-Expose-Headers') ?? '')
      .split(',')
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean)
      .sort();
    assert.deepEqual(exposed, requiredExpose);
    assert.equal(resp.headers.get('X-ALS-Cache-State'), 'unavailable');

    const expectedRemaining = 60 - i * 2;
    assert.equal(resp.headers.get('Retry-After'), String(expectedRemaining));

    const text = await resp.text();
    assert.equal(text.includes('private-detail-do-not-leak'), false, 'Must not leak upstream private body');
    responseTexts.push(text);
    const body = JSON.parse(text);
    assert.equal(body.code, 'UPSTREAM_RATE_LIMITED');
    assert.equal(body.cacheState, 'unavailable');
    assert.equal(body.retryAfter, expectedRemaining);
  }

  // Upstream must be called at most once across all 10 requests in 20s
  assert.equal(harness.upstreamCalls.length, 1, '10 requests over 20s during 60s cooldown must call upstream only once');

  // Quota timestamps must contain only the initial 429 attempt (zero quota consumed during cooldown)
  const storedTimestamps = await harness.storage.get('upstream_timestamps');
  assert.equal(storedTimestamps.length, 1, 'Cooldown requests must not consume global upstream quota');

  // At t = 59s (1s left), cooldown is still active
  harness.clock.advance(41_000);
  const stillCooling = await tokyo.request('/servers', {
    headers: { Origin: ALLOWED_ORIGIN, 'CF-Connecting-IP': '10.8.0.50' },
  });
  assert.equal(stillCooling.status, 503);
  assert.equal(stillCooling.headers.get('Retry-After'), '1');
  assert.equal(harness.upstreamCalls.length, 1);
  responseTexts.push(await stillCooling.text());

  // At t = 60s, cooldown expires and upstream call resumes & succeeds
  harness.clock.advance(1_000);
  const recovered = await tokyo.request('/servers', {
    headers: { Origin: ALLOWED_ORIGIN, 'CF-Connecting-IP': '10.8.0.51' },
  });
  assert.equal(recovered.status, 200);
  assert.equal(recovered.headers.get('X-ALS-Cache-State'), 'fresh');
  assert.equal(harness.upstreamCalls.length, 2);
  responseTexts.push(await recovered.text());

  assertNoSecretLeakage(harness, responseTexts);
  assertSafeLogSchema(harness.logs);
});

test('Group 8b: persisted 429 cooldown survives Durable Object restart with zero upstream calls and zero quota burn while fresh cache still serves', async () => {
  let failServers429 = true;
  const harness = createHarness({
    onUpstream: async (url) => {
      const u = new URL(url);
      if (u.pathname === '/maprotation') {
        return new Response(JSON.stringify(validMapPayload()), { status: 200 });
      }
      if (u.pathname === '/servers' && failServers429) {
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': '60' },
        });
      }
      return new Response(JSON.stringify(validServersPayload()), { status: 200 });
    },
  });

  const tokyo = harness.createRegion('tokyo');
  const frankfurt = harness.createRegion('frankfurt');

  // Prime /maprotation fresh cache at t = 0
  const mapOk = await tokyo.request('/maprotation');
  assert.equal(mapOk.status, 200);
  assert.equal(harness.upstreamCalls.length, 1);

  // Trigger upstream 429 on /servers at t = 1s
  harness.clock.advance(1_000);
  const r429 = await tokyo.request('/servers');
  assert.equal(r429.status, 503);
  assert.equal(r429.headers.get('Retry-After'), '60');
  assert.equal(harness.upstreamCalls.length, 2);

  const timestampsBeforeRestart = await harness.storage.get('upstream_timestamps');

  // Advance 10s (t = 11s) and restart coordinator (wipes memory, preserves DO storage)
  harness.clock.advance(10_000);
  harness.restartCoordinator();

  // After restart, uncached /servers and /news MUST still be blocked by persisted cooldown
  const afterRestartServers = await frankfurt.request('/servers');
  assert.equal(afterRestartServers.status, 503);
  assert.equal(afterRestartServers.headers.get('Retry-After'), '50');
  assert.equal(harness.upstreamCalls.length, 2);

  const afterRestartNews = await frankfurt.request('/news');
  assert.equal(afterRestartNews.status, 503);
  assert.equal(afterRestartNews.headers.get('Retry-After'), '50');
  assert.equal(harness.upstreamCalls.length, 2);

  // Fresh cached /maprotation still serves from coordinator cache without hitting upstream
  const cachedMap = await frankfurt.request('/maprotation');
  assert.equal(cachedMap.status, 200);
  assert.equal(cachedMap.headers.get('X-ALS-Cache'), 'HIT-COORDINATOR');
  assert.equal(harness.upstreamCalls.length, 2);

  // Global quota timestamps were NOT modified during cooldown after restart
  const timestampsAfterCooldown = await harness.storage.get('upstream_timestamps');
  assert.deepEqual(timestampsAfterCooldown, timestampsBeforeRestart);

  // Advance past cooldown (t = 61s): upstream resumes and succeeds
  failServers429 = false;
  harness.clock.advance(50_000);
  const recovered = await frankfurt.request('/servers');
  assert.equal(recovered.status, 200);
  assert.equal(harness.upstreamCalls.length, 3);
});

test('Group 8c: concurrent requests entering and during cooldown coalesce with zero extra upstream calls and preserve expired cache metadata', async () => {
  let upstream429 = false;
  let release429;
  const gate429 = new Promise((resolve) => {
    release429 = resolve;
  });

  const harness = createHarness({
    onUpstream: async () => {
      if (upstream429) {
        await gate429;
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': '30' },
        });
      }
      return new Response(JSON.stringify(validServersPayload()), { status: 200 });
    },
  });

  const tokyo = harness.createRegion('tokyo');
  const frankfurt = harness.createRegion('frankfurt');

  // Prime /servers at t = 0
  const initial = await tokyo.request('/servers');
  assert.equal(initial.status, 200);
  const initialFetchedAt = initial.headers.get('X-ALS-Fetched-At');
  assert.ok(initialFetchedAt);
  assert.equal(harness.upstreamCalls.length, 1);

  // Expire cache (t = 61s) and fire 10 concurrent requests while upstream returns 429
  harness.clock.advance(61_000);
  upstream429 = true;

  const wave1 = [];
  for (let i = 0; i < 10; i += 1) {
    const region = i % 2 === 0 ? tokyo : frankfurt;
    wave1.push(region.request('/servers', { headers: { 'CF-Connecting-IP': `10.8.1.${i + 1}` } }));
  }
  await new Promise((r) => setTimeout(r, 10));
  release429();
  const resWave1 = await Promise.all(wave1);
  assert.equal(harness.upstreamCalls.length, 2);
  for (const r of resWave1) {
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('Retry-After'), '30');
    assert.equal(r.headers.get('X-ALS-Cache-State'), 'expired');
    assert.equal(r.headers.get('X-ALS-Last-Fetched-At'), initialFetchedAt);
  }

  const timestampsAfterWave1 = await harness.storage.get('upstream_timestamps');

  // 5s later (25s remaining), fire another 10 concurrent requests during cooldown
  harness.clock.advance(5_000);
  const wave2 = [];
  for (let i = 0; i < 10; i += 1) {
    const region = i % 2 === 0 ? tokyo : frankfurt;
    wave2.push(region.request('/servers', { headers: { 'CF-Connecting-IP': `10.8.2.${i + 1}` } }));
  }
  const resWave2 = await Promise.all(wave2);
  assert.equal(harness.upstreamCalls.length, 2, 'Concurrent requests during cooldown must make zero upstream calls');
  for (const r of resWave2) {
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('Retry-After'), '25');
    assert.equal(r.headers.get('X-ALS-Cache-State'), 'expired');
    assert.equal(r.headers.get('X-ALS-Last-Fetched-At'), initialFetchedAt);
  }
  assert.deepEqual(await harness.storage.get('upstream_timestamps'), timestampsAfterWave1);
});

test('Group 8d: long valid Retry-After (seconds and HTTP-date, e.g. 999s) is preserved without shortening to 120s across DO restarts', async () => {
  // 1. Valid large Retry-After=999 (seconds) MUST remain blocked at 121s, after DO restart, and at 998s, recovering at 999s
  let secCount = 0;
  const secHarness = createHarness({
    onUpstream: async () => {
      secCount += 1;
      if (secCount === 1) {
        return new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '999' } });
      }
      return new Response(JSON.stringify(validServersPayload()), { status: 200 });
    },
  });
  const secRegion = secHarness.createRegion('tokyo');
  const r1 = await secRegion.request('/servers');
  assert.equal(r1.status, 503);
  assert.ok(Number(r1.headers.get('Retry-After')) >= 999, `Expected Retry-After >= 999, got ${r1.headers.get('Retry-After')}`);
  assert.equal(secHarness.upstreamCalls.length, 1);

  // At t = 121s (past old 120s cap), MUST still be blocked with zero upstream call
  secHarness.clock.advance(121_000);
  const r121 = await secRegion.request('/servers');
  assert.equal(r121.status, 503);
  assert.equal(r121.headers.get('Retry-After'), '878');
  assert.equal(secHarness.upstreamCalls.length, 1);

  // Simulate DO restart at t = 500s -> persisted 999s cooldown MUST still hold
  secHarness.clock.advance(379_000);
  secHarness.restartCoordinator();
  const r500 = await secRegion.request('/servers');
  assert.equal(r500.status, 503);
  assert.equal(r500.headers.get('Retry-After'), '499');
  assert.equal(secHarness.upstreamCalls.length, 1);

  // At t = 998s (1s left), MUST still be blocked
  secHarness.clock.advance(498_000);
  const r998 = await secRegion.request('/servers');
  assert.equal(r998.status, 503);
  assert.equal(r998.headers.get('Retry-After'), '1');
  assert.equal(secHarness.upstreamCalls.length, 1);

  // At t = 999s, cooldown expires and upstream resumes
  secHarness.clock.advance(1_000);
  const r999 = await secRegion.request('/servers');
  assert.equal(r999.status, 200);
  assert.equal(secHarness.upstreamCalls.length, 2);

  // 2. Valid future HTTP-date Retry-After (+999s) MUST also be honored in full without shortening to 120s
  let dateCount = 0;
  const dateHarness = createHarness({
    onUpstream: async () => {
      dateCount += 1;
      if (dateCount === 1) {
        const httpDate = new Date(dateHarness.clock.now() + 999_000).toUTCString();
        return new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': httpDate } });
      }
      return new Response(JSON.stringify(validServersPayload()), { status: 200 });
    },
  });
  const dateRegion = dateHarness.createRegion('tokyo');
  const d1 = await dateRegion.request('/servers');
  assert.equal(d1.status, 503);
  assert.equal(d1.headers.get('Retry-After'), '999');
  dateHarness.clock.advance(121_000);
  const d121 = await dateRegion.request('/servers');
  assert.equal(d121.status, 503);
  assert.equal(d121.headers.get('Retry-After'), '878');
  assert.equal(dateHarness.upstreamCalls.length, 1);
  dateHarness.clock.advance(878_000);
  const d999 = await dateRegion.request('/servers');
  assert.equal(d999.status, 200);
  assert.equal(dateHarness.upstreamCalls.length, 2);
});

for (const header of ['Monday, 30-Dec-24 12:01:00 GMT', 'Mon Dec 30 12:01:00 2024']) {
  test(`Group 8d: legacy HTTP-date ${header} preserves the UTC deadline`, async () => {
    const h = createHarness({
      onUpstream: async () => new Response(null, { status: 429, headers: { 'Retry-After': header } }),
    });
    const response = await h.createRegion('tokyo').request('/servers');
    assert.equal(response.headers.get('Retry-After'), '60');
  });
}

for (const badHeader of [
  null, '', '0', '-15', 'not-a-number', 'Infinity', '1e20', 'Wed, 21 Oct 2015 07:28:00 GMT',
  '3600.5', '+9999', '9999-01-01T00:00:00Z', 'junk 01 Jan 9999', 'Mon, 31 Feb 9999 00:00:00 GMT',
]) {
  test(`Group 8d: Retry-After ${JSON.stringify(badHeader)} falls back to 15s across restart`, async () => {
    let calls = 0;
    const h = createHarness({
      onUpstream: async () => {
        calls += 1;
        if (calls === 1) {
          const headers = badHeader === null ? {} : { 'Retry-After': badHeader };
          return new Response('Too Many Requests', { status: 429, headers });
        }
        return new Response(JSON.stringify(validServersPayload()), { status: 200 });
      },
    });
    const region = h.createRegion('tokyo');
    const first = await region.request('/servers');
    assert.equal(first.status, 503);
    const firstRetry = Number(first.headers.get('Retry-After'));
    assert.equal(firstRetry, 15, `Invalid Retry-After (${String(badHeader)}) must use the 15s fallback`);
    assert.deepEqual(await h.storage.get('upstream_cooldown_until'), {
      blocked: false,
      untilMs: h.clock.now() + 15_000,
    });
    assert.equal(h.upstreamCalls.length, 1);

    h.clock.advance(1_000);
    h.restartCoordinator();
    const second = await region.request('/servers');
    assert.equal(second.status, 503);
    assert.equal(Number(second.headers.get('Retry-After')), firstRetry - 1);
    assert.equal(h.upstreamCalls.length, 1, `Invalid Retry-After (${String(badHeader)}) must not bypass cooldown`);

    h.clock.advance((firstRetry - 1) * 1000);
    const third = await region.request('/servers');
    assert.equal(third.status, 200);
    assert.equal(h.upstreamCalls.length, 2);
  });
}

test('Group 8e: concurrent cold misses across DIFFERENT routes serialize globally so first 429 blocks other routes with zero extra upstream calls or quota burn while fresh cache stays unblocked', async () => {
  let releaseFirst429;
  const first429Gate = new Promise((resolve) => {
    releaseFirst429 = resolve;
  });

  const harness = createHarness({
    onUpstream: async (url) => {
      const u = new URL(url);
      if (u.pathname === '/news') {
        return new Response(JSON.stringify(validNewsPayload()), { status: 200 });
      }
      if (u.pathname === '/maprotation') {
        await first429Gate;
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': '60' },
        });
      }
      return new Response(JSON.stringify(validServersPayload()), { status: 200 });
    },
  });

  const tokyo = harness.createRegion('tokyo');
  const frankfurt = harness.createRegion('frankfurt');

  // Prime /news fresh cache first at t = 0
  const newsPrime = await tokyo.request('/news');
  assert.equal(newsPrime.status, 200);
  assert.equal(harness.upstreamCalls.length, 1);

  // Fire two DIFFERENT cold routes concurrently (/maprotation and /servers)
  const mapPromise = tokyo.request('/maprotation', { headers: { 'CF-Connecting-IP': '10.9.0.1' } });
  await new Promise((r) => setTimeout(r, 10));
  const serversPromise = frankfurt.request('/servers', { headers: { 'CF-Connecting-IP': '10.9.0.2' } });

  // Fresh cached /news MUST NOT be blocked globally while /maprotation is in flight
  const freshNewsDuringInFlight = await frankfurt.request('/news', { headers: { 'CF-Connecting-IP': '10.9.0.3' } });
  assert.equal(freshNewsDuringInFlight.status, 200);
  assert.equal(freshNewsDuringInFlight.headers.get('X-ALS-Cache'), 'HIT-COORDINATOR');

  await new Promise((r) => setTimeout(r, 10));
  releaseFirst429();

  const [mapResp, serversResp] = await Promise.all([mapPromise, serversPromise]);
  assert.equal(mapResp.status, 503);
  assert.equal(mapResp.headers.get('Retry-After'), '60');
  assert.equal(serversResp.status, 503);
  assert.equal(serversResp.headers.get('Retry-After'), '60');

  // Only /news (prime) + /maprotation (429) hit upstream; /servers MUST NOT hit upstream or burn quota
  assert.equal(harness.upstreamCalls.length, 2, 'Second cold route must not hit upstream after first route returns 429');
  const storedTimestamps = await harness.storage.get('upstream_timestamps');
  assert.equal(storedTimestamps.length, 2, 'Second cold route must not consume global quota slot');
});

for (const kind of ['seconds', 'http-date']) {
  test('Group 8f: explicit 48-hour '+kind+' cooldown survives the 24-hour boundary and restart', async () => {
    let count = 0;
    const h = createHarness({
      onUpstream: async () => {
        if (++count === 1) {
          const header = kind === 'seconds' ? '172800' : new Date(h.clock.now() + 172800000).toUTCString();
          return new Response('Too Many Requests', {status: 429, headers: {'Retry-After': header}});
        }
        return new Response(JSON.stringify(validServersPayload()), {status: 200});
      },
    });
    const region = h.createRegion('tokyo');
    assert.equal((await region.request('/servers')).status, 503);
    h.clock.advance(86401000);
    h.restartCoordinator();
    assert.equal((await region.request('/servers')).status, 503, 'must not retry after just 24h');
    assert.equal(h.upstreamCalls.length, 1);
    h.clock.advance(86398000);
    const finalSecond = await region.request('/servers');
    assert.equal(finalSecond.status, 503);
    assert.equal(finalSecond.headers.get('Retry-After'), '1');
    assert.equal(h.upstreamCalls.length, 1);
    h.clock.advance(1000);
    assert.equal((await region.request('/servers')).status, 200);
    assert.equal(h.upstreamCalls.length, 2);
  });
}

test('Group 8g: valid ASCII Retry-After exceeding safe-integer ms range persists blocked flag (never 15s fallback or Infinity), survives restarts/time jumps, preserves fresh cache, and recovers via explicit manual clear', async () => {
  for (const overflowHeader of ['9007199254741', '99999999999999999999999']) {
    let serversCount = 0;
    const h = createHarness({
      onUpstream: async (url) => {
        const u = new URL(url);
        if (u.pathname === '/news') {
          return new Response(JSON.stringify(validNewsPayload()), { status: 200 });
        }
        serversCount += 1;
        if (serversCount === 1) {
          return new Response('Too Many Requests', {
            status: 429,
            headers: { 'Retry-After': overflowHeader },
          });
        }
        return new Response(JSON.stringify(validServersPayload()), { status: 200 });
      },
    });

    const tokyo = h.createRegion('tokyo');
    const frankfurt = h.createRegion('frankfurt');

    // Prime /news fresh cache first
    assert.equal((await tokyo.request('/news')).status, 200);
    assert.equal(h.upstreamCalls.length, 1);

    // Overflowing Retry-After triggers persistent blocked state (NOT 15s fallback)
    const r1 = await tokyo.request('/servers', { headers: { Origin: ALLOWED_ORIGIN } });
    assert.equal(r1.status, 503);
    const retry1 = Number(r1.headers.get('Retry-After'));
    assert.ok(Number.isSafeInteger(retry1) && retry1 > 15 && retry1 <= 86_400, `Expected bounded safe client Retry-After > 15s, got ${retry1}`);
    const body1 = await r1.json();
    assert.equal(body1.code, 'UPSTREAM_RATE_LIMITED');
    assert.equal(body1.manualRecoveryRequired, true);
    assert.equal(h.upstreamCalls.length, 2);

    // Persisted storage must contain explicit blocked flag and never Infinity or unsafe float
    const stored = await h.storage.get('upstream_cooldown_until');
    assert.deepEqual(stored, { blocked: true, untilMs: 0 });
    const dumped = h.storage.dumpStrings();
    assert.equal(dumped.includes('Infinity'), false);
    assert.equal(dumped.includes('NaN'), false);

    const timestampsBefore = await h.storage.get('upstream_timestamps');

    // Advance 20s (past 15s fallback) -> MUST still be blocked with zero upstream call or quota burn
    h.clock.advance(20_000);
    const r20 = await frankfurt.request('/servers');
    assert.equal(r20.status, 503);
    assert.equal(h.upstreamCalls.length, 2);

    // Fresh cached /news still serves without hitting upstream
    const freshNews = await frankfurt.request('/news');
    assert.equal(freshNews.status, 200);
    assert.equal(freshNews.headers.get('X-ALS-Cache'), 'HIT-COORDINATOR');

    // Advance 100 years + restart Durable Object -> MUST remain blocked on all cold routes
    h.clock.advance(100 * 365 * 86_400 * 1000);
    h.restartCoordinator();
    const rAfterRestart = await frankfurt.request('/maprotation');
    assert.equal(rAfterRestart.status, 503);
    const bodyAfter = await rAfterRestart.json();
    assert.equal(bodyAfter.manualRecoveryRequired, true);
    assert.equal(h.upstreamCalls.length, 2);
    assert.deepEqual(await h.storage.get('upstream_timestamps'), timestampsBefore);

    // Explicit manual recovery clears persisted blocked state across restarts
    await h.getCoordinator().clearUpstreamCooldown();
    h.restartCoordinator();
    const recovered = await frankfurt.request('/servers');
    assert.equal(recovered.status, 200);
    assert.equal(h.upstreamCalls.length, 3);
  }
});

test('Group 8h: multi-month safe-integer Retry-After preserves exact server deadline across restart while capping outbound client Retry-After safely', async () => {
  const oneYearSec = 365 * 86_400;
  let calls = 0;
  const h = createHarness({
    onUpstream: async () => {
      calls += 1;
      if (calls === 1) {
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': String(oneYearSec) },
        });
      }
      return new Response(JSON.stringify(validServersPayload()), { status: 200 });
    },
  });
  const startMs = h.clock.now();
  const region = h.createRegion('tokyo');

  const r0 = await region.request('/servers');
  assert.equal(r0.status, 503);
  // Client header reflects bounded safe pause, NOT server deadline truncation
  assert.equal(r0.headers.get('Retry-After'), '86400');
  const stored = await h.storage.get('upstream_cooldown_until');
  assert.equal(stored.blocked, false);
  assert.equal(stored.untilMs, startMs + oneYearSec * 1000);
  assert.equal(Number.isSafeInteger(stored.untilMs), true);

  // Advance to 1s before the true 365-day server deadline + restart DO -> still blocked with Retry-After=1
  h.clock.advance((oneYearSec - 1) * 1000);
  h.restartCoordinator();
  const rFinal = await region.request('/servers');
  assert.equal(rFinal.status, 503);
  assert.equal(rFinal.headers.get('Retry-After'), '1');
  assert.equal(h.upstreamCalls.length, 1);

  // Advance final 1s -> exact deadline reached, upstream resumes
  h.clock.advance(1000);
  const rOk = await region.request('/servers');
  assert.equal(rOk.status, 200);
  assert.equal(h.upstreamCalls.length, 2);
});

// ============================================================================
// Group 9: P2 Server-Computed X-ALS-Age Across MISS, HIT-EDGE, HIT-COORDINATOR
// ============================================================================

test('Group 9: emits accurate non-negative X-ALS-Age on MISS (0), HIT-EDGE, and HIT-COORDINATOR using server clock', async () => {
  const harness = createHarness();
  const tokyo = harness.createRegion('tokyo');
  const frankfurt = harness.createRegion('frankfurt');

  // 1. Cold MISS at t = 0 -> X-ALS-Age: 0
  const miss = await tokyo.request('/maprotation', { headers: { Origin: ALLOWED_ORIGIN } });
  assert.equal(miss.status, 200);
  assert.equal(miss.headers.get('X-ALS-Cache'), 'MISS');
  assert.equal(miss.headers.get('X-ALS-Age'), '0');
  assert.equal(harness.upstreamCalls.length, 1);

  // 2. Advance server clock by 22s -> Tokyo HIT-EDGE reports X-ALS-Age: 22
  harness.clock.advance(22_000);
  const edgeHit = await tokyo.request('/maprotation', { headers: { Origin: ALLOWED_ORIGIN } });
  assert.equal(edgeHit.status, 200);
  assert.equal(edgeHit.headers.get('X-ALS-Cache'), 'HIT-EDGE');
  assert.equal(edgeHit.headers.get('X-ALS-Age'), '22');
  assert.equal(harness.upstreamCalls.length, 1);

  // 3. Advance another 15s (total 37s) -> Frankfurt HIT-COORDINATOR reports X-ALS-Age: 37
  harness.clock.advance(15_000);
  const coordHit = await frankfurt.request('/maprotation', { headers: { Origin: ALLOWED_ORIGIN } });
  assert.equal(coordHit.status, 200);
  assert.equal(coordHit.headers.get('X-ALS-Cache'), 'HIT-COORDINATOR');
  assert.equal(coordHit.headers.get('X-ALS-Age'), '37');
  assert.equal(harness.upstreamCalls.length, 1);

  assertSafeLogSchema(harness.logs);
});

// ============================================================================
// Group 10: Strict Serial Queue Budget (10.5s Server Budget, 1.5s Min Admission)
// ============================================================================

function createScheduledFakeClock(startMs = 1_735_560_000_000) {
  let currentMs = startMs;
  let nextId = 1;
  const timers = new Map();
  const drainMicrotasks = async () => {
    for (let i = 0; i < 30; i += 1) {
      await Promise.resolve();
    }
  };
  return {
    now: () => currentMs,
    setTimeout: (fn, delayMs) => {
      const id = nextId++;
      timers.set(id, { id, fireAt: currentMs + Math.max(0, delayMs), fn });
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id);
    },
    advance: async (deltaMs) => {
      await drainMicrotasks();
      const targetMs = currentMs + Math.max(0, deltaMs);
      while (true) {
        let earliest = null;
        for (const t of timers.values()) {
          if (
            t.fireAt <= targetMs &&
            (!earliest || t.fireAt < earliest.fireAt || (t.fireAt === earliest.fireAt && t.id < earliest.id))
          ) {
            earliest = t;
          }
        }
        if (!earliest) break;
        timers.delete(earliest.id);
        currentMs = earliest.fireAt;
        earliest.fn();
        await drainMicrotasks();
      }
      currentMs = targetMs;
      await drainMicrotasks();
    },
  };
}

function makeScheduledDelayedUpstream(clock, delaysByPath, responsesByPath, callLog) {
  return (urlStr, init = {}) => {
    const pathname = new URL(urlStr).pathname;
    const record = { pathname, startedAtMs: clock.now(), aborted: false, hasSignal: Boolean(init.signal) };
    callLog.push(record);
    return new Promise((resolve, reject) => {
      const delayMs = delaysByPath[pathname] ?? 0;
      const timerId = clock.setTimeout(() => {
        resolve(responsesByPath[pathname]());
      }, delayMs);
      if (init.signal) {
        const onAbort = () => {
          clock.clearTimeout(timerId);
          record.aborted = true;
          record.abortedAtMs = clock.now();
          reject(new Error('upstream aborted by coordinator budget'));
        };
        if (init.signal.aborted) {
          onAbort();
        } else {
          init.signal.addEventListener('abort', onAbort, { once: true });
        }
      }
    });
  };
}

test('Group 10a: real AlsRateLimitCoordinator bounds 7s + 7s serialized routes inside 10.5s (<12s), preserves route 1 cache, and succeeds on next manual refresh', async () => {
  const clock = createScheduledFakeClock();
  const detailedCalls = [];
  let activeUpstream = 0;
  let maxConcurrentUpstream = 0;
  const baseUpstream = makeScheduledDelayedUpstream(
    clock,
    { '/maprotation': 7_000, '/servers': 7_000 },
    {
      '/maprotation': () => new Response(JSON.stringify(validMapPayload()), { status: 200 }),
      '/servers': () => new Response(JSON.stringify(validServersPayload()), { status: 200 }),
    },
    detailedCalls,
  );
  const harness = createHarness({
    clock,
    coordinatorDeps: {
      setTimeoutImpl: clock.setTimeout,
      clearTimeoutImpl: clock.clearTimeout,
    },
    onUpstream: async (urlStr, init) => {
      activeUpstream += 1;
      maxConcurrentUpstream = Math.max(maxConcurrentUpstream, activeUpstream);
      try {
        return await baseUpstream(urlStr, init);
      } finally {
        activeUpstream -= 1;
      }
    },
  });
  const tokyo = harness.createRegion('tokyo');

  // Cold 7s + 7s pair enters at t = 0
  const pMap = tokyo.request('/maprotation', { headers: { Origin: ALLOWED_ORIGIN } });
  const pSrv = tokyo.request('/servers', { headers: { Origin: ALLOWED_ORIGIN } });

  await clock.advance(7_000);
  const rMap = await pMap;
  assert.equal(rMap.status, 200);
  assert.equal(rMap.headers.get('X-ALS-Cache'), 'MISS');
  assert.equal(rMap.headers.get('X-ALS-Cache-State'), 'fresh');

  // Route 2 started at t = 7000 with remaining budget 3500ms -> aborted cleanly at t = 10500 (< 12s)
  await clock.advance(3_500);
  const rSrv = await pSrv;
  assert.equal(rSrv.status, 503);
  assert.equal(rSrv.headers.get('X-ALS-Cache-State'), 'unavailable');
  assert.equal(rSrv.headers.get('Retry-After'), '2');
  const srvBody = await rSrv.json();
  assert.equal(srvBody.code, 'UPSTREAM_BUDGET_EXHAUSTED');

  assert.equal(maxConcurrentUpstream, 1, 'Global upstream serialization must remain strictly 1');
  assert.equal(detailedCalls.length, 2);
  assert.equal(detailedCalls[1].aborted, true);
  assert.equal(detailedCalls[1].abortedAtMs - detailedCalls[0].startedAtMs, 10_500);

  // Next manual refresh at t = 13,000ms: /maprotation hits cache (0ms), /servers gets full 8s cap and succeeds in 7s
  await clock.advance(2_500);
  const pMap2 = tokyo.request('/maprotation', { headers: { Origin: ALLOWED_ORIGIN } });
  const pSrv2 = tokyo.request('/servers', { headers: { Origin: ALLOWED_ORIGIN } });
  await clock.advance(7_000);
  const [rMap2, rSrv2] = await Promise.all([pMap2, pSrv2]);
  assert.equal(rMap2.status, 200);
  assert.equal(rMap2.headers.get('X-ALS-Cache'), 'HIT-EDGE');
  assert.equal(rSrv2.status, 200);
  assert.equal(rSrv2.headers.get('X-ALS-Cache'), 'MISS');
  assert.equal(detailedCalls.length, 3, 'Only /servers should call upstream on second manual refresh');
  assertSafeLogSchema(harness.logs);
});

test('Group 10b: queued route with remaining budget < 1.5s fails at admission gate with 0 upstream calls, 0 quota consumed, and never forges fresh on expired cache', async () => {
  const clock = createScheduledFakeClock();
  const storage = new MockDurableStorage();
  const detailedCalls = [];
  let mode = 'fast';
  const harness = createHarness({
    clock,
    storage,
    coordinatorDeps: {
      setTimeoutImpl: clock.setTimeout,
      clearTimeoutImpl: clock.clearTimeout,
      upstreamTimeoutMs: 10_000, // allow route 1 to take 9.5s so route 2 has 1.0s (< 1.5s min) remaining
    },
    onUpstream: (urlStr, init) => {
      const delays = mode === 'fast'
        ? { '/maprotation': 50, '/servers': 50 }
        : { '/maprotation': 9_500, '/servers': 500 };
      return makeScheduledDelayedUpstream(
        clock,
        delays,
        {
          '/maprotation': () => new Response(JSON.stringify(validMapPayload()), { status: 200 }),
          '/servers': () => new Response(JSON.stringify(validServersPayload()), { status: 200 }),
        },
        detailedCalls,
      )(urlStr, init);
    },
  });
  const tokyo = harness.createRegion('tokyo');

  // Prime both caches at t = 0
  const pPrime = Promise.all([
    tokyo.request('/maprotation', { headers: { Origin: ALLOWED_ORIGIN } }),
    tokyo.request('/servers', { headers: { Origin: ALLOWED_ORIGIN } }),
  ]);
  await clock.advance(100);
  const [m0, s0] = await pPrime;
  assert.equal(m0.status, 200);
  assert.equal(s0.status, 200);
  const primedFetchedAt = s0.headers.get('X-ALS-Fetched-At');
  assert.ok(primedFetchedAt);

  // Expire caches (advance 65s > 60s TTL) and switch to slow mode
  await clock.advance(65_000);
  mode = 'slow';
  const callsBefore = detailedCalls.length;

  const pMap = tokyo.request('/maprotation', { headers: { Origin: ALLOWED_ORIGIN } });
  const pSrv = tokyo.request('/servers', { headers: { Origin: ALLOWED_ORIGIN } });
  await clock.advance(9_500);
  const [rMap, rSrv] = await Promise.all([pMap, pSrv]);

  assert.equal(rMap.status, 200);
  assert.equal(rSrv.status, 503);
  assert.equal(rSrv.headers.get('X-ALS-Cache-State'), 'expired', 'Expired cache must never be forged as fresh');
  assert.equal(rSrv.headers.get('X-ALS-Last-Fetched-At'), primedFetchedAt);
  assert.equal((await rSrv.json()).code, 'UPSTREAM_BUDGET_EXHAUSTED');
  assert.equal(detailedCalls.length - callsBefore, 1, 'Route 2 must fail at admission gate with 0 upstream calls');

  const storedTimestamps = await storage.get('upstream_timestamps');
  const recentAfter = storedTimestamps.filter((ts) => clock.now() - ts < 10_000);
  assert.equal(recentAfter.length, 1, 'Admission-rejected route must consume 0 global quota slots');
  assertSafeLogSchema(harness.logs);
});

test('Group 10c: upstream 429 on route 1 blocks queued route 2 with 0 upstream calls and survives DO restart under budgeted coordinator', async () => {
  const clock = createScheduledFakeClock();
  const storage = new MockDurableStorage();
  const detailedCalls = [];
  const harness = createHarness({
    clock,
    storage,
    coordinatorDeps: {
      setTimeoutImpl: clock.setTimeout,
      clearTimeoutImpl: clock.clearTimeout,
    },
    onUpstream: makeScheduledDelayedUpstream(
      clock,
      { '/maprotation': 1_000, '/servers': 1_000 },
      {
        '/maprotation': () => new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '20' } }),
        '/servers': () => new Response(JSON.stringify(validServersPayload()), { status: 200 }),
      },
      detailedCalls,
    ),
  });
  const tokyo = harness.createRegion('tokyo');

  const pMap = tokyo.request('/maprotation', { headers: { Origin: ALLOWED_ORIGIN } });
  const pSrv = tokyo.request('/servers', { headers: { Origin: ALLOWED_ORIGIN } });
  await clock.advance(1_000);
  const [rMap, rSrv] = await Promise.all([pMap, pSrv]);

  assert.equal(rMap.status, 503);
  assert.equal(rSrv.status, 503);
  assert.equal(rMap.headers.get('Retry-After'), '20');
  assert.equal(rSrv.headers.get('Retry-After'), '20');
  assert.equal(detailedCalls.length, 1, 'Route 2 MUST NOT call upstream after Route 1 receives 429');

  // Simulate DO restart after 5s -> persisted cooldown still active with 0 upstream calls
  await clock.advance(5_000);
  harness.restartCoordinator();
  const rAfterRestart = await tokyo.request('/servers', { headers: { Origin: ALLOWED_ORIGIN } });
  assert.equal(rAfterRestart.status, 503);
  assert.equal(rAfterRestart.headers.get('Retry-After'), '15');
  assert.equal(detailedCalls.length, 1);
  assertSafeLogSchema(harness.logs);
});

test('Group 10d: same-route coalescing stays fair across routes and untrusted client timeout headers are ignored', async () => {
  const clock = createScheduledFakeClock();
  const detailedCalls = [];
  const harness = createHarness({
    clock,
    coordinatorDeps: {
      setTimeoutImpl: clock.setTimeout,
      clearTimeoutImpl: clock.clearTimeout,
    },
    onUpstream: makeScheduledDelayedUpstream(
      clock,
      { '/maprotation': 3_000, '/servers': 3_000 },
      {
        '/maprotation': () => new Response(JSON.stringify(validMapPayload()), { status: 200 }),
        '/servers': () => new Response(JSON.stringify(validServersPayload()), { status: 200 }),
      },
      detailedCalls,
    ),
  });
  const tokyo = harness.createRegion('tokyo');

  // 15 /maprotation + 5 /servers concurrent requests with untrusted client timeout headers
  const mapReqs = Array.from({ length: 15 }, (_, i) =>
    tokyo.request('/maprotation', {
      headers: {
        Origin: ALLOWED_ORIGIN,
        'CF-Connecting-IP': `10.0.1.${i + 1}`,
        'X-Client-Timeout': '999999',
        'X-Timeout-Ms': '1',
      },
    }),
  );
  const srvReqs = Array.from({ length: 5 }, (_, i) =>
    tokyo.request('/servers', {
      headers: {
        Origin: ALLOWED_ORIGIN,
        'CF-Connecting-IP': `10.0.2.${i + 1}`,
        'X-Client-Timeout': '999999',
      },
    }),
  );

  await clock.advance(6_000);
  const mapResps = await Promise.all(mapReqs);
  const srvResps = await Promise.all(srvReqs);
  assert.equal(mapResps.every((r) => r.status === 200), true);
  assert.equal(srvResps.every((r) => r.status === 200), true);
  assert.equal(mapResps.filter((r) => r.headers.get('X-ALS-Cache') === 'MISS').length, 1);
  assert.equal(mapResps.filter((r) => r.headers.get('X-ALS-Cache') === 'COALESCED').length, 14);
  assert.equal(srvResps.filter((r) => r.headers.get('X-ALS-Cache') === 'MISS').length, 1);
  assert.equal(srvResps.filter((r) => r.headers.get('X-ALS-Cache') === 'COALESCED').length, 4);
  assert.equal(detailedCalls.length, 2, 'Total upstream calls must be strictly 1 per route');
  assert.deepEqual(detailedCalls.map((c) => c.pathname), ['/maprotation', '/servers']);
  assertSafeLogSchema(harness.logs);
});

test('Group 10e: coalesced waiter respects its own deadline without breaking shared in-flight and late coalescing cannot extend task deadline', async () => {
  const clock = createScheduledFakeClock();
  const detailedCalls = [];
  const harness = createHarness({
    clock,
    coordinatorDeps: {
      setTimeoutImpl: clock.setTimeout,
      clearTimeoutImpl: clock.clearTimeout,
    },
    onUpstream: makeScheduledDelayedUpstream(
      clock,
      { '/maprotation': 7_000, '/servers': 7_000 },
      {
        '/maprotation': () => new Response(JSON.stringify(validMapPayload()), { status: 200 }),
        '/servers': () => new Response(JSON.stringify(validServersPayload()), { status: 200 }),
      },
      detailedCalls,
    ),
  });
  const tokyo = harness.createRegion('tokyo');

  // Client A starts /maprotation and /servers at t = 0
  const pMapA = tokyo.request('/maprotation', { headers: { Origin: ALLOWED_ORIGIN, 'CF-Connecting-IP': '10.1.0.1' } });
  const pSrvA = tokyo.request('/servers', { headers: { Origin: ALLOWED_ORIGIN, 'CF-Connecting-IP': '10.1.0.1' } });

  // Client B joins /servers at t = 5,000ms (coalesced onto same in-flight; must NOT extend taskDeadlineMs past t = 10,500ms)
  await clock.advance(5_000);
  const pSrvB = tokyo.request('/servers', { headers: { Origin: ALLOWED_ORIGIN, 'CF-Connecting-IP': '10.1.0.2' } });

  await clock.advance(5_500); // t = 10,500ms
  const [rMapA, rSrvA, rSrvB] = await Promise.all([pMapA, pSrvA, pSrvB]);
  assert.equal(rMapA.status, 200);
  assert.equal(rSrvA.status, 503);
  assert.equal(rSrvB.status, 503);
  assert.equal((await rSrvA.json()).code, 'UPSTREAM_BUDGET_EXHAUSTED');
  assert.equal((await rSrvB.json()).code, 'UPSTREAM_BUDGET_EXHAUSTED');
  assert.equal(detailedCalls.length, 2, 'Late coalesced client must not extend task deadline or trigger extra upstream call');
  assertSafeLogSchema(harness.logs);
});
