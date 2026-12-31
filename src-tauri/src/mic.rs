// Zero-injection Windows microphone controller:
// 1. Official CoreAudio COM volume/mute boost (eConsole + eCommunications) with restore on exit.
// 2. Equalizer APO config.txt fenced-block hot-reload (strictly scoped via `Device:` so headphones are never boosted).
// 3. Optional real virtual-cable (VB-Cable) default recording endpoint switch via IPolicyConfig, restoring on stop/exit.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub const APO_BEGIN: &str = "# >>> XiaoShuiGuaiLab Bolin";
pub const APO_END: &str = "# <<< XiaoShuiGuaiLab Bolin";
const APO_SEPARATOR: &str = "# XiaoShuiGuaiLab added preceding CRLF";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApoBolinParams {
    pub device_id: String,
    pub device_name: String,
    pub gain_db: f32,
    pub bass_db: f32,
    pub scream_db: f32,
    pub russian_mode: bool,
    pub voice_profile: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MicStatus {
    pub supported: bool,
    pub boosted: bool,
    pub volume_percent: Option<u32>,
    pub muted: Option<bool>,
    pub original_percent: Option<u32>,
    pub default_mic_name: Option<String>,
    pub default_mic_id: Option<String>,
    pub virtual_mic_found: bool,
    pub cable_error: Option<String>,
    pub virtual_mic_name: Option<String>,
    pub virtual_mic_switched: bool,
    pub apo_installed: bool,
    pub apo_config_path: Option<String>,
    pub apo_active: bool,
    pub last_error: Option<String>,
}

#[derive(Clone, Default)]
// The second lock serializes mutations with exit. Once closing, no queued write may run.
pub struct MicBoostState(Arc<Mutex<Inner>>, Arc<Mutex<bool>>);

#[derive(Default)]
struct Inner {
    boosted: bool,
    original_volume: Option<f32>,
    original_device_volumes: Vec<crate::system_restore::SavedMicVolumeRecord>,
    virtual_mic_switched: bool,
    original_defaults: Option<crate::system_restore::SavedDefaultRecordingDevice>,
    apo_active: bool,
    apo_config_path: Option<PathBuf>,
    cached_default_mic_name: Option<String>,
    cached_default_mic_id: Option<String>,
    cached_virtual_mic_name: Option<String>,
    cable_error: Option<String>,
    cached_volume_percent: Option<u32>,
    cached_muted: Option<bool>,
    last_error: Option<String>,
    restore_store: Option<crate::system_restore::SystemRestoreStore>,
}

/// Match real loopback virtual capture devices and reject remote-desktop/streaming pseudo-mics like ToDesk.
pub(crate) fn is_real_virtual_capture_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    const REJECT: &[&str] = &[
        "todesk",
        "sunshine",
        "parsec",
        "remote audio",
        "steam streaming",
        "nvidia",
        "amd streaming",
        "oculus",
        "virtual desktop",
    ];
    if REJECT.iter().any(|bad| lower.contains(bad)) {
        return false;
    }
    lower.contains("cable output")
        || lower.contains("vb-audio")
        || (lower.contains("voicemeeter") && lower.contains("output"))
        || lower.contains("virtual audio cable")
}

pub(crate) fn build_apo_bolin_block(params: &ApoBolinParams) -> Result<String, String> {
    let dev = params.device_name.trim();
    if dev.is_empty() || dev.contains('\r') || dev.contains('\n') {
        return Err("未识别到目标麦克风名称，已拒绝写入全局 Equalizer APO 增益（防误炸耳机）。".into());
    }
    // A friendly name can match several endpoints or contain APO pattern syntax.
    let guid = params.device_id.rsplit('.').next().unwrap_or_default();
    if !regex::Regex::new(r"^\{[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\}$")
        .unwrap().is_match(guid)
    {
        return Err("无法确认目标录音设备 GUID，已拒绝写入 APO。".into());
    }
    if !params.gain_db.is_finite() || !params.bass_db.is_finite() || !params.scream_db.is_finite() {
        return Err("Equalizer APO 参数包含非法数值".into());
    }
    let gain = params.gain_db.clamp(0.0, 48.0);
    let bass = params.bass_db.clamp(0.0, 24.0);
    let scream = params.scream_db.clamp(0.0, 18.0);

    let mut lines = vec![
        APO_BEGIN.to_string(),
        format!("Device: {}", guid),
        format!("Preamp: {:.1} dB", gain),
        format!("Filter: ON LSC Fc 120 Hz Gain {:.1} dB Q 0.707", bass),
        format!("Filter: ON PK Fc 2800 Hz Gain {:.1} dB Q 1.4", scream),
    ];

    if params.russian_mode {
        lines.push("Filter: ON HP Fc 300 Hz".into());
        lines.push("Filter: ON LP Fc 3100 Hz".into());
        lines.push("Filter: ON PK Fc 1600 Hz Gain 11.0 dB Q 2.2".into());
    } else if params.voice_profile == "berlin" {
        lines.push("Filter: ON HP Fc 130 Hz".into());
        lines.push("Filter: ON LP Fc 3800 Hz".into());
        lines.push("Filter: ON PK Fc 550 Hz Gain 8.0 dB Q 1.1".into());
    } else if params.voice_profile == "blind" {
        lines.push("Filter: ON HP Fc 25 Hz".into());
        lines.push("Filter: ON LP Fc 4200 Hz".into());
        lines.push("Filter: ON PK Fc 500 Hz Gain 7.0 dB Q 1.0".into());
    }

    lines.push(APO_END.to_string());
    Ok(lines.join("\r\n"))
}

// Only remove our own complete fence and its single separator. Preserve user bytes.
pub(crate) fn strip_apo_bolin_block(existing: &str) -> Result<String, String> {
    let mut kept = String::new();
    let mut start = None;
    let mut offset = 0;
    for line in existing.split_inclusive('\n') {
        let end = offset + line.len();
        match line.trim_end_matches(['\r', '\n']) {
            APO_BEGIN if start.is_none() => start = Some(offset),
            APO_END if start.is_some() => {
                let begin = start.take().unwrap();
                // V1 appended CRLF + a Device-scoped block + CRLF. New blocks
                // explicitly identify the separator inside the fence.
                let mut lines = existing[begin..end].lines().skip(1);
                let first = lines.next().unwrap_or_default();
                let legacy = first.starts_with("Device: {") && first.ends_with('}')
                    && lines.next().is_some_and(|s| s.starts_with("Preamp: "))
                    && lines.next().is_some_and(|s| s.starts_with("Filter: ON LSC Fc 120 Hz "))
                    && lines.next().is_some_and(|s| s.starts_with("Filter: ON PK Fc 2800 Hz "));
                let extra = kept.ends_with("\n\r\n") || kept == "\r\n";
                if (first == APO_SEPARATOR || legacy) && kept.ends_with("\r\n")
                    && line.ends_with("\r\n") && (extra || end == existing.len())
                {
                    kept.truncate(kept.len() - 2);
                }
            }
            _ if line.contains(APO_BEGIN) || line.contains(APO_END) => {
                return Err("APO 配置标记不完整或嵌套，请备份并核对标记，已取消写入。".into());
            }
            _ if start.is_none() => kept.push_str(line),
            _ => {}
        }
        offset = end;
    }
    if start.is_some() {
        return Err("APO 配置缺少结束标记，已取消写入。".into());
    }
    Ok(kept)
}

pub(crate) fn upsert_apo_bolin_block(existing: &str, block: &str) -> Result<String, String> {
    let base = strip_apo_bolin_block(existing)?;
    let body = block.strip_prefix(APO_BEGIN).ok_or("APO 配置缺少开始标记")?;
    Ok(format!("{base}\r\n{APO_BEGIN}\r\n{APO_SEPARATOR}{body}\r\n"))
}

// Only a machine installation can supply a target. A saved path is an assertion
// about that installation, never an input to a filesystem operation.
#[cfg(windows)]
fn apo_install_root() -> Result<PathBuf, String> {
    use winreg::{enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY}, RegKey};
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let read = |key: &str, name: &str| -> std::io::Result<String> {
        hklm.open_subkey_with_flags(key, KEY_READ | KEY_WOW64_64KEY)?.get_value(name)
    };
    match read(r"SOFTWARE\EqualizerAPO", "InstallPath") {
        Ok(path) => Ok(PathBuf::from(path)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            read(r"SOFTWARE\Microsoft\Windows\CurrentVersion", "ProgramFilesDir")
                .map(|dir| PathBuf::from(dir).join("EqualizerAPO"))
                .map_err(|e| format!("无法确认系统程序目录：{e}"))
        }
        Err(e) => Err(format!("无法核实 Equalizer APO 安装目录：{e}")),
    }
}

#[cfg(not(windows))]
fn apo_install_root() -> Result<PathBuf, String> {
    Err("无法在非 Windows 系统核实 Equalizer APO 安装目录".into())
}

#[cfg(windows)]
fn check_apo_links(file: &std::fs::File) -> Result<(), String> {
    use std::os::windows::io::{AsRawHandle, RawHandle};
    #[repr(C)]
    #[derive(Default)]
    struct FileStandardInfo {
        allocation_size: i64,
        end_of_file: i64,
        number_of_links: u32,
        delete_pending: u8,
        directory: u8,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandleEx(
            file: RawHandle, class: i32, data: *mut FileStandardInfo, size: u32,
        ) -> i32;
    }
    let mut info = FileStandardInfo::default();
    // SAFETY: the borrowed file remains open and class 1 writes FILE_STANDARD_INFO.
    let ok = unsafe {
        GetFileInformationByHandleEx(
            file.as_raw_handle(), 1, &mut info, std::mem::size_of::<FileStandardInfo>() as u32,
        )
    };
    if ok == 0 || info.number_of_links != 1 || info.delete_pending != 0 {
        return Err("无法确认 APO 配置为唯一、未挂起删除的文件，已取消访问".into());
    }
    Ok(())
}

pub(crate) struct ApoTarget {
    path: PathBuf,
    // Keep every directory open without FILE_SHARE_DELETE during the transaction.
    #[cfg(windows)]
    _directories: Vec<std::fs::File>,
}

impl ApoTarget {
    pub(crate) fn detect(recorded: Option<&str>) -> Result<Self, String> {
        Self::from_install(&apo_install_root()?, recorded)
    }

    #[cfg(test)]
    pub(crate) fn mock_install(root: &Path, recorded: &str) -> Result<Self, String> {
        Self::from_install(root, Some(recorded))
    }

