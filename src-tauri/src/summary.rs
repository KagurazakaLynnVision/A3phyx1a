// The child receives only the mode and parent PID. No game handles or memory reads.
use std::{process::Child, sync::Mutex};
use tauri::ipc::Channel;

#[derive(Default)]
pub struct Monitor(Mutex<Option<Child>>);

impl Monitor {
    pub fn stop_child(&self) {
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

#[tauri::command]
pub fn stop_summary(state: tauri::State<'_, Monitor>) {
    state.stop_child();
}

#[tauri::command]
pub fn trigger_summary_burst(source: Option<String>) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = source;
        Ok(())
    }
    #[cfg(windows)]
    {
        let tag = source.unwrap_or_else(|| "audio".to_string());
        let path = std::env::temp_dir().join(format!("xsg_burst_{}", std::process::id()));
        std::fs::write(path, tag.as_bytes()).map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn start_summary(
    app: tauri::AppHandle,
    state: tauri::State<'_, Monitor>,
    automatic: bool,
    death_only: Option<bool>,
    events: Channel<serde_json::Value>,
) -> Result<(), String> {
    state.start(app, automatic, death_only.unwrap_or(false), false, events)
}

impl Monitor {
    pub fn start(&self, app: tauri::AppHandle, automatic: bool, death_only: bool,
                 duck: bool, events: Channel<serde_json::Value>) -> Result<(), String> {
        #[cfg(not(windows))]
        {
            let _ = (app, automatic, death_only, duck, events);
            Err("结算识别仅支持 Windows 桌面版".into())
        }
        #[cfg(windows)]
        {
            use std::{io::{BufRead, BufReader}, os::windows::process::CommandExt, process::{Command, Stdio}};
            use tauri::Manager;
            use serde_json::{json, Value};
            let mut guard = self.0.lock().unwrap();
            if let Some(child) = guard.as_mut() {
                if child.try_wait().map_err(|e| e.to_string())?.is_none() {
                    return Err("OCR_ALREADY_RUNNING".into());
                }
            }
            let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
            let mut child = Command::new("powershell.exe")
                .creation_flags(0x0800_0000)
                .env_remove("APEX_SUMMARY_TEST")
                .env("APEX_PARENT", std::process::id().to_string())
                .env("APEX_AUTO", if automatic { "1" } else { "0" })
                .env("APEX_DUCK", if duck { "1" } else { "0" })
                .env("APEX_DEATH_ONLY", if death_only { "1" } else { "0" })
                .args(["-NoProfile", "-NonInteractive", "-Command", include_str!("summary.ps1")])
                .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null())
                .spawn().map_err(|e| e.to_string())?;
            let stdout = child.stdout.take().unwrap();
            *guard = Some(child);
            std::thread::spawn(move || {
                for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                    let Ok(mut msg) = serde_json::from_str::<Value>(&line) else { continue };
                    if let Some(data) = msg.get("image").and_then(Value::as_str) {
                        let result = crate::screenshot::decode(data)
                            .and_then(|bytes| crate::screenshot::save_screenshot_bytes(&dir, &bytes));
                        msg.as_object_mut().unwrap().remove("image");
                        match result {
                            Ok(path) => msg["path"] = json!(path),
                            Err(error) => msg["error"] = json!(error),
                        }
                    }
                    if events.send(msg).is_err() { break; }
                }
                let _ = events.send(json!({"ended":true}));
            });
            Ok(())
        }
    }
}
