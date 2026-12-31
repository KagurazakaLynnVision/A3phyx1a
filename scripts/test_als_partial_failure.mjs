import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_AUTO_RETRY_AFTER_SEC,
  fetchMapAndServersClient,
} from '../src/lib/alsSharedClient.ts';

const FAKE_SHARED_PROXY_URL = 'https://mock-shared-als.example.invalid';
const FAKE_PERSONAL_KEY = 'FAKE_PERSONAL_ALS_KEY_OFFLINE_ONLY_112233';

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

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hangingFetch(init, onSignal) {
  return new Promise((_resolve, reject) => {
    if (onSignal) onSignal(init.signal);
    if (init.signal?.aborted) {
      reject(new Error('already aborted'));
      return;
    }
    init.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
}

test('T1: ordering counterexample A — /maprotation 429 resolves first, then /servers network rejects (preserves 429 backoff & metadata)', async () => {
  const calls = [];
  const res = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    {
      timeoutMs: 2000,
      fetchImpl: async (url, init = {}) => {
        const pathname = new URL(String(url)).pathname;
        assert.equal(init.method, 'GET');
        calls.push(pathname);
        if (pathname === '/maprotation') {
          await delay(5);
          return new Response(JSON.stringify({ error: 'rate limited' }), {
            status: 429,
            headers: {
              'Retry-After': '45',
              'X-ALS-Cache-State': 'expired',
              'X-ALS-Last-Fetched-At': '2026-12-30T08:00:00Z',
            },
          });
        }
        await delay(25);
        throw new Error('ECONNRESET');
      },
    },
  );

  assert.deepEqual([...calls].sort(), ['/maprotation', '/servers'], 'Must issue strictly 1 GET per route (no auto-retry)');
  assert.equal(res.live, false);
  assert.equal(res.retryAfterSec, 45);
  assert.equal(res.autoRetryPaused, undefined);
  assert.equal(res.cacheState, 'expired');
  assert.equal(res.lastFetchedAt, '2026-12-30T08:00:00.000Z');
  assert.match(res.error ?? '', /请约 45 秒后手动重试/);
});

test('T2: ordering counterexample B — /servers 429 resolves first, then /maprotation network rejects (preserves 429 backoff)', async () => {
  const calls = [];
  const res = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    {
      timeoutMs: 2000,
      fetchImpl: async (url, init = {}) => {
        const pathname = new URL(String(url)).pathname;
        assert.equal(init.method, 'GET');
        calls.push(pathname);
        if (pathname === '/servers') {
          await delay(5);
          return new Response('{}', {
            status: 429,
            headers: { 'Retry-After': '60' },
          });
        }
        await delay(25);
        throw new Error('socket hang up');
      },
    },
  );

  assert.deepEqual([...calls].sort(), ['/maprotation', '/servers']);
  assert.equal(res.live, false);
  assert.equal(res.retryAfterSec, 60);
  assert.equal(res.cacheState, 'unavailable');
  assert.match(res.error ?? '', /请约 60 秒后手动重试/);
});

test('T3: timeout counterexample — one route resolves 429, sibling hangs until timeoutMs (both orders, bounded <= timeoutMs, preserves 429)', async () => {
  for (const rateLimitedRoute of ['/maprotation', '/servers']) {
    const calls = [];
    let hangingSignal = null;
    const startedAt = Date.now();
    const res = await fetchMapAndServersClient(
      { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        timeoutMs: 80,
        fetchImpl: (url, init = {}) => {
          const pathname = new URL(String(url)).pathname;
          calls.push(pathname);
          if (pathname === rateLimitedRoute) {
            return delay(5).then(
              () =>
                new Response('{}', {
                  status: 429,
                  headers: {
                    'Retry-After': '45',
                    'X-ALS-Cache-State': 'expired',
                    'X-ALS-Last-Fetched-At': '2026-12-30T08:00:00Z',
                  },
                }),
            );
          }
          return hangingFetch(init, (sig) => {
            hangingSignal = sig;
          });
        },
      },
    );
    const elapsedMs = Date.now() - startedAt;
    assert.deepEqual([...calls].sort(), ['/maprotation', '/servers']);
    assert.equal(res.live, false);
    assert.equal(res.retryAfterSec, 45, `429 Retry-After lost on timeout when ${rateLimitedRoute} returned 429`);
    assert.equal(res.cacheState, 'expired');
    assert.equal(res.lastFetchedAt, '2026-12-30T08:00:00.000Z');
    assert.ok(hangingSignal?.aborted, 'Hanging sibling must be aborted at timeout');
    assert.ok(elapsedMs < 500, `Timeout must stay bounded, took ${elapsedMs}ms`);
  }
});

