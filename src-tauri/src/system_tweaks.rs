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

#[cfg(windows)]
mod windows_settings {
    use super::*;
    use serde::Deserialize;
    use std::{fs, io, sync::Mutex};
    use tauri::Manager;
    use winreg::{enums::*, RegKey};

    static LOCK: Mutex<()> = Mutex::new(());
    const SETTINGS: [(&str, &str); 3] = [
        (r"System\GameConfigStore", "GameDVR_Enabled"),
        (r"Software\Microsoft\Windows\CurrentVersion\GameDVR", "AppCaptureEnabled"),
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

    fn read(root: &RegKey) -> Result<Values, String> {
        let mut values = [None; 3];
        for (i, (path, name)) in SETTINGS.into_iter().enumerate() {
            match root.open_subkey_with_flags(path, KEY_QUERY_VALUE)
                .and_then(|key| key.get_raw_value(name))
            {
                Ok(raw) if raw.vtype == REG_DWORD && raw.bytes.len() == 4 => {
                    let mut bytes = [0; 4];
                    bytes.copy_from_slice(&raw.bytes);
                    values[i] = Some(u32::from_le_bytes(bytes));
                }
                Ok(_) => return Err(format!("{name} 不是标准 DWORD，已停止操作")),
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => return Err(format!("读取 {name} 失败：{e}")),
            }
        }
        Ok(values)
    }

    fn write(root: &RegKey, before: Values, target: Values) -> Result<(), String> {
        for (i, (path, name)) in SETTINGS.into_iter().enumerate() {
            if target[i] == before[i] {
                continue;
            }
            match target[i] {
                Some(value) => root.create_subkey_with_flags(path, KEY_SET_VALUE)
                    .and_then(|(key, _)| key.set_value(name, &value)),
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
}
