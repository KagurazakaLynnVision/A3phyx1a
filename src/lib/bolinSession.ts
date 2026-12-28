// Global singleton Web Audio + Equalizer APO + Virtual Cable engine for bolin之声.
// Survives React tab switches so users can keep DSP / APO running while browsing other pages.
import { bridge, isTauri, type MicStatus } from './tauriBridge';
import { featureDisabledMessage, isFeatureEnabled } from '../config/featureFlags';

// Reject remote-desktop and streaming pseudo-devices (e.g. ToDesk Virtual Audio) so we never show a fake green route.
export const NON_LOOPBACK_AUDIO_RE =
  /todesk|sunshine|parsec|rdp|remote audio|steam streaming|nvidia.*virtual|amd streaming|oculus|meta.*virtual|virtual desktop/i;
export const VIRTUAL_CABLE_RE =
  /cable input|vb-audio|voicemeeter|blackhole|soundflower|virtual audio cable/i;
export const VIRTUAL_CAPTURE_RE =
  /cable output|vb-audio|voicemeeter.*output|blackhole|soundflower|virtual audio cable/i;
export const VB_CABLE_URL = 'https://vb-audio.com/Cable/';
export const EQUALIZER_APO_URL = 'https://sourceforge.net/projects/equalizerapo/';

export function isRealVirtualCable(label: string): boolean {
  return VIRTUAL_CABLE_RE.test(label) && !NON_LOOPBACK_AUDIO_RE.test(label);
}

export function isRealVirtualCapture(label: string): boolean {
  return VIRTUAL_CAPTURE_RE.test(label) && !NON_LOOPBACK_AUDIO_RE.test(label);
}

const STORAGE_KEY = 'apex-studio-bolin-v1';

export type BolinPresetId = 'mild' | 'bolin' | 'berlin_live' | 'blind_boom' | 'russian' | 'nuke';
export type BolinVoiceProfile = 'default' | 'berlin' | 'blind';
export type BolinOutputMode = 'auto' | 'apo' | 'cable';
export type BolinResolvedRoute = 'apo' | 'cable' | 'local';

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
  outputMode: BolinOutputMode;
  autoSwitchDefaultMic: boolean;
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
  resolvedRoute: BolinResolvedRoute;
  micStatus: MicStatus | null;
  lastRouteError: string | null;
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
  outputMode: 'auto',
  autoSwitchDefaultMic: true,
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
    const modeValid = raw.outputMode === 'apo' || raw.outputMode === 'cable' ? raw.outputMode : 'auto';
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
      outputMode: modeValid,
      autoSwitchDefaultMic: typeof raw.autoSwitchDefaultMic === 'boolean' ? raw.autoSwitchDefaultMic : true,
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
  resolvedRoute: 'local',
  micStatus: null,
  lastRouteError: null,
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
let apoThrottleTimer = 0;
let apoSeq = 0;
let apoLastPushAt = 0;
let recorder: MediaRecorder | null = null;
let deviceListenerBound = false;

function computeSendingToVirtual(outputId: string, outs: MediaDeviceInfo[]): boolean {
  if (!outputId) return false;
  return outs.some((d) => d.deviceId === outputId && isRealVirtualCable(d.label));
}

function resolveRoute(
  cfg: BolinConfig,
  micStatus: MicStatus | null,
  outs: MediaDeviceInfo[],
): BolinResolvedRoute {
  const hasRealCable = outs.some((d) => isRealVirtualCable(d.label)) || Boolean(micStatus?.virtualMicFound);
  const apoReady = Boolean(micStatus?.apoInstalled);
  if (cfg.outputMode === 'apo') return apoReady ? 'apo' : 'local';
  if (cfg.outputMode === 'cable') return hasRealCable ? 'cable' : 'local';
  // auto: prefer real virtual cable (full DSP waveshaping), else Equalizer APO (zero app input change), else local.
  if (hasRealCable) return 'cable';
  if (apoReady) return 'apo';
  return 'local';
}

