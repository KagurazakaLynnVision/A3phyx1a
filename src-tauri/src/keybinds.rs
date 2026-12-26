use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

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

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CvarPatchEntry {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CurrentMouseFovSettings {
    pub settings_path: String,
    pub profile_path: String,
    pub settings_exists: bool,
    pub profile_exists: bool,
    pub mouse_sensitivity: Option<String>,
    pub per_scope_enabled: Option<bool>,
    pub zoomed_scalars: Vec<Option<String>>,
    pub fov_scale: Option<String>,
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

// A quoted command can itself contain spaces or semicolons, e.g. "+use; +use_long".
fn cfg_token(input: &str) -> Option<(&str, &str)> {
    let text = input.trim_start();
    if let Some(quoted) = text.strip_prefix('"') {
        return quoted.split_once('"');
    }
    if text.is_empty() || text.starts_with("//") {
        return None;
    }
    let token = text.split_once("//").map_or(text, |(before, _)| before);
    let end = token
        .find(|c: char| c.is_whitespace() || c == ';')
        .unwrap_or(token.len());
    Some(text.split_at(end))
}

fn is_cfg_tail(tail: &str) -> bool {
    let rest = tail.trim_start();
    rest.is_empty() || rest.starts_with("//")
}

// Preserve untouched lines verbatim, including mixed line endings and EOF without a newline.
fn finish_cfg(raw: &str, mut out: String, additions: &[String]) -> String {
    let body = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let newline = if body.is_empty() || body.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    for line in additions {
        if !out.is_empty() && !out.ends_with('\n') {
            out.push_str(newline);
        }
        out.push_str(line);
        out.push_str(newline);
    }
    if !body.is_empty() && !body.ends_with('\n') && out.ends_with('\n') {
        out.pop();
        if out.ends_with('\r') {
            out.pop();
        }
    }
    if raw.starts_with('\u{feff}') {
        out.insert(0, '\u{feff}');
    }
    out
}

fn parse_bind(line: &str) -> Option<(&str, &str, &str)> {
    let (name, rest) = cfg_token(line)?;
    if !name.eq_ignore_ascii_case("bind_US_standard") {
        return None;
    }
    let (key, rest) = cfg_token(rest)?;
    let (cmd, tail) = cfg_token(rest)?;
    let suffix = match cfg_token(tail) {
        Some(("0" | "1", suffix)) => suffix,
        _ => tail,
    };
    Some((key, cmd, suffix))
}

fn patch_keybinds(raw: &str, entries: &[KeybindPatchEntry]) -> Result<String, String> {
    if entries.is_empty() {
        return Err("没有可写入的键位".into());
    }
    let mut commands = HashSet::new();
    let mut keys = HashSet::new();
    let mut additions = Vec::new();
    for entry in entries {
        let cmd = entry.command.trim();
        if cmd.is_empty() || entry.command.contains(['"', '\r', '\n', '\0']) {
            return Err("键位指令为空或包含非法字符".into());
        }
        if !commands.insert(cmd.to_ascii_lowercase()) {
            return Err(format!("重复的键位指令：{}", cmd));
        }
        for (slot, key) in [entry.key1.as_str(), entry.key2.as_deref().unwrap_or("")]
            .into_iter()
            .enumerate()
        {
            if slot == 1 && key.is_empty() {
                continue;
            }
            if key.is_empty() || key.contains(['"', '\0']) || key.contains(char::is_whitespace) {
                return Err("键位为空或包含非法字符".into());
            }
            if !keys.insert(key.to_ascii_lowercase()) {
                return Err(format!("预设中有多个操作占用键位：{}", key));
            }
            additions.push(format!("bind_US_standard \"{}\" \"{}\" {}", key, cmd, slot));
        }
    }

    let mut out = String::with_capacity(raw.len());
    for line in raw.strip_prefix('\u{feff}').unwrap_or(raw).split_inclusive('\n') {
        if let Some((key, cmd, suffix)) = parse_bind(line) {
            if keys.contains(&key.to_ascii_lowercase())
                || commands.contains(&cmd.trim().to_ascii_lowercase())
            {
                if !is_cfg_tail(suffix) {
                    return Err(format!("无法安全替换复合绑定：{}", key));
                }
                if suffix.trim_start().starts_with("//") {
                    out.push_str(suffix);
                }
                continue;
            }
        }
        out.push_str(line);
    }
    Ok(finish_cfg(raw, out, &additions))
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

fn read_optional_cfg(path: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("读取 {} 失败：{}", path.display(), err)),
    }
}

fn update_settings(
    note: &str,
    patch: impl FnOnce(&str) -> Result<String, String>,
) -> Result<KeybindsState, String> {
    let path = locate_settings_cfg();
    let raw = read_optional_cfg(&path)?;
    let patched = patch(raw.as_deref().unwrap_or_default())?;
    if raw.as_deref() == Some(patched.as_str()) {
        return read_state();
    }
    if raw.is_some() {
        create_backup_snapshot("首次原始键位备份（受保护）", true)?;
        if create_backup_snapshot(note, false)?.is_none() {
            return Err("settings.cfg 已移除，已中止写入".into());
        }
    }
    // Apex can save its settings while the backups are being written.
    if read_optional_cfg(&path)? != raw {
        return Err("settings.cfg 已发生变化，请退出游戏并重新读取后再试".into());
    }
    atomic_write(&path, patched.as_bytes())?;
    read_state()
}

pub fn apply_keybinds(entries: &[KeybindPatchEntry]) -> Result<KeybindsState, String> {
    update_settings("套用键位预设前自动备份", |raw| patch_keybinds(raw, entries))
}

pub fn restore_by_id(backup_id: &str) -> Result<KeybindsState, String> {
    let path = locate_settings_cfg();
    let target = resolve_safe_backup_path(&backup_dir(), backup_id, "settings.initial.bak")?;
    let content = fs::read(&target).map_err(|e| e.to_string())?;
    atomic_write(&path, &content)?;
    read_state()
}

fn locate_profile_cfg() -> PathBuf {
    locate_apex_local_dir()
        .parent()
        .map(|p| p.join("profile").join("profile.cfg"))
        .unwrap_or_else(|| PathBuf::from("profile.cfg"))
}

fn is_allowed_mouse_cvar(key: &str) -> bool {
    matches!(
        key,
        "mouse_sensitivity"
            | "mouse_use_per_scope_sensitivity_scalars"
            | "mouse_zoomed_sensitivity_scalar_0"
            | "mouse_zoomed_sensitivity_scalar_1"
            | "mouse_zoomed_sensitivity_scalar_2"
            | "mouse_zoomed_sensitivity_scalar_3"
            | "mouse_zoomed_sensitivity_scalar_4"
            | "mouse_zoomed_sensitivity_scalar_5"
            | "mouse_zoomed_sensitivity_scalar_6"
            | "mouse_zoomed_sensitivity_scalar_7"
    )
}

fn validate_numeric_cvar_value(key: &str, value: &str) -> Result<String, String> {
    let v = value.trim();
    if v.is_empty() || !v.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        return Err(format!("{} 数值格式不合法：{}", key, value));
    }
    let parsed: f64 = v
        .parse()
        .map_err(|_| format!("{} 无法解析为数字：{}", key, value))?;
    if key == "mouse_use_per_scope_sensitivity_scalars" && !matches!(v, "0" | "1") {
        return Err(format!("{} 仅接受 0 或 1", key));
    }
    let range = match key {
        "cl_fovScale" => 1.0..=1.6875, // FOV 70–120, same as adsSensitivity.ts
        "mouse_sensitivity" => 0.000001..=20.0,
        _ => 0.0..=20.0,
    };
    if !range.contains(&parsed) {
        return Err(format!("{} 数值超出范围：{}", key, value));
    }
    // Normalize decimal drafts without reformatting small numbers in scientific notation.
    if v.starts_with('.') {
        Ok(format!("0{}", v))
    } else {
        Ok(v.trim_end_matches('.').to_string())
    }
}

