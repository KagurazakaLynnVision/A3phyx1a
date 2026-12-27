// node --experimental-strip-types --test scripts/test_audio_fp.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FP_BANDS,
  FP_FFT_SIZE,
  FP_HOP_SIZE,
  FP_SAMPLE_RATE,
  computeSpectralFrame,
  extractFingerprint,
  matchFingerprintWindow,
} from '../src/lib/audioFingerprint.ts';

function makeCue(seconds = 1.5, gain = 0.6) {
  const n = Math.floor(FP_SAMPLE_RATE * seconds);
  const buf = new Float32Array(n);
  // Two-tone descending dramatic sting mimicking a distinct game elimination cue.
  for (let i = 0; i < n; i++) {
    const t = i / FP_SAMPLE_RATE;
    const f1 = t < 0.7 ? 520 : 260;
    const f2 = t < 0.7 ? 780 : 390;
    buf[i] = gain * (0.6 * Math.sin(2 * Math.PI * f1 * t) + 0.4 * Math.sin(2 * Math.PI * f2 * t));
  }
  return buf;
}

function makeHay(signal, totalSeconds = 6, insertAtSec = 2.0, noiseGain = 0.03) {
  const n = Math.floor(FP_SAMPLE_RATE * totalSeconds);
  const out = new Float32Array(n);
  // Deterministic pseudo-random low-level background noise.
  let seed = 1337;
  for (let i = 0; i < n; i++) {
    seed = (seed * 16807) % 2147483647;
    out[i] = ((seed / 2147483647) * 2 - 1) * noiseGain;
  }
  if (signal) {
    const offset = Math.floor(insertAtSec * FP_SAMPLE_RATE);
    for (let i = 0; i < signal.length && offset + i < n; i++) out[offset + i] += signal[i];
  }
  return out;
}

function framesOf(pcm) {
  const data = [];
  let frames = 0;
  for (let off = 0; off + FP_FFT_SIZE <= pcm.length; off += FP_HOP_SIZE) {
    const f = computeSpectralFrame(pcm, off);
    if (!f) continue;
    frames++;
    for (let b = 0; b < FP_BANDS; b++) data.push(f[b]);
  }
  return { data, frames };
}

test('embedded cue matches strongly even at lower volume with background noise', () => {
  const cue = makeCue(1.5, 0.7);
  const fp = extractFingerprint(cue, FP_SAMPLE_RATE, 'elim-cue');
  assert.ok(fp.frames >= 40);

  const quietEmbedded = makeHay(makeCue(1.5, 0.18), 6, 2.3, 0.02);
  const hay = framesOf(quietEmbedded);
  const res = matchFingerprintWindow(fp.data, fp.frames, hay.data, hay.frames, FP_BANDS);
  assert.ok(res.score > 0.85, `Expected > 0.85, got ${res.score}`);
});

test('unrelated broadband noise or different pitch is rejected cleanly', () => {
  const cue = makeCue(1.5, 0.7);
  const fp = extractFingerprint(cue, FP_SAMPLE_RATE, 'elim-cue');

  const onlyNoise = framesOf(makeHay(null, 5, 0, 0.08));
  const noiseRes = matchFingerprintWindow(fp.data, fp.frames, onlyNoise.data, onlyNoise.frames, FP_BANDS);
  assert.ok(noiseRes.score < 0.55, `Expected noise < 0.55, got ${noiseRes.score}`);

  // Different high-pitched whistle/siren
  const wrong = new Float32Array(Math.floor(FP_SAMPLE_RATE * 4));
  for (let i = 0; i < wrong.length; i++) {
    wrong[i] = 0.5 * Math.sin(2 * Math.PI * 2950 * (i / FP_SAMPLE_RATE));
  }
  const wrongHay = framesOf(wrong);
  const wrongRes = matchFingerprintWindow(fp.data, fp.frames, wrongHay.data, wrongHay.frames, FP_BANDS);
  assert.ok(wrongRes.score < 0.55, `Expected wrong tone < 0.55, got ${wrongRes.score}`);
});

test('builtin Squad Eliminated fingerprint is populated and self-matches', async () => {
  const mod = await import('../src/lib/audioFingerprint.ts');
  assert.equal(mod.hasBuiltinSquadElimFingerprint(), true);
  assert.equal(mod.BUILTIN_SQUAD_ELIM_FP.frames, 124);
  assert.equal(mod.BUILTIN_SQUAD_ELIM_FP.data.length, 124 * FP_BANDS);
  const res = matchFingerprintWindow(
    mod.BUILTIN_SQUAD_ELIM_FP.data,
    mod.BUILTIN_SQUAD_ELIM_FP.frames,
    mod.BUILTIN_SQUAD_ELIM_FP.data,
    mod.BUILTIN_SQUAD_ELIM_FP.frames,
    FP_BANDS,
  );
  assert.ok(res.score > 0.99, `Expected self-match > 0.99, got ${res.score}`);
});