function pickPhysicalMicName(): string {
  if (state.config.inputId) {
    const selected = state.inputDevices.find((d) => d.deviceId === state.config.inputId);
    if (selected?.label && !isRealVirtualCapture(selected.label) && !NON_LOOPBACK_AUDIO_RE.test(selected.label)) {
      return selected.label;
    }
  }
  const def = state.micStatus?.defaultMicName;
  if (def && !isRealVirtualCapture(def)) return def;
  const fallback = state.inputDevices.find(
    (d) => d.label && !isRealVirtualCapture(d.label) && !NON_LOOPBACK_AUDIO_RE.test(d.label),
  );
  return fallback?.label || '';
}

function syncDerivedState() {
  const resolvedRoute = resolveRoute(state.config, state.micStatus, state.outputDevices);
  const sendingToVirtual =
    resolvedRoute !== 'apo' && computeSendingToVirtual(state.config.outputId, state.outputDevices);
  state = {
    ...state,
    resolvedRoute,
    sendingToVirtual,
  };
}

function emit() {
  listeners.forEach((fn) => fn(state));
}

async function pushApoNow() {
  if (!isTauri() || state.resolvedRoute !== 'apo') return;
  const seq = ++apoSeq;
  if (!state.active || state.bypassed) {
    try {
      const next = await bridge.clearApoBolin();
      if (seq !== apoSeq) return;
      state = { ...state, micStatus: next, lastRouteError: null };
      emit();
    } catch (e) {
      if (seq !== apoSeq) return;
      state = { ...state, lastRouteError: String(e) };
      emit();
    }
    return;
  }
  if (!isFeatureEnabled('micGainAndApo')) {
    state = { ...state, lastRouteError: featureDisabledMessage('micGainAndApo') };
    emit();
    return;
  }
  const { config } = state;
  const devName = pickPhysicalMicName();
  try {
    const next = await bridge.applyApoBolin({
      deviceName: devName,
      gainDb: config.gainDb,
      bassDb: config.bassDb,
      screamDb: config.screamDb,
      russianMode: config.russianMode,
      voiceProfile: config.voiceProfile,
    });
    if (seq !== apoSeq) return;
    state = { ...state, micStatus: next, lastRouteError: null };
    emit();
  } catch (e) {
    if (seq !== apoSeq) return;
    state = { ...state, lastRouteError: String(e) };
    emit();
  }
}

function scheduleApoSync(immediate = false) {
  if (!isTauri() || state.resolvedRoute !== 'apo' || !state.active) return;
  if (apoThrottleTimer) {
    window.clearTimeout(apoThrottleTimer);
    apoThrottleTimer = 0;
  }
  const now = performance.now();
  if (immediate || now - apoLastPushAt >= 50) {
    apoLastPushAt = now;
    void pushApoNow();
    return;
  }
  apoThrottleTimer = window.setTimeout(() => {
    apoThrottleTimer = 0;
    apoLastPushAt = performance.now();
    void pushApoNow();
  }, Math.max(10, 50 - (now - apoLastPushAt)));
}

function applyDspSmooth() {
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  const { config, bypassed, sendingToVirtual, resolvedRoute } = state;
  const wet = bypassed ? 0 : config.wetMix / 100;
  const dry = bypassed ? 1 : 1 - wet * 0.85;

  preGainNode?.gain.setTargetAtTime(dbToGain(config.gainDb), t, 0.015);
  bassNode?.gain.setTargetAtTime(config.bassDb, t, 0.015);
  screamNode?.gain.setTargetAtTime(config.screamDb, t, 0.015);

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
    // Only drive full 100% power to a real loopback cable (and never double-route while in APO mode).
    const outGain =
      resolvedRoute === 'cable' && sendingToVirtual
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
      void refreshBolinMicStatus();
    });
  }
  fn(state);
  return () => {
    listeners.delete(fn);
  };
}

export async function refreshBolinMicStatus(): Promise<MicStatus | null> {
  try {
    const ms = await bridge.getMicStatus();
    state = { ...state, micStatus: ms };
    syncDerivedState();
    applyDspSmooth();
    emit();
    return ms;
  } catch {
    return state.micStatus;
  }
}

