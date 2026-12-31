// Global singleton Web Audio + Equalizer APO + Virtual Cable engine for bolin之声.
// Survives React tab switches so users can keep DSP / APO running while browsing other pages.
import { bridge, isTauri, type MicStatus } from './tauriBridge';
import { featureDisabledMessage, isFeatureEnabled } from '../config/featureFlags';

// Reject remote-desktop and streaming pseudo-devices (e.g. ToDesk Virtual Audio) so we never show a fake green route.
export const NON_LOOPBACK_AUDIO_RE =
  /todesk|sunshine|parsec|rdp|remote audio|steam streaming|nvidia.*virtual|amd streaming|oculus|meta.*virtual|virtual desktop/i;
// Only a matched VB-CABLE pair has a known playback → recording path.
export function isRealVirtualCable(label: string): boolean {
  return /\bcable input\b.*\bvb-audio virtual cable\b/i.test(label) && !NON_LOOPBACK_AUDIO_RE.test(label);
}

export function isRealVirtualCapture(label: string): boolean {
  return /\bcable output\b.*\bvb-audio virtual cable\b/i.test(label) && !NON_LOOPBACK_AUDIO_RE.test(label);
}

export function isPhysicalInput(label: string): boolean {
  return Boolean(label.trim()) && !NON_LOOPBACK_AUDIO_RE.test(label) &&
    !/cable (?:input|output)|vb-audio|voicemeeter|blackhole|soundflower|virtual|loopback|stereo mix|立体声混音|虚拟/i.test(label);
}

function concrete(id?: string): id is string {
  return Boolean(id && id !== 'default' && id !== 'communications');
}

const STORAGE_KEY = 'apex-studio-bolin-v1';

export type BolinPresetId = 'mild' | 'bolin' | 'berlin_live' | 'blind_boom' | 'russian' | 'nuke';
export type BolinVoiceProfile = 'default' | 'berlin' | 'blind';
export type BolinOutputMode = 'auto' | 'apo' | 'cable' | 'local';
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
}

export interface BolinSessionState {
  config: BolinConfig;
  active: boolean;
  busy: 'starting' | 'stopping' | 'switching' | null;
  gameInput: string;
  restorePending: boolean;
  restoreStalled: boolean;
  detectionError: string | null;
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
  autoSwitchDefaultMic: false,
  inputId: '',
};

