import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const clientModuleSpec = process.env.PACK_LEDGER_CLIENT_MODULE
  ? pathToFileURL(path.resolve(process.env.PACK_LEDGER_CLIENT_MODULE)).href
  : pathToFileURL(path.resolve(__dirname, '../src/lib/packLedgerClient.ts')).href;

const client = await import(clientModuleSpec);
const {
  MAX_ACTUAL_OPENED_PER_EVENT,
  MemoryPackLedgerBackend,
  PackLedgerAccountController,
  buildOcrPackCandidate,
  normalizeOpenedAtUtc,
  submitSummaryPackCandidate,
} = client;

function makeOpening(overrides = {}) {
  return {
    accountId: 'ea-acct-qa',
    openingId: 'op-1',
    sessionId: 'sess-qa',
    sequenceInSession: 1,
    openedAtUtc: '2026-12-30T10:00:00Z',
    monotonicMs: 1000,
    signalKind: 'manual',
    source: 'level',
    packKind: 'standardApex',
    actualOpened: 1,
    heirloomReward: 'none',
    linkedOpeningId: null,
    audioAnchorIds: [],
    slots: [],
    confidence: 1,
    minConfidenceThreshold: 0.8,
    status: 'confirmed',
    ruleVersion: 'v1',
    evidenceSummary: 'manual-qa',
    ...overrides,
  };
}

// ============================================================================
// 1. 去重与幂等 (Deduplication & Idempotency)
// ============================================================================

test('D1: equivalent RFC3339 timestamps (Z / .000Z / +08:00) deduplicate as idempotentReplay', async () => {
  const backend = new MemoryPackLedgerBackend();
  const first = await backend.recordOpening(
    makeOpening({
      openingId: 'op-dedup-tz',
      openedAtUtc: '2026-12-30T10:00:00Z',
    }),
  );
  assert.equal(first.outcome, 'inserted');
  assert.equal(first.event.openedAtUtc, '2026-12-30T10:00:00.000Z');
  assert.equal(first.projection.pityCount, 1);

  const replayMillis = await backend.recordOpening(
    makeOpening({
      openingId: 'op-dedup-tz',
      openedAtUtc: '2026-12-30T10:00:00.000Z',
    }),
  );
  assert.equal(replayMillis.outcome, 'idempotentReplay');
  assert.equal(replayMillis.projection.pityCount, 1);
  assert.equal(replayMillis.projection.projectionVersion, first.projection.projectionVersion);

  const replayOffset = await backend.recordOpening(
    makeOpening({
      openingId: 'op-dedup-tz',
      openedAtUtc: '2026-12-30T18:00:00+08:00',
    }),
  );
  assert.equal(replayOffset.outcome, 'idempotentReplay');
  assert.equal(replayOffset.projection.pityCount, 1);
  assert.equal(replayOffset.projection.projectionVersion, first.projection.projectionVersion);

  await assert.rejects(
    () =>
      backend.recordOpening(
        makeOpening({
          openingId: 'op-dedup-tz',
          openedAtUtc: '2026-12-30T10:00:01Z',
        }),
      ),
    /opening conflict/,
  );
});

test('D2: whitespace-only linkedOpeningId normalizes identically to null for idempotency', async () => {
  const backend = new MemoryPackLedgerBackend();
  const first = await backend.recordOpening(
    makeOpening({
      openingId: 'op-linked-ws',
      linkedOpeningId: null,
    }),
  );
  assert.equal(first.outcome, 'inserted');
  assert.equal(first.event.linkedOpeningId, null);

  const replay = await backend.recordOpening(
    makeOpening({
      openingId: 'op-linked-ws',
      linkedOpeningId: '   ',
    }),
  );
  assert.equal(replay.outcome, 'idempotentReplay');
  assert.equal(replay.event.linkedOpeningId, null);
});

