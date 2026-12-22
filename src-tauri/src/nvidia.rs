use serde::Serialize;
use std::fs;
use std::path::Path;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NvidiaStatus {
    pub is_nvidia: bool,
    pub gpu_name: String,
    pub driver_version: Option<String>,
    pub inspector_available: bool,
    pub has_backup: bool,
    pub active_mode: String,
}

fn find_inspector_exe(app_dir: Option<&Path>) -> Option<std::path::PathBuf> {
    let mut candidates = Vec::new();
    if let Some(dir) = app_dir {
        candidates.push(dir.join("tools").join("nvidiaProfileInspector.exe"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("tools").join("nvidiaProfileInspector.exe"));
            candidates.push(parent.join("nvidiaProfileInspector.exe"));
        }
    }
    candidates.into_iter().find(|p| p.exists())
}

pub fn get_status(app_dir: Option<&Path>) -> NvidiaStatus {
    let hw = crate::hardware::collect_hardware_info();
    let inspector_available = find_inspector_exe(app_dir).is_some();
    let has_backup = app_dir
        .and_then(|d| fs::metadata(d.join("nvidia_backup").join("ApexLegends.initial.nip")).ok())
        .map(|meta| meta.is_file() && meta.len() > 0)
        .unwrap_or(false);
    let active_mode = app_dir
        .and_then(|d| fs::read_to_string(d.join("nvidia_mode.txt")).ok())
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| "unknown".to_string());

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
            cmd
                .args(["--query-gpu=driver_version", "--format=csv,noheader"])
                .output()
                .ok()
                .filter(|out| out.status.success())
                .and_then(|out| String::from_utf8(out.stdout).ok())
                .and_then(|text| {
                    text.lines().map(str::trim).find(|line| {
                        line.contains('.') && line.split('.').all(|part| part.parse::<u32>().is_ok())
                    }).map(str::to_owned)
                })
        } else {
            None
        },
        inspector_available,
        has_backup,
        active_mode,
    }
}

pub fn apply_preset(app_dir: &Path, mode: &str, nip_xml: &str) -> Result<String, String> {
    if !matches!(mode, "default" | "noname") {
        return Err("未知的 NVIDIA 预设".to_string());
    }
    // This operation only imports a preset. It never exports the original profile.
    let dir = app_dir.join("nvidia_backup");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let nip_path = dir.join(format!("ApexLegends_{}.nip", mode));
    fs::write(&nip_path, nip_xml.as_bytes()).map_err(|e| e.to_string())?;

    let inspector = find_inspector_exe(Some(app_dir)).ok_or(
        "未找到 nvidiaProfileInspector.exe。请将开源版 nvidiaProfileInspector.exe 放入程序目录 tools/ 下，或点击「导出 .nip 文件」手动导入。",
    )?;

    if !cfg!(windows) {
        return Err("仅 Windows 支持静默导入。".to_string());
    }
    {
        let status = std::process::Command::new(inspector)
            .args(["-silentImport", &nip_path.to_string_lossy()])
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("nvidiaProfileInspector 导入失败，请尝试以管理员身份运行。".to_string());
        }
    }

    let _ = fs::write(app_dir.join("nvidia_mode.txt"), mode);
    Ok(if mode == "noname" {
        "已静默导入无名同款 Apex 专属 14 项 3D 配置！".to_string()
    } else {
        "已导入 Apex 专属 14 项 NVIDIA 默认预设！".to_string()
    })
}
