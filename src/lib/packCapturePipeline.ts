// Stage B: Bounded, Apex-process-only audio-triggered pack capture state machine,
// frame segmenter, per-slot reward parser, optional offline RapidOCR adapter, and
// Stage A ledger payload emitter. Pure TypeScript, zero external runtime deps.
//
// Hard safety invariants:
// - Never listens unless explicitly user-enabled AND bound to a verified Apex PID/HWND.
// - Never calls getUserMedia / desktop audio mix / CopyFromScreen desktop capture.
// - Audio peaks ONLY arm/extend a bounded visual capture window; audio alone NEVER counts a pack.
// - Fixed 10 Hz schedule (100 ms), 6 s window, 12 s continuous hard cap, 0.6 s peak debounce,
//   0.5 s (5-frame) boundary overlap, max 2 pending segments / 96 MiB memory budget.
// - Low-confidence, unknown pack kind, or unknown shard attribution -> pendingReview (no pity advance).
// - Only confirmed Heirloom Shards from an eligible StandardApex pack may trigger a pity reset.

import {
  FP_BANDS,
  FP_FFT_SIZE,
  FP_HOP_SIZE,
  type AudioFingerprint,
  computeSpectralFrame,
  matchFingerprintWindow,
  resampleTo16k,
} from './audioFingerprint.ts';

export const PACK_CAPTURE_HZ = 10;
export const PACK_FRAME_INTERVAL_MS = 1000 / PACK_CAPTURE_HZ; // 100 ms
export const PACK_WINDOW_MS = 6_000;
export const PACK_HARD_CAP_MS = 12_000;
export const PACK_DEBOUNCE_MS = 600;
export const PACK_OVERLAP_MS = 500;
export const PACK_OVERLAP_FRAMES = 5;
export const PACK_MAX_PENDING_SEGMENTS = 2;
export const PACK_MAX_MEMORY_BYTES = 96 * 1024 * 1024; // 96 MiB
export const PACK_MAX_CROP_RETENTION_BYTES = 32 * 1024 * 1024; // 32 MiB
export const PACK_MAX_CROP_RETENTION_MS = 24 * 60 * 60 * 1000; // 24 hours
export const PACK_MIN_VISUAL_CONFIDENCE = 0.75;
export const PACK_FALSE_TRIGGER_PAUSE_THRESHOLD = 5;
export const PACK_RULE_VERSION = 'apex-pity-v1';

export type PackSource = 'level' | 'battlePass' | 'event' | 'purchased' | 'unknown';
export type PackKind =
  | 'standardApex'
  | 'collectionEvent'
  | 'thematicEvent'
  | 'milestoneEvent'
  | 'retroCollection'
  | 'alternateReward'
  | 'bonusReveal'
  | 'unknown';
export type PackSlotRarity = 'common' | 'rare' | 'epic' | 'legendary' | 'heirloom' | 'unknown';
export type SlotItemKind = 'cosmetic' | 'craftingMetals' | 'heirloomShards' | 'mythicItem' | 'unknown';
export type HeirloomRewardKind =
  | 'none'
  | 'redGlowUnverified'
  | 'mythicItemDirect'
  | 'confirmedNormalPackShards'
  | 'unknownAttribution';
export type OpeningStatus = 'confirmed' | 'pendingReview' | 'rejected';
export type CaptureScreenKind =
  | 'packResult'
  | 'packAnimation'
  | 'store'
  | 'rewardPreview'
  | 'wallet'
  | 'eventPage'
  | 'lobby'
  | 'unknown';

export type CaptureMachinePhase =
  | 'idle'
  | 'armed'
  | 'capturing'
  | 'paused'
  | 'unavailable';

export interface VerifiedApexTarget {
  processName: string;
  pid: number;
  hwnd: number;
  accountId: string;
  windowsBuild?: number;
}

export interface ProcessAudioCapability {
  available: boolean;
  reason?: string;
}

const ALLOWED_APEX_EXES = new Set(['r5apex.exe', 'r5apex_dx12.exe']);
export const MIN_WINDOWS_PROCESS_LOOPBACK_BUILD = 20348;

export function isVerifiedApexProcessName(name: string): boolean {
  const base = name.trim().replace(/^.*[\\/]/, '').toLowerCase();
  return ALLOWED_APEX_EXES.has(base);
}

export function isConfirmedAccountId(accountId: string | null | undefined): boolean {
  if (!accountId) return false;
  const trimmed = accountId.trim();
  return trimmed.length > 0 && trimmed.toLowerCase() !== 'default';
}

export function checkProcessLoopbackAvailability(opts: {
  platform: string;
  windowsBuild?: number;
  hasPackTemplate: boolean;
  target: VerifiedApexTarget | null;
}): ProcessAudioCapability {
  if (opts.platform !== 'win32') {
    return { available: false, reason: 'process_loopback_requires_windows' };
  }
  if ((opts.windowsBuild ?? 0) < MIN_WINDOWS_PROCESS_LOOPBACK_BUILD) {
    return { available: false, reason: 'windows_build_below_20348' };
  }
  if (!opts.hasPackTemplate) {
    return { available: false, reason: 'pack_audio_template_missing' };
  }
  if (!opts.target || !isVerifiedApexProcessName(opts.target.processName) || opts.target.pid <= 0 || opts.target.hwnd <= 0) {
    return { available: false, reason: 'apex_process_or_hwnd_unverified' };
  }
  if (!isConfirmedAccountId(opts.target.accountId)) {
    return { available: false, reason: 'account_id_unconfirmed' };
  }
  return { available: true };
}

/** Optional offline RapidOCR adapter contract (never auto-downloads models or binaries). */
export interface RapidOcrConfig {
  binaryPath?: string;
  modelDir?: string;
  checkFileExists?: (path: string) => boolean;
}

export interface RapidOcrProbeResult {
  available: boolean;
  engine: 'rapidocr-offline' | 'unavailable';
  reason?: string;
}

export function probeOfflineRapidOcr(config: RapidOcrConfig): RapidOcrProbeResult {
  const binary = config.binaryPath?.trim() ?? '';
  const modelDir = config.modelDir?.trim() ?? '';
  if (!binary || !modelDir) {
    return {
      available: false,
      engine: 'unavailable',
      reason: 'rapidocr_not_configured',
    };
  }
  const exists = config.checkFileExists ?? (() => false);
  if (!exists(binary)) {
    return {
      available: false,
      engine: 'unavailable',
      reason: 'rapidocr_binary_missing',
    };
  }
  const requiredModels = ['det.onnx', 'cls.onnx', 'rec.onnx'];
  const missing = requiredModels.filter((m) => !exists(`${modelDir.replace(/[\\/]+$/, '')}/${m}`));
  if (missing.length > 0) {
    return {
      available: false,
      engine: 'unavailable',
      reason: `rapidocr_models_missing:${missing.join(',')}`,
    };
  }
  return { available: true, engine: 'rapidocr-offline' };
}

export interface RawSlotEvidence {
  slotIndex: number;
  textLines: string[];
  colorHint?: PackSlotRarity;
  iconHint?: SlotItemKind;
  ocrConfidence: number;
  colorConfidence?: number;
}

export interface CapturedWindowFrame {
  frameIndex: number;
  monotonicMs: number;
  utcIso: string;
  pid: number;
  hwnd: number;
  foregroundHwnd: number;
  minimized?: boolean;
  occluded?: boolean;
  blackFrame?: boolean;
  byteSize: number;
  /** Compact visual signature for detecting animation vs stable plateau without full-frame storage */
  visualSignature: string;
  /** Pre-classified or OCR-extracted screen lines (only local game window ROI) */
  headerLines?: string[];
  footerLines?: string[];
  headerConfidence?: number;
  slots?: RawSlotEvidence[];
  sourceHint?: PackSource;
  packKindHint?: PackKind;
  /** Optional explicit non-pack screen hint (store, wallet, preview, etc.) */
  screenHint?: CaptureScreenKind;
  /** Optional F9 manual re-capture marker */
  manualRecapture?: boolean;
}

export interface PackSlot {
  slotIndex: number;
  itemName: string | null;
  quantity: number;
  rarity: PackSlotRarity;
  kind: SlotItemKind;
  confidence: number;
}

export interface SealedCaptureSegment {
  segmentId: string;
  sessionId: string;
  captureEpoch: number;
  accountId: string;
  pid: number;
  hwnd: number;
  startedAtMs: number;
  endedAtMs: number;
  sealReason: 'window_elapsed' | 'hard_cap_12s' | 'window_invalid' | 'game_closed' | 'stopped' | 'account_switched';
  audioAnchorIds: string[];
  audioAnchorMs?: number[];
  frames: CapturedWindowFrame[];
  droppedFrames: number;
  totalBytes: number;
  incomplete: boolean;
  overlapFromSegmentId?: string;
}

