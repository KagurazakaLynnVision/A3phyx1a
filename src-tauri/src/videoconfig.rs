use regex::Regex;
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoConfigState {
    pub path: String,
    pub exists: bool,
    pub read_only: bool,
    pub has_initial_backup: bool,
    pub backups: Vec<String>,
    pub config: BTreeMap<String, String>,
}

/// Resolve Saved Games\Respawn\Apex\local\videoconfig.txt safely.
/// On Windows checks Shell Folders registry first so redirected folders work.
pub fn locate_videoconfig() -> PathBuf {
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(key) = hkcu.open_subkey(
            r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
        ) {
            if let Ok(raw) = key.get_value::<String, _>("{4C5C32FF-BB9D-43B0-B5B4-2D72E54EAAA4}") {
                let expanded = if raw.contains("%USERPROFILE%") {
                    let profile = std::env::var("USERPROFILE").unwrap_or_default();
                    raw.replace("%USERPROFILE%", &profile)
                } else {
                    raw
                };
                return PathBuf::from(expanded)
                    .join("Respawn")
                    .join("Apex")
                    .join("local")
                    .join("videoconfig.txt");
            }
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            return PathBuf::from(profile)
                .join("Saved Games")
                .join("Respawn")
                .join("Apex")
                .join("local")
                .join("videoconfig.txt");
        }
    }

    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Saved Games")
        .join("Respawn")
        .join("Apex")
        .join("local")
        .join("videoconfig.txt")
}

fn backup_dir(cfg_path: &Path) -> PathBuf {
    cfg_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("apex_studio_backups")
}

fn parse_videoconfig(raw: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    let re = Regex::new(r#""(setting\.[^"]+)"\s+"([^"]*)""#).unwrap();
    for cap in re.captures_iter(raw) {
        map.insert(cap[1].to_string(), cap[2].to_string());
    }
    map
}

fn serialize_videoconfig(config: &BTreeMap<String, String>) -> String {
    let mut out = String::from("\"VideoConfig\"\r\n{\r\n");
    for (k, v) in config {
        out.push_str(&format!("\t\"{}\"\t\t\"{}\"\r\n", k, v));
    }
    out.push_str("}\r\n");
    out
}

fn clear_readonly(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    let mut perms = fs::metadata(path).map_err(|e| e.to_string())?.permissions();
    perms.set_readonly(false);
    fs::set_permissions(path, perms).map_err(|e| e.to_string())
}

fn apply_readonly(path: &Path, read_only: bool) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    let mut perms = fs::metadata(path).map_err(|e| e.to_string())?.permissions();
    perms.set_readonly(read_only);
    fs::set_permissions(path, perms).map_err(|e| e.to_string())
}

pub fn read_state() -> Result<VideoConfigState, String> {
    let path = locate_videoconfig();
    let exists = path.exists();
    let read_only = if exists {
        fs::metadata(&path)
            .map(|m| m.permissions().readonly())
            .unwrap_or(false)
    } else {
        false
    };

    let config = if exists {
        let raw = fs::read_to_string(&path).unwrap_or_default();
        parse_videoconfig(&raw)
    } else {
        BTreeMap::new()
    };

    let bdir = backup_dir(&path);
    let initial = bdir.join("videoconfig.initial.bak");
    let has_initial_backup = initial.exists();
    let mut backups = Vec::new();
    if let Ok(entries) = fs::read_dir(&bdir) {
        for e in entries.flatten() {
            backups.push(e.file_name().to_string_lossy().to_string());
        }
        backups.sort();
    }

    Ok(VideoConfigState {
        path: path.to_string_lossy().to_string(),
        exists,
        read_only,
        has_initial_backup,
        backups,
        config,
    })
}

pub fn apply_config(
    mut config: BTreeMap<String, String>,
    set_read_only: bool,
    preserve_audio_gamma: bool,
) -> Result<VideoConfigState, String> {
    let path = locate_videoconfig();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let bdir = backup_dir(&path);
    fs::create_dir_all(&bdir).map_err(|e| e.to_string())?;

    if path.exists() {
        let existing_raw = fs::read_to_string(&path).unwrap_or_default();
        let initial = bdir.join("videoconfig.initial.bak");
        if !initial.exists() {
            fs::write(&initial, &existing_raw).map_err(|e| e.to_string())?;
        }
        let ts = chrono::Local::now().format("%Y%m%d_%H%M%S");
        let _ = fs::write(bdir.join(format!("videoconfig.{}.bak", ts)), &existing_raw);

        if preserve_audio_gamma {
            let old_map = parse_videoconfig(&existing_raw);
            if let Some(vol) = old_map.get("setting.sound_volume") {
                config.insert("setting.sound_volume".to_string(), vol.clone());
            }
            if let Some(gamma) = old_map.get("setting.gamma") {
                config.insert("setting.gamma".to_string(), gamma.clone());
            }
        }
        clear_readonly(&path)?;
    }

    // Write UTF-8 without BOM and CRLF line endings
    let content = serialize_videoconfig(&config);
    fs::write(&path, content.as_bytes()).map_err(|e| e.to_string())?;

    // Default behavior: re-lock file as read-only to prevent Apex from overwriting
    apply_readonly(&path, set_read_only)?;
    read_state()
}

pub fn restore_initial_backup() -> Result<VideoConfigState, String> {
    let path = locate_videoconfig();
    let initial = backup_dir(&path).join("videoconfig.initial.bak");
    if !initial.exists() {
        return Err("未找到初始备份文件".to_string());
    }
    let content = fs::read(&initial).map_err(|e| e.to_string())?;
    if path.exists() {
        clear_readonly(&path)?;
    }
    fs::write(&path, content).map_err(|e| e.to_string())?;
    read_state()
}

pub fn set_readonly(read_only: bool) -> Result<bool, String> {
    let path = locate_videoconfig();
    if !path.exists() {
        return Err("未找到 videoconfig.txt".to_string());
    }
    apply_readonly(&path, read_only)?;
    Ok(read_only)
}