    fn from_install(root: &Path, recorded: Option<&str>) -> Result<Self, String> {
        use std::path::Component;
        if !root.is_absolute() || root.components().any(|c| c == Component::ParentDir) {
            return Err("Equalizer APO 安装目录不是可信绝对路径".into());
        }
        #[cfg(windows)]
        if !matches!(root.components().next(), Some(Component::Prefix(p))
            if matches!(p.kind(), std::path::Prefix::Disk(_))) {
            return Err("拒绝网络或设备路径作为 APO 安装目录".into());
        }
        let path = root.join("config").join("config.txt");
        let expected = path.to_str().ok_or("无法识别 APO 配置路径")?;
        if recorded.is_some_and(|s| !s.eq_ignore_ascii_case(expected)) {
            return Err("还原记录与当前 Equalizer APO 安装目录不匹配，拒绝访问记录指定的文件".into());
        }
        #[cfg(windows)]
        let mut directories = Vec::new();
        let mut dir = PathBuf::new();
        for part in path.parent().unwrap().components() {
            dir.push(part);
            if !matches!(part, Component::Normal(_)) {
                continue;
            }
            #[cfg(windows)]
            let meta = {
                use std::os::windows::fs::OpenOptionsExt;
                let handle = std::fs::OpenOptions::new()
                    .access_mode(0x80) // FILE_READ_ATTRIBUTES
                    .share_mode(3) // FILE_SHARE_READ | FILE_SHARE_WRITE
                    .custom_flags(0x0220_0000) // BACKUP_SEMANTICS | OPEN_REPARSE_POINT
                    .open(&dir).map_err(|e| format!("无法锁定 APO 目录：{e}"))?;
                let meta = handle.metadata().map_err(|e| e.to_string())?;
                directories.push(handle);
                meta
            };
            #[cfg(not(windows))]
            let meta = std::fs::symlink_metadata(&dir).map_err(|e| e.to_string())?;
            if !meta.is_dir() || crate::system_restore::is_link(&meta) {
                return Err("APO 安装路径含链接或重解析点，拒绝访问".into());
            }
        }
        let target = Self {
            path,
            #[cfg(windows)]
            _directories: directories,
        };
        target.check_file()?;
        Ok(target)
    }

    pub(crate) fn name(&self) -> &str {
        self.path.to_str().unwrap()
    }

    fn check_file(&self) -> Result<(), String> {
        let meta = std::fs::symlink_metadata(&self.path)
            .map_err(|e| format!("无法检查 Equalizer APO 配置：{e}"))?;
        if !meta.is_file() || crate::system_restore::is_link(&meta) {
            return Err("APO 配置不是普通文件或含重解析点".into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if meta.nlink() != 1 {
                return Err("拒绝访问含硬链接的 APO 配置".into());
            }
        }
        Ok(())
    }

    fn read(&self) -> Result<String, String> {
        use std::io::Read;
        self.check_file()?;
        let mut options = std::fs::OpenOptions::new();
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.custom_flags(0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
        }
        let mut f = options.read(true).open(&self.path)
            .map_err(|e| format!("无法打开 APO 配置：{e}"))?;
        let meta = f.metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() || crate::system_restore::is_link(&meta) {
            return Err("APO 配置已变为链接或重解析点".into());
        }
        #[cfg(windows)]
        check_apo_links(&f)?;
        let mut text = String::new();
        f.read_to_string(&mut text).map_err(|e| format!("读取 APO 配置失败：{e}"))?;
        Ok(text)
    }

    fn replace(&self, original: &str, content: &str) -> Result<(), String> {
        use std::fs::{self, OpenOptions};
        use std::io::Write;
        use std::sync::atomic::{AtomicU64, Ordering};
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let tmp = self.path.with_file_name(format!(
            ".bolin_apo.tmp.{}.{}", std::process::id(), SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let mut f = OpenOptions::new().write(true).create_new(true).open(&tmp)
            .map_err(|e| format!("无法创建 APO 临时文件，请检查目录写权限：{e}"))?;
        let result = (|| {
            f.write_all(content.as_bytes()).and_then(|_| f.sync_all())
                .map_err(|e| format!("写入 APO 配置失败：{e}"))?;
            drop(f);
            if self.read()? != original {
                return Err("APO 配置已被其他程序修改，已取消替换，请重试".into());
            }
            fs::rename(&tmp, &self.path).map_err(|e| format!("替换 APO 配置失败：{e}"))
        })();
        if result.is_err() {
            let _ = fs::remove_file(tmp);
        }
        result
    }

    pub(crate) fn restore(&self) -> Result<(), String> {
        let existing = self.read()?;
        let cleaned = strip_apo_bolin_block(&existing)?;
        if cleaned != existing {
            self.replace(&existing, &cleaned)?;
        }
        Ok(())
    }
}

#[cfg(windows)]
const CORE_AUDIO_CS: &str = r#"
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;

public static class BolinMic {
  [StructLayout(LayoutKind.Sequential)]
  private struct PropertyKey {
    public Guid fmtid;
    public uint pid;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct PropVariant {
    public ushort vt;
    public ushort r1;
    public ushort r2;
    public ushort r3;
    public IntPtr p;
    public IntPtr p2;
  }

  [DllImport("ole32.dll")]
  private static extern int PropVariantClear(ref PropVariant pvar);

  [Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"), ComImport]
  private class MMDeviceEnumerator {}

  [Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9"), ComImport]
  private class PolicyConfigClient {}

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection ppDevices);
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
    [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
  }

  [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDeviceCollection {
    [PreserveSig] int GetCount(out uint pcDevices);
    [PreserveSig] int Item(uint nDevice, out IMMDevice ppDevice);
  }

  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, out IAudioEndpointVolume ppInterface);
    [PreserveSig] int OpenPropertyStore(int stgmAccess, out IPropertyStore ppProperties);
    [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
    [PreserveSig] int GetState(out uint pdwState);
  }

  [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IPropertyStore {
    [PreserveSig] int GetCount(out uint cProps);
    [PreserveSig] int GetAt(uint iProp, out PropertyKey pkey);
    [PreserveSig] int GetValue(ref PropertyKey key, out PropVariant pv);
  }

  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr pNotify);
    int UnregisterControlChangeNotify(IntPtr pNotify);
    int GetChannelCount(out uint pnChannelCount);
    int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
    [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
    int GetMasterVolumeLevel(out float pfLevelDB);
    [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
    int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
    int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
    int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
    [PreserveSig] int GetMute(out bool pbMute);
  }

  [Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IPolicyConfig {
    [PreserveSig] int GetMixFormat([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr fmt);
    [PreserveSig] int GetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string id, int def, IntPtr fmt);
    [PreserveSig] int ResetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string id);
    [PreserveSig] int SetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr fmt, IntPtr mix);
    [PreserveSig] int GetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string id, int def, IntPtr p1, IntPtr p2);
    [PreserveSig] int SetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr p1);
    [PreserveSig] int GetShareMode([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr mode);
    [PreserveSig] int SetShareMode([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr mode);
    [PreserveSig] int GetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string id, int store, IntPtr key, IntPtr val);
    [PreserveSig] int SetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string id, int store, IntPtr key, IntPtr val);
    [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string wszDeviceId, int eRole);
    [PreserveSig] int SetEndpointVisibility([MarshalAs(UnmanagedType.LPWStr)] string id, int visible);
  }

  private static string Clean(string s) {
    if (string.IsNullOrEmpty(s)) return "";
    return s.Replace("|", "/").Replace(";", ",").Replace("\r", " ").Replace("\n", " ").Trim();
  }

  private static string GetFriendlyName(IMMDevice dev) {
    IPropertyStore store;
    if (dev.OpenPropertyStore(0, out store) != 0 || store == null) return "";
    PropertyKey key = new PropertyKey { fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), pid = 14 };
    PropVariant pv;
    if (store.GetValue(ref key, out pv) != 0) return "";
    try {
      return pv.vt == 31 && pv.p != IntPtr.Zero ? Clean(Marshal.PtrToStringUni(pv.p)) : "";
    } finally {
      PropVariantClear(ref pv);
    }
  }

  private static string GetDeviceId(IMMDevice dev) {
    string id = "";
    dev.GetId(out id);
    return Clean(id);
  }

  private static IMMDevice GetDefaultDevice(int role) {
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
    IMMDevice dev;
    Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(1, role, out dev));
    return dev;
  }

  private static IAudioEndpointVolume GetVol(IMMDevice dev) {
    Guid iid = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A");
    IAudioEndpointVolume vol;
    Marshal.ThrowExceptionForHR(dev.Activate(ref iid, 23, IntPtr.Zero, out vol));
    return vol;
  }

  private static string FormatRole(int role) {
    var dev = GetDefaultDevice(role);
    var vol = GetVol(dev);
    float level = 0; bool mute = false;
    Marshal.ThrowExceptionForHR(vol.GetMasterVolumeLevelScalar(out level));
    Marshal.ThrowExceptionForHR(vol.GetMute(out mute));
    return level.ToString(CultureInfo.InvariantCulture) + "|" + (mute ? "1" : "0") + "|" + GetDeviceId(dev) + "|" + GetFriendlyName(dev);
  }

  private static bool IsCable(string name, int flow) {
    string lower = (name ?? "").ToLowerInvariant();
    string[] bad = { "todesk", "sunshine", "parsec", "remote audio", "steam streaming", "nvidia", "amd streaming", "oculus", "virtual desktop" };
    foreach (var b in bad) {
      if (lower.Contains(b)) return false;
    }
    return lower.Contains(flow == 1 ? "cable output" : "cable input") && lower.Contains("vb-audio virtual cable");
  }

  private static string FindCable(int flow, ref string problem) {
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
    IMMDeviceCollection col;
    Marshal.ThrowExceptionForHR(enumerator.EnumAudioEndpoints(flow, 1, out col));
    uint count = 0;
    Marshal.ThrowExceptionForHR(col.GetCount(out count));
    string found = "";
    for (uint i = 0; i < count; i++) {
      IMMDevice dev;
      if (col.Item(i, out dev) == 0 && dev != null) {
        string name = GetFriendlyName(dev);
        if (IsCable(name, flow)) {
          if (found != "") {
            problem = "存在多个同名 VB-Cable 端点，请检查播放与录制设备。";
            return "";
          }
          found = GetDeviceId(dev) + "|" + name;
          var volume = GetVol(dev);
          float level;
          bool muted;
          Marshal.ThrowExceptionForHR(volume.GetMasterVolumeLevelScalar(out level));
          Marshal.ThrowExceptionForHR(volume.GetMute(out muted));
          if (muted || level <= 0)
            problem = name + " 已静音或音量为零，请检查 Windows 声音设置中的设备级别。";
        }
      }
    }
    return found;
  }

  public static string ReadState() {
    string c = FormatRole(0);
    string comm = "";
    try { comm = FormatRole(2); } catch { comm = ""; }
    string media = "";
    try { media = GetDeviceId(GetDefaultDevice(1)); } catch { media = ""; }
    string problem = "";
    string capture = FindCable(1, ref problem);
    string playback = FindCable(0, ref problem);
    if (problem == "" && (capture == "" || playback == ""))
      problem = "未找到完整的 VB-Cable。请检查 Windows 播放端 CABLE Input 和录制端 CABLE Output 是否都已启用。";
    return c + ";" + comm + ";" + capture + ";" + media + ";" + problem;
  }

  public static void SetDefaults(string console, string media, string comm) {
    var targets = new string[] {console, media, comm};
    var errors = new List<string>();
    for (int role = 0; role < targets.Length; role++) {
      try { SetDefaultEndpoint(targets[role], role); }
      catch (Exception ex) { errors.Add(role + ": " + ex.Message); }
    }
    for (int role = 0; role < targets.Length; role++) {
      if (GetDeviceId(GetDefaultDevice(role)) != targets[role])
        errors.Add("录音设备回读不一致，角色 " + role);
    }
    if (errors.Count > 0) throw new InvalidOperationException(string.Join(" / ", errors));
  }

  public static void RestoreDeviceVolume(string deviceId, float level, bool mute) {
    if (string.IsNullOrWhiteSpace(deviceId)) throw new ArgumentException("deviceId is empty");
    if (level < 0f) level = 0f;
    if (level > 1f) level = 1f;
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
    IMMDevice dev;
    Marshal.ThrowExceptionForHR(enumerator.GetDevice(deviceId, out dev));
    if (dev == null) throw new InvalidOperationException("未找到目标录音设备");
    uint state = 0;
    Marshal.ThrowExceptionForHR(dev.GetState(out state));
    if (state != 1) throw new InvalidOperationException("目标录音设备未连接或已禁用（state=" + state + "）");
    var vol = GetVol(dev);
    Guid empty = Guid.Empty;
    Marshal.ThrowExceptionForHR(vol.SetMasterVolumeLevelScalar(level, ref empty));
    Marshal.ThrowExceptionForHR(vol.SetMute(mute, ref empty));
  }

  public static void SetDefaultEndpoint(string deviceId, int role) {
    if (string.IsNullOrWhiteSpace(deviceId)) throw new ArgumentException("deviceId is empty");
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
    IMMDevice dev;
    Marshal.ThrowExceptionForHR(enumerator.GetDevice(deviceId, out dev));
    if (dev == null) throw new InvalidOperationException("未找到目标录音设备");
    uint state = 0;
    Marshal.ThrowExceptionForHR(dev.GetState(out state));
    if (state != 1) throw new InvalidOperationException("目标录音设备未连接或已禁用（state=" + state + "）");
    var pc = (IPolicyConfig)(new PolicyConfigClient());
    Marshal.ThrowExceptionForHR(pc.SetDefaultEndpoint(deviceId, role));
  }
}
"#;

#[cfg(any(windows, test))]
const MIC_PS_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(15);
#[cfg(any(windows, test))]
const MIC_PS_POLL_INTERVAL: std::time::Duration = std::time::Duration::from_millis(15);
#[cfg(any(windows, test))]
const MIC_PS_MAX_STDOUT_BYTES: usize = 256 * 1024;
#[cfg(any(windows, test))]
const MIC_PS_MAX_STDERR_BYTES: usize = 64 * 1024;
#[cfg(any(windows, test))]
const MIC_PS_PIPE_DRAIN_GRACE: std::time::Duration = std::time::Duration::from_millis(500);

#[cfg(any(windows, test))]
#[derive(Debug, Clone)]
struct BoundedMicOutput {
    status: std::process::ExitStatus,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    stdout_truncated: bool,
    stderr_truncated: bool,
    stdout_incomplete: bool,
    stderr_incomplete: bool,
    stdout_read_error: bool,
    stderr_read_error: bool,
}

/// Drain a subprocess pipe on a detached thread and deliver
/// `(bytes, truncated, read_error)` through a bounded channel so a surviving
/// grandchild holding inherited pipe handles cannot block `JoinHandle::join()`.
/// Any non-`Interrupted` I/O read error is propagated explicitly via `read_error`
/// rather than being silently treated as EOF.
#[cfg(any(windows, test))]
fn spawn_bounded_pipe_reader<R: std::io::Read + Send + 'static>(
    mut reader: R,
    limit: usize,
) -> std::sync::mpsc::Receiver<(Vec<u8>, bool, bool)> {
    use std::io::Read;
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let mut out = Vec::new();
        let mut truncated = false;
        let mut read_error = false;
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if out.len() < limit {
                        let keep = (limit - out.len()).min(n);
                        out.extend_from_slice(&buf[..keep]);
                        if keep < n {
                            truncated = true;
                        }
                    } else {
                        truncated = true;
                    }
                }
                Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => {
                    read_error = true;
                    break;
                }
            }
        }
        let _ = tx.send((out, truncated, read_error));
    });
    rx
}

