use crate::summary::Monitor;
use tauri::{AppHandle, State};

pub const BACKUP_FILE_NAME: &str = "auto_duck_backup.json";

/// Pure, read-only check verifying that no independent auto-duck backup journal
/// remains (or cannot be safely confirmed absent). Never deletes the file or
/// touches audio devices.
pub fn check_auto_duck_backup_status(app_data_dir: &std::path::Path) -> Result<(), String> {
    let backup = app_data_dir.join(BACKUP_FILE_NAME);
    let meta = match std::fs::symlink_metadata(&backup) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => {
            return Err(format!(
                "无法确认自动降音备份文件状态（{}）：{}。已保留原状态并阻止卸载，请检查目录权限后重试或启动应用复原。",
                backup.display(),
                e
            ));
        }
    };
    if !meta.is_file() || crate::system_restore::is_link(&meta) {
        return Err(format!(
            "检测到异常的自动降音备份路径（{}，非常规文件或链接）。为防止误删已保留并阻止卸载，请手动检查该路径及 Windows 音量合成器。",
            backup.display()
        ));
    }
    let detail = match std::fs::read_to_string(&backup) {
        Ok(raw) => match serde_json::from_str::<serde_json::Value>(&raw) {
            Ok(v) if v.is_array() || v.is_object() => "备份文件仍存在（尚未确认复原完成）".to_string(),
            _ => "备份文件仍存在但内容已损坏或格式无效".to_string(),
        },
        Err(e) => format!("备份文件仍存在且无法读取（{e}）"),
    };
    Err(format!(
        "检测到独立自动降音备份（{}）：{}。为防止丢失原始音量记录，已保留备份文件并阻止卸载。",
        backup.display(),
        detail
    ))
}

/// Applies the read-only auto-duck backup check to a `RecoveryReport` so
/// `--restore` cannot return exit code 0 while a backup journal remains or
/// cannot be confirmed absent.
pub fn apply_auto_duck_backup_check(
    report: &mut crate::system_restore::RecoveryReport,
    app_data_dir: &std::path::Path,
) {
    if let Err(reason) = check_auto_duck_backup_status(app_data_dir) {
        let backup = app_data_dir.join(BACKUP_FILE_NAME);
        let manual_steps = format!(
            "自动降音备份待处理（{}）：请勿直接删除备份文件；可先启动小水怪实验室尝试自动复原，或打开 Windows「音量合成器」将 Apex 音量调回原值，确认后再重试卸载。",
            backup.display()
        );
        report.attempted = true;
        report.has_issues = true;
        report.remaining_count += 1;
        report.manual_instructions.push(manual_steps.clone());
        report.failures.push(crate::system_restore::RecoveryFailure {
            kind: "auto_duck_backup".into(),
            target: backup.to_string_lossy().to_string(),
            reason,
            manual_steps,
            record_key: None,
        });
    }
}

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
        let backup = dir.join(BACKUP_FILE_NAME);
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

#[cfg(test)]
mod backup_check_tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};

    static SEQ: AtomicU64 = AtomicU64::new(0);

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "apex_auto_duck_backup_test_{}_{}_{}",
            label,
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn missing_backup_passes_cleanly() {
        let dir = temp_dir("missing");
        assert!(check_auto_duck_backup_status(&dir).is_ok());

        let mut report = crate::system_restore::RecoveryReport::default();
        apply_auto_duck_backup_check(&mut report, &dir);
        assert!(!report.has_issues);
        assert_eq!(report.remaining_count, 0);
        assert!(report.failures.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn valid_backup_fails_closed_and_is_preserved() {
        let dir = temp_dir("valid");
        let backup = dir.join(BACKUP_FILE_NAME);
        let raw = r#"[{"Pid":1234,"Instance":"inst-1","Level":0.8,"Muted":false}]"#;
        fs::write(&backup, raw).unwrap();

        let err = check_auto_duck_backup_status(&dir).unwrap_err();
        assert!(err.contains("尚未确认复原完成"), "{err}");
        assert_eq!(fs::read_to_string(&backup).unwrap(), raw, "严禁盲删备份文件");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupted_backup_fails_closed_and_is_preserved() {
        let dir = temp_dir("corrupted");
        let backup = dir.join(BACKUP_FILE_NAME);
        let broken = "{ not valid json :::";
        fs::write(&backup, broken).unwrap();

        let err = check_auto_duck_backup_status(&dir).unwrap_err();
        assert!(err.contains("已损坏") || err.contains("格式无效"), "{err}");
        assert_eq!(fs::read_to_string(&backup).unwrap(), broken, "严禁盲删损坏备份文件");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn non_regular_backup_path_fails_closed() {
        let dir = temp_dir("dir_instead_of_file");
        let backup = dir.join(BACKUP_FILE_NAME);
        fs::create_dir(&backup).unwrap();

        let err = check_auto_duck_backup_status(&dir).unwrap_err();
        assert!(err.contains("非常规文件或链接"), "{err}");
        assert!(backup.exists(), "严禁盲删异常路径");
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn unreadable_backup_and_dir_permission_error_fail_closed() {
        use std::os::unix::fs::PermissionsExt;

        let dir = temp_dir("unreadable");
        let backup = dir.join(BACKUP_FILE_NAME);
        fs::write(&backup, "[]").unwrap();
        let file_perms = fs::metadata(&backup).unwrap().permissions();
        fs::set_permissions(&backup, fs::Permissions::from_mode(0o000)).unwrap();
        let res = check_auto_duck_backup_status(&dir);
        fs::set_permissions(&backup, file_perms).unwrap();
        assert!(res.is_err(), "备份不可读时必须阻止卸载");
        assert!(backup.exists());

        let locked_dir = temp_dir("locked_dir");
        let dir_perms = fs::metadata(&locked_dir).unwrap().permissions();
        fs::set_permissions(&locked_dir, fs::Permissions::from_mode(0o000)).unwrap();
        let dir_res = check_auto_duck_backup_status(&locked_dir);
        fs::set_permissions(&locked_dir, dir_perms).unwrap();
        assert!(dir_res.is_err(), "目录权限错误无法确认不存在时必须阻止卸载");

        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&locked_dir);
    }

    #[test]
    fn clean_main_report_is_blocked_when_auto_duck_backup_exists() {
        let dir = temp_dir("block_uninstall");
        let backup = dir.join(BACKUP_FILE_NAME);
        fs::write(&backup, r#"[{"Pid":42,"Instance":"x","Level":0.5,"Muted":false}]"#).unwrap();

        let mut report = crate::system_restore::RecoveryReport {
            attempted: true,
            has_issues: false,
            restored_count: 1,
            remaining_count: 0,
            ..Default::default()
        };
        apply_auto_duck_backup_check(&mut report, &dir);

        assert!(report.has_issues, "主报告成功但独立备份存在时必须标记 has_issues=true");
        assert_eq!(report.remaining_count, 1);
        assert_eq!(report.failures.len(), 1);
        assert_eq!(report.failures[0].kind, "auto_duck_backup");
        assert!(!report.manual_instructions.is_empty());
        assert_ne!(
            crate::cli_restore_exit_code(Ok(report)),
            0,
            "独立备份仍存在时 --restore 必须返回非 0 阻止卸载"
        );
        assert!(backup.exists(), "阻止卸载时必须保留备份文件");
        let _ = fs::remove_dir_all(&dir);
    }
}
