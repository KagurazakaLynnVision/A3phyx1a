// Zero-injection Windows default microphone volume controller using official CoreAudio COM.
// Always remembers the original level/mute state and restores it on disable or app exit.
use serde::Serialize;
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MicStatus {
    pub supported: bool,
    pub boosted: bool,
    pub volume_percent: Option<u32>,
    pub muted: Option<bool>,
    pub original_percent: Option<u32>,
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
    last_error: Option<String>,
}

#[cfg(windows)]
const CORE_AUDIO_CS: &str = r#"
using System;
using System.Globalization;
using System.Runtime.InteropServices;

public static class BolinMic {
  [Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"), ComImport]
  private class MMDeviceEnumerator {}

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDeviceEnumerator {
    int NotImpl1();
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
  }

  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, out IAudioEndpointVolume ppInterface);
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

  private static IAudioEndpointVolume GetMicRole(int role) {
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
    IMMDevice dev;
    Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(1, role, out dev)); // eCapture=1
    Guid iid = new Guid("5CDF2C82-841E-4546-9722-0CF74078229A");
    IAudioEndpointVolume vol;
    Marshal.ThrowExceptionForHR(dev.Activate(ref iid, 23, IntPtr.Zero, out vol));
    return vol;
  }

  private static string FormatRole(IAudioEndpointVolume vol) {
    float level = 0; bool mute = false;
    Marshal.ThrowExceptionForHR(vol.GetMasterVolumeLevelScalar(out level));
    Marshal.ThrowExceptionForHR(vol.GetMute(out mute));
    return level.ToString(CultureInfo.InvariantCulture) + "|" + (mute ? "1" : "0");
  }

  public static string ReadState() {
    string c = FormatRole(GetMicRole(0));
    string comm = "";
    try {
      comm = FormatRole(GetMicRole(2));
    } catch {
      comm = "";
    }
    return c + ";" + comm;
  }

  public static void WriteState(float level, bool mute) {
    if (level < 0f) level = 0f;
    if (level > 1f) level = 1f;
    Guid empty = Guid.Empty;
    // Update both eConsole (0) and eCommunications (2) so OOPZ / Discord / Apex Voice Chat all receive the change.
    var volConsole = GetMicRole(0);
    Marshal.ThrowExceptionForHR(volConsole.SetMasterVolumeLevelScalar(level, ref empty));
    Marshal.ThrowExceptionForHR(volConsole.SetMute(mute, ref empty));
    try {
      var volComm = GetMicRole(2);
      volComm.SetMasterVolumeLevelScalar(level, ref empty);
      volComm.SetMute(mute, ref empty);
    } catch {
      // ignore if communications endpoint matches console or is unavailable
    }
  }

  public static void RestoreState(float level0, bool mute0, bool hasComm, float level2, bool mute2) {
    if (level0 < 0f) level0 = 0f;
    if (level0 > 1f) level0 = 1f;
    Guid empty = Guid.Empty;
    var volConsole = GetMicRole(0);
    Marshal.ThrowExceptionForHR(volConsole.SetMasterVolumeLevelScalar(level0, ref empty));
    Marshal.ThrowExceptionForHR(volConsole.SetMute(mute0, ref empty));
    if (hasComm) {
      if (level2 < 0f) level2 = 0f;
      if (level2 > 1f) level2 = 1f;
      try {
        var volComm = GetMicRole(2);
        volComm.SetMasterVolumeLevelScalar(level2, ref empty);
        volComm.SetMute(mute2, ref empty);
      } catch {
        // ignore if communications endpoint is unavailable
      }
    }
  }
}
"#;

