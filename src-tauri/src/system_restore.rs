//! Crash-safe persistence and startup/uninstall recovery for system-modifying settings:
//! - NVIDIA Digital Vibrance Control (DVC), keyed by display index
//! - Microphone volume & mute, keyed by CoreAudio device ID
//! - Default recording device (eConsole / eCommunications)
//! - Equalizer APO `config.txt` fenced block
//!
//! Guarantees:
//! 1. Original values are atomically persisted to disk BEFORE modifying the system.
//!    If persisting fails, the caller must abort and never touch the system setting.
//! 2. Repeated enables never overwrite already-saved original values.
//! 3. Corrupted or unreadable state files are NEVER overwritten or deleted;
//!    the original file is preserved and manual restore steps are reported to the user.
//! 4. Partial restore failures (e.g. unplugged monitor or microphone) keep ONLY
//!    the un-restored records on disk and return manual restore instructions.
//! 5. A Windows Named Mutex single-instance lock prevents a second instance from
//!    triggering startup auto-restore while the primary instance is actively running.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

pub const STATE_FILE_NAME: &str = "system_restore_state.json";
pub const STATE_VERSION: u32 = 1;
pub const SINGLE_INSTANCE_MUTEX_NAME: &str = "Local\\XiaoShuiGuaiLab_SingleInstance_v1";

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedDvcRecord {
    #[serde(default)]
    pub display_id: String,
    #[serde(default)]
    pub display_index: Option<u32>,
    #[serde(default)]
    pub display_name: Option<String>,
    pub original_level: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedMicVolumeRecord {
    pub device_id: String,
    #[serde(default)]
    pub device_name: Option<String>,
    pub original_volume: f32,
    pub original_mute: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedDefaultRecordingDevice {
    pub console_device_id: String,
    #[serde(default)]
    pub console_device_name: Option<String>,
    #[serde(default)]
    pub comm_device_id: Option<String>,
    #[serde(default)]
    pub comm_device_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedApoRecord {
    pub config_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SystemRestoreState {
    pub version: u32,
    #[serde(default)]
    pub dvc_displays: BTreeMap<String, SavedDvcRecord>,
    #[serde(default)]
    pub mic_volumes: BTreeMap<String, SavedMicVolumeRecord>,
    #[serde(default)]
    pub default_recording_device: Option<SavedDefaultRecordingDevice>,
    #[serde(default)]
    pub apo_configs: BTreeMap<String, SavedApoRecord>,
}

impl Default for SystemRestoreState {
    fn default() -> Self {
        Self {
            version: STATE_VERSION,
            dvc_displays: BTreeMap::new(),
            mic_volumes: BTreeMap::new(),
            default_recording_device: None,
            apo_configs: BTreeMap::new(),
        }
    }
}

impl SystemRestoreState {
    pub fn is_empty(&self) -> bool {
        self.dvc_displays.is_empty()
            && self.mic_volumes.is_empty()
            && self.default_recording_device.is_none()
            && self.apo_configs.is_empty()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum StateFileError {
    Corrupted {
        path: PathBuf,
        reason: String,
        manual_instructions: Vec<String>,
    },
}

impl StateFileError {
    pub fn to_user_message(&self) -> String {
        match self {
            StateFileError::Corrupted {
                path,
                reason,
                manual_instructions,
            } => format!(
                "系统还原记录文件已损坏或无法读取（{}）：{}。为防止覆盖原始值，已保留原文件并拒绝继续修改系统设置。请按以下步骤手动核对并还原：\n{}",
                path.display(),
                reason,
                manual_instructions.join("\n")
            ),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryFailure {
    pub kind: String,
    pub target: String,
    pub reason: String,
    pub manual_steps: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryReport {
    pub attempted: bool,
    pub has_issues: bool,
    pub restored_count: usize,
    pub remaining_count: usize,
    pub state_file_path: Option<String>,
    pub corrupted_state_error: Option<String>,
    pub failures: Vec<RecoveryFailure>,
    pub manual_instructions: Vec<String>,
}

#[derive(Clone, Default)]
pub struct RecoveryReportState(Arc<Mutex<RecoveryReport>>);

impl RecoveryReportState {
    pub fn set(&self, report: RecoveryReport) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = report;
    }

    pub fn get(&self) -> RecoveryReport {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

pub fn manual_steps_dvc(record: &SavedDvcRecord) -> String {
    let id_hint = if !record.display_id.trim().is_empty() {
        record.display_id.as_str()
    } else {
        "旧版序号记录（无稳定硬件标识）"
    };
    let label = record
        .display_name
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(|n| format!("显示器「{}」（标识 {}）", n, id_hint))
        .unwrap_or_else(|| format!("显示器（标识 {}）", id_hint));
    format!(
        "DVC 手动还原：打开「NVIDIA 控制面板」→「显示」→「调整桌面颜色设置」→ 选中{}，将「数字振动」调回原始值 {}（默认通常为 50%）；若显示器已拔出或更换接口，重新接回后重启本软件可尝试自动匹配还原。",
        label, record.original_level
    )
}

pub fn manual_steps_mic_volume(record: &SavedMicVolumeRecord) -> String {
    let pct = (record.original_volume.clamp(0.0, 1.0) * 100.0).round() as u32;
    let mute_text = if record.original_mute { "静音" } else { "取消静音" };
    let label = record
        .device_name
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(|n| format!("「{}」（ID: {}）", n, record.device_id))
        .unwrap_or_else(|| format!("设备 ID {}", record.device_id));
    format!(
        "麦克风音量手动还原：按 Win+R 运行 mmsys.cpl,,1 打开「录制」选项卡，双击{} →「级别」，将音量调回 {}% 并设为「{}」；若麦克风已拔出，重新插入后重启本软件即可自动还原。",
        label, pct, mute_text
    )
}

pub fn manual_steps_default_recording_device(record: &SavedDefaultRecordingDevice) -> String {
    let name = record
        .console_device_name
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&record.console_device_id);
    format!(
        "默认录音设备手动还原：按 Win+R 运行 mmsys.cpl,,1 打开「录制」选项卡，右键「{}」（ID: {}）选择「设为默认设备」与「设为默认通信设备」。",
        name, record.console_device_id
    )
}

pub fn manual_steps_apo(record: &SavedApoRecord) -> String {
    format!(
        "Equalizer APO 手动还原：用记事本打开 {}，删除从「{}」到「{}」之间的全部行并保存。",
        record.config_path,
        crate::mic::APO_BEGIN,
        crate::mic::APO_END
    )
}

pub fn all_manual_restore_instructions() -> Vec<String> {
    vec![
        "1. NVIDIA 数字振动 (DVC)：打开「NVIDIA 控制面板」→「调整桌面颜色设置」，将各显示器的「数字振动」调回原值（默认通常为 50%）。".into(),
        "2. 麦克风音量与静音：按 Win+R 运行 mmsys.cpl,,1 →「录制」→ 双击你的麦克风 →「级别」，恢复原音量与静音状态。".into(),
        "3. 默认录音设备：在 mmsys.cpl,,1「录制」列表中，右键原物理麦克风选择「设为默认设备」与「设为默认通信设备」。".into(),
        format!(
            "4. Equalizer APO：打开 Equalizer APO 安装目录下的 config\\config.txt，删除「{}」至「{}」之间的块并保存。",
            crate::mic::APO_BEGIN,
            crate::mic::APO_END
        ),
    ]
}

#[derive(Debug, Clone)]
pub struct SystemRestoreStore {
    state_path: PathBuf,
}

impl SystemRestoreStore {
    pub fn new(app_data_dir: impl AsRef<Path>) -> Self {
        Self {
            state_path: app_data_dir.as_ref().join(STATE_FILE_NAME),
        }
    }

    pub fn default_app_data_dir() -> Option<PathBuf> {
        dirs::data_dir().map(|d| d.join("com.apexstudio.app"))
    }

    pub fn path(&self) -> &Path {
        &self.state_path
    }

    /// Loads the state file if present.
    /// Never overwrites or deletes a corrupted or unreadable file.
    pub fn load_checked(&self) -> Result<Option<SystemRestoreState>, StateFileError> {
        match fs::metadata(&self.state_path) {
            Ok(meta) => {
                if !meta.is_file() {
                    return Err(StateFileError::Corrupted {
                        path: self.state_path.clone(),
                        reason: "还原记录路径不是常规文件".into(),
                        manual_instructions: all_manual_restore_instructions(),
                    });
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => {
                return Err(StateFileError::Corrupted {
                    path: self.state_path.clone(),
                    reason: format!("无法访问文件：{}", e),
                    manual_instructions: all_manual_restore_instructions(),
                });
            }
        }

        let raw = fs::read_to_string(&self.state_path).map_err(|e| StateFileError::Corrupted {
            path: self.state_path.clone(),
            reason: format!("读取失败：{}", e),
            manual_instructions: all_manual_restore_instructions(),
        })?;

        let parsed: SystemRestoreState =
            serde_json::from_str(&raw).map_err(|e| StateFileError::Corrupted {
                path: self.state_path.clone(),
                reason: format!("JSON 解析失败：{}", e),
                manual_instructions: all_manual_restore_instructions(),
            })?;

        if parsed.version == 0 {
            return Err(StateFileError::Corrupted {
                path: self.state_path.clone(),
                reason: "还原记录版本号无效（version = 0）".into(),
                manual_instructions: all_manual_restore_instructions(),
            });
        }

        Ok(Some(parsed))
    }

    /// Atomically persists the state file, or removes it when empty.
    pub fn save_atomic(&self, state: &SystemRestoreState) -> Result<(), String> {
        if state.is_empty() {
            match fs::remove_file(&self.state_path) {
                Ok(()) => return Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                Err(e) => {
                    return Err(format!(
                        "清理空的系统还原记录文件失败（{}）：{}",
                        self.state_path.display(),
                        e
                    ));
                }
            }
        }

        let parent = self
            .state_path
            .parent()
            .ok_or_else(|| format!("无法解析还原记录目录：{}", self.state_path.display()))?;
        fs::create_dir_all(parent).map_err(|e| {
            format!(
                "创建系统还原记录目录失败（{}）：{}",
                parent.display(),
                e
            )
        })?;

        let json = serde_json::to_string_pretty(state)
            .map_err(|e| format!("序列化系统还原记录失败：{}", e))?;

        let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let tmp_path = parent.join(format!(
            ".{}.tmp.{}.{}",
            STATE_FILE_NAME,
            std::process::id(),
            seq
        ));

        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .map_err(|e| format!("创建系统还原临时文件失败（{}）：{}", tmp_path.display(), e))?;

        if let Err(e) = file.write_all(json.as_bytes()).and_then(|_| file.sync_all()) {
            drop(file);
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("写入系统还原记录失败：{}", e));
        }
        drop(file);

        fs::rename(&tmp_path, &self.state_path).map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            format!(
                "原子替换系统还原记录失败（{}）：{}",
                self.state_path.display(),
                e
            )
        })
    }

    fn load_for_mutation(&self) -> Result<SystemRestoreState, String> {
        match self.load_checked() {
            Ok(Some(state)) => Ok(state),
            Ok(None) => Ok(SystemRestoreState::default()),
            Err(err) => Err(err.to_user_message()),
        }
    }

    /// Persists original DVC levels keyed by stable display ID BEFORE modifying DVC.
    /// Refuses entries without a verified stable display ID; never overwrites existing originals.
    pub fn record_dvc_originals(&self, entries: &[SavedDvcRecord]) -> Result<(), String> {
        if entries.is_empty() {
            return Ok(());
        }
        let mut state = self.load_for_mutation()?;
        for entry in entries {
            if !crate::nvapi_dvc::is_stable_display_id(&entry.display_id) {
                return Err("无法记录 DVC 原始值：缺少稳定的显示器硬件标识".into());
            }
            let key = entry.display_id.trim().to_string();
            state
                .dvc_displays
                .entry(key.clone())
                .or_insert_with(|| SavedDvcRecord {
                    display_id: key,
                    display_index: entry.display_index,
                    display_name: entry.display_name.clone(),
                    original_level: entry.original_level,
                });
        }
        self.save_atomic(&state)
    }

    /// Persists original microphone volume & mute per device ID BEFORE modifying mic settings.
    /// Existing device records are NEVER overwritten on repeated enables.
    pub fn record_mic_volume_originals(&self, entries: &[SavedMicVolumeRecord]) -> Result<(), String> {
        if entries.is_empty() {
            return Ok(());
        }
        let mut state = self.load_for_mutation()?;
        for entry in entries {
            let id = entry.device_id.trim();
            if id.is_empty() {
                continue;
            }
            state
                .mic_volumes
                .entry(id.to_string())
                .or_insert_with(|| SavedMicVolumeRecord {
                    device_id: id.to_string(),
                    device_name: entry.device_name.clone(),
                    original_volume: entry.original_volume.clamp(0.0, 1.0),
                    original_mute: entry.original_mute,
                });
        }
        self.save_atomic(&state)
    }

    /// Persists original default recording device BEFORE switching to virtual cable.
    /// An already-saved original default device is NEVER overwritten on repeated switches.
    pub fn record_default_recording_device(
        &self,
        record: SavedDefaultRecordingDevice,
    ) -> Result<(), String> {
        if record.console_device_id.trim().is_empty() {
            return Err("无法记录原始默认录音设备：设备 ID 为空".into());
        }
        let mut state = self.load_for_mutation()?;
        if state.default_recording_device.is_none() {
            state.default_recording_device = Some(record);
        }
        self.save_atomic(&state)
    }

    /// Persists Equalizer APO config path BEFORE injecting our fenced block.
    pub fn record_apo_config(&self, config_path: &str) -> Result<(), String> {
        let trimmed = config_path.trim();
        if trimmed.is_empty() {
            return Err("无法记录 Equalizer APO 配置路径：路径为空".into());
        }
        let mut state = self.load_for_mutation()?;
        state
            .apo_configs
            .entry(trimmed.to_string())
            .or_insert_with(|| SavedApoRecord {
                config_path: trimmed.to_string(),
            });
        self.save_atomic(&state)
    }

    pub fn clear_dvc_displays(&self, succeeded_ids: &[String]) -> Result<(), String> {
        if succeeded_ids.is_empty() {
            return Ok(());
        }
        let Some(mut state) = self.load_checked().map_err(|e| e.to_user_message())? else {
            return Ok(());
        };
        for id in succeeded_ids {
            state.dvc_displays.remove(id);
        }
        self.save_atomic(&state)
    }

    pub fn clear_mic_volumes(&self, succeeded_ids: &[String]) -> Result<(), String> {
        if succeeded_ids.is_empty() {
            return Ok(());
        }
        let Some(mut state) = self.load_checked().map_err(|e| e.to_user_message())? else {
            return Ok(());
        };
        for id in succeeded_ids {
            state.mic_volumes.remove(id);
        }
        self.save_atomic(&state)
    }

    pub fn clear_default_recording_device(&self) -> Result<(), String> {
        let Some(mut state) = self.load_checked().map_err(|e| e.to_user_message())? else {
            return Ok(());
        };
        state.default_recording_device = None;
        self.save_atomic(&state)
    }

    pub fn clear_apo_config(&self, config_path: &str) -> Result<(), String> {
        let Some(mut state) = self.load_checked().map_err(|e| e.to_user_message())? else {
            return Ok(());
        };
        state.apo_configs.remove(config_path.trim());
        self.save_atomic(&state)
    }

    /// Runs recovery for all persisted entries using the supplied backend.
    /// - Succeeded entries are removed from disk.
    /// - Failed entries (e.g. unplugged device/monitor or permission error) are KEPT on disk
    ///   and reported with manual restore steps.
    /// - Corrupted state files are NEVER overwritten or deleted.
    pub fn recover_with<B: RestoreBackend>(&self, backend: &mut B) -> RecoveryReport {
        let path_str = self.state_path.to_string_lossy().to_string();
        let state = match self.load_checked() {
            Ok(None) => return RecoveryReport::default(),
            Ok(Some(s)) if s.is_empty() => {
                let _ = self.save_atomic(&s);
                return RecoveryReport::default();
            }
            Ok(Some(s)) => s,
            Err(err) => {
                let msg = err.to_user_message();
                return RecoveryReport {
                    attempted: true,
                    has_issues: true,
                    restored_count: 0,
                    remaining_count: 0,
                    state_file_path: Some(path_str),
                    corrupted_state_error: Some(msg),
                    failures: Vec::new(),
                    manual_instructions: all_manual_restore_instructions(),
                };
            }
        };

        let mut remaining = SystemRestoreState::default();
        let mut restored_count = 0usize;
        let mut failures: Vec<RecoveryFailure> = Vec::new();
        let mut manual_instructions: Vec<String> = Vec::new();

        // 1. Equalizer APO configs
        for (path_key, rec) in state.apo_configs {
            match backend.restore_apo_config(&rec) {
                Ok(()) => restored_count += 1,
                Err(reason) => {
                    let steps = manual_steps_apo(&rec);
                    manual_instructions.push(steps.clone());
                    failures.push(RecoveryFailure {
                        kind: "equalizer_apo".into(),
                        target: rec.config_path.clone(),
                        reason,
                        manual_steps: steps,
                    });
                    remaining.apo_configs.insert(path_key, rec);
                }
            }
        }

        // 2. Default recording device
        if let Some(rec) = state.default_recording_device {
            match backend.restore_default_recording_device(&rec) {
                Ok(()) => restored_count += 1,
                Err(reason) => {
                    let steps = manual_steps_default_recording_device(&rec);
                    manual_instructions.push(steps.clone());
                    failures.push(RecoveryFailure {
                        kind: "default_recording_device".into(),
                        target: rec
                            .console_device_name
                            .clone()
                            .unwrap_or_else(|| rec.console_device_id.clone()),
                        reason,
                        manual_steps: steps,
                    });
                    remaining.default_recording_device = Some(rec);
                }
            }
        }

        // 3. Microphone volume & mute (per device ID)
        for (id_key, rec) in state.mic_volumes {
            match backend.restore_mic_volume(&rec) {
                Ok(()) => restored_count += 1,
                Err(reason) => {
                    let steps = manual_steps_mic_volume(&rec);
                    manual_instructions.push(steps.clone());
                    failures.push(RecoveryFailure {
                        kind: "mic_volume".into(),
                        target: rec
                            .device_name
                            .clone()
                            .unwrap_or_else(|| rec.device_id.clone()),
                        reason,
                        manual_steps: steps,
                    });
                    remaining.mic_volumes.insert(id_key, rec);
                }
            }
        }

        // 4. NVIDIA DVC (keyed by stable display ID; legacy/mismatched records are never guessed)
        for (id_key, rec) in state.dvc_displays {
            let restore_res = if !crate::nvapi_dvc::is_stable_display_id(&rec.display_id) {
                Err("该 DVC 记录缺少稳定的显示器硬件标识（旧版序号记录），为防止误改其他显示器已跳过自动还原".into())
            } else {
                backend.restore_dvc(&rec)
            };
            match restore_res {
                Ok(()) => restored_count += 1,
                Err(reason) => {
                    let steps = manual_steps_dvc(&rec);
                    manual_instructions.push(steps.clone());
                    failures.push(RecoveryFailure {
                        kind: "dvc".into(),
                        target: rec.display_name.clone().unwrap_or_else(|| {
                            if !rec.display_id.trim().is_empty() {
                                rec.display_id.clone()
                            } else {
                                format!("旧版显示器记录 {}", id_key)
                            }
                        }),
                        reason,
                        manual_steps: steps,
                    });
                    remaining.dvc_displays.insert(id_key, rec);
                }
            }
        }

        let remaining_count = remaining.apo_configs.len()
            + usize::from(remaining.default_recording_device.is_some())
            + remaining.mic_volumes.len()
            + remaining.dvc_displays.len();

        if let Err(save_err) = self.save_atomic(&remaining) {
            failures.push(RecoveryFailure {
                kind: "state_file".into(),
                target: path_str.clone(),
                reason: save_err,
                manual_steps: format!("请检查文件权限：{}", path_str),
            });
        }

        RecoveryReport {
            attempted: true,
            has_issues: !failures.is_empty(),
            restored_count,
            remaining_count,
            state_file_path: Some(path_str),
            corrupted_state_error: None,
            failures,
            manual_instructions,
        }
    }
}

pub trait RestoreBackend {
    fn restore_dvc(&mut self, record: &SavedDvcRecord) -> Result<(), String>;
    fn restore_mic_volume(&mut self, record: &SavedMicVolumeRecord) -> Result<(), String>;
    fn restore_default_recording_device(
        &mut self,
        record: &SavedDefaultRecordingDevice,
    ) -> Result<(), String>;
    fn restore_apo_config(&mut self, record: &SavedApoRecord) -> Result<(), String>;
}

pub struct LiveRestoreBackend;

impl RestoreBackend for LiveRestoreBackend {
    fn restore_dvc(&mut self, record: &SavedDvcRecord) -> Result<(), String> {
        crate::nvapi_dvc::restore_single(&record.display_id, record.original_level)
    }

    fn restore_mic_volume(&mut self, record: &SavedMicVolumeRecord) -> Result<(), String> {
        crate::mic::restore_mic_volume_by_id(
            &record.device_id,
            record.original_volume,
            record.original_mute,
        )
    }

    fn restore_default_recording_device(
        &mut self,
        record: &SavedDefaultRecordingDevice,
    ) -> Result<(), String> {
        crate::mic::restore_default_recording_device_by_id(
            &record.console_device_id,
            record.comm_device_id.as_deref(),
        )
    }

    fn restore_apo_config(&mut self, record: &SavedApoRecord) -> Result<(), String> {
        crate::mic::restore_apo_config_file(&record.config_path)
    }
}

/// Only runs startup auto-restore when this process is the primary (sole) instance.
/// A second instance launched while the app is running MUST NOT touch or restore active settings.
pub fn startup_recover_if_primary<B: RestoreBackend>(
    is_primary_instance: bool,
    store: &SystemRestoreStore,
    backend: &mut B,
) -> Option<RecoveryReport> {
    if !is_primary_instance {
        return None;
    }
    Some(store.recover_with(backend))
}

/// Detects `--restore` CLI flag (used by NSIS `NSIS_HOOK_PREUNINSTALL`).
pub fn is_restore_cli_arg<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().skip(1).any(|arg| arg.as_ref() == "--restore")
}

/// Executes headless restore for `--restore` (invoked after CheckIfAppIsRunning in NSIS uninstall hook).
/// Briefly retries acquiring the single-instance mutex (up to ~1s) in case the OS is still tearing down
/// the terminated primary process handle, and still aborts if a live primary instance remains running.
pub fn run_headless_restore() -> Result<RecoveryReport, String> {
    let mut acquired = None;
    for attempt in 0..10 {
        match SingleInstanceGuard::try_acquire() {
            SingleInstanceOutcome::Acquired(g) => {
                acquired = Some(g);
                break;
            }
            SingleInstanceOutcome::AlreadyRunning => {
                if attempt < 9 {
                    std::thread::sleep(std::time::Duration::from_millis(100));
                }
            }
            SingleInstanceOutcome::Failed(err) => {
                return Err(format!("无法获取单实例锁，已中止 --restore：{}", err));
            }
        }
    }
    let Some(_guard) = acquired else {
        return Err("检测到主程序仍在运行，已跳过 --restore 以免覆盖正在使用的设置。".into());
    };
    let dir = SystemRestoreStore::default_app_data_dir()
        .ok_or_else(|| "无法定位应用数据目录，无法执行 --restore。".to_string())?;
    let store = SystemRestoreStore::new(dir);
    Ok(store.recover_with(&mut LiveRestoreBackend))
}

pub enum SingleInstanceOutcome {
    Acquired(SingleInstanceGuard),
    AlreadyRunning,
    #[cfg_attr(not(windows), allow(dead_code))]
    Failed(String),
}

#[cfg(windows)]
pub struct SingleInstanceGuard {
    handle: *mut core::ffi::c_void,
}

#[cfg(windows)]
unsafe impl Send for SingleInstanceGuard {}
#[cfg(windows)]
unsafe impl Sync for SingleInstanceGuard {}

#[cfg(windows)]
impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            unsafe {
                win_mutex::CloseHandle(self.handle);
            }
            self.handle = std::ptr::null_mut();
        }
    }
}

#[cfg(windows)]
mod win_mutex {
    use core::ffi::c_void;

    pub const ERROR_ALREADY_EXISTS: u32 = 183;

    #[link(name = "kernel32")]
    extern "system" {
        pub fn CreateMutexW(
            lp_mutex_attributes: *mut c_void,
            b_initial_owner: i32,
            lp_name: *const u16,
        ) -> *mut c_void;
        pub fn GetLastError() -> u32;
        pub fn CloseHandle(h_object: *mut c_void) -> i32;
    }
}

#[cfg(windows)]
impl SingleInstanceGuard {
    pub fn try_acquire() -> SingleInstanceOutcome {
        Self::try_acquire_named(SINGLE_INSTANCE_MUTEX_NAME)
    }

    pub fn try_acquire_named(name: &str) -> SingleInstanceOutcome {
        let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            let handle = win_mutex::CreateMutexW(std::ptr::null_mut(), 0, wide.as_ptr());
            if handle.is_null() {
                return SingleInstanceOutcome::Failed(format!(
                    "CreateMutexW 失败（错误码 {}）",
                    win_mutex::GetLastError()
                ));
            }
            if win_mutex::GetLastError() == win_mutex::ERROR_ALREADY_EXISTS {
                win_mutex::CloseHandle(handle);
                return SingleInstanceOutcome::AlreadyRunning;
            }
            SingleInstanceOutcome::Acquired(Self { handle })
        }
    }
}

#[cfg(not(windows))]
pub struct SingleInstanceGuard;

#[cfg(not(windows))]
impl SingleInstanceGuard {
    pub fn try_acquire() -> SingleInstanceOutcome {
        SingleInstanceOutcome::Acquired(Self)
    }

    #[allow(dead_code)]
    pub fn try_acquire_named(_name: &str) -> SingleInstanceOutcome {
        SingleInstanceOutcome::Acquired(Self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "apex_studio_restore_test_{}_{}_{}",
            label,
            std::process::id(),
            TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[derive(Default)]
    struct MockBackend {
        fail_dvc: HashSet<String>,
        fail_mic: HashSet<String>,
        fail_default_device: bool,
        fail_apo: HashSet<String>,
        restored_dvc: Vec<(String, i32)>,
        restored_mic: Vec<(String, f32, bool)>,
        restored_default: Vec<String>,
        restored_apo: Vec<String>,
    }

    impl RestoreBackend for MockBackend {
        fn restore_dvc(&mut self, record: &SavedDvcRecord) -> Result<(), String> {
            if self.fail_dvc.contains(&record.display_id) {
                return Err(format!("显示器 {} 已拔出或未匹配", record.display_id));
            }
            self.restored_dvc
                .push((record.display_id.clone(), record.original_level));
            Ok(())
        }

        fn restore_mic_volume(&mut self, record: &SavedMicVolumeRecord) -> Result<(), String> {
            if self.fail_mic.contains(&record.device_id) {
                return Err(format!("麦克风 {} 已拔出", record.device_id));
            }
            self.restored_mic.push((
                record.device_id.clone(),
                record.original_volume,
                record.original_mute,
            ));
            Ok(())
        }

        fn restore_default_recording_device(
            &mut self,
            record: &SavedDefaultRecordingDevice,
        ) -> Result<(), String> {
            if self.fail_default_device {
                return Err("原默认录音设备不存在".into());
            }
            self.restored_default.push(record.console_device_id.clone());
            Ok(())
        }

        fn restore_apo_config(&mut self, record: &SavedApoRecord) -> Result<(), String> {
            if self.fail_apo.contains(&record.config_path) {
                return Err("config.txt 无写权限".into());
            }
            self.restored_apo.push(record.config_path.clone());
            Ok(())
        }
    }

    #[test]
    fn persist_before_modify_aborts_when_disk_write_fails() {
        let dir = temp_dir("persist_fail");
        // Occupy the parent path with a regular file so create_dir_all / temp file write must fail.
        let blocker = dir.join("not_a_directory");
        fs::write(&blocker, b"blocker").unwrap();
        let store = SystemRestoreStore::new(&blocker);

        let mut system_modified = false;
        let result = store
            .record_dvc_originals(&[SavedDvcRecord {
                display_id: "pnp:\\\\?\\DISPLAY#BNQ7F91#primary".into(),
                display_index: Some(0),
                display_name: Some("Primary".into()),
                original_level: 50,
            }])
            .map(|()| {
                system_modified = true;
            });

        assert!(result.is_err(), "落盘失败必须返回错误");
        assert!(!system_modified, "落盘失败时绝不允许继续修改系统设置");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn repeat_enable_never_overwrites_saved_original_values() {
        let dir = temp_dir("repeat_enable");
        let store = SystemRestoreStore::new(&dir);
        let disp_id = "pnp:\\\\?\\DISPLAY#BNQ7F91#xl2546k".to_string();

        // First enable records true originals
        store
            .record_dvc_originals(&[SavedDvcRecord {
                display_id: disp_id.clone(),
                display_index: Some(0),
                display_name: Some("BenQ XL2546K".into()),
                original_level: 50,
            }])
            .unwrap();
        store
            .record_mic_volume_originals(&[SavedMicVolumeRecord {
                device_id: "{0.0.1.00000000}.{mic-a}".into(),
                device_name: Some("HyperX QuadCast".into()),
                original_volume: 0.62,
                original_mute: true,
            }])
            .unwrap();
        store
            .record_default_recording_device(SavedDefaultRecordingDevice {
                console_device_id: "{0.0.1.00000000}.{mic-a}".into(),
                console_device_name: Some("HyperX QuadCast".into()),
                comm_device_id: Some("{0.0.1.00000000}.{mic-comm}".into()),
                comm_device_name: Some("Headset Mic".into()),
            })
            .unwrap();
        store
            .record_apo_config(r"C:\Program Files\EqualizerAPO\config\config.txt")
            .unwrap();

        // Repeated enable attempts to write already-modified values (DVC=85, mic=1.0/unmuted, virtual mic)
        store
            .record_dvc_originals(&[SavedDvcRecord {
                display_id: disp_id.clone(),
                display_index: Some(1),
                display_name: Some("BenQ XL2546K".into()),
                original_level: 85,
            }])
            .unwrap();
        store
            .record_mic_volume_originals(&[SavedMicVolumeRecord {
                device_id: "{0.0.1.00000000}.{mic-a}".into(),
                device_name: Some("HyperX QuadCast".into()),
                original_volume: 1.0,
                original_mute: false,
            }])
            .unwrap();
        store
            .record_default_recording_device(SavedDefaultRecordingDevice {
                console_device_id: "{0.0.1.00000000}.{vb-cable}".into(),
                console_device_name: Some("CABLE Output".into()),
                comm_device_id: None,
                comm_device_name: None,
            })
            .unwrap();

        let loaded = store.load_checked().unwrap().unwrap();
        assert_eq!(loaded.dvc_displays[&disp_id].original_level, 50);
        assert_eq!(
            loaded.mic_volumes["{0.0.1.00000000}.{mic-a}"].original_volume,
            0.62
        );
        assert!(loaded.mic_volumes["{0.0.1.00000000}.{mic-a}"].original_mute);
        assert_eq!(
            loaded
                .default_recording_device
                .as_ref()
                .unwrap()
                .console_device_id,
            "{0.0.1.00000000}.{mic-a}"
        );
        assert_eq!(loaded.apo_configs.len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn startup_auto_restore_recovers_all_four_subsystems_and_cleans_file() {
        let dir = temp_dir("startup_ok");
        let store = SystemRestoreStore::new(&dir);
        let disp_id = "pnp:\\\\?\\DISPLAY#BNQ7F91#0".to_string();

        store
            .record_dvc_originals(&[SavedDvcRecord {
                display_id: disp_id.clone(),
                display_index: Some(0),
                display_name: Some("Display0".into()),
                original_level: 50,
            }])
            .unwrap();
        store
            .record_mic_volume_originals(&[SavedMicVolumeRecord {
                device_id: "mic-1".into(),
                device_name: Some("Mic 1".into()),
                original_volume: 0.45,
                original_mute: false,
            }])
            .unwrap();
        store
            .record_default_recording_device(SavedDefaultRecordingDevice {
                console_device_id: "mic-1".into(),
                console_device_name: Some("Mic 1".into()),
                comm_device_id: None,
                comm_device_name: None,
            })
            .unwrap();
        store.record_apo_config(r"C:\APO\config.txt").unwrap();

        let mut backend = MockBackend::default();
        let report = startup_recover_if_primary(true, &store, &mut backend).unwrap();

        assert!(report.attempted);
        assert!(!report.has_issues);
        assert_eq!(report.restored_count, 4);
        assert_eq!(report.remaining_count, 0);
        assert_eq!(backend.restored_dvc, vec![(disp_id, 50)]);
        assert_eq!(backend.restored_mic, vec![("mic-1".into(), 0.45, false)]);
        assert_eq!(backend.restored_default, vec!["mic-1".to_string()]);
        assert_eq!(backend.restored_apo, vec![r"C:\APO\config.txt".to_string()]);
        assert!(!store.path().exists(), "全部还原成功后应删除状态文件");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unplugged_display_and_mic_keep_only_failed_records_with_manual_steps() {
        let dir = temp_dir("partial_fail");
        let store = SystemRestoreStore::new(&dir);
        let online_disp = "pnp:\\\\?\\DISPLAY#BNQ7F91#main".to_string();
        let unplugged_disp = "pnp:\\\\?\\DISPLAY#DEL41C0#unplugged".to_string();

        // Two displays & two mics: unplugged_disp and mic-unplugged will fail restore
        store
            .record_dvc_originals(&[
                SavedDvcRecord {
                    display_id: online_disp.clone(),
                    display_index: Some(0),
                    display_name: Some("Main Monitor".into()),
                    original_level: 50,
                },
                SavedDvcRecord {
                    display_id: unplugged_disp.clone(),
                    display_index: Some(1),
                    display_name: Some("Unplugged Monitor".into()),
                    original_level: 55,
                },
            ])
            .unwrap();
        store
            .record_mic_volume_originals(&[
                SavedMicVolumeRecord {
                    device_id: "mic-online".into(),
                    device_name: Some("Desk Mic".into()),
                    original_volume: 0.70,
                    original_mute: false,
                },
                SavedMicVolumeRecord {
                    device_id: "mic-unplugged".into(),
                    device_name: Some("USB Headset".into()),
                    original_volume: 0.35,
                    original_mute: true,
                },
            ])
            .unwrap();

        let mut backend = MockBackend::default();
        backend.fail_dvc.insert(unplugged_disp.clone());
        backend.fail_mic.insert("mic-unplugged".into());

        let report = store.recover_with(&mut backend);
        assert!(report.has_issues);
        assert_eq!(report.restored_count, 2);
        assert_eq!(report.remaining_count, 2);
        assert_eq!(report.failures.len(), 2);
        assert!(report
            .manual_instructions
            .iter()
            .any(|s| s.contains("NVIDIA 控制面板") && s.contains("55")));
        assert!(report
            .manual_instructions
            .iter()
            .any(|s| s.contains("mmsys.cpl,,1") && s.contains("35%")));

        // Verify disk state keeps ONLY the unplugged display & unplugged mic
        let remaining = store.load_checked().unwrap().unwrap();
        assert!(!remaining.dvc_displays.contains_key(&online_disp));
        assert_eq!(remaining.dvc_displays[&unplugged_disp].original_level, 55);
        assert!(!remaining.mic_volumes.contains_key("mic-online"));
        assert_eq!(remaining.mic_volumes["mic-unplugged"].original_volume, 0.35);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_index_only_dvc_record_is_not_blindly_restored_and_kept_with_manual_steps() {
        let dir = temp_dir("legacy_dvc");
        let store = SystemRestoreStore::new(&dir);
        let legacy_json = r#"{
            "version": 1,
            "dvcDisplays": {
                "0": {
                    "displayIndex": 0,
                    "originalLevel": 50
                }
            }
        }"#;
        fs::write(store.path(), legacy_json).unwrap();

        let mut backend = MockBackend::default();
        let report = store.recover_with(&mut backend);

        assert!(report.has_issues);
        assert_eq!(report.restored_count, 0);
        assert_eq!(report.remaining_count, 1);
        assert!(backend.restored_dvc.is_empty(), "缺少稳定标识的旧版记录绝不可盲目还原");
        assert!(report
            .manual_instructions
            .iter()
            .any(|s| s.contains("NVIDIA 控制面板") && s.contains("50")));
        let remaining = store.load_checked().unwrap().unwrap();
        assert!(remaining.dvc_displays.contains_key("0"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupted_state_file_is_preserved_never_overwritten_and_blocks_new_writes() {
        let dir = temp_dir("corrupted");
        let store = SystemRestoreStore::new(&dir);
        let broken_content = "{ broken json ::: not valid";
        fs::write(store.path(), broken_content).unwrap();

        // Startup recovery must report corruption + manual instructions and keep the file intact
        let mut backend = MockBackend::default();
        let report = store.recover_with(&mut backend);
        assert!(report.has_issues);
        assert!(report.corrupted_state_error.is_some());
        assert!(!report.manual_instructions.is_empty());
        assert_eq!(fs::read_to_string(store.path()).unwrap(), broken_content);

        // New modification attempts must fail and NEVER overwrite the corrupted file
        let rec_err = store.record_dvc_originals(&[SavedDvcRecord {
            display_id: "pnp:\\\\?\\DISPLAY#BNQ7F91#primary".into(),
            display_index: Some(0),
            display_name: None,
            original_level: 50,
        }]);
        assert!(rec_err.is_err());
        assert_eq!(fs::read_to_string(store.path()).unwrap(), broken_content);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn second_instance_never_runs_startup_auto_restore() {
        let dir = temp_dir("second_instance");
        let store = SystemRestoreStore::new(&dir);
        store
            .record_dvc_originals(&[SavedDvcRecord {
                display_id: "pnp:\\\\?\\DISPLAY#BNQ7F91#primary".into(),
                display_index: Some(0),
                display_name: Some("Primary".into()),
                original_level: 50,
            }])
            .unwrap();

        let mut backend = MockBackend::default();
        let res = startup_recover_if_primary(false, &store, &mut backend);
        assert!(res.is_none(), "第二实例不应触发启动自动还原");
        assert!(backend.restored_dvc.is_empty());
        assert!(store.path().exists(), "第二实例不得删除正在使用中的还原记录");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn detects_restore_cli_argument() {
        assert!(is_restore_cli_arg(["apex-studio.exe", "--restore"]));
        assert!(is_restore_cli_arg(["apex-studio.exe", "--foo", "--restore"]));
        assert!(!is_restore_cli_arg(["apex-studio.exe"]));
        assert!(!is_restore_cli_arg(["--restore"])); // argv[0] is binary name, not flag
    }

    #[cfg(windows)]
    #[test]
    fn windows_single_instance_mutex_blocks_second_acquire_until_dropped() {
        let mutex_name = format!(
            "Local\\XiaoShuiGuaiLab_TestMutex_{}_{}",
            std::process::id(),
            TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        );
        let first = SingleInstanceGuard::try_acquire_named(&mutex_name);
        let guard = match first {
            SingleInstanceOutcome::Acquired(g) => g,
            _ => panic!("首次获取单实例互斥锁应当成功"),
        };
        assert!(
            matches!(
                SingleInstanceGuard::try_acquire_named(&mutex_name),
                SingleInstanceOutcome::AlreadyRunning
            ),
            "已有实例持有锁时，第二实例必须返回 AlreadyRunning"
        );
        drop(guard);
        assert!(
            matches!(
                SingleInstanceGuard::try_acquire_named(&mutex_name),
                SingleInstanceOutcome::Acquired(_)
            ),
            "首个实例释放后，新实例应可重新获取锁"
        );
    }
}