fn parse_cvar_value(content: &str, key: &str) -> Option<String> {
    let body = content.strip_prefix('\u{feff}').unwrap_or(content);
    body.lines().rev().find_map(|line| {
        let (name, rest) = cfg_token(line)?;
        if !name.eq_ignore_ascii_case(key) {
            return None;
        }
        let (value, tail) = cfg_token(rest)?;
        if !is_cfg_tail(tail) {
            return None;
        }
        validate_numeric_cvar_value(key, value).ok()
    })
}

pub(crate) fn patch_cfg_cvars(
    raw: &str,
    entries: &[CvarPatchEntry],
) -> Result<String, String> {
    if entries.is_empty() {
        return Err("没有可写入的倍镜参数".into());
    }
    let mut validated = Vec::with_capacity(entries.len());
    let mut keys = HashSet::new();
    for entry in entries {
        let key = entry.key.trim();
        if !is_allowed_mouse_cvar(key) {
            return Err(format!("不允许写入未知参数：{}", key));
        }
        if !keys.insert(key) {
            return Err(format!("重复的写入参数：{}", key));
        }
        let value = validate_numeric_cvar_value(key, &entry.value)?;
        validated.push((key, format!("{} \"{}\"", key, value)));
    }

    let mut out = String::with_capacity(raw.len());
    let mut seen = HashSet::new();
    for line in raw.strip_prefix('\u{feff}').unwrap_or(raw).split_inclusive('\n') {
        let Some((name, rest)) = cfg_token(line) else {
            out.push_str(line);
            continue;
        };
        let Some((key, replacement)) = validated.iter().find(|(k, _)| name.eq_ignore_ascii_case(k))
        else {
            out.push_str(line);
            continue;
        };
        let Some((_, tail)) = cfg_token(rest) else {
            out.push_str(line);
            continue;
        };
        if !is_cfg_tail(tail) {
            return Err(format!("无法安全替换复合配置行：{}", key));
        }
        let first = seen.insert(*key);
        if first || tail.trim_start().starts_with("//") {
            out.push_str(&line[..line.len() - line.trim_start().len()]);
            if first {
                out.push_str(replacement);
            }
            out.push_str(tail);
        }
    }
    let additions: Vec<_> = validated
        .into_iter()
        .filter_map(|(key, line)| (!seen.contains(key)).then_some(line))
        .collect();
    Ok(finish_cfg(raw, out, &additions))
}

