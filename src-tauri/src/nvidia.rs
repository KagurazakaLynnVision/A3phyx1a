use crate::feature_flags;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

const NPI_RELEASE_PAGE_URL: &str =
    "https://github.com/Orbmu2k/nvidiaProfileInspector/releases/tag/v3.0.2.1";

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

// Set only at compile time by the release ZIP gate. Never trust a runtime env var or sidecar.
const NPI_EXE_SHA256: Option<&str> = option_env!("NPI_EXE_SHA256");
const INSPECTOR: &str = "nvidiaProfileInspector.exe";

struct VerifiedInspector {
    path: PathBuf,
    // Keep Windows write/delete sharing disabled through process creation.
    _handles: Vec<fs::File>,
}

fn open_resource(path: &Path, directory: bool) -> Option<fs::File> {
    let meta = fs::symlink_metadata(path).ok()?;
    if (directory && !meta.is_dir()) || (!directory && !meta.is_file()) {
        return None;
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_SHARE_READ: u32 = 1;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
        const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
        options
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS);
    }
    let file = options.open(path).ok()?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if file.metadata().ok()?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return None;
        }
    }
    Some(file)
}

fn find_inspector_exe(resource_dir: Option<&Path>) -> Option<VerifiedInspector> {
    verify_inspector(resource_dir, NPI_EXE_SHA256)
}

fn verify_inspector(
    resource_dir: Option<&Path>,
    expected: Option<&str>,
) -> Option<VerifiedInspector> {
    let pin = expected.filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))?;
    let root = resource_dir.filter(|dir| dir.is_absolute())?;
    let resources = root.join("resources");
    let tools = resources.join("tools");
    let path = tools.join(INSPECTOR);
    let mut handles = vec![
        open_resource(root, true)?,
        open_resource(&resources, true)?,
        open_resource(&tools, true)?,
    ];
    let mut exe = open_resource(&path, false)?;
    let mut hash = Sha256::new();
    if std::io::copy(&mut exe, &mut hash).ok()? == 0
        || !format!("{:x}", hash.finalize()).eq_ignore_ascii_case(pin)
    {
        return None;
    }
    handles.push(exe);
    Some(VerifiedInspector {
        path,
        _handles: handles,
    })
}

