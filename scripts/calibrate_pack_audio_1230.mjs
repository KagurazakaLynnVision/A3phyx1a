// node --experimental-strip-types scripts/calibrate_pack_audio_1230.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FP_BANDS, FP_HOP_SIZE, FP_SAMPLE_RATE } from '../src/lib/audioFingerprint.ts';
import {
  PackAudioTriggerMatcher,
  isValidPackAudioTemplate,
} from '../src/lib/packCapturePipeline.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = join(__dirname, 'fixtures', 'pack_audio_1230');

export const REAL_FIXTURE_SPECS = [
  {
    id: 'neg_20s',
    file: 'pack-audio-feature-20-1230.json',
    role: 'negative_aftermath',
    expectedTrigger: false,
    notes: 'Prior-pack aftermath; high RMS peak proves RMS alone cannot trigger.',
  },
  {
    id: 'pos_21_5s_common',
    file: 'pack-audio-feature-21_5-1230.json',
    role: 'positive_common_activation',
    expectedTrigger: true,
    notes: 'Common pack activation before blue/white reveal (bright flash ~24s is NOT confirmed gold).',
  },
  {
    id: 'pos_25s_blue',
    file: 'pack-audio-feature-25-1230.json',
    role: 'positive_reveal_blue',
    expectedTrigger: false, // reveal-phase clip starting after activation onset
    notes: 'Rare-blue reveal window (video frame 26s); starts near reveal rather than full pre-reveal activation.',
  },
  {
    id: 'pos_30s_purple',
    file: 'pack-audio-feature-30-1230.json',
    role: 'positive_reveal_purple',
    expectedTrigger: false, // reveal-phase clip with harmonic divergence
    notes: 'Epic-purple reveal window (video frame 32s).',
  },
  {
    id: 'pos_52_5s_red',
    file: 'pack-audio-feature-short-red-1230.json',
    role: 'positive_cross_video_red_shards',
    expectedTrigger: false, // cross-video historical gameplay audio
    notes: 'Historical gameplay red heirloom shards (3 slots = 1 pack); visual-confirmed, audio exploratory.',
  },
];

export const CANDIDATE_SLICES = {
  primary: {
    id: 'cand_64f_f84_148',
    label: 'apex-pack-common-trigger-candidate-1230-64f-f84-148-UNVERIFIED',
    sourceFixtureId: 'pos_21_5s_common',
    startFrame: 84,
    endFrame: 148,
  },
  secondary: {
    id: 'cand_48f_f80_128',
    label: 'apex-pack-common-trigger-candidate-1230-48f-f80-128-UNVERIFIED',
    sourceFixtureId: 'pos_21_5s_common',
    startFrame: 80,
    endFrame: 128,
  },
};

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