function loadSavedConfig(): BolinConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return DEFAULT_CONFIG;
    const presetValid = BOLIN_PRESETS.some((p) => p.id === raw.presetId);
    const num = (v: unknown, fb: number, min: number, max: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fb;
    const modeValid = raw.outputMode === 'cable' || raw.outputMode === 'local' ||
      (raw.outputMode === 'apo' && isFeatureEnabled('micGainAndApo')) ? raw.outputMode : 'auto';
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
      safeLimiter: true,
      outputMode: modeValid,
      autoSwitchDefaultMic: false,
      inputId: typeof raw.inputId === 'string' ? raw.inputId : '',
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

function persistConfig(cfg: BolinConfig) {
  try {
    const { monitorOut: _, autoSwitchDefaultMic: _switch, ...rest } = cfg;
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
  busy: null,
  gameInput: '',
  restorePending: false,
  restoreStalled: false,
  detectionError: null,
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
let generation = 0;
let nativeTask: Promise<void> = Promise.resolve();
let pendingNativeOperations = 0;
let boundInput = '';
let boundOutput = '';
let boundCapture = '';
let restoreApo = false;
let restoreDefault = false;
let restoreBoost = false;

let recorder: MediaRecorder | null = null;
let deviceListenerBound = false;

function emit() {
  listeners.forEach((fn) => fn(state));
}

function cablePair() {
  const outputs = state.outputDevices.filter(d => concrete(d.deviceId) && isRealVirtualCable(d.label));
  const captures = state.inputDevices.filter(d => concrete(d.deviceId) && isRealVirtualCapture(d.label));
  if (outputs.length !== 1 || captures.length !== 1) return null;
  return { playback: outputs[0], capture: captures[0] };
}

function route(): BolinResolvedRoute {
  const { config, micStatus } = state;
  if (config.outputMode !== 'auto') return config.outputMode;
  if (!micStatus?.cableError && (cablePair() || micStatus?.virtualMicFound)) return 'cable';
  if (micStatus?.apoInstalled && isFeatureEnabled('micGainAndApo')) return 'apo';
  return 'cable';
}

export function bolinPreflight(): string | null {
  const { micStatus, config } = state;
  if (config.outputMode === 'local') return null;
  if (!isTauri() || micStatus?.supported === false) return '游戏输出仅支持 Windows 桌面版。此处可选择「仅本机预览」。';
  if (state.detectionError) return state.detectionError;
  if (route() === 'apo') {
    if (!isFeatureEnabled('micGainAndApo')) return '此版本未开放 APO 写入。请选择 VB-Cable 或仅本机预览。';
    if (!micStatus?.apoInstalled) return '未找到 Equalizer APO 配置，请检查现有安装或选择 VB-Cable。';
    if (!micStatus.defaultMicId || !isPhysicalInput(micStatus.defaultMicName || '')) return 'APO 需要将物理麦克风设为 Windows 默认录音设备。';
    if (micStatus.muted || micStatus.volumePercent === 0) return '默认麦克风无声，请检查 Windows 录制设备的静音和音量。';
    return null;
  }
  if (typeof (window.AudioContext?.prototype as SinkContext | undefined)?.setSinkId !== 'function') return '当前 WebView2 不支持指定输出设备，已阻止向默认扬声器播放。';
  if (!micStatus) return '正在检测 Windows 录音设备…';
  if (micStatus?.cableError) return micStatus.cableError;
  if (!cablePair() && (state.inputDevices.some(d => d.label) || !micStatus.virtualMicFound)) {
    return '未找到唯一一对 VB-Cable 设备。请在 Windows 声音设置检查播放端 CABLE Input 和录制端 CABLE Output 是否均已启用。';
  }
  if (!config.inputId && micStatus?.defaultMicName && !isPhysicalInput(micStatus.defaultMicName)) {
    return '默认输入为虚拟或远程设备。请指定物理麦克风防止回授。若列表为空，先在 Windows「录制」中将物理麦设为默认，再重新检测。';
  }
  if (config.inputId && state.inputDevices.some(d => d.label)) {
    const saved = state.inputDevices.find(d => d.deviceId === config.inputId);
    if (!saved) return '上次选择的麦克风已不可用，请重新选择物理麦克风。';
    if (!isPhysicalInput(saved.label)) return '请选择物理麦克风，禁止虚拟回授。';
  }
  if (!config.inputId && state.inputDevices.some(d => d.label) && !state.inputDevices.some(d => isPhysicalInput(d.label))) {
    return '未检测到可用的物理麦克风，请连接物理麦克风后重新检测。';
  }
  const selected = state.inputDevices.find(d => d.deviceId === config.inputId);
  if ((!config.inputId || selected?.label === micStatus?.defaultMicName) &&
      (micStatus?.muted || micStatus?.volumePercent === 0)) {
    return '物理麦克风已静音或音量为零，请检查 Windows「录制 → 属性 → 级别」。';
  }
  return null;
}

function syncIdle() {
  if (!state.active && !state.busy) state = { ...state, resolvedRoute: route() };
  emit();
}

// Serialize native writes with cleanup, including cancellation during a slow IPC call.
function native(work: () => Promise<void>) {
  // Include queued writes before their callbacks can set the restore flags.
  pendingNativeOperations++;
  const task = nativeTask.then(work).finally(() => {
    pendingNativeOperations--;
  });
  nativeTask = task.catch(() => {});
  return task;
}

function acceptNativeStatus(micStatus: MicStatus) {
  // A read overlapping the write may still carry the pre-write snapshot.
  ++statusRequest;
  statusPending = false;
  state = { ...state, micStatus };
}

async function pushApoNow() {
  const id = generation;
  await native(async () => {
    if (id !== generation || state.bypassed) return;
    const { config, micStatus } = state;
    if (!boundInput || micStatus?.defaultMicId !== boundInput) throw new Error('目标麦克风已改变，请重新检测。');
    if (!isFeatureEnabled('micGainAndApo')) throw new Error(featureDisabledMessage('micGainAndApo'));
    restoreApo = true;
    const ms = await bridge.applyApoBolin({
      deviceName: micStatus?.defaultMicName || '',
      deviceId: micStatus?.defaultMicId || '',
      gainDb: config.gainDb, bassDb: config.bassDb, screamDb: config.screamDb,
      russianMode: config.russianMode, voiceProfile: config.voiceProfile,
    });
    if (!ms.apoActive) throw new Error(ms.lastError || 'APO 配置未写入');
    acceptNativeStatus(ms);
  });
}

function scheduleApoSync() {
  window.clearTimeout(apoThrottleTimer);
  const id = generation;
  apoThrottleTimer = window.setTimeout(() => {
    if (id !== generation || !state.active || state.bypassed) return;
    void pushApoNow().catch(e => failSession(id, String(e)));
  }, 80);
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
    const outGain = resolvedRoute === 'cable' && sendingToVirtual ? 1 :
      resolvedRoute === 'local' && config.monitorOut ? 0.32 : 0;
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

const ACTIVE_MIC_MUTED_WARNING = '当前物理麦克风已在 Windows 中静音或音量为 0%，游戏内将无声，请检查录制设备级别。';

let statusRequest = 0;
let statusPending = false;
export async function refreshBolinMicStatus() {
  const request = ++statusRequest;
  statusPending = true;
  try {
    const ms = await bridge.getMicStatus();
    if (request !== statusRequest) return;
    state = { ...state, micStatus: ms, detectionError: ms.lastError };
    // A route is already bound while startup is waiting for a sink or native write.
    if (boundOutput && ms.cableError) {
      await failSession(generation, ms.cableError);
    } else if (boundInput && state.resolvedRoute === 'apo' && (ms.defaultMicId !== boundInput || ms.lastError)) {
      await failSession(generation, 'Windows 默认麦克风已更改或无法读取，请重新检测。');
    } else if (state.active && boundInput && state.resolvedRoute === 'cable' && !state.bypassed) {
      const boundDev = state.inputDevices.find(d => d.deviceId === boundInput);
      const matchesDefault = !ms.virtualMicSwitched &&
        (boundDev ? boundDev.label === ms.defaultMicName : !state.config.inputId);
      if (matchesDefault && (ms.muted || ms.volumePercent === 0)) {
        state = { ...state, lastRouteError: ACTIVE_MIC_MUTED_WARNING };
      } else if (state.lastRouteError === ACTIVE_MIC_MUTED_WARNING) {
        state = { ...state, lastRouteError: null };
      }
    }
  } catch (e) {
    if (request !== statusRequest) return;
    state = { ...state, micStatus: null, detectionError: String(e) };
    if (boundInput && state.resolvedRoute === 'apo') await failSession(generation, String(e));
  }
  if (request !== statusRequest) return;
  statusPending = false;
  syncIdle();
}

let deviceRequest = 0;
let devicesPending = false;
export async function refreshBolinDevices() {
  const request = ++deviceRequest;
  devicesPending = true;
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    if (request !== deviceRequest) return;
    const inputDevices = list.filter(d => d.kind === 'audioinput' && concrete(d.deviceId));
    const outputDevices = list.filter(d => d.kind === 'audiooutput' && concrete(d.deviceId));
    state = { ...state, inputDevices, outputDevices,
      lastRouteError: state.busy === 'starting' ? null : state.lastRouteError };
    if (boundInput && state.resolvedRoute !== 'apo') {
      const pair = cablePair();
      if (!inputDevices.some(d => d.deviceId === boundInput && isPhysicalInput(d.label)) ||
          (boundOutput && (pair?.playback.deviceId !== boundOutput || pair.capture.deviceId !== boundCapture))) {
        await failSession(generation, '录音设备或 VB-Cable 已断开，请检查连接后重新开启。');
      }
    }
  } catch (e) {
    if (request !== deviceRequest) return;
    const message = '无法枚举音频设备，请检查麦克风权限：' + String(e);
    state = { ...state, inputDevices: [], outputDevices: [],
      lastRouteError: state.restorePending || state.restoreStalled || state.busy === 'stopping' ? state.lastRouteError : message };
    if (boundInput && state.resolvedRoute !== 'apo') await failSession(generation, message);
  }
  if (request !== deviceRequest) return;
  devicesPending = false;
  syncIdle();
}

// Only the latest reads publish. A stop also publishes, waking a cancelled
// start even if a superseded browser or IPC request never settles.
function nextSessionUpdate() {
  return new Promise<void>(resolve => {
    const wake = () => {
      listeners.delete(wake);
      resolve();
    };
    listeners.add(wake);
  });
}

export async function redetectBolinDevices() {
  if (!state.active && !state.busy && !state.restorePending && !state.restoreStalled) state = { ...state, lastRouteError: null };
  await Promise.all([refreshBolinMicStatus(), refreshBolinDevices()]);
}

export function updateBolinConfig(patch: Partial<BolinConfig>) {
  if ((state.busy || state.active || state.restorePending || state.restoreStalled) && (patch.outputMode !== undefined || patch.inputId !== undefined ||
      patch.autoSwitchDefaultMic !== undefined)) return;
  const config = { ...state.config, ...patch, safeLimiter: true };
  if (patch.outputMode !== undefined) config.monitorOut = false;
  persistConfig(config);
  const reselect = patch.outputMode !== undefined || patch.inputId !== undefined;
  state = { ...state, config, lastRouteError: reselect && !state.restorePending && !state.restoreStalled ? null : state.lastRouteError };
  applyDspSmooth();
  syncIdle();
  if (state.active && !state.busy && !state.bypassed && state.resolvedRoute === 'apo') scheduleApoSync();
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

async function clearApo() {
  acceptNativeStatus(await bridge.clearApoBolin());
  restoreApo = false;
}

export async function clearBolinApo() {
  if (state.active || state.busy || state.restorePending || state.restoreStalled) throw new Error('请先停止并完成还原。');
  await native(clearApo);
  syncIdle();
}

async function restoreSystem() {
  await native(async () => {
    const errors: string[] = [];
    if (restoreApo || state.micStatus?.apoActive) {
      restoreApo = true;
      try {
        await clearApo();
      } catch (e) { errors.push(String(e)); }
    }
    if (restoreDefault || state.micStatus?.virtualMicSwitched) {
      restoreDefault = true;
      try {
        const micStatus = await bridge.switchDefaultMicToVirtual(false);
        state = { ...state, micStatus };
        restoreDefault = false;
      } catch (e) { errors.push(String(e)); }
    }
    if (restoreBoost || state.micStatus?.boosted) {
      restoreBoost = true;
      try {
        const micStatus = await bridge.setMicBoost(false);
        state = { ...state, micStatus };
        restoreBoost = false;
      } catch (e) { errors.push(String(e)); }
    }
    ++statusRequest;
    statusPending = false;
    state = { ...state, restorePending: errors.length > 0 };
    if (errors.length) throw new Error('系统还原未完成，请重试：' + errors.join('；'));
  });
}

export async function setBolinBoost(enable: boolean) {
  if (state.busy || state.active || state.restorePending || state.restoreStalled) return;
  if (enable && !isFeatureEnabled('micGainAndApo')) throw new Error(featureDisabledMessage('micGainAndApo'));
  try {
    await native(async () => {
      restoreBoost = true;
      const ms = await bridge.setMicBoost(enable);
      restoreBoost = ms.boosted;
      acceptNativeStatus(ms);
      emit();
    });
  } catch (e) {
    await failSession(generation, String(e), !enable);
    throw e;
  }
}

async function switchDefault() {
  if (!isFeatureEnabled('micGainAndApo') || !state.config.autoSwitchDefaultMic) return;
  const id = generation;
  await native(async () => {
    if (id !== generation) return;
    restoreDefault = true;
    const ms = await bridge.switchDefaultMicToVirtual(true, state.gameInput);
    if (!ms.virtualMicSwitched || ms.defaultMicName !== state.gameInput) throw new Error('未能确认默认录音设备，请关闭自动切换并在游戏中手动选择。');
    acceptNativeStatus(ms);
  });
}

export async function setBolinBypassed(bypassed: boolean) {
  if (!state.active || state.busy || state.bypassed === bypassed) return;
  const id = generation;
  window.clearTimeout(apoThrottleTimer);
  state = { ...state, busy: 'switching', bypassed };
  applyDspSmooth();
  emit();
  try {
    if (bypassed) await restoreSystem();
    else if (state.resolvedRoute === 'apo') await pushApoNow();
    else if (state.resolvedRoute === 'cable') await switchDefault();
    if (id !== generation) return;
    state = { ...state, busy: null };
    emit();
  } catch (e) {
    await failSession(id, String(e), bypassed && state.restorePending);
  }
}

function startGateLoop() {
  if (gateTimer) window.clearInterval(gateTimer);
  const buf = new Uint8Array(256);
  let lastTick = performance.now();
  gateTimer = window.setInterval(() => {
    if (!audioCtx || !inputAnalyser || !gateGainNode) return;
    const now = performance.now();
    const dt = now - lastTick;
    lastTick = now;
    if (!state.config.gateEnabled || state.bypassed) {
      gateGainNode.gain.setTargetAtTime(1.0, audioCtx.currentTime, 0.01);
      if (!state.gateOpen) {
        state = { ...state, gateOpen: true };
        emit();
      }
      return;
    }
    if (dt > 120) {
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

type SinkContext = AudioContext & { sinkId?: string; setSinkId?: (id: string) => Promise<void> };

async function acquirePhysicalMic(id: number) {
  const { inputId } = state.config;
  const selected = inputId ? state.inputDevices.find(d => d.deviceId === inputId)
    : state.inputDevices.find(d => d.label === state.micStatus?.defaultMicName);
  if (selected?.label && !isPhysicalInput(selected.label)) throw new Error('请选择物理麦克风，禁止虚拟回授。');
  const open = async (deviceId?: string) => {
    const media = await navigator.mediaDevices.getUserMedia({ audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: false, noiseSuppression: false, autoGainControl: false,
    } });
    if (id !== generation) {
      media.getTracks().forEach(t => t.stop());
      return;
    }
    stream = media;
    return media.getAudioTracks()[0];
  };
  let track = await open(concrete(inputId) ? inputId : selected?.deviceId);
  if (id !== generation) return;
  void refreshBolinDevices();
  while (id === generation && (devicesPending || statusPending)) await nextSessionUpdate();
  if (id !== generation) return;
  const error = bolinPreflight();
  if (error) throw new Error(error);
  if (!track || !isPhysicalInput(track.label)) throw new Error('当前输入不是可确认的物理麦克风。请在下方选择物理设备，禁止回授。');
  const settings = track.getSettings();
  // A Windows default alias may follow the default switch straight back into the cable.
  if (!concrete(settings.deviceId)) {
    const matches = state.inputDevices.filter(d => isPhysicalInput(d.label) &&
      ((settings.groupId && d.groupId === settings.groupId) || d.label === track?.label));
    if (matches.length !== 1) throw new Error('请在下方指定一个物理麦克风后重新开启。');
    track.stop();
    track = await open(matches[0].deviceId);
    if (id !== generation) return;
  }
  const actual = track?.getSettings().deviceId;
  if (!concrete(actual) || (concrete(inputId) && actual !== inputId) ||
      !state.inputDevices.some(d => d.deviceId === actual && isPhysicalInput(d.label)) ||
      !track || !isPhysicalInput(track.label) || track.readyState !== 'live') {
    throw new Error('物理麦克风不可用，请重新选择输入设备。');
  }
  boundInput = actual;
  track.addEventListener('ended', () => void failSession(id, '物理麦克风已断开。'));
  return track;
}

function createGraph(ctx: AudioContext, mediaStream: MediaStream) {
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
  gate.connect(preGain);
  preGain.connect(ruHp);
  ruHp.connect(ruLp);
  ruLp.connect(ruNasal);
  ruNasal.connect(bass);
  bass.connect(scream);
  scream.connect(shaper);
  shaper.connect(wet);

  // Hard ceiling after the wet/dry sum, including local monitoring.
  const limiter = ctx.createWaveShaper();
  limiter.curve = new Float32Array([-0.85, -0.5, 0, 0.5, 0.85]);
  dry.connect(limiter);
  wet.connect(limiter);
  limiter.connect(outAnalyser);
  outAnalyser.connect(monGain);
  monGain.connect(ctx.destination);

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
}

export async function startBolinEngine() {
  if (state.active || state.busy || state.restorePending || state.restoreStalled) return;
  const id = ++generation;
  state = { ...state, busy: 'starting', lastRouteError: null, bypassed: false };
  emit();
  try {
    void redetectBolinDevices();
    while (id === generation && (devicesPending || statusPending)) await nextSessionUpdate();
    if (id !== generation) return;
    if (state.lastRouteError && route() !== 'apo') throw new Error(state.lastRouteError);
    const error = bolinPreflight();
    if (error) throw new Error(error);
    const resolvedRoute = route();
    state = { ...state, resolvedRoute };
    if (resolvedRoute === 'apo') {
      boundInput = state.micStatus!.defaultMicId!;
      state = { ...state, gameInput: state.micStatus!.defaultMicName! };
      await pushApoNow();
    } else {
      const track = await acquirePhysicalMic(id);
      if (id !== generation || !track || !stream) return;
      const ctx: SinkContext = new window.AudioContext({ latencyHint: 'interactive' });
      audioCtx = ctx;
      if (resolvedRoute === 'cable') {
        const pair = cablePair();
        if (!pair) throw new Error('请检查 VB-Cable 播放端 CABLE Input 与录制端 CABLE Output，两端都必须可用。');
        boundOutput = pair.playback.deviceId;
        boundCapture = pair.capture.deviceId;
        if (!ctx.setSinkId) throw new Error('WebView2 无法指定 CABLE Input。');
        await ctx.setSinkId(boundOutput);
        if (id !== generation) return;
        if (ctx.sinkId !== boundOutput) throw new Error('无法确认 CABLE Input 输出，已阻止默认扬声器播放。');
        ctx.addEventListener('sinkchange', () => {
          if (ctx.sinkId !== boundOutput) void failSession(id, 'VB-Cable 输出设备已变化。');
        });
        state = { ...state, gameInput: pair.capture.label };
      }
      await ctx.resume();
      while (id === generation && (devicesPending || statusPending)) await nextSessionUpdate();
      if (id !== generation) return;
      const preflight = bolinPreflight();
      if (preflight) throw new Error(preflight);
      if (ctx.state !== 'running') throw new Error('音频引擎未运行，请检查设备占用。');
      ctx.addEventListener('statechange', () => {
        if (ctx.state !== 'running') void failSession(id, '音频引擎中断，请检查设备后重试。');
      });
      createGraph(ctx, stream);
      if (resolvedRoute === 'cable') await switchDefault();
      while (id === generation && (devicesPending || statusPending)) await nextSessionUpdate();
      if (id !== generation) return;
      if (resolvedRoute === 'cable' && state.detectionError) throw new Error(state.detectionError);
      const pair = cablePair();
      if (track.readyState !== 'live' || (resolvedRoute === 'cable' &&
        (ctx.sinkId !== boundOutput || pair?.capture.deviceId !== boundCapture || pair.playback.deviceId !== boundOutput))) {
        throw new Error('音频设备已断开。');
      }
      state = { ...state, sendingToVirtual: resolvedRoute === 'cable' };
      applyDspSmooth();
      startGateLoop();
    }
    if (id !== generation) return;
    state = { ...state, active: true, busy: null, gateOpen: true };
    emit();
  } catch (e) {
    if (id !== generation) return;
    const reason = e instanceof Error && e.name === 'NotAllowedError'
      ? '权限被拒绝，请检查 Windows「隐私和安全性 → 麦克风 → 允许桌面应用访问麦克风」及应用音频权限。'
      : e instanceof Error && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')
        ? '设备不可用，请重新选择物理麦克风并检查 VB-Cable。' : String(e);
    await failSession(id, '启动失败：' + reason);
    throw e;
  }
}

async function failSession(id: number, message: string, skipImmediateRestore = false) {
  if (id === generation) await stopBolinEngine(message, skipImmediateRestore);
}

const DEFAULT_RESTORE_STALL_MS = 8000;
const RESTORE_STALL_MESSAGE =
  '还原尚未完成，等待原生操作结束：原生音频/APO 写入尚未返回，为防止晚写入覆盖恢复，已阻止新启动与写入并保留还原快照。原生操作仍可能写入系统，请不要重启应用或手动修改音频配置。若持续无响应，请保留现场并联系技术支持，确认原生操作已经结束后再核对还原。';
let restoreStallMs = DEFAULT_RESTORE_STALL_MS;
let restoreStallTimer = 0;
let restoring: Promise<void> | null = null;
let stopping: Promise<void> | null = null;
let closingAudio = false;
let stopReason: string | null = null;

export function setBolinRestoreStallTimeoutMs(ms: number) {
  restoreStallMs = Number.isFinite(ms) && ms > 0 ? Math.max(1, ms) : DEFAULT_RESTORE_STALL_MS;
}

function clearRestoreStallTimer() {
  if (restoreStallTimer) {
    window.clearTimeout(restoreStallTimer);
    restoreStallTimer = 0;
  }
}

function restoreWhileStopping() {
  clearRestoreStallTimer();
  let settled = false;
  let restoreFailed = false;
  state = { ...state, restorePending: false, restoreStalled: false, lastRouteError: stopReason };
  restoreStallTimer = window.setTimeout(() => {
    restoreStallTimer = 0;
    if (settled) return;
    state = {
      ...state,
      restoreStalled: true,
      lastRouteError: [stopReason, RESTORE_STALL_MESSAGE].filter(Boolean).join('；'),
    };
    emit();
  }, restoreStallMs);
  restoring = restoreSystem().catch(e => {
    restoreFailed = true;
    state = {
      ...state,
      restoreStalled: false,
      lastRouteError: [stopReason, String(e)].filter(Boolean).join('；'),
    };
  }).finally(() => {
    settled = true;
    clearRestoreStallTimer();
    restoring = null;
    const nextBusy = !closingAudio && state.busy === 'stopping' ? null : state.busy;
    state = {
      ...state,
      busy: nextBusy,
      restoreStalled: false,
      lastRouteError: restoreFailed ? state.lastRouteError : stopReason,
      resolvedRoute: !state.active && !nextBusy ? route() : state.resolvedRoute,
    };
    emit();
  });
  emit();
  return restoring;
}

export async function stopBolinEngine(reason: string | null = null, skipImmediateRestore = false) {
  if (state.busy === 'stopping') {
    if (restoring) {
      await (stopping ?? restoring);
      return;
    }
    if (state.restorePending) {
      stopReason = reason;
      await restoreWhileStopping();
      return;
    }
    if (stopping) {
      await stopping;
    }
    return;
  }
  if (
    reason === null &&
    !state.active &&
    !state.busy &&
    !state.restorePending &&
    !state.restoreStalled &&
    !restoring &&
    !stopping &&
    !closingAudio &&
    !audioCtx &&
    !stream &&
    !recorder &&
    !boundInput &&
    !boundOutput &&
    !boundCapture &&
    !restoreApo &&
    !restoreDefault &&
    !restoreBoost &&
    pendingNativeOperations === 0 &&
    !state.micStatus?.apoActive &&
    !state.micStatus?.virtualMicSwitched &&
    !state.micStatus?.boosted &&
    !apoThrottleTimer &&
    !gateTimer &&
    !recordTimer
  ) {
    return;
  }
  ++deviceRequest;
  ++generation;
  ++statusRequest;
  devicesPending = statusPending = false;
  stopReason = reason;
  state = { ...state, active: false, busy: 'stopping', bypassed: false, sendingToVirtual: false,
    gameInput: '', recording: false, testingTone: false, gateOpen: true, restoreStalled: false, lastRouteError: reason,
    config: { ...state.config, monitorOut: false } };
  emit();
  monitorGainNode?.disconnect();
  boundInput = boundOutput = boundCapture = '';
  if (apoThrottleTimer) {
    window.clearTimeout(apoThrottleTimer);
    apoThrottleTimer = 0;
  }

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
  const closing = audioCtx;
  audioCtx = null;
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

  const currentStop = (async () => {
    closingAudio = Boolean(closing);
    // Queue restoration immediately, even if the browser stalls while closing the context.
    if (!skipImmediateRestore) {
      restoreWhileStopping();
    } else {
      state = { ...state, restorePending: true };
      emit();
    }
    if (closing) {
      try {
        await closing.close();
      } catch {
        // A failed close must not prevent system restoration.
      } finally {
        closingAudio = false;
      }
    }
    while (restoring) await restoring;
    if (state.busy === 'stopping') {
      state = { ...state, busy: null };
      syncIdle();
    }
  })().finally(() => {
    if (stopping === currentStop) stopping = null;
  });
  stopping = currentStop;
  await currentStop;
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
      if (recorder !== rec) return;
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
  if (state.testingTone || !state.active || !state.sendingToVirtual || !audioCtx ||
    (audioCtx as SinkContext).sinkId !== boundOutput) throw new Error('请先连接 VB-Cable。');
  const ctx = audioCtx;
  state = { ...state, testingTone: true };
  emit();
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    const level = 0.1;
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(level, ctx.currentTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.52);
    await new Promise((r) => window.setTimeout(r, 560));
    if (audioCtx !== ctx) throw new Error('输出已停止');
  } finally {
    if (audioCtx === ctx) {
      state = { ...state, testingTone: false };
      emit();
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    void stopBolinEngine();
  });
}
