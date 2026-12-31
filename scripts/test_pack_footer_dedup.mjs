import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PackCaptureStateMachine,
  PackRuntimeController,
  PackSegmentBatchProcessor,
  classifyFrameScreen,
  computeFrameVisualSignature,
  inferPackKindFromFrame,
  mapOcrBoxesToCapturedFrame,
} from '../src/lib/packCapturePipeline.ts';
import {
  MemoryPackLedgerBackend,
  PackLedgerAccountController,
  submitSummaryPackCandidate,
} from '../src/lib/packLedgerClient.ts';

class TestPackRuntimeController extends PackRuntimeController {
  isTemplateApproved() {
    return true;
  }
}

const TEST_TARGET_A = {
  processName: 'r5apex_dx12.exe',
  pid: 4242,
  hwnd: 0x1a2b3c,
  accountId: 'steam-acct-a',
  windowsBuild: 22631,
};

const TEST_TEMPLATE = {
  label: 'footer-dedup-fixture-template',
  frames: 4,
  bands: 16,
  data: Array.from({ length: 64 }, (_, i) => ((i % 7) - 3) / 4),
};

function makeOcrBoxes({
  header = 'APEX PACK',
  slots = ['Crafting Metals', 'Crafting Metals', 'R-99 Midnight'],
  footer = null,
} = {}) {
  const boxes = [];
  if (header) {
    boxes.push({
      text: header,
      confidence: 0.97,
      cx: 0.5,
      cy: 0.08,
      rect: { x: 0.35, y: 0.05, w: 0.3, h: 0.06 },
    });
  }
  const slotXs = [0.2, 0.5, 0.8];
  slots.forEach((text, idx) => {
    if (!text) return;
    boxes.push({
      text,
      confidence: 0.96,
      cx: slotXs[idx],
      cy: 0.5,
      rect: { x: slotXs[idx] - 0.06, y: 0.46, w: 0.12, h: 0.08 },
    });
  });
  if (footer) {
    boxes.push({
      text: footer,
      confidence: 0.95,
      cx: 0.5,
      cy: 0.9,
      rect: { x: 0.35, y: 0.87, w: 0.3, h: 0.06 },
    });
  }
  return boxes;
}

function makeMappedFrame({
  frameIndex,
  monotonicMs,
  target = TEST_TARGET_A,
  header = 'APEX PACK',
  slots = ['Crafting Metals', 'Crafting Metals', 'R-99 Midnight'],
  footer = null,
  sourceHint = 'level',
}) {
  const ocrBoxes = makeOcrBoxes({ header, slots, footer });
  return mapOcrBoxesToCapturedFrame({
    frameIndex,
    monotonicMs,
    utcIso: `2026-12-31T00:00:${String(Math.floor(monotonicMs / 1000) % 60).padStart(2, '0')}.${String(monotonicMs % 1000).padStart(3, '0')}Z`,
    pid: target.pid,
    hwnd: target.hwnd,
    foregroundHwnd: target.hwnd,
    frameWidth: 1920,
    frameHeight: 1080,
    byteSize: 4096,
    visualSignature: computeFrameVisualSignature(ocrBoxes, 1920, 1080),
    ocrBoxes,
    sourceHint,
  });
}

// ============================================================================
// Stage 1–2 (Native OCR Pipeline): Pack opening + footer PREVIEW/预览/STORE + second peak
// ============================================================================

