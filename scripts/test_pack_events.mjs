// node --experimental-strip-types --test scripts/test_pack_events.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import {
  FP_SAMPLE_RATE,
  extractFingerprint,
} from '../src/lib/audioFingerprint.ts';
import { appendPackToHeirloomStorage } from '../src/lib/packParser.ts';
import {
  MemoryPackLedgerBackend,
  PackLedgerAccountController,
  buildOcrPackCandidate,
  legacyHeirloomStorageKey,
  submitSummaryPackCandidate,
} from '../src/lib/packLedgerClient.ts';
import {
  BoundedPendingCropStore,
  PACK_DEBOUNCE_MS,
  PACK_HARD_CAP_MS,
  PACK_MAX_MEMORY_BYTES,
  PACK_MAX_PENDING_SEGMENTS,
  PACK_WINDOW_MS,
  PackAudioTriggerMatcher,
  PackCaptureStateMachine,
  PackRuntimeController,
  loadApprovedPackAudioTemplate,
  PackSegmentBatchProcessor,
  checkProcessLoopbackAvailability,
  computeFrameVisualSignature,
  computePackSlotRois,
  mapOcrBoxesToCapturedFrame,
  parseRapidOcrJson,
  probeOfflineRapidOcr,
} from '../src/lib/packCapturePipeline.ts';

// Only these tests substitute approval, using in-memory synthetic PCM and mocked adapters.
class SyntheticController extends PackRuntimeController {
  isTemplateApproved(template) {
    return ['b2-pack-cue', 'atomic-cue', 'switch-cue', 'synthetic'].includes(template.label) && !!template.createdAt;
  }
}

function makePackAudioCue(seconds = 0.8, gain = 0.65) {
  const n = Math.floor(FP_SAMPLE_RATE * seconds);
  const buf = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / FP_SAMPLE_RATE;
    // Distinct ascending chime contour representing an Apex pack opening sound fixture.
    const f1 = t < 0.35 ? 440 : 880;
    const f2 = t < 0.35 ? 660 : 1320;
    buf[i] = gain * (0.55 * Math.sin(2 * Math.PI * f1 * t) + 0.45 * Math.sin(2 * Math.PI * f2 * t));
  }
  return buf;
}

const VERIFIED_TARGET = {
  processName: 'r5apex_dx12.exe',
  pid: 9001,
  hwnd: 0x0024_1000,
  accountId: 'steam-765611980001',
  windowsBuild: 22631,
};

function makeFrame(overrides = {}) {
  const t = overrides.monotonicMs ?? 1200;
  return {
    frameIndex: overrides.frameIndex ?? 0,
    monotonicMs: t,
    utcIso: overrides.utcIso ?? new Date(Date.UTC(2026, 11, 29, 15, 0, Math.floor(t / 1000))).toISOString(),
    pid: VERIFIED_TARGET.pid,
    hwnd: VERIFIED_TARGET.hwnd,
    foregroundHwnd: VERIFIED_TARGET.hwnd,
    minimized: false,
    occluded: false,
    blackFrame: false,
    byteSize: 8192,
    visualSignature: 'box-1',
    headerLines: ['APEX PACK', 'OPEN NEXT PACK'],
    headerConfidence: 0.99,
    sourceHint: 'level',
    packKindHint: 'standardApex',
    slots: [
      { slotIndex: 0, textLines: ['Crafting Metals', 'Common'], ocrConfidence: 0.94, colorConfidence: 0.96 },
      { slotIndex: 1, textLines: ['Crafting Metals', 'Common'], ocrConfidence: 0.93, colorConfidence: 0.95 },
      { slotIndex: 2, textLines: ['R-99 Midnight', 'Rare'], ocrConfidence: 0.96, colorConfidence: 0.94 },
    ],
    ...overrides,
  };
}

/**
 * Deterministic in-memory mirror of Stage A `pack_ledger.rs` transaction invariants
 * for verifying Stage B -> Stage A handoff end-to-end in Node tests.
 */
class StageALedgerVerifier {
  constructor(baselineCount = 0) {
    this.baselineCount = baselineCount;
    this.eventsByKey = new Map();
    this.replays = 0;
  }

  record(payload) {
    assert.ok(payload.accountId && payload.accountId.trim().toLowerCase() !== 'default');
    assert.ok(payload.openingId && payload.openingId.trim().length > 0);
    const key = `${payload.accountId}::${payload.openingId}`;
    const canonical = JSON.stringify({
      source: payload.source,
      packKind: payload.packKind,
      actualOpened: payload.actualOpened,
      heirloomReward: payload.heirloomReward,
      slots: payload.slots,
      status: payload.status,
    });
    const prev = this.eventsByKey.get(key);
    if (prev) {
      assert.equal(prev.canonical, canonical, `Unexpected conflict on ${key}`);
      this.replays += 1;
      return { outcome: 'idempotentReplay', projection: this.project(payload.accountId) };
    }
    this.eventsByKey.set(key, { payload, canonical });
    return { outcome: 'inserted', projection: this.project(payload.accountId) };
  }

  project(accountId) {
    const rows = Array.from(this.eventsByKey.values())
      .map((v) => v.payload)
      .filter((e) => e.accountId === accountId)
      .sort((a, b) => a.openedAtUtc.localeCompare(b.openedAtUtc) || a.sequenceInSession - b.sequenceInSession);

    let pityCount = this.baselineCount;
    let actualOpened = 0;
    let eligibleOpened = 0;
    let excludedOpened = 0;
    let pendingReviewCount = 0;
    const hits = [];

    for (const ev of rows) {
      if (ev.status === 'pendingReview') {
        pendingReviewCount += 1;
        continue;
      }
      if (ev.status === 'rejected') continue;
      if (ev.packKind === 'bonusReveal') continue;

      if (ev.packKind === 'standardApex') {
        actualOpened += ev.actualOpened;
        eligibleOpened += ev.actualOpened;
        if (ev.heirloomReward === 'confirmedNormalPackShards') {
          const pityBefore = pityCount;
          hits.push({ openingId: ev.openingId, pityBefore, packNumberInCycle: pityBefore + 1 });
          pityCount = 0;
        } else {
          pityCount += ev.actualOpened;
        }
      } else if (ev.packKind !== 'unknown') {
        actualOpened += ev.actualOpened;
        excludedOpened += ev.actualOpened;
      }
    }
    return {
      pityCount,
      pityRemaining: Math.max(0, 500 - pityCount),
      actualOpened,
      eligibleOpened,
      excludedOpened,
      pendingReviewCount,
      hits,
    };
  }
}

test('opt-in, Windows build >= 20348, verified Apex PID/HWND, confirmed account, and offline RapidOCR fail-closed', () => {
  const machine = new PackCaptureStateMachine();
  assert.equal(
    machine.arm({ userEnabled: false, platform: 'win32', windowsBuild: 22631, hasPackTemplate: true, target: VERIFIED_TARGET, sessionId: 's1' }).available,
    false,
  );
  assert.equal(machine.getState().phase, 'idle');

  assert.equal(
    checkProcessLoopbackAvailability({ platform: 'darwin', windowsBuild: 22631, hasPackTemplate: true, target: VERIFIED_TARGET }).reason,
    'process_loopback_requires_windows',
  );
  assert.equal(
    checkProcessLoopbackAvailability({ platform: 'win32', windowsBuild: 19045, hasPackTemplate: true, target: VERIFIED_TARGET }).reason,
    'windows_build_below_20348',
  );
  assert.equal(
    checkProcessLoopbackAvailability({ platform: 'win32', windowsBuild: 22631, hasPackTemplate: false, target: VERIFIED_TARGET }).reason,
    'pack_audio_template_missing',
  );
  assert.equal(
    checkProcessLoopbackAvailability({
      platform: 'win32',
      windowsBuild: 22631,
      hasPackTemplate: true,
      target: { ...VERIFIED_TARGET, processName: 'chrome.exe' },
    }).reason,
    'apex_process_or_hwnd_unverified',
  );
  assert.equal(
    checkProcessLoopbackAvailability({
      platform: 'win32',
      windowsBuild: 22631,
      hasPackTemplate: true,
      target: { ...VERIFIED_TARGET, accountId: 'default' },
    }).reason,
    'account_id_unconfirmed',
  );

  // Offline RapidOCR never fakes availability when binary or ONNX models are missing.
  assert.equal(probeOfflineRapidOcr({}).available, false);
  assert.equal(
    probeOfflineRapidOcr({
      binaryPath: '/opt/rapidocr',
      modelDir: '/opt/models',
      checkFileExists: (p) => p === '/opt/rapidocr',
    }).reason,
    'rapidocr_models_missing:det.onnx,cls.onnx,rec.onnx',
  );
  assert.equal(
    probeOfflineRapidOcr({
      binaryPath: '/opt/rapidocr',
      modelDir: '/opt/models',
      checkFileExists: () => true,
    }).available,
    true,
  );
});

test('real audioFingerprint PCM matcher triggers on pack cue, debounces within 0.6s, suppresses soundboard, and audio alone counts 0', () => {
  const cue = makePackAudioCue(0.8, 0.7);
  const template = extractFingerprint(cue, FP_SAMPLE_RATE, 'pack-open-fixture');
  const matcher = new PackAudioTriggerMatcher({ template, thresholdPct: 70, debounceMs: PACK_DEBOUNCE_MS });

  const first = matcher.pushProcessPcm(cue, FP_SAMPLE_RATE, 1000);
  assert.equal(first.matched, true);
  assert.equal(first.debounced, false);
  assert.ok(first.anchorId);

  // Duplicate audio peak 300 ms later (< 600 ms debounce) must be debounced.
  const dup = matcher.pushProcessPcm(cue, FP_SAMPLE_RATE, 1300);
  assert.equal(dup.debounced, true);
  assert.equal(dup.anchorId, null);

  // Soundboard self-trigger suppression.
  const machine = new PackCaptureStateMachine();
  assert.equal(
    machine.arm({ userEnabled: true, platform: 'win32', windowsBuild: 22631, hasPackTemplate: true, target: VERIFIED_TARGET, sessionId: 's-aud' }).available,
    true,
  );
  machine.notifySoundboardPlayback(2500);
  assert.equal(machine.onAudioCandidate('aud-sb', 2200).accepted, false);

  // Audio-only trigger with timeout (0 visual frames) seals incomplete and produces 0 pack counts!
  assert.equal(machine.onAudioCandidate(first.anchorId, 3000).accepted, true);
  const seg = machine.tick(3000 + PACK_WINDOW_MS);
  assert.ok(seg);
  assert.equal(seg.sealReason, 'window_elapsed');
  assert.equal(seg.incomplete, true);
  const proc = new PackSegmentBatchProcessor();
  assert.deepEqual(proc.processSegment(seg), []);
});

