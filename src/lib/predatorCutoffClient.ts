/**
 * Isolated, offline-verifiable client & fail-closed parser for the official
 * Apex Legends Status Predator endpoint:
 *   GET https://api.apexlegendsstatus.com/predator
 *
 * Security & Honesty Guarantees:
 * 1. Fixed HTTPS endpoint only (never accepts arbitrary URLs, never uses shared proxy).
 * 2. Personal ALS API Key sent strictly via `Authorization` header (never query string,
 *    never echoed in error messages or logs).
 * 3. Disabled by default unless explicitly enabled AND personal key is configured.
 * 4. Conservative rate limiting (<= 4 req/s, min interval >= 250ms), 429 Retry-After
 *    backoff, excessive Retry-After auto-retry pause, TTL cache, in-flight dedup,
 *    and AbortSignal cancellation.
 * 5. Fail-closed schema contract: official public docs do not publish a confirmed
 *    response body or season/split schema. Never fabricates observed schema, never
 *    substitutes local fetch time for upstream source time, and never claims
 *    same-season comparison when season/split or source timestamp is unverified.
 */

import {
  createDirectAlsBudget,
  defaultDirectAlsBudget,
  hashAlsKeyNonSecret,
  MAX_AUTO_RETRY_AFTER_SEC,
  normalizeIsoTimestamp,
  sanitizeAlsError,
  type AlsCacheState,
  type DirectAlsBudget,
} from './alsSharedClient.ts';
import type { PlatformId, PredatorCutoffInfo } from './personalHomeRp.ts';

export { createDirectAlsBudget, defaultDirectAlsBudget, hashAlsKeyNonSecret };
export type { DirectAlsBudget };

export const OFFICIAL_PREDATOR_ENDPOINT = 'https://api.apexlegendsstatus.com/predator' as const;
export const PREDATOR_PLATFORMS: readonly PlatformId[] = ['PC', 'PS4', 'X1', 'SWITCH'] as const;
export const DEFAULT_PREDATOR_CACHE_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_PREDATOR_MIN_INTERVAL_MS = 250; // <= 4 req/s, conservative under official <= 5 req/s
export const DEFAULT_PREDATOR_TIMEOUT_MS = 12_000;

export type PredatorFetchStatus =
  | 'disabled'
  | 'unconfigured'
  | 'ok'
  | 'unverified-schema'
  | 'auth-error'
  | 'rate-limited'
  | 'network-error'
  | 'aborted'
  | 'invalid-payload';

export interface PredatorPlatformCutoff {
  platform: PlatformId;
  cutoffRp: number | null;
  /** Strictly parsed from explicit upstream source fields; NEVER fabricated from local fetch time. */
  sourceUpdatedAt: string | null;
  sourceTimeVerified: boolean;
  season: string | null;
  split: string | null;
  seasonSplitVerified: boolean;
  /** True only when cutoffRp, explicit sourceUpdatedAt, and explicit season+split are all verified. */
  schemaVerified: boolean;
  foundRank?: number | null;
  totalMastersAndPreds?: number | null;
  unverifiedReason?: string;
}

export interface ParsedPredatorPayload {
  platforms: Partial<Record<PlatformId, PredatorPlatformCutoff>>;
  /** True only if at least one platform entry has valid numeric cutoffRp. */
  hasAnyPlatformData: boolean;
  /** True only if every parsed platform entry satisfies full verified contract. */
  allPlatformsVerified: boolean;
  /** Diagnostic summary when payload lacks confirmed fields (never contains secrets). */
  unverifiedReason?: string;
}

export interface PredatorCutoffFetchResult {
  status: PredatorFetchStatus;
  /** True ONLY when upstream succeeded AND requested/available data is verified live (never true on static fallback). */
  live: boolean;
  fromCache: boolean;
  cacheState: AlsCacheState;
  platforms: Partial<Record<PlatformId, PredatorPlatformCutoff>>;
  /** Local wall-clock fetch completion timestamp (diagnostic only; NEVER used as sourceUpdatedAt). */
  fetchedAtMs?: number;
  retryAfterSec?: number;
  autoRetryPaused?: boolean;
  error?: string;
}

export interface PredatorCutoffConfigInput {
  enabled?: boolean;
  alsApiKey?: string;
}