#[cfg(any(windows, test))]
fn format_mic_unconfirmed_detail(
    kill_err: Option<&std::io::Error>,
    reap_err: Option<&std::io::Error>,
    default_reason: &str,
) -> String {
    let mut details = Vec::new();
    if let Some(err) = kill_err {
        details.push(format!("终止请求失败：{}", err));
    }
    if let Some(err) = reap_err {
        details.push(format!("回收检查失败：{}", err));
    }
    if details.is_empty() {
        details.push(default_reason.to_string());
    }
    details.join("；")
}

#[cfg(any(windows, test))]
fn format_mic_timeout_error(
    timeout: std::time::Duration,
    kill_err: Option<&std::io::Error>,
    reaped: bool,
    reap_err: Option<&std::io::Error>,
) -> String {
    let secs = timeout.as_secs().max(1);
    if reaped {
        format!("系统音频控制超时（{} 秒），已终止并回收子进程，已保留还原记录", secs)
    } else {
        let detail = format_mic_unconfirmed_detail(
            kill_err,
            reap_err,
            "子进程在回收宽限期内未确认退出",
        );
        format!(
            "系统音频控制超时（{} 秒），子进程终止或回收未确认（{}），已保留还原记录",
            secs,
            detail
        )
    }
}

/// Execute a short-lived control command with concurrent bounded pipe draining,
/// an overall wall-clock timeout, bounded reap verification on kill, and bounded drain grace.
/// Unlike `pack_capture::run_command_bounded`, this never calls unbounded `join()`
/// on pipe-reader threads if a descendant inherits stdout/stderr.
///
/// Limitation (Windows grandchild processes): `child.kill()` only terminates the direct
/// child PID and cannot prevent a detached descendant spawned by PowerShell from writing
/// system settings later. Full containment requires binding the suspended child to a
/// Windows Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) before resume, which is
/// deferred until it can be compiled and empirically verified on a Windows host.
#[cfg(any(windows, test))]
fn run_command_with_timeout(
    cmd: &mut std::process::Command,
    timeout: std::time::Duration,
    max_stdout_bytes: usize,
    max_stderr_bytes: usize,
    pipe_drain_grace: std::time::Duration,
) -> Result<BoundedMicOutput, String> {
    use std::process::Stdio;
    use std::time::Instant;

    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("调用系统音频控制失败：{}", e))?;

    let stdout_rx = child
        .stdout
        .take()
        .map(|r| spawn_bounded_pipe_reader(r, max_stdout_bytes));
    let stderr_rx = child
        .stderr
        .take()
        .map(|r| spawn_bounded_pipe_reader(r, max_stderr_bytes));

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                let now = Instant::now();
                if now >= deadline {
                    let kill_err = child.kill().err();
                    let mut reaped = false;
                    let mut reap_err = None;
                    let reap_deadline = Instant::now() + pipe_drain_grace;
                    loop {
                        match child.try_wait() {
                            Ok(Some(_)) => {
                                reaped = true;
                                break;
                            }
                            Err(err) => {
                                reap_err = Some(err);
                                break;
                            }
                            Ok(None) => {
                                let remain = reap_deadline.saturating_duration_since(Instant::now());
                                if remain.is_zero() {
                                    break;
                                }
                                std::thread::sleep(remain.min(MIC_PS_POLL_INTERVAL));
                            }
                        }
                    }
                    drop(child);
                    let drain_deadline = Instant::now() + pipe_drain_grace;
                    if let Some(rx) = stdout_rx {
                        let _ = rx.recv_timeout(drain_deadline.saturating_duration_since(Instant::now()));
                    }
                    if let Some(rx) = stderr_rx {
                        let _ = rx.recv_timeout(drain_deadline.saturating_duration_since(Instant::now()));
                    }
                    return Err(format_mic_timeout_error(
                        timeout,
                        kill_err.as_ref(),
                        reaped,
                        reap_err.as_ref(),
                    ));
                }
                let remain = deadline.saturating_duration_since(now);
                std::thread::sleep(remain.min(MIC_PS_POLL_INTERVAL));
            }
            Err(e) => {
                let kill_err = child.kill().err();
                let (reaped, reap_err) = match child.try_wait() {
                    Ok(Some(_)) => (true, None),
                    Ok(None) => (false, None),
                    Err(err) => (false, Some(err)),
                };
                drop(child);
                if reaped {
                    return Err(format!(
                        "等待系统音频控制进程失败（{}），已终止并回收子进程，已保留还原记录",
                        e
                    ));
                }
                let detail = format_mic_unconfirmed_detail(
                    kill_err.as_ref(),
                    reap_err.as_ref(),
                    "子进程尚未确认退出",
                );
                return Err(format!(
                    "等待系统音频控制进程失败（{}），子进程终止或回收未确认（{}），已保留还原记录",
                    e,
                    detail
                ));
            }
        }
    };

    let drain_deadline = Instant::now() + pipe_drain_grace;
    let collect = |rx_opt: Option<std::sync::mpsc::Receiver<(Vec<u8>, bool, bool)>>| -> (Vec<u8>, bool, bool, bool) {
        let Some(rx) = rx_opt else {
            return (Vec::new(), false, false, false);
        };
        let wait = drain_deadline.saturating_duration_since(Instant::now());
        match rx.recv_timeout(wait) {
            Ok((bytes, truncated, read_error)) => (bytes, truncated, false, read_error),
            Err(_) => (Vec::new(), false, true, false),
        }
    };

    let (stdout, stdout_truncated, stdout_incomplete, stdout_read_error) = collect(stdout_rx);
    let (stderr, stderr_truncated, stderr_incomplete, stderr_read_error) = collect(stderr_rx);

    Ok(BoundedMicOutput {
        status,
        stdout,
        stderr,
        stdout_truncated,
        stderr_truncated,
        stdout_incomplete,
        stderr_incomplete,
        stdout_read_error,
        stderr_read_error,
    })
}

