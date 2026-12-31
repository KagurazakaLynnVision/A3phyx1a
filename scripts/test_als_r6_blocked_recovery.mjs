import test from 'node:test';
import assert from 'node:assert/strict';

import {
  fetchMapAndServersClient,
  sanitizeAlsError,
} from '../src/lib/alsSharedClient.ts';
import {
  AlsRateLimitCoordinator,
  COORDINATOR_SINGLETON_NAME,
  IpRateLimiter,
  MAX_CLIENT_RETRY_AFTER_SEC,
  createAlsProxyHandler,
} from '../worker/als-proxy.js';

const FAKE_SHARED_PROXY_URL = 'https://mock-shared-als.example.invalid';
const FAKE_BACKEND_SECRET = 'FAKE_BACKEND_ALS_SECRET_R6_BLOCKED_0001';
const ALLOWED_ORIGIN = 'http://localhost:5173';

function validMapPayload() {
  return {
    battle_royale: {
      current: { map: "World's Edge", remainingSecs: 1800 },
      next: { map: 'Storm Point' },
    },
    ranked: {
      current: { map: 'E-District', remainingSecs: 3600 },
      next: { map: "World's Edge" },
    },
    ltm: {
      current: { map: 'Skull Town', remainingSecs: 420 },
      next: { map: 'Habitat 4' },
    },
  };
}

function validServersPayload() {
  return {
    EA_accounts: { Tokyo: { Status: 'UP', ResponseTime: 42 } },
    ApexOauth_Steam: { Tokyo: { Status: 'UP', ResponseTime: 38 } },
    ApexOauth_Crossplay: { Tokyo: { Status: 'SLOW', ResponseTime: 96 } },
  };
}

function createFakeClock(startMs = Date.parse('2026-12-31T08:00:00.000Z')) {
  let currentMs = startMs;
  return {
    now: () => currentMs,
    advance: (deltaMs) => {
      currentMs += deltaMs;
      return currentMs;
    },
  };
}

function createMockStorage(backingMap = new Map()) {
  return {
    map: backingMap,
    async get(k) {
      const v = backingMap.get(k);
      return v === undefined ? undefined : structuredClone(v);
    },
    async put(k, v) {
      backingMap.set(k, structuredClone(v));
    },
  };
}

function createOfflineHarness({ clock, storageMap = new Map(), onUpstream }) {
  const storage = createMockStorage(storageMap);
  const edgeCache = new Map();
  const cache = {
    async match(req) {
      const key = typeof req === 'string' ? req : req.url;
      const entry = edgeCache.get(key);
      if (!entry) return undefined;
      if (clock.now() >= entry.expiresAtMs) {
        edgeCache.delete(key);
        return undefined;
      }
      return new Response(entry.body, { status: entry.status, headers: new Headers(entry.headers) });
    },
    async put(req, resp) {
      const key = typeof req === 'string' ? req : req.url;
      const cc = resp.headers.get('Cache-Control') || '';
      const m = /max-age=(\d+)/i.exec(cc);
      const ttl = m ? Number(m[1]) : 0;
      if (ttl <= 0) return;
      const body = await resp.clone().text();
      edgeCache.set(key, {
        body,
        status: resp.status,
        headers: Array.from(resp.headers.entries()),
        expiresAtMs: clock.now() + ttl * 1000,
      });
    },
  };

  const upstreamCalls = [];
  const mockUpstreamFetch = async (url, init = {}) => {
    const urlStr = String(url);
    assert.equal(urlStr.includes(FAKE_BACKEND_SECRET), false, 'Secret must never appear in outbound URL');
    upstreamCalls.push({ url: urlStr, headers: new Headers(init.headers || {}) });
    return onUpstream(urlStr, init);
  };

  const makeCoordinator = () =>
    new AlsRateLimitCoordinator(
      { storage, blockConcurrencyWhile: async (fn) => fn() },
      {
        ALS_API_KEY: FAKE_BACKEND_SECRET,
        ALS_AUTH_MODE: 'header',
        ALS_ENABLE_NEWS: 'false',
        __alsDeps: { now: clock.now, fetchImpl: mockUpstreamFetch, logger: () => {} },
      },
    );

  let coordinator = makeCoordinator();
  const handler = createAlsProxyHandler({
    now: clock.now,
    cache,
    logger: () => {},
    ipLimiter: new IpRateLimiter(),
  });

  const env = {
    ALS_API_KEY: FAKE_BACKEND_SECRET,
    ALS_AUTH_MODE: 'header',
    ALS_ENABLE_NEWS: 'false',
    ALLOWED_ORIGINS: ALLOWED_ORIGIN,
    ALS_COORDINATOR: {
      idFromName(name) {
        assert.equal(name, COORDINATOR_SINGLETON_NAME);
        return `id:${name}`;
      },
      get() {
        return {
          fetch: (input, init) => {
            const req = input instanceof Request ? input : new Request(input, init);
            return coordinator.fetch(req);
          },
        };
      },
    },
  };

  const workerFetch = async (url, init = {}) => {
    const req = new Request(String(url), init);
    const pending = [];
    const resp = await handler.fetch(req, env, { waitUntil: (p) => pending.push(p) });
    await Promise.all(pending);
    return resp;
  };

  const restartCoordinator = () => {
    coordinator = makeCoordinator();
    return coordinator;
  };

  return {
    storage,
    upstreamCalls,
    workerFetch,
    getCoordinator: () => coordinator,
    restartCoordinator,
    clearEdgeCache: () => edgeCache.clear(),
  };
}