export interface NativePredatorRawResponse {
  status: number;
  body?: unknown;
  retryAfterHeader?: string | null;
  cacheStateHeader?: string | null;
  lastFetchedAtHeader?: string | null;
  networkError?: boolean;
}

export interface PredatorCutoffClientDeps {
  fetchImpl?: typeof fetch;
  nativeFetch?: (apiKey: string) => Promise<NativePredatorRawResponse>;
  now?: () => number;
  cacheTtlMs?: number;
  minIntervalMs?: number;
  timeoutMs?: number;
  budget?: DirectAlsBudget;
}

export interface PredatorFetchOptions {
  signal?: AbortSignal;
  forceRefresh?: boolean;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function parseFiniteNonNegativeInt(val: unknown): number | null {
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val < 0 || !Number.isInteger(val)) return null;
    return val;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  return null;
}

/**
 * Strictly parses an explicit upstream source timestamp from a JSON field.
 * Accepts:
 * - RFC 3339 / ISO 8601 string (validated via normalizeIsoTimestamp)
 * - Positive Unix epoch seconds (10-digit integer, 2019..2100) or milliseconds (13-digit integer)
 * Rejects missing, zero, negative, non-finite, or malformed values.
 * NEVER falls back to local clock / fetch time.
 */
export function parseExplicitSourceTimestamp(raw: unknown): string | null {
  if (typeof raw === 'string') {
    const iso = normalizeIsoTimestamp(raw);
    if (iso) return iso;
    const trimmed = raw.trim();
    if (/^\d{10}$/.test(trimmed)) {
      const sec = Number(trimmed);
      if (sec >= 1_546_300_800 && sec <= 4_102_444_800) {
        return new Date(sec * 1000).toISOString();
      }
    }
    return null;
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && Number.isInteger(raw)) {
    if (raw >= 1_546_300_800 && raw <= 4_102_444_800) {
      return new Date(raw * 1000).toISOString();
    }
    if (raw >= 1_546_300_800_000 && raw <= 4_102_444_800_000) {
      return new Date(raw).toISOString();
    }
  }
  return null;
}

function parseNonEmptyToken(raw: unknown, maxLen = 32): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && Number.isInteger(raw) && raw > 0) {
    return String(raw);
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  return trimmed;
}

function extractPlatformBucket(root: Record<string, unknown>, platform: PlatformId): Record<string, unknown> | null {
  // Defensive candidate paths (synthetic contract; official public docs do not publish a fixed schema).
  // Strictly reads ONLY the requested platform key — never falls back across platforms.
  const rpNode = isPlainObject(root.RP) ? root.RP : isPlainObject(root.rp) ? root.rp : null;
  if (rpNode && isPlainObject(rpNode[platform])) {
    return rpNode[platform] as Record<string, unknown>;
  }
  if (isPlainObject(root[platform])) {
    return root[platform] as Record<string, unknown>;
  }
  return null;
}

/**
 * Defensive, fail-closed parser for `GET https://api.apexlegendsstatus.com/predator`.
 *
 * Because the official public documentation does not confirm exact response body
 * or season/split fields:
 * - Never invents missing fields.
 * - Never uses local fetch time as `sourceUpdatedAt`.
 * - Sets `schemaVerified = false` and populates `unverifiedReason` ("数据/赛段未验证")
 *   whenever explicit `sourceUpdatedAt` or explicit `season`+`split` is missing.
 */
