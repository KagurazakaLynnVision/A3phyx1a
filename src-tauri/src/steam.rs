use regex::Regex;
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use sysinfo::System;

use crate::videoconfig::{atomic_write, unique_backup_id};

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
    sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::All,
        true,
        sysinfo::ProcessRefreshKind::new(),
    );
    sys.processes()
        .values()
        .any(|p| p.name().to_string_lossy().to_lowercase().contains("steam.exe"))
}

fn extract_persona_name(vdf: &str) -> Option<String> {
    let re = Regex::new(r#"(?i)"PersonaName"\s+"([^"]*)""#).ok()?;
    re.captures(vdf).map(|c| c[1].to_string())
}

/// Skip a double-quoted VDF string starting at `bytes[start] == b'"'`.
/// Returns `(raw_inner_slice, end_index_after_closing_quote)`.
fn scan_vdf_string(s: &str, start: usize) -> Option<(&str, usize)> {
    let bytes = s.as_bytes();
    if bytes.get(start).copied()? != b'"' {
        return None;
    }
    let mut i = start + 1;
    while i < bytes.len() {
        match bytes[i] {
            b'\\' => i += 2,
            b'"' => return Some((&s[start + 1..i], i + 1)),
            _ => i += 1,
        }
    }
    None
}

fn skip_ws(s: &str, mut i: usize) -> usize {
    let bytes = s.as_bytes();
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    i
}

/// Find the byte range `(open_brace_idx, close_brace_idx)` of the `"1172470" { ... }` block.
fn find_apex_block(vdf: &str) -> Option<(usize, usize)> {
    let mut i = 0;
    let bytes = vdf.as_bytes();
    while i < bytes.len() {
        if bytes[i] == b'"' {
            let Some((key, after_key)) = scan_vdf_string(vdf, i) else {
                break;
            };
            i = after_key;
            if key == APEX_APP_ID {
                let ws_end = skip_ws(vdf, i);
                if bytes.get(ws_end).copied() == Some(b'{') {
                    let mut depth = 0usize;
                    let mut j = ws_end;
                    while j < bytes.len() {
                        match bytes[j] {
                            b'"' => {
                                let Some((_, next)) = scan_vdf_string(vdf, j) else {
                                    return None;
                                };
                                j = next;
                            }
                            b'{' => {
                                depth += 1;
                                j += 1;
                            }
                            b'}' => {
                                depth -= 1;
                                if depth == 0 {
                                    return Some((ws_end, j));
                                }
                                j += 1;
                            }
                            _ => j += 1,
                        }
                    }
                }
            }
        } else {
            i += 1;
        }
    }
    None
}

/// Locate the byte range of the direct `"LaunchOptions"` value string (including quotes)
/// inside the given Apex block range `(open_brace, close_brace)`.
fn find_direct_launch_options_span(vdf: &str, open: usize, close: usize) -> Option<(usize, usize, &str)> {
    let bytes = vdf.as_bytes();
    let mut i = open + 1;
    let mut depth = 0usize;
    while i < close {
        match bytes[i] {
            b'"' => {
                let Some((key, after_key)) = scan_vdf_string(vdf, i) else {
                    return None;
                };
                if depth == 0 && key.eq_ignore_ascii_case("LaunchOptions") {
                    let val_start = skip_ws(vdf, after_key);
                    if bytes.get(val_start).copied() == Some(b'"') {
                        let Some((val, val_end)) = scan_vdf_string(vdf, val_start) else {
                            return None;
                        };
                        return Some((val_start, val_end, val));
                    }
                }
                i = after_key;
            }
            b'{' => {
                depth += 1;
                i += 1;
            }
            b'}' => {
                if depth > 0 {
                    depth -= 1;
                }
                i += 1;
            }
            _ => i += 1,
        }
    }
    None
}

fn unescape_vdf(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            if let Some(next) = chars.next() {
                out.push(next);
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn extract_apex_launch_options(vdf: &str) -> String {
    let Some((open, close)) = find_apex_block(vdf) else {
        return String::new();
    };
    find_direct_launch_options_span(vdf, open, close)
        .map(|(_, _, val)| unescape_vdf(val))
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
            if sid.is_empty() || !sid.chars().all(|c| c.is_ascii_digit()) {
                continue;
            }
            let vdf_path = entry.path().join("config").join("localconfig.vdf");
            if !vdf_path.exists() {
                continue;
            }
            let content = match fs::read_to_string(&vdf_path) {
                Ok(c) => c,
                Err(_) => continue,
            };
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
    let clean_sid = steam_id3.trim();
    if clean_sid.is_empty() || !clean_sid.chars().all(|c| c.is_ascii_digit()) {
        return Err("Steam 账号 ID 不合法".to_string());
    }
    if launch_options.contains('\r') || launch_options.contains('\n') {
        return Err("启动项不能包含换行符".to_string());
    }

    let steam_dir = locate_steam_dir().ok_or("未找到 Steam 安装目录")?;
    let vdf_path = steam_dir
        .join("userdata")
        .join(clean_sid)
        .join("config")
        .join("localconfig.vdf");
    if !vdf_path.exists() {
        return Err(format!("未找到账号配置文件：{}", vdf_path.display()));
    }

    #[cfg(windows)]
    let was_running = is_steam_running();
    #[cfg(windows)]
    if restart_steam && was_running {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("taskkill")
            .creation_flags(0x0800_0000)
            .args(["/IM", "steam.exe"])
            .status();
        let mut exited = false;
        for _ in 0..16 {
            std::thread::sleep(std::time::Duration::from_millis(500));
            if !is_steam_running() {
                exited = true;
                break;
            }
        }
        if !exited {
            return Err("Steam 未能在 8 秒内退出，为防止文件被覆盖已取消写入，请手动关闭 Steam 后重试".to_string());
        }
    }

    let content = fs::read_to_string(&vdf_path)
        .map_err(|e| format!("读取 localconfig.vdf 失败：{}", e))?;
    let backup_path = vdf_path.with_extension("vdf.apexstudio.bak");
    if !backup_path.exists() {
        let mut f = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&backup_path)
            .map_err(|e| format!("创建首次 Steam 备份失败：{}", e))?;
        f.write_all(content.as_bytes()).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
    }
    if let Some(parent) = vdf_path.parent() {
        let dated_dir = parent.join("apexstudio_backups");
        fs::create_dir_all(&dated_dir).map_err(|e| format!("创建 Steam 备份目录失败：{}", e))?;
        let id = unique_backup_id("localconfig", chrono::Local::now());
        let mut f = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dated_dir.join(id))
            .map_err(|e| format!("创建日期备份失败：{}", e))?;
        f.write_all(content.as_bytes()).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
    }

    let escaped = launch_options.replace('\\', "\\\\").replace('"', "\\\"");
    let newline = if content.contains("\r\n") { "\r\n" } else { "\n" };

    let Some((open, close)) = find_apex_block(&content) else {
        return Err("未在 localconfig.vdf 中找到 Apex Legends (1172470) 节点，请先启动一次游戏。".to_string());
    };

    let updated = if let Some((val_start, val_end, _)) =
        find_direct_launch_options_span(&content, open, close)
    {
        format!(
            "{}\"{}\"{}",
            &content[..val_start],
            escaped,
            &content[val_end..]
        )
    } else {
        let insert_pos = open + 1;
        format!(
            "{}{}\t\t\t\t\t\t\"LaunchOptions\"\t\t\"{}\"{}",
            &content[..insert_pos],
            newline,
            escaped,
            &content[insert_pos..]
        )
    };

    atomic_write(&vdf_path, updated.as_bytes())?;

    #[cfg(windows)]
    if restart_steam {
        let steam_exe = steam_dir.join("steam.exe");
        if !steam_exe.exists() {
            return Err("已写入 localconfig.vdf，但未找到 steam.exe，请手动启动 Steam".to_string());
        }
        std::process::Command::new(steam_exe)
            .spawn()
            .map_err(|e| format!("已写入 localconfig.vdf，但重启 Steam 失败：{}", e))?;
        return Ok("已安全写入 localconfig.vdf 并重启 Steam".to_string());
    }

    let _ = restart_steam;
    Ok("已安全写入 localconfig.vdf（如 Steam 正在运行，建议重启 Steam 使其生效）".to_string())
}