export interface StageAPackOpeningPayload {
  accountId: string;
  openingId: string;
  sessionId: string;
  sequenceInSession: number;
  openedAtUtc: string;
  monotonicMs: number;
  signalKind: 'visualConfirmed' | 'manual';
  source: PackSource;
  packKind: PackKind;
  actualOpened: number;
  heirloomReward: HeirloomRewardKind;
  linkedOpeningId: string | null;
  audioAnchorIds: string[];
  slots: PackSlot[];
  confidence: number;
  status: OpeningStatus;
  ruleVersion: string;
  evidenceSummary: string;
}

// ===== Audio peak detector reusing audioFingerprint.ts (pack-only, independent of elim session) =====

/** Wire-compatible schema matching Rust `pack_capture::PackAudioTemplate`. */
export interface PackAudioTemplateJson {
  label: string;
  frames: number;
  bands: number;
  data: number[];
}

export function isValidPackAudioTemplate(
  tpl: Partial<PackAudioTemplateJson> | null | undefined,
): tpl is PackAudioTemplateJson {
  if (
    !tpl ||
    typeof tpl.label !== 'string' ||
    typeof tpl.frames !== 'number' ||
    !Number.isInteger(tpl.frames) ||
    tpl.frames < 4 ||
    tpl.bands !== FP_BANDS ||
    !Array.isArray(tpl.data) ||
    tpl.data.length !== tpl.frames * FP_BANDS
  ) {
    return false;
  }
  for (let i = 0; i < tpl.data.length; i++) {
    if (typeof tpl.data[i] !== 'number' || !Number.isFinite(tpl.data[i])) return false;
  }
  return true;
}

// Same SHA-256 over the exact UTF-8 resource bytes as Rust. No calibrated release yet.
// Schema validation and the low-level matcher remain available for offline calibration.
const APPROVED_PACK_TEMPLATE_SHA256: readonly string[] = [];
const approvedTemplates = new WeakSet<PackAudioTemplateJson>();

export async function loadApprovedPackAudioTemplate(raw: string): Promise<PackAudioTemplateJson | null> {
  try {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    if (!APPROVED_PACK_TEMPLATE_SHA256.includes(digest)) return null;
    const template = JSON.parse(raw);
    if (!isValidPackAudioTemplate(template)) return null;
    Object.freeze(template.data);
    approvedTemplates.add(Object.freeze(template));
    return template;
  } catch {
    return null;
  }
}

export interface PackAudioDetectorOptions {
  template: Pick<AudioFingerprint, 'label' | 'frames' | 'bands' | 'data'>;
  thresholdPct?: number;
  debounceMs?: number;
}

export class PackAudioTriggerMatcher {
  private readonly template: Pick<AudioFingerprint, 'label' | 'frames' | 'bands' | 'data'>;
  private readonly thresholdPct: number;
  private readonly debounceMs: number;
  private ring: number[] = [];
  private sampleBuf: number[] = [];
  private lastAcceptedMs = -Infinity;
  private anchorSeq = 0;

  constructor(opts: PackAudioDetectorOptions) {
    this.template = opts.template;
    this.thresholdPct = Math.min(95, Math.max(45, Math.round(opts.thresholdPct ?? 68)));
    this.debounceMs = opts.debounceMs ?? PACK_DEBOUNCE_MS;
  }

  reset(): void {
    this.ring = [];
    this.sampleBuf = [];
    this.lastAcceptedMs = -Infinity;
  }

  /**
   * Scores pre-extracted row-major 16-band spectral frames (`length == hayFrames * FP_BANDS`)
   * using the exact same 2D ZNCC matcher as live process-loopback PCM.
   */
  scoreSpectralFrames(spectralFrames: ArrayLike<number>): {
    score: number;
    scorePct: number;
    bestFrame: number;
  } {
    if (spectralFrames.length % FP_BANDS !== 0) {
      return { score: 0, scorePct: 0, bestFrame: -1 };
    }
    const hayFrames = Math.floor(spectralFrames.length / FP_BANDS);
    if (hayFrames < this.template.frames) {
      return { score: 0, scorePct: 0, bestFrame: -1 };
    }
    const { score, bestFrame } = matchFingerprintWindow(
      this.template.data,
      this.template.frames,
      spectralFrames,
      hayFrames,
      FP_BANDS,
    );
    return { score, scorePct: Math.round(score * 100), bestFrame };
  }

  /**
   * Feeds pre-extracted 16-band normalized spectral frames into the bounded sliding ring and
   * applies the exact same threshold and 0.6s debounce as `pushProcessPcm`.
   */
  pushSpectralFrames(
    spectralFrames: ArrayLike<number>,
    monotonicMs: number,
  ): { matched: boolean; scorePct: number; debounced: boolean; anchorId: string | null } {
    const usableLen = Math.floor(spectralFrames.length / FP_BANDS) * FP_BANDS;
    if (usableLen === 0) {
      return { matched: false, scorePct: 0, debounced: false, anchorId: null };
    }
    for (let i = 0; i < usableLen; i++) this.ring.push(spectralFrames[i]);
    const maxFrames = this.template.frames + 16;
    const maxLen = maxFrames * FP_BANDS;
    if (this.ring.length > maxLen) {
      this.ring.splice(0, this.ring.length - maxLen);
    }
    const { scorePct } = this.scoreSpectralFrames(this.ring);
    if (scorePct < this.thresholdPct) {
      return { matched: false, scorePct, debounced: false, anchorId: null };
    }
    if (monotonicMs - this.lastAcceptedMs < this.debounceMs) {
      return { matched: true, scorePct, debounced: true, anchorId: null };
    }
    this.lastAcceptedMs = monotonicMs;
    this.anchorSeq += 1;
    return {
      matched: true,
      scorePct,
      debounced: false,
      anchorId: `pack-aud-${this.anchorSeq}-${Math.round(monotonicMs)}`,
    };
  }

  /** Feed game-process-loopback PCM chunk (never mic, never desktop mix). Discards PCM immediately. */
  pushProcessPcm(
    pcm: Float32Array,
    sampleRate: number,
    monotonicMs: number,
  ): { matched: boolean; scorePct: number; debounced: boolean; anchorId: string | null } {
    const resampled = resampleTo16k(pcm, sampleRate);
    for (let i = 0; i < resampled.length; i++) this.sampleBuf.push(resampled[i]);

    const appendedFrames: number[] = [];
    while (this.sampleBuf.length >= FP_FFT_SIZE) {
      const chunk = new Float32Array(this.sampleBuf.slice(0, FP_FFT_SIZE));
      this.sampleBuf.splice(0, FP_HOP_SIZE);
      const frame = computeSpectralFrame(chunk, 0);
      if (!frame) continue;
      for (let b = 0; b < FP_BANDS; b++) appendedFrames.push(frame[b]);
    }
    if (appendedFrames.length === 0) {
      return { matched: false, scorePct: 0, debounced: false, anchorId: null };
    }
    return this.pushSpectralFrames(appendedFrames, monotonicMs);
  }
}

// ===== Bounded Capture State Machine & Independent FIFO =====

export interface PackCaptureStateSnapshot {
  phase: CaptureMachinePhase;
  enabled: boolean;
  sessionId: string | null;
  captureEpoch: number;
  target: VerifiedApexTarget | null;
  activeSegmentStartMs: number | null;
  activeDeadlineMs: number | null;
  pendingSegmentsCount: number;
  pendingMemoryBytes: number;
  droppedSegmentsCount: number;
  consecutiveFalseTriggers: number;
  pausedReason: string | null;
  unavailableReason: string | null;
}

interface ActiveWindow {
  segmentId: string;
  startedAtMs: number;
  deadlineMs: number;
  hardCapMs: number;
  lastPeakMs: number;
  nextFrameDueMs: number;
  audioAnchorIds: string[];
  audioAnchorMs: number[];
  frames: CapturedWindowFrame[];
  droppedFrames: number;
  totalBytes: number;
  incomplete: boolean;
  overlapFromSegmentId?: string;
}

export class PackCaptureStateMachine {
  private phase: CaptureMachinePhase = 'idle';
  private enabled = false;
  private target: VerifiedApexTarget | null = null;
  private sessionId: string | null = null;
  private captureEpoch = 0;
  private segmentSeq = 0;
  private active: ActiveWindow | null = null;
  private fifo: SealedCaptureSegment[] = [];
  private droppedSegmentsCount = 0;
  private consecutiveFalseTriggers = 0;
  private pausedReason: string | null = null;
  private unavailableReason: string | null = null;
  private soundboardSuppressUntilMs = -Infinity;
  private preRollBuffer: CapturedWindowFrame[] = [];
  private seenAnchorIds = new Set<string>();
  private static readonly MAX_SEEN_ANCHOR_IDS = 512;

  private rememberAnchorId(anchorId: string): void {
    if (this.seenAnchorIds.has(anchorId)) return;
    if (this.seenAnchorIds.size >= PackCaptureStateMachine.MAX_SEEN_ANCHOR_IDS) {
      const oldest = this.seenAnchorIds.values().next().value;
      if (oldest !== undefined) this.seenAnchorIds.delete(oldest);
    }
    this.seenAnchorIds.add(anchorId);
  }

