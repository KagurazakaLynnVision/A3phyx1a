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
