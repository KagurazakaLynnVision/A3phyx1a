use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

const NPI_RELEASE_ZIP_URL: &str =
    "https://github.com/Orbmu2k/nvidiaProfileInspector/releases/download/v3.0.2.1/nvidiaProfileInspector.zip";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NvidiaStatus {
    pub is_nvidia: bool,
    pub gpu_name: String,
    pub driver_version: Option<String>,
    pub inspector_available: bool,
    pub has_backup: bool,
    pub active_mode: String,
    pub tools_dir: String,
}

fn find_inspector_exe(app_dir: Option<&Path>, resource_dir: Option<&Path>) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(res) = resource_dir {
        candidates.push(res.join("resources").join("tools").join("nvidiaProfileInspector.exe"));
        candidates.push(res.join("tools").join("nvidiaProfileInspector.exe"));
        candidates.push(res.join("nvidiaProfileInspector.exe"));
    }
    if let Some(dir) = app_dir {
        candidates.push(dir.join("tools").join("nvidiaProfileInspector.exe"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("resources").join("tools").join("nvidiaProfileInspector.exe"));
            candidates.push(parent.join("tools").join("nvidiaProfileInspector.exe"));
            candidates.push(parent.join("nvidiaProfileInspector.exe"));
        }
    }
    candidates
        .into_iter()
        .find(|p| p.is_file() && fs::metadata(p).map(|m| m.len() > 20_000).unwrap_or(false))
}

pub fn get_status(app_dir: Option<&Path>, resource_dir: Option<&Path>) -> NvidiaStatus {
    let hw = crate::hardware::collect_hardware_info();
    let inspector_available = find_inspector_exe(app_dir, resource_dir).is_some();
    let has_backup = app_dir
        .and_then(|d| fs::metadata(d.join("nvidia_backup").join("ApexLegends.initial.nip")).ok())
        .map(|meta| meta.is_file() && meta.len() > 0)
        .unwrap_or(false);
    let active_mode = app_dir
        .and_then(|d| fs::read_to_string(d.join("nvidia_mode.txt")).ok())
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| "unknown".to_string());
    let tools_dir = app_dir
        .map(|d| d.join("tools").to_string_lossy().to_string())
        .unwrap_or_default();

    NvidiaStatus {
        is_nvidia: hw.is_nvidia,
        gpu_name: hw.gpu,
        driver_version: if hw.is_nvidia {
            let mut cmd = std::process::Command::new("nvidia-smi");
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000);
            }
            cmd.args(["--query-gpu=driver_version", "--format=csv,noheader"])
                .output()
                .ok()
                .filter(|out| out.status.success())
                .and_then(|out| String::from_utf8(out.stdout).ok())
                .and_then(|text| {
                    text.lines()
                        .map(str::trim)
                        .find(|line| {
                            line.contains('.')
                                && line.split('.').all(|part| part.parse::<u32>().is_ok())
                        })
                        .map(str::to_owned)
                })
        } else {
            None
        },
        inspector_available,
        has_backup,
        active_mode,
        tools_dir,
    }
}

pub fn apply_preset(
    app_dir: &Path,
    resource_dir: Option<&Path>,
    mode: &str,
    nip_xml: &str,
) -> Result<String, String> {
    if !matches!(mode, "default" | "noname" | "sharpen" | "sharpen_off") {
        return Err("未知的 NVIDIA 预设".to_string());
    }
    let dir = app_dir.join("nvidia_backup");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let nip_path = dir.join(format!("ApexLegends_{}.nip", mode));
    fs::write(&nip_path, nip_xml.as_bytes()).map_err(|e| e.to_string())?;

    let inspector = find_inspector_exe(Some(app_dir), resource_dir).ok_or_else(|| {
        "未找到 nvidiaProfileInspector.exe。请点击页面上的「一键下载组件」自动配置，或导出 .nip 文件手动导入。".to_string()
    })?;

    if !cfg!(windows) {
        return Err("仅 Windows 支持静默导入。".to_string());
    }

    let mut cmd = std::process::Command::new(&inspector);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let output = cmd
        .args(["-silentImport", &nip_path.to_string_lossy()])
        .output()
        .map_err(|e| format!("启动 nvidiaProfileInspector 失败：{}", e))?;
    if !output.status.success() {
        let code = output
            .status
            .code()
            .map(|c| c.to_string())
            .unwrap_or_else(|| "未知".to_string());
        return Err(format!(
            "nvidiaProfileInspector 导入失败（退出码 {}）。若权限不足请右键以管理员身份运行本软件，或点击「导出 .nip 文件」手动导入。",
            code
        ));
    }

    if matches!(mode, "default" | "noname") {
        let _ = fs::write(app_dir.join("nvidia_mode.txt"), mode);
    }
    Ok(match mode {
        "noname" => "已静默导入无名同款 Apex 专属 14 项 3D 配置！".to_string(),
        "sharpen" => "已静默写入 Apex 专属 N 卡驱动级 NIS 2.0 图像锐化！（重启 Apex 生效）".to_string(),
        "sharpen_off" => "已关闭 Apex 专属 N 卡驱动级图像锐化。".to_string(),
        _ => "已导入 Apex 专属 14 项 NVIDIA 默认预设！".to_string(),
    })
}