test('D3: rejects non-integer actualOpened, overflow actualOpened, and non-integer sequenceInSession', async () => {
  const backend = new MemoryPackLedgerBackend();
  for (const badActual of [-1, 1.5, NaN, Infinity, MAX_ACTUAL_OPENED_PER_EVENT + 1]) {
    await assert.rejects(
      () =>
        backend.recordOpening(
          makeOpening({
            openingId: `op-bad-actual-${String(badActual)}`,
            actualOpened: badActual,
          }),
        ),
      /actual_opened must be an integer/,
    );
  }

  await assert.rejects(
    () =>
      backend.recordOpening(
        makeOpening({
          openingId: 'op-bad-seq',
          sequenceInSession: 2.5,
        }),
      ),
    /sequence_in_session must be an integer/,
  );

  const snap = await backend.getAccountSnapshot('ea-acct-qa');
  assert.equal(snap.openings.length, 0);
  assert.equal(snap.projection.pityCount, 0);
});

test('D4: summary OCR dedup trims screenshot path and separates screens after intervening opening', async () => {
  const backend = new MemoryPackLedgerBackend();
  const first = await submitSummaryPackCandidate(backend, 'ea-acct-qa', {
    lines: ['APEX PACK', 'Item Alpha', 'Item Beta', 'Item Gamma'],
    path: '  C:\\shots\\pack01.png  ',
    time: 1735552800000,
  });
  assert.equal(first.accepted, true);
  assert.equal(first.outcome, 'inserted');

  // Same screenshot path with trimmed whitespace and slightly different OCR text must still dedup.
  const second = await submitSummaryPackCandidate(backend, 'ea-acct-qa', {
    lines: ['APEX PACK', 'Item Alpha', 'Item Beta', 'Item Gamma OCR Drift'],
    path: 'C:\\shots\\pack01.png',
    time: 1735552802000,
  });
  assert.equal(second.accepted, true);
  assert.equal(second.outcome, 'idempotentReplay');
  assert.equal(second.openingId, first.openingId);

  // Intervening distinct screen creates a new opening.
  const middle = await submitSummaryPackCandidate(backend, 'ea-acct-qa', {
    lines: ['APEX PACK', 'Other One', 'Other Two', 'Other Three'],
    path: 'C:\\shots\\pack02.png',
    time: 1735552810000,
  });
  assert.equal(middle.accepted, true);
  assert.equal(middle.outcome, 'inserted');
  assert.notEqual(middle.openingId, first.openingId);

  // Subsequent identical items with a NEW screenshot path after an intervening opening is distinct.
  const third = await submitSummaryPackCandidate(backend, 'ea-acct-qa', {
    lines: ['APEX PACK', 'Item Alpha', 'Item Beta', 'Item Gamma'],
    path: 'C:\\shots\\pack03.png',
    time: 1735552820000,
  });
  assert.equal(third.accepted, true);
  assert.equal(third.outcome, 'inserted');
  assert.notEqual(third.openingId, first.openingId);
});

// ============================================================================
// 2. 断线恢复 (Disconnect & Failure Recovery)
// ============================================================================