test('Stage 1–2: footer PREVIEW/预览/STORE on 3-slot APEX PACK must stay packResult and count strictly once', async () => {
  // 1) Direct frame classification parity with Rust: footer words must not override 3-slot APEX PACK.
  for (const footerWord of ['PREVIEW', '预览', 'STORE']) {
    const f = makeMappedFrame({ frameIndex: 1, monotonicMs: 1200, footer: footerWord });
    assert.equal(
      inferPackKindFromFrame(f),
      'standardApex',
      `footer "${footerWord}" must not corrupt packKind inference`,
    );
    assert.equal(
      classifyFrameScreen(f),
      'packResult',
      `footer "${footerWord}" on 3-slot APEX PACK must classify as packResult`,
    );
  }

  // Negative control: genuine STORE header with 3 slots must still classify as 'store' (never packResult).
  const storeFrame = makeMappedFrame({
    frameIndex: 2,
    monotonicMs: 1300,
    header: 'STORE',
    footer: null,
  });
  assert.equal(inferPackKindFromFrame(storeFrame), 'unknown');
  assert.equal(classifyFrameScreen(storeFrame), 'store');

  // 2) Full single-segment sequence: opening -> footer PREVIEW appears -> secondary audio peak -> footer clears.
  const machine = new PackCaptureStateMachine();
  const processor = new PackSegmentBatchProcessor();
  const backend = new MemoryPackLedgerBackend();

  assert.equal(
    machine.arm({
      userEnabled: true,
      platform: 'win32',
      windowsBuild: 22631,
      hasPackTemplate: true,
      target: TEST_TARGET_A,
      sessionId: 'sess-footer-single',
    }).available,
    true,
  );

  assert.equal(machine.onAudioCandidate('aud-1', 1000).accepted, true);
  assert.equal(machine.onFrame(makeMappedFrame({ frameIndex: 1, monotonicMs: 1200 })).kept, true);
  assert.equal(machine.onFrame(makeMappedFrame({ frameIndex: 2, monotonicMs: 1300 })).kept, true);
  // Footer renders PREVIEW on the same pack result screen.
  assert.equal(
    machine.onFrame(makeMappedFrame({ frameIndex: 3, monotonicMs: 1500, footer: 'PREVIEW' })).kept,
    true,
  );
  // Secondary audio peak arrives (e.g. UI sound) while the same pack result stays visible.
  assert.equal(machine.onAudioCandidate('aud-2', 1700).accepted, true);
  assert.equal(machine.onFrame(makeMappedFrame({ frameIndex: 4, monotonicMs: 1800 })).kept, true);
  assert.equal(machine.onFrame(makeMappedFrame({ frameIndex: 5, monotonicMs: 1900 })).kept, true);

  const seg = machine.tick(10_000);
  assert.ok(seg);
  machine.popPendingSegment();

  const payloads = processor.processSegment(seg);
  for (const p of payloads) {
    await backend.recordOpening(p);
  }

  const snap = await backend.getAccountSnapshot(TEST_TARGET_A.accountId);
  assert.equal(
    snap.openings.length,
    1,
    `same opening with footer PREVIEW + secondary peak must record 1 opening, got ${snap.openings.length}`,
  );
  assert.equal(snap.projection.pityCount, 1);
  assert.equal(snap.projection.pendingReviewCount, 0);
});

// ============================================================================
// Stage 2b (Summary / F9 OCR Pipeline): pre-footer -> footer OPEN NEXT PACK -> human confirm -> re-submit
// ============================================================================

test('Stage 2b: summary/F9 OCR across pre-footer, footer OPEN NEXT PACK, and post-confirm stays strictly 1 row', async () => {
  const backend = new MemoryPackLedgerBackend();
  const controller = new PackLedgerAccountController(backend);
  await controller.switchAccount('steam-acct-a');

  // 1) Opening appears before footer "OPEN NEXT PACK" renders (packKind = 'unknown').
  const first = await submitSummaryPackCandidate(backend, 'steam-acct-a', {
    lines: ['Crafting Metals', 'Crafting Metals', 'R-99 Midnight'],
    path: 'C:/shots/pack-1-a.png',
    manual: false,
    time: 1_767_139_200_000,
  });
  assert.equal(first.accepted, true);
  assert.equal(first.outcome, 'inserted');
  assert.equal(first.status, 'pendingReview');

  // 2) Footer "OPEN NEXT PACK" renders on the SAME opening screen (packKind = 'standardApex').
  const withFooter = await submitSummaryPackCandidate(backend, 'steam-acct-a', {
    lines: ['APEX PACK', 'Crafting Metals', 'Crafting Metals', 'R-99 Midnight', 'OPEN NEXT PACK'],
    path: 'C:/shots/pack-1-b.png',
    manual: false,
    time: 1_767_139_201_000,
  });
  assert.equal(withFooter.accepted, true);
  assert.equal(
    withFooter.outcome,
    'idempotentReplay',
    'footer appearing on the same 3-slot summary screen must deduplicate as idempotentReplay',
  );
  assert.equal(withFooter.openingId, first.openingId);

  // 3) User confirms the pending opening as standardApex via PackLedgerAccountController.
  const confirmed = await controller.correctOpening(first.openingId, {
    expectedRevision: 1,
    packKind: 'standardApex',
    status: 'confirmed',
    source: 'level',
  });
  assert.ok(confirmed);
  assert.equal(confirmed.projection.pityCount, 1);
  assert.equal(confirmed.projection.pendingReviewCount, 0);

  // 4) Summary/F9 fires again on the SAME confirmed screen (both without footer and with footer).
  const afterConfirmNoFooter = await submitSummaryPackCandidate(backend, 'steam-acct-a', {
    lines: ['Crafting Metals', 'Crafting Metals', 'R-99 Midnight'],
    path: 'C:/shots/pack-1-c.png',
    manual: true,
    time: 1_767_139_202_000,
  });
  assert.equal(afterConfirmNoFooter.outcome, 'idempotentReplay');
  assert.equal(afterConfirmNoFooter.openingId, first.openingId);

  const afterConfirmWithFooter = await submitSummaryPackCandidate(backend, 'steam-acct-a', {
    lines: ['APEX PACK', 'Crafting Metals', 'Crafting Metals', 'R-99 Midnight', 'OPEN NEXT PACK'],
    path: 'C:/shots/pack-1-d.png',
    manual: true,
    time: 1_767_139_203_000,
  });
  assert.equal(afterConfirmWithFooter.outcome, 'idempotentReplay');
  assert.equal(afterConfirmWithFooter.openingId, first.openingId);

  const snap = await backend.getAccountSnapshot('steam-acct-a');
  assert.equal(snap.openings.length, 1);
  assert.equal(snap.projection.pityCount, 1);
  assert.equal(snap.projection.pendingReviewCount, 0);
});

