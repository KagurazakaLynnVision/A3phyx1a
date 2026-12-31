/**
 * Independent Cloudflare Worker shared proxy for Apex Legends Status.
 *
 * Scope (Batch 1 + Review - Offline Backend Implementation):
 * - Fixed public read-only routes ONLY:
 *   - /maprotation (supported, fixed version=2, TTL min(60s, nearest remainingSecs))
 *   - /servers     (supported, TTL 60s)
 *   - /news        (unverified — pending official docs confirmation, NOT promised available;
 *                   gated by ALS_ENABLE_NEWS and marked X-ALS-Endpoint-Status: unverified)
 * - Explicitly NOT exposed (404, zero upstream calls): /bridge, /leaderboard, /games, and all other routes.
 * - Auth: ALWAYS sends `Authorization: <ALS_API_KEY>` request header; strictly FORBIDS
 *   passing any API key in outbound URLs.
 * - Upstream host allowlist: `api.apexlegendsstatus.com` (official default) and
 *   `api.mozambiquehe.re` (legacy compatibility fallback via ALS_UPSTREAM_HOST); any other host fails closed (503).
 * - Single global Durable Object coordinator (AlsRateLimitCoordinator):
 *   - Persisted rolling 1,000 ms window, hard cap <= 5 upstream calls/s across ALL endpoints & regions
 *     (aligned with official 5 req/s cross-API limit; 8 req/s bound-key tier is tracked separately and not relied upon)
 *   - Counts failures, upstream 429s, invalid payloads, redirects, and retries against the global quota
 *   - Zero automatic retry on upstream 429; marks cache state explicitly (`expired` vs `unavailable`)
 *   - In-flight request coalescing per endpoint across all regions and news sync jobs
 * - Edge cache keyed strictly by canonical pathname (query parameters rejected)
 * - Method whitelist (GET, OPTIONS), Origin whitelist (plus desktop/no-Origin support),
 *   per-IP entry rate limiting (default 30 req / 60s), zero user-header forwarding,
 *   redirect rejection, sanitized error responses, and secret-free structured logs.
 *
 * Secrets (production Worker secret only — never commit real keys):
 *   ALS_API_KEY             = required secret bound via `wrangler secret put ALS_API_KEY`
 *
 * Non-secret vars (optional):
 *   ALS_UPSTREAM_HOST       = "api.apexlegendsstatus.com" (default) or "api.mozambiquehe.re"
 *   ALS_AUTH_MODE           = must be omitted or "header" (any other value fails closed with 503)
 *   ALS_ENABLE_NEWS         = "true" | "false" (default "true" locally; template sets "false" until verified)
 *   ALLOWED_ORIGINS         = comma-separated browser Origin whitelist
 *   IP_RATE_LIMIT_MAX       = max GET requests per IP per window (default 30)
 *   IP_RATE_LIMIT_WINDOW_MS = IP rate limit window in ms (default 60000)
 */

export const ALLOWED_UPSTREAM_HOSTS = Object.freeze([
  'api.apexlegendsstatus.com',
  'api.mozambiquehe.re',
]);
export const DEFAULT_UPSTREAM_HOST = 'api.apexlegendsstatus.com';
export const UPSTREAM_ORIGIN = `https://${DEFAULT_UPSTREAM_HOST}`;
export const COORDINATOR_SINGLETON_NAME = 'global-als-coordinator';
export const GLOBAL_WINDOW_MS = 1000;
export const GLOBAL_MAX_UPSTREAM_PER_WINDOW = 5;
export const DEFAULT_IP_RATE_LIMIT_MAX = 30;
export const DEFAULT_IP_RATE_LIMIT_WINDOW_MS = 60_000;
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 8_000;
export const DEFAULT_COORDINATOR_TOTAL_BUDGET_MS = 10_500;
export const DEFAULT_MIN_UPSTREAM_ATTEMPT_MS = 1_500;
export const BUDGET_EXHAUSTED_RETRY_AFTER_SEC = 2;
export const MAX_TRACKED_IPS = 4096;
export const MAX_UPSTREAM_RETRY_AFTER_SEC = 120;
export const MAX_CLIENT_RETRY_AFTER_SEC = 86_400;
export const DEFAULT_UPSTREAM_429_COOLDOWN_SEC = 15;
const UPSTREAM_COOLDOWN_STORAGE_KEY = 'upstream_cooldown_until';
const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export const ALLOWED_ROUTES = Object.freeze({
  '/maprotation': Object.freeze({
    upstreamPath: '/maprotation',
    fixedQuery: 'version=2',
    defaultTtlSec: 60,
    dynamicMapTtl: true,
    endpointStatus: 'supported',
  }),
  '/servers': Object.freeze({
    upstreamPath: '/servers',
    fixedQuery: '',
    defaultTtlSec: 60,
    dynamicMapTtl: false,
    endpointStatus: 'supported',
  }),
  '/news': Object.freeze({
    upstreamPath: '/news',
    fixedQuery: '',
    defaultTtlSec: 600,
    dynamicMapTtl: false,
    endpointStatus: 'unverified',
  }),
});

export const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  'http://localhost:5173',
]);

const BASE_SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
});

function parsePositiveInt(raw, fallback) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function resolveUpstreamOrigin(rawHost) {
  if (rawHost === undefined || rawHost === null || String(rawHost).trim() === '') {
    return `https://${DEFAULT_UPSTREAM_HOST}`;
  }
  const normalized = String(rawHost).trim().toLowerCase();
  if (!ALLOWED_UPSTREAM_HOSTS.includes(normalized)) {
    return null;
  }
  return `https://${normalized}`;
}

export function isHeaderAuthModeAllowed(rawAuthMode) {
  if (rawAuthMode === undefined || rawAuthMode === null || String(rawAuthMode).trim() === '') {
    return true;
  }
  return String(rawAuthMode).trim().toLowerCase() === 'header';
}

export function isNewsRouteEnabled(env) {
  if (env?.ALS_ENABLE_NEWS === undefined || env?.ALS_ENABLE_NEWS === null) {
    return true;
  }
  return String(env.ALS_ENABLE_NEWS).trim().toLowerCase() !== 'false';
}

export function parseAllowedOrigins(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    return new Set(DEFAULT_ALLOWED_ORIGINS);
  }
  const list = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && item !== '*');
  return list.length > 0 ? new Set(list) : new Set(DEFAULT_ALLOWED_ORIGINS);
}

export function buildCorsHeaders(origin, allowedOrigins) {
  const headers = {
    Vary: 'Origin',
  };
  if (origin && allowedOrigins.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    headers['Access-Control-Expose-Headers'] = 'X-ALS-Fetched-At, X-ALS-Age, X-ALS-Cache-State, X-ALS-Last-Fetched-At, Retry-After';
    headers['Access-Control-Max-Age'] = '600';
  }
  return headers;
}