test('R1: stale refresh() response does not overwrite newer snapshot or newer captureStatus', async () => {
  const inner = new MemoryPackLedgerBackend();
  let resolveSlowSnap;
  let interceptNextSnap = false;
  let statusPhase = 'unavailable';

  const wrapped = {
    mode: 'memory-preview',
    getAccountSnapshot: async (accountId) => {
      if (interceptNextSnap) {
        interceptNextSnap = false;
        const staleSnap = await inner.getAccountSnapshot(accountId);
        return new Promise((resolve) => {
          resolveSlowSnap = () => resolve(staleSnap);
        });
      }
      return inner.getAccountSnapshot(accountId);
    },
    importLegacyBaseline: (a, l) => inner.importLegacyBaseline(a, l),
    setManualBaseline: (a, c, b) => inner.setManualBaseline(a, c, b),
    recordOpening: (i) => inner.recordOpening(i),
    correctOpening: (a, o, p) => inner.correctOpening(a, o, p),
    getCaptureStatus: async (accountId) => {
      const s = await inner.getCaptureStatus(accountId);
      return { ...s, phase: statusPhase };
    },
    startCapture: (a, s, cb) => inner.startCapture(a, s, cb),
    stopCapture: (a) => inner.stopCapture(a),
    onAccountSwitched: (a) => inner.onAccountSwitched(a),
    notifySoundboardPlayback: () => inner.notifySoundboardPlayback(),
  };

  const controller = new PackLedgerAccountController(wrapped);
  await controller.switchAccount('ea-acct-qa');
  const v1 = controller.getState().snapshot.projection.projectionVersion;

  // Start a slow refresh that captures v1 and phase='stale-phase'.
  interceptNextSnap = true;
  statusPhase = 'stale-phase';
  const slowRefreshPromise = controller.refresh();

  // Meanwhile, a newer opening commits (v2) and capture status moves to 'running-phase'.
  statusPhase = 'running-phase';
  await controller.recordOpening(makeOpening({ openingId: 'op-newer' }));
  await controller.refresh();
  assert.equal(controller.getState().snapshot.projection.pityCount, 1);
  assert.ok(controller.getState().snapshot.projection.projectionVersion > v1);
  assert.equal(controller.getState().captureStatus.phase, 'running-phase');

  // Now the slow stale refresh finishes; it MUST NOT regress snapshot or captureStatus.
  resolveSlowSnap();
  await slowRefreshPromise;
  assert.equal(controller.getState().snapshot.projection.pityCount, 1);
  assert.equal(controller.getState().captureStatus.phase, 'running-phase');
});

test('R2: post-commit snapshot disconnect keeps openings sorted chronologically and recovers on reconnect', async () => {
  const inner = new MemoryPackLedgerBackend();
  let failSnapshotReads = false;

  const wrapped = {
    mode: 'memory-preview',
    getAccountSnapshot: async (accountId) => {
      if (failSnapshotReads) throw new Error('ipc_disconnected');
      return inner.getAccountSnapshot(accountId);
    },
    importLegacyBaseline: (a, l) => inner.importLegacyBaseline(a, l),
    setManualBaseline: (a, c, b) => inner.setManualBaseline(a, c, b),
    recordOpening: (i) => inner.recordOpening(i),
    correctOpening: (a, o, p) => inner.correctOpening(a, o, p),
    getCaptureStatus: (a) => inner.getCaptureStatus(a),
    startCapture: (a, s, cb) => inner.startCapture(a, s, cb),
    stopCapture: (a) => inner.stopCapture(a),
    onAccountSwitched: (a) => inner.onAccountSwitched(a),
    notifySoundboardPlayback: () => inner.notifySoundboardPlayback(),
  };

  const controller = new PackLedgerAccountController(wrapped);
  await controller.switchAccount('ea-acct-qa');

  // Record a later opening first while connected.
  await controller.recordOpening(
    makeOpening({
      openingId: 'op-later',
      openedAtUtc: '2026-12-30T10:10:00Z',
    }),
  );

  // Now simulate post-commit snapshot read disconnect when inserting an earlier timestamp opening.
  failSnapshotReads = true;
  const res = await controller.recordOpening(
    makeOpening({
      openingId: 'op-earlier',
      openedAtUtc: '2026-12-30T10:05:00Z',
    }),
  );
  assert.ok(res);
  assert.equal(res.outcome, 'inserted');
  const st = controller.getState();
  assert.equal(st.snapshot.projection.pityCount, 2);
  assert.deepEqual(
    st.snapshot.openings.map((o) => o.openingId),
    ['op-earlier', 'op-later'],
  );
  assert.match(st.error, /刷新视图同步失败/);

  // Reconnect and refresh: error clears and state remains consistent.
  failSnapshotReads = false;
  await controller.refresh();
  assert.equal(controller.getState().error, null);
  assert.equal(controller.getState().snapshot.projection.pityCount, 2);
  assert.deepEqual(
    controller.getState().snapshot.openings.map((o) => o.openingId),
    ['op-earlier', 'op-later'],
  );
});

