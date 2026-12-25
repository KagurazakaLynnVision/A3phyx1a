// Global singleton Web Audio engine for bolin之声.
// Survives React tab switches so users can keep DSP running while browsing other pages.

export const VIRTUAL_CABLE_RE = /cable input|vb-audio|voicemeeter|blackhole|virtual audio|soundflower/i;
export const VB_CABLE_URL = 'https://vb-audio.com/Cable/';
const STORAGE_KEY = 'apex-studio-bolin-v1';

export type BolinPresetId = 'mild' | 'bolin' | 'berlin_live' | 'blind_boom' | 'russian' | 'nuke';
export type BolinVoiceProfile = 'default' | 'berlin' | 'blind';

export interface BolinPreset {
  id: BolinPresetId;
  label: string;
  desc: string;
  gainDb: number;
  drive: number;
  bassDb: number;
  screamDb: number;
  russianMode: boolean;
  voiceProfile?: BolinVoiceProfile;
  wetMix: number;
}

export const BOLIN_PRESETS: BolinPreset[] = [
  { id: 'mild', label: '轻度破音', desc: '微炸 · 还能听清报点', gainDb: 18, drive: 40, bassDb: 8, screamDb: 4, russianMode: false, voiceProfile: 'default', wetMix: 85 },
  { id: 'bolin', label: '标准 bolin', desc: '经典炸麦 · 压迫感拉满', gainDb: 30, drive: 78, bassDb: 16, screamDb: 10, russianMode: false, voiceProfile: 'default', wetMix: 100 },
  { id: 'berlin_live', label: '真实柏林 · 闷吼', desc: '按 BV1zVswzUEKo 调校 · 550Hz 闷厚 + 削去刺耳高频（配噪声门更像）', gainDb: 22, drive: 66, bassDb: 10, screamDb: 3, russianMode: false, voiceProfile: 'berlin', wetMix: 82 },
  { id: 'blind_boom', label: '闭眼震麦 · 低频爆', desc: '按 BV16xbczxEuP 调校 · 贴麦喷麦重低音 + 胸腔冲击', gainDb: 34, drive: 88, bassDb: 24, screamDb: 4, russianMode: false, voiceProfile: 'blind', wetMix: 95 },
  { id: 'russian', label: '俄罗斯炸麦', desc: '廉价苏联麦 · 窄带糊爆 + 4-bit 颗粒削波', gainDb: 38, drive: 94, bassDb: 12, screamDb: 14, russianMode: true, voiceProfile: 'default', wetMix: 100 },
  { id: 'nuke', label: '核爆警告', desc: '方波硬削波 · 慎开试听', gainDb: 44, drive: 100, bassDb: 24, screamDb: 16, russianMode: false, voiceProfile: 'default', wetMix: 100 },
];

export interface BolinConfig {
  presetId: BolinPresetId;
  gainDb: number;
  drive: number;
  bassDb: number;
  screamDb: number;
  wetMix: number; // 0..100
  gateEnabled: boolean;
  gateThresholdDb: number; // -60..-10
  russianMode: boolean;
  voiceProfile: BolinVoiceProfile;
  monitorOut: boolean;
  safeLimiter: boolean;
  inputId: string;
  outputId: string;
}

export interface BolinSessionState {
  config: BolinConfig;
  active: boolean;
  bypassed: boolean;
  gateOpen: boolean;
  recording: boolean;
  testingTone: boolean;
  inputDevices: MediaDeviceInfo[];
  outputDevices: MediaDeviceInfo[];
  sendingToVirtual: boolean;
}

const DEFAULT_CONFIG: BolinConfig = {
  presetId: 'bolin',
  gainDb: 30,
  drive: 78,
  bassDb: 16,
  screamDb: 10,
  wetMix: 100,
  gateEnabled: false,
  gateThresholdDb: -38,
  russianMode: false,
  voiceProfile: 'default',
  monitorOut: false,
  safeLimiter: true,
  inputId: '',
  outputId: '',
};

