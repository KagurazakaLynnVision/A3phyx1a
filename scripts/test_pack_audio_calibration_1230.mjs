// node --experimental-strip-types --test scripts/test_pack_audio_calibration_1230.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FP_BANDS,
  FP_FFT_SIZE,
  FP_HOP_SIZE,
  FP_SAMPLE_RATE,
  computeSpectralFrame,
  extractFingerprint,
} from '../src/lib/audioFingerprint.ts';
import {
  PACK_DEBOUNCE_MS,
  PACK_WINDOW_MS,
  PackAudioTriggerMatcher,
  PackCaptureStateMachine,
  PackSegmentBatchProcessor,
  isValidPackAudioTemplate,
  mapOcrBoxesToCapturedFrame,
  parseRapidOcrJson,
} from '../src/lib/packCapturePipeline.ts';
import {
  loadSpectralFixture,
  runCalibration,
} from './calibrate_pack_audio_1230.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = join(__dirname, 'fixtures', 'pack_audio_1230');

const VERIFIED_TARGET = {
  processName: 'r5apex_dx12.exe',
  pid: 9400,
  hwnd: 0x0040_1230,
  accountId: 'PC:cal-test-1230',
  windowsBuild: 22631,
};

function makeSyntheticPcm(seconds = 1.0) {
  const n = Math.floor(FP_SAMPLE_RATE * seconds);
  const pcm = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / FP_SAMPLE_RATE;
    const f1 = t < 0.45 ? 390 : 780;
    const f2 = t < 0.45 ? 585 : 1170;
    pcm[i] = 0.45 * Math.sin(2 * Math.PI * f1 * t) + 0.35 * Math.sin(2 * Math.PI * f2 * t);
  }
  return pcm;
}

test('offline candidate template matches Rust PackAudioTemplate wire schema and fails closed on invalid shapes', () => {
  const raw = JSON.parse(
    readFileSync(join(FIXTURE_DIR, 'pack_audio_common_trigger_candidate_1230.json'), 'utf8'),
  );
  assert.deepEqual(Object.keys(raw).sort(), ['bands', 'data', 'frames', 'label']);
  assert.equal(isValidPackAudioTemplate(raw), true);
  assert.equal(raw.bands, FP_BANDS);
  assert.equal(raw.frames, 64);
  assert.equal(raw.data.length, 64 * FP_BANDS);
  assert.match(raw.label, /UNVERIFIED/);

  // Negative schema checks
  assert.equal(isValidPackAudioTemplate(null), false);
  assert.equal(isValidPackAudioTemplate({ ...raw, frames: 3, data: raw.data.slice(0, 3 * FP_BANDS) }), false);
  assert.equal(isValidPackAudioTemplate({ ...raw, bands: 12 }), false);
  assert.equal(isValidPackAudioTemplate({ ...raw, data: raw.data.slice(0, -1) }), false);
  assert.equal(isValidPackAudioTemplate({ ...raw, data: [Number.NaN, ...raw.data.slice(1)] }), false);
});

test('PackAudioTriggerMatcher spectral-frame API matches live PCM path with exact parity and 600ms debounce', () => {
  const pcm = makeSyntheticPcm(0.9);
  const template = extractFingerprint(pcm, FP_SAMPLE_RATE, 'parity-cue');

  // Extract identical spectral frames via computeSpectralFrame
  const frames = [];
  for (let off = 0; off + FP_FFT_SIZE <= pcm.length; off += FP_HOP_SIZE) {
    const f = computeSpectralFrame(pcm, off);
    if (f) {
      for (let b = 0; b < FP_BANDS; b++) frames.push(f[b]);
    }
  }
  const flatFrames = new Float32Array(frames);

  const pcmMatcher = new PackAudioTriggerMatcher({ template, thresholdPct: 68, debounceMs: PACK_DEBOUNCE_MS });
  const specMatcher = new PackAudioTriggerMatcher({ template, thresholdPct: 68, debounceMs: PACK_DEBOUNCE_MS });

  const pcmRes = pcmMatcher.pushProcessPcm(pcm, FP_SAMPLE_RATE, 1000);
  const specRes = specMatcher.pushSpectralFrames(flatFrames, 1000);
  assert.equal(pcmRes.matched, true);
  assert.equal(specRes.matched, true);
  assert.equal(specRes.scorePct, pcmRes.scorePct);
  assert.equal(specRes.debounced, false);
  assert.ok(specRes.anchorId);

  // Within 600ms debounce window -> matched similarity is debounced without emitting anchorId
  const dupRes = specMatcher.pushSpectralFrames(flatFrames, 1300);
  assert.equal(dupRes.matched, true);
  assert.equal(dupRes.debounced, true);
  assert.equal(dupRes.anchorId, null);

  // After 600ms debounce window -> triggers again
  const afterRes = specMatcher.pushSpectralFrames(flatFrames, 1700);
  assert.equal(afterRes.matched, true);
  assert.equal(afterRes.debounced, false);
  assert.ok(afterRes.anchorId);
});

