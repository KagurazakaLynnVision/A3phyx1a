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
        .timeout(Duration::from_secs(10))
        .user_agent(format!("ApexStudio/{}", current_version.trim()))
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

pub async fn download_and_install_update(
    app: tauri::AppHandle,
    url: String,
    expected_sha256: String,
    events: Channel<Value>,
) -> Result<String, String> {
    let trimmed = url.trim();
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "更新包链接格式无效".to_string())?;
    if parsed.scheme() != "https" {
        return Err("为安全起见，仅允许通过 https:// 下载安装包。".to_string());
    }
    let path_lower = parsed.path().to_ascii_lowercase();
    let is_exe = path_lower.ends_with(".exe");
    let is_msi = path_lower.ends_with(".msi");
    if !is_exe && !is_msi {
        return Err("该更新地址不是安装包直链（.exe / .msi），请点击「网页下载」。".to_string());
    }
    if !cfg!(windows) {
        return Err("仅 Windows 桌面版支持自动下载并启动安装器。".to_string());
    }

    let expected = expected_sha256.trim().to_ascii_lowercase();
    if !expected.is_empty() && (expected.len() != 64 || !expected.chars().all(|c| c.is_ascii_hexdigit())) {
        return Err("更新清单中的 SHA-256 格式异常，已取消自动安装。".to_string());
    }

    let _ = events.send(json!({ "phase": "connecting", "downloaded": 0, "total": 0, "percent": 0 }));

    let client = Client::builder()
        .timeout(Duration::from_secs(180))
        .user_agent(format!("XiaoShuiGuaiLab/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;

    let mut resp = client
        .get(trimmed)
        .send()
        .await
        .map_err(|e| format!("下载安装包失败（若网络访问 GitHub 受阻，可改用网页下载）：{}", e.without_url()))?;
    if !resp.status().is_success() {
        return Err(format!("下载服务器返回 HTTP {}", resp.status()));
    }

    let total = resp.content_length().unwrap_or(0);
    let update_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("获取缓存目录失败：{}", e))?
        .join("updates");
    std::fs::create_dir_all(&update_dir).map_err(|e| format!("创建临时更新目录失败：{}", e))?;
    let file_name = if is_msi {
        "XiaoShuiGuaiLab_update.msi"
    } else {
        "XiaoShuiGuaiLab_update.exe"
    };
    let dest_path = update_dir.join(file_name);
    let mut file = std::fs::File::create(&dest_path).map_err(|e| format!("创建安装包文件失败：{}", e))?;

    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_percent: i64 = -1;
    let mut head_bytes = Vec::with_capacity(4);

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("下载中断：{}", e.without_url()))?
    {
        if head_bytes.len() < 4 {
            let need = 4 - head_bytes.len();
            let take = need.min(chunk.len());
            head_bytes.extend_from_slice(&chunk[..take]);
        }
        hasher.update(&chunk);
        file.write_all(&chunk)
            .map_err(|e| format!("写入安装包失败：{}", e))?;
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
    file.flush().map_err(|e| format!("刷新安装包失败：{}", e))?;
    drop(file);

    let _ = events.send(json!({
        "phase": "verifying",
        "downloaded": downloaded,
        "total": total,
        "percent": 100,
    }));

    if downloaded < 1_000_000 {
        let _ = std::fs::remove_file(&dest_path);
        return Err("下载文件过小（小于 1 MB），可能被网络拦截或链接失效。".to_string());
    }

    let valid_magic = if is_exe {
        head_bytes.len() >= 2 && head_bytes[0] == b'M' && head_bytes[1] == b'Z'
    } else {
        head_bytes.len() >= 4 && head_bytes[..4] == [0xD0, 0xCF, 0x11, 0xE0]
    };
    if !valid_magic {
        let _ = std::fs::remove_file(&dest_path);
        return Err("下载内容不是有效的 Windows 安装程序，已自动删除。".to_string());
    }

    let actual_sha = bytes_to_hex(&hasher.finalize());
    if !expected.is_empty() && actual_sha != expected {
        let _ = std::fs::remove_file(&dest_path);
        return Err(format!(
            "SHA-256 校验未通过（预期 {}…，实际 {}…），已自动删除损坏文件。",
            &expected[..8],
            &actual_sha[..8]
        ));
    }

    let _ = events.send(json!({
        "phase": "installing",
        "downloaded": downloaded,
        "total": total,
        "percent": 100,
    }));

    #[cfg(target_os = "windows")]
    {
        if is_msi {
            Command::new("msiexec")
                .args(["/i", &dest_path.to_string_lossy()])
                .spawn()
                .map_err(|e| format!("启动 MSI 安装器失败：{}", e))?;
        } else {
            Command::new(&dest_path)
                .spawn()
                .map_err(|e| format!("启动安装器失败：{}", e))?;
        }
        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(550));
            handle.exit(0);
        });
        return Ok("校验通过，正在启动安装器并退出旧版本…".to_string());
    }

    #[cfg(not(target_os = "windows"))]
    {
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
