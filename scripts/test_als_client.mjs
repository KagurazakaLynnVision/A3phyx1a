import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  ALS_ATTRIBUTION_TEXT,
  ALS_ATTRIBUTION_URL,
  DEFAULT_SHARED_ALS_PROXY_URL,
  SHARED_ALS_CONFIRMED_ENDPOINTS,
  buildChannelEndpoints,
} from '../src/config/endpoints.ts';
import {
  MAX_AUTO_RETRY_AFTER_SEC,
  adjustRemainingSeconds,
  computeCacheAgeSeconds,
  fetchMapAndServersClient,
  normalizeIsoTimestamp,
  normalizeProxyBaseUrl,
  parseServerAgeSeconds,
  remainingFromServerAge,
  resolveAlsMapServerSource,
  sanitizeAlsError,
} from '../src/lib/alsSharedClient.ts';
import {
  AlsRateLimitCoordinator,
  COORDINATOR_SINGLETON_NAME,
  IpRateLimiter,
  createAlsProxyHandler,
} from '../worker/als-proxy.js';

const FAKE_CUSTOM_PROXY_URL = 'https://mock-custom-proxy.example.invalid';
const FAKE_SHARED_PROXY_URL = 'https://mock-shared-als.example.invalid';
const FAKE_PERSONAL_KEY = 'FAKE_PERSONAL_ALS_KEY_OFFLINE_ONLY_112233';
const FAKE_BACKEND_SECRET = 'FAKE_BACKEND_ALS_SECRET_OFFLINE_ONLY_998877';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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
    ApexOauth_Crossplay: { Tokyo: { Status: 'SLOW', ResponseTime: 96 } },
  };
}

function createFakeClock(startMs = 1_767_100_000_000) {
  let currentMs = startMs;
  return {
    now: () => currentMs,
    advance: (deltaMs) => {
      currentMs += deltaMs;
      return currentMs;
    },
  };
}

function createOfflineWorkerFetch({ clock, onUpstream, enableNews = 'false' }) {
  const storageMap = new Map();
  const storage = {
    async get(k) {
      const v = storageMap.get(k);
      return v === undefined ? undefined : structuredClone(v);
    },
    async put(k, v) {
      storageMap.set(k, structuredClone(v));
    },
  };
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
    assert.equal(urlStr.includes(FAKE_BACKEND_SECRET), false, 'Upstream URL leaked backend secret');
    assert.equal(new URL(urlStr).searchParams.has('auth'), false, 'Upstream URL must never carry ?auth=');
    upstreamCalls.push({ url: urlStr, headers: new Headers(init.headers || {}) });
    return onUpstream(urlStr, init);
  };

  const coordinator = new AlsRateLimitCoordinator(
    { storage, blockConcurrencyWhile: async (fn) => fn() },
    {
      ALS_API_KEY: FAKE_BACKEND_SECRET,
      ALS_AUTH_MODE: 'header',
      ALS_ENABLE_NEWS: enableNews,
      __alsDeps: { now: clock.now, fetchImpl: mockUpstreamFetch, logger: () => {} },
    },
  );

  const handler = createAlsProxyHandler({
    now: clock.now,
    cache,
    logger: () => {},
    ipLimiter: new IpRateLimiter(),
  });

  const env = {
    ALS_API_KEY: FAKE_BACKEND_SECRET,
    ALS_AUTH_MODE: 'header',
    ALS_ENABLE_NEWS: enableNews,
    ALLOWED_ORIGINS: 'http://localhost:5173',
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

  const clientRequests = [];
  const workerFetch = async (url, init = {}) => {
    const urlStr = String(url);
    const req = new Request(urlStr, init);
    clientRequests.push(req);
    const pending = [];
    const resp = await handler.fetch(req, env, { waitUntil: (p) => pending.push(p) });
    await Promise.all(pending);
    return resp;
  };

  return { workerFetch, clientRequests, upstreamCalls };
}

test('Client 1: default shared ALS proxy is disabled, endpoints are strictly /maprotation & /servers, attribution & channel isolation hold', () => {
  assert.equal(DEFAULT_SHARED_ALS_PROXY_URL, '');
  assert.deepEqual([...SHARED_ALS_CONFIRMED_ENDPOINTS], ['/maprotation', '/servers']);
  assert.equal(SHARED_ALS_CONFIRMED_ENDPOINTS.includes('/news'), false);
  assert.equal(SHARED_ALS_CONFIRMED_ENDPOINTS.includes('/bridge'), false);
  assert.equal(ALS_ATTRIBUTION_TEXT, 'Data provided by Apex Legends Status');
  assert.equal(ALS_ATTRIBUTION_URL, 'https://apexlegendsstatus.com/');

  // Update/preset/news endpoints are driven strictly by updateChannel + workerUrl, never sharedAlsProxyUrl.
  const defaultEps = buildChannelEndpoints('jsdelivr', '');
  assert.ok(defaultEps.appManifestUrl.startsWith('https://cdn.jsdelivr.net/'));
  assert.ok(defaultEps.newsUrl.startsWith('https://cdn.jsdelivr.net/'));
  assert.equal(defaultEps.appManifestUrl.includes(FAKE_SHARED_PROXY_URL), false);
});

