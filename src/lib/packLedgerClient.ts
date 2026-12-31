// Stage C: Unified Pack Ledger client, one-time read-only legacy migration,
// atomic per-account projection switch with stale-response guard & failure rollback,
// and restricted Tauri bridge / isolated offline preview backend.
//
// Hard invariants:
// - NEVER writes back to legacy `apex-studio-heirloom-v1:*` localStorage keys (read-only rollback fallback).
// - Rejects empty / `default` accounts for writes & automatic capture.
// - Single writer: manual UI, legacy summary/F9 OCR candidates, and native bounded capture all route
//   through `recordOpening` / `correctOpening` with `(accountId, openingId)` idempotency.
// - Never fabricates capture readiness, audio templates, or OCR results.

import { Channel, invoke } from '@tauri-apps/api/core';
import {
  PACK_MIN_VISUAL_CONFIDENCE,
  PACK_RULE_VERSION,
  isConfirmedAccountId,
  type CaptureMachinePhase,
  type HeirloomRewardKind,
  type OpeningStatus,
  type PackKind,
  type PackSlot as StageAPackSlot,
  parseSlotEvidence,
  type PackSource,
} from './packCapturePipeline.ts';
export type { StageAPackSlot as PackSlot };
import { parsePackOpening, type PackRarity } from './packParser.ts';

export const PACK_PITY_THRESHOLD = 500;
export const MAX_ACTUAL_OPENED_PER_EVENT = 5000;
export const LEGACY_HEIRLOOM_STORAGE_PREFIX = 'apex-studio-heirloom-v1:';
export const PACK_LEDGER_UPDATED_EVENT = 'apex-pack-ledger-updated';

export type InputSignalKind = 'visualConfirmed' | 'manual' | 'audioOnly';

export interface PackBreakdown {
  level: number;
  battlePass: number;
  event: number;
  purchased: number;
  unknown: number;
}

export interface LegacyHeirloomHit {
  date: string;
  packs: number;
}

export interface LegacyPackLogEntry {
  id: string;
  timestamp: string;
  source: string;
  rarity: string;
  items: string[];
  auto: boolean;
  screenshotPath?: string;
}

export interface LegacyHeirloomState {
  count: number;
  breakdown: PackBreakdown;
  hits: LegacyHeirloomHit[];
  logs: LegacyPackLogEntry[];
}

export interface PackOpeningInput {
  accountId: string;
  openingId: string;
  sessionId: string;
  sequenceInSession: number;
  openedAtUtc: string;
  monotonicMs?: number | null;
  signalKind: InputSignalKind;
  source: PackSource;
  packKind: PackKind;
  actualOpened: number;
  heirloomReward: HeirloomRewardKind;
  linkedOpeningId?: string | null;
  audioAnchorIds: string[];
  slots: StageAPackSlot[];
  confidence: number;
  minConfidenceThreshold?: number | null;
  status: OpeningStatus;
  ruleVersion: string;
  evidenceSummary: string;
}

export interface PackOpeningCorrection {
  expectedRevision: number;
  openedAtUtc?: string | null;
  sequenceInSession?: number | null;
  source?: PackSource | null;
  packKind?: PackKind | null;
  actualOpened?: number | null;
  heirloomReward?: HeirloomRewardKind | null;
  slots?: StageAPackSlot[] | null;
  confidence?: number | null;
  status?: OpeningStatus | null;
  evidenceSummary?: string | null;
}

export interface PackOpeningRecord {
  id: number;
  accountId: string;
  openingId: string;
  sessionId: string;
  sequenceInSession: number;
  openedAtUtc: string;
  monotonicMs: number | null;
  signalKind: InputSignalKind;
  source: PackSource;
  packKind: PackKind;
  actualOpened: number;
  effectiveCounted: number;
  heirloomReward: HeirloomRewardKind;
  linkedOpeningId: string | null;
  audioAnchorIds: string[];
  slots: StageAPackSlot[];
  confidence: number;
  status: OpeningStatus;
  ruleVersion: string;
  evidenceSummary: string;
  payloadHash: string;
  revision: number;
  pityBefore: number | null;
  hitPackNumber: number | null;
  blockedByPriorPending: boolean;
}

export interface HeirloomHitRecord {
  openingId: string | null;
  hitAtUtc: string;
  pityBefore: number;
  packNumberInCycle: number;
  evidenceSummary: string;
  fromLegacy: boolean;
  affectedByPriorPending: boolean;
}

export interface AccountPackProjection {
  accountId: string;
  projectionVersion: number;
  ruleVersion: string;
  baselinePityCount: number;
  pityCount: number;
  pityRemaining: number;
  postBaselineActualOpened: number;
  postBaselineEligibleOpened: number;
  postBaselineExcludedOpened: number;
  pendingReviewCount: number;
  hasPendingBlockingSequence: boolean;
  overPityAnomaly: boolean;
  breakdown: PackBreakdown;
  hits: HeirloomHitRecord[];
  cursorLastEventId: number | null;
  cursorLastOpeningId: string | null;
  updatedAtUtc: string;
}

export interface AccountLedgerSnapshot {
  projection: AccountPackProjection;
  openings: PackOpeningRecord[];
  hasBaseline: boolean;
}

export interface MigrationResult {
  outcome: 'migrated' | 'alreadyMigrated';
  projection: AccountPackProjection;
  archivedLegacyLogsCount: number;
}

export interface RecordResult {
  outcome: 'inserted' | 'idempotentReplay';
  event: PackOpeningRecord;
  projection: AccountPackProjection;
}

export interface CorrectionResult {
  event: PackOpeningRecord;
  projection: AccountPackProjection;
}

export interface PackCaptureCapabilityReport {
  isWindows: boolean;
  windowsBuild: number | null;
  hasPackAudioTemplate: boolean;
  rapidocrAvailable: boolean;
  rapidocrReason: string | null;
  loopbackAvailable: boolean;
  loopbackReason: string | null;
  apexRunning: boolean;
  apexPid: number | null;
  apexHwnd: number | null;
  missingRequirements: string[];
}

export interface PackCaptureRuntimeStatus {
  running: boolean;
  phase: CaptureMachinePhase;
  accountId: string | null;
  sessionId: string | null;
  targetPid: number | null;
  targetHwnd: number | null;
  pendingSegments: number;
  droppedSegments: number;
  pausedReason: string | null;
  lastError: string | null;
  lastCommittedOpeningId: string | null;
  lastProjectionVersion: number | null;
  capability: PackCaptureCapabilityReport;
}

export interface PackLedgerUpdateEvent {
  accountId: string;
  projectionVersion: number;
  committedOpeningIds: string[];
  pendingReviewCount: number;
  pityCount: number;
  phase: CaptureMachinePhase;
  error: string | null;
}

export interface KeyValueStorageLike {
  getItem(key: string): string | null;
}

export interface PackLedgerBackend {
  readonly mode: 'tauri-sqlite' | 'memory-preview';
  getAccountSnapshot(accountId: string): Promise<AccountLedgerSnapshot>;
  importLegacyBaseline(accountId: string, legacy: LegacyHeirloomState): Promise<MigrationResult>;
  setManualBaseline(
    accountId: string,
    baselinePityCount: number,
    breakdown?: PackBreakdown | null,
  ): Promise<AccountLedgerSnapshot>;
  recordOpening(input: PackOpeningInput): Promise<RecordResult>;
  correctOpening(
    accountId: string,
    openingId: string,
    patch: PackOpeningCorrection,
  ): Promise<CorrectionResult>;
  getCaptureStatus(accountId?: string | null): Promise<PackCaptureRuntimeStatus>;
  startCapture(
    accountId: string,
    sessionId?: string | null,
    onEvent?: (ev: PackLedgerUpdateEvent) => void,
  ): Promise<PackCaptureRuntimeStatus>;
  stopCapture(accountId?: string | null): Promise<PackCaptureRuntimeStatus>;
  onAccountSwitched(nextAccountId?: string | null): Promise<PackCaptureRuntimeStatus>;
  notifySoundboardPlayback(durationMs?: number): Promise<void>;
}

