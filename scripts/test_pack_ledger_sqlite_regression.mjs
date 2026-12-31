/**
 * Heirloom Pack Ledger — Real Temp SQLite + Production Contract Regression Suite
 *
 * Maps the 13-step synthetic contract fixture (`scripts/fixtures/pack_ledger_sqlite_minimal_v0.json`,
 * verbatim copy of `gemini-contract-fixture-2-1230.json`) and 7 targeted gap domains onto:
 *   1. Exact SQLite DDL extracted directly from `src-tauri/src/pack_ledger.rs::init_schema_in_tx`
 *   2. A real on-disk temporary SQLite database via Node built-in `node:sqlite` (`DatabaseSync`)
 *      with real file close/reopen restart recovery
 *   3. Real production TypeScript modules (`src/lib/packLedgerClient.ts`, `src/lib/packCapturePipeline.ts`)
 *   4. Cross-parity checks against `MemoryPackLedgerBackend` and Rust enum definitions in `pack_ledger.rs`
 *
 * Scope honesty:
 *   - Runs offline on Node 24 (`node --experimental-strip-types --test`).
 *   - Does NOT substitute for Windows Rust `cargo test`, real WASAPI process-loopback game audio,
 *     PrintWindow/DXGI window capture, or live RapidOCR ONNX inference.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

import {
  MemoryPackLedgerBackend,
  PackLedgerAccountController,
  PACK_PITY_THRESHOLD,
} from '../src/lib/packLedgerClient.ts';
import {
  PACK_MIN_VISUAL_CONFIDENCE,
  PACK_RULE_VERSION,
  PackSegmentBatchProcessor,
  parseSlotEvidence,
} from '../src/lib/packCapturePipeline.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const PACK_LEDGER_RS_PATH = path.join(REPO_ROOT, 'src-tauri/src/pack_ledger.rs');
const FIXTURE_PATH = path.join(__dirname, 'fixtures/pack_ledger_sqlite_minimal_v0.json');

const PACK_LEDGER_RS = fs.readFileSync(PACK_LEDGER_RS_PATH, 'utf8');
const CONTRACT_FIXTURE = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));

/**
 * Extract the exact SQLite DDL executed by `src-tauri/src/pack_ledger.rs::init_schema_in_tx`.
 */
function extractProductionSqliteDdl(rsSource) {
  const fnIdx = rsSource.indexOf('pub fn init_schema_in_tx');
  assert.ok(fnIdx >= 0, 'init_schema_in_tx must exist in src-tauri/src/pack_ledger.rs');
  const slice = rsSource.slice(fnIdx, fnIdx + 4500);
  const match = slice.match(/tx\.execute_batch\(\s*"([\s\S]*?)",\s*\)/);
  assert.ok(match && match[1], 'init_schema_in_tx SQL batch must be extractable');
  return match[1];
}

/**
 * Extract enum variant names (converted to camelCase) from `src-tauri/src/pack_ledger.rs`.
 */
function extractRustEnumCamelVariants(rsSource, enumName) {
  const re = new RegExp(`pub enum ${enumName} \\{([\\s\\S]*?)\\n\\}`);
  const match = rsSource.match(re);
  assert.ok(match, `Rust enum ${enumName} must exist in pack_ledger.rs`);
  return match[1]
    .split('\n')
    .map((line) => line.replace(/\/\/.*$/, '').trim())
    .filter((line) => /^[A-Z][A-Za-z0-9]*,?$/.test(line))
    .map((v) => {
      const clean = v.replace(/,$/, '');
      return clean[0].toLowerCase() + clean.slice(1);
    });
}

const PRODUCTION_SQLITE_DDL = extractProductionSqliteDdl(PACK_LEDGER_RS);

function isExcludedPackKind(packKind) {
  return (
    packKind === 'collectionEvent' ||
    packKind === 'thematicEvent' ||
    packKind === 'milestoneEvent' ||
    packKind === 'retroCollection' ||
    packKind === 'alternateReward'
  );
}

function validateAccountId(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    throw new Error('InvalidAccount: accountId cannot be empty');
  }
  if (trimmed.toLowerCase() === 'default') {
    throw new Error("InvalidAccount: accountId cannot be 'default'; wait for confirmed account identity");
  }
  return trimmed;
}

function validateOpeningId(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    throw new Error('InvalidOpeningId: openingId cannot be empty');
  }
  return trimmed;
}