  getState(): PackCaptureStateSnapshot {
    const pendingBytes =
      (this.active?.totalBytes ?? 0) + this.fifo.reduce((acc, s) => acc + s.totalBytes, 0);
    return {
      phase: this.phase,
      enabled: this.enabled,
      sessionId: this.sessionId,
      captureEpoch: this.captureEpoch,
      target: this.target ? { ...this.target } : null,
      activeSegmentStartMs: this.active?.startedAtMs ?? null,
      activeDeadlineMs: this.active?.deadlineMs ?? null,
      pendingSegmentsCount: this.fifo.length,
      pendingMemoryBytes: pendingBytes,
      droppedSegmentsCount: this.droppedSegmentsCount,
      consecutiveFalseTriggers: this.consecutiveFalseTriggers,
      pausedReason: this.pausedReason,
      unavailableReason: this.unavailableReason,
    };
  }

  /** Arm listener ONLY after explicit user opt-in and verified Apex PID/HWND + confirmed accountId. */
  arm(opts: {
    userEnabled: boolean;
    platform: string;
    windowsBuild?: number;
    hasPackTemplate: boolean;
    target: VerifiedApexTarget | null;
    sessionId: string;
  }): ProcessAudioCapability {
    this.stop('rearm');
    if (!opts.userEnabled) {
      this.enabled = false;
      this.phase = 'idle';
      return { available: false, reason: 'user_not_enabled' };
    }
    const cap = checkProcessLoopbackAvailability({
      platform: opts.platform,
      windowsBuild: opts.windowsBuild,
      hasPackTemplate: opts.hasPackTemplate,
      target: opts.target,
    });
    if (!cap.available || !opts.target) {
      this.enabled = false;
      this.phase = 'unavailable';
      this.unavailableReason = cap.reason ?? 'unavailable';
      return cap;
    }
    this.enabled = true;
    this.target = { ...opts.target };
    this.sessionId = opts.sessionId.trim() || `pack-sess-${++this.captureEpoch}`;
    this.captureEpoch += 1;
    this.phase = 'armed';
    this.pausedReason = null;
    this.unavailableReason = null;
    this.consecutiveFalseTriggers = 0;
    this.seenAnchorIds.clear();
    return { available: true };
  }

  /** Suppresses triggers while local eventSoundBoard is playing to prevent self-triggering. */
  notifySoundboardPlayback(untilMonotonicMs: number): void {
    this.soundboardSuppressUntilMs = Math.max(this.soundboardSuppressUntilMs, untilMonotonicMs);
  }

  /** Optional bounded pre-roll ring (max 5 frames = 0.5 s at 10 Hz, strictly validated Apex HWND). */
  pushPreRollFrame(frame: CapturedWindowFrame): void {
    if (!this.enabled || this.phase !== 'armed' || !this.isFrameTrusted(frame)) return;
    this.preRollBuffer.push(frame);
    if (this.preRollBuffer.length > PACK_OVERLAP_FRAMES) {
      this.preRollBuffer.splice(0, this.preRollBuffer.length - PACK_OVERLAP_FRAMES);
    }
  }

  /**
   * Handle an audio candidate from verified game-process loopback.
   * NEVER increments pack count directly; ONLY opens or extends a bounded capture window.
   */
  onAudioCandidate(anchorId: string, monotonicMs: number): { accepted: boolean; reason?: string } {
    if (!this.enabled || !this.target || (this.phase !== 'armed' && this.phase !== 'capturing')) {
      return { accepted: false, reason: `not_listening:${this.phase}` };
    }
    if (monotonicMs <= this.soundboardSuppressUntilMs) {
      return { accepted: false, reason: 'soundboard_self_trigger_suppressed' };
    }
    if (this.seenAnchorIds.has(anchorId)) {
      return { accepted: false, reason: 'duplicate_anchor' };
    }
    if (this.active) {
      if (this.active.audioAnchorIds.includes(anchorId)) return { accepted: false, reason: 'duplicate_anchor' };
      // Debounce peaks within 0.6s of last accepted peak in the active window.
      if (monotonicMs - this.active.lastPeakMs < PACK_DEBOUNCE_MS) {
        return { accepted: false, reason: 'debounced_within_600ms' };
      }
      // If we reached or exceeded the 12s continuous hard cap, seal and roll over with 0.5s overlap.
      if (monotonicMs >= this.active.hardCapMs) {
        const overlap = this.active.frames.slice(-PACK_OVERLAP_FRAMES);
        const prevId = this.active.segmentId;
        this.sealActive('hard_cap_12s', this.active.hardCapMs);
        this.openWindow(anchorId, monotonicMs, overlap, prevId);
        return { accepted: true, reason: 'rolled_over_at_hard_cap' };
      }
      this.active.lastPeakMs = monotonicMs;
      this.active.audioAnchorIds.push(anchorId);
      this.active.audioAnchorMs.push(monotonicMs);
      this.rememberAnchorId(anchorId);
      this.active.deadlineMs = Math.min(this.active.hardCapMs, monotonicMs + PACK_WINDOW_MS);
      return { accepted: true, reason: 'extended_active_window' };
    }

    const preRoll = this.preRollBuffer.filter(
      (f) => monotonicMs - f.monotonicMs >= 0 && monotonicMs - f.monotonicMs <= PACK_OVERLAP_MS,
    );
    this.preRollBuffer = [];
    this.openWindow(anchorId, monotonicMs, preRoll, undefined);
    return { accepted: true, reason: 'opened_new_window' };
  }

  private openWindow(
    anchorId: string,
    monotonicMs: number,
    seedFrames: CapturedWindowFrame[],
    overlapFromSegmentId?: string,
  ): void {
    this.rememberAnchorId(anchorId);
    this.segmentSeq += 1;
    const totalBytes = seedFrames.reduce((acc, f) => acc + f.byteSize, 0);
    this.active = {
      segmentId: `seg-${this.captureEpoch}-${this.segmentSeq}`,
      startedAtMs: monotonicMs,
      deadlineMs: monotonicMs + PACK_WINDOW_MS,
      hardCapMs: monotonicMs + PACK_HARD_CAP_MS,
      lastPeakMs: monotonicMs,
      nextFrameDueMs: monotonicMs,
      audioAnchorIds: [anchorId],
      audioAnchorMs: [monotonicMs],
      frames: [...seedFrames],
      droppedFrames: 0,
      totalBytes,
      incomplete: false,
      overlapFromSegmentId,
    };
    this.phase = 'capturing';
  }

  private isFrameTrusted(frame: CapturedWindowFrame): boolean {
    if (!this.target) return false;
    if (frame.pid !== this.target.pid) return false;
    if (frame.hwnd !== this.target.hwnd) return false;
    if (frame.foregroundHwnd !== this.target.hwnd) return false;
    if (frame.minimized || frame.occluded || frame.blackFrame) return false;
    return true;
  }

  /**
   * Feed a window-captured frame on the absolute 10 Hz schedule.
   * Rejects any mismatched PID/HWND, minimized/occluded/black frames and seals immediately.
   * Never backfills synthetic frames on missed schedule ticks.
   */
  onFrame(frame: CapturedWindowFrame): { kept: boolean; sealed?: SealedCaptureSegment; reason?: string } {
    if (!this.active || this.phase !== 'capturing') {
      return { kept: false, reason: 'no_active_window' };
    }
    if (!this.isFrameTrusted(frame)) {
      this.active.incomplete = true;
      const sealed = this.sealActive('window_invalid', frame.monotonicMs);
      return { kept: false, sealed, reason: 'window_or_pid_invalid' };
    }
    if (frame.monotonicMs > this.active.hardCapMs) {
      const sealed = this.sealActive('hard_cap_12s', this.active.hardCapMs);
      return { kept: false, sealed, reason: 'hard_cap_12s_reached' };
    }
    if (frame.monotonicMs > this.active.deadlineMs) {
      const sealed = this.sealActive('window_elapsed', this.active.deadlineMs);
      return { kept: false, sealed, reason: 'window_elapsed' };
    }

    // Absolute 10 Hz cadence check: record dropped ticks without fabricating frames.
    if (frame.monotonicMs > this.active.nextFrameDueMs + PACK_FRAME_INTERVAL_MS * 0.5) {
      const missed = Math.floor((frame.monotonicMs - this.active.nextFrameDueMs) / PACK_FRAME_INTERVAL_MS);
      if (missed > 0) {
        this.active.droppedFrames += missed;
      }
    }
    // Enforce fixed max 10 Hz spacing (skip sub-interval oversampling unless first frame).
    if (
      this.active.frames.length > 0 &&
      frame.monotonicMs - this.active.frames[this.active.frames.length - 1].monotonicMs <
        PACK_FRAME_INTERVAL_MS * 0.75
    ) {
      return { kept: false, reason: 'throttled_above_10hz' };
    }

    // Enforce global 96 MiB memory cap across active + pending segments.
    const currentTotalBytes =
      this.active.totalBytes + this.fifo.reduce((acc, s) => acc + s.totalBytes, 0);
    if (currentTotalBytes + frame.byteSize > PACK_MAX_MEMORY_BYTES) {
      this.active.incomplete = true;
      this.active.droppedFrames += 1;
      return { kept: false, reason: 'memory_budget_96mib_exceeded' };
    }

    this.active.frames.push(frame);
    this.active.totalBytes += frame.byteSize;
    this.active.nextFrameDueMs = frame.monotonicMs + PACK_FRAME_INTERVAL_MS;

    if (frame.monotonicMs >= this.active.hardCapMs) {
      const sealed = this.sealActive('hard_cap_12s', this.active.hardCapMs);
      return { kept: true, sealed, reason: 'sealed_at_hard_cap' };
    }
    if (frame.monotonicMs >= this.active.deadlineMs) {
      const sealed = this.sealActive('window_elapsed', this.active.deadlineMs);
      return { kept: true, sealed, reason: 'sealed_at_deadline' };
    }
    return { kept: true };
  }