export function normalizeAccountId(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'default') return null;
  return trimmed;
}

export function legacyHeirloomStorageKey(accountId: string): string {
  return `${LEGACY_HEIRLOOM_STORAGE_PREFIX}${accountId}`;
}

/**
 * Strictly read-only reader for legacy `apex-studio-heirloom-v1:<accountId>` localStorage state.
 * Never mutates or removes the legacy key so rollback safety is preserved.
 */
export function readLegacyHeirloomState(
  accountId: string,
  storage?: KeyValueStorageLike | null,
): LegacyHeirloomState | null {
  const valid = normalizeAccountId(accountId);
  if (!valid) return null;
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return null;
  try {
    const raw = store.getItem(legacyHeirloomStorageKey(valid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LegacyHeirloomState>;
    const count = Math.min(5000, checkedCount(Number(parsed.count ?? 0)));
    const b = (parsed.breakdown ?? {}) as Partial<PackBreakdown>;
    const hits: LegacyHeirloomHit[] = Array.isArray(parsed.hits)
      ? parsed.hits
          .filter((h): h is LegacyHeirloomHit => Boolean(h) && typeof h.date === 'string' && Number.isFinite(Number(h.packs)))
          .map((h) => ({ date: h.date, packs: checkedCount(Number(h.packs)) }))
      : [];
    const logs: LegacyPackLogEntry[] = Array.isArray(parsed.logs)
      ? parsed.logs
          .filter((l): l is LegacyPackLogEntry => Boolean(l) && typeof l.id === 'string' && typeof l.timestamp === 'string')
          .map((l) => ({
            id: l.id,
            timestamp: l.timestamp,
            source: typeof l.source === 'string' ? l.source : 'unknown',
            rarity: typeof l.rarity === 'string' ? l.rarity : 'common',
            items: Array.isArray(l.items) ? l.items.map(String) : [],
            auto: Boolean(l.auto),
            ...(typeof l.screenshotPath === 'string' ? { screenshotPath: l.screenshotPath } : {}),
          }))
      : [];
    return {
      count,
      breakdown: {
        level: checkedCount(Number(b.level ?? 0)),
        battlePass: checkedCount(Number(b.battlePass ?? 0)),
        event: checkedCount(Number(b.event ?? 0)),
        purchased: checkedCount(Number(b.purchased ?? 0)),
        unknown: checkedCount(Number(b.unknown ?? 0)),
      },
      hits,
      logs,
    };
  } catch {
    return null;
  }
}

export function readLegacyDefaultPreviewCount(storage?: KeyValueStorageLike | null): number | null {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return null;
  try {
    const raw = store.getItem(`${LEGACY_HEIRLOOM_STORAGE_PREFIX}default`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { count?: unknown };
    const n = Number(parsed?.count);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
  } catch {
    return null;
  }
}

function isPityEligiblePackKind(kind: PackKind): boolean {
  return kind === 'standardApex';
}

function isExcludedPackKind(kind: PackKind): boolean {
  return (
    kind === 'collectionEvent' ||
    kind === 'thematicEvent' ||
    kind === 'milestoneEvent' ||
    kind === 'retroCollection' ||
    kind === 'alternateReward'
  );
}

function emptyBreakdown(): PackBreakdown {
  return { level: 0, battlePass: 0, event: 0, purchased: 0, unknown: 0 };
}

function checkedCount(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('pack count must be a non-negative safe integer');
  }
  return value;
}

function breakdownSum(b: PackBreakdown): number {
  return [b.level, b.battlePass, b.event, b.purchased, b.unknown]
    .reduce((sum, value) => checkedCount(sum + checkedCount(value)), 0);
}

function validateLegacyCounts(legacy: LegacyHeirloomState): void {
  checkedCount(legacy.count);
  breakdownSum(legacy.breakdown);
  for (const hit of legacy.hits) checkedCount(hit.packs);
}

function addBreakdown(b: PackBreakdown, source: PackSource, delta: number): void {
  b[source] = checkedCount(b[source] + delta);
  breakdownSum(b);
}

function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function canonicalPayloadHash(input: {
  sessionId: string;
  sequenceInSession: number;
  openedAtUtc: string;
  monotonicMs: number | null;
  signalKind: InputSignalKind;
  source: PackSource;
  packKind: PackKind;
  actualOpened: number;
  heirloomReward: HeirloomRewardKind;
  linkedOpeningId: string | null;
  audioAnchorIds: string[];
  slots: StageAPackSlot[];
  confidence: number;
  status: OpeningStatus;
  ruleVersion: string;
  evidenceSummary: string;
}): string {
  return fnv1aHex(
    JSON.stringify({
      ...input,
      confidenceBps: Math.round(input.confidence * 10000),
    }),
  );
}

const RFC3339_STRICT_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:([Zz])|([+-])(\d{2}):(\d{2}))$/;

const MIN_VALID_EPOCH_MS = 0; // 1970-01-01T00:00:00.000Z
const MAX_VALID_EPOCH_MS = 253_402_300_799_999; // 9999-12-31T23:59:59.999Z

/**
 * Strictly validates RFC 3339 timestamp with explicit timezone offset and normalizes
 * to UTC with 3–9 fractional digits, matching Rust `normalize_opened_at_utc`.
 */
export function normalizeOpenedAtUtc(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('opened_at_utc cannot be empty');
  }
  const m = RFC3339_STRICT_RE.exec(trimmed);
  if (!m) {
    throw new Error(`invalid opened_at_utc (expected RFC 3339 with timezone): ${trimmed}`);
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const frac = m[7] ?? '';
  const ms = frac ? Number(frac.slice(0, 3).padEnd(3, '0')) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    throw new Error(`invalid opened_at_utc date/time components: ${trimmed}`);
  }
  // Date.UTC treats years 0–99 as 1900–1999.
  const check = new Date(0);
  check.setUTCFullYear(year, month - 1, day);
  const baseMs = check.setUTCHours(hour, minute, second, ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    throw new Error(`invalid opened_at_utc calendar date: ${trimmed}`);
  }
  let offsetMs = 0;
  if (!m[8]) {
    const sign = m[9] === '+' ? 1 : -1;
    const tzH = Number(m[10]);
    const tzM = Number(m[11]);
    if (tzH > 23 || tzM > 59) {
      throw new Error(`invalid opened_at_utc timezone offset: ${trimmed}`);
    }
    offsetMs = sign * (tzH * 60 + tzM) * 60_000;
  }
  const utcMs = baseMs - offsetMs;
  if (!Number.isFinite(utcMs) || utcMs < -62_167_219_200_000 || utcMs > MAX_VALID_EPOCH_MS) {
    throw new Error(`opened_at_utc out of supported UTC range: ${trimmed}`);
  }
  const utcDate = new Date(utcMs);
  const utcYear = utcDate.getUTCFullYear();
  if (utcYear < 0 || utcYear > 9999) {
    throw new Error(`opened_at_utc out of 4-digit UTC year range: ${trimmed}`);
  }
  const extraDigits = frac.slice(3).replace(/0+$/, '');
  return utcDate.toISOString().slice(0, -1) + extraDigits + 'Z';
}

function tryNormalizeOpenedAtUtc(raw: string): string | null {
  try {
    return normalizeOpenedAtUtc(raw);
  } catch {
    return null;
  }
}