function jsonResponse(payload, status, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...BASE_SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function defaultLogger(entry) {
  // Structured, secret-free log line: route, status, durationMs, cacheStatus (+ optional code).
  console.log(JSON.stringify(entry));
}

function emitSafeLog(logger, { route, status, durationMs, cacheStatus, code }) {
  if (typeof logger !== 'function') return;
  const record = {
    route: typeof route === 'string' && Object.hasOwn(ALLOWED_ROUTES, route) ? route : 'other',
    status: Number.isInteger(status) ? status : 500,
    durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
    cacheStatus: typeof cacheStatus === 'string' ? cacheStatus : 'NONE',
  };
  if (typeof code === 'string' && code.length > 0) {
    record.code = code;
  }
  try {
    logger(record);
  } catch {
    // Logging failure must never break request handling.
  }
}

export function containsSecret(text, secret) {
  if (typeof text !== 'string' || typeof secret !== 'string' || !secret) {
    return false;
  }
  if (text.includes(secret)) return true;
  const encoded = encodeURIComponent(secret);
  if (encoded !== secret && text.includes(encoded)) return true;
  return false;
}

export function computeServerAgeSec(fetchedAtMs, nowMs) {
  if (!Number.isFinite(fetchedAtMs) || !Number.isFinite(nowMs)) return 0;
  return Math.max(0, Math.floor((nowMs - fetchedAtMs) / 1000));
}

export function computeMapRotationTtl(data, maxTtlSec = 60) {
  const candidates = [
    data?.battle_royale?.current?.remainingSecs,
    data?.ranked?.current?.remainingSecs,
    data?.ltm?.current?.remainingSecs,
  ]
    .filter((v) => v !== null && v !== undefined && v !== '')
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v) && v >= 0);

  if (candidates.length === 0) {
    return maxTtlSec;
  }
  const minRemaining = Math.floor(Math.min(...candidates));
  return Math.max(1, Math.min(maxTtlSec, minRemaining));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function urlContainsCredentials(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) return true;
    for (const key of parsed.searchParams.keys()) {
      const lower = key.toLowerCase();
      if (lower === 'auth' || lower === 'api_key' || lower === 'apikey' || lower === 'token') {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function validateUpstreamPayload(route, parsed) {
  if (isPlainObject(parsed) && typeof parsed.Error === 'string' && parsed.Error.trim().length > 0) {
    return false;
  }
  if (route === '/maprotation') {
    return (
      isPlainObject(parsed) &&
      isPlainObject(parsed.battle_royale) &&
      isPlainObject(parsed.battle_royale.current) &&
      typeof parsed.battle_royale.current.map === 'string' &&
      parsed.battle_royale.current.map.trim().length > 0
    );
  }
  if (route === '/servers') {
    if (!isPlainObject(parsed)) return false;
    const keys = Object.keys(parsed);
    if (keys.length === 0) return false;
    return keys.some((key) => isPlainObject(parsed[key]));
  }
  if (route === '/news') {
    if (!Array.isArray(parsed)) return false;
    return parsed.every((item) => {
      if (!isPlainObject(item)) return false;
      if (typeof item.link === 'string' && urlContainsCredentials(item.link)) return false;
      if (typeof item.img === 'string' && urlContainsCredentials(item.img)) return false;
      return true;
    });
  }
  return false;
}

export function buildCanonicalCacheKey(route) {
  // Keyed strictly by canonical pathname under the fixed official origin with no query string or secrets.
  return new Request(new URL(route, UPSTREAM_ORIGIN).toString(), { method: 'GET' });
}

export class IpRateLimiter {
  constructor() {
    this.buckets = new Map();
  }

  check(ip, nowMs, limit, windowMs) {
    const key = typeof ip === 'string' && ip.trim() ? ip.trim() : 'anonymous';
    const cutoff = nowMs - windowMs;
    let timestamps = this.buckets.get(key);
    if (!timestamps) {
      if (this.buckets.size >= MAX_TRACKED_IPS) {
        this.prune(nowMs, windowMs);
        if (this.buckets.size >= MAX_TRACKED_IPS) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey !== undefined) this.buckets.delete(oldestKey);
        }
      }
      timestamps = [];
    } else {
      timestamps = timestamps.filter((ts) => ts > cutoff);
    }

    if (timestamps.length >= limit) {
      this.buckets.set(key, timestamps);
      const retryAfterMs = Math.max(1, windowMs - (nowMs - timestamps[0]));
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
      };
    }

    timestamps.push(nowMs);
    this.buckets.set(key, timestamps);
    return { allowed: true, retryAfterSec: 0 };
  }

  prune(nowMs, windowMs) {
    const cutoff = nowMs - windowMs;
    for (const [key, list] of this.buckets.entries()) {
      const kept = list.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        this.buckets.delete(key);
      } else {
        this.buckets.set(key, kept);
      }
    }
  }
}

function parseHttpDate(value, nowMs) {
  // Normalize the two obsolete HTTP-date forms to IMF-fixdate in UTC.
  const rfc850 = /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-([A-Z][a-z]{2})-(\d{2}) (\d{2}:\d{2}:\d{2}) GMT$/.exec(value);
  const asctime = /^([A-Z][a-z]{2}) ([A-Z][a-z]{2}) ( \d|\d{2}) (\d{2}:\d{2}:\d{2}) (\d{4})$/.exec(value);
  let imf = value;
  if (rfc850) {
    const [, weekday, day, month, shortYear, time] = rfc850;
    const latestYear = new Date(nowMs).getUTCFullYear() + 50;
    const year = latestYear - (latestYear - Number(shortYear)) % 100;
    imf = `${weekday.slice(0, 3)}, ${day} ${month} ${year} ${time} GMT`;
  } else if (asctime) {
    const [, weekday, month, day, time, year] = asctime;
    imf = `${weekday}, ${day.replace(' ', '0')} ${month} ${year} ${time} GMT`;
  }
  // Date.parse accepts bare years and normalizes impossible dates. Require an exact UTC round trip.
  if (!/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(imf)) return NaN;
  const ms = Date.parse(imf);
  return new Date(ms).toUTCString() === imf ? ms : NaN;
}