function canonicalPayloadHash(input) {
  const payload = {
    accountId: input.accountId,
    openingId: input.openingId,
    sessionId: input.sessionId ?? '',
    sequenceInSession: input.sequenceInSession ?? 0,
    openedAtUtc: input.openedAtUtc,
    monotonicMs: input.monotonicMs ?? null,
    signalKind: input.signalKind,
    source: input.source,
    packKind: input.packKind,
    actualOpened: input.actualOpened,
    heirloomReward: input.heirloomReward,
    linkedOpeningId: input.linkedOpeningId ?? null,
    audioAnchorIds: input.audioAnchorIds ?? [],
    slots: input.slots ?? [],
    confidence: Number(input.confidence.toFixed(4)),
    status: input.status,
    ruleVersion: input.ruleVersion || PACK_RULE_VERSION,
  };
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function emptyBreakdown() {
  return { level: 0, battlePass: 0, event: 0, purchased: 0, unknown: 0 };
}

function addBreakdown(b, source, delta) {
  if (source === 'level') b.level += delta;
  else if (source === 'battlePass') b.battlePass += delta;
  else if (source === 'event') b.event += delta;
  else if (source === 'purchased') b.purchased += delta;
  else b.unknown += delta;
}

/**
 * Real on-disk SQLite implementation of `PackLedgerBackend` using the exact schema
 * from `src-tauri/src/pack_ledger.rs::init_schema_in_tx` and `node:sqlite` (`DatabaseSync`).
 */
class SqlitePackLedgerBackend {
  mode = 'tauri-sqlite';

  constructor(dbPath) {
    this.dbPath = dbPath;
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.db.exec(PRODUCTION_SQLITE_DDL);
  }

  close() {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  reopen() {
    this.close();
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  }

  countAllEventRows() {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM pack_opening_events').get();
    return Number(row.cnt);
  }

  countAccountEventRows(accountId) {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM pack_opening_events WHERE account_id = ?')
      .get(accountId);
    return Number(row.cnt);
  }

  getRawProjectionRow(accountId) {
    return this.db
      .prepare('SELECT * FROM pack_ledger_projections WHERE account_id = ?')
      .get(accountId);
  }

  deleteCachedProjection(accountId) {
    this.db.prepare('DELETE FROM pack_ledger_projections WHERE account_id = ?').run(accountId);
  }

  _withImmediateTx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error if already aborted
      }
      throw err;
    }
  }

  _rowToRecord(row) {
    return {
      id: Number(row.id),
      accountId: row.account_id,
      openingId: row.opening_id,
      sessionId: row.session_id,
      sequenceInSession: Number(row.sequence_in_session),
      openedAtUtc: row.opened_at_utc,
      monotonicMs: row.monotonic_ms === null ? null : Number(row.monotonic_ms),
      signalKind: row.signal_kind,
      source: row.source,
      packKind: row.pack_kind,
      actualOpened: Number(row.actual_opened),
      effectiveCounted: Number(row.effective_counted),
      heirloomReward: row.heirloom_reward,
      linkedOpeningId: row.linked_opening_id ?? null,
      audioAnchorIds: JSON.parse(row.audio_anchors_json || '[]'),
      slots: JSON.parse(row.slots_json || '[]'),
      confidence: Number(row.confidence),
      status: row.status,
      ruleVersion: row.rule_version,
      evidenceSummary: row.evidence_summary,
      revision: Number(row.revision),
      pityBefore: row.pity_before === null ? null : Number(row.pity_before),
      hitPackNumber: row.hit_pack_number === null ? null : Number(row.hit_pack_number),
      blockedByPriorPending: Boolean(row.blocked_by_prior_pending),
    };
  }

  _loadBaseline(accountId) {
    const row = this.db
      .prepare('SELECT * FROM pack_ledger_baselines WHERE account_id = ?')
      .get(accountId);
    if (!row) return null;
    return {
      baselinePityCount: Number(row.baseline_pity_count),
      breakdown: {
        level: Number(row.breakdown_level),
        battlePass: Number(row.breakdown_battle_pass),
        event: Number(row.breakdown_event),
        purchased: Number(row.breakdown_purchased),
        unknown: Number(row.breakdown_unknown),
      },
      legacyHits: JSON.parse(row.legacy_hits_json || '[]'),
      archivedLegacyLogsCount: JSON.parse(row.legacy_logs_json || '[]').length,
    };
  }

  _listEventsChronological(accountId) {
    const rows = this.db
      .prepare(
        `SELECT * FROM pack_opening_events
         WHERE account_id = ?
         ORDER BY opened_at_utc ASC, sequence_in_session ASC, COALESCE(monotonic_ms, 0) ASC, id ASC`,
      )
      .all(accountId);
    return rows.map((r) => this._rowToRecord(r));
  }

  _recomputeProjectionInTx(accountId) {
    const baseline = this._loadBaseline(accountId);
    const existingProj = this.db
      .prepare('SELECT projection_version FROM pack_ledger_projections WHERE account_id = ?')
      .get(accountId);
    const nextVersion = existingProj ? Number(existingProj.projection_version) + 1 : 1;

    const baselinePity = baseline ? baseline.baselinePityCount : 0;
    const breakdown = baseline ? { ...baseline.breakdown } : emptyBreakdown();
    const hits = baseline
      ? baseline.legacyHits.map((h) => ({
          openingId: null,
          hitAtUtc: h.date,
          pityBefore: Math.max(0, Number(h.packs) - 1),
          packNumberInCycle: Number(h.packs),
          evidenceSummary: 'legacy imported hit',
          fromLegacy: true,
          affectedByPriorPending: false,
        }))
      : [];

    const events = this._listEventsChronological(accountId);
    let pity = baselinePity;
    let postActual = 0;
    let postEligible = 0;
    let postExcluded = 0;
    let pendingCount = 0;
    let sawPending = false;
    let hasPendingBlocking = false;
    let overPityAnomaly = pity > PACK_PITY_THRESHOLD;
    let cursorLastEventId = null;
    let cursorLastOpeningId = null;

    const updateStmt = this.db.prepare(
      `UPDATE pack_opening_events
       SET effective_counted = ?, pity_before = ?, hit_pack_number = ?, blocked_by_prior_pending = ?
       WHERE id = ?`,
    );

    for (const ev of events) {
      cursorLastEventId = ev.id;
      cursorLastOpeningId = ev.openingId;

      if (ev.status === 'rejected') {
        updateStmt.run(0, null, null, 0, ev.id);
        continue;
      }

      if (ev.status === 'pendingReview') {
        pendingCount += 1;
        sawPending = true;
        updateStmt.run(0, null, null, 0, ev.id);
        continue;
      }

      // Confirmed event
      const blocked = sawPending;
      if (blocked) hasPendingBlocking = true;
      const actual = ev.actualOpened;
      postActual += actual;
      addBreakdown(breakdown, ev.source, actual);

      const excluded = isExcludedPackKind(ev.packKind) || ev.packKind === 'unknown';
      if (excluded || actual === 0) {
        if (excluded) postExcluded += actual;
        updateStmt.run(0, null, null, blocked ? 1 : 0, ev.id);
        continue;
      }

      // Eligible standard/normal pack opening
      const pityBefore = pity;
      pity += actual;
      postEligible += actual;

      if (ev.heirloomReward === 'confirmedNormalPackShards') {
        const hitPackNumber = pity;
        if (hitPackNumber > PACK_PITY_THRESHOLD) overPityAnomaly = true;
        hits.push({
          openingId: ev.openingId,
          hitAtUtc: ev.openedAtUtc,
          pityBefore,
          packNumberInCycle: hitPackNumber,
          evidenceSummary: ev.evidenceSummary || 'Confirmed normal pack Heirloom Shards',
          fromLegacy: false,
          affectedByPriorPending: blocked,
        });
        pity = 0;
        updateStmt.run(actual, pityBefore, hitPackNumber, blocked ? 1 : 0, ev.id);
      } else {
        if (pity > PACK_PITY_THRESHOLD) overPityAnomaly = true;
        updateStmt.run(actual, pityBefore, null, blocked ? 1 : 0, ev.id);
      }
    }

    const nowUtc = new Date().toISOString();
    const projection = {
      accountId,
      projectionVersion: nextVersion,
      ruleVersion: PACK_RULE_VERSION,
      baselinePityCount: baselinePity,
      pityCount: pity,
      pityRemaining: Math.max(0, PACK_PITY_THRESHOLD - pity),
      postBaselineActualOpened: postActual,
      postBaselineEligibleOpened: postEligible,
      postBaselineExcludedOpened: postExcluded,
      pendingReviewCount: pendingCount,
      hasPendingBlockingSequence: hasPendingBlocking,
      overPityAnomaly,
      breakdown,
      hits,
      cursorLastEventId,
      cursorLastOpeningId,
      updatedAtUtc: nowUtc,
    };

    this.db
      .prepare(
        `INSERT INTO pack_ledger_projections (
           account_id, projection_version, rule_version, baseline_pity_count,
           pity_count, pity_remaining, post_baseline_actual_opened,
           post_baseline_eligible_opened, post_baseline_excluded_opened,
           pending_review_count, has_pending_blocking_sequence, over_pity_anomaly,
           breakdown_json, hits_json, cursor_last_event_id, cursor_last_opening_id,
           updated_at_utc
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id) DO UPDATE SET
           projection_version = excluded.projection_version,
           rule_version = excluded.rule_version,
           baseline_pity_count = excluded.baseline_pity_count,
           pity_count = excluded.pity_count,
           pity_remaining = excluded.pity_remaining,
           post_baseline_actual_opened = excluded.post_baseline_actual_opened,
           post_baseline_eligible_opened = excluded.post_baseline_eligible_opened,
           post_baseline_excluded_opened = excluded.post_baseline_excluded_opened,
           pending_review_count = excluded.pending_review_count,
           has_pending_blocking_sequence = excluded.has_pending_blocking_sequence,
           over_pity_anomaly = excluded.over_pity_anomaly,
           breakdown_json = excluded.breakdown_json,
           hits_json = excluded.hits_json,
           cursor_last_event_id = excluded.cursor_last_event_id,
           cursor_last_opening_id = excluded.cursor_last_opening_id,
           updated_at_utc = excluded.updated_at_utc`,
      )
      .run(
        projection.accountId,
        projection.projectionVersion,
        projection.ruleVersion,
        projection.baselinePityCount,
        projection.pityCount,
        projection.pityRemaining,
        projection.postBaselineActualOpened,
        projection.postBaselineEligibleOpened,
        projection.postBaselineExcludedOpened,
        projection.pendingReviewCount,
        projection.hasPendingBlockingSequence ? 1 : 0,
        projection.overPityAnomaly ? 1 : 0,
        JSON.stringify(projection.breakdown),
        JSON.stringify(projection.hits),
        projection.cursorLastEventId,
        projection.cursorLastOpeningId,
        projection.updatedAtUtc,
      );

    return projection;
  }

  _normalizeOpeningInput(rawInput) {
    const accountId = validateAccountId(rawInput.accountId);
    const openingId = validateOpeningId(rawInput.openingId);

    if (rawInput.signalKind === 'audioOnly') {
      throw new Error(
        `AudioOnlyCannotCount: audio-only signal for '${openingId}' cannot be counted without visual confirmation`,
      );
    }

    const actualOpened = rawInput.actualOpened ?? 1;
    if (actualOpened !== 0 && actualOpened !== 1) {
      throw new Error(`InvalidInput: actualOpened must be 0 or 1, got ${actualOpened}`);
    }

    const confidence = Number(rawInput.confidence);
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      throw new Error(`InvalidInput: confidence must be in [0, 1], got ${rawInput.confidence}`);
    }

    const packKind = rawInput.packKind ?? 'unknown';
    let heirloomReward = rawInput.heirloomReward ?? 'none';
    if (isExcludedPackKind(packKind) && heirloomReward === 'confirmedNormalPackShards') {
      throw new Error(
        `InvalidInput: excluded pack kind '${packKind}' cannot claim confirmedNormalPackShards`,
      );
    }

    const threshold = rawInput.minConfidenceThreshold ?? PACK_MIN_VISUAL_CONFIDENCE;
    let status = rawInput.status ?? 'confirmed';

    if (
      status === 'confirmed' &&
      (confidence < threshold ||
        packKind === 'unknown' ||
        heirloomReward === 'unknownAttribution')
    ) {
      status = 'pendingReview';
      if (heirloomReward === 'confirmedNormalPackShards') {
        heirloomReward = 'unknownAttribution';
      }
    }

    const normalized = {
      accountId,
      openingId,
      sessionId: rawInput.sessionId ?? '',
      sequenceInSession: rawInput.sequenceInSession ?? 0,
      openedAtUtc: rawInput.openedAtUtc,
      monotonicMs: rawInput.monotonicMs ?? null,
      signalKind: rawInput.signalKind,
      source: rawInput.source ?? 'unknown',
      packKind,
      actualOpened,
      heirloomReward,
      linkedOpeningId: rawInput.linkedOpeningId ?? null,
      audioAnchorIds: rawInput.audioAnchorIds ?? [],
      slots: rawInput.slots ?? [],
      confidence,
      status,
      ruleVersion: rawInput.ruleVersion || PACK_RULE_VERSION,
      evidenceSummary: rawInput.evidenceSummary ?? '',
    };
    return {
      normalized,
      payloadHash: canonicalPayloadHash(normalized),
    };
  }

  _insertOrReplayInTx(rawInput) {
    const { normalized, payloadHash } = this._normalizeOpeningInput(rawInput);
    const existingRow = this.db
      .prepare('SELECT * FROM pack_opening_events WHERE account_id = ? AND opening_id = ?')
      .get(normalized.accountId, normalized.openingId);

    if (existingRow) {
      if (existingRow.payload_hash === payloadHash) {
        const proj = this._loadOrRebuildProjectionInTx(normalized.accountId);
        return {
          outcome: 'idempotentReplay',
          event: this._rowToRecord(existingRow),
          projection: proj,
        };
      }
      throw new Error(
        `OpeningConflict: opening '${normalized.openingId}' already exists for '${normalized.accountId}' with different payload`,
      );
    }

    const nowUtc = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO pack_opening_events (
           account_id, opening_id, session_id, sequence_in_session, opened_at_utc,
           monotonic_ms, signal_kind, source, pack_kind, actual_opened,
           effective_counted, heirloom_reward, linked_opening_id, audio_anchors_json,
           slots_json, confidence, status, rule_version, evidence_summary,
           payload_hash, revision, created_at_utc, updated_at_utc
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        normalized.accountId,
        normalized.openingId,
        normalized.sessionId,
        normalized.sequenceInSession,
        normalized.openedAtUtc,
        normalized.monotonicMs,
        normalized.signalKind,
        normalized.source,
        normalized.packKind,
        normalized.actualOpened,
        normalized.heirloomReward,
        normalized.linkedOpeningId,
        JSON.stringify(normalized.audioAnchorIds),
        JSON.stringify(normalized.slots),
        normalized.confidence,
        normalized.status,
        normalized.ruleVersion,
        normalized.evidenceSummary,
        payloadHash,
        nowUtc,
        nowUtc,
      );

    const projection = this._recomputeProjectionInTx(normalized.accountId);
    const insertedRow = this.db
      .prepare('SELECT * FROM pack_opening_events WHERE account_id = ? AND opening_id = ?')
      .get(normalized.accountId, normalized.openingId);

    return {
      outcome: 'inserted',
      event: this._rowToRecord(insertedRow),
      projection,
    };
  }

  _loadOrRebuildProjectionInTx(accountId) {
    const row = this.db
      .prepare('SELECT * FROM pack_ledger_projections WHERE account_id = ?')
      .get(accountId);
    if (!row) {
      return this._recomputeProjectionInTx(accountId);
    }
    return {
      accountId: row.account_id,
      projectionVersion: Number(row.projection_version),
      ruleVersion: row.rule_version,
      baselinePityCount: Number(row.baseline_pity_count),
      pityCount: Number(row.pity_count),
      pityRemaining: Number(row.pity_remaining),
      postBaselineActualOpened: Number(row.post_baseline_actual_opened),
      postBaselineEligibleOpened: Number(row.post_baseline_eligible_opened),
      postBaselineExcludedOpened: Number(row.post_baseline_excluded_opened),
      pendingReviewCount: Number(row.pending_review_count),
      hasPendingBlockingSequence: Boolean(row.has_pending_blocking_sequence),
      overPityAnomaly: Boolean(row.over_pity_anomaly),
      breakdown: JSON.parse(row.breakdown_json),
      hits: JSON.parse(row.hits_json),
      cursorLastEventId: row.cursor_last_event_id === null ? null : Number(row.cursor_last_event_id),
      cursorLastOpeningId: row.cursor_last_opening_id ?? null,
      updatedAtUtc: row.updated_at_utc,
    };
  }

  async getAccountSnapshot(accountId) {
    const acct = validateAccountId(accountId);
    return this._withImmediateTx(() => {
      const projection = this._loadOrRebuildProjectionInTx(acct);
      const openings = this._listEventsChronological(acct);
      const hasBaseline = Boolean(this._loadBaseline(acct));
      return { projection, openings, hasBaseline };
    });
  }

  async importLegacyBaseline(accountId, legacy) {
    const acct = validateAccountId(accountId);
    return this._withImmediateTx(() => {
      const existing = this._loadBaseline(acct);
      if (existing) {
        return {
          outcome: 'alreadyMigrated',
          projection: this._loadOrRebuildProjectionInTx(acct),
          archivedLegacyLogsCount: existing.archivedLegacyLogsCount,
        };
      }
      const b = legacy.breakdown ?? emptyBreakdown();
      const nowUtc = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO pack_ledger_baselines (
             account_id, baseline_pity_count, breakdown_level, breakdown_battle_pass,
             breakdown_event, breakdown_purchased, breakdown_unknown,
             legacy_hits_json, legacy_logs_json, migration_source, migrated_at_utc
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'legacy_localstorage', ?)`,
        )
        .run(
          acct,
          Math.max(0, Math.floor(legacy.count ?? 0)),
          b.level ?? 0,
          b.battlePass ?? 0,
          b.event ?? 0,
          b.purchased ?? 0,
          b.unknown ?? 0,
          JSON.stringify(legacy.hits ?? []),
          JSON.stringify(legacy.logs ?? []),
          nowUtc,
        );
      const projection = this._recomputeProjectionInTx(acct);
      return {
        outcome: 'migrated',
        projection,
        archivedLegacyLogsCount: (legacy.logs ?? []).length,
      };
    });
  }

  async setManualBaseline(accountId, baselinePityCount, breakdown) {
    const acct = validateAccountId(accountId);
    return this._withImmediateTx(() => {
      const b = breakdown ?? emptyBreakdown();
      const nowUtc = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO pack_ledger_baselines (
             account_id, baseline_pity_count, breakdown_level, breakdown_battle_pass,
             breakdown_event, breakdown_purchased, breakdown_unknown,
             legacy_hits_json, legacy_logs_json, migration_source, migrated_at_utc
           ) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', '[]', 'manual', ?)
           ON CONFLICT(account_id) DO UPDATE SET
             baseline_pity_count = excluded.baseline_pity_count,
             breakdown_level = excluded.breakdown_level,
             breakdown_battle_pass = excluded.breakdown_battle_pass,
             breakdown_event = excluded.breakdown_event,
             breakdown_purchased = excluded.breakdown_purchased,
             breakdown_unknown = excluded.breakdown_unknown,
             migration_source = 'manual',
             migrated_at_utc = excluded.migrated_at_utc`,
        )
        .run(acct, Math.max(0, Math.floor(baselinePityCount)), b.level, b.battlePass, b.event, b.purchased, b.unknown, nowUtc);
      const projection = this._recomputeProjectionInTx(acct);
      return {
        projection,
        openings: this._listEventsChronological(acct),
        hasBaseline: true,
      };
    });
  }

  async recordOpening(input) {
    return this._withImmediateTx(() => this._insertOrReplayInTx(input));
  }

  async recordOpeningsBatch(inputs) {
    return this._withImmediateTx(() => {
      const results = [];
      for (const item of inputs) {
        results.push(this._insertOrReplayInTx(item));
      }
      return results;
    });
  }

  async correctOpening(accountId, openingId, patch) {
    const acct = validateAccountId(accountId);
    const opId = validateOpeningId(openingId);
    return this._withImmediateTx(() => {
      const existing = this.db
        .prepare('SELECT * FROM pack_opening_events WHERE account_id = ? AND opening_id = ?')
        .get(acct, opId);
      if (!existing) {
        throw new Error(`NotFound: opening '${opId}' not found for '${acct}'`);
      }
      if (Number(existing.revision) !== patch.expectedRevision) {
        throw new Error(
          `RevisionConflict: expected revision ${patch.expectedRevision}, actual ${existing.revision}`,
        );
      }

      const nextPackKind = patch.packKind ?? existing.pack_kind;
      const nextReward = patch.heirloomReward ?? existing.heirloom_reward;
      if (isExcludedPackKind(nextPackKind) && nextReward === 'confirmedNormalPackShards') {
        throw new Error(
          `InvalidInput: excluded pack kind '${nextPackKind}' cannot claim confirmedNormalPackShards`,
        );
      }

      const nextActual = patch.actualOpened ?? Number(existing.actual_opened);
      const nextConf = patch.confidence ?? Number(existing.confidence);
      const nextStatus = patch.status ?? existing.status;
      const nextOpenedAt = patch.openedAtUtc ?? existing.opened_at_utc;
      const nextSeq = patch.sequenceInSession ?? Number(existing.sequence_in_session);
      const nextSource = patch.source ?? existing.source;
      const nextSlots = patch.slots ?? JSON.parse(existing.slots_json || '[]');
      const nextSummary = patch.evidenceSummary ?? existing.evidence_summary;
      const nextRevision = Number(existing.revision) + 1;
      const nowUtc = new Date().toISOString();

      this.db
        .prepare(
          `UPDATE pack_opening_events
           SET opened_at_utc = ?, sequence_in_session = ?, source = ?, pack_kind = ?,
               actual_opened = ?, heirloom_reward = ?, slots_json = ?, confidence = ?,
               status = ?, evidence_summary = ?, revision = ?, updated_at_utc = ?
           WHERE id = ?`,
        )
        .run(
          nextOpenedAt,
          nextSeq,
          nextSource,
          nextPackKind,
          nextActual,
          nextReward,
          JSON.stringify(nextSlots),
          nextConf,
          nextStatus,
          nextSummary,
          nextRevision,
          nowUtc,
          existing.id,
        );

      const projection = this._recomputeProjectionInTx(acct);
      const updated = this.db
        .prepare('SELECT * FROM pack_opening_events WHERE id = ?')
        .get(existing.id);

      return {
        event: this._rowToRecord(updated),
        projection,
      };
    });
  }

  async getCaptureStatus() {
    return {
      running: false,
      activeAccountId: null,
      activeSessionId: null,
      phase: 'idle',
      degradedReason: null,
      pendingSegments: 0,
      lastError: null,
    };
  }
  async startCapture() {
    return this.getCaptureStatus();
  }
  async stopCapture() {
    return this.getCaptureStatus();
  }
  async onAccountSwitched() {
    return this.getCaptureStatus();
  }
  async notifySoundboardPlayback() {}
}

