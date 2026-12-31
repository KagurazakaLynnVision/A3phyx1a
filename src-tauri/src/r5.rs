// Zero-injection R5Reloaded config_default_pc.cfg scanner & safe writer.
// Never modifies official Apex Legends files (reads official settings.cfg read-only when copying binds).
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct R5InstallInfo {
    pub cfg_path: String,
    pub label: String,
    pub launcher_path: Option<String>,
    pub has_backup: bool,
    pub file_size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct R5ServerEntry {
    pub name: String,
    pub online: String,
    pub players_current: u32,
    pub players_max: u32,
    pub map: String,
    pub playlist: String,
    pub description: String,
    pub region: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct R5EndpointPing {
    pub label: String,
    pub host: String,
    pub latency_ms: Option<u64>,
    pub ok: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct R5ServersResult {
    pub servers: Vec<R5ServerEntry>,
    pub pings: Vec<R5EndpointPing>,
    pub fetched_at: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct R5ScanResult {
    pub installs: Vec<R5InstallInfo>,
    pub official_sensitivity: Option<String>,
    pub official_bind_count: usize,
    pub official_fov_scale: Option<String>,
    pub official_ads_count: usize,
    pub supported: bool,
}

#[derive(Default)]
struct OfficialSettings {
    sensitivity: Option<String>,
    fov_scale: Option<String>,
    ads_scalars: Vec<String>,
    binds: Vec<String>,
}

fn official_apex_dir() -> Option<PathBuf> {
    let home = dirs::home_dir()?;
    Some(home.join("Saved Games").join("Respawn").join("Apex"))
}

fn official_settings_path() -> Option<PathBuf> {
    let p = official_apex_dir()?.join("local").join("settings.cfg");
    if p.is_file() { Some(p) } else { None }
}

fn official_profile_path() -> Option<PathBuf> {
    let p = official_apex_dir()?.join("profile").join("profile.cfg");
    if p.is_file() { Some(p) } else { None }
}

fn extract_quoted_value(line: &str) -> Option<String> {
    let val = line.split('"').nth(1)?.trim();
    if val.is_empty() { None } else { Some(val.to_string()) }
}

fn parse_official_settings() -> OfficialSettings {
    let mut res = OfficialSettings::default();
    if let Some(path) = official_settings_path() {
        if let Ok(content) = fs::read_to_string(&path) {
            for line in content.lines() {
                let trimmed = line.trim();
                if res.sensitivity.is_none() && trimmed.starts_with("mouse_sensitivity ") {
                    res.sensitivity = extract_quoted_value(trimmed);
                } else if trimmed.starts_with("mouse_zoomed_sensitivity_scalar_") {
                    res.ads_scalars.push(trimmed.to_string());
                } else if res.fov_scale.is_none() && trimmed.starts_with("cl_fovScale ") {
                    res.fov_scale = extract_quoted_value(trimmed);
                } else if trimmed.starts_with("bind_US_standard ")
                    || trimmed.starts_with("bind_held_US_standard ")
                {
                    res.binds.push(trimmed.to_string());
                }
            }
        }
    }
    // cl_fovScale usually lives in profile.cfg on retail Apex installs.
    if res.fov_scale.is_none() {
        if let Some(profile) = official_profile_path() {
            if let Ok(content) = fs::read_to_string(&profile) {
                for line in content.lines() {
                    let trimmed = line.trim();
                    if trimmed.starts_with("cl_fovScale ") {
                        res.fov_scale = extract_quoted_value(trimmed);
                        if res.fov_scale.is_some() {
                            break;
                        }
                    }
                }
            }
        }
    }
    res
}

// Check every existing component before following it. Missing optional paths are
// distinct from inaccessible paths and dangling links.
fn checked_entry(path: &Path, directory: bool) -> Result<bool, String> {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(format!("无法检查 {}：{}", path.display(), e)),
    };
    #[cfg(windows)]
    let redirected = {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0 // FILE_ATTRIBUTE_REPARSE_POINT
    };
    #[cfg(not(windows))]
    let redirected = meta.file_type().is_symlink();
    if redirected || (directory && !meta.is_dir()) || (!directory && !meta.is_file()) {
        return Err(format!(
            "拒绝链接、重解析点或异常文件类型：{}",
            path.display()
        ));
    }
    if canonical_local(path)? != path {
        return Err(format!("路径解析结果不一致：{}", path.display()));
    }
    if !directory {
        #[cfg(unix)]
        let links = std::os::unix::fs::MetadataExt::nlink(&meta);
        #[cfg(windows)]
        let links = windows_link_count(&open_config_file(path)?)?;
        if links != 1 {
            return Err(format!("拒绝多重链接：{}", path.display()));
        }
    }
    Ok(true)
}

fn canonical_local(path: &Path) -> Result<PathBuf, String> {
    let canonical = fs::canonicalize(path).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    let canonical = canonical
        .to_str()
        .and_then(|s| s.strip_prefix(r"\\?\"))
        .map(PathBuf::from)
        .ok_or("仅允许本地磁盘路径")?;
    Ok(canonical)
}

#[cfg(windows)]
fn open_config_file(path: &Path) -> Result<fs::File, String> {
    use std::os::windows::fs::OpenOptionsExt;
    fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .custom_flags(0x00200000)
        .open(path)
        .map_err(|e| format!("无法独占读取 {}：{}", path.display(), e))
}

#[cfg(windows)]
fn windows_link_count(file: &fs::File) -> Result<u64, String> {
    use std::os::windows::io::AsRawHandle;
    // BY_HANDLE_FILE_INFORMATION consists of 13 DWORDs, including three FILETIMEs.
    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandle(
            handle: std::os::windows::io::RawHandle,
            info: *mut u32,
        ) -> i32;
    }
    let mut info = [0u32; 13];
    // The buffer is the full, DWORD-aligned structure and the handle stays open.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), info.as_mut_ptr()) } == 0
        || info[0] & 0x400 != 0
    {
        return Err("无法核验文件身份或检测到重解析点".into());
    }
    Ok(info[10] as u64)
}

fn validate_r5_cfg_path(raw: &str) -> Result<PathBuf, String> {
    validate_anchor(raw, &mut WriteGuard::default())
}

fn validate_anchor(raw: &str, guard: &mut WriteGuard) -> Result<PathBuf, String> {
    use std::path::Component;
    let path = Path::new(raw);
    if !path.is_absolute()
        || raw.trim() != raw
        || raw.contains('\0')
        || raw
            .split(['/', '\\'])
            .any(|part| matches!(part, "." | ".."))
    {
        return Err("仅允许无相对组件的 R5 绝对路径".into());
    }
    #[cfg(windows)]
    {
        use std::path::Prefix;
        if !matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_)))
        {
            return Err("仅允许本地盘符路径".into());
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn GetDriveTypeW(root: *const u16) -> u32;
        }
        let drive = [raw.as_bytes()[0] as u16, 58, 92, 0];
        // DRIVE_FIXED excludes network shares and removable volumes.
        if unsafe { GetDriveTypeW(drive.as_ptr()) } != 3 {
            return Err("仅允许本地固定磁盘".into());
        }
    }
    let mut names = Vec::new();
    for component in path.components() {
        if let Component::Normal(name) = component {
            let name = name.to_str().ok_or("无法识别路径组件")?;
            if name.ends_with(['.', ' ']) || name.contains([':', '~']) {
                return Err("拒绝特殊路径组件".into());
            }
            names.push(name.to_ascii_lowercase());
        }
    }
    if names
        .iter()
        .any(|n| matches!(n.as_str(), "steamapps" | "apex legends" | "apex"))
        || names
            .windows(2)
            .any(|pair| pair[0] == "respawn" && pair[1].starts_with("apex"))
        || raw.to_ascii_lowercase().contains("steamapps")
    {
        return Err("安全限制：已阻止写入官服或 Steam 目录。".into());
    }
    let parts: Vec<_> = names.iter().map(String::as_str).collect();
    match parts.as_slice() {
        [.., "r5reloaded" | "r5r", "cfg", "config_default_pc.cfg"]
        | [.., "r5reloaded" | "r5r", "live", "cfg", "config_default_pc.cfg"]
        | [.., "r5reloaded" | "r5r" | "r5", "r5r library", "live", "cfg", "config_default_pc.cfg"] => {
            ()
        }
        _ => return Err("无法确认独立 R5Reloaded / R5R 安装目录及 cfg 布局".into()),
    }
    if !guard.protect(path.parent().unwrap())? {
        return Err("R5 目录不存在".into());
    }
    if !checked_entry(path, false)? {
        return Err("未找到 config_default_pc.cfg".into());
    }
    Ok(path.to_owned())
}

// Keep the checked directory chain in place during the transaction. Windows
// handles deny delete sharing, including directory renames, until dropped.
#[derive(Default)]
struct WriteGuard {
    #[cfg(windows)]
    directories: Vec<fs::File>,
}

impl WriteGuard {
    fn protect(&mut self, dir: &Path) -> Result<bool, String> {
        for part in dir.ancestors().collect::<Vec<_>>().into_iter().rev() {
            if !checked_entry(part, true)? {
                return Ok(false);
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
                let handle = fs::OpenOptions::new()
                    .access_mode(0)
                    .share_mode(3)
                    .custom_flags(0x02000000 | 0x00200000) // BACKUP_SEMANTICS | OPEN_REPARSE_POINT
                    .open(part)
                    .map_err(|e| e.to_string())?;
                if handle
                    .metadata()
                    .map_err(|e| e.to_string())?
                    .file_attributes()
                    & 0x400
                    != 0
                {
                    return Err("目录已变为重解析点".into());
                }
                self.directories.push(handle);
            }
        }
        Ok(true)
    }
}

static R5_WRITES: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn read_config(path: &Path) -> Result<Option<String>, String> {
    use std::io::Read;
    if !checked_entry(path, false)? {
        return Ok(None);
    }
    #[cfg(windows)]
    let file = open_config_file(path)?;
    #[cfg(unix)]
    let file = fs::File::open(path).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    if windows_link_count(&file)? != 1 {
        return Err("读取时发现多重链接".into());
    }
    if meta.permissions().readonly() || meta.len() > 8 * 1024 * 1024 {
        return Err(format!("拒绝只读或过大的配置：{}", path.display()));
    }
    let mut text = String::new();
    file.take(meta.len() + 1)
        .read_to_string(&mut text)
        .map_err(|e| format!("读取 {} 失败：{}", path.display(), e))?;
    if text.len() as u64 != meta.len() {
        return Err("读取时配置长度发生变化".into());
    }
    Ok(Some(text))
}

struct StagedFile(PathBuf);

impl Drop for StagedFile {
    fn drop(&mut self) {
        if !self.0.as_os_str().is_empty() {
            let _ = fs::remove_file(&self.0);
        }
    }
}

impl StagedFile {
    fn prepare(target: &Path, content: &str) -> Result<Self, String> {
        use std::io::Write;
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let temp = target.with_file_name(format!(
            ".r5-{}-{}.tmp",
            std::process::id(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options
            .open(&temp)
            .map_err(|e| format!("创建临时文件失败：{}", e))?;
        let staged = Self(temp);
        file.write_all(content.as_bytes())
            .and_then(|_| file.sync_all())
            .map_err(|e| format!("写入临时文件失败：{}", e))?;
        drop(file);
        if read_config(&staged.0)?.as_deref() != Some(content) {
            return Err("临时文件校验失败".into());
        }
        Ok(staged)
    }

    fn publish(mut self, dest: &Path, replace: bool) -> Result<(), String> {
        if replace {
            fs::rename(&self.0, dest)
                .map_err(|e| format!("替换 {} 失败：{}", dest.display(), e))?;
        } else {
            // A competing creator must never lose its file, especially a first backup.
            publish_new(&self.0, dest)
                .map_err(|e| format!("创建 {} 失败：{}", dest.display(), e))?;
        }
        self.0.clear();
        Ok(())
    }
}

#[cfg(unix)]
fn publish_new(source: &Path, dest: &Path) -> std::io::Result<()> {
    fs::hard_link(source, dest)?;
    fs::remove_file(source)
}

#[cfg(windows)]
fn publish_new(source: &Path, dest: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileExW(source: *const u16, dest: *const u16, flags: u32) -> i32;
    }
    let wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain([0])
            .collect::<Vec<_>>()
    };
    let src = wide(source);
    let dst = wide(dest);
    // Both buffers are NUL-terminated and live for the call. WRITE_THROUGH,
    // without REPLACE_EXISTING or COPY_ALLOWED, requires a same-volume move.
    if unsafe { MoveFileExW(src.as_ptr(), dst.as_ptr(), 8) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

struct ConfigChange {
    path: PathBuf,
    original: Option<String>,
    next: String,
}

impl ConfigChange {
    fn backup(&self) -> Result<(), String> {
        let Some(original) = &self.original else {
            return Ok(());
        };
        let backup = self.path.with_file_name(format!(
            "{}.bak",
            self.path.file_name().unwrap().to_str().unwrap()
        ));
        if read_config(&backup)?.is_none() {
            let staged = StagedFile::prepare(&backup, original)?;
            self.check_original()?;
            staged.publish(&backup, false)?;
            if read_config(&backup)?.as_ref() != Some(original) {
                return Err("备份内容校验失败".into());
            }
        }
        Ok(())
    }

    fn check_original(&self) -> Result<(), String> {
        if read_config(&self.path)? != self.original {
            return Err("配置已被其他程序修改，请重新扫描".into());
        }
        Ok(())
    }

    fn rollback(&self) -> Result<(), String> {
        if read_config(&self.path)?.as_ref() != Some(&self.next) {
            return Err("文件已被其他程序修改".into());
        }
        if let Some(original) = &self.original {
            StagedFile::prepare(&self.path, original)?.publish(&self.path, true)?;
        } else {
            fs::remove_file(&self.path).map_err(|e| e.to_string())?;
        }
        if read_config(&self.path)? != self.original {
            return Err("回滚校验失败".into());
        }
        Ok(())
    }
}

fn commit_configs(changes: &[ConfigChange], backup: bool) -> Result<(), String> {
    let staged = changes
        .iter()
        .map(|c| StagedFile::prepare(&c.path, &c.next))
        .collect::<Result<Vec<_>, _>>()?;
    if backup {
        for change in changes {
            change.backup()?;
        }
    }
    let mut published = 0;
    for (change, file) in changes.iter().zip(staged) {
        let result: Result<(), String> = (|| {
            change.check_original()?;
            file.publish(&change.path, change.original.is_some())?;
            published += 1;
            if read_config(&change.path)?.as_ref() != Some(&change.next) {
                return Err("写入后校验失败".into());
            }
            Ok(())
        })();
        if let Err(mut error) = result {
            for previous in changes[..published].iter().rev() {
                if let Err(reason) = previous.rollback() {
                    error.push_str(&format!(
                        "；{} 回滚失败：{}",
                        previous.path.display(),
                        reason
                    ));
                }
            }
            return Err(error);
        }
    }
    Ok(())
}

fn read_anchor(raw: &str, guard: &mut WriteGuard) -> Result<(PathBuf, String), String> {
    let path = validate_anchor(raw, guard)?;
    let content = read_config(&path)?.ok_or("R5 配置已消失")?;
    Ok((path, content))
}

fn strip_managed_block<'a>(
    content: &'a str,
    begin: &str,
    end: &str,
) -> Result<Vec<&'a str>, String> {
    let mut kept = Vec::new();
    let mut seen = false;
    let mut inside = false;
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed == begin && !seen {
            seen = true;
            inside = true;
        } else if trimmed == end && inside {
            inside = false;
        } else if trimmed.contains(begin) || trimmed.contains(end) {
            return Err("配置标记重复或顺序错误".into());
        } else if !inside {
            kept.push(line);
        }
    }
    if inside {
        return Err("配置标记不完整".into());
    }
    Ok(kept)
}

#[cfg(windows)]
fn collect_r5_cfg_paths() -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for letter in b'C'..=b'Z' {
        let drive = format!("{}:\\", letter as char);
        let root = Path::new(&drive);
        if !root.exists() {
            continue;
        }
        let bases = [
            root.join("R5Reloaded"),
            root.join("Program Files").join("R5Reloaded"),
            root.join("Program Files (x86)").join("R5Reloaded"),
            root.join("Games").join("R5Reloaded"),
            root.join("R5"),
        ];
        for base in bases {
            if !base.is_dir() {
                continue;
            }
            walk_for_cfg(&base, 0, 5, &mut found, &mut seen);
        }
    }
    found
}

