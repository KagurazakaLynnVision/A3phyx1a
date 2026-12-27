use serde::Serialize;

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemTweaksStatus {
    supported: bool,
    has_backup: bool,
    backup_date: Option<String>,
    game_dvr_enabled: Option<u32>,
    app_capture_enabled: Option<u32>,
    auto_game_mode_enabled: Option<u32>,
}

enum Action {
    Status,
    Apply,
    Restore,
}

#[tauri::command]
pub fn get_system_tweaks_status(app: tauri::AppHandle) -> Result<SystemTweaksStatus, String> {
    run(app, Action::Status)
}

#[tauri::command]
pub fn apply_safe_system_tweaks(app: tauri::AppHandle) -> Result<SystemTweaksStatus, String> {
    run(app, Action::Apply)
}

#[tauri::command]
pub fn restore_safe_system_tweaks(app: tauri::AppHandle) -> Result<SystemTweaksStatus, String> {
    run(app, Action::Restore)
}

#[cfg(not(windows))]
fn run(_: tauri::AppHandle, action: Action) -> Result<SystemTweaksStatus, String> {
    match action {
        Action::Status => Ok(SystemTweaksStatus::default()),
        _ => Err("仅 Windows 支持自动应用系统设置".into()),
    }
}

#[cfg(windows)]
use windows_settings::run;

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebloatStatus {
    supported: bool,
    backup_date: Option<String>,
    states: std::collections::BTreeMap<&'static str, &'static str>,
    warnings: Vec<String>,
}

#[tauri::command]
pub fn get_debloat_status(app: tauri::AppHandle) -> Result<DebloatStatus, String> {
    run_debloat(app, Action::Status, Vec::new())
}

#[tauri::command]
pub fn apply_safe_debloat_tweaks(app: tauri::AppHandle, selected: Vec<String>) -> Result<DebloatStatus, String> {
    run_debloat(app, Action::Apply, selected)
}

#[tauri::command]
pub fn restore_safe_debloat_tweaks(app: tauri::AppHandle) -> Result<DebloatStatus, String> {
    run_debloat(app, Action::Restore, Vec::new())
}

#[cfg(not(windows))]
fn run_debloat(_: tauri::AppHandle, action: Action, _: Vec<String>) -> Result<DebloatStatus, String> {
    match action {
        Action::Status => Ok(DebloatStatus::default()),
        _ => Err("仅 Windows 桌面端支持降噪设置".into()),
    }
}

#[cfg(windows)]
use windows_settings::run_debloat;

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatencyTweaksStatus {
    supported: bool,
    backup_date: Option<String>,
    states: std::collections::BTreeMap<&'static str, &'static str>,
    warnings: Vec<String>,
}

/// Parses semicolon-separated `Key=Val;` tokens in `DirectXUserGlobalSettings`,
/// preserves all unrelated tokens (e.g. `VRROptimizeEnable=1`), and sets or appends `key=value;`.
pub fn merge_dx_global_settings(existing: Option<&str>, key: &str, value: &str) -> String {
    let mut tokens: Vec<String> = Vec::new();
    let mut replaced = false;
    if let Some(raw) = existing {
        for part in raw.split(';') {
            let trimmed = part.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some((k, _)) = trimmed.split_once('=') {
                if k.trim().eq_ignore_ascii_case(key) {
                    if !replaced {
                        tokens.push(format!("{key}={value}"));
                        replaced = true;
                    }
                    continue;
                }
            }
            tokens.push(trimmed.to_owned());
        }
    }
    if !replaced {
        tokens.push(format!("{key}={value}"));
    }
    format!("{};", tokens.join(";"))
}

pub fn read_dx_global_setting<'a>(existing: Option<&'a str>, key: &str) -> Option<&'a str> {
    existing?.split(';').find_map(|part| {
        let (k, v) = part.trim().split_once('=')?;
        if k.trim().eq_ignore_ascii_case(key) {
            Some(v.trim())
        } else {
            None
        }
    })
}

#[tauri::command]
pub fn get_latency_tweaks_status(app: tauri::AppHandle) -> Result<LatencyTweaksStatus, String> {
    run_latency(app, Action::Status, Vec::new())
}

#[tauri::command]
pub fn apply_safe_latency_tweaks(
    app: tauri::AppHandle,
    selected: Vec<String>,
) -> Result<LatencyTweaksStatus, String> {
    run_latency(app, Action::Apply, selected)
}

#[tauri::command]
pub fn restore_safe_latency_tweaks(app: tauri::AppHandle) -> Result<LatencyTweaksStatus, String> {
    run_latency(app, Action::Restore, Vec::new())
}

#[cfg(not(windows))]
fn run_latency(_: tauri::AppHandle, action: Action, _: Vec<String>) -> Result<LatencyTweaksStatus, String> {
    match action {
        Action::Status => Ok(LatencyTweaksStatus::default()),
        _ => Err("仅 Windows 桌面端支持低延迟注册表优化".into()),
    }
}

#[cfg(windows)]
use windows_settings::run_latency;

#[cfg(windows)]
mod windows_settings {
    use super::*;
    use serde::Deserialize;
    use std::{collections::BTreeMap, fs, io, os::windows::fs::OpenOptionsExt, path::Path, sync::Mutex};
    use tauri::Manager;
    use winreg::{enums::*, RegKey};