test('Client 2: source priority strictly enforces custom proxy > personal Key > shared proxy > demo and rejects unsafe proxy URLs', () => {
  assert.deepEqual(
    resolveAlsMapServerSource({
      workerUrl: `${FAKE_CUSTOM_PROXY_URL}/`,
      alsApiKey: FAKE_PERSONAL_KEY,
      sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL,
    }),
    { mode: 'custom-proxy', baseUrl: FAKE_CUSTOM_PROXY_URL },
  );

  assert.deepEqual(
    resolveAlsMapServerSource({
      workerUrl: '',
      alsApiKey: `  ${FAKE_PERSONAL_KEY}  `,
      sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL,
    }),
    { mode: 'personal-key', apiKey: FAKE_PERSONAL_KEY },
  );

  assert.deepEqual(
    resolveAlsMapServerSource({
      workerUrl: '',
      alsApiKey: '',
      sharedAlsProxyUrl: `${FAKE_SHARED_PROXY_URL}///`,
    }),
    { mode: 'shared-proxy', baseUrl: FAKE_SHARED_PROXY_URL },
  );

  assert.deepEqual(
    resolveAlsMapServerSource({ workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: '' }),
    { mode: 'demo' },
  );

  // Unsafe URLs must be rejected and never selected.
  assert.equal(normalizeProxyBaseUrl('javascript:alert(1)'), '');
  assert.equal(normalizeProxyBaseUrl('ftp://mock.example.invalid'), '');
  assert.equal(normalizeProxyBaseUrl(`https://user:${FAKE_PERSONAL_KEY}@mock.example.invalid`), '');
  assert.equal(normalizeProxyBaseUrl(`${FAKE_SHARED_PROXY_URL}?auth=${FAKE_PERSONAL_KEY}`), '');
  assert.equal(normalizeProxyBaseUrl(`${FAKE_SHARED_PROXY_URL}#frag`), '');
  assert.deepEqual(
    resolveAlsMapServerSource({
      workerUrl: '',
      alsApiKey: '',
      sharedAlsProxyUrl: `${FAKE_SHARED_PROXY_URL}?auth=${FAKE_PERSONAL_KEY}`,
    }),
    { mode: 'demo' },
  );
});

test('Client 3: demo mode makes zero network requests; personal-key mode sends Authorization header (never query key)', async () => {
  let called = 0;
  const demoRes = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: '' },
    {
      fetchImpl: async () => {
        called += 1;
        throw new Error('Demo mode must never call fetch');
      },
    },
  );
  assert.equal(called, 0);
  assert.equal(demoRes.live, false);
  assert.equal(demoRes.sourceMode, 'demo');
  assert.equal(demoRes.cacheState, 'unavailable');
  assert.ok(demoRes.maps.length > 0);

  const seen = [];
  const personalRes = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: FAKE_PERSONAL_KEY, sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    {
      fetchImpl: async (url, init = {}) => {
        const urlStr = String(url);
        const headers = new Headers(init.headers || {});
        assert.equal(urlStr.includes(FAKE_PERSONAL_KEY), false, 'Personal key must never appear in URL');
        assert.equal(new URL(urlStr).searchParams.has('auth'), false, 'Personal key must never use auth query param');
        assert.equal(headers.get('authorization'), FAKE_PERSONAL_KEY);
        assert.equal(init.cache, 'no-store');
        seen.push(urlStr);
        if (urlStr.includes('/maprotation')) {
          return new Response(JSON.stringify(validMapPayload()), { status: 200 });
        }
        return new Response(JSON.stringify(validServersPayload()), { status: 200 });
      },
    },
  );
  assert.equal(personalRes.live, true);
  assert.equal(personalRes.sourceMode, 'personal-key');
  assert.equal(personalRes.cacheState, 'fresh');
  assert.deepEqual(seen.sort(), [
    'https://api.mozambiquehe.re/maprotation?version=2',
    'https://api.mozambiquehe.re/servers',
  ]);
});

test('Client 4: X-ALS-Fetched-At deducts elapsed cache age from countdown and clamps at 0', () => {
  const nowMs = Date.parse('2026-12-30T08:10:00.000Z');
  assert.equal(computeCacheAgeSeconds('2026-12-30T08:07:55.000Z', nowMs), 125);
  assert.equal(computeCacheAgeSeconds('2026-12-30T08:15:00.000Z', nowMs), 0);
  assert.equal(computeCacheAgeSeconds('not-a-date', nowMs), 0);
  assert.equal(adjustRemainingSeconds(1800, '2026-12-30T08:07:55.000Z', nowMs), 1675);
  assert.equal(adjustRemainingSeconds(60, '2026-12-30T08:07:55.000Z', nowMs), 0);
  assert.equal(adjustRemainingSeconds(-5, '2026-12-30T08:07:55.000Z', nowMs), 0);
});

test('Client 5: sanitized 429/503/401 errors preserve expired/unavailable + Retry-After + lastFetchedAt with zero secret leakage', () => {
  const expired = sanitizeAlsError(
    429,
    {
      'X-ALS-Cache-State': 'expired',
      'Retry-After': '45',
      'X-ALS-Last-Fetched-At': '2026-12-30T08:00:00.000Z',
    },
    { error: `raw upstream leak ${FAKE_PERSONAL_KEY} ${FAKE_SHARED_PROXY_URL}` },
  );
  assert.equal(expired.cacheState, 'expired');
  assert.equal(expired.retryAfterSec, 45);
  assert.equal(expired.lastFetchedAt, '2026-12-30T08:00:00.000Z');
  assert.match(expired.error, /缓存已过期/);
  assert.match(expired.error, /45 秒/);
  assert.equal(expired.error.includes(FAKE_PERSONAL_KEY), false);
  assert.equal(expired.error.includes(FAKE_SHARED_PROXY_URL), false);

  const unavailable = sanitizeAlsError(
    503,
    { 'X-ALS-Cache-State': 'unavailable', 'Retry-After': '12' },
    { message: `leaked ${FAKE_BACKEND_SECRET}` },
  );
  assert.equal(unavailable.cacheState, 'unavailable');
  assert.equal(unavailable.retryAfterSec, 12);
  assert.match(unavailable.error, /限流|频繁|不可用/);
  assert.equal(unavailable.error.includes(FAKE_BACKEND_SECRET), false);

  const unauth = sanitizeAlsError(401, null, { Error: `Invalid key ${FAKE_PERSONAL_KEY}` });
  assert.equal(unauth.cacheState, 'unavailable');
  assert.match(unauth.error, /鉴权失败/);
  assert.equal(unauth.error.includes(FAKE_PERSONAL_KEY), false);
});

