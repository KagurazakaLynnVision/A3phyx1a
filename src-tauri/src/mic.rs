// Zero-injection Windows microphone controller:
// 1. Official CoreAudio COM volume/mute boost (eConsole + eCommunications) with restore on exit.
// 2. Equalizer APO config.txt fenced-block hot-reload (strictly scoped via `Device:` so headphones are never boosted).
// 3. Optional real virtual-cable (VB-Cable / VoiceMeeter) default recording endpoint switch via IPolicyConfig, restoring on stop/exit.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub const APO_BEGIN: &str = "# >>> XiaoShuiGuaiLab Bolin";
pub const APO_END: &str = "# <<< XiaoShuiGuaiLab Bolin";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApoBolinParams {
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
    pub virtual_mic_name: Option<String>,
    pub virtual_mic_switched: bool,
    pub apo_installed: bool,
    pub apo_config_path: Option<String>,
    pub apo_active: bool,
    pub last_error: Option<String>,
}

#[derive(Clone, Default)]
pub struct MicBoostState(Arc<Mutex<Inner>>);

#[derive(Default)]
struct Inner {
    boosted: bool,
    original_volume: Option<f32>,
    original_mute: Option<bool>,
    original_comm_volume: Option<f32>,
    original_comm_mute: Option<bool>,
    original_device_volumes: Vec<crate::system_restore::SavedMicVolumeRecord>,
    virtual_mic_switched: bool,
    original_default_console_id: Option<String>,
    original_default_comm_id: Option<String>,
    apo_active: bool,
    apo_config_path: Option<PathBuf>,
    cached_default_mic_name: Option<String>,
    cached_default_mic_id: Option<String>,
    cached_virtual_mic_name: Option<String>,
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
    if !params.gain_db.is_finite() || !params.bass_db.is_finite() || !params.scream_db.is_finite() {
        return Err("Equalizer APO 参数包含非法数值".into());
    }
    let gain = params.gain_db.clamp(0.0, 48.0);
    let bass = params.bass_db.clamp(0.0, 24.0);
    let scream = params.scream_db.clamp(0.0, 18.0);

    let mut lines = vec![
        APO_BEGIN.to_string(),
        format!("Device: {}", dev),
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

pub(crate) fn strip_apo_bolin_block(existing: &str) -> String {
    let newline = if existing.contains("\r\n") { "\r\n" } else { "\n" };
    let mut kept: Vec<&str> = Vec::new();
    let mut in_block = false;
    for line in existing.lines() {
        let trimmed = line.trim();
        if trimmed == APO_BEGIN {
            in_block = true;
            continue;
        }
        if trimmed == APO_END {
            in_block = false;
            continue;
        }
        if !in_block {
            kept.push(line);
        }
    }
    while kept.last().map(|l| l.trim().is_empty()).unwrap_or(false) {
        kept.pop();
    }
    if kept.is_empty() {
        String::new()
    } else {
        format!("{}{}", kept.join(newline), newline)
    }
}

pub(crate) fn upsert_apo_bolin_block(existing: &str, block: &str) -> String {
    let base = strip_apo_bolin_block(existing);
    let newline = if existing.contains("\r\n") || existing.is_empty() {
        "\r\n"
    } else {
        "\n"
    };
    let norm_block = block.replace("\r\n", "\n").replace('\n', newline);
    if base.is_empty() {
        format!("{}{}", norm_block, newline)
    } else {
        format!("{}{}{}{}", base, newline, norm_block, newline)
    }
}

fn atomic_write_text(path: &Path, content: &str) -> Result<(), String> {
    use std::fs::{self, OpenOptions};
    use std::io::Write;
    let parent = path
        .parent()
        .ok_or_else(|| format!("无法解析目录：{}", path.display()))?;
    let tmp = parent.join(format!(".bolin_apo.tmp.{}", std::process::id()));
    let mut f = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&tmp)
        .map_err(|e| format!("无法写入 Equalizer APO 配置（请给 config 目录写权限或以管理员运行）：{}", e))?;
    if let Err(e) = f.write_all(content.as_bytes()).and_then(|_| f.sync_all()) {
        drop(f);
        let _ = fs::remove_file(&tmp);
        return Err(format!("写入 Equalizer APO 配置失败：{}", e));
    }
    drop(f);
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("替换 Equalizer APO 配置失败：{}", e)
    })
}

