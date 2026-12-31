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

/// Pure, testable poll step: always compares against the latest persisted SQLite row
/// for `(platform, uid)` before deciding whether an RP change occurred, so manual/search
/// writes and external clears can never cause duplicate or stale-baseline records.
pub fn process_poll_sample(
    conn: &mut rusqlite::Connection,
    platform: &str,
    uid: &str,
    cur_rp: i64,
    cur_state: &str,
    selected_legend: &str,
    timestamp: &str,
    session_primed: &mut bool,
    prev_rp: &mut Option<i64>,
    prev_state: &mut String,
) -> Result<Option<i64>, String> {
    let db_last_rp = db::get_last_rp(conn, platform, uid)?;
    match db_last_rp {
        Some(db_rp) => {
            *prev_rp = Some(db_rp);
        }
        None => {
            if prev_rp.is_some() {
                // DB was cleared externally while tracker was running: discard stale memory.
                *prev_rp = None;
                *session_primed = false;
                prev_state.clear();
            }
        }
    }

    if !*session_primed {
        let inserted = if let Some(old_rp) = *prev_rp {
            if cur_rp != old_rp {
                let delta = cur_rp - old_rp;
                let marker = if delta.abs() > 600 { "赛季重置" } else { "段位基线同步" };
                let rec = db::NewMatchRecord {
                    timestamp: timestamp.to_string(),
                    map_name: marker.to_string(),
                    legend: selected_legend.to_string(),
                    rp_before: old_rp,
                    rp_after: cur_rp,
                    rp_delta: delta,
                    kills_delta: None,
                    screenshot_path: None,
                    damage_delta: None,
                    teammates: None,
                };
                db::insert_match_if_changed(conn, platform, uid, &rec)?
            } else {
                None
            }
        } else {
            let rec = db::NewMatchRecord {
                timestamp: timestamp.to_string(),
                map_name: "初始基准点".to_string(),
                legend: selected_legend.to_string(),
                rp_before: cur_rp,
                rp_after: cur_rp,
                rp_delta: 0,
                kills_delta: None,
                screenshot_path: None,
                damage_delta: None,
                teammates: None,
            };
            db::insert_match_if_changed(conn, platform, uid, &rec)?
        };
        *session_primed = true;
        *prev_rp = Some(cur_rp);
        *prev_state = cur_state.to_string();
        return Ok(inserted);
    }

    let mut inserted = None;
    if let Some(old_rp) = *prev_rp {
        if cur_rp != old_rp {
            if prev_state != "inMatch" && cur_state == "inMatch" {
                // Defer this delta without advancing the persisted baseline.
                *prev_state = cur_state.to_string();
                return Ok(None);
            }
            let delta = cur_rp - old_rp;
            let map_name = if delta.abs() > 600 { "赛季重置" } else { "排位对局" };
            let rec = db::NewMatchRecord {
                timestamp: timestamp.to_string(),
                map_name: map_name.to_string(),
                legend: selected_legend.to_string(),
                rp_before: old_rp,
                rp_after: cur_rp,
                rp_delta: delta,
                kills_delta: None,
                screenshot_path: None,
                damage_delta: None,
                teammates: None,
            };
            inserted = db::insert_match_if_changed(conn, platform, uid, &rec)?;
        }
    }
    *prev_rp = Some(cur_rp);
    *prev_state = cur_state.to_string();
    Ok(inserted)
}

impl TrackerState {
    pub fn sync_last_rp(&self, platform: &str, uid: &str, rp: i64) {
        let mut st = self.status.lock().unwrap_or_else(|e| e.into_inner());
        if st.platform.trim() == platform.trim() && st.uid.trim() == uid.trim() {
            st.last_rp = Some(rp);
        }
    }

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
        let _ = auto_capture;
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
            let mut was_game_running = false;
            let mut session_primed = false;

