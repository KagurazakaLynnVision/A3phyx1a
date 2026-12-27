// Compact, volume- and EQ-invariant spectral fingerprint matcher for game audio cues.
// Pure TypeScript, zero external deps, zero game memory reads.
import { BUILTIN_SQUAD_ELIM_FP } from '../data/builtinSquadElimFp.ts';

export const FP_SAMPLE_RATE = 16000;
export const FP_FFT_SIZE = 512;
export const FP_HOP_SIZE = 256; // 50% overlap: 16 ms per frame at 16 kHz (~62.5 fps)
export const FP_BANDS = 16;
export const FP_STORAGE_KEY = 'apex-studio-elim-audio-fp-v2';

export { BUILTIN_SQUAD_ELIM_FP };

export interface AudioFingerprint {
  label: string;
  durationSec: number;
  frames: number;
  bands: number;
  /** Row-major Float32-compatible normalized values, length = frames * bands */
  data: number[];
  createdAt: string;
}

// Precomputed Hann window for FP_FFT_SIZE.
const HANN = Float32Array.from({ length: FP_FFT_SIZE }, (_, n) =>
  0.5 * (1 - Math.cos((2 * Math.PI * n) / (FP_FFT_SIZE - 1))),
);

// Log-spaced frequency bin edges spanning 100 Hz .. 7200 Hz at 16 kHz.
const BAND_EDGES: [number, number][] = (() => {
  const fMin = 100;
  const fMax = 7200;
  const nyqBins = FP_FFT_SIZE / 2;
  const edges: [number, number][] = [];
  for (let b = 0; b < FP_BANDS; b++) {
    const f0 = fMin * Math.pow(fMax / fMin, b / FP_BANDS);
    const f1 = fMin * Math.pow(fMax / fMin, (b + 1) / FP_BANDS);
    const k0 = Math.max(1, Math.floor((f0 / FP_SAMPLE_RATE) * FP_FFT_SIZE));
    const k1 = Math.min(nyqBins - 1, Math.max(k0 + 1, Math.ceil((f1 / FP_SAMPLE_RATE) * FP_FFT_SIZE)));
    edges.push([k0, k1]);
  }
  return edges;
})();

/** Simple linear resampler to 16 kHz mono. */
export function resampleTo16k(input: Float32Array, srcRate: number): Float32Array {
  if (srcRate === FP_SAMPLE_RATE) return input;
  const ratio = srcRate / FP_SAMPLE_RATE;
  const outLen = Math.max(0, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = input[idx] ?? 0;
    const b = input[idx + 1] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/** Iterative radix-2 Cooley-Tukey FFT (in-place) for power-of-2 length. */
function fftInPlace(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wr - im[i + j + half] * wi;
        const vIm = re[i + j + half] * wi + im[i + j + half] * wr;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nwr = wr * wlenRe - wi * wlenIm;
        wi = wr * wlenIm + wi * wlenRe;
        wr = nwr;
      }
    }
  }
}

/** Extract a single zero-mean, unit-norm 16-band log-energy frame. Returns zeros if near-silent. */
export function computeSpectralFrame(samples16k: Float32Array, offset: number): Float32Array | null {
  if (offset + FP_FFT_SIZE > samples16k.length) return null;
  let energySum = 0;
  const re = new Float32Array(FP_FFT_SIZE);
  const im = new Float32Array(FP_FFT_SIZE);
  for (let i = 0; i < FP_FFT_SIZE; i++) {
    const s = samples16k[offset + i];
    energySum += s * s;
    re[i] = s * HANN[i];
  }
  // Ignore pure silence to prevent random noise matching.
  if (energySum / FP_FFT_SIZE < 1e-6) {
    return new Float32Array(FP_BANDS);
  }
  fftInPlace(re, im);

  const vec = new Float32Array(FP_BANDS);
  let mean = 0;
  for (let b = 0; b < FP_BANDS; b++) {
    const [k0, k1] = BAND_EDGES[b];
    let p = 0;
    for (let k = k0; k < k1; k++) {
      p += re[k] * re[k] + im[k] * im[k];
    }
    const v = Math.log1p(Math.sqrt(p / Math.max(1, k1 - k0)) * 8);
    vec[b] = v;
    mean += v;
  }
  mean /= FP_BANDS;
  let normSq = 0;
  for (let b = 0; b < FP_BANDS; b++) {
    const centered = vec[b] - mean;
    vec[b] = centered;
    normSq += centered * centered;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 1e-6) {
    for (let b = 0; b < FP_BANDS; b++) vec[b] /= norm;
  }
  return vec;
}

/** Extract compact fingerprint from raw PCM samples. Optionally trims leading/trailing silence. */
export function extractFingerprint(
  pcm: Float32Array,
  sampleRate: number,
  label: string,
  maxSeconds = 6,
): AudioFingerprint {
  const s16 = resampleTo16k(pcm, sampleRate);
  const limit = Math.min(s16.length, Math.floor(FP_SAMPLE_RATE * maxSeconds));
  const rawFrames: Float32Array[] = [];
  for (let off = 0; off + FP_FFT_SIZE <= limit; off += FP_HOP_SIZE) {
    const f = computeSpectralFrame(s16, off);
    if (f) rawFrames.push(f);
  }

  // Trim completely silent edges for tighter matching.
  const isSilent = (f: Float32Array) => {
    let s = 0;
    for (let i = 0; i < f.length; i++) s += f[i] * f[i];
    return s < 1e-4;
  };
  let start = 0;
  while (start < rawFrames.length && isSilent(rawFrames[start])) start++;
  let end = rawFrames.length - 1;
  while (end > start && isSilent(rawFrames[end])) end--;
  const trimmed = start <= end ? rawFrames.slice(start, end + 1) : rawFrames;

  const data: number[] = [];
  for (const f of trimmed) {
    for (let b = 0; b < FP_BANDS; b++) {
      data.push(Math.round(f[b] * 1000) / 1000);
    }
  }
  return {
    label,
    durationSec: Math.round(((trimmed.length * FP_HOP_SIZE) / FP_SAMPLE_RATE) * 100) / 100,
    frames: trimmed.length,
    bands: FP_BANDS,
    data,
    createdAt: new Date().toISOString(),
  };
}