test('R3: same-account re-switch preserves snapshot on transient disconnect, cross-account switch clears snapshot', async () => {
  const inner = new MemoryPackLedgerBackend();
  let failSnapshotReads = false;

  const wrapped = {
    mode: 'memory-preview',
    getAccountSnapshot: async (accountId) => {
      if (failSnapshotReads) throw new Error('backend_unreachable');
      return inner.getAccountSnapshot(accountId);
    },
    importLegacyBaseline: (a, l) => inner.importLegacyBaseline(a, l),
    setManualBaseline: (a, c, b) => inner.setManualBaseline(a, c, b),
    recordOpening: (i) => inner.recordOpening(i),
    correctOpening: (a, o, p) => inner.correctOpening(a, o, p),
    getCaptureStatus: (a) => inner.getCaptureStatus(a),
    startCapture: (a, s, cb) => inner.startCapture(a, s, cb),
    stopCapture: (a) => inner.stopCapture(a),
    onAccountSwitched: (a) => inner.onAccountSwitched(a),
    notifySoundboardPlayback: () => inner.notifySoundboardPlayback(),
  };

  const controller = new PackLedgerAccountController(wrapped);
  await controller.switchAccount('ea-acct-A');
  await controller.recordOpening(makeOpening({ accountId: 'ea-acct-A', openingId: 'op-a1' }));
  assert.equal(controller.getState().snapshot.projection.pityCount, 1);

  // Transient disconnect on same-account switch MUST keep last known good snapshot.
  failSnapshotReads = true;
  await controller.switchAccount('ea-acct-A');
  assert.equal(controller.getState().accountId, 'ea-acct-A');
  assert.equal(controller.getState().snapshot.projection.pityCount, 1);
  assert.match(controller.getState().error, /读取账号账本失败/);

  // Cross-account switch while disconnected MUST clear old account snapshot (no cross-account leak).
  await controller.switchAccount('ea-acct-B');
  assert.equal(controller.getState().accountId, 'ea-acct-B');
  assert.equal(controller.getState().snapshot, null);
  assert.match(controller.getState().error, /读取账号账本失败/);
});

test('R4: startCapture channel callback preserves ev.error even when refresh() succeeds', async () => {
  const inner = new MemoryPackLedgerBackend();
  let capturedCallback = null;

  const wrapped = {
    mode: 'memory-preview',
    getAccountSnapshot: (a) => inner.getAccountSnapshot(a),
    importLegacyBaseline: (a, l) => inner.importLegacyBaseline(a, l),
    setManualBaseline: (a, c, b) => inner.setManualBaseline(a, c, b),
    recordOpening: (i) => inner.recordOpening(i),
    correctOpening: (a, o, p) => inner.correctOpening(a, o, p),
    getCaptureStatus: (a) => inner.getCaptureStatus(a),
    startCapture: async (accountId, _sessionId, onEvent) => {
      capturedCallback = onEvent;
      return inner.getCaptureStatus(accountId);
    },
    stopCapture: (a) => inner.stopCapture(a),
    onAccountSwitched: (a) => inner.onAccountSwitched(a),
    notifySoundboardPlayback: () => inner.notifySoundboardPlayback(),
  };

  const controller = new PackLedgerAccountController(wrapped);
  await controller.switchAccount('ea-acct-qa');
  await controller.startCapture('sess-1');
  assert.equal(typeof capturedCallback, 'function');

  capturedCallback({
    accountId: 'ea-acct-qa',
    projectionVersion: 2,
    committedOpeningIds: [],
    pendingReviewCount: 0,
    pityCount: 0,
    phase: 'paused',
    error: 'capture_worker_reconnecting',
  });

  // Allow microtasks from refresh().then(...) to settle.
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(controller.getState().error, 'capture_worker_reconnecting');
});

