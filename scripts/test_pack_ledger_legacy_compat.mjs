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
  normalizeOpenedAtUtc,
  readLegacyHeirloomState,
} = client;

function legacyFnv1aHex(input) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function legacyCanonicalHash(input) {
  return legacyFnv1aHex(
    JSON.stringify({
      sessionId: input.sessionId.trim(),
      sequenceInSession: input.sequenceInSession,
      openedAtUtc: input.openedAtUtc.trim(),
      monotonicMs: input.monotonicMs ?? null,
      signalKind: input.signalKind,
      source: input.source,
      packKind: input.packKind,
      actualOpened: input.actualOpened,
      heirloomReward: input.heirloomReward,
      linkedOpeningId: input.linkedOpeningId?.trim() || null,
      audioAnchorIds: input.audioAnchorIds,
      slots: input.slots,
      confidence: input.confidence,
      status: input.status,
      ruleVersion: input.ruleVersion.trim() || 'apex-pity-v1',
      evidenceSummary: input.evidenceSummary.trim(),
      confidenceBps: Math.round(input.confidence * 10000),
    }),
  );
}

function makeInput(overrides = {}) {
  return {
    accountId: 'ea-acct-legacy',
    openingId: 'op-legacy-z',
    sessionId: 'sess-legacy',
    sequenceInSession: 1,
    openedAtUtc: '2026-12-30T10:00:00Z',
    monotonicMs: 1000,
    signalKind: 'visualConfirmed',
    source: 'level',
    packKind: 'standardApex',
    actualOpened: 1,
    heirloomReward: 'none',
    linkedOpeningId: null,
    audioAnchorIds: ['aud-1'],
    slots: [
      {
        slotIndex: 0,
        itemName: 'Crafting Metals',
        quantity: 1,
        rarity: 'common',
        kind: 'craftingMetals',
        confidence: 0.96,
      },
    ],
    confidence: 0.95,
    minConfidenceThreshold: 0.75,
    status: 'confirmed',
    ruleVersion: 'apex-pity-v1',
    evidenceSummary: 'legacy-v10-row',
    ...overrides,
  };
}

function seedLegacyRows(backend, accountId, inputs) {
  const store = backend.getOrCreate(accountId);
  for (const inp of inputs) {
    const rawTs = inp.openedAtUtc.trim();
    const hash = legacyCanonicalHash(inp);
    store.events.push({
      id: backend.nextRowId++,
      accountId,
      openingId: inp.openingId.trim(),
      sessionId: inp.sessionId.trim(),
      sequenceInSession: inp.sequenceInSession,
      openedAtUtc: rawTs,
      monotonicMs: inp.monotonicMs ?? null,
      signalKind: inp.signalKind,
      source: inp.source,
      packKind: inp.packKind,
      actualOpened: inp.actualOpened,
      effectiveCounted: 1,
      heirloomReward: inp.heirloomReward,
      linkedOpeningId: inp.linkedOpeningId?.trim() || null,
      audioAnchorIds: [...inp.audioAnchorIds],
      slots: structuredClone(inp.slots),
      confidence: inp.confidence,
      status: inp.status,
      ruleVersion: inp.ruleVersion.trim() || 'apex-pity-v1',
      evidenceSummary: inp.evidenceSummary.trim(),
      payloadHash: hash,
      revision: 1,
      pityBefore: null,
      hitPackNumber: null,
      blockedByPriorPending: false,
    });
  }
  backend.replay(accountId, store);
}

test('P1: distinct sub-millisecond instants conflict and sort before sequence ties', async () => {
  const backend = new MemoryPackLedgerBackend();
  const first = makeInput({ openedAtUtc: '2026-12-30T10:00:00.1231Z', sequenceInSession: 2 });
  const later = { ...first, openedAtUtc: '2026-12-30T10:00:00.1239Z' };
  await backend.recordOpening(first);
  await assert.rejects(backend.recordOpening(later), /opening conflict/);
  const equivalent = await backend.recordOpening({ ...first, openedAtUtc: '2026-12-30T18:00:00.123100000+08:00' });
  assert.equal(equivalent.outcome, 'idempotentReplay');
  assert.equal(equivalent.event.openedAtUtc, first.openedAtUtc);
  await backend.recordOpening({ ...later, openingId: 'later', sequenceInSession: 1 });
  await backend.recordOpening({ ...first, openingId: 'earlier', openedAtUtc: '2026-12-30T10:00:00.123Z', sequenceInSession: 3 });
  const snap = await backend.getAccountSnapshot(first.accountId);
  assert.deepEqual(snap.openings.map(o => o.openingId), ['earlier', first.openingId, 'later']);
  assert.throws(() => normalizeOpenedAtUtc('2026-12-30T10:00:00.1234567891Z'), /invalid opened_at_utc/);
  assert.equal(normalizeOpenedAtUtc('2026-12-30T18:00:00.123456789+08:00'), '2026-12-30T10:00:00.123456789Z');
  assert.equal(normalizeOpenedAtUtc('2026-12-30T18:00:00.123000000+08:00'), '2026-12-30T10:00:00.123Z');
});