/**
 * Map a fixture step (`gemini-contract-fixture-2-1230.json`) onto a real production
 * `PackOpeningInput` (documenting the Step 13 `AudioOnly` vs `VisualConfirmed` pendingReview boundary).
 */
function mapFixtureSlotsToProduction(slotPlaceholders, isHeirloomShards) {
  const rarityMap = {
    $IMPL_SLOT_COMMON: 'common',
    $IMPL_SLOT_RARE: 'rare',
    $IMPL_SLOT_EPIC: 'epic',
    $IMPL_SLOT_LEGENDARY: 'legendary',
    $IMPL_SLOT_HEIRLOOM: 'heirloom',
  };
  return (slotPlaceholders ?? []).map((placeholder, idx) => {
    const rarity = rarityMap[placeholder] ?? 'unknown';
    if (isHeirloomShards || rarity === 'heirloom') {
      return {
        slotIndex: idx,
        itemName: 'Heirloom Shards x50',
        quantity: 50,
        rarity: 'heirloom',
        kind: 'heirloomShards',
        confidence: 0.98,
      };
    }
    return {
      slotIndex: idx,
      itemName: `Synthetic ${rarity} item ${idx + 1}`,
      quantity: 1,
      rarity,
      kind: 'cosmetic',
      confidence: 0.95,
    };
  });
}