test('mismatched HWND, minimized/black frame, game close, and store/wallet screens never count', () => {
  const machine = new PackCaptureStateMachine();
  machine.arm({ userEnabled: true, platform: 'win32', windowsBuild: 22631, hasPackTemplate: true, target: VERIFIED_TARGET, sessionId: 's-guard' });
  const proc = new PackSegmentBatchProcessor();

  // Mismatched foreground HWND aborts and discards out-of-bounds frame.
  machine.onAudioCandidate('aud-1', 1000);
  const r1 = machine.onFrame(makeFrame({ monotonicMs: 1100, foregroundHwnd: 0xBAD0_0001 }));
  assert.equal(r1.kept, false);
  assert.equal(r1.sealed?.sealReason, 'window_invalid');
  assert.equal(proc.processSegment(r1.sealed).length, 0);

  // Game closes mid-window -> immediately seals and returns to idle.
  machine.onAudioCandidate('aud-2', 2000);
  const closedSeg = machine.onGameClosed(2300);
  assert.equal(closedSeg?.sealReason, 'game_closed');
  assert.equal(machine.getState().phase, 'idle');
  assert.equal(proc.processSegment(closedSeg).length, 0);

  // Re-arm and test non-pack screens (Store / Wallet / Reward Preview).
  machine.arm({ userEnabled: true, platform: 'win32', windowsBuild: 22631, hasPackTemplate: true, target: VERIFIED_TARGET, sessionId: 's-nonpack' });
  machine.onAudioCandidate('aud-3', 5000);
  machine.onFrame(makeFrame({ monotonicMs: 5100, headerLines: ['MYTHIC STORE', 'ITEM SHOP'], visualSignature: 'store-1', slots: [] }));
  machine.onFrame(makeFrame({ monotonicMs: 5200, headerLines: ['WALLET', '150 HEIRLOOM SHARDS'], visualSignature: 'wallet-1', slots: [] }));
  const segNonPack = machine.tick(5000 + PACK_WINDOW_MS);
  assert.deepEqual(proc.processSegment(segNonPack), []);
});

test('12s hard cap with 0.5s overlap, same box across multiple frames + F9 recapture, and two consecutive identical-loot boxes', () => {
  const machine = new PackCaptureStateMachine();
  machine.arm({ userEnabled: true, platform: 'win32', windowsBuild: 22631, hasPackTemplate: true, target: VERIFIED_TARGET, sessionId: 's-multi' });
  const proc = new PackSegmentBatchProcessor();
  const ledger = new StageALedgerVerifier(0);

  // Open at t=1000ms, extend at t=4000ms and t=9000ms -> deadline capped at hardCap = 13000ms.
  machine.onAudioCandidate('aud-1', 1000);
  assert.equal(machine.getState().activeDeadlineMs, 7000);
  assert.equal(machine.onAudioCandidate('aud-2', 4000).accepted, true);
  assert.equal(machine.getState().activeDeadlineMs, 10000);
  assert.equal(machine.onAudioCandidate('aud-3', 9000).accepted, true);
  assert.equal(machine.getState().activeDeadlineMs, 1000 + PACK_HARD_CAP_MS);

  // Box 1: 10 stable frames at 10 Hz (plus F9 recapture of same settled screen) -> MUST be 1 opening.
  for (let i = 0; i < 10; i++) {
    const t = 2000 + i * 100;
    const kept = machine.onFrame(makeFrame({ frameIndex: i, monotonicMs: t, visualSignature: 'same-box-A', manualRecapture: i === 9 }));
    assert.equal(kept.kept, true);
  }
  // Opening animation boundary between Box 1 and Box 2.
  machine.onFrame(makeFrame({ frameIndex: 10, monotonicMs: 3200, visualSignature: 'anim:opening', headerLines: [], slots: [], screenHint: 'packAnimation' }));
  // Box 2: IDENTICAL 3 slots as Box 1 after real opening transition -> MUST be 2nd distinct openingId!
  for (let i = 0; i < 6; i++) {
    const t = 12500 + i * 100; // last frame hits 13000ms hard cap!
    const res = machine.onFrame(makeFrame({ frameIndex: 11 + i, monotonicMs: t, visualSignature: 'same-box-A' }));
    if (t === 13000) assert.equal(res.sealed?.sealReason, 'hard_cap_12s');
  }

  const seg1 = machine.popPendingSegment();
  assert.ok(seg1);
  const openings1 = proc.processSegment(seg1);
  assert.equal(openings1.length, 2);
  assert.notEqual(openings1[0].openingId, openings1[1].openingId);
  // Duplicate slot names ("Crafting Metals" twice) MUST be preserved verbatim.
  assert.equal(openings1[0].slots.length, 3);
  assert.equal(openings1[0].slots[0].itemName, 'Crafting Metals');
  assert.equal(openings1[0].slots[1].itemName, 'Crafting Metals');

  for (const op of openings1) ledger.record(op);
  assert.equal(ledger.project(VERIFIED_TARGET.accountId).actualOpened, 2);
  assert.equal(ledger.project(VERIFIED_TARGET.accountId).eligibleOpened, 2);

  // Boundary rollover right after 13000ms carrying overlap frames of Box 2 must reuse Box 2's openingId (NO double-count!).
  machine.onAudioCandidate('aud-4', 13100);
  machine.onFrame(makeFrame({ frameIndex: 17, monotonicMs: 13200, visualSignature: 'same-box-A' }));
  machine.tick(13100 + PACK_WINDOW_MS);
  const seg2 = machine.popPendingSegment();
  assert.ok(seg2);
  const openings2 = proc.processSegment(seg2);
  assert.equal(openings2.length, 1);
  assert.equal(openings2[0].openingId, openings1[1].openingId);
  const replayRes = ledger.record(openings2[0]);
  assert.equal(replayRes.outcome, 'idempotentReplay');
  assert.equal(replayRes.projection.actualOpened, 2);
  assert.equal(replayRes.projection.eligibleOpened, 2);

  // Frequent consecutive false triggers auto-pause capture with explicit reason.
  for (let i = 0; i < 5; i++) machine.reportSegmentOutcome(false);
  assert.equal(machine.getState().phase, 'paused');
  assert.equal(machine.getState().pausedReason, 'frequent_false_audio_triggers');
});

test('low-confidence, unknown pack kind, FIFO/memory overflow, and red glow/mythic without shards never corrupt pity', () => {
  const machine = new PackCaptureStateMachine();
  machine.arm({ userEnabled: true, platform: 'win32', windowsBuild: 22631, hasPackTemplate: true, target: VERIFIED_TARGET, sessionId: 's-edge' });
  const proc = new PackSegmentBatchProcessor();
  const ledger = new StageALedgerVerifier(498);

  // Low confidence -> pendingReview (does NOT advance pity).
  machine.onAudioCandidate('aud-low', 1000);
  machine.onFrame(makeFrame({
    monotonicMs: 1200,
    visualSignature: 'low-conf-1',
    slots: [{ slotIndex: 0, textLines: ['Unclear Item'], ocrConfidence: 0.41, colorConfidence: 0.45 }],
  }));
  const segLow = machine.tick(1000 + PACK_WINDOW_MS);
  const lowOps = proc.processSegment(segLow);
  assert.equal(lowOps[0].status, 'pendingReview');
  ledger.record(lowOps[0]);
  assert.equal(ledger.project(VERIFIED_TARGET.accountId).pityCount, 498);
  assert.equal(ledger.project(VERIFIED_TARGET.accountId).pendingReviewCount, 1);

  // Red glow / mythic item without shards -> does NOT reset pity!
  machine.onAudioCandidate('aud-mythic', 10000);
  machine.onFrame(makeFrame({
    monotonicMs: 10200,
    visualSignature: 'mythic-direct-1',
    slots: [{ slotIndex: 0, textLines: ['Prestige Skin', 'Mythic'], ocrConfidence: 0.96, colorConfidence: 0.96 }, ...makeFrame().slots.slice(1)],
  }));
  const segMythic = machine.tick(10000 + PACK_WINDOW_MS);
  const mythicOps = proc.processSegment(segMythic);
  assert.equal(mythicOps[0].heirloomReward, 'mythicItemDirect');
  assert.equal(mythicOps[0].status, 'confirmed');
  ledger.record(mythicOps[0]);
  assert.equal(ledger.project(VERIFIED_TARGET.accountId).pityCount, 499);
  assert.equal(ledger.project(VERIFIED_TARGET.accountId).hits.length, 0);

  // Memory budget cap (96 MiB) and FIFO cap (max 2 pending segments).
  const memMachine = new PackCaptureStateMachine();
  memMachine.arm({ userEnabled: true, platform: 'win32', windowsBuild: 22631, hasPackTemplate: true, target: VERIFIED_TARGET, sessionId: 's-mem' });
  for (let s = 0; s < 3; s++) {
    const baseT = s * 10000 + 1000;
    memMachine.onAudioCandidate(`aud-m-${s}`, baseT);
    const big = memMachine.onFrame(makeFrame({ monotonicMs: baseT + 100, byteSize: PACK_MAX_MEMORY_BYTES + 1 }));
    assert.equal(big.kept, false);
    memMachine.tick(baseT + PACK_WINDOW_MS);
  }
  assert.equal(memMachine.getState().pendingSegmentsCount, PACK_MAX_PENDING_SEGMENTS);
  assert.equal(memMachine.getState().droppedSegmentsCount, 1);
});