            while !cancel.load(Ordering::SeqCst) {
                let proc_status = hardware::detect_apex_process();
                if cancel.load(Ordering::SeqCst) {
                    break;
                }
                if !proc_status.running {
                    was_game_running = false;
                    session_primed = false;
                } else if !was_game_running {
                    // Game just launched/restarted: first poll only syncs baseline and never logs an offline/reset delta as a match.
                    was_game_running = true;
                    session_primed = false;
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
                        let mut conn = db::open_db(&app_dir)?;
                        let ts = chrono::Local::now().format("%Y-%m-%d %H:%M").to_string();
                        process_poll_sample(
                            &mut conn,
                            &platform,
                            &uid,
                            res.player.rp,
                            &res.player.state,
                            &res.player.selected_legend,
                            &ts,
                            &mut session_primed,
                            &mut prev_rp,
                            &mut prev_state,
                        )?;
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

#[cfg(test)]
mod tests {
    use super::*;

    fn mem_db() -> rusqlite::Connection {
        let mut conn = rusqlite::Connection::open_in_memory().expect("in-memory sqlite");
        db::init_schema(&mut conn).expect("init_schema");
        conn
    }

    #[test]
    fn poll_compares_against_db_last_row_after_manual_write_and_never_double_records() {
        let mut conn = mem_db();
        let mut session_primed = false;
        let mut prev_rp = None;
        let mut prev_state = String::new();

        // 1. Tracker primes at 10000 RP
        process_poll_sample(
            &mut conn, "PC", "1001", 10000, "lobby", "Ash", "2026-12-28 20:00",
            &mut session_primed, &mut prev_rp, &mut prev_state,
        ).unwrap();
        assert_eq!(prev_rp, Some(10000));

        // 2. Manual/search writes 10185 RP directly to DB WITHOUT updating tracker's in-memory prev_rp
        let manual = db::NewMatchRecord {
            timestamp: "2026-12-28 20:15".into(),
            map_name: "手动快照".into(),
            legend: "Ash".into(),
            rp_before: 10000,
            rp_after: 10185,
            rp_delta: 185,
            kills_delta: None,
            screenshot_path: None,
            damage_delta: None,
            teammates: None,
        };
        db::insert_match_if_changed(&mut conn, "PC", "1001", &manual).unwrap();
        // Simulate stale in-memory prev_rp still at 10000
        assert_eq!(prev_rp, Some(10000));

        // 3. Tracker polls 10185 -> must read DB's 10185 and NOT insert a duplicate row
        let dup = process_poll_sample(
            &mut conn, "PC", "1001", 10185, "lobby", "Ash", "2026-12-28 20:16",
            &mut session_primed, &mut prev_rp, &mut prev_state,
        ).unwrap();
        assert_eq!(dup, None);
        assert_eq!(prev_rp, Some(10185));

        // 4. Next match ends at 10250 -> delta must be +65 (from 10185), not +250
        let next_id = process_poll_sample(
            &mut conn, "PC", "1001", 10250, "lobby", "Ash", "2026-12-28 20:32",
            &mut session_primed, &mut prev_rp, &mut prev_state,
        ).unwrap();
        assert!(next_id.is_some());

        let rows = db::get_matches(&conn, "PC", "1001", 20).unwrap();
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[2].rp_before, 10185);
        assert_eq!(rows[2].rp_after, 10250);
        assert_eq!(rows[2].rp_delta, 65);
    }

    #[test]
    fn poll_handles_external_clear_without_stale_delta_and_stamps_active_squad() {
        let mut conn = mem_db();
        db::set_active_squad(&conn, "PC", "1001", &["Alice".into(), "Bob".into()]).unwrap();

        let mut session_primed = true;
        let mut prev_rp = Some(10250);
        let mut prev_state = "lobby".to_string();

        // DB is empty (cleared externally), tracker still has stale prev_rp = 10250
        let id1 = process_poll_sample(
            &mut conn, "PC", "1001", 10300, "lobby", "Ash", "2026-12-28 21:00",
            &mut session_primed, &mut prev_rp, &mut prev_state,
        ).unwrap();
        assert!(id1.is_some());

        // Two subsequent background matches must BOTH be tagged at insert time with no UI mounted
        let id2 = process_poll_sample(
            &mut conn, "PC", "1001", 10420, "lobby", "Ash", "2026-12-28 21:20",
            &mut session_primed, &mut prev_rp, &mut prev_state,
        ).unwrap();
        assert!(id2.is_some());

        let id3 = process_poll_sample(
            &mut conn, "PC", "1001", 10370, "lobby", "Ash", "2026-12-28 21:40",
            &mut session_primed, &mut prev_rp, &mut prev_state,
        ).unwrap();
        assert!(id3.is_some());

        let rows = db::get_matches(&conn, "PC", "1001", 20).unwrap();
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].map_name, "初始基准点");
        assert_eq!(rows[0].rp_delta, 0);
        assert_eq!(rows[0].teammates, Some(Vec::<String>::new()));
        assert_eq!(rows[1].map_name, "排位对局");
        assert_eq!(rows[1].rp_delta, 120);
        assert_eq!(rows[1].teammates, Some(vec!["Alice".to_string(), "Bob".to_string()]));
        assert_eq!(rows[2].map_name, "排位对局");
        assert_eq!(rows[2].rp_delta, -50);
        assert_eq!(rows[2].teammates, Some(vec!["Alice".to_string(), "Bob".to_string()]));
    }
}