test('Client 6: end-to-end offline mock integration with worker/als-proxy.js covers X-ALS-Fetched-At deduction, cold 429 unavailable, expired 429, and /news disabled', async () => {
  const clock = createFakeClock(Date.parse('2026-12-30T08:00:00.000Z'));
  let upstreamMode = 'ok';

  const { workerFetch, clientRequests, upstreamCalls } = createOfflineWorkerFetch({
    clock,
    enableNews: 'false',
    onUpstream: async (urlStr) => {
      if (upstreamMode === '429') {
        return new Response(`Upstream 429 secret=${FAKE_BACKEND_SECRET}`, {
          status: 429,
          headers: { 'Retry-After': '18' },
        });
      }
      const u = new URL(urlStr);
      if (u.pathname === '/maprotation') {
        return new Response(JSON.stringify(validMapPayload({ br: { remainingSecs: 1800 }, ranked: { remainingSecs: 3600 }, ltm: { remainingSecs: 300 } })), { status: 200 });
      }
      if (u.pathname === '/servers') {
        return new Response(JSON.stringify(validServersPayload()), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    },
  });

  // 1. Fresh request via shared proxy
  const freshRes = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    { fetchImpl: workerFetch, now: () => clock.now() },
  );
  assert.equal(freshRes.live, true);
  assert.equal(freshRes.sourceMode, 'shared-proxy');
  assert.equal(freshRes.cacheState, 'fresh');
  assert.equal(freshRes.fetchedAt, '2026-12-30T08:00:00.000Z');
  assert.equal(freshRes.maps[0].remainingSeconds, 1800);
  assert.equal(freshRes.maps[2].remainingSeconds, 300);

  // Client must only call /maprotation and /servers, never /news or /bridge, and never send Authorization to proxy.
  assert.deepEqual(
    clientRequests.map((r) => new URL(r.url).pathname).sort(),
    ['/maprotation', '/servers'],
  );
  assert.deepEqual(clientRequests.map((r) => r.cache), ['no-store', 'no-store']);
  for (const r of clientRequests) {
    assert.equal(r.headers.get('authorization'), null);
  }

  // 2. Advance 25s (still within 60s cache TTL) -> Worker serves cached X-ALS-Fetched-At, client deducts 25s!
  clock.advance(25_000);
  const cachedRes = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    { fetchImpl: workerFetch, now: () => clock.now() },
  );
  assert.equal(cachedRes.live, true);
  assert.equal(cachedRes.sourceMode, 'shared-proxy');
  assert.equal(cachedRes.cacheState, 'fresh');
  assert.equal(cachedRes.maps[0].remainingSeconds, 1775);
  assert.equal(cachedRes.maps[1].remainingSeconds, 3575);
  assert.equal(cachedRes.maps[2].remainingSeconds, 275);
  assert.equal(upstreamCalls.length, 2, 'Edge cache hit must not trigger new upstream calls');

  // 3. Advance past 60s TTL -> upstream returns 429 -> Worker marks expired -> client surfaces expired + lastFetchedAt + sanitized error!
  clock.advance(40_000);
  upstreamMode = '429';
  const expiredRes = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    { fetchImpl: workerFetch, now: () => clock.now() },
  );
  assert.equal(expiredRes.live, false);
  assert.equal(expiredRes.sourceMode, 'shared-proxy');
  assert.equal(expiredRes.cacheState, 'expired');
  assert.equal(expiredRes.lastFetchedAt, '2026-12-30T08:00:00.000Z');
  assert.equal(expiredRes.retryAfterSec, 18);
  assert.match(expiredRes.error ?? '', /缓存已过期/);
  assert.equal((expiredRes.error ?? '').includes(FAKE_BACKEND_SECRET), false);

  // 4. Cold cache + upstream 429 -> Worker marks unavailable -> client surfaces unavailable + sanitized error!
  const coldClock = createFakeClock(Date.parse('2026-12-30T09:00:00.000Z'));
  const coldWorker = createOfflineWorkerFetch({
    clock: coldClock,
    enableNews: 'false',
    onUpstream: async () => new Response(`429 leak ${FAKE_BACKEND_SECRET}`, {
      status: 429,
      headers: { 'Retry-After': '9' },
    }),
  });
  const coldRes = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    { fetchImpl: coldWorker.workerFetch, now: () => coldClock.now() },
  );
  assert.equal(coldRes.live, false);
  assert.equal(coldRes.sourceMode, 'shared-proxy');
  assert.equal(coldRes.cacheState, 'unavailable');
  assert.equal(coldRes.retryAfterSec, 9);
  assert.equal((coldRes.error ?? '').includes(FAKE_BACKEND_SECRET), false);

  // 5. Confirm /news stays disabled on default Worker config with zero upstream calls
  const newsResp = await coldWorker.workerFetch(`${FAKE_SHARED_PROXY_URL}/news`);
  assert.equal(newsResp.status, 503);
  assert.equal((await newsResp.json()).code, 'ENDPOINT_UNVERIFIED_DISABLED');
});

