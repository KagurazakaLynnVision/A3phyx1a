use reqwest::Client;
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::process::Command;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::Manager;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub pub_date: String,
    pub notes: String,
    pub download_url: String,
    pub sha256: String,
    pub source_url: String,
    pub status: String,
    pub error: Option<String>,
}

fn parse_semver_parts(version: &str) -> Option<((u64, u64, u64), Option<String>)> {
    let cleaned = version
        .trim()
        .trim_start_matches(['v', 'V'])
        .split('+')
        .next()?
        .trim();
    if cleaned.is_empty() {
        return None;
    }
    let (core, pre) = match cleaned.split_once('-') {
        Some((c, p)) => (c, Some(p.to_string())),
        None => (cleaned, None),
    };
    let mut nums = core.split('.');
    let major = nums.next()?.parse::<u64>().ok()?;
    let minor = nums.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = nums.next().unwrap_or("0").parse::<u64>().ok()?;
    if nums.next().is_some() {
        return None;
    }
    Some(((major, minor, patch), pre))
}

fn compare_prerelease(a: &Option<String>, b: &Option<String>) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    match (a, b) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(pa), Some(pb)) => {
            let mut ia = pa.split('.');
            let mut ib = pb.split('.');
            loop {
                match (ia.next(), ib.next()) {
                    (None, None) => return Ordering::Equal,
                    (None, Some(_)) => return Ordering::Less,
                    (Some(_), None) => return Ordering::Greater,
                    (Some(sa), Some(sb)) if sa == sb => continue,
                    (Some(sa), Some(sb)) => match (sa.parse::<u64>(), sb.parse::<u64>()) {
                        (Ok(na), Ok(nb)) => return na.cmp(&nb),
                        (Ok(_), Err(_)) => return Ordering::Less,
                        (Err(_), Ok(_)) => return Ordering::Greater,
                        (Err(_), Err(_)) => return sa.cmp(sb),
                    },
                }
            }
        }
    }
}

fn is_newer_version(remote: &str, current: &str) -> bool {
    let (Some((rc, rp)), Some((cc, cp))) = (parse_semver_parts(remote), parse_semver_parts(current)) else {
        return false;
    };
    match rc.cmp(&cc) {
        std::cmp::Ordering::Equal => compare_prerelease(&rp, &cp) == std::cmp::Ordering::Greater,
        ord => ord == std::cmp::Ordering::Greater,
    }
}

fn build_client(current_version: &str) -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent(format!("XiaoShuiGuaiLab/{}", current_version.trim()))
        .build()
        .map_err(|e| e.to_string())
}

fn empty_info(
    current_version: &str,
    source_url: &str,
    status: &str,
    error: Option<String>,
) -> AppUpdateInfo {
    AppUpdateInfo {
        current_version: current_version.to_string(),
        latest_version: current_version.to_string(),
        has_update: false,
        pub_date: String::new(),
        notes: String::new(),
        download_url: String::new(),
        sha256: String::new(),
        source_url: source_url.to_string(),
        status: status.to_string(),
        error,
    }
}