test('T4: excessive Retry-After (autoRetryPaused) aborts hanging sibling early without waiting for 12s timeout (both orders)', async () => {
  for (const rateLimitedRoute of ['/maprotation', '/servers']) {
    const calls = [];
    let hangingSignal = null;
    const startedAt = Date.now();
    const res = await fetchMapAndServersClient(
      { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        timeoutMs: 5000,
        fetchImpl: (url, init = {}) => {
          const pathname = new URL(String(url)).pathname;
          calls.push(pathname);
          if (pathname === rateLimitedRoute) {
            return delay(5).then(
              () =>
                new Response('{}', {
                  status: 429,
                  headers: {
                    'Retry-After': String(MAX_AUTO_RETRY_AFTER_SEC + 100),
                    'X-ALS-Cache-State': 'expired',
                  },
                }),
            );
          }
          return hangingFetch(init, (sig) => {
            hangingSignal = sig;
          });
        },
      },
    );
    const elapsedMs = Date.now() - startedAt;
    assert.deepEqual([...calls].sort(), ['/maprotation', '/servers']);
    assert.equal(res.live, false);
    assert.equal(res.autoRetryPaused, true);
    assert.equal(res.retryAfterSec, undefined);
    assert.equal(res.cacheState, 'expired');
    assert.match(res.error ?? '', /当前不会自动重试/);
    assert.ok(hangingSignal?.aborted, 'Hanging sibling must be aborted early on autoRetryPaused');
    assert.ok(elapsedMs < 500, `Should abort early instead of waiting 5000ms, took ${elapsedMs}ms`);
  }
});

test('T5: body-only 429 retryAfter/cacheState/lastFetchedAt preserved when sibling rejects or times out', async () => {
  for (const siblingMode of ['reject', 'timeout']) {
    const calls = [];
    const res = await fetchMapAndServersClient(
      { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        timeoutMs: 80,
        fetchImpl: (url, init = {}) => {
          const pathname = new URL(String(url)).pathname;
          calls.push(pathname);
          if (pathname === '/maprotation') {
            return delay(5).then(
              () =>
                new Response(
                  JSON.stringify({
                    retryAfter: 35,
                    cacheState: 'expired',
                    lastFetchedAt: '2026-12-30T08:00:00Z',
                  }),
                  { status: 429, headers: { 'Content-Type': 'application/json' } },
                ),
            );
          }
          if (siblingMode === 'reject') {
            return delay(15).then(() => Promise.reject(new Error('network down')));
          }
          return hangingFetch(init);
        },
      },
    );
    assert.deepEqual([...calls].sort(), ['/maprotation', '/servers']);
    assert.equal(res.live, false);
    assert.equal(res.retryAfterSec, 35, `Body-only retryAfter lost on sibling ${siblingMode}`);
    assert.equal(res.cacheState, 'expired');
    assert.equal(res.lastFetchedAt, '2026-12-30T08:00:00.000Z');
  }
});

test('T6: stalled 429 response body (.json never resolves) still stays bounded <= timeoutMs, cancels body, and keeps header Retry-After', async () => {
  let cancelCount = 0;
  let hangingSignal = null;
  const startedAt = Date.now();
  const res = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    {
      timeoutMs: 80,
      fetchImpl: (url, init = {}) => {
        const pathname = new URL(String(url)).pathname;
        if (pathname === '/maprotation') {
          return delay(5).then(() => ({
            ok: false,
            status: 429,
            headers: new Headers({ 'Retry-After': '30', 'X-ALS-Cache-State': 'expired' }),
            body: {
              cancel: async () => {
                cancelCount += 1;
              },
            },
            json: () => new Promise(() => {}),
          }));
        }
        return hangingFetch(init, (sig) => {
          hangingSignal = sig;
        });
      },
    },
  );
  const elapsedMs = Date.now() - startedAt;
  assert.equal(res.live, false);
  assert.equal(res.retryAfterSec, 30);
  assert.equal(res.cacheState, 'expired');
  assert.equal(cancelCount, 1, 'Stalled unread 429 body must be cancelled on timeout');
  assert.ok(hangingSignal?.aborted);
  assert.ok(elapsedMs < 500, `Stalled body must not exceed timeoutMs, took ${elapsedMs}ms`);
});