test('R6 P2-1 [1]: huge Retry-After values enter persisted BLOCKED state and client never tells users to manually refresh', async () => {
  for (const hugeRetryAfter of ['9007199254741', '99999999999999999999999']) {
    const clock = createFakeClock();
    const harness = createOfflineHarness({
      clock,
      onUpstream: async () =>
        new Response('Too many requests', {
          status: 429,
          headers: { 'Retry-After': hugeRetryAfter },
        }),
    });

    const clientRes = await fetchMapAndServersClient(
      { sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      { fetchImpl: harness.workerFetch, now: clock.now },
    );

    assert.equal(clientRes.live, false);
    assert.equal(clientRes.autoRetryPaused, true);
    assert.equal(clientRes.manualRecoveryRequired, true);
    assert.equal(clientRes.retryAfterSec, undefined);
    assert.match(clientRes.error ?? '', /当前不会自动重试/);
    assert.match(clientRes.error ?? '', /手动刷新无法解除/);
    assert.match(clientRes.error ?? '', /管理员|人工恢复/);
    assert.equal((clientRes.error ?? '').includes('请稍后手动刷新'), false);

    // Persisted storage remains blocked with exact shape.
    assert.deepEqual(harness.storage.map.get('upstream_cooldown_until'), { blocked: true, untilMs: 0 });
    assert.equal(harness.upstreamCalls.length, 1);

    // Restart DO and verify client manual refresh cannot bypass persisted BLOCKED state.
    harness.restartCoordinator();
    clock.advance(7 * 86_400_000);
    const afterRestart = await fetchMapAndServersClient(
      { sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      { fetchImpl: harness.workerFetch, now: clock.now },
    );
    assert.equal(afterRestart.live, false);
    assert.equal(afterRestart.manualRecoveryRequired, true);
    assert.equal(afterRestart.autoRetryPaused, true);
    assert.equal((afterRestart.error ?? '').includes('请稍后手动刷新'), false);
    assert.equal(harness.upstreamCalls.length, 1, 'Restart + manual refresh must make zero upstream calls');
  }
});

test('R6 P2-1 [2]: valid 48h Retry-After is NOT shortened, survives restart, and does NOT set manualRecoveryRequired', async () => {
  const clock = createFakeClock();
  const fortyEightHoursSec = 48 * 3600;
  let shouldReturnOk = false;

  const harness = createOfflineHarness({
    clock,
    onUpstream: async (urlStr) => {
      if (!shouldReturnOk) {
        return new Response('Rate limited', {
          status: 429,
          headers: { 'Retry-After': String(fortyEightHoursSec) },
        });
      }
      if (urlStr.includes('/maprotation')) {
        return new Response(JSON.stringify(validMapPayload()), { status: 200 });
      }
      return new Response(JSON.stringify(validServersPayload()), { status: 200 });
    },
  });

  const first = await fetchMapAndServersClient(
    { sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    { fetchImpl: harness.workerFetch, now: clock.now },
  );
  assert.equal(first.live, false);
  assert.equal(first.autoRetryPaused, true);
  assert.equal(first.manualRecoveryRequired, undefined);
  assert.deepEqual(harness.storage.map.get('upstream_cooldown_until'), {
    blocked: false,
    untilMs: clock.now() + fortyEightHoursSec * 1000,
  });

  // After DO restart + 47h59m elapsed, cooldown is still active (NOT shortened to 24h or 1h).
  harness.restartCoordinator();
  clock.advance((fortyEightHoursSec - 60) * 1000);
  shouldReturnOk = true;

  const stillBlocked = await harness.workerFetch(`${FAKE_SHARED_PROXY_URL}/maprotation`);
  assert.equal(stillBlocked.status, 503);
  assert.equal(stillBlocked.headers.get('Retry-After'), '60');
  const stillBlockedBody = await stillBlocked.json();
  assert.equal(stillBlockedBody.manualRecoveryRequired, undefined);
  assert.equal(harness.upstreamCalls.length, 1);

  // Only after the full 48h expires does upstream succeed.
  clock.advance(60 * 1000);
  const recovered = await fetchMapAndServersClient(
    { sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    { fetchImpl: harness.workerFetch, now: clock.now },
  );
  assert.equal(recovered.live, true);
  assert.equal(harness.upstreamCalls.length, 3);
});

test('R6 P2-1 [3]: sanitizeAlsError and dual-route merge prioritize manualRecoveryRequired with expired cache wording', async () => {
  const expiredBlocked = sanitizeAlsError(
    503,
    { 'X-ALS-Cache-State': 'expired', 'Retry-After': String(MAX_CLIENT_RETRY_AFTER_SEC) },
    { error: 'Upstream service busy', cacheState: 'expired', manualRecoveryRequired: true },
  );
  assert.equal(expiredBlocked.cacheState, 'expired');
  assert.equal(expiredBlocked.autoRetryPaused, true);
  assert.equal(expiredBlocked.manualRecoveryRequired, true);
  assert.equal(expiredBlocked.retryAfterSec, undefined);
  assert.match(expiredBlocked.error, /缓存已过期/);
  assert.match(expiredBlocked.error, /手动刷新无法解除/);
  assert.equal(expiredBlocked.error.includes('请稍后手动刷新'), false);

  // Dual-route precedence: manualRecoveryRequired wins over normal 503 excessive Retry-After in either order.
  for (const mapIsBlocked of [true, false]) {
    const res = await fetchMapAndServersClient(
      { sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        fetchImpl: async (url) => {
          const isMap = String(url).includes('/maprotation');
          if ((mapIsBlocked && isMap) || (!mapIsBlocked && !isMap)) {
            return new Response(
              JSON.stringify({ code: 'UPSTREAM_RATE_LIMITED', manualRecoveryRequired: true, retryAfter: 86400 }),
              { status: 503, headers: { 'Retry-After': '86400', 'X-ALS-Cache-State': 'expired' } },
            );
          }
          return new Response(
            JSON.stringify({ code: 'UPSTREAM_RATE_LIMITED', retryAfter: 86400 }),
            { status: 503, headers: { 'Retry-After': '86400', 'X-ALS-Cache-State': 'unavailable' } },
          );
        },
      },
    );
    assert.equal(res.live, false);
    assert.equal(res.manualRecoveryRequired, true);
    assert.equal(res.autoRetryPaused, true);
    assert.equal((res.error ?? '').includes('请稍后手动刷新'), false);
  }
});

test('R6 P2-1 [4]: unauthorized HTTP calls and query flags cannot clear persisted BLOCKED state', async () => {
  const clock = createFakeClock();
  const harness = createOfflineHarness({
    clock,
    onUpstream: async () =>
      new Response('Blocked', {
        status: 429,
        headers: { 'Retry-After': '99999999999999999999999' },
      }),
  });

  // Trigger BLOCKED state.
  const initResp = await harness.workerFetch(`${FAKE_SHARED_PROXY_URL}/maprotation`);
  assert.equal(initResp.status, 503);
  assert.equal((await initResp.json()).manualRecoveryRequired, true);
  assert.equal(harness.upstreamCalls.length, 1);

  const probes = [
    [`${FAKE_SHARED_PROXY_URL}/maprotation`, { method: 'POST' }, 405],
    [`${FAKE_SHARED_PROXY_URL}/servers`, { method: 'DELETE' }, 405],
    [`${FAKE_SHARED_PROXY_URL}/admin`, { method: 'GET' }, 404],
    [`${FAKE_SHARED_PROXY_URL}/admin/clear-cooldown`, { method: 'POST' }, 405],
    [`${FAKE_SHARED_PROXY_URL}/admin/clear-cooldown`, { method: 'GET' }, 404],
    [`${FAKE_SHARED_PROXY_URL}/maprotation?clear=1`, { method: 'GET' }, 400],
    [`${FAKE_SHARED_PROXY_URL}/maprotation`, { method: 'GET', headers: { Origin: 'https://evil.example.invalid' } }, 403],
  ];

  for (const [url, init, expectedStatus] of probes) {
    const resp = await harness.workerFetch(url, init);
    assert.equal(resp.status, expectedStatus, `Unexpected status for ${init.method} ${url}`);
  }

  assert.equal(harness.upstreamCalls.length, 1, 'Unauthorized probes must never call upstream');
  assert.deepEqual(harness.storage.map.get('upstream_cooldown_until'), { blocked: true, untilMs: 0 });
});