#[cfg(any(windows, test))]
fn finalize_mic_ps_output(out: &BoundedMicOutput) -> Result<String, String> {
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let mut msg = format!("麦克风控制失败：{}", err.trim());
        if out.stderr_truncated {
            msg.push_str("（错误输出已截断）");
        }
        if out.stderr_incomplete {
            msg.push_str("（错误输出管道未及时关闭）");
        }
        if out.stderr_read_error {
            msg.push_str("（错误输出管道读取失败）");
        }
        return Err(msg);
    }
    if out.stdout_truncated {
        return Err("麦克风控制输出超出上限，已拒绝采用不完整结果".into());
    }
    if out.stdout_incomplete {
        return Err("麦克风控制子进程输出管道未及时关闭，已拒绝采用不完整结果".into());
    }
    if out.stdout_read_error {
        return Err("麦克风控制子进程输出管道读取失败，已拒绝采用不完整结果".into());
    }
    if out.stderr_incomplete {
        return Err("麦克风控制子进程错误输出管道未及时关闭，已拒绝采用不完整结果".into());
    }
    if out.stderr_read_error {
        return Err("麦克风控制子进程错误输出管道读取失败，已拒绝采用不完整结果".into());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[cfg(windows)]
fn run_mic_ps(action_script: &str) -> Result<String, String> {
    let mut cmd = audio_ps_command(CORE_AUDIO_CS, action_script);
    let out = run_command_with_timeout(
        &mut cmd,
        MIC_PS_TIMEOUT,
        MIC_PS_MAX_STDOUT_BYTES,
        MIC_PS_MAX_STDERR_BYTES,
        MIC_PS_PIPE_DRAIN_GRACE,
    )?;
    finalize_mic_ps_output(&out)
}

#[cfg(windows)]
pub(crate) fn audio_ps_command(cs: &str, action_script: &str) -> std::process::Command {
    use std::os::windows::process::CommandExt;
    let script = format!(
        "$OutputEncoding=[System.Text.Encoding]::UTF8; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $ErrorActionPreference='Stop'; Add-Type -TypeDefinition @'\n{}\n'@; {}",
        cs, action_script
    );
    let mut command = std::process::Command::new("powershell.exe");
    command.creation_flags(0x0800_0000)
        .args(["-NoProfile", "-NonInteractive", "-Command", &script]);
    command
}

#[cfg(windows)]
fn ps_single_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

struct RawRoleInfo {
    level: f32,
    mute: bool,
    id: String,
    name: String,
}

struct RawMicSnapshot {
    console: RawRoleInfo,
    comm: Option<RawRoleInfo>,
    virtual_capture: Option<(String, String)>,
    multimedia_id: String,
    cable_error: Option<String>,
}

#[cfg(any(windows, test))]
fn parse_role_info(text: &str) -> Result<RawRoleInfo, String> {
    let parts: Vec<&str> = text.split('|').collect();
    if parts.len() != 4 || parts[2].trim().is_empty() || !matches!(parts[1], "0" | "1") {
        return Err(format!("无法解析麦克风状态：{}", text));
    }
    let level = parts[0]
        .trim()
        .parse::<f32>()
        .map_err(|_| format!("无效音量值：{}", parts[0]))?;
    if !(0.0..=1.0).contains(&level) {
        return Err("录音设备音量无效。".into());
    }
    Ok(RawRoleInfo {
        level,
        mute: parts[1].trim() == "1",
        id: parts[2].trim().to_string(),
        name: parts[3].trim().to_string(),
    })
}

#[cfg(any(windows, test))]
fn parse_snapshot(text: &str) -> Result<RawMicSnapshot, String> {
    let line = text.lines().last().unwrap_or(text).trim().trim_start_matches('\u{feff}');
    let mut segs = line.split(';');
    let console = parse_role_info(segs.next().unwrap_or(""))?;
    let comm_raw = segs.next().unwrap_or("").trim();
    let comm = if comm_raw.is_empty() {
        None
    } else {
        parse_role_info(comm_raw).ok()
    };
    let vc_raw = segs.next().unwrap_or("").trim();
    let virtual_capture = vc_raw.split_once('|').and_then(|(id, name)| {
        let tid = id.trim();
        let tname = name.trim();
        if tid.is_empty() || !is_real_virtual_capture_name(tname) {
            None
        } else {
            Some((tid.to_string(), tname.to_string()))
        }
    });
    Ok(RawMicSnapshot {
        console,
        comm,
        virtual_capture,
        multimedia_id: segs.next().unwrap_or("").trim().to_string(),
        cable_error: segs.next().filter(|s| !s.is_empty()).map(str::to_owned),
    })
}

#[cfg(windows)]
fn read_raw_snapshot() -> Result<RawMicSnapshot, String> {
    parse_snapshot(&run_mic_ps("[BolinMic]::ReadState()")?)
}

#[cfg(windows)]
fn set_default_endpoints(console: &str, media: &str, comm: &str) -> Result<(), String> {
    let cmd = format!(
        "[BolinMic]::SetDefaults({}, {}, {})",
        ps_single_quote(console), ps_single_quote(media), ps_single_quote(comm)
    );
    run_mic_ps(&cmd)?;
    Ok(())
}

#[cfg(windows)]
pub(crate) fn restore_mic_volume_by_id(device_id: &str, level: f32, mute: bool) -> Result<(), String> {
    let safe = level.clamp(0.0, 1.0);
    let id = ps_single_quote(device_id);
    let cmd = format!(
        "[BolinMic]::RestoreDeviceVolume({}, [single]{:.9}, ${})",
        id,
        safe,
        if mute { "true" } else { "false" }
    );
    run_mic_ps(&cmd)?;
    Ok(())
}

#[cfg(not(windows))]
pub(crate) fn restore_mic_volume_by_id(_device_id: &str, _level: f32, _mute: bool) -> Result<(), String> {
    Err("系统麦克风控制仅支持 Windows 桌面版".into())
}

pub(crate) fn restore_default_recording_device_by_id(
    record: &crate::system_restore::SavedDefaultRecordingDevice,
) -> Result<(), String> {
    let (console, media, comm) = record.role_ids()?;
    set_default_endpoints(console, media, comm)
}

#[cfg(not(windows))]
fn read_raw_snapshot() -> Result<RawMicSnapshot, String> {
    Err("系统麦克风控制仅支持 Windows 桌面版".into())
}

#[cfg(not(windows))]
fn set_default_endpoints(_: &str, _: &str, _: &str) -> Result<(), String> {
    Err("切换系统默认麦克风仅支持 Windows 桌面版".into())
}

pub fn open_recording_panel() -> Result<(), String> {
    #[cfg(not(windows))]
    {
        Err("仅 Windows 桌面端支持打开系统麦克风属性面板".into())
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("control.exe")
            .args(["mmsys.cpl,,1"])
            .creation_flags(0x0800_0000)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("打开声音录制面板失败：{e}"))
    }
}

fn saved_defaults(snap: &RawMicSnapshot) -> Result<crate::system_restore::SavedDefaultRecordingDevice, String> {
    let comm = snap.comm.as_ref().ok_or("无法读取默认通信麦克风，已取消切换。")?;
    if snap.console.id.is_empty() || snap.multimedia_id.is_empty() || comm.id.is_empty() {
        return Err("无法保存所有默认录音设备，已取消切换。".into());
    }
    Ok(crate::system_restore::SavedDefaultRecordingDevice {
        console_device_id: snap.console.id.clone(),
        console_device_name: Some(snap.console.name.clone()),
        multimedia_device_id: Some(snap.multimedia_id.clone()),
        comm_device_id: Some(comm.id.clone()),
        comm_device_name: Some(comm.name.clone()),
    })
}