test('P1: legacy fractional replay compares the full instant', async () => {
  const backend = new MemoryPackLedgerBackend();
  const legacy = makeInput({ openedAtUtc: '2026-12-30T18:00:00.123100+08:00' });
  seedLegacyRows(backend, legacy.accountId, [legacy]);
  await assert.rejects(backend.recordOpening({ ...legacy, openedAtUtc: '2026-12-30T10:00:00.1239Z' }), /opening conflict/);
  const result = await backend.recordOpening({ ...legacy, openedAtUtc: '2026-12-30T10:00:00.1231Z' });
  assert.equal(result.event.payloadHash, legacyCanonicalHash(legacy));
  assert.equal(result.event.openedAtUtc, legacy.openedAtUtc);
  const raw = makeInput({ openingId: 'raw', openedAtUtc: '2026-12-30T10:00:00.1234567891Z' });
  seedLegacyRows(backend, raw.accountId, [raw]);
  assert.equal((await backend.recordOpening(raw)).outcome, 'idempotentReplay');
  await assert.rejects(backend.recordOpening({ ...raw, openingId: 'new' }), /invalid opened_at_utc/);
});

test('P1: corrections preserve raw timestamps unless explicitly patched', async () => {
  const backend = new MemoryPackLedgerBackend();
  const legacy = makeInput({ openedAtUtc: '2026-12-30T18:00:00.123100+08:00' });
  seedLegacyRows(backend, legacy.accountId, [legacy]);
  const store = backend.getOrCreate(legacy.accountId);
  store.events[0].openedAtUtc = ' ' + legacy.openedAtUtc + ' ';
  const corrected = await backend.correctOpening(legacy.accountId, legacy.openingId, {
    expectedRevision: 1, evidenceSummary: 'reviewed',
  });
  assert.equal(corrected.event.openedAtUtc, ' ' + legacy.openedAtUtc + ' ');
  const replay = await backend.recordOpening({ ...legacy, evidenceSummary: 'reviewed', openedAtUtc: '2026-12-30T10:00:00.1231Z' });
  assert.equal(replay.outcome, 'idempotentReplay');
  assert.equal(replay.event.payloadHash, corrected.event.payloadHash);
  const retimed = await backend.correctOpening(legacy.accountId, legacy.openingId, {
    expectedRevision: 2, openedAtUtc: '2026-12-30T10:00:00.1239Z',
  });
  assert.equal(retimed.event.openedAtUtc, '2026-12-30T10:00:00.1239Z');
});

test('P1: unsafe legacy counts and manual breakdowns are rejected atomically', async () => {
  const backend = new MemoryPackLedgerBackend();
  const account = 'ea-acct-limit';
  const before = await backend.getAccountSnapshot(account);
  const breakdown = { level: 0, battlePass: 0, event: 0, purchased: 0, unknown: 0 };
  const legacy = { count: 0, breakdown, hits: [], logs: [] };
  for (const count of [Number.MAX_SAFE_INTEGER + 1, NaN, 1.5]) {
    await assert.rejects(backend.importLegacyBaseline(account, { ...legacy, count }), /safe integer/);
  }
  const unsafe = Number.MAX_SAFE_INTEGER + 1;
  for (const data of [{ count: unsafe }, { breakdown: { level: unsafe } }, { hits: [{ date: 'old', packs: unsafe }] }]) {
    assert.equal(readLegacyHeirloomState(account, { getItem: () => JSON.stringify(data) }), null);
  }
  await assert.rejects(backend.importLegacyBaseline(account, { ...legacy, hits: [{ date: 'old', packs: unsafe }] }), /safe integer/);
  await assert.rejects(backend.setManualBaseline(account, 1, { ...breakdown, level: NaN }), /safe integer/);
  await assert.rejects(backend.setManualBaseline(account, 1, { ...breakdown, level: Number.MAX_SAFE_INTEGER, event: 1 }), /safe integer/);
  assert.deepEqual(await backend.getAccountSnapshot(account), before);
});