function loadSavedConfig(): BolinConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return DEFAULT_CONFIG;
    const presetValid = BOLIN_PRESETS.some((p) => p.id === raw.presetId);
    const num = (v: unknown, fb: number, min: number, max: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fb;
    return {
      presetId: presetValid ? raw.presetId : DEFAULT_CONFIG.presetId,
      gainDb: num(raw.gainDb, DEFAULT_CONFIG.gainDb, 6, 48),
      drive: num(raw.drive, DEFAULT_CONFIG.drive, 0, 100),
      bassDb: num(raw.bassDb, DEFAULT_CONFIG.bassDb, 0, 24),
      screamDb: num(raw.screamDb, DEFAULT_CONFIG.screamDb, 0, 18),
      wetMix: num(raw.wetMix, DEFAULT_CONFIG.wetMix, 0, 100),
      gateEnabled: Boolean(raw.gateEnabled),
      gateThresholdDb: num(raw.gateThresholdDb, DEFAULT_CONFIG.gateThresholdDb, -60, -10),
      russianMode: Boolean(raw.russianMode),
      voiceProfile: raw.voiceProfile === 'berlin' || raw.voiceProfile === 'blind' ? raw.voiceProfile : 'default',
      monitorOut: false, // Always start with headphone monitoring off to avoid accidental feedback howl.
      safeLimiter: typeof raw.safeLimiter === 'boolean' ? raw.safeLimiter : true,
      inputId: typeof raw.inputId === 'string' ? raw.inputId : '',
      outputId: typeof raw.outputId === 'string' ? raw.outputId : '',
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

function persistConfig(cfg: BolinConfig) {
  try {
    const { monitorOut: _, ...rest } = cfg;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rest));
  } catch {
    /* ignore restricted storage */
  }
}

function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

const curveCache = new Map<string, Float32Array<ArrayBuffer>>();

function makeDistortionCurve(amount: number, russianMode: boolean): Float32Array<ArrayBuffer> {
  const key = `${Math.round(amount)}:${russianMode ? 'ru' : 'std'}`;
  const cached = curveCache.get(key);
  if (cached) return cached;

  const samples = 4096;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const k = Math.max(1, amount * (russianMode ? 5.2 : 2.5));
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    let raw = ((3 + k) * x * 12 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
    raw *= 1 + amount / (russianMode ? 18 : 45);
    if (russianMode) {
      // Classic Russian cheap-headset mic: asymmetric brickwall clip + 4-bit-ish staircase quantization.
      const biased = raw + (x > 0 ? 0.12 : -0.05);
      const hard = Math.max(-1, Math.min(1, biased * 1.45));
      const steps = 10;
      raw = Math.round(hard * steps) / steps;
    }
    curve[i] = Math.max(-0.98, Math.min(0.98, raw));
  }
  if (curveCache.size > 48) curveCache.clear();
  curveCache.set(key, curve);
  return curve;
}

type Listener = (s: BolinSessionState) => void;
const listeners = new Set<Listener>();

let state: BolinSessionState = {
  config: loadSavedConfig(),
  active: false,
  bypassed: false,
  gateOpen: true,
  recording: false,
  testingTone: false,
  inputDevices: [],
  outputDevices: [],
  sendingToVirtual: false,
};

let audioCtx: AudioContext | null = null;
let stream: MediaStream | null = null;
let inputAnalyser: AnalyserNode | null = null;
let outputAnalyser: AnalyserNode | null = null;
let gateGainNode: GainNode | null = null;
let preGainNode: GainNode | null = null;
let bassNode: BiquadFilterNode | null = null;
let screamNode: BiquadFilterNode | null = null;
let ruHpNode: BiquadFilterNode | null = null;
let ruLpNode: BiquadFilterNode | null = null;
let ruNasalNode: BiquadFilterNode | null = null;
let shaperNode: WaveShaperNode | null = null;
let wetGainNode: GainNode | null = null;
let dryGainNode: GainNode | null = null;
let monitorGainNode: GainNode | null = null;
let gateTimer = 0;
let recordTimer = 0;
let recorder: MediaRecorder | null = null;
let deviceListenerBound = false;

function computeSendingToVirtual(outputId: string, outs: MediaDeviceInfo[]): boolean {
  if (!outputId) return false;
  return outs.some((d) => d.deviceId === outputId && VIRTUAL_CABLE_RE.test(d.label));
}

function emit() {
  listeners.forEach((fn) => fn(state));
}