function canonicalSortTimestamp(raw: string): string {
  const utc = tryNormalizeOpenedAtUtc(raw);
  return utc ? utc.slice(0, -1).padEnd(29, '0') + 'Z' : raw.trim();
}

function compareOpeningOrder(
  a: Pick<PackOpeningRecord, 'openedAtUtc' | 'sequenceInSession' | 'monotonicMs' | 'id'>,
  b: Pick<PackOpeningRecord, 'openedAtUtc' | 'sequenceInSession' | 'monotonicMs' | 'id'>,
): number {
  const aKey = canonicalSortTimestamp(a.openedAtUtc);
  const bKey = canonicalSortTimestamp(b.openedAtUtc);
  if (aKey !== bKey) {
    return aKey < bKey ? -1 : 1;
  }
  return (
    a.sequenceInSession - b.sequenceInSession ||
    (a.monotonicMs ?? 0) - (b.monotonicMs ?? 0) ||
    a.id - b.id
  );
}

function validateAndResolveStatus(opts: {
  openingId: string;
  signalKind: InputSignalKind;
  packKind: PackKind;
  actualOpened: number;
  heirloomReward: HeirloomRewardKind;
  confidence: number;
  minConfidence: number;
  requestedStatus: OpeningStatus;
  allowHumanLowConfConfirm: boolean;
}): OpeningStatus {
  if (opts.signalKind === 'audioOnly') {
    throw new Error(`audio-only signal cannot count as pack opening (${opts.openingId})`);
  }
  if (
    !Number.isInteger(opts.actualOpened) ||
    opts.actualOpened < 0 ||
    opts.actualOpened > MAX_ACTUAL_OPENED_PER_EVENT
  ) {
    throw new Error(
      `actual_opened must be an integer between 0 and ${MAX_ACTUAL_OPENED_PER_EVENT}: ${opts.actualOpened}`,
    );
  }
  if (opts.packKind === 'bonusReveal' && opts.actualOpened !== 0) {
    throw new Error('bonusReveal event must not increment actual_opened (must be 0)');
  }
  if (opts.heirloomReward === 'confirmedNormalPackShards' && !isPityEligiblePackKind(opts.packKind)) {
    throw new Error(`pack kind ${opts.packKind} cannot trigger confirmed normal-pack shard reset`);
  }
  if (opts.requestedStatus === 'rejected') return 'rejected';
  if (opts.requestedStatus === 'pendingReview') return 'pendingReview';
  if (
    opts.packKind === 'unknown' ||
    opts.heirloomReward === 'unknownAttribution' ||
    (!opts.allowHumanLowConfConfirm &&
      opts.signalKind === 'visualConfirmed' &&
      opts.confidence < opts.minConfidence)
  ) {
    return 'pendingReview';
  }
  return 'confirmed';
}

interface MemoryAccountStore {
  baseline: {
    baselinePityCount: number;
    breakdown: PackBreakdown;
    legacyHits: LegacyHeirloomHit[];
    archivedLegacyLogsCount: number;
  } | null;
  events: PackOpeningRecord[];
  projectionVersion: number;
  projection: AccountPackProjection | null;
}

/**
 * Isolated in-memory mirror of Stage A SQLite ledger invariants for web preview and offline tests.
 * Never mutates localStorage legacy keys and always reports native Windows capture as unavailable.
 */
export class MemoryPackLedgerBackend implements PackLedgerBackend {
  readonly mode = 'memory-preview' as const;
  private accounts = new Map<string, MemoryAccountStore>();
  private nextRowId = 1;

  private getOrCreate(accountId: string): MemoryAccountStore {
    let store = this.accounts.get(accountId);
    if (!store) {
      store = { baseline: null, events: [], projectionVersion: 0, projection: null };
      this.accounts.set(accountId, store);
    }
    return store;
  }

  private replay(
    accountId: string,
    store: MemoryAccountStore,
    events = store.events,
    baseline = store.baseline,
  ): AccountPackProjection {
    // Stage derived fields and publish only after all checked arithmetic succeeds.
    const sorted = events.map(ev => ({ ...ev })).sort(compareOpeningOrder);
    const baselineCount = checkedCount(baseline?.baselinePityCount ?? 0);
    let pityCount = baselineCount;
    let breakdown: PackBreakdown = baseline
      ? { ...baseline.breakdown }
      : emptyBreakdown();
    const hits: HeirloomHitRecord[] = (baseline?.legacyHits ?? []).map((h) => ({
      openingId: null,
      hitAtUtc: h.date,
      pityBefore: Math.max(0, h.packs - 1),
      packNumberInCycle: h.packs,
      evidenceSummary: 'legacy baseline (apex-studio-heirloom-v1)',
      fromLegacy: true,
      affectedByPriorPending: false,
    }));

    let postBaselineActualOpened = 0;
    let postBaselineEligibleOpened = 0;
    let postBaselineExcludedOpened = 0;
    let pendingReviewCount = 0;
    let seenPending = false;
    let hasPendingBlockingSequence = false;
    let cursorLastEventId: number | null = null;
    let cursorLastOpeningId: string | null = null;

    for (const ev of sorted) {
      checkedCount(ev.actualOpened);
      cursorLastEventId = ev.id;
      cursorLastOpeningId = ev.openingId;
      if (ev.status === 'rejected') {
        ev.effectiveCounted = 0;
        ev.pityBefore = null;
        ev.hitPackNumber = null;
        ev.blockedByPriorPending = false;
        continue;
      }
      if (ev.status === 'pendingReview') {
        pendingReviewCount = checkedCount(pendingReviewCount + 1);
        seenPending = true;
        ev.effectiveCounted = 0;
        ev.pityBefore = null;
        ev.hitPackNumber = null;
        ev.blockedByPriorPending = false;
        continue;
      }

      const affected = seenPending;
      if (affected) hasPendingBlockingSequence = true;
      ev.blockedByPriorPending = affected;

      if (ev.packKind === 'bonusReveal') {
        ev.effectiveCounted = 0;
        ev.pityBefore = null;
        ev.hitPackNumber = null;
      } else if (isPityEligiblePackKind(ev.packKind)) {
        const opened = ev.actualOpened;
        postBaselineActualOpened = checkedCount(postBaselineActualOpened + opened);
        postBaselineEligibleOpened = checkedCount(postBaselineEligibleOpened + opened);
        pityCount = checkedCount(pityCount + opened);
        ev.effectiveCounted = opened;
        if (ev.heirloomReward === 'confirmedNormalPackShards' && opened > 0) {
          const packNum = pityCount;
          const pityBefore = packNum - 1;
          ev.pityBefore = pityBefore;
          ev.hitPackNumber = packNum;
          hits.push({
            openingId: ev.openingId,
            hitAtUtc: ev.openedAtUtc,
            pityBefore,
            packNumberInCycle: packNum,
            evidenceSummary: ev.evidenceSummary,
            fromLegacy: false,
            affectedByPriorPending: affected,
          });
          pityCount = 0;
          breakdown = emptyBreakdown();
        } else {
          ev.pityBefore = null;
          ev.hitPackNumber = null;
          addBreakdown(breakdown, ev.source, opened);
        }
      } else if (isExcludedPackKind(ev.packKind)) {
        const opened = ev.actualOpened;
        postBaselineActualOpened = checkedCount(postBaselineActualOpened + opened);
        postBaselineExcludedOpened = checkedCount(postBaselineExcludedOpened + opened);
        ev.effectiveCounted = 0;
        ev.pityBefore = null;
        ev.hitPackNumber = null;
      } else {
        ev.effectiveCounted = 0;
        ev.pityBefore = null;
        ev.hitPackNumber = null;
      }
    }

    const proj: AccountPackProjection = {
      accountId,
      projectionVersion: checkedCount(store.projectionVersion + 1),
      ruleVersion: PACK_RULE_VERSION,
      baselinePityCount: baselineCount,
      pityCount,
      pityRemaining: Math.max(0, PACK_PITY_THRESHOLD - pityCount),
      postBaselineActualOpened,
      postBaselineEligibleOpened,
      postBaselineExcludedOpened,
      pendingReviewCount,
      hasPendingBlockingSequence,
      overPityAnomaly: pityCount > PACK_PITY_THRESHOLD,
      breakdown,
      hits,
      cursorLastEventId,
      cursorLastOpeningId,
      updatedAtUtc: new Date().toISOString(),
    };
    store.events = sorted;
    store.baseline = baseline;
    store.projectionVersion = proj.projectionVersion;
    store.projection = proj;
    return structuredClone(proj);
  }