test('P1: replay overflow rolls back insert, correction and baseline import', async () => {
  const max = Number.MAX_SAFE_INTEGER;
  for (const [count, level, heirloomReward] of [[max, 0, 'none'], [0, max, 'none'], [max, 0, 'confirmedNormalPackShards']]) {
    const backend = new MemoryPackLedgerBackend();
    const input = makeInput({ heirloomReward });
    const legacy = { count, breakdown: { level, battlePass: 0, event: 0, purchased: 0, unknown: 0 }, hits: [], logs: [] };
    await backend.importLegacyBaseline(input.accountId, legacy);
    const before = await backend.getAccountSnapshot(input.accountId);
    await assert.rejects(backend.recordOpening(input), /safe integer/);
    assert.deepEqual(await backend.getAccountSnapshot(input.accountId), before);
    const pending = await backend.recordOpening({ ...input, status: 'pendingReview' });
    assert.equal(pending.event.id, 1);
    const pendingSnapshot = await backend.getAccountSnapshot(input.accountId);
    await assert.rejects(backend.correctOpening(input.accountId, input.openingId, {
      expectedRevision: 1, status: 'confirmed',
    }), /safe integer/);
    assert.deepEqual(await backend.getAccountSnapshot(input.accountId), pendingSnapshot);
    const other = new MemoryPackLedgerBackend();
    await other.recordOpening(input);
    const recorded = await other.getAccountSnapshot(input.accountId);
    await assert.rejects(other.importLegacyBaseline(input.accountId, legacy), /safe integer/);
    assert.deepEqual(await other.getAccountSnapshot(input.accountId), recorded);
  }
});

