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
    pub has_backup: bool,
    pub file_size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct R5ScanResult {
    pub installs: Vec<R5InstallInfo>,
    pub official_sensitivity: Option<String>,
    pub official_bind_count: usize,
    pub supported: bool,
}

fn official_settings_path() -> Option<PathBuf> {
    let home = dirs::home_dir()?;
    let p = home
        .join("Saved Games")
        .join("Respawn")
        .join("Apex")
        .join("local")
        .join("settings.cfg");
    if p.is_file() { Some(p) } else { None }
}

fn parse_official_settings() -> (Option<String>, Vec<String>) {
    let Some(path) = official_settings_path() else {
        return (None, Vec::new());
    };
    let Ok(content) = fs::read_to_string(&path) else {
        return (None, Vec::new());
    };
    let mut sens = None;
    let mut binds = Vec::new();
    for line in content.lines() {
        let trimmed = line.trim();
        if sens.is_none() && trimmed.starts_with("mouse_sensitivity ") {
            if let Some(val) = trimmed.split('"').nth(1) {
                let v = val.trim();
                if !v.is_empty() {
                    sens = Some(v.to_string());
                }
            }
        } else if trimmed.starts_with("bind_US_standard ")
            || trimmed.starts_with("bind_held_US_standard ")
        {
            binds.push(trimmed.to_string());
        }
    }
    (sens, binds)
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

pub fn scan_r5() -> R5ScanResult {
    let (sens, binds) = parse_official_settings();
    let installs = collect_r5_cfg_paths()
        .into_iter()
        .map(|p| {
            let bak = p.with_file_name("config_default_pc.cfg.bak");
            let file_size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            let label = p
                .parent()
                .and_then(|c| c.parent())
                .map(|live| live.to_string_lossy().to_string())
                .unwrap_or_else(|| p.to_string_lossy().to_string());
            R5InstallInfo {
                cfg_path: p.to_string_lossy().to_string(),
                label,
                has_backup: bak.is_file(),
                file_size,
            }
        })
        .collect();

    R5ScanResult {
        installs,
        official_sensitivity: sens,
        official_bind_count: binds.len(),
        supported: cfg!(windows),
    }
}

pub fn apply_low_shadow_cfg(
    cfg_path: String,
    sensitivity: String,
    copy_official_binds: bool,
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

    let (official_sens, official_binds) = parse_official_settings();
    let trimmed_sens = sensitivity.trim();
    let sens_val = if !trimmed_sens.is_empty()
        && trimmed_sens
            .chars()
            .all(|c| c.is_ascii_digit() || c == '.')
    {
        trimmed_sens.to_string()
    } else if let Some(os) = official_sens {
        os
    } else {
        return Err("请先填写你的鼠标灵敏度（官服 settings.cfg 中未检测到）。".into());
    };

    let mut out = String::new();
    out.push_str("// Generated by XiaoShuiGuaiLab (R5Reloaded low-shadow config)\n");
    out.push_str("unbindall_ignoreGamepad\n");
    out.push_str(&format!("mouse_sensitivity \"{}\"\n\n", sens_val));

    if copy_official_binds && !official_binds.is_empty() {
        out.push_str("// Official Apex keybinds (read-only copy from settings.cfg)\n");
        for b in &official_binds {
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

    Ok(format!(
        "已备份并写入 R5 社区服配置（灵敏度 {}{}）！进游戏后请到「设置 → 鼠标/键盘」点「重置键鼠设置」生效。",
        sens_val,
        if copy_official_binds && !official_binds.is_empty() {
            format!("，已同步 {} 条官服键位", official_binds.len())
        } else {
            String::new()
        }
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