export async function refreshBolinDevices(): Promise<MediaDeviceInfo[]> {
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    const ins = list.filter((d) => d.kind === 'audioinput');
    const outs = list.filter((d) => d.kind === 'audiooutput');
    let nextOutputId = state.config.outputId;

    // Auto-clear previously saved pseudo-virtual devices (e.g. ToDesk Virtual Audio) from old regex bug.
    const selectedOut = outs.find((d) => d.deviceId === nextOutputId);
    if (selectedOut && NON_LOOPBACK_AUDIO_RE.test(selectedOut.label)) {
      nextOutputId = '';
    }
    if (!nextOutputId) {
      const vc = outs.find((d) => isRealVirtualCable(d.label));
      if (vc) nextOutputId = vc.deviceId;
    }

    const nextConfig =
      nextOutputId !== state.config.outputId ? { ...state.config, outputId: nextOutputId } : state.config;
    state = { ...state, config: nextConfig, inputDevices: ins, outputDevices: outs };
    if (nextOutputId !== state.config.outputId) persistConfig(nextConfig);
    syncDerivedState();
    applyDspSmooth();
    emit();
    return outs;
  } catch {
    return state.outputDevices;
  }
}

export function updateBolinConfig(patch: Partial<BolinConfig>) {
  const prevOut = state.config.outputId;
  const prevMode = state.resolvedRoute;
  const nextConfig = { ...state.config, ...patch };
  persistConfig(nextConfig);
  state = { ...state, config: nextConfig };
  syncDerivedState();
  applyDspSmooth();
  emit();

  if (state.active && patch.outputId !== undefined && patch.outputId !== prevOut && audioCtx && 'setSinkId' in audioCtx) {
    const targetId = patch.outputId || '';
    (audioCtx as AudioContext & { setSinkId: (id: string) => Promise<void> })
      .setSinkId(targetId)
      .catch(() => {});
  }

  // If user switches route mode mid-session, cleanly stop previous route before activating new one.
  if (state.active && state.resolvedRoute !== prevMode) {
    if (prevMode === 'apo' && isTauri()) {
      void bridge.clearApoBolin().then((ms) => {
        state = { ...state, micStatus: ms };
        emit();
      }).catch(() => {});
    }
    if (prevMode === 'cable' && state.micStatus?.virtualMicSwitched) {
      void bridge.switchDefaultMicToVirtual(false).then((ms) => {
        state = { ...state, micStatus: ms };
        emit();
      }).catch(() => {});
    }
    if (state.resolvedRoute === 'apo') {
      void pushApoNow();
    } else if (state.resolvedRoute === 'cable' && state.config.autoSwitchDefaultMic && isFeatureEnabled('micGainAndApo')) {
      void bridge.switchDefaultMicToVirtual(true).then((ms) => {
        state = { ...state, micStatus: ms };
        emit();
      }).catch((e) => {
        state = { ...state, lastRouteError: String(e) };
        emit();
      });
    }
  } else if (state.active && state.resolvedRoute === 'apo') {
    if (
      patch.presetId !== undefined ||
      patch.russianMode !== undefined ||
      patch.voiceProfile !== undefined ||
      patch.inputId !== undefined
    ) {
      scheduleApoSync(true);
    } else if (
      patch.gainDb !== undefined ||
      patch.bassDb !== undefined ||
      patch.screamDb !== undefined
    ) {
      scheduleApoSync(false);
    }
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
  if (state.active && state.resolvedRoute === 'apo') {
    void pushApoNow();
  }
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
    // Fast attack (1.5ms) so first syllable explodes immediately; smooth release to avoid choppy tails.
    gateGainNode.gain.setTargetAtTime(shouldOpen ? 1.0 : 0.0, t, shouldOpen ? 0.0015 : 0.095);
    if (shouldOpen !== state.gateOpen) {
      state = { ...state, gateOpen: shouldOpen };
      emit();
    }
  }, 10);
}