#[cfg(windows)]
fn walk_for_cfg(
    dir: &Path,
    depth: usize,
    max_depth: usize,
    found: &mut Vec<PathBuf>,
    seen: &mut std::collections::HashSet<String>,
) {
    if depth > max_depth {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if path.is_file() && name == "config_default_pc.cfg" {
            let key = path.to_string_lossy().to_ascii_lowercase();
            if seen.insert(key) {
                found.push(path);
            }
        } else if path.is_dir() {
            if matches!(
                name.as_str(),
                "paks" | "vpk" | "audio" | "media" | "cache" | "logs" | "materials" | "models" | "maps"
            ) {
                continue;
            }
            walk_for_cfg(&path, depth + 1, max_depth, found, seen);
        }
    }
}

#[cfg(not(windows))]
fn collect_r5_cfg_paths() -> Vec<PathBuf> {
    Vec::new()
}

fn find_launcher_near(cfg_path: &Path) -> Option<PathBuf> {
    let mut cur = cfg_path.parent();
    for _ in 0..6 {
        let Some(dir) = cur else { break };
        let cand = dir.join("R5R Launcher").join("launcher.exe");
        if cand.is_file() {
            return Some(cand);
        }
        let direct = dir.join("launcher.exe");
        if direct.is_file()
            && direct
                .to_string_lossy()
                .to_ascii_lowercase()
                .contains("r5r")
        {
            return Some(direct);
        }
        cur = dir.parent();
    }
    None
}

pub fn scan_r5() -> R5ScanResult {
    let official = parse_official_settings();
    let installs = collect_r5_cfg_paths()
        .into_iter()
        .map(|p| {
            let bak = p.with_file_name("config_default_pc.cfg.bak");
            let file_size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            let launcher_path =
                find_launcher_near(&p).map(|lp| lp.to_string_lossy().to_string());
            let label = p
                .parent()
                .and_then(|c| c.parent())
                .map(|live| live.to_string_lossy().to_string())
                .unwrap_or_else(|| p.to_string_lossy().to_string());
            R5InstallInfo {
                cfg_path: p.to_string_lossy().to_string(),
                label,
                launcher_path,
                has_backup: bak.is_file(),
                file_size,
            }
        })
        .collect();

    R5ScanResult {
        installs,
        official_sensitivity: official.sensitivity,
        official_bind_count: official.binds.len(),
        official_fov_scale: official.fov_scale,
        official_ads_count: official.ads_scalars.len(),
        supported: cfg!(windows),
    }
}