  async getAccountSnapshot(accountId: string): Promise<AccountLedgerSnapshot> {
    const valid = normalizeAccountId(accountId);
    if (!valid) throw new Error('invalid account: accountId cannot be empty or default');
    const store = this.getOrCreate(valid);
    const projection = store.projection ? structuredClone(store.projection) : this.replay(valid, store);
    return {
      projection,
      openings: structuredClone(store.events),
      hasBaseline: store.baseline !== null,
    };
  }

  async importLegacyBaseline(
    accountId: string,
    legacy: LegacyHeirloomState,
  ): Promise<MigrationResult> {
    const valid = normalizeAccountId(accountId);
    if (!valid) throw new Error('invalid account: accountId cannot be empty or default');
    validateLegacyCounts(legacy);
    const store = this.getOrCreate(valid);
    if (store.baseline) {
      const projection = store.projection ? structuredClone(store.projection) : this.replay(valid, store);
      return {
        outcome: 'alreadyMigrated',
        projection,
        archivedLegacyLogsCount: store.baseline.archivedLegacyLogsCount,
      };
    }
    const projection = this.replay(valid, store, store.events, {
      baselinePityCount: legacy.count,
      breakdown: { ...legacy.breakdown },
      legacyHits: structuredClone(legacy.hits),
      archivedLegacyLogsCount: legacy.logs.length,
    });
    return {
      outcome: 'migrated',
      projection,
      archivedLegacyLogsCount: legacy.logs.length,
    };
  }

  async setManualBaseline(
    accountId: string,
    baselinePityCount: number,
    breakdown?: PackBreakdown | null,
  ): Promise<AccountLedgerSnapshot> {
    const valid = normalizeAccountId(accountId);
    if (!valid) throw new Error('invalid account: accountId cannot be empty or default');
    if (!Number.isInteger(baselinePityCount) || baselinePityCount < 0 || baselinePityCount > 5000) {
      throw new Error(`baseline_pity_count must be between 0 and 5000, got ${baselinePityCount}`);
    }
    const b: PackBreakdown = breakdown ? { ...breakdown } : emptyBreakdown();
    const sum = breakdownSum(b);
    if (sum > baselinePityCount) {
      throw new Error(`baseline breakdown sum (${sum}) cannot exceed baseline_pity_count (${baselinePityCount})`);
    }
    const store = this.getOrCreate(valid);
    const projection = this.replay(valid, store, store.events, {
      baselinePityCount,
      breakdown: b,
      legacyHits: store.baseline?.legacyHits ?? [],
      archivedLegacyLogsCount: store.baseline?.archivedLegacyLogsCount ?? 0,
    });
    return {
      projection,
      openings: structuredClone(store.events),
      hasBaseline: true,
    };
  }

  async recordOpening(input: PackOpeningInput): Promise<RecordResult> {
    const valid = normalizeAccountId(input.accountId);
    if (!valid) throw new Error('invalid account: accountId cannot be empty or default');
    const openingId = input.openingId.trim();
    if (!openingId) throw new Error('invalid openingId: openingId cannot be empty');
    if (!Number.isInteger(input.sequenceInSession)) {
      throw new Error(`sequence_in_session must be an integer: ${input.sequenceInSession}`);
    }
    const rawOpenedAt = input.openedAtUtc.trim();
    if (!rawOpenedAt) {
      throw new Error('opened_at_utc cannot be empty');
    }
    if (!Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 1) {
      throw new Error(`confidence must be within 0..1, got ${input.confidence}`);
    }
    const minConf = input.minConfidenceThreshold ?? PACK_MIN_VISUAL_CONFIDENCE;
    let weakest = input.confidence;
    for (const value of [minConf, ...input.slots.map(s => s.confidence)]) {
      if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error('confidence must be within 0..1');
    }
    for (const slot of input.slots) weakest = Math.min(weakest, slot.confidence);
    const resolvedStatus = validateAndResolveStatus({
      openingId,
      signalKind: input.signalKind,
      packKind: input.packKind,
      actualOpened: input.actualOpened,
      heirloomReward: input.heirloomReward,
      confidence: weakest,
      minConfidence: Math.max(PACK_MIN_VISUAL_CONFIDENCE, minConf),
      requestedStatus: input.status,
      allowHumanLowConfConfirm: false,
    });
    const ruleVersion = input.ruleVersion.trim() || PACK_RULE_VERSION;
    const normalizedLinkedId = input.linkedOpeningId?.trim() || null;
    let normalizedOpenedAt: string | null = null;
    let timestampError: Error | null = null;
    try {
      normalizedOpenedAt = normalizeOpenedAtUtc(rawOpenedAt);
    } catch (err) {
      timestampError = err instanceof Error ? err : new Error(String(err));
    }

    const hashWith = (ts: string, linkedId: string | null) =>
      canonicalPayloadHash({
        sessionId: input.sessionId.trim(),
        sequenceInSession: input.sequenceInSession,
        openedAtUtc: ts,
        monotonicMs: input.monotonicMs ?? null,
        signalKind: input.signalKind,
        source: input.source,
        packKind: input.packKind,
        actualOpened: input.actualOpened,
        heirloomReward: input.heirloomReward,
        linkedOpeningId: linkedId,
        audioAnchorIds: input.audioAnchorIds,
        slots: input.slots,
        confidence: input.confidence,
        status: resolvedStatus,
        ruleVersion,
        evidenceSummary: input.evidenceSummary.trim(),
      });

    const store = this.getOrCreate(valid);
    const existing = store.events.find((e) => e.openingId === openingId);
    if (existing) {
      const existingLinkedNorm = existing.linkedOpeningId?.trim() || null;
      const storedUtc = tryNormalizeOpenedAtUtc(existing.openedAtUtc);
      const sameInstant = normalizedOpenedAt !== null
        ? normalizedOpenedAt === storedUtc
        : storedUtc === null && existing.openedAtUtc.trim() === rawOpenedAt;
      if (normalizedOpenedAt === null && !sameInstant) {
        throw timestampError ?? new Error(`invalid opened_at_utc: ${rawOpenedAt}`);
      }
      const isIdempotentMatch = sameInstant && existingLinkedNorm === normalizedLinkedId &&
        ((normalizedOpenedAt !== null && hashWith(normalizedOpenedAt, normalizedLinkedId) === existing.payloadHash) ||
          hashWith(existing.openedAtUtc, normalizedLinkedId) === existing.payloadHash ||
          hashWith(existing.openedAtUtc, existing.linkedOpeningId) === existing.payloadHash);
      if (isIdempotentMatch) {
        const projection = store.projection ? structuredClone(store.projection) : this.replay(valid, store);
        const event = store.events.find(e => e.openingId === openingId)!;
        return { outcome: 'idempotentReplay', event: structuredClone(event), projection };
      }
      throw new Error(
        `opening conflict for (${valid}, ${openingId}) at revision ${existing.revision}; use explicit correction`,
      );
    }

    if (normalizedOpenedAt === null) {
      throw timestampError ?? new Error(`invalid opened_at_utc: ${rawOpenedAt}`);
    }
    const openedAtUtc = normalizedOpenedAt;
    const payloadHash = hashWith(openedAtUtc, normalizedLinkedId);

    const row: PackOpeningRecord = {
      id: this.nextRowId,
      accountId: valid,
      openingId,
      sessionId: input.sessionId.trim(),
      sequenceInSession: input.sequenceInSession,
      openedAtUtc,
      monotonicMs: input.monotonicMs ?? null,
      signalKind: input.signalKind,
      source: input.source,
      packKind: input.packKind,
      actualOpened: input.actualOpened,
      effectiveCounted: 0,
      heirloomReward: input.heirloomReward,
      linkedOpeningId: input.linkedOpeningId?.trim() || null,
      audioAnchorIds: [...input.audioAnchorIds],
      slots: structuredClone(input.slots),
      confidence: input.confidence,
      status: resolvedStatus,
      ruleVersion,
      evidenceSummary: input.evidenceSummary.trim(),
      payloadHash,
      revision: 1,
      pityBefore: null,
      hitPackNumber: null,
      blockedByPriorPending: false,
    };
    const projection = this.replay(valid, store, [...store.events, row]);
    this.nextRowId++;
    const saved = store.events.find((e) => e.openingId === openingId)!;
    return { outcome: 'inserted', event: structuredClone(saved), projection };
  }

