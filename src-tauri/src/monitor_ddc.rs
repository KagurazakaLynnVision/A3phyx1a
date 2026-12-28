//! Windows DDC calls can hang inside the display driver. Run the embedded
//! worker once per explicit request, with a process boundary and a deadline.
//! Standalone read-only QA from the repo root (Windows PowerShell 5.1):
//! powershell.exe -NoProfile -NonInteractive -File .\src-tauri\src\monitor_ddc.ps1

use serde::Deserialize;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Probe,
    Apply {
        device: String, code: u8, current: u16, max: u16, value: u16,
        // Require an explicit null for the first change. Reject omitted fields.
        #[serde(deserialize_with = "Deserialize::deserialize")]
        original: Option<u16>,
    },
    Restore { device: String, code: u8, current: u16, max: u16, original: u16 },
    Keep { device: String, code: u8, current: u16, max: u16, original: u16 },
    Discard { device: String, code: u8, current: u16, max: u16, original: u16 },
}

#[cfg(any(windows, test))]
impl Request {
    fn arguments(&self) -> Result<String, String> {
        let (action, device, code, current, max, value, original) = match self {
            Self::Probe => return Ok("'probe','',0,0,0,0,-1".into()),
            Self::Apply { device, code, current, max, value, original } =>
                ("apply", device, *code, *current, *max, *value, *original),
            Self::Restore { device, code, current, max, original } =>
                ("restore", device, *code, *current, *max, 0, Some(*original)),
            Self::Keep { device, code, current, max, original } =>
                ("keep", device, *code, *current, *max, 0, Some(*original)),
            Self::Discard { device, code, current, max, original } =>
                ("discard", device, *code, *current, *max, 0, Some(*original)),
        };
        // Only fixed verbs, an uppercase SHA-256 hex token and bounded integers
        // cross into the PowerShell expression. Never accept a script or path.
        if device.len() != 64 || !device.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'A'..=b'F'))
            || !matches!(code, 0x10 | 0x12) || max == 0 || current > max || value > max
            || original.is_some_and(|v| v > max)
        {
            return Err("无效的设备、控件或数值，请重新检测。".into());
        }
        // Use a signed sentinel because PowerShell can coerce null to zero.
        let expected = original.map_or(-1, i32::from);
        Ok(format!("'{action}','{device}',{code},{current},{max},{value},{expected}"))
    }
}