test('Client 7: client wiring and Rust backend parity contract audit (tauriBridge, MapServerPage, SettingsModal, AlsApiKeyGuide, als.rs, lib.rs)', () => {
  const bridgeSrc = readFileSync(path.join(repoRoot, 'src/lib/tauriBridge.ts'), 'utf8');
  const mapPageSrc = readFileSync(path.join(repoRoot, 'src/pages/MapServerPage.tsx'), 'utf8');
  const settingsSrc = readFileSync(path.join(repoRoot, 'src/components/SettingsModal.tsx'), 'utf8');
  const guideSrc = readFileSync(path.join(repoRoot, 'src/components/AlsApiKeyGuide.tsx'), 'utf8');
  const alsRsSrc = readFileSync(path.join(repoRoot, 'src-tauri/src/als.rs'), 'utf8');
  const libRsSrc = readFileSync(path.join(repoRoot, 'src-tauri/src/lib.rs'), 'utf8');

  // tauriBridge wiring
  assert.match(bridgeSrc, /sharedAlsProxyUrl\?:\s*string/);
  assert.match(bridgeSrc, /sharedAlsProxyUrl:\s*DEFAULT_SHARED_ALS_PROXY_URL/);
  assert.match(bridgeSrc, /sharedProxyUrl:\s*settings\.sharedAlsProxyUrl\s*\?\?\s*''/);
  assert.match(bridgeSrc, /return fetchMapAndServersClient\(settings\)/);
  // searchPlayer must remain isolated from sharedAlsProxyUrl
  const searchPlayerBody = bridgeSrc.slice(bridgeSrc.indexOf('async searchPlayer('), bridgeSrc.indexOf('async getMatchHistory('));
  assert.equal(searchPlayerBody.includes('sharedAlsProxyUrl'), false);

  // MapServerPage wiring: reloads on sharedAlsProxyUrl, displays attribution & expired/unavailable states
  assert.match(mapPageSrc, /settings\.sharedAlsProxyUrl/);
  assert.match(mapPageSrc, /ALS_ATTRIBUTION_TEXT/);
  assert.match(mapPageSrc, /ALS_ATTRIBUTION_URL/);
  assert.match(mapPageSrc, /缓存已过期/);
  assert.match(mapPageSrc, /暂不可用/);
  assert.match(mapPageSrc, /共享代理/);

  // SettingsModal & AlsApiKeyGuide
  assert.match(settingsSrc, /sharedAlsProxyUrl/);
  assert.match(guideSrc, /sharedAlsProxyUrl:\s*''/);

  // Rust parity
  assert.match(libRsSrc, /shared_proxy_url:\s*Option<String>/);
  assert.match(alsRsSrc, /fn resolve_map_server_source/);
  assert.match(alsRsSrc, /X-ALS-Fetched-At/);
  assert.match(alsRsSrc, /X-ALS-Cache-State/);
  assert.match(alsRsSrc, /X-ALS-Last-Fetched-At/);
  assert.match(alsRsSrc, /header\("Authorization",\s*key\)/);
});

test('Client 8: fifth-candidate compatibility preserves Bolin, Heirloom/Pack Ledger, modal Escape focus, and NewsMetaPage isolation', () => {
  const settingsSrc = readFileSync(path.join(repoRoot, 'src/components/SettingsModal.tsx'), 'utf8');
  const bridgeSrc = readFileSync(path.join(repoRoot, 'src/lib/tauriBridge.ts'), 'utf8');
  const libRsSrc = readFileSync(path.join(repoRoot, 'src-tauri/src/lib.rs'), 'utf8');
  const newsPageSrc = readFileSync(path.join(repoRoot, 'src/pages/NewsMetaPage.tsx'), 'utf8');
  const wranglerSrc = readFileSync(path.join(repoRoot, 'worker/wrangler.toml'), 'utf8');

  // SettingsModal keeps dialog Escape/focus hook from fifth candidate
  assert.match(settingsSrc, /useModalEscape/);

  // tauriBridge keeps Bolin, Heirloom/Pack Ledger, and system utilization
  assert.match(bridgeSrc, /applyApoBolin/);
  assert.match(bridgeSrc, /clearApoBolin/);
  assert.match(bridgeSrc, /LegacyHeirloomState/);
  assert.match(bridgeSrc, /get_system_utilization/);

  // Rust lib.rs keeps Bolin, Pack Ledger, and system utilization commands registered
  assert.match(libRsSrc, /apply_apo_bolin/);
  assert.match(libRsSrc, /clear_apo_bolin/);
  assert.match(libRsSrc, /pack_ledger_get_state/);
  assert.match(libRsSrc, /get_system_utilization/);

  // NewsMetaPage stays isolated from sharedAlsProxyUrl
  assert.equal(newsPageSrc.includes('sharedAlsProxyUrl'), false);

  // Worker template keeps conservative defaults (news off, header auth, unenabled routes)
  assert.match(wranglerSrc, /ALS_ENABLE_NEWS\s*=\s*"false"/);
  assert.match(wranglerSrc, /ALS_AUTH_MODE\s*=\s*"header"/);
  assert.match(wranglerSrc, /workers_dev\s*=\s*false/);
});