pub async fn check_app_update(manifest_url: &str, current_version: &str) -> AppUpdateInfo {
    let trimmed_url = manifest_url.trim();
    if trimmed_url.is_empty() {
        return empty_info(current_version, trimmed_url, "unconfigured", Some("未配置更新端口地址".to_string()));
    }

    let client = match build_client(current_version) {
        Ok(c) => c,
        Err(e) => return empty_info(current_version, trimmed_url, "error", Some(e)),
    };

    let response = match client.get(trimmed_url).send().await {
        Ok(r) => r,
        Err(e) => {
            return empty_info(
                current_version,
                trimmed_url,
                "unreachable",
                Some(format!("无法连接更新源：{}", e)),
            );
        }
    };

    if !response.status().is_success() {
        let code = response.status();
        let status = if code.as_u16() == 404 {
            "not_found"
        } else {
            "http_error"
        };
        let msg = if code.as_u16() == 404 {
            "端口返回 404（若尚未发布 GitHub 仓库，属正常预留状态）".to_string()
        } else {
            format!("更新源返回 HTTP {}", code)
        };
        return empty_info(current_version, trimmed_url, status, Some(msg));
    }

    let payload: Value = match response.json().await {
        Ok(v) => v,
        Err(e) => {
            return empty_info(
                current_version,
                trimmed_url,
                "invalid_json",
                Some(format!("更新清单解析失败：{}", e)),
            );
        }
    };

    // Compatible with both presets/latest.json (Tauri-like) and GitHub Releases API
    let latest_version = payload
        .get("version")
        .or_else(|| payload.get("tag_name"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().trim_start_matches(['v', 'V']).to_string())
        .unwrap_or_default();

    if latest_version.is_empty() {
        return empty_info(
            current_version,
            trimmed_url,
            "invalid_manifest",
            Some("更新清单缺少 version / tag_name 字段".to_string()),
        );
    }

    let pub_date = payload
        .get("pub_date")
        .or_else(|| payload.get("published_at"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let notes = payload
        .get("notes")
        .or_else(|| payload.get("body"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let mut download_url = payload
        .get("platforms")
        .and_then(|p| p.get("windows-x86_64"))
        .and_then(|w| w.get("url"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    if download_url.is_empty() {
        if let Some(assets) = payload.get("assets").and_then(|v| v.as_array()) {
            for asset in assets {
                if let Some(url) = asset.get("browser_download_url").and_then(|v| v.as_str()) {
                    let lower = url.to_ascii_lowercase();
                    if lower.ends_with(".exe") || lower.ends_with(".msi") {
                        download_url = url.to_string();
                        break;
                    }
                }
            }
        }
    }

    if download_url.is_empty() {
        download_url = payload
            .get("download_url")
            .or_else(|| payload.get("html_url"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
    }

    let sha256 = payload
        .get("platforms")
        .and_then(|p| p.get("windows-x86_64"))
        .and_then(|w| w.get("sha256"))
        .or_else(|| payload.get("sha256"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();

    let has_update = is_newer_version(&latest_version, current_version);

    AppUpdateInfo {
        current_version: current_version.to_string(),
        latest_version,
        has_update,
        pub_date,
        notes,
        download_url,
        sha256,
        source_url: trimmed_url.to_string(),
        status: if has_update {
            "update_available".to_string()
        } else {
            "up_to_date".to_string()
        },
        error: None,
    }
}

pub async fn fetch_remote_json(url: &str) -> Result<Value, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("远程地址为空".to_string());
    }
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("仅支持 http:// 或 https:// 协议".to_string());
    }
    let client = build_client(env!("CARGO_PKG_VERSION"))?;
    let resp = client
        .get(trimmed)
        .send()
        .await
        .map_err(|e| format!("请求失败：{}", e))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    resp.json::<Value>()
        .await
        .map_err(|e| format!("JSON 解析失败：{}", e))
}

pub async fn check_bilibili_live_status(uids: Vec<u64>) -> Result<Value, String> {
    if uids.is_empty() {
        return Ok(serde_json::json!({ "data": {} }));
    }
    let client = build_client(env!("CARGO_PKG_VERSION"))?;
    let resp = client
        .post("https://api.live.bilibili.com/room/v1/Room/get_status_info_by_uids")
        .json(&serde_json::json!({ "uids": uids }))
        .send()
        .await
        .map_err(|e| format!("查询 B 站开播状态失败：{}", e))?;
    if !resp.status().is_success() {
        return Err(format!("B 站接口返回 HTTP {}", resp.status()));
    }
    resp.json::<Value>()
        .await
        .map_err(|e| format!("解析开播状态失败：{}", e))
}

fn bytes_to_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(out, "{:02x}", b);
    }
    out
}

fn is_supported_installer_url(url: &str) -> Option<(reqwest::Url, bool, bool)> {
    let trimmed = url.trim();
    let parsed = reqwest::Url::parse(trimmed).ok()?;
    if parsed.scheme() != "https" {
        return None;
    }
    let path_lower = parsed.path().to_ascii_lowercase();
    let is_exe = path_lower.ends_with(".exe");
    let is_msi = path_lower.ends_with(".msi");
    if !is_exe && !is_msi {
        return None;
    }
    Some((parsed, is_exe, is_msi))
}

fn dedupe_installer_candidates(primary: &str, fallbacks: &[String]) -> Vec<(String, bool, bool)> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for raw in std::iter::once(primary).chain(fallbacks.iter().map(|s| s.as_str())) {
        let trimmed = raw.trim();
        if let Some((parsed, is_exe, is_msi)) = is_supported_installer_url(trimmed) {
            let normalized = parsed.as_str().to_string();
            if seen.insert(normalized.clone()) {
                out.push((normalized, is_exe, is_msi));
            }
        }
    }
    out
}

fn ps_single_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((bytes.len() + 2) / 3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn encode_utf16le_base64(input: &str) -> String {
    let mut bytes = Vec::with_capacity(input.len() * 2);
    for unit in input.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    encode_base64(&bytes)
}

fn build_windows_update_script(
    pid: u32,
    installer_path: &str,
    install_dir: &str,
    target_exe: &str,
    is_msi: bool,
) -> String {
    let q_installer = ps_single_quote(installer_path);
    let q_dir = ps_single_quote(install_dir.trim_end_matches(['\\', '/']));
    let q_exe = ps_single_quote(target_exe);
    let install_step = if is_msi {
        concat!(
            "$args = @('/i', ('\"' + $installer + '\"'), '/qn', '/norestart')\n",
            "$p = Start-Process -FilePath 'msiexec.exe' -ArgumentList $args -Wait -PassThru\n",
            "if ($null -eq $p -or $p.ExitCode -ne 0) {\n",
            "  Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i', ('\"' + $installer + '\"'))\n",
            "  exit 1\n",
            "}\n",
        )
    } else {
        // NSIS requires /S (uppercase) and unquoted /D=<dir> as the final argument.
        concat!(
            "$nsisArgs = '/S'\n",
            "if ($dir.Length -gt 2) { $nsisArgs = '/S /D=' + $dir }\n",
            "$p = Start-Process -FilePath $installer -ArgumentList $nsisArgs -Wait -PassThru\n",
            "if ($null -eq $p -or $p.ExitCode -ne 0) {\n",
            "  Start-Process -FilePath $installer\n",
            "  exit 1\n",
            "}\n",
        )
    };
    format!(
        concat!(
            "$ErrorActionPreference = 'SilentlyContinue'\n",
            "$installer = {installer}\n",
            "$dir = {dir}\n",
            "$exe = {exe}\n",
            "Wait-Process -Id {pid} -Timeout 25 -ErrorAction SilentlyContinue\n",
            "Start-Sleep -Milliseconds 650\n",
            "if (-not (Test-Path -LiteralPath $installer)) {{ exit 2 }}\n",
            "{install_step}",
            "Start-Sleep -Milliseconds 450\n",
            "if (Test-Path -LiteralPath $exe) {{\n",
            "  Start-Process -FilePath $exe -WorkingDirectory $dir\n",
            "}} elseif ($dir.Length -gt 0) {{\n",
            "  $fallbackExe = Join-Path $dir 'XiaoShuiGuaiLab.exe'\n",
            "  if (Test-Path -LiteralPath $fallbackExe) {{\n",
            "    Start-Process -FilePath $fallbackExe -WorkingDirectory $dir\n",
            "  }}\n",
            "}}\n",
            "Start-Sleep -Seconds 2\n",
            "Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue\n",
        ),
        installer = q_installer,
        dir = q_dir,
        exe = q_exe,
        pid = pid,
        install_step = install_step,
    )
}

#[cfg(target_os = "windows")]
fn spawn_silent_installer_and_relaunch(dest_path: &std::path::Path, is_msi: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;

    let current_exe = std::env::current_exe()
        .map_err(|e| format!("无法获取当前程序路径：{}", e))?;
    let install_dir = current_exe
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    let script = build_windows_update_script(
        std::process::id(),
        &dest_path.to_string_lossy(),
        &install_dir,
        &current_exe.to_string_lossy(),
        is_msi,
    );
    let encoded = encode_utf16le_base64(&script);

    let ps_exe = std::env::var_os("SystemRoot")
        .map(|root| {
            std::path::PathBuf::from(root)
                .join("System32")
                .join("WindowsPowerShell")
                .join("v1.0")
                .join("powershell.exe")
        })
        .filter(|p| p.exists())
        .unwrap_or_else(|| std::path::PathBuf::from("powershell.exe"));

    Command::new(ps_exe)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-WindowStyle",
            "Hidden",
            "-EncodedCommand",
            &encoded,
        ])
        .creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP)
        .spawn()
        .map_err(|e| format!("启动静默更新程序失败：{}", e))?;

    Ok(())
}

pub async fn download_and_install_update(
    app: tauri::AppHandle,
    url: String,
    expected_sha256: String,
    fallback_urls: Vec<String>,
    events: Channel<Value>,
) -> Result<String, String> {
    if is_supported_installer_url(&url).is_none() && fallback_urls.iter().all(|u| is_supported_installer_url(u).is_none()) {
        return Err("该更新地址不是安装包直链（.exe / .msi），请改用「网页下载」。".to_string());
    }
    if !cfg!(windows) {
        return Err("仅 Windows 桌面版支持自动静默更新并重启。".to_string());
    }

    let expected = expected_sha256.trim().to_ascii_lowercase();
    if !expected.is_empty() && (expected.len() != 64 || !expected.chars().all(|c| c.is_ascii_hexdigit())) {
        return Err("更新清单中的 SHA-256 格式异常，已取消自动安装。".to_string());
    }

    let candidates = dedupe_installer_candidates(&url, &fallback_urls);
    if candidates.is_empty() {
        return Err("没有可用的 HTTPS 安装包直链。".to_string());
    }

    let client = Client::builder()
        .timeout(Duration::from_secs(180))
        .connect_timeout(Duration::from_secs(12))
        .user_agent(format!("XiaoShuiGuaiLab/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;

    let update_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("获取缓存目录失败：{}", e))?
        .join("updates");
    std::fs::create_dir_all(&update_dir).map_err(|e| format!("创建临时更新目录失败：{}", e))?;

    let mut last_err = String::new();
    let mut verified_dest: Option<(std::path::PathBuf, bool, u64, u64)> = None;

    for (idx, (candidate_url, is_exe, is_msi)) in candidates.iter().enumerate() {
        let attempt_msg = if idx == 0 {
            "正在连接更新源…".to_string()
        } else {
            format!("主下载源较慢或受阻，正在自动切换备用源 ({}/{})…", idx + 1, candidates.len())
        };
        let _ = events.send(json!({
            "phase": "connecting",
            "downloaded": 0,
            "total": 0,
            "percent": 0,
            "message": attempt_msg,
        }));

        let file_name = if *is_msi {
            "XiaoShuiGuaiLab_update.msi"
        } else {
            "XiaoShuiGuaiLab_update.exe"
        };
        let dest_path = update_dir.join(file_name);
        let part_path = update_dir.join(format!("{}.part", file_name));
        let _ = std::fs::remove_file(&part_path);

        let mut resp = match client.get(candidate_url).send().await {
            Ok(r) => r,
            Err(e) => {
                last_err = format!("连接失败：{}", e.without_url());
                continue;
            }
        };
        if !resp.status().is_success() {
            last_err = format!("服务器返回 HTTP {}", resp.status());
            continue;
        }

        let total = resp.content_length().unwrap_or(0);
        let mut file = match std::fs::File::create(&part_path) {
            Ok(f) => f,
            Err(e) => return Err(format!("创建安装包文件失败：{}", e)),
        };

        let mut hasher = Sha256::new();
        let mut downloaded: u64 = 0;
        let mut last_percent: i64 = -1;
        let mut head_bytes = Vec::with_capacity(4);
        let mut stream_err: Option<String> = None;

        loop {
            let chunk = match resp.chunk().await {
                Ok(Some(c)) => c,
                Ok(None) => break,
                Err(e) => {
                    stream_err = Some(format!("下载中断：{}", e.without_url()));
                    break;
                }
            };
            if head_bytes.len() < 4 {
                let need = 4 - head_bytes.len();
                let take = need.min(chunk.len());
                head_bytes.extend_from_slice(&chunk[..take]);
            }
            hasher.update(&chunk);
            if let Err(e) = file.write_all(&chunk) {
                let _ = std::fs::remove_file(&part_path);
                return Err(format!("写入安装包失败：{}", e));
            }
            downloaded += chunk.len() as u64;
            let percent = if total > 0 {
                ((downloaded * 100) / total).min(99) as i64
            } else {
                -1
            };
            if percent != last_percent || downloaded % (256 * 1024) < chunk.len() as u64 {
                last_percent = percent;
                let _ = events.send(json!({
                    "phase": "downloading",
                    "downloaded": downloaded,
                    "total": total,
                    "percent": percent.max(0),
                }));
            }
        }

        if let Some(err) = stream_err {
            drop(file);
            let _ = std::fs::remove_file(&part_path);
            last_err = err;
            continue;
        }
        if let Err(e) = file.flush() {
            drop(file);
            let _ = std::fs::remove_file(&part_path);
            last_err = format!("刷新安装包失败：{}", e);
            continue;
        }
        drop(file);

        let _ = events.send(json!({
            "phase": "verifying",
            "downloaded": downloaded,
            "total": total,
            "percent": 100,
            "message": "正在校验安装包完整性…",
        }));

        if downloaded < 1_000_000 {
            let _ = std::fs::remove_file(&part_path);
            last_err = "下载文件过小（小于 1 MB），可能被网络拦截或链接失效。".to_string();
            continue;
        }

        let valid_magic = if *is_exe {
            head_bytes.len() >= 2 && head_bytes[0] == b'M' && head_bytes[1] == b'Z'
        } else {
            head_bytes.len() >= 4 && head_bytes[..4] == [0xD0, 0xCF, 0x11, 0xE0]
        };
        if !valid_magic {
            let _ = std::fs::remove_file(&part_path);
            last_err = "下载内容不是有效的 Windows 安装程序，已自动删除。".to_string();
            continue;
        }

        let actual_sha = bytes_to_hex(&hasher.finalize());
        if !expected.is_empty() && actual_sha != expected {
            let _ = std::fs::remove_file(&part_path);
            last_err = format!(
                "SHA-256 校验未通过（预期 {}…，实际 {}…），已自动删除损坏文件。",
                &expected[..8],
                &actual_sha[..8]
            );
            continue;
        }

        let _ = std::fs::remove_file(&dest_path);
        std::fs::rename(&part_path, &dest_path)
            .map_err(|e| format!("保存安装包失败：{}", e))?;
        verified_dest = Some((dest_path, *is_msi, downloaded, total));
        break;
    }

    let Some((dest_path, is_msi, downloaded, total)) = verified_dest else {
        return Err(if last_err.is_empty() {
            "下载安装包失败，请检查网络或稍后重试。".to_string()
        } else {
            format!("所有下载源均失败（{}），若访问 GitHub 受阻可在设置中填写 Worker 代理或改用网页下载。", last_err)
        });
    };

    let _ = events.send(json!({
        "phase": "installing",
        "downloaded": downloaded,
        "total": total,
        "percent": 100,
        "message": "正在静默安装并自动重启，完成后立即可用…",
    }));

    #[cfg(target_os = "windows")]
    {
        spawn_silent_installer_and_relaunch(&dest_path, is_msi)?;
        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(550));
            handle.exit(0);
        });
        return Ok("校验通过，正在静默更新并自动重启…".to_string());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (dest_path, is_msi);
        Ok("校验通过（非 Windows 环境未启动安装器）。".to_string())
    }
}

pub fn open_external_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| "链接格式无效".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("为安全起见，仅允许打开 http:// 或 https:// 链接".to_string());
    }
    let safe_url = parsed.as_str();

    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", safe_url])
            .spawn()
            .map_err(|e| format!("无法打开浏览器：{}", e))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(safe_url)
            .spawn()
            .map_err(|e| format!("无法打开浏览器：{}", e))?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(safe_url)
            .spawn()
            .map_err(|e| format!("无法打开浏览器：{}", e))?;
        return Ok(());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_utf16le_base64_for_powershell() {
        // Known PowerShell -EncodedCommand test vector: "echo ok"
        assert_eq!(encode_utf16le_base64("echo ok"), "ZQBjAGgAbwAgAG8AawA=");
    }

    #[test]
    fn escapes_powershell_single_quotes() {
        assert_eq!(ps_single_quote("C:\\Users\\O'Brien\\App"), "'C:\\Users\\O''Brien\\App'");
    }

    #[test]
    fn builds_silent_nsis_script_with_unquoted_dir_and_relaunch() {
        let script = build_windows_update_script(
            4242,
            "C:\\Cache\\XiaoShuiGuaiLab_update.exe",
            "C:\\Users\\王小明 O'Brien\\AppData\\Local\\XiaoShuiGuaiLab\\",
            "C:\\Users\\王小明 O'Brien\\AppData\\Local\\XiaoShuiGuaiLab\\XiaoShuiGuaiLab.exe",
            false,
        );
        assert!(script.contains("Wait-Process -Id 4242"));
        assert!(script.contains("'/S /D=' + $dir"));
        assert!(script.contains("O''Brien"));
        assert!(script.contains("Start-Process -FilePath $exe -WorkingDirectory $dir"));
        assert!(script.contains("if ($null -eq $p -or $p.ExitCode -ne 0)"));
        assert!(script.contains("Remove-Item -LiteralPath $installer"));
    }

    #[test]
    fn builds_silent_msi_script_with_relaunch_and_fallback() {
        let script = build_windows_update_script(
            1337,
            "C:\\Cache\\update.msi",
            "C:\\Program Files\\XiaoShuiGuaiLab",
            "C:\\Program Files\\XiaoShuiGuaiLab\\XiaoShuiGuaiLab.exe",
            true,
        );
        assert!(script.contains("'/qn', '/norestart'"));
        assert!(script.contains("Start-Process -FilePath $exe -WorkingDirectory $dir"));
        assert!(script.contains("Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i'"));
    }

    #[test]
    fn dedupes_only_valid_https_installer_candidates() {
        let primary = "https://github.com/org/repo/releases/download/v1.0.0/app.exe";
        let fallbacks = vec![
            "https://mirror.example.com/releases/download/v1.0.0/app.exe".to_string(),
            "https://github.com/org/repo/releases/download/v1.0.0/app.exe".to_string(),
            "http://insecure.example.com/app.exe".to_string(),
            "https://github.com/org/repo/releases/latest".to_string(),
        ];
        let out = dedupe_installer_candidates(primary, &fallbacks);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].0, primary);
        assert!(out[0].1 && !out[0].2);
        assert_eq!(out[1].0, "https://mirror.example.com/releases/download/v1.0.0/app.exe");
    }

    #[test]
    fn compares_semver_correctly() {
        assert!(is_newer_version("0.1.16", "0.1.15"));
        assert!(is_newer_version("v0.2.0", "0.1.99"));
        assert!(!is_newer_version("0.1.15", "0.1.15"));
        assert!(!is_newer_version("0.1.14", "0.1.15"));
    }
}
