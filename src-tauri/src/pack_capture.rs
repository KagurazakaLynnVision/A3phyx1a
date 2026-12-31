#![allow(dead_code)]

//! Stage B: Bounded Windows Apex process-loopback audio-triggered pack capture pipeline.
//!
//! Hard boundaries:
//! - Only listens after explicit user opt-in AND verified Apex game PID (`r5apex.exe` /
//!   `r5apex_dx12.exe`), bound HWND, and confirmed non-empty / non-`default` accountId.
//! - Audio peaks NEVER count a pack directly; they only open or extend a bounded capture window.
//! - Fixed 10 Hz cadence (100 ms), 6 s window, 12 s continuous hard cap, 0.6 s debounce,
//!   0.5 s (5 frames) boundary overlap, max 2 pending segments, 96 MiB memory ceiling.
//! - Window capture binds strictly to the verified Apex HWND (`pack_window_capture.ps1`,
//!   `PrintWindow(PW_RENDERFULLCONTENT)`); NEVER falls back to desktop `CopyFromScreen`,
//!   NEVER captures microphone or unisolated desktop audio, NEVER uploads frames, NEVER reads
//!   game memory or simulates input.
//! - RapidOCR is strictly optional and offline-only: missing binary/ONNX models report explicit
//!   `Unavailable` rather than downloading anything or fabricating OCR output.
//! - Commits confirmed / pending-review openings exclusively through Stage A's
//!   `crate::pack_ledger::record_pack_opening` SQLite transaction.

use crate::pack_ledger::{
    self, AccountPackProjection, HeirloomRewardKind, InputSignalKind, LedgerError, OpeningStatus,
    PackKind, PackOpeningInput, PackRarity, PackSlot, PackSource, RecordResult, SlotItemKind,
    DEFAULT_MIN_VISUAL_CONFIDENCE, DEFAULT_RULE_VERSION,
};
use chrono::Utc;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
use std::io::{BufRead, Read};
use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

pub const CAPTURE_HZ: u32 = 10;
pub const FRAME_INTERVAL_MS: i64 = 100;
pub const CAPTURE_WINDOW_MS: i64 = 6_000;
pub const CAPTURE_HARD_CAP_MS: i64 = 12_000;
pub const AUDIO_DEBOUNCE_MS: i64 = 600;
pub const BOUNDARY_OVERLAP_MS: i64 = 500;
pub const BOUNDARY_OVERLAP_FRAMES: usize = 5;
pub const SIGNATURE_CHANGE_CONFIRM_FRAMES: usize = 2;
pub const NON_RESULT_BOUNDARY_MIN_MS: i64 = 500;
pub const NON_RESULT_MAX_STEP_MS: i64 = 150;
pub const MAX_PENDING_SEGMENTS: usize = 2;
pub const MAX_MEMORY_BYTES: usize = 96 * 1024 * 1024;
pub const FALSE_TRIGGER_PAUSE_LIMIT: u32 = 5;
pub const MIN_WINDOWS_PROCESS_LOOPBACK_BUILD: u32 = 20_348;
pub const PROCESS_AUDIO_READY_TIMEOUT_MS: u64 = 6_000;
pub const WINDOW_CAPTURE_TIMEOUT_MS: u64 = 2_000;
pub const PROBE_TARGET_TIMEOUT_MS: u64 = 2_000;
pub const RAPIDOCR_TIMEOUT_MS: u64 = 2_500;
pub const MAX_SUBPROCESS_STDOUT_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_SUBPROCESS_STDERR_BYTES: usize = 64 * 1024;
pub const MAX_AUDIO_STDERR_LINES: usize = 32;

pub const FP_SAMPLE_RATE: usize = 16_000;
pub const FP_FFT_SIZE: usize = 512;
pub const FP_HOP_SIZE: usize = 256;
pub const FP_BANDS: usize = 16;

#[cfg(any(windows, test))]
pub const WINDOW_CAPTURE_SCRIPT: &str = include_str!("pack_window_capture.ps1");
#[cfg(any(windows, test))]
pub const PROCESS_AUDIO_CS: &str = include_str!("pack_process_audio.cs");
#[cfg(any(windows, test))]
pub const PROCESS_AUDIO_PS1: &str = include_str!("pack_process_audio.ps1");

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifiedApexTarget {
    pub process_name: String,
    pub pid: u32,
    pub hwnd: u64,
    pub account_id: String,
    pub windows_build: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityStatus {
    pub available: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CapturePhase {
    Idle,
    Armed,
    Capturing,
    Paused,
    Unavailable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SealReason {
    WindowElapsed,
    HardCap12s,
    WindowInvalid,
    GameClosed,
    AccountSwitched,
    Stopped,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FrameScreenKind {
    PackResult,
    PackAnimation,
    Store,
    RewardPreview,
    Wallet,
    EventPage,
    Lobby,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameObservation {
    pub frame_index: u32,
    pub monotonic_ms: i64,
    pub utc_iso: String,
    pub pid: u32,
    pub hwnd: u64,
    pub foreground_hwnd: u64,
    pub minimized: bool,
    pub occluded: bool,
    pub black_frame: bool,
    pub byte_size: usize,
    pub visual_signature: String,
    pub screen_kind: FrameScreenKind,
    pub pack_kind: PackKind,
    pub source: PackSource,
    pub slots: Vec<PackSlot>,
    pub confidence: f32,
    pub manual_recapture: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SealedSegment {
    pub segment_id: String,
    pub session_id: String,
    pub capture_epoch: u64,
    pub account_id: String,
    pub pid: u32,
    pub hwnd: u64,
    pub started_at_ms: i64,
    pub ended_at_ms: i64,
    pub seal_reason: SealReason,
    pub audio_anchor_ids: Vec<String>,
    #[serde(default)]
    pub audio_anchor_ms: Vec<i64>,
    pub frames: Vec<FrameObservation>,
    pub dropped_frames: u32,
    pub total_bytes: usize,
    pub incomplete: bool,
    pub overlap_from_segment_id: Option<String>,
}

pub fn is_verified_apex_process_name(name: &str) -> bool {
    let base = name
        .trim()
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(base.as_str(), "r5apex.exe" | "r5apex_dx12.exe")
}

/// Checks Windows process-tree loopback eligibility (`AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK`,
/// Windows build >= 20348) plus verified Apex PID/HWND and confirmed account identity.
pub fn check_process_loopback_capability(
    is_windows: bool,
    windows_build: Option<u32>,
    has_pack_audio_template: bool,
    target: Option<&VerifiedApexTarget>,
) -> CapabilityStatus {
    if !is_windows {
        return CapabilityStatus {
            available: false,
            reason: Some("process_loopback_requires_windows".to_string()),
        };
    }
    if windows_build.unwrap_or(0) < MIN_WINDOWS_PROCESS_LOOPBACK_BUILD {
        return CapabilityStatus {
            available: false,
            reason: Some("windows_build_below_20348".to_string()),
        };
    }
    if !has_pack_audio_template {
        return CapabilityStatus {
            available: false,
            reason: Some("pack_audio_template_missing".to_string()),
        };
    }
    let Some(t) = target else {
        return CapabilityStatus {
            available: false,
            reason: Some("apex_target_missing".to_string()),
        };
    };
    if !is_verified_apex_process_name(&t.process_name) || t.pid == 0 || t.hwnd == 0 {
        return CapabilityStatus {
            available: false,
            reason: Some("apex_process_or_hwnd_unverified".to_string()),
        };
    }
    if pack_ledger::validate_account_id(&t.account_id).is_err() {
        return CapabilityStatus {
            available: false,
            reason: Some("account_id_unconfirmed".to_string()),
        };
    }
    CapabilityStatus {
        available: true,
        reason: None,
    }
}

/// Probes optional offline RapidOCR binary and ONNX models without ever downloading anything.
pub fn probe_offline_rapidocr(binary_path: Option<&Path>, model_dir: Option<&Path>) -> CapabilityStatus {
    let (Some(bin), Some(models)) = (binary_path, model_dir) else {
        return CapabilityStatus {
            available: false,
            reason: Some("rapidocr_not_configured".to_string()),
        };
    };
    if !bin.is_file() {
        return CapabilityStatus {
            available: false,
            reason: Some("rapidocr_binary_missing".to_string()),
        };
    }
    for required in ["det.onnx", "cls.onnx", "rec.onnx"] {
        if !models.join(required).is_file() {
            return CapabilityStatus {
                available: false,
                reason: Some(format!("rapidocr_model_missing:{required}")),
            };
        }
    }
    CapabilityStatus {
        available: true,
        reason: None,
    }
}

#[derive(Debug, Clone)]
pub struct BoundedSubprocessOutput {
    pub status: std::process::ExitStatus,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    pub stdout_truncated: bool,
    pub stderr_truncated: bool,
}

fn spawn_pipe_drainer<R: Read + Send + 'static>(
    mut reader: R,
    max_bytes: usize,
) -> JoinHandle<(Vec<u8>, bool)> {
    std::thread::spawn(move || {
        let mut out = Vec::new();
        let mut truncated = false;
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if out.len() < max_bytes {
                        let take = n.min(max_bytes - out.len());
                        out.extend_from_slice(&buf[..take]);
                        if take < n {
                            truncated = true;
                        }
                    } else {
                        truncated = true;
                    }
                }
                Err(_) => break,
            }
        }
        (out, truncated)
    })
}

/// Unified subprocess runner for PrintWindow, Apex window probing, and offline RapidOCR.
/// Concurrently drains stdout and stderr (preventing OS pipe buffer deadlocks on large outputs),
/// enforces bounded timeouts and cooperative cancellation, and guarantees `kill + wait` +
/// pipe-drainer cleanup before returning.
pub fn run_command_bounded(
    cmd: &mut std::process::Command,
    timeout: Duration,
    cancel: Option<&AtomicBool>,
    max_stdout_bytes: usize,
    max_stderr_bytes: usize,
) -> Result<BoundedSubprocessOutput, String> {
    let mut child = cmd
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("subprocess_spawn_failed:{e}"))?;

    let stdout_handle = child
        .stdout
        .take()
        .map(|r| spawn_pipe_drainer(r, max_stdout_bytes));
    let stderr_handle = child
        .stderr
        .take()
        .map(|r| spawn_pipe_drainer(r, max_stderr_bytes));

    let deadline = Instant::now() + timeout;
    let status = loop {
        if cancel.is_some_and(|c| c.load(Ordering::Acquire)) {
            let _ = child.kill();
            let _ = child.wait();
            if let Some(h) = stdout_handle {
                let _ = h.join();
            }
            if let Some(h) = stderr_handle {
                let _ = h.join();
            }
            return Err("subprocess_cancelled".to_string());
        }
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    if let Some(h) = stdout_handle {
                        let _ = h.join();
                    }
                    if let Some(h) = stderr_handle {
                        let _ = h.join();
                    }
                    return Err("subprocess_timeout".to_string());
                }
                std::thread::sleep(Duration::from_millis(15));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                if let Some(h) = stdout_handle {
                    let _ = h.join();
                }
                if let Some(h) = stderr_handle {
                    let _ = h.join();
                }
                return Err(format!("subprocess_wait_failed:{e}"));
            }
        }
    };

    let (stdout, stdout_truncated) = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_else(|| (Vec::new(), false));
    let (stderr, stderr_truncated) = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_else(|| (Vec::new(), false));

    Ok(BoundedSubprocessOutput {
        status,
        stdout,
        stderr,
        stdout_truncated,
        stderr_truncated,
    })
}

/// Captures a single PNG frame strictly from the verified Apex HWND on Windows (no desktop fallback),
/// enforcing bounded timeout, cooperative cancellation, concurrent pipe draining, and `kill + wait`.
#[cfg(not(windows))]
pub fn capture_apex_hwnd_png_with_cancel(
    _target: &VerifiedApexTarget,
    _cancel: Option<&AtomicBool>,
    _timeout_ms: u64,
) -> Result<Vec<u8>, String> {
    Err("process/HWND window capture is only supported on Windows desktop".to_string())
}

#[cfg(windows)]
pub fn capture_apex_hwnd_png_with_cancel(
    target: &VerifiedApexTarget,
    cancel: Option<&AtomicBool>,
    timeout_ms: u64,
) -> Result<Vec<u8>, String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    if !is_verified_apex_process_name(&target.process_name) || target.pid == 0 || target.hwnd == 0 {
        return Err("apex_process_or_hwnd_unverified".to_string());
    }
    let dir = std::env::temp_dir();
    let script_path = dir.join(format!("xsg_pack_win_{}.ps1", std::process::id()));
    let expected_bytes = format!("\u{FEFF}{}", WINDOW_CAPTURE_SCRIPT.trim_start_matches('\u{FEFF}')).into_bytes();
    let needs_write = std::fs::read(&script_path)
        .map(|cur| cur != expected_bytes)
        .unwrap_or(true);
    if needs_write {
        std::fs::write(&script_path, &expected_bytes).map_err(|e| e.to_string())?;
    }
    let mut cmd = Command::new("powershell.exe");
    cmd.creation_flags(0x0800_0000)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&script_path)
        .args([
            "-TargetPid",
            &target.pid.to_string(),
            "-TargetHwnd",
            &target.hwnd.to_string(),
        ]);
    let output = run_command_bounded(
        &mut cmd,
        Duration::from_millis(timeout_ms.max(200)),
        cancel,
        MAX_SUBPROCESS_STDOUT_BYTES,
        MAX_SUBPROCESS_STDERR_BYTES,
    )?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "hwnd_capture_failed".to_string()
        } else {
            stderr
        });
    }
    if output.stdout_truncated {
        return Err("frame_too_large".to_string());
    }
    if output.stdout.len() < 12 * 1024 || !output.stdout.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("invalid_or_empty_png_frame".to_string());
    }
    Ok(output.stdout)
}

/// Captures a single PNG frame strictly from the verified Apex HWND on Windows (no desktop fallback).
pub fn capture_apex_hwnd_png(target: &VerifiedApexTarget) -> Result<Vec<u8>, String> {
    capture_apex_hwnd_png_with_cancel(target, None, WINDOW_CAPTURE_TIMEOUT_MS)
}

#[derive(Debug)]
struct ActiveWindow {
    segment_id: String,
    started_at_ms: i64,
    deadline_ms: i64,
    hard_cap_ms: i64,
    last_peak_ms: i64,
    next_frame_due_ms: i64,
    audio_anchor_ids: Vec<String>,
    audio_anchor_ms: Vec<i64>,
    frames: Vec<FrameObservation>,
    dropped_frames: u32,
    total_bytes: usize,
    incomplete: bool,
    overlap_from_segment_id: Option<String>,
}

pub struct BoundedPackCaptureMachine {
    phase: CapturePhase,
    enabled: bool,
    target: Option<VerifiedApexTarget>,
    session_id: String,
    capture_epoch: u64,
    segment_seq: u64,
    active: Option<ActiveWindow>,
    fifo: VecDeque<SealedSegment>,
    pre_roll: VecDeque<FrameObservation>,
    seen_anchor_ids: VecDeque<String>,
    dropped_segments: u32,
    consecutive_false_triggers: u32,
    paused_reason: Option<String>,
    soundboard_suppress_until_ms: i64,
}

const MAX_SEEN_ANCHOR_IDS: usize = 512;

impl Default for BoundedPackCaptureMachine {
    fn default() -> Self {
        Self::new()
    }
}

impl BoundedPackCaptureMachine {
    pub fn new() -> Self {
        Self {
            phase: CapturePhase::Idle,
            enabled: false,
            target: None,
            session_id: String::new(),
            capture_epoch: 0,
            segment_seq: 0,
            active: None,
            fifo: VecDeque::new(),
            pre_roll: VecDeque::new(),
            seen_anchor_ids: VecDeque::new(),
            dropped_segments: 0,
            consecutive_false_triggers: 0,
            paused_reason: None,
            soundboard_suppress_until_ms: i64::MIN,
        }
    }

    fn remember_anchor_id(&mut self, anchor_id: &str) {
        if self.seen_anchor_ids.iter().any(|id| id == anchor_id) {
            return;
        }
        if self.seen_anchor_ids.len() >= MAX_SEEN_ANCHOR_IDS {
            self.seen_anchor_ids.pop_front();
        }
        self.seen_anchor_ids.push_back(anchor_id.to_string());
    }

    pub fn phase(&self) -> CapturePhase {
        self.phase
    }

    pub fn pending_segments_len(&self) -> usize {
        self.fifo.len()
    }

    pub fn dropped_segments(&self) -> u32 {
        self.dropped_segments
    }

    pub fn paused_reason(&self) -> Option<&str> {
        self.paused_reason.as_deref()
    }

    pub fn arm(
        &mut self,
        user_enabled: bool,
        is_windows: bool,
        has_pack_audio_template: bool,
        target: Option<VerifiedApexTarget>,
        session_id: &str,
    ) -> CapabilityStatus {
        let _ = self.stop(0);
        if !user_enabled {
            self.phase = CapturePhase::Idle;
            return CapabilityStatus {
                available: false,
                reason: Some("user_not_enabled".to_string()),
            };
        }
        let win_build = target.as_ref().and_then(|t| t.windows_build);
        let cap = check_process_loopback_capability(
            is_windows,
            win_build,
            has_pack_audio_template,
            target.as_ref(),
        );
        if !cap.available {
            self.phase = CapturePhase::Unavailable;
            return cap;
        }
        self.capture_epoch += 1;
        self.segment_seq = 0;
        self.dropped_segments = 0;
        self.enabled = true;
        self.target = target;
        self.session_id = if session_id.trim().is_empty() {
            format!("pack-sess-{}", self.capture_epoch)
        } else {
            session_id.trim().to_string()
        };
        self.phase = CapturePhase::Armed;
        self.paused_reason = None;
        self.consecutive_false_triggers = 0;
        self.seen_anchor_ids.clear();
        cap
    }

    pub fn notify_soundboard_playback(&mut self, until_monotonic_ms: i64) {
        self.soundboard_suppress_until_ms = self.soundboard_suppress_until_ms.max(until_monotonic_ms);
    }

    fn is_frame_trusted(&self, frame: &FrameObservation) -> bool {
        let Some(t) = &self.target else {
            return false;
        };
        frame.pid == t.pid
            && frame.hwnd == t.hwnd
            && frame.foreground_hwnd == t.hwnd
            && !frame.minimized
            && !frame.occluded
            && !frame.black_frame
    }

    pub fn push_pre_roll(&mut self, frame: FrameObservation) {
        if !self.enabled || self.phase != CapturePhase::Armed || !self.is_frame_trusted(&frame) {
            return;
        }
        self.pre_roll.push_back(frame);
        while self.pre_roll.len() > BOUNDARY_OVERLAP_FRAMES {
            self.pre_roll.pop_front();
        }
    }

    /// Audio trigger opens or extends a bounded capture window; NEVER increments pack count.
    pub fn on_audio_candidate(&mut self, anchor_id: &str, monotonic_ms: i64) -> Result<bool, &'static str> {
        if !self.enabled || !matches!(self.phase, CapturePhase::Armed | CapturePhase::Capturing) {
            return Err("not_listening");
        }
        if monotonic_ms <= self.soundboard_suppress_until_ms {
            return Ok(false);
        }
        if self.seen_anchor_ids.iter().any(|id| id == anchor_id) {
            return Ok(false);
        }
        if self.active.is_some() {
            let rollover = {
                let active = self.active.as_mut().unwrap();
                if active.audio_anchor_ids.iter().any(|id| id == anchor_id)
                    || monotonic_ms - active.last_peak_ms < AUDIO_DEBOUNCE_MS {
                    return Ok(false);
                }
                if monotonic_ms >= active.hard_cap_ms {
                    let overlap: Vec<FrameObservation> = active
                        .frames
                        .iter()
                        .rev()
                        .take(BOUNDARY_OVERLAP_FRAMES)
                        .cloned()
                        .collect::<Vec<_>>()
                        .into_iter()
                        .rev()
                        .collect();
                    let prev_id = active.segment_id.clone();
                    let cap_end = active.hard_cap_ms;
                    Some((overlap, prev_id, cap_end))
                } else {
                    active.last_peak_ms = monotonic_ms;
                    active.audio_anchor_ids.push(anchor_id.to_string());
                    active.audio_anchor_ms.push(monotonic_ms);
                    active.deadline_ms = (monotonic_ms + CAPTURE_WINDOW_MS).min(active.hard_cap_ms);
                    None
                }
            };
            if let Some((overlap, prev_id, cap_end)) = rollover {
                self.seal_active(SealReason::HardCap12s, cap_end);
                self.open_window(anchor_id, monotonic_ms, overlap, Some(prev_id));
            } else {
                self.remember_anchor_id(anchor_id);
            }
            return Ok(true);
        }

        let seed: Vec<FrameObservation> = self
            .pre_roll
            .drain(..)
            .filter(|f| monotonic_ms >= f.monotonic_ms && monotonic_ms - f.monotonic_ms <= BOUNDARY_OVERLAP_MS)
            .collect();
        self.open_window(anchor_id, monotonic_ms, seed, None);
        Ok(true)
    }

    fn open_window(
        &mut self,
        anchor_id: &str,
        monotonic_ms: i64,
        seed: Vec<FrameObservation>,
        overlap_from_segment_id: Option<String>,
    ) {
        self.remember_anchor_id(anchor_id);
        self.segment_seq += 1;
        let total_bytes = seed.iter().map(|f| f.byte_size).sum();
        self.active = Some(ActiveWindow {
            segment_id: format!("seg-{}-{}", self.capture_epoch, self.segment_seq),
            started_at_ms: monotonic_ms,
            deadline_ms: monotonic_ms + CAPTURE_WINDOW_MS,
            hard_cap_ms: monotonic_ms + CAPTURE_HARD_CAP_MS,
            last_peak_ms: monotonic_ms,
            next_frame_due_ms: monotonic_ms,
            audio_anchor_ids: vec![anchor_id.to_string()],
            audio_anchor_ms: vec![monotonic_ms],
            frames: seed,
            dropped_frames: 0,
            total_bytes,
            incomplete: false,
            overlap_from_segment_id,
        });
        self.phase = CapturePhase::Capturing;
    }

    pub fn on_frame(&mut self, frame: FrameObservation) -> (bool, Option<SealedSegment>) {
        if self.phase != CapturePhase::Capturing || self.active.is_none() {
            return (false, None);
        }
        if !self.is_frame_trusted(&frame) {
            if let Some(a) = &mut self.active {
                a.incomplete = true;
            }
            let sealed = self.seal_active(SealReason::WindowInvalid, frame.monotonic_ms);
            return (false, Some(sealed));
        }
        let pre_seal = self.active.as_ref().and_then(|active| {
            if frame.monotonic_ms > active.hard_cap_ms {
                Some((SealReason::HardCap12s, active.hard_cap_ms))
            } else if frame.monotonic_ms > active.deadline_ms {
                Some((SealReason::WindowElapsed, active.deadline_ms))
            } else {
                None
            }
        });
        if let Some((reason, end_ms)) = pre_seal {
            return (false, Some(self.seal_active(reason, end_ms)));
        }
        let fifo_bytes: usize = self.fifo.iter().map(|s| s.total_bytes).sum();
        let (seal_after, kept) = {
            let active = self.active.as_mut().unwrap();
            if frame.monotonic_ms > active.next_frame_due_ms + FRAME_INTERVAL_MS / 2 {
                let missed = (frame.monotonic_ms - active.next_frame_due_ms) / FRAME_INTERVAL_MS;
                if missed > 0 {
                    active.dropped_frames = active.dropped_frames.saturating_add(missed as u32);
                }
            }
            if let Some(prev) = active.frames.last() {
                if frame.monotonic_ms - prev.monotonic_ms < (FRAME_INTERVAL_MS * 3) / 4 {
                    return (false, None);
                }
            }
            if fifo_bytes + active.total_bytes + frame.byte_size > MAX_MEMORY_BYTES {
                active.incomplete = true;
                active.dropped_frames = active.dropped_frames.saturating_add(1);
                return (false, None);
            }
            let ts = frame.monotonic_ms;
            active.total_bytes += frame.byte_size;
            active.next_frame_due_ms = ts + FRAME_INTERVAL_MS;
            active.frames.push(frame);
            if ts >= active.hard_cap_ms {
                (Some((SealReason::HardCap12s, active.hard_cap_ms)), true)
            } else if ts >= active.deadline_ms {
                (Some((SealReason::WindowElapsed, active.deadline_ms)), true)
            } else {
                (None, true)
            }
        };
        let sealed = seal_after.map(|(r, end)| self.seal_active(r, end));
        (kept, sealed)
    }

    pub fn tick(&mut self, monotonic_ms: i64) -> Option<SealedSegment> {
        let (reason, end) = {
            let active = self.active.as_ref()?;
            if monotonic_ms >= active.hard_cap_ms {
                (SealReason::HardCap12s, active.hard_cap_ms)
            } else if monotonic_ms >= active.deadline_ms {
                (SealReason::WindowElapsed, active.deadline_ms)
            } else {
                return None;
            }
        };
        Some(self.seal_active(reason, end))
    }

    pub fn on_game_closed(&mut self, monotonic_ms: i64) -> Option<SealedSegment> {
        let sealed = if self.active.is_some() {
            if let Some(a) = &mut self.active {
                a.incomplete = true;
            }
            Some(self.seal_active(SealReason::GameClosed, monotonic_ms))
        } else {
            None
        };
        self.enabled = false;
        self.target = None;
        self.fifo.clear();
        self.pre_roll.clear();
        self.seen_anchor_ids.clear();
        self.soundboard_suppress_until_ms = i64::MIN;
        self.consecutive_false_triggers = 0;
        self.paused_reason = None;
        self.phase = CapturePhase::Idle;
        sealed
    }

    pub fn stop(&mut self, monotonic_ms: i64) -> Option<SealedSegment> {
        let sealed = if self.active.is_some() {
            if let Some(a) = &mut self.active {
                a.incomplete = true;
            }
            Some(self.seal_active(SealReason::Stopped, monotonic_ms))
        } else {
            None
        };
        self.enabled = false;
        self.target = None;
        self.fifo.clear();
        self.pre_roll.clear();
        self.seen_anchor_ids.clear();
        self.soundboard_suppress_until_ms = i64::MIN;
        self.consecutive_false_triggers = 0;
        self.paused_reason = None;
        self.phase = CapturePhase::Idle;
        sealed
    }

    pub fn peek_pending_segment(&self) -> Option<&SealedSegment> {
        self.fifo.front()
    }

    pub fn pop_pending_segment(&mut self) -> Option<SealedSegment> {
        self.fifo.pop_front()
    }

    pub fn report_segment_outcome(&mut self, found_pack_opening: bool) {
        if found_pack_opening {
            self.consecutive_false_triggers = 0;
            return;
        }
        self.consecutive_false_triggers += 1;
        if self.consecutive_false_triggers >= FALSE_TRIGGER_PAUSE_LIMIT && self.enabled {
            self.enabled = false;
            self.phase = CapturePhase::Paused;
            self.paused_reason = Some("frequent_false_audio_triggers".to_string());
        }
    }

    fn seal_active(&mut self, reason: SealReason, ended_at_ms: i64) -> SealedSegment {
        let cur = self.active.take().expect("active window exists");
        if self.enabled {
            self.phase = CapturePhase::Armed;
        }
        let target = self.target.as_ref();
        let mut segment = SealedSegment {
            segment_id: cur.segment_id,
            session_id: self.session_id.clone(),
            capture_epoch: self.capture_epoch,
            account_id: target.map(|t| t.account_id.clone()).unwrap_or_default(),
            pid: target.map(|t| t.pid).unwrap_or(0),
            hwnd: target.map(|t| t.hwnd).unwrap_or(0),
            started_at_ms: cur.started_at_ms,
            ended_at_ms,
            seal_reason: reason,
            audio_anchor_ids: cur.audio_anchor_ids,
            audio_anchor_ms: cur.audio_anchor_ms,
            incomplete: cur.incomplete || cur.frames.is_empty(),
            frames: cur.frames,
            dropped_frames: cur.dropped_frames,
            total_bytes: cur.total_bytes,
            overlap_from_segment_id: cur.overlap_from_segment_id,
        };
        if self.fifo.len() >= MAX_PENDING_SEGMENTS {
            self.dropped_segments += 1;
            segment.incomplete = true;
            self.fifo.pop_front();
        }
        self.fifo.push_back(segment.clone());
        segment
    }
}