test('Client 9: URL normalization rejects malformed hosts/ports/creds/whitespace and falls back cleanly to personal Key while preserving valid local/path proxies', () => {
  const httpsScheme = 'https://';
  const httpScheme = 'http://';
  for (const bad of [
    httpsScheme + '[',
    httpScheme + '[::1',
    httpsScheme + 'proxy.example.invalid:99999',
    httpsScheme + ':8080',
    httpsScheme + '@proxy.example.invalid',
    httpsScheme + `user:${FAKE_PERSONAL_KEY}@proxy.example.invalid`,
    httpsScheme + 'proxy.example.invalid?',
    httpsScheme + 'proxy.example.invalid#',
    httpsScheme + 'exa mple.invalid',
    httpsScheme + 'proxy.example.invalid\n/als',
    'ftp:' + '//proxy.example.invalid',
  ]) {
    assert.equal(normalizeProxyBaseUrl(bad), '', `Malformed URL must be rejected: ${bad}`);
  }

  // Malformed custom proxy falls back to personal Key without leaking Key to any proxy
  assert.deepEqual(
    resolveAlsMapServerSource({ workerUrl: httpsScheme + '[', alsApiKey: FAKE_PERSONAL_KEY, sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL }),
    { mode: 'personal-key', apiKey: FAKE_PERSONAL_KEY },
  );
  assert.deepEqual(
    resolveAlsMapServerSource({ workerUrl: httpsScheme + '[', alsApiKey: '', sharedAlsProxyUrl: httpsScheme + '[' }),
    { mode: 'demo' },
  );

  // Valid local custom proxies & paths are preserved
  assert.equal(normalizeProxyBaseUrl(httpScheme + 'localhost:8787/'), httpScheme + 'localhost:8787');
  assert.equal(normalizeProxyBaseUrl(httpScheme + '127.0.0.1:8787/als/v1///'), httpScheme + '127.0.0.1:8787/als/v1');
  assert.equal(normalizeProxyBaseUrl(httpScheme + '[::1]:8787/'), httpScheme + '[::1]:8787');
  assert.equal(normalizeProxyBaseUrl('  ' + httpsScheme + 'proxy.example.invalid/custom/path/  '), httpsScheme + 'proxy.example.invalid/custom/path');
});

test('Client 10: strict RFC3339 timestamp validation, excessive Retry-After auto-retry pause, and Rust/UI parity hardening', async () => {
  // Valid RFC3339 timestamps normalize to canonical UTC ISO
  assert.equal(normalizeIsoTimestamp('2026-12-30T08:00:00Z'), '2026-12-30T08:00:00.000Z');
  assert.equal(normalizeIsoTimestamp('2026-12-30T16:00:00+08:00'), '2026-12-30T08:00:00.000Z');
  for (const badTs of [
    'FAKE_NOT_A_TIMESTAMP',
    '2026-02-31T00:00:00Z',
    '2026-12-30 08:00:00',
    '2026-12-30T08:00:00Z\ninjected',
    '2026-12-30T08:00:00.' + '0'.repeat(60) + 'Z',
    '<script>alert(1)</script>',
  ]) {
    assert.equal(normalizeIsoTimestamp(badTs), undefined, `Invalid timestamp must be rejected: ${badTs}`);
  }

  // Malformed timestamp + huge Retry-After must drop invalid metadata, pause auto-retry, and never shorten or overflow
  const huge = sanitizeAlsError(
    429,
    {
      'X-ALS-Cache-State': 'expired',
      'X-ALS-Last-Fetched-At': 'FAKE_NOT_A_TIMESTAMP',
      'Retry-After': '999999999999',
    },
    { error: `raw ${FAKE_PERSONAL_KEY}` },
  );
  assert.equal(huge.cacheState, 'expired');
  assert.equal(huge.lastFetchedAt, undefined);
  assert.equal(huge.retryAfterSec, undefined);
  assert.equal(huge.autoRetryPaused, true);
  assert.match(huge.error, /当前不会自动重试/);
  assert.match(huge.error, /手动刷新/);
  assert.equal(huge.error.includes('已暂停自动重试'), false);
  assert.equal(huge.error.includes('999999999999'), false);
  assert.equal(huge.error.includes('FAKE_NOT_A_TIMESTAMP'), false);
  assert.equal(huge.error.includes(FAKE_PERSONAL_KEY), false);

  // Boundary: MAX_AUTO_RETRY_AFTER_SEC is allowed; MAX_AUTO_RETRY_AFTER_SEC + 1 pauses auto-retry
  const atBoundary = sanitizeAlsError(429, { 'Retry-After': String(MAX_AUTO_RETRY_AFTER_SEC) });
  assert.equal(atBoundary.retryAfterSec, MAX_AUTO_RETRY_AFTER_SEC);
  assert.equal(atBoundary.autoRetryPaused, undefined);
  const overBoundary = sanitizeAlsError(429, { 'Retry-After': String(MAX_AUTO_RETRY_AFTER_SEC + 1) });
  assert.equal(overBoundary.retryAfterSec, undefined);
  assert.equal(overBoundary.autoRetryPaused, true);

  // End-to-end client call with malformed X-ALS-Fetched-At drops invalid header and keeps remainingSecs intact
  const badFetchedRes = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    {
      fetchImpl: async (url) => {
        if (String(url).includes('/maprotation')) {
          return new Response(JSON.stringify(validMapPayload()), {
            status: 200,
            headers: { 'X-ALS-Fetched-At': 'NOT_A_TIMESTAMP' },
          });
        }
        return new Response(JSON.stringify(validServersPayload()), { status: 200 });
      },
    },
  );
  assert.equal(badFetchedRes.live, true);
  assert.equal(badFetchedRes.fetchedAt, undefined);
  assert.equal(badFetchedRes.maps[0].remainingSeconds, 1800);

  // Rust & MapServerPage hardening parity checks
  const alsRsSrc = readFileSync(path.join(repoRoot, 'src-tauri/src/als.rs'), 'utf8');
  const mapPageSrc = readFileSync(path.join(repoRoot, 'src/pages/MapServerPage.tsx'), 'utf8');
  assert.match(alsRsSrc, /reqwest::Url::parse/);
  assert.match(alsRsSrc, /fn normalize_rfc3339_timestamp/);
  assert.match(alsRsSrc, /pub auto_retry_paused:\s*Option<bool>/);
  assert.match(alsRsSrc, /#\[cfg\(test\)\]/);
  assert.match(mapPageSrc, /normalizeIsoTimestamp\(res\.lastFetchedAt\)/);
  assert.match(mapPageSrc, /res\.autoRetryPaused/);
});