// ============================================================================
// 3. 重启与事务一致性 (Restart & Transaction Consistency)
// ============================================================================

test('X1/X2: failed correction rolls back cleanly and preserves revision & projection', async () => {
  const backend = new MemoryPackLedgerBackend();
  const rec = await backend.recordOpening(
    makeOpening({
      openingId: 'op-tx-1',
      openedAtUtc: '2026-12-30T10:00:00Z',
    }),
  );
  assert.equal(rec.event.revision, 1);

  // Stale revision rejected
  await assert.rejects(
    () => backend.correctOpening('ea-acct-qa', 'op-tx-1', { expectedRevision: 99, actualOpened: 2 }),
    /revision conflict/,
  );

  // Invalid timestamp in correction rejected
  await assert.rejects(
    () =>
      backend.correctOpening('ea-acct-qa', 'op-tx-1', {
        expectedRevision: 1,
        openedAtUtc: '2026-02-30T10:00:00Z',
      }),
    /invalid opened_at_utc/,
  );

  // Overflow actualOpened in correction rejected
  await assert.rejects(
    () =>
      backend.correctOpening('ea-acct-qa', 'op-tx-1', {
        expectedRevision: 1,
        actualOpened: MAX_ACTUAL_OPENED_PER_EVENT + 1,
      }),
    /actual_opened must be an integer/,
  );

  const snap = await backend.getAccountSnapshot('ea-acct-qa');
  assert.equal(snap.openings.length, 1);
  assert.equal(snap.openings[0].revision, 1);
  assert.equal(snap.openings[0].openedAtUtc, '2026-12-30T10:00:00.000Z');
  assert.equal(snap.projection.pityCount, 1);
});

test('X3: simulated app restart never double-migrates legacy localStorage baseline', async () => {
  const backend = new MemoryPackLedgerBackend();
  const legacyRaw = JSON.stringify({
    count: 42,
    breakdown: { level: 20, battlePass: 10, event: 2, purchased: 10, unknown: 0 },
    hits: [],
    logs: [{ id: 'l1', timestamp: '2026-12-01T00:00:00Z', source: 'level', rarity: 'rare', items: [], auto: false }],
  });
  let setItemCalls = 0;
  const readOnlyStorage = {
    getItem: (key) => (key === 'apex-studio-heirloom-v1:ea-acct-restart' ? legacyRaw : null),
    setItem: () => {
      setItemCalls += 1;
    },
  };

  // First boot
  const ctrl1 = new PackLedgerAccountController(backend, readOnlyStorage);
  await ctrl1.switchAccount('ea-acct-restart');
  assert.equal(ctrl1.getState().snapshot.projection.pityCount, 42);
  await ctrl1.recordOpening(makeOpening({ accountId: 'ea-acct-restart', openingId: 'op-post-1' }));
  assert.equal(ctrl1.getState().snapshot.projection.pityCount, 43);

  // Simulated restart: fresh controller attached to persisted backend & same legacy storage
  const ctrl2 = new PackLedgerAccountController(backend, readOnlyStorage);
  await ctrl2.switchAccount('ea-acct-restart');
  assert.equal(ctrl2.getState().snapshot.projection.pityCount, 43);
  assert.equal(ctrl2.getState().migrationNotice, null);
  assert.equal(setItemCalls, 0);
});

// ============================================================================
// 4. 时间戳异常 (Timestamp Anomalies)
// ============================================================================

