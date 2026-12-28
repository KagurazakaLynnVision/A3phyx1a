// Global persistent singleton for the Squad Eliminated audio-anchor listener.
// Survives React tab switches so dying mid-match always arms the Match Summary capture burst.
import {
  FP_BANDS,
  FP_FFT_SIZE,
  FP_HOP_SIZE,
  type AudioFingerprint,
  clearAudioTriggerRef,
  computeSpectralFrame,
  loadAudioTriggerRef,
  matchFingerprintWindow,
  resampleTo16k,
  saveAudioTriggerRef,
} from './audioFingerprint';
import {
  getSummarySessionState,
  noteAudioAnchorHit,
  startSummarySession,
  triggerSummaryBurst,
} from './summarySession';

export type AudioListenMode = 'system' | 'mic';

export interface AudioElimSessionState {
  refFp: AudioFingerprint | null;
  threshold: number;
  listening: boolean;
  listenMode: AudioListenMode;
  liveScore: number;
  triggerCount: number;
  lastHitAt: number | null;
  lastHitScore: number | null;
}

type Listener = (state: AudioElimSessionState) => void;

const THRESHOLD_KEY = 'apex-studio-elim-audio-threshold-v2';
const COOLDOWN_MS = 20_000;

function loadThreshold(): number {
  try {
    const n = Number(localStorage.getItem(THRESHOLD_KEY));
    if (Number.isFinite(n) && n >= 45 && n <= 95) return Math.round(n);
  } catch { /* ignore */ }
  // Calibrated for ZNCC: real Squad Eliminated scores 84.9-99.9%, real gunfights/ambience stay <= 33.8%.
  return 62;
}

const listeners = new Set<Listener>();
let state: AudioElimSessionState = {
  refFp: loadAudioTriggerRef(),
  threshold: loadThreshold(),
  listening: false,
  listenMode: 'system',
  liveScore: 0,
  triggerCount: 0,
  lastHitAt: null,
  lastHitScore: null,
};

let stream: MediaStream | null = null;
let audioCtx: AudioContext | null = null;
let srcNode: MediaStreamAudioSourceNode | null = null;
let proc: ScriptProcessorNode | null = null;
let silentGain: GainNode | null = null;
let ring: number[] = [];
let sampleBuf: number[] = [];
let lastHitAt = 0;
let sessionEpoch = 0;

function emit() {
  listeners.forEach((fn) => fn(state));
}

export function getAudioElimSessionState(): AudioElimSessionState {
  return state;
}

export function subscribeAudioElimSession(fn: Listener): () => void {
  listeners.add(fn);
  fn(state);
  return () => {
    listeners.delete(fn);
  };
}

export function setAudioElimThreshold(next: number): void {
  const clamped = Math.min(95, Math.max(45, Math.round(next)));
  state = { ...state, threshold: clamped };
  try {
    localStorage.setItem(THRESHOLD_KEY, String(clamped));
  } catch { /* ignore */ }
  emit();
}

export function setAudioElimReference(fp: AudioFingerprint): void {
  saveAudioTriggerRef(fp);
  state = { ...state, refFp: fp };
  emit();
}

export function resetAudioElimReference(): void {
  clearAudioTriggerRef();
  const fallback = loadAudioTriggerRef();
  state = { ...state, refFp: fallback };
  if (!fallback) void stopAudioElimSession();
  emit();
}

export async function stopAudioElimSession(): Promise<void> {
  sessionEpoch += 1;
  if (proc) {
    proc.onaudioprocess = null;
    try { proc.disconnect(); } catch { /* ignore */ }
    proc = null;
  }
  if (srcNode) {
    try { srcNode.disconnect(); } catch { /* ignore */ }
    srcNode = null;
  }
  if (silentGain) {
    try { silentGain.disconnect(); } catch { /* ignore */ }
    silentGain = null;
  }
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  if (audioCtx) {
    const ctxToClose = audioCtx;
    audioCtx = null;
    if (ctxToClose.state !== 'closed') {
      try {
        await ctxToClose.close();
      } catch { /* ignore */ }
    }
  }
  ring = [];
  sampleBuf = [];
  state = { ...state, listening: false, liveScore: 0 };
  emit();
}

async function handleAnchorHit(pct: number, mode: AudioListenMode): Promise<void> {
  const now = Date.now();
  lastHitAt = now;
  state = {
    ...state,
    triggerCount: state.triggerCount + 1,
    lastHitAt: now,
    lastHitScore: pct,
  };
  emit();

  noteAudioAnchorHit(pct, mode === 'system' ? '系统音频' : '麦克风');

  const summary = getSummarySessionState();
  if (!summary.active && summary.account) {
    // Auto-arm the Windows OCR sentinel if the user forgot to start it before dying.
    try {
      await startSummarySession({
        account: summary.account,
        slot: summary.slot,
        automatic: true,
      });
    } catch { /* ignore outside Windows Tauri runtime */ }
  }
  await triggerSummaryBurst('audio');

  window.dispatchEvent(
    new CustomEvent('apex-audio-elim-trigger', { detail: { score: pct, mode, time: now } }),
  );
  window.dispatchEvent(
    new CustomEvent('apex-player-dead', {
      detail: { summary: false, keyword: `全队阵亡音效锚点 ${pct}%`, time: now },
    }),
  );
}

