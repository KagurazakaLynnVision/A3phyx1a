import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PACK_HARD_CAP_MS,
  PACK_WINDOW_MS,
  PackCaptureStateMachine,
  PackRuntimeController,
  PackSegmentBatchProcessor,
} from '../src/lib/packCapturePipeline.ts';
import {
  MemoryPackLedgerBackend,
  PackLedgerAccountController,
} from '../src/lib/packLedgerClient.ts';

function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeCaptureStatus(overrides = {}) {
  return {
    running: false,
    phase: 'idle',
    accountId: 'steam-acct-a',
    sessionId: null,
    targetPid: 4242,
    targetHwnd: 0x1a2b3c,
    pendingSegments: 0,
    droppedSegments: 0,
    pausedReason: null,
    lastError: null,
    lastCommittedOpeningId: null,
    lastProjectionVersion: 1,
    capability: {
      isWindows: true,
      windowsBuild: 22631,
      hasPackAudioTemplate: true,
      rapidocrAvailable: true,
      rapidocrReason: null,
      loopbackAvailable: true,
      loopbackReason: null,
      apexRunning: true,
      apexPid: 4242,
      apexHwnd: 0x1a2b3c,
      missingRequirements: [],
    },
    ...overrides,
  };
}

class TestPackRuntimeController extends PackRuntimeController {
  isTemplateApproved() {
    return true;
  }
}

const TEST_TARGET = {
  processName: 'r5apex_dx12.exe',
  pid: 4242,
  hwnd: 0x1a2b3c,
  accountId: 'steam-acct-a',
  windowsBuild: 22631,
};

const TEST_TEMPLATE = {
  label: 'r6-fixture-template',
  frames: 4,
  bands: 16,
  data: Array.from({ length: 64 }, (_, i) => ((i % 7) - 3) / 4),
};

const NORMAL_OCR_BOXES = [
  {
    text: 'APEX PACK',
    confidence: 0.98,
    cx: 0.5,
    cy: 0.06,
    rect: { x: 0.35, y: 0.04, w: 0.3, h: 0.04 },
  },
  {
    text: 'Crafting Metals',
    confidence: 0.96,
    cx: 0.2,
    cy: 0.5,
    rect: { x: 0.14, y: 0.48, w: 0.12, h: 0.04 },
  },
  {
    text: 'Crafting Metals',
    confidence: 0.95,
    cx: 0.5,
    cy: 0.5,
    rect: { x: 0.44, y: 0.48, w: 0.12, h: 0.04 },
  },
  {
    text: 'R-99 Midnight',
    confidence: 0.97,
    cx: 0.8,
    cy: 0.5,
    rect: { x: 0.74, y: 0.48, w: 0.12, h: 0.04 },
  },
];

function makePackFrame(frameIndex, monotonicMs, visualSignature = 'sig-pack-a') {
  return {
    frameIndex,
    monotonicMs,
    utcIso: `2026-12-31T00:00:${String(Math.floor(monotonicMs / 1000) % 60).padStart(2, '0')}Z`,
    pid: TEST_TARGET.pid,
    hwnd: TEST_TARGET.hwnd,
    foregroundHwnd: TEST_TARGET.hwnd,
    minimized: false,
    occluded: false,
    blackFrame: false,
    byteSize: 4096,
    visualSignature,
    headerLines: ['APEX PACK'],
    headerConfidence: 0.98,
    slots: [
      { slotIndex: 0, textLines: ['Crafting Metals'], ocrConfidence: 0.96 },
      { slotIndex: 1, textLines: ['Crafting Metals'], ocrConfidence: 0.95 },
      { slotIndex: 2, textLines: ['R-99 Midnight'], ocrConfidence: 0.97 },
    ],
    sourceHint: 'level',
  };
}

// ============================================================================
// Defect 1 (P0/P1): Startup Interruption & Lifecycle Race in PackLedgerAccountController
// ============================================================================