  async correctOpening(
    accountId: string,
    openingId: string,
    patch: PackOpeningCorrection,
  ): Promise<CorrectionResult> {
    const valid = normalizeAccountId(accountId);
    if (!valid) throw new Error('invalid account: accountId cannot be empty or default');
    const cleanId = openingId.trim();
    const store = this.getOrCreate(valid);
    const idx = store.events.findIndex((e) => e.openingId === cleanId);
    if (idx < 0) throw new Error(`opening not found: (${valid}, ${cleanId})`);

    const existing = store.events[idx];
    if (existing.revision !== patch.expectedRevision) {
      throw new Error(
        `revision conflict for (${valid}, ${cleanId}): expected ${patch.expectedRevision}, actual ${existing.revision}`,
      );
    }

    const nextOpenedAt = patch.openedAtUtc == null
      ? existing.openedAtUtc
      : normalizeOpenedAtUtc(patch.openedAtUtc);
    if (!nextOpenedAt.trim()) throw new Error('opened_at_utc cannot be empty');
    const nextSeq = patch.sequenceInSession ?? existing.sequenceInSession;
    if (!Number.isInteger(nextSeq)) {
      throw new Error(`sequence_in_session must be an integer: ${nextSeq}`);
    }
    const nextSource = patch.source ?? existing.source;
    const nextKind = patch.packKind ?? existing.packKind;
    const nextActual = patch.actualOpened ?? existing.actualOpened;
    const nextReward = patch.heirloomReward ?? existing.heirloomReward;
    const nextSlots = patch.slots ?? existing.slots;
    const nextConf = patch.confidence ?? existing.confidence;
    if (!Number.isFinite(nextConf) || nextConf < 0 || nextConf > 1) {
      throw new Error(`confidence must be within 0..1, got ${nextConf}`);
    }
    const nextStatus = validateAndResolveStatus({
      openingId: cleanId,
      signalKind: existing.signalKind,
      packKind: nextKind,
      actualOpened: nextActual,
      heirloomReward: nextReward,
      confidence: nextConf,
      minConfidence: PACK_MIN_VISUAL_CONFIDENCE,
      requestedStatus: patch.status ?? existing.status,
      allowHumanLowConfConfirm: true,
    });
    const nextEvidence = (patch.evidenceSummary ?? existing.evidenceSummary).trim();
    const nextHash = canonicalPayloadHash({
      sessionId: existing.sessionId,
      sequenceInSession: nextSeq,
      openedAtUtc: nextOpenedAt,
      monotonicMs: existing.monotonicMs,
      signalKind: existing.signalKind,
      source: nextSource,
      packKind: nextKind,
      actualOpened: nextActual,
      heirloomReward: nextReward,
      linkedOpeningId: existing.linkedOpeningId,
      audioAnchorIds: existing.audioAnchorIds,
      slots: nextSlots,
      confidence: nextConf,
      status: nextStatus,
      ruleVersion: existing.ruleVersion,
      evidenceSummary: nextEvidence,
    });

    const events = [...store.events];
    events[idx] = {
      ...existing,
      openedAtUtc: nextOpenedAt,
      sequenceInSession: nextSeq,
      source: nextSource,
      packKind: nextKind,
      actualOpened: nextActual,
      heirloomReward: nextReward,
      slots: structuredClone(nextSlots),
      confidence: nextConf,
      status: nextStatus,
      evidenceSummary: nextEvidence,
      payloadHash: nextHash,
      revision: checkedCount(existing.revision + 1),
    };

    const projection = this.replay(valid, store, events);
    const updated = store.events.find((e) => e.openingId === cleanId)!;
    return { event: structuredClone(updated), projection };
  }

  private unavailableStatus(accountId?: string | null, lastError?: string | null): PackCaptureRuntimeStatus {
    const valid = normalizeAccountId(accountId);
    const missing = [
      '当前为网页预览/离线模式，Windows 进程音频回环与游戏窗口抓帧不可用',
      '开箱声纹待校准，未找到摘要已获批准的模板 (pack_audio_template.json)',
      '缺少本地离线 RapidOCR 模型/可执行文件',
    ];
    if (!valid) {
      missing.unshift('请先确认已绑定的 Apex 账号（禁止 default 账号落账）');
    }
    return {
      running: false,
      phase: 'unavailable',
      accountId: valid,
      sessionId: null,
      targetPid: null,
      targetHwnd: null,
      pendingSegments: 0,
      droppedSegments: 0,
      pausedReason: null,
      lastError: lastError ?? null,
      lastCommittedOpeningId: null,
      lastProjectionVersion: valid ? (this.accounts.get(valid)?.projectionVersion ?? null) : null,
      capability: {
        isWindows: false,
        windowsBuild: null,
        hasPackAudioTemplate: false,
        rapidocrAvailable: false,
        rapidocrReason: 'rapidocr_not_configured',
        loopbackAvailable: false,
        loopbackReason: 'process_loopback_requires_windows',
        apexRunning: false,
        apexPid: null,
        apexHwnd: null,
        missingRequirements: missing,
      },
    };
  }

  async getCaptureStatus(accountId?: string | null): Promise<PackCaptureRuntimeStatus> {
    return this.unavailableStatus(accountId);
  }

  async startCapture(accountId: string): Promise<PackCaptureRuntimeStatus> {
    const valid = normalizeAccountId(accountId);
    if (!valid) throw new Error('account_id_unconfirmed');
    throw new Error('process_loopback_requires_windows');
  }

  async stopCapture(accountId?: string | null): Promise<PackCaptureRuntimeStatus> {
    return this.unavailableStatus(accountId);
  }

  async onAccountSwitched(nextAccountId?: string | null): Promise<PackCaptureRuntimeStatus> {
    return this.unavailableStatus(nextAccountId);
  }

  async notifySoundboardPlayback(): Promise<void> {
    // No-op in preview mode.
  }
}

export class TauriPackLedgerBackend implements PackLedgerBackend {
  readonly mode = 'tauri-sqlite' as const;

  async getAccountSnapshot(accountId: string): Promise<AccountLedgerSnapshot> {
    return invoke<AccountLedgerSnapshot>('pack_ledger_get_state', { accountId });
  }

  async importLegacyBaseline(
    accountId: string,
    legacy: LegacyHeirloomState,
  ): Promise<MigrationResult> {
    validateLegacyCounts(legacy);
    return invoke<MigrationResult>('pack_ledger_import_legacy_baseline', { accountId, legacy });
  }

