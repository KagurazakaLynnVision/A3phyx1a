use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::{als, db, hardware};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackerStatus {
    pub active: bool,
    pub uid: String,
    pub platform: String,
    pub last_rp: Option<i64>,
    pub last_error: Option<String>,
    pub last_poll: Option<String>,
    pub game_running: bool,
}

#[derive(Clone)]
pub struct TrackerState {
    active_cancel: Arc<Mutex<Option<Arc<AtomicBool>>>>,
    status: Arc<Mutex<TrackerStatus>>,
}

impl Default for TrackerState {
    fn default() -> Self {
        Self {
            active_cancel: Arc::new(Mutex::new(None)),
            status: Arc::new(Mutex::new(TrackerStatus {
                active: false,
                uid: String::new(),
                platform: "PC".to_string(),
                last_rp: None,
                last_error: None,
                last_poll: None,
                game_running: false,
            })),
        }
    }
}

impl TrackerState {
    pub fn clear_history(&self, conn: &rusqlite::Connection, platform: &str, uid: &str) -> Result<usize, String> {
        let mut st = self.status.lock().unwrap_or_else(|e| e.into_inner());
        let count = db::clear_matches(conn, platform, uid)?;
        if st.platform.trim() == platform.trim() && st.uid.trim() == uid.trim() {
            st.last_rp = None;
        }
        Ok(count)
    }

    pub fn get_status(&self) -> TrackerStatus {
        self.status
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub fn stop(&self) {
        if let Some(flag) = self
            .active_cancel
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
        {
            flag.store(true, Ordering::SeqCst);
        }
        let mut st = self.status.lock().unwrap_or_else(|e| e.into_inner());
        st.active = false;
    }

    pub fn start(
        &self,
        app_dir: PathBuf,
        uid: String,
        platform: String,
        api_key: String,
        interval_sec: u64,
        auto_capture: bool,
    ) {
        let platform = platform.trim().to_owned();
        let uid = uid.trim().to_owned();
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut slot = self.active_cancel.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(prev) = slot.replace(cancel.clone()) {
                prev.store(true, Ordering::SeqCst);
            }
        }
        {
            let mut st = self.status.lock().unwrap_or_else(|e| e.into_inner());
            st.active = true;
            st.uid = uid.clone();
            st.platform = platform.clone();
            st.last_rp = None;
            st.last_error = None;
            st.last_poll = None;
        }

        let status_arc = self.status.clone();
        let poll_secs = interval_sec.max(20);

        tauri::async_runtime::spawn(async move {
            let mut prev_state = String::new();

            while !cancel.load(Ordering::SeqCst) {
                let proc_status = hardware::detect_apex_process();
                if cancel.load(Ordering::SeqCst) {
                    break;
                }
                {
                    let mut st = status_arc.lock().unwrap_or_else(|e| e.into_inner());
                    if cancel.load(Ordering::SeqCst) { break; }
                    st.game_running = proc_status.running;
                    st.last_poll = Some(chrono::Local::now().format("%H:%M:%S").to_string());
                }

                if proc_status.running && !api_key.trim().is_empty() && !uid.trim().is_empty() {
                    let result = als::search_player(&uid, &platform, &api_key).await;
                    if cancel.load(Ordering::SeqCst) {
                        break;
                    }
                    // Serialize baseline reads and writes with account history clearing.
                    let mut st = status_arc.lock().unwrap_or_else(|e| e.into_inner());
                    if cancel.load(Ordering::SeqCst) { break; }
                    let mut prev_rp = st.last_rp;
                    if prev_rp.is_none() { prev_state.clear(); }
                    let poll = result.and_then(|res| {
                        let cur_rp = res.player.rp;
                        let cur_state = res.player.state;
                        if prev_rp.is_none() {
                            let conn = db::open_db(&app_dir)?;
                            prev_rp = db::get_matches(&conn, &platform, &uid, 1)?
                                .last()
                                .map(|row| row.rp_after);
                        }
                        if let Some(old_rp) = prev_rp {
                            let ended = prev_state == "inMatch" && cur_state != "inMatch";
                            if cur_rp != old_rp || (auto_capture && ended) {
                                if prev_state != "inMatch" && cur_state == "inMatch" {
                                    // Defer this delta without advancing the persisted baseline.
                                    prev_state = cur_state;
                                    return Ok(());
                                }
                                let delta = cur_rp - old_rp;
                                let rec = db::NewMatchRecord {
                                    timestamp: chrono::Local::now().format("%Y-%m-%d %H:%M").to_string(),
                                    map_name: "排位对局".to_string(),
                                    legend: res.player.selected_legend.clone(),
                                    rp_before: old_rp,
                                    rp_after: cur_rp,
                                    rp_delta: delta,
                                    kills_delta: None,
                                    screenshot_path: None,
                                    damage_delta: None,
                                };
                                let conn = db::open_db(&app_dir)?;
                                let id = db::insert_match(&conn, &platform, &uid, &rec)?;
                                if auto_capture {
                                    let (dir, platform, uid, stop) =
                                        (app_dir.clone(), platform.clone(), uid.clone(), cancel.clone());
                                    tauri::async_runtime::spawn(async move {
                                        tokio::time::sleep(Duration::from_millis(1500)).await;
                                        if stop.load(Ordering::SeqCst) { return; }
                                        let _ = tauri::async_runtime::spawn_blocking(move || {
                                            if stop.load(Ordering::SeqCst) { return; }
                                            if let Ok(name) = crate::screenshot::capture(&dir) {
                                                if let Ok(conn) = db::open_db(&dir) {
                                                    let _ = db::attach_match_screenshot(
                                                        &conn, &platform, &uid, id, &name,
                                                    );
                                                }
                                            }
                                        }).await;
                                    });
                                }
                            }
                        }
                        prev_rp = Some(cur_rp);
                        prev_state = cur_state;
                        Ok(())
                    });
                    st.last_rp = prev_rp;
                    st.last_error = poll.err();
                    drop(st);
                }

                for _ in 0..poll_secs {
                    if cancel.load(Ordering::SeqCst) {
                        return;
                    }
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
            }
        });
    }
}