test('T1: normalizeOpenedAtUtc rejects malformed, missing-tz, and invalid-calendar timestamps', () => {
  const badSamples = [
    '',
    '   ',
    'not-a-timestamp',
    '2026-12-30T10:00:00',
    '2026-12-30 10:00:00Z',
    '2026-02-30T10:00:00Z',
    '2026-04-31T00:00:00Z',
    '2026-13-01T00:00:00Z',
    '2026-12-30T24:00:00Z',
    '2026-12-30T10:00:60Z',
    '2026-12-30T10:00:00+25:00',
    '2026-12-30T10:00:00+08:60',
  ];
  for (const sample of badSamples) {
    assert.throws(() => normalizeOpenedAtUtc(sample), /opened_at_utc/);
  }
  assert.equal(normalizeOpenedAtUtc('2026-12-30T18:00:00+08:00'), '2026-12-30T10:00:00.000Z');
  assert.equal(normalizeOpenedAtUtc('2026-12-30t10:00:00.5z'), '2026-12-30T10:00:00.500Z');
  assert.equal(normalizeOpenedAtUtc('2026-12-30T10:00:00.123456Z'), '2026-12-30T10:00:00.123456Z');
});

test('T2: timezone offset ordering inversion is fixed (earlier +08:00 shard hit resets before later Z pack)', async () => {
  const backend = new MemoryPackLedgerBackend();
  // Later event inserted first (10:05:00Z)
  await backend.recordOpening(
    makeOpening({
      openingId: 'op-after-hit',
      openedAtUtc: '2026-12-30T10:05:00Z',
      heirloomReward: 'none',
    }),
  );
  // Earlier shard hit written in +08:00 (18:00:00+08:00 == 10:00:00.000Z)
  await backend.recordOpening(
    makeOpening({
      openingId: 'op-shard-hit-tz',
      openedAtUtc: '2026-12-30T18:00:00+08:00',
      heirloomReward: 'confirmedNormalPackShards',
    }),
  );

  const snap = await backend.getAccountSnapshot('ea-acct-qa');
  assert.deepEqual(
    snap.openings.map((o) => o.openingId),
    ['op-shard-hit-tz', 'op-after-hit'],
  );
  // Shard hit happened at 10:00Z (resets pity to 0), then normal pack at 10:05Z brings pity to 1.
  assert.equal(snap.projection.pityCount, 1);
  assert.equal(snap.projection.hits.length, 1);
  assert.equal(snap.projection.hits[0].openingId, 'op-shard-hit-tz');
});

test('T3: fractional second ASCII ordering inversion is fixed (.000Z sorts before .500Z)', async () => {
  const backend = new MemoryPackLedgerBackend();
  // 10:00:00.500Z is 500ms LATER than 10:00:00Z; under raw ASCII '.' (0x2E) < 'Z' (0x5A) it used to sort first!
  await backend.recordOpening(
    makeOpening({
      openingId: 'op-later-hit',
      openedAtUtc: '2026-12-30T10:00:00.500Z',
      heirloomReward: 'confirmedNormalPackShards',
    }),
  );
  await backend.recordOpening(
    makeOpening({
      openingId: 'op-earlier-normal',
      openedAtUtc: '2026-12-30T10:00:00Z',
      heirloomReward: 'none',
    }),
  );

  const snap = await backend.getAccountSnapshot('ea-acct-qa');
  assert.deepEqual(
    snap.openings.map((o) => o.openingId),
    ['op-earlier-normal', 'op-later-hit'],
  );
  assert.equal(snap.projection.pityCount, 0);
  assert.equal(snap.projection.hits.length, 1);
  assert.equal(snap.projection.hits[0].packNumberInCycle, 2);
});

test('T4: buildOcrPackCandidate handles out-of-range finite detail.time without throwing RangeError', () => {
  for (const badTime of [1e20, -1e20, -1, NaN, Infinity]) {
    const candidate = buildOcrPackCandidate('ea-acct-qa', {
      lines: ['APEX PACK', 'Item A', 'Item B', 'Item C'],
      time: badTime,
    });
    assert.ok(candidate);
    assert.equal(normalizeOpenedAtUtc(candidate.openedAtUtc), candidate.openedAtUtc);
  }
});