// ============================================================================
// Stage 3: Repeated confirm (stale revision + idempotent latest revision + recordOpening replay)
// ============================================================================

test('Stage 3: repeated confirm with stale revision or latest revision never double-counts', async () => {
  const backend = new MemoryPackLedgerBackend();
  const controller = new PackLedgerAccountController(backend);
  await controller.switchAccount('steam-acct-a');

  const submitted = await submitSummaryPackCandidate(backend, 'steam-acct-a', {
    lines: ['APEX PACK', 'Wingman Merciless', 'Crafting Metals', 'Rare Banner', 'OPEN NEXT PACK'],
    time: 1_767_139_300_000,
  });
  assert.equal(submitted.outcome, 'inserted');

  // First confirm succeeds (rev 1 -> rev 2).
  const c1 = await controller.correctOpening(submitted.openingId, {
    expectedRevision: 1,
    packKind: 'standardApex',
    status: 'confirmed',
    source: 'purchased',
  });
  assert.ok(c1);
  assert.equal(c1.event.revision, 2);
  assert.equal(c1.projection.pityCount, 1);

  // Repeated confirm with stale revision 1 (e.g. double-click) is rejected without altering count.
  const cStale = await controller.correctOpening(submitted.openingId, {
    expectedRevision: 1,
    packKind: 'standardApex',
    status: 'confirmed',
  });
  assert.equal(cStale, null);
  assert.match(controller.getState().error ?? '', /revision conflict/i);

  // Repeated confirm at current revision 2 still counts strictly once.
  const cLatest = await controller.correctOpening(submitted.openingId, {
    expectedRevision: 2,
    packKind: 'standardApex',
    status: 'confirmed',
  });
  assert.ok(cLatest);
  assert.equal(cLatest.event.revision, 3);
  assert.equal(cLatest.projection.pityCount, 1);
  assert.equal(cLatest.projection.pendingReviewCount, 0);

  const snap = await backend.getAccountSnapshot('steam-acct-a');
  assert.equal(snap.openings.length, 1);
  assert.equal(snap.projection.pityCount, 1);
});

// ============================================================================
// Stage 4: Restart / Retry (failed batch commit rollback + simulated restart replay)
// ============================================================================