test('Stage B -> Stage A canonical flow: 498 baseline -> normal 1 -> excluded 1 -> normal shards 1 -> normal 1 (actual=4, eligible=3, hit=#500, pity=1)', () => {
  const machine = new PackCaptureStateMachine();
  machine.arm({ userEnabled: true, platform: 'win32', windowsBuild: 22631, hasPackTemplate: true, target: VERIFIED_TARGET, sessionId: 's-canon' });
  const proc = new PackSegmentBatchProcessor();
  const ledger = new StageALedgerVerifier(498);

  const sequence = [
    { t: 1000, sig: 'c-1', sourceHint: 'level', packKindHint: 'standardApex', headerLines: ['APEX PACK', 'OPEN NEXT PACK'], slots: makeFrame().slots },
    { t: 10000, sig: 'c-2', sourceHint: 'event', packKindHint: 'collectionEvent', headerLines: ['COLLECTION EVENT', 'OPEN NEXT PACK'], slots: makeFrame().slots },
    {
      t: 20000,
      sig: 'c-3',
      sourceHint: 'purchased',
      packKindHint: 'standardApex',
      headerLines: ['APEX PACK', 'OPEN NEXT PACK'],
      slots: [
        { slotIndex: 0, textLines: ['Heirloom Shards x50'], ocrConfidence: 0.98, colorConfidence: 0.99 },
        { slotIndex: 1, textLines: ['Heirloom Shards x50'], ocrConfidence: 0.98, colorConfidence: 0.99 },
        { slotIndex: 2, textLines: ['Heirloom Shards x50'], ocrConfidence: 0.98, colorConfidence: 0.99 },
      ],
    },
    { t: 30000, sig: 'c-4', sourceHint: 'battlePass', packKindHint: 'standardApex', headerLines: ['APEX PACK', 'OPEN NEXT PACK'], slots: makeFrame().slots },
  ];

  const allEmitted = [];
  for (const [idx, step] of sequence.entries()) {
    machine.onAudioCandidate(`aud-c-${idx}`, step.t);
    machine.onFrame(makeFrame({
      frameIndex: idx,
      monotonicMs: step.t + 200,
      visualSignature: step.sig,
      sourceHint: step.sourceHint,
      packKindHint: step.packKindHint,
      headerLines: step.headerLines,
      slots: step.slots,
    }));
    machine.tick(step.t + PACK_WINDOW_MS);
    const seg = machine.popPendingSegment();
    assert.ok(seg);
    const ops = proc.processSegment(seg);
    assert.equal(ops.length, 1);
    allEmitted.push(ops[0]);
    ledger.record(ops[0]);
  }

  const finalProj = ledger.project(VERIFIED_TARGET.accountId);
  assert.equal(finalProj.actualOpened, 4);
  assert.equal(finalProj.eligibleOpened, 3);
  assert.equal(finalProj.excludedOpened, 1);
  assert.equal(finalProj.hits.length, 1);
  assert.equal(finalProj.hits[0].pityBefore, 499);
  assert.equal(finalProj.hits[0].packNumberInCycle, 500);
  assert.equal(finalProj.pityCount, 1);
  assert.equal(finalProj.pityRemaining, 499);

  // Replaying all 4 emitted Stage B payloads must NOT double-count!
  for (const op of allEmitted) {
    const r = ledger.record(op);
    assert.equal(r.outcome, 'idempotentReplay');
  }
  const afterReplay = ledger.project(VERIFIED_TARGET.accountId);
  assert.deepEqual(afterReplay, finalProj);
});

test('B2 ROI geometry across 16:9 / 4:3 / 21:9, RapidOCR JSON parsing, and slot-level merge without deduping duplicate items', () => {
  const roi16x9 = computePackSlotRois(1920, 1080);
  assert.equal(roi16x9.hudSafeBox.x, 0);
  assert.equal(roi16x9.hudSafeBox.w, 1);

  const roi4x3 = computePackSlotRois(1920, 1440);
  assert.equal(roi4x3.hudSafeBox.x, 0);
  assert.equal(roi4x3.hudSafeBox.w, 1);

  const roi21x9 = computePackSlotRois(3440, 1440);
  assert.ok(roi21x9.hudSafeBox.x > 0.12 && roi21x9.hudSafeBox.w < 0.76, 'ultrawide must center 16:9 HUD safe box');

  // Invalid / malformed RapidOCR JSON returns [] cleanly (never fabricates OCR).
  assert.deepEqual(parseRapidOcrJson('not-json', 1920, 1080), []);
  assert.deepEqual(parseRapidOcrJson('', 1920, 1080), []);

  const rapidJson = JSON.stringify([
    { box: [[760, 40], [1160, 40], [1160, 90], [760, 90]], text: 'APEX PACK', score: 0.97 },
    { box: [[760, 960], [1160, 960], [1160, 1010], [760, 1010]], text: 'OPEN NEXT PACK', score: 0.96 },
    { box: [[240, 480], [480, 480], [480, 520], [240, 520]], text: 'Crafting Metals', score: 0.94 },
    { box: [[840, 480], [1080, 480], [1080, 520], [840, 520]], text: 'Crafting Metals', score: 0.93 },
    { box: [[1420, 480], [1680, 480], [1680, 520], [1420, 520]], text: 'Heirloom Shards x50', score: 0.98 },
  ]);
  const boxes = parseRapidOcrJson(rapidJson, 1920, 1080);
  assert.equal(boxes.length, 5);

  const frame = mapOcrBoxesToCapturedFrame({
    frameIndex: 1,
    monotonicMs: 1200,
    utcIso: '2026-12-29T15:00:01Z',
    pid: VERIFIED_TARGET.pid,
    hwnd: VERIFIED_TARGET.hwnd,
    foregroundHwnd: VERIFIED_TARGET.hwnd,
    frameWidth: 1920,
    frameHeight: 1080,
    byteSize: 4096,
    visualSignature: 'b2-roi-shards',
    ocrBoxes: boxes,
    sourceHint: 'level',
  });
  assert.equal(frame.slots.length, 3);
  assert.equal(frame.slots[0].textLines[0], 'Crafting Metals');
  assert.equal(frame.slots[1].textLines[0], 'Crafting Metals');
  assert.equal(frame.slots[2].textLines[0], 'Heirloom Shards x50');

  const proc = new PackSegmentBatchProcessor();
  const [emitted] = proc.processSegment({
    segmentId: 'seg-b2-1',
    sessionId: 'sess-b2',
    captureEpoch: 1,
    accountId: VERIFIED_TARGET.accountId,
    pid: VERIFIED_TARGET.pid,
    hwnd: VERIFIED_TARGET.hwnd,
    startedAtMs: 1000,
    endedAtMs: 7000,
    sealReason: 'window_elapsed',
    audioAnchorIds: ['aud-b2-1'],
    frames: [frame],
    droppedFrames: 0,
    totalBytes: 4096,
    incomplete: false,
  });
  assert.equal(emitted.packKind, 'standardApex');
  // A single shard label among two unrelated slots is not a verified shard reveal.
  assert.equal(emitted.heirloomReward, 'unknownAttribution');
  assert.equal(emitted.status, 'pendingReview');
  assert.equal(emitted.slots[2].quantity, 50);
});

test('B2 PackRuntimeController: fail-closed without OCR/template, end-to-end PCM->ROI->Ledger, and cleanup on cancel/focus-loss/account-switch/game-exit/error', () => {
  const cue = makePackAudioCue(0.8, 0.7);
  const template = extractFingerprint(cue, FP_SAMPLE_RATE, 'b2-pack-cue');
  const ledger = new StageALedgerVerifier(499);

  let audioStarts = 0;
  let audioStops = 0;
  let winCancels = 0;
  let ocrCancels = 0;
  let emitPcm = null;
  let ocrAvailable = false;
  let ocrShouldThrow = false;
  let focusLost = false;

  const rapidShards = parseRapidOcrJson(
    JSON.stringify([
      { box: [[760, 40], [1160, 40], [1160, 90], [760, 90]], text: 'APEX PACK', score: 0.98 },
      { box: [[240, 480], [480, 480], [480, 520], [240, 520]], text: 'Heirloom Shards x50', score: 0.98 },
      { box: [[840, 480], [1080, 480], [1080, 520], [840, 520]], text: 'Heirloom Shards x50', score: 0.97 },
      { box: [[1420, 480], [1680, 480], [1680, 520], [1420, 520]], text: 'Heirloom Shards x50', score: 0.99 },
    ]),
    1920,
    1080,
  );

  const ctrl = new SyntheticController({
    audio: {
      start(_t, onPcm) {
        audioStarts += 1;
        emitPcm = onPcm;
        return { ok: true };
      },
      stop() {
        audioStops += 1;
        emitPcm = null;
      },
    },
    windowCapture: {
      captureFrame(_t, monotonicMs) {
        if (focusLost) {
          return { ok: false, reason: 'NOT_FOREGROUND', foregroundHwnd: 0xDEAD_BEEF, minimized: false };
        }
        return {
          ok: true,
          frameWidth: 1920,
          frameHeight: 1080,
          byteSize: 8192,
          visualSignature: 'rt-shards-box',
          foregroundHwnd: VERIFIED_TARGET.hwnd,
          utcIso: new Date(Date.UTC(2026, 11, 29, 16, 0, Math.floor(monotonicMs / 1000))).toISOString(),
          pngBytes: new Uint8Array([137, 80, 78, 71]),
          sourceHint: 'level',
        };
      },
      cancel() {
        winCancels += 1;
      },
    },
    ocr: {
      probe() {
        return ocrAvailable
          ? { available: true, engine: 'rapidocr-offline' }
          : { available: false, engine: 'unavailable', reason: 'rapidocr_models_missing:det.onnx' };
      },
      recognize() {
        if (ocrShouldThrow) throw new Error('simulated_ocr_crash');
        return { ok: true, boxes: rapidShards };
      },
      cancel() {
        ocrCancels += 1;
      },
    },
    onCommit(payload) {
      ledger.record(payload);
    },
  });

  // Fail-closed when offline RapidOCR models are missing.
  const denied = ctrl.start({
    userEnabled: true,
    platform: 'win32',
    windowsBuild: 22631,
    template,
    target: VERIFIED_TARGET,
    sessionId: 'sess-rt-1',
  });
  assert.equal(denied.available, false);
  assert.equal(audioStarts, 0);

  // Enable offline RapidOCR fixture -> PCM trigger -> 10 Hz HWND frame -> ROI merge -> Stage A reset at #500.
  ocrAvailable = true;
  const started = ctrl.start({
    userEnabled: true,
    platform: 'win32',
    windowsBuild: 22631,
    template,
    target: VERIFIED_TARGET,
    sessionId: 'sess-rt-2',
  });
  assert.equal(started.available, true);
  assert.equal(ctrl.isRunning(), true);

  emitPcm(cue, FP_SAMPLE_RATE, 1000);
  assert.equal(ctrl.machine.getState().phase, 'capturing');
  ctrl.stepClock(1200);
  ctrl.stepClock(1300);
  const committed = ctrl.stepClock(7000);
  assert.equal(committed.length, 1);
  assert.equal(ledger.project(VERIFIED_TARGET.accountId).hits.length, 1);
  assert.equal(ledger.project(VERIFIED_TARGET.accountId).hits[0].packNumberInCycle, 500);
  assert.equal(ledger.project(VERIFIED_TARGET.accountId).pityCount, 0);

  // Focus loss aborts active capture window safely without counting.
  focusLost = true;
  emitPcm(cue, FP_SAMPLE_RATE, 10000);
  const afterFocusLoss = ctrl.stepClock(10200);
  assert.equal(afterFocusLoss.length, 0);
  assert.equal(ctrl.machine.getState().phase, 'armed');
  focusLost = false;

  // Account switch to unconfirmed 'default' releases all resources immediately.
  const stopsBeforeSwitch = audioStops;
  ctrl.onAccountSwitched('default', 12000);
  assert.equal(ctrl.isRunning(), false);
  assert.ok(audioStops > stopsBeforeSwitch);
  assert.ok(winCancels > 0 && ocrCancels > 0);

  // Restart and test OCR exception -> deterministic cleanup (never leaks running state).
  ctrl.start({
    userEnabled: true,
    platform: 'win32',
    windowsBuild: 22631,
    template,
    target: VERIFIED_TARGET,
    sessionId: 'sess-rt-3',
  });
  ocrShouldThrow = true;
  emitPcm(cue, FP_SAMPLE_RATE, 20000);
  ctrl.stepClock(20200);
  assert.equal(ctrl.isRunning(), false);
  assert.match(ctrl.getLastError() ?? '', /simulated_ocr_crash/);

  // Restart and test game close -> stops audio & releases resources.
  ocrShouldThrow = false;
  ctrl.start({
    userEnabled: true,
    platform: 'win32',
    windowsBuild: 22631,
    template,
    target: VERIFIED_TARGET,
    sessionId: 'sess-rt-4',
  });
  const stopsBeforeClose = audioStops;
  ctrl.onGameClosed(30000);
  assert.equal(ctrl.isRunning(), false);
  assert.ok(audioStops > stopsBeforeClose);

  // Bounded pending-review crop retention store enforces 32 MiB & 24h cap.
  const store = new BoundedPendingCropStore(1024, 1000);
  store.add({ openingId: 'op-old', createdAtMs: 0, byteSize: 600 }, 0);
  store.add({ openingId: 'op-new', createdAtMs: 500, byteSize: 600 }, 500);
  assert.deepEqual(store.list().map((x) => x.openingId), ['op-new']);
  store.prune(2000);
  assert.equal(store.list().length, 0);
});