test('Client 11: ±900s client clock skew must not distort cached map-rotation countdown (prefers server X-ALS-Age)', async () => {
  const serverClock = createFakeClock(Date.parse('2026-12-30T08:00:00.000Z'));
  const { workerFetch, upstreamCalls } = createOfflineWorkerFetch({
    clock: serverClock,
    enableNews: 'false',
    onUpstream: async (urlStr) => {
      const u = new URL(urlStr);
      if (u.pathname === '/maprotation') {
        return new Response(
          JSON.stringify(validMapPayload({ br: { remainingSecs: 1800 }, ranked: { remainingSecs: 3600 }, ltm: { remainingSecs: 300 } })),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify(validServersPayload()), { status: 200 });
    },
  });

  // Prime cache at server t = 0
  const prime = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    { fetchImpl: workerFetch, now: () => serverClock.now() },
  );
  assert.equal(prime.live, true);
  assert.equal(prime.maps[0].remainingSeconds, 1800);
  assert.equal(prime.serverAgeSec, 0);
  assert.equal(prime.countdownSource, 'server-age');

  // Advance server clock by 30s (still within 60s edge cache TTL)
  serverClock.advance(30_000);

  // Client clock is +900s ahead of server
  const fastRes = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    { fetchImpl: workerFetch, now: () => serverClock.now() + 900_000 },
  );
  assert.equal(fastRes.live, true);
  assert.equal(fastRes.serverAgeSec, 30);
  assert.equal(fastRes.countdownSource, 'server-age');
  assert.equal(fastRes.maps[0].remainingSeconds, 1770);
  assert.equal(fastRes.maps[1].remainingSeconds, 3570);
  assert.equal(fastRes.maps[2].remainingSeconds, 270);

  // Client clock is -900s behind server
  const slowRes = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    { fetchImpl: workerFetch, now: () => serverClock.now() - 900_000 },
  );
  assert.equal(slowRes.live, true);
  assert.equal(slowRes.serverAgeSec, 30);
  assert.equal(slowRes.countdownSource, 'server-age');
  assert.equal(slowRes.maps[0].remainingSeconds, 1770);
  assert.equal(slowRes.maps[1].remainingSeconds, 3570);
  assert.equal(slowRes.maps[2].remainingSeconds, 270);

  assert.equal(upstreamCalls.length, 2, 'Cached reads must not trigger extra upstream calls');
});


test('Client 12: remainingFromServerAge, strict X-ALS-Age parsing, conservative fallbacks, and Rust/MapServerPage monotonic parity', async () => {
  // Pure helper contract (Qwen verified)
  assert.equal(remainingFromServerAge(1800, 30, 5), 1765);
  assert.equal(remainingFromServerAge(20, 30, 0), 0);
  assert.equal(remainingFromServerAge(0, 0, 0), 0);
  assert.equal(remainingFromServerAge(-1, 0, 0), null);
  assert.equal(remainingFromServerAge(100, -1, 0), null);
  assert.equal(remainingFromServerAge(100, 0, -1), null);
  assert.equal(remainingFromServerAge(Number.NaN, 0, 0), null);
  assert.equal(remainingFromServerAge(100, Number.POSITIVE_INFINITY, 0), null);

  // Strict X-ALS-Age parser
  assert.equal(parseServerAgeSeconds('0'), 0);
  assert.equal(parseServerAgeSeconds(' 42 '), 42);
  for (const bad of [null, undefined, '', '-1', '12.5', '1e3', 'NaN', 'abc', '999999999999999999999']) {
    assert.equal(parseServerAgeSeconds(bad), undefined, `Expected invalid X-ALS-Age rejected: ${String(bad)}`);
  }

  // Fallback to X-ALS-Fetched-At when X-ALS-Age is missing or invalid
  const fetchedIso = '2026-12-30T08:00:00.000Z';
  const nowMs = Date.parse('2026-12-30T08:00:40.000Z');
  for (const badAge of [null, '-5', 'not-a-number', '1e2']) {
    const res = await fetchMapAndServersClient(
      { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        now: () => nowMs,
        fetchImpl: async (url) => {
          if (String(url).includes('/maprotation')) {
            const headers = { 'X-ALS-Fetched-At': fetchedIso };
            if (badAge !== null) headers['X-ALS-Age'] = badAge;
            return new Response(JSON.stringify(validMapPayload({ br: { remainingSecs: 1800 } })), { status: 200, headers });
          }
          return new Response(JSON.stringify(validServersPayload()), { status: 200 });
        },
      },
    );
    assert.equal(res.live, true);
    assert.equal(res.serverAgeSec, undefined);
    assert.equal(res.countdownSource, 'fetched-at-fallback');
    assert.equal(res.maps[0].remainingSeconds, 1760);
  }

  // Fallback to raw-remaining when both X-ALS-Age and X-ALS-Fetched-At are missing/invalid
  const rawRes = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
    {
      fetchImpl: async (url) => {
        if (String(url).includes('/maprotation')) {
          return new Response(JSON.stringify(validMapPayload({ br: { remainingSecs: 1800 } })), {
            status: 200,
            headers: { 'X-ALS-Age': '-1', 'X-ALS-Fetched-At': 'invalid' },
          });
        }
        return new Response(JSON.stringify(validServersPayload()), { status: 200 });
      },
    },
  );
  assert.equal(rawRes.live, true);
  assert.equal(rawRes.serverAgeSec, undefined);
  assert.equal(rawRes.countdownSource, 'raw-remaining');
  assert.equal(rawRes.maps[0].remainingSeconds, 1800);

  // Parity checks: MapServerPage uses monotonicMs() (performance.now) and als.rs has X-ALS-Age parity
  const mapPageSrc = readFileSync(path.join(repoRoot, 'src/pages/MapServerPage.tsx'), 'utf8');
  const alsRsSrc = readFileSync(path.join(repoRoot, 'src-tauri/src/als.rs'), 'utf8');
  assert.match(mapPageSrc, /performance\.now/);
  assert.match(mapPageSrc, /monotonicMs/);
  assert.match(alsRsSrc, /X-ALS-Age/);
  assert.match(alsRsSrc, /fn remaining_from_server_age/);
  assert.match(alsRsSrc, /fn parse_server_age_secs/);
  assert.match(alsRsSrc, /pub server_age_sec:\s*Option<i64>/);
  assert.match(alsRsSrc, /pub countdown_source:\s*Option<String>/);
  assert.match(alsRsSrc, /server_age_countdown_ignores_clock_skew_and_falls_back_safely/);
});