pub fn apply_low_shadow_cfg(
    cfg_path: String,
    sensitivity: String,
    copy_official_binds: bool,
    copy_official_feel: bool,
    snippet_body: String,
) -> Result<String, String> {
    if !cfg!(windows) {
        return Err("一键写入 R5 社区服仅支持 Windows 桌面版。".into());
    }
    let _lock = R5_WRITES.lock().map_err(|_| "R5 配置写入锁异常")?;
    let mut guard = WriteGuard::default();
    let (path, existing) = read_anchor(&cfg_path, &mut guard)?;

    let official = parse_official_settings();
    let trimmed_sens = sensitivity.trim();
    let sens_val = if !trimmed_sens.is_empty()
        && trimmed_sens
            .chars()
            .all(|c| c.is_ascii_digit() || c == '.')
    {
        trimmed_sens.to_string()
    } else if let Some(os) = official.sensitivity {
        os
    } else {
        return Err("请先填写你的鼠标灵敏度（官服 settings.cfg 中未检测到）。".into());
    };

    let mut out = String::new();
    out.push_str("// Generated by XiaoShuiGuaiLab (R5Reloaded low-shadow config)\n");
    out.push_str("unbindall_ignoreGamepad\n");
    out.push_str(&format!("mouse_sensitivity \"{}\"\n", sens_val));

    let mut feel_notes: Vec<String> = Vec::new();
    if copy_official_feel {
        if let Some(fov) = &official.fov_scale {
            out.push_str(&format!("cl_fovScale \"{}\"\n", fov));
            feel_notes.push(format!("FOV {}", fov));
        }
        if !official.ads_scalars.is_empty() {
            for line in &official.ads_scalars {
                out.push_str(line);
                out.push('\n');
            }
            feel_notes.push(format!("{} 档倍镜灵敏度", official.ads_scalars.len()));
        }
    }
    out.push('\n');

    if copy_official_binds && !official.binds.is_empty() {
        out.push_str("// Official Apex keybinds (read-only copy from settings.cfg)\n");
        for b in &official.binds {
            out.push_str(b);
            out.push('\n');
        }
        out.push('\n');
    }

    // Append only the visual clutter / lighting commands from the provided snippet.
    out.push_str("// Visual clutter & low-shadow settings (@k9livv / Rn422)\n");
    for line in snippet_body.lines() {
        let t = line.trim();
        if t.is_empty()
            || t.starts_with("unbindall_ignoreGamepad")
            || t.starts_with("mouse_sensitivity")
            || t.starts_with("// 将官服")
        {
            continue;
        }
        out.push_str(line);
        out.push('\n');
    }

    commit_configs(
        &[ConfigChange {
            path,
            original: Some(existing),
            next: out,
        }],
        true,
    )?;

    let mut extras = Vec::new();
    if copy_official_binds && !official.binds.is_empty() {
        extras.push(format!("{} 条官服键位", official.binds.len()));
    }
    extras.extend(feel_notes);

    Ok(format!(
        "已备份并写入 R5 社区服配置（灵敏度 {}{}）！进游戏后请到「设置 → 鼠标/键盘」点「重置键鼠设置」生效。",
        sens_val,
        if extras.is_empty() {
            String::new()
        } else {
            format!("，已同步 {}", extras.join("、"))
        }
    ))
}

const BINDS_BEGIN: &str = "// --- XiaoShuiGuaiLab Official Binds BEGIN ---";
const BINDS_END: &str = "// --- XiaoShuiGuaiLab Official Binds END ---";

pub fn sync_official_binds_only(cfg_path: String) -> Result<String, String> {
    if !cfg!(windows) {
        return Err("一键搬运官服键位到 R5 仅支持 Windows 桌面版。".into());
    }
    let _lock = R5_WRITES.lock().map_err(|_| "R5 配置写入锁异常")?;
    let mut guard = WriteGuard::default();
    let (path, existing) = read_anchor(&cfg_path, &mut guard)?;
    let official = parse_official_settings();
    if official.binds.is_empty() {
        return Err(
            "未在官服 Saved Games\\Respawn\\Apex\\local\\settings.cfg 中检测到 bind_US_standard 按键行，请先运行一次官服 Apex。".into(),
        );
    }

    let mut kept_lines: Vec<String> = Vec::new();
    for line in strip_managed_block(&existing, BINDS_BEGIN, BINDS_END)? {
        let t = line.trim();
        // Strip old bind_US_standard / bind_held_US_standard lines so there are no duplicate conflicts,
        // while preserving all sensitivity, FOV, visual/low-shadow, and custom commands intact.
        if t.starts_with("bind_US_standard ")
            || t.starts_with("bind_held_US_standard ")
            || t == "// Official Apex keybinds (read-only copy from settings.cfg)"
        {
            continue;
        }
        kept_lines.push(line.to_string());
    }

    while kept_lines.last().map(|l| l.trim().is_empty()).unwrap_or(false) {
        kept_lines.pop();
    }

    let mut out = kept_lines.join("\n");
    if !out.is_empty() {
        out.push_str("\n\n");
    }
    out.push_str(BINDS_BEGIN);
    out.push('\n');
    for b in &official.binds {
        out.push_str(b);
        out.push('\n');
    }
    out.push_str(BINDS_END);
    out.push('\n');

    commit_configs(
        &[ConfigChange {
            path,
            original: Some(existing),
            next: out,
        }],
        true,
    )?;

    Ok(format!(
        "已自动无损搬运 {} 条官服 bind_US_standard 键位到 R5（保留了原有其他配置并自动备份 .bak）！进游戏后请到「设置 → 鼠标/键盘」点「重置键鼠设置」生效。",
        official.binds.len()
    ))
}

const LAUNCH_BEGIN: &str = "// --- XiaoShuiGuaiLab Launch Options BEGIN ---";
const LAUNCH_END: &str = "// --- XiaoShuiGuaiLab Launch Options END ---";

fn launcher_json_args(raw: &str, launch_options: &str) -> Result<Option<String>, String> {
    let mut val: serde_json::Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    let keys = [
        "launchArgs",
        "launchOptions",
        "launch_options",
        "commandLine",
        "commandLineArgs",
        "customArgs",
        "additionalArgs",
        "advancedArgs",
        "startupArgs",
    ];

    fn patch_obj(
        obj: &mut serde_json::Map<String, serde_json::Value>,
        keys: &[&str],
        args: &str,
    ) -> bool {
        for k in keys {
            if let Some(slot) = obj.get_mut(*k) {
                if slot.is_string() || slot.is_null() {
                    *slot = serde_json::Value::String(args.to_string());
                    return true;
                }
                if slot.is_array() {
                    let tokens: Vec<serde_json::Value> = args
                        .split_whitespace()
                        .map(|t| serde_json::Value::String(t.to_string()))
                        .collect();
                    *slot = serde_json::Value::Array(tokens);
                    return true;
                }
            }
        }
        for nested in ["advanced", "advancedSettings", "settings", "launch", "game"] {
            if let Some(serde_json::Value::Object(sub)) = obj.get_mut(nested) {
                if patch_obj(sub, keys, args) {
                    return true;
                }
            }
        }
        false
    }

    let updated = match val {
        serde_json::Value::Object(ref mut obj) => patch_obj(obj, &keys, launch_options),
        _ => false,
    };
    if !updated {
        return Ok(None);
    }
    serde_json::to_string_pretty(&val)
        .map(Some)
        .map_err(|e| e.to_string())
}

pub fn apply_r5_launch_options(cfg_path: String, launch_options: String) -> Result<String, String> {
    if !cfg!(windows) {
        return Err("一键自动写入 R5 启动项仅支持 Windows 桌面版。".into());
    }
    write_launch_cfg(&cfg_path, &launch_options)
}

fn write_launch_cfg(cfg_path: &str, launch_options: &str) -> Result<String, String> {
    let cleaned = launch_options.trim();
    if cleaned.is_empty()
        || cleaned.contains(['\0', '\r', '\n'])
        || cleaned.contains(LAUNCH_BEGIN)
        || cleaned.contains(LAUNCH_END)
    {
        return Err("启动参数为空或包含非法字符、配置标记。".into());
    }
    let _lock = R5_WRITES.lock().map_err(|_| "R5 配置写入锁异常")?;
    let mut guard = WriteGuard::default();
    let (anchor, _) = read_anchor(cfg_path, &mut guard)?;
    let cfg_dir = anchor.parent().unwrap();
    let live = cfg_dir.parent().unwrap();
    let platform = live.join("platform/cfg");

    let local_path = cfg_dir.join("startup_retail.cfg");
    let platform_path = platform.join("startup_retail.cfg");
    let has_platform = guard.protect(&platform)?;
    let platform_content = if has_platform {
        read_config(&platform_path)?
    } else {
        None
    };
    let (path, original) = if platform_content.is_some() {
        (platform_path, platform_content)
    } else {
        let local = read_config(&local_path)?;
        if local.is_some() || !has_platform {
            (local_path, local)
        } else {
            (platform_path, None)
        }
    };
    let existing = original.as_deref().unwrap_or("");
    let mut kept = strip_managed_block(existing, LAUNCH_BEGIN, LAUNCH_END)?;
    while kept.last().is_some_and(|line| line.trim().is_empty()) {
        kept.pop();
    }
    let newline = if existing.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let mut next = kept.join(newline);
    if !next.is_empty() {
        next.push_str(newline);
        next.push_str(newline);
    }
    for line in [LAUNCH_BEGIN, cleaned, LAUNCH_END] {
        next.push_str(line);
        next.push_str(newline);
    }
    let created = original.is_none();
    let mut changes = vec![ConfigChange {
        path,
        original,
        next,
    }];

    // Only the selected installation can authorize launcher settings. Never
    // search unrelated user profile directories or ancestors above its root.
    for dir in live.ancestors() {
        let name = dir.file_name().unwrap();
        let at_root = ["R5Reloaded", "R5R", "R5"]
            .iter()
            .any(|root| name.eq_ignore_ascii_case(root));
        let nested = dir.join("R5R Launcher");
        let launcher_dir =
            if guard.protect(&nested)? && checked_entry(&nested.join("launcher.exe"), false)? {
                nested
            } else if checked_entry(&dir.join("launcher.exe"), false)? {
                dir.to_owned()
            } else {
                if at_root {
                    break;
                }
                continue;
            };
        for name in ["settings.json", "config.json", "launcher.json"] {
            let path = launcher_dir.join(name);
            if let Some(original) = read_config(&path)? {
                if let Some(next) = launcher_json_args(&original, cleaned)? {
                    changes.push(ConfigChange {
                        path,
                        original: Some(original),
                        next,
                    });
                }
            }
        }
        break;
    }
    commit_configs(&changes, true)?;
    let targets = changes
        .iter()
        .map(|c| c.path.file_name().unwrap().to_string_lossy())
        .collect::<Vec<_>>()
        .join(" + ");
    let action = if created {
        "新建启动配置"
    } else {
        "已保留首次备份"
    };
    Ok(format!("已写入 R5 启动项（{}，{}）。", targets, action))
}

pub fn restore_cfg_backup(cfg_path: String) -> Result<String, String> {
    if !cfg!(windows) {
        return Err("仅支持 Windows 桌面版。".into());
    }
    let _lock = R5_WRITES.lock().map_err(|_| "R5 配置写入锁异常")?;
    let mut guard = WriteGuard::default();
    let (path, existing) = read_anchor(&cfg_path, &mut guard)?;
    let bak = path.with_file_name("config_default_pc.cfg.bak");
    let next = read_config(&bak)?.ok_or("未找到对应的备份文件 config_default_pc.cfg.bak。")?;
    commit_configs(
        &[ConfigChange {
            path,
            original: Some(existing),
            next,
        }],
        false,
    )?;
    Ok("已从 config_default_pc.cfg.bak 无损还原 R5 原配置！".into())
}