function parseRetryAfterHeader(headerValue, fallbackSec = DEFAULT_UPSTREAM_429_COOLDOWN_SEC, nowMs = Date.now()) {
  const safeNowMs = Number.isSafeInteger(nowMs) ? nowMs : Math.trunc(Number.isFinite(nowMs) ? nowMs : Date.now());
  const safeFallbackSec = Math.max(1, Math.ceil(Number(fallbackSec) || DEFAULT_UPSTREAM_429_COOLDOWN_SEC));
  const fallback = { kind: 'cooldown', untilMs: safeNowMs + safeFallbackSec * 1000 };

  if (typeof headerValue !== 'string' || !headerValue.trim()) {
    return fallback;
  }
  const trimmed = headerValue.trim();
  // Strictly accept RFC 9110 delay-seconds (ASCII digits only).
  if (/^\d+$/.test(trimmed)) {
    const secBig = BigInt(trimmed);
    if (secBig <= 0n) {
      return fallback;
    }
    const untilBig = BigInt(safeNowMs) + secBig * 1000n;
    if (untilBig > MAX_SAFE_INTEGER_BIGINT) {
      // Valid positive delay-seconds exceeding safe-integer ms range must fail closed persistently.
      return { kind: 'blocked' };
    }
    return { kind: 'cooldown', untilMs: Number(untilBig) };
  }
  const parsedDateMs = parseHttpDate(trimmed, safeNowMs);
  if (Number.isFinite(parsedDateMs) && Number.isSafeInteger(parsedDateMs) && parsedDateMs > safeNowMs) {
    return { kind: 'cooldown', untilMs: parsedDateMs };
  }
  return fallback;
}

export function buildUpstreamRequest(route, apiKey, upstreamOrigin = UPSTREAM_ORIGIN) {
  const cfg = ALLOWED_ROUTES[route];
  const params = new URLSearchParams(cfg.fixedQuery);
  const query = params.toString();
  const url = `${upstreamOrigin}${cfg.upstreamPath}${query ? `?${query}` : ''}`;

  // Hard security invariant: API key must NEVER appear in any outbound URL or query string.
  if (containsSecret(url, apiKey) || params.has('auth')) {
    throw new Error('Outbound URL must never carry credentials');
  }

  const headers = {
    Accept: 'application/json',
    Authorization: apiKey,
    'User-Agent': 'ApexStudio-ALS-Proxy/1.0',
  };

  return { url, headers };
}

/**
 * Single global Durable Object coordinator for all ALS endpoints across all regions.
 * Enforces:
 * 1. Validated response cache (persisted in DO storage)
 * 2. Per-endpoint in-flight request coalescing
 * 3. Atomic, persisted rolling 1,000 ms quota of at most 5 upstream calls (cross-API limit)
 * 4. Zero automatic retries on upstream 429, with explicit cache state (`expired` / `unavailable`)
 */