#[cfg(windows)]
fn run_mic_ps(action_script: &str) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    let script = format!(
        "$ErrorActionPreference='Stop'; Add-Type -TypeDefinition @'\n{}\n'@; {}",
        CORE_AUDIO_CS, action_script
    );
    let out = std::process::Command::new("powershell.exe")
        .creation_flags(0x0800_0000)
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .map_err(|e| format!("调用系统音频控制失败：{}", e))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("麦克风控制失败：{}", err.trim()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[cfg(windows)]
fn parse_role_pair(text: &str) -> Result<(f32, bool), String> {
    let (lvl, mute) = text
        .split_once('|')
        .ok_or_else(|| format!("无法解析麦克风状态：{}", text))?;
    let level = lvl
        .trim()
        .parse::<f32>()
        .map_err(|_| format!("无效音量值：{}", lvl))?;
    Ok((level.clamp(0.0, 1.0), mute.trim() == "1"))
}

#[cfg(windows)]
fn parse_mic_roles(text: &str) -> Result<((f32, bool), Option<(f32, bool)>), String> {
    let line = text.lines().last().unwrap_or(text).trim();
    let (console_raw, comm_raw) = line.split_once(';').unwrap_or((line, ""));
    let console = parse_role_pair(console_raw)?;
    let comm = if comm_raw.trim().is_empty() {
        None
    } else {
        parse_role_pair(comm_raw.trim()).ok()
    };
    Ok((console, comm))
}

#[cfg(windows)]
fn read_raw_mic_roles() -> Result<((f32, bool), Option<(f32, bool)>), String> {
    let text = run_mic_ps("[BolinMic]::ReadState()")?;
    parse_mic_roles(&text)
}

#[cfg(windows)]
fn write_raw_mic(level: f32, mute: bool) -> Result<(f32, bool), String> {
    let safe = level.clamp(0.0, 1.0);
    let cmd = format!(
        "[BolinMic]::WriteState([single]{:.4}, ${}); [BolinMic]::ReadState()",
        safe,
        if mute { "true" } else { "false" }
    );
    let text = run_mic_ps(&cmd)?;
    let (console, _) = parse_mic_roles(&text)?;
    Ok(console)
}

#[cfg(windows)]
fn restore_raw_mic(
    console: (f32, bool),
    comm: Option<(f32, bool)>,
) -> Result<(f32, bool), String> {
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
    let text = run_mic_ps(&cmd)?;
    let (after, _) = parse_mic_roles(&text)?;
    Ok(after)
}

#[cfg(not(windows))]
fn read_raw_mic_roles() -> Result<((f32, bool), Option<(f32, bool)>), String> {
    Err("系统麦克风音量控制仅支持 Windows 桌面版".into())
}

#[cfg(not(windows))]
fn write_raw_mic(_: f32, _: bool) -> Result<(f32, bool), String> {
    Err("系统麦克风音量控制仅支持 Windows 桌面版".into())
}

#[cfg(not(windows))]
fn restore_raw_mic(_: (f32, bool), _: Option<(f32, bool)>) -> Result<(f32, bool), String> {
    Err("系统麦克风音量控制仅支持 Windows 桌面版".into())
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
    fn snapshot(&self, vol_pair: Option<(f32, bool)>) -> MicStatus {
        let inner = self.0.lock().unwrap();
        let (volume_percent, muted) = match vol_pair {
            Some((l, m)) => (Some((l * 100.0).round() as u32), Some(m)),
            None => (None, None),
        };
        MicStatus {
            supported: cfg!(windows),
            boosted: inner.boosted,
            volume_percent,
            muted,
            original_percent: inner.original_volume.map(|v| (v * 100.0).round() as u32),
            last_error: inner.last_error.clone(),
        }
    }

    pub fn get_status(&self) -> MicStatus {
        let vol_pair = if cfg!(windows) {
            read_raw_mic_roles().ok().map(|(c, _)| c)
        } else {
            None
        };
        self.snapshot(vol_pair)
    }

    pub fn set_boost(&self, enable: bool) -> Result<MicStatus, String> {
        if !cfg!(windows) {
            return Err("系统麦克风音量控制仅支持 Windows 桌面版（Web Audio 实时炸麦试听仍可用）。".into());
        }
        let mut inner = self.0.lock().unwrap();
        let after = if enable {
            if inner.original_volume.is_none() {
                let ((lvl, mute), comm) = read_raw_mic_roles().map_err(|e| {
                    inner.last_error = Some(e.clone());
                    e
                })?;
                inner.original_volume = Some(lvl);
                inner.original_mute = Some(mute);
                inner.original_comm_volume = comm.map(|(l, _)| l);
                inner.original_comm_mute = comm.map(|(_, m)| m);
            }
            let res = write_raw_mic(1.0, false).map_err(|e| {
                inner.last_error = Some(e.clone());
                e
            })?;
            inner.boosted = true;
            inner.last_error = None;
            Some(res)
        } else {
            let res = if let Some(orig) = inner.original_volume.take() {
                let orig_mute = inner.original_mute.take().unwrap_or(false);
                let comm_orig = inner
                    .original_comm_volume
                    .take()
                    .map(|l| (l, inner.original_comm_mute.take().unwrap_or(false)));
                Some(restore_raw_mic((orig, orig_mute), comm_orig).map_err(|e| {
                    inner.last_error = Some(e.clone());
                    e
                })?)
            } else {
                inner.original_comm_volume = None;
                inner.original_comm_mute = None;
                read_raw_mic_roles().ok().map(|(c, _)| c)
            };
            inner.boosted = false;
            inner.last_error = None;
            res
        };
        drop(inner);
        Ok(self.snapshot(after))
    }

    pub fn restore_on_exit(&self) {
        let (orig, mute, comm) = {
            let mut inner = self.0.lock().unwrap();
            if !inner.boosted {
                return;
            }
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
        };
        if let Some(level) = orig {
            let _ = restore_raw_mic((level, mute), comm);
        }
    }
}