// 扫描结果和调用方提供的路径都不能证明启动器身份。
pub fn launch_r5_launcher(_launcher_path: String) -> Result<String, String> {
    Err("无法核验 R5 启动器身份，已关闭自动启动。请确认来源并退出官服后手动启动。".into())
}

pub fn open_r5_cfg_dir(cfg_path: String) -> Result<String, String> {
    let p = validate_r5_cfg_path(&cfg_path)?;
    let dir = p
        .parent()
        .ok_or_else(|| "无法确定 R5 cfg 目录".to_string())?;
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("无法打开目录：{}", e))?;
        return Ok(dir.to_string_lossy().to_string());
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("仅 Windows 桌面版支持打开本地 R5 目录。".into())
    }
}

fn unescape_html(s: &str) -> String {
    s.replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

fn extract_bracket_segments_and_outside(input: &str) -> (Vec<String>, String) {
    let mut brackets = Vec::new();
    let mut outside = String::with_capacity(input.len());
    let mut stack: Vec<(char, usize)> = Vec::new();

    for (idx, ch) in input.char_indices() {
        if ch == '[' || ch == '(' {
            let close = if ch == '[' { ']' } else { ')' };
            stack.push((close, idx));
        } else if let Some(&(expected_close, start_idx)) = stack.last() {
            if ch == expected_close {
                stack.pop();
                if stack.is_empty() {
                    brackets.push(input[start_idx + 1..idx].to_string());
                    outside.push(' ');
                }
            }
        } else {
            outside.push(ch);
        }
    }

    if let Some(&(_, first_unclosed)) = stack.first() {
        outside.push(' ');
        outside.push_str(&input[first_unclosed..]);
    }

    (brackets, outside)
}

fn tokenize_upper_alnum(upper: &str) -> Vec<&str> {
    upper
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .collect()
}

fn match_region_code_token(tok: &str) -> Option<&'static str> {
    match tok {
        "CN" | "HK" => Some("CN"),
        "APAC" | "ASIA" | "JP" | "KR" | "SG" | "OCE" => Some("APAC"),
        "NA" | "NAW" | "NAE" | "USW" | "USE" => Some("NA"),
        "EU" | "EUW" | "EUNE" => Some("EU"),
        _ => None,
    }
}

fn classify_bracket_segment(segment: &str) -> Option<&'static str> {
    let upper = segment.to_ascii_uppercase();
    let tokens = tokenize_upper_alnum(&upper);
    let first = *tokens.first()?;
    let first_base = first.trim_end_matches(|c: char| c.is_ascii_digit());

    if let Some(region) = match_region_code_token(first_base) {
        return Some(region);
    }
    match first_base {
        "CHINA" | "HONGKONG" => return Some("CN"),
        "JAPAN" | "TOKYO" | "KOREA" | "SEOUL" | "SINGAPORE" | "SYDNEY" => return Some("APAC"),
        "US" if tokens.len() == 1
            || matches!(
                tokens.get(1).copied(),
                Some("EAST" | "WEST" | "CENTRAL" | "NORTH" | "SOUTH" | "E" | "W" | "C" | "NA")
            ) =>
        {
            return Some("NA");
        }
        "EUROPE" | "FRANKFURT" | "LONDON" | "GERMANY" | "AMSTERDAM" => return Some("EU"),
        _ => {}
    }
    if tokens.windows(2).any(|w| w == ["HONG", "KONG"]) {
        return Some("CN");
    }

    if let Some(&last) = tokens.last() {
        let last_base = last.trim_end_matches(|c: char| c.is_ascii_digit());
        if let Some(region) = match_region_code_token(last_base) {
            return Some(region);
        }
        match last_base {
            "CHINA" | "HONGKONG" => return Some("CN"),
            "JAPAN" | "TOKYO" | "KOREA" | "SEOUL" | "SINGAPORE" | "SYDNEY" => return Some("APAC"),
            "EUROPE" | "FRANKFURT" | "LONDON" | "GERMANY" | "AMSTERDAM" => return Some("EU"),
            _ => {}
        }
    }

    None
}

fn classify_known_markers(text: &str) -> Option<&'static str> {
    let upper = text.to_ascii_uppercase();
    let tokens = tokenize_upper_alnum(&upper);

    if tokens
        .iter()
        .any(|&t| matches!(t, "HONGKONG" | "CHINA" | "PWLA"))
        || tokens.windows(2).any(|w| w == ["HONG", "KONG"])
    {
        return Some("CN");
    }
    if tokens.iter().any(|&t| {
        matches!(
            t,
            "TOKYO" | "JAPAN" | "SINGAPORE" | "KOREA" | "SEOUL" | "R5JP" | "APAC"
        )
    }) {
        return Some("APAC");
    }
    if tokens.iter().any(|&t| t == "KARMA") {
        return Some("NA");
    }
    if tokens
        .iter()
        .any(|&t| matches!(t, "FRANKFURT" | "LONDON" | "GERMANY" | "AMSTERDAM" | "EUROPE"))
    {
        return Some("EU");
    }

    None
}

fn classify_edge_region_token(text: &str) -> Option<&'static str> {
    let upper = text.to_ascii_uppercase();
    let tokens = tokenize_upper_alnum(&upper);
    let first = *tokens.first()?;

    if let Some(region) = match_region_code_token(first) {
        return Some(region);
    }
    if tokens.len() >= 2
        && tokens[0] == "US"
        && matches!(tokens[1], "EAST" | "WEST" | "CENTRAL" | "E" | "W" | "C")
    {
        return Some("NA");
    }

    let last = *tokens.last()?;
    if let Some(region) = match_region_code_token(last) {
        return Some(region);
    }
    if tokens.len() >= 2
        && tokens[tokens.len() - 2] == "US"
        && matches!(
            tokens[tokens.len() - 1],
            "EAST" | "WEST" | "CENTRAL" | "E" | "W" | "C"
        )
    {
        return Some("NA");
    }

    None
}

fn detect_r5_region(name: &str, desc: &str) -> String {
    let (name_brackets, name_outside) = extract_bracket_segments_and_outside(name);

    // 1. Safe bracketed region tags in server name take highest priority.
    for seg in &name_brackets {
        if let Some(region) = classify_bracket_segment(seg) {
            return region.into();
        }
    }

    // 2. Known unambiguous region/community markers in server name.
    if let Some(region) = classify_known_markers(name) {
        return region.into();
    }

    // 3. Explicit standalone prefix/suffix region token in server name (outside brackets).
    if let Some(region) = classify_edge_region_token(&name_outside) {
        return region.into();
    }

    // 4. Fallback to bracketed tags and known markers in description (never infer from IPs/TLDs).
    let (desc_brackets, _) = extract_bracket_segments_and_outside(desc);
    for seg in &desc_brackets {
        if let Some(region) = classify_bracket_segment(seg) {
            return region.into();
        }
    }
    if let Some(region) = classify_known_markers(desc) {
        return region.into();
    }

    "OTHER".into()
}

fn has_html_class(attrs: &str, target: &str, class_re: &regex::Regex) -> bool {
    for cap in class_re.captures_iter(attrs) {
        if let Some(m) = cap.get(1).or_else(|| cap.get(2)).or_else(|| cap.get(3)) {
            if m.as_str()
                .split_ascii_whitespace()
                .any(|token| token.eq_ignore_ascii_case(target))
            {
                return true;
            }
        }
    }
    false
}

fn parse_online_counts(raw: &str) -> Option<(u32, u32)> {
    let (cur_raw, max_raw) = raw.split_once('/')?;
    let cur = cur_raw.trim().parse::<u32>().ok()?;
    let max = max_raw.trim().parse::<u32>().ok()?;
    Some((cur, max))
}

