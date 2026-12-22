use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;

use crate::videoconfig::{
    atomic_write, backup_list, locate_apex_local_dir, resolve_safe_backup_path,
    unique_backup_id, write_manifest, BackupEntry,
};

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
    pub backup_warning: Option<String>,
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

fn create_backup_snapshot(note: &str, is_initial: bool) -> Result<Option<BackupEntry>, String> {
    let path = locate_settings_cfg();
    if !path.exists() {
        return Ok(None);
    }
    let dir = backup_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let (entries, warning) = backup_list(&dir);
    let mut manifest = entries?;
    let initial_path = dir.join("settings.initial.bak");
    if is_initial && (manifest.iter().any(|e| e.is_initial) || initial_path.exists()) {
        return Ok(None);
    }

    let now = chrono::Local::now();
    let id = if is_initial {
        "settings.initial.bak".to_string()
    } else {
        unique_backup_id("settings", now)
    };
    let dest = dir.join(&id);
    let raw = fs::read(&path).map_err(|e| format!("读取原键位文件失败：{}", e))?;

    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&dest)
        .map_err(|e| format!("创建键位备份文件失败：{}", e))?;
    if let Err(e) = file.write_all(&raw).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&dest);
        return Err(format!("写入键位备份文件失败：{}", e));
    }

    let entry = BackupEntry {
        id: id.clone(),
        created_at: now.format("%Y-%m-%d %H:%M:%S").to_string(),
        note: note.to_string(),
        is_initial,
    };
    manifest.insert(0, entry.clone());
    write_manifest(&dir, &manifest, warning.is_some())?;
    Ok(Some(entry))
}

fn validate_bind_token(token: &str, label: &str) -> Result<(), String> {
    if token.contains('"') || token.contains('\r') || token.contains('\n') {
        return Err(format!("{} 包含非法引号或换行符", label));
    }
    Ok(())
}

fn is_matching_bind_line(line: &str, commands: &[&str]) -> bool {
    let trimmed = line.trim_start_matches('\u{feff}').trim_start();
    let Some(rest) = trimmed.strip_prefix("bind_US_standard") else {
        return false;
    };
    let rest = rest.trim_start();
    // Expect: "<key>" "<command>" <slot>
    let Some(rest) = rest.strip_prefix('"') else {
        return false;
    };
    let Some(key_end) = rest.find('"') else {
        return false;
    };
    let rest = rest[key_end + 1..].trim_start();
    let Some(rest) = rest.strip_prefix('"') else {
        return false;
    };
    let Some(cmd_end) = rest.find('"') else {
        return false;
    };
    let cmd = &rest[..cmd_end];
    commands.iter().any(|c| *c == cmd)
}

pub fn read_state() -> Result<KeybindsState, String> {
    let path = locate_settings_cfg();
    let dir = backup_dir();
    let (entries, warning) = backup_list(&dir);
    let (backups, backup_warning) = match entries {
        Ok(entries) => (entries, warning),
        Err(err) => (Vec::new(), Some(format!("备用清单异常：{}", err))),
    };
    let has_initial_backup =
        backups.iter().any(|b| b.is_initial) || dir.join("settings.initial.bak").exists();

    Ok(KeybindsState {
        path: path.to_string_lossy().to_string(),
        exists: path.exists(),
        has_initial_backup,
        backup_warning,
        backups,
    })
}

pub fn backup_now(note: &str) -> Result<KeybindsState, String> {
    let label = if note.trim().is_empty() {
        "手动备份"
    } else {
        note.trim()
    };
    let created = create_backup_snapshot(label, false)?;
    if created.is_none() {
        return Err("未找到 settings.cfg，无法创建备份".to_string());
    }
    read_state()
}

pub fn apply_keybinds(entries: &[KeybindPatchEntry]) -> Result<KeybindsState, String> {
    for entry in entries {
        validate_bind_token(&entry.command, "键位指令")?;
        validate_bind_token(&entry.key1, "主键位")?;
        if let Some(ref k2) = entry.key2 {
            validate_bind_token(k2, "副键位")?;
        }
    }

    let path = locate_settings_cfg();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let (raw_content, has_bom, newline) = if path.exists() {
        create_backup_snapshot("首次原始键位备份（受保护）", true)?;
        create_backup_snapshot("套用键位预设前自动备份", false)?;
        let text = fs::read_to_string(&path)
            .map_err(|e| format!("读取现有 settings.cfg 失败，已中止覆盖：{}", e))?;
        let bom = text.starts_with('\u{feff}');
        let nl = if text.contains("\r\n") { "\r\n" } else { "\n" };
        (text, bom, nl)
    } else {
        (String::new(), false, "\r\n")
    };

    let target_cmds: Vec<&str> = entries.iter().map(|e| e.command.as_str()).collect();
    let stripped = raw_content.strip_prefix('\u{feff}').unwrap_or(&raw_content);
    let mut kept_lines: Vec<&str> = stripped
        .lines()
        .filter(|line| !is_matching_bind_line(line, &target_cmds))
        .collect();

    let mut out = String::new();
    if has_bom {
        out.push('\u{feff}');
    }
    for line in kept_lines.drain(..) {
        out.push_str(line);
        out.push_str(newline);
    }
    for entry in entries {
        out.push_str(&format!(
            "bind_US_standard \"{}\" \"{}\" 0{}",
            entry.key1, entry.command, newline
        ));
        if let Some(ref k2) = entry.key2 {
            if !k2.is_empty() {
                out.push_str(&format!(
                    "bind_US_standard \"{}\" \"{}\" 1{}",
                    k2, entry.command, newline
                ));
            }
        }
    }

    atomic_write(&path, out.as_bytes())?;
    read_state()
}

pub fn restore_by_id(backup_id: &str) -> Result<KeybindsState, String> {
    let path = locate_settings_cfg();
    let target = resolve_safe_backup_path(&backup_dir(), backup_id, "settings.initial.bak")?;
    let content = fs::read(&target).map_err(|e| e.to_string())?;
    atomic_write(&path, &content)?;
    read_state()
}
