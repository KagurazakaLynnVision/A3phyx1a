use crate::summary::Monitor;
use tauri::{AppHandle, State};

#[derive(Default)]
pub struct AutoDuck {
    monitor: Monitor,
    #[cfg(windows)]
    audio: std::sync::Mutex<Audio>,
}

#[cfg(windows)]
#[derive(Default)]
struct Audio {
    worker: Option<std::process::Child>,
    exiting: bool,
    chime: bool,
}

#[cfg(windows)]
impl Audio {
    fn set(&mut self, app: &AppHandle, percent: Option<u8>, chime: bool) -> Result<(), String> {
        use std::io::{BufRead, BufReader, Write};
        use std::process::Stdio;
        use tauri::Manager;

        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let backup = dir.join("auto_duck_backup.json");
        if let Some(child) = self.worker.as_mut() {
            if percent.is_some() && child.try_wait().map_err(|e| e.to_string())?.is_none() {
                return Ok(());
            }
            if let Some(mut input) = child.stdin.take() {
                let _ = writeln!(input, "{}", u8::from(chime));
            }
            let _ = child.wait();
            self.worker = None;
        }
        if percent.is_some() && self.exiting {
            return Err("应用正在退出".into());
        }
        if percent.is_none() && !backup.try_exists().map_err(|e| e.to_string())? {
            return Ok(());
        }
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let mut cmd = crate::mic::audio_ps_command(include_str!("auto_duck.cs"), include_str!("auto_duck.ps1"));
        cmd.env("APEX_DUCK_BACKUP", &backup)
            .env("APEX_DUCK_PERCENT", percent.map(|p| p.clamp(5, 50)).unwrap_or(0).to_string())
            .env("APEX_DUCK_CHIME", if chime { "1" } else { "0" });
        if percent.is_none() {
            let out = cmd.output().map_err(|e| e.to_string())?;
            return if out.status.success() {
                Ok(())
            } else {
                Err(format!("原音量备份已保留，请重试复原。{}", String::from_utf8_lossy(&out.stderr).trim()))
            };
        }

        // Keep the original COM objects alive until restore, including during game exit.
        self.chime = chime;
        let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn().map_err(|e| e.to_string())?;
        let mut reply = String::new();
        let _ = BufReader::new(child.stdout.take().unwrap()).read_line(&mut reply);
        let reply = reply.trim_start_matches('\u{feff}').trim();
        if reply == "DUCKED" {
            self.worker = Some(child);
            return Ok(());
        }
        let _ = child.wait();
        if reply == "EMPTY" {
            Err("未找到可调的 Apex 音频会话，请确认游戏正在发声且未静音。".into())
        } else {
            Err("降音失败，请检查 Windows 音频设备或先复原残留备份。".into())
        }
    }
}

impl AutoDuck {
    pub fn recover(&self, app: &AppHandle, exiting: bool) {
        self.monitor.stop_child();
        #[cfg(windows)]
        {
            let mut audio = self.audio.lock().unwrap_or_else(|e| e.into_inner());
            audio.exiting = exiting;
            let chime = audio.chime;
            if let Err(err) = audio.set(app, None, chime) {
                eprintln!("Apex audio recovery: {err}");
            }
        }
        #[cfg(not(windows))]
        let _ = (app, exiting);
    }
}

#[tauri::command]
pub fn start_auto_duck(app: AppHandle, state: State<'_, AutoDuck>,
                       events: tauri::ipc::Channel<serde_json::Value>) -> Result<(), String> {
    state.monitor.start(app, true, true, true, events)
}

#[tauri::command]
pub fn stop_auto_duck(state: State<'_, AutoDuck>) {
    state.monitor.stop_child();
}

#[tauri::command]
pub async fn set_auto_duck(app: AppHandle, percent: Option<u8>, chime: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        use tauri::Manager;
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<AutoDuck>();
            let mut audio = state.audio.lock().unwrap_or_else(|e| e.into_inner());
            audio.set(&app, percent, chime)
        }).await.map_err(|e| e.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (app, percent, chime);
        Err("倒地降音仅支持 Windows 桌面版".into())
    }
}

// Compile the real managed interfaces and parse the PowerShell worker without
// accessing audio devices or changing any volume on headless Windows CI hosts.
#[cfg(all(test, windows))]
#[test]
fn check_audio_script_and_pcm() {
    let check = format!(
        r#"
$worker = @'
{}
'@
$null = [ScriptBlock]::Create($worker)
foreach ($down in @($true, $false)) {{
    $wav = [ApexSession]::Chime($down)
    $header = $wav.ToArray()
    if ($wav.Length -ne 3884 -or [BitConverter]::ToInt16($header, 34) -ne 16) {{
        throw 'Expected 120ms mono 16-bit PCM at 16 kHz'
    }}
    $wav.Dispose()
}}
"#,
        include_str!("auto_duck.ps1")
    );
    let output = crate::mic::audio_ps_command(include_str!("auto_duck.cs"), &check)
        .output().unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
}