  async setManualBaseline(
    accountId: string,
    baselinePityCount: number,
    breakdown?: PackBreakdown | null,
  ): Promise<AccountLedgerSnapshot> {
    checkedCount(baselinePityCount);
    if (breakdown) breakdownSum(breakdown);
    return invoke<AccountLedgerSnapshot>('pack_ledger_set_manual_baseline', {
      accountId,
      baselinePityCount,
      breakdown: breakdown ?? null,
    });
  }

  async recordOpening(input: PackOpeningInput): Promise<RecordResult> {
    return invoke<RecordResult>('pack_ledger_record_opening', { input });
  }

  async correctOpening(
    accountId: string,
    openingId: string,
    patch: PackOpeningCorrection,
  ): Promise<CorrectionResult> {
    return invoke<CorrectionResult>('pack_ledger_correct_opening', {
      accountId,
      openingId,
      patch,
    });
  }

  async getCaptureStatus(accountId?: string | null): Promise<PackCaptureRuntimeStatus> {
    return invoke<PackCaptureRuntimeStatus>('pack_capture_get_status', {
      accountId: accountId ?? null,
    });
  }

  async startCapture(
    accountId: string,
    sessionId?: string | null,
    onEvent?: (ev: PackLedgerUpdateEvent) => void,
  ): Promise<PackCaptureRuntimeStatus> {
    const events = new Channel<PackLedgerUpdateEvent>();
    events.onmessage = (ev) => {
      onEvent?.(ev);
    };
    return invoke<PackCaptureRuntimeStatus>('pack_capture_start', {
      accountId,
      sessionId: sessionId ?? null,
      events,
    });
  }

  async stopCapture(accountId?: string | null): Promise<PackCaptureRuntimeStatus> {
    return invoke<PackCaptureRuntimeStatus>('pack_capture_stop', {
      accountId: accountId ?? null,
    });
  }

  async onAccountSwitched(nextAccountId?: string | null): Promise<PackCaptureRuntimeStatus> {
    return invoke<PackCaptureRuntimeStatus>('pack_capture_on_account_switched', {
      nextAccountId: nextAccountId ?? null,
    });
  }

  async notifySoundboardPlayback(durationMs = 2000): Promise<void> {
    await invoke<void>('pack_capture_notify_soundboard', { durationMs });
  }
}

export interface PackLedgerControllerState {
  accountId: string | null;
  confirmed: boolean;
  loading: boolean;
  snapshot: AccountLedgerSnapshot | null;
  captureStatus: PackCaptureRuntimeStatus | null;
  migrationNotice: string | null;
  error: string | null;
}

/**
 * Atomic per-account switch & migration controller.
 * - Guards against stale async responses using a monotonic switch token + accountId + projectionVersion.
 * - Performs one-time idempotent legacy baseline migration (never writes back to legacy localStorage).
 * - Rolls back / preserves last known good projection on any write/correction error.
 */
export class PackLedgerAccountController {
  private readonly backend: PackLedgerBackend;
  private readonly storage?: KeyValueStorageLike | null;
  private switchToken = 0;
  private captureToken = 0;
  private captureIntent: 'running' | 'stopped' = 'stopped';
  private state: PackLedgerControllerState = {
    accountId: null,
    confirmed: false,
    loading: false,
    snapshot: null,
    captureStatus: null,
    migrationNotice: null,
    error: null,
  };
  private listeners = new Set<(next: PackLedgerControllerState) => void>();

  constructor(backend: PackLedgerBackend, storage?: KeyValueStorageLike | null) {
    this.backend = backend;
    this.storage = storage;
  }

  getState(): PackLedgerControllerState {
    return this.state;
  }

