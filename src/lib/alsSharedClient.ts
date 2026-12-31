/**
 * Offline-testable shared ALS client logic for confirmed read-only endpoints
 * (`/maprotation` and `/servers` only).
 *
 * Priority (identical on Web and Tauri):
 *   1. Existing custom proxy (`workerUrl`)
 *   2. Personal ALS API Key (`alsApiKey`, direct request)
 *   3. Configurable shared ALS proxy (`sharedAlsProxyUrl`, empty/disabled by default)
 *   4. Local demo preview fallback (only when all three are empty)
 *
 * Isolation guarantees:
 * - `sharedAlsProxyUrl` NEVER affects update/preset/download `workerUrl` channels.
 * - `sharedAlsProxyUrl` NEVER serves `/bridge` (player search / tracker) or `/news`.
 * - No real key is ever embedded, logged, or echoed in sanitized error messages.
 */

export type AlsSourceMode = 'custom-proxy' | 'personal-key' | 'shared-proxy' | 'demo';
export type AlsCacheState = 'fresh' | 'expired' | 'unavailable';
export type AlsCountdownSource = 'server-age' | 'fetched-at-fallback' | 'raw-remaining';

export interface AlsMapRotationItem {
  mode: string;
  currentMap: string;
  currentMapEn: string;
  nextMap: string;
  nextMapEn: string;
  remainingSeconds: number;
}

export interface AlsServerStatusItem {
  region: string;
  group: 'EA 登录' | 'Apex 匹配' | '跨平台' | '社区区服';
  status: 'UP' | 'SLOW' | 'DOWN';
  responseTimeMs: number;
}

export interface AlsMapAndServersResponse {
  maps: AlsMapRotationItem[];
  servers: AlsServerStatusItem[];
  live: boolean;
  sourceMode: AlsSourceMode;
  cacheState: AlsCacheState;
  fetchedAt?: string;
  serverAgeSec?: number;
  countdownSource?: AlsCountdownSource;
  lastFetchedAt?: string;
  retryAfterSec?: number;
  autoRetryPaused?: boolean;
  manualRecoveryRequired?: boolean;
  error?: string;
}

export interface AlsSourceConfigInput {
  workerUrl?: string;
  alsApiKey?: string;
  sharedAlsProxyUrl?: string;
}

export interface ResolvedAlsSource {
  mode: AlsSourceMode;
  baseUrl?: string;
  apiKey?: string;
}

const DIRECT_ALS_ORIGIN = 'https://api.mozambiquehe.re';
export const MAX_AUTO_RETRY_AFTER_SEC = 3600;
const MAX_TIMESTAMP_LEN = 64;
const RFC3339_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:[Zz]|([+-])(\d{2}):(\d{2}))$/;

const MAP_CN: Record<string, string> = {
  "World's Edge": '世界尽头',
  'Storm Point': '风暴点',
  'Olympus': '奥林匹斯',
  'Broken Moon': '破碎月球',
  "Kings Canyon": '诸王峡谷',
  'E-District': '电流区',
  'Skull Town': '骷髅镇',
  'Habitat 4': '栖息地 4',
  'Wattsons Pylon': '沃特森塔',
};

function translateMapName(en: string): string {
  return MAP_CN[en] ?? en;
}

export const DEMO_MAPS: AlsMapRotationItem[] = [
  { mode: '匹配模式', currentMap: '世界尽头', currentMapEn: "World's Edge", nextMap: '风暴点', nextMapEn: 'Storm Point', remainingSeconds: 3167 },
  { mode: '排位模式', currentMap: '电流区', currentMapEn: 'E-District', nextMap: '世界尽头', nextMapEn: "World's Edge", remainingSeconds: 3167 },
  { mode: '外卡模式', currentMap: '电流区', currentMapEn: 'E-District', nextMap: '破碎月球', nextMapEn: 'Broken Moon', remainingSeconds: 3167 },
  { mode: '限时模式 · 混战', currentMap: '沃特森塔', currentMapEn: "Wattson's Pylon", nextMap: '骷髅镇 (团队死斗)', nextMapEn: 'Skull Town', remainingSeconds: 467 },
];

export const DEMO_SERVERS: AlsServerStatusItem[] = [
  { region: 'Tokyo (东京)', group: 'Apex 匹配', status: 'UP', responseTimeMs: 48 },
  { region: 'Singapore (新加坡)', group: 'Apex 匹配', status: 'UP', responseTimeMs: 62 },
  { region: 'Hong Kong, China (中国香港)', group: 'Apex 匹配', status: 'SLOW', responseTimeMs: 118 },
  { region: 'US West (美西)', group: 'Apex 匹配', status: 'UP', responseTimeMs: 152 },
  { region: 'EA Login (亚太)', group: 'EA 登录', status: 'UP', responseTimeMs: 54 },
  { region: 'EA Accounts (全球)', group: 'EA 登录', status: 'UP', responseTimeMs: 81 },
  { region: 'Steam Auth', group: 'Apex 匹配', status: 'UP', responseTimeMs: 42 },
  { region: 'Crossplay 服务', group: '跨平台', status: 'UP', responseTimeMs: 69 },
];

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