#[cfg(windows)]
mod windows {
    use super::Request;
    use std::{
        io::{Read, Write},
        os::windows::process::CommandExt,
        path::PathBuf,
        process::{Child, Command, Stdio},
        sync::Mutex,
        thread,
        time::{Duration, Instant},
    };
    use winreg::{enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY}, RegKey};

    // Keep the handle after timeout. TerminateProcess is asynchronous and
    // can fail. Only an observed exit permits another worker to start.
    static WORKER_SLOT: Mutex<Option<Child>> = Mutex::new(None);
    const UNKNOWN: &str = "显示器状态未确认，请重新检测并按需还原。";
    const WORKER: &str = include_str!("monitor_ddc.cs");

    fn system_path(key: &str, name: &str) -> Result<PathBuf, String> {
        let dir: String = RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey_with_flags(key, KEY_READ | KEY_WOW64_64KEY)
            .and_then(|k| k.get_value(name))
            .map_err(|_| "无法读取 Windows 安装路径。")?;
        let path = PathBuf::from(dir);
        if !path.is_absolute() {
            return Err("Windows 安装路径无效。".into());
        }
        Ok(path)
    }

    pub(super) fn hub() -> Result<(), String> {
        let folder = system_path(r"SOFTWARE\Microsoft\Windows\CurrentVersion", "ProgramFilesDir")?
            .join(r"Sony\INZONE Hub");
        let exe = folder.join("INZONEHub.exe");
        if !exe.is_file() {
            return Err("在 Program Files 中未找到 Sony INZONE Hub，请手动打开。".into());
        }
        Command::new(exe).current_dir(folder).spawn()
            .map(|_| ()).map_err(|_| "无法启动 Sony INZONE Hub。".into())
    }

    fn failure(code: &str) -> String {
        match code {
            "BUSY" => "显示器正忙，请稍后重新检测。",
            "ABSENT" => "未找到活动的 Sony INZONE M10S (SNY07EE)。",
            "IDENTITY" => "无法确认是原设备，请检查连接和序列号并重新检测。",
            "AMBIGUOUS" | "TOPOLOGY" => "无法唯一匹配物理屏幕，请关闭复制显示，仅连接一台 M10S 后重新检测。",
            "CAPABILITIES" | "UNSUPPORTED" => "无法验证此控件的 DDC/CI 支持，请检查显示器设置及连接。",
            "STALE" | "RANGE" => "读数或范围已变化，已停止写入，请重新检测。",
            "BACKUP" => "备份已变化、待确认或无法读取。已停止操作，请重新检测。",
            "REVERTED" => "写入或回读失败，已确认该项保持操作前的值。请重新检测。",
            "RECOVERY" => "无法确认写入结果或备份状态。请检查连接，重新检测并核对备份。",
            _ => UNKNOWN,
        }.into()
    }

    pub(super) fn run(request: Request) -> Result<serde_json::Value, String> {
        let mut slot = WORKER_SLOT.try_lock().map_err(|_| failure("BUSY"))?;
        if let Some(previous) = slot.as_mut() {
            if !matches!(previous.try_wait(), Ok(Some(_))) {
                return Err(failure("BUSY"));
            }
            *slot = None;
        }
        let args = request.arguments()?;
        let ps = system_path(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion", "SystemRoot")?
            .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
        let script = format!(r#"
            $ErrorActionPreference='Stop'
            try {{
                Add-Type -TypeDefinition ([Console]::In.ReadToEnd()) -ReferencedAssemblies System.dll,System.Core.dll,System.Management.dll
                $result = [M10s.Worker]::Run({args})
                [Console]::Write((ConvertTo-Json -InputObject $result -Depth 4 -Compress))
            }} catch {{
                [Console]::Write($_.Exception.GetBaseException().Message)
                exit 1
            }}
        "#);
        let mut child = Command::new(&ps)
            .current_dir(ps.parent().unwrap())
            .creation_flags(0x0800_0000)
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn().map_err(|_| "无法启动 Windows PowerShell 5.1。")?;
        // Keep even a stalled stdin or inherited pipe off the deadline path.
        let deadline = Instant::now() + Duration::from_secs(20);
        let mut input = child.stdin.take().unwrap();
        let output = child.stdout.take().unwrap();
        let (send, recv) = std::sync::mpsc::channel();
        thread::spawn(move || {
            let sent = input.write_all(WORKER.as_bytes());
            drop(input);
            let mut data = Vec::new();
            if sent.is_ok() && output.take(4096).read_to_end(&mut data).is_ok() {
                let _ = send.send(data);
            }
        });
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(40)),
                _ => {
                    let _ = child.kill();
                    // Reap on the next request without waiting on a stuck driver.
                    *slot = Some(child);
                    return Err(format!("DDC/CI 超时或中断。{UNKNOWN}"));
                }
            }
        };
        let data = recv.recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .map_err(|_| UNKNOWN)?;
        if !status.success() {
            return Err(failure(String::from_utf8_lossy(&data).trim()));
        }
        serde_json::from_slice(&data).map_err(|_| UNKNOWN.into())
    }
}

#[tauri::command]
pub async fn monitor_ddc(request: Request) -> Result<serde_json::Value, String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || windows::run(request))
            .await.map_err(|_| "无法确认显示器状态，请重新检测。".to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = request;
        Err("DDC/CI 仅支持 Windows 桌面版。".into())
    }
}

#[tauri::command]
pub fn open_inzone_hub() -> Result<(), String> {
    #[cfg(windows)]
    { windows::hub() }
    #[cfg(not(windows))]
    { Err("INZONE Hub 仅支持 Windows 桌面版。".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restrict_ddc_requests() {
        let mut data = serde_json::json!({
            "kind": "apply", "device": "A".repeat(64), "code": 16,
            "current": 12, "max": 100, "value": 0, "original": null
        });
        let valid = |v| serde_json::from_value::<Request>(v)
            .is_ok_and(|r| r.arguments().is_ok());
        assert!(valid(data.clone()));
        let mut missing = data.clone();
        missing.as_object_mut().unwrap().remove("original");
        assert!(!valid(missing));
        for (key, value) in [
            ("device", serde_json::json!("'".repeat(64))),
            ("code", 20.into()), ("value", 101.into()), ("value", (-1).into()),
            ("max", 0.into()), ("current", 101.into()), ("max", 65536.into()),
            ("kind", "restore".into()), ("path", "test".into()), ("original", 101.into())
        ] {
            let mut bad = data.clone();
            bad[key] = value;
            assert!(!valid(bad));
        }
        data.as_object_mut().unwrap().remove("value");
        data["kind"] = "restore".into();
        data["code"] = 18.into();
        assert!(!valid(data.clone()));
        for kind in ["restore", "keep", "discard"] {
            data["kind"] = kind.into();
            data["original"] = 40.into();
            let req = serde_json::from_value::<Request>(data.clone()).unwrap();
            assert_eq!(req.arguments().unwrap(), format!("'{kind}','{}',18,12,100,0,40", "A".repeat(64)));
        }
    }
}
