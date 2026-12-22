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
    running: Arc<AtomicBool>,
    status: Arc<Mutex<TrackerStatus>>,
}

impl Default for TrackerState {
    fn default() -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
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
        self.status.lock().unwrap().clone()
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::SeqCst);
        let mut st = self.status.lock().unwrap();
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
        self.stop();
        self.running.store(true, Ordering::SeqCst);
        {
            let mut st = self.status.lock().unwrap();
            st.active = true;
            st.uid = uid.clone();
            st.platform = platform.clone();
            st.last_rp = None;
        }

        let running_flag = self.running.clone();
        let status_arc = self.status.clone();
        let poll_secs = interval_sec.max(20);

        tokio::spawn(async move {
            let mut prev_rp: Option<i64> = None;
            let mut prev_state = String::new();

            while running_flag.load(Ordering::SeqCst) {
                let proc_status = hardware::detect_apex_process();
                {
                    let mut st = status_arc.lock().unwrap();
                    st.game_running = proc_status.running;
                    st.last_poll = Some(chrono::Local::now().format("%H:%M:%S").to_string());
                }

                if proc_status.running && !api_key.trim().is_empty() && !uid.trim().is_empty() {
                    if let Ok(res) = als::search_player(&uid, &platform, &api_key).await {
                        let cur_rp = res.player.rp;
                        let cur_state = res.player.state.clone();

                        // Detect returning from a match or RP change and log into SQLite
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
                                let _ = db::insert_match(&app_dir, &rec);
                            }
                        }

                        prev_rp = Some(cur_rp);
                        prev_state = cur_state;
                        let mut st = status_arc.lock().unwrap();
                        st.last_rp = Some(cur_rp);
                    }
                }

                tokio::time::sleep(Duration::from_secs(poll_secs)).await;
            }
        });
    }
}