  /** Advance monotonic clock to close timed-out windows even if no more frames arrive. */
  tick(monotonicMs: number): SealedCaptureSegment | null {
    if (!this.active || this.phase !== 'capturing') return null;
    if (monotonicMs >= this.active.hardCapMs) {
      return this.sealActive('hard_cap_12s', this.active.hardCapMs);
    }
    if (monotonicMs >= this.active.deadlineMs) {
      return this.sealActive('window_elapsed', this.active.deadlineMs);
    }
    return null;
  }

  onGameClosed(monotonicMs: number): SealedCaptureSegment | null {
    let sealed: SealedCaptureSegment | null = null;
    if (this.active) {
      this.active.incomplete = true;
      sealed = this.sealActive('game_closed', monotonicMs);
    }
    this.enabled = false;
    this.target = null;
    this.fifo = [];
    this.preRollBuffer = [];
    this.seenAnchorIds.clear();
    this.soundboardSuppressUntilMs = -Infinity;
    this.consecutiveFalseTriggers = 0;
    this.pausedReason = null;
    this.phase = 'idle';
    return sealed;
  }

  onAccountSwitched(nextAccountId: string, monotonicMs: number): SealedCaptureSegment | null {
    let sealed: SealedCaptureSegment | null = null;
    if (this.active) {
      this.active.incomplete = true;
      sealed = this.sealActive('account_switched', monotonicMs);
    }
    this.fifo = [];
    this.preRollBuffer = [];
    this.seenAnchorIds.clear();
    this.soundboardSuppressUntilMs = -Infinity;
    this.consecutiveFalseTriggers = 0;
    this.pausedReason = null;
    if (!isConfirmedAccountId(nextAccountId)) {
      this.enabled = false;
      this.target = null;
      this.phase = 'unavailable';
      this.unavailableReason = 'account_id_unconfirmed';
      return sealed;
    }
    if (this.target) {
      this.target = { ...this.target, accountId: nextAccountId.trim() };
      this.captureEpoch += 1;
      this.phase = 'armed';
    }
    return sealed;
  }

  stop(_reason = 'user_stop', monotonicMs = 0): SealedCaptureSegment | null {
    let sealed: SealedCaptureSegment | null = null;
    if (this.active) {
      this.active.incomplete = true;
      sealed = this.sealActive('stopped', monotonicMs);
    }
    this.enabled = false;
    this.target = null;
    this.fifo = [];
    this.preRollBuffer = [];
    this.seenAnchorIds.clear();
    this.soundboardSuppressUntilMs = -Infinity;
    this.consecutiveFalseTriggers = 0;
    this.pausedReason = null;
    this.phase = 'idle';
    return sealed;
  }

  private sealActive(
    sealReason: SealedCaptureSegment['sealReason'],
    endedAtMs: number,
  ): SealedCaptureSegment {
    const cur = this.active!;
    this.active = null;
    if (this.enabled) this.phase = 'armed';

    const segment: SealedCaptureSegment = {
      segmentId: cur.segmentId,
      sessionId: this.sessionId ?? 'unknown',
      captureEpoch: this.captureEpoch,
      accountId: this.target?.accountId ?? '',
      pid: this.target?.pid ?? 0,
      hwnd: this.target?.hwnd ?? 0,
      startedAtMs: cur.startedAtMs,
      endedAtMs,
      sealReason,
      audioAnchorIds: [...cur.audioAnchorIds],
      audioAnchorMs: [...cur.audioAnchorMs],
      frames: cur.frames,
      droppedFrames: cur.droppedFrames,
      totalBytes: cur.totalBytes,
      incomplete: cur.incomplete || cur.frames.length === 0,
      overlapFromSegmentId: cur.overlapFromSegmentId,
    };

    // Enforce max 2 pending segments in independent bounded FIFO.
    if (this.fifo.length >= PACK_MAX_PENDING_SEGMENTS) {
      this.droppedSegmentsCount += 1;
      segment.incomplete = true;
      // Preserve boundary notice without exceeding FIFO bound.
      this.fifo.shift();
    }
    this.fifo.push(segment);
    return segment;
  }

  peekPendingSegment(): SealedCaptureSegment | null {
    return this.fifo[0] ?? null;
  }

  popPendingSegment(): SealedCaptureSegment | null {
    return this.fifo.shift() ?? null;
  }

  /** Track consecutive empty/false audio triggers and auto-pause to avoid background CPU waste. */
  reportSegmentOutcome(foundValidPackOpening: boolean): void {
    if (foundValidPackOpening) {
      this.consecutiveFalseTriggers = 0;
      return;
    }
    this.consecutiveFalseTriggers += 1;
    if (this.consecutiveFalseTriggers >= PACK_FALSE_TRIGGER_PAUSE_THRESHOLD && this.enabled) {
      this.enabled = false;
      this.phase = 'paused';
      this.pausedReason = 'frequent_false_audio_triggers';
    }
  }
}

// ===== Batch Segmenter, Per-Slot Parser, & Stable openingId Emitter =====

const PACK_RESULT_UI_RE =
  /打开下一个组合包|开启下一个组合包|打開下一個組合包|再开一个|OPEN\s*NEXT\s*PACK|EQUIP\s*ALL|全部装备|全部裝備|次のパックを開く|すべて装備|다음\s*팩\s*열기|모두\s*장착|ОТКРЫТЬ\s*СЛЕДУЮЩИЙ\s*НАБОР|ЭКИПИРОВАТЬ\s*ВС[ЁЕ]/i;

const NON_PACK_SCREEN_RE =
  /商店|STORE|SHOP|预览|PREVIEW|钱包|WALLET|MYTHIC\s*STORE|神话商店|神話商店|活动商店|EVENT\s*SHOP|MATCH\s*SUMMARY|小队排名|SQUAD\s*PLACED/i;

const SHARDS_RE =
  /传家宝碎片|傳家寶碎片|HEIRLOOM\s*SHARDS|スーパーレジェンドシャード|가보\s*파편|ОСКОЛКИ\s*РЕЛИКВИИ/i;

const MYTHIC_ITEM_RE =
  /威望皮肤|威望造型|PRESTIGE\s*SKIN|神话皮肤|MYTHIC\s*SKIN|传家宝近战|HEIRLOOM\s*MELEE|ARTIFACT/i;

const COLLECTION_EVENT_RE = /收藏活动|收藏活動|COLLECTION\s*EVENT/i;
const THEMATIC_EVENT_RE = /主题活动|主題活動|THEMATIC\s*EVENT/i;
const MILESTONE_EVENT_RE = /里程碑活动|里程碑活動|MILESTONE\s*EVENT/i;
const RETRO_COLLECTION_RE = /复刻收藏|復刻收藏|RETRO\s*PACK|RECOLOR\s*EVENT/i;

const RARITY_PATTERNS: Array<[RegExp, PackSlotRarity]> = [
  [/传家宝|傳家寶|heirloom|神话|神話|mythic|スーパーレジェンド|ミシック|가보|신화|реликв/i, 'heirloom'],
  [/传说|傳說|legendary|レジェンダリー|전설|легендарн/i, 'legendary'],
  [/史诗|史詩|epic|エピック|에픽|эпическ/i, 'epic'],
  [/稀有|rare|レア|희귀|редк/i, 'rare'],
  [/普通|common|コモン|일반|обычн/i, 'common'],
];

const CHROME_LINE_RE =
  /^(打开下一个组合包|开启下一个组合包|打开下一个|再开一个|返回大厅|全部装备|继续|关闭|esc|space|open\s*next\s*pack|return\s*to\s*lobby|equip\s*all|back|close|apex\s*pack|组合包)$/i;

