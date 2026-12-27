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

fn validate_r5_cfg_path(raw: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(raw.trim());
    let file_name = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if file_name != "config_default_pc.cfg" {
        return Err("安全限制：目标文件必须是 config_default_pc.cfg".into());
    }
    let lower = p.to_string_lossy().to_ascii_lowercase();
    if lower.contains("respawn\\apex") || lower.contains("respawn/apex") || lower.contains("steamapps") {
        return Err("安全限制：已阻止写入官服或 Steam 目录，仅允许写入独立的 R5Reloaded 目录。".into());
    }
    if !(lower.contains("r5reloaded") || lower.contains("r5r")) {
        return Err("安全限制：路径中未检测到 R5Reloaded / R5R 标识，请确认选择的是社区服目录。".into());
    }
    if !p.is_file() {
        return Err(format!("未找到文件：{}", p.display()));
    }
    Ok(p)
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
    let path = validate_r5_cfg_path(&cfg_path)?;
    let bak = path.with_file_name("config_default_pc.cfg.bak");
    if !bak.is_file() {
        fs::copy(&path, &bak).map_err(|e| {
            format!("创建备份失败（若在 Program Files 下请右键以管理员身份运行本软件）：{}", e)
        })?;
    }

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

    fs::write(&path, out.as_bytes()).map_err(|e| {
        format!("写入失败（若在 Program Files 下请右键以管理员身份运行本软件）：{}", e)
    })?;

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
    let path = validate_r5_cfg_path(&cfg_path)?;
    let official = parse_official_settings();
    if official.binds.is_empty() {
        return Err(
            "未在官服 Saved Games\\Respawn\\Apex\\local\\settings.cfg 中检测到 bind_US_standard 按键行，请先运行一次官服 Apex。".into(),
        );
    }

    let bak = path.with_file_name("config_default_pc.cfg.bak");
    if !bak.is_file() {
        fs::copy(&path, &bak).map_err(|e| {
            format!("创建备份失败（若在 Program Files 下请右键以管理员身份运行本软件）：{}", e)
        })?;
    }

    let existing = fs::read_to_string(&path).map_err(|e| format!("读取 R5 配置失败：{}", e))?;
    let mut kept_lines: Vec<String> = Vec::new();
    let mut in_managed_block = false;
    for line in existing.lines() {
        let t = line.trim();
        if t == BINDS_BEGIN {
            in_managed_block = true;
            continue;
        }
        if t == BINDS_END {
            in_managed_block = false;
            continue;
        }
        if in_managed_block {
            continue;
        }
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

    fs::write(&path, out.as_bytes()).map_err(|e| {
        format!("写入失败（若在 Program Files 下请右键以管理员身份运行本软件）：{}", e)
    })?;

    Ok(format!(
        "已自动无损搬运 {} 条官服 bind_US_standard 键位到 R5（保留了原有其他配置并自动备份 .bak）！进游戏后请到「设置 → 鼠标/键盘」点「重置键鼠设置」生效。",
        official.binds.len()
    ))
}

const LAUNCH_BEGIN: &str = "// --- XiaoShuiGuaiLab Launch Options BEGIN ---";
const LAUNCH_END: &str = "// --- XiaoShuiGuaiLab Launch Options END ---";

fn update_launcher_json_args(json_path: &Path, launch_options: &str) -> Result<bool, String> {
    let raw = fs::read_to_string(json_path).map_err(|e| e.to_string())?;
    let mut val: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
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

    fn patch_obj(obj: &mut serde_json::Map<String, serde_json::Value>, keys: &[&str], args: &str) -> bool {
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
        return Ok(false);
    }
    let bak = json_path.with_extension("json.bak");
    if !bak.is_file() {
        let _ = fs::copy(json_path, &bak);
    }
    let formatted = serde_json::to_string_pretty(&val).map_err(|e| e.to_string())?;
    fs::write(json_path, formatted.as_bytes()).map_err(|e| e.to_string())?;
    Ok(true)
}

pub fn apply_r5_launch_options(cfg_path: String, launch_options: String) -> Result<String, String> {
    if !cfg!(windows) {
        return Err("一键自动写入 R5 启动项仅支持 Windows 桌面版。".into());
    }
    let cleaned = launch_options.trim();
    if cleaned.is_empty() {
        return Err("请先勾选至少一项 R5 启动参数。".into());
    }
    let path = validate_r5_cfg_path(&cfg_path)?;
    let cfg_dir = path
        .parent()
        .ok_or_else(|| "无法定位 R5 cfg 目录".to_string())?;
    let live_dir = cfg_dir.parent().unwrap_or(cfg_dir);

    let mut written_targets: Vec<String> = Vec::new();

    // 1. Write to R5Reloaded native startup_retail.cfg (platform/cfg/startup_retail.cfg preferred).
    let platform_cfg_dir = live_dir.join("platform").join("cfg");
    let startup_path = if platform_cfg_dir.join("startup_retail.cfg").is_file() {
        platform_cfg_dir.join("startup_retail.cfg")
    } else if cfg_dir.join("startup_retail.cfg").is_file() {
        cfg_dir.join("startup_retail.cfg")
    } else if platform_cfg_dir.is_dir() {
        platform_cfg_dir.join("startup_retail.cfg")
    } else {
        cfg_dir.join("startup_retail.cfg")
    };

    let existing_startup = if startup_path.is_file() {
        let bak = startup_path.with_file_name("startup_retail.cfg.bak");
        if !bak.is_file() {
            let _ = fs::copy(&startup_path, &bak);
        }
        fs::read_to_string(&startup_path).unwrap_or_default()
    } else {
        String::new()
    };

    let mut kept: Vec<String> = Vec::new();
    let mut in_block = false;
    for line in existing_startup.lines() {
        let t = line.trim();
        if t == LAUNCH_BEGIN {
            in_block = true;
            continue;
        }
        if t == LAUNCH_END {
            in_block = false;
            continue;
        }
        if !in_block {
            kept.push(line.to_string());
        }
    }
    while kept.last().map(|l| l.trim().is_empty()).unwrap_or(false) {
        kept.pop();
    }
    let mut next_startup = kept.join("\n");
    if !next_startup.is_empty() {
        next_startup.push_str("\n\n");
    }
    next_startup.push_str(LAUNCH_BEGIN);
    next_startup.push('\n');
    next_startup.push_str(cleaned);
    next_startup.push('\n');
    next_startup.push_str(LAUNCH_END);
    next_startup.push('\n');

    fs::write(&startup_path, next_startup.as_bytes()).map_err(|e| {
        format!(
            "写入 {} 失败（若在 Program Files 下请右键以管理员身份运行本软件）：{}",
            startup_path.display(),
            e
        )
    })?;
    written_targets.push(
        startup_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("startup_retail.cfg")
            .to_string(),
    );

    // 2. Also patch R5R Launcher JSON settings if detected on disk.
    let mut json_candidates: Vec<PathBuf> = Vec::new();
    if let Some(launcher_exe) = find_launcher_near(&path) {
        if let Some(ldir) = launcher_exe.parent() {
            for fname in ["settings.json", "config.json", "launcher.json"] {
                json_candidates.push(ldir.join(fname));
            }
        }
    }
    if let Some(app_data) = dirs::config_dir() {
        for sub in ["R5R Launcher", "r5r-launcher", "R5Reloaded", "r5reloaded"] {
            for fname in ["settings.json", "config.json", "launcher.json"] {
                json_candidates.push(app_data.join(sub).join(fname));
            }
        }
    }
    if let Some(local_data) = dirs::data_local_dir() {
        for sub in ["R5R Launcher", "r5r-launcher", "R5Reloaded"] {
            for fname in ["settings.json", "config.json", "launcher.json"] {
                json_candidates.push(local_data.join(sub).join(fname));
            }
        }
    }
    for cand in json_candidates {
        if cand.is_file() {
            if let Ok(true) = update_launcher_json_args(&cand, cleaned) {
                written_targets.push(format!(
                    "启动器 {}",
                    cand.file_name().and_then(|n| n.to_str()).unwrap_or("settings.json")
                ));
            }
        }
    }

    Ok(format!(
        "已自动写入 R5 启动项（{}，已自动备份原文件）！直接启动 R5 即可生效，无需手动粘贴。",
        written_targets.join(" + ")
    ))
}

pub fn restore_cfg_backup(cfg_path: String) -> Result<String, String> {
    if !cfg!(windows) {
        return Err("仅支持 Windows 桌面版。".into());
    }
    let path = validate_r5_cfg_path(&cfg_path)?;
    let bak = path.with_file_name("config_default_pc.cfg.bak");
    if !bak.is_file() {
        return Err("未找到对应的备份文件 config_default_pc.cfg.bak。".into());
    }
    fs::copy(&bak, &path).map_err(|e| {
        format!("还原失败（若在 Program Files 下请右键以管理员身份运行本软件）：{}", e)
    })?;
    Ok("已从 config_default_pc.cfg.bak 无损还原 R5 原配置！".into())
}

pub fn launch_r5_launcher(launcher_path: String) -> Result<String, String> {
    if !cfg!(windows) {
        return Err("一键启动 R5Reloaded 仅支持 Windows 桌面版。".into());
    }
    let p = PathBuf::from(launcher_path.trim());
    let file_name = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let lower = p.to_string_lossy().to_ascii_lowercase();
    if file_name != "launcher.exe" || !(lower.contains("r5reloaded") || lower.contains("r5r")) {
        return Err("安全限制：仅允许启动 R5Reloaded 的 launcher.exe。".into());
    }
    if !p.is_file() {
        return Err(format!("未找到 R5 启动器：{}", p.display()));
    }
    // Anti-cheat safety guard: never start R5 while official Apex (EA Javelin) is running.
    let game = crate::hardware::detect_apex_process();
    if game.running {
        return Err(format!(
            "检测到官服正在运行（{}），为避免与 EA Javelin 反作弊冲突，请先彻底退出官服后再启动 R5Reloaded！",
            game.exe_name.unwrap_or_else(|| "r5apex_dx12.exe".into())
        ));
    }
    let mut cmd = std::process::Command::new(&p);
    if let Some(parent) = p.parent() {
        cmd.current_dir(parent);
    }
    cmd.spawn()
        .map_err(|e| format!("启动 R5 启动器失败（若在 Program Files 下可尝试管理员运行）：{}", e))?;
    Ok("已启动 R5Reloaded 启动器！".into())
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
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
}

fn detect_r5_region(name: &str, desc: &str) -> String {
    let u = format!("{} {}", name, desc).to_ascii_uppercase();
    if u.contains("[CN") || u.contains("HONGKONG") || u.contains("HONG KONG") || u.contains("CHINA") || u.contains("PWLA") {
        "CN".into()
    } else if u.contains("[JP") || u.contains("[KR") || u.contains("[SG") || u.contains("[ASIA") || u.contains("[APAC") || u.contains("TOKYO") || u.contains("JAPAN") {
        "APAC".into()
    } else if u.contains("[NA") || u.contains("[US") || u.contains("WEST") || u.contains("EAST") || u.contains("KARMA") {
        "NA".into()
    } else if u.contains("[EU") || u.contains("FRANKFURT") || u.contains("LONDON") || u.contains("GERMANY") {
        "EU".into()
    } else {
        "OTHER".into()
    }
}

fn parse_r5_servers_html(html: &str) -> Vec<R5ServerEntry> {
    let row_re = match regex::Regex::new(r#"(?s)<tr\s+class="server-tbl-entry"[^>]*>(.*?)</tr>"#) {
        Ok(r) => r,
        Err(_) => return Vec::new(),
    };
    let cell_re = match regex::Regex::new(r"(?s)<td[^>]*>(.*?)</td>") {
        Ok(r) => r,
        Err(_) => return Vec::new(),
    };
    let tag_re = match regex::Regex::new(r"<[^>]+>") {
        Ok(r) => r,
        Err(_) => return Vec::new(),
    };

    let mut list = Vec::new();
    for cap in row_re.captures_iter(html) {
        let row_html = &cap[1];
        let cells: Vec<String> = cell_re
            .captures_iter(row_html)
            .map(|c| {
                let stripped = tag_re.replace_all(&c[1], "");
                unescape_html(stripped.trim())
            })
            .collect();
        if cells.len() < 4 {
            continue;
        }
        let name = cells[0].clone();
        let online = cells[1].clone();
        let (cur, max) = online
            .split_once('/')
            .map(|(a, b)| (a.trim().parse::<u32>().unwrap_or(0), b.trim().parse::<u32>().unwrap_or(0)))
            .unwrap_or((0, 0));
        let map = cells[2].clone();
        let playlist = cells[3].clone();
        let description = cells.get(4).cloned().unwrap_or_default();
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
    list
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
                fetched_at: chrono::Local::now().format("%H:%M:%S").to_string(),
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
            pings.push(R5EndpointPing {
                label: "R5 社区服主站 (Pylon)".into(),
                host: "r5r.org".into(),
                latency_ms: Some(list_ms),
                ok: status.is_success(),
                error: if status.is_success() {
                    None
                } else {
                    Some(format!("HTTP {}", status))
                },
            });
            if status.is_success() {
                if let Ok(html) = resp.text().await {
                    servers = parse_r5_servers_html(&html);
                }
            } else {
                error = Some(format!("r5r.org/servers 返回 HTTP {}", status));
            }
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
        fetched_at: chrono::Local::now().format("%H:%M:%S").to_string(),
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