impl MicBoostState {
    fn begin_change(&self) -> Result<std::sync::MutexGuard<'_, bool>, String> {
        let guard = self.1.lock().unwrap_or_else(|e| e.into_inner());
        if *guard {
            return Err("程序正在关闭，已取消麦克风操作。".into());
        }
        Ok(guard)
    }

    pub fn attach_restore_store(&self, store: crate::system_restore::SystemRestoreStore) {
        self.0.lock().unwrap().restore_store = Some(store);
    }
    fn cache_snapshot_locked(inner: &mut Inner, snap: &RawMicSnapshot) {
        inner.cached_volume_percent = Some((snap.console.level * 100.0).round() as u32);
        inner.cached_muted = Some(snap.console.mute);
        if !snap.console.name.is_empty() {
            inner.cached_default_mic_name = Some(snap.console.name.clone());
        }
        if !snap.console.id.is_empty() {
            inner.cached_default_mic_id = Some(snap.console.id.clone());
        }
        inner.cable_error = snap.cable_error.clone();
        inner.cached_virtual_mic_name = snap.virtual_capture.as_ref().map(|(_, n)| n.clone());
    }

    fn snapshot(&self, raw: Option<RawMicSnapshot>) -> MicStatus {
        let mut inner = self.0.lock().unwrap();
        if let Some(ref snap) = raw {
            Self::cache_snapshot_locked(&mut inner, snap);
        }
        if inner.apo_config_path.is_none() {
            inner.apo_config_path = ApoTarget::detect(None).ok().map(|t| t.path);
        }
        let apo_path = inner.apo_config_path.clone();
        let apo_installed = apo_path.as_ref().is_some_and(|p| p.is_file());
        MicStatus {
            supported: cfg!(windows),
            boosted: inner.boosted,
            volume_percent: inner.cached_volume_percent,
            muted: inner.cached_muted,
            original_percent: inner.original_volume.map(|v| (v * 100.0).round() as u32),
            default_mic_name: inner.cached_default_mic_name.clone(),
            default_mic_id: inner.cached_default_mic_id.clone(),
            cable_error: inner.cable_error.clone(),
            virtual_mic_found: inner.cached_virtual_mic_name.is_some(),
            virtual_mic_name: inner.cached_virtual_mic_name.clone(),
            virtual_mic_switched: inner.virtual_mic_switched,
            apo_installed,
            apo_config_path: apo_path.map(|p| p.to_string_lossy().to_string()),
            apo_active: inner.apo_active,
            last_error: inner.last_error.clone(),
        }
    }

    pub fn get_status(&self) -> MicStatus {
        if !cfg!(windows) {
            return self.snapshot(None);
        }
        match read_raw_snapshot() {
            Ok(raw) => {
                let mut status = self.snapshot(Some(raw));
                status.last_error = None;
                status
            }
            Err(e) => {
                let mut status = self.snapshot(None);
                status.last_error = Some(e);
                status.default_mic_name = None;
                status.default_mic_id = None;
                status.cable_error = None;
                status.virtual_mic_found = false;
                status.virtual_mic_name = None;
                status.volume_percent = None;
                status.muted = None;
                status
            }
        }
    }

    pub fn set_boost(&self, enable: bool) -> Result<MicStatus, String> {
        let _change = self.begin_change()?;
        if !cfg!(windows) {
            return Err("系统麦克风音量控制仅支持 Windows 桌面版。".into());
        }
        let mut inner = self.0.lock().unwrap();
        let after = if enable {
            let snap = read_raw_snapshot().map_err(|e| {
                inner.last_error = Some(e.clone());
                e
            })?;
            let comm = snap.comm.as_ref().ok_or("无法保存通信麦克风状态，已取消增益。")?;
            let mut records = Vec::new();
            for dev in [&snap.console, comm] {
                records.push(crate::system_restore::SavedMicVolumeRecord {
                    device_id: dev.id.clone(),
                    device_name: Some(dev.name.clone()),
                    original_volume: dev.level,
                    original_mute: dev.mute,
                });
            }
            records.dedup_by(|a, b| a.device_id == b.device_id);
            // Pin the same endpoint IDs for the backup, volume change and restore.
            inner.restore_store.as_ref().ok_or("无法保存原始麦克风状态，已取消增益。")?
                .record_mic_volume_originals(&records)?;
            if inner.original_volume.is_none() {
                inner.original_volume = Some(snap.console.level);
            }
            for rec in &records {
                if !inner
                    .original_device_volumes
                    .iter()
                    .any(|existing| existing.device_id == rec.device_id)
                {
                    inner.original_device_volumes.push(rec.clone());
                }
            }
            for target in records {
                restore_mic_volume_by_id(&target.device_id, 1.0, false)?;
            }
            inner.boosted = true;
            inner.last_error = None;
            Some(read_raw_snapshot()?)
        } else {
            let mut targets = inner.original_device_volumes.clone();
            if targets.is_empty() {
                if let Some(ref store) = inner.restore_store {
                    match store.load_checked() {
                        Ok(Some(persisted)) => {
                            targets = persisted.mic_volumes.into_values().collect();
                        }
                        Ok(None) => {}
                        Err(corrupted) => {
                            let msg = corrupted.to_user_message();
                            inner.last_error = Some(msg.clone());
                            return Err(msg);
                        }
                    }
                }
            }

            if !targets.is_empty() {
                let mut succeeded_ids = Vec::new();
                let mut remaining = Vec::new();
                let mut errors = Vec::new();
                for rec in targets {
                    match restore_mic_volume_by_id(
                        &rec.device_id,
                        rec.original_volume,
                        rec.original_mute,
                    ) {
                        Ok(()) => succeeded_ids.push(rec.device_id),
                        Err(e) => {
                            errors.push(format!(
                                "{}。{}",
                                e,
                                crate::system_restore::manual_steps_mic_volume(&rec)
                            ));
                            remaining.push(rec);
                        }
                    }
                }
                if !succeeded_ids.is_empty() {
                    if let Some(ref store) = inner.restore_store {
                        store.clear_mic_volumes(&succeeded_ids)?;
                    }
                }
                inner.original_device_volumes = remaining.clone();
                if remaining.is_empty() {
                    inner.original_volume = None;
                    inner.boosted = false;
                    inner.last_error = None;
                } else {
                    let msg = format!("部分麦克风还原失败，已保留磁盘记录：{}", errors.join("；"));
                    inner.last_error = Some(msg.clone());
                    return Err(msg);
                }
                read_raw_snapshot().ok()
            } else {
                inner.boosted = false;
                inner.last_error = None;
                read_raw_snapshot().ok()
            }
        };
        drop(inner);
        Ok(self.snapshot(after))
    }

    pub fn apply_apo(&self, params: ApoBolinParams) -> Result<MicStatus, String> {
        if !cfg!(windows) {
            return Err("Equalizer APO 热更新仅支持 Windows 桌面版。".into());
        }
        let _change = self.begin_change()?;
        let (restore_store, active) = {
            let inner = self.0.lock().unwrap();
            (inner.restore_store.clone(), inner.apo_active)
        };
        let store = restore_store.ok_or("无法保存 APO 还原记录，已取消写入。")?;
        let target = ApoTarget::detect(None)?;
        let fresh_snap = if active { None } else { Some(read_raw_snapshot()?) };
        let (id, name) = if let Some(ref snap) = fresh_snap {
            (snap.console.id.clone(), snap.console.name.clone())
        } else {
            let inner = self.0.lock().unwrap();
            (inner.cached_default_mic_id.clone().unwrap_or_default(),
             inner.cached_default_mic_name.clone().unwrap_or_default())
        };
        if params.device_id != id || params.device_name != name {
            return Err("默认录音设备已改变，请重新检测。".into());
        }
        if is_real_virtual_capture_name(&params.device_name) {
            return Err("目标设备是虚拟声卡，为避免双重叠加请直接选择物理麦克风。".into());
        }
        let block = build_apo_bolin_block(&params)?;
        let existing = target.read()?;
        let next = upsert_apo_bolin_block(&existing, &block)?;
        store.record_apo_config(target.name())?;
        target.replace(&existing, &next)?;
        {
            let mut inner = self.0.lock().unwrap();
            inner.apo_active = true;
            inner.apo_config_path = Some(target.path);
            inner.last_error = None;
        }
        Ok(self.snapshot(fresh_snap))
    }

    pub fn clear_apo(&self) -> Result<MicStatus, String> {
        let _change = self.begin_change()?;
        let (store, active) = {
            let inner = self.0.lock().unwrap();
            (inner.restore_store.clone(), inner.apo_active)
        };
        let store = store.ok_or("无法核实 APO 还原记录，已取消清理。")?;
        let saved = store.load_checked().map_err(|e| e.to_user_message())?.unwrap_or_default();
        if active && saved.apo_configs.is_empty() {
            return Err(format!("缺少 APO 还原记录。{}", crate::system_restore::manual_steps_apo()));
        }
        for rec in saved.apo_configs.values() {
            if let Err(err) = store.restore_saved_apo(rec, &mut crate::system_restore::LiveRestoreBackend) {
                self.0.lock().unwrap().last_error = Some(err.clone());
                return Err(err);
            }
        }
        {
            let mut inner = self.0.lock().unwrap();
            inner.apo_active = false;
            inner.last_error = None;
        }
        // Skip spawning PowerShell on stop/bypass; return cached snapshot instantly (<1ms).
        Ok(self.snapshot(None))
    }

    pub fn switch_default_to_virtual(
        &self, enable: bool, capture_name: Option<&str>,
    ) -> Result<MicStatus, String> {
        let _change = self.begin_change()?;
        let store = self.0.lock().unwrap().restore_store.clone()
            .ok_or("无法保存默认设备还原记录，已取消切换。")?;
        let saved = store.load_checked().map_err(|e| e.to_user_message())?
            .and_then(|s| s.default_recording_device);
        if enable {
            if saved.is_some() {
                return Err("仍有未还原的录音设备，请先还原。".into());
            }
            let snap = read_raw_snapshot()?;
            if let Some(problem) = &snap.cable_error {
                return Err(problem.clone());
            }
            let (id, name) = snap.virtual_capture.as_ref().ok_or("未找到唯一的 CABLE Output。")?;
            if Some(name.as_str()) != capture_name {
                return Err("Windows 录音设备与所选 VB-Cable 不匹配，请在 Apex 手动选择。".into());
            }
            let record = saved_defaults(&snap)?;
            store.record_default_recording_device(record.clone())?;
            self.0.lock().unwrap().original_defaults = Some(record.clone());
            if let Err(err) = set_default_endpoints(id, id, id) {
                if let Err(rollback) = restore_default_recording_device_by_id(&record) {
                    return Err(format!("切换失败：{}。还原失败：{}。{}", err, rollback,
                        crate::system_restore::manual_steps_default_recording_device(&record)));
                }
                store.clear_default_recording_device()?;
                self.0.lock().unwrap().original_defaults = None;
                return Err(format!("切换失败，已还原：{}", err));
            }
            self.0.lock().unwrap().virtual_mic_switched = true;
        } else {
            let original = saved.or_else(|| self.0.lock().unwrap().original_defaults.clone());
            if let Some(record) = original {
                restore_default_recording_device_by_id(&record).map_err(|e| format!("{}。{}", e,
                    crate::system_restore::manual_steps_default_recording_device(&record)))?;
                store.clear_default_recording_device()?;
            }
            let mut inner = self.0.lock().unwrap();
            inner.original_defaults = None;
            inner.virtual_mic_switched = false;
        }
        Ok(self.get_status())
    }

    pub fn restore_on_exit(&self) -> Result<(), String> {
        self.restore_on_exit_with(&mut crate::system_restore::LiveRestoreBackend)
    }

    pub(crate) fn restore_on_exit_with<B: crate::system_restore::RestoreBackend>(
        &self,
        backend: &mut B,
    ) -> Result<(), String> {
        // Keep strict lock order (self.1 -> self.0) and recover from poisoned locks
        // so a prior worker panic cannot abort RunEvent::Exit cleanup.
        let mut closing = self.1.lock().unwrap_or_else(|e| e.into_inner());
        *closing = true;
        let (mut dev_vols, apo_active, mut defaults, restore_store) = {
            let mut inner = self.0.lock().unwrap_or_else(|e| e.into_inner());
            inner.boosted = false;
            inner.original_volume = None;
            inner.virtual_mic_switched = false;
            (
                std::mem::take(&mut inner.original_device_volumes),
                std::mem::take(&mut inner.apo_active),
                inner.original_defaults.take(),
                inner.restore_store.clone(),
            )
        };

        // A cached UI path alone cannot authorize cleanup after an installation change.
        let mut errors = Vec::new();
        let mut writable = restore_store.as_ref();
        let mut has_apo_record = false;
        if let Some(store) = writable {
            match store.load_checked() {
                Ok(Some(persisted)) => {
                    for rec in persisted.apo_configs.values() {
                        has_apo_record = true;
                        if let Err(err) = store.restore_saved_apo(rec, backend) {
                            errors.push(err);
                        }
                    }
                    defaults = persisted.default_recording_device.or(defaults);
                    for rec in persisted.mic_volumes.into_values() {
                        if !dev_vols.iter().any(|existing| existing.device_id == rec.device_id) {
                            dev_vols.push(rec);
                        }
                    }
                }
                Ok(None) => {}
                Err(err) => {
                    errors.push(err.to_user_message());
                    writable = None;
                }
            }
        }
        if apo_active && !has_apo_record {
            errors.push(format!("缺少有效的 APO 还原记录。{}", crate::system_restore::manual_steps_apo()));
        }

        if let Some(record) = defaults {
            match record.role_ids().and_then(|_| backend.restore_default_recording_device(&record)) {
                Ok(()) => {
                    if let Some(store) = writable {
                        if let Err(err) = store.clear_default_recording_device() {
                            errors.push(err);
                        }
                    }
                }
                Err(err) => errors.push(format!("{err}。{}",
                    crate::system_restore::manual_steps_default_recording_device(&record))),
            }
        }

        let mut succeeded = Vec::new();
        for rec in dev_vols {
            match backend.restore_mic_volume(&rec) {
                Ok(()) => succeeded.push(rec.device_id),
                Err(err) => errors.push(format!("{err}。{}",
                    crate::system_restore::manual_steps_mic_volume(&rec))),
            }
        }
        if let Some(store) = writable {
            if let Err(err) = store.clear_mic_volumes(&succeeded) {
                errors.push(err);
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors.join("\n"))
        }
    }
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    #[test]
    fn core_audio_cs_compiles_with_device_id_restore() {
        let output = super::audio_ps_command(super::CORE_AUDIO_CS, "[BolinMic].FullName")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
    use super::*;

    #[test]
    fn snapshot_preserves_the_three_ids_and_cable_warning() {
        let raw = "\u{feff}0.6|0|desk|USB;0.4|1|chat|Headset;rec|CABLE Output (VB-Audio Virtual Cable);music;CABLE Output 已静音";
        let snap = parse_snapshot(raw).unwrap();
        assert_eq!(snap.console.id, "desk");
        assert_eq!(snap.multimedia_id, "music");
        assert_eq!(snap.comm.unwrap().id, "chat");
        assert_eq!(snap.virtual_capture.unwrap().0, "rec");
        assert_eq!(snap.cable_error.as_deref(), Some("CABLE Output 已静音"));
        assert!(parse_snapshot("NaN|0|desk|USB;;;;").is_err());
    }

    #[test]
    fn saves_all_roles_even_when_one_is_already_the_cable() {
        let role = |id: &str| RawRoleInfo {
            level: 0.3, mute: true, id: id.into(), name: id.into(),
        };
        let mut snap = RawMicSnapshot {
            console: role("cable"), multimedia_id: "music".into(), cable_error: None,
            comm: Some(role("chat")), virtual_capture: Some(("cable".into(), "CABLE Output".into())),
        };
        let saved = saved_defaults(&snap).unwrap();
        assert_eq!(saved.console_device_id, "cable");
        assert_eq!(saved.multimedia_device_id.as_deref(), Some("music"));
        assert_eq!(saved.comm_device_id.as_deref(), Some("chat"));
        snap.comm = Some(role("cable"));
        assert_eq!(saved_defaults(&snap).unwrap().comm_device_id.as_deref(), Some("cable"));
        snap.comm = None;
        assert!(saved_defaults(&snap).is_err());
    }

    #[test]
    fn exit_prevents_late_writes() {
        let state = MicBoostState::default();
        state.restore_on_exit().unwrap();
        assert!(state.begin_change().is_err());
    }

    #[test]
    fn rejects_non_loopback_virtual_audio() {
        assert!(!is_real_virtual_capture_name("麦克风 (ToDesk Virtual Audio)"));
        assert!(!is_real_virtual_capture_name("Steam Streaming Microphone"));
        assert!(!is_real_virtual_capture_name("NVIDIA Virtual Audio Device"));
        assert!(is_real_virtual_capture_name("CABLE Output (VB-Audio Virtual Cable)"));
        assert!(is_real_virtual_capture_name("VoiceMeeter Output (VB-Audio VoiceMeeter VAIO)"));
    }

    #[test]
    fn r6_apo_preserves_adjacent_user_lines_and_rejects_broken_fences() {
        for eol in ["\n", "\r\n"] {
            let block = format!("{APO_BEGIN}{eol}Preamp: 2 dB{eol}{APO_END}");
            let raw = format!("A{eol}{block}{eol}B{eol}");
            let expected = format!("A{eol}B{eol}");
            assert_eq!(strip_apo_bolin_block(&raw).unwrap(), expected);
            let blank = format!("A{eol}{eol}{block}{eol}B");
            assert_eq!(strip_apo_bolin_block(&blank).unwrap(), format!("A{eol}{eol}B"));
            for base in ["", "A", "A\n", "A\r\n", "A\r\n\r\n"] {
                let written = upsert_apo_bolin_block(base, &block).unwrap();
                assert_eq!(strip_apo_bolin_block(&written).unwrap(), base);
                let appended = format!("{written}B");
                let boundary = if base.is_empty() || base.ends_with('\n') { "" } else { "\r\n" };
                assert_eq!(strip_apo_bolin_block(&appended).unwrap(), format!("{base}{boundary}B"));
            }
            let again = upsert_apo_bolin_block(&raw, &block).unwrap();
            assert_eq!(strip_apo_bolin_block(&again).unwrap(), expected);
            assert_eq!(upsert_apo_bolin_block(&again, &block).unwrap(), again);
            assert!(strip_apo_bolin_block(&format!("{APO_BEGIN}{eol}{block}")).is_err());
            assert!(strip_apo_bolin_block(&format!("A{APO_BEGIN}{eol}B")).is_err());
        }
    }

    fn assert_apo_refused(store: &crate::system_restore::SystemRestoreStore) {
        let before = std::fs::read(store.path()).unwrap();
        let mut backend = MockMicRestoreBackend {
            use_real_apo_file_restore: true,
            ..Default::default()
        };
        let report = store.recover_with(&mut backend);
        assert!(report.has_issues && !report.manual_instructions.is_empty());
        assert_ne!(crate::cli_restore_exit_code(Ok(report)), 0);
        assert_eq!(std::fs::read(store.path()).unwrap(), before);
        let state = MicBoostState::default();
        state.attach_restore_store(store.clone());
        assert!(state.clear_apo().is_err());
        assert!(state.restore_on_exit_with(&mut backend).is_err());
        assert!(backend.restored_apo.is_empty());
        assert_eq!(std::fs::read(store.path()).unwrap(), before);
    }

    #[test]
    fn r6_apo_requires_matching_registered_target_on_all_routes() {
        let dir = temp_test_dir("apo_routes");
        let mut store = crate::system_restore::SystemRestoreStore::new(&dir);
        let trusted = store.add_mock_install("trusted");
        let other = dir.join("unregistered/config/config.txt");
        std::fs::create_dir_all(other.parent().unwrap()).unwrap();
        let outside = other.to_str().unwrap();
        let raw = format!("A\n{APO_BEGIN}\nPreamp: 3 dB\n{APO_END}\nB");
        std::fs::write(&trusted, &raw).unwrap();
        std::fs::write(outside, &raw).unwrap();
        assert!(store.record_apo_config(outside).is_err());
        let traversal = format!("{}/../config/config.txt", Path::new(&trusted).parent().unwrap().display());
        for (key, value) in [
            (outside, outside), (outside, trusted.as_str()), (trusted.as_str(), outside),
            (traversal.as_str(), traversal.as_str()),
        ] {
            let doc = serde_json::json!({"version":1,"apoConfigs":{(key):{"configPath":value}}});
            std::fs::write(store.path(), doc.to_string()).unwrap();
            assert_apo_refused(&store);
            assert_eq!(std::fs::read_to_string(outside).unwrap(), raw);
            assert_eq!(std::fs::read_to_string(&trusted).unwrap(), raw);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn r6_apo_rejects_missing_file_and_links_in_verified_install() {
        use std::os::unix::fs::symlink;
        let dir = temp_test_dir("apo_escape");
        let mut store = crate::system_restore::SystemRestoreStore::new(&dir);
        let trusted = store.add_mock_install("EqualizerAPO");
        store.record_apo_config(&trusted).unwrap();
        let path = Path::new(&trusted);
        let config = path.parent().unwrap();
        let other = dir.join("other");
        std::fs::create_dir(&other).unwrap();
        let victim = other.join("config.txt");
        let raw = format!("A\n{APO_BEGIN}\nPreamp: 3 dB\n{APO_END}\nB");
        std::fs::write(&victim, &raw).unwrap();
        std::fs::remove_file(path).unwrap();
        assert_apo_refused(&store);
        symlink(&victim, path).unwrap();
        assert_apo_refused(&store);
        assert!(path.is_symlink());
        std::fs::remove_file(path).unwrap();
        std::fs::hard_link(&victim, path).unwrap();
        assert_apo_refused(&store);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(config).unwrap();
        symlink(&other, config).unwrap();
        assert_apo_refused(&store);
        assert!(config.is_symlink());
        assert_eq!(std::fs::read_to_string(victim).unwrap(), raw);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn r6_apo_disable_preserves_evidence_then_restores_once() {
        let dir = temp_test_dir("apo_disable");
        let mut store = crate::system_restore::SystemRestoreStore::new(&dir);
        let trusted = store.add_mock_install("EqualizerAPO");
        store.record_apo_config(&trusted).unwrap();
        let bad = format!("A\n{APO_BEGIN}\nB");
        std::fs::write(&trusted, &bad).unwrap();
        assert_apo_refused(&store);
        assert_eq!(std::fs::read_to_string(&trusted).unwrap(), bad);
        let state = MicBoostState::default();
        state.attach_restore_store(store.clone());
        state.0.lock().unwrap().apo_config_path = Some(PathBuf::from(&trusted));
        let raw = format!("A\n{APO_BEGIN}\nPreamp: 3 dB\n{APO_END}\nB");
        std::fs::write(&trusted, &raw).unwrap();
        state.clear_apo().unwrap();
        assert_eq!(std::fs::read_to_string(&trusted).unwrap(), "A\nB");
        assert!(!store.path().exists());
        // The cache is still populated, but cannot authorize another removal.
        std::fs::write(&trusted, &raw).unwrap();
        state.clear_apo().unwrap();
        assert_eq!(std::fs::read_to_string(&trusted).unwrap(), raw);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn apo_block_is_scoped_and_restores_original_config() {
        let orig = "Preamp: -4 dB\r\nFilter: ON PK Fc 1000 Hz Gain 2 dB Q 1\r\n";
        let block = build_apo_bolin_block(&ApoBolinParams {
            device_id: "{0.0.1.00000000}.{12435678-1234-4567-8000-000000000001}".into(),
            device_name: "麦克风 (Realtek USB Audio)".into(),
            gain_db: 32.0,
            bass_db: 14.0,
            scream_db: 8.0,
            russian_mode: true,
            voice_profile: "default".into(),
        })
        .unwrap();
        assert!(block.contains("Device: {12435678-1234-4567-8000-000000000001}"));
        assert!(block.contains("Preamp: 32.0 dB"));
        let merged = upsert_apo_bolin_block(orig, &block).unwrap();
        assert!(merged.contains("Preamp: -4 dB"));
        let merged_twice = upsert_apo_bolin_block(&merged, &block).unwrap();
        assert_eq!(merged_twice.matches(APO_BEGIN).count(), 1);
        assert_eq!(strip_apo_bolin_block(&merged_twice).unwrap(), orig);
        for raw in ["", "Preamp: -3 dB", "# test\n\n", "# test\r\n\r\n"] {
            let legacy = format!("{raw}\r\n{block}\r\n");
            assert_eq!(strip_apo_bolin_block(&legacy).unwrap(), raw);
            let changed = upsert_apo_bolin_block(raw, &block).unwrap();
            assert_eq!(strip_apo_bolin_block(&changed).unwrap(), raw);
        }
        assert!(strip_apo_bolin_block(&format!("{}\nuser data", APO_BEGIN)).is_err());
    }

    #[test]
    fn apo_block_rejects_empty_or_multiline_device() {
        assert!(build_apo_bolin_block(&ApoBolinParams {
            device_id: String::new(),
            device_name: "".into(),
            gain_db: 20.0,
            bass_db: 0.0,
            scream_db: 0.0,
            russian_mode: false,
            voice_profile: "default".into(),
        })
        .is_err());
        assert!(build_apo_bolin_block(&ApoBolinParams {
            device_id: String::new(),
            device_name: "Mic\nPreamp: 40 dB".into(),
            gain_db: 20.0,
            bass_db: 0.0,
            scream_db: 0.0,
            russian_mode: false,
            voice_profile: "default".into(),
        })
        .is_err());
    }

    static MIC_TEST_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

    fn temp_test_dir(label: &str) -> PathBuf {
        let seq = MIC_TEST_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "apex_studio_mic_exit_test_{}_{}_{}",
            label,
            std::process::id(),
            seq
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[derive(Default)]
    struct MockMicRestoreBackend {
        fail_mic: std::collections::HashSet<String>,
        fail_default_device: bool,
        fail_apo: std::collections::HashSet<String>,
        use_real_apo_file_restore: bool,
        restored_mic: Vec<(String, f32, bool)>,
        restored_default: Vec<String>,
        restored_apo: Vec<String>,
    }

    impl crate::system_restore::RestoreBackend for MockMicRestoreBackend {
        fn restore_dvc(
            &mut self,
            _record: &crate::system_restore::SavedDvcRecord,
        ) -> Result<(), String> {
            Ok(())
        }

        fn restore_mic_volume(
            &mut self,
            record: &crate::system_restore::SavedMicVolumeRecord,
        ) -> Result<(), String> {
            if self.fail_mic.contains(&record.device_id) {
                return Err(format!("mock mic restore failed: {}", record.device_id));
            }
            self.restored_mic.push((
                record.device_id.clone(),
                record.original_volume,
                record.original_mute,
            ));
            Ok(())
        }

        fn restore_default_recording_device(
            &mut self,
            record: &crate::system_restore::SavedDefaultRecordingDevice,
        ) -> Result<(), String> {
            if self.fail_default_device {
                return Err("mock default recording device restore failed".into());
            }
            self.restored_default.push(record.console_device_id.clone());
            Ok(())
        }

        fn restore_apo_config(
            &mut self,
            target: &ApoTarget,
        ) -> Result<(), String> {
            if self.fail_apo.contains(target.name()) {
                return Err(format!("mock apo restore failed: {}", target.name()));
            }
            if self.use_real_apo_file_restore {
                target.restore()?;
            }
            self.restored_apo.push(target.name().to_owned());
            Ok(())
        }
    }

    #[test]
    fn sparse_defaults_block_manual_switch_back_and_exit_without_touching_roles() {
        let dir = temp_test_dir("sparse_defaults");
        let store = crate::system_restore::SystemRestoreStore::new(&dir);
        let raw = br#"{"version":1,"defaultRecordingDevice":{"consoleDeviceId":"A"}}"#;
        std::fs::write(store.path(), raw).unwrap();
        let state = MicBoostState::default();
        state.attach_restore_store(store.clone());
        let error = state.switch_default_to_virtual(false, None).unwrap_err();
        assert!(error.contains("缺少"));
        assert!(error.contains("手动"));
        let mut backend = MockMicRestoreBackend::default();
        let error = state.restore_on_exit_with(&mut backend).unwrap_err();
        assert!(error.contains("手动"));
        assert!(backend.restored_default.is_empty());
        assert_eq!(std::fs::read(store.path()).unwrap(), raw);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn restore_on_exit_merges_memory_and_disk_records_and_is_idempotent() {
        let dir = temp_test_dir("merge_clean");
        let mut store = crate::system_restore::SystemRestoreStore::new(&dir);
        let mem_apo = store.add_mock_install("mem_apo");
        let disk_apo = store.add_mock_install("disk_apo");

        let mic_shared = crate::system_restore::SavedMicVolumeRecord {
            device_id: "mic-shared".into(),
            device_name: Some("Shared Mic".into()),
            original_volume: 0.55,
            original_mute: false,
        };
        let mic_mem_only = crate::system_restore::SavedMicVolumeRecord {
            device_id: "mic-mem".into(),
            device_name: Some("Mem Mic".into()),
            original_volume: 0.70,
            original_mute: false,
        };
        let mic_disk_only = crate::system_restore::SavedMicVolumeRecord {
            device_id: "mic-disk".into(),
            device_name: Some("Disk Leftover Mic".into()),
            original_volume: 0.40,
            original_mute: true,
        };
        let defaults = crate::system_restore::SavedDefaultRecordingDevice {
            console_device_id: "mic-console".into(),
            console_device_name: Some("Desk Mic".into()),
            multimedia_device_id: Some("mic-media".into()),
            comm_device_id: Some("mic-comm".into()),
            comm_device_name: Some("Headset Mic".into()),
        };

        store
            .record_mic_volume_originals(&[mic_shared.clone(), mic_disk_only.clone()])
            .unwrap();
        store
            .record_default_recording_device(defaults.clone())
            .unwrap();
        store.record_apo_config(&mem_apo).unwrap();
        store.record_apo_config(&disk_apo).unwrap();

        let state = MicBoostState::default();
        state.attach_restore_store(store.clone());
        {
            let mut inner = state.0.lock().unwrap();
            inner.boosted = true;
            inner.original_volume = Some(0.55);
            inner.virtual_mic_switched = true;
            inner.original_device_volumes = vec![mic_shared, mic_mem_only];
            inner.original_defaults = Some(defaults);
            inner.apo_active = true;
            inner.apo_config_path = Some(PathBuf::from(&mem_apo));
        }

        let mut mock = MockMicRestoreBackend::default();
        state.restore_on_exit_with(&mut mock).unwrap();

        assert_eq!(mock.restored_apo.len(), 2);
        assert!(mock.restored_apo.contains(&mem_apo));
        assert!(mock.restored_apo.contains(&disk_apo));
        assert_eq!(mock.restored_default, vec!["mic-console".to_string()]);
        assert_eq!(mock.restored_mic.len(), 3);
        assert!(mock.restored_mic.iter().any(|(id, _, _)| id == "mic-shared"));
        assert!(mock.restored_mic.iter().any(|(id, _, _)| id == "mic-mem"));
        assert!(mock.restored_mic.iter().any(|(id, _, _)| id == "mic-disk"));
        assert!(!store.path().exists(), "全部还原成功后应删除磁盘状态文件");
        assert!(state.begin_change().is_err(), "退出后必须阻止迟到写入");

        {
            let inner = state.0.lock().unwrap();
            assert!(!inner.boosted);
            assert!(inner.original_volume.is_none());
            assert!(!inner.virtual_mic_switched);
            assert!(!inner.apo_active);
            assert!(inner.original_device_volumes.is_empty());
            assert!(inner.original_defaults.is_none());
        }

        // Repeated exit call must be idempotent (no duplicate backend calls).
        state.restore_on_exit_with(&mut mock).unwrap();
        assert_eq!(mock.restored_apo.len(), 2);
        assert_eq!(mock.restored_default.len(), 1);
        assert_eq!(mock.restored_mic.len(), 3);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn restore_on_exit_keeps_failed_items_on_disk_for_next_startup() {
        let dir = temp_test_dir("partial_fail");
        let mut store = crate::system_restore::SystemRestoreStore::new(&dir);
        let apo_ok = store.add_mock_install("apo_ok");
        let apo_fail = store.add_mock_install("apo_fail");

        store
            .record_mic_volume_originals(&[
                crate::system_restore::SavedMicVolumeRecord {
                    device_id: "mic-ok".into(),
                    device_name: Some("Online Mic".into()),
                    original_volume: 0.65,
                    original_mute: false,
                },
                crate::system_restore::SavedMicVolumeRecord {
                    device_id: "mic-fail".into(),
                    device_name: Some("Unplugged Mic".into()),
                    original_volume: 0.35,
                    original_mute: true,
                },
            ])
            .unwrap();
        store
            .record_default_recording_device(crate::system_restore::SavedDefaultRecordingDevice {
                console_device_id: "mic-default-fail".into(),
                console_device_name: Some("Unplugged Default".into()),
                multimedia_device_id: Some("mic-default-fail".into()),
                comm_device_id: Some("mic-default-fail".into()),
                comm_device_name: Some("Unplugged Default".into()),
            })
            .unwrap();
        store.record_apo_config(&apo_ok).unwrap();
        store.record_apo_config(&apo_fail).unwrap();

        let state = MicBoostState::default();
        state.attach_restore_store(store.clone());

        let mut mock = MockMicRestoreBackend::default();
        mock.fail_mic.insert("mic-fail".into());
        mock.fail_default_device = true;
        mock.fail_apo.insert(apo_fail.clone());

        assert!(state.restore_on_exit_with(&mut mock).is_err());

        let remaining = store.load_checked().unwrap().unwrap();
        assert!(!remaining.mic_volumes.contains_key("mic-ok"));
        assert!(remaining.mic_volumes.contains_key("mic-fail"));
        assert!(remaining.default_recording_device.is_some());
        assert!(!remaining.apo_configs.contains_key(&apo_ok));
        assert!(remaining.apo_configs.contains_key(&apo_fail));

        // Simulate next startup recovery after devices/files become available again.
        mock.fail_mic.clear();
        mock.fail_default_device = false;
        mock.fail_apo.clear();
        let report = crate::system_restore::startup_recover_if_primary(true, &store, &mut mock)
            .unwrap();
        assert!(!report.has_issues);
        assert_eq!(report.restored_count, 3);
        assert_eq!(report.remaining_count, 0);
        assert!(!store.path().exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn restore_on_exit_strips_temp_apo_file_without_touching_user_lines() {
        let dir = temp_test_dir("temp_apo");
        let mut store = crate::system_restore::SystemRestoreStore::new(&dir);
        let cfg_path_str = store.add_mock_install("EqualizerAPO");
        let cfg_path = PathBuf::from(&cfg_path_str);

        let orig = "Preamp: -4 dB\r\nFilter: ON PK Fc 1000 Hz Gain 2 dB Q 1\r\n";
        let block = build_apo_bolin_block(&ApoBolinParams {
            device_id: "{0.0.1.00000000}.{12435678-1234-4567-8000-000000000001}".into(),
            device_name: "麦克风 (Realtek USB Audio)".into(),
            gain_db: 24.0,
            bass_db: 8.0,
            scream_db: 4.0,
            russian_mode: false,
            voice_profile: "default".into(),
        })
        .unwrap();
        let merged = upsert_apo_bolin_block(orig, &block).unwrap();
        std::fs::write(&cfg_path, &merged).unwrap();
        store.record_apo_config(&cfg_path_str).unwrap();

        let state = MicBoostState::default();
        state.attach_restore_store(store.clone());
        {
            let mut inner = state.0.lock().unwrap();
            inner.apo_active = true;
            inner.apo_config_path = Some(cfg_path.clone());
        }

        let mut mock = MockMicRestoreBackend {
            use_real_apo_file_restore: true,
            ..Default::default()
        };
        state.restore_on_exit_with(&mut mock).unwrap();

        assert_eq!(std::fs::read_to_string(&cfg_path).unwrap(), orig);
        assert!(!store.path().exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn restore_on_exit_preserves_corrupted_state_file_and_survives_poisoned_locks() {
        let dir = temp_test_dir("corrupted_poisoned");
        let store = crate::system_restore::SystemRestoreStore::new(&dir);
        let broken = "{ broken json ::: must not be overwritten";
        std::fs::write(store.path(), broken).unwrap();

        let state = MicBoostState::default();
        state.attach_restore_store(store.clone());
        let mem_apo = dir.join("mem_apo.txt").to_string_lossy().to_string();
        {
            let mut inner = state.0.lock().unwrap();
            inner.original_device_volumes.push(crate::system_restore::SavedMicVolumeRecord {
                device_id: "mic-poison".into(),
                device_name: Some("Poison Mic".into()),
                original_volume: 0.50,
                original_mute: false,
            });
            inner.apo_active = true;
            inner.apo_config_path = Some(PathBuf::from(&mem_apo));
        }

        // Poison both mutexes via panicking worker threads.
        let s0 = state.clone();
        let _ = std::thread::spawn(move || {
            let _guard = s0.0.lock().unwrap();
            panic!("intentional poison of inner lock");
        })
        .join();
        let s1 = state.clone();
        let _ = std::thread::spawn(move || {
            let _guard = s1.1.lock().unwrap();
            panic!("intentional poison of closing lock");
        })
        .join();

        let mut mock = MockMicRestoreBackend::default();
        assert!(state.restore_on_exit_with(&mut mock).is_err());

        assert!(mock.restored_apo.is_empty(), "缓存路径不能授权清理损坏的记录");
        assert_eq!(mock.restored_mic, vec![("mic-poison".into(), 0.50, false)]);
        assert_eq!(std::fs::read_to_string(store.path()).unwrap(), broken);
        assert!(state.begin_change().is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn restore_on_exit_lock_order_has_no_deadlock_with_concurrent_change() {
        let state = MicBoostState::default();
        let worker_state = state.clone();
        let (tx, rx) = std::sync::mpsc::channel();

        let handle = std::thread::spawn(move || {
            let _change = worker_state.begin_change().unwrap();
            tx.send(()).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(20));
            let mut inner = worker_state.0.lock().unwrap();
            inner.boosted = true;
            inner.original_device_volumes.push(crate::system_restore::SavedMicVolumeRecord {
                device_id: "mic-race".into(),
                device_name: Some("Race Mic".into()),
                original_volume: 0.60,
                original_mute: false,
            });
        });

        rx.recv().unwrap();
        let mut mock = MockMicRestoreBackend::default();
        state.restore_on_exit_with(&mut mock).unwrap();
        handle.join().unwrap();

        assert_eq!(mock.restored_mic, vec![("mic-race".into(), 0.60, false)]);
        assert!(state.begin_change().is_err());
    }
}

#[cfg(test)]
mod mic_timeout_tests {
    use super::*;
    use std::process::Command;
    use std::time::{Duration, Instant};

    #[cfg(unix)]
    fn shell_cmd(script: &str) -> Command {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", script]);
        cmd
    }

    #[cfg(windows)]
    fn shell_cmd(script: &str) -> Command {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new("powershell.exe");
        cmd.creation_flags(0x0800_0000)
            .args(["-NoProfile", "-NonInteractive", "-Command", script]);
        cmd
    }

    #[test]
    fn bounded_runner_captures_normal_stdout() {
        #[cfg(unix)]
        let mut cmd = shell_cmd("printf 'ok-mic-state'");
        #[cfg(windows)]
        let mut cmd = shell_cmd("[Console]::Out.Write('ok-mic-state')");

        let out = run_command_with_timeout(
            &mut cmd,
            Duration::from_secs(5),
            MIC_PS_MAX_STDOUT_BYTES,
            MIC_PS_MAX_STDERR_BYTES,
            Duration::from_millis(500),
        )
        .unwrap();
        assert!(out.status.success());
        assert_eq!(String::from_utf8_lossy(&out.stdout), "ok-mic-state");
        assert!(!out.stdout_truncated);
        assert!(!out.stderr_truncated);
        assert!(!out.stdout_incomplete);
        assert!(!out.stderr_incomplete);
    }

    #[test]
    fn bounded_runner_reports_nonzero_exit_and_stderr() {
        #[cfg(unix)]
        let mut cmd = shell_cmd("echo 'mock-err' >&2; exit 7");
        #[cfg(windows)]
        let mut cmd = shell_cmd("[Console]::Error.WriteLine('mock-err'); exit 7");

        let out = run_command_with_timeout(
            &mut cmd,
            Duration::from_secs(5),
            MIC_PS_MAX_STDOUT_BYTES,
            MIC_PS_MAX_STDERR_BYTES,
            Duration::from_millis(500),
        )
        .unwrap();
        assert!(!out.status.success());
        assert!(String::from_utf8_lossy(&out.stderr).contains("mock-err"));
    }

    #[test]
    fn bounded_runner_kills_hanging_child_on_timeout() {
        #[cfg(unix)]
        let mut cmd = shell_cmd("sleep 10");
        #[cfg(windows)]
        let mut cmd = shell_cmd("Start-Sleep -Seconds 10");

        let started = Instant::now();
        let err = run_command_with_timeout(
            &mut cmd,
            Duration::from_millis(200),
            MIC_PS_MAX_STDOUT_BYTES,
            MIC_PS_MAX_STDERR_BYTES,
            Duration::from_millis(200),
        )
        .unwrap_err();
        assert!(err.contains("超时"), "unexpected error: {err}");
        assert!(
            started.elapsed() < Duration::from_secs(3),
            "timeout took too long: {:?}",
            started.elapsed()
        );
    }

    #[test]
    fn bounded_runner_drains_large_concurrent_stdout_and_stderr_without_deadlock() {
        #[cfg(unix)]
        let mut cmd = shell_cmd(
            "i=0; while [ $i -lt 512 ]; do printf '%01024d' 0; printf '%01024d' 1 >&2; i=$((i+1)); done",
        );
        #[cfg(windows)]
        let mut cmd = shell_cmd(
            "$o = '0' * 1024; $e = '1' * 1024; 1..512 | ForEach-Object { [Console]::Out.Write($o); [Console]::Error.Write($e) }",
        );

        let out = run_command_with_timeout(
            &mut cmd,
            Duration::from_secs(10),
            MIC_PS_MAX_STDOUT_BYTES,
            MIC_PS_MAX_STDERR_BYTES,
            Duration::from_millis(500),
        )
        .unwrap();
        assert!(out.status.success());
        assert!(out.stdout_truncated);
        assert!(out.stderr_truncated);
        assert_eq!(out.stdout.len(), MIC_PS_MAX_STDOUT_BYTES);
        assert_eq!(out.stderr.len(), MIC_PS_MAX_STDERR_BYTES);
        assert!(!out.stdout_incomplete);
        assert!(!out.stderr_incomplete);
    }

    #[cfg(unix)]
    #[test]
    fn bounded_runner_does_not_hang_when_grandchild_inherits_pipes() {
        let mut cmd = shell_cmd("(sleep 2) & exit 0");
        let started = Instant::now();
        let out = run_command_with_timeout(
            &mut cmd,
            Duration::from_secs(2),
            MIC_PS_MAX_STDOUT_BYTES,
            MIC_PS_MAX_STDERR_BYTES,
            Duration::from_millis(150),
        )
        .unwrap();
        assert!(out.status.success());
        assert!(
            out.stdout_incomplete || out.stderr_incomplete,
            "surviving grandchild should trigger incomplete pipe drain flag"
        );
        assert!(
            started.elapsed() < Duration::from_millis(1500),
            "drain hung waiting on grandchild pipe: {:?}",
            started.elapsed()
        );
    }

    struct FailingReader;

    impl std::io::Read for FailingReader {
        fn read(&mut self, _buf: &mut [u8]) -> std::io::Result<usize> {
            Err(std::io::Error::new(std::io::ErrorKind::BrokenPipe, "synthetic read failure"))
        }
    }

    #[test]
    fn bounded_pipe_reader_propagates_read_error() {
        let rx = spawn_bounded_pipe_reader(FailingReader, 1024);
        let (bytes, truncated, read_error) = rx.recv_timeout(Duration::from_secs(1)).unwrap();
        assert!(bytes.is_empty());
        assert!(!truncated);
        assert!(read_error, "pipe read error must never be treated as clean EOF");
    }

    #[test]
    fn format_timeout_error_requires_confirmed_reap_before_claiming_terminated() {
        let confirmed = format_mic_timeout_error(Duration::from_secs(15), None, true, None);
        assert!(confirmed.contains("已终止并回收子进程"));
        assert!(!confirmed.contains("未确认"));

        let unconfirmed_timeout =
            format_mic_timeout_error(Duration::from_secs(15), None, false, None);
        assert!(unconfirmed_timeout.contains("终止或回收未确认"));
        assert!(!unconfirmed_timeout.contains("已终止并回收"));

        let kill_err = std::io::Error::new(std::io::ErrorKind::PermissionDenied, "access denied");
        let reap_err = std::io::Error::new(std::io::ErrorKind::Other, "wait failed");
        let unconfirmed_both = format_mic_timeout_error(
            Duration::from_secs(15),
            Some(&kill_err),
            false,
            Some(&reap_err),
        );
        assert!(unconfirmed_both.contains("终止或回收未确认"));
        assert!(unconfirmed_both.contains("access denied"));
        assert!(unconfirmed_both.contains("wait failed"));
    }

    #[test]
    fn finalize_mic_ps_output_rejects_any_pipe_error_or_incomplete() {
        #[cfg(unix)]
        let ok_status = shell_cmd("exit 0").status().unwrap();
        #[cfg(windows)]
        let ok_status = shell_cmd("exit 0").status().unwrap();

        let base = BoundedMicOutput {
            status: ok_status,
            stdout: b"ok".to_vec(),
            stderr: Vec::new(),
            stdout_truncated: false,
            stderr_truncated: false,
            stdout_incomplete: false,
            stderr_incomplete: false,
            stdout_read_error: false,
            stderr_read_error: false,
        };
        assert_eq!(finalize_mic_ps_output(&base).unwrap(), "ok");

        for mut case in [
            BoundedMicOutput { stdout_truncated: true, ..base.clone() },
            BoundedMicOutput { stdout_incomplete: true, ..base.clone() },
            BoundedMicOutput { stdout_read_error: true, ..base.clone() },
            BoundedMicOutput { stderr_incomplete: true, ..base.clone() },
            BoundedMicOutput { stderr_read_error: true, ..base.clone() },
        ] {
            let _ = &mut case;
            assert!(finalize_mic_ps_output(&case).is_err());
        }
    }
}