test('Stage 4: commit failure retry and simulated app restart preserve strictly 1 count', async () => {
  const backend = new MemoryPackLedgerBackend();
  let failNextBatch = true;
  let commitAttempts = 0;

  let currentBoxes = makeOcrBoxes({ footer: 'PREVIEW' });
  const runtime = new TestPackRuntimeController({
    audio: { start: () => ({ ok: true }), stop: () => {} },
    windowCapture: {
      captureFrame: (_target, monotonicMs) => ({
        ok: true,
        frameWidth: 1920,
        frameHeight: 1080,
        byteSize: 4096,
        foregroundHwnd: TEST_TARGET_A.hwnd,
        utcIso: `2026-12-31T00:01:${String(Math.floor(monotonicMs / 1000) % 60).padStart(2, '0')}Z`,
        pngBytes: new Uint8Array([1, 2, 3]),
        sourceHint: 'level',
      }),
      cancel: () => {},
    },
    ocr: {
      probe: () => ({ available: true, engine: 'rapidocr-offline' }),
      recognize: () => ({ ok: true, boxes: currentBoxes }),
      cancel: () => {},
    },
    onCommit: () => {},
    onCommitBatch: (payloads) => {
      commitAttempts += 1;
      if (failNextBatch) {
        failNextBatch = false;
        throw new Error('sqlite_busy_transient');
      }
      for (const p of payloads) {
        // Synchronous queue into backend mirror via promise checked below
        pendingWrites.push(backend.recordOpening(p));
      }
    },
  });

  const pendingWrites = [];
  assert.equal(
    runtime.start({
      userEnabled: true,
      platform: 'win32',
      windowsBuild: 22631,
      template: TEST_TEMPLATE,
      target: TEST_TARGET_A,
      sessionId: 'sess-retry',
    }).available,
    true,
  );

  assert.equal(runtime.machine.onAudioCandidate('aud-retry-1', 1000).accepted, true);
  runtime.stepClock(1200);
  runtime.stepClock(1300);
  // Window seals at 7000 -> first commit throws sqlite_busy_transient and rolls back.
  const firstDrain = runtime.stepClock(7100);
  assert.equal(firstDrain.length, 0);
  assert.equal(commitAttempts, 1);
  assert.equal(runtime.machine.getState().pendingSegmentsCount, 1, 'failed segment must remain in FIFO');

  // Retry succeeds on next tick.
  const retryDrain = runtime.stepClock(7200);
  await Promise.all(pendingWrites);
  assert.equal(retryDrain.length, 1);
  assert.equal(commitAttempts, 2);
  assert.equal(runtime.machine.getState().pendingSegmentsCount, 0);

  // Simulated app restart: brand-new controller & summary re-delivery of the same confirmed screen.
  const restartedController = new PackLedgerAccountController(backend);
  await restartedController.switchAccount('steam-acct-a');
  assert.equal(restartedController.getState().snapshot?.projection.pityCount, 1);

  // Replay the exact committed opening payload after restart -> idempotentReplay.
  const replayRes = await backend.recordOpening(retryDrain[0]);
  assert.equal(replayRes.outcome, 'idempotentReplay');

  // Summary OCR fires after restart on the same 3-slot screen with footer -> idempotentReplay.
  const afterRestartSummary = await submitSummaryPackCandidate(backend, 'steam-acct-a', {
    lines: ['APEX PACK', 'Crafting Metals', 'Crafting Metals', 'R-99 Midnight', 'OPEN NEXT PACK'],
    time: 1_767_139_400_000,
  });
  assert.equal(afterRestartSummary.outcome, 'idempotentReplay');

  const snap = await backend.getAccountSnapshot('steam-acct-a');
  assert.equal(snap.openings.length, 1);
  assert.equal(snap.projection.pityCount, 1);
  runtime.stop(8000);
});

// ============================================================================
// Stage 5: Account switch isolation (Account A -> Account B with identical slots -> Account A)
// ============================================================================

