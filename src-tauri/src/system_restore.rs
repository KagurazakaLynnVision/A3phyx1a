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
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

pub const STATE_FILE_NAME: &str = "system_restore_state.json";
pub const STATE_VERSION: u32 = 1;
pub const SINGLE_INSTANCE_MUTEX_NAME: &str = "Local\\XiaoShuiGuaiLab_SingleInstance_v1";
pub const LEGACY_DVC_ARCHIVE_DIR: &str = "legacy_dvc_acks";
pub const LEGACY_DVC_ARCHIVE_SCHEMA_VERSION: u32 = 1;
pub const LEGACY_DVC_ACK_REASON: &str = "user_confirmed_manual_restore_legacy_index_only";
/// Archive files record user acknowledgement intent only, never proof that state removal committed.
pub const LEGACY_DVC_ARCHIVE_SEMANTICS: &str = "user_ack_intent_only_not_state_commit_proof";

fn default_archive_semantics() -> String {
    LEGACY_DVC_ARCHIVE_SEMANTICS.to_string()
}

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// One process-wide leaf transaction lock across independent SystemRestoreStore
/// instances, even when a state directory does not exist yet or paths are aliases.
/// No hardware/backend calls or other mutex acquisitions while held.
static STORE_TRANSACTION_LOCK: Mutex<()> = Mutex::new(());

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn is_valid_sha256_hex(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn is_legacy_dvc_index_only(key: &str, rec: &SavedDvcRecord) -> bool {
    rec.display_id.is_empty() && rec.display_index.is_some_and(|index| index.to_string() == key)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CanonicalLegacyDvcFingerprint<'a> {
    record_key: &'a str,
    display_id: &'a str,
    display_index: Option<u32>,
    display_name: Option<&'a str>,
    original_level: i32,
}

pub fn legacy_dvc_record_fingerprint(key: &str, rec: &SavedDvcRecord) -> Result<String, String> {
    let payload = serde_json::to_string(&CanonicalLegacyDvcFingerprint {
        record_key: key,
        display_id: &rec.display_id,
        display_index: rec.display_index,
        display_name: rec.display_name.as_deref(),
        original_level: rec.original_level,
    })
    .map_err(|e| format!("计算旧版 DVC 记录指纹失败：{e}"))?;
    Ok(sha256_hex(payload.as_bytes()))
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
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
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedMicVolumeRecord {
    pub device_id: String,
    #[serde(default)]
    pub device_name: Option<String>,
    pub original_volume: f32,
    pub original_mute: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedDefaultRecordingDevice {
    pub console_device_id: String,
    #[serde(default)]
    pub console_device_name: Option<String>,
    #[serde(default)]
    pub multimedia_device_id: Option<String>,
    #[serde(default)]
    pub comm_device_id: Option<String>,
    #[serde(default)]
    pub comm_device_name: Option<String>,
}

impl SavedDefaultRecordingDevice {
    pub(crate) fn role_ids(&self) -> Result<(&str, &str, &str), String> {
        let missing = || "缺少完整的默认录音设备角色记录，已跳过自动还原并保留原记录".to_string();
        let console = self.console_device_id.as_str();
        let media = self.multimedia_device_id.as_deref().ok_or_else(missing)?;
        let comm = self.comm_device_id.as_deref().ok_or_else(missing)?;
        if [console, media, comm].iter().any(|id| id.trim().is_empty()) {
            return Err(missing());
        }
        Ok((console, media, comm))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedApoRecord {
    pub config_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SystemRestoreState {
    pub version: u32,
    #[serde(default, deserialize_with = "unique_records")]
    pub dvc_displays: BTreeMap<String, SavedDvcRecord>,
    #[serde(default, deserialize_with = "unique_records")]
    pub mic_volumes: BTreeMap<String, SavedMicVolumeRecord>,
    #[serde(default)]
    pub default_recording_device: Option<SavedDefaultRecordingDevice>,
    #[serde(default, deserialize_with = "unique_records")]
    pub apo_configs: BTreeMap<String, SavedApoRecord>,
}

// A BTreeMap normally discards all but the last value for a repeated key.
fn unique_records<'de, D, T>(de: D) -> Result<BTreeMap<String, T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    struct Records<T>(std::marker::PhantomData<T>);
    impl<'de, T: Deserialize<'de>> serde::de::Visitor<'de> for Records<T> {
        type Value = BTreeMap<String, T>;

        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("an object with unique record keys")
        }

        fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let mut records = BTreeMap::new();
            while let Some((key, value)) = map.next_entry::<String, T>()? {
                if records.insert(key, value).is_some() {
                    return Err(serde::de::Error::custom("还原记录键重复"));
                }
            }
            Ok(records)
        }
    }
    de.deserialize_map(Records(std::marker::PhantomData))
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
    fn parse(raw: &str) -> Result<Self, String> {
        // Serde also accepts structs encoded as positional sequences. V1 has no arrays.
        fn has_array(value: &serde_json::Value) -> bool {
            match value {
                serde_json::Value::Array(_) => true,
                serde_json::Value::Object(obj) => obj.values().any(has_array),
                _ => false,
            }
        }
        let state: Self = serde_json::from_str(raw).map_err(|e| format!("JSON 格式不符：{e}"))?;
        if raw.contains('[') && has_array(&serde_json::from_str(raw).map_err(|e| e.to_string())?) {
            return Err("还原记录应为具名字段对象，不支持数组".into());
        }
        state.validate()?;
        Ok(state)
    }

    fn validate(&self) -> Result<(), String> {
        fn valid_id(id: &str) -> bool {
            !id.is_empty() && id.trim() == id && !id.chars().any(char::is_control)
        }
        if self.version != STATE_VERSION {
            return Err(format!("不支持版本 {}，请使用写入该记录的版本还原", self.version));
        }
        for (key, rec) in &self.dvc_displays {
            let legacy = rec.display_id.is_empty()
                && rec.display_index.is_some_and(|index| index.to_string() == *key);
            if !legacy && (!valid_id(key) || key != &rec.display_id
                || !crate::nvapi_dvc::is_stable_display_id(key))
            {
                return Err("显示器记录标识无效或与键不一致".into());
            }
        }
        for (key, rec) in &self.mic_volumes {
            if !valid_id(key) || key != &rec.device_id || !(0.0..=1.0).contains(&rec.original_volume) {
                return Err("麦克风记录标识不一致或音量超出范围".into());
            }
        }
        if let Some(rec) = &self.default_recording_device {
            if !valid_id(&rec.console_device_id)
                || rec.multimedia_device_id.as_deref().is_some_and(|id| !valid_id(id))
                || rec.comm_device_id.as_deref().is_some_and(|id| !valid_id(id))
            {
                return Err("默认录音设备标识无效".into());
            }
        }
        for (key, rec) in &self.apo_configs {
            let path = Path::new(key);
            if !valid_id(key) || key != &rec.config_path || !path.is_absolute()
                || !path.ends_with("config/config.txt")
                || path.components().any(|part| part == std::path::Component::ParentDir)
            {
                return Err("Equalizer APO 配置路径无效或与记录键不一致".into());
            }
        }
        Ok(())
    }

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
                "系统还原记录无法安全识别或读取（{}）：{}。为防止覆盖原始值，已保留原文件并拒绝继续修改系统设置。请先备份该文件，核对软件版本和文件权限后重试。若仍失败，请按以下步骤手动核对并还原：\n{}",
                path.display(),
                reason,
                manual_instructions.join("\n")
            ),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LegacyDvcRecordInfo {
    pub record_key: String,
    pub display_index: u32,
    pub display_name: Option<String>,
    pub original_level: i32,
    pub state_fingerprint: String,
    pub record_fingerprint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LegacyDvcAckRequest {
    pub record_key: String,
    pub expected_state_fingerprint: String,
    pub expected_record_fingerprint: String,
    pub expected_original_level: i32,
    pub user_confirmed_manual_restore: bool,
}

/// Immutable audit record written *before* removing a legacy index-only DVC entry.
///
/// Semantics: records user acknowledgement intent only. Its existence alone is NOT
/// proof that removal from `system_restore_state.json` was committed; if state commit
/// fails or a concurrent edit aborts commit, the original state record remains intact.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LegacyDvcArchiveEntry {
    pub schema_version: u32,
    pub acknowledged_at_unix_ms: u128,
    pub record_key: String,
    pub display_index: u32,
    pub display_name: Option<String>,
    pub original_level: i32,
    pub state_fingerprint: String,
    pub record_fingerprint: String,
    pub reason: String,
    #[serde(default = "default_archive_semantics")]
    pub evidence_kind: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LegacyDvcAckResult {
    pub archive_path: PathBuf,
    pub remaining_empty: bool,
    pub remaining_count: usize,
    pub remaining_legacy_records: Vec<LegacyDvcRecordInfo>,
}

/// Updates an in-memory `RecoveryReport` after a single-record legacy DVC acknowledgement.
/// Preserves unrelated failures and corrupted-state errors, never sets `has_issues = false`
/// while `remaining_count > 0`, and emits a generic notice (without claiming a specific
/// device failed) when remaining records are not already listed in `failures`.
pub fn apply_legacy_dvc_ack_to_report(
    report: &mut RecoveryReport,
    acked_record_key: &str,
    ack: &LegacyDvcAckResult,
) {
    report
        .failures
        .retain(|f| !(f.kind == "dvc" && f.record_key.as_deref() == Some(acked_record_key)));
    report.remaining_count = ack.remaining_count;
    report.legacy_dvc_records = ack.remaining_legacy_records.clone();
    report.manual_instructions = report
        .failures
        .iter()
        .map(|f| f.manual_steps.clone())
        .collect();
    if ack.remaining_count > 0
        && report.failures.is_empty()
        && report.corrupted_state_error.is_none()
    {
        report.manual_instructions.push(format!(
            "当前仍有 {} 条待核对或新写入的系统还原记录未在本次报告明细中展开，请勿将其视为已全部清除；重启或再次执行恢复可刷新最新状态。",
            ack.remaining_count
        ));
    }
    report.has_issues = ack.remaining_count > 0
        || !report.failures.is_empty()
        || report.corrupted_state_error.is_some();
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryFailure {
    pub kind: String,
    pub target: String,
    pub reason: String,
    pub manual_steps: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub record_key: Option<String>,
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
    #[serde(default)]
    pub legacy_dvc_records: Vec<LegacyDvcRecordInfo>,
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

    /// Serializes read-acknowledge-update operations under the existing recovery report lock.
    pub fn with_lock<T>(&self, f: impl FnOnce(&mut RecoveryReport) -> T) -> T {
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        f(&mut guard)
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
    let Ok((_, media, comm)) = record.role_ids() else {
        return format!(
            "默认录音设备手动还原：按 Win+R 运行 mmsys.cpl,,1 打开「录制」选项卡，核对控制台设备「{name}」。记录缺少部分角色，请先确认各角色的原设备，再手动调整。请勿将缺失角色设为控制台设备。"
        );
    };
    format!(
        "默认录音设备手动还原：按 Win+R 运行 mmsys.cpl,,1 打开「录制」选项卡，核对控制台设备「{}」、多媒体设备（ID: {}）和默认通信设备「{}」。",
        name, media, record.comm_device_name.as_deref().unwrap_or(comm)
    )
}

pub fn manual_steps_apo() -> String {
    format!(
        "请从 Equalizer APO 安装目录确认 config\\config.txt，备份后仅删除完整的「{}」至「{}」标记块。检查安装路径、链接和权限后重试还原。",
        crate::mic::APO_BEGIN, crate::mic::APO_END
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

pub(crate) fn is_link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        meta.is_symlink()
    }
}

#[derive(Debug, Clone)]
pub struct SystemRestoreStore {
    state_path: PathBuf,
    #[cfg(test)]
    mock_installs: Vec<PathBuf>,
}

impl SystemRestoreStore {
    pub fn new(app_data_dir: impl AsRef<Path>) -> Self {
        Self {
            state_path: app_data_dir.as_ref().join(STATE_FILE_NAME),
            #[cfg(test)]
            mock_installs: Vec::new(),
        }
    }

    pub fn default_app_data_dir() -> Option<PathBuf> {
        #[cfg(feature = "product-host")]
        let identifier = "com.apexstudio.glassqa";
        #[cfg(not(feature = "product-host"))]
        let identifier = "com.apexstudio.app";
        dirs::data_dir().map(|d| d.join(identifier))
    }

    pub fn path(&self) -> &Path {
        &self.state_path
    }

    /// Reads the raw bytes and parsed state if present.
    /// Never overwrites or deletes a corrupted or unreadable file.
    fn read_checked_raw(&self) -> Result<Option<(Vec<u8>, SystemRestoreState)>, StateFileError> {
        match fs::symlink_metadata(&self.state_path) {
            Ok(meta) => {
                if !meta.is_file() || is_link(&meta) {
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

        let raw_bytes = fs::read(&self.state_path).map_err(|e| StateFileError::Corrupted {
            path: self.state_path.clone(),
            reason: format!("读取失败：{}", e),
            manual_instructions: all_manual_restore_instructions(),
        })?;
        let raw = std::str::from_utf8(&raw_bytes).map_err(|e| StateFileError::Corrupted {
            path: self.state_path.clone(),
            reason: format!("文本编码无效：{}", e),
            manual_instructions: all_manual_restore_instructions(),
        })?;

        SystemRestoreState::parse(raw)
            .map(|state| Some((raw_bytes, state)))
            .map_err(|reason| StateFileError::Corrupted {
                path: self.state_path.clone(),
                reason,
                manual_instructions: all_manual_restore_instructions(),
            })
    }

    fn collect_legacy_dvc_records(
        raw_bytes: &[u8],
        state: &SystemRestoreState,
    ) -> Result<Vec<LegacyDvcRecordInfo>, String> {
        let state_fp = sha256_hex(raw_bytes);
        let mut out = Vec::new();
        for (key, rec) in &state.dvc_displays {
            if is_legacy_dvc_index_only(key, rec) {
                let display_index = rec
                    .display_index
                    .ok_or_else(|| "旧版 DVC 记录缺少 displayIndex".to_string())?;
                out.push(LegacyDvcRecordInfo {
                    record_key: key.clone(),
                    display_index,
                    display_name: rec.display_name.clone(),
                    original_level: rec.original_level,
                    state_fingerprint: state_fp.clone(),
                    record_fingerprint: legacy_dvc_record_fingerprint(key, rec)?,
                });
            }
        }
        Ok(out)
    }

    /// Loads the state file if present.
    /// Never overwrites or deletes a corrupted or unreadable file.
    fn with_store_lock<T>(&self, f: impl FnOnce() -> T) -> T {
        let _guard = STORE_TRANSACTION_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        f()
    }

    pub fn load_checked(&self) -> Result<Option<SystemRestoreState>, StateFileError> {
        self.with_store_lock(|| self.read_checked_raw().map(|opt| opt.map(|(_, state)| state)))
    }

    /// Controlled, single-record acknowledgement and immutable archival for legacy index-only DVC records.
    /// Strictly default-deny, refuses batches/wildcards, refuses stable hardware ID records,
    /// verifies raw state SHA-256 + record fingerprint before and after archival, and only removes
    /// the record after the archive file has been durably written and read-back verified.
    pub fn acknowledge_legacy_dvc_record(
        &self,
        req: &LegacyDvcAckRequest,
    ) -> Result<LegacyDvcAckResult, String> {
        if !req.user_confirmed_manual_restore {
            return Err("默认拒绝：必须由用户明确勾选确认已亲自手动恢复该旧版显示器记录".into());
        }
        if req.record_key.is_empty()
            || req.record_key.trim() != req.record_key
            || req.record_key == "*"
            || !req.record_key.bytes().all(|b| b.is_ascii_digit())
        {
            return Err("旧版记录键无效：仅允许单个历史显示器数字索引".into());
        }
        if !is_valid_sha256_hex(&req.expected_state_fingerprint)
            || !is_valid_sha256_hex(&req.expected_record_fingerprint)
        {
            return Err("指纹格式无效，已拒绝确认操作".into());
        }

        self.with_store_lock(|| {
            let (raw_bytes, mut state) = match self.read_checked_raw() {
                Ok(Some(pair)) => pair,
                Ok(None) => return Err("系统还原记录文件不存在，无需确认".into()),
                Err(err) => return Err(err.to_user_message()),
            };
            let state_fp = sha256_hex(&raw_bytes);
            if state_fp != req.expected_state_fingerprint {
                return Err("系统还原记录文件已发生变化（可能发生重启或并发更新），已拒绝确认；请刷新后重试".into());
            }

            let rec = state
                .dvc_displays
                .get(&req.record_key)
                .ok_or_else(|| "未找到指定的旧版 DVC 记录".to_string())?;
            if !is_legacy_dvc_index_only(&req.record_key, rec) {
                return Err("拒绝操作：该记录拥有稳定显示器硬件标识或不符合旧版索引格式，不可通过旧记录确认清除".into());
            }
            if rec.original_level != req.expected_original_level {
                return Err("记录原始值与界面确认值不一致，已拒绝确认".into());
            }
            let rec_fp = legacy_dvc_record_fingerprint(&req.record_key, rec)?;
            if rec_fp != req.expected_record_fingerprint {
                return Err("记录指纹不匹配，已拒绝确认".into());
            }
            let display_index = rec
                .display_index
                .ok_or_else(|| "旧版 DVC 记录缺少 displayIndex".to_string())?;

            // 1. Archive evidence FIRST (refuse symlinked/reparse archive directory).
            let parent = self
                .state_path
                .parent()
                .ok_or_else(|| format!("无法解析还原记录目录：{}", self.state_path.display()))?;
            let archive_dir = parent.join(LEGACY_DVC_ARCHIVE_DIR);
            if let Ok(meta) = fs::symlink_metadata(&archive_dir) {
                if !meta.is_dir() || is_link(&meta) {
                    return Err("归档目录不是常规目录（检测到链接或异常路径），已拒绝归档并保留原记录".into());
                }
            } else {
                fs::create_dir_all(&archive_dir).map_err(|e| {
                    format!("创建旧版 DVC 归档目录失败（{}）：{e}。已保留原记录", archive_dir.display())
                })?;
                let meta = fs::symlink_metadata(&archive_dir)
                    .map_err(|e| format!("校验归档目录失败：{e}。已保留原记录"))?;
                if !meta.is_dir() || is_link(&meta) {
                    return Err("归档目录不是常规目录，已拒绝归档并保留原记录".into());
                }
            }

            let ts_ms = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let archive_entry = LegacyDvcArchiveEntry {
                schema_version: LEGACY_DVC_ARCHIVE_SCHEMA_VERSION,
                acknowledged_at_unix_ms: ts_ms,
                record_key: req.record_key.clone(),
                display_index,
                display_name: rec.display_name.clone(),
                original_level: rec.original_level,
                state_fingerprint: state_fp.clone(),
                record_fingerprint: rec_fp,
                reason: LEGACY_DVC_ACK_REASON.to_string(),
                evidence_kind: LEGACY_DVC_ARCHIVE_SEMANTICS.to_string(),
            };
            let archive_json = serde_json::to_vec_pretty(&archive_entry)
                .map_err(|e| format!("序列化归档证据失败：{e}。已保留原记录"))?;
            let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
            let archive_path = archive_dir.join(format!(
                "legacy_ack_{}_{}_{}_{}.json",
                req.record_key,
                ts_ms,
                std::process::id(),
                seq
            ));
            let mut af = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&archive_path)
                .map_err(|e| format!("创建归档证据文件失败（{}）：{e}。已保留原记录", archive_path.display()))?;
            if let Err(e) = af.write_all(&archive_json).and_then(|_| af.sync_all()) {
                drop(af);
                let _ = fs::remove_file(&archive_path);
                return Err(format!("写入归档证据失败：{e}。已保留原记录"));
            }
            drop(af);

            // Verify archive file contents on disk before removing the original record.
            let verified_bytes = fs::read(&archive_path)
                .map_err(|e| format!("回读校验归档证据失败：{e}。已保留原记录"))?;
            if verified_bytes != archive_json {
                return Err("归档证据回读校验不一致，已拒绝移除原记录".into());
            }
            let _: LegacyDvcArchiveEntry = serde_json::from_slice(&verified_bytes)
                .map_err(|e| format!("归档证据 JSON 校验失败：{e}。已保留原记录"))?;

            // 2. Keep a second SHA-256 re-check right before commit to fail closed on external edits
            //    by processes outside the in-process `SystemRestoreStore` lock.
            let recheck_meta = fs::symlink_metadata(&self.state_path)
                .map_err(|e| format!("提交前检查还原记录失败：{e}。已保留原记录"))?;
            if !recheck_meta.is_file() || is_link(&recheck_meta) {
                return Err("提交前检测到还原记录路径异常，已取消移除".into());
            }
            let recheck_bytes = fs::read(&self.state_path)
                .map_err(|e| format!("提交前读取还原记录失败：{e}。已保留原记录"))?;
            if sha256_hex(&recheck_bytes) != req.expected_state_fingerprint {
                return Err("归档期间原还原记录已发生变化，已取消移除并保留当前文件".into());
            }

            // 3. Remove ONLY the acknowledged legacy record and atomically persist.
            state.dvc_displays.remove(&req.record_key);
            self.save_atomic(&state)?;

            let remaining_empty = state.is_empty();
            let remaining_count = state.apo_configs.len()
                + usize::from(state.default_recording_device.is_some())
                + state.mic_volumes.len()
                + state.dvc_displays.len();
            let remaining_legacy_records = if remaining_empty {
                Vec::new()
            } else {
                let (new_raw, new_state) = self
                    .read_checked_raw()
                    .map_err(|e| e.to_user_message())?
                    .ok_or_else(|| "确认后重新读取剩余记录失败".to_string())?;
                Self::collect_legacy_dvc_records(&new_raw, &new_state)?
            };

            Ok(LegacyDvcAckResult {
                archive_path,
                remaining_empty,
                remaining_count,
                remaining_legacy_records,
            })
        })
    }

    /// Atomically persists the state file, or removes it when empty.
    fn save_atomic(&self, state: &SystemRestoreState) -> Result<(), String> {
        state.validate()?;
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

    /// Caller MUST hold `with_store_lock`.
    fn load_for_mutation(&self) -> Result<SystemRestoreState, String> {
        match self.read_checked_raw() {
            Ok(Some((_, state))) => Ok(state),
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
        self.with_store_lock(|| {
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
        })
    }

    /// Persists original microphone volume & mute per device ID BEFORE modifying mic settings.
    /// Existing device records are NEVER overwritten on repeated enables.
    pub fn record_mic_volume_originals(&self, entries: &[SavedMicVolumeRecord]) -> Result<(), String> {
        if entries.is_empty() {
            return Ok(());
        }
        self.with_store_lock(|| {
            let mut state = self.load_for_mutation()?;
            for entry in entries {
                if entry.device_id.trim().is_empty() || !(0.0..=1.0).contains(&entry.original_volume) {
                    return Err("无法记录麦克风原始值：设备标识或音量无效".into());
                }
                state.mic_volumes.entry(entry.device_id.clone()).or_insert_with(|| entry.clone());
            }
            self.save_atomic(&state)
        })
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
        self.with_store_lock(|| {
            let mut state = self.load_for_mutation()?;
            if state.default_recording_device.is_none() {
                state.default_recording_device = Some(record);
            }
            self.save_atomic(&state)
        })
    }

    #[cfg(test)]
    pub(crate) fn add_mock_install(&mut self, label: &str) -> String {
        let dir = self.path().parent().unwrap();
        #[cfg(unix)]
        let dir = dir.canonicalize().unwrap();
        let root = dir.join(label);
        let path = root.join("config").join("config.txt");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "").unwrap();
        self.mock_installs.push(root);
        path.to_str().unwrap().to_owned()
    }

    fn apo_target(&self, recorded: &str) -> Result<crate::mic::ApoTarget, String> {
        #[cfg(test)]
        {
            let root = self.mock_installs.iter()
                .find(|root| root.join("config").join("config.txt").to_str() == Some(recorded))
                .ok_or("未检测到可信 APO 安装路径")?;
            crate::mic::ApoTarget::mock_install(root, recorded)
        }
        #[cfg(not(test))]
        crate::mic::ApoTarget::detect(Some(recorded))
    }

    fn restore_apo<B: RestoreBackend>(
        &self, record: &SavedApoRecord, backend: &mut B,
    ) -> Result<(), String> {
        let target = self.apo_target(&record.config_path)?;
        backend.restore_apo_config(&target)
    }

    pub(crate) fn restore_saved_apo<B: RestoreBackend>(
        &self, record: &SavedApoRecord, backend: &mut B,
    ) -> Result<(), String> {
        self.restore_apo(record, backend)
            .and_then(|()| self.clear_apo_config(&record.config_path))
            .map_err(|e| format!("{e}。{}", manual_steps_apo()))
    }

    /// Persists Equalizer APO config path BEFORE injecting our fenced block.
    pub fn record_apo_config(&self, config_path: &str) -> Result<(), String> {
        self.with_store_lock(|| {
            let mut state = self.load_for_mutation()?;
            self.apo_target(config_path)?;
            for previous in state.apo_configs.keys() {
                self.apo_target(previous)?;
            }
            state.apo_configs.entry(config_path.to_owned()).or_insert_with(|| SavedApoRecord {
                config_path: config_path.to_owned(),
            });
            self.save_atomic(&state)
        })
    }

    pub fn clear_dvc_displays(&self, succeeded_ids: &[String]) -> Result<(), String> {
        if succeeded_ids.is_empty() {
            return Ok(());
        }
        self.with_store_lock(|| {
            let Some((_, mut state)) = self.read_checked_raw().map_err(|e| e.to_user_message())? else {
                return Ok(());
            };
            for id in succeeded_ids {
                state.dvc_displays.remove(id);
            }
            self.save_atomic(&state)
        })
    }

    pub fn clear_mic_volumes(&self, succeeded_ids: &[String]) -> Result<(), String> {
        if succeeded_ids.is_empty() {
            return Ok(());
        }
        self.with_store_lock(|| {
            let Some((_, mut state)) = self.read_checked_raw().map_err(|e| e.to_user_message())? else {
                return Ok(());
            };
            for id in succeeded_ids {
                state.mic_volumes.remove(id);
            }
            self.save_atomic(&state)
        })
    }

    pub fn clear_default_recording_device(&self) -> Result<(), String> {
        self.with_store_lock(|| {
            let Some((_, mut state)) = self.read_checked_raw().map_err(|e| e.to_user_message())? else {
                return Ok(());
            };
            state.default_recording_device = None;
            self.save_atomic(&state)
        })
    }

    fn clear_apo_config(&self, config_path: &str) -> Result<(), String> {
        self.with_store_lock(|| {
            let Some((_, mut state)) = self.read_checked_raw().map_err(|e| e.to_user_message())? else {
                return Ok(());
            };
            if state.apo_configs.remove(config_path).is_none() {
                return Ok(());
            }
            self.save_atomic(&state)
        })
    }

    /// Runs recovery for all persisted entries using the supplied backend.
    /// - Succeeded entries are removed from disk.
    /// - Failed entries (e.g. unplugged device/monitor or permission error) are KEPT on disk
    ///   and reported with manual restore steps.
    /// - Corrupted state files are NEVER overwritten or deleted.
    pub fn recover_with<B: RestoreBackend>(&self, backend: &mut B) -> RecoveryReport {
        let path_str = self.state_path.to_string_lossy().to_string();
        let (original_raw, state) = match self.with_store_lock(|| self.read_checked_raw()) {
            Ok(None) => return RecoveryReport::default(),
            Ok(Some(pair)) => pair,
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
                    legacy_dvc_records: Vec::new(),
                };
            }
        };
        let original_sha = sha256_hex(&original_raw);
        let mut remaining = SystemRestoreState::default();
        let mut restored_count = 0usize;
        let mut failures: Vec<RecoveryFailure> = Vec::new();
        let mut manual_instructions: Vec<String> = Vec::new();

        // 1. Equalizer APO configs
        for (path_key, rec) in state.apo_configs {
            match self.restore_apo(&rec, backend) {
                Ok(()) => restored_count += 1,
                Err(reason) => {
                    let steps = manual_steps_apo();
                    manual_instructions.push(steps.clone());
                    failures.push(RecoveryFailure {
                        kind: "equalizer_apo".into(),
                        target: rec.config_path.clone(),
                        reason,
                        manual_steps: steps,
                        record_key: None,
                    });
                    remaining.apo_configs.insert(path_key, rec);
                }
            }
        }

        // 2. Default recording device
        if let Some(rec) = state.default_recording_device {
            match rec.role_ids().and_then(|_| backend.restore_default_recording_device(&rec)) {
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
                        record_key: None,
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
                        record_key: None,
                    });
                    remaining.mic_volumes.insert(id_key, rec);
                }
            }
        }

        // 4. NVIDIA DVC (keyed by stable display ID; legacy/mismatched records are never guessed)
        for (id_key, rec) in state.dvc_displays {
            let is_legacy = is_legacy_dvc_index_only(&id_key, &rec);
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
                        record_key: if is_legacy { Some(id_key.clone()) } else { None },
                    });
                    remaining.dvc_displays.insert(id_key, rec);
                }
            }
        }

        let mut remaining_count = remaining.apo_configs.len()
            + usize::from(remaining.default_recording_device.is_some())
            + remaining.mic_volumes.len()
            + remaining.dvc_displays.len();

        // Do not reserialize a wholly failed recovery. Preserve the exact evidence.
        let mut legacy_dvc_records = Vec::new();
        if restored_count > 0 || remaining.is_empty() {
            // Store lock was released during backend I/O; re-acquire for exact SHA-256 check + commit.
            let (saved, refreshed_legacy) = self.with_store_lock(|| {
                let save_res = match self.read_checked_raw() {
                    Ok(Some((current_raw, _))) if sha256_hex(&current_raw) == original_sha => {
                        self.save_atomic(&remaining)
                    }
                    Ok(_) => Err("还原期间记录已改变，已取消清理".into()),
                    Err(err) => Err(err.to_user_message()),
                };
                let legacy = if save_res.is_ok() && !remaining.is_empty() {
                    self.read_checked_raw()
                        .ok()
                        .flatten()
                        .and_then(|(new_raw, new_state)| {
                            Self::collect_legacy_dvc_records(&new_raw, &new_state).ok()
                        })
                        .unwrap_or_default()
                } else {
                    Vec::new()
                };
                (save_res, legacy)
            });
            if let Err(save_err) = saved {
                remaining_count += restored_count;
                let steps = format!("请备份记录，核对版本及目录写入和删除权限后重试：{}", path_str);
                manual_instructions.push(steps.clone());
                failures.push(RecoveryFailure {
                    kind: "state_file".into(),
                    target: path_str.clone(),
                    reason: save_err,
                    manual_steps: steps,
                    record_key: None,
                });
            } else {
                legacy_dvc_records = refreshed_legacy;
            }
        } else {
            legacy_dvc_records = Self::collect_legacy_dvc_records(&original_raw, &remaining)
                .unwrap_or_default();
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
            legacy_dvc_records,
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
    fn restore_apo_config(&mut self, target: &crate::mic::ApoTarget) -> Result<(), String>;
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
        crate::mic::restore_default_recording_device_by_id(record)
    }

    fn restore_apo_config(&mut self, target: &crate::mic::ApoTarget) -> Result<(), String> {
        target.restore()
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
    let store = SystemRestoreStore::new(&dir);
    let mut report = store.recover_with(&mut LiveRestoreBackend);
    crate::auto_duck::apply_auto_duck_backup_check(&mut report, &dir);
    Ok(report)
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
        driver_range: Option<(i32, i32)>,
        fail_mic: HashSet<String>,
        fail_default_device: bool,
        replace_state_during_restore: Option<PathBuf>,
        fail_apo: HashSet<String>,
        restored_dvc: Vec<(String, i32)>,
        restored_mic: Vec<(String, f32, bool)>,
        restored_default: Vec<(String, String, String)>,
        restored_apo: Vec<String>,
    }

    impl RestoreBackend for MockBackend {
        fn restore_dvc(&mut self, record: &SavedDvcRecord) -> Result<(), String> {
            if self.fail_dvc.contains(&record.display_id) {
                return Err(format!("显示器 {} 已拔出或未匹配", record.display_id));
            }
            if let Some((min, max)) = self.driver_range {
                return crate::nvapi_dvc::restore_with_test_driver(
                    record.original_level, min, max,
                    |level| self.restored_dvc.push((record.display_id.clone(), level)),
                );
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
            if let Some(path) = &self.replace_state_during_restore {
                fs::write(path, br#"{"version":3}"#).unwrap();
            }
            if self.fail_default_device {
                return Err("原默认录音设备不存在".into());
            }
            let (console, media, comm) = record.role_ids()?;
            self.restored_default.push((console.into(), media.into(), comm.into()));
            Ok(())
        }

        fn restore_apo_config(&mut self, target: &crate::mic::ApoTarget) -> Result<(), String> {
            if self.fail_apo.contains(target.name()) {
                return Err("config.txt 无写权限".into());
            }
            self.restored_apo.push(target.name().to_owned());
            Ok(())
        }
    }

    #[test]
    fn r6_invalid_state_is_never_replayed_rewritten_or_cleared() {
        let dir = temp_dir("invalid_r6");
        let store = SystemRestoreStore::new(&dir);
        for raw in [
            r#"{"version":2}"#,
            r#"{"version":2,"defaultRecordingDevice":{"consoleDeviceId":"m"}}"#,
            r#"{"version":1,"micVolumes":{"m":{"deviceId":"m","originalVolume":0.5,"originalMute":false},"m":{"deviceId":"m","originalVolume":0.8,"originalMute":true}}}"#,
            r#"{"version":1,"version":1}"#,
            r#"{"version":1,"defaultRecordingDevice":{"consoleDeviceId":"m","consoleDeviceId":"m"}}"#,
            r#"{"version":1,"micVolumes":{"m":["m",null,0.5,false]}}"#,
            r#"{"version":0}"#,
            r#"{"version":1,"future":{"original":2}}"#,
            r#"{"version":1,"micVolumes":{"m":{"deviceId":"m","originalVolume":0.5,"originalMute":false,"extra":1}}}"#,
            r#"{"version":1,"defaultRecordingDevice":{"consoleDeviceId":"m","extra":null}}"#,
            r#"{"version":1,"dvcDisplays":{"0":{"displayIndex":0,"originalLevel":50,"other":true}}}"#,
            r#"{"version":1,"apoConfigs":{"x":{"configPath":"x","extra":0}}}"#,
            r#"[1]"#,
            r#"{"version":1,"micVolumes":[]}"#,
            r#"{"version":1,"apoConfigs":{"x":["x"]}}"#,
            r#"{"version":1,"defaultRecordingDevice":["m"]}"#,
            r#"{"version":1,"defaultRecordingDevice":{"consoleDeviceId":" "}}"#,
            r#"{"version":1,"micVolumes":{"m":{"deviceId":"z","originalVolume":0.2,"originalMute":false}}}"#,
            r#"{"version":1,"micVolumes":{"m":{"deviceId":"m","originalVolume":1.5,"originalMute":true}}}"#,
            r#"{"version":1,"dvcDisplays":{"pnp:a":{"displayId":"pnp:b","originalLevel":50}}}"#,
            r#"{"version":1,"apoConfigs":{"x":{"configPath":"y"}}}"#,
            r#"{"version":1,"apoConfigs":{"x":{"configPath":"x"},"x":{"configPath":"x"}}}"#,
            r#"{"version":1,"apoConfigs":{"":{"configPath":""}}}"#,
        ] {
            fs::write(store.path(), raw).unwrap();
            let mut backend = MockBackend::default();
            let report = store.recover_with(&mut backend);
            assert!(report.has_issues && report.corrupted_state_error.is_some(), "{raw}");
            assert!(!report.manual_instructions.is_empty());
            assert_ne!(crate::cli_restore_exit_code(Ok(report)), 0);
            assert!(backend.restored_apo.is_empty() && backend.restored_default.is_empty()
                && backend.restored_mic.is_empty() && backend.restored_dvc.is_empty());
            assert!(store.clear_apo_config("x").is_err());
            assert!(store.record_mic_volume_originals(&[SavedMicVolumeRecord {
                device_id: "new".into(), device_name: None, original_volume: 0.4, original_mute: false,
            }]).is_err());
            assert_eq!(fs::read(store.path()).unwrap(), raw.as_bytes());
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn r6_recovery_never_deletes_a_replaced_record() {
        let dir = temp_dir("replaced");
        let store = SystemRestoreStore::new(&dir);
        fs::write(store.path(), r#"{"version":1,"defaultRecordingDevice":{"consoleDeviceId":"m","multimediaDeviceId":"media","commDeviceId":"comm"}}"#).unwrap();
        let mut backend = MockBackend {
            replace_state_during_restore: Some(store.path().to_owned()),
            ..Default::default()
        };
        let report = store.recover_with(&mut backend);
        assert!(report.has_issues);
        assert_eq!(fs::read(store.path()).unwrap(), br#"{"version":3}"#);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn sparse_v1_preserves_original_roles_and_restores_independent_volume_once() {
        let dir = temp_dir("v1");
        let store = SystemRestoreStore::new(&dir);
        let raw = r#"{"version":1,"micVolumes":{"m":{"deviceId":"m","originalVolume":0.5,"originalMute":false}},"defaultRecordingDevice":{"consoleDeviceId":"A"}}"#;
        fs::write(store.path(), raw).unwrap();
        let mut backend = MockBackend::default();
        let report = store.recover_with(&mut backend);
        assert_eq!(report.restored_count, 1);
        assert_eq!(report.remaining_count, 1);
        assert_eq!(report.failures[0].kind, "default_recording_device");
        assert!(report.failures[0].manual_steps.contains("手动"));
        assert_ne!(crate::cli_restore_exit_code(Ok(report)), 0);
        let pending = store.load_checked().unwrap().unwrap();
        assert_eq!(
            pending.default_recording_device,
            SystemRestoreState::parse(raw).unwrap().default_recording_device
        );
        let before_retry = fs::read(store.path()).unwrap();
        assert_eq!(store.recover_with(&mut backend).restored_count, 0);
        assert_eq!(fs::read(store.path()).unwrap(), before_retry);
        assert!(backend.restored_default.is_empty());
        assert_eq!(backend.restored_mic, [("m".to_string(), 0.5, false)]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn incomplete_role_sets_never_reach_the_backend() {
        let dir = temp_dir("incomplete_roles");
        let store = SystemRestoreStore::new(&dir);
        for raw in [
            r#"{"version":1,"defaultRecordingDevice":{"consoleDeviceId":"A","multimediaDeviceId":"B"}}"#,
            r#"{"version":1,"defaultRecordingDevice":{"consoleDeviceId":"A","commDeviceId":"C"}} "#,
        ] {
            fs::write(store.path(), raw).unwrap();
            let mut backend = MockBackend {
                replace_state_during_restore: Some(store.path().to_owned()),
                ..Default::default()
            };
            let report = store.recover_with(&mut backend);
            assert_eq!(report.restored_count, 0);
            assert_eq!(report.remaining_count, 1);
            assert!(report.failures[0].reason.contains("缺少"));
            assert_eq!(fs::read(store.path()).unwrap(), raw.as_bytes());
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn invalid_driver_ranges_and_out_of_range_dvc_keep_exact_record_without_writing() {
        let dir = temp_dir("dvc_range");
        let store = SystemRestoreStore::new(&dir);
        for (min, max, original) in [(0, 100, -1), (0, 100, 101), (50, 50, 50), (100, 0, 50)] {
            let raw = format!(
                r#"{{"version":1,"dvcDisplays":{{"pnp:panel":{{"displayId":"pnp:panel","originalLevel":{original}}}}}}}"#
            );
            fs::write(store.path(), &raw).unwrap();
            let mut backend = MockBackend { driver_range: Some((min, max)), ..Default::default() };
            let report = store.recover_with(&mut backend);
            assert!(backend.restored_dvc.is_empty());
            assert_eq!(report.restored_count, 0);
            assert_eq!(report.remaining_count, 1);
            assert_eq!(report.failures[0].kind, "dvc");
            assert!(report.failures[0].reason.contains("范围"));
            assert_ne!(crate::cli_restore_exit_code(Ok(report)), 0);
            assert_eq!(fs::read(store.path()).unwrap(), raw.as_bytes());
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn r6_empty_cleanup_failure_is_reported() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp_dir("empty_cleanup");
        let store = SystemRestoreStore::new(&dir);
        let raw = br#"{"version":1}"#;
        fs::write(store.path(), raw).unwrap();
        let permissions = fs::metadata(&dir).unwrap().permissions();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o500)).unwrap();
        let report = store.recover_with(&mut MockBackend::default());
        fs::set_permissions(&dir, permissions).unwrap();
        assert!(report.has_issues && !report.manual_instructions.is_empty());
        assert_eq!(report.failures[0].kind, "state_file");
        assert_ne!(crate::cli_restore_exit_code(Ok(report)), 0);
        assert_eq!(fs::read(store.path()).unwrap(), raw);
        assert!(!store.recover_with(&mut MockBackend::default()).has_issues);
        assert!(!store.path().exists());
        fs::remove_dir_all(dir).unwrap();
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
        let mut store = SystemRestoreStore::new(&dir);
        let apo = store.add_mock_install("EqualizerAPO");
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
                multimedia_device_id: Some("media-mic".into()),
                comm_device_id: Some("{0.0.1.00000000}.{mic-comm}".into()),
                comm_device_name: Some("Headset Mic".into()),
            })
            .unwrap();
        store
            .record_apo_config(&apo)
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
                multimedia_device_id: None,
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
        assert_eq!(
            loaded.default_recording_device.unwrap().multimedia_device_id.as_deref(),
            Some("media-mic")
        );
        assert_eq!(loaded.apo_configs.len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn startup_auto_restore_recovers_all_four_subsystems_and_cleans_file() {
        let dir = temp_dir("startup_ok");
        let mut store = SystemRestoreStore::new(&dir);
        let apo = store.add_mock_install("EqualizerAPO");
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
                multimedia_device_id: Some("media".into()),
                comm_device_id: Some("comm".into()),
                comm_device_name: None,
            })
            .unwrap();
        store.record_apo_config(&apo).unwrap();

        let mut backend = MockBackend::default();
        let report = startup_recover_if_primary(true, &store, &mut backend).unwrap();

        assert!(report.attempted);
        assert!(!report.has_issues);
        assert_eq!(report.restored_count, 4);
        assert_eq!(report.remaining_count, 0);
        assert_eq!(backend.restored_dvc, vec![(disp_id, 50)]);
        assert_eq!(backend.restored_mic, vec![("mic-1".into(), 0.45, false)]);
        assert_eq!(backend.restored_default, [("mic-1".into(), "media".into(), "comm".into())]);
        assert_eq!(backend.restored_apo, vec![apo]);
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

    #[test]
    fn legacy_dvc_ack_default_deny_and_rejects_wildcard_stable_id_and_stale_fingerprints() {
        let dir = temp_dir("legacy_ack_deny");
        let store = SystemRestoreStore::new(&dir);
        let stable_id = "pnp:\\\\?\\DISPLAY#BNQ7F91#main";
        let stable_json = serde_json::to_string(&stable_id).unwrap();
        let raw = format!(
            r#"{{
  "version": 1,
  "dvcDisplays": {{
    "0": {{ "displayIndex": 0, "originalLevel": 50 }},
    {stable_json}: {{ "displayId": {stable_json}, "displayIndex": 0, "displayName": "BenQ", "originalLevel": 70 }}
  }}
}}"#
        );
        fs::write(store.path(), &raw).unwrap();
        let report = store.recover_with(&mut MockBackend { fail_dvc: [(stable_id).to_string()].into_iter().collect(), ..Default::default() });
        assert!(report.corrupted_state_error.is_none());
        assert_eq!(report.legacy_dvc_records.len(), 1);
        let info = &report.legacy_dvc_records[0];
        assert_eq!(info.record_key, "0");
        assert_eq!(info.original_level, 50);

        let valid = LegacyDvcAckRequest {
            record_key: info.record_key.clone(),
            expected_state_fingerprint: info.state_fingerprint.clone(),
            expected_record_fingerprint: info.record_fingerprint.clone(),
            expected_original_level: info.original_level,
            user_confirmed_manual_restore: true,
        };

        assert!(store.acknowledge_legacy_dvc_record(&LegacyDvcAckRequest {
            user_confirmed_manual_restore: false,
            ..valid.clone()
        }).is_err());
        assert!(store.acknowledge_legacy_dvc_record(&LegacyDvcAckRequest {
            record_key: "*".into(),
            ..valid.clone()
        }).is_err());
        assert!(store.acknowledge_legacy_dvc_record(&LegacyDvcAckRequest {
            record_key: stable_id.into(),
            ..valid.clone()
        }).is_err());
        assert!(store.acknowledge_legacy_dvc_record(&LegacyDvcAckRequest {
            expected_state_fingerprint: "0".repeat(64),
            ..valid.clone()
        }).is_err());
        assert!(store.acknowledge_legacy_dvc_record(&LegacyDvcAckRequest {
            expected_record_fingerprint: "f".repeat(64),
            ..valid.clone()
        }).is_err());
        assert!(store.acknowledge_legacy_dvc_record(&LegacyDvcAckRequest {
            expected_original_level: 55,
            ..valid.clone()
        }).is_err());
        assert!(store.acknowledge_legacy_dvc_record(&LegacyDvcAckRequest {
            expected_state_fingerprint: "not-hex".into(),
            ..valid.clone()
        }).is_err());

        assert_eq!(fs::read_to_string(store.path()).unwrap(), raw);
        assert!(!dir.join(LEGACY_DVC_ARCHIVE_DIR).exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_dvc_ack_archives_and_removes_only_target_record_and_blocks_replay() {
        let dir = temp_dir("legacy_ack_multi");
        let store = SystemRestoreStore::new(&dir);
        let stable_id = "pnp:\\\\?\\DISPLAY#BNQ7F91#main";
        let stable_json = serde_json::to_string(&stable_id).unwrap();
        let raw = format!(
            r#"{{
  "version": 1,
  "dvcDisplays": {{
    "0": {{ "displayIndex": 0, "originalLevel": 50 }},
    "1": {{ "displayIndex": 1, "displayName": "Old Secondary", "originalLevel": 65 }},
    {stable_json}: {{ "displayId": {stable_json}, "displayIndex": 0, "originalLevel": 70 }}
  }}
}}"#
        );
        fs::write(store.path(), &raw).unwrap();
        let report = store.recover_with(&mut MockBackend { fail_dvc: [(stable_id).to_string()].into_iter().collect(), ..Default::default() });
        assert!(report.corrupted_state_error.is_none());
        assert_eq!(report.legacy_dvc_records.len(), 2);
        let rec0 = report.legacy_dvc_records.iter().find(|r| r.record_key == "0").unwrap();

        let req0 = LegacyDvcAckRequest {
            record_key: "0".into(),
            expected_state_fingerprint: rec0.state_fingerprint.clone(),
            expected_record_fingerprint: rec0.record_fingerprint.clone(),
            expected_original_level: rec0.original_level,
            user_confirmed_manual_restore: true,
        };
        let res = store.acknowledge_legacy_dvc_record(&req0).unwrap();
        assert!(!res.remaining_empty);
        assert_eq!(res.remaining_count, 2);
        assert_eq!(res.remaining_legacy_records.len(), 1);
        assert_eq!(res.remaining_legacy_records[0].record_key, "1");
        assert!(res.archive_path.exists());
        let archived: LegacyDvcArchiveEntry = serde_json::from_slice(&fs::read(&res.archive_path).unwrap()).unwrap();
        assert_eq!(archived.schema_version, LEGACY_DVC_ARCHIVE_SCHEMA_VERSION);
        assert_eq!(archived.record_key, "0");
        assert_eq!(archived.original_level, 50);
        assert_eq!(archived.state_fingerprint, rec0.state_fingerprint);

        // Replay of old fingerprint must fail and never overwrite archive.
        assert!(store.acknowledge_legacy_dvc_record(&req0).is_err());
        let after = store.load_checked().unwrap().unwrap();
        assert!(!after.dvc_displays.contains_key("0"));
        assert!(after.dvc_displays.contains_key("1"));
        assert!(after.dvc_displays.contains_key(stable_id));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_dvc_ack_last_record_removes_state_file_and_unblocks_restore() {
        let dir = temp_dir("legacy_ack_last");
        let store = SystemRestoreStore::new(&dir);
        fs::write(
            store.path(),
            r#"{"version":1,"dvcDisplays":{"0":{"displayIndex":0,"originalLevel":50}}}"#,
        )
        .unwrap();
        let report = store.recover_with(&mut MockBackend::default());
        assert_ne!(crate::cli_restore_exit_code(Ok(report.clone())), 0);
        let rec0 = &report.legacy_dvc_records[0];
        let res = store
            .acknowledge_legacy_dvc_record(&LegacyDvcAckRequest {
                record_key: "0".into(),
                expected_state_fingerprint: rec0.state_fingerprint.clone(),
                expected_record_fingerprint: rec0.record_fingerprint.clone(),
                expected_original_level: 50,
                user_confirmed_manual_restore: true,
            })
            .unwrap();
        assert!(res.remaining_empty);
        assert_eq!(res.remaining_count, 0);
        assert!(!store.path().exists());
        assert!(res.archive_path.exists());
        let clean = store.recover_with(&mut MockBackend::default());
        assert_eq!(crate::cli_restore_exit_code(Ok(clean)), 0);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_dvc_ack_preserves_corrupted_state_file() {
        let dir = temp_dir("legacy_ack_corrupted");
        let store = SystemRestoreStore::new(&dir);
        let broken = r#"{"version":1,"dvcDisplays":{"0":{"displayIndex":0,"originalLevel":50,"extra":1}}}"#;
        fs::write(store.path(), broken).unwrap();
        let req = LegacyDvcAckRequest {
            record_key: "0".into(),
            expected_state_fingerprint: sha256_hex(broken.as_bytes()),
            expected_record_fingerprint: "a".repeat(64),
            expected_original_level: 50,
            user_confirmed_manual_restore: true,
        };
        assert!(store.acknowledge_legacy_dvc_record(&req).is_err());
        assert_eq!(fs::read_to_string(store.path()).unwrap(), broken);
        assert!(!dir.join(LEGACY_DVC_ARCHIVE_DIR).exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn legacy_dvc_ack_symlink_and_readonly_archive_dir_fail_closed() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = temp_dir("legacy_ack_unix");
        let store = SystemRestoreStore::new(&dir);
        let raw = r#"{"version":1,"dvcDisplays":{"0":{"displayIndex":0,"originalLevel":50}}}"#;
        fs::write(store.path(), raw).unwrap();
        let report = store.recover_with(&mut MockBackend::default());
        let rec0 = &report.legacy_dvc_records[0];
        let req = LegacyDvcAckRequest {
            record_key: "0".into(),
            expected_state_fingerprint: rec0.state_fingerprint.clone(),
            expected_record_fingerprint: rec0.record_fingerprint.clone(),
            expected_original_level: 50,
            user_confirmed_manual_restore: true,
        };

        // Symlinked archive directory must be refused.
        let decoy = temp_dir("legacy_ack_decoy");
        symlink(&decoy, dir.join(LEGACY_DVC_ARCHIVE_DIR)).unwrap();
        assert!(store.acknowledge_legacy_dvc_record(&req).is_err());
        assert_eq!(fs::read_to_string(store.path()).unwrap(), raw);
        fs::remove_file(dir.join(LEGACY_DVC_ARCHIVE_DIR)).unwrap();
        let _ = fs::remove_dir_all(&decoy);

        // Read-only archive directory must fail closed without removing original record.
        let archive_dir = dir.join(LEGACY_DVC_ARCHIVE_DIR);
        fs::create_dir(&archive_dir).unwrap();
        let perms = fs::metadata(&archive_dir).unwrap().permissions();
        fs::set_permissions(&archive_dir, fs::Permissions::from_mode(0o500)).unwrap();
        let err = store.acknowledge_legacy_dvc_record(&req);
        fs::set_permissions(&archive_dir, perms).unwrap();
        assert!(err.is_err());
        assert_eq!(fs::read_to_string(store.path()).unwrap(), raw);
        let _ = fs::remove_dir_all(&dir);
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

    #[test]
    fn r6_concurrent_legacy_ack_and_new_mic_dvc_records_never_lose_data() {
        use std::sync::Barrier;
        let stable_existing = "pnp:\\\\?\\DISPLAY#BNQ7F91#existing".to_string();
        let stable_new = "pnp:\\\\?\\DISPLAY#DEL41C0#new".to_string();

        for round in 0..20 {
            let dir = temp_dir(&format!("concurrent_ack_{round}"));
            let seed = SystemRestoreStore::new(&dir);
            let stable_json = serde_json::to_string(&stable_existing).unwrap();
            let raw = format!(
                r#"{{
  "version": 1,
  "dvcDisplays": {{
    "0": {{ "displayIndex": 0, "originalLevel": 50 }},
    {stable_json}: {{ "displayId": {stable_json}, "displayIndex": 0, "displayName": "Existing", "originalLevel": 60 }}
  }}
}}"#
            );
            fs::write(seed.path(), &raw).unwrap();
            let report = seed.recover_with(&mut MockBackend { fail_dvc: [(stable_existing).to_string()].into_iter().collect(), ..Default::default() });
            assert!(report.corrupted_state_error.is_none());
            let rec0 = report.legacy_dvc_records[0].clone();
            let req = LegacyDvcAckRequest {
                record_key: rec0.record_key,
                expected_state_fingerprint: rec0.state_fingerprint,
                expected_record_fingerprint: rec0.record_fingerprint,
                expected_original_level: rec0.original_level,
                user_confirmed_manual_restore: true,
            };

            let barrier = Arc::new(Barrier::new(3));
            let store_ack = SystemRestoreStore::new(&dir);
            let store_mic = SystemRestoreStore::new(&dir);
            let store_dvc = SystemRestoreStore::new(&dir);

            let b1 = Arc::clone(&barrier);
            let t_ack = std::thread::spawn(move || {
                b1.wait();
                store_ack.acknowledge_legacy_dvc_record(&req)
            });

            let b2 = Arc::clone(&barrier);
            let t_mic = std::thread::spawn(move || {
                b2.wait();
                store_mic.record_mic_volume_originals(&[SavedMicVolumeRecord {
                    device_id: "mic-new".into(),
                    device_name: Some("New Mic".into()),
                    original_volume: 0.4,
                    original_mute: true,
                }])
            });

            let b3 = Arc::clone(&barrier);
            let new_id = stable_new.clone();
            let t_dvc = std::thread::spawn(move || {
                b3.wait();
                store_dvc.record_dvc_originals(&[SavedDvcRecord {
                    display_id: new_id,
                    display_index: Some(1),
                    display_name: Some("New Display".into()),
                    original_level: 75,
                }])
            });

            let ack_res = t_ack.join().unwrap();
            t_mic.join().unwrap().unwrap();
            t_dvc.join().unwrap().unwrap();

            let final_state = seed.load_checked().unwrap().unwrap();
            assert_eq!(final_state.dvc_displays[&stable_existing].original_level, 60);
            assert_eq!(final_state.dvc_displays[&stable_new].original_level, 75);
            assert_eq!(final_state.mic_volumes["mic-new"].original_volume, 0.4);
            assert!(final_state.mic_volumes["mic-new"].original_mute);

            match ack_res {
                Ok(res) => {
                    assert!(!final_state.dvc_displays.contains_key("0"));
                    assert!(res.archive_path.exists());
                }
                Err(_) => {
                    assert!(final_state.dvc_displays.contains_key("0"));
                }
            }
            let _ = fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn r6_concurrent_record_and_clear_on_independent_stores_preserve_all_entries() {
        use std::sync::Barrier;
        let dir = temp_dir("concurrent_record_clear");
        let n = 16usize;
        let barrier = Arc::new(Barrier::new(n));
        let handles: Vec<_> = (0..n)
            .map(|i| {
                let store = SystemRestoreStore::new(&dir);
                let b = Arc::clone(&barrier);
                std::thread::spawn(move || {
                    b.wait();
                    store
                        .record_mic_volume_originals(&[SavedMicVolumeRecord {
                            device_id: format!("mic-{i}"),
                            device_name: Some(format!("Mic {i}")),
                            original_volume: 0.5,
                            original_mute: i % 2 == 0,
                        }])
                        .unwrap();
                    store.clear_mic_volumes(&[format!("other-{i}")]).unwrap();
                })
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        let state = SystemRestoreStore::new(&dir).load_checked().unwrap().unwrap();
        assert_eq!(state.mic_volumes.len(), n);
        for i in 0..n {
            assert_eq!(state.mic_volumes[&format!("mic-{i}")].original_mute, i % 2 == 0);
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn r6_recover_with_releases_store_lock_during_backend_and_fails_closed_on_concurrent_record() {
        use std::sync::mpsc;
        use std::time::Duration;

        struct ConcurrentRecordBackend {
            dir: PathBuf,
            writer_completed: bool,
        }

        impl RestoreBackend for ConcurrentRecordBackend {
            fn restore_dvc(&mut self, _record: &SavedDvcRecord) -> Result<(), String> {
                Ok(())
            }
            fn restore_mic_volume(&mut self, _record: &SavedMicVolumeRecord) -> Result<(), String> {
                Ok(())
            }
            fn restore_default_recording_device(
                &mut self,
                _record: &SavedDefaultRecordingDevice,
            ) -> Result<(), String> {
                // Write from another thread using an independent store handle.
                // This must complete without deadlocking against recover_with.
                let store2 = SystemRestoreStore::new(&self.dir);
                let (tx, rx) = mpsc::channel();
                std::thread::spawn(move || {
                    let res = store2.record_mic_volume_originals(&[SavedMicVolumeRecord {
                        device_id: "mic-concurrent".into(),
                        device_name: Some("Concurrent Mic".into()),
                        original_volume: 0.25,
                        original_mute: true,
                    }]);
                    let _ = tx.send(res);
                });
                let res = rx.recv_timeout(Duration::from_secs(5))
                    .expect("recover_with 不得在 backend.restore_* 期间持有 store 锁");
                res.unwrap();
                self.writer_completed = true;
                Ok(())
            }
            fn restore_apo_config(&mut self, _target: &crate::mic::ApoTarget) -> Result<(), String> {
                Ok(())
            }
        }

        let dir = temp_dir("recover_concurrent_write");
        let store = SystemRestoreStore::new(&dir);
        store
            .record_default_recording_device(SavedDefaultRecordingDevice {
                console_device_id: "orig-mic".into(),
                console_device_name: Some("Original Mic".into()),
                multimedia_device_id: Some("media".into()),
                comm_device_id: Some("comm".into()),
                comm_device_name: None,
            })
            .unwrap();

        let mut backend = ConcurrentRecordBackend {
            dir: dir.clone(),
            writer_completed: false,
        };
        let report = store.recover_with(&mut backend);
        assert!(backend.writer_completed);
        assert!(report.has_issues);
        assert!(report.failures.iter().any(|f| f.kind == "state_file"));

        let final_state = SystemRestoreStore::new(&dir).load_checked().unwrap().unwrap();
        assert_eq!(
            final_state.default_recording_device.as_ref().unwrap().console_device_id,
            "orig-mic"
        );
        assert_eq!(final_state.mic_volumes["mic-concurrent"].original_volume, 0.25);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn apply_legacy_dvc_ack_keeps_has_issues_true_when_concurrent_record_remains() {
        let mut report = RecoveryReport {
            attempted: true,
            has_issues: true,
            restored_count: 0,
            remaining_count: 1,
            state_file_path: Some("state.json".into()),
            corrupted_state_error: None,
            failures: vec![RecoveryFailure {
                kind: "dvc".into(),
                target: "旧版显示器记录 0".into(),
                reason: "legacy".into(),
                manual_steps: "step 0".into(),
                record_key: Some("0".into()),
            }],
            manual_instructions: vec!["step 0".into()],
            legacy_dvc_records: Vec::new(),
        };
        let ack = LegacyDvcAckResult {
            archive_path: PathBuf::from("archive.json"),
            remaining_empty: false,
            remaining_count: 1,
            remaining_legacy_records: Vec::new(),
        };
        apply_legacy_dvc_ack_to_report(&mut report, "0", &ack);
        assert!(report.has_issues, "remaining_count > 0 时绝不可将 has_issues 置为 false");
        assert_eq!(report.remaining_count, 1);
        assert!(report.failures.is_empty(), "不应伪造具体设备失败明细");
        assert_eq!(report.manual_instructions.len(), 1);
        assert!(report.manual_instructions[0].contains("1 条"));
    }

    #[test]
    fn apply_legacy_dvc_ack_preserves_unrelated_failures_and_corrupted_state() {
        let mut report = RecoveryReport {
            attempted: true,
            has_issues: true,
            remaining_count: 2,
            corrupted_state_error: Some("corrupted".into()),
            failures: vec![
                RecoveryFailure {
                    kind: "dvc".into(),
                    target: "旧版显示器记录 0".into(),
                    reason: "legacy".into(),
                    manual_steps: "step 0".into(),
                    record_key: Some("0".into()),
                },
                RecoveryFailure {
                    kind: "mic_volume".into(),
                    target: "USB Mic".into(),
                    reason: "unplugged".into(),
                    manual_steps: "step mic".into(),
                    record_key: None,
                },
            ],
            manual_instructions: vec!["step 0".into(), "step mic".into()],
            ..Default::default()
        };
        let ack = LegacyDvcAckResult {
            archive_path: PathBuf::from("archive.json"),
            remaining_empty: false,
            remaining_count: 1,
            remaining_legacy_records: Vec::new(),
        };
        apply_legacy_dvc_ack_to_report(&mut report, "0", &ack);
        assert!(report.has_issues);
        assert_eq!(report.remaining_count, 1);
        assert_eq!(report.corrupted_state_error.as_deref(), Some("corrupted"));
        assert_eq!(report.failures.len(), 1);
        assert_eq!(report.failures[0].kind, "mic_volume");
        assert_eq!(report.manual_instructions, vec!["step mic".to_string()]);
    }

    #[test]
    fn apply_legacy_dvc_ack_clears_report_when_last_record_acknowledged() {
        let mut report = RecoveryReport {
            attempted: true,
            has_issues: true,
            remaining_count: 1,
            failures: vec![RecoveryFailure {
                kind: "dvc".into(),
                target: "旧版显示器记录 0".into(),
                reason: "legacy".into(),
                manual_steps: "step 0".into(),
                record_key: Some("0".into()),
            }],
            manual_instructions: vec!["step 0".into()],
            ..Default::default()
        };
        let ack = LegacyDvcAckResult {
            archive_path: PathBuf::from("archive.json"),
            remaining_empty: true,
            remaining_count: 0,
            remaining_legacy_records: Vec::new(),
        };
        apply_legacy_dvc_ack_to_report(&mut report, "0", &ack);
        assert!(!report.has_issues);
        assert_eq!(report.remaining_count, 0);
        assert!(report.failures.is_empty());
        assert!(report.manual_instructions.is_empty());
    }

    #[test]
    fn legacy_dvc_archive_semantics_defaults_for_v1_and_marks_new_entries() {
        // Already-saved v1 archive JSON without `evidenceKind` stays readable.
        let v1_json = format!(
            r#"{{
  "schemaVersion": 1,
  "acknowledgedAtUnixMs": 1700000000000,
  "recordKey": "0",
  "displayIndex": 0,
  "displayName": null,
  "originalLevel": 50,
  "stateFingerprint": "{}",
  "recordFingerprint": "{}",
  "reason": "{}"
}}"#,
            "a".repeat(64),
            "b".repeat(64),
            LEGACY_DVC_ACK_REASON
        );
        let parsed: LegacyDvcArchiveEntry = serde_json::from_str(&v1_json).unwrap();
        assert_eq!(parsed.schema_version, LEGACY_DVC_ARCHIVE_SCHEMA_VERSION);
        assert_eq!(parsed.evidence_kind, LEGACY_DVC_ARCHIVE_SEMANTICS);

        // Newly written archive records intent-only semantics explicitly.
        let dir = temp_dir("legacy_ack_semantics");
        let store = SystemRestoreStore::new(&dir);
        fs::write(
            store.path(),
            r#"{"version":1,"dvcDisplays":{"0":{"displayIndex":0,"originalLevel":50}}}"#,
        )
        .unwrap();
        let report = store.recover_with(&mut MockBackend::default());
        let rec0 = &report.legacy_dvc_records[0];
        let res = store
            .acknowledge_legacy_dvc_record(&LegacyDvcAckRequest {
                record_key: "0".into(),
                expected_state_fingerprint: rec0.state_fingerprint.clone(),
                expected_record_fingerprint: rec0.record_fingerprint.clone(),
                expected_original_level: 50,
                user_confirmed_manual_restore: true,
            })
            .unwrap();
        let archived: LegacyDvcArchiveEntry =
            serde_json::from_slice(&fs::read(&res.archive_path).unwrap()).unwrap();
        assert_eq!(archived.evidence_kind, LEGACY_DVC_ARCHIVE_SEMANTICS);
        let _ = fs::remove_dir_all(&dir);
    }
}