export async function startAudioElimSession(mode: AudioListenMode): Promise<{ ok: boolean; message: string }> {
  const ref = state.refFp ?? loadAudioTriggerRef();
  if (!ref) {
    return { ok: false, message: '请先导入一段 1–5 秒的「全队阵亡音效」参考样本' };
  }
  if (state.listening) {
    await stopAudioElimSession();
  }
  const myEpoch = ++sessionEpoch;
  let media: MediaStream | null = null;
  let ctx: AudioContext | null = null;

  try {
    if (mode === 'system') {
      media = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        } as MediaTrackConstraints,
      });
      // Drop video immediately so GPU/RAM stay near zero.
      media.getVideoTracks().forEach((t) => t.stop());
      if (media.getAudioTracks().length === 0) {
        media.getTracks().forEach((t) => t.stop());
        return { ok: false, message: '未勾选「共享系统音频」，请重新点击并勾选音频' };
      }
    } else {
      media = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    }
    if (myEpoch !== sessionEpoch) {
      media.getTracks().forEach((t) => t.stop());
      return { ok: false, message: '音频监听已取消' };
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      try { await ctx.resume(); } catch { /* ignore */ }
    }
    if (myEpoch !== sessionEpoch) {
      media.getTracks().forEach((t) => t.stop());
      try { await ctx.close(); } catch { /* ignore */ }
      return { ok: false, message: '音频监听已取消' };
    }
    const src = ctx.createMediaStreamSource(media);
    const node = ctx.createScriptProcessor(4096, 1, 1);
    const gain = ctx.createGain();
    gain.gain.value = 0;

    const srcRate = ctx.sampleRate;
    ring = [];
    sampleBuf = [];

    node.onaudioprocess = (ev) => {
      if (myEpoch !== sessionEpoch) return;
      const currentRef = state.refFp;
      if (!currentRef) return;
      const ch = ev.inputBuffer.getChannelData(0);
      const resampled = resampleTo16k(ch, srcRate);
      for (let i = 0; i < resampled.length; i++) sampleBuf.push(resampled[i]);

      let appended = 0;
      while (sampleBuf.length >= FP_FFT_SIZE) {
        const chunk = new Float32Array(sampleBuf.slice(0, FP_FFT_SIZE));
        sampleBuf.splice(0, FP_HOP_SIZE);
        const f = computeSpectralFrame(chunk, 0);
        if (!f) continue;
        for (let b = 0; b < FP_BANDS; b++) ring.push(f[b]);
        appended++;
      }
      if (appended === 0) return;

      const maxFrames = currentRef.frames + 16;
      const maxLen = maxFrames * FP_BANDS;
      if (ring.length > maxLen) {
        ring.splice(0, ring.length - maxLen);
      }
      const hayFrames = Math.floor(ring.length / FP_BANDS);
      if (hayFrames < currentRef.frames) return;

      const { score } = matchFingerprintWindow(currentRef.data, currentRef.frames, ring, hayFrames, FP_BANDS);
      const pct = Math.round(score * 100);
      if (pct !== state.liveScore) {
        state = { ...state, liveScore: pct };
        emit();
      }

      const now = Date.now();
      if (pct >= state.threshold && now - lastHitAt >= COOLDOWN_MS) {
        void handleAnchorHit(pct, mode);
      }
    };

    src.connect(node);
    node.connect(gain);
    gain.connect(ctx.destination);

    media.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (myEpoch === sessionEpoch) { void stopAudioElimSession(); }
    });

    stream = media;
    audioCtx = ctx;
    srcNode = src;
    proc = node;
    silentGain = gain;
    state = { ...state, refFp: ref, listening: true, listenMode: mode, liveScore: 0 };
    emit();

    return {
      ok: true,
      message: `已开启全队阵亡音效锚点监听（${mode === 'system' ? '系统音频' : '麦克风'} · 阈值 ${state.threshold}% · 切页不中断）`,
    };
  } catch (err) {
    if (media && media !== stream) {
      media.getTracks().forEach((t) => { try { t.stop(); } catch { /* ignore */ } });
    }
    if (ctx && ctx !== audioCtx) {
      try { await ctx.close(); } catch { /* ignore */ }
    }
    return { ok: false, message: `无法开启音频监听：${String(err)}` };
  }
}