export function classifyFrameScreen(frame: CapturedWindowFrame): CaptureScreenKind {
  if (frame.screenHint) return frame.screenHint;
  const header = (frame.headerLines ?? []).join(' ');
  const footer = (frame.footerLines ?? []).join(' ');
  const slotText = (frame.slots ?? []).flatMap((s) => s.textLines).join(' ');
  const nonPackSource = `${header} ${footer}`.trim();
  const combined = `${header} ${slotText}`.trim();
  const packKind = inferPackKindFromFrame(frame);
  const hasSlots = (frame.slots?.length ?? 0) > 0;
  const isNonPack = NON_PACK_SCREEN_RE.test(nonPackSource);
  if (!NON_PACK_SCREEN_RE.test(header) && hasSlots && (!isNonPack || packKind !== 'unknown') &&
      (PACK_RESULT_UI_RE.test(combined) || !NON_PACK_SCREEN_RE.test(combined))) {
    return 'packResult';
  }
  if (isNonPack) {
    if (/商店|SHOP|STORE/i.test(nonPackSource)) return 'store';
    if (/预览|PREVIEW/i.test(nonPackSource)) return 'rewardPreview';
    if (/钱包|WALLET/i.test(nonPackSource)) return 'wallet';
    return 'eventPage';
  }
  if (frame.visualSignature.startsWith('anim:') || frame.visualSignature === 'transition' ||
      ((frame.headerConfidence ?? 0) >= PACK_MIN_VISUAL_CONFIDENCE &&
        /^(OPENINGAPEXPACK|正在打开组合包|正在开启组合包|正在打開組合包)$/i.test(header.replace(/\s+/g, '')))) {
    return 'packAnimation';
  }
  return 'unknown';
}

export function inferPackKindFromFrame(frame: CapturedWindowFrame): PackKind {
  if (frame.packKindHint) return frame.packKindHint;
  const header = (frame.headerLines ?? []).join(' ');
  if (COLLECTION_EVENT_RE.test(header)) return 'collectionEvent';
  if (THEMATIC_EVENT_RE.test(header)) return 'thematicEvent';
  if (MILESTONE_EVENT_RE.test(header)) return 'milestoneEvent';
  if (RETRO_COLLECTION_RE.test(header)) return 'retroCollection';
  if (/^(APEXPACK|普通组合包|组合包|組合包|パック|팩)$/i.test(header.replace(/\s+/g, ''))) return 'standardApex';
  return 'unknown';
}

export function parseSlotEvidence(raw: RawSlotEvidence): PackSlot {
  const joined = raw.textLines.join(' ').trim();
  let rarity: PackSlotRarity = raw.colorHint ?? 'unknown';
  for (const [re, r] of RARITY_PATTERNS) {
    if (re.test(joined)) {
      rarity = r;
      break;
    }
  }

  let kind: SlotItemKind = raw.iconHint ?? 'unknown';
  if (SHARDS_RE.test(joined)) {
    kind = 'heirloomShards';
    rarity = 'heirloom';
  } else if (MYTHIC_ITEM_RE.test(joined)) {
    kind = 'mythicItem';
    rarity = 'heirloom';
  } else if (/制造金属|製造金屬|CRAFTING\s*METALS|クラフトメタル/i.test(joined)) {
    kind = 'craftingMetals';
  } else if (kind === 'unknown' && joined.length >= 2) {
    kind = 'cosmetic';
  }

  let quantity = 1;
  const qtyMatch = joined.match(
    /(?<![A-Za-z0-9])[x×]\s*(\d{1,3})\b|\b(\d{1,3})\s*(?:传家宝碎片|傳家寶碎片|HEIRLOOM\s*SHARDS)/i,
  );
  if (qtyMatch) {
    const parsed = Number(qtyMatch[1] || qtyMatch[2]);
    if (Number.isFinite(parsed) && parsed > 0) quantity = parsed;
  }

  // Keep item name verbatim (never deduplicate across slots).
  const candidateLines = raw.textLines
    .map((l) => l.trim().replace(/\s+/g, ' '))
    .filter((l) => l.length >= 2 && !CHROME_LINE_RE.test(l) && !/^\d+$/.test(l));
  const itemName = candidateLines[0] ?? null;

  const confidence = score(raw.ocrConfidence);
  return {
    slotIndex: raw.slotIndex,
    itemName,
    quantity,
    rarity,
    kind,
    confidence,
  };
}

export const PACK_SIGNATURE_CHANGE_CONFIRM_FRAMES = 2;

/**
 * Computes a deterministic visual signature strictly from OCR text inside the 3 reward slot ROIs
 * (ignoring unrelated overlays/HUD/headers and raw box coordinates so jitter does not split one box).
 */
export function computeFrameVisualSignature(
  ocrBoxes: NormalizedOcrBox[],
  frameWidth = 1920,
  frameHeight = 1080,
): string {
  const layout = computePackSlotRois(frameWidth, frameHeight);
  const slotTokens: [string[], string[], string[]] = [[], [], []];
  for (const b of ocrBoxes) {
    for (let idx = 0; idx < 3; idx++) {
      if (pointInRect(b.cx, b.cy, layout.slotRois[idx])) {
        const norm = b.text.trim().replace(/\s+/g, ' ').toUpperCase();
        if (norm) slotTokens[idx].push(norm);
        break;
      }
    }
  }
  const hasSlotText = slotTokens.some((v) => v.length > 0);
  if (!hasSlotText) return 'sig-empty';
  const parts = slotTokens.map((toks, idx) => `s${idx}:${[...toks].sort().join('|')}`);
  return `slots:${parts.join(';')}`;
}

export interface PackSegmentProcessorState {
  sequenceCounter: number;
  boundaryCounter: number;
  lastSettledSignature: string | null;
  lastSettledOpeningId: string | null;
  lastSettledAtMs: number;
  sawBoundarySinceLastSettled: boolean;
  lastSettledPayload: StageAPackOpeningPayload | null;
}

/**
 * Stateful reconciler across segments so:
 * - Multi-frame stable plateaus of the SAME box yield 1 stable openingId (even across 0.5s overlap or F9 recapture).
 * - Two consecutive boxes separated by an opening animation / transition boundary yield 2 distinct openingIds
 *   even when all 3 slots contain identical item names.
 */
export class PackSegmentBatchProcessor {
  private sequenceCounter = 0;
  private boundaryCounter = 0;
  private lastSettledSignature: string | null = null;
  private lastSettledOpeningId: string | null = null;
  private lastSettledAtMs = -Infinity;
  private sawBoundarySinceLastSettled = true;
  private lastSettledPayload: StageAPackOpeningPayload | null = null;

  snapshotState(): PackSegmentProcessorState {
    return {
      sequenceCounter: this.sequenceCounter,
      boundaryCounter: this.boundaryCounter,
      lastSettledSignature: this.lastSettledSignature,
      lastSettledOpeningId: this.lastSettledOpeningId,
      lastSettledAtMs: this.lastSettledAtMs,
      sawBoundarySinceLastSettled: this.sawBoundarySinceLastSettled,
      lastSettledPayload: this.lastSettledPayload
        ? {
            ...this.lastSettledPayload,
            audioAnchorIds: [...this.lastSettledPayload.audioAnchorIds],
            slots: this.lastSettledPayload.slots.map((s) => ({ ...s })),
          }
        : null,
    };
  }

  restoreState(state: PackSegmentProcessorState): void {
    this.sequenceCounter = state.sequenceCounter;
    this.boundaryCounter = state.boundaryCounter;
    this.lastSettledSignature = state.lastSettledSignature;
    this.lastSettledOpeningId = state.lastSettledOpeningId;
    this.lastSettledAtMs = state.lastSettledAtMs;
    this.sawBoundarySinceLastSettled = state.sawBoundarySinceLastSettled;
    this.lastSettledPayload = state.lastSettledPayload
      ? {
          ...state.lastSettledPayload,
          audioAnchorIds: [...state.lastSettledPayload.audioAnchorIds],
          slots: state.lastSettledPayload.slots.map((s) => ({ ...s })),
        }
      : null;
  }

  reset(): void {
    this.sequenceCounter = 0;
    this.boundaryCounter = 0;
    this.lastSettledSignature = null;
    this.lastSettledOpeningId = null;
    this.lastSettledAtMs = -Infinity;
    this.sawBoundarySinceLastSettled = true;
    this.lastSettledPayload = null;
  }