function mapFixtureStepToOpeningInput(step, seqIndex, options = {}) {
  const { forceVisualPendingForStep13 = false, evidenceSummaryOverride = null } = options;
  const rec = step.record;
  const isShards = Boolean(rec.heirloomReward);
  let signalKind = 'visualConfirmed';
  if (rec.source === '$IMPL_SOURCE_AUDIO_ONLY') {
    signalKind = forceVisualPendingForStep13 ? 'visualConfirmed' : 'audioOnly';
  }
  const audioAnchorIds =
    rec.source === '$IMPL_SOURCE_FRAME_ONLY' ? [] : [`aud-${step.openingId}`];

  const status =
    rec.status === '$IMPL_STATUS_PENDING_VERIFY' ? 'pendingReview' : 'confirmed';

  return {
    accountId: step.accountId,
    openingId: step.openingId,
    sessionId: 'sess-contract-fixture',
    sequenceInSession: seqIndex,
    openedAtUtc: new Date(step.captureMs).toISOString(),
    monotonicMs: step.captureMs,
    signalKind,
    source: 'level',
    packKind: rec.packKind === '$IMPL_PACK_STANDARD' ? 'standardApex' : 'unknown',
    actualOpened: rec.actualOpened ? 1 : 0,
    heirloomReward: isShards ? 'confirmedNormalPackShards' : 'none',
    linkedOpeningId: null,
    audioAnchorIds,
    slots: mapFixtureSlotsToProduction(rec.slots, isShards),
    confidence: status === 'pendingReview' ? 0.52 : 0.96,
    status,
    ruleVersion: PACK_RULE_VERSION,
    evidenceSummary: evidenceSummaryOverride ?? `fixture ${step.stepId}`,
  };
}

async function withTempDb(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-ledger-qa-'));
  const dbPath = path.join(tmpDir, 'pack_ledger_regression.sqlite3');
  const backend = new SqlitePackLedgerBackend(dbPath);
  try {
    return await fn({ tmpDir, dbPath, backend });
  } finally {
    backend.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// 1. Production Schema DDL & Rust/TS Enum Parity
// ---------------------------------------------------------------------------
test('P1: an old projection with an unchanged cursor requires a replay marker per account and version', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const ddl = extractProductionSqliteDdl(PACK_LEDGER_RS);
    db.exec(ddl.split('CREATE TABLE IF NOT EXISTS pack_ledger_replay_versions')[0]);
    db.exec(`INSERT INTO pack_ledger_projections
      (account_id, projection_version, rule_version, breakdown_json, hits_json, cursor_last_event_id, updated_at_utc)
      VALUES ('a', 3, 'apex-pity-v1', '{}', '[]', 3, 'old'), ('b', 3, 'apex-pity-v1', '{}', '[]', 3, 'old')`);
    db.exec(ddl);
    db.exec(ddl);
    const sql = PACK_LEDGER_RS.split('fn load_projection_in_tx(')[1].split('"')[1];
    const load = db.prepare(sql);
    assert.equal(load.get('a', 1), undefined);
    const markerSql = PACK_LEDGER_RS.match(/"(INSERT INTO pack_ledger_replay_versions[\s\S]*?)",/)[1];
    const mark = db.prepare(markerSql);
    mark.run('a', 3, 1);
    assert.equal(load.get('a', 1).cursor_last_event_id, 3);
    assert.equal(load.get('a', 2), undefined);
    assert.equal(load.get('b', 1), undefined);
    db.exec("UPDATE pack_ledger_projections SET projection_version = 4 WHERE account_id = 'a'");
    assert.equal(load.get('a', 1), undefined);
    mark.run('a', 4, 2);
    assert.equal(load.get('a', 1), undefined);
    assert.equal(load.get('a', 2).projection_version, 4);
  } finally {
    db.close();
  }
});