    static LOCK: Mutex<()> = Mutex::new(());
    const SETTINGS: [(&str, &str); 3] = [
        (r"System\GameConfigStore", "GameDVR_Enabled"),
        (r"Software\Microsoft\Windows\CurrentVersion\GameDVR", "AppCaptureEnabled"),
        // Official Windows 10/11 per-user Game Mode toggle in HKCU.
        (r"Software\Microsoft\GameBar", "AutoGameModeEnabled"),
    ];

    // Explicit null means absent. Reject missing fields instead of deleting values.
    #[derive(Serialize, Deserialize)]
    struct SystemTweaksBackup {
        timestamp: String,
        #[serde(deserialize_with = "Deserialize::deserialize")]
        game_dvr_enabled: Option<u32>,
        #[serde(deserialize_with = "Deserialize::deserialize")]
        app_capture_enabled: Option<u32>,
        #[serde(deserialize_with = "Deserialize::deserialize")]
        auto_game_mode_enabled: Option<u32>,
    }

    type Values = [Option<u32>; 3];

    #[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
    enum Original {
        MissingKey,
        MissingValue,
        Dword(u32),
    }

    impl Original {
        fn value(self) -> Option<u32> {
            match self {
                Self::Dword(n) => Some(n),
                Self::MissingKey | Self::MissingValue => None,
            }
        }
    }

