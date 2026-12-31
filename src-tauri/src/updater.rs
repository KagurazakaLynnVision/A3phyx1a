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
    pub fallback_urls: Vec<String>,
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

fn build_client(current_version: &str, https_only: bool) -> Result<Client, String> {
    let mut builder = Client::builder()
        .https_only(https_only)
        .timeout(Duration::from_secs(12))
        .user_agent(format!("XiaoShuiGuaiLab/{}", current_version.trim()));
    // Manifest checks must never follow Location outside the selected candidates.
    if https_only {
        builder = builder.redirect(reqwest::redirect::Policy::none());
    }
    builder.build().map_err(|e| e.to_string())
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
        fallback_urls: Vec::new(),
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

    let client = match build_client(current_version, true) {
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

    parse_update_manifest(&payload, trimmed_url, current_version)
}

fn parse_update_manifest(payload: &Value, source_url: &str, current_version: &str) -> AppUpdateInfo {
    // Compatible with both presets/latest.json (Tauri-like) and GitHub Releases API
    let latest_version = payload
        .get("version")
        .or_else(|| payload.get("tag_name"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().trim_start_matches(['v', 'V']).to_string())
        .unwrap_or_default();

    if parse_semver_parts(&latest_version).is_none() {
        return empty_info(
            current_version,
            source_url,
            "invalid_manifest",
            Some("更新清单缺少有效的版本号".to_string()),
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

    let mut asset_sha = None;
    let mut download_url = payload
        .get("platforms")
        .and_then(|p| p.get("windows-x86_64"))
        .and_then(|w| w.get("url"))
        .and_then(|v| v.as_str())
        .filter(|u| is_supported_installer_url(u).is_some())
        .unwrap_or("")
        .to_string();

    if download_url.is_empty() {
        if let Some(assets) = payload.get("assets").and_then(|v| v.as_array()) {
            for asset in assets {
                if let Some(url) = asset.get("browser_download_url").and_then(|v| v.as_str()) {
                    if is_supported_installer_url(url).is_some() {
                        asset_sha = asset
                            .get("digest")
                            .and_then(Value::as_str)
                            .and_then(|s| s.strip_prefix("sha256:"));
                        download_url = url.to_string();
                        break;
                    }
                }
            }
        }
    }

    if download_url.is_empty() {
        download_url = [payload.get("download_url"), payload.get("html_url")]
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .find(|u| is_supported_installer_url(u).is_some() || is_official_release_page_url(u))
            .unwrap_or("")
            .to_string();
    }

    let sha256 = payload
        .get("platforms")
        .and_then(|p| p.get("windows-x86_64"))
        .and_then(|w| w.get("sha256"))
        .or_else(|| payload.get("sha256"))
        .and_then(|v| v.as_str())
        .or(asset_sha)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();

    let fallback_urls = payload
        .pointer("/platforms/windows-x86_64/fallback_urls")
        .or_else(|| payload.get("fallback_urls"))
        .or_else(|| payload.get("mirrors"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|s| is_supported_installer_url(s).is_some())
        .map(str::to_owned)
        .collect();

    let has_update = is_newer_version(&latest_version, current_version);

    AppUpdateInfo {
        current_version: current_version.to_string(),
        latest_version,
        has_update,
        pub_date,
        notes,
        download_url,
        sha256,
        fallback_urls,
        source_url: source_url.to_string(),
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
    let client = build_client(env!("CARGO_PKG_VERSION"), false)?;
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
    let client = build_client(env!("CARGO_PKG_VERSION"), false)?;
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

const OFFICIAL_GITHUB_HOST: &str = "github.com";
const OFFICIAL_RELEASES_DOWNLOAD_PREFIX: &str = "/kagurazakalynnvision/a3phyx1a/releases/download/";
const OFFICIAL_RELEASES_PAGE_PREFIX: &str = "/kagurazakalynnvision/a3phyx1a/releases";

fn is_safe_https_url(parsed: &reqwest::Url) -> bool {
    parsed.scheme() == "https"
        && parsed.username().is_empty()
        && parsed.password().is_none()
        && matches!(parsed.port(), None | Some(443))
}

fn is_official_github_host(parsed: &reqwest::Url) -> bool {
    parsed
        .host_str()
        .map(|h| h.eq_ignore_ascii_case(OFFICIAL_GITHUB_HOST))
        .unwrap_or(false)
}

fn is_supported_installer_url(url: &str) -> Option<(reqwest::Url, bool, bool)> {
    let trimmed = url.trim();
    let parsed = reqwest::Url::parse(trimmed).ok()?;
    if !is_safe_https_url(&parsed) || !is_official_github_host(&parsed) {
        return None;
    }
    let path_lower = parsed.path().to_ascii_lowercase();
    if path_lower.contains("%2e") || path_lower.contains("%2f") || path_lower.contains("%5c") {
        return None;
    }
    if !path_lower.starts_with(OFFICIAL_RELEASES_DOWNLOAD_PREFIX) {
        return None;
    }
    let rest = &path_lower[OFFICIAL_RELEASES_DOWNLOAD_PREFIX.len()..];
    let (tag, file) = rest.split_once('/')?;
    if tag.is_empty() || file.is_empty() || file.contains('/') {
        return None;
    }
    let is_exe = file.ends_with(".exe");
    let is_msi = file.ends_with(".msi");
    if !is_exe && !is_msi {
        return None;
    }
    Some((parsed, is_exe, is_msi))
}

fn is_official_release_page_url(url: &str) -> bool {
    let trimmed = url.trim();
    if trimmed.contains('\\') || trimmed.contains('?') || trimmed.contains('#') {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix(concat!("https", "://github.com/")) {
        r
    } else if let Some(r) = lower.strip_prefix(concat!("https", "://github.com:443/")) {
        r
    } else {
        return false;
    };
    if rest.contains("%2e") || rest.contains("%2f") || rest.contains("%5c") {
        return false;
    }
    let releases = OFFICIAL_RELEASES_PAGE_PREFIX.trim_start_matches('/');
    if rest == releases || rest == format!("{}/latest", releases) {
        return true;
    }
    let Some(tag) = rest.strip_prefix(&format!("{}/tag/", releases)) else {
        return false;
    };
    if tag.is_empty()
        || tag.contains('/')
        || tag.contains("..")
        || tag.ends_with('.')
        || tag.ends_with(".lock")
    {
        return false;
    }
    let mut chars = tag.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_alphanumeric() || matches!(first, '_' | '+' | '-')) {
        return false;
    }
    chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '+' | '-'))
}

fn is_allowed_download_redirect_url(parsed: &reqwest::Url) -> bool {
    if !is_safe_https_url(parsed) {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    if host.eq_ignore_ascii_case(OFFICIAL_GITHUB_HOST) {
        let path_lower = parsed.path().to_ascii_lowercase();
        return !path_lower.contains("%2e")
            && !path_lower.contains("%2f")
            && !path_lower.contains("%5c")
            && path_lower.starts_with(OFFICIAL_RELEASES_DOWNLOAD_PREFIX);
    }
    host.eq_ignore_ascii_case("objects.githubusercontent.com")
        || host.eq_ignore_ascii_case("release-assets.githubusercontent.com")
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
    expected: &str,
) -> String {
    // Keep paths out of PowerShell syntax, including smart quotes in user names.
    let literal = |path: &str| format!(
        "[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('{}'))",
        encode_utf16le_base64(path)
    );
    let install_step = if is_msi {
        r#"$msi = Join-Path $env:SystemRoot 'System32\msiexec.exe'
$package = '/i "' + $installer + '"'
$p = Start-Process -FilePath $msi -ArgumentList ($package + ' /qn /norestart') -Wait -PassThru
if ($null -eq $p -or $p.ExitCode -notin @(0, 3010, 1641)) {
  Start-Process -FilePath $msi -ArgumentList $package
  exit 1
}
if ($p.ExitCode -eq 1641) { exit 0 }
"#
    } else {
        // NSIS requires /D last and unquoted, even with spaces.
        r#"$nsisArgs = '/S /D=' + $dir
$p = Start-Process -FilePath $installer -ArgumentList $nsisArgs -Wait -PassThru
if ($null -eq $p -or $p.ExitCode -ne 0) {
  Start-Process -FilePath $installer
  exit 1
}
"#
    };
    format!(
        concat!(
            "$ErrorActionPreference = 'Stop'\n",
            "$installer = {installer}\n",
            "$dir = {dir}\n",
            "$exe = {exe}\n",
            "Wait-Process -Id {pid} -Timeout 25 -ErrorAction SilentlyContinue\n",
            "if (Get-Process -Id {pid} -ErrorAction SilentlyContinue) {{ exit 3 }}\n",
            "Start-Sleep -Milliseconds 650\n",
            "if (-not (Test-Path -LiteralPath $installer)) {{ exit 2 }}\n",
            "if ((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash -ne '{expected}') {{ exit 4 }}\n",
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
        installer = literal(installer_path),
        dir = literal(install_dir.trim_end_matches(['\\', '/'])),
        exe = literal(target_exe),
        pid = pid,
        install_step = install_step,
        expected = expected,
    )
}

#[cfg(target_os = "windows")]
fn spawn_silent_installer_and_relaunch(
    dest_path: &std::path::Path,
    is_msi: bool,
    expected: &str,
) -> Result<(), String> {
    ensure_auto_install_allowed()?;
    if !valid_sha256(expected) {
        return Err("安装包 SHA-256 格式异常，已中止安装。".to_string());
    }
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let current_exe = std::env::current_exe()
        .map_err(|e| format!("无法获取当前程序路径：{}", e))?;
    let install_dir = current_exe.parent()
        .filter(|p| p.parent().is_some())
        .and_then(|p| p.to_str())
        .ok_or("无法确定安全的安装目录，请使用网页下载。")?;
    let script = build_windows_update_script(
        std::process::id(),
        dest_path.to_str().ok_or("安装包路径无效")?,
        install_dir,
        current_exe.to_str().ok_or("程序路径无效")?,
        is_msi,
        expected,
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
        .ok_or("未找到系统 PowerShell，请使用网页下载。")?;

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
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("启动静默更新程序失败：{}", e))?;

    Ok(())
}

fn valid_sha256(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

struct PartialDownload(std::path::PathBuf);
impl Drop for PartialDownload {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

static INSTALLING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

struct InstallGuard;
impl Drop for InstallGuard {
    fn drop(&mut self) {
        INSTALLING.store(false, std::sync::atomic::Ordering::Release);
    }
}

// Fail closed: cryptographic signature verification is not yet implemented.
// HTTPS transport + self-reported SHA-256 is NOT signature verification.
const AUTO_INSTALL_SIGNATURE_VERIFIED: bool = false;
const AUTO_INSTALL_DISABLED_ERR: &str = "当前候选版本尚未启用加密签名验证（仅 HTTPS 与自报 SHA-256 不等同于可信签名），已关闭应用内静默安装；请前往官方 GitHub Releases 页面手动下载安装。";

fn ensure_auto_install_allowed() -> Result<(), String> {
    if !AUTO_INSTALL_SIGNATURE_VERIFIED {
        return Err(AUTO_INSTALL_DISABLED_ERR.to_string());
    }
    Ok(())
}

fn validate_official_installer_inputs(
    url: &str,
    expected_sha256: &str,
    fallback_urls: &[String],
) -> Result<(String, Vec<(String, bool, bool)>), String> {
    let expected = expected_sha256.trim().to_ascii_lowercase();
    if !valid_sha256(&expected) {
        return Err("更新清单中的 SHA-256 缺失或格式异常，请改用网页下载。".to_string());
    }

    let candidates = dedupe_installer_candidates(url, fallback_urls);
    if candidates.is_empty() {
        return Err("仅允许从官方 GitHub Releases（HTTPS）下载安装包，已拒绝非官方或无效链接。".to_string());
    }

    Ok((expected, candidates))
}

fn validate_install_request(
    url: &str,
    expected_sha256: &str,
    fallback_urls: &[String],
) -> Result<(String, Vec<(String, bool, bool)>), String> {
    ensure_auto_install_allowed()?;
    validate_official_installer_inputs(url, expected_sha256, fallback_urls)
}

pub async fn download_and_install_update(
    app: tauri::AppHandle,
    url: String,
    expected_sha256: String,
    fallback_urls: Vec<String>,
    events: Channel<Value>,
) -> Result<String, String> {
    ensure_auto_install_allowed()?;

    if !cfg!(windows) {
        return Err("仅 Windows 桌面版支持自动静默更新并重启。".to_string());
    }

    let (expected, candidates) = validate_install_request(&url, &expected_sha256, &fallback_urls)?;

    if INSTALLING.swap(true, std::sync::atomic::Ordering::Acquire) {
        return Err("已有更新正在进行。".to_string());
    }
    let _guard = InstallGuard;
    let client = Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 {
                attempt.error("下载重定向次数过多")
            } else if is_allowed_download_redirect_url(attempt.url()) {
                attempt.follow()
            } else {
                attempt.error("已拒绝跳转到非官方下载域名")
            }
        }))
        .read_timeout(Duration::from_secs(20))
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

        let ext = if *is_msi { "msi" } else { "exe" };
        let file_name = format!(
            "XiaoShuiGuaiLab_update_{}_{}.{}",
            std::process::id(), chrono::Utc::now().timestamp_micros(), ext
        );
        let dest_path = update_dir.join(&file_name);
        let part_path = update_dir.join(format!("{}.part", file_name));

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
        // Declared first so the file closes before cleanup, including on cancellation.
        let partial;
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&part_path)
            .map_err(|e| format!("创建安装包文件失败：{}", e))?;
        partial = PartialDownload(part_path);

        let mut hasher = Sha256::new();
        let mut downloaded: u64 = 0;
        let mut last_percent: i64 = -2;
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
            last_err = err;
            continue;
        }
        if let Err(e) = file.flush() {
            drop(file);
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

        if total != 0 && downloaded != total {
            last_err = "安装包大小与服务器声明不一致。".to_string();
            continue;
        }
        if downloaded < 1_000_000 {
            last_err = "下载文件过小（小于 1 MB），可能被网络拦截或链接失效。".to_string();
            continue;
        }

        let valid_magic = if *is_exe {
            head_bytes.len() >= 2 && head_bytes[0] == b'M' && head_bytes[1] == b'Z'
        } else {
            head_bytes.len() >= 4 && head_bytes[..4] == [0xD0, 0xCF, 0x11, 0xE0]
        };
        if !valid_magic {
            last_err = "下载内容不是有效的 Windows 安装程序，已自动删除。".to_string();
            continue;
        }

        let actual_sha = bytes_to_hex(&hasher.finalize());
        if actual_sha != expected {
            last_err = format!(
                "SHA-256 校验未通过（预期 {:.8}…，实际 {:.8}…），已自动删除损坏文件。",
                expected, actual_sha
            );
            continue;
        }

        std::fs::rename(&partial.0, &dest_path)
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
        if let Err(err) = spawn_silent_installer_and_relaunch(&dest_path, is_msi, &expected) {
            let _ = std::fs::remove_file(&dest_path);
            return Err(err);
        }
        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(550));
            handle.exit(0);
            drop(_guard);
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
    fn rejects_missing_or_invalid_digest() {
        assert!(!valid_sha256(""));
        assert!(!valid_sha256(&"a".repeat(63)));
        assert!(!valid_sha256(&"汉".repeat(22)));
        assert!(valid_sha256(&"aB01".repeat(16)));
    }

    #[test]
    fn builds_silent_nsis_script_with_unquoted_dir_and_relaunch() {
        let script = build_windows_update_script(
            4242,
            "C:\\Cache\\XiaoShuiGuaiLab_update.exe",
            "C:\\Users\\王小明 O'Brien\\AppData\\Local\\XiaoShuiGuaiLab\\",
            "C:\\Users\\王小明 O'Brien\\AppData\\Local\\XiaoShuiGuaiLab\\XiaoShuiGuaiLab.exe",
            false,
            &"a".repeat(64),
        );
        assert!(script.contains("Get-FileHash -LiteralPath $installer"));
        assert!(script.contains("Wait-Process -Id 4242"));
        assert!(script.contains("'/S /D=' + $dir"));
        assert!(script.contains(&encode_utf16le_base64(
            r"C:\Users\王小明 O'Brien\AppData\Local\XiaoShuiGuaiLab"
        )));
        assert!(script.contains("Get-Process -Id 4242"));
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
            &"a".repeat(64),
        );
        assert!(script.contains(r#"$package = '/i "' + $installer + '"'"#));
        assert!(script.contains("/qn /norestart"));
        assert!(script.contains("-notin @(0, 3010, 1641)"));
        assert!(script.contains("Start-Process -FilePath $exe -WorkingDirectory $dir"));
        assert!(script.contains("Start-Process -FilePath $msi -ArgumentList $package"));
    }

    #[test]
    fn dedupes_only_valid_https_installer_candidates() {
        let primary = concat!(
            "https",
            "://github.com/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/XiaoShuiGuaiLab_0.1.26_x64-setup.exe"
        );
        let official_msi = concat!(
            "https",
            "://github.com/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/XiaoShuiGuaiLab_0.1.26_x64.msi"
        );
        let fallbacks = vec![
            concat!("https", "://mirror.example.org/releases/download/v0.1.26/app.exe").to_string(),
            concat!("https", "://github.com/other-org/A3phyx1a/releases/download/v0.1.26/app.exe").to_string(),
            primary.to_string(),
            official_msi.to_string(),
            concat!("http", "://github.com/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/app.exe").to_string(),
            concat!("https", "://github.com/KagurazakaLynnVision/A3phyx1a/releases/latest").to_string(),
        ];
        let out = dedupe_installer_candidates(primary, &fallbacks);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].0, primary);
        assert!(out[0].1 && !out[0].2);
        assert_eq!(out[1].0, official_msi);
        assert!(!out[1].1 && out[1].2);
    }

    #[test]
    fn compares_semver_correctly() {
        assert!(is_newer_version("0.1.16", "0.1.15"));
        assert!(is_newer_version("v0.2.0", "0.1.99"));
        assert!(is_newer_version("27.1.0", "0.1.25"));
        assert!(!is_newer_version("0.1.26", "27.1.0"));
        assert!(is_newer_version("27.1.1", "27.1.0"));
        assert!(!is_newer_version("0.1.15", "0.1.15"));
        assert!(!is_newer_version("0.1.14", "0.1.15"));
    }

    #[test]
    fn auto_install_gate_fails_closed_without_signature_verification() {
        assert!(!AUTO_INSTALL_SIGNATURE_VERIFIED);
        let err = ensure_auto_install_allowed().expect_err("auto install must fail closed");
        assert!(err.contains("签名"));

        // Even with a valid official GitHub Releases URL and valid 64-hex SHA-256,
        // the preflight install guard must fail closed.
        let official = concat!(
            "https",
            "://github.com/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/XiaoShuiGuaiLab_0.1.26_x64-setup.exe"
        );
        let valid_hash = "a".repeat(64);
        let req_err = validate_install_request(official, &valid_hash, &[])
            .expect_err("install request must fail closed while signature verification is disabled");
        assert!(req_err.contains("签名"));
    }

    #[test]
    fn rejects_non_https_and_unknown_protocols_in_candidate_dedupe() {
        let bad = vec![
            concat!("http", "://", "example.org/app.exe").to_string(),
            "file:///C:/Temp/app.exe".to_string(),
            concat!("ftp", "://", "example.org/app.msi").to_string(),
            "javascript:alert(1)".to_string(),
        ];
        let primary = concat!("http", "://", "example.org/setup.exe");
        assert!(dedupe_installer_candidates(primary, &bad).is_empty());
    }

    #[test]
    fn rejects_non_official_hosts_repos_mirrors_userinfo_ports_and_traversal() {
        let valid_hash = "b".repeat(64);
        let non_official_urls = [
            concat!("https", "://mirror.example.org/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/app.exe"),
            concat!("https", "://github.com.example.org/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/app.exe"),
            concat!("https", "://github.com/untrusted-org/A3phyx1a/releases/download/v0.1.26/app.exe"),
            concat!("https", "://github.com/KagurazakaLynnVision/other-repo/releases/download/v0.1.26/app.exe"),
            concat!("https", "://objects.githubusercontent.com/untrusted/payload.exe"),
            concat!("https", "://user@github.com/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/app.exe"),
            concat!("https", "://github.com:8443/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/app.exe"),
            concat!("https", "://github.com/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/../../other/evil.exe"),
            concat!("https", "://github.com/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/%2e%2e%2fapp.exe"),
            concat!("https", "://github.com/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/sub/app.exe"),
            concat!("https", "://github.com/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/readme.zip"),
        ];

        for url in non_official_urls {
            assert!(
                is_supported_installer_url(url).is_none(),
                "non-official or malformed URL must be rejected: {}",
                url
            );
            let err = validate_official_installer_inputs(url, &valid_hash, &[])
                .expect_err("non-official installer input must be rejected");
            assert!(err.contains("官方"), "unexpected error for {}: {}", url, err);
        }
    }

    #[test]
    fn rejects_non_official_download_redirect_targets() {
        let allowed = [
            concat!("https", "://github.com/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/setup.exe"),
            concat!("https", "://objects.githubusercontent.com/github-production-release-asset-2e65be/12345"),
            concat!("https", "://release-assets.githubusercontent.com/github-production-release-asset-2e65be/12345"),
        ];
        for u in allowed {
            let parsed = reqwest::Url::parse(u).expect("valid url");
            assert!(is_allowed_download_redirect_url(&parsed), "should allow {}", u);
        }

        let denied = [
            concat!("https", "://mirror.example.org/setup.exe"),
            concat!("https", "://github.com/other-org/repo/releases/download/v1.0.0/setup.exe"),
            concat!("http", "://objects.githubusercontent.com/asset"),
            concat!("https", "://user@objects.githubusercontent.com/asset"),
            concat!("https", "://objects.githubusercontent.com:8443/asset"),
        ];
        for u in denied {
            let parsed = reqwest::Url::parse(u).expect("valid url");
            assert!(!is_allowed_download_redirect_url(&parsed), "should deny {}", u);
        }
    }

    #[test]
    fn parse_update_manifest_strips_non_official_download_and_mirror_urls() {
        let official_exe = concat!(
            "https",
            "://github.com/KagurazakaLynnVision/A3phyx1a/releases/download/v0.1.26/XiaoShuiGuaiLab_0.1.26_x64-setup.exe"
        );
        let official_page = concat!(
            "https",
            "://github.com/KagurazakaLynnVision/A3phyx1a/releases/tag/v0.1.26"
        );

        let tampered = json!({
            "version": "0.1.26",
            "pub_date": "2026-12-31T00:00:00Z",
            "notes": "Test release",
            "platforms": {
                "windows-x86_64": {
                    "url": concat!("https", "://mirror.example.org/fake.exe"),
                    "sha256": "a".repeat(64),
                    "fallback_urls": [
                        concat!("https", "://mirror.example.org/fallback.exe"),
                        concat!("https", "://github.com/other-org/A3phyx1a/releases/download/v0.1.26/fake.exe"),
                        official_exe
                    ]
                }
            },
            "html_url": official_page
        });

        let info = parse_update_manifest(
            &tampered,
            concat!("https", "://api.github.com/repos/KagurazakaLynnVision/A3phyx1a/releases/latest"),
            "0.1.25",
        );
        assert!(info.has_update);
        assert_eq!(info.download_url, official_page);
        assert_eq!(info.fallback_urls, vec![official_exe.to_string()]);

        let fully_malicious = json!({
            "version": "0.1.26",
            "download_url": concat!("https", "://mirror.example.org/fake.exe"),
            "html_url": concat!("https", "://mirror.example.org/releases"),
            "mirrors": [concat!("https", "://mirror.example.org/fallback.exe")]
        });
        let info2 = parse_update_manifest(
            &fully_malicious,
            concat!("https", "://example.org/latest.json"),
            "0.1.25",
        );
        assert!(info2.download_url.is_empty());
        assert!(info2.fallback_urls.is_empty());
    }
}