test('5 real spectral fixtures + synthetic negative evaluation reproduces separation, RMS-vs-ZNCC rejection, and FP boundary', () => {
  const { primaryTemplate, evalReport } = runCalibration({ writeOutputs: false });
  const savedEval = JSON.parse(
    readFileSync(join(FIXTURE_DIR, 'pack_audio_calibration_eval_1230.json'), 'utf8'),
  );
  assert.deepEqual(evalReport, savedEval, 'saved calibration eval JSON must match deterministic script output');
  assert.equal(savedEval.productionReady, false);
  assert.equal(savedEval.autoInstallAllowed, false);
  assert.equal(savedEval.legendaryGoldConfirmedSamplePresent, false);

  const primary = savedEval.candidates.primary.evaluation;
  const byId = Object.fromEntries(primary.realScores.map((r) => [r.id, r]));

  // neg_20s has higher RMS than 21_5 / 25 / 30 yet ZNCC rejects it completely (0%)
  assert.ok(byId.neg_20s.peakRms > byId.pos_21_5s_common.peakRms);
  assert.ok(byId.neg_20s.peakRms > byId.pos_25s_blue.peakRms);
  assert.ok(byId.neg_20s.peakRms > byId.pos_30s_purple.peakRms);
  assert.equal(byId.neg_20s.scorePct, 0);

  // Primary candidate matches pos_21_5s_common cleanly and separates from all negatives
  assert.ok(byId.pos_21_5s_common.scorePct >= 99);
  assert.ok(primary.summary.maxSynthNegativePct < 35);
  assert.ok(primary.summary.marginOverMaxSynthNegPct > 65);

  // Streaming pushSpectralFrames on real fixtures at exploratory threshold 62% triggers ONLY pos_21_5s_common
  const neg20 = loadSpectralFixture('pack-audio-feature-20-1230.json');
  const pos21_5 = loadSpectralFixture('pack-audio-feature-21_5-1230.json');

  const negMatcher = new PackAudioTriggerMatcher({ template: primaryTemplate, thresholdPct: 62 });
  assert.equal(negMatcher.pushSpectralFrames(neg20.flat, 1000).matched, false);

  const posMatcher = new PackAudioTriggerMatcher({ template: primaryTemplate, thresholdPct: 62 });
  let triggered = false;
  for (let f = 0; f < pos21_5.meta.frames; f += 8) {
    const slice = pos21_5.flat.subarray(f * FP_BANDS, Math.min(pos21_5.meta.frames, f + 8) * FP_BANDS);
    const res = posMatcher.pushSpectralFrames(slice, 1000 + f * 16);
    if (res.matched) {
      triggered = true;
      break;
    }
  }
  assert.equal(triggered, true);
});