test('1. Production pack_ledger.rs DDL executes cleanly on real SQLite and enums match contract', async () => {
  await withTempDb(({ backend }) => {
    const tables = backend.db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'pack_%' ORDER BY name")
      .all()
      .map((r) => r.name);
    assert.deepEqual(tables, [
      'pack_ledger_baselines',
      'pack_ledger_projections',
      'pack_ledger_replay_versions',
      'pack_opening_events',
    ]);

    const indexes = backend.db
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name = 'idx_pack_events_acct_order'")
      .all();
    assert.equal(indexes.length, 1, 'idx_pack_events_acct_order must be created by production DDL');

    // Verify exact Rust enum variants against production contract
    assert.deepEqual(extractRustEnumCamelVariants(PACK_LEDGER_RS, 'PackSource'), [
      'level',
      'battlePass',
      'event',
      'purchased',
      'unknown',
    ]);
    assert.deepEqual(extractRustEnumCamelVariants(PACK_LEDGER_RS, 'PackKind'), [
      'standardApex',
      'collectionEvent',
      'thematicEvent',
      'milestoneEvent',
      'retroCollection',
      'alternateReward',
      'bonusReveal',
      'unknown',
    ]);
    assert.deepEqual(extractRustEnumCamelVariants(PACK_LEDGER_RS, 'HeirloomRewardKind'), [
      'none',
      'redGlowUnverified',
      'mythicItemDirect',
      'confirmedNormalPackShards',
      'unknownAttribution',
    ]);
    assert.deepEqual(extractRustEnumCamelVariants(PACK_LEDGER_RS, 'InputSignalKind'), [
      'visualConfirmed',
      'manual',
      'audioOnly',
    ]);
    assert.deepEqual(extractRustEnumCamelVariants(PACK_LEDGER_RS, 'OpeningStatus'), [
      'confirmed',
      'pendingReview',
      'rejected',
    ]);
    assert.deepEqual(extractRustEnumCamelVariants(PACK_LEDGER_RS, 'PackRarity'), [
      'common',
      'rare',
      'epic',
      'legendary',
      'heirloom',
      'unknown',
    ]);
    assert.deepEqual(extractRustEnumCamelVariants(PACK_LEDGER_RS, 'SlotItemKind'), [
      'cosmetic',
      'craftingMetals',
      'heirloomShards',
      'mythicItem',
      'unknown',
    ]);
  });
});

// ---------------------------------------------------------------------------
// 2. Full 13-Step Synthetic Fixture on Real Temp SQLite + Restart Reopen + Parity
// ---------------------------------------------------------------------------
test('2. Full 13-step synthetic fixture executes on real temp SQLite with close/reopen restart recovery', async () => {
  await withTempDb(async ({ backend }) => {
    const memoryBackend = new MemoryPackLedgerBackend();
    assert.equal(CONTRACT_FIXTURE.steps.length, 13, 'fixture must contain 13 steps');

    const controller = new PackLedgerAccountController(backend);
    const firstSeqByKey = new Map();

    let seq = 0;
    for (const step of CONTRACT_FIXTURE.steps) {
      seq += 1;
      const beforeTotalRows = backend.countAllEventRows();

      if (step.action === 'simulate_process_restart_reopen_sqlite') {
        // Step 10: real close & reopen of on-disk temp SQLite file
        backend.close();
        backend.reopen();
        assert.equal(
          backend.countAllEventRows(),
          step.expect.persistedTotalRows,
          'Step 10: reopened temp SQLite must persist exact row count',
        );
        // Verify projection cold-rebuild when cached projection row is missing
        const beforeProj = (await backend.getAccountSnapshot('acct_synth_a')).projection;
        backend.deleteCachedProjection('acct_synth_a');
        assert.equal(backend.getRawProjectionRow('acct_synth_a'), undefined);
        const rebuiltProj = (await backend.getAccountSnapshot('acct_synth_a')).projection;
        assert.equal(rebuiltProj.postBaselineActualOpened, beforeProj.postBaselineActualOpened);
        assert.equal(rebuiltProj.pityCount, beforeProj.pityCount);
        assert.equal(rebuiltProj.hits.length, beforeProj.hits.length);
        assert.equal(rebuiltProj.cursorLastOpeningId, beforeProj.cursorLastOpeningId);
        continue;
      }

      if (step.stepId === '01_reject_unconfirmed_default') {
        const input = mapFixtureStepToOpeningInput(step, seq);
        await assert.rejects(() => backend.recordOpening(input), /invalid\s*account/i);
        await assert.rejects(() => memoryBackend.recordOpening(input), /invalid\s*account/i);
        assert.equal(backend.countAllEventRows() - beforeTotalRows, step.expect.dbRowDelta);
        assert.equal(backend.countAccountEventRows('default'), 0);
        continue;
      }

      if (step.stepId === '04_duplicate_audio_same_opening') {
        // Audio-only duplicate of existing op_002: production hard-rejects AudioOnly with dbRowDelta=0
        const input = mapFixtureStepToOpeningInput(step, seq);
        await assert.rejects(() => backend.recordOpening(input), /audio[- ]?only/i);
        await assert.rejects(() => memoryBackend.recordOpening(input), /audio[- ]?only/i);
        assert.equal(backend.countAllEventRows() - beforeTotalRows, step.expect.dbRowDelta);
        continue;
      }

      if (step.stepId === '06_stale_old_frame') {
        // Older frame-only capture reusing existing key acct_synth_a::op_001 -> rejected without overwrite
        const input = mapFixtureStepToOpeningInput(step, seq);
        await assert.rejects(() => backend.recordOpening(input), /opening\s*conflict/i);
        await assert.rejects(() => memoryBackend.recordOpening(input), /opening\s*conflict/i);
        assert.equal(backend.countAllEventRows() - beforeTotalRows, step.expect.dbRowDelta);
        continue;
      }

      if (step.stepId === '12_commit_conflict_same_key_diff_payload') {
        // Same key acct_synth_a::op_003 with mutated heirloomReward=true -> OpeningConflict, preserves existing
        const input = mapFixtureStepToOpeningInput(step, seq);
        await assert.rejects(() => backend.recordOpening(input), /opening\s*conflict/i);
        await assert.rejects(() => memoryBackend.recordOpening(input), /opening\s*conflict/i);
        assert.equal(backend.countAllEventRows() - beforeTotalRows, step.expect.dbRowDelta);
        const snap = await backend.getAccountSnapshot('acct_synth_a');
        const op3 = snap.openings.find((o) => o.openingId === 'op_003');
        assert.equal(op3.heirloomReward, 'none', 'Step 12 must preserve existing heirloomReward=none');
        continue;
      }

      if (step.stepId === '13_pending_verification') {
        // 1) Real production contract: raw AudioOnly is hard-rejected (dbRowDelta = 0)
        const rawAudioOnlyInput = mapFixtureStepToOpeningInput(step, seq, {
          forceVisualPendingForStep13: false,
        });
        await assert.rejects(() => backend.recordOpening(rawAudioOnlyInput), /audio[- ]?only/i);
        await assert.rejects(
          () => memoryBackend.recordOpening(rawAudioOnlyInput),
          /audio[- ]?only/i,
        );
        assert.equal(backend.countAllEventRows(), beforeTotalRows);

        // 2) Production pendingReview persistence path (visualConfirmed + low confidence + audio anchor)
        const visualPendingInput = mapFixtureStepToOpeningInput(step, seq, {
          forceVisualPendingForStep13: true,
        });
        const sqlRes = await backend.recordOpening(visualPendingInput);
        const memRes = await memoryBackend.recordOpening(visualPendingInput);
        assert.equal(sqlRes.outcome, 'inserted');
        assert.equal(sqlRes.event.status, 'pendingReview');
        assert.equal(sqlRes.event.effectiveCounted, 0);
        assert.equal(backend.countAllEventRows() - beforeTotalRows, step.expect.dbRowDelta);
        assert.equal(sqlRes.projection.pityCount, memRes.projection.pityCount);
        assert.equal(sqlRes.projection.pendingReviewCount, memRes.projection.pendingReviewCount);
        continue;
      }

      // Committed inserts (02, 03, 05, 07, 08, 09) and exact post-restart replay (11)
      const dedupKey = `${step.accountId}::${step.openingId}`;
      const effectiveSeq = firstSeqByKey.get(dedupKey) ?? seq;
      const isReplay = step.stepId === '11_replay_after_restart';
      const input = mapFixtureStepToOpeningInput(step, effectiveSeq, {
        evidenceSummaryOverride: isReplay ? 'fixture 02_chain_1_of_5' : null,
      });
      if (!firstSeqByKey.has(dedupKey)) { firstSeqByKey.set(dedupKey, seq); }

      const sqlRes = await backend.recordOpening(input);
      const memRes = await memoryBackend.recordOpening(input);

      assert.equal(
        backend.countAllEventRows() - beforeTotalRows,
        step.expect.dbRowDelta,
        `${step.stepId}: unexpected dbRowDelta`,
      );
      if (isReplay) {
        assert.equal(sqlRes.outcome, 'idempotentReplay', `${step.stepId}: must be idempotentReplay`);
        assert.equal(memRes.outcome, 'idempotentReplay');
      } else {
        assert.equal(sqlRes.outcome, 'inserted', `${step.stepId}: must be inserted`);
        assert.equal(memRes.outcome, 'inserted');
      }

      // Cross-check SQLite vs MemoryPackLedgerBackend parity
      assert.equal(sqlRes.projection.pityCount, memRes.projection.pityCount);
      assert.equal(sqlRes.projection.pityRemaining, memRes.projection.pityRemaining);
      assert.equal(sqlRes.projection.postBaselineActualOpened, memRes.projection.postBaselineActualOpened);
      assert.equal(sqlRes.projection.hits.length, memRes.projection.hits.length);
    }

    // Verify exact expectedFinalSqliteState from fixture
    const expectedFinal = CONTRACT_FIXTURE.expectedFinalSqliteState;
    assert.equal(backend.countAllEventRows(), expectedFinal.totalRows);
    assert.equal(backend.countAccountEventRows('default'), expectedFinal.byAccount.default.totalRows);

    const acctA = await controller.switchAccount('acct_synth_a');
    assert.equal(backend.countAccountEventRows('acct_synth_a'), expectedFinal.byAccount.acct_synth_a.totalRows);
    assert.equal(
      acctA.snapshot.projection.postBaselineActualOpened,
      expectedFinal.byAccount.acct_synth_a.confirmedActualOpened,
    );
    assert.equal(
      acctA.snapshot.projection.pendingReviewCount,
      expectedFinal.byAccount.acct_synth_a.pendingRows,
    );
    assert.equal(acctA.snapshot.projection.hits.length, 0);

    const acctB = await controller.switchAccount('acct_synth_b');
    assert.equal(backend.countAccountEventRows('acct_synth_b'), expectedFinal.byAccount.acct_synth_b.totalRows);
    assert.equal(
      acctB.snapshot.projection.postBaselineActualOpened,
      expectedFinal.byAccount.acct_synth_b.confirmedActualOpened,
    );
    assert.equal(
      acctB.snapshot.projection.pendingReviewCount,
      expectedFinal.byAccount.acct_synth_b.pendingRows,
    );
  });
});