test('Client 13: dual non-200 failure precedence preserves stricter rate-limit in both orders, avoids false positives, and issues strictly one GET per route', async () => {
  const runDual = async (mapRespFactory, srvRespFactory) => {
    const calls = [];
    const res = await fetchMapAndServersClient(
      { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        fetchImpl: async (url, init = {}) => {
          const urlStr = String(url);
          assert.equal(init.method, 'GET');
          calls.push(new URL(urlStr).pathname);
          if (urlStr.includes('/maprotation')) return mapRespFactory();
          return srvRespFactory();
        },
      },
    );
    assert.deepEqual([...calls].sort(), ['/maprotation', '/servers'], 'Must issue strictly one GET per route with zero auto-retry');
    assert.equal(res.live, false);
    assert.deepEqual(res.maps, []);
    assert.deepEqual(res.servers, []);
    return res;
  };

  // 1. 502 (no Retry-After) vs 503 (Retry-After: 45, expired) in both orders
  const mk502 = () => new Response(JSON.stringify({ error: 'bad gateway' }), { status: 502 });
  const mk503Retry45 = () =>
    new Response(JSON.stringify({ error: 'busy', cacheState: 'expired' }), {
      status: 503,
      headers: {
        'Retry-After': '45',
        'X-ALS-Cache-State': 'expired',
        'X-ALS-Last-Fetched-At': '2026-12-30T08:00:00Z',
      },
    });
  for (const res of [await runDual(mk502, mk503Retry45), await runDual(mk503Retry45, mk502)]) {
    assert.equal(res.retryAfterSec, 45);
    assert.equal(res.autoRetryPaused, undefined);
    assert.equal(res.cacheState, 'expired');
    assert.equal(res.lastFetchedAt, '2026-12-30T08:00:00.000Z');
    assert.match(res.error ?? '', /请约 45 秒后手动重试/);
  }

  // 2. Valid Retry-After picks the larger wait in both orders (15 vs 60 -> 60)
  const mk429Retry15 = () => new Response('{}', { status: 429, headers: { 'Retry-After': '15' } });
  const mk503Retry60 = () => new Response('{}', { status: 503, headers: { 'Retry-After': '60' } });
  for (const res of [await runDual(mk429Retry15, mk503Retry60), await runDual(mk503Retry60, mk429Retry15)]) {
    assert.equal(res.retryAfterSec, 60);
    assert.equal(res.autoRetryPaused, undefined);
    assert.match(res.error ?? '', /请约 60 秒后手动重试/);
  }

  // 3. Excessive Retry-After (autoRetryPaused) beats valid Retry-After in both orders
  const mk503Excessive = () =>
    new Response('{}', {
      status: 503,
      headers: { 'Retry-After': '99999', 'X-ALS-Cache-State': 'expired' },
    });
  for (const res of [await runDual(mk503Retry60, mk503Excessive), await runDual(mk503Excessive, mk503Retry60)]) {
    assert.equal(res.autoRetryPaused, true);
    assert.equal(res.retryAfterSec, undefined);
    assert.equal(res.cacheState, 'expired');
    assert.match(res.error ?? '', /当前不会自动重试/);
    assert.equal((res.error ?? '').includes('已暂停自动重试'), false);
  }

  // 4. 502 (no Retry-After) vs 503 (no Retry-After) keeps 503 rate-limit/unavailable notice without fabricating retryAfterSec
  const mk503NoRetry = () => new Response('{}', { status: 503 });
  for (const res of [await runDual(mk502, mk503NoRetry), await runDual(mk503NoRetry, mk502)]) {
    assert.equal(res.retryAfterSec, undefined);
    assert.equal(res.autoRetryPaused, undefined);
    assert.match(res.error ?? '', /请稍后手动重试/);
  }

  // 5. Non-rate-limit dual failure (502 + 500, no Retry-After) must not falsely report retryAfterSec or autoRetryPaused
  const mk500 = () => new Response('{}', { status: 500 });
  for (const res of [await runDual(mk502, mk500), await runDual(mk500, mk502)]) {
    assert.equal(res.retryAfterSec, undefined);
    assert.equal(res.autoRetryPaused, undefined);
  }
});