pub async fn download_inspector(app_dir: &Path) -> Result<String, String> {
    if !cfg!(windows) {
        return Err("仅 Windows 桌面版需要并支持自动下载 nvidiaProfileInspector.exe。".to_string());
    }
    let tools_dir = app_dir.join("tools");
    fs::create_dir_all(&tools_dir).map_err(|e| format!("创建 tools 目录失败：{}", e))?;
    let zip_path = tools_dir.join("nvidiaProfileInspector.tmp.zip");

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent("XiaoShuiGuaiLab/0.1.5")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(NPI_RELEASE_ZIP_URL)
        .send()
        .await
        .map_err(|e| format!("下载失败（若网络访问 GitHub 受阻，可导出 .nip 手动导入）：{}", e.without_url()))?;
    if !resp.status().is_success() {
        return Err(format!("GitHub Release 返回 HTTP {}", resp.status()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取下载内容失败：{}", e))?;
    if bytes.len() < 50_000 {
        return Err("下载文件异常（体积过小），请稍后重试。".to_string());
    }
    fs::write(&zip_path, &bytes).map_err(|e| format!("写入临时 zip 失败：{}", e))?;

    #[cfg(windows)]
    let extract_res = {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("powershell.exe")
            .creation_flags(0x0800_0000)
            .env("APEX_ZIP_PATH", &zip_path)
            .env("APEX_TOOLS_DIR", &tools_dir)
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "$ErrorActionPreference='Stop'; $tmp=Join-Path $env:APEX_TOOLS_DIR '_npi_extract'; if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force }; Expand-Archive -LiteralPath $env:APEX_ZIP_PATH -DestinationPath $tmp -Force; $exe=Get-ChildItem -LiteralPath $tmp -Recurse -Filter 'nvidiaProfileInspector.exe' | Select-Object -First 1; if (-not $exe) { throw '压缩包内未找到 nvidiaProfileInspector.exe' }; Copy-Item -LiteralPath $exe.FullName -Destination (Join-Path $env:APEX_TOOLS_DIR 'nvidiaProfileInspector.exe') -Force; Get-ChildItem -LiteralPath $tmp -Recurse -File | Where-Object { $_.Name -eq 'Reference.xml' -or $_.Name -like 'LICENSE*' } | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $env:APEX_TOOLS_DIR $_.Name) -Force }; Remove-Item -LiteralPath $tmp -Recurse -Force",
            ])
            .output()
    };
    #[cfg(not(windows))]
    let extract_res: Result<std::process::Output, std::io::Error> = Err(std::io::Error::new(
        std::io::ErrorKind::Unsupported,
        "unsupported platform",
    ));

    let _ = fs::remove_file(&zip_path);
    let output = extract_res.map_err(|e| format!("解压组件失败：{}", e))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("解压组件失败：{}", stderr.trim()));
    }

    let exe_path = tools_dir.join("nvidiaProfileInspector.exe");
    if !exe_path.is_file() {
        return Err("解压完成但未找到 nvidiaProfileInspector.exe。".to_string());
    }
    Ok("已下载并就绪官方开源 nvidiaProfileInspector（v3.0.2.1 · MIT）！".to_string())
}

pub fn open_tools_dir(app_dir: &Path) -> Result<String, String> {
    let tools_dir = app_dir.join("tools");
    fs::create_dir_all(&tools_dir).map_err(|e| format!("创建目录失败：{}", e))?;

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(&tools_dir)
            .spawn()
            .map_err(|e| format!("无法打开文件夹：{}", e))?;
        return Ok(tools_dir.to_string_lossy().to_string());
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&tools_dir)
            .spawn()
            .map_err(|e| format!("无法打开文件夹：{}", e))?;
        return Ok(tools_dir.to_string_lossy().to_string());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&tools_dir)
            .spawn()
            .map_err(|e| format!("无法打开文件夹：{}", e))?;
        return Ok(tools_dir.to_string_lossy().to_string());
    }
}