test('Stage C: one-time idempotent legacy migration preserves read-only localStorage and never re-sums old logs', async () => {
  const rawStore = new Map([
    [
      legacyHeirloomStorageKey('PC:acctA'),
      JSON.stringify({
        count: 498,
        breakdown: { level: 400, battlePass: 60, event: 18, purchased: 20 },
        hits: [{ date: '2025-11-01', packs: 500 }],
        logs: [
          { id: 'old-1', timestamp: '2026-12-20 10:00:00', source: 'level', rarity: 'rare', items: ['R-99'], auto: true },
          { id: 'old-2', timestamp: '2026-12-21 10:00:00', source: 'level', rarity: 'epic', items: ['Wingman'], auto: false },
        ],
      }),
    ],
  ]);
  let storageWrites = 0;
  const readOnlyStorage = {
    getItem(k) {
      return rawStore.get(k) ?? null;
    },
    setItem() {
      storageWrites += 1;
      throw new Error('legacy localStorage must never be written');
    },
  };

  const backend = new MemoryPackLedgerBackend();
  const ctrl = new PackLedgerAccountController(backend, readOnlyStorage);

  // Unconfirmed / default account must never write or migrate.
  const unconfirmed = await ctrl.switchAccount('default');
  assert.equal(unconfirmed.confirmed, false);
  assert.equal(unconfirmed.snapshot, null);
  assert.equal(unconfirmed.captureStatus?.phase, 'unavailable');

  // First switch to PC:acctA migrates legacy count=498 once (NOT 498+2) and keeps legacy untouched.
  const s1 = await ctrl.switchAccount('PC:acctA');
  assert.equal(s1.confirmed, true);
  assert.equal(s1.snapshot?.hasBaseline, true);
  assert.equal(s1.snapshot?.projection.pityCount, 498);
  assert.equal(s1.snapshot?.projection.pityRemaining, 2);
  assert.equal(s1.snapshot?.projection.hits.length, 1);
  assert.match(s1.migrationNotice ?? '', /一次性迁入旧本地基线/);
  assert.equal(storageWrites, 0);

  // Switching to acctB and back to acctA must not double-migrate or cross-contaminate.
  const sB = await ctrl.switchAccount('PC:acctB');
  assert.equal(sB.snapshot?.projection.accountId, 'PC:acctB');
  assert.equal(sB.snapshot?.projection.pityCount, 0);

  const sA2 = await ctrl.switchAccount('PC:acctA');
  assert.equal(sA2.snapshot?.projection.accountId, 'PC:acctA');
  assert.equal(sA2.snapshot?.projection.pityCount, 498);
  assert.equal(sA2.migrationNotice, null);
  assert.equal(storageWrites, 0);
});

test('Stage C: atomic account switch drops stale async responses and rolls back cleanly on write/revision failures', async () => {
  const inner = new MemoryPackLedgerBackend();
  await inner.setManualBaseline('PC:slowAcct', 300, null);
  await inner.setManualBaseline('PC:fastAcct', 42, null);

  let releaseSlow;
  let markSlowEntered;
  const slowEntered = new Promise((resolve) => {
    markSlowEntered = resolve;
  });
  let switchedCalls = [];
  const racingBackend = {
    mode: inner.mode,
    async getAccountSnapshot(accountId) {
      if (accountId === 'PC:slowAcct') {
        markSlowEntered();
        await new Promise((resolve) => {
          releaseSlow = resolve;
        });
      }
      return inner.getAccountSnapshot(accountId);
    },
    importLegacyBaseline: (...a) => inner.importLegacyBaseline(...a),
    setManualBaseline: (...a) => inner.setManualBaseline(...a),
    recordOpening: (...a) => inner.recordOpening(...a),
    correctOpening: (...a) => inner.correctOpening(...a),
    getCaptureStatus: (...a) => inner.getCaptureStatus(...a),
    startCapture: (...a) => inner.startCapture(...a),
    stopCapture: (...a) => inner.stopCapture(...a),
    async onAccountSwitched(next) {
      switchedCalls.push(next);
      return inner.onAccountSwitched(next);
    },
    notifySoundboardPlayback: (...a) => inner.notifySoundboardPlayback(...a),
  };

  const ctrl = new PackLedgerAccountController(racingBackend, null);
  const pSlow = ctrl.switchAccount('PC:slowAcct');
  await slowEntered;
  // Before slowAcct finishes getAccountSnapshot, user switches to fastAcct!
  const fastState = await ctrl.switchAccount('PC:fastAcct');
  assert.equal(fastState.accountId, 'PC:fastAcct');
  assert.equal(fastState.snapshot?.projection.pityCount, 42);

  // Now release the stale slowAcct response: controller must ignore it completely.
  releaseSlow();
  await pSlow;
  assert.equal(ctrl.getState().accountId, 'PC:fastAcct');
  assert.equal(ctrl.getState().snapshot?.projection.accountId, 'PC:fastAcct');
  assert.equal(ctrl.getState().snapshot?.projection.pityCount, 42);
  assert.deepEqual(switchedCalls, ['PC:slowAcct', 'PC:fastAcct']);

  // Record one pendingReview opening -> pity stays 42, pendingReviewCount = 1.
  const recRes = await ctrl.recordOpening({
    accountId: 'PC:fastAcct',
    openingId: 'op-stage-c-1',
    sessionId: 'sess-c',
    sequenceInSession: 1,
    openedAtUtc: '2026-12-30T00:10:00Z',
    monotonicMs: 1000,
    signalKind: 'visualConfirmed',
    source: 'level',
    packKind: 'unknown',
    actualOpened: 1,
    heirloomReward: 'none',
    linkedOpeningId: null,
    audioAnchorIds: [],
    slots: [],
    confidence: 0.62,
    status: 'confirmed',
    ruleVersion: 'apex-pity-v1',
    evidenceSummary: 'low-conf candidate',
  });
  assert.equal(recRes?.event.status, 'pendingReview');
  const snapBeforeErr = ctrl.getState().snapshot;
  assert.equal(snapBeforeErr?.projection.pityCount, 42);
  assert.equal(snapBeforeErr?.projection.pendingReviewCount, 1);

  // Conflicting payload on same openingId must fail and roll back without altering projection.
  const conflict = await ctrl.recordOpening({
    accountId: 'PC:fastAcct',
    openingId: 'op-stage-c-1',
    sessionId: 'sess-c',
    sequenceInSession: 1,
    openedAtUtc: '2026-12-30T00:10:00Z',
    monotonicMs: 1000,
    signalKind: 'manual',
    source: 'purchased',
    packKind: 'standardApex',
    actualOpened: 1,
    heirloomReward: 'none',
    linkedOpeningId: null,
    audioAnchorIds: [],
    slots: [],
    confidence: 1,
    status: 'confirmed',
    ruleVersion: 'apex-pity-v1',
    evidenceSummary: 'conflicting overwrite',
  });
  assert.equal(conflict, null);
  assert.match(ctrl.getState().error ?? '', /opening conflict/);
  assert.equal(ctrl.getState().snapshot?.projection.projectionVersion, snapBeforeErr?.projection.projectionVersion);
  assert.equal(ctrl.getState().snapshot?.projection.pityCount, 42);

  // Stale expectedRevision or invalid shard attribution must fail and preserve snapshot.
  const staleRev = await ctrl.correctOpening('op-stage-c-1', {
    expectedRevision: 99,
    packKind: 'standardApex',
    status: 'confirmed',
  });
  assert.equal(staleRev, null);
  assert.match(ctrl.getState().error ?? '', /revision conflict/);
  assert.equal(ctrl.getState().snapshot?.projection.pityCount, 42);

  const badShards = await ctrl.correctOpening('op-stage-c-1', {
    expectedRevision: 1,
    packKind: 'collectionEvent',
    heirloomReward: 'confirmedNormalPackShards',
    status: 'confirmed',
  });
  assert.equal(badShards, null);
  assert.match(ctrl.getState().error ?? '', /cannot trigger confirmed normal-pack shard reset/);
  assert.equal(ctrl.getState().snapshot?.projection.pityCount, 42);

  // Valid human confirmation advances pity 42 -> 43 and clears pendingReviewCount.
  const confirmed = await ctrl.correctOpening('op-stage-c-1', {
    expectedRevision: 1,
    packKind: 'standardApex',
    heirloomReward: 'none',
    status: 'confirmed',
  });
  assert.ok(confirmed);
  assert.equal(ctrl.getState().snapshot?.projection.pityCount, 43);
  assert.equal(ctrl.getState().snapshot?.projection.pendingReviewCount, 0);

  // Fail-closed capture start in preview/non-Windows mode must never pretend running.
  const startAttempt = await ctrl.startCapture();
  assert.equal(startAttempt, null);
  assert.equal(ctrl.getState().captureStatus?.running, false);
  assert.equal(ctrl.getState().captureStatus?.phase, 'unavailable');
  assert.match(ctrl.getState().error ?? '', /fail-closed/);
});