function applyDspSmooth() {
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  const { config, bypassed, sendingToVirtual } = state;
  const wet = bypassed ? 0 : config.wetMix / 100;
  const dry = bypassed ? 1 : 1 - wet * 0.85;

  preGainNode?.gain.setTargetAtTime(dbToGain(config.gainDb), t, 0.015);
  bassNode?.gain.setTargetAtTime(config.bassDb, t, 0.015);
  screamNode?.gain.setTargetAtTime(config.screamDb, t, 0.015);

  // Reuse the 3 existing filter nodes for Russian narrowband, Berlin boxy mid-honk, or Blind-boom rumble.
  if (config.russianMode) {
    ruHpNode?.frequency.setTargetAtTime(300, t, 0.02);
    ruLpNode?.frequency.setTargetAtTime(3100, t, 0.02);
    ruNasalNode?.frequency.setTargetAtTime(1600, t, 0.02);
    ruNasalNode?.Q.setTargetAtTime(2.2, t, 0.02);
    ruNasalNode?.gain.setTargetAtTime(11, t, 0.02);
  } else if (config.voiceProfile === 'berlin') {
    ruHpNode?.frequency.setTargetAtTime(130, t, 0.02);
    ruLpNode?.frequency.setTargetAtTime(3800, t, 0.02);
    ruNasalNode?.frequency.setTargetAtTime(550, t, 0.02);
    ruNasalNode?.Q.setTargetAtTime(1.1, t, 0.02);
    ruNasalNode?.gain.setTargetAtTime(8, t, 0.02);
  } else if (config.voiceProfile === 'blind') {
    ruHpNode?.frequency.setTargetAtTime(25, t, 0.02);
    ruLpNode?.frequency.setTargetAtTime(4200, t, 0.02);
    ruNasalNode?.frequency.setTargetAtTime(500, t, 0.02);
    ruNasalNode?.Q.setTargetAtTime(1.0, t, 0.02);
    ruNasalNode?.gain.setTargetAtTime(7, t, 0.02);
  } else {
    ruHpNode?.frequency.setTargetAtTime(18, t, 0.02);
    ruLpNode?.frequency.setTargetAtTime(20000, t, 0.02);
    ruNasalNode?.frequency.setTargetAtTime(1600, t, 0.02);
    ruNasalNode?.Q.setTargetAtTime(2.2, t, 0.02);
    ruNasalNode?.gain.setTargetAtTime(0, t, 0.02);
  }

  if (shaperNode) {
    shaperNode.curve = makeDistortionCurve(config.drive, config.russianMode);
  }
  wetGainNode?.gain.setTargetAtTime(wet, t, 0.012);
  dryGainNode?.gain.setTargetAtTime(dry, t, 0.012);

  if (monitorGainNode) {
    const outGain = sendingToVirtual
      ? 1.0
      : config.monitorOut
        ? config.safeLimiter
          ? 0.32
          : 0.88
        : 0;
    monitorGainNode.gain.setTargetAtTime(outGain, t, 0.015);
  }
}

export function getBolinSessionState(): BolinSessionState {
  return state;
}

export function getBolinAnalyser(): AnalyserNode | null {
  return outputAnalyser;
}

export function subscribeBolinSession(fn: Listener): () => void {
  listeners.add(fn);
  if (!deviceListenerBound && typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
    deviceListenerBound = true;
    navigator.mediaDevices.addEventListener('devicechange', () => {
      void refreshBolinDevices();
    });
  }
  fn(state);
  return () => {
    listeners.delete(fn);
  };
}

export async function refreshBolinDevices(): Promise<MediaDeviceInfo[]> {
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    const ins = list.filter((d) => d.kind === 'audioinput');
    const outs = list.filter((d) => d.kind === 'audiooutput');
    let nextOutputId = state.config.outputId;
    if (!nextOutputId) {
      const vc = outs.find((d) => VIRTUAL_CABLE_RE.test(d.label));
      if (vc) nextOutputId = vc.deviceId;
    }
    const nextConfig = nextOutputId !== state.config.outputId ? { ...state.config, outputId: nextOutputId } : state.config;
    const sendingToVirtual = computeSendingToVirtual(nextConfig.outputId, outs);
    state = { ...state, config: nextConfig, inputDevices: ins, outputDevices: outs, sendingToVirtual };
    if (nextOutputId !== state.config.outputId) persistConfig(nextConfig);
    applyDspSmooth();
    emit();
    return outs;
  } catch {
    return state.outputDevices;
  }
}

