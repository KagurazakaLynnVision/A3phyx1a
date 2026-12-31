// The child receives only the mode and parent PID. No game handles or memory reads.
use std::{process::Child, sync::{Arc, Mutex}};
use tauri::ipc::Channel;

#[cfg(any(windows, test))]
fn summary_script_bytes() -> Vec<u8> {
    let body = include_str!("summary.ps1").trim_start_matches('\u{FEFF}');
    format!("\u{FEFF}{}", body).into_bytes()
}

#[derive(Default)]
pub struct Monitor(Arc<Mutex<Option<Child>>>);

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
        let dir = std::env::temp_dir();
        let pid = std::process::id();
        let path = dir.join(format!("xsg_burst_{}", pid));
        let tmp = dir.join(format!("xsg_burst_{}.tmp", pid));
        std::fs::write(&tmp, tag.as_bytes()).map_err(|e| e.to_string())?;
        if std::fs::rename(&tmp, &path).is_err() {
            let _ = std::fs::remove_file(&path);
            if std::fs::rename(&tmp, &path).is_err() {
                let _ = std::fs::remove_file(&tmp);
                std::fs::write(&path, tag.as_bytes()).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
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
    pub fn start(
        &self,
        app: tauri::AppHandle,
        automatic: bool,
        death_only: bool,
        duck: bool,
        events: Channel<serde_json::Value>,
    ) -> Result<(), String> {
        #[cfg(not(windows))]
        {
            let _ = (app, automatic, death_only, duck, events);
            Err("结算识别仅支持 Windows 桌面版".into())
        }
        #[cfg(windows)]
        {
            use serde_json::{json, Value};
            use std::{
                io::{BufRead, BufReader},
                os::windows::process::CommandExt,
                process::{Command, Stdio},
            };
            use tauri::Manager;
            let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(child) = guard.as_mut() {
                if child.try_wait().map_err(|e| e.to_string())?.is_none() {
                    return Err("OCR_ALREADY_RUNNING".into());
                }
            }
            let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            // Write UTF-8 BOM script to disk and launch via -File to avoid the Windows
            // CreateProcessW 32,767-character command line limit and PowerShell 5.1 ANSI decoding.
            let script_path = dir.join("summary_sentinel.ps1");
            let script_bytes = summary_script_bytes();
            let needs_write = std::fs::read(&script_path)
                .map(|existing| existing != script_bytes)
                .unwrap_or(true);
            if needs_write {
                let tmp_path = dir.join(format!("summary_sentinel_{}.tmp", std::process::id()));
                std::fs::write(&tmp_path, &script_bytes).map_err(|e| e.to_string())?;
                if std::fs::rename(&tmp_path, &script_path).is_err() {
                    let _ = std::fs::remove_file(&script_path);
                    if std::fs::rename(&tmp_path, &script_path).is_err() {
                        let _ = std::fs::remove_file(&tmp_path);
                        std::fs::write(&script_path, &script_bytes).map_err(|e| e.to_string())?;
                    }
                }
            }
            let mut child = Command::new("powershell.exe")
                .creation_flags(0x0800_0000)
                .env_remove("APEX_SUMMARY_TEST")
                .env("APEX_PARENT", std::process::id().to_string())
                .env("APEX_AUTO", if automatic { "1" } else { "0" })
                .env("APEX_DUCK", if duck { "1" } else { "0" })
                .env("APEX_DEATH_ONLY", if death_only { "1" } else { "0" })
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                ])
                .arg(&script_path)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| e.to_string())?;
            let stdout = child.stdout.take().unwrap();
            *guard = Some(child);
            let child_slot = Arc::clone(&self.0);
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stdout);
                let mut raw = Vec::with_capacity(4096);
                loop {
                    raw.clear();
                    match reader.read_until(b'\n', &mut raw) {
                        Ok(0) => break,
                        Ok(_) => {
                            let line = String::from_utf8_lossy(&raw);
                            let trimmed = line.trim();
                            if trimmed.is_empty() {
                                continue;
                            }
                            let Ok(mut msg) = serde_json::from_str::<Value>(trimmed) else {
                                continue;
                            };
                            if let Some(data) = msg.get("image").and_then(Value::as_str) {
                                let result = crate::screenshot::decode(data)
                                    .and_then(|bytes| crate::screenshot::save_screenshot_bytes(&dir, &bytes));
                                msg.as_object_mut().unwrap().remove("image");
                                match result {
                                    Ok(path) => msg["path"] = json!(path),
                                    Err(error) => msg["error"] = json!(error),
                                }
                            }
                            if events.send(msg).is_err() {
                                let mut g = child_slot.lock().unwrap_or_else(|e| e.into_inner());
                                if let Some(mut c) = g.take() {
                                    let _ = c.kill();
                                    let _ = c.wait();
                                }
                                break;
                            }
                        }
                        Err(_) => break,
                    }
                }
                let _ = events.send(json!({"ended":true}));
            });
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::summary_script_bytes;

    #[test]
    fn summary_script_has_single_utf8_bom_and_test_sentinel() {
        let bytes = summary_script_bytes();
        assert!(bytes.starts_with(&[0xEF, 0xBB, 0xBF]));
        assert!(!bytes[3..].starts_with(&[0xEF, 0xBB, 0xBF]));
        let text = std::str::from_utf8(&bytes[3..]).expect("summary.ps1 must be valid UTF-8");
        assert!(text.contains("SUMMARY_TEST_OK"));
    }
}