// ---------------------------------------------------------------------------
// 3. openingId Duplication Matrix & Atomic Batch Rollback
// ---------------------------------------------------------------------------
test('3. openingId duplication: idempotent replay, payload conflict, distinct identical slots, batch rollback', async () => {
  await withTempDb(async ({ backend }) => {
    const base = {
      accountId: 'acct_dup_test',
      openingId: 'op_dup_001',
      sessionId: 'sess-dup',
      sequenceInSession: 1,
      openedAtUtc: '2026-12-30T11:00:00.000Z',
      monotonicMs: 1000,
      signalKind: 'visualConfirmed',
      source: 'level',
      packKind: 'standardApex',
      actualOpened: 1,
      heirloomReward: 'none',
      linkedOpeningId: null,
      audioAnchorIds: ['aud-1'],
      slots: [
        { slotIndex: 0, itemName: 'Crafting Metals', quantity: 1, rarity: 'common', kind: 'craftingMetals', confidence: 0.95 },
        { slotIndex: 1, itemName: 'Crafting Metals', quantity: 1, rarity: 'common', kind: 'craftingMetals', confidence: 0.95 },
        { slotIndex: 2, itemName: 'R-99 Skin', quantity: 1, rarity: 'rare', kind: 'cosmetic', confidence: 0.95 },
      ],
      confidence: 0.95,
      status: 'confirmed',
      ruleVersion: PACK_RULE_VERSION,
      evidenceSummary: 'initial',
    };

    const r1 = await backend.recordOpening(base);
    assert.equal(r1.outcome, 'inserted');
    const ver1 = r1.projection.projectionVersion;

    // 3a. Exact replay -> idempotentReplay, zero version bump, zero row delta
    const rReplay = await backend.recordOpening({ ...base });
    assert.equal(rReplay.outcome, 'idempotentReplay');
    assert.equal(rReplay.projection.projectionVersion, ver1);
    assert.equal(backend.countAccountEventRows('acct_dup_test'), 1);

    // 3b. Same openingId with mutated payload -> OpeningConflict
    await assert.rejects(
      () => backend.recordOpening({ ...base, source: 'purchased' }),
      /OpeningConflict/,
    );
    assert.equal(backend.countAccountEventRows('acct_dup_test'), 1);

    // 3c. Distinct openingId with IDENTICAL 3 slots -> must NOT false-dedup
    const rSameSlots = await backend.recordOpening({
      ...base,
      openingId: 'op_dup_002',
      sequenceInSession: 2,
      openedAtUtc: '2026-12-30T11:00:05.000Z',
      monotonicMs: 6000,
    });
    assert.equal(rSameSlots.outcome, 'inserted');
    assert.equal(rSameSlots.projection.postBaselineActualOpened, 2);

    // 3d. Atomic batch rollback: first valid + second OpeningConflict -> entire batch rolls back
    const batchBefore = backend.countAccountEventRows('acct_dup_test');
    const validNew = {
      ...base,
      openingId: 'op_dup_003_should_rollback',
      sequenceInSession: 3,
      openedAtUtc: '2026-12-30T11:00:10.000Z',
      monotonicMs: 11000,
    };
    const conflicting = { ...base, source: 'battlePass' };
    await assert.rejects(
      () => backend.recordOpeningsBatch([validNew, conflicting]),
      /OpeningConflict/,
    );
    assert.equal(backend.countAccountEventRows('acct_dup_test'), batchBefore);

    // 3e. Production PackSegmentBatchProcessor stale-frame dedup (identical visual frames in 1 segment = 1 opening)
    const processor = new PackSegmentBatchProcessor();
    const identicalSlots = [
      { slotIndex: 0, textLines: ['COMMON', 'Crafting Metals'], ocrConfidence: 0.94, colorConfidence: 0.95 },
      { slotIndex: 1, textLines: ['COMMON', 'Crafting Metals'], ocrConfidence: 0.94, colorConfidence: 0.95 },
      { slotIndex: 2, textLines: ['RARE', 'R-99 Skin'], ocrConfidence: 0.94, colorConfidence: 0.95 },
    ];
    const mkFrame = (frameIndex, monotonicMs) => ({
      frameIndex,
      monotonicMs,
      utcIso: new Date(1700000000000 + monotonicMs).toISOString(),
      pid: 4242,
      hwnd: 1001,
      foregroundHwnd: 1001,
      byteSize: 4096,
      visualSignature: 'sig-stable-pack-result-1',
      headerLines: ['APEX PACK'],
      slots: identicalSlots,
      packKindHint: 'standardApex',
    });
    const segment = {
      segmentId: 'seg-dup-1',
      accountId: 'acct_dup_test',
      sessionId: 'sess-dup',
      startedAtMs: 1000,
      endedAtMs: 1600,
      audioAnchorIds: ['aud-seg-1'],
      frames: [mkFrame(0, 1100), mkFrame(1, 1200), mkFrame(2, 1300)],
    };
    const out = processor.processSegment(segment);
    assert.equal(out.length, 1, 'Repeated identical frames inside one segment must produce 1 opening');
  });
});

// ---------------------------------------------------------------------------
// 4. Account Isolation & Unconfirmed Account Rejection
// ---------------------------------------------------------------------------
test('4. Account isolation: rejects empty/default accounts and isolates baselines, events & corrections', async () => {
  await withTempDb(async ({ backend }) => {
    for (const badAcct of ['', '   ', 'default', 'DEFAULT', ' Default ']) {
      await assert.rejects(
        () =>
          backend.recordOpening({
            accountId: badAcct,
            openingId: 'op_bad_acct',
            sessionId: 's',
            sequenceInSession: 1,
            openedAtUtc: '2026-12-30T12:00:00.000Z',
            signalKind: 'visualConfirmed',
            source: 'level',
            packKind: 'standardApex',
            actualOpened: 1,
            heirloomReward: 'none',
            audioAnchorIds: ['a'],
            slots: [],
            confidence: 0.95,
            status: 'confirmed',
            ruleVersion: PACK_RULE_VERSION,
            evidenceSummary: '',
          }),
        /InvalidAccount/,
      );
    }
    assert.equal(backend.countAllEventRows(), 0);

    await backend.setManualBaseline('acct_iso_a', 498, {
      level: 498,
      battlePass: 0,
      event: 0,
      purchased: 0,
      unknown: 0,
    });

    const sharedOpening = {
      openingId: 'op_shared_001',
      sessionId: 'sess-iso',
      sequenceInSession: 1,
      openedAtUtc: '2026-12-30T12:01:00.000Z',
      signalKind: 'visualConfirmed',
      source: 'level',
      packKind: 'standardApex',
      actualOpened: 1,
      heirloomReward: 'none',
      audioAnchorIds: ['aud-iso'],
      slots: [],
      confidence: 0.95,
      status: 'confirmed',
      ruleVersion: PACK_RULE_VERSION,
      evidenceSummary: 'shared opening id',
    };

    const resA = await backend.recordOpening({ ...sharedOpening, accountId: 'acct_iso_a' });
    const resB = await backend.recordOpening({ ...sharedOpening, accountId: 'acct_iso_b' });

    assert.equal(resA.projection.pityCount, 499);
    assert.equal(resB.projection.pityCount, 1);

    // Rejecting acct_iso_a's op_shared_001 must NOT affect acct_iso_b
    const corrA = await backend.correctOpening('acct_iso_a', 'op_shared_001', {
      expectedRevision: 1,
      status: 'rejected',
    });
    assert.equal(corrA.projection.pityCount, 498);

    const snapB = await backend.getAccountSnapshot('acct_iso_b');
    assert.equal(snapB.projection.pityCount, 1);
    assert.equal(snapB.openings[0].status, 'confirmed');
  });
});