test('architectural invariants: audio-only counts 0, red 3-slot heirloom shards count strictly 1 pack, and bright flash never forges legendary/gold', () => {
  const tpl = JSON.parse(
    readFileSync(join(FIXTURE_DIR, 'pack_audio_common_trigger_candidate_1230.json'), 'utf8'),
  );
  const pos21_5 = loadSpectralFixture('pack-audio-feature-21_5-1230.json');
  const matcher = new PackAudioTriggerMatcher({ template: tpl, thresholdPct: 62 });
  const machine = new PackCaptureStateMachine();
  const proc = new PackSegmentBatchProcessor();

  assert.equal(
    machine.arm({
      userEnabled: true,
      platform: 'win32',
      windowsBuild: 22631,
      hasPackTemplate: true,
      target: VERIFIED_TARGET,
      sessionId: 'sess-cal-1230',
    }).available,
    true,
  );

  // 1) Audio match opens short ROI window, but with 0 visual frames -> 0 packs counted.
  const triggerRes = matcher.pushSpectralFrames(pos21_5.flat.subarray(80 * FP_BANDS, 152 * FP_BANDS), 1000);
  assert.equal(triggerRes.matched, true);
  assert.ok(triggerRes.anchorId);
  assert.equal(machine.onAudioCandidate(triggerRes.anchorId, 1000).accepted, true);
  const audioOnlySeg = machine.tick(1000 + PACK_WINDOW_MS);
  assert.ok(audioOnlySeg);
  assert.equal(audioOnlySeg.incomplete, true);
  assert.deepEqual(proc.processSegment(audioOnlySeg), []);

  // 2) Red heirloom shards across 3 slots (54s -> 56s -> 60s) -> strictly 1 pack + 1 openingId.
  assert.equal(machine.onAudioCandidate('aud-red-shards', 10_000).accepted, true);
  const redBoxes = parseRapidOcrJson(
    JSON.stringify([
      { box: [[760, 40], [1160, 40], [1160, 90], [760, 90]], text: 'APEX PACK', score: 0.98 },
      { box: [[760, 960], [1160, 960], [1160, 1010], [760, 1010]], text: 'OPEN NEXT PACK', score: 0.96 },
      { box: [[240, 480], [480, 480], [480, 520], [240, 520]], text: 'Heirloom Shards x50', score: 0.98 },
      { box: [[840, 480], [1080, 480], [1080, 520], [840, 520]], text: 'Heirloom Shards x50', score: 0.97 },
      { box: [[1420, 480], [1680, 480], [1680, 520], [1420, 520]], text: 'Heirloom Shards x50', score: 0.99 },
    ]),
    1920,
    1080,
  );
  for (let i = 0; i < 3; i++) {
    const frame = mapOcrBoxesToCapturedFrame({
      frameIndex: i,
      monotonicMs: 10_200 + i * 200,
      utcIso: `2026-12-30T02:00:0${i}Z`,
      pid: VERIFIED_TARGET.pid,
      hwnd: VERIFIED_TARGET.hwnd,
      foregroundHwnd: VERIFIED_TARGET.hwnd,
      frameWidth: 1920,
      frameHeight: 1080,
      byteSize: 8192,
      visualSignature: 'red-shards-3-slots-same-pack',
      ocrBoxes: redBoxes,
      sourceHint: 'purchased',
    });
    assert.equal(machine.onFrame(frame).kept, true);
  }
  const redSeg = machine.tick(10_000 + PACK_WINDOW_MS);
  assert.ok(redSeg);
  const redOpenings = proc.processSegment(redSeg);
  assert.equal(redOpenings.length, 1, '3 red shard slots must produce strictly 1 opening');
  assert.equal(redOpenings[0].actualOpened, 1);
  assert.equal(redOpenings[0].slots.length, 3);
  assert.equal(redOpenings[0].heirloomReward, 'confirmedNormalPackShards');
  assert.equal(redOpenings[0].status, 'confirmed');

  // 3) Bright white flash / unconfirmed reveal without legendary text/color must NEVER fabricate legendary/gold.
  assert.equal(machine.onAudioCandidate('aud-white-flash', 20_000).accepted, true);
  const whiteFlashBoxes = parseRapidOcrJson(
    JSON.stringify([
      { box: [[760, 40], [1160, 40], [1160, 90], [760, 90]], text: 'APEX PACK', score: 0.96 },
      { box: [[240, 480], [480, 480], [480, 520], [240, 520]], text: 'Crafting Metals', score: 0.92 },
      { box: [[840, 480], [1080, 480], [1080, 520], [840, 520]], text: 'Common Banner', score: 0.91 },
      { box: [[1420, 480], [1680, 480], [1680, 520], [1420, 520]], text: 'Rare Skin', score: 0.93 },
    ]),
    1920,
    1080,
  );
  const whiteFrame = mapOcrBoxesToCapturedFrame({
    frameIndex: 10,
    monotonicMs: 20_200,
    utcIso: '2026-12-30T02:00:20Z',
    pid: VERIFIED_TARGET.pid,
    hwnd: VERIFIED_TARGET.hwnd,
    foregroundHwnd: VERIFIED_TARGET.hwnd,
    frameWidth: 1920,
    frameHeight: 1080,
    byteSize: 8192,
    visualSignature: 'white-flash-blue-white-pack',
    ocrBoxes: whiteFlashBoxes,
    sourceHint: 'level',
  });
  machine.onFrame(whiteFrame);
  const whiteSeg = machine.tick(20_000 + PACK_WINDOW_MS);
  const whiteOpenings = proc.processSegment(whiteSeg);
  assert.equal(whiteOpenings.length, 1);
  assert.equal(
    whiteOpenings[0].slots.some((s) => s.rarity === 'legendary'),
    false,
    'bright flash / common+rare reveal must never fabricate legendary/gold',
  );
});

test('static safety contract: Rust pack_capture.rs exposes offline spectral helpers and never auto-installs unverified candidate template', () => {
  const captureRs = readFileSync(new URL('../src-tauri/src/pack_capture.rs', import.meta.url), 'utf8');
  assert.ok(captureRs.includes('pub fn from_spectral_frames('));
  assert.ok(captureRs.includes('pub fn score_spectral_frames('));
  assert.ok(captureRs.includes('pub fn push_spectral_frames('));
  assert.ok(captureRs.includes('offline_spectral_template_matches_pcm_parity_and_blocks_auto_install'));
  assert.ok(captureRs.includes('red_shards_three_slots_counts_single_pack_and_never_forges_legendary'));
  assert.equal(
    captureRs.includes('pack_audio_common_trigger_candidate_1230'),
    false,
    'Rust production source must never embed or auto-load the unverified offline candidate template',
  );
});