/** 3-frame triangular smoothing [0.25, 0.5, 0.25] for sub-hop phase-shift invariance. */
function smoothSpectralFrames(data: ArrayLike<number>, frames: number, bands: number): Float32Array {
  const out = new Float32Array(frames * bands);
  for (let t = 0; t < frames; t++) {
    const t0 = Math.max(0, t - 1) * bands;
    const t1 = t * bands;
    const t2 = Math.min(frames - 1, t + 1) * bands;
    const o = t * bands;
    for (let b = 0; b < bands; b++) {
      out[o + b] = 0.25 * data[t0 + b] + 0.5 * data[t1 + b] + 0.25 * data[t2 + b];
    }
  }
  return out;
}

/**
 * Slides `ref` across `haystack` (row-major frames × bands) using 3-frame smoothed
 * per-band temporal mean-centered 2D ZNCC (eliminates static pink-noise/EQ tilt so
 * game gunfire & ambience stay < 35% while the true Squad Eliminated contour scores 85-100%).
 */
export function matchFingerprintWindow(
  refData: ArrayLike<number>,
  refFrames: number,
  hayData: ArrayLike<number>,
  hayFrames: number,
  bands = FP_BANDS,
): { score: number; bestFrame: number } {
  if (refFrames < 4 || hayFrames < refFrames) {
    return { score: 0, bestFrame: -1 };
  }

  const rSm = smoothSpectralFrames(refData, refFrames, bands);
  const hSm = smoothSpectralFrames(hayData, hayFrames, bands);

  const rMean = new Float32Array(bands);
  for (let t = 0; t < refFrames; t++) {
    const o = t * bands;
    for (let b = 0; b < bands; b++) rMean[b] += rSm[o + b];
  }
  for (let b = 0; b < bands; b++) rMean[b] /= refFrames;

  const rCent = new Float32Array(refFrames * bands);
  let rNormSq = 0;
  for (let t = 0; t < refFrames; t++) {
    const o = t * bands;
    for (let b = 0; b < bands; b++) {
      const v = rSm[o + b] - rMean[b];
      rCent[o + b] = v;
      rNormSq += v * v;
    }
  }
  const rNorm = Math.sqrt(rNormSq);
  if (rNorm < 1e-4) {
    return { score: 0, bestFrame: -1 };
  }

  let best = 0;
  let bestFrame = 0;
  const maxStart = hayFrames - refFrames;
  const hMean = new Float32Array(bands);

  for (let start = 0; start <= maxStart; start++) {
    hMean.fill(0);
    for (let t = 0; t < refFrames; t++) {
      const o = (start + t) * bands;
      for (let b = 0; b < bands; b++) hMean[b] += hSm[o + b];
    }
    for (let b = 0; b < bands; b++) hMean[b] /= refFrames;

    let dot = 0;
    let hNormSq = 0;
    for (let t = 0; t < refFrames; t++) {
      const rOff = t * bands;
      const hOff = (start + t) * bands;
      for (let b = 0; b < bands; b++) {
        const hv = hSm[hOff + b] - hMean[b];
        dot += rCent[rOff + b] * hv;
        hNormSq += hv * hv;
      }
    }
    const denom = rNorm * Math.sqrt(hNormSq);
    const score = denom > 1e-6 ? Math.max(0, dot / denom) : 0;
    if (score > best) {
      best = score;
      bestFrame = start;
    }
  }
  return { score: Math.min(1, Math.max(0, best)), bestFrame };
}

function isValidFingerprint(p: Partial<AudioFingerprint> | null | undefined): p is AudioFingerprint {
  return Boolean(
    p &&
      typeof p.frames === 'number' &&
      p.frames >= 4 &&
      p.bands === FP_BANDS &&
      Array.isArray(p.data) &&
      p.data.length === p.frames * FP_BANDS,
  );
}

export function hasBuiltinSquadElimFingerprint(): boolean {
  return isValidFingerprint(BUILTIN_SQUAD_ELIM_FP);
}

function loadCustomAudioTriggerRef(): AudioFingerprint | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(FP_STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<AudioFingerprint>;
    if (!isValidFingerprint(p)) return null;
    return {
      label: typeof p.label === 'string' ? p.label : '自定义参考音效',
      durationSec: typeof p.durationSec === 'number' ? p.durationSec : 0,
      frames: p.frames,
      bands: FP_BANDS,
      data: p.data,
      createdAt: typeof p.createdAt === 'string' ? p.createdAt : '',
    };
  } catch {
    return null;
  }
}

export function isCustomAudioTriggerRef(): boolean {
  return loadCustomAudioTriggerRef() !== null;
}

export function loadAudioTriggerRef(): AudioFingerprint | null {
  return loadCustomAudioTriggerRef() ?? (hasBuiltinSquadElimFingerprint() ? BUILTIN_SQUAD_ELIM_FP : null);
}

export function saveAudioTriggerRef(fp: AudioFingerprint): void {
  localStorage.setItem(FP_STORAGE_KEY, JSON.stringify(fp));
}

export function clearAudioTriggerRef(): void {
  localStorage.removeItem(FP_STORAGE_KEY);
}