fn ocr_score(value: f32) -> f32 {
    if (0.0..=1.0).contains(&value) { value } else { 0.0 }
}

impl FrameObservation {
    fn slot_count(&self) -> usize {
        let mut seen = [false; 3];
        for slot in &self.slots {
            if let Some(flag) = seen.get_mut(slot.slot_index as usize) {
                *flag = true;
            }
        }
        seen.iter().filter(|&&v| v).count()
    }

    fn evidence_score(&self) -> f32 {
        self.slots.iter().fold(ocr_score(self.confidence), |acc, s| acc.min(ocr_score(s.confidence)))
    }
}

#[derive(Default)]
struct Reveal<'a> {
    frames: Vec<&'a FrameObservation>,
    settled: Option<&'a FrameObservation>,
    boundary: bool,
    ambiguous: bool,
}

/// Tracks a continuously observed non-result screen window (`first_ms..=last_ms`).
/// Rejects negative timestamps or non-positive step limits, and resets the window on
/// out-of-order timestamps or time jumps exceeding `max_step_ms`.
pub fn note_non_result_window(
    previous: Option<(i64, i64)>,
    now_ms: i64,
    max_step_ms: i64,
) -> Option<(i64, i64)> {
    if now_ms < 0 || max_step_ms <= 0 {
        return None;
    }
    match previous {
        Some((first, last))
            if first >= 0
                && first <= last
                && now_ms >= last
                && now_ms.checked_sub(last).is_some_and(|step| step <= max_step_ms) =>
        {
            Some((first, now_ms))
        }
        _ => Some((now_ms, now_ms)),
    }
}

/// Returns true only when an explicit `PackAnimation` was observed or a continuous non-result
/// screen lasted at least 500 ms and the result followed within one sampling step.
pub fn has_independent_pack_boundary(
    animation_seen: bool,
    first_non_result_ms: Option<i64>,
    last_non_result_ms: Option<i64>,
    next_result_ms: i64,
) -> bool {
    if animation_seen {
        return true;
    }
    match (first_non_result_ms, last_non_result_ms) {
        (Some(first), Some(last)) if first >= 0 && first <= last && last < next_result_ms => {
            last - first >= NON_RESULT_BOUNDARY_MIN_MS
                && next_result_ms - last <= NON_RESULT_MAX_STEP_MS
        }
        _ => false,
    }
}

/// Reconciles sealed segments into Stage A `PackOpeningInput` records with stable `opening_id`s
/// and commits each segment atomically via `pack_ledger::record_pack_openings_batch`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PackBatchReconciler {
    account_id: Option<String>,
    session_id: Option<String>,
    sequence_counter: i64,
    boundary_counter: i64,
    last_settled_sig: Option<String>,
    last_settled_opening_id: Option<String>,
    last_settled_at_ms: i64,
    // Includes unreadable frames and pending rows, independently of the settled opening.
    last_observed_ms: i64,
    animation_pending: bool,
    non_result_window: Option<(i64, i64)>,
}

impl Default for PackBatchReconciler {
    fn default() -> Self {
        Self::new()
    }
}

impl PackBatchReconciler {
    pub fn new() -> Self {
        Self {
            account_id: None,
            session_id: None,
            sequence_counter: 0,
            boundary_counter: 0,
            last_settled_sig: None,
            last_settled_opening_id: None,
            last_settled_at_ms: i64::MIN,
            last_observed_ms: i64::MIN,
            animation_pending: false,
            non_result_window: None,
        }
    }

    pub fn for_session(account_id: &str, session_id: &str) -> Self {
        Self {
            account_id: Some(account_id.to_string()),
            session_id: Some(session_id.to_string()),
            ..Self::new()
        }
    }

    pub fn reset(&mut self) {
        *self = Self::new();
    }

    pub fn build_openings(&mut self, segment: &SealedSegment) -> Vec<PackOpeningInput> {
        if pack_ledger::validate_account_id(&segment.account_id).is_err() || segment.frames.is_empty() {
            return Vec::new();
        }
        // Automatically isolate state when account_id or session_id changes so a new account or
        // restarted session can never inherit previous settled signatures or opening IDs.
        let account_changed = self
            .account_id
            .as_deref()
            .is_some_and(|prev| prev != segment.account_id.as_str());
        let session_changed = self
            .session_id
            .as_deref()
            .is_some_and(|prev| prev != segment.session_id.as_str());
        if account_changed || session_changed {
            self.reset();
        }
        if self.account_id.is_none() {
            self.account_id = Some(segment.account_id.clone());
        }
        if self.session_id.is_none() {
            self.session_id = Some(segment.session_id.clone());
        }
        let anchors: Vec<(&String, i64)> = segment.audio_anchor_ids.iter().enumerate()
            .filter_map(|(i, id)| {
                let ms = segment.audio_anchor_ms.get(i).copied()
                    .or_else(|| (i == 0).then_some(segment.started_at_ms))?;
                Some((id, ms))
            }).collect();
        let mut after = self.last_settled_at_ms;
        let mut reveal = Reveal::default();
        let mut gap = false;
        let mut out = Vec::new();
        // Rollover may copy a prefix of frames from before the new audio window.
        let frames = segment.frames.iter().enumerate()
            .skip_while(|(_, f)| f.monotonic_ms < segment.started_at_ms);
        for (index, frame) in frames {
            if frame.monotonic_ms < 0 || frame.monotonic_ms <= self.last_observed_ms {
                // Never re-use a window or an animation across a clock reversal or replay.
                self.non_result_window = None;
                self.animation_pending = false;
                continue;
            }
            self.last_observed_ms = frame.monotonic_ms;
            match frame.screen_kind {
                FrameScreenKind::PackAnimation if frame.slot_count() == 0 => {
                    self.flush_reveal(segment, &anchors, &mut after, std::mem::take(&mut reveal), &mut out);
                    self.animation_pending = true;
                    self.non_result_window = None;
                    gap = false;
                    continue;
                }
                FrameScreenKind::PackResult if frame.slot_count() > 0 => {}
                FrameScreenKind::PackResult | FrameScreenKind::Unknown => {
                    // Missing slots or blank OCR cannot prove that the result disappeared.
                    self.non_result_window = None;
                    gap = true;
                    continue;
                }
                FrameScreenKind::Store
                | FrameScreenKind::RewardPreview
                | FrameScreenKind::Wallet
                | FrameScreenKind::EventPage
                | FrameScreenKind::Lobby
                    if frame.slot_count() == 0 =>
                {
                    self.non_result_window = note_non_result_window(
                        self.non_result_window,
                        frame.monotonic_ms,
                        NON_RESULT_MAX_STEP_MS,
                    );
                    gap = true;
                    continue;
                }
                FrameScreenKind::PackAnimation
                | FrameScreenKind::Store
                | FrameScreenKind::RewardPreview
                | FrameScreenKind::Wallet
                | FrameScreenKind::EventPage
                | FrameScreenKind::Lobby => {
                    // Any frame still showing reward slots cannot establish a non-result or animation boundary.
                    self.non_result_window = None;
                    gap = true;
                    continue;
                }
            }
            let (nr_first, nr_last) = self.non_result_window.take()
                .map_or((None, None), |(first, last)| (Some(first), Some(last)));
            let animation_seen = std::mem::take(&mut self.animation_pending);
            if has_independent_pack_boundary(animation_seen, nr_first, nr_last, frame.monotonic_ms) {
                self.flush_reveal(segment, &anchors, &mut after, std::mem::take(&mut reveal), &mut out);
                reveal.boundary = true;
            } else if let Some(settled) = reveal.settled {
                let stable_change = settled.visual_signature != frame.visual_signature
                    && frame.slot_count() == 3
                    && segment.frames.get(index + SIGNATURE_CHANGE_CONFIRM_FRAMES - 1).is_some_and(|next| {
                        next.screen_kind == FrameScreenKind::PackResult && next.visual_signature == frame.visual_signature
                    });
                let overlap = !reveal.boundary && self.last_settled_sig.as_deref() == Some(settled.visual_signature.as_str())
                    && (segment.overlap_from_segment_id.is_some()
                        || settled.monotonic_ms.saturating_sub(after) <= BOUNDARY_OVERLAP_MS + FRAME_INTERVAL_MS * 2);
                let since = if overlap { after } else { settled.monotonic_ms };
                let last_visible = reveal.frames.last().unwrap().monotonic_ms;
                let fresh = anchors.iter().any(|(_, ms)| *ms > since
                    && *ms >= last_visible.saturating_sub(BOUNDARY_OVERLAP_MS) && *ms <= frame.monotonic_ms);
                let extra = anchors.iter().filter(|(_, ms)| *ms > after && *ms <= frame.monotonic_ms).count() > 1;
                let restart = gap || (frame.slot_count() == 1
                    && segment.frames.get(index + 1).is_some_and(|next| next.slot_count() == 2));
                // Even on a hard-cap rollover, audio and a new signature only justify review.
                if (fresh && (restart || stable_change)) || (extra && gap) {
                    self.flush_reveal(segment, &anchors, &mut after, std::mem::take(&mut reveal), &mut out);
                    reveal.ambiguous = true;
                } else if stable_change {
                    reveal.ambiguous = true;
                }
            }
            reveal.frames.push(frame);
            if reveal.settled.is_none() && frame.slot_count() == 3 {
                reveal.settled = Some(frame);
            }
            gap = false;
        }
        self.flush_reveal(segment, &anchors, &mut after, reveal, &mut out);
        out
    }

    fn flush_reveal(
        &mut self,
        segment: &SealedSegment,
        anchors: &[(&String, i64)],
        after: &mut i64,
        reveal: Reveal<'_>,
        out: &mut Vec<PackOpeningInput>,
    ) {
        let Some(&first) = reveal.frames.first() else { return };
        let last = *reveal.frames.last().unwrap();
        // Prefer completeness, then weakest evidence score, keeping the earliest tie.
        let rep = reveal.frames.iter().copied().fold(first, |best, f| {
            if (f.slot_count(), f.evidence_score()) > (best.slot_count(), best.evidence_score()) { f } else { best }
        });
        let end = reveal.settled.unwrap_or(last).monotonic_ms;
        let ids: Vec<String> = anchors.iter().filter(|(_, ms)| *ms > *after && *ms <= end)
            .map(|(id, _)| (*id).clone()).collect();
        let same = !reveal.boundary && self.last_settled_sig.as_deref() == Some(rep.visual_signature.as_str());
        let carry = segment.overlap_from_segment_id.is_some()
            || first.monotonic_ms.saturating_sub(*after) <= BOUNDARY_OVERLAP_MS + FRAME_INTERVAL_MS * 2;
        if same && !reveal.ambiguous && (carry || rep.manual_recapture || ids.is_empty()) {
            self.last_settled_at_ms = last.monotonic_ms;
            return; // Already committed. Do not mutate the original SQLite payload.
        }
        *after = end; // Later peaks may precede disappearance of the old screen.
        let confidence = rep.evidence_score();
        let uncertain = reveal.ambiguous
            || same
            || (self.last_settled_opening_id.is_some() && !reveal.boundary)
            || (ids.is_empty() && !reveal.boundary)
            || segment.incomplete
            || confidence < DEFAULT_MIN_VISUAL_CONFIDENCE
            || rep.slots.len() != 3
            || rep.slot_count() != 3;

        self.boundary_counter += 1;
        self.sequence_counter += 1;
        let opening_id = format!(
            "{}-ep{}-b{}-t{}",
            segment.session_id,
            segment.capture_epoch,
            self.boundary_counter,
            first.monotonic_ms
        );
        let seq = self.sequence_counter;

        let has_shards = rep
            .slots
            .iter()
            .any(|s| s.kind == SlotItemKind::HeirloomShards);
        let has_mythic = rep.slots.iter().any(|s| s.kind == SlotItemKind::MythicItem);
        let has_red_only = !has_shards
            && !has_mythic
            && rep.slots.iter().any(|s| s.rarity == PackRarity::Heirloom);

        let heirloom_reward = if has_shards {
            if rep.pack_kind == PackKind::StandardApex
                && !uncertain
                && rep.slots.iter().all(|s| s.kind == SlotItemKind::HeirloomShards)
            {
                HeirloomRewardKind::ConfirmedNormalPackShards
            } else {
                HeirloomRewardKind::UnknownAttribution
            }
        } else if has_mythic {
            HeirloomRewardKind::MythicItemDirect
        } else if has_red_only {
            HeirloomRewardKind::RedGlowUnverified
        } else {
            HeirloomRewardKind::None
        };

        let needs_review = uncertain || rep.pack_kind == PackKind::Unknown
            || heirloom_reward == HeirloomRewardKind::UnknownAttribution;

        // A first pending reveal still guards against duplicates. Never replace an
        // established opening's signature, ID or audio cutoff with a review candidate.
        if !needs_review || self.last_settled_opening_id.is_none() {
            self.last_settled_sig = Some(rep.visual_signature.clone());
            self.last_settled_opening_id = Some(opening_id.clone());
            self.last_settled_at_ms = last.monotonic_ms;
        }

        out.push(PackOpeningInput {
            account_id: segment.account_id.clone(),
            opening_id,
            session_id: segment.session_id.clone(),
            sequence_in_session: seq,
            opened_at_utc: rep.utc_iso.clone(),
            monotonic_ms: Some(rep.monotonic_ms),
            signal_kind: if rep.manual_recapture {
                InputSignalKind::Manual
            } else {
                InputSignalKind::VisualConfirmed
            },
            source: rep.source,
            pack_kind: rep.pack_kind,
            actual_opened: if rep.pack_kind == PackKind::BonusReveal { 0 } else { 1 },
            heirloom_reward,
            linked_opening_id: None,
            audio_anchor_ids: ids,
            slots: rep.slots.clone(),
            confidence,
            min_confidence_threshold: Some(DEFAULT_MIN_VISUAL_CONFIDENCE),
            status: if needs_review {
                OpeningStatus::PendingReview
            } else {
                OpeningStatus::Confirmed
            },
            rule_version: DEFAULT_RULE_VERSION.to_string(),
            evidence_summary: format!(
                "seg={}; first={}; last={}; ambiguous={}; dropped={}; seal={:?}",
                segment.segment_id,
                first.monotonic_ms,
                last.monotonic_ms,
                reveal.ambiguous,
                segment.dropped_frames,
                segment.seal_reason
            ),
        });
    }

    /// Commits all reconciled openings from a sealed segment into Stage A's SQLite ledger inside
    /// ONE `IMMEDIATE` transaction. Advances reconciler state ONLY after the transaction commits.
    pub fn commit_segment_to_ledger(
        &mut self,
        conn: &mut Connection,
        segment: &SealedSegment,
    ) -> Result<(Vec<RecordResult>, Option<AccountPackProjection>), LedgerError> {
        let mut staged = self.clone();
        let inputs = staged.build_openings(segment);
        let outcome = pack_ledger::record_pack_openings_batch(conn, &inputs)?;
        *self = staged;
        Ok(outcome)
    }
}

// ===== Stage B2: Pure-Rust Spectral Matcher, ROI Geometry, RapidOCR Subprocess, & Runtime Lifecycle =====

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackAudioTemplate {
    pub label: String,
    pub frames: usize,
    pub bands: usize,
    pub data: Vec<f32>,
}

impl PackAudioTemplate {
    pub fn is_valid(&self) -> bool {
        self.frames >= 4 && self.bands == FP_BANDS
            && self.frames.checked_mul(FP_BANDS) == Some(self.data.len())
            && self.data.iter().all(|v| v.is_finite())
    }

    /// Constructs a `PackAudioTemplate` directly from pre-extracted 16-band normalized spectral
    /// frames (without storing or requiring raw PCM audio).
    pub fn from_spectral_frames(
        label: &str,
        spectral_frames: &[[f32; FP_BANDS]],
        trim_silence: bool,
    ) -> Self {
        let slice = if trim_silence && !spectral_frames.is_empty() {
            let is_silent = |f: &[f32; FP_BANDS]| f.iter().map(|v| v * v).sum::<f32>() < 1e-4;
            let mut start = 0usize;
            while start < spectral_frames.len() && is_silent(&spectral_frames[start]) {
                start += 1;
            }
            let mut end = spectral_frames.len().saturating_sub(1);
            while end > start && is_silent(&spectral_frames[end]) {
                end -= 1;
            }
            if start <= end {
                &spectral_frames[start..=end]
            } else {
                &spectral_frames[..]
            }
        } else {
            spectral_frames
        };
        let mut data = Vec::with_capacity(slice.len() * FP_BANDS);
        for f in slice {
            data.extend_from_slice(f);
        }
        Self {
            label: label.to_string(),
            frames: slice.len(),
            bands: FP_BANDS,
            data,
        }
    }
}

fn fft_in_place(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2usize;
    while len <= n {
        let ang = -2.0 * std::f32::consts::PI / (len as f32);
        let wlen_re = ang.cos();
        let wlen_im = ang.sin();
        let half = len >> 1;
        let mut i = 0usize;
        while i < n {
            let mut wr = 1.0f32;
            let mut wi = 0.0f32;
            for k in 0..half {
                let u_re = re[i + k];
                let u_im = im[i + k];
                let v_re = re[i + k + half] * wr - im[i + k + half] * wi;
                let v_im = re[i + k + half] * wi + im[i + k + half] * wr;
                re[i + k] = u_re + v_re;
                im[i + k] = u_im + v_im;
                re[i + k + half] = u_re - v_re;
                im[i + k + half] = u_im - v_im;
                let nwr = wr * wlen_re - wi * wlen_im;
                wi = wr * wlen_im + wi * wlen_re;
                wr = nwr;
            }
            i += len;
        }
        len <<= 1;
    }
}

fn compute_spectral_frame_16k(samples: &[f32]) -> Option<[f32; FP_BANDS]> {
    if samples.len() < FP_FFT_SIZE {
        return None;
    }
    let mut re = [0.0f32; FP_FFT_SIZE];
    let mut im = [0.0f32; FP_FFT_SIZE];
    let mut energy = 0.0f32;
    for i in 0..FP_FFT_SIZE {
        let s = samples[i];
        energy += s * s;
        let hann = 0.5 * (1.0 - (2.0 * std::f32::consts::PI * (i as f32) / ((FP_FFT_SIZE - 1) as f32)).cos());
        re[i] = s * hann;
    }
    if energy / (FP_FFT_SIZE as f32) < 1e-6 {
        return Some([0.0f32; FP_BANDS]);
    }
    fft_in_place(&mut re, &mut im);

    let f_min = 100.0f32;
    let f_max = 7200.0f32;
    let nyq_bins = FP_FFT_SIZE / 2;
    let mut vec = [0.0f32; FP_BANDS];
    let mut mean = 0.0f32;
    for b in 0..FP_BANDS {
        let f0 = f_min * (f_max / f_min).powf((b as f32) / (FP_BANDS as f32));
        let f1 = f_min * (f_max / f_min).powf(((b + 1) as f32) / (FP_BANDS as f32));
        let k0 = ((f0 / (FP_SAMPLE_RATE as f32)) * (FP_FFT_SIZE as f32)).floor().max(1.0) as usize;
        let k1 = (((f1 / (FP_SAMPLE_RATE as f32)) * (FP_FFT_SIZE as f32)).ceil() as usize)
            .max(k0 + 1)
            .min(nyq_bins - 1);
        let mut power = 0.0f32;
        for k in k0..k1 {
            power += re[k] * re[k] + im[k] * im[k];
        }
        let v = ((power / ((k1 - k0).max(1) as f32)).sqrt() * 8.0).ln_1p();
        vec[b] = v;
        mean += v;
    }
    mean /= FP_BANDS as f32;
    let mut norm_sq = 0.0f32;
    for v in &mut vec {
        *v -= mean;
        norm_sq += *v * *v;
    }
    let norm = norm_sq.sqrt();
    if norm > 1e-6 {
        for v in &mut vec {
            *v /= norm;
        }
    }
    Some(vec)
}

fn smooth_frames(data: &[f32], frames: usize) -> Vec<f32> {
    let mut out = vec![0.0f32; frames * FP_BANDS];
    for t in 0..frames {
        let t0 = t.saturating_sub(1) * FP_BANDS;
        let t1 = t * FP_BANDS;
        let t2 = (t + 1).min(frames - 1) * FP_BANDS;
        for b in 0..FP_BANDS {
            out[t1 + b] = 0.25 * data[t0 + b] + 0.5 * data[t1 + b] + 0.25 * data[t2 + b];
        }
    }
    out
}

pub fn extract_pack_audio_template(pcm_16k: &[f32], label: &str) -> PackAudioTemplate {
    let mut raw = Vec::new();
    let mut off = 0usize;
    while off + FP_FFT_SIZE <= pcm_16k.len() {
        if let Some(frame) = compute_spectral_frame_16k(&pcm_16k[off..off + FP_FFT_SIZE]) {
            raw.push(frame);
        }
        off += FP_HOP_SIZE;
    }
    let is_silent = |f: &[f32; FP_BANDS]| f.iter().map(|v| v * v).sum::<f32>() < 1e-4;
    let mut start = 0usize;
    while start < raw.len() && is_silent(&raw[start]) {
        start += 1;
    }
    let mut end = raw.len().saturating_sub(1);
    while end > start && is_silent(&raw[end]) {
        end -= 1;
    }
    let slice = if !raw.is_empty() && start <= end {
        &raw[start..=end]
    } else {
        &raw[..]
    };
    let mut data = Vec::with_capacity(slice.len() * FP_BANDS);
    for f in slice {
        data.extend_from_slice(f);
    }
    PackAudioTemplate {
        label: label.to_string(),
        frames: slice.len(),
        bands: FP_BANDS,
        data,
    }
}

pub struct PackSpectralMatcher {
    template: PackAudioTemplate,
    threshold_pct: u32,
    debounce_ms: i64,
    ring: Vec<f32>,
    sample_buf: Vec<f32>,
    last_accepted_ms: i64,
    anchor_seq: u64,
}

impl PackSpectralMatcher {
    pub fn new(template: PackAudioTemplate, threshold_pct: u32) -> Result<Self, String> {
        if !template.is_valid() {
            return Err("pack_audio_template_invalid".to_string());
        }
        Ok(Self {
            template,
            threshold_pct: threshold_pct.clamp(45, 95),
            debounce_ms: AUDIO_DEBOUNCE_MS,
            ring: Vec::new(),
            sample_buf: Vec::new(),
            last_accepted_ms: i64::MIN,
            anchor_seq: 0,
        })
    }

    pub fn reset(&mut self) {
        self.ring.clear();
        self.sample_buf.clear();
        self.last_accepted_ms = i64::MIN;
    }

    /// Slides this template across pre-extracted row-major 16-band spectral frames
    /// (`spectral_frames.len() == hay_frames * FP_BANDS`) using 3-frame smoothed per-band
    /// temporal mean-centered 2D ZNCC. Returns `(best_score_0_to_1, best_start_frame)`.
    pub fn score_spectral_frames(&self, spectral_frames: &[f32]) -> (f32, Option<usize>) {
        if spectral_frames.len() % FP_BANDS != 0 {
            return (0.0, None);
        }
        let hay_frames = spectral_frames.len() / FP_BANDS;
        if hay_frames < self.template.frames {
            return (0.0, None);
        }
        let r_sm = smooth_frames(&self.template.data, self.template.frames);
        let h_sm = smooth_frames(spectral_frames, hay_frames);
        let mut r_mean = [0.0f32; FP_BANDS];
        for t in 0..self.template.frames {
            for b in 0..FP_BANDS {
                r_mean[b] += r_sm[t * FP_BANDS + b];
            }
        }
        for m in &mut r_mean {
            *m /= self.template.frames as f32;
        }
        let mut r_cent = vec![0.0f32; r_sm.len()];
        let mut r_norm_sq = 0.0f32;
        for t in 0..self.template.frames {
            for b in 0..FP_BANDS {
                let v = r_sm[t * FP_BANDS + b] - r_mean[b];
                r_cent[t * FP_BANDS + b] = v;
                r_norm_sq += v * v;
            }
        }
        let r_norm = r_norm_sq.sqrt();
        if r_norm < 1e-4 {
            return (0.0, None);
        }

        let mut best = 0.0f32;
        let mut best_frame: Option<usize> = None;
        for start in 0..=(hay_frames - self.template.frames) {
            let mut h_mean = [0.0f32; FP_BANDS];
            for t in 0..self.template.frames {
                let off = (start + t) * FP_BANDS;
                for b in 0..FP_BANDS {
                    h_mean[b] += h_sm[off + b];
                }
            }
            for m in &mut h_mean {
                *m /= self.template.frames as f32;
            }
            let mut dot = 0.0f32;
            let mut h_norm_sq = 0.0f32;
            for t in 0..self.template.frames {
                let r_off = t * FP_BANDS;
                let h_off = (start + t) * FP_BANDS;
                for b in 0..FP_BANDS {
                    let hv = h_sm[h_off + b] - h_mean[b];
                    dot += r_cent[r_off + b] * hv;
                    h_norm_sq += hv * hv;
                }
            }
            let denom = r_norm * h_norm_sq.sqrt();
            if denom > 1e-6 {
                let score = (dot / denom).clamp(0.0, 1.0);
                if score > best {
                    best = score;
                    best_frame = Some(start);
                }
            }
        }
        (best, best_frame)
    }