test('R6-D1a: stopCapture during pending startCapture keeps stopped state, stops orphaned backend, and ignores stale events', async () => {
  const base = new MemoryPackLedgerBackend();
  const pendingStart = makeDeferred();
  let capturedOnEvent = null;
  const stopCalls = [];
  let snapshotCalls = 0;

  const backend = {
    mode: 'memory-preview',
    async getAccountSnapshot(accountId) {
      snapshotCalls += 1;
      return base.getAccountSnapshot(accountId);
    },
    importLegacyBaseline: (a, l) => base.importLegacyBaseline(a, l),
    setManualBaseline: (a, b, br) => base.setManualBaseline(a, b, br),
    recordOpening: (i) => base.recordOpening(i),
    correctOpening: (a, id, p) => base.correctOpening(a, id, p),
    async getCaptureStatus(accountId) {
      return makeCaptureStatus({ accountId, running: false, phase: 'idle' });
    },
    async startCapture(accountId, _sessionId, onEvent) {
      capturedOnEvent = onEvent ?? null;
      return pendingStart.promise;
    },
    async stopCapture(accountId) {
      stopCalls.push(accountId);
      return makeCaptureStatus({ accountId, running: false, phase: 'idle' });
    },
    async onAccountSwitched(accountId) {
      return makeCaptureStatus({ accountId, running: false, phase: 'idle' });
    },
    async notifySoundboardPlayback() {},
  };

  const controller = new PackLedgerAccountController(backend);
  await controller.switchAccount('steam-acct-a');

  // Start capture, then immediately interrupt with stopCapture before start resolves.
  const startPromise = controller.startCapture('sess-interrupted');
  const stopStatus = await controller.stopCapture();
  assert.equal(stopStatus?.running, false);
  assert.equal(stopCalls.length, 1);

  // Late backend start resolution arrives after user already stopped capture.
  pendingStart.resolve(
    makeCaptureStatus({
      accountId: 'steam-acct-a',
      sessionId: 'sess-interrupted',
      running: true,
      phase: 'armed',
    }),
  );
  const lateResult = await startPromise;

  assert.equal(lateResult, null, 'interrupted startCapture must return null');
  assert.equal(
    controller.getState().captureStatus?.running,
    false,
    'late startCapture resolution must NOT resurrect running=true after stopCapture',
  );
  assert.equal(
    stopCalls.length,
    2,
    'interrupted startCapture must call backend.stopCapture to tear down orphaned backend session',
  );

  // Late onEvent emitted from the cancelled start must be ignored.
  const snapshotsBefore = snapshotCalls;
  capturedOnEvent?.({
    accountId: 'steam-acct-a',
    projectionVersion: 2,
    committedOpeningIds: ['op-stale'],
    pendingReviewCount: 0,
    pityCount: 1,
    phase: 'armed',
    error: 'stale_error_should_be_ignored',
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(snapshotCalls, snapshotsBefore, 'stale onEvent after stopCapture must not trigger refresh');
  assert.equal(controller.getState().error, null, 'stale onEvent error must not pollute stopped state');
});

test('R6-D1b: switchAccount during pending startCapture tears down orphaned old-account capture', async () => {
  const base = new MemoryPackLedgerBackend();
  const pendingStart = makeDeferred();
  const stopCalls = [];

  const backend = {
    mode: 'memory-preview',
    getAccountSnapshot: (a) => base.getAccountSnapshot(a),
    importLegacyBaseline: (a, l) => base.importLegacyBaseline(a, l),
    setManualBaseline: (a, b, br) => base.setManualBaseline(a, b, br),
    recordOpening: (i) => base.recordOpening(i),
    correctOpening: (a, id, p) => base.correctOpening(a, id, p),
    async getCaptureStatus(accountId) {
      return makeCaptureStatus({ accountId, running: false, phase: 'idle' });
    },
    async startCapture() {
      return pendingStart.promise;
    },
    async stopCapture(accountId) {
      stopCalls.push(accountId);
      return makeCaptureStatus({ accountId, running: false, phase: 'idle' });
    },
    async onAccountSwitched(accountId) {
      return makeCaptureStatus({ accountId, running: false, phase: 'idle' });
    },
    async notifySoundboardPlayback() {},
  };

  const controller = new PackLedgerAccountController(backend);
  await controller.switchAccount('steam-acct-a');

  const startPromise = controller.startCapture('sess-a');
  await controller.switchAccount('steam-acct-b');

  // Account A's startCapture finishes AFTER account switch to B.
  pendingStart.resolve(
    makeCaptureStatus({
      accountId: 'steam-acct-a',
      sessionId: 'sess-a',
      running: true,
      phase: 'armed',
    }),
  );
  const lateResult = await startPromise;

  assert.equal(lateResult, null, 'startCapture invalidated by account switch must return null');
  assert.deepEqual(
    stopCalls,
    ['steam-acct-a'],
    'late startCapture resolution after account switch must stop orphaned capture for old account',
  );
  assert.equal(controller.getState().accountId, 'steam-acct-b');
  assert.equal(controller.getState().captureStatus?.running, false);
});

test('R6-D1c: concurrent overlapping startCapture ignores stale first start resolution and events', async () => {
  const base = new MemoryPackLedgerBackend();
  const firstStart = makeDeferred();
  const secondStart = makeDeferred();
  const onEvents = [];
  let startCount = 0;

  const backend = {
    mode: 'memory-preview',
    getAccountSnapshot: (a) => base.getAccountSnapshot(a),
    importLegacyBaseline: (a, l) => base.importLegacyBaseline(a, l),
    setManualBaseline: (a, b, br) => base.setManualBaseline(a, b, br),
    recordOpening: (i) => base.recordOpening(i),
    correctOpening: (a, id, p) => base.correctOpening(a, id, p),
    async getCaptureStatus(accountId) {
      return makeCaptureStatus({ accountId, running: false, phase: 'idle' });
    },
    async startCapture(_accountId, _sessionId, onEvent) {
      startCount += 1;
      onEvents.push(onEvent ?? null);
      return startCount === 1 ? firstStart.promise : secondStart.promise;
    },
    async stopCapture(accountId) {
      return makeCaptureStatus({ accountId, running: false, phase: 'idle' });
    },
    async onAccountSwitched(accountId) {
      return makeCaptureStatus({ accountId, running: false, phase: 'idle' });
    },
    async notifySoundboardPlayback() {},
  };

  const controller = new PackLedgerAccountController(backend);
  await controller.switchAccount('steam-acct-a');

  const p1 = controller.startCapture('sess-1');
  const p2 = controller.startCapture('sess-2');

  // Second start resolves first with sess-2.
  secondStart.resolve(
    makeCaptureStatus({ accountId: 'steam-acct-a', sessionId: 'sess-2', running: true, phase: 'armed' }),
  );
  await p2;
  assert.equal(controller.getState().captureStatus?.sessionId, 'sess-2');

  // Stale first start resolves later with sess-1 -> must NOT overwrite sess-2.
  firstStart.resolve(
    makeCaptureStatus({ accountId: 'steam-acct-a', sessionId: 'sess-1', running: true, phase: 'armed' }),
  );
  const r1 = await p1;
  assert.equal(r1, null);
  assert.equal(
    controller.getState().captureStatus?.sessionId,
    'sess-2',
    'stale earlier startCapture must not overwrite newer session',
  );
});

// ============================================================================
// Defect 2 (P1): Screen Sampling Window Hard Upper Bound in PackRuntimeController.stepClock
// ============================================================================

test('R6-D2: PackRuntimeController.stepClock seals expired 6s window and 12s hard cap BEFORE capturing or running OCR', () => {
  let captureCalls = 0;
  let ocrCalls = 0;
  const committed = [];

  const controller = new TestPackRuntimeController({
    audio: {
      start: () => ({ ok: true }),
      stop: () => {},
    },
    windowCapture: {
      captureFrame: (_target, monotonicMs) => {
        captureCalls += 1;
        return {
          ok: true,
          frameWidth: 1920,
          frameHeight: 1080,
          byteSize: 4096,
          foregroundHwnd: TEST_TARGET.hwnd,
          utcIso: `2026-12-31T00:00:${String(Math.floor(monotonicMs / 1000) % 60).padStart(2, '0')}Z`,
          pngBytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
          sourceHint: 'level',
        };
      },
      cancel: () => {},
    },
    ocr: {
      probe: () => ({ available: true, engine: 'rapidocr-offline' }),
      recognize: () => {
        ocrCalls += 1;
        return { ok: true, boxes: NORMAL_OCR_BOXES };
      },
      cancel: () => {},
    },
    onCommit: (payload) => committed.push(payload),
  });

  const started = controller.start({
    userEnabled: true,
    platform: 'win32',
    windowsBuild: 22631,
    template: TEST_TEMPLATE,
    target: TEST_TARGET,
    sessionId: 'sess-bound',
  });
  assert.equal(started.available, true);

  // Case 2a: 6s window deadline (t=1000 -> deadline=7000).
  assert.equal(controller.machine.onAudioCandidate('aud-6s', 1000).accepted, true);
  controller.stepClock(1200);
  assert.equal(captureCalls, 1);
  assert.equal(ocrCalls, 1);

  // Next clock tick arrives AFTER the 6s window deadline (7100 > 7000).
  // Must seal immediately with ZERO extra screen capture or OCR calls.
  controller.stepClock(1000 + PACK_WINDOW_MS + 100);
  assert.equal(
    captureCalls,
    1,
    'stepClock past 6s activeDeadlineMs must NOT invoke windowCapture.captureFrame',
  );
  assert.equal(
    ocrCalls,
    1,
    'stepClock past 6s activeDeadlineMs must NOT invoke ocr.recognize',
  );
  assert.equal(controller.machine.getState().phase, 'armed');
  assert.equal(committed.length, 1);

  // Case 2b: 12s continuous hard cap (t=20000 -> extended at t=25500 -> clamped hardCapMs=32000).
  assert.equal(controller.machine.onAudioCandidate('aud-12s-1', 20_000).accepted, true);
  assert.equal(controller.machine.onAudioCandidate('aud-12s-2', 25_500).accepted, true);
  assert.equal(controller.machine.onAudioCandidate('aud-12s-3', 31_000).accepted, true);
  const beforeHardCapCaptures = captureCalls;
  const beforeHardCapOcr = ocrCalls;

  // Tick arrives past 12s hard cap (32100 > 32000).
  controller.stepClock(20_000 + PACK_HARD_CAP_MS + 100);
  assert.equal(
    captureCalls,
    beforeHardCapCaptures,
    'stepClock past 12s hardCapMs must NOT invoke windowCapture.captureFrame',
  );
  assert.equal(
    ocrCalls,
    beforeHardCapOcr,
    'stepClock past 12s hardCapMs must NOT invoke ocr.recognize',
  );
  assert.equal(controller.machine.getState().phase, 'armed');

  controller.stop(40_000);
});

// ============================================================================
// Defect 3 (P1): Async Duplicate audioAnchorId Replay After Window Seal
// ============================================================================

test('R6-D3: async duplicate audioAnchorId replayed after window seal is rejected and single opening counts strictly once', async () => {
  const machine = new PackCaptureStateMachine();
  const processor = new PackSegmentBatchProcessor();
  const backend = new MemoryPackLedgerBackend();

  const armed = machine.arm({
    userEnabled: true,
    platform: 'win32',
    windowsBuild: 22631,
    hasPackTemplate: true,
    target: TEST_TARGET,
    sessionId: 'sess-dup-anchor',
  });
  assert.equal(armed.available, true);

  // 1) Normal opening: aud-1 triggers 6s window, 3 stable frames captured, seals at t=7000.
  assert.equal(machine.onAudioCandidate('aud-1', 1000).accepted, true);
  assert.equal(machine.onFrame(makePackFrame(1, 1200, 'sig-pack-a')).kept, true);
  assert.equal(machine.onFrame(makePackFrame(2, 1300, 'sig-pack-a')).kept, true);
  assert.equal(machine.onFrame(makePackFrame(3, 1400, 'sig-pack-a')).kept, true);

  const seg1 = machine.tick(7000);
  assert.ok(seg1, 'first window seals at 6s');
  machine.popPendingSegment();
  const payloads1 = processor.processSegment(seg1);
  assert.equal(payloads1.length, 1);
  assert.equal(payloads1[0].status, 'confirmed');

  for (const p of payloads1) {
    await backend.recordOpening(p);
  }

  // 2) Async duplicate event with the EXACT SAME audioAnchorId arrives after window sealed.
  const dupRes = machine.onAudioCandidate('aud-1', 8000);
  assert.equal(
    dupRes.accepted,
    false,
    'async duplicate audioAnchorId replayed after window seal must be rejected',
  );
  assert.equal(dupRes.reason, 'duplicate_anchor');
  assert.equal(
    machine.getState().phase,
    'armed',
    'rejected duplicate anchor must not open a second sampling window',
  );

  // Confirm ledger still has strictly 1 opening (0 duplicates, 0 pendingReview).
  const snap1 = await backend.getAccountSnapshot(TEST_TARGET.accountId);
  assert.equal(snap1.openings.length, 1);
  assert.equal(snap1.projection.pityCount, 1);
  assert.equal(snap1.projection.pendingReviewCount, 0);

  // 3) Positive check: a genuinely new anchorId after a PackAnimation boundary still counts as opening #2.
  assert.equal(machine.onAudioCandidate('aud-2', 9000).accepted, true);
  assert.equal(
    machine.onFrame({
      ...makePackFrame(4, 9100, 'anim:open'),
      headerLines: ['OPENING APEX PACK'],
      slots: [],
      screenHint: 'packAnimation',
    }).kept,
    true,
  );
  assert.equal(machine.onFrame(makePackFrame(5, 9300, 'sig-pack-a')).kept, true);
  assert.equal(machine.onFrame(makePackFrame(6, 9400, 'sig-pack-a')).kept, true);

  const seg2 = machine.tick(15_000);
  assert.ok(seg2);
  machine.popPendingSegment();
  const payloads2 = processor.processSegment(seg2);
  assert.equal(payloads2.length, 1);
  assert.equal(payloads2[0].status, 'confirmed');
  await backend.recordOpening(payloads2[0]);

  const snap2 = await backend.getAccountSnapshot(TEST_TARGET.accountId);
  assert.equal(snap2.openings.length, 2);
  assert.equal(snap2.projection.pityCount, 2);
  assert.equal(snap2.projection.pendingReviewCount, 0);
});