fn parse_r5_servers_html(html: &str) -> Result<Vec<R5ServerEntry>, String> {
    if html.trim().is_empty() {
        return Err("R5 服务器列表响应为空".into());
    }

    let open_table_re = regex::Regex::new(r"(?i)<table(?:\s|>)")
        .map_err(|e| format!("内部正则初始化失败：{}", e))?;
    let close_table_re = regex::Regex::new(r"(?i)</table\s*>")
        .map_err(|e| format!("内部正则初始化失败：{}", e))?;
    let table_re = regex::Regex::new(r"(?is)<table(?:\s[^>]*)?>(.*?)</table>")
        .map_err(|e| format!("内部正则初始化失败：{}", e))?;
    let open_tr_re = regex::Regex::new(r"(?i)<tr(?:\s|>)")
        .map_err(|e| format!("内部正则初始化失败：{}", e))?;
    let close_tr_re = regex::Regex::new(r"(?i)</tr\s*>")
        .map_err(|e| format!("内部正则初始化失败：{}", e))?;
    let tr_re = regex::Regex::new(r"(?is)<tr(?:\s([^>]*))?>(.*?)</tr>")
        .map_err(|e| format!("内部正则初始化失败：{}", e))?;
    let class_re = regex::Regex::new(
        r#"(?i)(?:^|\s)class\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))"#,
    )
    .map_err(|e| format!("内部正则初始化失败：{}", e))?;
    let th_re = regex::Regex::new(r"(?is)<th(?:\s[^>]*)?>(.*?)</th>")
        .map_err(|e| format!("内部正则初始化失败：{}", e))?;
    let open_td_re = regex::Regex::new(r"(?i)<td(?:\s|>)")
        .map_err(|e| format!("内部正则初始化失败：{}", e))?;
    let close_td_re = regex::Regex::new(r"(?i)</td\s*>")
        .map_err(|e| format!("内部正则初始化失败：{}", e))?;
    let td_re = regex::Regex::new(r"(?is)<td(?:\s[^>]*)?>(.*?)</td>")
        .map_err(|e| format!("内部正则初始化失败：{}", e))?;
    let tag_re = regex::Regex::new(r"(?s)<[^>]+>")
        .map_err(|e| format!("内部正则初始化失败：{}", e))?;

    let open_tables = open_table_re.find_iter(html).count();
    let close_tables = close_table_re.find_iter(html).count();
    if open_tables == 0 {
        return Err(
            "R5 服务器列表页面结构异常：未找到服务器列表表格（可能遇到维护页、人机验证或页面改版）"
                .into(),
        );
    }
    if open_tables != close_tables {
        return Err("R5 服务器列表 HTML 截断（<table>/</table> 标签不匹配）".into());
    }

    for table_cap in table_re.captures_iter(html) {
        let table_html = &table_cap[1];
        let headers: Vec<String> = th_re
            .captures_iter(table_html)
            .map(|c| {
                let stripped = tag_re.replace_all(&c[1], "");
                unescape_html(stripped.trim()).to_ascii_lowercase()
            })
            .collect();
        let has_expected_headers = ["name", "online", "map", "playlist"]
            .iter()
            .all(|req| headers.iter().any(|h| h == req));
        let has_entry_rows = tr_re.captures_iter(table_html).any(|cap| {
            cap.get(1)
                .map(|m| has_html_class(m.as_str(), "server-tbl-entry", &class_re))
                .unwrap_or(false)
        });
        if !has_expected_headers && !has_entry_rows {
            continue;
        }

        if open_tr_re.find_iter(table_html).count() != close_tr_re.find_iter(table_html).count() {
            return Err("R5 服务器列表 HTML 截断（<tr>/</tr> 标签不匹配）".into());
        }

        let mut list = Vec::new();
        let mut matched_entry_rows = 0usize;
        let mut non_entry_data_rows = 0usize;

        for tr_cap in tr_re.captures_iter(table_html) {
            let attrs = tr_cap.get(1).map(|m| m.as_str()).unwrap_or("");
            let row_html = &tr_cap[2];
            if !has_html_class(attrs, "server-tbl-entry", &class_re) {
                if td_re.is_match(row_html) {
                    non_entry_data_rows += 1;
                }
                continue;
            }
            matched_entry_rows += 1;

            if open_td_re.find_iter(row_html).count() != close_td_re.find_iter(row_html).count() {
                return Err(format!(
                    "R5 服务器列表第 {} 行 HTML 截断（<td>/</td> 标签不匹配）",
                    matched_entry_rows
                ));
            }

            let cells: Vec<String> = td_re
                .captures_iter(row_html)
                .map(|c| {
                    let stripped = tag_re.replace_all(&c[1], "");
                    unescape_html(stripped.trim())
                })
                .collect();

            if cells.len() < 4 {
                return Err(format!(
                    "R5 服务器列表第 {} 行列数不足（仅 {} 列，预期至少 4 列）",
                    matched_entry_rows,
                    cells.len()
                ));
            }

            let name = cells[0].trim().to_string();
            if name.is_empty() {
                return Err(format!(
                    "R5 服务器列表第 {} 行缺少服务器名称",
                    matched_entry_rows
                ));
            }

            let online = cells[1].trim().to_string();
            let Some((cur, max)) = parse_online_counts(&online) else {
                return Err(format!(
                    "R5 服务器列表第 {} 行人数格式异常：{}",
                    matched_entry_rows, online
                ));
            };

            let map = cells[2].trim().to_string();
            let playlist = cells[3].trim().to_string();
            let description = cells
                .get(4)
                .map(|s| s.trim().to_string())
                .unwrap_or_default();
            let region = detect_r5_region(&name, &description);

            list.push(R5ServerEntry {
                name,
                online,
                players_current: cur,
                players_max: max,
                map,
                playlist,
                description,
                region,
            });
        }

        if matched_entry_rows == 0 {
            if non_entry_data_rows > 0 {
                return Err(format!(
                    "R5 服务器列表解析失败：检测到 {} 条表格数据行，但均未匹配 server-tbl-entry（页面结构可能已变更）",
                    non_entry_data_rows
                ));
            }
            // Valid server table header with zero data rows: legitimate empty list.
            return Ok(Vec::new());
        }

        list.sort_by(|a, b| {
            let rank = |r: &str| match r {
                "CN" => 0,
                "APAC" => 1,
                "NA" => 2,
                "EU" => 3,
                _ => 4,
            };
            rank(&a.region)
                .cmp(&rank(&b.region))
                .then_with(|| b.players_current.cmp(&a.players_current))
        });
        return Ok(list);
    }

    Err(
        "R5 服务器列表页面结构异常：未找到符合预期表头的服务器表格（可能遇到维护页、人机验证或页面改版）"
            .into(),
    )
}

fn evaluate_r5_servers_response(
    status_code: u16,
    status_ok: bool,
    body_result: Result<String, String>,
) -> (Vec<R5ServerEntry>, Option<String>) {
    if !status_ok {
        return (
            Vec::new(),
            Some(format!("r5r.org/servers 返回 HTTP {}", status_code)),
        );
    }
    match body_result {
        Ok(html) => match parse_r5_servers_html(&html) {
            Ok(servers) => (servers, None),
            Err(parse_err) => (Vec::new(), Some(parse_err)),
        },
        Err(read_err) => (
            Vec::new(),
            Some(format!("读取 R5 服务器列表响应体失败：{}", read_err)),
        ),
    }
}

async fn http_ping(client: &reqwest::Client, label: &str, url: &str, host: &str) -> R5EndpointPing {
    let start = std::time::Instant::now();
    match client.head(url).send().await {
        Ok(resp) => {
            let ms = start.elapsed().as_millis() as u64;
            R5EndpointPing {
                label: label.into(),
                host: host.into(),
                latency_ms: Some(ms),
                ok: resp.status().is_success() || resp.status().is_redirection() || resp.status().as_u16() == 405,
                error: None,
            }
        }
        Err(e) => R5EndpointPing {
            label: label.into(),
            host: host.into(),
            latency_ms: None,
            ok: false,
            error: Some(e.without_url().to_string()),
        },
    }
}

pub async fn fetch_r5_servers_and_ping() -> R5ServersResult {
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .user_agent("XiaoShuiGuaiLab/0.1.6")
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return R5ServersResult {
                servers: Vec::new(),
                pings: Vec::new(),
                fetched_at: String::new(),
                error: Some(e.to_string()),
            }
        }
    };

    let start_list = std::time::Instant::now();
    let list_fut = client.get("https://r5r.org/servers").send();
    let site_fut = http_ping(&client, "R5Reloaded 官网", "https://r5reloaded.com/", "r5reloaded.com");
    let (list_res, site_ping) = tokio::join!(list_fut, site_fut);

    let mut pings = Vec::with_capacity(2);
    let mut servers = Vec::new();
    let mut error = None;

    match list_res {
        Ok(resp) => {
            let list_ms = start_list.elapsed().as_millis() as u64;
            let status = resp.status();
            let body_res = if status.is_success() {
                resp.text()
                    .await
                    .map_err(|e| e.without_url().to_string())
            } else {
                Ok(String::new())
            };
            let (parsed_servers, resp_err) =
                evaluate_r5_servers_response(status.as_u16(), status.is_success(), body_res);
            let ping_ok = status.is_success() && resp_err.is_none();
            pings.push(R5EndpointPing {
                label: "R5 社区服主站 (Pylon)".into(),
                host: "r5r.org".into(),
                latency_ms: Some(list_ms),
                ok: ping_ok,
                error: resp_err.clone(),
            });
            servers = parsed_servers;
            error = resp_err;
        }
        Err(e) => {
            let msg = e.without_url().to_string();
            pings.push(R5EndpointPing {
                label: "R5 社区服主站 (Pylon)".into(),
                host: "r5r.org".into(),
                latency_ms: None,
                ok: false,
                error: Some(msg.clone()),
            });
            error = Some(format!("拉取 R5 实时服务器列表失败：{}", msg));
        }
    }
    pings.push(site_ping);

    R5ServersResult {
        servers,
        pings,
        fetched_at: if error.is_some() {
            String::new()
        } else {
            chrono::Local::now().format("%H:%M:%S").to_string()
        },
        error,
    }
}