  processSegment(
    segment: SealedCaptureSegment,
    minConfidence = PACK_MIN_VISUAL_CONFIDENCE,
  ): StageAPackOpeningPayload[] {
    if (!isConfirmedAccountId(segment.accountId)) return [];
    if (segment.frames.length === 0) return [];

    if (this.lastSettledPayload && (this.lastSettledPayload.accountId !== segment.accountId ||
        this.lastSettledPayload.sessionId !== segment.sessionId)) this.reset();
    const outputs: StageAPackOpeningPayload[] = [];
    const threshold = Math.max(PACK_MIN_VISUAL_CONFIDENCE, score(minConfidence));
    const anchors = segment.audioAnchorIds.map((id, i) => ({
      id, ms: segment.audioAnchorMs?.[i] ?? (i === 0 ? segment.startedAtMs : Infinity),
    }));
    let after = this.lastSettledAtMs;
    let boundary = this.sawBoundarySinceLastSettled && !!this.lastSettledOpeningId;
    let gap = false;
    let frames: CapturedWindowFrame[] = [];
    let settled: CapturedWindowFrame | undefined;
    let ambiguous = false;

    // A signature belongs to a reveal, not to an opening ID. Keep the most complete
    // observation together with its own title and scores; never splice different frames.
    const flush = () => {
      if (!frames.length) return;
      const first = frames[0];
      const last = frames[frames.length - 1];
      const rep = frames.reduce((best, f) =>
        slotCount(f) > slotCount(best) || (slotCount(f) === slotCount(best) &&
          frameConfidence(f) > frameConfidence(best)) ? f : best);
      const sig = rep.visualSignature;
      const end = settled?.monotonicMs ?? last.monotonicMs;
      const ids = anchors.filter(a => a.ms > after && a.ms <= end).map(a => a.id);
      const same = !boundary && sig === this.lastSettledSignature;
      const carry = !!segment.overlapFromSegmentId || first.monotonicMs - after <= PACK_OVERLAP_MS + PACK_FRAME_INTERVAL_MS * 2;
      const replay = same && !ambiguous && (carry || rep.manualRecapture || !ids.length);
      this.lastSettledAtMs = last.monotonicMs;
      this.sawBoundarySinceLastSettled = false;
      frames = [];
      settled = undefined;
      if (replay && this.lastSettledPayload) {
        outputs.push(structuredClone(this.lastSettledPayload));
        // A rollover anchor can belong to the next reveal after the old screen.
        return;
      }
      after = end; // A later peak can arrive while the preceding result is still visible.
      this.boundaryCounter += 1;
      this.sequenceCounter += 1;
      const seq = this.sequenceCounter;
      const openingId = `${segment.sessionId}-ep${segment.captureEpoch}-b${this.boundaryCounter}-t${Math.round(first.monotonicMs)}`;
      const parsedSlots = (rep.slots ?? []).map(parseSlotEvidence);
      const packKind = inferPackKindFromFrame(rep);
      const source: PackSource = rep.sourceHint ?? 'unknown';
      const confidence = frameConfidence(rep);
      const uncertain = ambiguous || same || (!ids.length && !boundary) ||
        segment.incomplete || confidence < threshold || parsedSlots.length !== 3 || slotCount(rep) !== 3;

      const hasShardsSlot = parsedSlots.some((s) => s.kind === 'heirloomShards');
      const hasMythicItemSlot = parsedSlots.some((s) => s.kind === 'mythicItem');
      const hasRedGlowOnly =
        !hasShardsSlot &&
        !hasMythicItemSlot &&
        parsedSlots.some((s) => s.rarity === 'heirloom');

      let heirloomReward: HeirloomRewardKind = 'none';
      if (hasShardsSlot) {
        if (packKind === 'standardApex' && !uncertain && parsedSlots.every(s => s.kind === 'heirloomShards')) {
          heirloomReward = 'confirmedNormalPackShards';
        } else {
          heirloomReward = 'unknownAttribution';
        }
      } else if (hasMythicItemSlot) {
        heirloomReward = 'mythicItemDirect';
      } else if (hasRedGlowOnly) {
        heirloomReward = 'redGlowUnverified';
      }

      const needsReview = uncertain || packKind === 'unknown' || heirloomReward === 'unknownAttribution';

      const payload: StageAPackOpeningPayload = {
        accountId: segment.accountId,
        openingId,
        sessionId: segment.sessionId,
        sequenceInSession: seq,
        openedAtUtc: rep.utcIso,
        monotonicMs: rep.monotonicMs,
        signalKind: rep.manualRecapture ? 'manual' : 'visualConfirmed',
        source,
        packKind,
        actualOpened: packKind === 'bonusReveal' ? 0 : 1,
        heirloomReward,
        linkedOpeningId: null,
        audioAnchorIds: ids,
        slots: parsedSlots,
        confidence,
        status: needsReview ? 'pendingReview' : 'confirmed',
        ruleVersion: PACK_RULE_VERSION,
        evidenceSummary: `seg=${segment.segmentId}; first=${first.monotonicMs}; last=${last.monotonicMs}; ambiguous=${ambiguous}; dropped=${segment.droppedFrames}; seal=${segment.sealReason}`,
      };
      this.lastSettledSignature = sig;
      this.lastSettledOpeningId = openingId;
      this.lastSettledPayload = {
        ...payload,
        audioAnchorIds: [...payload.audioAnchorIds],
        slots: payload.slots.map((s) => ({ ...s })),
      };
      outputs.push(payload);
    };

    for (const [index, frame] of segment.frames.entries()) {
      if (frame.monotonicMs < segment.startedAtMs || frame.monotonicMs <= this.lastSettledAtMs) continue;
      const screen = classifyFrameScreen(frame);
      if (screen === 'packAnimation') {
        flush();
        boundary = true;
        this.sawBoundarySinceLastSettled = true;
        ambiguous = gap = false;
        continue;
      }
      if (screen !== 'packResult' || !slotCount(frame)) {
        gap = true;
        continue;
      }
      if (settled) {
        const changed = settled.visualSignature !== frame.visualSignature;
        const next = segment.frames[index + PACK_SIGNATURE_CHANGE_CONFIRM_FRAMES - 1];
        const stableChange = changed && slotCount(frame) === 3 && next &&
          classifyFrameScreen(next) === 'packResult' && next.visualSignature === frame.visualSignature;
        const completeAt = settled.monotonicMs;
        // On rollover the prior result can remain visible just after the new peak.
        const overlap = !boundary && settled.visualSignature === this.lastSettledSignature &&
          (!!segment.overlapFromSegmentId || completeAt - after <= PACK_OVERLAP_MS + PACK_FRAME_INTERVAL_MS * 2);
        const lastVisible = frames[frames.length - 1].monotonicMs;
        const fresh = anchors.some(a => a.ms > (overlap ? after : completeAt) &&
          a.ms >= lastVisible - PACK_OVERLAP_MS && a.ms <= frame.monotonicMs);
        const extra = anchors.filter(a => a.ms > after && a.ms <= frame.monotonicMs).length > 1;
        // Losing one ROI for one tick is not a new reveal.
        const restart = gap || (slotCount(frame) === 1 && next && slotCount(next) === 2);
        if ((fresh && (restart || stableChange)) || (extra && gap)) {
          // One identical observation after a dropout may just be the held screen.
          const isolated = gap && !changed && (!next || next.visualSignature !== frame.visualSignature);
          flush();
          boundary = fresh;
          ambiguous = !fresh || isolated;
        } else if (stableChange) {
          // A persistent disagreement without a new trigger is not a second pack.
          ambiguous = true;
        }
      } else if (!frames.length && this.lastSettledOpeningId && gap && anchors.some(a =>
          a.ms > after && a.ms <= frame.monotonicMs)) {
        boundary = true;
      }
      frames.push(frame);
      if (!settled && slotCount(frame) === 3) settled = frame;
      gap = false;
    }
    flush();
    return outputs;
  }
}

function score(n: number): number {
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0;
}

function slotCount(frame: CapturedWindowFrame): number {
  return new Set(frame.slots?.filter(s => [0, 1, 2].includes(s.slotIndex)).map(s => s.slotIndex)).size;
}

function frameConfidence(frame: CapturedWindowFrame): number {
  const title = score(frame.headerConfidence ?? 0);
  return frame.slots?.length ? frame.slots.reduce((min, s) => Math.min(min, score(s.ocrConfidence)), title) : 0;
}

// ===== Stage B2: Resolution/Aspect-Aware ROI Mapping, Offline RapidOCR JSON Parser, & Cancellation-Safe Runtime =====

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PackSlotRoiLayout {
  frameWidth: number;
  frameHeight: number;
  hudSafeBox: NormalizedRect;
  headerRoi: NormalizedRect;
  footerActionRoi: NormalizedRect;
  slotRois: [NormalizedRect, NormalizedRect, NormalizedRect];
}

/**
 * Computes aspect-aware Apex pack result ROIs across 16:9, 16:10, 4:3, and 21:9 ultrawide frames.
 * Ultrawide (> 16:9) centers the HUD safe box inside 16:9 margins; taller (4:3/16:10) spans full width.
 */