test('L1: 10th-candidate legacy rows support raw replay, equivalent TZ/fractional replay without mutating row/hash/count', async () => {
  const backend = new MemoryPackLedgerBackend();
  const acct = 'ea-acct-legacy';
  const legacyZ = makeInput({
    accountId: acct,
    openingId: 'op-legacy-z',
    openedAtUtc: '2026-12-30T10:00:00Z',
    sequenceInSession: 1,
    source: 'level',
  });
  const legacyTz = makeInput({
    accountId: acct,
    openingId: 'op-legacy-tz',
    openedAtUtc: '2026-12-30T18:05:00+08:00',
    sequenceInSession: 2,
    source: 'purchased',
  });
  const legacyNonRfc = makeInput({
    accountId: acct,
    openingId: 'op-legacy-non-rfc',
    openedAtUtc: '2026-12-30 09:50:00',
    sequenceInSession: 0,
    source: 'battlePass',
  });

  seedLegacyRows(backend, acct, [legacyZ, legacyTz, legacyNonRfc]);
  const beforeSnap = await backend.getAccountSnapshot(acct);
  assert.equal(beforeSnap.openings.length, 3);
  assert.equal(beforeSnap.projection.pityCount, 3);
  const beforeVersion = beforeSnap.projection.projectionVersion;
  const origZHash = beforeSnap.openings.find((o) => o.openingId === 'op-legacy-z').payloadHash;
  const origTzHash = beforeSnap.openings.find((o) => o.openingId === 'op-legacy-tz').payloadHash;
  const origNonRfcHash = beforeSnap.openings.find((o) => o.openingId === 'op-legacy-non-rfc').payloadHash;

  // 1. Raw-text replay of legacy Z row (plus whitespace linkedOpeningId)
  const rawReplay = await backend.recordOpening({
    ...legacyZ,
    linkedOpeningId: '   ',
  });
  assert.equal(rawReplay.outcome, 'idempotentReplay');
  assert.equal(rawReplay.event.openedAtUtc, '2026-12-30T10:00:00Z');
  assert.equal(rawReplay.event.payloadHash, origZHash);
  assert.equal(rawReplay.projection.pityCount, 3);
  assert.equal(rawReplay.projection.projectionVersion, beforeVersion);

  // 2. Equivalent timezone & fractional-second replay
  const equivTz = await backend.recordOpening({
    ...legacyZ,
    openedAtUtc: '2026-12-30T18:00:00+08:00',
  });
  assert.equal(equivTz.outcome, 'idempotentReplay');
  assert.equal(equivTz.event.openedAtUtc, '2026-12-30T10:00:00Z');
  assert.equal(equivTz.event.payloadHash, origZHash);
  assert.equal(equivTz.projection.projectionVersion, beforeVersion);

  const equivFrac = await backend.recordOpening({
    ...legacyTz,
    openedAtUtc: '2026-12-30T10:05:00.000Z',
  });
  assert.equal(equivFrac.outcome, 'idempotentReplay');
  assert.equal(equivFrac.event.openedAtUtc, '2026-12-30T18:05:00+08:00');
  assert.equal(equivFrac.event.payloadHash, origTzHash);
  assert.equal(equivFrac.projection.projectionVersion, beforeVersion);

  // 3. True different-payload conflict MUST throw opening conflict and not mutate row
  await assert.rejects(
    () =>
      backend.recordOpening({
        ...legacyZ,
        openedAtUtc: '2026-12-30T18:00:00+08:00',
        source: 'event',
      }),
    /opening conflict/,
  );
  await assert.rejects(
    () =>
      backend.recordOpening({
        ...legacyTz,
        openedAtUtc: '2026-12-30T10:05:01Z',
      }),
    /opening conflict/,
  );

  // 4. Field validation MUST NOT be bypassed by replay/hash lookup
  await assert.rejects(
    () =>
      backend.recordOpening({
        ...legacyZ,
        actualOpened: MAX_ACTUAL_OPENED_PER_EVENT + 1,
      }),
    /actual_opened must be an integer/,
  );
  await assert.rejects(
    () =>
      backend.recordOpening({
        ...legacyZ,
        signalKind: 'audioOnly',
      }),
    /audio-only signal cannot count/,
  );

  // 5. Legacy non-strict-RFC3339 row: raw replay allowed without mutation; conflict throws; new non-RFC rejected
  const nonRfcReplay = await backend.recordOpening(legacyNonRfc);
  assert.equal(nonRfcReplay.outcome, 'idempotentReplay');
  assert.equal(nonRfcReplay.event.openedAtUtc, '2026-12-30 09:50:00');
  assert.equal(nonRfcReplay.event.payloadHash, origNonRfcHash);
  assert.equal(nonRfcReplay.projection.projectionVersion, beforeVersion);

  await assert.rejects(
    () =>
      backend.recordOpening({
        ...legacyNonRfc,
        source: 'purchased',
      }),
    /opening conflict/,
  );
  await assert.rejects(
    () =>
      backend.recordOpening(
        makeInput({
          accountId: acct,
          openingId: 'op-new-non-rfc',
          openedAtUtc: '2026-12-30 09:55:00',
        }),
      ),
    /invalid opened_at_utc/,
  );
  await assert.rejects(
    () =>
      backend.recordOpening({
        ...legacyZ,
        openedAtUtc: '2026-12-30 10:00:00',
      }),
    /invalid opened_at_utc/,
  );

  const afterReplaySnap = await backend.getAccountSnapshot(acct);
  assert.equal(afterReplaySnap.openings.length, 3);
  assert.equal(afterReplaySnap.projection.pityCount, 3);
  assert.equal(afterReplaySnap.projection.projectionVersion, beforeVersion);

  // 6. Cross-TZ & same-instant ordering with mixed legacy + normalized rows
  const inserted = await backend.recordOpening(
    makeInput({
      accountId: acct,
      openingId: 'op-new-shards-seq1',
      openedAtUtc: '2026-12-30T10:05:00.000Z',
      sequenceInSession: 1,
      source: 'purchased',
      heirloomReward: 'confirmedNormalPackShards',
    }),
  );
  assert.equal(inserted.outcome, 'inserted');
  assert.equal(inserted.event.openedAtUtc, normalizeOpenedAtUtc('2026-12-30T10:05:00Z'));

  const orderedSnap = await backend.getAccountSnapshot(acct);
  assert.deepEqual(
    orderedSnap.openings.map((o) => o.openingId),
    ['op-legacy-non-rfc', 'op-legacy-z', 'op-new-shards-seq1', 'op-legacy-tz'],
  );
  assert.equal(orderedSnap.projection.hits.length, 1);
  assert.equal(orderedSnap.projection.hits[0].packNumberInCycle, 3);
  assert.equal(orderedSnap.projection.pityCount, 1);

  // 7. Explicit correction works on both legacy RFC3339 and legacy non-RFC3339 rows
  const corrZ = await backend.correctOpening(acct, 'op-legacy-z', {
    expectedRevision: 1,
    status: 'rejected',
    evidenceSummary: 'explicit reject legacy row',
  });
  assert.equal(corrZ.event.revision, 2);
  assert.equal(corrZ.event.status, 'rejected');
  assert.equal(corrZ.event.openedAtUtc, legacyZ.openedAtUtc);
  assert.equal(corrZ.projection.hits[0].packNumberInCycle, 2);
  assert.equal(corrZ.projection.pityCount, 1);

  const corrNonRfc = await backend.correctOpening(acct, 'op-legacy-non-rfc', {
    expectedRevision: 1,
    source: 'purchased',
    evidenceSummary: 'explicit correct legacy non-rfc',
  });
  assert.equal(corrNonRfc.event.revision, 2);
  assert.equal(corrNonRfc.event.openedAtUtc, '2026-12-30 09:50:00');
  assert.equal(corrNonRfc.event.source, 'purchased');
});