pub fn get_status(app_dir: Option<&Path>, resource_dir: Option<&Path>) -> NvidiaStatus {
    let hw = crate::hardware::collect_hardware_info();
    let inspector_available = cfg!(windows) && find_inspector_exe(resource_dir).is_some();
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

fn encode_nip_xml(xml: &str) -> Vec<u8> {
    std::iter::once(0xfeffu16)
        .chain(xml.encode_utf16())
        .flat_map(u16::to_le_bytes)
        .collect()
}

// Canonical Dword settings in the same order as the manual export in nvidiaPresets.ts.
// Each row contains name, setting ID, default value and NoName value.
const APEX_3D: [(&str, u32, u32, u32); 14] = [
    ("三重缓冲", 0x208469F1, 0, 0),
    ("低延迟模式", 0x0005F543, 0, 1),
    ("各向异性过滤", 0x101E61A9, 0, 0),
    ("后台应用最大帧速率", 0x10835007, 0, 0),
    ("垂直同步", 0x00A879CF, 0x60925292, 0x08416747),
    ("平滑处理 - FXAA", 0x1074C972, 0, 0),
    ("平滑处理 - 灰度纠正", 0x107AFC5B, 1, 0),
    ("最大帧速率", 0x10835002, 0, 0),
    ("电源管理模式", 0x1057EB71, 0, 1),
    ("纹理过滤 - 三线性优化", 0x0084CD70, 0, 1),
    ("纹理过滤 - 各向异性采样优化", 0x00E73211, 0, 1),
    ("纹理过滤 - 负 LOD 偏移", 0x0019BB68, 1, 0),
    ("纹理过滤 - 质量", 0x00CE2691, 0, 20),
    ("线程优化", 0x20C1221E, 0, 1),
];

fn preset_xml(mode: &str, level: u8) -> String {
    let mut xml = String::from(
        r#"<?xml version="1.0" encoding="utf-16"?>
<ArrayOfProfile>
  <Profile>
    <ProfileName>Apex Legends</ProfileName>
    <Executeables>
      <string>r5apex.exe</string>
      <string>r5apex_dx12.exe</string>
    </Executeables>
    <Settings>
"#,
    );
    let mut row = |name: &str, id: u32, value: u32| {
        xml.push_str(&format!(
            "      <ProfileSetting>
        <SettingNameInfo>{name}</SettingNameInfo>
        <SettingID>{id}</SettingID>
        <SettingValue>{value}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>\n"
        ));
    };
    if matches!(mode, "default" | "noname") {
        for (name, id, default, noname) in APEX_3D {
            row(name, id, if mode == "default" { default } else { noname });
        }
    } else {
        let enabled = u32::from(level > 0);
        row("NIS Allow", 0x00598949, 15 * enabled);
        row("NIS V2 Enable Nvapp Or Nvcp Required", 0x00ABAC31, enabled);
        row("NIS V2 Mode Nvapp Or Nvcp Required", 0x00ABAC21, enabled);
        row(
            "NIS V2 Value Nvapp Or Nvcp Required",
            0x00ABAB21,
            level.into(),
        );
    }
    xml.push_str("    </Settings>\n  </Profile>\n</ArrayOfProfile>");
    xml
}

fn validate_preset(
    mode: &str,
    supplied: &str,
    flags: &feature_flags::FeatureFlags,
) -> Result<String, String> {
    let level = match mode {
        "default" | "noname" | "sharpen_off" => 0,
        // The last value is only a candidate. Exact equality below checks every byte,
        // including its decimal spelling, all enable bits, profile and executables.
        "sharpen" => supplied
            .rsplit_once("<SettingValue>")
            .and_then(|(_, tail)| tail.split_once("</SettingValue>"))
            .and_then(|(value, _)| value.parse::<u8>().ok())
            .filter(|n| (1..=100).contains(n))
            .ok_or("锐化需为 1 到 100 的整数，关闭时请使用 sharpen_off")?,
        _ => return Err("未知的 NVIDIA 预设".into()),
    };
    let canonical = preset_xml(mode, level);
    if supplied != canonical {
        return Err("NVIDIA 预设内容与模式不匹配".into());
    }
    if level > 0 {
        feature_flags::require_enabled_with(
            flags,
            feature_flags::GatedFeature::DisplayColorFilter,
        )?;
    }
    Ok(canonical)
}

pub fn apply_preset(
    app_dir: &Path,
    resource_dir: Option<&Path>,
    mode: &str,
    nip_xml: &str,
) -> Result<String, String> {
    let canonical = validate_preset(mode, nip_xml, feature_flags::flags())?;
    let inspector = find_inspector_exe(resource_dir).ok_or_else(|| {
        format!("随包组件缺失或 SHA-256 未通过验证，静默导入已禁用。请前往官方发布页 {} 手动核验，导出 .nip 手动导入。", NPI_RELEASE_PAGE_URL)
    })?;
    if !cfg!(windows) {
        return Err("仅 Windows 支持静默导入。".to_string());
    }

    let dir = app_dir.join("nvidia_backup");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let nip_path = dir.join(format!("ApexLegends_{}.nip", mode));
    fs::write(&nip_path, encode_nip_xml(&canonical)).map_err(|e| e.to_string())?;

    let mut cmd = std::process::Command::new(&inspector.path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let output = cmd
        .arg("-silentImport")
        .arg(&nip_path)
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
        "sharpen" => {
            "已静默写入 Apex 专属 N 卡驱动级 NIS 2.0 图像锐化！（重启 Apex 生效）".to_string()
        }
        "sharpen_off" => "已关闭 Apex 专属 N 卡驱动级图像锐化。".to_string(),
        _ => "已导入 Apex 专属 14 项 NVIDIA 默认预设！".to_string(),
    })
}