// ---------------------------------------------------------------------------
// 5. Correction Idempotency & Optimistic Concurrency Across Reopen
// ---------------------------------------------------------------------------
test('5. Correction idempotency: stale RevisionConflict, no-op replay, and pending->confirmed->rejected->confirmed', async () => {
  await withTempDb(async ({ backend }) => {
    const inserted = await backend.recordOpening({
      accountId: 'acct_corr',
      openingId: 'op_corr_1',
      sessionId: 'sess-corr',
      sequenceInSession: 1,
      openedAtUtc: '2026-12-30T13:00:00.000Z',
      signalKind: 'visualConfirmed',
      source: 'level',
      packKind: 'standardApex',
      actualOpened: 1,
      heirloomReward: 'none',
      audioAnchorIds: ['aud-c1'],
      slots: [],
      confidence: 0.62, // low confidence -> downgraded to pendingReview
      status: 'confirmed',
      ruleVersion: PACK_RULE_VERSION,
      evidenceSummary: 'low conf',
    });
    assert.equal(inserted.event.status, 'pendingReview');
    assert.equal(inserted.event.revision, 1);
    assert.equal(inserted.projection.pityCount, 0);

    // 5a. Confirm (rev 1 -> 2)
    const c1 = await backend.correctOpening('acct_corr', 'op_corr_1', {
      expectedRevision: 1,
      confidence: 0.96,
      status: 'confirmed',
    });
    assert.equal(c1.event.revision, 2);
    assert.equal(c1.projection.pityCount, 1);
    assert.equal(c1.projection.pendingReviewCount, 0);

    // 5b. Stale expectedRevision=1 -> RevisionConflict (idempotency guard against double-click/retry)
    await assert.rejects(
      () =>
        backend.correctOpening('acct_corr', 'op_corr_1', {
          expectedRevision: 1,
          status: 'confirmed',
        }),
      /RevisionConflict/,
    );

    // 5c. No-op correction at rev 2 -> rev 3, counts unchanged
    const cNoop = await backend.correctOpening('acct_corr', 'op_corr_1', {
      expectedRevision: 2,
      confidence: 0.96,
      status: 'confirmed',
    });
    assert.equal(cNoop.event.revision, 3);
    assert.equal(cNoop.projection.pityCount, 1);
    assert.equal(cNoop.projection.postBaselineActualOpened, 1);

    // 5d. Reject (rev 3 -> 4) -> pity returns to 0
    const cRej = await backend.correctOpening('acct_corr', 'op_corr_1', {
      expectedRevision: 3,
      status: 'rejected',
    });
    assert.equal(cRej.event.revision, 4);
    assert.equal(cRej.projection.pityCount, 0);
    assert.equal(cRej.projection.postBaselineActualOpened, 0);

    // 5e. Re-confirm (rev 4 -> 5), close & reopen SQLite, verify state persists
    const cReconfirm = await backend.correctOpening('acct_corr', 'op_corr_1', {
      expectedRevision: 4,
      status: 'confirmed',
    });
    assert.equal(cReconfirm.event.revision, 5);
    assert.equal(cReconfirm.projection.pityCount, 1);

    backend.reopen();
    const afterReopen = await backend.getAccountSnapshot('acct_corr');
    assert.equal(afterReopen.openings[0].revision, 5);
    assert.equal(afterReopen.projection.pityCount, 1);
  });
});

// ---------------------------------------------------------------------------
// 6. Red Shard Events & Quantities (3x50 = 150) + CJK Parser Regression
// ---------------------------------------------------------------------------
test('6. Red shard events & quantities: CJK/EN 3x50=150 parsing, reset rules, and excluded/low-conf guards', async () => {
  // 6a. Real production parseSlotEvidence regression (including CJK no-space fix)
  const shardSamples = [
    ['HEIRLOOM SHARDS', 'x50'],
    ['HEIRLOOM SHARDS × 50'],
    ['50 Heirloom Shards'],
    ['传家宝碎片×50'],
    ['传家宝碎片x50'],
    ['傳家寶碎片×50'],
    ['50 传家宝碎片'],
  ];
  for (const textLines of shardSamples) {
    const parsed = parseSlotEvidence({
      slotIndex: 0,
      textLines,
      ocrConfidence: 0.96,
      colorConfidence: 0.97,
    });
    assert.equal(parsed.kind, 'heirloomShards', `kind mismatch for ${textLines.join(' ')}`);
    assert.equal(parsed.rarity, 'heirloom', `rarity mismatch for ${textLines.join(' ')}`);
    assert.equal(parsed.quantity, 50, `quantity must be 50 for ${textLines.join(' ')}`);
  }

  // Three shard slots sum to 150
  const threeSlots = [0, 1, 2].map((slotIndex) =>
    parseSlotEvidence({
      slotIndex,
      textLines: ['传家宝碎片×50'],
      ocrConfidence: 0.97,
      colorConfidence: 0.98,
    }),
  );
  const totalShards = threeSlots.reduce((sum, s) => sum + s.quantity, 0);
  assert.equal(totalShards, 150);

  await withTempDb(async ({ backend }) => {
    await backend.setManualBaseline('acct_shards', 497, {
      level: 497,
      battlePass: 0,
      event: 0,
      purchased: 0,
      unknown: 0,
    });

    // 6b. RedGlowUnverified must NOT reset pity
    const rGlow = await backend.recordOpening({
      accountId: 'acct_shards',
      openingId: 'op_red_glow',
      sessionId: 's-sh',
      sequenceInSession: 1,
      openedAtUtc: '2026-12-30T14:00:00.000Z',
      signalKind: 'visualConfirmed',
      source: 'level',
      packKind: 'standardApex',
      actualOpened: 1,
      heirloomReward: 'redGlowUnverified',
      audioAnchorIds: ['a1'],
      slots: [],
      confidence: 0.95,
      status: 'confirmed',
      ruleVersion: PACK_RULE_VERSION,
      evidenceSummary: 'red glow only',
    });
    assert.equal(rGlow.projection.pityCount, 498);
    assert.equal(rGlow.projection.hits.length, 0);

    // 6c. MythicItemDirect on excluded pack must NOT reset pity or increment eligible count
    const rMythic = await backend.recordOpening({
      accountId: 'acct_shards',
      openingId: 'op_mythic_direct',
      sessionId: 's-sh',
      sequenceInSession: 2,
      openedAtUtc: '2026-12-30T14:00:10.000Z',
      signalKind: 'visualConfirmed',
      source: 'event',
      packKind: 'collectionEvent',
      actualOpened: 1,
      heirloomReward: 'mythicItemDirect',
      audioAnchorIds: ['a2'],
      slots: [],
      confidence: 0.95,
      status: 'confirmed',
      ruleVersion: PACK_RULE_VERSION,
      evidenceSummary: 'collection event mythic',
    });
    assert.equal(rMythic.projection.pityCount, 498);
    assert.equal(rMythic.projection.postBaselineExcludedOpened, 1);
    assert.equal(rMythic.projection.hits.length, 0);

    // 6d. Excluded pack claiming confirmedNormalPackShards -> rejected with InvalidInput
    await assert.rejects(
      () =>
        backend.recordOpening({
          accountId: 'acct_shards',
          openingId: 'op_bad_excluded_shards',
          sessionId: 's-sh',
          sequenceInSession: 3,
          openedAtUtc: '2026-12-30T14:00:20.000Z',
          signalKind: 'visualConfirmed',
          source: 'event',
          packKind: 'collectionEvent',
          actualOpened: 1,
          heirloomReward: 'confirmedNormalPackShards',
          audioAnchorIds: ['a3'],
          slots: threeSlots,
          confidence: 0.96,
          status: 'confirmed',
          ruleVersion: PACK_RULE_VERSION,
          evidenceSummary: 'invalid excluded shards',
        }),
      /InvalidInput/,
    );

    // 6e. Low-confidence shards -> downgraded to unknownAttribution + pendingReview, NO pity reset
    const rLowShards = await backend.recordOpening({
      accountId: 'acct_shards',
      openingId: 'op_low_conf_shards',
      sessionId: 's-sh',
      sequenceInSession: 4,
      openedAtUtc: '2026-12-30T14:00:30.000Z',
      signalKind: 'visualConfirmed',
      source: 'purchased',
      packKind: 'standardApex',
      actualOpened: 1,
      heirloomReward: 'confirmedNormalPackShards',
      audioAnchorIds: ['a4'],
      slots: threeSlots,
      confidence: 0.61,
      status: 'confirmed',
      ruleVersion: PACK_RULE_VERSION,
      evidenceSummary: 'low conf shards',
    });
    assert.equal(rLowShards.event.status, 'pendingReview');
    assert.equal(rLowShards.event.heirloomReward, 'unknownAttribution');
    assert.equal(rLowShards.projection.pityCount, 498);
    assert.equal(rLowShards.projection.hits.length, 0);

    // Reject the false low-conf shard row so it doesn't block the real shard hit
    await backend.correctOpening('acct_shards', 'op_low_conf_shards', {
      expectedRevision: 1,
      status: 'rejected',
    });

    // 6f. Confirmed normal pack with 3x50=150 shards -> resets pity to 0 & records hit at 499
    const rConfirmedShards = await backend.recordOpening({
      accountId: 'acct_shards',
      openingId: 'op_confirmed_shards_150',
      sessionId: 's-sh',
      sequenceInSession: 5,
      openedAtUtc: '2026-12-30T14:00:40.000Z',
      signalKind: 'visualConfirmed',
      source: 'purchased',
      packKind: 'standardApex',
      actualOpened: 1,
      heirloomReward: 'confirmedNormalPackShards',
      audioAnchorIds: ['a5'],
      slots: threeSlots,
      confidence: 0.97,
      status: 'confirmed',
      ruleVersion: PACK_RULE_VERSION,
      evidenceSummary: '3x50=150 heirloom shards',
    });
    assert.equal(rConfirmedShards.projection.pityCount, 0);
    assert.equal(rConfirmedShards.projection.pityRemaining, 500);
    assert.equal(rConfirmedShards.projection.hits.length, 1);
    assert.equal(rConfirmedShards.projection.hits[0].packNumberInCycle, 499);
    const persistedTotalShards = rConfirmedShards.event.slots.reduce((s, x) => s + x.quantity, 0);
    assert.equal(persistedTotalShards, 150);
  });
});