test('Client 14: manual-retry copy never claims auto-retry pause and malicious error bodies never leak secrets or pollute prototypes', async () => {
  const r429 = sanitizeAlsError(429, { 'Retry-After': '15' });
  assert.match(r429.error, /请约 15 秒后手动重试/);
  assert.equal(r429.error.includes('已暂停自动重试'), false);

  const r503 = sanitizeAlsError(503, {});
  assert.match(r503.error, /请稍后手动重试/);
  assert.equal(r503.error.includes('已暂停自动重试'), false);

  const rExcessive = sanitizeAlsError(503, { 'Retry-After': String(MAX_AUTO_RETRY_AFTER_SEC + 10) });
  assert.equal(rExcessive.autoRetryPaused, true);
  assert.match(rExcessive.error, /当前不会自动重试/);
  assert.match(rExcessive.error, /手动刷新/);
  assert.equal(rExcessive.error.includes('已暂停自动重试'), false);

  // Malicious bodies (HTML + prototype-pollution JSON + secret leaks) in dual failure
  const calls = [];
  const res = await fetchMapAndServersClient(
    { workerUrl: '', alsApiKey: FAKE_PERSONAL_KEY, sharedAlsProxyUrl: '' },
    {
      fetchImpl: async (url) => {
        const urlStr = String(url);
        calls.push(urlStr);
        if (urlStr.includes('/maprotation')) {
          return new Response(`<html><body>leak ${FAKE_PERSONAL_KEY} ${FAKE_BACKEND_SECRET}</body></html>`, {
            status: 502,
            headers: { 'Content-Type': 'text/html' },
          });
        }
        return new Response(
          `{"__proto__":{"alsPolluted":true},"error":"leak ${FAKE_PERSONAL_KEY}","retryAfter":"999999","lastFetchedAt":"<script>alert(1)</script>"}`,
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  );
  assert.equal(calls.length, 2);
  assert.equal(res.live, false);
  assert.equal(res.autoRetryPaused, true);
  assert.equal(res.retryAfterSec, undefined);
  assert.equal(res.lastFetchedAt, undefined);
  assert.equal(({}).alsPolluted, undefined);
  assert.equal((res.error ?? '').includes(FAKE_PERSONAL_KEY), false);
  assert.equal((res.error ?? '').includes(FAKE_BACKEND_SECRET), false);
  assert.equal((res.error ?? '').includes('<script>'), false);
  assert.equal((res.error ?? '').includes('已暂停自动重试'), false);
});

test('Client 15: bounded cancellation works without AbortSignal.timeout and prevents unread response body or orphan request leaks', async () => {
  const originalTimeout = AbortSignal.timeout;
  try {
    Object.defineProperty(AbortSignal, 'timeout', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    assert.equal(AbortSignal.timeout, undefined);

    // 1. Bounded timeout still aborts both fetches when AbortSignal.timeout is unavailable
    const signals = [];
    const startedAt = Date.now();
    const timedOut = await fetchMapAndServersClient(
      { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        timeoutMs: 40,
        fetchImpl: (_url, init = {}) =>
          new Promise((_resolve, reject) => {
            signals.push(init.signal);
            assert.ok(init.signal, 'Fetch must receive an AbortSignal even without AbortSignal.timeout');
            init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          }),
      },
    );
    const elapsedMs = Date.now() - startedAt;
    assert.equal(timedOut.live, false);
    assert.equal(signals.length, 2);
    assert.equal(signals.every((s) => s.aborted === true), true);
    assert.ok(elapsedMs < 1000, `Bounded timeout should complete promptly, got ${elapsedMs}ms`);

    // 2. External caller AbortSignal cancels both fetches
    const ext = new AbortController();
    const extSignals = [];
    const extPromise = fetchMapAndServersClient(
      { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        timeoutMs: 5000,
        signal: ext.signal,
        fetchImpl: (_url, init = {}) =>
          new Promise((_resolve, reject) => {
            extSignals.push(init.signal);
            init.signal.addEventListener('abort', () => reject(new Error('external abort')), { once: true });
          }),
      },
    );
    ext.abort();
    const extRes = await extPromise;
    assert.equal(extRes.live, false);
    assert.equal(extSignals.length, 2);
    assert.equal(extSignals.every((s) => s.aborted === true), true);

    // 3. Unread 200 sibling response body is cancelled when the other endpoint fails (both orders)
    for (const failMap of [false, true]) {
      let cancelCount = 0;
      const makeCancelableOk = () => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        body: {
          cancel: async () => {
            cancelCount += 1;
          },
        },
        json: async () => {
          throw new Error('Unread ok sibling body should not be parsed');
        },
      });
      const res = await fetchMapAndServersClient(
        { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
        {
          fetchImpl: async (url) => {
            const isMap = String(url).includes('/maprotation');
            if ((failMap && isMap) || (!failMap && !isMap)) {
              return new Response('{}', { status: 503, headers: { 'Retry-After': '30' } });
            }
            return makeCancelableOk();
          },
        },
      );
      assert.equal(res.live, false);
      assert.equal(res.retryAfterSec, 30);
      assert.equal(cancelCount, 1, `Unread 200 sibling body must be cancelled (failMap=${failMap})`);
    }

    // 4. Immediate network rejection on one route aborts the pending sibling route
    let siblingSignal = null;
    const rejRes = await fetchMapAndServersClient(
      { workerUrl: '', alsApiKey: '', sharedAlsProxyUrl: FAKE_SHARED_PROXY_URL },
      {
        timeoutMs: 5000,
        fetchImpl: (url, init = {}) => {
          if (String(url).includes('/maprotation')) {
            return Promise.reject(new Error('network reset'));
          }
          siblingSignal = init.signal;
          return new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(new Error('sibling aborted')), { once: true });
          });
        },
      },
    );
    assert.equal(rejRes.live, false);
    assert.ok(siblingSignal);
    assert.equal(siblingSignal.aborted, true);
  } finally {
    Object.defineProperty(AbortSignal, 'timeout', {
      value: originalTimeout,
      configurable: true,
      writable: true,
    });
  }
});