/**
 * Strictly validates and normalizes an RFC 3339 / ISO 8601 timestamp string
 * into canonical UTC ISO format (`YYYY-MM-DDTHH:mm:ss.sssZ`).
 * Rejects arbitrary text, overly long strings, whitespace/control chars, and invalid calendar dates.
 */
export function normalizeIsoTimestamp(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_TIMESTAMP_LEN) return undefined;
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) return undefined;
  const m = RFC3339_RE.exec(trimmed);
  if (!m) return undefined;

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  if (month < 1 || month > 12) return undefined;
  if (day < 1 || day > daysInMonth(year, month)) return undefined;
  if (hour > 23 || minute > 59 || second > 59) return undefined;
  if (m[8] !== undefined) {
    const tzHour = Number(m[9]);
    const tzMin = Number(m[10]);
    if (tzHour > 23 || tzMin > 59) return undefined;
  }

  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) return undefined;
  return new Date(parsedMs).toISOString();
}

/**
 * Validates and normalizes a proxy base URL using the WHATWG URL parser.
 * Rejects non-HTTP(S) schemes, invalid hosts/ports, embedded credentials,
 * query strings, fragments, and embedded whitespace/control characters.
 */
export function normalizeProxyBaseUrl(raw?: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) return '';
  if (trimmed.includes('?') || trimmed.includes('#')) return '';
  const schemeEnd = trimmed.indexOf('://');
  if (schemeEnd <= 0) return '';
  const afterScheme = trimmed.slice(schemeEnd + 3);
  const slashIdx = afterScheme.indexOf('/');
  const rawAuthority = slashIdx === -1 ? afterScheme : afterScheme.slice(0, slashIdx);
  if (!rawAuthority || rawAuthority.includes('@')) return '';

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (!parsed.hostname) return '';
    if (parsed.username || parsed.password) return '';
    if (parsed.search || parsed.hash) return '';
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${pathname}`;
  } catch {
    return '';
  }
}

/**
 * Resolves the active ALS data source for `/maprotation` and `/servers` using
 * strict priority: custom proxy > personal Key > shared proxy > demo.
 */
export function resolveAlsMapServerSource(input: AlsSourceConfigInput): ResolvedAlsSource {
  const customProxy = normalizeProxyBaseUrl(input.workerUrl);
  if (customProxy) {
    return { mode: 'custom-proxy', baseUrl: customProxy };
  }

  const personalKey = typeof input.alsApiKey === 'string' ? input.alsApiKey.trim() : '';
  if (personalKey) {
    return { mode: 'personal-key', apiKey: personalKey };
  }

  const sharedProxy = normalizeProxyBaseUrl(input.sharedAlsProxyUrl);
  if (sharedProxy) {
    return { mode: 'shared-proxy', baseUrl: sharedProxy };
  }

  return { mode: 'demo' };
}

/**
 * Computes elapsed cache age in whole seconds from an `X-ALS-Fetched-At` ISO header.
 */
export function computeCacheAgeSeconds(
  fetchedAtIso: string | null | undefined,
  nowMs: number = Date.now(),
): number {
  const normalized = normalizeIsoTimestamp(fetchedAtIso);
  if (!normalized) return 0;
  const parsed = Date.parse(normalized);
  if (!Number.isFinite(parsed)) return 0;
  const deltaMs = nowMs - parsed;
  if (deltaMs <= 0) return 0;
  return Math.floor(deltaMs / 1000);
}

/**
 * Pure helper: computes remaining seconds from a server-provided duration,
 * server cache age, and local monotonic elapsed seconds.
 * Returns `null` if any input is non-finite or negative.
 */
export function remainingFromServerAge(
  durationSec: number,
  serverAgeSec: number,
  elapsedMonotonicSec: number,
): number | null {
  if (!Number.isFinite(durationSec) || !Number.isFinite(serverAgeSec) || !Number.isFinite(elapsedMonotonicSec)) {
    return null;
  }
  if (durationSec < 0 || serverAgeSec < 0 || elapsedMonotonicSec < 0) {
    return null;
  }
  const result = durationSec - serverAgeSec - elapsedMonotonicSec;
  return Math.max(0, result);
}

/**
 * Strictly parses `X-ALS-Age` (ASCII non-negative integer seconds only).
 * Rejects empty, negative, fractional, scientific notation, whitespace-in-middle, or overflow.
 */
export function parseServerAgeSeconds(raw: string | null | undefined): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < 0) return undefined;
  return n;
}

/**
 * Deducts proxy cache age from `remainingSecs`, clamped to >= 0.
 * Prefers server-computed `serverAgeSec` via `remainingFromServerAge` when valid.
 */
export function adjustRemainingSeconds(
  rawRemainingSecs: unknown,
  fetchedAtIso: string | null | undefined,
  nowMs: number = Date.now(),
  serverAgeSec?: number,
  elapsedMonotonicSec: number = 0,
): number {
  const base = Number(rawRemainingSecs);
  if (!Number.isFinite(base) || base <= 0) return 0;
  const flooredBase = Math.floor(base);
  if (serverAgeSec !== undefined) {
    const fromServerAge = remainingFromServerAge(flooredBase, serverAgeSec, elapsedMonotonicSec);
    if (fromServerAge !== null) return Math.floor(fromServerAge);
  }
  const ageSec = computeCacheAgeSeconds(fetchedAtIso, nowMs);
  return Math.max(0, flooredBase - ageSec);
}

function readHeader(
  headers: Headers | Record<string, string | null | undefined> | null | undefined,
  name: string,
): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === 'function') {
    return (headers as Headers).get(name);
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return typeof v === 'string' ? v : null;
  }
  return null;
}

type ParsedRetryAfter =
  | { kind: 'none' }
  | { kind: 'valid'; seconds: number }
  | { kind: 'excessive' };

const HTTP_DATE_MONTHS: Record<string, number> = {
  Jan: 1,
  Feb: 2,
  Mar: 3,
  Apr: 4,
  May: 5,
  Jun: 6,
  Jul: 7,
  Aug: 8,
  Sep: 9,
  Oct: 10,
  Nov: 11,
  Dec: 12,
};

const IMF_FIXDATE_RE =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s+(\d{2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\s+GMT$/;
const RFC850_DATE_RE =
  /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),\s+(\d{2})-([A-Z][a-z]{2})-(\d{2})\s+(\d{2}:\d{2}:\d{2})\s+GMT$/;
const ASCTIME_DATE_RE =
  /^([A-Z][a-z]{2})\s+([A-Z][a-z]{2})\s+( \d|\d{2})\s+(\d{2}:\d{2}:\d{2})\s+(\d{4})$/;

function parseHttpDateMs(raw: string, nowMs: number): number | null {
  let imf = raw;
  const rfc850 = RFC850_DATE_RE.exec(raw);
  const asctime = !rfc850 ? ASCTIME_DATE_RE.exec(raw) : null;
  if (rfc850) {
    const [, weekday, day, month, shortYear, time] = rfc850;
    const refNow = Number.isFinite(nowMs) ? nowMs : Date.now();
    const latestYear = new Date(refNow).getUTCFullYear() + 50;
    const year = latestYear - ((latestYear - Number(shortYear)) % 100);
    imf = `${weekday.slice(0, 3)}, ${day} ${month} ${year} ${time} GMT`;
  } else if (asctime) {
    const [, weekday, month, day, time, year] = asctime;
    imf = `${weekday}, ${day.replace(' ', '0')} ${month} ${year} ${time} GMT`;
  }
  const m = IMF_FIXDATE_RE.exec(imf);
  if (!m) return null;
  const day = Number(m[2]);
  const month = HTTP_DATE_MONTHS[m[3]];
  const year = Number(m[4]);
  const hour = Number(m[5]);
  const minute = Number(m[6]);
  const second = Number(m[7]);
  if (!month || day < 1 || day > daysInMonth(year, month)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toUTCString() === `${m[1]}, ${m[2]} ${m[3]} ${m[4]} ${m[5]}:${m[6]}:${m[7]} GMT` ? ms : null;
}

function parseRetryAfterSeconds(raw: unknown, nowMs: number = Date.now()): ParsedRetryAfter {
  if (raw === null || raw === undefined) return { kind: 'none' };
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { kind: 'none' };
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n > MAX_AUTO_RETRY_AFTER_SEC) return { kind: 'excessive' };
      if (n <= 0) return { kind: 'none' };
      const sec = Math.ceil(n);
      return sec > MAX_AUTO_RETRY_AFTER_SEC ? { kind: 'excessive' } : { kind: 'valid', seconds: sec };
    }
    const httpDateMs = parseHttpDateMs(trimmed, nowMs);
    if (httpDateMs !== null && Number.isFinite(nowMs)) {
      const deltaSec = (httpDateMs - nowMs) / 1000;
      if (deltaSec <= 0) return { kind: 'none' };
      if (deltaSec > MAX_AUTO_RETRY_AFTER_SEC) return { kind: 'excessive' };
      const sec = Math.ceil(deltaSec);
      return sec > MAX_AUTO_RETRY_AFTER_SEC ? { kind: 'excessive' } : { kind: 'valid', seconds: sec };
    }
    return { kind: 'none' };
  }
  if (typeof raw === 'number') {
    if (Number.isNaN(raw) || raw <= 0) return { kind: 'none' };
    if (!Number.isFinite(raw) || raw > MAX_AUTO_RETRY_AFTER_SEC) return { kind: 'excessive' };
    const sec = Math.ceil(raw);
    return sec > MAX_AUTO_RETRY_AFTER_SEC ? { kind: 'excessive' } : { kind: 'valid', seconds: sec };
  }
  return { kind: 'none' };
}

export interface SanitizedAlsError {
  error: string;
  cacheState: AlsCacheState;
  retryAfterSec?: number;
  autoRetryPaused?: boolean;
  manualRecoveryRequired?: boolean;
  lastFetchedAt?: string;
}

/**
 * Maps upstream/proxy failure responses (including 429 and 503 with cacheState)
 * into sanitized Chinese user messages without ever echoing secrets, raw URLs,
 * unvalidated metadata, or overflowing Retry-After timers.
 */
export function sanitizeAlsError(
  status: number,
  headers?: Headers | Record<string, string | null | undefined> | null,
  body?: unknown,
  nowMs: number = Date.now(),
): SanitizedAlsError {
  const bodyObj = body && typeof body === 'object' && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;

  const headerState = (readHeader(headers, 'X-ALS-Cache-State') ?? '').trim().toLowerCase();
  const bodyState = typeof bodyObj?.cacheState === 'string' ? bodyObj.cacheState.trim().toLowerCase() : '';
  const rawState = headerState || bodyState;
  const cacheState: AlsCacheState = rawState === 'expired' ? 'expired' : 'unavailable';

  const headerRetry = parseRetryAfterSeconds(readHeader(headers, 'Retry-After'), nowMs);
  const parsedRetry = headerRetry.kind !== 'none'
    ? headerRetry
    : parseRetryAfterSeconds(bodyObj?.retryAfter, nowMs);

  const manualRecoveryRequired = bodyObj?.manualRecoveryRequired === true ? true : undefined;
  const retryAfterSec = manualRecoveryRequired
    ? undefined
    : parsedRetry.kind === 'valid'
      ? parsedRetry.seconds
      : undefined;
  const autoRetryPaused = manualRecoveryRequired || parsedRetry.kind === 'excessive' ? true : undefined;

  const lastFetchedAt =
    normalizeIsoTimestamp(readHeader(headers, 'X-ALS-Last-Fetched-At')) ??
    normalizeIsoTimestamp(bodyObj?.lastFetchedAt);

  if (manualRecoveryRequired) {
    return {
      error: cacheState === 'expired'
        ? 'ALS 缓存已过期，共享服务因上游返回异常限流等待时长已进入持续保护锁定，当前不会自动重试，手动刷新无法解除，需联系管理员核实上游状态并人工恢复'
        : 'ALS 共享服务因上游返回异常限流等待时长已进入持续保护锁定，当前不会自动重试，手动刷新无法解除，需联系管理员核实上游状态并人工恢复',
      cacheState: status === 429 || status === 503 ? cacheState : 'unavailable',
      autoRetryPaused: true,
      manualRecoveryRequired: true,
      lastFetchedAt,
    };
  }

  if (autoRetryPaused) {
    return {
      error: cacheState === 'expired'
        ? 'ALS 缓存已过期，上游返回异常限流等待时长，当前不会自动重试，请稍后手动刷新'
        : 'ALS 上游返回异常限流等待时长，当前不会自动重试，请稍后手动刷新',
      cacheState: status === 429 || status === 503 ? cacheState : 'unavailable',
      autoRetryPaused: true,
      lastFetchedAt,
    };
  }

  const retryHint = retryAfterSec ? `，请约 ${retryAfterSec} 秒后手动重试` : '，请稍后手动重试';

  if (status === 429 || status === 503) {
    if (cacheState === 'expired') {
      return {
        error: `ALS 缓存已过期，当前服务限流或暂不可用${retryHint}`,
        cacheState: 'expired',
        retryAfterSec,
        lastFetchedAt,
      };
    }
    return {
      error: `ALS 请求过于频繁或共享服务暂不可用${retryHint}`,
      cacheState: 'unavailable',
      retryAfterSec,
      lastFetchedAt,
    };
  }

  if (status === 401 || status === 403) {
    return {
      error: 'ALS 鉴权失败或来源未授权，请检查个人 Key 或代理配置',
      cacheState: 'unavailable',
      lastFetchedAt,
    };
  }

  return {
    error: '地图或服务器请求失败，请检查网络、ALS Key 或代理状态',
    cacheState,
    retryAfterSec,
    lastFetchedAt,
  };
}

export interface DirectAlsBudgetAcquireResult {
  allowed: boolean;
  reason?: 'cooldown' | 'auto-retry-paused' | 'window-limit';
  retryAfterSec?: number;
  autoRetryPaused?: boolean;
}

export interface DirectAlsBudget {
  tryAcquire(
    apiKey: string,
    cost?: number,
    options?: { nowMs?: number; ignoreAutoRetryPaused?: boolean },
  ): DirectAlsBudgetAcquireResult;
  recordRateLimit(
    apiKey: string,
    info: { retryAfterSec?: number; autoRetryPaused?: boolean; nowMs?: number },
  ): void;
  getState(apiKey: string, nowMs?: number): {
    lastRequestAtMs: number;
    cooldownUntilMs: number;
    autoRetryPaused: boolean;
    usedInWindow: number;
  };
  reset(apiKey?: string): void;
}

export function hashAlsKeyNonSecret(apiKey: string): string {
  const trimmed = apiKey.trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < trimmed.length; i += 1) {
    h ^= trimmed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `k_${(h >>> 0).toString(16)}`;
}

interface DirectAlsKeyBudgetState {
  timestamps: number[];
  lastRequestAtMs: number;
  cooldownUntilMs: number;
  autoRetryPaused: boolean;
}

export interface DirectAlsBudgetStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const PERSISTED_BUDGET_PREFIX = 'apex-studio-als-budget-v1:';

function resolveDefaultBudgetStorage(): DirectAlsBudgetStorage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore restricted/sandboxed storage environments.
  }
  return null;
}

export const DEFAULT_DIRECT_ALS_MAX_REQS_PER_WINDOW = 4;
export const DEFAULT_DIRECT_ALS_WINDOW_MS = 1000;

/**
 * Shared per-personal-key direct-ALS request budget and 429/503 cooldown coordinator.
 * Enforces a conservative <= 4 req/s sliding window (under official <= 5 req/s) across
 * all direct official endpoints (`/maprotation`, `/servers`, `/bridge`, `/predator`).
 * Keys are hashed (FNV-1a) before indexing/persisting so raw API keys are never stored.
 */
export function createDirectAlsBudget(opts?: {
  now?: () => number;
  maxRequestsPerWindow?: number;
  windowMs?: number;
  storage?: DirectAlsBudgetStorage | null;
}): DirectAlsBudget {
  const now = opts?.now ?? (() => Date.now());
  const maxReqs =
    typeof opts?.maxRequestsPerWindow === 'number' &&
    Number.isFinite(opts.maxRequestsPerWindow) &&
    opts.maxRequestsPerWindow >= 1
      ? Math.floor(opts.maxRequestsPerWindow)
      : DEFAULT_DIRECT_ALS_MAX_REQS_PER_WINDOW;
  const windowMs =
    typeof opts?.windowMs === 'number' && Number.isFinite(opts.windowMs) && opts.windowMs > 0
      ? opts.windowMs
      : DEFAULT_DIRECT_ALS_WINDOW_MS;
  const storage: DirectAlsBudgetStorage | null =
    opts && 'storage' in opts ? (opts.storage ?? null) : resolveDefaultBudgetStorage();

  const byKey = new Map<string, DirectAlsKeyBudgetState>();

  function hydrateFromStorage(hash: string, state: DirectAlsKeyBudgetState): void {
    if (!storage) return;
    try {
      const raw = storage.getItem(`${PERSISTED_BUDGET_PREFIX}${hash}`);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { cooldownUntilMs?: unknown; autoRetryPaused?: unknown };
      if (typeof parsed?.cooldownUntilMs === 'number' && Number.isFinite(parsed.cooldownUntilMs)) {
        state.cooldownUntilMs = Math.max(state.cooldownUntilMs, parsed.cooldownUntilMs);
      }
      if (parsed?.autoRetryPaused === true) {
        state.autoRetryPaused = true;
      }
    } catch {
      // Ignore corrupt or unavailable persisted entries.
    }
  }

  function persistToStorage(hash: string, state: DirectAlsKeyBudgetState): void {
    if (!storage) return;
    try {
      storage.setItem(
        `${PERSISTED_BUDGET_PREFIX}${hash}`,
        JSON.stringify({
          cooldownUntilMs: state.cooldownUntilMs,
          autoRetryPaused: state.autoRetryPaused,
        }),
      );
    } catch {
      // Ignore storage quota or serialization errors.
    }
  }

  function getOrCreate(apiKey: string): { hash: string; state: DirectAlsKeyBudgetState } {
    const hash = hashAlsKeyNonSecret(apiKey);
    let state = byKey.get(hash);
    if (!state) {
      state = {
        timestamps: [],
        lastRequestAtMs: 0,
        cooldownUntilMs: 0,
        autoRetryPaused: false,
      };
      hydrateFromStorage(hash, state);
      byKey.set(hash, state);
    } else {
      hydrateFromStorage(hash, state);
    }
    return { hash, state };
  }

  function prune(state: DirectAlsKeyBudgetState, nowMs: number): void {
    while (state.timestamps.length > 0 && nowMs - state.timestamps[0] >= windowMs) {
      state.timestamps.shift();
    }
  }

  return {
    tryAcquire(apiKey, cost = 1, options = {}) {
      const nowMs = options.nowMs ?? now();
      const { hash, state } = getOrCreate(apiKey);
      prune(state, nowMs);

      if (state.autoRetryPaused && !options.ignoreAutoRetryPaused) {
        return {
          allowed: false,
          reason: 'auto-retry-paused',
          autoRetryPaused: true,
        };
      }
      if (options.ignoreAutoRetryPaused && state.autoRetryPaused) {
        state.autoRetryPaused = false;
        persistToStorage(hash, state);
      }

      if (state.cooldownUntilMs > nowMs) {
        const retryAfterSec = Math.max(1, Math.ceil((state.cooldownUntilMs - nowMs) / 1000));
        return {
          allowed: false,
          reason: 'cooldown',
          retryAfterSec,
        };
      }

      const normalizedCost = Math.max(1, Math.floor(cost));
      if (state.timestamps.length + normalizedCost > maxReqs) {
        return {
          allowed: false,
          reason: 'window-limit',
          retryAfterSec: 1,
        };
      }

      for (let i = 0; i < normalizedCost; i += 1) {
        state.timestamps.push(nowMs);
      }
      state.lastRequestAtMs = nowMs;
      return { allowed: true };
    },

    recordRateLimit(apiKey, info) {
      const rawNow = info.nowMs;
      const fallbackNow = now();
      const nowMs =
        typeof rawNow === 'number' && Number.isFinite(rawNow)
          ? rawNow
          : Number.isFinite(fallbackNow)
            ? fallbackNow
            : Date.now();
      const { hash, state } = getOrCreate(apiKey);
      if (info.autoRetryPaused) {
        state.autoRetryPaused = true;
        persistToStorage(hash, state);
        return;
      }
      const rawWait = info.retryAfterSec;
      const waitSec = typeof rawWait === 'number' && Number.isFinite(rawWait) && rawWait > 0 ? rawWait : 30;
      const clampedSec = Math.min(MAX_AUTO_RETRY_AFTER_SEC, Math.max(1, Math.ceil(waitSec)));
      const existingUntil = Number.isFinite(state.cooldownUntilMs) ? state.cooldownUntilMs : 0;
      state.cooldownUntilMs = Math.max(existingUntil, nowMs + clampedSec * 1000);
      persistToStorage(hash, state);
    },

    getState(apiKey, nowMs = now()) {
      const hash = hashAlsKeyNonSecret(apiKey);
      let state = byKey.get(hash);
      if (!state) {
        state = {
          timestamps: [],
          lastRequestAtMs: 0,
          cooldownUntilMs: 0,
          autoRetryPaused: false,
        };
        hydrateFromStorage(hash, state);
        if (state.cooldownUntilMs === 0 && !state.autoRetryPaused) {
          return {
            lastRequestAtMs: 0,
            cooldownUntilMs: 0,
            autoRetryPaused: false,
            usedInWindow: 0,
          };
        }
        byKey.set(hash, state);
      } else {
        hydrateFromStorage(hash, state);
      }
      prune(state, nowMs);
      return {
        lastRequestAtMs: state.lastRequestAtMs,
        cooldownUntilMs: state.cooldownUntilMs,
        autoRetryPaused: state.autoRetryPaused,
        usedInWindow: state.timestamps.length,
      };
    },

    reset(apiKey) {
      if (typeof apiKey === 'string') {
        const hash = hashAlsKeyNonSecret(apiKey);
        byKey.delete(hash);
        try {
          storage?.removeItem?.(`${PERSISTED_BUDGET_PREFIX}${hash}`);
        } catch {
          // Ignore storage removal errors.
        }
      } else {
        byKey.clear();
      }
    },
  };
}

export const defaultDirectAlsBudget: DirectAlsBudget = createDirectAlsBudget();

export interface FetchMapAndServersDeps {
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  signal?: AbortSignal;
  budget?: DirectAlsBudget;
}

function isRateLimitOrUnavailableStatus(status: number): boolean {
  return status === 429 || status === 503;
}

function pickStricterAlsError(
  a: SanitizedAlsError,
  aStatus: number,
  b: SanitizedAlsError,
  bStatus: number,
): SanitizedAlsError {
  if (Boolean(a.manualRecoveryRequired) !== Boolean(b.manualRecoveryRequired)) {
    return a.manualRecoveryRequired ? a : b;
  }
  if (Boolean(a.autoRetryPaused) !== Boolean(b.autoRetryPaused)) {
    return a.autoRetryPaused ? a : b;
  }
  const retryA = a.retryAfterSec ?? 0;
  const retryB = b.retryAfterSec ?? 0;
  if (retryA !== retryB) {
    return retryA > retryB ? a : b;
  }
  const aRateLimited = isRateLimitOrUnavailableStatus(aStatus);
  const bRateLimited = isRateLimitOrUnavailableStatus(bStatus);
  if (aRateLimited !== bRateLimited) {
    return aRateLimited ? a : b;
  }
  return a;
}

function cancelUnreadResponseBody(resp: Response): void {
  try {
    void resp.body?.cancel?.().catch?.(() => {});
  } catch {
    // Ignore body cancellation errors on custom/mock Response implementations.
  }
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(new Error('aborted'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/**
 * Fetches confirmed `/maprotation` and `/servers` data for Web clients (and offline tests).
 * Never calls `/news` or `/bridge`; deducts `X-ALS-Fetched-At` cache age; never leaks keys.
 */
export async function fetchMapAndServersClient(
  settings: AlsSourceConfigInput,
  deps: FetchMapAndServersDeps = {},
): Promise<AlsMapAndServersResponse> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? (() => Date.now());
  const rawTimeoutMs = deps.timeoutMs ?? 12_000;
  const timeoutMs = Number.isFinite(rawTimeoutMs) && rawTimeoutMs > 0 ? rawTimeoutMs : 12_000;
  const budget = deps.budget ?? (deps.fetchImpl ? null : defaultDirectAlsBudget);

  const resolved = resolveAlsMapServerSource(settings);
  if (resolved.mode === 'demo') {
    return {
      maps: DEMO_MAPS.map((m) => ({ ...m })),
      servers: DEMO_SERVERS.map((s) => ({ ...s })),
      live: false,
      sourceMode: 'demo',
      cacheState: 'unavailable',
    };
  }

  if (deps.signal?.aborted) {
    return {
      maps: [],
      servers: [],
      live: false,
      sourceMode: resolved.mode,
      cacheState: 'unavailable',
      error: '请求已取消',
    };
  }

  if (resolved.mode === 'personal-key' && resolved.apiKey && budget) {
    const acq = budget.tryAcquire(resolved.apiKey, 2, { nowMs: now() });
    if (!acq.allowed) {
      const error = acq.autoRetryPaused
        ? 'ALS 上游返回异常限流等待时长，当前不会自动重试，请稍后手动刷新'
        : acq.reason === 'cooldown' && acq.retryAfterSec
          ? `ALS 请求过于频繁，请约 ${acq.retryAfterSec} 秒后手动重试`
          : 'ALS 请求节流保护中（保守 ≤ 4 次/秒），请稍后重试';
      return {
        maps: [],
        servers: [],
        live: false,
        sourceMode: resolved.mode,
        cacheState: 'unavailable',
        retryAfterSec: acq.retryAfterSec,
        autoRetryPaused: acq.autoRetryPaused,
        error,
      };
    }
  }

  const isProxy = resolved.mode === 'custom-proxy' || resolved.mode === 'shared-proxy';
  const mapUrl = isProxy
    ? `${resolved.baseUrl}/maprotation`
    : `${DIRECT_ALS_ORIGIN}/maprotation?version=2`;
  const srvUrl = isProxy
    ? `${resolved.baseUrl}/servers`
    : `${DIRECT_ALS_ORIGIN}/servers`;

  const reqHeaders: Record<string, string> = { Accept: 'application/json' };
  if (resolved.mode === 'personal-key' && resolved.apiKey) {
    reqHeaders.Authorization = resolved.apiKey;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const onExternalAbort = () => controller?.abort();
  if (controller && deps.signal) {
    if (deps.signal.aborted) {
      controller.abort();
    } else {
      deps.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  const init: RequestInit = {
    method: 'GET',
    cache: 'no-store',
    headers: reqHeaders,
    ...(controller ? { signal: controller.signal } : {}),
  };

  type RouteOutcome =
    | { kind: 'ok'; resp: Response }
    | { kind: 'http-error'; status: number; sanitized: SanitizedAlsError }
    | { kind: 'network-error' };

  const signal = controller?.signal;
  let pendingFetches = 2;

  const runRoute = async (url: string): Promise<RouteOutcome> => {
    let rawFetch: Promise<Response>;
    try {
      rawFetch = Promise.resolve(fetchImpl(url, init));
    } catch (err) {
      rawFetch = Promise.reject(err);
    }

    let resp: Response;
    try {
      resp = await raceWithSignal(rawFetch, signal);
    } catch {
      pendingFetches -= 1;
      rawFetch.then((lateResp) => cancelUnreadResponseBody(lateResp), () => {});
      if (pendingFetches > 0) controller?.abort();
      return { kind: 'network-error' };
    }

    pendingFetches -= 1;
    if (resp.ok) {
      return { kind: 'ok', resp };
    }

    let parsedErr: unknown = null;
    try {
      parsedErr = await raceWithSignal(resp.json(), signal);
    } catch {
      cancelUnreadResponseBody(resp);
    }
    const sanitized = sanitizeAlsError(resp.status, resp.headers, parsedErr, now());
    if (sanitized.autoRetryPaused && pendingFetches > 0) {
      controller?.abort();
    }
    return { kind: 'http-error', status: resp.status, sanitized };
  };

  try {
    const [mapOutcome, srvOutcome] = await Promise.all([runRoute(mapUrl), runRoute(srvUrl)]);
    if (mapOutcome.kind !== 'ok' || srvOutcome.kind !== 'ok') {
      if (mapOutcome.kind === 'ok') cancelUnreadResponseBody(mapOutcome.resp);
      if (srvOutcome.kind === 'ok') cancelUnreadResponseBody(srvOutcome.resp);

      let finalErr: SanitizedAlsError | null = null;
      if (mapOutcome.kind === 'http-error' && srvOutcome.kind === 'http-error') {
        finalErr = pickStricterAlsError(
          mapOutcome.sanitized,
          mapOutcome.status,
          srvOutcome.sanitized,
          srvOutcome.status,
        );
      } else if (mapOutcome.kind === 'http-error') {
        finalErr = mapOutcome.sanitized;
      } else if (srvOutcome.kind === 'http-error') {
        finalErr = srvOutcome.sanitized;
      }

      if (finalErr) {
        const hitRateLimit =
          (mapOutcome.kind === 'http-error' && isRateLimitOrUnavailableStatus(mapOutcome.status)) ||
          (srvOutcome.kind === 'http-error' && isRateLimitOrUnavailableStatus(srvOutcome.status));
        if (hitRateLimit && resolved.mode === 'personal-key' && resolved.apiKey && budget) {
          budget.recordRateLimit(resolved.apiKey, {
            retryAfterSec: finalErr.retryAfterSec,
            autoRetryPaused: finalErr.autoRetryPaused,
            nowMs: now(),
          });
        }
        return {
          maps: [],
          servers: [],
          live: false,
          sourceMode: resolved.mode,
          cacheState: finalErr.cacheState,
          retryAfterSec: finalErr.retryAfterSec,
          autoRetryPaused: finalErr.autoRetryPaused,
          ...(finalErr.manualRecoveryRequired ? { manualRecoveryRequired: true } : {}),
          lastFetchedAt: finalErr.lastFetchedAt,
          error: finalErr.error,
        };
      }

      return {
        maps: [],
        servers: [],
        live: false,
        sourceMode: resolved.mode,
        cacheState: 'unavailable',
        error: '地图或服务器请求失败，请检查网络、ALS Key 或代理状态',
      };
    }

    const mr = mapOutcome.resp;
    const sr = srvOutcome.resp;
    let md: Record<string, any>;
    let sd: Record<string, any>;
    try {
      [md, sd] = (await Promise.all([
        raceWithSignal(mr.json(), signal),
        raceWithSignal(sr.json(), signal),
      ])) as [Record<string, any>, Record<string, any>];
    } catch {
      cancelUnreadResponseBody(mr);
      cancelUnreadResponseBody(sr);
      controller?.abort();
      return {
        maps: [],
        servers: [],
        live: false,
        sourceMode: resolved.mode,
        cacheState: 'unavailable',
        error: '地图或服务器请求失败，请检查网络、ALS Key 或代理状态',
      };
    }
    if (!md?.battle_royale?.current?.map || !sd || sd.Error) {
      return {
        maps: [],
        servers: [],
        live: false,
        sourceMode: resolved.mode,
        cacheState: 'unavailable',
        error: '地图或服务器响应格式无效，请稍后手动重试',
      };
    }

    const nowMs = now();
    const serverAgeSec = parseServerAgeSeconds(mr.headers.get('X-ALS-Age'));
    const fetchedAt = normalizeIsoTimestamp(mr.headers.get('X-ALS-Fetched-At'));
    const countdownSource: AlsCountdownSource =
      serverAgeSec !== undefined
        ? 'server-age'
        : fetchedAt !== undefined
          ? 'fetched-at-fallback'
          : 'raw-remaining';

    const maps: AlsMapRotationItem[] = [
      {
        mode: '匹配模式',
        currentMap: translateMapName(md.battle_royale?.current?.map ?? 'Unknown'),
        currentMapEn: md.battle_royale?.current?.map ?? 'Unknown',
        nextMap: translateMapName(md.battle_royale?.next?.map ?? 'Unknown'),
        nextMapEn: md.battle_royale?.next?.map ?? 'Unknown',
        remainingSeconds: adjustRemainingSeconds(md.battle_royale?.current?.remainingSecs, fetchedAt, nowMs, serverAgeSec),
      },
      {
        mode: '排位模式',
        currentMap: translateMapName(md.ranked?.current?.map ?? 'Unknown'),
        currentMapEn: md.ranked?.current?.map ?? 'Unknown',
        nextMap: translateMapName(md.ranked?.next?.map ?? 'Unknown'),
        nextMapEn: md.ranked?.next?.map ?? 'Unknown',
        remainingSeconds: adjustRemainingSeconds(md.ranked?.current?.remainingSecs, fetchedAt, nowMs, serverAgeSec),
      },
      {
        mode: '混战 / 限时模式',
        currentMap: translateMapName(md.ltm?.current?.map ?? 'Unknown'),
        currentMapEn: md.ltm?.current?.map ?? 'Unknown',
        nextMap: translateMapName(md.ltm?.next?.map ?? 'Unknown'),
        nextMapEn: md.ltm?.next?.map ?? 'Unknown',
        remainingSeconds: adjustRemainingSeconds(md.ltm?.current?.remainingSecs, fetchedAt, nowMs, serverAgeSec),
      },
    ];

    const servers: AlsServerStatusItem[] = [];
    const pickRegion = (
      obj: Record<string, { Status?: string; ResponseTime?: number }> | undefined,
      group: AlsServerStatusItem['group'],
    ) => {
      if (!obj) return;
      for (const [k, v] of Object.entries(obj)) {
        const st = v?.Status === 'UP' ? 'UP' : v?.Status === 'SLOW' ? 'SLOW' : 'DOWN';
        servers.push({ region: k, group, status: st, responseTimeMs: v?.ResponseTime ?? 0 });
      }
    };
    pickRegion(sd.EA_accounts, 'EA 登录');
    pickRegion(sd.ApexOauth_Steam, 'Apex 匹配');
    pickRegion(sd.ApexOauth_Crossplay, '跨平台');

    return {
      maps,
      servers: servers.slice(0, 12),
      live: true,
      sourceMode: resolved.mode,
      cacheState: 'fresh',
      fetchedAt,
      serverAgeSec,
      countdownSource,
    };
  } catch {
    controller?.abort();
    return {
      maps: [],
      servers: [],
      live: false,
      sourceMode: resolved.mode,
      cacheState: 'unavailable',
      error: '地图或服务器请求失败，请检查网络、ALS Key 或代理状态',
    };
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (deps.signal) deps.signal.removeEventListener('abort', onExternalAbort);
  }
}
