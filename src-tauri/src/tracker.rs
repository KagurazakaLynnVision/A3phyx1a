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
                last_poll: None,
                game_running: false,
            })),
        }
    }
}

impl TrackerState {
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
    ) {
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
        }

        let status_arc = self.status.clone();
        let poll_secs = interval_sec.max(20);

        tauri::async_runtime::spawn(async move {
            let mut prev_rp: Option<i64> = None;
            let mut prev_state = String::new();

            while !cancel.load(Ordering::SeqCst) {
                let proc_status = hardware::detect_apex_process();
                if cancel.load(Ordering::SeqCst) {
                    break;
                }
                {
                    let mut st = status_arc.lock().unwrap_or_else(|e| e.into_inner());
                    st.game_running = proc_status.running;
                    st.last_poll = Some(chrono::Local::now().format("%H:%M:%S").to_string());
                }

                if proc_status.running && !api_key.trim().is_empty() && !uid.trim().is_empty() {
                    if let Ok(res) = als::search_player(&uid, &platform, &api_key).await {
                        if cancel.load(Ordering::SeqCst) {
                            break;
                        }
                        let cur_rp = res.player.rp;
                        let cur_state = res.player.state.clone();
                        let mut persisted_ok = true;

                        if let Some(old_rp) = prev_rp {
                            if cur_rp != old_rp && (prev_state == "inMatch" || cur_state != "inMatch") {
                                let delta = cur_rp - old_rp;
                                let rec = db::NewMatchRecord {
                                    timestamp: chrono::Local::now().format("%m-%d %H:%M").to_string(),
                                    map_name: "排位对局".to_string(),
                                    legend: res.player.selected_legend.clone(),
                                    rp_before: old_rp,
                                    rp_after: cur_rp,
                                    rp_delta: delta,
                                    kills_delta: None,
                                    damage_delta: None,
                                };
                                if db::insert_match(&app_dir, &rec).is_err() {
                                    // Keep prev_rp unchanged so the next poll retries persisting this delta.
                                    persisted_ok = false;
                                }
                            }
                        }

                        if persisted_ok {
                            prev_rp = Some(cur_rp);
                            prev_state = cur_state;
                        }
                        let mut st = status_arc.lock().unwrap_or_else(|e| e.into_inner());
                        st.last_rp = Some(cur_rp);
                    }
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