test('T7: unread 200 OK sibling body is cancelled when the other route network-rejects or times out (both orders)', async () => {
  for (const okRoute of ['/maprotation', '/servers']) {
    for (const failMode of ['reject', 'timeout']) {
      let cancelCount = 0;
      let siblingSignal = null;
      const res = await fetchMapAndServersClient(
        { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
        {
          timeoutMs: 80,
          fetchImpl: (url, init = {}) => {
            const pathname = new URL(String(url)).pathname;
            if (pathname === okRoute) {
              return delay(5).then(() => ({
                ok: true,
                status: 200,
                headers: new Headers(),
                body: {
                  cancel: async () => {
                    cancelCount += 1;
                  },
                },
                json: async () => {
                  throw new Error('Unread 200 body must not be parsed after sibling failure');
                },
              }));
            }
            if (failMode === 'reject') {
              return delay(15).then(() => Promise.reject(new Error('ECONNRESET')));
            }
            return hangingFetch(init, (sig) => {
              siblingSignal = sig;
            });
          },
        },
      );
      assert.equal(res.live, false);
      assert.equal(res.cacheState, 'unavailable');
      assert.equal(cancelCount, 1, `Unread 200 body leaked (okRoute=${okRoute}, failMode=${failMode})`);
      if (failMode === 'timeout') {
        assert.ok(siblingSignal?.aborted);
      }
    }
  }
});

test('T8: immediate network reject on one route aborts still-pending sibling early (both orders, no 12s hang)', async () => {
  for (const rejectRoute of ['/maprotation', '/servers']) {
    let siblingSignal = null;
    const startedAt = Date.now();
    const res = await fetchMapAndServersClient(
      { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        timeoutMs: 5000,
        fetchImpl: (url, init = {}) => {
          const pathname = new URL(String(url)).pathname;
          if (pathname === rejectRoute) {
            return Promise.reject(new Error('network reset'));
          }
          return hangingFetch(init, (sig) => {
            siblingSignal = sig;
          });
        },
      },
    );
    const elapsedMs = Date.now() - startedAt;
    assert.equal(res.live, false);
    assert.ok(siblingSignal?.aborted, `Pending sibling must be aborted when ${rejectRoute} rejects`);
    assert.ok(elapsedMs < 500, `Should abort early instead of waiting 5000ms, took ${elapsedMs}ms`);
  }
});

test('T9: P2 regression — staggered dual HTTP failure still waits within timeout and picks stricter backoff in both orders', async () => {
  // 502 arrives at 5ms, 429(Retry-After: 45) arrives at 25ms -> must NOT abort 429 early
  for (const fast502Route of ['/maprotation', '/servers']) {
    const calls = [];
    const res = await fetchMapAndServersClient(
      { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        timeoutMs: 2000,
        fetchImpl: async (url) => {
          const pathname = new URL(String(url)).pathname;
          calls.push(pathname);
          if (pathname === fast502Route) {
            await delay(5);
            return new Response('{}', { status: 502 });
          }
          await delay(25);
          return new Response('{}', {
            status: 429,
            headers: { 'Retry-After': '45', 'X-ALS-Cache-State': 'expired' },
          });
        },
      },
    );
    assert.deepEqual([...calls].sort(), ['/maprotation', '/servers']);
    assert.equal(res.live, false);
    assert.equal(res.retryAfterSec, 45);
    assert.equal(res.cacheState, 'expired');
  }

  // 429(15s) arrives at 5ms, 503(60s) arrives at 25ms -> picks 60s
  const res60 = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    {
      timeoutMs: 2000,
      fetchImpl: async (url) => {
        if (String(url).includes('/maprotation')) {
          await delay(5);
          return new Response('{}', { status: 429, headers: { 'Retry-After': '15' } });
        }
        await delay(25);
        return new Response('{}', { status: 503, headers: { 'Retry-After': '60' } });
      },
    },
  );
  assert.equal(res60.retryAfterSec, 60);
});