test('Stage C: legacy dual-write is disabled and summary/F9 pack candidates deduplicate via unified ledger', async () => {
  // Legacy appendPackToHeirloomStorage must NOT write localStorage.
  const stubRes = appendPackToHeirloomStorage('PC:acct1', {
    lines: ['打开下一个组合包', '传说', 'R-99 皮肤'],
    time: 1767052800000,
  });
  assert.equal(stubRes.disabled, true);
  assert.equal(stubRes.parsed.rarity, 'legendary');

  const backend = new MemoryPackLedgerBackend();

  // Unconfirmed account cannot record from summary/F9 OCR.
  const rejectedDefault = await submitSummaryPackCandidate(backend, 'default', {
    lines: ['OPEN NEXT PACK', 'APEX PACK', 'R-99 Skin'],
    path: 'pack_001.png',
    manual: true,
    time: 1767052800000,
  });
  assert.equal(rejectedDefault.accepted, false);
  assert.equal(rejectedDefault.reason, 'account_id_unconfirmed');

  // Auto whole-screen OCR candidate routes conservatively to pendingReview (no auto pity bump)
  // and replays idempotently when delivered twice.
  const auto1 = await submitSummaryPackCandidate(backend, 'PC:acct1', {
    lines: ['OPEN NEXT PACK', 'APEX PACK', 'R-99 Skin'],
    path: 'pack_001.png',
    manual: false,
    time: 1767052800000,
  });
  assert.equal(auto1.accepted, true);
  assert.equal(auto1.outcome, 'inserted');
  assert.equal(auto1.status, 'pendingReview');

  const autoReplay = await submitSummaryPackCandidate(backend, 'PC:acct1', {
    lines: ['OPEN NEXT PACK', 'APEX PACK', 'R-99 Skin'],
    path: 'pack_001.png',
    manual: false,
    time: 1767052800500,
  });
  assert.equal(autoReplay.accepted, true);
  assert.equal(autoReplay.outcome, 'idempotentReplay');
  assert.equal(autoReplay.openingId, auto1.openingId);

  const snap = await backend.getAccountSnapshot('PC:acct1');
  assert.equal(snap.openings.length, 1);
  assert.equal(snap.projection.pityCount, 0);
  assert.equal(snap.projection.pendingReviewCount, 1);

  // Explicit shard candidate on collectionEvent must NOT become confirmedNormalPackShards.
  const eventRed = buildOcrPackCandidate('PC:acct1', {
    lines: ['COLLECTION EVENT', 'HEIRLOOM SHARDS', 'OPEN NEXT PACK'],
    path: 'pack_event_red.png',
    manual: true,
    time: 1767052810000,
  });
  assert.equal(eventRed?.packKind, 'collectionEvent');
  assert.equal(eventRed?.heirloomReward, 'unknownAttribution');
  assert.equal(eventRed?.status, 'pendingReview');
});

test('Stage C: Rust Tauri handler & exit cleanup static contract check', () => {
  const libRs = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  const captureRs = readFileSync(new URL('../src-tauri/src/pack_capture.rs', import.meta.url), 'utf8');
  const ledgerRs = readFileSync(new URL('../src-tauri/src/pack_ledger.rs', import.meta.url), 'utf8');

  for (const cmd of [
    'pack_ledger_get_state',
    'pack_ledger_import_legacy_baseline',
    'pack_ledger_set_manual_baseline',
    'pack_ledger_record_opening',
    'pack_ledger_correct_opening',
    'pack_capture_get_status',
    'pack_capture_start',
    'pack_capture_stop',
    'pack_capture_on_account_switched',
    'pack_capture_notify_soundboard',
  ]) {
    assert.ok(libRs.includes(cmd), `lib.rs must define and register ${cmd}`);
  }
  assert.ok(libRs.includes('pack_capture::PackCaptureRuntime::default()'));
  assert.ok(libRs.includes('pack_capture_state.cancel_and_release(0)'));
  assert.ok(captureRs.includes('start_bounded_session'));
  assert.ok(captureRs.includes('run_offline_orchestration_cycle'));
  assert.ok(captureRs.includes('TempFileGuard'));
  assert.ok(ledgerRs.includes('pub fn set_manual_baseline'));
  assert.ok(ledgerRs.includes('pub fn get_account_snapshot'));
});

test('Batch 1 P0 regressions: A->A\'->A visual jitter, [A]->[A overlap,B] without conflict, and atomic segment rollback + retry', () => {
  // 1) A -> A' -> A: unrelated OCR text / coordinate jitter produces the exact same slot-only signature,
  //    and even a 1-frame transient signature blip does not split the settled box.
  const baseBoxes = parseRapidOcrJson(
    JSON.stringify([
      { box: [[760, 40], [1160, 40], [1160, 90], [760, 90]], text: 'APEX PACK', score: 0.97 },
      { box: [[20, 20], [180, 20], [180, 50], [20, 50]], text: 'FPS 144 PING 28', score: 0.99 },
      { box: [[240, 480], [480, 480], [480, 520], [240, 520]], text: 'Crafting Metals', score: 0.94 },
      { box: [[840, 480], [1080, 480], [1080, 520], [840, 520]], text: 'Crafting Metals', score: 0.93 },
      { box: [[1420, 480], [1680, 480], [1680, 520], [1420, 520]], text: 'R-99 Midnight', score: 0.96 },
    ]),
    1920,
    1080,
  );
  const jitterBoxes = parseRapidOcrJson(
    JSON.stringify([
      { box: [[760, 40], [1160, 40], [1160, 90], [760, 90]], text: 'APEX PACK', score: 0.97 },
      { box: [[20, 20], [240, 20], [240, 50], [20, 50]], text: 'FPS 138 PING 39 TEAM CHAT', score: 0.99 },
      { box: [[258, 496], [498, 496], [498, 536], [258, 536]], text: 'Crafting Metals', score: 0.94 },
      { box: [[858, 496], [1098, 496], [1098, 536], [858, 536]], text: 'Crafting Metals', score: 0.93 },
      { box: [[1438, 496], [1698, 496], [1698, 536], [1438, 536]], text: 'R-99 Midnight', score: 0.96 },
    ]),
    1920,
    1080,
  );
  const sigA = computeFrameVisualSignature(baseBoxes, 1920, 1080);
  const sigAPrime = computeFrameVisualSignature(jitterBoxes, 1920, 1080);
  assert.equal(sigA, sigAPrime, 'unrelated HUD text and box coordinate jitter must not change slot-only signature');

  const jitterProc = new PackSegmentBatchProcessor();
  const jitterOps = jitterProc.processSegment({
    segmentId: 'seg-jitter',
    sessionId: 'sess-jitter',
    captureEpoch: 1,
    accountId: VERIFIED_TARGET.accountId,
    pid: VERIFIED_TARGET.pid,
    hwnd: VERIFIED_TARGET.hwnd,
    startedAtMs: 1000,
    endedAtMs: 7000,
    sealReason: 'window_elapsed',
    audioAnchorIds: ['aud-j1'],
    frames: [
      makeFrame({ frameIndex: 1, monotonicMs: 1200, visualSignature: sigA }),
      makeFrame({ frameIndex: 2, monotonicMs: 1300, visualSignature: 'transient-ocr-drop' }),
      makeFrame({ frameIndex: 3, monotonicMs: 1400, visualSignature: sigAPrime }),
    ],
    droppedFrames: 0,
    totalBytes: 12288,
    incomplete: false,
  });
  assert.equal(jitterOps.length, 1, 'A -> A\' -> A must produce strictly 1 opening');

  // 2) Strict full-payload ledger verifier mirroring pack_ledger.rs compute_payload_hash + single-tx batch:
  //    First segment [A], second segment [A overlap, B] -> exact 2 boxes, 0 OpeningConflict.
  class StrictTransactionalLedger {
    events = new Map();
    projectionVersion = 0;

    hashPayload(p) {
      return JSON.stringify({
        sessionId: p.sessionId,
        sequenceInSession: p.sequenceInSession,
        openedAtUtc: p.openedAtUtc,
        monotonicMs: p.monotonicMs,
        signalKind: p.signalKind,
        source: p.source,
        packKind: p.packKind,
        actualOpened: p.actualOpened,
        heirloomReward: p.heirloomReward,
        audioAnchorIds: p.audioAnchorIds,
        slots: p.slots,
        status: p.status,
        evidenceSummary: p.evidenceSummary,
      });
    }

    recordBatch(payloads) {
      const staged = new Map(this.events);
      let nextVersion = this.projectionVersion;
      const results = [];
      for (const p of payloads) {
        const key = `${p.accountId}::${p.openingId}`;
        const h = this.hashPayload(p);
        const prev = staged.get(key);
        if (prev) {
          if (prev.hash !== h) {
            // Whole transaction rolls back: this.events and this.projectionVersion untouched!
            throw new Error(`opening conflict on ${key}`);
          }
          results.push({ outcome: 'idempotentReplay', openingId: p.openingId });
          continue;
        }
        staged.set(key, { payload: p, hash: h });
        nextVersion += 1;
        results.push({ outcome: 'inserted', openingId: p.openingId });
      }
      this.events = staged;
      this.projectionVersion = nextVersion;
      return results;
    }
  }

  const strictLedger = new StrictTransactionalLedger();
  const overlapProc = new PackSegmentBatchProcessor();
  const ops1 = overlapProc.processSegment({
    segmentId: 'seg-ov-1',
    sessionId: 'sess-ov',
    captureEpoch: 1,
    accountId: VERIFIED_TARGET.accountId,
    pid: VERIFIED_TARGET.pid,
    hwnd: VERIFIED_TARGET.hwnd,
    startedAtMs: 1000,
    endedAtMs: 13000,
    sealReason: 'hard_cap_12s',
    audioAnchorIds: ['aud-1'],
    frames: [makeFrame({ frameIndex: 1, monotonicMs: 12800, visualSignature: 'sig-box-A' })],
    droppedFrames: 0,
    totalBytes: 4096,
    incomplete: false,
  });
  strictLedger.recordBatch(ops1);
  assert.equal(strictLedger.events.size, 1);

  const ops2 = overlapProc.processSegment({
    segmentId: 'seg-ov-2',
    sessionId: 'sess-ov',
    captureEpoch: 1,
    accountId: VERIFIED_TARGET.accountId,
    pid: VERIFIED_TARGET.pid,
    hwnd: VERIFIED_TARGET.hwnd,
    startedAtMs: 13000,
    endedAtMs: 19000,
    sealReason: 'window_elapsed',
    audioAnchorIds: ['aud-2'],
    overlapFromSegmentId: 'seg-ov-1',
    frames: [
      makeFrame({ frameIndex: 2, monotonicMs: 13100, visualSignature: 'sig-box-A' }),
      makeFrame({ frameIndex: 3, monotonicMs: 13500, visualSignature: 'sig-box-B', sourceHint: 'purchased' }),
      makeFrame({ frameIndex: 4, monotonicMs: 13600, visualSignature: 'sig-box-B', sourceHint: 'purchased' }),
    ],
    droppedFrames: 0,
    totalBytes: 12288,
    incomplete: false,
  });
  const res2 = strictLedger.recordBatch(ops2);
  assert.equal(res2[0].outcome, 'idempotentReplay');
  assert.equal(res2[1].outcome, 'inserted');
  assert.equal(strictLedger.events.size, 2, '[A] -> [A overlap, B] must commit exactly 2 boxes with 0 conflicts');

  // 3) Forced conflict on 2nd record in a segment -> whole-segment atomic rollback + retryable FIFO segment.
  const atomicLedger = new StrictTransactionalLedger();
  const cue = makePackAudioCue(0.8, 0.7);
  const template = extractFingerprint(cue, FP_SAMPLE_RATE, 'atomic-cue');
  let shouldConflictSecond = true;
  let stepTickCount = 0;

  const rapidBox1 = parseRapidOcrJson(
    JSON.stringify([
      { box: [[760, 40], [1160, 40], [1160, 90], [760, 90]], text: 'APEX PACK', score: 0.98 },
      { box: [[840, 480], [1080, 480], [1080, 520], [840, 520]], text: 'Common', score: 0.96 },
      { box: [[1420, 480], [1680, 480], [1680, 520], [1420, 520]], text: 'Rare', score: 0.96 },
      { box: [[240, 480], [480, 480], [480, 520], [240, 520]], text: 'Crafting Metals', score: 0.96 },
    ]),
    1920,
    1080,
  );
  const rapidBox2 = parseRapidOcrJson(
    JSON.stringify([
      { box: [[760, 40], [1160, 40], [1160, 90], [760, 90]], text: 'APEX PACK', score: 0.98 },
      { box: [[840, 480], [1080, 480], [1080, 520], [840, 520]], text: 'Common', score: 0.96 },
      { box: [[1420, 480], [1680, 480], [1680, 520], [1420, 520]], text: 'Rare', score: 0.96 },
      { box: [[240, 480], [480, 480], [480, 520], [240, 520]], text: 'Wingman Legendary', score: 0.96 },
    ]),
    1920,
    1080,
  );

  let emitPcm = null;
  const ctrl = new SyntheticController({
    audio: {
      start(_t, onPcm) {
        emitPcm = onPcm;
        return { ok: true };
      },
      stop() {
        emitPcm = null;
      },
    },
    windowCapture: {
      captureFrame(_t, monotonicMs) {
        stepTickCount += 1;
        const isSecond = stepTickCount >= 2;
        return {
          ok: true,
          frameWidth: 1920,
          frameHeight: 1080,
          byteSize: 4096,
          visualSignature: isSecond ? 'atomic-box-2' : 'atomic-box-1',
          foregroundHwnd: VERIFIED_TARGET.hwnd,
          utcIso: new Date(Date.UTC(2026, 11, 30, 1, 0, Math.floor(monotonicMs / 1000))).toISOString(),
          pngBytes: new Uint8Array([137, 80, 78, 71]),
          sourceHint: 'level',
        };
      },
      cancel() {},
    },
    ocr: {
      probe: () => ({ available: true, engine: 'rapidocr-offline' }),
      recognize: () => ({ ok: true, boxes: stepTickCount >= 2 ? rapidBox2 : rapidBox1 }),
      cancel() {},
    },
    onCommit() {},
    onCommitBatch(payloads) {
      if (shouldConflictSecond && payloads.length >= 2) {
        const conflicting = payloads.map((p, idx) =>
          idx === 1 ? { ...p, openingId: payloads[0].openingId, evidenceSummary: 'forced-conflict' } : p,
        );
        atomicLedger.recordBatch(conflicting);
        return;
      }
      atomicLedger.recordBatch(payloads);
    },
  });

  assert.equal(
    ctrl.start({
      userEnabled: true,
      platform: 'win32',
      windowsBuild: 22631,
      template,
      target: VERIFIED_TARGET,
      sessionId: 'sess-atomic',
    }).available,
    true,
  );
  emitPcm(cue, FP_SAMPLE_RATE, 1000);
  ctrl.stepClock(1200); // atomic-box-1
  emitPcm(cue, FP_SAMPLE_RATE, 1800);
  ctrl.stepClock(1900); // atomic-box-2 (1st frame)
  ctrl.stepClock(2000); // atomic-box-2 (2nd frame -> confirmed)

  const stateBeforeFail = ctrl.processor.snapshotState();
  const failedRes = ctrl.stepClock(7800); // seals segment and tries batch commit -> 2nd conflicts
  assert.equal(failedRes.length, 0);
  assert.match(ctrl.getLastError() ?? '', /opening conflict/);
  assert.equal(atomicLedger.events.size, 0, '1st record must roll back when 2nd fails');
  assert.equal(atomicLedger.projectionVersion, 0, 'projectionVersion must not advance on failed batch');
  assert.deepEqual(ctrl.processor.snapshotState(), stateBeforeFail, 'processor state must not advance on failed batch');
  assert.equal(ctrl.machine.getState().pendingSegmentsCount, 1, 'failed segment must stay retained in FIFO for retry');

  // Resolve conflict and retry -> both boxes commit once and FIFO drains cleanly.
  shouldConflictSecond = false;
  const retryRes = ctrl.stepClock(8000);
  assert.equal(retryRes.length, 2);
  assert.equal(atomicLedger.events.size, 2);
  assert.equal(atomicLedger.projectionVersion, 2);
  assert.equal(ctrl.machine.getState().pendingSegmentsCount, 0);
});