pub async fn probe_r5_custom_host(raw_input: String) -> R5EndpointPing {
    let cleaned = raw_input
        .trim()
        .trim_start_matches("http://")
        .trim_start_matches("https://")
        .split('/')
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    if cleaned.is_empty() {
        return R5EndpointPing {
            label: "自定义社区服".into(),
            host: String::new(),
            latency_ms: None,
            ok: false,
            error: Some("请输入 IP:端口 或域名".into()),
        };
    }
    let addr = if cleaned.contains(':') {
        cleaned.clone()
    } else {
        format!("{}:443", cleaned)
    };
    let addr_for_task = addr.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        use std::net::{TcpStream, ToSocketAddrs};
        let mut addrs = match addr_for_task.to_socket_addrs() {
            Ok(iter) => iter,
            Err(e) => return Err(format!("域名/地址解析失败：{}", e)),
        };
        let Some(sock) = addrs.next() else {
            return Err("未解析到可用 IP 地址".to_string());
        };
        let start = std::time::Instant::now();
        TcpStream::connect_timeout(&sock, std::time::Duration::from_millis(2000))
            .map(|_| start.elapsed().as_millis() as u64)
            .map_err(|e| format!("连接失败（纯 UDP 游戏端口可能不响应 TCP 握手）：{}", e))
    })
    .await;

    match res {
        Ok(Ok(ms)) => R5EndpointPing {
            label: "自定义社区服".into(),
            host: addr,
            latency_ms: Some(ms),
            ok: true,
            error: None,
        },
        Ok(Err(err)) => R5EndpointPing {
            label: "自定义社区服".into(),
            host: addr,
            latency_ms: None,
            ok: false,
            error: Some(err),
        },
        Err(e) => R5EndpointPing {
            label: "自定义社区服".into(),
            host: addr,
            latency_ms: None,
            ok: false,
            error: Some(format!("测速任务异常：{}", e)),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unverified_launchers_without_accessing_the_filesystem() {
        for path in [
            r"C:\Temp\test-r5r\launcher.exe",
            r"R5R\launcher.exe",
            r"C:R5R\launcher.exe",
            r"\\server\R5R\launcher.exe",
            r"\\?\C:\R5R\launcher.exe",
            r"C:\R5Reloaded\..\R5R\launcher.exe",
            r"C:\R5Reloaded\junction\launcher.exe",
            r"C:\R5Reloaded\symlink\launcher.exe",
            r"C:\Program Files\R5Reloaded\R5R Launcher\launcher.exe",
        ] {
            let error = launch_r5_launcher(path.to_owned()).unwrap_err();
            assert!(error.contains("无法核验"), "{}", path);
        }
    }

    fn fixture() -> PathBuf {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let base = canonical_local(&std::env::temp_dir())
            .unwrap()
            .join(format!(
                "r5-test-{}-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos(),
                NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
            ));
        fs::create_dir(&base).unwrap();
        let cfg = base.join("R5Reloaded/R5R Library/LIVE/cfg");
        fs::create_dir_all(&cfg).unwrap();
        let anchor = cfg.join("config_default_pc.cfg");
        fs::write(&anchor, "original").unwrap();
        anchor
    }

    fn assert_rejected(anchor: &Path, files: &[&Path]) {
        use sha2::{Digest, Sha256};
        let hashes = || {
            files
                .iter()
                .map(|p| format!("{:x}", Sha256::digest(fs::read(p).unwrap())))
                .collect::<Vec<_>>()
        };
        let before = hashes();
        let result = write_launch_cfg(anchor.to_str().unwrap(), "-novid");
        let after = hashes();
        eprintln!("result={result:?} before={before:?} after={after:?}");
        assert_eq!(before, after);
        assert!(result.is_err());
    }

    #[test]
    fn rejects_non_utf8_without_touching_original_or_backup() {
        let anchor = fixture();
        let target = anchor.with_file_name("startup_retail.cfg");
        let backup = target.with_extension("cfg.bak");
        fs::write(&target, [0xff, 0x00]).unwrap();
        fs::write(&backup, "first backup").unwrap();
        assert_rejected(&anchor, &[&anchor, &target, &backup]);
    }

    #[test]
    fn rejects_failed_backup_creation() {
        let anchor = fixture();
        let target = anchor.with_file_name("startup_retail.cfg");
        let backup = target.with_extension("cfg.bak");
        fs::write(&target, "original").unwrap();
        fs::create_dir(&backup).unwrap();
        assert_rejected(&anchor, &[&anchor, &target]);
    }

    #[test]
    fn rejects_malformed_launch_blocks() {
        for content in [
            format!("keep\n{LAUNCH_BEGIN}\ncustom"),
            format!("keep\n{LAUNCH_END}"),
            format!("{LAUNCH_BEGIN}\n{LAUNCH_BEGIN}\n{LAUNCH_END}"),
            format!("{LAUNCH_BEGIN}\n{LAUNCH_END}\n{LAUNCH_BEGIN}\n{LAUNCH_END}"),
        ] {
            let anchor = fixture();
            let target = anchor.with_file_name("startup_retail.cfg");
            let backup = target.with_extension("cfg.bak");
            fs::write(&target, content).unwrap();
            fs::write(&backup, "first backup").unwrap();
            assert_rejected(&anchor, &[&anchor, &target, &backup]);
        }
    }

    #[cfg(unix)]
    #[test]
    fn rejects_redirected_platform_directory() {
        let anchor = fixture();
        let live = anchor.parent().unwrap().parent().unwrap();
        let outside = live.ancestors().nth(3).unwrap().join("outside");
        fs::create_dir_all(outside.join("cfg")).unwrap();
        let target = outside.join("cfg/startup_retail.cfg");
        let backup = target.with_extension("cfg.bak");
        fs::write(&target, "outside").unwrap();
        fs::write(&backup, "existing backup").unwrap();
        std::os::unix::fs::symlink(&outside, live.join("platform")).unwrap();
        assert_rejected(&anchor, &[&anchor, &target, &backup]);
    }

    #[test]
    fn rejects_hard_link_to_external_file() {
        let anchor = fixture();
        let target = anchor.with_file_name("startup_retail.cfg");
        let outside = anchor.ancestors().nth(5).unwrap().join("outside.cfg");
        fs::write(&outside, "outside").unwrap();
        fs::hard_link(&outside, &target).unwrap();
        assert_rejected(&anchor, &[&anchor, &outside, &target]);
    }

    #[test]
    fn rejects_traversal_and_substring_identity() {
        let anchor = fixture();
        let base = anchor.ancestors().nth(5).unwrap();
        let outside = base.join("not-r5r/cfg/config_default_pc.cfg");
        fs::create_dir_all(outside.parent().unwrap()).unwrap();
        fs::write(&outside, "outside").unwrap();
        let target = outside.with_file_name("startup_retail.cfg");
        fs::write(&target, "original").unwrap();
        assert_rejected(&outside, &[&outside, &target]);
        let traversal = base.join("R5Reloaded/../not-r5r/cfg/config_default_pc.cfg");
        assert_rejected(&traversal, &[&outside, &target]);
    }

    #[test]
    fn accepts_r5_layouts_and_rejects_protected_ancestors() {
        let anchor = fixture();
        let base = anchor.ancestors().nth(5).unwrap();
        for (relative, allowed) in [
            ("R5R/cfg", true),
            ("R5Reloaded/LIVE/cfg", true),
            ("R5/R5R Library/LIVE/cfg", true),
            ("SteamApps/R5R/cfg", false),
            ("Respawn/Apex/R5Reloaded/cfg", false),
            ("R5Reloaded/unrelated/cfg", false),
        ] {
            let dir = base.join(relative);
            fs::create_dir_all(&dir).unwrap();
            let path = dir.join("config_default_pc.cfg");
            fs::write(&path, "fixture").unwrap();
            let result = validate_r5_cfg_path(path.to_str().unwrap());
            assert_eq!(result.is_ok(), allowed, "{relative}");
        }
    }

    #[test]
    fn refuses_invalid_launcher_json_before_changing_startup() {
        let anchor = fixture();
        let target = anchor.with_file_name("startup_retail.cfg");
        let backup = target.with_extension("cfg.bak");
        let launcher = anchor.ancestors().nth(4).unwrap().join("R5R Launcher");
        fs::create_dir(&launcher).unwrap();
        fs::write(launcher.join("launcher.exe"), "fixture").unwrap();
        let json = launcher.join("settings.json");
        fs::write(&json, "{").unwrap();
        fs::write(&target, "original").unwrap();
        fs::write(&backup, "first backup").unwrap();
        assert_rejected(&anchor, &[&anchor, &target, &backup, &json]);
    }

    #[test]
    fn preserves_first_backup_and_updates_only_scoped_targets() {
        let anchor = fixture();
        let live = anchor.ancestors().nth(2).unwrap();
        let platform = live.join("platform/cfg");
        fs::create_dir_all(&platform).unwrap();
        let target = platform.join("startup_retail.cfg");
        let local = anchor.with_file_name("startup_retail.cfg");
        let launcher = anchor.ancestors().nth(4).unwrap().join("R5R Launcher");
        fs::create_dir(&launcher).unwrap();
        fs::write(launcher.join("launcher.exe"), "fixture").unwrap();
        let json = launcher.join("settings.json");
        let settings = r#"{"advanced":{"launchArgs":"old"},"other":1}"#;
        fs::write(&json, settings).unwrap();
        fs::write(&target, "keep\r\n").unwrap();
        fs::write(&local, "local").unwrap();
        for options in ["-novid", "-fullscreen", "-fullscreen"] {
            write_launch_cfg(anchor.to_str().unwrap(), options).unwrap();
            assert_eq!(
                fs::read_to_string(&target).unwrap(),
                format!("keep\r\n\r\n{LAUNCH_BEGIN}\r\n{options}\r\n{LAUNCH_END}\r\n")
            );
            assert_eq!(
                fs::read_to_string(target.with_extension("cfg.bak")).unwrap(),
                "keep\r\n"
            );
            assert_eq!(
                fs::read_to_string(json.with_extension("json.bak")).unwrap(),
                settings
            );
            let updated: serde_json::Value =
                serde_json::from_slice(&fs::read(&json).unwrap()).unwrap();
            assert_eq!(updated["advanced"]["launchArgs"], options);
            assert_eq!(updated["other"], 1);
            assert_eq!(fs::read_to_string(&local).unwrap(), "local");
            assert_eq!(fs::read_to_string(&anchor).unwrap(), "original");
        }
    }

    #[test]
    fn creates_missing_startup_without_claiming_a_backup_or_searching_above_root() {
        let anchor = fixture();
        let outside = anchor.ancestors().nth(5).unwrap().join("R5R Launcher");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("launcher.exe"), "fixture").unwrap();
        let json = outside.join("settings.json");
        fs::write(&json, r#"{"launchArgs":"original"}"#).unwrap();
        let message = write_launch_cfg(anchor.to_str().unwrap(), "-novid").unwrap();
        assert!(message.contains("新建") && !message.contains("备份"));
        let target = anchor.with_file_name("startup_retail.cfg");
        assert_eq!(
            fs::read_to_string(&target).unwrap(),
            format!("{LAUNCH_BEGIN}\n-novid\n{LAUNCH_END}\n")
        );
        assert!(!target.with_extension("cfg.bak").exists());
        assert_eq!(
            fs::read_to_string(&json).unwrap(),
            r#"{"launchArgs":"original"}"#
        );
    }

    #[test]
    fn rolls_back_first_replacement_when_second_file_changed() {
        let anchor = fixture();
        let target = anchor.with_file_name("startup_retail.cfg");
        let backup = target.with_extension("cfg.bak");
        fs::write(&target, "original").unwrap();
        fs::write(&backup, "first backup").unwrap();
        let changes = [
            ConfigChange {
                path: target.clone(),
                original: Some("original".into()),
                next: "new".into(),
            },
            ConfigChange {
                path: anchor.clone(),
                original: Some("stale".into()),
                next: "new".into(),
            },
        ];
        // Exercise the publication phase after backups already exist.
        let second_backup = anchor.with_extension("cfg.bak");
        fs::write(&second_backup, "second backup").unwrap();
        let error = commit_configs(&changes, true).unwrap_err();
        assert!(error.contains("其他程序修改"));
        assert_eq!(fs::read_to_string(&target).unwrap(), "original");
        assert_eq!(fs::read_to_string(&backup).unwrap(), "first backup");
        assert_eq!(fs::read_to_string(&second_backup).unwrap(), "second backup");
        assert_eq!(fs::read_to_string(&anchor).unwrap(), "original");
    }

    #[cfg(unix)]
    #[test]
    fn rejects_linked_target_and_backup_even_when_dangling() {
        for name in ["startup_retail.cfg", "startup_retail.cfg.bak"] {
            let anchor = fixture();
            let target = anchor.with_file_name("startup_retail.cfg");
            let outside = anchor.ancestors().nth(5).unwrap().join("outside.cfg");
            let link = anchor.with_file_name(name);
            if name.ends_with(".bak") {
                fs::write(&target, "original").unwrap();
            }
            std::os::unix::fs::symlink(&outside, &link).unwrap();
            assert_rejected(&anchor, &[&anchor]);
            assert!(!outside.exists());
            assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
            if name.ends_with(".bak") {
                assert_eq!(fs::read_to_string(&target).unwrap(), "original");
            }
        }
    }

    const REAL_SNAPSHOT_20261231_HTML: &str = r#"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Servers</title>
  <link rel="stylesheet" type="text/css" href="css/style.css">
</head>
<body>
  <div id="bg-blur"></div>
  <div>
    <table>
      <tr class="tr-bg">
        <th>Name</th>
        <th>Online</th>
        <th>Map</th>
        <th>Playlist</th>
        <th>Description</th>
      </tr>


        <tr class="server-tbl-entry">
          <td>[NA] Karma 1v1 Multi Map 1 [.30 AA]</td>
          <td class="server-val-online">51/51</td>
          <td>mp_rr_aqueduct</td>
          <td>fs_1v1</td>
          <td>KARMA-GAMING.NET - Purple Shields - Drop Off - Overflow - Party Crasher - Phase Runner - Challenge - IBMM - .30 Aim Assist</td>
        </tr>

        <tr class="server-tbl-entry">
          <td>[JP]R5JP AA-0.15 Alpha-Release</td>
          <td class="server-val-online">0/120</td>
          <td>mp_rr_arena_composite</td>
          <td>fs_1v1</td>
          <td>Official 1v1</td>
        </tr>

        <tr class="server-tbl-entry">
          <td>Tower Defense MOD Playtest</td>
          <td class="server-val-online">0/6</td>
          <td>mp_rr_canyonlands_mu2_tt</td>
          <td>survival_dev</td>
          <td>TD playtest weapons defenses and fifteen-wave campaign</td>
        </tr>

        <tr class="server-tbl-entry">
          <td>[NA] MOVEMENT HUB</td>
          <td class="server-val-online">0/100</td>
          <td>mp_rr_desertlands_64k_x_64k_nx</td>
          <td>fs_movementgym</td>
          <td></td>
        </tr>

        <tr class="server-tbl-entry">
          <td>[CN] PWLA 1v1 Multi Map 2 [.30 AA]</td>
          <td class="server-val-online">0/21</td>
          <td>mp_rr_arena_composite</td>
          <td>fs_1v1</td>
          <td>Mainland China IPs only. Stats r5.sleep0.de and r5r.dev</td>
        </tr>

        <tr class="server-tbl-entry">
          <td>[CN] PWLA 1v1 Multi Map 1 [.30 AA]</td>
          <td class="server-val-online">0/60</td>
          <td>mp_rr_arena_phase_runner</td>
          <td>fs_1v1</td>
          <td>Mainland China IPs only. Stats r5.sleep0.de and r5r.dev</td>
        </tr>

        <tr class="server-tbl-entry">
          <td>EU TTV Deathmatch Christmas Map [0.30 AA - normal]</td>
          <td class="server-val-online">8/60</td>
          <td>mp_rr_desertlands_holiday</td>
          <td>fs_realistic_ttv</td>
          <td></td>
        </tr>

        <tr class="server-tbl-entry">
          <td>[EUW] x76 - Vamp 1v1 and LG duels [.15 AA]</td>
          <td class="server-val-online">0/120</td>
          <td>mp_rr_arena_composite</td>
          <td>fs_vamp_1v1</td>
          <td></td>
        </tr>

        <tr class="server-tbl-entry">
          <td>[CN(Hongkong)] PWLA 1v1 0.2AA</td>
          <td class="server-val-online">0/28</td>
          <td>mp_rr_party_crasher</td>
          <td>fs_1v1</td>
          <td>Mainland China IPs are not allowed. Stats r5.sleep0.de and r5r.dev</td>
        </tr>

        <tr class="server-tbl-entry">
          <td>[EU] 1v1 .28 aa no shotguns</td>
          <td class="server-val-online">0/12</td>
          <td>mp_rr_canyonlands_64k_x_64k</td>
          <td>fs_1v1</td>
          <td></td>
        </tr>

        <tr class="server-tbl-entry">
          <td>[NA] Karma 1v1 Multi Map 2 [.30 AA]</td>
          <td class="server-val-online">5/51</td>
          <td>mp_rr_arena_composite</td>
          <td>fs_1v1</td>
          <td>KARMA-GAMING.NET - Purple Shields - Drop Off - Overflow - Party Crasher - Phase Runner - Challenge - IBMM - .30 Aim Assist</td>
        </tr>

        <tr class="server-tbl-entry">
          <td>xmas Rankup EU</td>
          <td class="server-val-online">0/120</td>
          <td>mp_rr_desertlands_64k_x_64k</td>
          <td>fs_rankupmapmovementpractice</td>
          <td></td>
        </tr>

        <tr class="server-tbl-entry">
          <td>[EU] Instagib</td>
          <td class="server-val-online">0/7</td>
          <td>mp_rr_aqueduct</td>
          <td>fs_dm_fast_instagib</td>
          <td></td>
        </tr>


    </table>
  </div>

</body>
</html>"#;

    #[test]
    fn parses_real_r5_public_snapshot_13_servers_and_64_players() {
        let servers = parse_r5_servers_html(REAL_SNAPSHOT_20261231_HTML)
            .expect("real r5r.org/servers snapshot must parse cleanly");
        assert_eq!(servers.len(), 13);

        let total_players: u32 = servers.iter().map(|s| s.players_current).sum();
        assert_eq!(total_players, 64);

        let zero_player_count = servers.iter().filter(|s| s.players_current == 0).count();
        assert_eq!(zero_player_count, 10);

        let full_server = servers
            .iter()
            .find(|s| s.name == "[NA] Karma 1v1 Multi Map 1 [.30 AA]")
            .expect("full server must be preserved");
        assert_eq!(full_server.players_current, 51);
        assert_eq!(full_server.players_max, 51);
        assert_eq!(full_server.online, "51/51");

        let expected_names = [
            "[NA] Karma 1v1 Multi Map 1 [.30 AA]",
            "[JP]R5JP AA-0.15 Alpha-Release",
            "Tower Defense MOD Playtest",
            "[NA] MOVEMENT HUB",
            "[CN] PWLA 1v1 Multi Map 2 [.30 AA]",
            "[CN] PWLA 1v1 Multi Map 1 [.30 AA]",
            "EU TTV Deathmatch Christmas Map [0.30 AA - normal]",
            "[EUW] x76 - Vamp 1v1 and LG duels [.15 AA]",
            "[CN(Hongkong)] PWLA 1v1 0.2AA",
            "[EU] 1v1 .28 aa no shotguns",
            "[NA] Karma 1v1 Multi Map 2 [.30 AA]",
            "xmas Rankup EU",
            "[EU] Instagib",
        ];
        for expected in expected_names {
            assert!(
                servers.iter().any(|s| s.name == expected),
                "missing expected server: {}",
                expected
            );
        }

        // If the external .qa snapshot exists alongside Cargo.toml, verify it parses identically.
        let qa_snapshot = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join(".qa")
            .join("r5-public-page.html");
        if qa_snapshot.is_file() {
            let disk_html = fs::read_to_string(&qa_snapshot).expect("read .qa snapshot");
            let disk_servers =
                parse_r5_servers_html(&disk_html).expect("disk .qa snapshot must parse");
            assert_eq!(disk_servers.len(), 13);
            assert_eq!(
                disk_servers.iter().map(|s| s.players_current).sum::<u32>(),
                64
            );
        }
    }

    #[test]
    fn parses_tr_attribute_reordering_multi_class_quotes_and_case() {
        let html = r#"
        <html><body>
        <TABLE id="servers">
          <TR class="tr-bg">
            <TH>Name</TH><TH>Online</TH><TH>Map</TH><TH>Playlist</TH><TH>Description</TH>
          </TR>
          <tr data-id="1" class="server-tbl-entry">
            <td>[CN] Attr Before Class</td><td>0/60</td><td>mp_rr_aqueduct</td><td>fs_1v1</td><td></td>
          </tr>
          <tr class="odd server-tbl-entry active" data-row="2">
            <td>[JP] Multi Class &amp; Entities &amp;lt;tag&amp;gt;</td><td>12/60</td><td>mp_rr_arena_composite</td><td>fs_1v1</td><td>Tom&apos;s&nbsp;Arena</td>
          </tr>
          <tr class='server-tbl-entry'>
            <td>[NA] Single Quotes</td><td>51/51</td><td>mp_rr_party_crasher</td><td>fs_1v1</td><td>Full</td>
          </tr>
          <tr id="unquoted" class=server-tbl-entry>
            <td>[EU] Unquoted Class</td><td>3/16</td><td>mp_rr_aqueduct</td><td>fs_1v1</td><td>Desc</td>
          </tr>
          <TR DATA-X="1" CLASS = "row  SERVER-TBL-ENTRY  hot">
            <TD><span>[EU] Uppercase Tags</span></TD><TD>0/12</TD><TD>mp_rr_aqueduct</TD><TD>fs_1v1</TD><TD></TD>
          </TR>
          <tr class="server-tbl-entry-old">
            <td>Should Not Match Prefix</td><td>99/99</td><td>bad</td><td>bad</td><td></td>
          </tr>
        </TABLE>
        </body></html>
        "#;

        let servers = parse_r5_servers_html(html).expect("variant attributes must parse");
        assert_eq!(servers.len(), 5);
        assert!(
            !servers.iter().any(|s| s.name == "Should Not Match Prefix"),
            "partial class prefix must not match server-tbl-entry"
        );

        let multi = servers
            .iter()
            .find(|s| s.name.starts_with("[JP] Multi Class"))
            .expect("multi-class row missing");
        assert_eq!(multi.name, "[JP] Multi Class & Entities &lt;tag&gt;");
        assert_eq!(multi.description, "Tom's Arena");

        let upper = servers
            .iter()
            .find(|s| s.name == "[EU] Uppercase Tags")
            .expect("uppercase row missing");
        assert_eq!(upper.players_current, 0);
        assert_eq!(upper.players_max, 12);
    }

    #[test]
    fn distinguishes_legitimate_empty_table_from_parse_failure() {
        let empty_valid_html = r#"<!DOCTYPE html>
        <html><body>
          <table>
            <tr class="tr-bg">
              <th>Name</th>
              <th>Online</th>
              <th>Map</th>
              <th>Playlist</th>
              <th>Description</th>
            </tr>
          </table>
        </body></html>"#;

        let servers = parse_r5_servers_html(empty_valid_html)
            .expect("valid header table with zero rows is a legitimate empty list");
        assert!(servers.is_empty());
    }

    #[test]
    fn rejects_cloudflare_challenge_maintenance_or_truncated_html() {
        assert!(parse_r5_servers_html("").is_err());
        assert!(parse_r5_servers_html("<html><body><h1>Just a moment...</h1></body></html>").is_err());
        assert!(parse_r5_servers_html("<table><tr><th>Other</th></tr></table>").is_err());

        // Truncated </table>
        let truncated_table = r#"<table><tr class="tr-bg"><th>Name</th><th>Online</th><th>Map</th><th>Playlist</th></tr>"#;
        assert!(parse_r5_servers_html(truncated_table).is_err());

        // Truncated </tr>
        let truncated_row = r#"<table><tr class="tr-bg"><th>Name</th><th>Online</th><th>Map</th><th>Playlist</th></tr><tr class="server-tbl-entry"><td>A</td><td>0/10</td><td>m</td><td>p</td></table>"#;
        assert!(parse_r5_servers_html(truncated_row).is_err());

        // Truncated <td> inside entry row
        let truncated_td = r#"<table><tr class="tr-bg"><th>Name</th><th>Online</th><th>Map</th><th>Playlist</th></tr><tr class="server-tbl-entry"><td>A</td><td>0/10</td><td>m</td><td>p</td><td>unclosed</tr></table>"#;
        assert!(parse_r5_servers_html(truncated_td).is_err());
    }

    #[test]
    fn rejects_renamed_row_class_or_malformed_entry_rows() {
        // Server table has data rows, but row class was renamed -> must fail instead of returning Ok([])
        let renamed_class_html = r#"<table>
          <tr class="tr-bg"><th>Name</th><th>Online</th><th>Map</th><th>Playlist</th><th>Description</th></tr>
          <tr class="new-server-row"><td>[NA] Server</td><td>10/60</td><td>mp_rr_aqueduct</td><td>fs_1v1</td><td></td></tr>
        </table>"#;
        assert!(parse_r5_servers_html(renamed_class_html).is_err());

        // Entry row with fewer than 4 cells
        let short_row_html = r#"<table>
          <tr class="tr-bg"><th>Name</th><th>Online</th><th>Map</th><th>Playlist</th></tr>
          <tr class="server-tbl-entry"><td>[NA] Broken</td><td>1/10</td></tr>
        </table>"#;
        assert!(parse_r5_servers_html(short_row_html).is_err());

        // Entry row with non-numeric online format
        let bad_online_html = r#"<table>
          <tr class="tr-bg"><th>Name</th><th>Online</th><th>Map</th><th>Playlist</th></tr>
          <tr class="server-tbl-entry"><td>[NA] Broken</td><td>N/A</td><td>mp_rr_aqueduct</td><td>fs_1v1</td></tr>
        </table>"#;
        assert!(parse_r5_servers_html(bad_online_html).is_err());
    }

    #[test]
    fn preserves_zero_player_full_and_overflow_servers() {
        let html = r#"<table>
          <tr class="tr-bg"><th>Name</th><th>Online</th><th>Map</th><th>Playlist</th><th>Description</th></tr>
          <tr class="server-tbl-entry"><td>[CN] Empty</td><td>0/120</td><td>m1</td><td>p1</td><td></td></tr>
          <tr class="server-tbl-entry"><td>[NA] Full</td><td>51/51</td><td>m2</td><td>p2</td><td></td></tr>
          <tr class="server-tbl-entry"><td>[EU] Overflow</td><td>61/60</td><td>m3</td><td>p3</td><td></td></tr>
        </table>"#;

        let servers = parse_r5_servers_html(html).expect("0/full/overflow servers must parse");
        assert_eq!(servers.len(), 3);
        assert!(servers.iter().any(|s| s.name == "[CN] Empty" && s.players_current == 0 && s.players_max == 120));
        assert!(servers.iter().any(|s| s.name == "[NA] Full" && s.players_current == 51 && s.players_max == 51));
        assert!(servers.iter().any(|s| s.name == "[EU] Overflow" && s.players_current == 61 && s.players_max == 60));
    }

    #[test]
    fn unescape_html_does_not_double_unescape_amp_entities() {
        assert_eq!(unescape_html("&amp;lt;script&amp;gt;"), "&lt;script&gt;");
        assert_eq!(unescape_html("A &amp; B &apos;C&apos; &quot;D&quot;&nbsp;E"), "A & B 'C' \"D\" E");
    }

    #[test]
    fn evaluate_r5_servers_response_never_returns_stale_data_on_error() {
        let (ok_servers, ok_err) =
            evaluate_r5_servers_response(200, true, Ok(REAL_SNAPSHOT_20261231_HTML.to_string()));
        assert_eq!(ok_servers.len(), 13);
        assert!(ok_err.is_none());

        let empty_html = r#"<table><tr><th>Name</th><th>Online</th><th>Map</th><th>Playlist</th></tr></table>"#;
        let (empty_servers, empty_err) =
            evaluate_r5_servers_response(200, true, Ok(empty_html.to_string()));
        assert!(empty_servers.is_empty());
        assert!(empty_err.is_none());

        let (bad_html_servers, bad_html_err) =
            evaluate_r5_servers_response(200, true, Ok("<html>maintenance</html>".to_string()));
        assert!(bad_html_servers.is_empty());
        assert!(bad_html_err.is_some());

        let (read_err_servers, read_err) =
            evaluate_r5_servers_response(200, true, Err("connection reset".to_string()));
        assert!(read_err_servers.is_empty());
        assert!(read_err.is_some());

        let (http_err_servers, http_err) =
            evaluate_r5_servers_response(503, false, Ok(REAL_SNAPSHOT_20261231_HTML.to_string()));
        assert!(http_err_servers.is_empty());
        assert!(http_err.is_some());
    }

    #[test]
    fn detects_all_13_real_snapshot_regions_matching_confirmed_labels() {
        let servers = parse_r5_servers_html(REAL_SNAPSHOT_20261231_HTML)
            .expect("real r5r.org/servers snapshot must parse cleanly");
        assert_eq!(servers.len(), 13);

        let expected_regions = [
            ("[NA] Karma 1v1 Multi Map 1 [.30 AA]", "NA"),
            ("[JP]R5JP AA-0.15 Alpha-Release", "APAC"),
            ("Tower Defense MOD Playtest", "OTHER"),
            ("[NA] MOVEMENT HUB", "NA"),
            ("[CN] PWLA 1v1 Multi Map 2 [.30 AA]", "CN"),
            ("[CN] PWLA 1v1 Multi Map 1 [.30 AA]", "CN"),
            ("EU TTV Deathmatch Christmas Map [0.30 AA - normal]", "EU"),
            ("[EUW] x76 - Vamp 1v1 and LG duels [.15 AA]", "EU"),
            ("[CN(Hongkong)] PWLA 1v1 0.2AA", "CN"),
            ("[EU] 1v1 .28 aa no shotguns", "EU"),
            ("[NA] Karma 1v1 Multi Map 2 [.30 AA]", "NA"),
            ("xmas Rankup EU", "EU"),
            ("[EU] Instagib", "EU"),
        ];

        for (expected_name, expected_region) in expected_regions {
            let entry = servers
                .iter()
                .find(|s| s.name == expected_name)
                .unwrap_or_else(|| panic!("missing expected server: {}", expected_name));
            assert_eq!(
                entry.region, expected_region,
                "region mismatch for server '{}'",
                expected_name
            );
        }

        assert_eq!(servers.iter().filter(|s| s.region == "EU").count(), 5);
        assert_eq!(servers.iter().filter(|s| s.region == "CN").count(), 3);
        assert_eq!(servers.iter().filter(|s| s.region == "NA").count(), 3);
        assert_eq!(servers.iter().filter(|s| s.region == "APAC").count(), 1);
        assert_eq!(servers.iter().filter(|s| s.region == "OTHER").count(), 1);
    }

    #[test]
    fn detect_r5_region_does_not_false_match_substrings_inside_words_or_ips() {
        let non_matching_cases = [
            ("Arena 1v1", ""),
            ("Neutral Queue Playtest", ""),
            ("Tournament Final Banana", ""),
            ("Pseudo Feud Museum", ""),
            ("Europa Map Playtest", ""),
            ("Custom Focus Server", "Join us for a beast feast"),
            ("N/A Playtest", "Play with us"),
            ("Custom 1v1", "IP 185.12.34.56 stats r5.sleep0.de"),
            ("Tower Defense MOD Playtest", "TD playtest weapons defenses and fifteen-wave campaign"),
        ];

        for (name, desc) in non_matching_cases {
            assert_eq!(
                detect_r5_region(name, desc),
                "OTHER",
                "unexpected region match for name='{}' desc='{}'",
                name,
                desc
            );
        }
    }

    #[test]
    fn detect_r5_region_prioritizes_brackets_known_markers_and_edge_tokens() {
        assert_eq!(detect_r5_region("[EU] Karma Style 1v1", ""), "EU");
        assert_eq!(
            detect_r5_region("EU TTV Deathmatch Christmas Map [0.30 AA - normal]", ""),
            "EU"
        );
        assert_eq!(detect_r5_region("xmas Rankup EU", ""), "EU");
        assert_eq!(detect_r5_region("xmas Rankup EU [0.30 AA]", ""), "EU");
        assert_eq!(detect_r5_region("1v1 (EU)", ""), "EU");
        assert_eq!(detect_r5_region("EU West 1v1", ""), "EU");
        assert_eq!(detect_r5_region("NA 1v1 Practice", ""), "NA");
        assert_eq!(detect_r5_region("1v1 Practice NA", ""), "NA");
        assert_eq!(detect_r5_region("[US-East] 1v1", ""), "NA");
        assert_eq!(detect_r5_region("US West 1v1", ""), "NA");
        assert_eq!(detect_r5_region("JP 1v1", ""), "APAC");
        assert_eq!(detect_r5_region("CN 1v1", ""), "CN");
        assert_eq!(detect_r5_region("Community 1v1", "Hosted in Frankfurt"), "EU");
    }
}