    /// Feeds pre-extracted row-major 16-band normalized spectral frames into the bounded ring and
    /// applies the exact same threshold and 0.6 s debounce rules as `push_pcm_16k`.
    pub fn push_spectral_frames(
        &mut self,
        spectral_frames: &[f32],
        monotonic_ms: i64,
    ) -> (bool, u32, Option<String>) {
        let usable_len = (spectral_frames.len() / FP_BANDS) * FP_BANDS;
        if usable_len == 0 {
            return (false, 0, None);
        }
        self.ring.extend_from_slice(&spectral_frames[..usable_len]);
        let max_len = (self.template.frames + 16) * FP_BANDS;
        if self.ring.len() > max_len {
            let excess = self.ring.len() - max_len;
            self.ring.drain(..excess);
        }
        let (best, _) = self.score_spectral_frames(&self.ring);
        let pct = (best * 100.0).round() as u32;
        if pct < self.threshold_pct {
            return (false, pct, None);
        }
        if monotonic_ms.saturating_sub(self.last_accepted_ms) < self.debounce_ms {
            return (true, pct, None);
        }
        self.last_accepted_ms = monotonic_ms;
        self.anchor_seq += 1;
        (
            true,
            pct,
            Some(format!("pack-aud-{}-{monotonic_ms}", self.anchor_seq)),
        )
    }