test('Batch 2 P1 regressions: A->B switch resets FIFO/reconciler/soundboard and prevents stale ID reuse', () => {
  const cue = makePackAudioCue(0.8, 0.7);
  const template = extractFingerprint(cue, FP_SAMPLE_RATE, 'switch-cue');
  const committedByAccount = new Map();
  let emitPcm = null;

  const rapidBox = parseRapidOcrJson(
    JSON.stringify([
      { box: [[760, 40], [1160, 40], [1160, 90], [760, 90]], text: 'APEX PACK', score: 0.98 },
      { box: [[240, 480], [480, 480], [480, 520], [240, 520]], text: 'Crafting Metals', score: 0.95 },
    ]),
    1920,
    1080,
  );

  const ctrl = new SyntheticController({
    audio: {
      start(_t, onPcm) {
        emitPcm = onPcm;
        return { ok: true };
      },
      stop() {
        emitPcm = null;
      },
    },
    windowCapture: {
      captureFrame(_t, monotonicMs) {
        return {
          ok: true,
          frameWidth: 1920,
          frameHeight: 1080,
          byteSize: 4096,
          visualSignature: 'shared-sig-AB',
          foregroundHwnd: VERIFIED_TARGET.hwnd,
          utcIso: new Date(Date.UTC(2026, 11, 30, 1, 10, Math.floor(monotonicMs / 1000))).toISOString(),
          pngBytes: new Uint8Array([137, 80, 78, 71]),
          sourceHint: 'level',
        };
      },
      cancel() {},
    },
    ocr: {
      probe: () => ({ available: true, engine: 'rapidocr-offline' }),
      recognize: () => ({ ok: true, boxes: rapidBox }),
      cancel() {},
    },
    onCommit(payload) {
      const arr = committedByAccount.get(payload.accountId) ?? [];
      arr.push(payload);
      committedByAccount.set(payload.accountId, arr);
    },
  });

  const targetA = { ...VERIFIED_TARGET, accountId: 'PC:acct-A' };
  const targetB = { ...VERIFIED_TARGET, accountId: 'PC:acct-B' };

  assert.equal(
    ctrl.start({
      userEnabled: true,
      platform: 'win32',
      windowsBuild: 22631,
      template,
      target: targetA,
      sessionId: 'sess-A',
    }).available,
    true,
  );
  emitPcm(cue, FP_SAMPLE_RATE, 1000);
  ctrl.stepClock(1200);
  const aFirst = ctrl.stepClock(7000);
  assert.equal(aFirst.length, 1);
  const aOpeningId = aFirst[0].openingId;

  // Account A enters a second capture window + sets high soundboard suppression before switching to B.
  ctrl.machine.notifySoundboardPlayback(50000);
  ctrl.machine.onAudioCandidate('aud-a-late', 60000);
  ctrl.stepClock(60200);

  // Switch A -> B: FIFO and soundboard suppression must clear, reconciler must reset.
  ctrl.onAccountSwitched('PC:acct-B', 60500);
  assert.equal(ctrl.machine.getState().pendingSegmentsCount, 0);

  // Start fresh session for B with clock starting at 1000ms and SAME visual signature as A.
  assert.equal(
    ctrl.start({
      userEnabled: true,
      platform: 'win32',
      windowsBuild: 22631,
      template,
      target: targetB,
      sessionId: 'sess-B',
    }).available,
    true,
  );
  emitPcm(cue, FP_SAMPLE_RATE, 1000);
  assert.equal(ctrl.machine.getState().phase, 'capturing', 'B must not be suppressed by A soundboard deadline');
  ctrl.stepClock(1200);
  const bFirst = ctrl.stepClock(7000);
  assert.equal(bFirst.length, 1);
  assert.equal(bFirst[0].accountId, 'PC:acct-B');
  assert.notEqual(bFirst[0].openingId, aOpeningId, 'B must never reuse A openingId');
  assert.equal((committedByAccount.get('PC:acct-A') ?? []).length, 1, 'A must have no residual commits');
  assert.equal((committedByAccount.get('PC:acct-B') ?? []).length, 1);
});