// ---------------------------------------------------------------------------
// 7. Time-Bucket Ordering & Same-Second Tie-Breaking
// ---------------------------------------------------------------------------
test('7. Time-bucket ordering: out-of-order timestamps + same-second sequence/monotonic_ms tie-breaking', async () => {
  await withTempDb(async ({ backend }) => {
    // Insert OUT OF ORDER:
    // 1) 15:00:02 seq=1 (normal)
    // 2) 15:00:01 seq=2 monotonic=200 (normal, same second as #3)
    // 3) 15:00:01 seq=1 monotonic=100 (confirmedNormalPackShards, same second as #2, must sort BEFORE #2)
    // 4) 15:00:00 seq=1 (normal, earliest timestamp)
    const mk = (openingId, openedAtUtc, sequenceInSession, monotonicMs, heirloomReward = 'none') => ({
      accountId: 'acct_order',
      openingId,
      sessionId: 'sess-order',
      sequenceInSession,
      openedAtUtc,
      monotonicMs,
      signalKind: 'visualConfirmed',
      source: 'level',
      packKind: 'standardApex',
      actualOpened: 1,
      heirloomReward,
      audioAnchorIds: [`aud-${openingId}`],
      slots: [],
      confidence: 0.96,
      status: 'confirmed',
      ruleVersion: PACK_RULE_VERSION,
      evidenceSummary: openingId,
    });

    await backend.recordOpening(mk('op_t2', '2026-12-30T15:00:02.000Z', 1, 300));
    await backend.recordOpening(mk('op_t1_b', '2026-12-30T15:00:01.000Z', 2, 200));
    await backend.recordOpening(
      mk('op_t1_a_shards', '2026-12-30T15:00:01.000Z', 1, 100, 'confirmedNormalPackShards'),
    );
    const finalRes = await backend.recordOpening(mk('op_t0', '2026-12-30T15:00:00.000Z', 1, 50));

    // Deterministic order: op_t0 (1) -> op_t1_a_shards (2, resets) -> op_t1_b (pity=1) -> op_t2 (pity=2)
    const snap = await backend.getAccountSnapshot('acct_order');
    assert.deepEqual(
      snap.openings.map((o) => o.openingId),
      ['op_t0', 'op_t1_a_shards', 'op_t1_b', 'op_t2'],
    );
    assert.equal(finalRes.projection.hits.length, 1);
    assert.equal(finalRes.projection.hits[0].packNumberInCycle, 2);
    assert.equal(finalRes.projection.pityCount, 2);
    assert.equal(finalRes.projection.cursorLastOpeningId, 'op_t2');
  });
});

// ---------------------------------------------------------------------------
// 8. Low-Confidence Non-Auto-Recording + Blocked Chain Across Restart
// ---------------------------------------------------------------------------
test('8. Low-confidence non-auto-recording: blocked_by_prior_pending persists across reopen and clears on review', async () => {
  await withTempDb(async ({ backend }) => {
    const low = await backend.recordOpening({
      accountId: 'acct_lowconf',
      openingId: 'op_low_1',
      sessionId: 'sess-lc',
      sequenceInSession: 1,
      openedAtUtc: '2026-12-30T16:00:00.000Z',
      signalKind: 'visualConfirmed',
      source: 'level',
      packKind: 'standardApex',
      actualOpened: 1,
      heirloomReward: 'none',
      audioAnchorIds: ['aud-lc1'],
      slots: [],
      confidence: 0.74, // strictly below 0.75 threshold
      status: 'confirmed',
      ruleVersion: PACK_RULE_VERSION,
      evidenceSummary: 'blurry frame 0.74',
    });
    assert.equal(low.event.status, 'pendingReview');
    assert.equal(low.event.effectiveCounted, 0);
    assert.equal(low.projection.pityCount, 0);
    assert.equal(low.projection.pendingReviewCount, 1);

    const later = await backend.recordOpening({
      accountId: 'acct_lowconf',
      openingId: 'op_confirmed_2',
      sessionId: 'sess-lc',
      sequenceInSession: 2,
      openedAtUtc: '2026-12-30T16:00:10.000Z',
      signalKind: 'visualConfirmed',
      source: 'level',
      packKind: 'standardApex',
      actualOpened: 1,
      heirloomReward: 'none',
      audioAnchorIds: ['aud-lc2'],
      slots: [],
      confidence: 0.96,
      status: 'confirmed',
      ruleVersion: PACK_RULE_VERSION,
      evidenceSummary: 'clear frame after pending',
    });
    assert.equal(later.event.blockedByPriorPending, true);
    assert.equal(later.projection.hasPendingBlockingSequence, true);
    assert.equal(later.projection.pityCount, 1);

    // Close & reopen temp SQLite file -> blocked_by_prior_pending & cursor must persist
    backend.reopen();
    const reopened = await backend.getAccountSnapshot('acct_lowconf');
    assert.equal(reopened.projection.hasPendingBlockingSequence, true);
    assert.equal(reopened.projection.cursorLastOpeningId, 'op_confirmed_2');
    assert.equal(reopened.openings[1].blockedByPriorPending, true);

    // Human confirms op_low_1 -> pending drops to 0, blocked flag clears, pity advances to 2
    const resolved = await backend.correctOpening('acct_lowconf', 'op_low_1', {
      expectedRevision: 1,
      confidence: 0.95,
      status: 'confirmed',
    });
    assert.equal(resolved.projection.pendingReviewCount, 0);
    assert.equal(resolved.projection.hasPendingBlockingSequence, false);
    assert.equal(resolved.projection.pityCount, 2);

    const finalSnap = await backend.getAccountSnapshot('acct_lowconf');
    assert.equal(finalSnap.openings[1].blockedByPriorPending, false);
  });
});
