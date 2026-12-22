use regex::Regex;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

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
    pub backup_warning: Option<String>,
    pub backups: Vec<BackupEntry>,
    pub config: std::collections::BTreeMap<String, String>,
}

/// Write bytes via a same-directory temp file, fsync, then rename over target.
pub(crate) fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("无法解析父目录：{}", path.display()))?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let tmp_path = parent.join(format!(".{}.tmp.{}.{}", file_name, pid, seq));

    let mut created = false;
    let write_res = (|| -> Result<(), String> {
        let mut f = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .map_err(|e| e.to_string())?;
        created = true;
        f.write_all(bytes).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
        drop(f);
        fs::rename(&tmp_path, path).map_err(|e| e.to_string())?;
        Ok(())
    })();

    if created && write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_res
}

/// Reject absolute paths, directory separators, and traversal segments in backup IDs.
pub(crate) fn sanitize_backup_filename(id: &str) -> Result<String, String> {
    let trimmed = id.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed == "."
    {
        return Err("备份文件名不合法".to_string());
    }
    Ok(trimmed.to_string())
}

pub(crate) fn unique_backup_id(prefix: &str, now: chrono::DateTime<chrono::Local>) -> String {
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    format!(
        "{}_{}_{}.bak",
        prefix,
        now.format("%Y-%m-%d_%H-%M-%S_%3f"),
        seq
    )
}

/// Guard that restores a file's original read-only state if an operation fails early.
struct ReadOnlyGuard {
    path: PathBuf,
    original: bool,
    active: bool,
}

impl ReadOnlyGuard {
    fn unlock(path: &Path) -> Result<Self, String> {
        let original = if path.exists() {
            fs::metadata(path)
                .map_err(|e| e.to_string())?
                .permissions()
                .readonly()
        } else {
            false
        };
        if original {
            clear_readonly(path)?;
        }
        Ok(Self {
            path: path.to_path_buf(),
            original,
            active: original,
        })
    }

    fn finish(mut self, target_read_only: bool) -> Result<(), String> {
        apply_readonly(&self.path, target_read_only)?;
        self.active = false;
        Ok(())
    }
}

impl Drop for ReadOnlyGuard {
    fn drop(&mut self) {
        if self.active {
            let _ = apply_readonly(&self.path, self.original);
        }
    }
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
                let expanded = if let Ok(profile) = std::env::var("USERPROFILE") {
                    raw.replace("%USERPROFILE%", &profile)
                        .replace("%userprofile%", &profile)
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

fn read_manifest(mp: &Path) -> Result<Vec<BackupEntry>, String> {
    let raw = match fs::read_to_string(mp) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("读取备份清单失败：{}", e)),
    };
    serde_json::from_str::<Vec<BackupEntry>>(&raw)
        .map_err(|e| format!("备份清单已损坏，已阻止覆盖以防数据丢失：{}", e))
}

// Keep a damaged original intact. New snapshots use a separate, strictly parsed list.
pub(crate) fn backup_list(dir: &Path) -> (Result<Vec<BackupEntry>, String>, Option<String>) {
    match read_manifest(&dir.join("manifest.json")) {
        Ok(entries) => (Ok(entries), None),
        Err(warning) => (read_manifest(&dir.join("manifest.recovery.json")), Some(warning)),
    }
}

pub(crate) fn read_manifest_strict(dir: &Path) -> Result<Vec<BackupEntry>, String> {
    backup_list(dir).0
}

pub(crate) fn write_manifest(dir: &Path, entries: &[BackupEntry], recovery: bool) -> Result<(), String> {
    let mp = dir.join(if recovery { "manifest.recovery.json" } else { "manifest.json" });
    let json = serde_json::to_string_pretty(entries).map_err(|e| e.to_string())?;
    atomic_write(&mp, json.as_bytes())
}

pub(crate) fn resolve_safe_backup_path(
    dir: &Path,
    backup_id: &str,
    initial_name: &str,
) -> Result<PathBuf, String> {
    let clean = sanitize_backup_filename(backup_id)?;
    let manifest = read_manifest_strict(dir)?;
    let allowed = clean == initial_name || manifest.iter().any(|e| e.id == clean);
    if !allowed {
        return Err(format!("备份记录不存在或不在清单中：{}", clean));
    }
    let base_canon = fs::canonicalize(dir).map_err(|e| format!("无法访问备份目录：{}", e))?;
    let candidate = dir.join(&clean);
    if !candidate.exists() {
        return Err(format!("未找到备份文件：{}", clean));
    }
    let target_canon = fs::canonicalize(&candidate).map_err(|e| e.to_string())?;
    if !target_canon.starts_with(&base_canon) {
        return Err("备份路径越界，已拒绝操作".to_string());
    }
    Ok(target_canon)
}