/** Deterministic PRNG (Mulberry32) for reproducible synthetic negative & perturbation controls. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianPair(rng) {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  const mag = Math.sqrt(-2 * Math.log(u1));
  const angle = 2 * Math.PI * u2;
  return [mag * Math.cos(angle), mag * Math.sin(angle)];
}

function normalizeBandFrame(raw) {
  let mean = 0;
  for (let i = 0; i < FP_BANDS; i++) mean += raw[i];
  mean /= FP_BANDS;
  let normSq = 0;
  const out = new Array(FP_BANDS);
  for (let i = 0; i < FP_BANDS; i++) {
    const v = raw[i] - mean;
    out[i] = v;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm < 1e-8) return new Array(FP_BANDS).fill(0);
  for (let i = 0; i < FP_BANDS; i++) out[i] /= norm;
  return out;
}

export function loadSpectralFixture(fileName) {
  const fullPath = join(FIXTURE_DIR, fileName);
  const raw = JSON.parse(readFileSync(fullPath, 'utf8'));
  const frames = raw.features.length;
  const flat = new Float32Array(frames * FP_BANDS);
  let peakRms = 0;
  let peakRmsFrame = 0;
  let rmsSum = 0;
  let activeFirst = -1;
  let activeLast = -1;
  for (let f = 0; f < frames; f++) {
    const feat = raw.features[f];
    const rms = Number(feat.rms ?? 0);
    rmsSum += rms;
    if (rms > peakRms) {
      peakRms = rms;
      peakRmsFrame = f;
    }
    let energy = 0;
    for (let b = 0; b < FP_BANDS; b++) {
      const val = Number(feat.bands[b] ?? 0);
      flat[f * FP_BANDS + b] = val;
      energy += val * val;
    }
    if (energy > 1e-6) {
      if (activeFirst === -1) activeFirst = f;
      activeLast = f;
    }
  }
  return {
    meta: {
      source: raw.source,
      label: raw.label,
      startRequested: raw.startRequested ?? null,
      observedStart: raw.observedStart,
      observedEnd: raw.observedEnd,
      sampleRate: raw.sampleRate,
      frames,
      bands: raw.bands,
      durationSec: round4((frames * FP_HOP_SIZE) / FP_SAMPLE_RATE),
      activeFrameRange: activeFirst >= 0 ? [activeFirst, activeLast] : null,
      peakRms: round4(peakRms),
      peakRmsFrame,
      meanRms: round4(rmsSum / Math.max(1, frames)),
    },
    flat,
  };
}

export function buildCandidateTemplate(sourceFixture, { label, startFrame, endFrame }) {
  const frames = endFrame - startFrame;
  const data = new Array(frames * FP_BANDS);
  for (let f = 0; f < frames; f++) {
    for (let b = 0; b < FP_BANDS; b++) {
      data[f * FP_BANDS + b] = round6(sourceFixture.flat[(startFrame + f) * FP_BANDS + b]);
    }
  }
  const tpl = {
    label,
    frames,
    bands: FP_BANDS,
    data,
  };
  if (!isValidPackAudioTemplate(tpl)) {
    throw new Error(`Invalid candidate template generated for ${label}`);
  }
  return tpl;
}

export function buildSyntheticControls(pos21_5Flat, seed = 20261230) {
  const rng = mulberry32(seed);
  const synFrames = 200;

  const silence = new Float32Array(synFrames * FP_BANDS);

  const whiteNoise = new Float32Array(synFrames * FP_BANDS);
  for (let f = 0; f < synFrames; f++) {
    const raw = new Array(FP_BANDS);
    for (let b = 0; b < FP_BANDS; b += 2) {
      const [g1, g2] = gaussianPair(rng);
      raw[b] = g1;
      raw[b + 1] = g2;
    }
    const norm = normalizeBandFrame(raw);
    for (let b = 0; b < FP_BANDS; b++) whiteNoise[f * FP_BANDS + b] = norm[b];
  }

  const ar1Ambience = new Float32Array(synFrames * FP_BANDS);
  const prev = new Array(FP_BANDS).fill(0);
  for (let f = 0; f < synFrames; f++) {
    const raw = new Array(FP_BANDS);
    for (let b = 0; b < FP_BANDS; b += 2) {
      const [g1, g2] = gaussianPair(rng);
      prev[b] = 0.85 * prev[b] + 0.5268 * g1;
      prev[b + 1] = 0.85 * prev[b + 1] + 0.5268 * g2;
      raw[b] = prev[b];
      raw[b + 1] = prev[b + 1];
    }
    const norm = normalizeBandFrame(raw);
    for (let b = 0; b < FP_BANDS; b++) ar1Ambience[f * FP_BANDS + b] = norm[b];
  }

  const posFrames = Math.floor(pos21_5Flat.length / FP_BANDS);
  const bandReversed = new Float32Array(posFrames * FP_BANDS);
  const timeReversed = new Float32Array(posFrames * FP_BANDS);
  for (let f = 0; f < posFrames; f++) {
    for (let b = 0; b < FP_BANDS; b++) {
      bandReversed[f * FP_BANDS + b] = pos21_5Flat[f * FP_BANDS + (FP_BANDS - 1 - b)];
      timeReversed[f * FP_BANDS + b] = pos21_5Flat[(posFrames - 1 - f) * FP_BANDS + b];
    }
  }

  const makePerturbed = (sigma) => {
    const out = new Float32Array(posFrames * FP_BANDS);
    for (let f = 0; f < posFrames; f++) {
      const raw = new Array(FP_BANDS);
      for (let b = 0; b < FP_BANDS; b += 2) {
        const [g1, g2] = gaussianPair(rng);
        raw[b] = pos21_5Flat[f * FP_BANDS + b] + sigma * g1;
        raw[b + 1] = pos21_5Flat[f * FP_BANDS + b + 1] + sigma * g2;
      }
      const norm = normalizeBandFrame(raw);
      for (let b = 0; b < FP_BANDS; b++) out[f * FP_BANDS + b] = norm[b];
    }
    return out;
  };

  return [
    { id: 'synth_silence', kind: 'synthetic_negative', flat: silence },
    { id: 'synth_white_noise', kind: 'synthetic_negative', flat: whiteNoise },
    { id: 'synth_ar1_ambience', kind: 'synthetic_negative', flat: ar1Ambience },
    { id: 'synth_band_reversed_21_5', kind: 'synthetic_negative', flat: bandReversed },
    { id: 'synth_reversed_21_5', kind: 'synthetic_negative', flat: timeReversed },
    { id: 'pos_21_5_noise_sigma_0_15', kind: 'synthetic_positive_perturbation', flat: makePerturbed(0.15) },
    { id: 'pos_21_5_noise_sigma_0_30', kind: 'synthetic_positive_perturbation', flat: makePerturbed(0.30) },
  ];
}

export function evaluateCandidate(template, realFixtures, syntheticControls) {
  const matcher = new PackAudioTriggerMatcher({ template, thresholdPct: 68 });
  const frameSec = FP_HOP_SIZE / FP_SAMPLE_RATE;

  const realScores = realFixtures.map((fx) => {
    const res = matcher.scoreSpectralFrames(fx.flat);
    return {
      id: fx.spec.id,
      role: fx.spec.role,
      score: round4(res.score),
      scorePct: round4(res.score * 100),
      roundedPct: res.scorePct,
      bestFrame: res.bestFrame,
      bestOffsetSec: res.bestFrame >= 0 ? round4(res.bestFrame * frameSec) : null,
      bestVideoSec:
        res.bestFrame >= 0 ? round4(fx.meta.observedStart + res.bestFrame * frameSec) : null,
      peakRms: fx.meta.peakRms,
      meanRms: fx.meta.meanRms,
    };
  });

  const syntheticScores = syntheticControls.map((sc) => {
    const res = matcher.scoreSpectralFrames(sc.flat);
    return {
      id: sc.id,
      kind: sc.kind,
      score: round4(res.score),
      scorePct: round4(res.score * 100),
      roundedPct: res.scorePct,
      bestFrame: res.bestFrame,
    };
  });

  const thresholds = [45, 50, 55, 60, 62, 65, 68, 70, 75, 80];
  const thresholdSweep = thresholds.map((th) => {
    const triggeredReal = realScores
      .filter((r) => r.roundedPct >= th)
      .map((r) => r.id);
    const triggeredSynthNeg = syntheticScores
      .filter((s) => s.kind === 'synthetic_negative' && s.roundedPct >= th)
      .map((s) => s.id);
    const triggeredSynthPos = syntheticScores
      .filter((s) => s.kind === 'synthetic_positive_perturbation' && s.roundedPct >= th)
      .map((s) => s.id);
    return {
      thresholdPct: th,
      triggeredReal,
      triggeredSynthNeg,
      triggeredSynthPos,
    };
  });

  const maxRealNegativePct = Math.max(
    ...realScores.filter((r) => r.role === 'negative_aftermath').map((r) => r.scorePct),
  );
  const maxSynthNegativePct = Math.max(
    ...syntheticScores.filter((s) => s.kind === 'synthetic_negative').map((s) => s.scorePct),
  );
  const posCommonPct =
    realScores.find((r) => r.id === 'pos_21_5s_common')?.scorePct ?? 0;
  const maxOtherRealClipPct = Math.max(
    ...realScores
      .filter((r) => r.id !== 'neg_20s' && r.id !== 'pos_21_5s_common')
      .map((r) => r.scorePct),
  );

  return {
    label: template.label,
    frames: template.frames,
    durationSec: round4(template.frames * frameSec),
    realScores,
    syntheticScores,
    summary: {
      posCommonPct,
      maxRealNegativePct,
      maxSynthNegativePct,
      maxOtherRealClipPct,
      marginOverNeg20sPct: round4(posCommonPct - maxRealNegativePct),
      marginOverMaxSynthNegPct: round4(posCommonPct - maxSynthNegativePct),
    },
    thresholdSweep,
  };
}

export function runCalibration({ writeOutputs = true } = {}) {
  const realFixtures = REAL_FIXTURE_SPECS.map((spec) => ({
    spec,
    ...loadSpectralFixture(spec.file),
  }));

  const pos21_5 = realFixtures.find((f) => f.spec.id === 'pos_21_5s_common');
  if (!pos21_5) throw new Error('Missing pos_21_5s_common fixture');

  const primaryTemplate = buildCandidateTemplate(pos21_5, CANDIDATE_SLICES.primary);
  const secondaryTemplate = buildCandidateTemplate(pos21_5, CANDIDATE_SLICES.secondary);

  const syntheticControls = buildSyntheticControls(pos21_5.flat, 20261230);

  const primaryEval = evaluateCandidate(primaryTemplate, realFixtures, syntheticControls);
  const secondaryEval = evaluateCandidate(secondaryTemplate, realFixtures, syntheticControls);

  const evalReport = {
    schemaVersion: 'pack-audio-calibration-eval-1230-v1',
    productionReady: false,
    autoInstallAllowed: false,
    runtimeDefaultThresholdPct: 68,
    exploratoryBenchmarkThresholdBandPct: [55, 68],
    exploratoryMidpointThresholdPct: 62,
    legendaryGoldConfirmedSamplePresent: false,
    featureExtractionSpec: {
      sampleRate: FP_SAMPLE_RATE,
      fftSize: 512,
      hopSize: FP_HOP_SIZE,
      frameDurationMs: round4((FP_HOP_SIZE / FP_SAMPLE_RATE) * 1000),
      bands: FP_BANDS,
      freqRangeHz: [100, 7200],
      normalization: 'zero-mean unit-norm per frame, 3-frame [0.25,0.5,0.25] temporal smoothing 2D ZNCC',
    },
    fixtures: realFixtures.map((fx) => ({
      id: fx.spec.id,
      file: fx.spec.file,
      role: fx.spec.role,
      notes: fx.spec.notes,
      ...fx.meta,
    })),
    candidates: {
      primary: {
        ...CANDIDATE_SLICES.primary,
        observedWindowSec: [
          round4(pos21_5.meta.observedStart + CANDIDATE_SLICES.primary.startFrame * (FP_HOP_SIZE / FP_SAMPLE_RATE)),
          round4(pos21_5.meta.observedStart + CANDIDATE_SLICES.primary.endFrame * (FP_HOP_SIZE / FP_SAMPLE_RATE)),
        ],
        evaluation: primaryEval,
      },
      secondary: {
        ...CANDIDATE_SLICES.secondary,
        observedWindowSec: [
          round4(pos21_5.meta.observedStart + CANDIDATE_SLICES.secondary.startFrame * (FP_HOP_SIZE / FP_SAMPLE_RATE)),
          round4(pos21_5.meta.observedStart + CANDIDATE_SLICES.secondary.endFrame * (FP_HOP_SIZE / FP_SAMPLE_RATE)),
        ],
        evaluation: secondaryEval,
      },
    },
    falsePositiveRiskAssessment: {
      rmsVsZnccFinding:
        'neg_20s has higher peak RMS (0.2470) than pos_21_5s_common (0.0460), pos_25s_blue (0.0617), and pos_30s_purple (0.0849), yet scores 0.00% ZNCC against cand_64f_f84_148.',
      lowThresholdCollisionRisk:
        'Lowering threshold below 45% to capture reveal-phase / cross-video clips (32.9%-42.2%) collides with time-reversed / structured synthetic negatives (28.2%+) and risks triggering the 5-consecutive-false-trigger auto-pause.',
      requiredBeforeProduction: [
        'Clean Windows WASAPI process-loopback PCM recordings of >= 10 real Apex pack openings across common/rare/epic/legendary/heirloom',
        'Real in-game negative corpus (gunfire, legend abilities, lobby UI, store/wallet, teammate voice/ping)',
        'Visually confirmed independent legendary/gold pack opening sample (never infer from bright white flash)',
        'Rust cargo check/test execution on Windows CI for pack_capture.rs',
      ],
    },
  };

  if (writeOutputs) {
    const tplPath = join(FIXTURE_DIR, 'pack_audio_common_trigger_candidate_1230.json');
    const evalPath = join(FIXTURE_DIR, 'pack_audio_calibration_eval_1230.json');
    writeFileSync(tplPath, `${JSON.stringify(primaryTemplate, null, 2)}\n`, 'utf8');
    writeFileSync(evalPath, `${JSON.stringify(evalReport, null, 2)}\n`, 'utf8');
  }

  return { primaryTemplate, secondaryTemplate, evalReport };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { primaryTemplate, evalReport } = runCalibration({ writeOutputs: true });
  const p = evalReport.candidates.primary.evaluation;
  const s = evalReport.candidates.secondary.evaluation;
  console.log(
    `[calibrate_pack_audio_1230] generated ${primaryTemplate.label} (${primaryTemplate.frames} frames x ${primaryTemplate.bands} bands)`,
  );
  console.log(
    `[primary 64f] pos_21_5=${p.summary.posCommonPct}% neg_20s=${p.summary.maxRealNegativePct}% max_synth_neg=${p.summary.maxSynthNegativePct}% max_other_real=${p.summary.maxOtherRealClipPct}%`,
  );
  console.log(
    `[secondary 48f] pos_21_5=${s.summary.posCommonPct}% neg_20s=${s.summary.maxRealNegativePct}% max_synth_neg=${s.summary.maxSynthNegativePct}% max_other_real=${s.summary.maxOtherRealClipPct}%`,
  );
}
