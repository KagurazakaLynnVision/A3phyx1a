use regex::Regex;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

use crate::videoconfig::{locate_apex_local_dir, BackupEntry};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeybindPatchEntry {
    pub command: String,
    pub key1: String,
    pub key2: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeybindsState {
    pub path: String,
    pub exists: bool,
    pub has_initial_backup: bool,
    pub backups: Vec<BackupEntry>,
}

fn locate_settings_cfg() -> PathBuf {
    locate_apex_local_dir().join("settings.cfg")
}

fn backup_dir() -> PathBuf {
    locate_apex_local_dir()
        .join("apex_studio_backups")
        .join("keybinds")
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

fn create_backup_snapshot(note: &str, is_initial: bool) -> Result<Option<BackupEntry>, String> {
    let path = locate_settings_cfg();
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
        "settings.initial.bak".to_string()
    } else {
        format!("settings_{}.bak", now.format("%Y-%m-%d_%H-%M-%S"))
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

pub fn read_state() -> Result<KeybindsState, String> {
    let path = locate_settings_cfg();
    let dir = backup_dir();
    let backups = read_manifest(&dir);
    let has_initial_backup =
        backups.iter().any(|b| b.is_initial) || dir.join("settings.initial.bak").exists();

    Ok(KeybindsState {
        path: path.to_string_lossy().to_string(),
        exists: path.exists(),
        has_initial_backup,
        backups,
    })
}

pub fn backup_now(note: &str) -> Result<KeybindsState, String> {
    let label = if note.trim().is_empty() {
        "手动备份"
    } else {
        note.trim()
    };
    create_backup_snapshot(label, false)?;
    read_state()
}

pub fn apply_keybinds(entries: &[KeybindPatchEntry]) -> Result<KeybindsState, String> {
    let path = locate_settings_cfg();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let mut content = if path.exists() {
        let _ = create_backup_snapshot("首次原始键位备份（受保护）", true);
        let _ = create_backup_snapshot("套用无名键位前自动备份", false);
        fs::read_to_string(&path).unwrap_or_default()
    } else {
        String::new()
    };

    // Remove existing bind_US_standard lines for the target commands so we don't duplicate
    for entry in entries {
        let escaped_cmd = regex::escape(&entry.command);
        let pat = format!(r#"(?m)^bind_US_standard\s+"[^"]*"\s+"{}"\s+[01]\r?\n?"#, escaped_cmd);
        if let Ok(re) = Regex::new(&pat) {
            content = re.replace_all(&content, "").to_string();
        }
    }

    if !content.is_empty() && !content.ends_with('\n') {
        content.push_str("\r\n");
    }

    for entry in entries {
        content.push_str(&format!(
            "bind_US_standard \"{}\" \"{}\" 0\r\n",
            entry.key1, entry.command
        ));
        if let Some(ref k2) = entry.key2 {
            if !k2.is_empty() {
                content.push_str(&format!(
                    "bind_US_standard \"{}\" \"{}\" 1\r\n",
                    k2, entry.command
                ));
            }
        }
    }

    fs::write(&path, content.as_bytes()).map_err(|e| e.to_string())?;
    read_state()
}

pub fn restore_by_id(backup_id: &str) -> Result<KeybindsState, String> {
    let path = locate_settings_cfg();
    let target = backup_dir().join(backup_id);
    if !target.exists() {
        return Err(format!("未找到键位备份文件：{}", backup_id));
    }
    let content = fs::read(&target).map_err(|e| e.to_string())?;
    fs::write(&path, content).map_err(|e| e.to_string())?;
    read_state()
}