export function parsePredatorCutoffPayload(raw: unknown): ParsedPredatorPayload {
  if (!isPlainObject(raw) || raw.Error !== undefined) {
    return {
      platforms: {},
      hasAnyPlatformData: false,
      allPlatformsVerified: false,
      unverifiedReason: '响应结构无效或包含上游错误，数据/赛段未验证',
    };
  }

  const rootSeason = parseNonEmptyToken(raw.season ?? raw.currentSeason);
  const rootSplit = parseNonEmptyToken(raw.split ?? raw.currentSplit);
  const rootUpdatedAt = parseExplicitSourceTimestamp(
    raw.updatedAt ?? raw.updateTimestamp ?? raw.lastUpdated,
  );

  const platforms: Partial<Record<PlatformId, PredatorPlatformCutoff>> = {};
  let hasAnyPlatformData = false;
  let allPlatformsVerified = true;

  for (const platform of PREDATOR_PLATFORMS) {
    const bucket = extractPlatformBucket(raw, platform);
    if (!bucket) continue;

    const cutoffRp = parseFiniteNonNegativeInt(bucket.val ?? bucket.cutoffRp ?? bucket.rp);
    if (cutoffRp === null) continue;

    hasAnyPlatformData = true;
    const sourceUpdatedAt =
      parseExplicitSourceTimestamp(
        bucket.updateTimestamp ?? bucket.updatedAt ?? bucket.lastUpdated,
      ) ?? rootUpdatedAt;
    const season = parseNonEmptyToken(bucket.season ?? bucket.rankedSeason) ?? rootSeason;
    const split = parseNonEmptyToken(bucket.split ?? bucket.rankedSplit) ?? rootSplit;

    const sourceTimeVerified = sourceUpdatedAt !== null;
    const seasonSplitVerified = season !== null && split !== null;
    const schemaVerified = sourceTimeVerified && seasonSplitVerified;

    let unverifiedReason: string | undefined;
    if (!schemaVerified) {
      allPlatformsVerified = false;
      if (!seasonSplitVerified && !sourceTimeVerified) {
        unverifiedReason = '缺少上游赛季/赛段与源更新时间字段（数据/赛段未验证）';
      } else if (!seasonSplitVerified) {
        unverifiedReason = '缺少上游赛季/赛段字段（赛段未验证，禁止宣称当前赛段同比）';
      } else {
        unverifiedReason = '缺少上游源更新时间字段（源时间未验证，禁止以拉取时间冒充）';
      }
    }

    platforms[platform] = {
      platform,
      cutoffRp,
      sourceUpdatedAt,
      sourceTimeVerified,
      season,
      split,
      seasonSplitVerified,
      schemaVerified,
      foundRank: parseFiniteNonNegativeInt(bucket.foundRank),
      totalMastersAndPreds: parseFiniteNonNegativeInt(bucket.totalMastersAndPreds),
      unverifiedReason,
    };
  }

  if (!hasAnyPlatformData) {
    return {
      platforms: {},
      hasAnyPlatformData: false,
      allPlatformsVerified: false,
      unverifiedReason: '未解析到任何平台的有效猎杀门槛字段（数据/赛段未验证）',
    };
  }

  return {
    platforms,
    hasAnyPlatformData,
    allPlatformsVerified,
    unverifiedReason: allPlatformsVerified
      ? undefined
      : '部分或全部平台缺少确证赛段或源时间字段（数据/赛段未验证）',
  };
}

/**
 * Selects the cutoff descriptor for a specific account platform.
 * Strictly enforces platform isolation and fail-closed fallback:
 * - Never substitutes PC live data for PS4/X1/SWITCH (or vice versa).
 * - Never marks a bundled static snapshot as live.
 * - When live API returned data for the requested platform:
 *   - If `schemaVerified === true`: emits verified live `PredatorCutoffInfo`.
 *   - If `schemaVerified === false`: emits fail-closed `PredatorCutoffInfo`
 *     (`schemaVerified: false`, `seasonSplitVerified`, `sourceTimeVerified`) so UI
 *     displays "数据/赛段未验证" rather than claiming live same-season delta.
 * - When live API is disabled, unconfigured, failed, or missing the platform:
 *   falls back to the provided bundled static snapshot (PC only) with `isBundledSnapshot: true`.
 */
export function selectPredatorCutoffForPlatform(params: {
  accountPlatform: PlatformId;
  liveResult: PredatorCutoffFetchResult | null;
  staticFallback: PredatorCutoffInfo;
}): PredatorCutoffInfo {
  const { accountPlatform, liveResult, staticFallback } = params;
  const staticEntry: PredatorCutoffInfo = {
    ...staticFallback,
    isBundledSnapshot: true,
    sourceKind: 'bundled-snapshot',
  };

  if (!liveResult) return staticEntry;
  if (liveResult.status !== 'ok' && liveResult.status !== 'unverified-schema') {
    return staticEntry;
  }

  const entry = liveResult.platforms[accountPlatform];
  if (!entry || entry.cutoffRp === null) {
    // Platform missing in live payload: fail-closed, never borrow another platform's cutoff.
    return {
      platform: accountPlatform,
      season: '',
      split: '',
      cutoffRp: null,
      updatedAt: null,
      isBundledSnapshot: false,
      sourceKind: 'live-api',
      schemaVerified: false,
      seasonSplitVerified: false,
      sourceTimeVerified: false,
      unverifiedReason: `实时响应缺少 ${accountPlatform} 平台门槛数据`,
    };
  }

  return {
    platform: entry.platform,
    season: entry.season ?? '',
    split: entry.split ?? '',
    cutoffRp: entry.cutoffRp,
    updatedAt: entry.sourceUpdatedAt,
    isBundledSnapshot: false,
    sourceKind: 'live-api',
    schemaVerified: entry.schemaVerified,
    seasonSplitVerified: entry.seasonSplitVerified,
    sourceTimeVerified: entry.sourceTimeVerified,
    unverifiedReason: entry.unverifiedReason,
  };
}