    fn read_value(root: &RegKey, path: &str, name: &str) -> Result<Original, String> {
        let key = match root.open_subkey_with_flags(path, KEY_QUERY_VALUE) {
            Ok(key) => key,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Original::MissingKey),
            Err(e) => return Err(format!("读取 {name} 失败：{e}")),
        };
        match key.get_raw_value(name) {
            Ok(raw) if raw.vtype == REG_DWORD && raw.bytes.len() == 4 => {
                let mut bytes = [0; 4];
                bytes.copy_from_slice(&raw.bytes);
                Ok(Original::Dword(u32::from_le_bytes(bytes)))
            }
            Ok(_) => Err(format!("{name} 不是标准 DWORD，已停止操作")),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Original::MissingValue),
            Err(e) => Err(format!("读取 {name} 失败：{e}")),
        }
    }

    fn read(root: &RegKey) -> Result<Values, String> {
        let mut values = [None; 3];
        for (i, (path, name)) in SETTINGS.into_iter().enumerate() {
            values[i] = read_value(root, path, name)?.value();
        }
        Ok(values)
    }

    fn open_for_write(root: &RegKey, path: &str) -> io::Result<RegKey> {
        match root.open_subkey_with_flags(path, KEY_SET_VALUE) {
            Ok(key) => Ok(key),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                root.create_subkey_with_flags(path, KEY_SET_VALUE).map(|(key, _)| key)
            }
            Err(e) => Err(e),
        }
    }

    fn write(root: &RegKey, before: Values, target: Values) -> Result<(), String> {
        for (i, (path, name)) in SETTINGS.into_iter().enumerate() {
            if target[i] == before[i] {
                continue;
            }
            match target[i] {
                Some(value) => open_for_write(root, path)
                    .and_then(|key| key.set_value(name, &value)),
                None => root.open_subkey_with_flags(path, KEY_SET_VALUE)
                    .and_then(|key| key.delete_value(name)),
            }.map_err(|e| format!("修改 {name} 失败：{e}"))?;
        }
        if read(root)? != target {
            return Err("注册表回读校验失败".into());
        }
        Ok(())
    }

    pub(super) fn run(app: tauri::AppHandle, action: Action) -> Result<SystemTweaksStatus, String> {
        let _guard = LOCK.lock().map_err(|_| "请重启软件后重试")?;
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let latest = dir.join("system_tweaks_backup.json");
        let mut backup: Option<SystemTweaksBackup> = match fs::read(&latest) {
            Ok(bytes) => Some(serde_json::from_slice(&bytes)
                .map_err(|e| format!("备份无效，已停止操作：{e}"))?),
            Err(e) if e.kind() == io::ErrorKind::NotFound => None,
            Err(e) => return Err(format!("无法读取备份：{e}")),
        };
        let root = RegKey::predef(HKEY_CURRENT_USER);
        let before = read(&root)?;
        let target = match action {
            Action::Status => before,
            Action::Apply => {
                let now = chrono::Local::now();
                let snapshot = SystemTweaksBackup {
                    timestamp: now.to_rfc3339(),
                    game_dvr_enabled: before[0],
                    app_capture_enabled: before[1],
                    auto_game_mode_enabled: before[2],
                };
                let bytes = serde_json::to_vec_pretty(&snapshot).map_err(|e| e.to_string())?;
                let dated = dir.join(format!("system_tweaks_{}.json", now.format("%Y%m%d_%H%M%S_%9f")));
                crate::videoconfig::atomic_write(&dated, &bytes)?;
                if backup.is_none() {
                    crate::videoconfig::atomic_write(&latest, &bytes)?;
                    backup = Some(snapshot);
                }
                [Some(0), Some(0), Some(1)]
            }
            Action::Restore => {
                let saved = backup.as_ref().ok_or("没有可还原的备份")?;
                [saved.game_dvr_enabled, saved.app_capture_enabled, saved.auto_game_mode_enabled]
            }
        };
        if before != target {
            if let Err(error) = write(&root, before, target) {
                return match read(&root).and_then(|current| write(&root, current, before)) {
                    Ok(()) => Err(format!("{error}，已回退至操作前状态")),
                    Err(e) => Err(format!("{error}，回退失败：{e}。请使用保留的备份还原")),
                };
            }
        }
        if matches!(action, Action::Restore) {
            fs::remove_file(latest).map_err(|e| format!("已还原，但无法清除当前还原点：{e}"))?;
            backup = None;
        }
        Ok(SystemTweaksStatus {
            supported: true,
            has_backup: backup.is_some(),
            backup_date: backup.map(|b| b.timestamp),
            game_dvr_enabled: target[0],
            app_capture_enabled: target[1],
            auto_game_mode_enabled: target[2],
        })
    }

    // Only this table supplies registry paths, names and disable values. Neither
    // IPC nor a backup file may introduce an arbitrary registry destination.
    const ADVANCED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced";
    const CONTENT: &str = r"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager";
    type Entry = (&'static str, &'static str);
    const GROUPS: &[(&str, u32, &[Entry])] = &[
        ("advertising_id", 0, &[
            (r"Software\Microsoft\Windows\CurrentVersion\AdvertisingInfo", "Enabled"),
        ]),
        ("start_bing_search", 0, &[
            (r"Software\Microsoft\Windows\CurrentVersion\Search", "BingSearchEnabled"),
            (r"Software\Microsoft\Windows\CurrentVersion\SearchSettings", "IsDynamicSearchBoxEnabled"),
        ]),
        ("start_recommendations", 0, &[(ADVANCED, "Start_IrisRecommendations")]),
        ("taskbar_widgets", 0, &[(ADVANCED, "TaskbarDa")]),
        ("taskbar_chat", 0, &[(ADVANCED, "TaskbarMn")]),
        ("content_delivery_suggestions", 0, &[
            (CONTENT, "SubscribedContent-338388Enabled"),
            (CONTENT, "SubscribedContent-338389Enabled"),
            (CONTENT, "SystemPaneSuggestionsEnabled"),
            (CONTENT, "SilentInstalledAppsEnabled"),
        ]),
        ("background_apps", 1, &[
            (r"Software\Microsoft\Windows\CurrentVersion\BackgroundAccessApplications", "GlobalUserDisabled"),
        ]),
        ("tailored_experiences", 0, &[
            (r"Software\Microsoft\Windows\CurrentVersion\Privacy", "TailoredExperiencesWithDiagnosticDataEnabled"),
        ]),
    ];

    #[derive(Clone, Serialize, Deserialize)]
    #[serde(deny_unknown_fields)]
    struct DebloatBackup {
        timestamp: String,
        // Value names are unique across GROUPS. Unlisted values are never restored.
        originals: BTreeMap<String, Original>,
    }

    fn load_debloat(path: &Path) -> Result<Option<DebloatBackup>, String> {
        let bytes = match fs::read(path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("无法读取降噪备份：{e}")),
        };
        let saved: DebloatBackup = serde_json::from_slice(&bytes)
            .map_err(|e| format!("降噪备份无效，已停止操作：{e}"))?;
        if saved.originals.is_empty() || saved.timestamp.is_empty() ||
            saved.originals.keys().any(|name| !GROUPS.iter().any(|&(_, _, entries)| {
                entries.iter().any(|&(_, n)| n == name.as_str())
            }))
        {
            return Err("降噪备份内容不受支持，已保留文件并停止操作".into());
        }
        Ok(Some(saved))
    }

    fn save_debloat(path: &Path, backup: Option<&DebloatBackup>) -> Result<(), String> {
        if let Some(saved) = backup {
            let bytes = serde_json::to_vec_pretty(saved).map_err(|e| e.to_string())?;
            crate::videoconfig::atomic_write(path, &bytes)
        } else {
            fs::remove_file(path).map_err(|e| format!("无法清除降噪还原点：{e}"))
        }
    }

    fn group_state(root: &RegKey, entries: &[Entry], off: u32) -> Result<&'static str, String> {
        let mut values = Vec::new();
        for &(path, name) in entries {
            values.push(read_value(root, path, name)?.value());
        }
        Ok(if values.iter().all(Option::is_none) {
            "unset"
        } else if values.iter().all(|&v| v == Some(off)) {
            "off"
        } else if values.iter().all(|&v| v == Some(1 - off)) {
            "on"
        } else {
            "mixed"
        })
    }

    enum WriteError {
        PermissionDenied(String),
        Other(String),
    }

    impl WriteError {
        fn into_message(self) -> String {
            match self {
                Self::PermissionDenied(m) | Self::Other(m) => m,
            }
        }
    }

    fn set_verified(root: &RegKey, (path, name): Entry, target: Original) -> Result<(), WriteError> {
        let value = target.value();
        if read_value(root, path, name).map_err(WriteError::Other)?.value() == value {
            return Ok(());
        }
        let res = match value {
            Some(n) => open_for_write(root, path)
                .and_then(|key| key.set_value(name, &n)),
            // Never remove a shared key, even if it did not exist at snapshot time.
            None => root.open_subkey_with_flags(path, KEY_SET_VALUE)
                .and_then(|key| key.delete_value(name)),
        };
        if let Err(e) = res {
            let msg = format!("修改 {name} 失败：{e}");
            return if e.kind() == io::ErrorKind::PermissionDenied {
                Err(WriteError::PermissionDenied(msg))
            } else {
                Err(WriteError::Other(msg))
            };
        }
        if read_value(root, path, name).map_err(WriteError::Other)?.value() != value {
            return Err(WriteError::Other(format!("{name} 回读校验失败")));
        }
        Ok(())
    }

    pub(super) fn run_debloat(
        app: tauri::AppHandle,
        action: Action,
        selected: Vec<String>,
    ) -> Result<DebloatStatus, String> {
        let _guard = LOCK.lock().map_err(|_| "请重启软件后重试")?;
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let file = dir.join("debloat_backup.json");
        // Serialize read/merge/write across multiple desktop instances as well.
        let _file_guard = if matches!(action, Action::Status) {
            None
        } else {
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            Some(fs::OpenOptions::new().write(true).create(true).truncate(false)
                .share_mode(0).open(dir.join("debloat.lock"))
                .map_err(|e| format!("无法锁定降噪备份，请稍后重试：{e}"))?)
        };
        let mut backup = load_debloat(&file)?;
        let root = RegKey::predef(HKEY_CURRENT_USER);
        if matches!(action, Action::Apply) && (selected.is_empty() ||
            selected.iter().any(|id| !GROUPS.iter().any(|&(key, _, _)| key == id.as_str())))
        {
            return Err("请选择有效的降噪项".into());
        }
        if matches!(action, Action::Restore) && backup.is_none() {
            return Err("没有可还原的降噪备份".into());
        }

        let mut changes = Vec::new();
        let previous = backup.clone();
        for &(id, off, entries) in GROUPS {
            for &(path, name) in entries {
                let target = match action {
                    Action::Apply if selected.iter().any(|s| s == id) => Original::Dword(off),
                    Action::Restore => match backup.as_ref().and_then(|b| b.originals.get(name)) {
                        Some(&original) => original,
                        None => continue,
                    },
                    _ => continue,
                };
                let before = read_value(&root, path, name)?;
                if before.value() == target.value() {
                    continue;
                }
                changes.push(((path, name), before, target));
            }
        }

        let applying = matches!(action, Action::Apply);
        let restoring = matches!(action, Action::Restore);
        let mut action_warnings: Vec<String> = Vec::new();
        let mut applied_entries: Vec<(Entry, Original)> = Vec::new();
        let mut skipped_names: Vec<&'static str> = Vec::new();

        if applying && !changes.is_empty() {
            let mut planned_backup = backup.clone().unwrap_or_else(|| DebloatBackup {
                timestamp: chrono::Local::now().to_rfc3339(),
                originals: BTreeMap::new(),
            });
            for &((_, name), before, _) in &changes {
                planned_backup.originals.entry(name.to_owned()).or_insert(before);
            }
            save_debloat(&file, Some(&planned_backup))
                .map_err(|e| format!("降噪备份失败，未修改设置：{e}"))?;
            backup = Some(planned_backup);
        }

        for &(entry, before, target) in &changes {
            match set_verified(&root, entry, target) {
                Ok(()) => applied_entries.push((entry, before)),
                Err(WriteError::PermissionDenied(_)) if applying || restoring => {
                    // On Windows 11 23H2/24H2+, keys like HKCU\...\Search (BingSearchEnabled)
                    // can be locked by Windows Search ACL or security software. Skip only the
                    // blocked key instead of aborting every other healthy tweak.
                    skipped_names.push(entry.1);
                    action_warnings.push(format!(
                        "{} 被 Windows 系统权限或安全软件拦截（拒绝访问），已跳过该项；其余已选项正常生效。如需强行修改请右键以管理员身份运行或临时放行注册表保护。",
                        entry.1
                    ));
                }
                Err(err) => {
                    let error = err.into_message();
                    let mut failures = Vec::new();
                    for &(key, orig) in applied_entries.iter().rev() {
                        if let Err(e) = set_verified(&root, key, orig) {
                            failures.push(e.into_message());
                        }
                    }
                    if let Err(e) = set_verified(&root, entry, before) {
                        failures.push(e.into_message());
                    }
                    if !failures.is_empty() {
                        return Err(format!("{error}。回退未完成，已保留降噪备份：{}", failures.join("；")));
                    }
                    if applying {
                        save_debloat(&file, previous.as_ref())
                            .map_err(|e| format!("{error}。已回退设置，但无法还原备份文件：{e}"))?;
                    }
                    return Err(format!("{error}。已回退至操作前状态"));
                }
            }
        }

        if applying && !skipped_names.is_empty() {
            if applied_entries.is_empty() {
                let _ = save_debloat(&file, previous.as_ref());
                return Err(format!(
                    "所选项（{}）均被 Windows 系统权限或安全软件拦截（拒绝访问 / os error 5），未修改任何设置。请右键以管理员身份运行本软件，或取消勾选受保护项后重试。",
                    skipped_names.join("、")
                ));
            }
            if let Some(mut saved) = backup.take() {
                for name in &skipped_names {
                    let existed_before = previous
                        .as_ref()
                        .map(|p| p.originals.contains_key(*name))
                        .unwrap_or(false);
                    if !existed_before {
                        saved.originals.remove(*name);
                    }
                }
                backup = if saved.originals.is_empty() { None } else { Some(saved) };
                let _ = save_debloat(&file, backup.as_ref());
            }
        }

        if restoring {
            if skipped_names.is_empty() {
                save_debloat(&file, None).map_err(|e| format!("已还原设置，{e}"))?;
                backup = None;
            } else if let Some(mut saved) = backup.take() {
                saved.originals.retain(|k, _| skipped_names.iter().any(|s| *s == k.as_str()));
                backup = if saved.originals.is_empty() { None } else { Some(saved) };
                save_debloat(&file, backup.as_ref()).map_err(|e| format!("已还原其余设置，{e}"))?;
            }
        }
        let mut status = DebloatStatus {
            supported: true,
            backup_date: backup.map(|b| b.timestamp),
            warnings: action_warnings,
            ..DebloatStatus::default()
        };
        for &(id, off, entries) in GROUPS {
            let state = group_state(&root, entries, off).unwrap_or_else(|e| {
                status.warnings.push(e);
                "unavailable"
            });
            status.states.insert(id, state);
        }
        Ok(status)
    }

    // ---- Low-Latency HKCU-safe registry tweaks ----
    #[derive(Clone, PartialEq, Serialize, Deserialize)]
    enum LatencyOriginal {
        MissingKey,
        MissingValue,
        Dword(u32),
        Sz(String),
    }

    #[derive(Clone, Copy)]
    enum LatencyKind {
        Sz(&'static str),
        DxGlobalToken(&'static str, &'static str),
        Dword(u32),
    }

    type LatencyEntry = (&'static str, &'static str, LatencyKind);
    const LATENCY_GROUPS: &[(&str, &[LatencyEntry])] = &[
        ("mouse_raw_precision", &[
            (r"Control Panel\Mouse", "MouseSpeed", LatencyKind::Sz("0")),
            (r"Control Panel\Mouse", "MouseThreshold1", LatencyKind::Sz("0")),
            (r"Control Panel\Mouse", "MouseThreshold2", LatencyKind::Sz("0")),
        ]),
        ("windowed_game_optimizations", &[
            (
                r"Software\Microsoft\DirectX\UserGpuPreferences",
                "DirectXUserGlobalSettings",
                LatencyKind::DxGlobalToken("SwapEffectUpgradeEnable", "1"),
            ),
        ]),
        ("game_dvr_fse_disable", &[
            (r"System\GameConfigStore", "GameDVR_FSEBehaviorMode", LatencyKind::Dword(2)),
            (r"System\GameConfigStore", "GameDVR_HonorUserFSEBehaviorMode", LatencyKind::Dword(1)),
            (r"System\GameConfigStore", "GameDVR_DXGIHonorFSEWindowsCompatible", LatencyKind::Dword(1)),
        ]),
    ];

    #[derive(Clone, Serialize, Deserialize)]
    #[serde(deny_unknown_fields)]
    struct LatencyBackup {
        timestamp: String,
        originals: BTreeMap<String, LatencyOriginal>,
    }

    fn read_latency_value(root: &RegKey, path: &str, name: &str, kind: LatencyKind) -> Result<LatencyOriginal, String> {
        let key = match root.open_subkey_with_flags(path, KEY_QUERY_VALUE) {
            Ok(key) => key,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(LatencyOriginal::MissingKey),
            Err(e) => return Err(format!("读取 {name} 失败：{e}")),
        };
        match kind {
            LatencyKind::Dword(_) => match key.get_raw_value(name) {
                Ok(raw) if raw.vtype == REG_DWORD && raw.bytes.len() == 4 => {
                    let mut bytes = [0; 4];
                    bytes.copy_from_slice(&raw.bytes);
                    Ok(LatencyOriginal::Dword(u32::from_le_bytes(bytes)))
                }
                Ok(_) => Err(format!("{name} 不是标准 DWORD，已停止操作")),
                Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(LatencyOriginal::MissingValue),
                Err(e) => Err(format!("读取 {name} 失败：{e}")),
            },
            LatencyKind::Sz(_) | LatencyKind::DxGlobalToken(_, _) => match key.get_value::<String, _>(name) {
                Ok(s) => Ok(LatencyOriginal::Sz(s)),
                Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(LatencyOriginal::MissingValue),
                Err(e) => Err(format!("读取 {name} 失败：{e}")),
            },
        }
    }

    fn latency_entry_optimized(orig: &LatencyOriginal, kind: LatencyKind) -> bool {
        match (orig, kind) {
            (LatencyOriginal::Sz(s), LatencyKind::Sz(want)) => s.trim() == want,
            (LatencyOriginal::Sz(s), LatencyKind::DxGlobalToken(k, want)) => {
                read_dx_global_setting(Some(s.as_str()), k) == Some(want)
            }
            (LatencyOriginal::Dword(v), LatencyKind::Dword(want)) => *v == want,
            _ => false,
        }
    }

    fn latency_target(before: &LatencyOriginal, kind: LatencyKind) -> LatencyOriginal {
        match kind {
            LatencyKind::Sz(want) => LatencyOriginal::Sz(want.to_owned()),
            LatencyKind::DxGlobalToken(k, want) => {
                let existing = match before {
                    LatencyOriginal::Sz(s) => Some(s.as_str()),
                    _ => None,
                };
                LatencyOriginal::Sz(merge_dx_global_settings(existing, k, want))
            }
            LatencyKind::Dword(want) => LatencyOriginal::Dword(want),
        }
    }

    fn latency_group_state(root: &RegKey, entries: &[LatencyEntry]) -> Result<&'static str, String> {
        let mut flags = Vec::with_capacity(entries.len());
        for &(path, name, kind) in entries {
            let val = read_latency_value(root, path, name, kind)?;
            flags.push(latency_entry_optimized(&val, kind));
        }
        Ok(if flags.iter().all(|&b| b) {
            "optimized"
        } else if flags.iter().all(|&b| !b) {
            "default"
        } else {
            "mixed"
        })
    }

    fn set_latency_verified(
        root: &RegKey,
        (path, name, kind): LatencyEntry,
        target: &LatencyOriginal,
    ) -> Result<(), WriteError> {
        let current = read_latency_value(root, path, name, kind).map_err(WriteError::Other)?;
        if &current == target {
            return Ok(());
        }
        let res = match target {
            LatencyOriginal::Dword(n) => open_for_write(root, path).and_then(|key| key.set_value(name, n)),
            LatencyOriginal::Sz(s) => open_for_write(root, path).and_then(|key| key.set_value(name, s)),
            LatencyOriginal::MissingKey | LatencyOriginal::MissingValue => {
                match root.open_subkey_with_flags(path, KEY_SET_VALUE) {
                    Ok(key) => match key.delete_value(name) {
                        Ok(()) => Ok(()),
                        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
                        Err(e) => Err(e),
                    },
                    Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
                    Err(e) => Err(e),
                }
            }
        };
        if let Err(e) = res {
            let msg = format!("修改 {name} 失败：{e}");
            return if e.kind() == io::ErrorKind::PermissionDenied {
                Err(WriteError::PermissionDenied(msg))
            } else {
                Err(WriteError::Other(msg))
            };
        }
        let after = read_latency_value(root, path, name, kind).map_err(WriteError::Other)?;
        let matches = match (target, &after) {
            (LatencyOriginal::MissingKey | LatencyOriginal::MissingValue, LatencyOriginal::MissingKey | LatencyOriginal::MissingValue) => true,
            _ => &after == target,
        };
        if !matches {
            return Err(WriteError::Other(format!("{name} 回读校验失败")));
        }
        Ok(())
    }

    fn load_latency_backup(path: &Path) -> Result<Option<LatencyBackup>, String> {
        let bytes = match fs::read(path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("无法读取低延迟备份：{e}")),
        };
        let saved: LatencyBackup = serde_json::from_slice(&bytes)
            .map_err(|e| format!("低延迟备份无效，已停止操作：{e}"))?;
        if saved.originals.is_empty()
            || saved.timestamp.is_empty()
            || saved.originals.keys().any(|name| {
                !LATENCY_GROUPS
                    .iter()
                    .any(|&(_, entries)| entries.iter().any(|&(_, n, _)| n == name.as_str()))
            })
        {
            return Err("低延迟备份内容不受支持，已保留文件并停止操作".into());
        }
        Ok(Some(saved))
    }

    fn save_latency_backup(path: &Path, backup: Option<&LatencyBackup>) -> Result<(), String> {
        if let Some(saved) = backup {
            let bytes = serde_json::to_vec_pretty(saved).map_err(|e| e.to_string())?;
            crate::videoconfig::atomic_write(path, &bytes)
        } else {
            match fs::remove_file(path) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
                Err(e) => Err(format!("无法清除低延迟还原点：{e}")),
            }
        }
    }

    pub(super) fn run_latency(
        app: tauri::AppHandle,
        action: Action,
        selected: Vec<String>,
    ) -> Result<LatencyTweaksStatus, String> {
        let _guard = LOCK.lock().map_err(|_| "请重启软件后重试")?;
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let file = dir.join("latency_tweaks_backup.json");
        let _file_guard = if matches!(action, Action::Status) {
            None
        } else {
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            Some(
                fs::OpenOptions::new()
                    .write(true)
                    .create(true)
                    .truncate(false)
                    .share_mode(0)
                    .open(dir.join("latency.lock"))
                    .map_err(|e| format!("无法锁定低延迟备份，请稍后重试：{e}"))?,
            )
        };
        let mut backup = load_latency_backup(&file)?;
        let root = RegKey::predef(HKEY_CURRENT_USER);
        if matches!(action, Action::Apply)
            && (selected.is_empty()
                || selected
                    .iter()
                    .any(|id| !LATENCY_GROUPS.iter().any(|&(key, _)| key == id.as_str())))
        {
            return Err("请选择有效的低延迟优化项".into());
        }
        if matches!(action, Action::Restore) && backup.is_none() {
            return Err("没有可还原的低延迟备份".into());
        }

        let mut changes: Vec<(LatencyEntry, LatencyOriginal, LatencyOriginal)> = Vec::new();
        let previous = backup.clone();
        for &(id, entries) in LATENCY_GROUPS {
            for &entry in entries {
                let (path, name, kind) = entry;
                let before = read_latency_value(&root, path, name, kind)?;
                let target = match action {
                    Action::Apply if selected.iter().any(|s| s == id) => {
                        if latency_entry_optimized(&before, kind) {
                            continue;
                        }
                        latency_target(&before, kind)
                    }
                    Action::Restore => match backup.as_ref().and_then(|b| b.originals.get(name)) {
                        Some(original) => original.clone(),
                        None => continue,
                    },
                    _ => continue,
                };
                if before == target {
                    continue;
                }
                changes.push((entry, before, target));
            }
        }

        let applying = matches!(action, Action::Apply);
        let restoring = matches!(action, Action::Restore);
        let mut action_warnings: Vec<String> = Vec::new();
        let mut applied_entries: Vec<(LatencyEntry, LatencyOriginal)> = Vec::new();
        let mut skipped_names: Vec<&'static str> = Vec::new();

        if applying && !changes.is_empty() {
            let mut planned_backup = backup.clone().unwrap_or_else(|| LatencyBackup {
                timestamp: chrono::Local::now().to_rfc3339(),
                originals: BTreeMap::new(),
            });
            for ((_, name, _), before, _) in &changes {
                planned_backup
                    .originals
                    .entry((*name).to_owned())
                    .or_insert_with(|| before.clone());
            }
            save_latency_backup(&file, Some(&planned_backup))
                .map_err(|e| format!("低延迟备份失败，未修改设置：{e}"))?;
            backup = Some(planned_backup);
        }

        for (entry, before, target) in &changes {
            match set_latency_verified(&root, *entry, target) {
                Ok(()) => applied_entries.push((*entry, before.clone())),
                Err(WriteError::PermissionDenied(_)) if applying || restoring => {
                    skipped_names.push(entry.1);
                    let tail = if restoring {
                        "其余可还原项已恢复。"
                    } else {
                        "其余已选项正常生效。"
                    };
                    action_warnings.push(format!(
                        "{} 被 Windows 系统权限或安全软件拦截（拒绝访问），已跳过该项；{}",
                        entry.1, tail
                    ));
                }
                Err(err) => {
                    let error = err.into_message();
                    let mut failures = Vec::new();
                    for (key, orig) in applied_entries.iter().rev() {
                        if let Err(e) = set_latency_verified(&root, *key, orig) {
                            failures.push(e.into_message());
                        }
                    }
                    if let Err(e) = set_latency_verified(&root, *entry, before) {
                        failures.push(e.into_message());
                    }
                    if !failures.is_empty() {
                        return Err(format!("{error}。回退未完成，已保留低延迟备份：{}", failures.join("；")));
                    }
                    if applying {
                        save_latency_backup(&file, previous.as_ref())
                            .map_err(|e| format!("{error}。已回退设置，但无法还原备份文件：{e}"))?;
                    }
                    return Err(format!("{error}。已回退至操作前状态"));
                }
            }
        }

        if applying && !skipped_names.is_empty() {
            if applied_entries.is_empty() {
                let _ = save_latency_backup(&file, previous.as_ref());
                return Err(format!(
                    "所选项（{}）均被 Windows 系统权限或安全软件拦截（拒绝访问 / os error 5），未修改任何设置。",
                    skipped_names.join("、")
                ));
            }
            if let Some(mut saved) = backup.take() {
                for name in &skipped_names {
                    let existed_before = previous
                        .as_ref()
                        .map(|p| p.originals.contains_key(*name))
                        .unwrap_or(false);
                    if !existed_before {
                        saved.originals.remove(*name);
                    }
                }
                backup = if saved.originals.is_empty() { None } else { Some(saved) };
                if let Err(e) = save_latency_backup(&file, backup.as_ref()) {
                    action_warnings.push(format!("已跳过受保护项，但更新低延迟备份失败：{e}"));
                }
            }
        }

        if restoring {
            if skipped_names.is_empty() {
                save_latency_backup(&file, None).map_err(|e| format!("已还原设置，{e}"))?;
                backup = None;
            } else if let Some(mut saved) = backup.take() {
                saved.originals.retain(|k, _| skipped_names.iter().any(|s| *s == k.as_str()));
                backup = if saved.originals.is_empty() { None } else { Some(saved) };
                save_latency_backup(&file, backup.as_ref()).map_err(|e| format!("已还原其余设置，{e}"))?;
            }
        }

        let mut status = LatencyTweaksStatus {
            supported: true,
            backup_date: backup.map(|b| b.timestamp),
            warnings: action_warnings,
            ..LatencyTweaksStatus::default()
        };
        for &(id, entries) in LATENCY_GROUPS {
            let state = latency_group_state(&root, entries).unwrap_or_else(|e| {
                status.warnings.push(e);
                "unavailable"
            });
            status.states.insert(id, state);
        }
        Ok(status)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedProcessItem {
    process_name: String,
    category: &'static str,
    impact: &'static str,
    count: usize,
    memory_mb: u64,
    title: &'static str,
    advice: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    setting_uri: Option<&'static str>,
}

const STARTUP: &str = "ms-settings:startupapps";
const DVR: &str = "ms-settings:gaming-gamedvr";

fn classify(process_name: &str) -> Option<DetectedProcessItem> {
    let name = process_name.strip_suffix(".exe").unwrap_or(process_name);
    let startup = Some(STARTUP);
    let (title, category, impact, advice, setting_uri) = match name {
        "360safe" | "360tray" =>
            ("360 安全卫士", "安全工具", "medium", "将全盘扫描安排在游戏外，保留实时防护。", None),
        "memreduct" => ("Mem Reduct", "内存清理", "high", "暂停定时清理，观察缓存重载造成的卡顿是否减少。", startup),
        "islc" | "intelligent standby list cleaner" =>
            ("ISLC", "内存清理", "high", "暂停自动清理待机列表，对比 1% 低帧。", startup),
        "overwolf" => ("Overwolf", "叠加层", "medium", "关闭不用的游戏插件和自动录制。", startup),
        "ow-obs" => ("Overwolf 录制模块 (ow-obs)", "录制", "medium", "实测对局内有持续编码开销；不用回放时可关闭插件录制。", startup),
        "oopz" => ("OOPZ 语音", "语音", "medium", "实测对局内 CPU 占用高于普通语音；卡顿时可关闭游戏悬浮窗与硬件加速。", startup),
        "razercentral" | "razer central" | "razer synapse" | "synapse" =>
            ("Razer Synapse", "外设", "medium", "保留按键配置，先暂停动态灯效。", startup),
        "icue" => ("iCUE", "外设", "medium", "减少灯效同步，保留散热控制。", startup),
        "armourycrate" | "armourycrateservice" =>
            ("Armoury Crate", "硬件管理", "medium", "减少监控和灯效，保留风扇控制服务。", startup),
        "wallpaper64" | "wallpaper32" =>
            ("Wallpaper Engine", "动态壁纸", "medium", "设置全屏游戏时暂停壁纸。", startup),
        "obs64" => ("OBS Studio", "录制", "high", "检查编码负载，避免同时开启系统后台录制。", Some(DVR)),
        "gamebar" => ("Xbox Game Bar", "录制", "medium", "检查是否开启后台录制。", Some(DVR)),
        "widgets" | "widgetservice" =>
            ("Windows 小组件", "资讯", "low", "可在任务栏设置中手动隐藏小组件入口。", None),
        "gamebarpresencewriter" =>
            ("Game Bar 游戏检测", "游戏检测", "low", "可手动检查后台录制设置，无需结束系统进程。", Some(DVR)),
        "onedrive" =>
            ("OneDrive", "云同步", "medium", "同步可能占用带宽。可在托盘手动暂停同步，或按需禁用自启。", startup),
        "teams" | "msteams" | "ms-teams" =>
            ("Microsoft Teams", "会议", "low", "不用时可从托盘退出或禁用自启，可能错过来电。", startup),
        "copilot" | "microsoft.copilot" =>
            ("Copilot", "助手", "low", "不用时可手动关闭窗口或检查自启项。", startup),
        "searchhost" =>
            ("Windows 搜索", "系统搜索", "low", "可手动关闭搜索面板，保留系统搜索进程。", None),
        "nvidia share" | "nvcontainer" | "nvidia overlay" =>
            ("NVIDIA", "驱动与叠加层", "low", "容器运行不代表叠加层开启。按需关闭即时回放，保留驱动服务。", None),
        "discord" => ("Discord", "语音", "medium", "在应用内分别测试游戏叠加层和硬件加速开关。", startup),
        "chrome" | "msedge" => ("浏览器", "后台标签页", "medium", "关闭闲置标签页和视频，检查退出后后台运行选项。", startup),
        "steamwebhelper" => ("Steam", "客户端", "low", "低优先级，先关闭商店视频和闲置窗口。", None),
        _ => return None,
    };
    Some(DetectedProcessItem {
        process_name: process_name.to_owned(),
        category,
        impact,
        count: 0,
        memory_mb: 0,
        title,
        advice,
        setting_uri,
    })
}

#[tauri::command]
pub async fn scan_running_bloatware() -> Vec<DetectedProcessItem> {
    let mut sys = sysinfo::System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let mut totals = std::collections::BTreeMap::new();
    for process in sys.processes().values() {
        let name = process.name().to_string_lossy().to_ascii_lowercase();
        let (count, bytes) = totals.entry(name).or_insert((0usize, 0u64));
        *count += 1;
        *bytes += process.memory();
    }
    let mut results: Vec<_> = totals.into_iter()
        .filter_map(|(name, (count, bytes))| {
            let mut item = classify(&name)?;
            item.count = count;
            item.memory_mb = bytes / (1024 * 1024);
            Some(item)
        })
        .collect();
    results.sort_by_key(|item| {
        let priority = match item.impact {
            "high" => 0,
            "medium" => 1,
            _ => 2,
        };
        (priority, std::cmp::Reverse(item.memory_mb))
    });
    results
}

#[tauri::command]
pub fn open_windows_setting(uri: String) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = uri;
        Err("仅 Windows 桌面端支持直达系统设置页".into())
    }
    #[cfg(windows)]
    {
        if !matches!(uri.as_str(),
            "ms-settings:gaming-gamemode" | DVR | "ms-settings:display-advancedgraphics"
            | "ms-settings:display-advanced"
            | "ms-settings:powersleep" | STARTUP | "ms-settings:windowsdefender"
            | "ms-settings:windowsupdate"
        ) {
            return Err("不支持的系统设置入口".into());
        }
        use std::os::windows::process::CommandExt;
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", uri.as_str()])
            .creation_flags(0x0800_0000)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("打开系统设置失败：{e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_dx_global_settings_handles_empty_and_preserves_other_tokens() {
        assert_eq!(
            merge_dx_global_settings(None, "SwapEffectUpgradeEnable", "1"),
            "SwapEffectUpgradeEnable=1;"
        );
        assert_eq!(
            merge_dx_global_settings(Some("VRROptimizeEnable=1;"), "SwapEffectUpgradeEnable", "1"),
            "VRROptimizeEnable=1;SwapEffectUpgradeEnable=1;"
        );
    }

    #[test]
    fn merge_dx_global_settings_updates_existing_key_case_insensitively_and_dedups() {
        let merged = merge_dx_global_settings(
            Some("VRROptimizeEnable=1;swapeffectupgradeenable=0;AutoHDREnable=0;SwapEffectUpgradeEnable=0;"),
            "SwapEffectUpgradeEnable",
            "1",
        );
        assert_eq!(merged, "VRROptimizeEnable=1;SwapEffectUpgradeEnable=1;AutoHDREnable=0;");
        assert_eq!(read_dx_global_setting(Some(&merged), "SwapEffectUpgradeEnable"), Some("1"));
        assert_eq!(read_dx_global_setting(Some(&merged), "VRROptimizeEnable"), Some("1"));
    }
}