export function updateBolinConfig(patch: Partial<BolinConfig>) {
  const prevOut = state.config.outputId;
  const nextConfig = { ...state.config, ...patch };
  persistConfig(nextConfig);
  const sendingToVirtual = computeSendingToVirtual(nextConfig.outputId, state.outputDevices);
  state = { ...state, config: nextConfig, sendingToVirtual };
  applyDspSmooth();
  emit();

  if (state.active && patch.outputId !== undefined && patch.outputId !== prevOut && audioCtx && 'setSinkId' in audioCtx) {
    const targetId = patch.outputId || '';
    (audioCtx as AudioContext & { setSinkId: (id: string) => Promise<void> })
      .setSinkId(targetId)
      .catch(() => {});
  }
}

export function applyBolinPreset(p: BolinPreset) {
  updateBolinConfig({
    presetId: p.id,
    gainDb: p.gainDb,
    drive: p.drive,
    bassDb: p.bassDb,
    screamDb: p.screamDb,
    russianMode: p.russianMode,
    voiceProfile: p.voiceProfile ?? 'default',
    wetMix: p.wetMix,
  });
}

export function setBolinBypassed(bypassed: boolean) {
  if (state.bypassed === bypassed) return;
  state = { ...state, bypassed };
  applyDspSmooth();
  emit();
}

function startGateLoop() {
  if (gateTimer) window.clearInterval(gateTimer);
  const buf = new Uint8Array(256);
  gateTimer = window.setInterval(() => {
    if (!audioCtx || !inputAnalyser || !gateGainNode) return;
    if (!state.config.gateEnabled || state.bypassed) {
      gateGainNode.gain.setTargetAtTime(1.0, audioCtx.currentTime, 0.01);
      if (!state.gateOpen) {
        state = { ...state, gateOpen: true };
        emit();
      }
      return;
    }
    inputAnalyser.getByteTimeDomainData(buf);
    let sumSq = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / buf.length);
    const rmsDb = rms > 0.0001 ? 20 * Math.log10(rms) : -90;
    const shouldOpen = rmsDb >= state.config.gateThresholdDb;
    const t = audioCtx.currentTime;
    // Fast attack so first shout explodes immediately; slightly slower release to avoid choppy tails.
    gateGainNode.gain.setTargetAtTime(shouldOpen ? 1.0 : 0.0, t, shouldOpen ? 0.003 : 0.11);
    if (shouldOpen !== state.gateOpen) {
      state = { ...state, gateOpen: shouldOpen };
      emit();
    }
  }, 24);
}

export async function startBolinEngine(): Promise<void> {
  if (state.active) return;
  const { config } = state;
  const mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: config.inputId ? { exact: config.inputId } : undefined,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();

  const source = ctx.createMediaStreamSource(mediaStream);
  const inAnalyser = ctx.createAnalyser();
  inAnalyser.fftSize = 256;

  const gate = ctx.createGain();
  gate.gain.value = 1.0;

  const dry = ctx.createGain();
  const wet = ctx.createGain();

  const preGain = ctx.createGain();
  const ruHp = ctx.createBiquadFilter();
  ruHp.type = 'highpass';
  ruHp.Q.value = 0.85;

  const ruLp = ctx.createBiquadFilter();
  ruLp.type = 'lowpass';
  ruLp.Q.value = 0.9;

  const ruNasal = ctx.createBiquadFilter();
  ruNasal.type = 'peaking';
  ruNasal.frequency.value = 1600;
  ruNasal.Q.value = 2.2;

  const bass = ctx.createBiquadFilter();
  bass.type = 'lowshelf';
  bass.frequency.value = 120;

  const scream = ctx.createBiquadFilter();
  scream.type = 'peaking';
  scream.frequency.value = 2800;
  scream.Q.value = 1.4;

  const shaper = ctx.createWaveShaper();
  shaper.oversample = '4x';

  const outAnalyser = ctx.createAnalyser();
  outAnalyser.fftSize = 512;

  const monGain = ctx.createGain();
  monGain.gain.value = 0;

  // Graph: source -> inAnalyser -> gate -> (dry | wet chain) -> outAnalyser -> monGain -> destination
  source.connect(inAnalyser);
  source.connect(gate);
  gate.connect(dry);
  dry.connect(outAnalyser);

  gate.connect(preGain);
  preGain.connect(ruHp);
  ruHp.connect(ruLp);
  ruLp.connect(ruNasal);
  ruNasal.connect(bass);
  bass.connect(scream);
  scream.connect(shaper);
  shaper.connect(wet);
  wet.connect(outAnalyser);

  outAnalyser.connect(monGain);
  monGain.connect(ctx.destination);

  stream = mediaStream;
  audioCtx = ctx;
  inputAnalyser = inAnalyser;
  outputAnalyser = outAnalyser;
  gateGainNode = gate;
  preGainNode = preGain;
  ruHpNode = ruHp;
  ruLpNode = ruLp;
  ruNasalNode = ruNasal;
  bassNode = bass;
  screamNode = scream;
  shaperNode = shaper;
  wetGainNode = wet;
  dryGainNode = dry;
  monitorGainNode = monGain;

  state = { ...state, active: true, bypassed: false, gateOpen: true };

  // Refresh device labels AFTER permission grant so virtual-cable detection is 100% accurate on first start.
  const outs = await refreshBolinDevices();
  const chosenOut = state.config.outputId;
  if (chosenOut && 'setSinkId' in ctx) {
    try {
      await (ctx as AudioContext & { setSinkId: (id: string) => Promise<void> }).setSinkId(chosenOut);
    } catch {
      // ignore if environment doesn't support sink selection
    }
  }
  state = { ...state, sendingToVirtual: computeSendingToVirtual(chosenOut, outs) };
  applyDspSmooth();
  startGateLoop();
  emit();
}

