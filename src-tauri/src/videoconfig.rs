use regex::Regex;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub id: String,
    pub created_at: String,
    pub note: String,
    pub is_initial: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoConfigState {
    pub path: String,
    pub exists: bool,
    pub read_only: bool,
    pub has_initial_backup: bool,
    pub backups: Vec<BackupEntry>,
    pub config: std::collections::BTreeMap<String, String>,
}

/// Resolve Saved Games\Respawn\Apex\local directory safely.
/// On Windows checks Shell Folders registry first so redirected folders work.
pub fn locate_apex_local_dir() -> PathBuf {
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
                    .join("local");
            }
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            return PathBuf::from(profile)
                .join("Saved Games")
                .join("Respawn")
                .join("Apex")
                .join("local");
        }
    }

    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Saved Games")
        .join("Respawn")
        .join("Apex")
        .join("local")
}

pub fn locate_videoconfig() -> PathBuf {
    locate_apex_local_dir().join("videoconfig.txt")
}

fn backup_dir() -> PathBuf {
    locate_apex_local_dir()
        .join("apex_studio_backups")
        .join("videoconfig")
}

fn read_manifest(dir: &Path) -> Vec<BackupEntry> {
    let mp = dir.join("manifest.json");
    fs::read_to_string(mp)
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<BackupEntry>>(&s).ok())
        .unwrap_or_default()
}

fn write_manifest(dir: &Path, entries: &[BackupEntry]) -> Result<(), String> {
    let mp = dir.join("manifest.json");
    let json = serde_json::to_string_pretty(entries).map_err(|e| e.to_string())?;
    fs::write(mp, json).map_err(|e| e.to_string())
}

pub fn create_backup_snapshot(note: &str, is_initial: bool) -> Result<Option<BackupEntry>, String> {
    let path = locate_videoconfig();
    if !path.exists() {
        return Ok(None);
    }
    let dir = backup_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let mut manifest = read_manifest(&dir);
    if is_initial && manifest.iter().any(|e| e.is_initial) {
        return Ok(None);
    }

    let now = chrono::Local::now();
    let id = if is_initial {
        "videoconfig.initial.bak".to_string()
    } else {
        format!("videoconfig_{}.bak", now.format("%Y-%m-%d_%H-%M-%S"))
    };
    let raw = fs::read(&path).map_err(|e| e.to_string())?;
    fs::write(dir.join(&id), &raw).map_err(|e| e.to_string())?;

    let entry = BackupEntry {
        id: id.clone(),
        created_at: now.format("%Y-%m-%d %H:%M:%S").to_string(),
        note: note.to_string(),
        is_initial,
    };
    manifest.retain(|e| e.id != id);
    manifest.insert(0, entry.clone());
    write_manifest(&dir, &manifest)?;
    Ok(Some(entry))
}

fn parse_videoconfig(raw: &str) -> std::collections::BTreeMap<String, String> {
    let mut map = std::collections::BTreeMap::new();
    let re = Regex::new(r#""(setting\.[^"]+)"\s+"([^"]*)""#).unwrap();
    for cap in re.captures_iter(raw) {
        map.insert(cap[1].to_string(), cap[2].to_string());
    }
    map
}

fn serialize_videoconfig(config: &std::collections::BTreeMap<String, String>) -> String {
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
        std::collections::BTreeMap::new()
    };

    let dir = backup_dir();
    let backups = read_manifest(&dir);
    let has_initial_backup = backups.iter().any(|b| b.is_initial) || dir.join("videoconfig.initial.bak").exists();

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
    mut config: std::collections::BTreeMap<String, String>,
    set_read_only: bool,
    preserve_audio_gamma: bool,
) -> Result<VideoConfigState, String> {
    let path = locate_videoconfig();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    if path.exists() {
        let existing_raw = fs::read_to_string(&path).unwrap_or_default();
        let _ = create_backup_snapshot("首次原始备份（受保护）", true);
        let _ = create_backup_snapshot("应用画质预设前自动备份", false);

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

pub fn backup_now(note: &str) -> Result<VideoConfigState, String> {
    let label = if note.trim().is_empty() {
        "手动备份"
    } else {
        note.trim()
    };
    create_backup_snapshot(label, false)?;
    read_state()
}

pub fn restore_by_id(backup_id: &str) -> Result<VideoConfigState, String> {
    let path = locate_videoconfig();
    let target = backup_dir().join(backup_id);
    if !target.exists() {
        return Err(format!("未找到备份文件：{}", backup_id));
    }
    let content = fs::read(&target).map_err(|e| e.to_string())?;
    if path.exists() {
        clear_readonly(&path)?;
    }
    fs::write(&path, content).map_err(|e| e.to_string())?;
    apply_readonly(&path, true)?;
    read_state()
}

pub fn restore_initial_backup() -> Result<VideoConfigState, String> {
    restore_by_id("videoconfig.initial.bak")
}

pub fn set_readonly(read_only: bool) -> Result<bool, String> {
    let path = locate_videoconfig();
    if !path.exists() {
        return Err("未找到 videoconfig.txt".to_string());
    }
    apply_readonly(&path, read_only)?;
    Ok(read_only)
}