// The legacy IPC remains for compatibility, but no runtime downloader exists.
// Reintroduce only with a reviewed authenticated artifact and actual signature validation.
pub async fn download_inspector(_app_dir: &Path) -> Result<String, String> {
    Err(format!("自动下载已禁用：运行时缺少经独立核验的固定 SHA-256 和签名验证。请前往官方发布页 {} 手动核验，或导出 .nip 手动导入。", NPI_RELEASE_PAGE_URL))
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

#[cfg(test)]
mod download_tests {
    use super::*;

    #[test]
    fn nip_file_bytes_match_utf16_declaration() {
        let xml = "<?xml version=\"1.0\" encoding=\"utf-16\"?><Name>无名🎮</Name>";
        let bytes = encode_nip_xml(xml);
        assert_eq!(&bytes[..2], &[0xff, 0xfe]);
        let code_units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|b| u16::from_le_bytes([b[0], b[1]]))
            .collect();
        assert_eq!(String::from_utf16(&code_units).unwrap(), xml);
    }

    #[tokio::test]
    async fn legacy_download_fails_closed_without_touching_disk() {
        let root = std::env::temp_dir().join(format!(
            "apex-npi-no-download-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        assert!(!root.exists());
        let err = download_inspector(&root)
            .await
            .expect_err("no unauthenticated runtime download");
        assert!(err.contains("SHA-256"));
        assert!(err.contains("签名"));
        assert!(err.contains(NPI_RELEASE_PAGE_URL));
        assert!(!root.exists(), "legacy IPC must not write any files");
    }
}

#[cfg(test)]
mod trust_tests {
    use super::*;

    fn fixture(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("npi-{name}-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        root
    }

    #[test]
    fn user_tools_fake_must_not_be_trusted() {
        let root = fixture("user");
        let fake = [42u8; 20_001];
        let pin = format!("{:x}", Sha256::digest(fake));
        fs::create_dir(root.join("tools")).unwrap();
        fs::write(root.join("tools").join(INSPECTOR), fake).unwrap();
        fs::write(root.join(INSPECTOR), fake).unwrap();
        assert!(find_inspector_exe(Some(&root)).is_none());
        assert!(verify_inspector(None, Some(&pin)).is_none());
        assert!(verify_inspector(Some(&root), Some(&pin)).is_none());
        #[cfg(unix)]
        {
            fs::create_dir(root.join("resources")).unwrap();
            std::os::unix::fs::symlink(root.join("tools"), root.join("resources/tools")).unwrap();
            assert!(verify_inspector(Some(&root), Some(&pin)).is_none());
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn missing_pin_rejects_fake_bundle() {
        let root = fixture("res");
        let tools = root.join("resources/tools");
        let path = tools.join(INSPECTOR);
        let fake = [42u8; 20_001];
        let pin = format!("{:x}", Sha256::digest(fake));
        fs::create_dir_all(&tools).unwrap();
        fs::write(&path, fake).unwrap();
        let malformed = "x".repeat(64);
        for bad in [
            None,
            Some(""),
            Some("unknown"),
            Some("abcd"),
            Some(&malformed),
        ] {
            assert!(verify_inspector(Some(&root), bad).is_none());
        }
        assert_eq!(
            find_inspector_exe(Some(&root)).is_some(),
            NPI_EXE_SHA256.is_some_and(|value| value.eq_ignore_ascii_case(&pin))
        );
        assert_eq!(
            verify_inspector(Some(&root), Some(&pin)).unwrap().path,
            path
        );
        fs::write(&path, [43u8; 20_001]).unwrap();
        assert!(verify_inspector(Some(&root), Some(&pin)).is_none());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reject_mismatched_mode_before_write() {
        let root = fixture("xml");
        let app = root.join("app");
        let xml = preset_xml("sharpen", 42);
        for mode in ["sharpen_off", "default", "noname", "unknown", "sharpen"] {
            let err = apply_preset(&app, None, mode, &xml).unwrap_err();
            assert!(
                !err.contains("SHA-256"),
                "must reject before looking for NPI"
            );
            assert!(!app.exists());
        }
        for mode in ["sharpen_off", "default", "noname", "sharpen"] {
            let err = apply_preset(&app, None, mode, "<Profile/>").unwrap_err();
            assert!(!err.contains("SHA-256"));
        }
        let err = apply_preset(&app, None, "default", &preset_xml("default", 0)).unwrap_err();
        assert!(err.contains("SHA-256") && err.contains(NPI_RELEASE_PAGE_URL));
        assert!(!app.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_canonical_apex_xml_and_gated_levels_are_accepted() {
        let off = feature_flags::flags();
        let on = feature_flags::FeatureFlags {
            display_color_filter: true,
            ..*off
        };
        let mut digest = Sha256::new();
        for mode in ["default", "noname"] {
            let xml = preset_xml(mode, 0);
            digest.update(validate_preset(mode, &xml, off).unwrap());
            let other = if mode == "default" {
                "noname"
            } else {
                "default"
            };
            assert!(validate_preset(other, &xml, &on).is_err());
            for bad in [
                xml.replace("r5apex.exe", "other.exe"),
                xml.replace("Apex Legends", "Global"),
                xml.replace("Dword", "Binary"),
                format!("{xml}<Profile/>"),
            ] {
                assert!(validate_preset(mode, &bad, &on).is_err());
            }
        }
        for n in 0..=100 {
            let mode = if n == 0 { "sharpen_off" } else { "sharpen" };
            let xml = preset_xml(mode, n);
            digest.update(validate_preset(mode, &xml, &on).unwrap());
            assert_eq!(validate_preset(mode, &xml, off).is_ok(), n == 0);
            for wrong in [
                "default",
                "noname",
                if n > 0 { "sharpen_off" } else { "sharpen" },
            ] {
                assert!(validate_preset(wrong, &xml, &on).is_err());
            }
        }
        // Same concatenated UTF-8 XML snapshot as scripts/test_nip_utf16_export.mjs.
        assert_eq!(
            format!("{:x}", digest.finalize()),
            "fbc6b93fda6130287c86d03bc53661b5b0fb2970856392e13b96bd4667f95e9d"
        );
        let xml = preset_xml("sharpen", 42);
        for value in ["-1", "0", "101", "256", "42.0", "+42", "042", "42 ", "NaN"] {
            let bad = xml.replace(">42<", &format!(">{value}<"));
            assert!(validate_preset("sharpen", &bad, &on).is_err());
        }
        assert!(validate_preset("sharpen", &xml.replace(">15<", ">0<"), &on).is_err());
    }
}