function hashApiKeyNonSecret(key: string): string {
  return hashAlsKeyNonSecret(key);
}

function cancelUnreadBody(resp: Response): void {
  try {
    void resp.body?.cancel?.().catch?.(() => {});
  } catch {
    // Ignore mock Response cancellation errors.
  }
}

function createAbortError(): Error {
  const err = new Error('aborted');
  err.name = 'AbortError';
  return err;
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(createAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

interface CacheEntry {
  keyHash: string;
  storedAtMs: number;
  result: PredatorCutoffFetchResult;
}

interface InFlightEntry {
  keyHash: string;
  controller: AbortController;
  consumers: number;
  settled: boolean;
  promise: Promise<PredatorCutoffFetchResult>;
}

export interface PredatorCutoffClient {
  fetchCutoffs(
    config: PredatorCutoffConfigInput,
    options?: PredatorFetchOptions,
  ): Promise<PredatorCutoffFetchResult>;
  clearCache(): void;
  getRateLimitState(): {
    lastRequestAtMs: number;
    cooldownUntilMs: number;
    autoRetryPaused: boolean;
  };
}

export function createPredatorCutoffClient(
  deps: PredatorCutoffClientDeps = {},
): PredatorCutoffClient {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const nativeFetch = deps.nativeFetch;
  const now = deps.now ?? (() => Date.now());
  const cacheTtlMs =
    typeof deps.cacheTtlMs === 'number' && Number.isFinite(deps.cacheTtlMs) && deps.cacheTtlMs > 0
      ? deps.cacheTtlMs
      : DEFAULT_PREDATOR_CACHE_TTL_MS;
  const minIntervalMs =
    typeof deps.minIntervalMs === 'number' && Number.isFinite(deps.minIntervalMs) && deps.minIntervalMs >= 200
      ? deps.minIntervalMs
      : DEFAULT_PREDATOR_MIN_INTERVAL_MS;
  const timeoutMs =
    typeof deps.timeoutMs === 'number' && Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0
      ? deps.timeoutMs
      : DEFAULT_PREDATOR_TIMEOUT_MS;
  const budget: DirectAlsBudget =
    deps.budget ?? (deps.fetchImpl || deps.nativeFetch ? createDirectAlsBudget({ now }) : defaultDirectAlsBudget);

  let cache: CacheEntry | null = null;
  let inFlight: InFlightEntry | null = null;
  let lastRequestAtMs = 0;
  let lastKeyHash = '';
  let cooldownUntilMs = 0;
  let autoRetryPaused = false;

  function cloneResult(res: PredatorCutoffFetchResult, fromCache: boolean): PredatorCutoffFetchResult {
    const platforms: Partial<Record<PlatformId, PredatorPlatformCutoff>> = {};
    for (const [k, v] of Object.entries(res.platforms)) {
      if (v) platforms[k as PlatformId] = { ...v };
    }
    return { ...res, fromCache, platforms };
  }

  function handleHttpError(
    apiKey: string,
    status: number,
    headers: Headers | Record<string, string | null | undefined> | null,
    body: unknown,
    nowMs: number,
  ): PredatorCutoffFetchResult {
    const sanitized = sanitizeAlsError(status, headers, body, nowMs);
    if (status === 401 || status === 403) {
      return {
        status: 'auth-error',
        live: false,
        fromCache: false,
        cacheState: 'unavailable',
        platforms: {},
        error: 'ALS 个人 Key 鉴权失败或未关联 Discord 授权（HTTP 401/403），已回退静态参考',
      };
    }
    if (status === 429 || status === 503) {
      budget.recordRateLimit(apiKey, {
        retryAfterSec: sanitized.retryAfterSec,
        autoRetryPaused: sanitized.autoRetryPaused,
        nowMs,
      });
      if (sanitized.autoRetryPaused) {
        autoRetryPaused = true;
      } else {
        const waitSec = sanitized.retryAfterSec ?? 30;
        const clampedSec = Math.min(MAX_AUTO_RETRY_AFTER_SEC, Math.max(1, waitSec));
        cooldownUntilMs = Math.max(cooldownUntilMs, nowMs + clampedSec * 1000);
      }
      return {
        status: 'rate-limited',
        live: false,
        fromCache: false,
        cacheState: sanitized.cacheState,
        platforms: {},
        retryAfterSec: sanitized.retryAfterSec,
        autoRetryPaused: sanitized.autoRetryPaused,
        error: sanitized.error,
      };
    }
    return {
      status: 'network-error',
      live: false,
      fromCache: false,
      cacheState: 'unavailable',
      platforms: {},
      error: '猎杀门槛实时接口请求失败，已回退静态参考',
    };
  }

  async function executeUpstream(
    apiKey: string,
    controller: AbortController,
  ): Promise<PredatorCutoffFetchResult> {
    const startedMs = now();
    lastRequestAtMs = startedMs;
    lastKeyHash = hashApiKeyNonSecret(apiKey);

    if (nativeFetch) {
      try {
        const nativeRes = await raceWithSignal(nativeFetch(apiKey), controller.signal);
        if (nativeRes.networkError) {
          return {
            status: 'network-error',
            live: false,
            fromCache: false,
            cacheState: 'unavailable',
            platforms: {},
            error: '猎杀门槛实时接口网络不可达，已回退静态参考',
          };
        }
        if (nativeRes.status < 200 || nativeRes.status >= 300) {
          return handleHttpError(
            apiKey,
            nativeRes.status,
            {
              'Retry-After': nativeRes.retryAfterHeader ?? null,
              'X-ALS-Cache-State': nativeRes.cacheStateHeader ?? null,
              'X-ALS-Last-Fetched-At': nativeRes.lastFetchedAtHeader ?? null,
            },
            nativeRes.body,
            now(),
          );
        }
        return finalizePayload(nativeRes.body, now());
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) {
          return {
            status: 'aborted',
            live: false,
            fromCache: false,
            cacheState: 'unavailable',
            platforms: {},
          };
        }
        return {
          status: 'network-error',
          live: false,
          fromCache: false,
          cacheState: 'unavailable',
          platforms: {},
          error: '猎杀门槛实时接口请求失败，已回退静态参考',
        };
      }
    }

    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let rawFetch: Promise<Response>;
    try {
      rawFetch = Promise.resolve(
        fetchImpl(OFFICIAL_PREDATOR_ENDPOINT, {
          method: 'GET',
          cache: 'no-store',
          headers: {
            Accept: 'application/json',
            Authorization: apiKey,
          },
          signal: controller.signal,
        }),
      );
    } catch (err) {
      rawFetch = Promise.reject(err);
    }

    try {
      const resp = await raceWithSignal(rawFetch, controller.signal);
      if (!resp.ok) {
        let errBody: unknown = null;
        try {
          errBody = await raceWithSignal(resp.json(), controller.signal);
        } catch {
          cancelUnreadBody(resp);
        }
        return handleHttpError(apiKey, resp.status, resp.headers, errBody, now());
      }

      let payload: unknown;
      try {
        payload = await raceWithSignal(resp.json(), controller.signal);
      } catch {
        cancelUnreadBody(resp);
        return {
          status: 'invalid-payload',
          live: false,
          fromCache: false,
          cacheState: 'unavailable',
          platforms: {},
          error: '猎杀门槛响应 JSON 无法解析，已回退静态参考',
        };
      }

      return finalizePayload(payload, now());
    } catch (err) {
      rawFetch.then((lateResp) => cancelUnreadBody(lateResp), () => {});
      if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) {
        return {
          status: 'aborted',
          live: false,
          fromCache: false,
          cacheState: 'unavailable',
          platforms: {},
        };
      }
      return {
        status: 'network-error',
        live: false,
        fromCache: false,
        cacheState: 'unavailable',
        platforms: {},
        error: '猎杀门槛实时接口网络不可达，已回退静态参考',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  function finalizePayload(payload: unknown, completedMs: number): PredatorCutoffFetchResult {
    const parsed = parsePredatorCutoffPayload(payload);
    if (!parsed.hasAnyPlatformData) {
      return {
        status: 'invalid-payload',
        live: false,
        fromCache: false,
        cacheState: 'unavailable',
        platforms: {},
        fetchedAtMs: completedMs,
        error: parsed.unverifiedReason ?? '未解析到有效猎杀门槛数据',
      };
    }
    if (!parsed.allPlatformsVerified) {
      return {
        status: 'unverified-schema',
        live: false,
        fromCache: false,
        cacheState: 'fresh',
        platforms: parsed.platforms,
        fetchedAtMs: completedMs,
        error: parsed.unverifiedReason,
      };
    }
    return {
      status: 'ok',
      live: true,
      fromCache: false,
      cacheState: 'fresh',
      platforms: parsed.platforms,
      fetchedAtMs: completedMs,
    };
  }

  async function fetchCutoffs(
    config: PredatorCutoffConfigInput,
    options: PredatorFetchOptions = {},
  ): Promise<PredatorCutoffFetchResult> {
    if (!config.enabled) {
      cache = null;
      return {
        status: 'disabled',
        live: false,
        fromCache: false,
        cacheState: 'unavailable',
        platforms: {},
      };
    }

    const apiKey = typeof config.alsApiKey === 'string' ? config.alsApiKey.trim() : '';
    if (!apiKey) {
      cache = null;
      return {
        status: 'unconfigured',
        live: false,
        fromCache: false,
        cacheState: 'unavailable',
        platforms: {},
      };
    }

    if (options.signal?.aborted) {
      return {
        status: 'aborted',
        live: false,
        fromCache: false,
        cacheState: 'unavailable',
        platforms: {},
      };
    }

    const keyHash = hashApiKeyNonSecret(apiKey);
    const nowMs = now();

    // Immediately isolate cache on key switch
    if (cache && cache.keyHash !== keyHash) {
      cache = null;
    }

    // 1. Fresh TTL cache hit (avoids redundant requests on re-render or account switch)
    if (
      !options.forceRefresh &&
      cache &&
      cache.keyHash === keyHash &&
      nowMs - cache.storedAtMs < cacheTtlMs
    ) {
      return cloneResult(cache.result, true);
    }

    // 2. Deduplicate in-flight request for the same key before consuming budget
    if (inFlight && inFlight.keyHash === keyHash && !inFlight.settled) {
      return attachToInFlight(inFlight, options.signal);
    }

    // 3. Check shared autoRetryPaused & 429 cooldown BEFORE min-interval throttle
    const budgetState = budget.getState(apiKey, nowMs);
    if (budgetState.autoRetryPaused && !options.forceRefresh) {
      autoRetryPaused = true;
      return {
        status: 'rate-limited',
        live: false,
        fromCache: false,
        cacheState: 'unavailable',
        platforms: {},
        autoRetryPaused: true,
        error: 'ALS 上游返回异常限流等待时长，当前不会自动重试，请稍后手动刷新',
      };
    }
    if (budgetState.cooldownUntilMs > nowMs) {
      const remainingSec = Math.max(1, Math.ceil((budgetState.cooldownUntilMs - nowMs) / 1000));
      cooldownUntilMs = Math.max(cooldownUntilMs, budgetState.cooldownUntilMs);
      return {
        status: 'rate-limited',
        live: false,
        fromCache: false,
        cacheState: 'unavailable',
        platforms: {},
        retryAfterSec: remainingSec,
        error: `ALS 猎杀接口限流退避中，请约 ${remainingSec} 秒后再试`,
      };
    }

    // 4. Enforce per-key predator min-interval guard
    if (lastRequestAtMs > 0 && lastKeyHash === keyHash && nowMs - lastRequestAtMs < minIntervalMs) {
      if (cache && cache.keyHash === keyHash && nowMs - cache.storedAtMs < cacheTtlMs) {
        return cloneResult(cache.result, true);
      }
      return {
        status: 'rate-limited',
        live: false,
        fromCache: false,
        cacheState: 'unavailable',
        platforms: {},
        retryAfterSec: 1,
        error: 'ALS 请求节流保护中（保守 ≤ 4 次/秒），请稍候',
      };
    }

    // 5. Acquire shared direct-ALS budget (<= 4 req/s sliding window + shared 429 cooldown)
    const acq = budget.tryAcquire(apiKey, 1, {
      nowMs,
      ignoreAutoRetryPaused: Boolean(options.forceRefresh),
    });
    if (!acq.allowed) {
      if (acq.reason === 'auto-retry-paused') {
        autoRetryPaused = true;
        return {
          status: 'rate-limited',
          live: false,
          fromCache: false,
          cacheState: 'unavailable',
          platforms: {},
          autoRetryPaused: true,
          error: 'ALS 上游返回异常限流等待时长，当前不会自动重试，请稍后手动刷新',
        };
      }
      if (acq.reason === 'cooldown') {
        const remainingSec = acq.retryAfterSec ?? 1;
        cooldownUntilMs = Math.max(cooldownUntilMs, nowMs + remainingSec * 1000);
        return {
          status: 'rate-limited',
          live: false,
          fromCache: false,
          cacheState: 'unavailable',
          platforms: {},
          retryAfterSec: remainingSec,
          error: `ALS 猎杀接口限流退避中，请约 ${remainingSec} 秒后再试`,
        };
      }
      if (cache && cache.keyHash === keyHash && nowMs - cache.storedAtMs < cacheTtlMs) {
        return cloneResult(cache.result, true);
      }
      return {
        status: 'rate-limited',
        live: false,
        fromCache: false,
        cacheState: 'unavailable',
        platforms: {},
        retryAfterSec: acq.retryAfterSec ?? 1,
        error: 'ALS 请求节流保护中（保守 ≤ 4 次/秒），请稍候',
      };
    }
    if (options.forceRefresh) {
      autoRetryPaused = false;
    }

    const controller = new AbortController();
    const entry: InFlightEntry = {
      keyHash,
      controller,
      consumers: 0,
      settled: false,
      promise: Promise.resolve({
        status: 'network-error',
        live: false,
        fromCache: false,
        cacheState: 'unavailable',
        platforms: {},
      }),
    };

    entry.promise = executeUpstream(apiKey, controller).then((res) => {
      if (res.status === 'ok' || res.status === 'unverified-schema') {
        cache = {
          keyHash,
          storedAtMs: now(),
          result: cloneResult(res, false),
        };
      }
      return res;
    }).finally(() => {
      entry.settled = true;
      if (inFlight === entry) {
        inFlight = null;
      }
    });

    inFlight = entry;
    return attachToInFlight(entry, options.signal);
  }

  function attachToInFlight(
    entry: InFlightEntry,
    signal?: AbortSignal,
  ): Promise<PredatorCutoffFetchResult> {
    entry.consumers += 1;
    return new Promise<PredatorCutoffFetchResult>((resolve) => {
      let done = false;

      const detach = (aborted: boolean) => {
        if (done) return false;
        done = true;
        if (signal) signal.removeEventListener('abort', onAbort);
        entry.consumers = Math.max(0, entry.consumers - 1);
        if (aborted && entry.consumers === 0 && !entry.settled) {
          entry.settled = true;
          if (inFlight === entry) inFlight = null;
          entry.controller.abort();
        }
        return true;
      };

      const onAbort = () => {
        if (detach(true)) {
          resolve({
            status: 'aborted',
            live: false,
            fromCache: false,
            cacheState: 'unavailable',
            platforms: {},
          });
        }
      };

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      void entry.promise.then((res) => {
        if (detach(false)) {
          resolve(cloneResult(res, false));
        }
      });
    });
  }

  return {
    fetchCutoffs,
    clearCache() {
      cache = null;
      cooldownUntilMs = 0;
      autoRetryPaused = false;
      lastRequestAtMs = 0;
      lastKeyHash = '';
      budget.reset();
    },
    getRateLimitState() {
      return {
        lastRequestAtMs,
        cooldownUntilMs,
        autoRetryPaused,
      };
    },
  };
}

export const defaultPredatorCutoffClient = createPredatorCutoffClient();