  subscribe(fn: (next: PackLedgerControllerState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private setState(patch: Partial<PackLedgerControllerState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn(this.state));
  }

  private applySnapshotAtomic(
    expectedToken: number,
    expectedAccountId: string,
    next: AccountLedgerSnapshot,
  ): boolean {
    if (expectedToken !== this.switchToken) return false;
    if (next.projection.accountId !== expectedAccountId) return false;
    const prev = this.state.snapshot;
    if (
      prev &&
      prev.projection.accountId === expectedAccountId &&
      next.projection.projectionVersion < prev.projection.projectionVersion
    ) {
      return false;
    }
    this.setState({
      accountId: expectedAccountId,
      confirmed: true,
      loading: false,
      snapshot: next,
      error: null,
    });
    return true;
  }

  async switchAccount(rawAccountId?: string | null): Promise<PackLedgerControllerState> {
    const token = ++this.switchToken;
    ++this.captureToken;
    this.captureIntent = 'stopped';
    const valid = normalizeAccountId(rawAccountId);
    const isSameAccount = valid !== null && this.state.accountId === valid;
    this.setState({
      accountId: valid,
      confirmed: Boolean(valid),
      loading: Boolean(valid),
      snapshot: isSameAccount ? this.state.snapshot : null,
      migrationNotice: null,
      error: null,
    });

    let captureStatus: PackCaptureRuntimeStatus | null = null;
    try {
      captureStatus = await this.backend.onAccountSwitched(valid);
    } catch {
      try {
        captureStatus = await this.backend.getCaptureStatus(valid);
      } catch {
        captureStatus = null;
      }
    }
    if (token !== this.switchToken) return this.state;

    if (!valid) {
      this.setState({
        accountId: null,
        confirmed: false,
        loading: false,
        snapshot: null,
        captureStatus,
        migrationNotice: null,
        error: null,
      });
      return this.state;
    }

    try {
      let snap = await this.backend.getAccountSnapshot(valid);
      if (token !== this.switchToken) return this.state;

      let migrationNotice: string | null = null;
      if (!snap.hasBaseline) {
        const legacy = readLegacyHeirloomState(valid, this.storage);
        if (legacy && (legacy.count > 0 || legacy.hits.length > 0 || legacy.logs.length > 0)) {
          const mig = await this.backend.importLegacyBaseline(valid, legacy);
          if (token !== this.switchToken) return this.state;
          if (mig.outcome === 'migrated') {
            migrationNotice = `已一次性迁入旧本地基线（${legacy.count} 箱，归档旧日志 ${mig.archivedLegacyLogsCount} 条，未重复累加；原 localStorage 已只读保留）。`;
          }
          snap = await this.backend.getAccountSnapshot(valid);
        }
      }
      if (token !== this.switchToken) return this.state;

      const applied = this.applySnapshotAtomic(token, valid, snap);
      if (applied) {
        this.setState({ captureStatus, migrationNotice });
      }
      return this.state;
    } catch (err) {
      if (token !== this.switchToken) return this.state;
      this.setState({
        loading: false,
        captureStatus,
        error: `读取账号账本失败：${String(err)}`,
      });
      return this.state;
    }
  }

  async refresh(): Promise<PackLedgerControllerState> {
    const accountId = this.state.accountId;
    const token = this.switchToken;
    if (!accountId) return this.state;
    try {
      const [snap, captureStatus] = await Promise.all([
        this.backend.getAccountSnapshot(accountId),
        this.backend.getCaptureStatus(accountId).catch(() => this.state.captureStatus),
      ]);
      if (token !== this.switchToken) return this.state;
      if (this.applySnapshotAtomic(token, accountId, snap)) {
        this.setState({ captureStatus });
      }
    } catch (err) {
      if (token !== this.switchToken) return this.state;
      this.setState({ error: `刷新账本失败：${String(err)}` });
    }
    return this.state;
  }

  private mergeCommittedProjection(
    expectedToken: number,
    expectedAccountId: string,
    projection: AccountPackProjection,
    committedEvent?: PackOpeningRecord,
  ): void {
    if (expectedToken !== this.switchToken) return;
    if (this.state.accountId !== expectedAccountId) return;
    if (projection.accountId !== expectedAccountId) return;
    const prev = this.state.snapshot;
    if (
      prev &&
      prev.projection.accountId === expectedAccountId &&
      projection.projectionVersion < prev.projection.projectionVersion
    ) {
      return;
    }
    const baseOpenings =
      prev && prev.projection.accountId === expectedAccountId ? [...prev.openings] : [];
    if (committedEvent) {
      const idx = baseOpenings.findIndex((o) => o.openingId === committedEvent.openingId);
      if (idx >= 0) {
        baseOpenings[idx] = committedEvent;
      } else {
        baseOpenings.push(committedEvent);
      }
      baseOpenings.sort(compareOpeningOrder);
    }
    this.setState({
      snapshot: {
        hasBaseline: prev?.hasBaseline ?? projection.baselinePityCount > 0,
        projection,
        openings: baseOpenings,
      },
    });
  }

  async recordOpening(input: PackOpeningInput): Promise<RecordResult | null> {
    const accountId = this.state.accountId;
    const token = this.switchToken;
    if (!accountId || input.accountId.trim() !== accountId) {
      this.setState({ error: '写入被拒绝：账号未确认或与当前切换账号不一致。' });
      return null;
    }

    let res: RecordResult;
    try {
      res = await this.backend.recordOpening(input);
    } catch (err) {
      if (token === this.switchToken && this.state.accountId === accountId) {
        // Never overwrite snapshot with a stale prevSnapshot on error (protects newer concurrent commits).
        this.setState({
          error: `写入失败（已保持原账本状态）：${String(err)}`,
        });
      }
      return null;
    }

    if (token !== this.switchToken) return res;
    try {
      const snap = await this.backend.getAccountSnapshot(accountId);
      this.applySnapshotAtomic(token, accountId, snap);
    } catch (refreshErr) {
      // Commit ALREADY succeeded in SQLite: advance projection without rolling back and report sync failure honestly.
      this.mergeCommittedProjection(token, accountId, res.projection, res.event);
      if (token === this.switchToken && this.state.accountId === accountId) {
        this.setState({
          error: `已保存至账本，但刷新视图同步失败（请手动刷新）：${String(refreshErr)}`,
        });
      }
    }
    return res;
  }

  async correctOpening(
    openingId: string,
    patch: PackOpeningCorrection,
  ): Promise<CorrectionResult | null> {
    const accountId = this.state.accountId;
    const token = this.switchToken;
    if (!accountId) {
      this.setState({ error: '修正被拒绝：请先确认账号身份。' });
      return null;
    }

    let res: CorrectionResult;
    try {
      res = await this.backend.correctOpening(accountId, openingId, patch);
    } catch (err) {
      if (token === this.switchToken && this.state.accountId === accountId) {
        // Never overwrite snapshot with a stale prevSnapshot on error (protects newer concurrent commits).
        this.setState({
          error: `核对/修正失败（已回滚，未更改原计数）：${String(err)}`,
        });
      }
      return null;
    }

    if (token !== this.switchToken) return res;
    try {
      const snap = await this.backend.getAccountSnapshot(accountId);
      this.applySnapshotAtomic(token, accountId, snap);
    } catch (refreshErr) {
      // Correction ALREADY succeeded in SQLite: advance projection without rolling back and report sync failure honestly.
      this.mergeCommittedProjection(token, accountId, res.projection, res.event);
      if (token === this.switchToken && this.state.accountId === accountId) {
        this.setState({
          error: `修正已保存，但刷新视图同步失败（请手动刷新）：${String(refreshErr)}`,
        });
      }
    }
    return res;
  }

  async setManualBaseline(
    baselinePityCount: number,
    breakdown?: PackBreakdown | null,
  ): Promise<AccountLedgerSnapshot | null> {
    const accountId = this.state.accountId;
    const token = this.switchToken;
    if (!accountId) {
      this.setState({ error: '校准基线被拒绝：请先确认账号身份。' });
      return null;
    }
    try {
      const snap = await this.backend.setManualBaseline(accountId, baselinePityCount, breakdown);
      if (token !== this.switchToken) return snap;
      this.applySnapshotAtomic(token, accountId, snap);
      return snap;
    } catch (err) {
      if (token === this.switchToken && this.state.accountId === accountId) {
        // Never overwrite snapshot with a stale prevSnapshot on error (protects newer concurrent commits).
        this.setState({
          error: `校准基线失败（已保持原基线）：${String(err)}`,
        });
      }
      return null;
    }
  }

  private captureWasStopped(): boolean {
    // Another async action may change intent while startCapture awaits IPC.
    return this.captureIntent === 'stopped';
  }

  async startCapture(sessionId?: string | null): Promise<PackCaptureRuntimeStatus | null> {
    const accountId = this.state.accountId;
    const token = this.switchToken;
    if (!accountId) {
      this.setState({ error: '启动监听被拒绝：请先确认已绑定的 Apex 账号。' });
      return null;
    }
    const capToken = ++this.captureToken;
    this.captureIntent = 'running';
    try {
      const status = await this.backend.startCapture(accountId, sessionId, (ev) => {
        if (
          capToken === this.captureToken &&
          ev.accountId === this.state.accountId &&
          token === this.switchToken
        ) {
          void this.refresh().then(() => {
            if (
              ev.error &&
              capToken === this.captureToken &&
              token === this.switchToken &&
              this.state.accountId === ev.accountId &&
              !this.state.error
            ) {
              this.setState({ error: ev.error });
            }
          });
        }
      });
      if (capToken !== this.captureToken || token !== this.switchToken) {
        if (status.running && (this.captureWasStopped() || this.state.accountId !== accountId)) {
          await this.backend.stopCapture(accountId).catch(() => {});
        }
        return null;
      }
      this.setState({ captureStatus: status, error: null });
      return status;
    } catch (err) {
      if (capToken === this.captureToken) {
        this.captureIntent = 'stopped';
      }
      const status = await this.backend.getCaptureStatus(accountId).catch(() => this.state.captureStatus);
      if (token === this.switchToken && capToken === this.captureToken) {
        this.setState({
          captureStatus: status,
          error: `无法开启游戏进程监听（已 fail-closed 停用）：${String(err)}`,
        });
      }
      return null;
    }
  }

  async stopCapture(): Promise<PackCaptureRuntimeStatus | null> {
    const accountId = this.state.accountId;
    const token = this.switchToken;
    const capToken = ++this.captureToken;
    this.captureIntent = 'stopped';
    try {
      const status = await this.backend.stopCapture(accountId);
      if (token === this.switchToken && capToken === this.captureToken) {
        this.setState({ captureStatus: status, error: null });
      }
      return status;
    } catch (err) {
      if (token === this.switchToken && capToken === this.captureToken) {
        this.setState({ error: `停止监听失败：${String(err)}` });
      }
      return null;
    }
  }
}

export interface LegacyOcrPackDetail {
  lines: string[];
  path?: string;
  manual?: boolean;
  time?: number;
}

const SHARD_EXPLICIT_RE =
  /传家宝碎片|傳家寶碎片|HEIRLOOM\s*SHARDS|スーパーレジェンドシャード|가보\s*파편|ОСКОЛКИ\s*РЕЛИКВИИ/i;

function inferPackKindFromLines(lines: string[]): PackKind {
  const joined = lines.join(' ');
  if (/COLLECTION\s*EVENT|收藏活动|收藏活動/i.test(joined)) return 'collectionEvent';
  if (/THEMATIC\s*EVENT|主题活动|主題活動/i.test(joined)) return 'thematicEvent';
  if (/MILESTONE\s*EVENT|里程碑活动|里程碑活動/i.test(joined)) return 'milestoneEvent';
  if (/RETRO\s*COLLECTION|复古收藏|復古收藏/i.test(joined)) return 'retroCollection';
  if (
    /APEX\s*PACK|普通组合包|打开下一个组合包|开启下一个组合包|打開下一個組合包|OPEN\s*NEXT\s*PACK|次のパックを開く|다음\s*팩\s*열기|ОТКРЫТЬ\s*СЛЕДУЮЩИЙ\s*НАБОР/i.test(
      joined,
    )
  ) {
    return 'standardApex';
  }
  return 'unknown';
}

// Whole-screen OCR has neither trusted coordinates nor per-box scores. F9 requests
// capture only. A human correction is required to count these candidates.
function summaryScreenKey(packKind: PackKind, items: string[]): string {
  return fnv1aHex(JSON.stringify([packKind, items.map(s => s.trim().replace(/\s+/g, ' ').toLowerCase())]));
}

export function buildOcrPackCandidate(
  rawAccountId: string | null | undefined,
  detail: LegacyOcrPackDetail,
): PackOpeningInput | null {
  const accountId = normalizeAccountId(rawAccountId);
  if (!accountId) return null;

  const lines = Array.isArray(detail.lines) ? detail.lines : [];
  const parsed = parsePackOpening(lines);
  const rawTs = detail.time;
  const ts =
    typeof rawTs === 'number' &&
    Number.isFinite(rawTs) &&
    rawTs >= MIN_VALID_EPOCH_MS &&
    rawTs <= MAX_VALID_EPOCH_MS
      ? rawTs
      : Date.now();
  const openedAtUtc = new Date(ts).toISOString();
  const cleanPath = typeof detail.path === 'string' ? detail.path.trim() : '';
  const packKind = inferPackKindFromLines(lines);
  const joined = lines.join(' ');
  const hasExplicitShards = SHARD_EXPLICIT_RE.test(joined);
  const hasMythicDirect = /PRESTIGE\s*SKIN|威望皮肤|威望造型|MYTHIC\s*SKIN/i.test(joined);

  let heirloomReward: HeirloomRewardKind = 'none';
  if (hasExplicitShards) {
    heirloomReward = 'unknownAttribution';
  } else if (hasMythicDirect) {
    heirloomReward = 'mythicItemDirect';
  } else if (parsed.rarity === 'heirloom') {
    heirloomReward = 'redGlowUnverified';
  }

  const confidence = 0;
  const slots = parsed.items.slice(0, 3).map((name, slotIndex) =>
    parseSlotEvidence({ slotIndex, textLines: [name], ocrConfidence: confidence }));
  const key = summaryScreenKey(packKind, parsed.items.length ? parsed.items.slice(0, 3) : lines);
  const openingId = `ocr-${fnv1aHex(accountId)}-${key}`;

  return {
    accountId,
    openingId,
    sessionId: `summary-ocr-${openedAtUtc.slice(0, 10)}`,
    sequenceInSession: Math.max(1, Math.floor(ts / 1000) % 100_000),
    openedAtUtc,
    monotonicMs: Math.round(ts),
    signalKind: detail.manual ? 'manual' : 'visualConfirmed',
    source: 'unknown',
    packKind,
    actualOpened: 1,
    heirloomReward,
    linkedOpeningId: null,
    audioAnchorIds: [],
    slots,
    confidence,
    minConfidenceThreshold: PACK_MIN_VISUAL_CONFIDENCE,
    status: 'pendingReview',
    ruleVersion: PACK_RULE_VERSION,
    evidenceSummary: [
      detail.manual ? 'source=summary-f9' : 'source=summary-ocr-candidate',
      cleanPath ? `shot=${cleanPath}` : null,
      `raw=${JSON.stringify(lines)}`,
    ]
      .filter(Boolean)
      .join('; '),
  };
}

export interface LegacyOcrSubmissionOutcome {
  accepted: boolean;
  reason?: string;
  outcome?: 'inserted' | 'idempotentReplay';
  status?: OpeningStatus;
  rarity: PackRarity;
  openingId?: string;
  projectionVersion?: number;
}

// Serialize summary callbacks per backend, including overlapping manual + auto captures.
// Read persisted rows so restarts and human corrections preserve the original openingId.
const summaryQueue = new WeakMap<PackLedgerBackend, Promise<unknown>>();

export function submitSummaryPackCandidate(
  backend: PackLedgerBackend,
  rawAccountId: string | null | undefined,
  detail: LegacyOcrPackDetail,
): Promise<LegacyOcrSubmissionOutcome> {
  const previous = summaryQueue.get(backend) ?? Promise.resolve();
  const run = () => submitSummaryOnce(backend, rawAccountId, detail);
  const result = previous.then(run, run);
  summaryQueue.set(backend, result);
  return result;
}

async function submitSummaryOnce(
  backend: PackLedgerBackend,
  rawAccountId: string | null | undefined,
  detail: LegacyOcrPackDetail,
): Promise<LegacyOcrSubmissionOutcome> {
  const parsed = parsePackOpening(detail.lines ?? []);
  const candidate = buildOcrPackCandidate(rawAccountId, detail);
  if (!candidate) {
    return {
      accepted: false,
      reason: 'account_id_unconfirmed',
      rarity: parsed.rarity,
    };
  }
  try {
    const { openings, projection } = await backend.getAccountSnapshot(candidate.accountId);
    const latest = openings.reduce<PackOpeningRecord | undefined>(
      (prev, row) => !prev || row.id > prev.id ? row : prev, undefined);
    const cleanPath = typeof detail.path === 'string' ? detail.path.trim() : '';
    const shot = cleanPath && openings.find(row =>
      row.sessionId.startsWith('summary-ocr-') && row.evidenceSummary.includes(`; shot=${cleanPath}; `));
    const sameSlots = Boolean(latest) && candidate.slots.length === 3 && latest!.slots.length === 3 &&
      summaryScreenKey('unknown', latest!.slots.map(s => s.itemName ?? '')) ===
      summaryScreenKey('unknown', candidate.slots.map(s => s.itemName ?? ''));
    const compatibleKind = Boolean(latest) && (
      latest!.packKind === candidate.packKind ||
      latest!.packKind === 'unknown' ||
      candidate.packKind === 'unknown' ||
      (latest!.sessionId.startsWith('summary-ocr-') && latest!.revision > 1)
    );
    const sameScreen = latest && (latest.openingId.split(':')[0] === candidate.openingId ||
      (sameSlots && compatibleKind));
    const replay = shot || (sameScreen && latest);
    if (replay) {
      return {
        accepted: true, outcome: 'idempotentReplay', status: replay.status, rarity: parsed.rarity,
        openingId: replay.openingId, projectionVersion: projection.projectionVersion,
      };
    }
    // A different intervening opening makes a subsequent identical result distinct.
    if (latest) candidate.openingId += `:${fnv1aHex(latest.openingId)}`;
    const res = await backend.recordOpening(candidate);
    return {
      accepted: true,
      outcome: res.outcome,
      status: res.event.status,
      rarity: parsed.rarity,
      openingId: res.event.openingId,
      projectionVersion: res.projection.projectionVersion,
    };
  } catch (err) {
    return {
      accepted: false,
      reason: String(err),
      rarity: parsed.rarity,
      openingId: candidate.openingId,
    };
  }
}

let sharedBackend: PackLedgerBackend | null = null;

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function getDefaultPackLedgerBackend(): PackLedgerBackend {
  if (!sharedBackend) {
    sharedBackend = isTauriRuntime()
      ? new TauriPackLedgerBackend()
      : new MemoryPackLedgerBackend();
  }
  return sharedBackend;
}

export function isConfirmedLedgerAccount(account?: string | null): boolean {
  return isConfirmedAccountId(account);
}