pub fn read_mouse_fov_settings() -> Result<CurrentMouseFovSettings, String> {
    let settings_path = locate_settings_cfg();
    let profile_path = locate_profile_cfg();
    let settings = read_optional_cfg(&settings_path)?;
    let profile = read_optional_cfg(&profile_path)?;
    let settings_text = settings.as_deref().unwrap_or_default();
    let mouse_sensitivity = parse_cvar_value(settings_text, "mouse_sensitivity");
    let per_scope_enabled = parse_cvar_value(settings_text, "mouse_use_per_scope_sensitivity_scalars")
        .map(|v| v == "1");
    let zoomed_scalars = (0..=7)
        .map(|i| parse_cvar_value(settings_text, &format!("mouse_zoomed_sensitivity_scalar_{}", i)))
        .collect();
    let fov_scale = parse_cvar_value(profile.as_deref().unwrap_or_default(), "cl_fovScale")
        .or_else(|| parse_cvar_value(settings_text, "cl_fovScale"));

    Ok(CurrentMouseFovSettings {
        settings_path: settings_path.to_string_lossy().to_string(),
        profile_path: profile_path.to_string_lossy().to_string(),
        settings_exists: settings.is_some(),
        profile_exists: profile.is_some(),
        mouse_sensitivity,
        per_scope_enabled,
        zoomed_scalars,
        fov_scale,
    })
}