test('Stage 5: account switch isolates identical pack openings + footers across accounts', async () => {
  const backend = new MemoryPackLedgerBackend();
  const controller = new PackLedgerAccountController(backend);

  // Account A: opening without footer -> footer appears -> confirm.
  await controller.switchAccount('steam-acct-a');
  const a1 = await submitSummaryPackCandidate(backend, 'steam-acct-a', {
    lines: ['Crafting Metals', 'Crafting Metals', 'R-99 Midnight'],
    time: 1_767_139_500_000,
  });
  const a1Footer = await submitSummaryPackCandidate(backend, 'steam-acct-a', {
    lines: ['APEX PACK', 'Crafting Metals', 'Crafting Metals', 'R-99 Midnight', 'OPEN NEXT PACK'],
    time: 1_767_139_501_000,
  });
  assert.equal(a1Footer.outcome, 'idempotentReplay');
  await controller.correctOpening(a1.openingId, {
    expectedRevision: 1,
    packKind: 'standardApex',
    status: 'confirmed',
  });

  // Switch to Account B and open a pack with the EXACT same 3 items + footer.
  await controller.switchAccount('steam-acct-b');
  const b1 = await submitSummaryPackCandidate(backend, 'steam-acct-b', {
    lines: ['APEX PACK', 'Crafting Metals', 'Crafting Metals', 'R-99 Midnight', 'OPEN NEXT PACK'],
    time: 1_767_139_510_000,
  });
  assert.equal(b1.outcome, 'inserted', 'Account B must not be deduplicated against Account A');
  await controller.correctOpening(b1.openingId, {
    expectedRevision: 1,
    packKind: 'standardApex',
    status: 'confirmed',
  });

  // Switch back to Account A and verify both accounts have strictly 1 opening each.
  await controller.switchAccount('steam-acct-a');
  const snapA = await backend.getAccountSnapshot('steam-acct-a');
  const snapB = await backend.getAccountSnapshot('steam-acct-b');
  assert.equal(snapA.openings.length, 1);
  assert.equal(snapA.projection.pityCount, 1);
  assert.equal(snapB.openings.length, 1);
  assert.equal(snapB.projection.pityCount, 1);
});

// ============================================================================
// Positive Control: Two genuine pack openings MUST count strictly 2
// ============================================================================

test('Positive Control: two genuine pack openings with footers count strictly twice', async () => {
  const machine = new PackCaptureStateMachine();
  const processor = new PackSegmentBatchProcessor();
  const backend = new MemoryPackLedgerBackend();

  assert.equal(
    machine.arm({
      userEnabled: true,
      platform: 'win32',
      windowsBuild: 22631,
      hasPackTemplate: true,
      target: TEST_TARGET_A,
      sessionId: 'sess-two-real',
    }).available,
    true,
  );

  // Opening #1 with footer PREVIEW
  assert.equal(machine.onAudioCandidate('aud-p1', 1000).accepted, true);
  assert.equal(machine.onFrame(makeMappedFrame({ frameIndex: 1, monotonicMs: 1200, footer: 'PREVIEW' })).kept, true);
  assert.equal(machine.onFrame(makeMappedFrame({ frameIndex: 2, monotonicMs: 1300, footer: 'PREVIEW' })).kept, true);

  // Explicit pack opening animation boundary before Opening #2
  assert.equal(machine.onAudioCandidate('aud-p2', 3000).accepted, true);
  assert.equal(
    machine.onFrame(makeMappedFrame({ frameIndex: 3, monotonicMs: 3100, header: 'OPENING APEX PACK', slots: [] })).kept,
    true,
  );
  // Opening #2 with identical 3 slots + footer 预览
  assert.equal(machine.onFrame(makeMappedFrame({ frameIndex: 4, monotonicMs: 3300, footer: '预览' })).kept, true);
  assert.equal(machine.onFrame(makeMappedFrame({ frameIndex: 5, monotonicMs: 3400, footer: '预览' })).kept, true);

  const seg = machine.tick(10_000);
  assert.ok(seg);
  machine.popPendingSegment();
  const payloads = processor.processSegment(seg);
  assert.equal(payloads.length, 2);
  assert.notEqual(payloads[0].openingId, payloads[1].openingId);

  for (const p of payloads) {
    await backend.recordOpening(p);
  }
  const snap = await backend.getAccountSnapshot(TEST_TARGET_A.accountId);
  assert.equal(snap.openings.length, 2);
  assert.equal(snap.projection.pityCount, 2);
  assert.equal(snap.projection.pendingReviewCount, 0);
});

test('explicit non-pack header stays fail-closed even when an event-pack hint and result footer coexist', () => {
  for (const [header, expected] of [['COLLECTION EVENT SHOP','store'], ['COLLECTION EVENT PREVIEW','rewardPreview'], ['WALLET','wallet']]) {
    const frame = makeMappedFrame({frameIndex: 1, monotonicMs: 1000, header, footer: 'OPEN NEXT PACK'});
    assert.equal(classifyFrameScreen(frame), expected);
  }
});