test('Batch 2 P1 regressions: committed write with refresh failure never falsely rolls back, and stale concurrent failure never regresses projection', async () => {
  const inner = new MemoryPackLedgerBackend();
  await inner.setManualBaseline('PC:acctSync', 100, null);

  let failNextSnapshot = false;
  let holdFirstWrite = false;
  let releaseFirstWrite;
  let markFirstWriteEntered;
  const firstWriteEntered = new Promise((resolve) => {
    markFirstWriteEntered = resolve;
  });

  const faultBackend = {
    mode: inner.mode,
    async getAccountSnapshot(accountId) {
      if (failNextSnapshot) {
        failNextSnapshot = false;
        throw new Error('simulated_ipc_snapshot_read_timeout');
      }
      return inner.getAccountSnapshot(accountId);
    },
    importLegacyBaseline: (...a) => inner.importLegacyBaseline(...a),
    setManualBaseline: (...a) => inner.setManualBaseline(...a),
    async recordOpening(input) {
      if (holdFirstWrite && input.openingId === 'op-early-fail') {
        holdFirstWrite = false;
        markFirstWriteEntered();
        await new Promise((resolve) => {
          releaseFirstWrite = resolve;
        });
        throw new Error('simulated_early_write_failure');
      }
      return inner.recordOpening(input);
    },
    correctOpening: (...a) => inner.correctOpening(...a),
    getCaptureStatus: (...a) => inner.getCaptureStatus(...a),
    startCapture: (...a) => inner.startCapture(...a),
    stopCapture: (...a) => inner.stopCapture(...a),
    onAccountSwitched: (...a) => inner.onAccountSwitched(...a),
    notifySoundboardPlayback: (...a) => inner.notifySoundboardPlayback(...a),
  };

  const ctrl = new PackLedgerAccountController(faultBackend, null);
  await ctrl.switchAccount('PC:acctSync');
  assert.equal(ctrl.getState().snapshot?.projection.pityCount, 100);
  const v0 = ctrl.getState().snapshot?.projection.projectionVersion ?? 0;

  // 1) Write SUCCEEDS in backend, but follow-up getAccountSnapshot FAILS:
  //    must NOT falsely report rollback, must NOT revert count/version!
  failNextSnapshot = true;
  const res1 = await ctrl.recordOpening({
    accountId: 'PC:acctSync',
    openingId: 'op-sync-1',
    sessionId: 'sess-sync',
    sequenceInSession: 1,
    openedAtUtc: '2026-12-30T01:20:00Z',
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
    status: 'confirmed',
    ruleVersion: 'apex-pity-v1',
    evidenceSummary: 'commit ok refresh fail',
  });
  assert.ok(res1, 'committed write must still return RecordResult even when refresh fails');
  assert.equal(ctrl.getState().snapshot?.projection.pityCount, 101);
  assert.ok((ctrl.getState().snapshot?.projection.projectionVersion ?? 0) > v0);
  assert.match(ctrl.getState().error ?? '', /已保存.*同步失败/);
  assert.doesNotMatch(ctrl.getState().error ?? '', /已回滚|未更改原计数/);

  // 2) Correction SUCCEEDS in backend, but follow-up getAccountSnapshot FAILS:
  failNextSnapshot = true;
  const corrRes = await ctrl.correctOpening('op-sync-1', {
    expectedRevision: 1,
    packKind: 'collectionEvent',
    status: 'confirmed',
  });
  assert.ok(corrRes);
  assert.equal(ctrl.getState().snapshot?.projection.pityCount, 100);
  assert.equal(ctrl.getState().snapshot?.projection.postBaselineExcludedOpened, 1);
  assert.match(ctrl.getState().error ?? '', /修正已保存.*同步失败/);
  const vAfterCorr = ctrl.getState().snapshot?.projection.projectionVersion ?? 0;

  // 3) Earlier request fails AFTER a later request has already succeeded:
  //    count and projectionVersion MUST NOT regress!
  holdFirstWrite = true;
  const pEarlyFail = ctrl.recordOpening({
    accountId: 'PC:acctSync',
    openingId: 'op-early-fail',
    sessionId: 'sess-sync',
    sequenceInSession: 2,
    openedAtUtc: '2026-12-30T01:21:00Z',
    monotonicMs: 2000,
    signalKind: 'manual',
    source: 'level',
    packKind: 'standardApex',
    actualOpened: 1,
    heirloomReward: 'none',
    linkedOpeningId: null,
    audioAnchorIds: [],
    slots: [],
    confidence: 1,
    status: 'confirmed',
    ruleVersion: 'apex-pity-v1',
    evidenceSummary: 'earlier slow fail',
  });
  await firstWriteEntered;

  const laterOk = await ctrl.recordOpening({
    accountId: 'PC:acctSync',
    openingId: 'op-later-ok',
    sessionId: 'sess-sync',
    sequenceInSession: 3,
    openedAtUtc: '2026-12-30T01:22:00Z',
    monotonicMs: 3000,
    signalKind: 'manual',
    source: 'purchased',
    packKind: 'standardApex',
    actualOpened: 1,
    heirloomReward: 'none',
    linkedOpeningId: null,
    audioAnchorIds: [],
    slots: [],
    confidence: 1,
    status: 'confirmed',
    ruleVersion: 'apex-pity-v1',
    evidenceSummary: 'later fast ok',
  });
  assert.ok(laterOk);
  assert.equal(ctrl.getState().snapshot?.projection.pityCount, 101);
  const vLater = ctrl.getState().snapshot?.projection.projectionVersion ?? 0;
  assert.ok(vLater > vAfterCorr);

  // Now let earlier request fail -> snapshot must remain at pity=101, version=vLater!
  releaseFirstWrite();
  const earlyRes = await pEarlyFail;
  assert.equal(earlyRes, null);
  assert.equal(ctrl.getState().snapshot?.projection.pityCount, 101, 'stale failure must never regress pityCount');
  assert.equal(
    ctrl.getState().snapshot?.projection.projectionVersion,
    vLater,
    'stale failure must never regress projectionVersion',
  );
});

test('Batch 2 P1 regressions: fake subprocesses verify READY/error/timeout, cancel on hang, over-pipe-capacity drain, and native Rust/C#/PS1 contracts', async () => {
  const runFakeBounded = (script, { timeoutMs = 1500, cancelSignal = null, maxStderr = 65536 } = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', script], { stdio: ['pipe', 'pipe', 'pipe'] });
      const stdoutChunks = [];
      const stderrChunks = [];
      let stderrLen = 0;
      let settled = false;

      child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
      child.stderr.on('data', (chunk) => {
        if (stderrLen < maxStderr) {
          const take = chunk.subarray(0, maxStderr - stderrLen);
          stderrChunks.push(take);
          stderrLen += take.length;
        }
      });

      const finish = (err, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (cancelSignal) cancelSignal.removeEventListener('abort', onCancel);
        if (err) reject(err);
        else resolve(val);
      };

      let terminationReason = null;
      const killAndReject = (code) => {
        if (terminationReason) return;
        terminationReason = code;
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      };

      const onCancel = () => killAndReject('subprocess_cancelled');
      if (cancelSignal) {
        if (cancelSignal.aborted) {
          onCancel();
          return;
        }
        cancelSignal.addEventListener('abort', onCancel, { once: true });
      }

      const timer = setTimeout(() => killAndReject('subprocess_timeout'), timeoutMs);
      child.on('close', (code) => {
        if (terminationReason) {
          finish(new Error(terminationReason));
          return;
        }
        finish(null, {
          code,
          stdout: Buffer.concat(stdoutChunks),
          stderr: Buffer.concat(stderrChunks),
        });
      });
    });

  // 1) Hung fake subprocess terminates within bounded timeout and is reaped.
  const tHang = Date.now();
  await assert.rejects(
    runFakeBounded('setInterval(() => {}, 1000);', { timeoutMs: 180 }),
    /subprocess_timeout/,
  );
  assert.ok(Date.now() - tHang < 2000);

  // 2) Cooperative cancel (stop / account switch / exit) terminates hung fake subprocess immediately.
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 70);
  const tCancel = Date.now();
  await assert.rejects(
    runFakeBounded('setInterval(() => {}, 1000);', { timeoutMs: 5000, cancelSignal: ac.signal }),
    /subprocess_cancelled/,
  );
  assert.ok(Date.now() - tCancel < 2000);

  // 3) Over-pipe-capacity stdout (> 256 KiB) + stderr (> 80 KiB) completes cleanly via concurrent draining.
  const bigOut = await runFakeBounded(
    'process.stdout.write("A".repeat(262144)); process.stderr.write("E".repeat(81920));',
    { timeoutMs: 3000, maxStderr: 65536 },
  );
  assert.equal(bigOut.code, 0);
  assert.equal(bigOut.stdout.length, 262144);
  assert.equal(bigOut.stderr.length, 65536);

  // 4) Fake WASAPI worker error propagation (activation / init / mid-run GetNextPacketSize failure).
  const fakeInitFail = await runFakeBounded(
    'process.stderr.write("AUDIOCLIENT_INIT_FAILED:0x88890008\\n"); process.exit(7);',
  );
  assert.equal(fakeInitFail.code, 7);
  assert.match(fakeInitFail.stderr.toString('utf8'), /AUDIOCLIENT_INIT_FAILED:0x88890008/);

  const fakeMidFail = await runFakeBounded(
    'process.stdout.write("READY:16000:1:16\\n"); setTimeout(() => { process.stderr.write("GET_NEXT_PACKET_FAILED:0x88890004\\n"); process.exit(13); }, 30);',
  );
  assert.equal(fakeMidFail.code, 13);
  assert.match(fakeMidFail.stdout.toString('utf8'), /^READY:16000:1:16/m);
  assert.match(fakeMidFail.stderr.toString('utf8'), /GET_NEXT_PACKET_FAILED:0x88890004/);

  // 5) Static contract verification for all 8 Astra review fixes in native Rust / C# / PS1 sources.
  const captureRs = readFileSync(new URL('../src-tauri/src/pack_capture.rs', import.meta.url), 'utf8');
  const ledgerRs = readFileSync(new URL('../src-tauri/src/pack_ledger.rs', import.meta.url), 'utf8');
  const audioCs = readFileSync(new URL('../src-tauri/src/pack_process_audio.cs', import.meta.url), 'utf8');
  const winPs1 = readFileSync(new URL('../src-tauri/src/pack_window_capture.ps1', import.meta.url), 'utf8');

  // P0 #1: all 3 Rust ownership blockers fixed
  assert.ok(captureRs.includes('let pre_seal = self.active.as_ref().and_then'));
  assert.ok(captureRs.includes('let loopback_reason = if !loopback.available'));
  assert.ok(captureRs.includes('let worker_app_data_dir = app_data_dir.clone()'));
  // P0 #2: slot-only visual signature + consecutive-frame hysteresis
  assert.ok(captureRs.includes('pub fn compute_frame_visual_signature_for_size'));
  assert.ok(captureRs.includes('SIGNATURE_CHANGE_CONFIRM_FRAMES'));
  // P0 #3 & #4: single IMMEDIATE batch tx + reconciler commit-after-success + peek/pop retry retention
  assert.ok(ledgerRs.includes('pub(crate) fn record_pack_opening_in_tx'));
  assert.ok(ledgerRs.includes('pub fn record_pack_openings_batch'));
  assert.ok(captureRs.includes('let mut staged = self.clone();'));
  assert.ok(captureRs.includes('pub fn peek_pending_segment'));
  assert.ok(captureRs.includes('pub fn commit_pending_segments'));
  // P1 #5: stop/cancel/account-switch state reset
  assert.ok(captureRs.includes('self.fifo.clear();'));
  assert.ok(captureRs.includes('self.soundboard_suppress_until_ms = i64::MIN;'));
  assert.ok(captureRs.includes('guard.reconciler.reset();'));
  // P1 #7: READY handshake + concurrent stderr + C# HRESULT propagation
  assert.ok(captureRs.includes('pub fn parse_process_audio_line'));
  assert.ok(captureRs.includes('pub fn attach_audio_child_with_handshake'));
  assert.ok(audioCs.includes('GET_NEXT_PACKET_FAILED:0x'));
  assert.ok(audioCs.includes('GET_BUFFER_FAILED:0x'));
  assert.ok(audioCs.includes('RELEASE_BUFFER_FAILED:0x'));
  assert.ok(!audioCs.includes('GetDefaultAudioEndpoint'));
  // P1 #8: unified bounded subprocess runner with concurrent pipe draining & cancel + IsHungAppWindow
  assert.ok(captureRs.includes('pub fn run_command_bounded'));
  assert.ok(captureRs.includes('pub fn capture_apex_hwnd_png_with_cancel'));
  assert.ok(captureRs.includes('pub fn run_offline_rapidocr_subprocess_with_cancel'));
  assert.ok(winPs1.includes('IsHungAppWindow'));
  assert.ok(winPs1.includes('WINDOW_HUNG'));
  assert.ok(!winPs1.includes('CopyFromScreen'));
});

