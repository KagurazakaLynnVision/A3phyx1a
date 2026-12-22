use regex::Regex;
use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use sysinfo::System;

const APEX_APP_ID: &str = "1172470";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamAccount {
    pub steam_id3: String,
    pub persona_name: String,
    pub vdf_path: String,
    pub launch_options: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamAccountsResponse {
    pub accounts: Vec<SteamAccount>,
    pub steam_running: bool,
}

fn locate_steam_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(key) = hkcu.open_subkey(r"Software\Valve\Steam") {
            if let Ok(path) = key.get_value::<String, _>("SteamPath") {
                return Some(PathBuf::from(path));
            }
        }
        let fallback = PathBuf::from(r"C:\Program Files (x86)\Steam");
        if fallback.exists() {
            return Some(fallback);
        }
    }
    None
}

fn is_steam_running() -> bool {
    let mut sys = System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    sys.processes()
        .values()
        .any(|p| p.name().to_string_lossy().to_lowercase().contains("steam.exe"))
}

fn extract_persona_name(vdf: &str) -> Option<String> {
    let re = Regex::new(r#"(?i)"PersonaName"\s+"([^"]*)""#).ok()?;
    re.captures(vdf).map(|c| c[1].to_string())
}

fn extract_apex_launch_options(vdf: &str) -> String {
    let pattern = format!(
        r#"(?s)"{}"\s*\{{[^{{}}]*"LaunchOptions"\s+"([^"]*)""#,
        APEX_APP_ID
    );
    Regex::new(&pattern)
        .ok()
        .and_then(|re| re.captures(vdf).map(|c| c[1].to_string()))
        .unwrap_or_default()
}

pub fn list_accounts() -> Result<SteamAccountsResponse, String> {
    let steam_running = is_steam_running();
    let Some(steam_dir) = locate_steam_dir() else {
        return Ok(SteamAccountsResponse {
            accounts: Vec::new(),
            steam_running,
        });
    };

    let userdata = steam_dir.join("userdata");
    let mut accounts = Vec::new();
    if let Ok(entries) = fs::read_dir(userdata) {
        for entry in entries.flatten() {
            let sid = entry.file_name().to_string_lossy().to_string();
            if !sid.chars().all(|c| c.is_ascii_digit()) {
                continue;
            }
            let vdf_path = entry.path().join("config").join("localconfig.vdf");
            if !vdf_path.exists() {
                continue;
            }
            let content = fs::read_to_string(&vdf_path).unwrap_or_default();
            let persona_name = extract_persona_name(&content).unwrap_or_else(|| format!("Steam {}", sid));
            let launch_options = extract_apex_launch_options(&content);
            accounts.push(SteamAccount {
                steam_id3: sid,
                persona_name,
                vdf_path: vdf_path.to_string_lossy().to_string(),
                launch_options,
            });
        }
    }

    Ok(SteamAccountsResponse {
        accounts,
        steam_running,
    })
}

pub fn apply_launch_options(
    steam_id3: &str,
    launch_options: &str,
    restart_steam: bool,
) -> Result<String, String> {
    let steam_dir = locate_steam_dir().ok_or("未找到 Steam 安装目录")?;
    let vdf_path = steam_dir
        .join("userdata")
        .join(steam_id3)
        .join("config")
        .join("localconfig.vdf");
    if !vdf_path.exists() {
        return Err(format!("未找到账号配置文件：{}", vdf_path.display()));
    }

    #[cfg(windows)]
    let was_running = is_steam_running();
    #[cfg(windows)]
    if restart_steam && was_running {
        let _ = std::process::Command::new("taskkill")
            .args(["/IM", "steam.exe"])
            .status();
        std::thread::sleep(std::time::Duration::from_secs(3));
    }

    let content = fs::read_to_string(&vdf_path).map_err(|e| e.to_string())?;
    let backup_path = vdf_path.with_extension("vdf.apexstudio.bak");
    if !backup_path.exists() {
        let _ = fs::write(&backup_path, &content);
    }
    if let Some(parent) = vdf_path.parent() {
        let dated_dir = parent.join("apexstudio_backups");
        let _ = fs::create_dir_all(&dated_dir);
        let stamp = chrono::Local::now().format("%Y-%m-%d_%H-%M-%S");
        let _ = fs::write(
            dated_dir.join(format!("localconfig_{}.vdf.bak", stamp)),
            &content,
        );
    }

    let escaped = launch_options.replace('\\', "\\\\").replace('"', "\\\"");
    let replace_re = Regex::new(&format!(
        r#"(?s)("{}"\s*\{{[^{{}}]*"LaunchOptions"\s+)"([^"]*)""#,
        APEX_APP_ID
    ))
    .map_err(|e| e.to_string())?;

    let updated = if replace_re.is_match(&content) {
        replace_re
            .replace(&content, format!(r#"${{1}}"{}""#, escaped))
            .to_string()
    } else {
        let insert_re = Regex::new(&format!(r#"(?s)("{}"\s*\{{)"#, APEX_APP_ID))
            .map_err(|e| e.to_string())?;
        if insert_re.is_match(&content) {
            insert_re
                .replace(
                    &content,
                    format!("${{1}}\n\t\t\t\t\t\t\"LaunchOptions\"\t\t\"{}\"", escaped),
                )
                .to_string()
        } else {
            return Err("未在 localconfig.vdf 中找到 Apex Legends (1172470) 节点，请先启动一次游戏。".to_string());
        }
    };

    fs::write(&vdf_path, updated).map_err(|e| e.to_string())?;

    #[cfg(windows)]
    if restart_steam {
        let steam_exe = steam_dir.join("steam.exe");
        if steam_exe.exists() {
            let _ = std::process::Command::new(steam_exe).spawn();
        }
        return Ok("已安全写入 localconfig.vdf 并重启 Steam".to_string());
    }

    let _ = restart_steam;
    Ok("已写入 localconfig.vdf（如 Steam 正在运行，建议重启 Steam 使其生效）".to_string())
}