export function computePackSlotRois(frameWidth: number, frameHeight: number): PackSlotRoiLayout {
  const w = Math.max(320, Math.round(frameWidth));
  const h = Math.max(240, Math.round(frameHeight));
  const aspect = w / h;
  const target16x9 = 16 / 9;

  let safeX = 0;
  let safeW = 1;
  if (aspect > target16x9 + 0.05) {
    safeW = target16x9 / aspect;
    safeX = (1 - safeW) / 2;
  }

  const mapBox = (rx: number, ry: number, rw: number, rh: number): NormalizedRect => ({
    x: Number((safeX + rx * safeW).toFixed(4)),
    y: Number(ry.toFixed(4)),
    w: Number((rw * safeW).toFixed(4)),
    h: Number(rh.toFixed(4)),
  });

  return {
    frameWidth: w,
    frameHeight: h,
    hudSafeBox: { x: Number(safeX.toFixed(4)), y: 0, w: Number(safeW.toFixed(4)), h: 1 },
    headerRoi: mapBox(0.18, 0.02, 0.64, 0.16),
    footerActionRoi: mapBox(0.20, 0.84, 0.60, 0.14),
    slotRois: [
      mapBox(0.06, 0.22, 0.28, 0.60),
      mapBox(0.36, 0.22, 0.28, 0.60),
      mapBox(0.66, 0.22, 0.28, 0.60),
    ],
  };
}

export interface NormalizedOcrBox {
  text: string;
  confidence: number;
  cx: number;
  cy: number;
  rect: NormalizedRect;
}

/**
 * Parses standard RapidOCR offline JSON output (`[{ box: [[x1,y1]..[x4,y4]], text, score }]`)
 * into normalized bounding boxes. Returns empty array on invalid/empty input without fabricating text.
 */
export function parseRapidOcrJson(
  rawJson: string,
  frameWidth: number,
  frameHeight: number,
): NormalizedOcrBox[] {
  if (!rawJson || !rawJson.trim() || frameWidth <= 0 || frameHeight <= 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  const items = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { results?: unknown[] }).results)
      ? (parsed as { results: unknown[] }).results
      : [];

  const boxes: NormalizedOcrBox[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as { text?: unknown; score?: unknown; confidence?: unknown; box?: unknown };
    const text = typeof obj.text === 'string' ? obj.text.trim() : '';
    if (!text) continue;
    const rawConf = typeof obj.score === 'number' ? obj.score : typeof obj.confidence === 'number' ? obj.confidence : 0;
    const confidence = Number.isFinite(rawConf) ? Math.max(0, Math.min(1, rawConf)) : 0;

    if (!Array.isArray(obj.box) || obj.box.length < 4) continue;
    const xs: number[] = [];
    const ys: number[] = [];
    for (const pt of obj.box) {
      if (Array.isArray(pt) && pt.length >= 2 && typeof pt[0] === 'number' && typeof pt[1] === 'number') {
        xs.push(pt[0]);
        ys.push(pt[1]);
      }
    }
    if (xs.length < 4 || ys.length < 4) continue;
    const minX = Math.max(0, Math.min(...xs)) / frameWidth;
    const maxX = Math.min(frameWidth, Math.max(...xs)) / frameWidth;
    const minY = Math.max(0, Math.min(...ys)) / frameHeight;
    const maxY = Math.min(frameHeight, Math.max(...ys)) / frameHeight;
    const rect: NormalizedRect = {
      x: Number(minX.toFixed(4)),
      y: Number(minY.toFixed(4)),
      w: Number(Math.max(0, maxX - minX).toFixed(4)),
      h: Number(Math.max(0, maxY - minY).toFixed(4)),
    };
    boxes.push({
      text,
      confidence,
      cx: Number(((minX + maxX) / 2).toFixed(4)),
      cy: Number(((minY + maxY) / 2).toFixed(4)),
      rect,
    });
  }
  return boxes;
}

function pointInRect(cx: number, cy: number, r: NormalizedRect): boolean {
  return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;
}

/**
 * Maps OCR boxes + optional slot color hints into a `CapturedWindowFrame` using real ROI geometry.
 * Preserves duplicate item names across slots and keeps non-pack headers (store/wallet/preview) intact.
 */
export function mapOcrBoxesToCapturedFrame(params: {
  frameIndex: number;
  monotonicMs: number;
  utcIso: string;
  pid: number;
  hwnd: number;
  foregroundHwnd: number;
  frameWidth: number;
  frameHeight: number;
  byteSize: number;
  visualSignature: string;
  ocrBoxes: NormalizedOcrBox[];
  slotColorHints?: Partial<Record<0 | 1 | 2, { rarity: PackSlotRarity; confidence: number }>>;
  sourceHint?: PackSource;
  packKindHint?: PackKind;
  manualRecapture?: boolean;
}): CapturedWindowFrame {
  const layout = computePackSlotRois(params.frameWidth, params.frameHeight);
  const headerLines: string[] = [];
  const footer: string[] = [];
  let headerConfidence = 1;
  const slotBuckets: [NormalizedOcrBox[], NormalizedOcrBox[], NormalizedOcrBox[]] = [[], [], []];

  for (const b of params.ocrBoxes) {
    if (!b.text.trim()) continue;
    if (pointInRect(b.cx, b.cy, layout.footerActionRoi)) {
      if (NON_PACK_SCREEN_RE.test(b.text)) footer.push(b.text);
      continue;
    }
    if (pointInRect(b.cx, b.cy, layout.headerRoi)) {
      headerLines.push(b.text);
      headerConfidence = Math.min(headerConfidence, score(b.confidence));
      continue;
    }
    for (let idx = 0; idx < 3; idx++) {
      if (pointInRect(b.cx, b.cy, layout.slotRois[idx])) {
        slotBuckets[idx].push(b);
        break;
      }
    }
  }

  const slots: RawSlotEvidence[] = [];
  for (let idx = 0; idx < 3; idx++) {
    const bucket = slotBuckets[idx].sort((a, b) => a.cy - b.cy);
    if (bucket.length === 0) continue;
    const minOcr = bucket.reduce((s, b) => Math.min(s, score(b.confidence)), 1);
    const hint = params.slotColorHints?.[idx as 0 | 1 | 2];
    slots.push({
      slotIndex: idx,
      textLines: bucket.map((b) => b.text),
      colorHint: hint?.rarity,
      colorConfidence: hint?.confidence,
      ocrConfidence: minOcr,
    });
  }

  return {
    frameIndex: params.frameIndex,
    monotonicMs: params.monotonicMs,
    utcIso: params.utcIso,
    pid: params.pid,
    hwnd: params.hwnd,
    foregroundHwnd: params.foregroundHwnd,
    minimized: false,
    occluded: false,
    blackFrame: false,
    byteSize: params.byteSize,
    visualSignature: params.visualSignature,
    headerLines,
    footerLines: footer,
    headerConfidence: headerLines.length ? headerConfidence : 0,
    slots,
    sourceHint: params.sourceHint,
    packKindHint: params.packKindHint === 'standardApex' ? undefined : params.packKindHint,
    manualRecapture: params.manualRecapture,
  };
}

/** Bounded local pending-review crop retention store (<= 32 MiB and <= 24h, cleared on resolve/stop). */
export interface PendingCropRecord {
  openingId: string;
  createdAtMs: number;
  byteSize: number;
}

export class BoundedPendingCropStore {
  private items: PendingCropRecord[] = [];
  private readonly maxBytes: number;
  private readonly maxAgeMs: number;

  constructor(maxBytes = PACK_MAX_CROP_RETENTION_BYTES, maxAgeMs = PACK_MAX_CROP_RETENTION_MS) {
    this.maxBytes = maxBytes;
    this.maxAgeMs = maxAgeMs;
  }

  add(record: PendingCropRecord, nowMs: number): void {
    this.prune(nowMs);
    if (record.byteSize > this.maxBytes) return;
    this.items = this.items.filter((x) => x.openingId !== record.openingId);
    this.items.push(record);
    while (this.totalBytes() > this.maxBytes && this.items.length > 0) {
      this.items.shift();
    }
  }

  prune(nowMs: number): void {
    this.items = this.items.filter((x) => nowMs - x.createdAtMs <= this.maxAgeMs);
    while (this.totalBytes() > this.maxBytes && this.items.length > 0) {
      this.items.shift();
    }
  }

  remove(openingId: string): void {
    this.items = this.items.filter((x) => x.openingId !== openingId);
  }

  clear(): void {
    this.items = [];
  }

  list(): PendingCropRecord[] {
    return [...this.items];
  }

  totalBytes(): number {
    return this.items.reduce((s, x) => s + x.byteSize, 0);
  }
}

export interface ProcessAudioAdapter {
  start(target: VerifiedApexTarget, onPcm: (pcm: Float32Array, sampleRate: number, monotonicMs: number) => void): { ok: boolean; reason?: string };
  stop(): void;
}

export interface HwndFrameCaptureAdapter {
  captureFrame(target: VerifiedApexTarget, monotonicMs: number): {
    ok: boolean;
    reason?: string;
    frameWidth?: number;
    frameHeight?: number;
    byteSize?: number;
    visualSignature?: string;
    foregroundHwnd?: number;
    minimized?: boolean;
    occluded?: boolean;
    blackFrame?: boolean;
    utcIso?: string;
    pngBytes?: Uint8Array;
    sourceHint?: PackSource;
    packKindHint?: PackKind;
    slotColorHints?: Partial<Record<0 | 1 | 2, { rarity: PackSlotRarity; confidence: number }>>;
  };
  cancel(): void;
}