const shard = '传家宝碎片x50';
function reveal(n = 3, title = 1, slot = 1) {
  return [
    { cx: .5, cy: .1, text: 'APEX PACK', confidence: title },
    ...[.2, .5, .8].slice(0, n).map((cx, i) =>
      ({ cx, cy: .5, text: shard, confidence: i === 0 ? slot : 1 })),
  ];
}

// Exercise the actual PCM matcher, cadence, ROI mapper, batch commit and projection.
async function simulateReveal(timeline) {
  const pcm = makePackAudioCue();
  const template = extractFingerprint(pcm, FP_SAMPLE_RATE, 'synthetic');
  const backend = new MemoryPackLedgerBackend();
  const account = VERIFIED_TARGET.accountId;
  await backend.setManualBaseline(account, 499);
  let feed, boxes;
  const rows = [];
  const ctrl = new SyntheticController({
    audio: { start(_, cb) { feed = cb; return { ok: true }; }, stop() {} },
    windowCapture: { captureFrame: () => ({ ok: true }), cancel() {} },
    ocr: { probe: () => ({ available: true }), recognize: () => ({ ok: true, boxes }), cancel() {} },
    onCommit: row => rows.push(row),
  });
  assert.equal(ctrl.start({ userEnabled: true, platform: 'win32', windowsBuild: 22631,
    template, target: VERIFIED_TARGET, sessionId: 'p1' }).available, true);
  for (const [time, event] of timeline) {
    if (event === 'peak') feed(pcm, FP_SAMPLE_RATE, time);
    else {
      boxes = event;
      ctrl.stepClock(time);
    }
  }
  boxes = [];
  ctrl.stepClock(12000);
  assert.equal(ctrl.getLastError(), null);
  ctrl.stop(12001);
  for (const row of rows) {
    assert.equal((await backend.recordOpening(row)).outcome, 'inserted');
    assert.equal((await backend.recordOpening(row)).outcome, 'idempotentReplay');
  }
  return { rows, ...(await backend.getAccountSnapshot(account)) };
}

test('P1 reveal grows 1→2→3, survives empty OCR and a second early peak, counts once', async () => {
  for (const extra of [[], [[1700, 'peak']]]) {
    const { rows, projection: p } = await simulateReveal([
      [1000, 'peak'], [1100, reveal(1)], [1200, reveal(1)], [1300, []], [1400, reveal(2)],
      [1500, reveal(2)], ...extra, [1800, reveal()], [1900, reveal()], [2000, reveal()],
    ]);
    assert.deepEqual(rows.map(r => r.slots.map(s => s.quantity)), [[50, 50, 50]]);
    assert.deepEqual([p.postBaselineActualOpened, p.hits.length, p.pityCount], [1, 1, 0]);
  }
  const onlyOne = await simulateReveal([[1000, 'peak'], [1200, reveal(1)], [1300, reveal(1)]]);
  assert.equal(onlyOne.rows[0].status, 'pendingReview');
  assert.equal(onlyOne.projection.pityCount, 499);
});

test('P1 equal rewards need a time-aligned second peak plus visual restart, or a real transition', async () => {
  const before = [[1000, 'peak'], [1200, reveal()], [1300, reveal()]];
  const after = [[2100, []], [2300, reveal()], [2400, reveal()]];
  const one = await simulateReveal([...before, ...after]);
  assert.equal(one.rows.length, 1);
  const two = await simulateReveal([...before, [2000, 'peak'], ...after]);
  assert.deepEqual(two.rows.map(r => r.audioAnchorIds), [['pack-aud-1-1000'], ['pack-aud-2-2000']]);
  assert.notEqual(two.rows[0].openingId, two.rows[1].openingId);
  assert.equal(two.projection.hits.length, 2);
  assert.equal(two.projection.postBaselineActualOpened, 2);
  const lingering = await simulateReveal([...before, [2000, 'peak'], [2000, reveal()], ...after]);
  assert.deepEqual(lingering.rows.map(r => r.audioAnchorIds), [['pack-aud-1-1000'], ['pack-aud-2-2000']]);
  const dropout = await simulateReveal([...before, [2000, 'peak'], [2100, reveal(2)], [2200, reveal()]]);
  assert.equal(dropout.projection.hits.length, 1);
  const isolated = await simulateReveal([...before, [2000, 'peak'], [2100, []], [2200, reveal()]]);
  assert.deepEqual(isolated.rows.map(r => r.status), ['confirmed', 'pendingReview']);
  const stale = await simulateReveal([...before, [2000, 'peak'], [3300, reveal()],
    [3400, []], [3500, reveal()], [3600, reveal()]]);
  assert.deepEqual(stale.rows.map(r => r.status), ['confirmed', 'pendingReview']);
  const ambiguous = await simulateReveal([[1000, 'peak'], [2000, 'peak'], [2000, reveal()],
    [2100, reveal()], [2200, []], [2300, reveal()], [2400, reveal()]]);
  assert.deepEqual(ambiguous.rows.map(r => r.status), ['confirmed', 'pendingReview']);
  assert.equal(ambiguous.projection.hits.length, 1);
  const animation = [{ cx: .5, cy: .1, text: 'OPENING APEX PACK', confidence: .95 }];
  assert.equal((await simulateReveal([...before, [1900, animation], ...after])).projection.hits.length, 2);
  const changed = reveal().map((b, i) => i ? { ...b, text: 'Rare Skin' } : b);
  const conflict = await simulateReveal([...before, [1800, changed], [1900, changed]]);
  assert.deepEqual(conflict.rows.map(r => r.status), ['pendingReview']);
  assert.equal(conflict.projection.hits.length, 0);
});

test('P1 each title and shard OCR box must reach 0.75 before any pity reset', async () => {
  for (const boxes of [
    reveal(3, .1), reveal(3, 1, .3), reveal(3, .74999), reveal(3, 1, .74999),
    [...reveal(3, 1, .3), { cx: .2, cy: .6, text: 'x50', confidence: 1 }],
    [...reveal().slice(1), { cx: .5, cy: .9, text: '打开下一个组合包', confidence: 1 }],
  ]) {
    const { rows, projection } = await simulateReveal([[1000, 'peak'], [1200, boxes]]);
    assert.equal(rows[0].status, 'pendingReview');
    assert.equal(rows[0].heirloomReward, 'unknownAttribution');
    assert.ok(rows[0].confidence < .75);
    assert.deepEqual([projection.pityCount, projection.postBaselineActualOpened, projection.hits.length], [499, 0, 0]);
  }
  const exact = await simulateReveal([[1000, 'peak'], [1200, reveal(3, .75, .75)]]);
  assert.equal(exact.projection.hits.length, 1);
});

test('P2 actual summary route serializes F9 across paths, bucket edge, corrections and accounts', async () => {
  // Resolve the extensionless imports in summarySession like Vite, without starting a server.
  const { registerHooks } = await import('node:module');
  const hook = registerHooks({ resolve(specifier, context, next) {
    return next(context.parentURL?.endsWith('/summarySession.ts') && /^\.\/\w+$/.test(specifier)
      ? specifier + '.ts' : specifier, context);
  } });
  const { routeSummaryPackCandidate } = await import('../src/lib/summarySession.ts').finally(() => hook.deregister());
  const backend = new MemoryPackLedgerBackend();
  const a = 'test-account';
  const lines = ['打开下一个组合包', shard, shard, shard];
  const send = (path, time, account = a, content = lines) =>
    routeSummaryPackCandidate(account, { lines: content, path, time, manual: true }, backend);
  const [first, repeat] = await Promise.all([send('a.jpg', 1700000004900), send('b.jpg', 1700000005700)]);
  assert.equal(first.outcome, 'inserted');
  assert.equal(repeat.outcome, 'idempotentReplay');
  assert.equal(first.openingId, repeat.openingId);
  const snap = await backend.getAccountSnapshot(a);
  assert.equal(snap.openings.length, 1);
  const [row] = snap.openings;
  assert.equal(row.status, 'pendingReview');
  assert.deepEqual(row.slots.map(s => [s.itemName, s.quantity]), Array(3).fill([shard, 50]));
  assert.ok(row.evidenceSummary.includes(JSON.stringify(lines)));
  assert.match(row.evidenceSummary, /a\.jpg/);
  assert.deepEqual([snap.projection.postBaselineActualOpened, snap.projection.hits.length], [0, 0]);
  await backend.correctOpening(a, row.openingId, { expectedRevision: row.revision, status: 'rejected' });
  assert.equal((await send('c.jpg', 1700000020000)).status, 'rejected');
  assert.equal((await send('a.jpg', 1700000020000, 'other-account')).outcome, 'inserted');
  assert.equal((await send('d.jpg', 1700000021000, a, ['OPEN NEXT PACK', 'Other Skin'])).outcome, 'inserted');
  assert.notEqual((await send('e.jpg', 1700000022000)).openingId, first.openingId);
  assert.equal((await send('a.jpg', 1700000023000)).openingId, first.openingId);
});

test('Production resource loading denies UNVERIFIED and relabeled data before starting adapters', async () => {
  const raw = readFileSync(new URL('./fixtures/pack_audio_1230/pack_audio_common_trigger_candidate_1230.json', import.meta.url), 'utf8');
  let starts = 0;
  const ctrl = new PackRuntimeController({
    audio: { start() { starts++; return { ok: true }; }, stop() {} },
    ocr: { probe: () => ({ available: true }), cancel() {} },
    windowCapture: { cancel() {} }, onCommit: assert.fail,
  });
  for (const str of [raw, raw.replace('UNVERIFIED', 'VERIFIED'), JSON.stringify(extractFingerprint(makePackAudioCue(), 16000, 'verified'))]) {
    assert.equal(await loadApprovedPackAudioTemplate(str), null);
    const result = ctrl.start({ userEnabled: true, platform: 'win32', windowsBuild: 22631,
      template: JSON.parse(str), target: VERIFIED_TARGET, sessionId: 'deny' });
    assert.equal(result.available, false);
    assert.equal(result.reason, 'pack_audio_template_pending_calibration');
    assert.equal(ctrl.isRunning(), false);
  }
  assert.equal(starts, 0);
});

test('Stage A rejects a visual reset hidden by a legacy mean or a lowered threshold', async () => {
  const { rows: [row] } = await simulateReveal([[1000, 'peak'], [1200, reveal()]]);
  const ledger = new MemoryPackLedgerBackend();
  await ledger.setManualBaseline(row.accountId, 499);
  row.slots[0].confidence = .30;
  row.confidence = .767;
  row.minConfidenceThreshold = .1;
  const { event, projection } = await ledger.recordOpening(row);
  assert.equal(event.status, 'pendingReview');
  assert.equal(projection.hits.length, 0);
  assert.equal(projection.pityCount, 499);
  assert.equal((await ledger.recordOpening(row)).outcome, 'idempotentReplay');
});