    /// Consumes ephemeral 16 kHz mono PCM from the verified Apex process loopback stream.
    pub fn push_pcm_16k(&mut self, pcm_16k: &[f32], monotonic_ms: i64) -> (bool, u32, Option<String>) {
        self.sample_buf.extend_from_slice(pcm_16k);
        let mut appended = Vec::new();
        while self.sample_buf.len() >= FP_FFT_SIZE {
            if let Some(frame) = compute_spectral_frame_16k(&self.sample_buf[..FP_FFT_SIZE]) {
                appended.extend_from_slice(&frame);
            }
            self.sample_buf.drain(..FP_HOP_SIZE);
        }
        if appended.is_empty() {
            return (false, 0, None);
        }
        self.push_spectral_frames(&appended, monotonic_ms)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum ProcessAudioEvent {
    Ready {
        sample_rate: u32,
        channels: u16,
        bits: u16,
    },
    Pcm {
        monotonic_ms: i64,
        samples: Vec<f32>,
    },
    Error(String),
}

/// Parses one stdout protocol line emitted by `pack_process_audio.cs`:
/// - `READY:<sample_rate>:<channels>:<bits>` (strictly 16000:1:16)
/// - `PCM:<monotonic_ms>:<base64_i16_le>`
/// - `ERR:<detail>`
pub fn parse_process_audio_line(line: &str) -> Result<ProcessAudioEvent, String> {
    let trimmed = line.trim();
    if let Some(rest) = trimmed.strip_prefix("READY:") {
        let mut parts = rest.split(':');
        let sample_rate = parts
            .next()
            .and_then(|v| v.parse::<u32>().ok())
            .ok_or_else(|| "invalid_ready_sample_rate".to_string())?;
        let channels = parts
            .next()
            .and_then(|v| v.parse::<u16>().ok())
            .ok_or_else(|| "invalid_ready_channels".to_string())?;
        let bits = parts
            .next()
            .and_then(|v| v.parse::<u16>().ok())
            .ok_or_else(|| "invalid_ready_bits".to_string())?;
        if sample_rate != FP_SAMPLE_RATE as u32 || channels != 1 || bits != 16 {
            return Err(format!(
                "unsupported_audio_format:{sample_rate}:{channels}:{bits}"
            ));
        }
        return Ok(ProcessAudioEvent::Ready {
            sample_rate,
            channels,
            bits,
        });
    }
    if let Some(rest) = trimmed.strip_prefix("ERR:") {
        return Ok(ProcessAudioEvent::Error(rest.trim().to_string()));
    }
    let (monotonic_ms, samples) = parse_pcm_stream_line(trimmed)?;
    Ok(ProcessAudioEvent::Pcm {
        monotonic_ms,
        samples,
    })
}

#[derive(Debug)]
pub struct AudioStreamSession {
    pub pcm_rx: mpsc::Receiver<(i64, Vec<f32>)>,
    pub stderr_lines: Arc<Mutex<Vec<String>>>,
    pub stream_error: Arc<Mutex<Option<String>>>,
}

/// Attaches stdout & stderr readers to a spawned per-process WASAPI loopback worker, concurrently
/// draining stderr to prevent pipe deadlocks, and blocks on the bounded `READY:16000:1:16`
/// handshake BEFORE reporting startup success. On timeout, cancellation, or error, guarantees
/// `kill + wait` and propagates any HRESULT/stderr diagnostic.
pub fn attach_audio_child_with_handshake(
    mut child: Child,
    ready_timeout: Duration,
    cancel: Arc<AtomicBool>,
) -> Result<(Child, AudioStreamSession), String> {
    let Some(stdout) = child.stdout.take() else {
        PackCaptureRuntime::stop_child(&mut Some(child));
        return Err("process_loopback_stdout_unavailable".to_string());
    };
    let Some(stderr) = child.stderr.take() else {
        PackCaptureRuntime::stop_child(&mut Some(child));
        return Err("process_loopback_stderr_unavailable".to_string());
    };

    let stderr_lines = Arc::new(Mutex::new(Vec::<String>::new()));
    let stderr_lines_clone = Arc::clone(&stderr_lines);
    let stderr_handle = std::thread::spawn(move || {
        let reader = std::io::BufReader::new(stderr);
        for line_res in reader.lines() {
            let Ok(line) = line_res else {
                break;
            };
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let mut guard = stderr_lines_clone.lock().unwrap_or_else(|e| e.into_inner());
            if guard.len() < MAX_AUDIO_STDERR_LINES {
                guard.push(trimmed.to_string());
            }
        }
    });

    let stream_error = Arc::new(Mutex::new(None::<String>));
    let stream_error_clone = Arc::clone(&stream_error);
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let (pcm_tx, pcm_rx) = mpsc::sync_channel::<(i64, Vec<f32>)>(64);
    let reader_cancel = Arc::clone(&cancel);

    let stdout_handle = std::thread::spawn(move || {
        let reader = std::io::BufReader::new(stdout);
        let mut ready_seen = false;
        for line_res in reader.lines() {
            if reader_cancel.load(Ordering::Acquire) {
                break;
            }
            let Ok(line) = line_res else {
                break;
            };
            match parse_process_audio_line(&line) {
                Ok(ProcessAudioEvent::Ready { .. }) => {
                    if !ready_seen {
                        ready_seen = true;
                        let _ = ready_tx.send(Ok(()));
                    }
                }
                Ok(ProcessAudioEvent::Pcm {
                    monotonic_ms,
                    samples,
                }) => {
                    if ready_seen {
                        let _ = pcm_tx.try_send((monotonic_ms, samples));
                    }
                }
                Ok(ProcessAudioEvent::Error(msg)) => {
                    *stream_error_clone.lock().unwrap_or_else(|e| e.into_inner()) =
                        Some(msg.clone());
                    if !ready_seen {
                        let _ = ready_tx.send(Err(msg));
                    }
                    break;
                }
                Err(err) if line.trim().starts_with("READY:") => {
                    *stream_error_clone.lock().unwrap_or_else(|e| e.into_inner()) =
                        Some(err.clone());
                    if !ready_seen {
                        let _ = ready_tx.send(Err(err));
                    }
                    break;
                }
                Err(_) => {}
            }
        }
        if !ready_seen {
            let _ = ready_tx.send(Err("process_loopback_eof_before_ready".to_string()));
        }
    });

    let deadline = Instant::now() + ready_timeout;
    loop {
        if cancel.load(Ordering::Acquire) {
            PackCaptureRuntime::stop_child(&mut Some(child));
            let _ = stdout_handle.join();
            let _ = stderr_handle.join();
            return Err("process_loopback_cancelled".to_string());
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            PackCaptureRuntime::stop_child(&mut Some(child));
            let _ = stdout_handle.join();
            let _ = stderr_handle.join();
            let detail = stderr_lines
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .last()
                .cloned();
            return Err(match detail {
                Some(d) => format!("process_loopback_ready_timeout:{d}"),
                None => "process_loopback_ready_timeout".to_string(),
            });
        }
        let wait_slice = remaining.min(Duration::from_millis(25));
        match ready_rx.recv_timeout(wait_slice) {
            Ok(Ok(())) => {
                return Ok((
                    child,
                    AudioStreamSession {
                        pcm_rx,
                        stderr_lines,
                        stream_error,
                    },
                ));
            }
            Ok(Err(err)) => {
                PackCaptureRuntime::stop_child(&mut Some(child));
                let _ = stdout_handle.join();
                let _ = stderr_handle.join();
                let stderr_detail = stderr_lines
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .last()
                    .cloned();
                let detail = stderr_detail.unwrap_or(err);
                return Err(format!("process_loopback_failed:{detail}"));
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                PackCaptureRuntime::stop_child(&mut Some(child));
                let _ = stdout_handle.join();
                let _ = stderr_handle.join();
                let detail = stderr_lines
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .last()
                    .cloned()
                    .unwrap_or_else(|| "process_loopback_exited_before_ready".to_string());
                return Err(format!("process_loopback_failed:{detail}"));
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
}

/// Decodes a `PCM:<monotonic_ms>:<base64_i16_le>` line emitted by `pack_process_audio.cs`.
pub fn parse_pcm_stream_line(line: &str) -> Result<(i64, Vec<f32>), String> {
    let mut parts = line.trim().splitn(3, ':');
    if parts.next() != Some("PCM") {
        return Err("not_a_pcm_line".to_string());
    }
    let ms = parts
        .next()
        .ok_or_else(|| "missing_monotonic_ms".to_string())?
        .parse::<i64>()
        .map_err(|_| "invalid_monotonic_ms".to_string())?;
    let b64 = parts.next().ok_or_else(|| "missing_pcm_payload".to_string())?;
    let bytes = crate::screenshot::decode(b64)?;
    if bytes.len() % 2 != 0 {
        return Err("odd_pcm_byte_length".to_string());
    }
    let mut samples = Vec::with_capacity(bytes.len() / 2);
    for chunk in bytes.chunks_exact(2) {
        let s = i16::from_le_bytes([chunk[0], chunk[1]]);
        samples.push((s as f32) / 32768.0);
    }
    Ok((ms, samples))
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizedRect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl NormalizedRect {
    fn contains(self, cx: f32, cy: f32) -> bool {
        cx >= self.x && cx <= self.x + self.w && cy >= self.y && cy <= self.y + self.h
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackSlotRoiLayout {
    pub frame_width: u32,
    pub frame_height: u32,
    pub hud_safe_box: NormalizedRect,
    pub header_roi: NormalizedRect,
    pub footer_action_roi: NormalizedRect,
    pub slot_rois: [NormalizedRect; 3],
}

pub fn compute_pack_slot_rois(frame_width: u32, frame_height: u32) -> PackSlotRoiLayout {
    let w = frame_width.max(320);
    let h = frame_height.max(240);
    let aspect = (w as f32) / (h as f32);
    let target_16x9 = 16.0 / 9.0;
    let (safe_x, safe_w) = if aspect > target_16x9 + 0.05 {
        let sw = target_16x9 / aspect;
        ((1.0 - sw) / 2.0, sw)
    } else {
        (0.0, 1.0)
    };
    let map_box = |rx: f32, ry: f32, rw: f32, rh: f32| NormalizedRect {
        x: safe_x + rx * safe_w,
        y: ry,
        w: rw * safe_w,
        h: rh,
    };
    PackSlotRoiLayout {
        frame_width: w,
        frame_height: h,
        hud_safe_box: NormalizedRect {
            x: safe_x,
            y: 0.0,
            w: safe_w,
            h: 1.0,
        },
        header_roi: map_box(0.18, 0.02, 0.64, 0.16),
        footer_action_roi: map_box(0.20, 0.84, 0.60, 0.14),
        slot_rois: [
            map_box(0.06, 0.22, 0.28, 0.60),
            map_box(0.36, 0.22, 0.28, 0.60),
            map_box(0.66, 0.22, 0.28, 0.60),
        ],
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizedOcrBox {
    pub text: String,
    pub confidence: f32,
    pub cx: f32,
    pub cy: f32,
    pub rect: NormalizedRect,
}

/// Parses standard offline RapidOCR JSON output into normalized OCR boxes without fabricating text.
pub fn parse_rapidocr_json(raw_json: &str, frame_width: u32, frame_height: u32) -> Vec<NormalizedOcrBox> {
    if raw_json.trim().is_empty() || frame_width == 0 || frame_height == 0 {
        return Vec::new();
    }
    let Ok(val) = serde_json::from_str::<serde_json::Value>(raw_json) else {
        return Vec::new();
    };
    let items = if let Some(arr) = val.as_array() {
        arr.as_slice()
    } else if let Some(arr) = val.get("results").and_then(|v| v.as_array()) {
        arr.as_slice()
    } else {
        return Vec::new();
    };
    let fw = frame_width as f32;
    let fh = frame_height as f32;
    let mut out = Vec::new();
    for item in items {
        let Some(text) = item.get("text").and_then(|v| v.as_str()).map(str::trim) else {
            continue;
        };
        if text.is_empty() {
            continue;
        }
        let conf = item
            .get("score")
            .or_else(|| item.get("confidence"))
            .and_then(|v| v.as_f64())
            .map(|c| {
                // Avoid rounding sub-threshold f64 scores up to exactly 0.75 in f32.
                let value = (c as f32).clamp(0.0, 1.0);
                if c < f64::from(DEFAULT_MIN_VISUAL_CONFIDENCE) && value >= DEFAULT_MIN_VISUAL_CONFIDENCE {
                    DEFAULT_MIN_VISUAL_CONFIDENCE - f32::EPSILON
                } else {
                    value
                }
            })
            .unwrap_or(0.0);
        let Some(pts) = item.get("box").and_then(|v| v.as_array()) else {
            continue;
        };
        let mut xs = Vec::new();
        let mut ys = Vec::new();
        for pt in pts {
            if let Some(pair) = pt.as_array() {
                if pair.len() >= 2 {
                    if let (Some(x), Some(y)) = (pair[0].as_f64(), pair[1].as_f64()) {
                        xs.push(x as f32);
                        ys.push(y as f32);
                    }
                }
            }
        }
        if xs.len() < 4 || ys.len() < 4 {
            continue;
        }
        let min_x = xs.iter().copied().fold(f32::INFINITY, f32::min).clamp(0.0, fw) / fw;
        let max_x = xs.iter().copied().fold(f32::NEG_INFINITY, f32::max).clamp(0.0, fw) / fw;
        let min_y = ys.iter().copied().fold(f32::INFINITY, f32::min).clamp(0.0, fh) / fh;
        let max_y = ys.iter().copied().fold(f32::NEG_INFINITY, f32::max).clamp(0.0, fh) / fh;
        out.push(NormalizedOcrBox {
            text: text.to_string(),
            confidence: conf,
            cx: (min_x + max_x) * 0.5,
            cy: (min_y + max_y) * 0.5,
            rect: NormalizedRect {
                x: min_x,
                y: min_y,
                w: (max_x - min_x).max(0.0),
                h: (max_y - min_y).max(0.0),
            },
        });
    }
    out
}

fn parse_slot_quantity(text: &str) -> u32 {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    for (idx, &(_, ch)) in chars.iter().enumerate() {
        if ch == 'x' || ch == 'X' || ch == '×' {
            let prev_is_alnum = idx > 0 && chars[idx - 1].1.is_ascii_alphanumeric();
            if prev_is_alnum {
                continue;
            }
            let mut j = idx + 1;
            while j < chars.len() && chars[j].1.is_whitespace() {
                j += 1;
            }
            let start = j;
            while j < chars.len() && chars[j].1.is_ascii_digit() && (j - start) < 3 {
                j += 1;
            }
            let end_boundary = j >= chars.len() || !chars[j].1.is_ascii_alphanumeric();
            if j > start && end_boundary {
                let num_str: String = chars[start..j].iter().map(|&(_, c)| c).collect();
                if let Ok(parsed) = num_str.parse::<u32>() {
                    if parsed > 0 {
                        return parsed;
                    }
                }
            }
        }
    }
    let upper = text.to_uppercase();
    for kw in ["传家宝碎片", "傳家寶碎片", "HEIRLOOM SHARDS"] {
        let haystack = if kw.is_ascii() { upper.as_str() } else { text };
        if let Some(pos) = haystack.find(kw) {
            let prefix = haystack[..pos].trim_end();
            let digits: String = prefix
                .chars()
                .rev()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .chars()
                .rev()
                .collect();
            if !digits.is_empty() && digits.len() <= 3 {
                let before_digits_len = prefix.len().saturating_sub(digits.len());
                let prev_is_alnum = prefix[..before_digits_len]
                    .chars()
                    .next_back()
                    .map(|c| c.is_ascii_alphanumeric())
                    .unwrap_or(false);
                if !prev_is_alnum {
                    if let Ok(parsed) = digits.parse::<u32>() {
                        if parsed > 0 {
                            return parsed;
                        }
                    }
                }
            }
        }
    }
    1
}

pub fn map_ocr_boxes_to_frame(
    frame_index: u32,
    monotonic_ms: i64,
    utc_iso: String,
    target: &VerifiedApexTarget,
    foreground_hwnd: u64,
    frame_width: u32,
    frame_height: u32,
    byte_size: usize,
    visual_signature: String,
    ocr_boxes: &[NormalizedOcrBox],
    source_hint: PackSource,
) -> FrameObservation {
    let layout = compute_pack_slot_rois(frame_width, frame_height);
    let mut header_lines = Vec::new();
    let mut title_score = 1.0f32;
    let mut buckets: [Vec<&NormalizedOcrBox>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    for b in ocr_boxes {
        if b.text.trim().is_empty() {
            continue;
        }
        if layout.footer_action_roi.contains(b.cx, b.cy) {
            continue;
        }
        if layout.header_roi.contains(b.cx, b.cy) {
            title_score = title_score.min(ocr_score(b.confidence));
            header_lines.push(b.text.clone());
            continue;
        }
        for idx in 0..3 {
            if layout.slot_rois[idx].contains(b.cx, b.cy) {
                buckets[idx].push(b);
                break;
            }
        }
    }
    let header_upper = header_lines.join(" ").to_uppercase();
    let compact = header_upper.split_whitespace().collect::<String>();
    let is_non_pack = header_upper.contains("STORE")
        || header_upper.contains("SHOP")
        || header_upper.contains("WALLET")
        || header_upper.contains("PREVIEW")
        || header_upper.contains("商店")
        || header_upper.contains("钱包")
        || header_upper.contains("预览")
        || header_upper.contains("MATCH SUMMARY")
        || header_upper.contains("小队排名")
        || header_upper.contains("SQUAD PLACED");
    let pack_kind = if compact.contains("COLLECTIONEVENT") || compact.contains("收藏活动") || compact.contains("收藏活動") {
        PackKind::CollectionEvent
    } else if compact.contains("THEMATICEVENT") || compact.contains("主题活动") || compact.contains("主題活動") {
        PackKind::ThematicEvent
    } else if compact.contains("MILESTONEEVENT") || compact.contains("里程碑活动") || compact.contains("里程碑活動") {
        PackKind::MilestoneEvent
    } else if compact.contains("RETROPACK") || compact.contains("RECOLOREVENT") || compact.contains("复刻收藏") || compact.contains("復刻收藏") {
        PackKind::RetroCollection
    } else if matches!(compact.as_str(), "APEXPACK" | "普通组合包" | "组合包" | "組合包" | "パック" | "팩") {
        PackKind::StandardApex
    } else {
        PackKind::Unknown
    };

    let mut slots = Vec::new();
    let mut confidence = if header_lines.is_empty() { 0.0 } else { title_score };
    for (idx, bucket) in buckets.iter_mut().enumerate() {
        if bucket.is_empty() {
            continue;
        }
        bucket.sort_by(|a, b| a.cy.total_cmp(&b.cy));
        let joined = bucket.iter().map(|b| b.text.as_str()).collect::<Vec<_>>().join(" ");
        let upper = joined.to_uppercase();
        let (kind, rarity) = if upper.split_whitespace().collect::<String>().contains("HEIRLOOMSHARDS")
            || joined.contains("スーパーレジェンドシャード")
            || joined.replace(' ', "").contains("가보파편")
            || upper.contains("ОСКОЛКИ РЕЛИКВИИ")
            || joined.contains("传家宝碎片")
            || joined.contains("傳家寶碎片")
        {
            (SlotItemKind::HeirloomShards, PackRarity::Heirloom)
        } else if upper.contains("PRESTIGE SKIN") || upper.contains("MYTHIC") || joined.contains("威望") {
            (SlotItemKind::MythicItem, PackRarity::Heirloom)
        } else if upper.contains("CRAFTING METALS") || joined.contains("制造金属") {
            (SlotItemKind::CraftingMetals, PackRarity::Common)
        } else if upper.contains("LEGENDARY") || joined.contains("传说") {
            (SlotItemKind::Cosmetic, PackRarity::Legendary)
        } else if upper.contains("EPIC") || joined.contains("史诗") {
            (SlotItemKind::Cosmetic, PackRarity::Epic)
        } else if upper.contains("RARE") || joined.contains("稀有") {
            (SlotItemKind::Cosmetic, PackRarity::Rare)
        } else if upper.contains("COMMON") || joined.contains("普通") {
            (SlotItemKind::Cosmetic, PackRarity::Common)
        } else {
            (SlotItemKind::Cosmetic, PackRarity::Unknown)
        };
        let slot_conf = bucket.iter().map(|b| ocr_score(b.confidence)).fold(1.0f32, f32::min);
        let quantity = parse_slot_quantity(&joined);
        confidence = confidence.min(slot_conf);
        slots.push(PackSlot {
            slot_index: idx as u8,
            item_name: Some(bucket[0].text.clone()),
            quantity,
            rarity,
            kind,
            confidence: slot_conf,
        });
    }
    if slots.is_empty() {
        confidence = 0.0;
    }
    let screen_kind = if !slots.is_empty() && (!is_non_pack || pack_kind != PackKind::Unknown) {
        FrameScreenKind::PackResult
    } else if is_non_pack {
        if header_upper.contains("WALLET") || header_upper.contains("钱包") {
            FrameScreenKind::Wallet
        } else {
            FrameScreenKind::Store
        }
    } else if title_score >= DEFAULT_MIN_VISUAL_CONFIDENCE && matches!(
        compact.as_str(), "OPENINGAPEXPACK" | "正在打开组合包" | "正在开启组合包" | "正在打開組合包"
    ) {
        FrameScreenKind::PackAnimation
    } else {
        FrameScreenKind::Unknown
    };

    FrameObservation {
        frame_index,
        monotonic_ms,
        utc_iso,
        pid: target.pid,
        hwnd: target.hwnd,
        foreground_hwnd,
        minimized: false,
        occluded: false,
        black_frame: false,
        byte_size,
        visual_signature,
        screen_kind,
        pack_kind,
        source: source_hint,
        slots,
        confidence,
        manual_recapture: false,
    }
}

/// Runs an explicitly configured offline RapidOCR CLI subprocess against a local PNG frame,
/// using unified bounded timeout, cooperative cancellation, concurrent stdout/stderr draining,
/// and guaranteed `kill + wait`. Fail-closed if binary/ONNX models are missing.
pub fn run_offline_rapidocr_subprocess_with_cancel(
    binary_path: Option<&Path>,
    model_dir: Option<&Path>,
    png_path: &Path,
    frame_width: u32,
    frame_height: u32,
    timeout_ms: u64,
    cancel: Option<&AtomicBool>,
) -> Result<Vec<NormalizedOcrBox>, String> {
    let cap = probe_offline_rapidocr(binary_path, model_dir);
    if !cap.available {
        return Err(cap.reason.unwrap_or_else(|| "rapidocr_unavailable".to_string()));
    }
    let bin = binary_path.unwrap();
    let models = model_dir.unwrap();
    let mut cmd = std::process::Command::new(bin);
    cmd.args([
        "--det",
        &models.join("det.onnx").to_string_lossy(),
        "--cls",
        &models.join("cls.onnx").to_string_lossy(),
        "--rec",
        &models.join("rec.onnx").to_string_lossy(),
        "--image",
        &png_path.to_string_lossy(),
        "--json",
    ]);
    let output = run_command_bounded(
        &mut cmd,
        Duration::from_millis(timeout_ms.max(200)),
        cancel,
        4 * 1024 * 1024,
        MAX_SUBPROCESS_STDERR_BYTES,
    )
    .map_err(|err| match err.as_str() {
        "subprocess_timeout" => "rapidocr_timeout".to_string(),
        "subprocess_cancelled" => "rapidocr_cancelled".to_string(),
        other if other.starts_with("subprocess_spawn_failed:") => {
            other.replacen("subprocess_spawn_failed:", "rapidocr_spawn_failed:", 1)
        }
        other if other.starts_with("subprocess_wait_failed:") => {
            other.replacen("subprocess_wait_failed:", "rapidocr_wait_failed:", 1)
        }
        other => other.to_string(),
    })?;
    if !output.status.success() {
        return Err(format!(
            "rapidocr_exit_error:{}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let text = String::from_utf8_lossy(&output.stdout);
    Ok(parse_rapidocr_json(&text, frame_width, frame_height))
}

/// Runs an explicitly configured offline RapidOCR CLI subprocess against a local PNG frame.
/// Fail-closed if binary/ONNX models are missing; never downloads models or fabricates results.
pub fn run_offline_rapidocr_subprocess(
    binary_path: Option<&Path>,
    model_dir: Option<&Path>,
    png_path: &Path,
    frame_width: u32,
    frame_height: u32,
    timeout_ms: u64,
) -> Result<Vec<NormalizedOcrBox>, String> {
    run_offline_rapidocr_subprocess_with_cancel(
        binary_path,
        model_dir,
        png_path,
        frame_width,
        frame_height,
        timeout_ms,
        None,
    )
}

#[derive(Debug, Clone)]
pub struct OfflineOcrPaths {
    pub binary_path: Option<PathBuf>,
    pub model_dir: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackCaptureCapabilityReport {
    pub is_windows: bool,
    pub windows_build: Option<u32>,
    pub has_pack_audio_template: bool,
    pub rapidocr_available: bool,
    pub rapidocr_reason: Option<String>,
    pub loopback_available: bool,
    pub loopback_reason: Option<String>,
    pub apex_running: bool,
    pub apex_pid: Option<u32>,
    pub apex_hwnd: Option<u64>,
    pub missing_requirements: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackCaptureRuntimeStatus {
    pub running: bool,
    pub phase: CapturePhase,
    pub account_id: Option<String>,
    pub session_id: Option<String>,
    pub target_pid: Option<u32>,
    pub target_hwnd: Option<u64>,
    pub pending_segments: usize,
    pub dropped_segments: u32,
    pub paused_reason: Option<String>,
    pub last_error: Option<String>,
    pub last_committed_opening_id: Option<String>,
    pub last_projection_version: Option<i64>,
    pub capability: PackCaptureCapabilityReport,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackLedgerUpdateEvent {
    pub account_id: String,
    pub projection_version: i64,
    pub committed_opening_ids: Vec<String>,
    pub pending_review_count: i64,
    pub pity_count: i64,
    pub phase: CapturePhase,
    pub error: Option<String>,
}

// SHA-256 of the original UTF-8 JSON bytes, shared policy with packCapturePipeline.ts.
// No release has been calibrated. Labels and caller-supplied hashes are not approvals.
const APPROVED_PACK_TEMPLATE_SHA256: &[&str] = &[];

#[derive(Debug, Clone)]
pub struct ApprovedPackTemplate(PackAudioTemplate);

fn load_approved_template(raw: &[u8]) -> Option<ApprovedPackTemplate> {
    let digest = format!("{:x}", Sha256::digest(raw));
    if !APPROVED_PACK_TEMPLATE_SHA256.contains(&digest.as_str()) {
        return None;
    }
    let parsed: PackAudioTemplate = serde_json::from_slice(raw).ok()?;
    parsed.is_valid().then_some(ApprovedPackTemplate(parsed))
}

#[derive(Debug, Clone)]
pub struct LocalCaptureResources {
    pub template: Option<ApprovedPackTemplate>,
    pub ocr_paths: OfflineOcrPaths,
}

/// Parses standard PNG IHDR `(width, height)` without decoding full pixels or adding dependencies.
pub fn parse_png_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 24 || &bytes[0..8] != b"\x89PNG\r\n\x1a\n" || &bytes[12..16] != b"IHDR" {
        return None;
    }
    let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    if w == 0 || h == 0 {
        None
    } else {
        Some((w, h))
    }
}

/// Computes a deterministic visual signature for same-screen plateau deduplication using ONLY
/// normalized OCR text inside the 3 reward slot ROIs (ignoring unrelated overlays, headers, and
/// sub-pixel box coordinates so jitter or HUD text changes cannot split one box into two).
/// Falls back to PNG SHA-256 prefix only when no reward slot text is detected.
pub fn compute_frame_visual_signature_for_size(
    png_bytes: &[u8],
    ocr_boxes: &[NormalizedOcrBox],
    frame_width: u32,
    frame_height: u32,
) -> String {
    let layout = compute_pack_slot_rois(frame_width, frame_height);
    let mut slot_tokens: [Vec<String>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    for b in ocr_boxes {
        for idx in 0..3 {
            if layout.slot_rois[idx].contains(b.cx, b.cy) {
                let norm: String = b
                    .text
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .to_uppercase();
                if !norm.is_empty() {
                    slot_tokens[idx].push(norm);
                }
                break;
            }
        }
    }

    let mut hasher = Sha256::new();
    let has_slot_text = slot_tokens.iter().any(|v| !v.is_empty());
    if has_slot_text {
        hasher.update(b"slots:");
        for (idx, tokens) in slot_tokens.iter_mut().enumerate() {
            tokens.sort();
            hasher.update(format!("s{idx}:").as_bytes());
            for tok in tokens.iter() {
                hasher.update(tok.as_bytes());
                hasher.update(b"|");
            }
            hasher.update(b";");
        }
    } else {
        hasher.update(b"png:");
        hasher.update(png_bytes);
    }
    let hex = format!("{:x}", hasher.finalize());
    format!("sig-{}", &hex[..16])
}

/// Computes a deterministic visual signature using the default 16:9 reward slot ROI layout.
pub fn compute_frame_visual_signature(png_bytes: &[u8], ocr_boxes: &[NormalizedOcrBox]) -> String {
    compute_frame_visual_signature_for_size(png_bytes, ocr_boxes, 1920, 1080)
}

#[cfg(windows)]
pub fn probe_windows_build() -> Option<u32> {
    use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY};
    use winreg::RegKey;
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let cur = hklm
        .open_subkey_with_flags(
            "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion",
            KEY_READ | KEY_WOW64_64KEY,
        )
        .ok()?;
    let raw: String = cur.get_value("CurrentBuildNumber").ok()?;
    raw.trim().parse::<u32>().ok()
}

#[cfg(not(windows))]
pub fn probe_windows_build() -> Option<u32> {
    None
}

/// Read-only probe for locally staged pack-opening audio template and offline RapidOCR assets.
/// Never downloads models/binaries and never fabricates missing resources.
pub fn probe_local_resources(
    app_data_dir: &Path,
    resource_dir: Option<&Path>,
) -> LocalCaptureResources {
    let mut template_candidates = vec![
        app_data_dir.join("pack_capture").join("pack_audio_template.json"),
        app_data_dir.join("pack_audio_template.json"),
    ];
    if let Some(res) = resource_dir {
        template_candidates.push(res.join("pack_capture").join("pack_audio_template.json"));
    }
    let template = template_candidates.into_iter().find_map(|p| {
        load_approved_template(&std::fs::read(&p).ok()?)
    });

    let bin_name = if cfg!(windows) {
        "rapidocr.exe"
    } else {
        "rapidocr"
    };
    let mut ocr_roots = vec![app_data_dir.join("rapidocr")];
    if let Some(res) = resource_dir {
        ocr_roots.push(res.join("rapidocr"));
    }
    let mut binary_path = None;
    let mut model_dir = None;
    for root in ocr_roots {
        let candidate_bin = root.join(bin_name);
        let candidate_models = root.join("models");
        if binary_path.is_none() && candidate_bin.is_file() {
            binary_path = Some(candidate_bin);
        }
        if model_dir.is_none() && candidate_models.is_dir() {
            model_dir = Some(candidate_models);
        }
    }

    LocalCaptureResources {
        template,
        ocr_paths: OfflineOcrPaths {
            binary_path,
            model_dir,
        },
    }
}

#[cfg(not(windows))]
pub fn probe_verified_apex_target(_account_id: &str) -> Option<VerifiedApexTarget> {
    None
}

#[cfg(windows)]
pub fn probe_verified_apex_target(account_id: &str) -> Option<VerifiedApexTarget> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    let validated_account = pack_ledger::validate_account_id(account_id).ok()?;
    let proc_status = crate::hardware::detect_apex_process();
    if !proc_status.running {
        return None;
    }
    let mut cmd = Command::new("powershell.exe");
    cmd.creation_flags(0x0800_0000).args([
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$p = Get-Process -Name 'r5apex_dx12','r5apex' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if ($p) { \"{0}|{1}|{2}\" -f $p.ProcessName,$p.Id,[int64]$p.MainWindowHandle }",
    ]);
    let output = run_command_bounded(
        &mut cmd,
        Duration::from_millis(PROBE_TARGET_TIMEOUT_MS),
        None,
        64 * 1024,
        16 * 1024,
    )
    .ok()?;
    if !output.status.success() {
        return None;
    }
    let line = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let mut parts = line.split('|');
    let raw_name = parts.next()?.trim();
    let exe_name = if raw_name.to_ascii_lowercase().ends_with(".exe") {
        raw_name.to_string()
    } else {
        format!("{raw_name}.exe")
    };
    if !is_verified_apex_process_name(&exe_name) {
        return None;
    }
    let pid = parts.next()?.trim().parse::<u32>().ok()?;
    let hwnd = parts.next()?.trim().parse::<u64>().ok()?;
    if pid == 0 || hwnd == 0 {
        return None;
    }
    Some(VerifiedApexTarget {
        process_name: exe_name,
        pid,
        hwnd,
        account_id: validated_account,
        windows_build: probe_windows_build(),
    })
}

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

struct RuntimeInner {
    machine: BoundedPackCaptureMachine,
    reconciler: PackBatchReconciler,
    matcher: Option<PackSpectralMatcher>,
    audio_child: Option<Child>,
    ocr_paths: OfflineOcrPaths,
    active_account_id: Option<String>,
    active_session_id: Option<String>,
    active_target: Option<VerifiedApexTarget>,
    last_error: Option<String>,
    last_committed_opening_id: Option<String>,
    last_projection_version: Option<i64>,
    running: bool,
    started_instant: Option<Instant>,
}

/// Cancellation-safe Stage B2/C native runtime coordinator.
/// Guarantees child process termination (`STOP` + `kill` + `wait`), worker thread join,
/// and buffer release on cancel, focus loss, account switch, game exit, error, or `Drop`.
pub struct PackCaptureRuntime {
    cancel_flag: Arc<AtomicBool>,
    inner: Arc<Mutex<RuntimeInner>>,
    worker_thread: Mutex<Option<JoinHandle<()>>>,
}

impl Default for PackCaptureRuntime {
    fn default() -> Self {
        Self::new()
    }
}

impl PackCaptureRuntime {
    pub fn new() -> Self {
        Self {
            cancel_flag: Arc::new(AtomicBool::new(false)),
            inner: Arc::new(Mutex::new(RuntimeInner {
                machine: BoundedPackCaptureMachine::new(),
                reconciler: PackBatchReconciler::new(),
                matcher: None,
                audio_child: None,
                ocr_paths: OfflineOcrPaths {
                    binary_path: None,
                    model_dir: None,
                },
                active_account_id: None,
                active_session_id: None,
                active_target: None,
                last_error: None,
                last_committed_opening_id: None,
                last_projection_version: None,
                running: false,
                started_instant: None,
            })),
            worker_thread: Mutex::new(None),
        }
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancel_flag.load(Ordering::Acquire)
    }

    fn stop_child(slot: &mut Option<Child>) {
        if let Some(mut child) = slot.take() {
            if let Some(mut stdin) = child.stdin.take() {
                use std::io::Write;
                let _ = writeln!(stdin, "STOP");
                let _ = stdin.flush();
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn join_worker(&self) {
        let handle = {
            let mut slot = self.worker_thread.lock().unwrap_or_else(|e| e.into_inner());
            slot.take()
        };
        if let Some(h) = handle {
            if h.thread().id() != std::thread::current().id() {
                let _ = h.join();
            }
        }
    }

    /// Read-only capability probe reporting exact missing prerequisites without starting anything.
    pub fn probe_capability(
        app_data_dir: Option<&Path>,
        resource_dir: Option<&Path>,
        account_id: Option<&str>,
    ) -> PackCaptureCapabilityReport {
        let is_windows = cfg!(windows);
        let windows_build = probe_windows_build();
        let resources = app_data_dir
            .map(|dir| probe_local_resources(dir, resource_dir))
            .unwrap_or(LocalCaptureResources {
                template: None,
                ocr_paths: OfflineOcrPaths {
                    binary_path: None,
                    model_dir: None,
                },
            });
        let has_pack_audio_template = resources.template.is_some();
        let rapidocr = probe_offline_rapidocr(
            resources.ocr_paths.binary_path.as_deref(),
            resources.ocr_paths.model_dir.as_deref(),
        );
        let target = account_id.and_then(probe_verified_apex_target);
        let apex_status = crate::hardware::detect_apex_process();
        let loopback = check_process_loopback_capability(
            is_windows,
            windows_build,
            has_pack_audio_template,
            target.as_ref(),
        );

        let mut missing = Vec::new();
        if !is_windows {
            missing.push("需要 Windows 10/11 (build >= 20348) 桌面环境".to_string());
        } else if windows_build.unwrap_or(0) < MIN_WINDOWS_PROCESS_LOOPBACK_BUILD {
            missing.push("Windows 系统版本低于 20348，不支持进程级回环音频".to_string());
        }
        if !has_pack_audio_template {
            missing.push("开箱声纹待校准，未找到摘要已获批准的模板 (pack_audio_template.json)".to_string());
        }
        if !rapidocr.available {
            missing.push(format!(
                "缺少本地离线 RapidOCR 模型/可执行文件 ({})",
                rapidocr.reason.as_deref().unwrap_or("unconfigured")
            ));
        }
        if account_id
            .map(|a| pack_ledger::validate_account_id(a).is_err())
            .unwrap_or(true)
        {
            missing.push("请先确认已绑定的 Apex 账号（禁止 default 账号落账）".to_string());
        } else if target.is_none() {
            missing.push("未检测到前台/已运行的 Apex 游戏进程窗口 (r5apex.exe)".to_string());
        }

        let loopback_reason = if !loopback.available {
            loopback.reason
        } else {
            rapidocr.reason.clone()
        };
        PackCaptureCapabilityReport {
            is_windows,
            windows_build,
            has_pack_audio_template,
            rapidocr_available: rapidocr.available,
            rapidocr_reason: rapidocr.reason,
            loopback_available: loopback.available && rapidocr.available,
            loopback_reason,
            apex_running: apex_status.running || target.is_some(),
            apex_pid: target.as_ref().map(|t| t.pid),
            apex_hwnd: target.as_ref().map(|t| t.hwnd),
            missing_requirements: missing,
        }
    }

    pub fn status(
        &self,
        app_data_dir: Option<&Path>,
        resource_dir: Option<&Path>,
        account_id: Option<&str>,
    ) -> PackCaptureRuntimeStatus {
        let capability = Self::probe_capability(app_data_dir, resource_dir, account_id);
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let phase = if guard.running {
            guard.machine.phase()
        } else if !capability.loopback_available {
            CapturePhase::Unavailable
        } else {
            guard.machine.phase()
        };
        PackCaptureRuntimeStatus {
            running: guard.running,
            phase,
            account_id: guard.active_account_id.clone(),
            session_id: guard.active_session_id.clone(),
            target_pid: guard.active_target.as_ref().map(|t| t.pid),
            target_hwnd: guard.active_target.as_ref().map(|t| t.hwnd),
            pending_segments: guard.machine.pending_segments_len(),
            dropped_segments: guard.machine.dropped_segments(),
            paused_reason: guard.machine.paused_reason().map(str::to_string),
            last_error: guard.last_error.clone(),
            last_committed_opening_id: guard.last_committed_opening_id.clone(),
            last_projection_version: guard.last_projection_version,
            capability,
        }
    }

    /// Validates opt-in, OS build, Apex PID/HWND, confirmed account, real pack audio template,
    /// and offline OCR availability before arming. Fail-closed on any missing requirement.
    pub fn arm_offline_checked(
        &self,
        user_enabled: bool,
        is_windows: bool,
        target: Option<VerifiedApexTarget>,
        template: Option<ApprovedPackTemplate>,
        ocr_paths: OfflineOcrPaths,
        session_id: &str,
    ) -> CapabilityStatus {
        self.cancel_and_release(0);
        let ocr_cap = probe_offline_rapidocr(
            ocr_paths.binary_path.as_deref(),
            ocr_paths.model_dir.as_deref(),
        );
        if !ocr_cap.available {
            return ocr_cap;
        }
        let has_valid_template = template.is_some();
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let cap = guard
            .machine
            .arm(user_enabled, is_windows, has_valid_template, target.clone(), session_id);
        if !cap.available {
            return cap;
        }
        let matcher = match PackSpectralMatcher::new(template.unwrap().0, 68) {
            Ok(m) => m,
            Err(reason) => {
                let _ = guard.machine.stop(0);
                return CapabilityStatus {
                    available: false,
                    reason: Some(reason),
                };
            }
        };
        guard.matcher = Some(matcher);
        guard.ocr_paths = ocr_paths;
        let acct = target.as_ref().map(|t| t.account_id.clone());
        guard.reconciler = match acct.as_deref() {
            Some(a) => PackBatchReconciler::for_session(a, session_id),
            None => PackBatchReconciler::new(),
        };
        guard.active_account_id = acct;
        guard.active_session_id = Some(session_id.to_string());
        guard.active_target = target;
        guard.last_error = None;
        guard.last_committed_opening_id = None;
        guard.last_projection_version = None;
        self.cancel_flag.store(false, Ordering::Release);
        cap
    }

    /// Explicitly starts the bounded native background orchestration loop after user opt-in.
    /// Strictly fail-closed when non-Windows, missing real template, missing offline RapidOCR,
    /// unconfirmed account, or unverified Apex PID/HWND.
    pub fn start_bounded_session(
        &self,
        app_data_dir: PathBuf,
        resource_dir: Option<PathBuf>,
        account_id: String,
        session_id: Option<String>,
        on_commit: Option<Arc<dyn Fn(PackLedgerUpdateEvent) + Send + Sync>>,
    ) -> Result<PackCaptureRuntimeStatus, String> {
        let validated_account = pack_ledger::validate_account_id(&account_id)
            .map_err(|e| e.to_string())?;
        self.cancel_and_release(0);

        let resources = probe_local_resources(&app_data_dir, resource_dir.as_deref());
        let target = probe_verified_apex_target(&validated_account);
        let sess = session_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("pack-{}", Utc::now().timestamp_millis()));

        let cap = self.arm_offline_checked(
            true,
            cfg!(windows),
            target.clone(),
            resources.template,
            resources.ocr_paths.clone(),
            &sess,
        );
        if !cap.available {
            let reason = cap.reason.unwrap_or_else(|| "pack_capture_unavailable".to_string());
            {
                let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                guard.last_error = Some(reason.clone());
                guard.running = false;
            }
            return Err(reason);
        }

        let verified_target = target.ok_or_else(|| "apex_target_missing".to_string())?;
        let audio_child = match self.spawn_process_loopback_child(&verified_target) {
            Ok(child) => child,
            Err(err) => {
                self.cancel_and_release(0);
                let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                guard.last_error = Some(err.clone());
                return Err(err);
            }
        };

        // Block on bounded READY:16000:1:16 handshake and concurrently drain stderr BEFORE
        // marking `running = true` so activation/init failures never falsely report success.
        let (audio_child, audio_stream) = match attach_audio_child_with_handshake(
            audio_child,
            Duration::from_millis(PROCESS_AUDIO_READY_TIMEOUT_MS),
            Arc::clone(&self.cancel_flag),
        ) {
            Ok(pair) => pair,
            Err(err) => {
                self.cancel_and_release(0);
                let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                guard.last_error = Some(err.clone());
                return Err(err);
            }
        };

        let started_instant = Instant::now();
        {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.audio_child = Some(audio_child);
            guard.running = true;
            guard.started_instant = Some(started_instant);
        }

        let AudioStreamSession {
            pcm_rx,
            stderr_lines,
            stream_error,
        } = audio_stream;

        let loop_cancel = Arc::clone(&self.cancel_flag);
        let loop_inner = Arc::clone(&self.inner);
        let ocr_paths = resources.ocr_paths;
        let worker_app_data_dir = app_data_dir.clone();
        let tmp_dir = worker_app_data_dir.join("pack_capture_tmp");

        let handle = std::thread::spawn(move || {
            let _ = std::fs::create_dir_all(&tmp_dir);
            let mut frame_seq: u32 = 0;
            let mut next_commit_retry_at: Option<Instant> = None;

            while !loop_cancel.load(Ordering::Acquire) {
                let tick_start = Instant::now();
                let now_ms = started_instant.elapsed().as_millis() as i64;

                // 1) Drain bounded PCM chunks from per-process WASAPI loopback worker.
                let mut pcm_disconnected = false;
                for _ in 0..32 {
                    match pcm_rx.try_recv() {
                        Ok((child_ms, samples)) => {
                            // The child starts its stopwatch at READY. Preserve event time when
                            // slow OCR queues multiple chunks for the same drain iteration.
                            let peak_ms = child_ms.clamp(0, now_ms);
                            let mut guard = loop_inner.lock().unwrap_or_else(|e| e.into_inner());
                            let anchor_opt = guard
                                .matcher
                                .as_mut()
                                .and_then(|m| m.push_pcm_16k(&samples, peak_ms).2);
                            if let Some(anchor_id) = anchor_opt {
                                let _ = guard.machine.on_audio_candidate(&anchor_id, peak_ms);
                            }
                        }
                        Err(mpsc::TryRecvError::Empty) => break,
                        Err(mpsc::TryRecvError::Disconnected) => {
                            pcm_disconnected = true;
                            break;
                        }
                    }
                }

                // 2) Verify Apex PID is still alive and WASAPI audio stream has not failed;
                // stop cleanly, propagate HRESULT/stderr detail, and reap the audio worker.
                let apex_alive = crate::hardware::process_name_by_pid(verified_target.pid)
                    .is_some_and(|n| is_verified_apex_process_name(&n));
                if !apex_alive || pcm_disconnected {
                    let audio_err_detail = {
                        let stream_err = stream_error
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .clone();
                        let stderr_last = stderr_lines
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .last()
                            .cloned();
                        stream_err.or(stderr_last)
                    };
                    let mut guard = loop_inner.lock().unwrap_or_else(|e| e.into_inner());
                    Self::stop_child(&mut guard.audio_child);
                    if !apex_alive {
                        let _ = guard.machine.on_game_closed(now_ms);
                        guard.last_error = Some("apex_process_exited".to_string());
                    } else {
                        let _ = guard.machine.stop(now_ms);
                        let err_msg = match audio_err_detail {
                            Some(detail) => format!("process_loopback_error:{detail}"),
                            None => "process_loopback_stream_ended".to_string(),
                        };
                        guard.last_error = Some(err_msg);
                    }
                    guard.reconciler.reset();
                    guard.matcher = None;
                    guard.running = false;
                    guard.started_instant = None;
                    break;
                }

                // 3) Enforce window deadline BEFORE capturing, then capture single HWND frame ONLY while inside an active bounded window.
                let is_capturing = {
                    let mut guard = loop_inner.lock().unwrap_or_else(|e| e.into_inner());
                    let _ = guard.machine.tick(now_ms);
                    guard.machine.phase() == CapturePhase::Capturing
                };
                if is_capturing {
                    frame_seq = frame_seq.wrapping_add(1);
                    match capture_apex_hwnd_png_with_cancel(
                        &verified_target,
                        Some(&loop_cancel),
                        WINDOW_CAPTURE_TIMEOUT_MS,
                    ) {
                        Ok(png_bytes) => {
                            let (fw, fh) = parse_png_dimensions(&png_bytes).unwrap_or((1920, 1080));
                            let tmp_png = tmp_dir.join(format!("frame_{}.png", frame_seq));
                            let _tmp_guard = TempFileGuard(tmp_png.clone());
                            if std::fs::write(&tmp_png, &png_bytes).is_ok() {
                                match run_offline_rapidocr_subprocess_with_cancel(
                                    ocr_paths.binary_path.as_deref(),
                                    ocr_paths.model_dir.as_deref(),
                                    &tmp_png,
                                    fw,
                                    fh,
                                    RAPIDOCR_TIMEOUT_MS,
                                    Some(&loop_cancel),
                                ) {
                                    Ok(boxes) => {
                                        let sig = compute_frame_visual_signature_for_size(
                                            &png_bytes, &boxes, fw, fh,
                                        );
                                        let obs = map_ocr_boxes_to_frame(
                                            frame_seq,
                                            now_ms,
                                            Utc::now().to_rfc3339(),
                                            &verified_target,
                                            verified_target.hwnd,
                                            fw,
                                            fh,
                                            png_bytes.len(),
                                            sig,
                                            &boxes,
                                            PackSource::Unknown,
                                        );
                                        let mut guard =
                                            loop_inner.lock().unwrap_or_else(|e| e.into_inner());
                                        let _ = guard.machine.on_frame(obs);
                                    }
                                    Err(err) if err == "rapidocr_cancelled" => {
                                        break;
                                    }
                                    Err(err) => {
                                        let mut guard =
                                            loop_inner.lock().unwrap_or_else(|e| e.into_inner());
                                        guard.last_error = Some(err);
                                    }
                                }
                            }
                        }
                        Err(err) if err == "subprocess_cancelled" => {
                            break;
                        }
                        Err(err) => {
                            // Focus loss / minimized / black frame / PID mismatch / timeout -> feed untrusted frame
                            // so state machine seals incomplete window immediately without counting.
                            let untrusted = FrameObservation {
                                frame_index: frame_seq,
                                monotonic_ms: now_ms,
                                utc_iso: Utc::now().to_rfc3339(),
                                pid: verified_target.pid,
                                hwnd: verified_target.hwnd,
                                foreground_hwnd: 0,
                                minimized: err.contains("MINIMIZED"),
                                occluded: false,
                                black_frame: err.contains("BLACK_FRAME"),
                                byte_size: 0,
                                visual_signature: String::new(),
                                screen_kind: FrameScreenKind::Unknown,
                                pack_kind: PackKind::Unknown,
                                source: PackSource::Unknown,
                                slots: Vec::new(),
                                confidence: 0.0,
                                manual_recapture: false,
                            };
                            let mut guard = loop_inner.lock().unwrap_or_else(|e| e.into_inner());
                            if err == "subprocess_timeout" || err.contains("WINDOW_HUNG") {
                                guard.last_error = Some(err);
                            }
                            let _ = guard.machine.on_frame(untrusted);
                        }
                    }
                }

                // 4) Enforce 6s / 12s window deadline and drain sealed segments into Stage A SQLite.
                // Peek first and pop ONLY after the single IMMEDIATE transaction commits; on failure,
                // keep the segment at the front of the FIFO for bounded retry.
                let pending_seg = {
                    let mut guard = loop_inner.lock().unwrap_or_else(|e| e.into_inner());
                    let _ = guard.machine.tick(now_ms);
                    let retry_ready = next_commit_retry_at
                        .map(|t| Instant::now() >= t)
                        .unwrap_or(true);
                    if retry_ready {
                        guard.machine.peek_pending_segment().cloned()
                    } else {
                        None
                    }
                };
                if let Some(seg) = pending_seg {
                    let commit_outcome = crate::db::open_db(&worker_app_data_dir).and_then(|mut conn| {
                        let mut guard = loop_inner.lock().unwrap_or_else(|e| e.into_inner());
                        let still_front = guard
                            .machine
                            .peek_pending_segment()
                            .is_some_and(|front| front.segment_id == seg.segment_id);
                        if !still_front {
                            return Ok((Vec::new(), None));
                        }
                        let res = guard
                            .reconciler
                            .commit_segment_to_ledger(&mut conn, &seg)
                            .map_err(|e| e.to_string());
                        if let Ok((ref records, ref proj_opt)) = res {
                            let _ = guard.machine.pop_pending_segment();
                            let saw_pack = !records.is_empty()
                                || seg
                                    .frames
                                    .iter()
                                    .any(|f| f.screen_kind == FrameScreenKind::PackResult);
                            guard.machine.report_segment_outcome(saw_pack);
                            if let Some(last) = records.last() {
                                guard.last_committed_opening_id =
                                    Some(last.event.opening_id.clone());
                            }
                            if let Some(proj) = proj_opt {
                                guard.last_projection_version = Some(proj.projection_version);
                            }
                            if guard.machine.phase() == CapturePhase::Paused {
                                Self::stop_child(&mut guard.audio_child);
                                guard.running = false;
                            }
                        }
                        res
                    });

                    match commit_outcome {
                        Ok((records, Some(proj))) => {
                            next_commit_retry_at = None;
                            if let Some(cb) = &on_commit {
                                let phase = {
                                    let guard =
                                        loop_inner.lock().unwrap_or_else(|e| e.into_inner());
                                    guard.machine.phase()
                                };
                                cb(PackLedgerUpdateEvent {
                                    account_id: proj.account_id.clone(),
                                    projection_version: proj.projection_version,
                                    committed_opening_ids: records
                                        .iter()
                                        .map(|r| r.event.opening_id.clone())
                                        .collect(),
                                    pending_review_count: proj.pending_review_count,
                                    pity_count: proj.pity_count,
                                    phase,
                                    error: None,
                                });
                            }
                        }
                        Ok((_, None)) => {
                            next_commit_retry_at = None;
                        }
                        Err(err) => {
                            next_commit_retry_at = Some(Instant::now() + Duration::from_secs(1));
                            let mut guard = loop_inner.lock().unwrap_or_else(|e| e.into_inner());
                            guard.last_error = Some(err);
                        }
                    }
                }

                // Stop loop cleanly if false-trigger auto-pause kicked in.
                let should_break = {
                    let guard = loop_inner.lock().unwrap_or_else(|e| e.into_inner());
                    !guard.running || guard.machine.phase() == CapturePhase::Paused
                };
                if should_break {
                    break;
                }

                let elapsed = tick_start.elapsed();
                let target_step = Duration::from_millis(FRAME_INTERVAL_MS as u64);
                if elapsed < target_step {
                    let mut remaining = target_step - elapsed;
                    while !remaining.is_zero() && !loop_cancel.load(Ordering::Acquire) {
                        let slice = remaining.min(Duration::from_millis(20));
                        std::thread::sleep(slice);
                        remaining = remaining.saturating_sub(slice);
                    }
                }
            }

            // Deterministic thread-exit cleanup.
            let mut guard = loop_inner.lock().unwrap_or_else(|e| e.into_inner());
            Self::stop_child(&mut guard.audio_child);
            if let Some(m) = &mut guard.matcher {
                m.reset();
            }
            guard.matcher = None;
            guard.running = false;
            guard.started_instant = None;
        });

        {
            let mut slot = self.worker_thread.lock().unwrap_or_else(|e| e.into_inner());
            *slot = Some(handle);
        }

        Ok(self.status(
            Some(app_data_dir.as_path()),
            resource_dir.as_deref(),
            Some(&validated_account),
        ))
    }

    /// Spawns the Windows per-process WASAPI loopback child strictly for the verified Apex PID.
    /// Never falls back to desktop mix or microphone; non-Windows always returns an explicit error.
    #[cfg(not(windows))]
    fn spawn_process_loopback_child(&self, _target: &VerifiedApexTarget) -> Result<Child, String> {
        Err("process_loopback_requires_windows".to_string())
    }

    #[cfg(windows)]
    fn spawn_process_loopback_child(&self, target: &VerifiedApexTarget) -> Result<Child, String> {
        use std::process::Stdio;

        let cap = check_process_loopback_capability(true, target.windows_build, true, Some(target));
        if !cap.available {
            return Err(cap.reason.unwrap_or_else(|| "process_loopback_unavailable".to_string()));
        }
        let action = format!(
            "[ApexProcessLoopback]::Run({}, {}, {})",
            target.pid,
            std::process::id(),
            target.windows_build.unwrap_or(0)
        );
        let mut cmd = crate::mic::audio_ps_command(PROCESS_AUDIO_CS, &action);
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("process_loopback_spawn_failed:{e}"))
    }

    /// Spawns and handshakes the Windows per-process WASAPI loopback worker strictly for the verified Apex PID.
    pub fn spawn_process_loopback_worker(&self, target: &VerifiedApexTarget) -> Result<(), String> {
        let child = self.spawn_process_loopback_child(target)?;
        let (child, _session) = attach_audio_child_with_handshake(
            child,
            Duration::from_millis(PROCESS_AUDIO_READY_TIMEOUT_MS),
            Arc::clone(&self.cancel_flag),
        )?;
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        Self::stop_child(&mut guard.audio_child);
        guard.audio_child = Some(child);
        Ok(())
    }

    pub fn cancel_and_release(&self, monotonic_ms: i64) {
        self.cancel_flag.store(true, Ordering::Release);
        {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            Self::stop_child(&mut guard.audio_child);
            if let Some(m) = &mut guard.matcher {
                m.reset();
            }
            guard.matcher = None;
            let _ = guard.machine.stop(monotonic_ms);
            guard.reconciler.reset();
            guard.running = false;
            guard.active_target = None;
            guard.active_session_id = None;
            guard.started_instant = None;
            guard.last_committed_opening_id = None;
            guard.last_projection_version = None;
            guard.last_error = None;
        }
        self.join_worker();
        // Final post-join scrub so no in-flight worker tick can leave residual FIFO/reconciler state.
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        Self::stop_child(&mut guard.audio_child);
        let _ = guard.machine.stop(monotonic_ms);
        guard.reconciler.reset();
        guard.matcher = None;
        guard.running = false;
        guard.active_target = None;
        guard.active_session_id = None;
        guard.started_instant = None;
        guard.last_committed_opening_id = None;
        guard.last_projection_version = None;
    }

    pub fn on_account_switched(&self, next_account_id: Option<&str>, monotonic_ms: i64) {
        let next_valid = next_account_id.and_then(|a| pack_ledger::validate_account_id(a).ok());
        let should_reset = {
            let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.running
                || guard.active_account_id != next_valid
                || next_valid.is_none()
                || guard.machine.pending_segments_len() > 0
                || guard.last_committed_opening_id.is_some()
        };
        if should_reset {
            self.cancel_and_release(monotonic_ms);
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.active_account_id = next_valid;
        }
    }

    pub fn notify_soundboard_playback(&self, duration_ms: i64) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if !guard.running {
            return;
        }
        let Some(started) = guard.started_instant else {
            return;
        };
        let clamped = duration_ms.clamp(200, 15_000);
        let now_ms = started.elapsed().as_millis() as i64;
        guard
            .machine
            .notify_soundboard_playback(now_ms.saturating_add(clamped));
    }

    pub fn on_game_closed(&self, monotonic_ms: i64) {
        self.cancel_flag.store(true, Ordering::Release);
        {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            Self::stop_child(&mut guard.audio_child);
            let _ = guard.machine.on_game_closed(monotonic_ms);
            guard.reconciler.reset();
            guard.matcher = None;
            guard.running = false;
            guard.active_target = None;
            guard.active_session_id = None;
            guard.started_instant = None;
        }
        self.join_worker();
    }

    pub fn phase(&self) -> CapturePhase {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.machine.phase()
    }

    /// Drains pending sealed segments into Stage A SQLite atomically (one `IMMEDIATE` transaction
    /// per segment). Pops each segment and advances runtime/reconciler state ONLY on commit success,
    /// leaving failed segments at the front of the FIFO for retry.
    pub fn commit_pending_segments(
        &self,
        conn: &mut Connection,
    ) -> Result<(Vec<RecordResult>, Option<AccountPackProjection>), LedgerError> {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let mut all_results = Vec::new();
        let mut latest_proj = None;
        while let Some(seg) = guard.machine.peek_pending_segment().cloned() {
            let (mut res, proj) = guard.reconciler.commit_segment_to_ledger(conn, &seg)?;
            let _ = guard.machine.pop_pending_segment();
            let saw_pack = !res.is_empty()
                || seg
                    .frames
                    .iter()
                    .any(|f| f.screen_kind == FrameScreenKind::PackResult);
            guard.machine.report_segment_outcome(saw_pack);
            if let Some(last) = res.last() {
                guard.last_committed_opening_id = Some(last.event.opening_id.clone());
            }
            if let Some(p) = proj {
                guard.last_projection_version = Some(p.projection_version);
                latest_proj = Some(p);
            }
            all_results.append(&mut res);
        }
        Ok((all_results, latest_proj))
    }

    /// Deterministic offline orchestration cycle used by unit tests to verify
    /// PCM -> PackSpectralMatcher -> BoundedPackCaptureMachine -> ROI/OCR -> Stage A SQLite
    /// without invoking live Windows audio or screen capture.
    pub fn run_offline_orchestration_cycle(
        &self,
        conn: &mut Connection,
        pcm_16k: &[f32],
        pcm_monotonic_ms: i64,
        frames: Vec<FrameObservation>,
        tick_to_ms: i64,
    ) -> Result<(Vec<RecordResult>, Option<AccountPackProjection>), LedgerError> {
        {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let anchor_opt = guard
                .matcher
                .as_mut()
                .and_then(|m| m.push_pcm_16k(pcm_16k, pcm_monotonic_ms).2);
            if let Some(anchor_id) = anchor_opt {
                let _ = guard.machine.on_audio_candidate(&anchor_id, pcm_monotonic_ms);
            }
            for frame in frames {
                let _ = guard.machine.on_frame(frame);
            }
            let _ = guard.machine.tick(tick_to_ms);
        }
        self.commit_pending_segments(conn)
    }
}

impl Drop for PackCaptureRuntime {
    fn drop(&mut self) {
        self.cancel_and_release(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn verified_target() -> VerifiedApexTarget {
        VerifiedApexTarget {
            process_name: "r5apex_dx12.exe".to_string(),
            pid: 4242,
            hwnd: 0x001A_2B3C,
            account_id: "steam-765611980001".to_string(),
            windows_build: Some(22631),
        }
    }

    fn make_frame(
        idx: u32,
        t_ms: i64,
        sig: &str,
        screen_kind: FrameScreenKind,
        pack_kind: PackKind,
        source: PackSource,
        slots: Vec<PackSlot>,
        confidence: f32,
    ) -> FrameObservation {
        FrameObservation {
            frame_index: idx,
            monotonic_ms: t_ms,
            utc_iso: format!("2026-12-29T15:00:{:02}Z", (t_ms / 1000) % 60),
            pid: 4242,
            hwnd: 0x001A_2B3C,
            foreground_hwnd: 0x001A_2B3C,
            minimized: false,
            occluded: false,
            black_frame: false,
            byte_size: 4096,
            visual_signature: sig.to_string(),
            screen_kind,
            pack_kind,
            source,
            slots,
            confidence,
            manual_recapture: false,
        }
    }

    fn normal_slots() -> Vec<PackSlot> {
        vec![
            PackSlot {
                slot_index: 0,
                item_name: Some("Crafting Metals".to_string()),
                quantity: 1,
                rarity: PackRarity::Common,
                kind: SlotItemKind::CraftingMetals,
                confidence: 0.94,
            },
            PackSlot {
                slot_index: 1,
                item_name: Some("Crafting Metals".to_string()),
                quantity: 1,
                rarity: PackRarity::Common,
                kind: SlotItemKind::CraftingMetals,
                confidence: 0.93,
            },
            PackSlot {
                slot_index: 2,
                item_name: Some("R-99 Skin".to_string()),
                quantity: 1,
                rarity: PackRarity::Rare,
                kind: SlotItemKind::Cosmetic,
                confidence: 0.95,
            },
        ]
    }

    #[test]
    fn capability_and_offline_rapidocr_fail_closed() {
        let t = verified_target();
        assert!(!check_process_loopback_capability(false, Some(22631), true, Some(&t)).available);
        assert!(!check_process_loopback_capability(true, Some(19045), true, Some(&t)).available);
        assert!(!check_process_loopback_capability(true, Some(22631), false, Some(&t)).available);
        assert!(check_process_loopback_capability(true, Some(22631), true, Some(&t)).available);
        assert!(!probe_offline_rapidocr(None, None).available);
        assert!(WINDOW_CAPTURE_SCRIPT.contains("PrintWindow"));
        assert!(!WINDOW_CAPTURE_SCRIPT.contains("CopyFromScreen"));
    }

    #[test]
    fn debounce_hard_cap_window_mismatch_and_stage_a_commit() {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&mut conn).unwrap();
        pack_ledger::import_legacy_baseline(
            &mut conn,
            "steam-765611980001",
            &pack_ledger::LegacyHeirloomState {
                count: 499,
                ..Default::default()
            },
        )
        .unwrap();

        let mut machine = BoundedPackCaptureMachine::new();
        assert!(machine.arm(true, true, true, Some(verified_target()), "sess-b").available);

        // First audio peak opens 6s window; duplicate peak at +300ms is debounced.
        assert_eq!(machine.on_audio_candidate("aud-1", 1000), Ok(true));
        assert_eq!(machine.on_audio_candidate("aud-dup", 1300), Ok(false));

        // Feed 3 stable frames of the SAME box -> must count once only.
        for (i, t) in [(0, 1200), (1, 1300), (2, 1400)] {
            let f = make_frame(
                i,
                t,
                "box-shards-1",
                FrameScreenKind::PackResult,
                PackKind::StandardApex,
                PackSource::Level,
                (0..3).map(|slot_index| PackSlot {
                    slot_index,
                    item_name: Some("Heirloom Shards".to_string()),
                    quantity: 50,
                    rarity: PackRarity::Heirloom,
                    kind: SlotItemKind::HeirloomShards,
                    confidence: 0.96,
                }).collect(),
                0.96,
            );
            let (kept, sealed) = machine.on_frame(f);
            assert!(kept);
            assert!(sealed.is_none());
        }
        let seg = machine.tick(7000).expect("window seals at +6s");
        let mut rec = PackBatchReconciler::new();
        let (res, proj) = rec.commit_segment_to_ledger(&mut conn, &seg).unwrap();
        assert_eq!(res.len(), 1);
        let p = proj.unwrap();
        assert_eq!(p.hits.len(), 1);
        assert_eq!(p.hits[0].pack_number_in_cycle, 500);
        assert_eq!(p.pity_count, 0);

        // Mismatched HWND immediately seals incomplete segment and yields 0 confirmed advances.
        assert_eq!(machine.on_audio_candidate("aud-2", 10_000), Ok(true));
        let mut wrong_win = make_frame(
            0,
            10_100,
            "other-app",
            FrameScreenKind::PackResult,
            PackKind::StandardApex,
            PackSource::Level,
            normal_slots(),
            0.95,
        );
        wrong_win.foreground_hwnd = 0xDEAD_BEEF;
        let (kept, sealed) = machine.on_frame(wrong_win);
        assert!(!kept);
        let bad_seg = sealed.expect("seals on mismatch");
        assert!(bad_seg.incomplete);
        assert_eq!(bad_seg.frames.len(), 0);
        let (res2, _) = rec.commit_segment_to_ledger(&mut conn, &bad_seg).unwrap();
        assert_eq!(res2.len(), 0);
    }

    #[test]
    fn process_audio_worker_contract_and_rust_spectral_and_roi_mapping() {
        // Verify embedded C# worker strictly uses ActivateAudioInterfaceAsync + Process_Loopback
        // and never falls back to GetDefaultAudioEndpoint.
        assert!(PROCESS_AUDIO_CS.contains("ActivateAudioInterfaceAsync"));
        assert!(PROCESS_AUDIO_CS.contains("VAD\\\\Process_Loopback"));
        assert!(PROCESS_AUDIO_CS.contains("AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK"));
        assert!(PROCESS_AUDIO_CS.contains("IAgileObject"));
        assert!(!PROCESS_AUDIO_CS.contains("GetDefaultAudioEndpoint"));
        assert!(PROCESS_AUDIO_PS1.contains("ApexProcessLoopback"));

        // Verify Rust spectral matcher matches a synthetic 16 kHz pack cue and debounces within 0.6s.
        let n = (FP_SAMPLE_RATE as f32 * 0.8) as usize;
        let cue: Vec<f32> = (0..n)
            .map(|i| {
                let t = (i as f32) / (FP_SAMPLE_RATE as f32);
                let f1 = if t < 0.35 { 440.0 } else { 880.0 };
                let f2 = if t < 0.35 { 660.0 } else { 1320.0 };
                0.65 * (0.55 * (2.0 * std::f32::consts::PI * f1 * t).sin()
                    + 0.45 * (2.0 * std::f32::consts::PI * f2 * t).sin())
            })
            .collect();
        let tpl = extract_pack_audio_template(&cue, "pack-cue");
        assert!(tpl.is_valid());
        let mut matcher = PackSpectralMatcher::new(tpl, 70).unwrap();
        let (matched, pct, anchor) = matcher.push_pcm_16k(&cue, 1000);
        assert!(matched && pct >= 70 && anchor.is_some());
        let (dup_matched, _, dup_anchor) = matcher.push_pcm_16k(&cue, 1300);
        assert!(dup_matched && dup_anchor.is_none());

        // Verify ROI layout across 21:9 ultrawide + RapidOCR JSON parsing + duplicate slot preservation.
        let roi_uw = compute_pack_slot_rois(3440, 1440);
        assert!(roi_uw.hud_safe_box.x > 0.12 && roi_uw.hud_safe_box.w < 0.76);
        let raw_json = r#"[
            {"box":[[800,40],[1120,40],[1120,90],[800,90]],"text":"APEX PACK","score":0.97},
            {"box":[[260,500],[480,500],[480,540],[260,540]],"text":"Crafting Metals","score":0.95},
            {"box":[[860,500],[1060,500],[1060,540],[860,540]],"text":"Crafting Metals","score":0.94},
            {"box":[[1420,500],[1660,500],[1660,540],[1420,540]],"text":"Heirloom Shards","score":0.98}
        ]"#;
        let boxes = parse_rapidocr_json(raw_json, 1920, 1080);
        assert_eq!(boxes.len(), 4);
        let t = verified_target();
        let frame = map_ocr_boxes_to_frame(
            1,
            1200,
            "2026-12-29T15:00:01Z".to_string(),
            &t,
            t.hwnd,
            1920,
            1080,
            4096,
            "sig-uw".to_string(),
            &boxes,
            PackSource::Level,
        );
        assert_eq!(frame.pack_kind, PackKind::StandardApex);
        assert_eq!(frame.slots.len(), 3);
        assert_eq!(frame.slots[0].item_name.as_deref(), Some("Crafting Metals"));
        assert_eq!(frame.slots[1].item_name.as_deref(), Some("Crafting Metals"));
        assert_eq!(frame.slots[2].kind, SlotItemKind::HeirloomShards);

        // Runtime must fail-closed when RapidOCR models are missing and release cleanly on cancel.
        let rt = PackCaptureRuntime::new();
        let cap = rt.arm_offline_checked(
            true,
            true,
            Some(t),
            None,
            OfflineOcrPaths {
                binary_path: None,
                model_dir: None,
            },
            "sess-rt",
        );
        assert!(!cap.available);
        rt.cancel_and_release(2000);
        assert!(rt.is_cancelled());
        assert_eq!(rt.phase(), CapturePhase::Idle);
    }

    #[test]
    fn stage_c_bounded_orchestration_cycle_png_dims_and_account_switch_cleanup() {
        // Minimal valid PNG IHDR header (1920x1080).
        let mut hdr = Vec::new();
        hdr.extend_from_slice(b"\x89PNG\r\n\x1a\n");
        hdr.extend_from_slice(&13u32.to_be_bytes());
        hdr.extend_from_slice(b"IHDR");
        hdr.extend_from_slice(&1920u32.to_be_bytes());
        hdr.extend_from_slice(&1080u32.to_be_bytes());
        assert_eq!(parse_png_dimensions(&hdr), Some((1920, 1080)));
        assert_eq!(parse_png_dimensions(b"not-a-png"), None);

        // Capability probe without local assets must report missing requirements cleanly.
        let cap = PackCaptureRuntime::probe_capability(None, None, Some("default"));
        assert!(!cap.loopback_available);
        assert!(!cap.missing_requirements.is_empty());

        // End-to-end offline cycle: PCM -> SpectralMatcher -> Machine -> Stage A SQLite commit.
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&mut conn).unwrap();
        pack_ledger::set_manual_baseline(&mut conn, "steam-765611980001", 498, None).unwrap();

        let n = (FP_SAMPLE_RATE as f32 * 0.8) as usize;
        let cue: Vec<f32> = (0..n)
            .map(|i| {
                let t = (i as f32) / (FP_SAMPLE_RATE as f32);
                let f1 = if t < 0.35 { 440.0 } else { 880.0 };
                let f2 = if t < 0.35 { 660.0 } else { 1320.0 };
                0.65 * (0.55 * (2.0 * std::f32::consts::PI * f1 * t).sin()
                    + 0.45 * (2.0 * std::f32::consts::PI * f2 * t).sin())
            })
            .collect();
        let tpl = extract_pack_audio_template(&cue, "stage-c-cue");

        let rt = PackCaptureRuntime::new();
        {
            let mut guard = rt.inner.lock().unwrap();
            assert!(
                guard
                    .machine
                    .arm(true, true, true, Some(verified_target()), "sess-c")
                    .available
            );
            guard.matcher = Some(PackSpectralMatcher::new(tpl, 70).unwrap());
            guard.active_account_id = Some("steam-765611980001".to_string());
            guard.running = true;
        }
        let frames = vec![make_frame(
            1,
            1200,
            "stage-c-box-1",
            FrameScreenKind::PackResult,
            PackKind::StandardApex,
            PackSource::Level,
            normal_slots(),
            0.95,
        )];
        let (res, proj) = rt
            .run_offline_orchestration_cycle(&mut conn, &cue, 1000, frames, 7000)
            .unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(proj.unwrap().pity_count, 499);

        // Switching to another account or unconfirmed 'default' immediately releases runtime.
        rt.on_account_switched(Some("default"), 8000);
        assert!(rt.is_cancelled());
        assert_eq!(rt.phase(), CapturePhase::Idle);
    }

    #[test]
    fn p0_early_timeout_seal_and_visual_signature_jitter_a_aprime_a_counts_once() {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&mut conn).unwrap();

        // 1) Verify early deadline/hard-cap seal path in on_frame (P0 compile-blocker path).
        let mut machine = BoundedPackCaptureMachine::new();
        assert!(machine.arm(true, true, true, Some(verified_target()), "sess-p0-1").available);
        assert_eq!(machine.on_audio_candidate("aud-early", 1000), Ok(true));
        let late_frame = make_frame(
            1,
            7500, // > deadline_ms (7000)
            "sig-late",
            FrameScreenKind::PackResult,
            PackKind::StandardApex,
            PackSource::Level,
            normal_slots(),
            0.95,
        );
        let (kept, sealed) = machine.on_frame(late_frame);
        assert!(!kept);
        assert_eq!(sealed.unwrap().seal_reason, SealReason::WindowElapsed);

        // 2) Verify slot-only visual signature ignores unrelated HUD/overlay text and coordinate jitter.
        let base_json = r#"[
            {"box":[[760,40],[1160,40],[1160,90],[760,90]],"text":"APEX PACK","score":0.97},
            {"box":[[20,20],[160,20],[160,50],[20,50]],"text":"FPS 144 PING 28","score":0.99},
            {"box":[[240,480],[480,480],[480,520],[240,520]],"text":"Crafting Metals","score":0.94},
            {"box":[[840,480],[1080,480],[1080,520],[840,520]],"text":"Crafting Metals","score":0.93},
            {"box":[[1420,480],[1680,480],[1680,520],[1420,520]],"text":"R-99 Midnight","score":0.96}
        ]"#;
        let jitter_json = r#"[
            {"box":[[760,40],[1160,40],[1160,90],[760,90]],"text":"APEX PACK","score":0.97},
            {"box":[[20,20],[190,20],[190,50],[20,50]],"text":"FPS 139 PING 34 CHAT HELLO","score":0.99},
            {"box":[[255,495],[495,495],[495,535],[255,535]],"text":"Crafting Metals","score":0.94},
            {"box":[[855,495],[1095,495],[1095,535],[855,535]],"text":"Crafting Metals","score":0.93},
            {"box":[[1435,495],[1695,495],[1695,535],[1435,535]],"text":"R-99 Midnight","score":0.96}
        ]"#;
        let b_a = parse_rapidocr_json(base_json, 1920, 1080);
        let b_a_prime = parse_rapidocr_json(jitter_json, 1920, 1080);
        let sig_a = compute_frame_visual_signature_for_size(b"png-a", &b_a, 1920, 1080);
        let sig_a_prime =
            compute_frame_visual_signature_for_size(b"png-a-prime", &b_a_prime, 1920, 1080);
        assert_eq!(sig_a, sig_a_prime);

        // 3) Even if a single frame temporarily changes visual_signature (A -> A' -> A),
        // consecutive-frame hysteresis absorbs the blip and counts strictly +1 box.
        let seg = SealedSegment {
            segment_id: "seg-jitter-1".to_string(),
            session_id: "sess-jitter".to_string(),
            capture_epoch: 1,
            account_id: "steam-765611980001".to_string(),
            pid: 4242,
            hwnd: 0x001A_2B3C,
            started_at_ms: 1000,
            ended_at_ms: 7000,
            seal_reason: SealReason::WindowElapsed,
            audio_anchor_ids: vec!["aud-j1".to_string()],
            audio_anchor_ms: vec![1000],
            frames: vec![
                make_frame(1, 1200, &sig_a, FrameScreenKind::PackResult, PackKind::StandardApex, PackSource::Level, normal_slots(), 0.95),
                make_frame(2, 1300, "sig-transient-drop", FrameScreenKind::PackResult, PackKind::StandardApex, PackSource::Level, normal_slots(), 0.90),
                make_frame(3, 1400, &sig_a_prime, FrameScreenKind::PackResult, PackKind::StandardApex, PackSource::Level, normal_slots(), 0.96),
            ],
            dropped_frames: 0,
            total_bytes: 12288,
            incomplete: false,
            overlap_from_segment_id: None,
        };
        let mut rec = PackBatchReconciler::new();
        let (committed, proj) = rec.commit_segment_to_ledger(&mut conn, &seg).unwrap();
        assert_eq!(committed.len(), 1);
        assert_eq!(proj.unwrap().pity_count, 1);
    }

    #[test]
    fn p0_cross_segment_overlap_a_then_a_overlap_b_counts_two_without_conflict() {
        assert_cross_segment_overlap(true);
    }

    #[test]
    fn p0_cross_segment_overlap_without_animation_keeps_one_confirmed() {
        assert_cross_segment_overlap(false);
    }

    fn assert_cross_segment_overlap(with_animation: bool) {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&mut conn).unwrap();
        let mut rec = PackBatchReconciler::new();

        // Segment 1: [A]
        let seg1 = SealedSegment {
            segment_id: "seg-1".to_string(),
            session_id: "sess-ov".to_string(),
            capture_epoch: 1,
            account_id: "steam-765611980001".to_string(),
            pid: 4242,
            hwnd: 0x001A_2B3C,
            started_at_ms: 1000,
            ended_at_ms: 13_000,
            seal_reason: SealReason::HardCap12s,
            audio_anchor_ids: vec!["aud-1".to_string()],
            audio_anchor_ms: vec![1000],
            frames: vec![make_frame(
                1,
                12_800,
                "sig-box-A",
                FrameScreenKind::PackResult,
                PackKind::StandardApex,
                PackSource::Level,
                normal_slots(),
                0.95,
            )],
            dropped_frames: 0,
            total_bytes: 4096,
            incomplete: false,
            overlap_from_segment_id: None,
        };
        let (r1, p1) = rec.commit_segment_to_ledger(&mut conn, &seg1).unwrap();
        assert_eq!(r1.len(), 1);
        assert_eq!(p1.unwrap().pity_count, 1);

        // Both paths must skip A_overlap without OpeningConflict. Only explicit
        // animation between A_overlap and B can establish a second opening here.
        let mut slots_b = normal_slots();
        slots_b[2].item_name = Some("Wingman Merciless".to_string());
        slots_b[2].rarity = PackRarity::Legendary;
        let mut seg2 = SealedSegment {
            segment_id: "seg-2".to_string(),
            session_id: "sess-ov".to_string(),
            capture_epoch: 1,
            account_id: "steam-765611980001".to_string(),
            pid: 4242,
            hwnd: 0x001A_2B3C,
            started_at_ms: 13_000,
            ended_at_ms: 19_000,
            seal_reason: SealReason::WindowElapsed,
            audio_anchor_ids: vec!["aud-2".to_string()],
            audio_anchor_ms: vec![13000],
            frames: vec![
                make_frame(
                    2,
                    13_100,
                    "sig-box-A",
                    FrameScreenKind::PackResult,
                    PackKind::StandardApex,
                    PackSource::Level,
                    normal_slots(),
                    0.96,
                ),
                make_frame(
                    3,
                    13_500,
                    "sig-box-B",
                    FrameScreenKind::PackResult,
                    PackKind::StandardApex,
                    PackSource::Purchased,
                    slots_b.clone(),
                    0.95,
                ),
                make_frame(
                    4,
                    13_600,
                    "sig-box-B",
                    FrameScreenKind::PackResult,
                    PackKind::StandardApex,
                    PackSource::Purchased,
                    slots_b,
                    0.97,
                ),
            ],
            dropped_frames: 0,
            total_bytes: 12288,
            incomplete: false,
            overlap_from_segment_id: Some("seg-1".to_string()),
        };
        if with_animation {
            let mut animation = make_obs(13_300, "OPENING APEX PACK", NONE);
            assert_eq!(animation.screen_kind, FrameScreenKind::PackAnimation);
            animation.frame_index = 3;
            seg2.frames[1].frame_index = 4;
            seg2.frames[2].frame_index = 5;
            seg2.total_bytes += animation.byte_size;
            seg2.frames.insert(1, animation);
        }
        let (r2, p2) = rec.commit_segment_to_ledger(&mut conn, &seg2).unwrap();
        assert_eq!(r2.len(), 1);
        assert_ne!(r2[0].event.opening_id, r1[0].event.opening_id);
        let proj = p2.unwrap();
        assert_eq!(r1[0].event.status, OpeningStatus::Confirmed);
        if !with_animation {
            assert_eq!(r2[0].event.status, OpeningStatus::PendingReview);
            assert_eq!(r2[0].event.effective_counted, 0);
            assert_eq!(proj.post_baseline_actual_opened, 1);
            assert_eq!(proj.pity_count, 1);
            return;
        }
        assert_eq!(r2[0].event.status, OpeningStatus::Confirmed);
        assert_eq!(r2[0].event.audio_anchor_ids, vec!["aud-2".to_string()]);
        assert_eq!(proj.post_baseline_actual_opened, 2);
        assert_eq!(proj.pity_count, 2);
        assert_eq!(
            pack_ledger::list_account_openings(&mut conn, "steam-765611980001")
                .unwrap()
                .len(),
            2
        );
    }

    #[test]
    fn p0_second_record_failure_rolls_back_segment_and_retains_retryable_fifo() {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&mut conn).unwrap();

        let rt = PackCaptureRuntime::new();
        let target = verified_target();
        {
            let mut guard = rt.inner.lock().unwrap();
            assert!(
                guard
                    .machine
                    .arm(true, true, true, Some(target.clone()), "sess-atomic")
                    .available
            );
            assert_eq!(guard.machine.on_audio_candidate("aud-atomic", 1000), Ok(true));
            let _ = guard.machine.on_frame(make_frame(
                1,
                1200,
                "sig-box-1",
                FrameScreenKind::PackResult,
                PackKind::StandardApex,
                PackSource::Level,
                normal_slots(),
                0.95,
            ));
            let _ = guard.machine.on_frame(make_frame(
                2,
                1400,
                "anim",
                FrameScreenKind::PackAnimation,
                PackKind::Unknown,
                PackSource::Unknown,
                Vec::new(),
                0.0,
            ));
            let _ = guard.machine.on_frame(make_frame(
                3,
                1600,
                "sig-box-2",
                FrameScreenKind::PackResult,
                PackKind::StandardApex,
                PackSource::Purchased,
                normal_slots(),
                0.95,
            ));
            assert!(guard.machine.tick(7000).is_some());
            assert_eq!(guard.machine.pending_segments_len(), 1);
        }

        // Pre-seed a conflicting row with the EXACT opening_id that box #2 will generate.
        let conflicting_second_id = "sess-atomic-ep1-b2-t1600";
        let pre_existing = PackOpeningInput {
            account_id: target.account_id.clone(),
            opening_id: conflicting_second_id.to_string(),
            session_id: "other-session".to_string(),
            sequence_in_session: 99,
            opened_at_utc: "2026-12-29T10:00:00Z".to_string(),
            monotonic_ms: Some(100),
            signal_kind: InputSignalKind::Manual,
            source: PackSource::Event,
            pack_kind: PackKind::StandardApex,
            actual_opened: 1,
            heirloom_reward: HeirloomRewardKind::None,
            linked_opening_id: None,
            audio_anchor_ids: Vec::new(),
            slots: Vec::new(),
            confidence: 1.0,
            min_confidence_threshold: Some(DEFAULT_MIN_VISUAL_CONFIDENCE),
            status: OpeningStatus::Confirmed,
            rule_version: DEFAULT_RULE_VERSION.to_string(),
            evidence_summary: "seed conflict".to_string(),
        };
        let seed_res = pack_ledger::record_pack_opening(&mut conn, &pre_existing).unwrap();
        let ver_before = seed_res.projection.projection_version;
        let rec_before = { rt.inner.lock().unwrap().reconciler.clone() };

        // Attempt commit -> 2nd item conflicts -> 1st item MUST roll back, reconciler & FIFO unchanged!
        let err = rt.commit_pending_segments(&mut conn);
        assert!(matches!(err, Err(LedgerError::OpeningConflict { .. })));

        assert_eq!(
            pack_ledger::list_account_openings(&mut conn, &target.account_id)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            pack_ledger::get_account_projection(&mut conn, &target.account_id)
                .unwrap()
                .projection_version,
            ver_before
        );
        {
            let guard = rt.inner.lock().unwrap();
            assert_eq!(guard.reconciler, rec_before);
            assert_eq!(guard.machine.pending_segments_len(), 1);
            assert!(guard.last_committed_opening_id.is_none());
        }

        // Remove the artificial seed conflict and retry the retained segment -> both boxes commit once.
        conn.execute(
            "DELETE FROM pack_opening_events WHERE account_id = ?1 AND opening_id = ?2",
            rusqlite::params![target.account_id, conflicting_second_id],
        )
        .unwrap();
        let (committed, proj) = rt.commit_pending_segments(&mut conn).unwrap();
        assert_eq!(committed.len(), 2);
        assert_eq!(proj.unwrap().pity_count, 2);
        assert_eq!(
            pack_ledger::list_account_openings(&mut conn, &target.account_id)
                .unwrap()
                .len(),
            2
        );
        assert_eq!(rt.inner.lock().unwrap().machine.pending_segments_len(), 0);
    }

    #[test]
    fn p1_account_switch_a_to_b_resets_fifo_reconciler_soundboard_and_last_commit() {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&mut conn).unwrap();

        let rt = PackCaptureRuntime::new();
        let mut target_a = verified_target();
        target_a.account_id = "acct-A".to_string();
        let mut target_b = verified_target();
        target_b.account_id = "acct-B".to_string();

        // Account A commits one box with "sig-shared", enables soundboard suppression, and has an
        // in-flight capture window + pending segment when the user switches to Account B.
        {
            let mut guard = rt.inner.lock().unwrap();
            assert!(
                guard
                    .machine
                    .arm(true, true, true, Some(target_a.clone()), "sess-A")
                    .available
            );
            guard.reconciler = PackBatchReconciler::for_session("acct-A", "sess-A");
            guard.active_account_id = Some("acct-A".to_string());
            guard.active_session_id = Some("sess-A".to_string());
            guard.active_target = Some(target_a.clone());
            guard.running = true;
            guard.started_instant = Some(Instant::now());
            assert_eq!(guard.machine.on_audio_candidate("aud-a-1", 1000), Ok(true));
            let _ = guard.machine.on_frame(make_frame(
                1,
                1200,
                "sig-shared",
                FrameScreenKind::PackResult,
                PackKind::StandardApex,
                PackSource::Level,
                normal_slots(),
                0.96,
            ));
            assert!(guard.machine.tick(7000).is_some());
        }
        let (a_res, _) = rt.commit_pending_segments(&mut conn).unwrap();
        assert_eq!(a_res.len(), 1);
        let a_opening_id = a_res[0].event.opening_id.clone();

        // Trigger high soundboard suppression and start a second in-progress capture on Account A.
        rt.notify_soundboard_playback(10_000);
        {
            let mut guard = rt.inner.lock().unwrap();
            guard.machine.notify_soundboard_playback(50_000);
            assert_eq!(guard.machine.on_audio_candidate("aud-a-2", 60_000), Ok(true));
            let _ = guard.machine.on_frame(make_frame(
                2,
                60_200,
                "sig-a-residual",
                FrameScreenKind::PackResult,
                PackKind::StandardApex,
                PackSource::Level,
                normal_slots(),
                0.95,
            ));
        }

        // Switch from A -> B while A is actively capturing.
        rt.on_account_switched(Some("acct-B"), 60_500);
        {
            let guard = rt.inner.lock().unwrap();
            assert_eq!(guard.machine.pending_segments_len(), 0);
            assert!(guard.last_committed_opening_id.is_none());
            assert!(guard.last_projection_version.is_none());
            assert_eq!(guard.reconciler, PackBatchReconciler::new());
            assert_eq!(guard.active_account_id.as_deref(), Some("acct-B"));
        }

        // Re-arm for Account B starting from t=1000ms (must NOT be suppressed by A's 50_000ms timer!)
        // and observe B's first box with the EXACT SAME signature "sig-shared" as A.
        {
            let mut guard = rt.inner.lock().unwrap();
            assert!(
                guard
                    .machine
                    .arm(true, true, true, Some(target_b.clone()), "sess-B")
                    .available
            );
            guard.reconciler = PackBatchReconciler::for_session("acct-B", "sess-B");
            assert_eq!(
                guard.machine.on_audio_candidate("aud-b-1", 1000),
                Ok(true),
                "B must not inherit A's soundboard suppression deadline"
            );
            let _ = guard.machine.on_frame(make_frame(
                1,
                1200,
                "sig-shared",
                FrameScreenKind::PackResult,
                PackKind::StandardApex,
                PackSource::Purchased,
                normal_slots(),
                0.96,
            ));
            assert!(guard.machine.tick(7000).is_some());
        }
        let (b_res, b_proj) = rt.commit_pending_segments(&mut conn).unwrap();
        assert_eq!(b_res.len(), 1);
        assert_eq!(b_res[0].event.account_id, "acct-B");
        assert_ne!(b_res[0].event.opening_id, a_opening_id);
        assert_eq!(b_proj.unwrap().pity_count, 1);

        // Account A must have zero residual commits from the cancelled mid-capture window.
        assert_eq!(
            pack_ledger::list_account_openings(&mut conn, "acct-A")
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn p1_wasapi_protocol_ready_handshake_errors_and_device_invalidation() {
        // Protocol line parsing & C# worker HRESULT contract check.
        assert_eq!(
            parse_process_audio_line("READY:16000:1:16"),
            Ok(ProcessAudioEvent::Ready {
                sample_rate: 16000,
                channels: 1,
                bits: 16,
            })
        );
        assert!(parse_process_audio_line("READY:48000:2:16").is_err());
        assert_eq!(
            parse_process_audio_line("ERR:DEVICE_LOST"),
            Ok(ProcessAudioEvent::Error("DEVICE_LOST".to_string()))
        );
        assert!(PROCESS_AUDIO_CS.contains("GET_NEXT_PACKET_FAILED:0x"));
        assert!(PROCESS_AUDIO_CS.contains("GET_BUFFER_FAILED:0x"));
        assert!(PROCESS_AUDIO_CS.contains("RELEASE_BUFFER_FAILED:0x"));
        assert!(PROCESS_AUDIO_CS.contains("Console.Error.Flush()"));
        assert!(!PROCESS_AUDIO_CS.contains("GetDefaultAudioEndpoint"));
        assert!(WINDOW_CAPTURE_SCRIPT.contains("IsHungAppWindow"));
        assert!(WINDOW_CAPTURE_SCRIPT.contains("WINDOW_HUNG"));

        fn spawn_fake_shell(script: &str) -> Child {
            #[cfg(unix)]
            {
                std::process::Command::new("/bin/sh")
                    .args(["-c", script])
                    .stdin(std::process::Stdio::piped())
                    .stdout(std::process::Stdio::piped())
                    .stderr(std::process::Stdio::piped())
                    .spawn()
                    .expect("spawn fake unix shell")
            }
            #[cfg(windows)]
            {
                std::process::Command::new("powershell.exe")
                    .args(["-NoProfile", "-NonInteractive", "-Command", script])
                    .stdin(std::process::Stdio::piped())
                    .stdout(std::process::Stdio::piped())
                    .stderr(std::process::Stdio::piped())
                    .spawn()
                    .expect("spawn fake powershell")
            }
        }

        // 1) Activation failure -> stderr HRESULT propagated before READY, no orphan process.
        #[cfg(unix)]
        let act_script = "echo 'ACTIVATE_RESULT_FAILED:0x80070005' >&2; exit 6";
        #[cfg(windows)]
        let act_script = "[Console]::Error.WriteLine('ACTIVATE_RESULT_FAILED:0x80070005'); exit 6";
        let err_act = attach_audio_child_with_handshake(
            spawn_fake_shell(act_script),
            Duration::from_millis(1500),
            Arc::new(AtomicBool::new(false)),
        )
        .unwrap_err();
        assert!(err_act.contains("ACTIVATE_RESULT_FAILED:0x80070005"));

        // 2) Init failure -> stderr HRESULT propagated before READY.
        #[cfg(unix)]
        let init_script = "echo 'AUDIOCLIENT_INIT_FAILED:0x88890008' >&2; exit 7";
        #[cfg(windows)]
        let init_script = "[Console]::Error.WriteLine('AUDIOCLIENT_INIT_FAILED:0x88890008'); exit 7";
        let err_init = attach_audio_child_with_handshake(
            spawn_fake_shell(init_script),
            Duration::from_millis(1500),
            Arc::new(AtomicBool::new(false)),
        )
        .unwrap_err();
        assert!(err_init.contains("AUDIOCLIENT_INIT_FAILED:0x88890008"));

        // 3) READY timeout -> killed and reaped within bounded time.
        #[cfg(unix)]
        let hang_script = "sleep 30";
        #[cfg(windows)]
        let hang_script = "Start-Sleep -Seconds 30";
        let t0 = Instant::now();
        let err_timeout = attach_audio_child_with_handshake(
            spawn_fake_shell(hang_script),
            Duration::from_millis(250),
            Arc::new(AtomicBool::new(false)),
        )
        .unwrap_err();
        assert!(err_timeout.contains("process_loopback_ready_timeout"));
        assert!(t0.elapsed() < Duration::from_secs(3));

        // 4) Mid-run device invalidation after READY -> stream disconnects and preserves HRESULT.
        #[cfg(unix)]
        let mid_fail_script = "echo 'READY:16000:1:16'; sleep 0.05; echo 'GET_NEXT_PACKET_FAILED:0x88890004' >&2; exit 13";
        #[cfg(windows)]
        let mid_fail_script = "[Console]::Out.WriteLine('READY:16000:1:16'); [Console]::Out.Flush(); Start-Sleep -Milliseconds 50; [Console]::Error.WriteLine('GET_NEXT_PACKET_FAILED:0x88890004'); exit 13";
        let (mut child, session) = attach_audio_child_with_handshake(
            spawn_fake_shell(mid_fail_script),
            Duration::from_millis(2000),
            Arc::new(AtomicBool::new(false)),
        )
        .expect("handshake should succeed once READY is emitted");
        let recv_res = session.pcm_rx.recv_timeout(Duration::from_secs(2));
        assert!(matches!(recv_res, Err(mpsc::RecvTimeoutError::Disconnected)));
        let status = child.wait().unwrap();
        assert!(!status.success());
        std::thread::sleep(Duration::from_millis(40));
        let stderr_joined = session.stderr_lines.lock().unwrap().join("\n");
        assert!(stderr_joined.contains("GET_NEXT_PACKET_FAILED:0x88890004"));
    }

    #[test]
    fn p1_bounded_subprocess_timeout_cancel_and_over_pipe_capacity_output() {
        fn make_shell_cmd(script: &str) -> std::process::Command {
            #[cfg(unix)]
            {
                let mut c = std::process::Command::new("/bin/sh");
                c.args(["-c", script]);
                c
            }
            #[cfg(windows)]
            {
                let mut c = std::process::Command::new("powershell.exe");
                c.args(["-NoProfile", "-NonInteractive", "-Command", script]);
                c
            }
        }

        // 1) Hung subprocess hits bounded timeout and is killed + waited.
        #[cfg(unix)]
        let mut hang_cmd = make_shell_cmd("sleep 30");
        #[cfg(windows)]
        let mut hang_cmd = make_shell_cmd("Start-Sleep -Seconds 30");
        let t0 = Instant::now();
        let res_timeout = run_command_bounded(
            &mut hang_cmd,
            Duration::from_millis(220),
            None,
            MAX_SUBPROCESS_STDOUT_BYTES,
            MAX_SUBPROCESS_STDERR_BYTES,
        );
        assert_eq!(res_timeout.unwrap_err(), "subprocess_timeout");
        assert!(t0.elapsed() < Duration::from_secs(3));

        // 2) Cooperative cancel (stop / account switch / app exit) interrupts hung subprocess quickly.
        let cancel = Arc::new(AtomicBool::new(false));
        let cancel_trigger = Arc::clone(&cancel);
        let flipper = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            cancel_trigger.store(true, Ordering::Release);
        });
        #[cfg(unix)]
        let mut cancel_cmd = make_shell_cmd("sleep 30");
        #[cfg(windows)]
        let mut cancel_cmd = make_shell_cmd("Start-Sleep -Seconds 30");
        let t1 = Instant::now();
        let res_cancel = run_command_bounded(
            &mut cancel_cmd,
            Duration::from_secs(10),
            Some(&cancel),
            MAX_SUBPROCESS_STDOUT_BYTES,
            MAX_SUBPROCESS_STDERR_BYTES,
        );
        let _ = flipper.join();
        assert_eq!(res_cancel.unwrap_err(), "subprocess_cancelled");
        assert!(t1.elapsed() < Duration::from_secs(3));

        // 3) Over-pipe-capacity stdout (> 256 KiB) + stderr (> 80 KiB) drains concurrently with no deadlock.
        #[cfg(unix)]
        let mut big_cmd = make_shell_cmd(
            "dd if=/dev/zero bs=1024 count=256 2>/dev/null | tr '\\0' 'A'; dd if=/dev/zero bs=1024 count=80 2>/dev/null | tr '\\0' 'E' >&2",
        );
        #[cfg(windows)]
        let mut big_cmd = make_shell_cmd(
            "[Console]::Out.Write(('A' * 262144)); [Console]::Error.Write(('E' * 81920))",
        );
        let out = run_command_bounded(
            &mut big_cmd,
            Duration::from_secs(5),
            None,
            MAX_SUBPROCESS_STDOUT_BYTES,
            MAX_SUBPROCESS_STDERR_BYTES,
        )
        .expect("concurrent pipe draining must prevent pipe-full false timeout");
        assert!(out.status.success());
        assert_eq!(out.stdout.len(), 262_144);
        assert!(!out.stdout_truncated);
        assert_eq!(out.stderr.len(), MAX_SUBPROCESS_STDERR_BYTES);
        assert!(out.stderr_truncated);
    }

    #[test]
    fn parse_slot_quantity_handles_shard_patterns_and_cjk_no_space() {
        assert_eq!(parse_slot_quantity("HEIRLOOM SHARDS x50"), 50);
        assert_eq!(parse_slot_quantity("HEIRLOOM SHARDS × 50"), 50);
        assert_eq!(parse_slot_quantity("50 Heirloom Shards"), 50);
        assert_eq!(parse_slot_quantity("传家宝碎片×50"), 50);
        assert_eq!(parse_slot_quantity("传家宝碎片x50"), 50);
        assert_eq!(parse_slot_quantity("傳家寶碎片×50"), 50);
        assert_eq!(parse_slot_quantity("50 传家宝碎片"), 50);
        assert_eq!(parse_slot_quantity("Apex50 Skin"), 1);
        assert_eq!(parse_slot_quantity("HEIRLOOM SHARDS"), 1);
    }

    #[test]
    fn offline_spectral_template_matches_pcm_parity_and_blocks_auto_install() {
        let n = (FP_SAMPLE_RATE as f32 * 0.8) as usize;
        let cue: Vec<f32> = (0..n)
            .map(|i| {
                let t = (i as f32) / (FP_SAMPLE_RATE as f32);
                let f1 = if t < 0.35 { 440.0 } else { 880.0 };
                let f2 = if t < 0.35 { 660.0 } else { 1320.0 };
                0.65 * (0.55 * (2.0 * std::f32::consts::PI * f1 * t).sin()
                    + 0.45 * (2.0 * std::f32::consts::PI * f2 * t).sin())
            })
            .collect();
        let tpl_from_pcm = extract_pack_audio_template(&cue, "pcm-cue");
        let mut frame_vecs = Vec::with_capacity(tpl_from_pcm.frames);
        for chunk in tpl_from_pcm.data.chunks_exact(FP_BANDS) {
            let mut arr = [0.0f32; FP_BANDS];
            arr.copy_from_slice(chunk);
            frame_vecs.push(arr);
        }
        let tpl_from_frames = PackAudioTemplate::from_spectral_frames("spectral-cue", &frame_vecs, true);
        assert!(tpl_from_frames.is_valid());
        assert_eq!(tpl_from_frames.frames, tpl_from_pcm.frames);
        assert_eq!(tpl_from_frames.data, tpl_from_pcm.data);

        let mut m_pcm = PackSpectralMatcher::new(tpl_from_pcm.clone(), 68).unwrap();
        let mut m_spec = PackSpectralMatcher::new(tpl_from_frames, 68).unwrap();
        let (hit_pcm, pct_pcm, anchor_pcm) = m_pcm.push_pcm_16k(&cue, 1000);
        let (hit_spec, pct_spec, anchor_spec) = m_spec.push_spectral_frames(&tpl_from_pcm.data, 1000);
        assert!(hit_pcm && hit_spec && anchor_pcm.is_some() && anchor_spec.is_some());
        assert!(pct_pcm >= 95 && pct_spec >= 95);
        let (dup_hit, _, dup_anchor) = m_spec.push_spectral_frames(&tpl_from_pcm.data, 1300);
        assert!(dup_hit && dup_anchor.is_none());

        // Unverified offline candidate fixtures must never be auto-loaded from an empty app dir.
        let empty_dir = std::env::temp_dir().join(format!("xsg_pack_empty_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&empty_dir);
        let res = probe_local_resources(&empty_dir, None);
        for label in ["UNVERIFIED", "verified"] {
            let mut template = tpl_from_pcm.clone();
            template.label = label.to_string();
            let raw = serde_json::to_vec(&template).unwrap();
            std::fs::write(empty_dir.join("pack_audio_template.json"), raw).unwrap();
            assert!(probe_local_resources(&empty_dir, None).template.is_none());
        }
        let _ = std::fs::remove_dir_all(&empty_dir);
        assert!(res.template.is_none());
    }

    #[test]
    fn p1_progressive_shards_empty_ocr_and_timed_identical_second_opening() {
        let target = verified_target();
        let raw = r#"[
            {"box":[[760,40],[1160,40],[1160,90],[760,90]],"text":"APEX PACK","score":1},
            {"box":[[240,480],[480,480],[480,520],[240,520]],"text":"传家宝碎片x50","score":1},
            {"box":[[840,480],[1080,480],[1080,520],[840,520]],"text":"传家宝碎片x50","score":1},
            {"box":[[1420,480],[1680,480],[1680,520],[1420,520]],"text":"传家宝碎片x50","score":1}
        ]"#;
        let boxes = parse_rapidocr_json(raw, 1920, 1080);
        let frame = |ms: i64, items: &[NormalizedOcrBox]| {
            let sig = compute_frame_visual_signature_for_size(b"", items, 1920, 1080);
            map_ocr_boxes_to_frame(ms as u32, ms, format!("2026-12-30T04:00:0{}Z", ms / 1000),
                &target, target.hwnd, 1920, 1080, 4096, sig, items, PackSource::Level)
        };
        for second in [false, true] {
            let mut machine = BoundedPackCaptureMachine::new();
            assert!(machine.arm(true, true, true, Some(target.clone()), "p1").available);
            assert_eq!(machine.on_audio_candidate("first", 1000), Ok(true));
            for (ms, n) in [(1100, 2), (1200, 2), (1300, 3), (1400, 3), (1600, 4), (1700, 4)] {
                assert!(machine.on_frame(frame(ms, &boxes[..n])).0);
            }
            if second {
                assert_eq!(machine.on_audio_candidate("second", 2000), Ok(true));
            }
            assert!(machine.on_frame(frame(2100, &[])).0);
            assert!(machine.on_frame(frame(2200, &boxes)).0);
            assert!(machine.on_frame(frame(2300, &boxes)).0);
            let seg = machine.tick(8000).unwrap();
            let mut rec = PackBatchReconciler::new();
            let mut conn = Connection::open_in_memory().unwrap();
            crate::db::init_schema(&mut conn).unwrap();
            let (rows, projection) = rec.commit_segment_to_ledger(&mut conn, &seg).unwrap();
            let expected = if second { 2 } else { 1 };
            assert_eq!(rows.len(), expected);
            assert_eq!(rows[0].event.status, OpeningStatus::Confirmed);
            assert_eq!(projection.unwrap().hits.len(), 1);
            assert_eq!(rows[0].event.slots.len(), 3);
            assert_eq!(rows[0].event.audio_anchor_ids, vec!["first".to_string()]);
            if second {
                assert_ne!(rows[0].event.opening_id, rows[1].event.opening_id);
                assert_eq!(rows[1].event.status, OpeningStatus::PendingReview);
                assert_eq!(rows[1].event.heirloom_reward, HeirloomRewardKind::UnknownAttribution);
                assert_eq!(rows[1].event.audio_anchor_ids, vec!["second".to_string()]);
                let mut early = seg.clone();
                early.audio_anchor_ms[1] = 1600;
                let ambiguous = PackBatchReconciler::new().build_openings(&early);
                assert_eq!(ambiguous[1].status, OpeningStatus::PendingReview);
            }
            assert!(rec.build_openings(&seg).is_empty());
            // No averaging across boxes in a slot, slots, or the title.
            for (idx, score) in [(0, 0.1), (1, 0.3), (2, 0.74999), (3, 0.75)] {
                let mut evidence = boxes.clone();
                evidence[idx].confidence = score;
                let mut extra = boxes[1].clone();
                extra.text = "x50".to_string();
                evidence.push(extra);
                let mut single = seg.clone();
                single.frames = vec![frame(1200, &evidence)];
                let inputs = PackBatchReconciler::new().build_openings(&single);
                assert_eq!(inputs[0].confidence, score);
                if score < DEFAULT_MIN_VISUAL_CONFIDENCE {
                    assert_eq!(inputs[0].status, OpeningStatus::PendingReview);
                    assert_eq!(inputs[0].heirloom_reward, HeirloomRewardKind::UnknownAttribution);
                } else {
                    assert_eq!(inputs[0].status, OpeningStatus::Confirmed);
                }
            }
            let mut title = boxes[0].clone();
            title.text = "OPENING APEX PACK".to_string();
            assert_eq!(frame(2000, &[title]).screen_kind, FrameScreenKind::PackAnimation);
        }
    }

    #[test]
    fn red_shards_three_slots_counts_single_pack_and_never_forges_legendary() {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&mut conn).unwrap();
        pack_ledger::set_manual_baseline(&mut conn, "steam-765611980001", 499, None).unwrap();

        let mut machine = BoundedPackCaptureMachine::new();
        assert!(machine.arm(true, true, true, Some(verified_target()), "sess-red-1230").available);
        let mut rec = PackBatchReconciler::for_session("steam-765611980001", "sess-red-1230");

        // 1) Audio trigger alone without visual frames counts 0 packs.
        assert_eq!(machine.on_audio_candidate("aud-only", 1000), Ok(true));
        let empty_seg = machine.tick(1000 + CAPTURE_WINDOW_MS).expect("seals empty window");
        let (empty_res, _) = rec.commit_segment_to_ledger(&mut conn, &empty_seg).unwrap();
        assert_eq!(empty_res.len(), 0);

        // 2) Three-slot red heirloom shards reveal belongs to ONE pack (never 3).
        assert_eq!(machine.on_audio_candidate("aud-red-shards", 10_000), Ok(true));
        let t = verified_target();
        let red_json = r#"[
            {"box":[[760,40],[1160,40],[1160,90],[760,90]],"text":"APEX PACK","score":0.98},
            {"box":[[240,480],[480,480],[480,520],[240,520]],"text":"传家宝碎片x50","score":0.97},
            {"box":[[840,480],[1080,480],[1080,520],[840,520]],"text":"传家宝碎片x50","score":0.98},
            {"box":[[1420,480],[1680,480],[1680,520],[1420,520]],"text":"传家宝碎片x50","score":0.99}
        ]"#;
        let boxes = parse_rapidocr_json(red_json, 1920, 1080);
        let sig = compute_frame_visual_signature_for_size(b"png-red", &boxes, 1920, 1080);
        for (i, ts) in [(1, 10_400), (2, 10_500), (3, 10_600)] {
            let obs = map_ocr_boxes_to_frame(
                i,
                ts,
                "2026-12-30T04:00:10Z".to_string(),
                &t,
                t.hwnd,
                1920,
                1080,
                4096,
                sig.clone(),
                &boxes,
                PackSource::Purchased,
            );
            let (kept, _) = machine.on_frame(obs);
            assert!(kept);
        }
        let red_seg = machine.tick(10_000 + CAPTURE_WINDOW_MS).expect("seals red window");
        let (red_res, proj_opt) = rec.commit_segment_to_ledger(&mut conn, &red_seg).unwrap();
        assert_eq!(red_res.len(), 1);
        assert_eq!(red_res[0].event.actual_opened, 1);
        assert_eq!(red_res[0].event.slots.len(), 3);
        assert_eq!(red_res[0].event.heirloom_reward, HeirloomRewardKind::ConfirmedNormalPackShards);
        let proj = proj_opt.unwrap();
        assert_eq!(proj.hits.len(), 1);
        assert_eq!(proj.hits[0].pack_number_in_cycle, 500);
        assert_eq!(proj.pity_count, 0);

        // 3) Unconfirmed bright flash without legendary text must NEVER fabricate Legendary/Gold.
        let flash_json = r#"[
            {"box":[[760,40],[1160,40],[1160,90],[760,90]],"text":"APEX PACK","score":0.95},
            {"box":[[240,480],[480,480],[480,520],[240,520]],"text":"Bright Flash Item","score":0.62}
        ]"#;
        let flash_boxes = parse_rapidocr_json(flash_json, 1920, 1080);
        let flash_frame = map_ocr_boxes_to_frame(
            4,
            20_200,
            "2026-12-30T04:00:20Z".to_string(),
            &t,
            t.hwnd,
            1920,
            1080,
            4096,
            "sig-flash-24s".to_string(),
            &flash_boxes,
            PackSource::Unknown,
        );
        assert_eq!(flash_frame.slots.len(), 1);
        assert_eq!(flash_frame.slots[0].rarity, PackRarity::Unknown);
        assert_ne!(flash_frame.slots[0].rarity, PackRarity::Legendary);
    }

    #[test]
    fn p1_non_result_window_and_independent_boundary_helpers() {
        assert_eq!(note_non_result_window(None, -1, NON_RESULT_MAX_STEP_MS), None);
        assert_eq!(note_non_result_window(None, 1000, 0), None);
        assert_eq!(note_non_result_window(None, 1000, -10), None);

        let mut w = None;
        for t in [1900, 2000, 2100, 2200, 2300, 2400] {
            w = note_non_result_window(w, t, NON_RESULT_MAX_STEP_MS);
        }
        assert_eq!(w, Some((1900, 2400)));
        assert!(has_independent_pack_boundary(false, Some(1900), Some(2400), 2500));
        assert!(has_independent_pack_boundary(false, Some(1900), Some(2400), 2550));
        assert!(!has_independent_pack_boundary(false, Some(1900), Some(2400), 2551));
        assert!(!has_independent_pack_boundary(false, Some(1900), Some(2400), 2400));
        assert!(!has_independent_pack_boundary(false, Some(1901), Some(2400), 2500));
        assert!(!has_independent_pack_boundary(false, Some(0), Some(500), i64::MAX));
        assert!(has_independent_pack_boundary(false, Some(i64::MAX - 650), Some(i64::MAX - 150), i64::MAX));
        assert!(!has_independent_pack_boundary(false, Some(1900), Some(2300), 2400));
        assert!(!has_independent_pack_boundary(false, Some(1900), Some(2600), 2500));
        assert!(has_independent_pack_boundary(true, None, None, 1000));
        assert!(!has_independent_pack_boundary(false, None, None, 1000));

        // Time jump > 150ms resets the continuous non-result window.
        let jumped = note_non_result_window(w, 2600, NON_RESULT_MAX_STEP_MS);
        assert_eq!(jumped, Some((2600, 2600)));
        // Out-of-order timestamp also resets.
        let reversed = note_non_result_window(jumped, 2500, NON_RESULT_MAX_STEP_MS);
        assert_eq!(reversed, Some((2500, 2500)));
        // Overflow-safe boundary check.
        assert_eq!(note_non_result_window(Some((0, i64::MAX)), i64::MAX, NON_RESULT_MAX_STEP_MS), Some((0, i64::MAX)));
    }

    const A: [&str; 3] = ["Skin A", "Skin B", "Skin C"];
    const AH: [&str; 3] = ["Skin A", "Skin B hover info", "Skin C"];
    const SH: [&str; 3] = ["传家宝碎片x50", "传家宝碎片x50", "传家宝碎片x50"];
    const SH_TYPO: [&str; 3] = ["传家宝碎片x50", "传家宝碎片x5O", "传家宝碎片x50"];
    const NONE: [&str; 3] = ["", "", ""];

    fn make_seg(
        seg_id: &str,
        sess: &str,
        start: i64,
        end: i64,
        aud: (&str, i64),
        frames: Vec<FrameObservation>,
    ) -> SealedSegment {
        let target = verified_target();
        SealedSegment {
            segment_id: seg_id.to_string(),
            session_id: sess.to_string(),
            capture_epoch: 1,
            account_id: target.account_id.clone(),
            pid: target.pid,
            hwnd: target.hwnd,
            started_at_ms: start,
            ended_at_ms: end,
            seal_reason: SealReason::WindowElapsed,
            audio_anchor_ids: vec![aud.0.to_string()],
            audio_anchor_ms: vec![aud.1],
            total_bytes: frames.iter().map(|f| f.byte_size).sum(),
            frames,
            dropped_frames: 0,
            incomplete: false,
            overlap_from_segment_id: None,
        }
    }

    fn make_obs(ms: i64, header: &str, items: [&str; 3]) -> FrameObservation {
        let target = verified_target();
        let make_boxes = |header: &str, items: [&str; 3]| -> Vec<NormalizedOcrBox> {
            let mut out = Vec::new();
            if !header.is_empty() {
                out.push(NormalizedOcrBox {
                    text: header.to_string(),
                    confidence: 0.98,
                    cx: 0.50,
                    cy: 0.06,
                    rect: NormalizedRect { x: 0.35, y: 0.04, w: 0.30, h: 0.04 },
                });
            }
            let slot_cxs = [0.20f32, 0.50f32, 0.80f32];
            for (i, text) in items.iter().enumerate() {
                if !text.is_empty() {
                    out.push(NormalizedOcrBox {
                        text: (*text).to_string(),
                        confidence: 0.98,
                        cx: slot_cxs[i],
                        cy: 0.50,
                        rect: NormalizedRect { x: slot_cxs[i] - 0.06, y: 0.48, w: 0.12, h: 0.04 },
                    });
                }
            }
            out
        };
        let boxes = make_boxes(header, items);
        let sig = compute_frame_visual_signature_for_size(b"", &boxes, 1920, 1080);
        map_ocr_boxes_to_frame(
            ms as u32,
            ms,
            format!("2026-12-30T05:00:{:02}Z", (ms / 1000) % 60),
            &target,
            target.hwnd,
            1920,
            1080,
            4096,
            sig,
            &boxes,
            PackSource::Level,
        )
    }

    #[test]
    fn p1_adversarial_duplicate_counting_and_positive_boundaries() {
        let target = verified_target();
        #[derive(Clone, Copy)]
        enum Step<'a> {
            Audio(&'a str, i64),
            Frame(i64, &'a str, [&'a str; 3]),
            Range(i64, i64, &'a str, [&'a str; 3]),
        }

        let run_case = |sess: &str, steps: &[Step<'_>]| -> (usize, usize, usize, i64, Vec<String>) {
            let mut conn = Connection::open_in_memory().unwrap();
            crate::db::init_schema(&mut conn).unwrap();
            pack_ledger::set_manual_baseline(&mut conn, &target.account_id, 100, None).unwrap();
            let mut machine = BoundedPackCaptureMachine::new();
            assert!(machine.arm(true, true, true, Some(target.clone()), sess).available);
            for step in steps {
                match *step {
                    Step::Audio(id, ms) => {
                        assert_eq!(machine.on_audio_candidate(id, ms), Ok(true));
                    }
                    Step::Frame(ms, hdr, items) => {
                        assert!(machine.on_frame(make_obs(ms, hdr, items)).0);
                    }
                    Step::Range(start, end, hdr, items) => {
                        let mut t = start;
                        while t <= end {
                            assert!(machine.on_frame(make_obs(t, hdr, items)).0);
                            t += 100;
                        }
                    }
                }
            }
            let seg = machine.tick(20_000).expect("segment seals");
            let mut rec = PackBatchReconciler::for_session(&target.account_id, sess);
            let (rows, proj) = rec.commit_segment_to_ledger(&mut conn, &seg).unwrap();
            let confirmed = rows.iter().filter(|r| r.event.status == OpeningStatus::Confirmed).count();
            let pending = rows.iter().filter(|r| r.event.status == OpeningStatus::PendingReview).count();
            let confirmed_ids = rows
                .iter()
                .filter(|r| r.event.status == OpeningStatus::Confirmed)
                .map(|r| r.event.opening_id.clone())
                .collect();
            let p = proj.unwrap();
            (confirmed, pending, p.hits.len(), p.pity_count, confirmed_ids)
        };

        // C1: Normal progressive 1->2->3 reveal counts once.
        let (c, p, h, pity, _) = run_case("c1", &[
            Step::Audio("a1", 1000),
            Step::Range(1100, 1300, "APEX PACK", ["Skin A", "", ""]),
            Step::Range(1400, 1600, "APEX PACK", ["Skin A", "Skin B", ""]),
            Step::Range(1700, 2400, "APEX PACK", A),
        ]);
        assert_eq!((c, p, h, pity), (1, 0, 0, 101));

        // C2: Hover without second sound -> 0 Confirmed, 1 PendingReview.
        let (c, p, h, pity, _) = run_case("c2", &[
            Step::Audio("a1", 1000),
            Step::Range(1100, 1600, "APEX PACK", A),
            Step::Range(1700, 2000, "APEX PACK", AH),
            Step::Range(2100, 2400, "APEX PACK", A),
        ]);
        assert_eq!((c, p, h, pity), (0, 1, 0, 100));

        // S3: Hover + second sound -> never confirm 2nd box.
        let (c, p, h, pity, _) = run_case("s3", &[
            Step::Audio("a1", 1000),
            Step::Range(1100, 1800, "APEX PACK", A),
            Step::Audio("a2", 2500),
            Step::Range(2500, 3000, "APEX PACK", AH),
        ]);
        assert_eq!((c, p, h, pity), (1, 1, 0, 101));

        // S4: Repeated hover + sounds -> never confirm 2nd/3rd box.
        let (c, p, h, pity, _) = run_case("s4", &[
            Step::Audio("a1", 1000),
            Step::Range(1100, 1800, "APEX PACK", A),
            Step::Audio("a2", 2500),
            Step::Range(2500, 3000, "APEX PACK", AH),
            Step::Audio("a3", 3300),
            Step::Range(3300, 3800, "APEX PACK", A),
        ]);
        assert_eq!((c, p, h, pity), (1, 2, 0, 101));

        // S5: Single empty OCR frame + second sound -> never confirm 2nd box.
        let (c, p, h, pity, _) = run_case("s5", &[
            Step::Audio("a1", 1000),
            Step::Range(1100, 1800, "APEX PACK", A),
            Step::Frame(1900, "", NONE),
            Step::Audio("a2", 2000),
            Step::Range(2000, 2700, "APEX PACK", A),
        ]);
        assert_eq!((c, p, h, pity), (1, 1, 0, 101));

        // S6: Shard box + single empty OCR frame + second sound -> hits MUST stay 1.
        let (c, p, h, pity, _) = run_case("s6", &[
            Step::Audio("a1", 1000),
            Step::Range(1100, 1800, "APEX PACK", SH),
            Step::Frame(1900, "", NONE),
            Step::Audio("a2", 2000),
            Step::Range(2000, 2700, "APEX PACK", SH),
        ]);
        assert_eq!((c, p, h, pity), (1, 1, 1, 0));

        // S7: Shard box + OCR typo (0->O) + second sound -> hits MUST stay 1.
        let (c, p, h, pity, _) = run_case("s7", &[
            Step::Audio("a1", 1000),
            Step::Range(1100, 1800, "APEX PACK", SH),
            Step::Audio("a2", 2500),
            Step::Range(2500, 3000, "APEX PACK", SH_TYPO),
        ]);
        assert_eq!((c, p, h, pity), (1, 1, 1, 0));

        // U1: Same screen + second sound without gap/change -> 1 Confirmed.
        let (c, p, h, pity, _) = run_case("u1", &[
            Step::Audio("a1", 1000),
            Step::Range(1100, 1800, "APEX PACK", A),
            Step::Audio("a2", 2500),
            Step::Range(2500, 3200, "APEX PACK", A),
        ]);
        assert_eq!((c, p, h, pity), (1, 0, 0, 101));

        // Positive P1a: Two identical normal boxes separated by explicit PackAnimation -> 2 Confirmed.
        let (c, p, h, pity, ids) = run_case("p1a", &[
            Step::Audio("a1", 1000),
            Step::Range(1100, 1600, "APEX PACK", A),
            Step::Frame(1800, "OPENING APEX PACK", NONE),
            Step::Audio("a2", 1900),
            Step::Range(2000, 2500, "APEX PACK", A),
        ]);
        assert_eq!((c, p, h, pity), (2, 0, 0, 102));
        assert_eq!(ids.len(), 2);
        assert_ne!(ids[0], ids[1]);

        // Positive P1b: Two identical shard boxes separated by explicit PackAnimation -> 2 hits.
        let (c, p, h, pity, ids) = run_case("p1b", &[
            Step::Audio("a1", 1000),
            Step::Range(1100, 1600, "APEX PACK", SH),
            Step::Frame(1800, "OPENING APEX PACK", NONE),
            Step::Audio("a2", 1900),
            Step::Range(2000, 2500, "APEX PACK", SH),
        ]);
        assert_eq!((c, p, h, pity), (2, 0, 2, 0));
        assert_eq!(ids.len(), 2);
        assert_ne!(ids[0], ids[1]);

        // Positive P2: Continuous >= 500ms non-result frames (1900..=2400) -> 2 Confirmed.
        let (c, p, h, pity, ids) = run_case("p2", &[
            Step::Audio("a1", 1000),
            Step::Range(1100, 1800, "APEX PACK", A),
            Step::Range(1900, 2400, "STORE", NONE),
            Step::Audio("a2", 2500),
            Step::Range(2500, 3000, "APEX PACK", A),
        ]);
        assert_eq!((c, p, h, pity), (2, 0, 0, 102));
        assert_eq!(ids.len(), 2);
        assert_ne!(ids[0], ids[1]);

        // Negative P3: Time-jump non-result gap (1900 -> 2400, step 500ms > 150ms) -> rejected.
        let (c, p, h, pity, _) = run_case("p3", &[
            Step::Audio("a1", 1000),
            Step::Range(1100, 1800, "APEX PACK", A),
            Step::Frame(1900, "STORE", NONE),
            Step::Frame(2400, "STORE", NONE),
            Step::Audio("a2", 2500),
            Step::Range(2500, 3000, "APEX PACK", A),
        ]);
        assert_eq!((c, p, h, pity), (1, 1, 0, 101));

        // Non-pollution P5: Box 1 (Confirmed) -> hover (PendingReview) -> PackAnimation -> Box 2 (A, Confirmed).
        let (c, p, h, pity, ids) = run_case("p5", &[
            Step::Audio("a1", 1000),
            Step::Range(1100, 1700, "APEX PACK", A),
            Step::Audio("a2", 2000),
            Step::Range(2000, 2300, "APEX PACK", AH),
            Step::Frame(2500, "OPENING APEX PACK", NONE),
            Step::Audio("a3", 2700),
            Step::Range(2800, 3300, "APEX PACK", A),
        ]);
        assert_eq!((c, p, h, pity), (2, 1, 0, 102));
        assert_eq!(ids.len(), 2);
        assert_ne!(ids[0], ids[1]);

        // P4a: cross-segment single empty frame.
        {
            let mut conn = Connection::open_in_memory().unwrap();
            crate::db::init_schema(&mut conn).unwrap();
            pack_ledger::set_manual_baseline(&mut conn, &target.account_id, 100, None).unwrap();
            let mut rec = PackBatchReconciler::for_session(&target.account_id, "p4a");
            let seg1 = make_seg("s1", "p4a", 1000, 2000, ("a1", 1000), vec![
                make_obs(1100, "APEX PACK", A),
                make_obs(1200, "APEX PACK", A),
                make_obs(1900, "", NONE),
            ]);
            let seg2 = make_seg("s2", "p4a", 2000, 3000, ("a2", 2000), vec![
                make_obs(2100, "APEX PACK", A),
                make_obs(2200, "APEX PACK", A),
            ]);
            let (r1, _) = rec.commit_segment_to_ledger(&mut conn, &seg1).unwrap();
            let (r2, p2) = rec.commit_segment_to_ledger(&mut conn, &seg2).unwrap();
            assert_eq!(r1.len(), 1);
            assert_eq!(r1[0].event.status, OpeningStatus::Confirmed);
            assert!(r2.iter().all(|r| r.event.status == OpeningStatus::PendingReview));
            let proj = p2.unwrap_or_else(|| pack_ledger::get_account_projection(&mut conn, &target.account_id).unwrap());
            assert_eq!(proj.pity_count, 101);
        }

        // P4b: cross-segment continuous 500ms non-result (1800..=2300).
        {
            let mut conn = Connection::open_in_memory().unwrap();
            crate::db::init_schema(&mut conn).unwrap();
            pack_ledger::set_manual_baseline(&mut conn, &target.account_id, 100, None).unwrap();
            let mut rec = PackBatchReconciler::for_session(&target.account_id, "p4b");
            let seg1 = make_seg("s1", "p4b", 1000, 2100, ("a1", 1000), vec![
                make_obs(1100, "APEX PACK", A),
                make_obs(1700, "APEX PACK", A),
                make_obs(1800, "STORE", NONE),
                make_obs(1900, "STORE", NONE),
                make_obs(2000, "STORE", NONE),
            ]);
            let seg2 = make_seg("s2", "p4b", 2100, 3000, ("a2", 2400), vec![
                make_obs(2100, "STORE", NONE),
                make_obs(2200, "STORE", NONE),
                make_obs(2300, "STORE", NONE),
                make_obs(2400, "APEX PACK", A),
                make_obs(2500, "APEX PACK", A),
            ]);
            let (r1, _) = rec.commit_segment_to_ledger(&mut conn, &seg1).unwrap();
            let (r2, p2) = rec.commit_segment_to_ledger(&mut conn, &seg2).unwrap();
            assert_eq!(r1.len(), 1);
            assert_eq!(r2.len(), 1);
            assert_eq!(r1[0].event.status, OpeningStatus::Confirmed);
            assert_eq!(r2[0].event.status, OpeningStatus::Confirmed);
            assert_ne!(r1[0].event.opening_id, r2[0].event.opening_id);
            assert_eq!(p2.unwrap().pity_count, 102);
        }

        // P4c: cross-segment hover A -> AH without boundary -> 2nd is PendingReview.
        {
            let mut conn = Connection::open_in_memory().unwrap();
            crate::db::init_schema(&mut conn).unwrap();
            pack_ledger::set_manual_baseline(&mut conn, &target.account_id, 100, None).unwrap();
            let mut rec = PackBatchReconciler::for_session(&target.account_id, "p4c");
            let seg1 = make_seg("s1", "p4c", 1000, 2000, ("a1", 1000), vec![
                make_obs(1100, "APEX PACK", A),
                make_obs(1700, "APEX PACK", A),
            ]);
            let seg2 = make_seg("s2", "p4c", 2500, 3500, ("a2", 2500), vec![
                make_obs(2500, "APEX PACK", AH),
                make_obs(2600, "APEX PACK", AH),
            ]);
            let (r1, _) = rec.commit_segment_to_ledger(&mut conn, &seg1).unwrap();
            let baseline = rec.clone();
            let (r2, p2) = rec.commit_segment_to_ledger(&mut conn, &seg2).unwrap();
            assert_eq!(r1.len(), 1);
            assert_eq!(r1[0].event.status, OpeningStatus::Confirmed);
            assert_eq!(r2.len(), 1);
            assert_eq!(r2[0].event.status, OpeningStatus::PendingReview);
            assert_eq!(p2.unwrap().pity_count, 101);
            assert_eq!(r2[0].event.effective_counted, 0);
            assert_eq!(rec.last_settled_sig, baseline.last_settled_sig);
            assert_eq!(rec.last_settled_opening_id, baseline.last_settled_opening_id);
            assert_eq!(rec.last_settled_at_ms, baseline.last_settled_at_ms);
            assert!(rec.build_openings(&seg2).is_empty());

            // A reappears in overlap after pending AH. Only the subsequent animation
            // authorizes counting A again, even when the animation ends a segment.
            let mut seg3 = make_seg("s3", "p4c", 3500, 3900, ("a3", 3500), vec![
                make_obs(3600, "APEX PACK", A),
                make_obs(3800, "OPENING APEX PACK", NONE),
            ]);
            seg3.overlap_from_segment_id = Some("s2".to_string());
            assert!(rec.commit_segment_to_ledger(&mut conn, &seg3).unwrap().0.is_empty());
            let seg4 = make_seg("s4", "p4c", 3900, 4600, ("a4", 4000), vec![
                make_obs(4100, "APEX PACK", A),
            ]);
            let (r4, p4) = rec.commit_segment_to_ledger(&mut conn, &seg4).unwrap();
            assert_eq!(r4.len(), 1);
            assert_eq!(r4[0].event.status, OpeningStatus::Confirmed);
            assert_ne!(r4[0].event.opening_id, r1[0].event.opening_id);
            assert_ne!(r4[0].event.opening_id, r2[0].event.opening_id);
            let proj = p4.unwrap();
            assert_eq!(proj.post_baseline_actual_opened, 2);
            assert_eq!(proj.pending_review_count, 1);
            assert_eq!(proj.pity_count, 102);
        }
    }

    #[test]
    fn p1_p4d_rollover_hover_must_not_confirm() {
        let target = verified_target();
        // P4d: HardCap overlap A + stable hover AH + subsequent audio is still not an independent box.
        {
            let mut conn = Connection::open_in_memory().unwrap();
            crate::db::init_schema(&mut conn).unwrap();
            pack_ledger::set_manual_baseline(&mut conn, &target.account_id, 100, None).unwrap();
            let mut rec = PackBatchReconciler::for_session(&target.account_id, "p4d");
            let mut seg1 = make_seg("s1", "p4d", 1000, 13000, ("a1", 1000), vec![
                make_obs(12800, "APEX PACK", A),
            ]);
            seg1.seal_reason = SealReason::HardCap12s;
            let mut seg2 = make_seg("s2", "p4d", 13000, 15000, ("a2", 13000), vec![
                make_obs(13100, "APEX PACK", A),
                make_obs(13500, "APEX PACK", AH),
                make_obs(13600, "APEX PACK", AH),
            ]);
            seg2.overlap_from_segment_id = Some("s1".to_string());
            let (r1, _) = rec.commit_segment_to_ledger(&mut conn, &seg1).unwrap();
            let (r2, p2) = rec.commit_segment_to_ledger(&mut conn, &seg2).unwrap();
            assert_eq!(r1[0].event.status, OpeningStatus::Confirmed);
            assert!(r2.iter().all(|r| r.event.status == OpeningStatus::PendingReview), "P4d rollover hover must not confirm");
            let proj = p2.unwrap_or_else(|| pack_ledger::get_account_projection(&mut conn, &target.account_id).unwrap());
            assert_eq!(proj.pity_count, 101);
            assert_eq!(r2.len(), 1);
            assert_eq!(proj.post_baseline_actual_opened, 1);
            assert!(proj.hits.is_empty());
        }
    }

    #[test]
    fn p1_p4e_stale_window_must_not_confirm() {
        let target = verified_target();
        // P4e: an old non-result window must not bridge an unobserved gap to the next result.
        {
            let mut conn = Connection::open_in_memory().unwrap();
            crate::db::init_schema(&mut conn).unwrap();
            pack_ledger::set_manual_baseline(&mut conn, &target.account_id, 100, None).unwrap();
            let mut rec = PackBatchReconciler::for_session(&target.account_id, "p4e");
            let seg1 = make_seg("s1", "p4e", 1000, 2400, ("a1", 1000), vec![
                make_obs(1100, "APEX PACK", A),
                make_obs(1700, "APEX PACK", A),
                make_obs(1800, "", NONE),
                make_obs(1900, "", NONE),
                make_obs(2000, "", NONE),
                make_obs(2100, "", NONE),
                make_obs(2200, "", NONE),
                make_obs(2300, "", NONE),
            ]);
            let seg2 = make_seg("s2", "p4e", 5000, 6000, ("a2", 5000), vec![
                make_obs(5100, "APEX PACK", A),
                make_obs(5200, "APEX PACK", A),
            ]);
            let (r1, _) = rec.commit_segment_to_ledger(&mut conn, &seg1).unwrap();
            let (r2, p2) = rec.commit_segment_to_ledger(&mut conn, &seg2).unwrap();
            assert_eq!(r1[0].event.status, OpeningStatus::Confirmed);
            assert!(r2.iter().all(|r| r.event.status == OpeningStatus::PendingReview), "P4e stale window must not confirm");
            let proj = p2.unwrap_or_else(|| pack_ledger::get_account_projection(&mut conn, &target.account_id).unwrap());
            assert_eq!(proj.pity_count, 101);
            assert_eq!(r2.len(), 1);
            assert_eq!(proj.post_baseline_actual_opened, 1);
            assert!(proj.hits.is_empty());
        }
    }

    // Run the same observations through SQLite with and without a segment cut.
    fn commit_boundary_case(
        mut frames: Vec<FrameObservation>,
        results: Vec<FrameObservation>,
        split: bool,
    ) -> AccountPackProjection {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&mut conn).unwrap();
        let mut rec = PackBatchReconciler::new();
        let end = frames.last().unwrap().monotonic_ms;
        let next = results[0].monotonic_ms;
        let seg = if split {
            let first = make_seg("s1", "boundary", 1000, end, ("a1", 1000), frames);
            let (rows, _) = rec.commit_segment_to_ledger(&mut conn, &first).unwrap();
            assert_eq!(rows.len(), 1);
            assert_eq!(rows[0].event.status, OpeningStatus::Confirmed);
            make_seg("s2", "boundary", next, 6000, ("a2", next), results)
        } else {
            frames.extend(results);
            let mut all = make_seg("s1", "boundary", 1000, 6000, ("a1", 1000), frames);
            all.audio_anchor_ids.push("a2".to_string());
            all.audio_anchor_ms.push(next);
            all
        };
        rec.commit_segment_to_ledger(&mut conn, &seg).unwrap();
        pack_ledger::get_account_projection(&mut conn, &seg.account_id).unwrap()
    }

    #[test]
    fn p1_observed_window_must_reach_result_in_order() {
        // Repeat P4e with positively identified non-result frames as well as blank OCR.
        let mut frames = vec![make_obs(1700, "APEX PACK", A)];
        frames.extend((1800..=2300).step_by(100).map(|ms| make_obs(ms, "STORE", NONE)));
        for split in [false, true] {
            for (next, expected) in [(2450, 2), (2451, 1), (5100, 1), (2300, 1), (2250, 1)] {
                // A valid later result must not revive evidence after a reversed frame.
                let results = vec![
                    make_obs(next, "APEX PACK", A),
                    make_obs(next.max(2300) + 100, "APEX PACK", A),
                ];
                let proj = commit_boundary_case(frames.clone(), results, split);
                assert_eq!(proj.post_baseline_actual_opened, expected, "split={split} next={next}");
                assert_eq!(proj.pity_count, expected);
            }
        }
    }

    #[test]
    fn p1_missing_ocr_cannot_prove_a_second_shard_opening() {
        for kind in [FrameScreenKind::Unknown, FrameScreenKind::PackResult] {
            for split in [false, true] {
                let mut frames = vec![make_obs(1700, "APEX PACK", SH)];
                for ms in (1800..=2300).step_by(100) {
                    let mut missing = make_obs(ms, "", NONE);
                    assert_eq!(missing.screen_kind, FrameScreenKind::Unknown);
                    missing.screen_kind = kind;
                    assert_eq!(missing.slot_count(), 0);
                    frames.push(missing);
                }
                let results = vec![make_obs(2400, "APEX PACK", SH), make_obs(2500, "APEX PACK", SH)];
                let proj = commit_boundary_case(frames, results.clone(), split);
                assert_eq!(proj.post_baseline_actual_opened, 1);
                assert_eq!(proj.pity_count, 0);
                assert_eq!(proj.hits.len(), 1);

                // Missing OCR must also invalidate a complete, otherwise fresh window.
                let mut frames = vec![make_obs(1600, "APEX PACK", SH)];
                frames.extend((1750..=2250).step_by(100).map(|ms| make_obs(ms, "STORE", NONE)));
                let mut missing = make_obs(2325, "APEX PACK", NONE);
                missing.screen_kind = kind;
                frames.push(missing);
                let proj = commit_boundary_case(frames, results, split);
                assert_eq!(proj.post_baseline_actual_opened, 1);
                assert_eq!(proj.hits.len(), 1);
            }
        }
    }

    fn make_obs_with_footer(
        ms: i64,
        header: &str,
        items: [&str; 3],
        footer: &str,
    ) -> FrameObservation {
        let target = verified_target();
        let mut boxes = Vec::new();
        if !header.is_empty() {
            boxes.push(NormalizedOcrBox {
                text: header.to_string(),
                confidence: 0.98,
                cx: 0.50,
                cy: 0.06,
                rect: NormalizedRect { x: 0.35, y: 0.04, w: 0.30, h: 0.04 },
            });
        }
        let slot_cxs = [0.20f32, 0.50f32, 0.80f32];
        for (i, text) in items.iter().enumerate() {
            if !text.is_empty() {
                boxes.push(NormalizedOcrBox {
                    text: (*text).to_string(),
                    confidence: 0.98,
                    cx: slot_cxs[i],
                    cy: 0.50,
                    rect: NormalizedRect { x: slot_cxs[i] - 0.06, y: 0.48, w: 0.12, h: 0.04 },
                });
            }
        }
        if !footer.is_empty() {
            boxes.push(NormalizedOcrBox {
                text: footer.to_string(),
                confidence: 0.98,
                cx: 0.50,
                cy: 0.90,
                rect: NormalizedRect { x: 0.40, y: 0.88, w: 0.20, h: 0.04 },
            });
        }
        let sig = compute_frame_visual_signature_for_size(b"", &boxes, 1920, 1080);
        map_ocr_boxes_to_frame(
            ms as u32,
            ms,
            format!("2026-12-30T05:00:{:02}Z", (ms / 1000) % 60),
            &target,
            target.hwnd,
            1920,
            1080,
            4096,
            sig,
            &boxes,
            PackSource::Level,
        )
    }

    fn commit_boundary_summary(
        mut frames: Vec<FrameObservation>,
        results: Vec<FrameObservation>,
        split: bool,
    ) -> (usize, i64, AccountPackProjection) {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&mut conn).unwrap();
        let mut rec = PackBatchReconciler::new();
        let end = frames.last().unwrap().monotonic_ms;
        let next = results[0].monotonic_ms;
        let mut all_rows = Vec::new();
        let seg = if split {
            let first = make_seg("s1", "boundary", 1000, end, ("a1", 1000), frames);
            let (rows, _) = rec.commit_segment_to_ledger(&mut conn, &first).unwrap();
            assert_eq!(rows.len(), 1);
            assert_eq!(rows[0].event.status, OpeningStatus::Confirmed);
            all_rows.extend(rows);
            make_seg("s2", "boundary", next, 6000, ("a2", next), results)
        } else {
            frames.extend(results);
            let mut all = make_seg("s1", "boundary", 1000, 6000, ("a1", 1000), frames);
            all.audio_anchor_ids.push("a2".to_string());
            all.audio_anchor_ms.push(next);
            all
        };
        let (rows, _) = rec.commit_segment_to_ledger(&mut conn, &seg).unwrap();
        all_rows.extend(rows);
        let confirmed = all_rows
            .iter()
            .filter(|r| r.event.status == OpeningStatus::Confirmed)
            .count();
        let pending_effective_counted: i64 = all_rows
            .iter()
            .filter(|r| r.event.status == OpeningStatus::PendingReview)
            .map(|r| r.event.effective_counted as i64)
            .sum();
        let proj = pack_ledger::get_account_projection(&mut conn, &seg.account_id).unwrap();
        (confirmed, pending_effective_counted, proj)
    }

    #[test]
    fn p1_footer_non_result_words_with_three_slots_never_split_pack() {
        for footer in ["PREVIEW", "预览", "STORE"] {
            let mut frames = Vec::new();
            for ms in (1100..=1800).step_by(100) {
                frames.push(make_obs_with_footer(ms, "APEX PACK", SH, ""));
            }
            for ms in (1900..=2600).step_by(100) {
                let obs = make_obs_with_footer(ms, "APEX PACK", SH, footer);
                assert_eq!(obs.slot_count(), 3, "footer={footer} ms={ms}");
                assert_eq!(obs.screen_kind, FrameScreenKind::PackResult, "footer={footer} ms={ms}");
                frames.push(obs);
            }
            let results: Vec<_> = (2700..=3200)
                .step_by(100)
                .map(|ms| make_obs_with_footer(ms, "APEX PACK", SH, ""))
                .collect();
            for split in [false, true] {
                let (confirmed, pending_effective_counted, proj) =
                    commit_boundary_summary(frames.clone(), results.clone(), split);
                assert_eq!(confirmed, 1, "footer={footer} split={split}");
                assert_eq!(pending_effective_counted, 0, "footer={footer} split={split}");
                assert_eq!(proj.post_baseline_actual_opened, 1, "footer={footer} split={split}");
                assert_eq!(proj.hits.len(), 1, "footer={footer} split={split}");
                assert_eq!(proj.pity_count, 0, "footer={footer} split={split}");
            }
        }
    }

    #[test]
    fn p1_non_result_or_animation_frames_with_slots_cannot_form_boundary() {
        for kind in [
            FrameScreenKind::Store,
            FrameScreenKind::RewardPreview,
            FrameScreenKind::Wallet,
            FrameScreenKind::EventPage,
            FrameScreenKind::Lobby,
            FrameScreenKind::PackAnimation,
        ] {
            let mut frames: Vec<_> = (1100..=1800)
                .step_by(100)
                .map(|ms| make_obs(ms, "APEX PACK", SH))
                .collect();
            for ms in (1900..=2600).step_by(100) {
                let mut f = make_obs(ms, "APEX PACK", SH);
                f.screen_kind = kind;
                assert_eq!(f.slot_count(), 3);
                frames.push(f);
            }
            let results: Vec<_> = (2700..=3200)
                .step_by(100)
                .map(|ms| make_obs(ms, "APEX PACK", SH))
                .collect();
            for split in [false, true] {
                let (confirmed, pending_effective_counted, proj) =
                    commit_boundary_summary(frames.clone(), results.clone(), split);
                assert_eq!(confirmed, 1, "kind={kind:?} split={split}");
                assert_eq!(pending_effective_counted, 0, "kind={kind:?} split={split}");
                assert_eq!(proj.post_baseline_actual_opened, 1, "kind={kind:?} split={split}");
                assert_eq!(proj.hits.len(), 1, "kind={kind:?} split={split}");
                assert_eq!(proj.pity_count, 0, "kind={kind:?} split={split}");
            }
        }
    }

    #[test]
    fn p1_real_zero_slot_non_result_and_animation_boundaries_preserved() {
        for (header, expected_kind) in [
            ("STORE", FrameScreenKind::Store),
            ("WALLET", FrameScreenKind::Wallet),
        ] {
            for split in [false, true] {
                // Normal pack + real 0-slot non-result window (>= 500ms, step <= 150ms) -> 2 Confirmed.
                let mut frames = vec![make_obs(1700, "APEX PACK", A)];
                for ms in (1900..=2400).step_by(100) {
                    let obs = make_obs(ms, header, NONE);
                    assert_eq!(obs.slot_count(), 0);
                    assert_eq!(obs.screen_kind, expected_kind);
                    frames.push(obs);
                }
                let results = vec![make_obs(2500, "APEX PACK", A), make_obs(2600, "APEX PACK", A)];
                let (confirmed, pending_effective_counted, proj) =
                    commit_boundary_summary(frames, results, split);
                assert_eq!(confirmed, 2, "header={header} split={split}");
                assert_eq!(pending_effective_counted, 0, "header={header} split={split}");
                assert_eq!(proj.post_baseline_actual_opened, 2, "header={header} split={split}");
                assert_eq!(proj.pity_count, 2, "header={header} split={split}");
                assert!(proj.hits.is_empty(), "header={header} split={split}");

                // Heirloom shard pack + real 0-slot non-result window -> 2 Confirmed, 2 hits.
                let mut frames = vec![make_obs(1700, "APEX PACK", SH)];
                frames.extend((1900..=2400).step_by(100).map(|ms| make_obs(ms, header, NONE)));
                let results = vec![make_obs(2500, "APEX PACK", SH), make_obs(2600, "APEX PACK", SH)];
                let (confirmed, pending_effective_counted, proj) =
                    commit_boundary_summary(frames, results, split);
                assert_eq!(confirmed, 2, "shard header={header} split={split}");
                assert_eq!(pending_effective_counted, 0, "shard header={header} split={split}");
                assert_eq!(proj.post_baseline_actual_opened, 2, "shard header={header} split={split}");
                assert_eq!(proj.hits.len(), 2, "shard header={header} split={split}");
                assert_eq!(proj.pity_count, 0, "shard header={header} split={split}");
            }
        }

        // Sub-500ms Store, >150ms step Store, and 0-slot Unknown must stay 1 Confirmed.
        for split in [false, true] {
            let mut short_store = vec![make_obs(1700, "APEX PACK", SH)];
            short_store.extend((1900..=2300).step_by(100).map(|ms| make_obs(ms, "STORE", NONE)));
            let results = vec![make_obs(2400, "APEX PACK", SH), make_obs(2500, "APEX PACK", SH)];
            let (confirmed, pending_effective_counted, proj) =
                commit_boundary_summary(short_store, results.clone(), split);
            assert_eq!(confirmed, 1, "short store split={split}");
            assert_eq!(pending_effective_counted, 0, "short store split={split}");
            assert_eq!(proj.hits.len(), 1, "short store split={split}");

            let mut sparse_store = vec![make_obs(1700, "APEX PACK", SH)];
            for ms in [1900, 2100, 2300, 2500] {
                sparse_store.push(make_obs(ms, "STORE", NONE));
            }
            let sparse_results = vec![make_obs(2600, "APEX PACK", SH), make_obs(2700, "APEX PACK", SH)];
            let (confirmed, pending_effective_counted, proj) =
                commit_boundary_summary(sparse_store, sparse_results, split);
            assert_eq!(confirmed, 1, "sparse store split={split}");
            assert_eq!(pending_effective_counted, 0, "sparse store split={split}");
            assert_eq!(proj.hits.len(), 1, "sparse store split={split}");

            let mut unknown_frames = vec![make_obs(1700, "APEX PACK", SH)];
            for ms in (1900..=2400).step_by(100) {
                let obs = make_obs(ms, "", NONE);
                assert_eq!(obs.slot_count(), 0);
                assert_eq!(obs.screen_kind, FrameScreenKind::Unknown);
                unknown_frames.push(obs);
            }
            let (confirmed, pending_effective_counted, proj) =
                commit_boundary_summary(unknown_frames, results.clone(), split);
            assert_eq!(confirmed, 1, "unknown split={split}");
            assert_eq!(pending_effective_counted, 0, "unknown split={split}");
            assert_eq!(proj.hits.len(), 1, "unknown split={split}");

            // Explicit 0-slot PackAnimation still establishes an independent boundary -> 2 Confirmed.
            let anim = make_obs(2000, "OPENING APEX PACK", NONE);
            assert_eq!(anim.slot_count(), 0);
            assert_eq!(anim.screen_kind, FrameScreenKind::PackAnimation);
            let anim_frames = vec![make_obs(1700, "APEX PACK", SH), anim];
            let (confirmed, pending_effective_counted, proj) =
                commit_boundary_summary(anim_frames, results, split);
            assert_eq!(confirmed, 2, "anim split={split}");
            assert_eq!(pending_effective_counted, 0, "anim split={split}");
            assert_eq!(proj.post_baseline_actual_opened, 2, "anim split={split}");
            assert_eq!(proj.hits.len(), 2, "anim split={split}");
            assert_eq!(proj.pity_count, 0, "anim split={split}");
        }
    }
    #[test]
    fn independent_footer_text_must_not_create_non_result_boundary() {
        let target = verified_target();
        for footer in ["PREVIEW", "预览", "STORE"] {
            let mk = |text: &str, cx: f32, cy: f32| NormalizedOcrBox {
                text: text.to_string(), confidence: 0.98, cx, cy,
                rect: NormalizedRect { x: cx-0.04, y: cy-0.02, w: 0.08, h: 0.04 }
            };
            let boxes = vec![mk("APEX PACK",0.5,0.06),mk("HEIRLOOM SHARDS x50",0.2,0.5),
                mk("HEIRLOOM SHARDS x50",0.5,0.5),mk("HEIRLOOM SHARDS x50",0.8,0.5),mk(footer,0.5,0.90)];
            let f=map_ocr_boxes_to_frame(1,1000,"2026-12-31T00:00:00Z".into(),&target,target.hwnd,
                1920,1080,4096,"fixed".into(),&boxes,PackSource::Level);
            assert_eq!(f.slots.len(), 3, "footer={footer}");
            assert_eq!(f.screen_kind,FrameScreenKind::PackResult,"footer={footer}");
        }
    }

    #[test]
    fn independent_store_title_with_slots_is_not_pack_result() {
        let obs = make_obs_with_footer(1000, "STORE", SH, "");
        assert_eq!(obs.slot_count(), 3);
        assert_eq!(obs.screen_kind, FrameScreenKind::Store);
        assert_eq!(obs.pack_kind, PackKind::Unknown);
    }

    #[test]
    fn p2_zero_slot_footer_alone_never_splits_same_pack() {
        // Astra counterexample: 1700ms APEX PACK + 3 slots; 1900..=2400ms (step 100ms)
        // all slots missed OCR with footer text only; 2500..=2600ms same 3 slots reappear.
        // Footer text alone must never establish a non-result boundary.
        for footer in ["PREVIEW", "预览", "STORE", "WALLET", "商店", "钱包"] {
            for (items, expected_hits) in [(SH, 1usize), (A, 0usize)] {
                for split in [false, true] {
                    let mut frames = vec![make_obs_with_footer(1700, "APEX PACK", items, "")];
                    for ms in (1900..=2400).step_by(100) {
                        let obs = make_obs_with_footer(ms, "", NONE, footer);
                        assert_eq!(obs.slot_count(), 0, "footer={footer} ms={ms}");
                        assert_eq!(obs.screen_kind, FrameScreenKind::Unknown, "footer={footer} ms={ms}");
                        frames.push(obs);
                    }
                    let results = vec![
                        make_obs_with_footer(2500, "APEX PACK", items, ""),
                        make_obs_with_footer(2600, "APEX PACK", items, ""),
                    ];
                    let (confirmed, pending_effective_counted, proj) =
                        commit_boundary_summary(frames, results, split);
                    assert_eq!(confirmed, 1, "footer={footer} split={split}");
                    assert_eq!(pending_effective_counted, 0, "footer={footer} split={split}");
                    assert_eq!(proj.post_baseline_actual_opened, 1, "footer={footer} split={split}");
                    assert_eq!(proj.hits.len(), expected_hits, "footer={footer} split={split}");
                }
            }
        }

        // Real STORE/WALLET headers with 0 slots (even with footer text) and explicit
        // PackAnimation must still establish an independent second pack boundary.
        for (header, expected_kind) in [
            ("STORE", FrameScreenKind::Store),
            ("WALLET", FrameScreenKind::Wallet),
        ] {
            for footer in ["", "PREVIEW"] {
                for split in [false, true] {
                    let mut frames = vec![make_obs_with_footer(1700, "APEX PACK", SH, "")];
                    for ms in (1900..=2400).step_by(100) {
                        let obs = make_obs_with_footer(ms, header, NONE, footer);
                        assert_eq!(obs.slot_count(), 0);
                        assert_eq!(obs.screen_kind, expected_kind);
                        frames.push(obs);
                    }
                    let results = vec![
                        make_obs_with_footer(2500, "APEX PACK", SH, ""),
                        make_obs_with_footer(2600, "APEX PACK", SH, ""),
                    ];
                    let (confirmed, pending_effective_counted, proj) =
                        commit_boundary_summary(frames, results, split);
                    assert_eq!(confirmed, 2, "header={header} footer={footer} split={split}");
                    assert_eq!(pending_effective_counted, 0, "header={header} footer={footer} split={split}");
                    assert_eq!(proj.post_baseline_actual_opened, 2, "header={header} footer={footer} split={split}");
                    assert_eq!(proj.hits.len(), 2, "header={header} footer={footer} split={split}");
                }
            }
        }

        for split in [false, true] {
            let anim = make_obs_with_footer(2000, "OPENING APEX PACK", NONE, "PREVIEW");
            assert_eq!(anim.slot_count(), 0);
            assert_eq!(anim.screen_kind, FrameScreenKind::PackAnimation);
            let frames = vec![make_obs_with_footer(1700, "APEX PACK", SH, ""), anim];
            let results = vec![
                make_obs_with_footer(2500, "APEX PACK", SH, ""),
                make_obs_with_footer(2600, "APEX PACK", SH, ""),
            ];
            let (confirmed, pending_effective_counted, proj) =
                commit_boundary_summary(frames, results, split);
            assert_eq!(confirmed, 2, "anim split={split}");
            assert_eq!(pending_effective_counted, 0, "anim split={split}");
            assert_eq!(proj.post_baseline_actual_opened, 2, "anim split={split}");
            assert_eq!(proj.hits.len(), 2, "anim split={split}");
        }
    }
}