export async function startBolinEngine(): Promise<void> {
  if (!isFeatureEnabled('micGainAndApo')) {
    const msg = featureDisabledMessage('micGainAndApo');
    state = { ...state, lastRouteError: msg };
    emit();
    throw new Error(msg);
  }
  if (state.active) return;
  state = { ...state, lastRouteError: null };

  // Refresh mic/APO/virtual cable state before starting so routing choice is accurate.
  await refreshBolinMicStatus();
  const { config } = state;

  // In APO mode, hot-write config.txt IMMEDIATELY (<1ms) even if WebView mic permission is blocked.
  if (state.resolvedRoute === 'apo' && isTauri()) {
    state = { ...state, active: true, bypassed: false, gateOpen: true };
    emit();
    await pushApoNow();
  }

  // Never feed CABLE Output back into getUserMedia (infinite feedback loop).
  const chosenIn = state.inputDevices.find((d) => d.deviceId === config.inputId);
  const safeInputId = chosenIn && isRealVirtualCapture(chosenIn.label) ? '' : config.inputId;

  let mediaStream: MediaStream;
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: safeInputId ? { exact: safeInputId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
  } catch (err) {
    if (state.resolvedRoute === 'apo' && state.micStatus?.apoActive) {
      state = { ...state, lastRouteError: `Equalizer APO 已生效（示波器未开启：${String(err)}）` };
      emit();
      return;
    }
    state = { ...state, active: false };
    emit();
    throw err;
  }

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx({ latencyHint: 'interactive' });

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
  shaper.oversample = '2x';

  const outAnalyser = ctx.createAnalyser();
  outAnalyser.fftSize = 512;

  const monGain = ctx.createGain();
  monGain.gain.value = 0;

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

  await refreshBolinDevices();
  const chosenOut = state.config.outputId;
  if (state.resolvedRoute === 'cable' && chosenOut && 'setSinkId' in ctx) {
    try {
      await (ctx as AudioContext & { setSinkId: (id: string) => Promise<void> }).setSinkId(chosenOut);
    } catch {
      // ignore if environment doesn't support sink selection
    }
  }
  syncDerivedState();
  applyDspSmooth();
  startGateLoop();
  emit();

  // Activate virtual-cable auto-switch if selected (APO was already activated immediately above).
  if (state.resolvedRoute === 'cable' && state.config.autoSwitchDefaultMic && isTauri() && isFeatureEnabled('micGainAndApo')) {
    try {
      const ms = await bridge.switchDefaultMicToVirtual(true);
      state = { ...state, micStatus: ms, lastRouteError: null };
      emit();
    } catch (e) {
      state = { ...state, lastRouteError: String(e) };
      emit();
    }
  }
}

export async function stopBolinEngine(): Promise<void> {
  if (apoThrottleTimer) {
    window.clearTimeout(apoThrottleTimer);
    apoThrottleTimer = 0;
  }
  ++apoSeq;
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

  const shouldClearApo = isTauri() && Boolean(state.micStatus?.apoActive || state.resolvedRoute === 'apo');
  const shouldRestoreMic = isTauri() && Boolean(state.micStatus?.virtualMicSwitched);

  state = { ...state, active: false, bypassed: false, recording: false, gateOpen: true };
  emit();

  if (shouldClearApo) {
    try {
      const ms = await bridge.clearApoBolin();
      state = { ...state, micStatus: ms };
      emit();
    } catch {
      // leave silent on stop
    }
  }
  if (shouldRestoreMic) {
    try {
      const ms = await bridge.switchDefaultMicToVirtual(false);
      state = { ...state, micStatus: ms };
      emit();
    } catch {
      // leave silent on stop
    }
  }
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
    const ctx = new AudioCtx({ latencyHint: 'interactive' });
    const outId = state.config.outputId;
    if (outId && 'setSinkId' in ctx && !NON_LOOPBACK_AUDIO_RE.test(state.outputDevices.find((d) => d.deviceId === outId)?.label || '')) {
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