fn detect_apo_config_path() -> Option<PathBuf> {
    #[cfg(not(windows))]
    {
        None
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(pf) = std::env::var("ProgramFiles") {
            candidates.push(PathBuf::from(pf).join("EqualizerAPO").join("config").join("config.txt"));
        }
        candidates.push(PathBuf::from(r"C:\Program Files\EqualizerAPO\config\config.txt"));
        if let Ok(out) = std::process::Command::new("reg.exe")
            .creation_flags(0x0800_0000)
            .args(["query", r"HKLM\SOFTWARE\EqualizerAPO", "/v", "InstallPath"])
            .output()
        {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                for line in text.lines() {
                    if let Some(idx) = line.find("REG_SZ") {
                        let path = line[idx + 6..].trim();
                        if !path.is_empty() {
                            candidates.insert(0, PathBuf::from(path).join("config").join("config.txt"));
                        }
                    }
                }
            }
        }
        candidates.into_iter().find(|p| p.is_file())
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

  private static bool IsRealVirtual(string name) {
    string lower = (name ?? "").ToLowerInvariant();
    string[] bad = { "todesk", "sunshine", "parsec", "remote audio", "steam streaming", "nvidia", "amd streaming", "oculus", "virtual desktop" };
    foreach (var b in bad) {
      if (lower.Contains(b)) return false;
    }
    return lower.Contains("cable output") || lower.Contains("vb-audio") || (lower.Contains("voicemeeter") && lower.Contains("output")) || lower.Contains("virtual audio cable");
  }

  private static string FindVirtualCapture() {
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
    IMMDeviceCollection col;
    if (enumerator.EnumAudioEndpoints(1, 1, out col) != 0 || col == null) return "";
    uint count = 0;
    col.GetCount(out count);
    for (uint i = 0; i < count; i++) {
      IMMDevice dev;
      if (col.Item(i, out dev) == 0 && dev != null) {
        string name = GetFriendlyName(dev);
        if (IsRealVirtual(name)) {
          return GetDeviceId(dev) + "|" + name;
        }
      }
    }
    return "";
  }

  public static string ReadState() {
    string c = FormatRole(0);
    string comm = "";
    try { comm = FormatRole(2); } catch { comm = ""; }
    string vc = "";
    try { vc = FindVirtualCapture(); } catch { vc = ""; }
    return c + ";" + comm + ";" + vc;
  }

  public static void WriteState(float level, bool mute) {
    if (level < 0f) level = 0f;
    if (level > 1f) level = 1f;
    Guid empty = Guid.Empty;
    var volConsole = GetVol(GetDefaultDevice(0));
    Marshal.ThrowExceptionForHR(volConsole.SetMasterVolumeLevelScalar(level, ref empty));
    Marshal.ThrowExceptionForHR(volConsole.SetMute(mute, ref empty));
    try {
      var volComm = GetVol(GetDefaultDevice(2));
      volComm.SetMasterVolumeLevelScalar(level, ref empty);
      volComm.SetMute(mute, ref empty);
    } catch {}
  }

  public static void RestoreState(float level0, bool mute0, bool hasComm, float level2, bool mute2) {
    if (level0 < 0f) level0 = 0f;
    if (level0 > 1f) level0 = 1f;
    Guid empty = Guid.Empty;
    var volConsole = GetVol(GetDefaultDevice(0));
    Marshal.ThrowExceptionForHR(volConsole.SetMasterVolumeLevelScalar(level0, ref empty));
    Marshal.ThrowExceptionForHR(volConsole.SetMute(mute0, ref empty));
    if (hasComm) {
      if (level2 < 0f) level2 = 0f;
      if (level2 > 1f) level2 = 1f;
      try {
        var volComm = GetVol(GetDefaultDevice(2));
        volComm.SetMasterVolumeLevelScalar(level2, ref empty);
        volComm.SetMute(mute2, ref empty);
      } catch {}
    }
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
    if (string.IsNullOrWhiteSpace(deviceId)) return;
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

#[cfg(windows)]
fn run_mic_ps(action_script: &str) -> Result<String, String> {
    let out = audio_ps_command(CORE_AUDIO_CS, action_script)
        .output()
        .map_err(|e| format!("调用系统音频控制失败：{}", e))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("麦克风控制失败：{}", err.trim()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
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

#[cfg(windows)]
struct RawRoleInfo {
    level: f32,
    mute: bool,
    id: String,
    name: String,
}

#[cfg(windows)]
struct RawMicSnapshot {
    console: RawRoleInfo,
    comm: Option<RawRoleInfo>,
    virtual_capture: Option<(String, String)>,
}

#[cfg(windows)]
fn parse_role_info(text: &str) -> Result<RawRoleInfo, String> {
    let parts: Vec<&str> = text.split('|').collect();
    if parts.len() < 2 {
        return Err(format!("无法解析麦克风状态：{}", text));
    }
    let level = parts[0]
        .trim()
        .parse::<f32>()
        .map_err(|_| format!("无效音量值：{}", parts[0]))?
        .clamp(0.0, 1.0);
    Ok(RawRoleInfo {
        level,
        mute: parts[1].trim() == "1",
        id: parts.get(2).map(|s| s.trim().to_string()).unwrap_or_default(),
        name: parts.get(3).map(|s| s.trim().to_string()).unwrap_or_default(),
    })
}

#[cfg(windows)]
fn parse_snapshot(text: &str) -> Result<RawMicSnapshot, String> {
    let line = text.lines().last().unwrap_or(text).trim();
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
    })
}

#[cfg(windows)]
fn read_raw_snapshot() -> Result<RawMicSnapshot, String> {
    parse_snapshot(&run_mic_ps("[BolinMic]::ReadState()")?)
}

#[cfg(windows)]
fn write_raw_mic(level: f32, mute: bool) -> Result<RawMicSnapshot, String> {
    let safe = level.clamp(0.0, 1.0);
    let cmd = format!(
        "[BolinMic]::WriteState([single]{:.4}, ${}); [BolinMic]::ReadState()",
        safe,
        if mute { "true" } else { "false" }
    );
    parse_snapshot(&run_mic_ps(&cmd)?)
}

#[cfg(windows)]
fn restore_raw_mic(
    console: (f32, bool),
    comm: Option<(f32, bool)>,
) -> Result<RawMicSnapshot, String> {
    let (lvl0, mute0) = (console.0.clamp(0.0, 1.0), console.1);
    let (has_comm, lvl2, mute2) = match comm {
        Some((l, m)) => (true, l.clamp(0.0, 1.0), m),
        None => (false, lvl0, mute0),
    };
    let cmd = format!(
        "[BolinMic]::RestoreState([single]{:.4}, ${}, ${}, [single]{:.4}, ${}); [BolinMic]::ReadState()",
        lvl0,
        if mute0 { "true" } else { "false" },
        if has_comm { "true" } else { "false" },
        lvl2,
        if mute2 { "true" } else { "false" }
    );
    parse_snapshot(&run_mic_ps(&cmd)?)
}

#[cfg(windows)]
fn set_default_endpoints(console_id: &str, comm_id: Option<&str>) -> Result<(), String> {
    let c = ps_single_quote(console_id);
    let m = ps_single_quote(comm_id.unwrap_or(console_id));
    let cmd = format!(
        "[BolinMic]::SetDefaultEndpoint({}, 0); [BolinMic]::SetDefaultEndpoint({}, 1); [BolinMic]::SetDefaultEndpoint({}, 2);",
        c, c, m
    );
    run_mic_ps(&cmd)?;
    Ok(())
}

#[cfg(windows)]
pub(crate) fn restore_mic_volume_by_id(device_id: &str, level: f32, mute: bool) -> Result<(), String> {
    let safe = level.clamp(0.0, 1.0);
    let id = ps_single_quote(device_id);
    let cmd = format!(
        "[BolinMic]::RestoreDeviceVolume({}, [single]{:.4}, ${})",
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
    console_id: &str,
    comm_id: Option<&str>,
) -> Result<(), String> {
    set_default_endpoints(console_id, comm_id)
}

pub(crate) fn restore_apo_config_file(config_path: &str) -> Result<(), String> {
    let path = Path::new(config_path);
    if !path.exists() {
        return Ok(());
    }
    let existing = std::fs::read_to_string(path)
        .map_err(|e| format!("读取 Equalizer APO 配置失败（{}）：{}", config_path, e))?;
    if existing.contains(APO_BEGIN) {
        let cleaned = strip_apo_bolin_block(&existing);
        atomic_write_text(path, &cleaned)?;
    }
    Ok(())
}

#[cfg(not(windows))]
struct RawRoleInfo {
    level: f32,
    mute: bool,
    id: String,
    name: String,
}

#[cfg(not(windows))]
struct RawMicSnapshot {
    console: RawRoleInfo,
    #[allow(dead_code)]
    comm: Option<RawRoleInfo>,
    virtual_capture: Option<(String, String)>,
}

#[cfg(not(windows))]
fn read_raw_snapshot() -> Result<RawMicSnapshot, String> {
    Err("系统麦克风控制仅支持 Windows 桌面版".into())
}

#[cfg(not(windows))]
fn write_raw_mic(_: f32, _: bool) -> Result<RawMicSnapshot, String> {
    Err("系统麦克风控制仅支持 Windows 桌面版".into())
}

#[cfg(not(windows))]
fn restore_raw_mic(_: (f32, bool), _: Option<(f32, bool)>) -> Result<RawMicSnapshot, String> {
    Err("系统麦克风控制仅支持 Windows 桌面版".into())
}

#[cfg(not(windows))]
fn set_default_endpoints(_: &str, _: Option<&str>) -> Result<(), String> {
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

impl MicBoostState {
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
        inner.cached_virtual_mic_name = snap.virtual_capture.as_ref().map(|(_, n)| n.clone());
    }

    fn snapshot(&self, raw: Option<RawMicSnapshot>) -> MicStatus {
        let mut inner = self.0.lock().unwrap();
        if let Some(ref snap) = raw {
            Self::cache_snapshot_locked(&mut inner, snap);
        }
        if inner.apo_config_path.is_none() {
            inner.apo_config_path = detect_apo_config_path();
        }
        let apo_path = inner.apo_config_path.clone();
        let apo_installed = apo_path.as_ref().map(|p| p.is_file()).unwrap_or(false);
        MicStatus {
            supported: cfg!(windows),
            boosted: inner.boosted,
            volume_percent: inner.cached_volume_percent,
            muted: inner.cached_muted,
            original_percent: inner.original_volume.map(|v| (v * 100.0).round() as u32),
            default_mic_name: inner.cached_default_mic_name.clone(),
            default_mic_id: inner.cached_default_mic_id.clone(),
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
        let raw = if cfg!(windows) {
            read_raw_snapshot().ok()
        } else {
            None
        };
        self.snapshot(raw)
    }

    pub fn set_boost(&self, enable: bool) -> Result<MicStatus, String> {
        if !cfg!(windows) {
            return Err("系统麦克风音量控制仅支持 Windows 桌面版。".into());
        }
        let mut inner = self.0.lock().unwrap();
        let after = if enable {
            let snap = read_raw_snapshot().map_err(|e| {
                inner.last_error = Some(e.clone());
                e
            })?;
            let mut records = Vec::new();
            if !snap.console.id.is_empty() {
                records.push(crate::system_restore::SavedMicVolumeRecord {
                    device_id: snap.console.id.clone(),
                    device_name: (!snap.console.name.is_empty()).then(|| snap.console.name.clone()),
                    original_volume: snap.console.level,
                    original_mute: snap.console.mute,
                });
            }
            if let Some(ref comm) = snap.comm {
                if !comm.id.is_empty() && comm.id != snap.console.id {
                    records.push(crate::system_restore::SavedMicVolumeRecord {
                        device_id: comm.id.clone(),
                        device_name: (!comm.name.is_empty()).then(|| comm.name.clone()),
                        original_volume: comm.level,
                        original_mute: comm.mute,
                    });
                }
            }
            // Persist original mic volume & mute by device ID BEFORE modifying system settings.
            // If disk write fails or state file is corrupted, abort without touching mic volume.
            if let Some(ref store) = inner.restore_store {
                store.record_mic_volume_originals(&records).map_err(|e| {
                    inner.last_error = Some(e.clone());
                    e
                })?;
            }
            if inner.original_volume.is_none() {
                inner.original_volume = Some(snap.console.level);
                inner.original_mute = Some(snap.console.mute);
                inner.original_comm_volume = snap.comm.as_ref().map(|c| c.level);
                inner.original_comm_mute = snap.comm.as_ref().map(|c| c.mute);
            }
            for rec in records {
                if !inner
                    .original_device_volumes
                    .iter()
                    .any(|existing| existing.device_id == rec.device_id)
                {
                    inner.original_device_volumes.push(rec);
                }
            }
            let res = write_raw_mic(1.0, false).map_err(|e| {
                inner.last_error = Some(e.clone());
                e
            })?;
            inner.boosted = true;
            inner.last_error = None;
            Some(res)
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
                        let _ = store.clear_mic_volumes(&succeeded_ids);
                    }
                }
                inner.original_device_volumes = remaining.clone();
                if remaining.is_empty() {
                    inner.original_volume = None;
                    inner.original_mute = None;
                    inner.original_comm_volume = None;
                    inner.original_comm_mute = None;
                    inner.boosted = false;
                    inner.last_error = None;
                } else {
                    let msg = format!("部分麦克风还原失败，已保留磁盘记录：{}", errors.join("；"));
                    inner.last_error = Some(msg.clone());
                    return Err(msg);
                }
                read_raw_snapshot().ok()
            } else if let Some(orig) = inner.original_volume.take() {
                let orig_mute = inner.original_mute.take().unwrap_or(false);
                let comm_orig = inner
                    .original_comm_volume
                    .take()
                    .map(|l| (l, inner.original_comm_mute.take().unwrap_or(false)));
                let res = Some(restore_raw_mic((orig, orig_mute), comm_orig).map_err(|e| {
                    inner.last_error = Some(e.clone());
                    e
                })?);
                inner.boosted = false;
                inner.last_error = None;
                res
            } else {
                inner.original_comm_volume = None;
                inner.original_comm_mute = None;
                inner.boosted = false;
                inner.last_error = None;
                read_raw_snapshot().ok()
            }
        };
        drop(inner);
        Ok(self.snapshot(after))
    }

    pub fn apply_apo(&self, mut params: ApoBolinParams) -> Result<MicStatus, String> {
        if !cfg!(windows) {
            return Err("Equalizer APO 热更新仅支持 Windows 桌面版。".into());
        }
        // Fast path: reuse cached path & device name so slider drags / preset clicks write in <1ms with zero PowerShell spawn.
        let (cached_path, cached_name, restore_store) = {
            let inner = self.0.lock().unwrap();
            (
                inner.apo_config_path.clone(),
                inner.cached_default_mic_name.clone(),
                inner.restore_store.clone(),
            )
        };
        let cfg_path = cached_path
            .filter(|p| p.is_file())
            .or_else(detect_apo_config_path)
            .ok_or_else(|| "未检测到 Equalizer APO（请先安装并挂载到你的物理麦克风）。".to_string())?;

        let mut fresh_snap: Option<RawMicSnapshot> = None;
        if params.device_name.trim().is_empty() {
            if let Some(name) = cached_name.filter(|n| !is_real_virtual_capture_name(n)) {
                params.device_name = name;
            } else {
                fresh_snap = read_raw_snapshot().ok();
                if let Some(ref snap) = fresh_snap {
                    if !snap.console.name.is_empty() && !is_real_virtual_capture_name(&snap.console.name) {
                        params.device_name = snap.console.name.clone();
                    }
                }
            }
        }
        if is_real_virtual_capture_name(&params.device_name) {
            return Err("目标设备是虚拟声卡，为避免双重叠加请直接选择物理麦克风。".into());
        }
        let block = build_apo_bolin_block(&params)?;
        let cfg_path_str = cfg_path.to_string_lossy().to_string();
        // Persist Equalizer APO path BEFORE modifying config.txt.
        if let Some(ref store) = restore_store {
            store.record_apo_config(&cfg_path_str)?;
        }
        let existing = std::fs::read_to_string(&cfg_path).unwrap_or_default();
        let next = upsert_apo_bolin_block(&existing, &block);
        atomic_write_text(&cfg_path, &next)?;
        {
            let mut inner = self.0.lock().unwrap();
            inner.apo_active = true;
            inner.apo_config_path = Some(cfg_path);
            inner.last_error = None;
        }
        Ok(self.snapshot(fresh_snap))
    }

    pub fn clear_apo(&self) -> Result<MicStatus, String> {
        if !cfg!(windows) {
            return Ok(self.snapshot(None));
        }
        let (cached_path, restore_store) = {
            let inner = self.0.lock().unwrap();
            (inner.apo_config_path.clone(), inner.restore_store.clone())
        };
        let mut paths: Vec<String> = Vec::new();
        if let Some(p) = cached_path.or_else(detect_apo_config_path) {
            paths.push(p.to_string_lossy().to_string());
        }
        if let Some(ref store) = restore_store {
            match store.load_checked() {
                Ok(Some(persisted)) => {
                    for k in persisted.apo_configs.keys() {
                        if !paths.contains(k) {
                            paths.push(k.clone());
                        }
                    }
                }
                Ok(None) => {}
                Err(corrupted) => {
                    let msg = corrupted.to_user_message();
                    self.0.lock().unwrap().last_error = Some(msg.clone());
                    return Err(msg);
                }
            }
        }

        for path_str in paths {
            if let Err(err) = restore_apo_config_file(&path_str) {
                let steps = crate::system_restore::manual_steps_apo(
                    &crate::system_restore::SavedApoRecord {
                        config_path: path_str.clone(),
                    },
                );
                let msg = format!("{}。已保留磁盘还原记录；{}", err, steps);
                self.0.lock().unwrap().last_error = Some(msg.clone());
                return Err(msg);
            }
            if let Some(ref store) = restore_store {
                let _ = store.clear_apo_config(&path_str);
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

    pub fn switch_default_to_virtual(&self, enable: bool) -> Result<MicStatus, String> {
        if !cfg!(windows) {
            return Err("切换系统默认麦克风仅支持 Windows 桌面版。".into());
        }
        let restore_store = self.0.lock().unwrap().restore_store.clone();
        let after = if enable {
            let snap = read_raw_snapshot()?;
            let (vc_id, _) = snap
                .virtual_capture
                .clone()
                .ok_or_else(|| "未检测到真实的 VB-Cable / VoiceMeeter 录音设备（已自动排除 ToDesk 等伪虚拟声卡）。".to_string())?;
            if !snap.console.id.is_empty() && snap.console.id != vc_id {
                let rec = crate::system_restore::SavedDefaultRecordingDevice {
                    console_device_id: snap.console.id.clone(),
                    console_device_name: (!snap.console.name.is_empty())
                        .then(|| snap.console.name.clone()),
                    comm_device_id: snap
                        .comm
                        .as_ref()
                        .map(|c| c.id.clone())
                        .filter(|id| !id.is_empty() && id != &vc_id),
                    comm_device_name: snap
                        .comm
                        .as_ref()
                        .filter(|c| !c.id.is_empty() && c.id != &vc_id && !c.name.is_empty())
                        .map(|c| c.name.clone()),
                };
                // Persist original default recording device BEFORE switching.
                if let Some(ref store) = restore_store {
                    store.record_default_recording_device(rec)?;
                }
                let mut inner = self.0.lock().unwrap();
                if inner.original_default_console_id.is_none() {
                    inner.original_default_console_id = Some(snap.console.id.clone());
                    inner.original_default_comm_id = snap
                        .comm
                        .as_ref()
                        .map(|c| c.id.clone())
                        .filter(|id| !id.is_empty() && id != &vc_id);
                }
            }
            set_default_endpoints(&vc_id, Some(&vc_id))?;
            {
                let mut inner = self.0.lock().unwrap();
                inner.virtual_mic_switched = true;
                inner.last_error = None;
            }
            read_raw_snapshot().ok()
        } else {
            let (mut orig_c, mut orig_m, mut orig_name) = {
                let inner = self.0.lock().unwrap();
                (
                    inner.original_default_console_id.clone(),
                    inner.original_default_comm_id.clone(),
                    None::<String>,
                )
            };
            if orig_c.is_none() {
                if let Some(ref store) = restore_store {
                    match store.load_checked() {
                        Ok(Some(persisted)) => {
                            if let Some(saved) = persisted.default_recording_device {
                                orig_c = Some(saved.console_device_id);
                                orig_m = saved.comm_device_id;
                                orig_name = saved.console_device_name;
                            }
                        }
                        Ok(None) => {}
                        Err(corrupted) => {
                            let msg = corrupted.to_user_message();
                            self.0.lock().unwrap().last_error = Some(msg.clone());
                            return Err(msg);
                        }
                    }
                }
            }
            if let Some(cid) = orig_c {
                if let Err(err) = set_default_endpoints(&cid, orig_m.as_deref()) {
                    let steps = crate::system_restore::manual_steps_default_recording_device(
                        &crate::system_restore::SavedDefaultRecordingDevice {
                            console_device_id: cid,
                            console_device_name: orig_name,
                            comm_device_id: orig_m,
                            comm_device_name: None,
                        },
                    );
                    let msg = format!("{}。已保留磁盘还原记录；{}", err, steps);
                    self.0.lock().unwrap().last_error = Some(msg.clone());
                    return Err(msg);
                }
                if let Some(ref store) = restore_store {
                    let _ = store.clear_default_recording_device();
                }
            }
            {
                let mut inner = self.0.lock().unwrap();
                inner.virtual_mic_switched = false;
                inner.original_default_console_id = None;
                inner.original_default_comm_id = None;
                inner.last_error = None;
            }
            read_raw_snapshot().ok()
        };
        Ok(self.snapshot(after))
    }

    pub fn restore_on_exit(&self) {
        let (orig, mute, comm, dev_vols, apo_path, apo_active, def_c, def_m, restore_store) = {
            let mut inner = self.0.lock().unwrap();
            let boost = if inner.boosted {
                inner.boosted = false;
                let comm = inner
                    .original_comm_volume
                    .take()
                    .map(|l| (l, inner.original_comm_mute.take().unwrap_or(false)));
                (
                    inner.original_volume.take(),
                    inner.original_mute.take().unwrap_or(false),
                    comm,
                )
            } else {
                (None, false, None)
            };
            let dev_vols = std::mem::take(&mut inner.original_device_volumes);
            let apo_active = inner.apo_active;
            inner.apo_active = false;
            let def_c = if inner.virtual_mic_switched {
                inner.virtual_mic_switched = false;
                inner.original_default_console_id.take()
            } else {
                None
            };
            let def_m = inner.original_default_comm_id.take();
            (
                boost.0,
                boost.1,
                boost.2,
                dev_vols,
                inner.apo_config_path.clone(),
                apo_active,
                def_c,
                def_m,
                inner.restore_store.clone(),
            )
        };
        if apo_active {
            if let Some(path) = apo_path {
                let path_str = path.to_string_lossy().to_string();
                if restore_apo_config_file(&path_str).is_ok() {
                    if let Some(ref store) = restore_store {
                        let _ = store.clear_apo_config(&path_str);
                    }
                }
            }
        }
        if let Some(cid) = def_c {
            if set_default_endpoints(&cid, def_m.as_deref()).is_ok() {
                if let Some(ref store) = restore_store {
                    let _ = store.clear_default_recording_device();
                }
            }
        }
        if !dev_vols.is_empty() {
            let mut succeeded = Vec::new();
            for rec in dev_vols {
                if restore_mic_volume_by_id(&rec.device_id, rec.original_volume, rec.original_mute)
                    .is_ok()
                {
                    succeeded.push(rec.device_id);
                }
            }
            if !succeeded.is_empty() {
                if let Some(ref store) = restore_store {
                    let _ = store.clear_mic_volumes(&succeeded);
                }
            }
        } else if let Some(level) = orig {
            let _ = restore_raw_mic((level, mute), comm);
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
    fn rejects_non_loopback_virtual_audio() {
        assert!(!is_real_virtual_capture_name("麦克风 (ToDesk Virtual Audio)"));
        assert!(!is_real_virtual_capture_name("Steam Streaming Microphone"));
        assert!(!is_real_virtual_capture_name("NVIDIA Virtual Audio Device"));
        assert!(is_real_virtual_capture_name("CABLE Output (VB-Audio Virtual Cable)"));
        assert!(is_real_virtual_capture_name("VoiceMeeter Output (VB-Audio VoiceMeeter VAIO)"));
    }

    #[test]
    fn apo_block_is_scoped_and_restores_original_config() {
        let orig = "Preamp: -4 dB\r\nFilter: ON PK Fc 1000 Hz Gain 2 dB Q 1\r\n";
        let block = build_apo_bolin_block(&ApoBolinParams {
            device_name: "麦克风 (Realtek USB Audio)".into(),
            gain_db: 32.0,
            bass_db: 14.0,
            scream_db: 8.0,
            russian_mode: true,
            voice_profile: "default".into(),
        })
        .unwrap();
        assert!(block.contains("Device: 麦克风 (Realtek USB Audio)"));
        assert!(block.contains("Preamp: 32.0 dB"));
        let merged = upsert_apo_bolin_block(orig, &block);
        assert!(merged.contains("Preamp: -4 dB"));
        let merged_twice = upsert_apo_bolin_block(&merged, &block);
        assert_eq!(merged_twice.matches(APO_BEGIN).count(), 1);
        assert_eq!(strip_apo_bolin_block(&merged_twice), orig);
    }

    #[test]
    fn apo_block_rejects_empty_or_multiline_device() {
        assert!(build_apo_bolin_block(&ApoBolinParams {
            device_name: "".into(),
            gain_db: 20.0,
            bass_db: 0.0,
            scream_db: 0.0,
            russian_mode: false,
            voice_profile: "default".into(),
        })
        .is_err());
        assert!(build_apo_bolin_block(&ApoBolinParams {
            device_name: "Mic\nPreamp: 40 dB".into(),
            gain_db: 20.0,
            bass_db: 0.0,
            scream_db: 0.0,
            russian_mode: false,
            voice_profile: "default".into(),
        })
        .is_err());
    }
}