export interface OfflineOcrAdapter {
  probe(): RapidOcrProbeResult;
  recognize(pngBytes: Uint8Array, frameWidth: number, frameHeight: number): { ok: boolean; boxes?: NormalizedOcrBox[]; reason?: string };
  cancel(): void;
}

/**
 * End-to-end Stage B2 runtime coordinator tying together:
 * process-loopback PCM -> PackAudioTriggerMatcher -> PackCaptureStateMachine (bounded FIFO)
 * -> HWND-only capture -> offline OCR + ROI mapping -> PackSegmentBatchProcessor -> Stage A commit.
 * Guarantees deterministic resource release on cancel, focus loss, account switch, game exit, or exception.
 */
export class PackRuntimeController {
  readonly machine = new PackCaptureStateMachine();
  readonly processor = new PackSegmentBatchProcessor();
  readonly crops = new BoundedPendingCropStore();
  private matcher: PackAudioTriggerMatcher | null = null;
  private audio: ProcessAudioAdapter;
  private windowCapture: HwndFrameCaptureAdapter;
  private ocr: OfflineOcrAdapter;
  private onCommit: (payload: StageAPackOpeningPayload) => void;
  private onCommitBatch?: (payloads: StageAPackOpeningPayload[]) => void;
  private frameSeq = 0;
  private running = false;
  private lastError: string | null = null;

  constructor(deps: {
    audio: ProcessAudioAdapter;
    windowCapture: HwndFrameCaptureAdapter;
    ocr: OfflineOcrAdapter;
    onCommit: (payload: StageAPackOpeningPayload) => void;
    onCommitBatch?: (payloads: StageAPackOpeningPayload[]) => void;
  }) {
    this.audio = deps.audio;
    this.windowCapture = deps.windowCapture;
    this.ocr = deps.ocr;
    this.onCommit = deps.onCommit;
    this.onCommitBatch = deps.onCommitBatch;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  isRunning(): boolean {
    return this.running;
  }

  protected isTemplateApproved(template: PackAudioTemplateJson): boolean {
    return approvedTemplates.has(template);
  }

  start(opts: {
    userEnabled: boolean;
    platform: string;
    windowsBuild?: number;
    template: PackAudioTemplateJson | null;
    target: VerifiedApexTarget | null;
    sessionId: string;
    thresholdPct?: number;
  }): ProcessAudioCapability {
    this.stop(0);
    this.processor.reset();
    this.lastError = null;
    const ocrProbe = this.ocr.probe();
    if (!ocrProbe.available) {
      this.lastError = ocrProbe.reason ?? 'ocr_unavailable';
      return { available: false, reason: this.lastError };
    }
    const template = opts.template;
    if (template && !this.isTemplateApproved(template)) {
      this.lastError = 'pack_audio_template_pending_calibration';
      return { available: false, reason: this.lastError };
    }
    const armed = this.machine.arm({
      userEnabled: opts.userEnabled,
      platform: opts.platform,
      windowsBuild: opts.windowsBuild,
      hasPackTemplate: Boolean(template),
      target: opts.target,
      sessionId: opts.sessionId,
    });
    if (!armed.available || !template || !opts.target) {
      this.lastError = armed.reason ?? 'unavailable';
      return armed;
    }

    this.matcher = new PackAudioTriggerMatcher({
      template,
      thresholdPct: opts.thresholdPct,
    });
    const audioStart = this.audio.start(opts.target, (pcm, rate, monotonicMs) => {
      this.handlePcm(pcm, rate, monotonicMs);
    });
    if (!audioStart.ok) {
      this.releaseResources(0);
      this.lastError = audioStart.reason ?? 'process_loopback_start_failed';
      return { available: false, reason: this.lastError };
    }
    this.running = true;
    return { available: true };
  }

  private handlePcm(pcm: Float32Array, sampleRate: number, monotonicMs: number): void {
    if (!this.running || !this.matcher) return;
    try {
      const hit = this.matcher.pushProcessPcm(pcm, sampleRate, monotonicMs);
      if (hit.matched && !hit.debounced && hit.anchorId) {
        this.machine.onAudioCandidate(hit.anchorId, monotonicMs);
      }
    } catch (err) {
      this.lastError = String(err);
      this.releaseResources(monotonicMs);
    }
  }

  /** Executes one scheduled 10 Hz capture tick while capturing, and drains sealed segments via offline OCR. */
  stepClock(monotonicMs: number): StageAPackOpeningPayload[] {
    if (!this.running) return [];
    const target = this.machine.getState().target;
    if (!target) {
      this.releaseResources(monotonicMs);
      return [];
    }

    try {
      this.machine.tick(monotonicMs);
      if (this.machine.getState().phase === 'capturing') {
        const cap = this.windowCapture.captureFrame(target, monotonicMs);
        if (!cap.ok) {
          // Focus loss / minimized / PID mismatch / black frame -> seal & abort window safely.
          this.machine.onFrame({
            frameIndex: ++this.frameSeq,
            monotonicMs,
            utcIso: cap.utcIso ?? new Date(monotonicMs).toISOString(),
            pid: target.pid,
            hwnd: target.hwnd,
            foregroundHwnd: cap.foregroundHwnd ?? 0,
            minimized: cap.minimized ?? true,
            occluded: cap.occluded ?? false,
            blackFrame: cap.blackFrame ?? false,
            byteSize: 0,
            visualSignature: 'invalid',
          });
        } else {
          const w = cap.frameWidth ?? 1920;
          const h = cap.frameHeight ?? 1080;
          const ocrRes = this.ocr.recognize(cap.pngBytes ?? new Uint8Array(), w, h);
          if (!ocrRes.ok) {
            throw new Error(ocrRes.reason ?? 'ocr_failed');
          }
          const frame = mapOcrBoxesToCapturedFrame({
            frameIndex: ++this.frameSeq,
            monotonicMs,
            utcIso: cap.utcIso ?? new Date(monotonicMs).toISOString(),
            pid: target.pid,
            hwnd: target.hwnd,
            foregroundHwnd: cap.foregroundHwnd ?? target.hwnd,
            frameWidth: w,
            frameHeight: h,
            byteSize: cap.byteSize ?? 4096,
            visualSignature: cap.visualSignature ?? computeFrameVisualSignature(ocrRes.boxes ?? [], w, h),
            ocrBoxes: ocrRes.boxes ?? [],
            slotColorHints: cap.slotColorHints,
            sourceHint: cap.sourceHint,
            packKindHint: cap.packKindHint,
          });
          this.machine.onFrame(frame);
        }
        this.machine.tick(monotonicMs);
      }

      const committed: StageAPackOpeningPayload[] = [];
      let seg = this.machine.peekPendingSegment();
      while (seg) {
        const savedProcessorState = this.processor.snapshotState();
        const payloads = this.processor.processSegment(seg);
        try {
          if (this.onCommitBatch) {
            this.onCommitBatch(payloads);
          } else {
            for (const p of payloads) {
              this.onCommit(p);
            }
          }
        } catch (commitErr) {
          // Restore reconciler state and keep the pending segment in FIFO for retry.
          this.processor.restoreState(savedProcessorState);
          this.lastError = String(commitErr);
          return committed;
        }
        this.machine.popPendingSegment();
        const sawPack =
          payloads.length > 0 || seg.frames.some((f) => classifyFrameScreen(f) === 'packResult');
        this.machine.reportSegmentOutcome(sawPack);
        for (const p of payloads) {
          if (p.status === 'pendingReview') {
            this.crops.add({ openingId: p.openingId, createdAtMs: monotonicMs, byteSize: Math.min(seg.totalBytes, 256 * 1024) }, monotonicMs);
          }
          committed.push(p);
        }
        seg = this.machine.peekPendingSegment();
      }
      if (this.machine.getState().phase === 'paused') {
        this.releaseResources(monotonicMs);
      }
      return committed;
    } catch (err) {
      this.lastError = String(err);
      this.releaseResources(monotonicMs);
      return [];
    }
  }

  onAccountSwitched(nextAccountId: string, monotonicMs: number): void {
    this.machine.onAccountSwitched(nextAccountId, monotonicMs);
    this.processor.reset();
    this.crops.clear();
    if (!isConfirmedAccountId(nextAccountId)) {
      this.releaseResources(monotonicMs);
    }
  }

  onGameClosed(monotonicMs: number): void {
    this.machine.onGameClosed(monotonicMs);
    this.releaseResources(monotonicMs);
  }

  stop(monotonicMs = 0): void {
    this.releaseResources(monotonicMs);
  }

  private releaseResources(monotonicMs: number): void {
    this.running = false;
    try { this.audio.stop(); } catch { /* ignore */ }
    try { this.windowCapture.cancel(); } catch { /* ignore */ }
    try { this.ocr.cancel(); } catch { /* ignore */ }
    this.matcher?.reset();
    this.matcher = null;
    this.machine.stop('release', monotonicMs);
    this.crops.clear();
  }
}