test('T10: non-cooperative fetch ignoring signal still respects timeoutMs, no secret leaks, and normal 200+200 succeeds', async () => {
  // 1. Non-cooperative fetch ignoring AbortSignal still resolves at timeoutMs and cancels late unread body
  let lateCancelCount = 0;
  const startedAt = Date.now();
  const nonCoopRes = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: FAKE_PERSONAL_KEY, sharedAlsProxyUrl: '' },
    {
      timeoutMs: 60,
      fetchImpl: (url) => {
        if (String(url).includes('/maprotation')) {
          return delay(5).then(
            () =>
              new Response(JSON.stringify({ error: `leak ${FAKE_PERSONAL_KEY}` }), {
                status: 429,
                headers: { 'Retry-After': '22' },
              }),
          );
        }
        // Ignores signal and resolves late after timeoutMs
        return delay(140).then(() => ({
          ok: true,
          status: 200,
          headers: new Headers(),
          body: {
            cancel: async () => {
              lateCancelCount += 1;
            },
          },
          json: async () => validServersPayload(),
        }));
      },
    },
  );
  const elapsedMs = Date.now() - startedAt;
  assert.equal(nonCoopRes.live, false);
  assert.equal(nonCoopRes.retryAfterSec, 22);
  assert.equal((nonCoopRes.error ?? '').includes(FAKE_PERSONAL_KEY), false);
  assert.ok(elapsedMs < 130, `Non-cooperative fetch must still respect timeoutMs, took ${elapsedMs}ms`);
  await delay(100);
  assert.equal(lateCancelCount, 1, 'Late-resolving unread response body must be cancelled');

  // 2. Normal 200 + 200 happy path
  const okRes = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    {
      timeoutMs: 2000,
      fetchImpl: async (url) => {
        if (String(url).includes('/maprotation')) {
          return new Response(JSON.stringify(validMapPayload()), { status: 200 });
        }
        return new Response(JSON.stringify(validServersPayload()), { status: 200 });
      },
    },
  );
  assert.equal(okRes.live, true);
  assert.equal(okRes.cacheState, 'fresh');
  assert.equal(okRes.maps.length, 3);
  assert.equal(okRes.servers.length, 3);
});

test('T11: AbortSignal.timeout absent, external signal abort (with & without prior 429), and stalled 200 .json() body stay bounded & clean', async () => {
  const originalTimeout = AbortSignal.timeout;
  try {
    Object.defineProperty(AbortSignal, 'timeout', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    // 1. External signal aborts immediately while both fetches are pending (synchronous fetchImpl registration)
    const ext1 = new AbortController();
    const extSignals = [];
    const extPromise = fetchMapAndServersClient(
      { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        timeoutMs: 5000,
        signal: ext1.signal,
        fetchImpl: (_url, init = {}) =>
          hangingFetch(init, (sig) => {
            extSignals.push(sig);
          }),
      },
    );
    ext1.abort();
    const extRes1 = await extPromise;
    assert.equal(extRes1.live, false);
    assert.equal(extSignals.length, 2);
    assert.equal(extSignals.every((s) => s.aborted === true), true);

    // 2. External signal aborts AFTER /maprotation already returned 429 -> aborts sibling & preserves 429
    const ext2 = new AbortController();
    let srvSignal = null;
    const extPromise2 = fetchMapAndServersClient(
      { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        timeoutMs: 5000,
        signal: ext2.signal,
        fetchImpl: (url, init = {}) => {
          if (String(url).includes('/maprotation')) {
            return delay(5).then(
              () => new Response('{}', { status: 429, headers: { 'Retry-After': '50' } }),
            );
          }
          return hangingFetch(init, (sig) => {
            srvSignal = sig;
          });
        },
      },
    );
    await delay(20);
    ext2.abort();
    const extRes2 = await extPromise2;
    assert.equal(extRes2.live, false);
    assert.equal(extRes2.retryAfterSec, 50);
    assert.ok(srvSignal?.aborted);

    // 3. Both 200 OK, but one .json() stalls forever -> bounded by timeoutMs and cancels both unread bodies
    let cancelCount = 0;
    const startedAt = Date.now();
    const stalled200 = await fetchMapAndServersClient(
      { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        timeoutMs: 60,
        fetchImpl: (url) => {
          const isMap = String(url).includes('/maprotation');
          return Promise.resolve({
            ok: true,
            status: 200,
            headers: new Headers(),
            body: {
              cancel: async () => {
                cancelCount += 1;
              },
            },
            json: isMap ? () => new Promise(() => {}) : async () => validServersPayload(),
          });
        },
      },
    );
    const elapsedMs = Date.now() - startedAt;
    assert.equal(stalled200.live, false);
    assert.ok(cancelCount >= 1, 'Stalled 200 body must be cancelled on timeout');
    assert.ok(elapsedMs < 300, `Stalled 200 .json() must stay bounded, took ${elapsedMs}ms`);
  } finally {
    Object.defineProperty(AbortSignal, 'timeout', {
      value: originalTimeout,
      configurable: true,
      writable: true,
    });
  }
});