export class AlsRateLimitCoordinator {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.inFlight = new Map();
    this.cacheMemory = new Map();
    this.timestampsMemory = null;
    this.cooldownStateMemory = null;
    this.quotaChain = Promise.resolve();
    this.upstreamChain = Promise.resolve();
  }

  _deps() {
    const injected = this.env?.__alsDeps || {};
    return {
      now: typeof injected.now === 'function' ? injected.now : () => Date.now(),
      fetchImpl: typeof injected.fetchImpl === 'function' ? injected.fetchImpl : (...args) => fetch(...args),
      logger: typeof injected.logger === 'function' ? injected.logger : defaultLogger,
      upstreamTimeoutMs: parsePositiveInt(injected.upstreamTimeoutMs, DEFAULT_UPSTREAM_TIMEOUT_MS),
      totalBudgetMs: parsePositiveInt(injected.totalBudgetMs, DEFAULT_COORDINATOR_TOTAL_BUDGET_MS),
      minUpstreamAttemptMs: parsePositiveInt(injected.minUpstreamAttemptMs, DEFAULT_MIN_UPSTREAM_ATTEMPT_MS),
      setTimeoutImpl: typeof injected.setTimeoutImpl === 'function' ? injected.setTimeoutImpl : (...args) => setTimeout(...args),
      clearTimeoutImpl: typeof injected.clearTimeoutImpl === 'function' ? injected.clearTimeoutImpl : (...args) => clearTimeout(...args),
    };
  }

  _runQuotaExclusive(fn) {
    const run = () => {
      if (typeof this.state?.blockConcurrencyWhile === 'function') {
        return this.state.blockConcurrencyWhile(fn);
      }
      return fn();
    };
    const next = this.quotaChain.then(run, run);
    this.quotaChain = next.catch(() => {});
    return next;
  }

  _runUpstreamExclusive(fn) {
    const next = this.upstreamChain.then(fn, fn);
    this.upstreamChain = next.catch(() => {});
    return next;
  }

  async _getCacheRecord(route, nowMs) {
    let entry = this.cacheMemory.get(route);
    if (!entry && this.state?.storage) {
      entry = await this.state.storage.get(`cache:${route}`);
      if (entry) {
        this.cacheMemory.set(route, entry);
      }
    }
    if (!entry || typeof entry.expiresAtMs !== 'number') {
      return { fresh: null, expired: null };
    }
    if (nowMs < entry.expiresAtMs) {
      return { fresh: entry, expired: null };
    }
    return { fresh: null, expired: entry };
  }

  async _putCachedEntry(route, entry) {
    this.cacheMemory.set(route, entry);
    if (this.state?.storage) {
      await this.state.storage.put(`cache:${route}`, entry);
    }
  }

  _normalizeStoredCooldownState(stored) {
    if (stored && typeof stored === 'object') {
      if (stored.blocked === true) {
        return { blocked: true, untilMs: 0 };
      }
      if (typeof stored.untilMs === 'number' && Number.isSafeInteger(stored.untilMs) && stored.untilMs > 0) {
        return { blocked: false, untilMs: stored.untilMs };
      }
      return { blocked: false, untilMs: 0 };
    }
    if (typeof stored === 'number') {
      if (Number.isSafeInteger(stored) && stored > 0) {
        return { blocked: false, untilMs: stored };
      }
      if (stored === Infinity || (Number.isFinite(stored) && stored > Number.MAX_SAFE_INTEGER)) {
        return { blocked: true, untilMs: 0 };
      }
    }
    return { blocked: false, untilMs: 0 };
  }

  async _loadCooldownStateLocked() {
    if (this.cooldownStateMemory) {
      return this.cooldownStateMemory;
    }
    const stored = this.state?.storage
      ? await this.state.storage.get(UPSTREAM_COOLDOWN_STORAGE_KEY)
      : null;
    const state = this._normalizeStoredCooldownState(stored);
    this.cooldownStateMemory = state;
    return state;
  }

  _formatClientRetryAfterSec(remainingMs) {
    const remainingSec = Math.max(1, Math.ceil(remainingMs / 1000));
    return Math.min(MAX_CLIENT_RETRY_AFTER_SEC, remainingSec);
  }

  async _getActiveCooldownStatus(now) {
    return this._runQuotaExclusive(async () => {
      const nowMs = now();
      const state = await this._loadCooldownStateLocked();
      if (state.blocked) {
        return { active: true, blocked: true, retryAfterSec: MAX_CLIENT_RETRY_AFTER_SEC };
      }
      const remainingMs = state.untilMs - nowMs;
      if (remainingMs <= 0) {
        if (state.untilMs !== 0) {
          this.cooldownStateMemory = { blocked: false, untilMs: 0 };
        }
        return { active: false, blocked: false, retryAfterSec: 0 };
      }
      return { active: true, blocked: false, retryAfterSec: this._formatClientRetryAfterSec(remainingMs) };
    });
  }

  async _setUpstreamCooldown(parsedCooldown, now) {
    return this._runQuotaExclusive(async () => {
      const nowMs = now();
      const existing = await this._loadCooldownStateLocked();
      if (existing.blocked || parsedCooldown?.kind === 'blocked') {
        const nextState = { blocked: true, untilMs: 0 };
        this.cooldownStateMemory = nextState;
        if (this.state?.storage) {
          await this.state.storage.put(UPSTREAM_COOLDOWN_STORAGE_KEY, nextState);
        }
        return { blocked: true, retryAfterSec: MAX_CLIENT_RETRY_AFTER_SEC };
      }
      const candidateUntilMs =
        typeof parsedCooldown?.untilMs === 'number'
        && Number.isSafeInteger(parsedCooldown.untilMs)
        && parsedCooldown.untilMs > nowMs
          ? parsedCooldown.untilMs
          : nowMs + DEFAULT_UPSTREAM_429_COOLDOWN_SEC * 1000;
      const nextUntilMs = Math.max(existing.untilMs, candidateUntilMs);
      const nextState = { blocked: false, untilMs: nextUntilMs };
      this.cooldownStateMemory = nextState;
      if (this.state?.storage) {
        await this.state.storage.put(UPSTREAM_COOLDOWN_STORAGE_KEY, nextState);
      }
      return { blocked: false, retryAfterSec: this._formatClientRetryAfterSec(nextUntilMs - nowMs) };
    });
  }

  async clearUpstreamCooldown() {
    return this._runQuotaExclusive(async () => {
      const cleared = { blocked: false, untilMs: 0 };
      this.cooldownStateMemory = cleared;
      if (this.state?.storage) {
        await this.state.storage.put(UPSTREAM_COOLDOWN_STORAGE_KEY, cleared);
      }
      return cleared;
    });
  }

  async _reserveGlobalSlot(now) {
    return this._runQuotaExclusive(async () => {
      const nowMs = now();
      let list = this.timestampsMemory;
      if (!Array.isArray(list)) {
        const stored = this.state?.storage ? await this.state.storage.get('upstream_timestamps') : null;
        list = Array.isArray(stored) ? stored.filter((ts) => typeof ts === 'number' && Number.isFinite(ts)) : [];
      }

      const recent = list.filter((ts) => nowMs - ts < GLOBAL_WINDOW_MS);
      if (recent.length >= GLOBAL_MAX_UPSTREAM_PER_WINDOW) {
        this.timestampsMemory = recent;
        if (this.state?.storage) {
          await this.state.storage.put('upstream_timestamps', recent);
        }
        const retryAfterMs = Math.max(1, GLOBAL_WINDOW_MS - (nowMs - recent[0]));
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
        };
      }

      recent.push(nowMs);
      this.timestampsMemory = recent;
      if (this.state?.storage) {
        await this.state.storage.put('upstream_timestamps', recent);
      }
      return { allowed: true, retryAfterSec: 0 };
    });
  }

  async _fetchFromUpstream(route, apiKey, upstreamOrigin, taskDeadlineMs) {
    return this._runUpstreamExclusive(() => this._fetchFromUpstreamSerialized(route, apiKey, upstreamOrigin, taskDeadlineMs));
  }

  async _fetchFromUpstreamSerialized(route, apiKey, upstreamOrigin, taskDeadlineMs) {
    const { now, fetchImpl, upstreamTimeoutMs, minUpstreamAttemptMs, setTimeoutImpl, clearTimeoutImpl } = this._deps();
    const cfg = ALLOWED_ROUTES[route];

    // Re-check cache after entering single-flight in case it was just populated.
    const { fresh: warm, expired: priorExpired } = await this._getCacheRecord(route, now());
    if (warm) {
      const currentNow = now();
      const remainingTtl = Math.max(1, Math.floor((warm.expiresAtMs - currentNow) / 1000));
      return {
        ok: true,
        status: 200,
        bodyText: warm.bodyText,
        ttlSec: remainingTtl,
        fetchedAtIso: warm.fetchedAtIso,
        serverAgeSec: computeServerAgeSec(warm.fetchedAtMs, currentNow),
        cacheStatus: 'HIT-COORDINATOR',
        cacheState: 'fresh',
      };
    }

    const cacheState = priorExpired ? 'expired' : 'unavailable';
    const lastFetchedAtIso = priorExpired?.fetchedAtIso || null;

    const cooldown = await this._getActiveCooldownStatus(now);
    if (cooldown.active) {
      return {
        ok: false,
        status: 503,
        code: 'UPSTREAM_RATE_LIMITED',
        error: 'Upstream service busy',
        retryAfterSec: cooldown.retryAfterSec,
        blocked: cooldown.blocked,
        cacheStatus: priorExpired ? 'EXPIRED-UPSTREAM-COOLDOWN' : 'UNAVAILABLE-UPSTREAM-COOLDOWN',
        cacheState,
        lastFetchedAtIso,
      };
    }

    // Admission gate: reject before reserving a global quota slot if remaining budget is too small.
    const remainingBudgetMs = Number.isFinite(taskDeadlineMs)
      ? taskDeadlineMs - now()
      : upstreamTimeoutMs;
    if (remainingBudgetMs < minUpstreamAttemptMs) {
      return {
        ok: false,
        status: 503,
        code: 'UPSTREAM_BUDGET_EXHAUSTED',
        error: 'Upstream service busy',
        retryAfterSec: BUDGET_EXHAUSTED_RETRY_AFTER_SEC,
        cacheStatus: priorExpired ? 'EXPIRED-BUDGET-EXHAUSTED' : 'UNAVAILABLE-BUDGET-EXHAUSTED',
        cacheState,
        lastFetchedAtIso,
      };
    }

    const slot = await this._reserveGlobalSlot(now);
    if (!slot.allowed) {
      return {
        ok: false,
        status: 429,
        code: 'UPSTREAM_RATE_LIMITED',
        error: 'Rate limit exceeded',
        retryAfterSec: slot.retryAfterSec,
        cacheStatus: priorExpired ? 'EXPIRED-RATE-LIMITED' : 'RATE-LIMITED',
        cacheState,
        lastFetchedAtIso,
      };
    }

    const { url, headers } = buildUpstreamRequest(route, apiKey, upstreamOrigin);
    const attemptTimeoutMs = Math.min(upstreamTimeoutMs, Math.max(1, Math.floor(remainingBudgetMs)));
    const attemptController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let attemptTimedOut = false;
    const attemptTimerId = setTimeoutImpl(() => {
      attemptTimedOut = true;
      attemptController?.abort?.();
    }, attemptTimeoutMs);

    let upstreamResp;
    let rawText;
    try {
      try {
        const init = {
          method: 'GET',
          headers,
          redirect: 'manual',
        };
        if (attemptController) {
          init.signal = attemptController.signal;
        }
        upstreamResp = await fetchImpl(url, init);
      } catch {
        if (attemptTimedOut) {
          return {
            ok: false,
            status: 503,
            code: 'UPSTREAM_BUDGET_EXHAUSTED',
            error: 'Upstream service busy',
            retryAfterSec: BUDGET_EXHAUSTED_RETRY_AFTER_SEC,
            cacheStatus: priorExpired ? 'EXPIRED-BUDGET-EXHAUSTED' : 'UNAVAILABLE-BUDGET-EXHAUSTED',
            cacheState,
            lastFetchedAtIso,
          };
        }
        return {
          ok: false,
          status: 502,
          code: 'UPSTREAM_FETCH_FAILED',
          error: 'Upstream request failed',
          cacheStatus: 'MISS-ERROR',
          cacheState,
          lastFetchedAtIso,
        };
      }

      if (upstreamResp.status >= 300 && upstreamResp.status < 400) {
        upstreamResp.body?.cancel?.().catch?.(() => {});
        return {
          ok: false,
          status: 502,
          code: 'UPSTREAM_REDIRECT_REJECTED',
          error: 'Upstream redirect rejected',
          cacheStatus: 'MISS-ERROR',
          cacheState,
          lastFetchedAtIso,
        };
      }

      if (upstreamResp.status === 401 || upstreamResp.status === 403) {
        upstreamResp.body?.cancel?.().catch?.(() => {});
        return {
          ok: false,
          status: 502,
          code: 'UPSTREAM_AUTH_ERROR',
          error: 'Upstream service error',
          cacheStatus: 'MISS-ERROR',
          cacheState,
          lastFetchedAtIso,
        };
      }

      if (upstreamResp.status === 429) {
        upstreamResp.body?.cancel?.().catch?.(() => {});
        // Never auto-retry on upstream 429; persist global cooldown and surface sanitized 503.
        const parsedCooldown = parseRetryAfterHeader(
          upstreamResp.headers?.get?.('Retry-After'),
          DEFAULT_UPSTREAM_429_COOLDOWN_SEC,
          now(),
        );
        const cooldown = await this._setUpstreamCooldown(parsedCooldown, now);
        return {
          ok: false,
          status: 503,
          code: 'UPSTREAM_RATE_LIMITED',
          error: 'Upstream service busy',
          retryAfterSec: cooldown.retryAfterSec,
          blocked: cooldown.blocked,
          cacheStatus: priorExpired ? 'EXPIRED-UPSTREAM-429' : 'UNAVAILABLE-UPSTREAM-429',
          cacheState,
          lastFetchedAtIso,
        };
      }

      if (upstreamResp.status !== 200) {
        upstreamResp.body?.cancel?.().catch?.(() => {});
        return {
          ok: false,
          status: 502,
          code: 'UPSTREAM_HTTP_ERROR',
          error: 'Upstream service error',
          cacheStatus: 'MISS-ERROR',
          cacheState,
          lastFetchedAtIso,
        };
      }

      try {
        rawText = await upstreamResp.text();
      } catch {
        if (attemptTimedOut) {
          return {
            ok: false,
            status: 503,
            code: 'UPSTREAM_BUDGET_EXHAUSTED',
            error: 'Upstream service busy',
            retryAfterSec: BUDGET_EXHAUSTED_RETRY_AFTER_SEC,
            cacheStatus: priorExpired ? 'EXPIRED-BUDGET-EXHAUSTED' : 'UNAVAILABLE-BUDGET-EXHAUSTED',
            cacheState,
            lastFetchedAtIso,
          };
        }
        return {
          ok: false,
          status: 502,
          code: 'UPSTREAM_READ_FAILED',
          error: 'Upstream response unreadable',
          cacheStatus: 'MISS-ERROR',
          cacheState,
          lastFetchedAtIso,
        };
      }
    } finally {
      clearTimeoutImpl(attemptTimerId);
    }

    if (containsSecret(rawText, apiKey)) {
      return {
        ok: false,
        status: 502,
        code: 'UPSTREAM_PAYLOAD_REJECTED',
        error: 'Upstream payload rejected',
        cacheStatus: 'MISS-ERROR',
        cacheState,
        lastFetchedAtIso,
      };
    }

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return {
        ok: false,
        status: 502,
        code: 'UPSTREAM_INVALID_PAYLOAD',
        error: 'Upstream payload invalid',
        cacheStatus: 'MISS-ERROR',
        cacheState,
        lastFetchedAtIso,
      };
    }

    if (!validateUpstreamPayload(route, parsed)) {
      return {
        ok: false,
        status: 502,
        code: 'UPSTREAM_INVALID_PAYLOAD',
        error: 'Upstream payload invalid',
        cacheStatus: 'MISS-ERROR',
        cacheState,
        lastFetchedAtIso,
      };
    }

    const fetchedAtMs = now();
    const ttlSec = cfg.dynamicMapTtl
      ? computeMapRotationTtl(parsed, cfg.defaultTtlSec)
      : cfg.defaultTtlSec;
    const bodyText = JSON.stringify(parsed);
    const fetchedAtIso = new Date(fetchedAtMs).toISOString();

    const entry = {
      bodyText,
      fetchedAtMs,
      fetchedAtIso,
      expiresAtMs: fetchedAtMs + ttlSec * 1000,
      ttlSec,
    };
    await this._putCachedEntry(route, entry);

    return {
      ok: true,
      status: 200,
      bodyText,
      ttlSec,
      fetchedAtIso,
      serverAgeSec: 0,
      cacheStatus: 'MISS',
      cacheState: 'fresh',
    };
  }

  async fetch(request) {
    const { now, totalBudgetMs, setTimeoutImpl, clearTimeoutImpl } = this._deps();
    const enteredAtMs = now();
    const waiterDeadlineMs = enteredAtMs + totalBudgetMs;
    const url = new URL(request.url);
    const route = url.pathname;

    if (request.method !== 'GET' || !Object.hasOwn(ALLOWED_ROUTES, route)) {
      return jsonResponse({ error: 'Not found', code: 'ROUTE_NOT_FOUND' }, 404);
    }

    if (route === '/news' && !isNewsRouteEnabled(this.env)) {
      return jsonResponse(
        { error: 'Endpoint pending verification', code: 'ENDPOINT_UNVERIFIED_DISABLED' },
        503,
        { 'X-ALS-Endpoint-Status': 'unverified-disabled' },
      );
    }

    if (!isHeaderAuthModeAllowed(this.env?.ALS_AUTH_MODE)) {
      return jsonResponse(
        { error: 'Service unavailable', code: 'AUTH_MODE_NOT_ALLOWED' },
        503,
      );
    }

    const upstreamOrigin = resolveUpstreamOrigin(this.env?.ALS_UPSTREAM_HOST);
    if (!upstreamOrigin) {
      return jsonResponse(
        { error: 'Service unavailable', code: 'UPSTREAM_HOST_INVALID' },
        503,
      );
    }

    const apiKey = typeof this.env?.ALS_API_KEY === 'string' ? this.env.ALS_API_KEY.trim() : '';
    if (!apiKey) {
      return jsonResponse(
        { error: 'Service unavailable', code: 'UPSTREAM_NOT_CONFIGURED' },
        503,
      );
    }

    const routeMeta = ALLOWED_ROUTES[route];

    // Fast path: check persisted/memory coordinator cache.
    const { fresh: cached, expired: priorExpired } = await this._getCacheRecord(route, enteredAtMs);
    if (cached) {
      const currentNow = now();
      const remainingTtl = Math.max(1, Math.floor((cached.expiresAtMs - currentNow) / 1000));
      const serverAgeSec = computeServerAgeSec(cached.fetchedAtMs, currentNow);
      return new Response(cached.bodyText, {
        status: 200,
        headers: {
          ...BASE_SECURITY_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': `public, max-age=${remainingTtl}`,
          'X-ALS-Cache': 'HIT-COORDINATOR',
          'X-ALS-Cache-State': 'fresh',
          'X-ALS-Fetched-At': cached.fetchedAtIso,
          'X-ALS-Age': String(serverAgeSec),
          'X-ALS-TTL': String(remainingTtl),
          'X-ALS-Endpoint-Status': routeMeta.endpointStatus,
        },
      });
    }

    // Coalesce concurrent cold requests for the same route.
    // Late-coalescing clients cannot extend the shared task's server-owned deadline.
    let sharedPromise = this.inFlight.get(route);
    let isCoalesced = true;
    if (!sharedPromise) {
      isCoalesced = false;
      sharedPromise = this._fetchFromUpstream(route, apiKey, upstreamOrigin, waiterDeadlineMs).finally(() => {
        if (this.inFlight.get(route) === sharedPromise) {
          this.inFlight.delete(route);
        }
      });
      this.inFlight.set(route, sharedPromise);
    }

    const remainingWaitMs = Math.max(0, waiterDeadlineMs - now());
    let waiterTimerId;
    const waiterTimeoutPromise = new Promise((resolve) => {
      waiterTimerId = setTimeoutImpl(() => {
        resolve({
          ok: false,
          status: 503,
          code: 'UPSTREAM_BUDGET_EXHAUSTED',
          error: 'Upstream service busy',
          retryAfterSec: BUDGET_EXHAUSTED_RETRY_AFTER_SEC,
          cacheStatus: priorExpired ? 'EXPIRED-BUDGET-EXHAUSTED' : 'UNAVAILABLE-BUDGET-EXHAUSTED',
          cacheState: priorExpired ? 'expired' : 'unavailable',
          lastFetchedAtIso: priorExpired?.fetchedAtIso || null,
        });
      }, remainingWaitMs);
    });

    let result;
    try {
      result = await Promise.race([sharedPromise, waiterTimeoutPromise]);
    } finally {
      clearTimeoutImpl(waiterTimerId);
    }
    if (!result.ok) {
      const headers = {
        'X-ALS-Cache': result.cacheStatus || 'MISS-ERROR',
        'X-ALS-Cache-State': result.cacheState || 'unavailable',
        'X-ALS-Endpoint-Status': routeMeta.endpointStatus,
      };
      if (result.retryAfterSec) {
        headers['Retry-After'] = String(result.retryAfterSec);
      }
      if (result.lastFetchedAtIso) {
        headers['X-ALS-Last-Fetched-At'] = result.lastFetchedAtIso;
      }
      const body = {
        error: result.error,
        code: result.code,
        cacheState: result.cacheState || 'unavailable',
      };
      if (result.retryAfterSec) {
        body.retryAfter = result.retryAfterSec;
      }
      if (result.blocked) {
        body.manualRecoveryRequired = true;
      }
      if (result.lastFetchedAtIso) {
        body.lastFetchedAt = result.lastFetchedAtIso;
      }
      return jsonResponse(body, result.status, headers);
    }

    const cacheStatus = isCoalesced && result.cacheStatus === 'MISS' ? 'COALESCED' : result.cacheStatus;
    return new Response(result.bodyText, {
      status: 200,
      headers: {
        ...BASE_SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${result.ttlSec}`,
        'X-ALS-Cache': cacheStatus,
        'X-ALS-Cache-State': 'fresh',
        'X-ALS-Fetched-At': result.fetchedAtIso,
        'X-ALS-Age': String(result.serverAgeSec ?? 0),
        'X-ALS-TTL': String(result.ttlSec),
        'X-ALS-Endpoint-Status': routeMeta.endpointStatus,
      },
    });
  }
}

export function createAlsProxyHandler(deps = {}) {
  const defaultLimiter = deps.ipLimiter || new IpRateLimiter();

  return {
    async fetch(request, env = {}, ctx = null) {
      const now = typeof deps.now === 'function'
        ? deps.now
        : typeof env?.__alsDeps?.now === 'function'
          ? env.__alsDeps.now
          : () => Date.now();
      const logger = typeof deps.logger === 'function'
        ? deps.logger
        : typeof env?.__alsDeps?.logger === 'function'
          ? env.__alsDeps.logger
          : defaultLogger;
      const edgeCache = deps.cache !== undefined
        ? deps.cache
        : env?.__alsDeps?.cache !== undefined
          ? env.__alsDeps.cache
          : (typeof caches !== 'undefined' ? caches.default : null);
      const ipLimiter = env?.__alsDeps?.ipLimiter || defaultLimiter;

      const startMs = now();
      const url = new URL(request.url);
      const route = url.pathname;
      const allowedOrigins = parseAllowedOrigins(env?.ALLOWED_ORIGINS);
      const origin = request.headers.get('Origin');
      const corsHeaders = buildCorsHeaders(origin, allowedOrigins);

      // 1. Origin whitelist check (when Origin header is present; desktop/no-Origin allowed).
      if (origin && !allowedOrigins.has(origin)) {
        const resp = jsonResponse(
          { error: 'Origin not allowed', code: 'ORIGIN_NOT_ALLOWED' },
          403,
          { Vary: 'Origin' },
        );
        emitSafeLog(logger, {
          route,
          status: 403,
          durationMs: now() - startMs,
          cacheStatus: 'REJECTED',
          code: 'ORIGIN_NOT_ALLOWED',
        });
        return resp;
      }

      // 2. Method whitelist: GET and OPTIONS only.
      if (request.method === 'OPTIONS') {
        const resp = new Response(null, {
          status: 204,
          headers: {
            ...BASE_SECURITY_HEADERS,
            ...corsHeaders,
            Allow: 'GET, OPTIONS',
            'Cache-Control': 'no-store',
          },
        });
        emitSafeLog(logger, {
          route,
          status: 204,
          durationMs: now() - startMs,
          cacheStatus: 'PREFLIGHT',
        });
        return resp;
      }

      if (request.method !== 'GET') {
        const resp = jsonResponse(
          { error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED' },
          405,
          { ...corsHeaders, Allow: 'GET, OPTIONS' },
        );
        emitSafeLog(logger, {
          route,
          status: 405,
          durationMs: now() - startMs,
          cacheStatus: 'REJECTED',
          code: 'METHOD_NOT_ALLOWED',
        });
        return resp;
      }

      // 3. Fixed route whitelist (rejects /bridge, /leaderboard, /games, and all unknown routes).
      if (!Object.hasOwn(ALLOWED_ROUTES, route)) {
        const resp = jsonResponse(
          { error: 'Not found', code: 'ROUTE_NOT_FOUND' },
          404,
          corsHeaders,
        );
        emitSafeLog(logger, {
          route,
          status: 404,
          durationMs: now() - startMs,
          cacheStatus: 'REJECTED',
          code: 'ROUTE_NOT_FOUND',
        });
        return resp;
      }

      // 4. Reject all query parameters (including empty "?" suffix).
      if (url.search !== '' || request.url.includes('?')) {
        const resp = jsonResponse(
          { error: 'Query parameters are not allowed', code: 'QUERY_NOT_ALLOWED' },
          400,
          corsHeaders,
        );
        emitSafeLog(logger, {
          route,
          status: 400,
          durationMs: now() - startMs,
          cacheStatus: 'REJECTED',
          code: 'QUERY_NOT_ALLOWED',
        });
        return resp;
      }

      // 4b. Optional kill-switch for /news until confirmed in official ALS docs.
      if (route === '/news' && !isNewsRouteEnabled(env)) {
        const resp = jsonResponse(
          { error: 'Endpoint pending verification', code: 'ENDPOINT_UNVERIFIED_DISABLED' },
          503,
          { ...corsHeaders, 'X-ALS-Endpoint-Status': 'unverified-disabled' },
        );
        emitSafeLog(logger, {
          route,
          status: 503,
          durationMs: now() - startMs,
          cacheStatus: 'DISABLED',
          code: 'ENDPOINT_UNVERIFIED_DISABLED',
        });
        return resp;
      }

      // 5. Entry per-IP rate limiting (default 30 req / 60s).
      const ipLimit = parsePositiveInt(env?.IP_RATE_LIMIT_MAX, DEFAULT_IP_RATE_LIMIT_MAX);
      const ipWindowMs = parsePositiveInt(env?.IP_RATE_LIMIT_WINDOW_MS, DEFAULT_IP_RATE_LIMIT_WINDOW_MS);
      const clientIp = request.headers.get('CF-Connecting-IP') || 'anonymous';
      const ipResult = ipLimiter.check(clientIp, now(), ipLimit, ipWindowMs);
      if (!ipResult.allowed) {
        const resp = jsonResponse(
          { error: 'Too many requests', code: 'IP_RATE_LIMITED', retryAfter: ipResult.retryAfterSec },
          429,
          { ...corsHeaders, 'Retry-After': String(ipResult.retryAfterSec) },
        );
        emitSafeLog(logger, {
          route,
          status: 429,
          durationMs: now() - startMs,
          cacheStatus: 'IP-LIMITED',
          code: 'IP_RATE_LIMITED',
        });
        return resp;
      }

      // 6. Enforce header-only auth mode, official host allowlist, and non-empty ALS_API_KEY.
      if (!isHeaderAuthModeAllowed(env?.ALS_AUTH_MODE)) {
        const resp = jsonResponse(
          { error: 'Service unavailable', code: 'AUTH_MODE_NOT_ALLOWED' },
          503,
          corsHeaders,
        );
        emitSafeLog(logger, {
          route,
          status: 503,
          durationMs: now() - startMs,
          cacheStatus: 'MISCONFIGURED',
          code: 'AUTH_MODE_NOT_ALLOWED',
        });
        return resp;
      }

      if (!resolveUpstreamOrigin(env?.ALS_UPSTREAM_HOST)) {
        const resp = jsonResponse(
          { error: 'Service unavailable', code: 'UPSTREAM_HOST_INVALID' },
          503,
          corsHeaders,
        );
        emitSafeLog(logger, {
          route,
          status: 503,
          durationMs: now() - startMs,
          cacheStatus: 'MISCONFIGURED',
          code: 'UPSTREAM_HOST_INVALID',
        });
        return resp;
      }

      const apiKey = typeof env?.ALS_API_KEY === 'string' ? env.ALS_API_KEY.trim() : '';
      if (!apiKey) {
        const resp = jsonResponse(
          { error: 'Service unavailable', code: 'UPSTREAM_NOT_CONFIGURED' },
          503,
          corsHeaders,
        );
        emitSafeLog(logger, {
          route,
          status: 503,
          durationMs: now() - startMs,
          cacheStatus: 'MISCONFIGURED',
          code: 'UPSTREAM_NOT_CONFIGURED',
        });
        return resp;
      }

      const routeMeta = ALLOWED_ROUTES[route];

      // 7. Edge cache lookup by canonical path only.
      const cacheKey = buildCanonicalCacheKey(route);
      if (edgeCache && typeof edgeCache.match === 'function') {
        try {
          const cachedResp = await edgeCache.match(cacheKey);
          if (cachedResp && cachedResp.status === 200) {
            const headers = new Headers(cachedResp.headers);
            for (const [k, v] of Object.entries(BASE_SECURITY_HEADERS)) headers.set(k, v);
            for (const [k, v] of Object.entries(corsHeaders)) headers.set(k, v);
            const cachedFetchedAt = headers.get('X-ALS-Fetched-At');
            const cachedFetchedAtMs = cachedFetchedAt ? Date.parse(cachedFetchedAt) : NaN;
            const edgeAgeSec = computeServerAgeSec(cachedFetchedAtMs, now());
            headers.set('X-ALS-Cache', 'HIT-EDGE');
            headers.set('X-ALS-Cache-State', 'fresh');
            headers.set('X-ALS-Age', String(edgeAgeSec));
            headers.set('X-ALS-Endpoint-Status', routeMeta.endpointStatus);
            const out = new Response(cachedResp.body, { status: 200, headers });
            emitSafeLog(logger, {
              route,
              status: 200,
              durationMs: now() - startMs,
              cacheStatus: 'HIT-EDGE',
            });
            return out;
          }
        } catch {
          // Edge cache read error falls through to global coordinator.
        }
      }

      // 8. Route all edge cache misses to the single global Durable Object coordinator.
      const coordinatorNs = env?.ALS_COORDINATOR;
      if (!coordinatorNs || typeof coordinatorNs.idFromName !== 'function' || typeof coordinatorNs.get !== 'function') {
        const resp = jsonResponse(
          { error: 'Service unavailable', code: 'COORDINATOR_UNAVAILABLE', cacheState: 'unavailable' },
          503,
          { ...corsHeaders, 'X-ALS-Cache-State': 'unavailable' },
        );
        emitSafeLog(logger, {
          route,
          status: 503,
          durationMs: now() - startMs,
          cacheStatus: 'COORDINATOR-ERROR',
          code: 'COORDINATOR_UNAVAILABLE',
        });
        return resp;
      }

      let coordinatorResp;
      try {
        const id = coordinatorNs.idFromName(COORDINATOR_SINGLETON_NAME);
        const stub = coordinatorNs.get(id);
        coordinatorResp = await stub.fetch(new URL(route, UPSTREAM_ORIGIN).toString(), {
          method: 'GET',
        });
      } catch {
        const resp = jsonResponse(
          { error: 'Service unavailable', code: 'COORDINATOR_UNAVAILABLE', cacheState: 'unavailable' },
          503,
          { ...corsHeaders, 'X-ALS-Cache-State': 'unavailable' },
        );
        emitSafeLog(logger, {
          route,
          status: 503,
          durationMs: now() - startMs,
          cacheStatus: 'COORDINATOR-ERROR',
          code: 'COORDINATOR_UNAVAILABLE',
        });
        return resp;
      }

      const bodyText = await coordinatorResp.text();
      if (containsSecret(bodyText, apiKey)) {
        const resp = jsonResponse(
          { error: 'Upstream payload rejected', code: 'UPSTREAM_PAYLOAD_REJECTED', cacheState: 'unavailable' },
          502,
          { ...corsHeaders, 'X-ALS-Cache-State': 'unavailable' },
        );
        emitSafeLog(logger, {
          route,
          status: 502,
          durationMs: now() - startMs,
          cacheStatus: 'REJECTED',
          code: 'UPSTREAM_PAYLOAD_REJECTED',
        });
        return resp;
      }

      const respHeaders = new Headers({
        ...BASE_SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        ...corsHeaders,
      });

      const cacheControl = coordinatorResp.headers.get('Cache-Control') || 'no-store';
      respHeaders.set('Cache-Control', cacheControl);

      const xAlsCache = coordinatorResp.headers.get('X-ALS-Cache') || (coordinatorResp.status === 200 ? 'MISS' : 'ERROR');
      respHeaders.set('X-ALS-Cache', xAlsCache);

      const cacheState = coordinatorResp.headers.get('X-ALS-Cache-State')
        || (coordinatorResp.status === 200 ? 'fresh' : 'unavailable');
      respHeaders.set('X-ALS-Cache-State', cacheState);

      const endpointStatus = coordinatorResp.headers.get('X-ALS-Endpoint-Status') || routeMeta.endpointStatus;
      respHeaders.set('X-ALS-Endpoint-Status', endpointStatus);

      const fetchedAt = coordinatorResp.headers.get('X-ALS-Fetched-At');
      if (fetchedAt) respHeaders.set('X-ALS-Fetched-At', fetchedAt);

      const serverAge = coordinatorResp.headers.get('X-ALS-Age');
      if (serverAge !== null) respHeaders.set('X-ALS-Age', serverAge);

      const lastFetchedAt = coordinatorResp.headers.get('X-ALS-Last-Fetched-At');
      if (lastFetchedAt) respHeaders.set('X-ALS-Last-Fetched-At', lastFetchedAt);

      const xTtl = coordinatorResp.headers.get('X-ALS-TTL');
      if (xTtl) respHeaders.set('X-ALS-TTL', xTtl);

      const retryAfter = coordinatorResp.headers.get('Retry-After');
      if (retryAfter) respHeaders.set('Retry-After', retryAfter);

      const finalResponse = new Response(bodyText, {
        status: coordinatorResp.status,
        headers: respHeaders,
      });

      // Only store validated 200 JSON responses in Edge Cache (without Origin-specific ACAO headers).
      if (coordinatorResp.status === 200 && edgeCache && typeof edgeCache.put === 'function') {
        const cacheableHeaders = new Headers({
          ...BASE_SECURITY_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': cacheControl,
          'X-ALS-Endpoint-Status': endpointStatus,
        });
        if (fetchedAt) cacheableHeaders.set('X-ALS-Fetched-At', fetchedAt);
        if (xTtl) cacheableHeaders.set('X-ALS-TTL', xTtl);

        const cachePutPromise = Promise.resolve(
          edgeCache.put(cacheKey, new Response(bodyText, { status: 200, headers: cacheableHeaders })),
        ).catch(() => {});

        if (ctx && typeof ctx.waitUntil === 'function') {
          ctx.waitUntil(cachePutPromise);
        } else {
          await cachePutPromise;
        }
      }

      emitSafeLog(logger, {
        route,
        status: coordinatorResp.status,
        durationMs: now() - startMs,
        cacheStatus: xAlsCache,
      });

      return finalResponse;
    },
  };
}

export default createAlsProxyHandler();