pub fn apply_ads_scalars(entries: &[CvarPatchEntry]) -> Result<KeybindsState, String> {
    update_settings("写入倍镜灵敏度前自动备份", |raw| patch_cfg_cvars(raw, entries))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn patch_cvars_replaces_preserves_bom_crlf_and_appends() {
        let raw = "\u{feff}bind_US_standard \"5\" \"chat_wheel\" 0\r\nmouse_use_per_scope_sensitivity_scalars \"0\"\r\nmouse_zoomed_sensitivity_scalar_0 \"1\"\r\n";
        let entries = vec![
            CvarPatchEntry {
                key: "mouse_use_per_scope_sensitivity_scalars".into(),
                value: "1".into(),
            },
            CvarPatchEntry {
                key: "mouse_zoomed_sensitivity_scalar_0".into(),
                value: "1.1777".into(),
            },
            CvarPatchEntry {
                key: "mouse_zoomed_sensitivity_scalar_1".into(),
                value: "1.4824".into(),
            },
        ];
        let out = patch_cfg_cvars(raw, &entries).unwrap();
        assert!(out.starts_with('\u{feff}'));
        assert!(out.contains("bind_US_standard \"5\" \"chat_wheel\" 0\r\n"));
        assert!(out.contains("mouse_use_per_scope_sensitivity_scalars \"1\"\r\n"));
        assert!(out.contains("mouse_zoomed_sensitivity_scalar_0 \"1.1777\"\r\n"));
        assert!(out.contains("mouse_zoomed_sensitivity_scalar_1 \"1.4824\"\r\n"));
    }

    #[test]
    fn patch_cvars_rejects_unknown_key_and_bad_value() {
        assert!(patch_cfg_cvars(
            "",
            &[CvarPatchEntry { key: "exec".into(), value: "1".into() }]
        )
        .is_err());
        assert!(patch_cfg_cvars(
            "",
            &[CvarPatchEntry {
                key: "mouse_zoomed_sensitivity_scalar_0".into(),
                value: "1.2\" ; exec foo".into()
            }]
        )
        .is_err());
        assert!(patch_cfg_cvars(
            "",
            &[CvarPatchEntry {
                key: "mouse_use_per_scope_sensitivity_scalars".into(),
                value: "2".into()
            }]
        )
        .is_err());
    }

    fn sensitivity(value: &str) -> CvarPatchEntry {
        CvarPatchEntry { key: "mouse_sensitivity".into(), value: value.into() }
    }

    #[test]
    fn cvars_preserve_comments_spacing_and_final_line_without_newline() {
        let raw = concat!(
            "\u{feff}// mouse_sensitivity \"9\"\r\n",
            "\tmouse_sensitivity 0.5  // keep\r\n",
            "mouse_sensitivity_extra \"3\"\n",
            "MOUSE_SENSITIVITY \"1.5\"   "
        );
        assert_eq!(parse_cvar_value(raw, "mouse_sensitivity").as_deref(), Some("1.5"));
        let out = patch_cfg_cvars(raw, &[sensitivity("1.")]).unwrap();
        assert_eq!(
            out,
            "\u{feff}// mouse_sensitivity \"9\"\r\n\tmouse_sensitivity \"1\"  // keep\r\nmouse_sensitivity_extra \"3\""
        );
        assert_eq!(patch_cfg_cvars(&out, &[sensitivity("1")]).unwrap(), out);
        assert_eq!(
            patch_cfg_cvars("keep  ", &[sensitivity(".5")]).unwrap(),
            "keep  \nmouse_sensitivity \"0.5\""
        );
        assert_eq!(
            patch_cfg_cvars("mouse_sensitivity 1// note  ", &[sensitivity("2")]).unwrap(),
            "mouse_sensitivity \"2\"// note  "
        );
        assert!(patch_cfg_cvars("mouse_sensitivity 1; echo ok", &[sensitivity("2")]).is_err());
        assert!(patch_cfg_cvars("", &[sensitivity("1"), sensitivity("2")]).is_err());
        assert!(patch_cfg_cvars("", &[]).is_err());
    }

    #[test]
    fn reads_valid_decimals_and_limits_fov_to_supported_range() {
        let raw = "\u{feff}cl_fovScale \"1.55\" // ok\r\ncl_fovScale 1e0\r\ncl_fovScale \"2\"";
        assert_eq!(parse_cvar_value(raw, "cl_fovScale").as_deref(), Some("1.55"));
        for value in ["1", "1.6875"] {
            assert!(validate_numeric_cvar_value("cl_fovScale", value).is_ok());
        }
        for value in ["0.99", "1.6876", "."] {
            assert!(validate_numeric_cvar_value("cl_fovScale", value).is_err());
        }
        for bad in ["", ".", "-1", "+1", "1e1", "NaN", "1..2", "20.01", "0"] {
            assert!(patch_cfg_cvars("", &[sensitivity(bad)]).is_err(), "{}", bad);
        }
        assert_eq!(parse_cvar_value("mouse_sensitivity // \"1\"", "mouse_sensitivity"), None);
        assert_eq!(parse_cvar_value("mouse_sensitivity \"1", "mouse_sensitivity"), None);
    }

    #[test]
    fn binds_replace_conflicting_keys_and_old_slots_only() {
        let raw = concat!(
            "\u{feff}// bind_US_standard \"5\" \"old\" 0\r\n",
            "bind_US_standard \"5\" \"+scriptCommand7\" 0\r\n",
            "bind_US_standard \"F1\" \"chat_wheel\" 1\r\n",
            "bind_US_standard \"mouse4\" \"+jump\" 1\r\n",
            "bind_held_US_standard \"5\" \"keep\" 0\r\n",
            "bind_US_standard \"e\" \"+use; +use_long\" 0"
        );
        let mut entry = KeybindPatchEntry {
            command: "chat_wheel".into(),
            key1: "5".into(),
            key2: Some("MOUSE4".into()),
        };
        let out = patch_keybinds(raw, std::slice::from_ref(&entry)).unwrap();
        assert_eq!(out, concat!(
            "\u{feff}// bind_US_standard \"5\" \"old\" 0\r\n",
            "bind_held_US_standard \"5\" \"keep\" 0\r\n",
            "bind_US_standard \"e\" \"+use; +use_long\" 0\r\n",
            "bind_US_standard \"5\" \"chat_wheel\" 0\r\n",
            "bind_US_standard \"MOUSE4\" \"chat_wheel\" 1"
        ));
        assert_eq!(patch_keybinds(&out, std::slice::from_ref(&entry)).unwrap(), out);
        entry.key1 = "mouse4".into();
        assert!(patch_keybinds(raw, &[entry]).is_err());
    }
}