pub fn create_backup_snapshot(note: &str, is_initial: bool) -> Result<Option<BackupEntry>, String> {
    let path = locate_videoconfig();
    if !path.exists() {
        return Ok(None);
    }
    let dir = backup_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let (entries, warning) = backup_list(&dir);
    let mut manifest = entries?;
    let initial_path = dir.join("videoconfig.initial.bak");
    if is_initial && (manifest.iter().any(|e| e.is_initial) || initial_path.exists()) {
        return Ok(None);
    }

    let now = chrono::Local::now();
    let id = if is_initial {
        "videoconfig.initial.bak".to_string()
    } else {
        unique_backup_id("videoconfig", now)
    };
    let dest = dir.join(&id);
    let raw = fs::read(&path).map_err(|e| format!("读取原画质配置失败：{}", e))?;

    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&dest)
        .map_err(|e| format!("创建备份文件失败：{}", e))?;
    if let Err(e) = file.write_all(&raw).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&dest);
        return Err(format!("写入备份文件失败：{}", e));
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

fn parse_videoconfig(raw: &str) -> std::collections::BTreeMap<String, String> {
    let mut map = std::collections::BTreeMap::new();
    let Ok(re) = Regex::new(r#""(setting\.[^"]+)"\s+"([^"]*)""#) else {
        return map;
    };
    for cap in re.captures_iter(raw) {
        map.insert(cap[1].to_string(), cap[2].to_string());
    }
    map
}

fn validate_cfg_token(token: &str, label: &str) -> Result<(), String> {
    if token.contains('"') || token.contains('\r') || token.contains('\n') {
        return Err(format!("{} 包含非法引号或换行符", label));
    }
    Ok(())
}

fn serialize_videoconfig(
    config: &std::collections::BTreeMap<String, String>,
) -> Result<String, String> {
    let mut out = String::from("\"VideoConfig\"\r\n{\r\n");
    for (k, v) in config {
        validate_cfg_token(k, "配置项名称")?;
        validate_cfg_token(v, "配置项取值")?;
        out.push_str(&format!("\t\"{}\"\t\t\"{}\"\r\n", k, v));
    }
    out.push_str("}\r\n");
    Ok(out)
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
        let raw = fs::read_to_string(&path).map_err(|e| format!("读取 videoconfig.txt 失败：{}", e))?;
        parse_videoconfig(&raw)
    } else {
        std::collections::BTreeMap::new()
    };

    let dir = backup_dir();
    let (entries, warning) = backup_list(&dir);
    let (backups, backup_warning) = match entries {
        Ok(entries) => (entries, warning),
        Err(err) => (Vec::new(), Some(format!("备用清单异常：{}", err))),
    };
    let has_initial_backup =
        backups.iter().any(|b| b.is_initial) || dir.join("videoconfig.initial.bak").exists();

    Ok(VideoConfigState {
        path: path.to_string_lossy().to_string(),
        exists,
        read_only,
        has_initial_backup,
        backup_warning,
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

    let mut guard: Option<ReadOnlyGuard> = None;
    if path.exists() {
        let existing_raw = fs::read_to_string(&path)
            .map_err(|e| format!("读取现有 videoconfig.txt 失败，已中止覆盖：{}", e))?;
        create_backup_snapshot("首次原始备份（受保护）", true)?;
        create_backup_snapshot("应用画质预设前自动备份", false)?;

        if preserve_audio_gamma {
            let old_map = parse_videoconfig(&existing_raw);
            if let Some(vol) = old_map.get("setting.sound_volume") {
                config.insert("setting.sound_volume".to_string(), vol.clone());
            }
            if let Some(gamma) = old_map.get("setting.gamma") {
                config.insert("setting.gamma".to_string(), gamma.clone());
            }
        }
        guard = Some(ReadOnlyGuard::unlock(&path)?);
    }

    // Write UTF-8 without BOM and CRLF line endings atomically
    let content = serialize_videoconfig(&config)?;
    atomic_write(&path, content.as_bytes())?;

    if let Some(g) = guard {
        g.finish(set_read_only)?;
    } else {
        apply_readonly(&path, set_read_only)?;
    }
    read_state()
}

pub fn backup_now(note: &str) -> Result<VideoConfigState, String> {
    let label = if note.trim().is_empty() {
        "手动备份"
    } else {
        note.trim()
    };
    let created = create_backup_snapshot(label, false)?;
    if created.is_none() {
        return Err("未找到 videoconfig.txt，无法创建备份".to_string());
    }
    read_state()
}

pub fn restore_by_id(backup_id: &str) -> Result<VideoConfigState, String> {
    let path = locate_videoconfig();
    let target = resolve_safe_backup_path(&backup_dir(), backup_id, "videoconfig.initial.bak")?;
    let content = fs::read(&target).map_err(|e| e.to_string())?;
    let guard = if path.exists() {
        Some(ReadOnlyGuard::unlock(&path)?)
    } else {
        None
    };
    atomic_write(&path, &content)?;
    if let Some(g) = guard {
        g.finish(true)?;
    } else {
        apply_readonly(&path, true)?;
    }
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