export async function stopBolinEngine(): Promise<void> {
  if (gateTimer) {
    window.clearInterval(gateTimer);
    gateTimer = 0;
  }
  if (recordTimer) {
    window.clearTimeout(recordTimer);
    recordTimer = 0;
  }
  if (recorder && recorder.state === 'recording') {
    try {
      recorder.stop();
    } catch {
      // ignore stop errors
    }
  }
  recorder = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  if (audioCtx) {
    try {
      await audioCtx.close();
    } catch {
      // ignore close errors
    }
    audioCtx = null;
  }
  inputAnalyser = null;
  outputAnalyser = null;
  gateGainNode = null;
  preGainNode = null;
  ruHpNode = null;
  ruLpNode = null;
  ruNasalNode = null;
  bassNode = null;
  screamNode = null;
  shaperNode = null;
  wetGainNode = null;
  dryGainNode = null;
  monitorGainNode = null;
  state = { ...state, active: false, bypassed: false, recording: false, gateOpen: true };
  emit();
}

export function recordBolin3s(onDone: (msg: string, tone: 'success' | 'warning') => void) {
  if (!state.active || !outputAnalyser || !audioCtx) {
    onDone('请先点「开启 bolin之声」后再录制试音', 'warning');
    return;
  }
  try {
    const dest = audioCtx.createMediaStreamDestination();
    outputAnalyser.connect(dest);
    const rec = new MediaRecorder(dest.stream);
    const chunks: BlobPart[] = [];
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    rec.onstop = () => {
      outputAnalyser?.disconnect(dest);
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bolin之声_${state.config.presetId}_${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      state = { ...state, recording: false };
      emit();
      onDone('已下载 3 秒炸麦试音文件（小声播放保重耳膜）', 'success');
    };
    recorder = rec;
    state = { ...state, recording: true };
    emit();
    rec.start();
    recordTimer = window.setTimeout(() => {
      recordTimer = 0;
      if (rec.state === 'recording') rec.stop();
    }, 3000);
  } catch (e) {
    state = { ...state, recording: false };
    emit();
    onDone(`录制失败：${String(e)}`, 'warning');
  }
}

export async function playBolinTestTone(): Promise<void> {
  if (state.testingTone) return;
  state = { ...state, testingTone: true };
  emit();
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const outId = state.config.outputId;
    if (outId && 'setSinkId' in ctx) {
      try {
        await (ctx as AudioContext & { setSinkId: (id: string) => Promise<void> }).setSinkId(outId);
      } catch {
        // fallback to default output
      }
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    const level = state.sendingToVirtual ? 0.5 : state.config.safeLimiter ? 0.14 : 0.35;
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(level, ctx.currentTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.52);
    await new Promise((r) => window.setTimeout(r, 560));
    await ctx.close();
  } finally {
    state = { ...state, testingTone: false };
    emit();
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    void stopBolinEngine();
  });
}
