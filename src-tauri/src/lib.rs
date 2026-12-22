mod als;
mod db;
mod hardware;
mod keybinds;
mod nvidia;
mod steam;
mod system_tweaks;
mod tracker;
mod updater;
mod videoconfig;

use tauri::{Manager, State};

#[tauri::command]
fn get_hardware_info() -> hardware::HardwareInfo {
    hardware::collect_hardware_info()
}

#[tauri::command]
fn get_videoconfig_state() -> Result<videoconfig::VideoConfigState, String> {
    videoconfig::read_state()
}

#[tauri::command]
fn apply_videoconfig(
    config: std::collections::BTreeMap<String, String>,
    set_read_only: bool,
    preserve_audio_gamma: bool,
) -> Result<videoconfig::VideoConfigState, String> {
    videoconfig::apply_config(config, set_read_only, preserve_audio_gamma)
}

#[tauri::command]
fn restore_videoconfig_backup() -> Result<videoconfig::VideoConfigState, String> {
    videoconfig::restore_initial_backup()
}

#[tauri::command]
fn backup_videoconfig_now(note: String) -> Result<videoconfig::VideoConfigState, String> {
    videoconfig::backup_now(&note)
}

#[tauri::command]
fn restore_videoconfig_by_id(backup_id: String) -> Result<videoconfig::VideoConfigState, String> {
    videoconfig::restore_by_id(&backup_id)
}

#[tauri::command]
fn get_keybinds_state() -> Result<keybinds::KeybindsState, String> {
    keybinds::read_state()
}

#[tauri::command]
fn backup_keybinds_now(note: String) -> Result<keybinds::KeybindsState, String> {
    keybinds::backup_now(&note)
}

#[tauri::command]
fn apply_keybinds(entries: Vec<keybinds::KeybindPatchEntry>) -> Result<keybinds::KeybindsState, String> {
    keybinds::apply_keybinds(&entries)
}

#[tauri::command]
fn restore_keybinds_by_id(backup_id: String) -> Result<keybinds::KeybindsState, String> {
    keybinds::restore_by_id(&backup_id)
}

#[tauri::command]
fn set_videoconfig_readonly(read_only: bool) -> Result<bool, String> {
    videoconfig::set_readonly(read_only)
}

#[tauri::command]
fn list_steam_accounts() -> Result<steam::SteamAccountsResponse, String> {
    steam::list_accounts()
}

#[tauri::command]
fn apply_steam_launch_options(
    steam_id3: String,
    launch_options: String,
    restart_steam: bool,
) -> Result<String, String> {
    steam::apply_launch_options(&steam_id3, &launch_options, restart_steam)
}

#[tauri::command]
async fn get_map_and_servers(
    api_key: String,
    worker_url: String,
) -> Result<als::MapAndServersResult, String> {
    als::fetch_map_and_servers(&api_key, &worker_url).await
}

#[tauri::command]
async fn search_player_stats(
    query: String,
    platform: String,
    api_key: String,
) -> Result<als::PlayerSearchResult, String> {
    als::search_player(&query, &platform, &api_key).await
}

#[tauri::command]
fn get_match_history(
    app: tauri::AppHandle,
    platform: Option<String>,
    uid: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<db::MatchRecord>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let conn = db::open_db(&dir)?;
    let platform = platform.as_deref().unwrap_or_default();
    let uid = uid.as_deref().unwrap_or_default();
    db::get_matches(&conn, platform, uid, limit.unwrap_or(200))
}

#[tauri::command]
fn record_match(
    app: tauri::AppHandle,
    platform: Option<String>,
    uid: Option<String>,
    record: db::NewMatchRecord,
) -> Result<Vec<db::MatchRecord>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let conn = db::open_db(&dir)?;
    let platform = platform.as_deref().unwrap_or_default();
    let uid = uid.as_deref().unwrap_or_default();
    db::insert_match(&conn, platform, uid, &record)?;
    db::get_matches(&conn, platform, uid, 200)
}

#[tauri::command]
fn record_match_snapshot(
    app: tauri::AppHandle,
    platform: Option<String>,
    uid: Option<String>,
    record: db::NewMatchRecord,
) -> Result<Vec<db::MatchRecord>, String> {
    record_match(app, platform, uid, record)
}

#[tauri::command]
fn clear_match_history(
    state: State<'_, tracker::TrackerState>,
    app: tauri::AppHandle,
    platform: String,
    uid: String,
) -> Result<usize, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let conn = db::open_db(&dir)?;
    state.clear_history(&conn, &platform, &uid)
}

#[tauri::command]
fn get_game_process_status() -> hardware::GameProcessStatus {
    hardware::detect_apex_process()
}

#[tauri::command]
fn start_auto_tracker(
    app: tauri::AppHandle,
    state: State<'_, tracker::TrackerState>,
    uid: String,
    platform: String,
    api_key: String,
    interval_sec: u64,
) -> Result<tracker::TrackerStatus, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    state.start(dir, uid, platform, api_key, interval_sec);
    Ok(state.get_status())
}

#[tauri::command]
fn stop_auto_tracker(state: State<'_, tracker::TrackerState>) -> tracker::TrackerStatus {
    state.stop();
    state.get_status()
}

#[tauri::command]
fn get_tracker_status(state: State<'_, tracker::TrackerState>) -> tracker::TrackerStatus {
    state.get_status()
}

#[tauri::command]
fn get_nvidia_status(app: tauri::AppHandle) -> nvidia::NvidiaStatus {
    let dir = app.path().app_data_dir().ok();
    nvidia::get_status(dir.as_deref())
}

#[tauri::command]
fn apply_nvidia_preset(
    app: tauri::AppHandle,
    mode: String,
    nip_xml: String,
) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    nvidia::apply_preset(&dir, &mode, &nip_xml)
}

#[tauri::command]
async fn check_app_update(
    manifest_url: String,
    current_version: String,
) -> updater::AppUpdateInfo {
    updater::check_app_update(&manifest_url, &current_version).await
}

#[tauri::command]
async fn fetch_remote_json(url: String) -> Result<serde_json::Value, String> {
    updater::fetch_remote_json(&url).await
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    updater::open_external_url(&url)
}

#[tauri::command]
async fn check_bilibili_live_status(uids: Vec<u64>) -> Result<serde_json::Value, String> {
    updater::check_bilibili_live_status(uids).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(tracker::TrackerState::default())
        .invoke_handler(tauri::generate_handler![
            get_hardware_info,
            system_tweaks::get_system_tweaks_status,
            system_tweaks::apply_safe_system_tweaks,
            system_tweaks::restore_safe_system_tweaks,
            get_videoconfig_state,
            apply_videoconfig,
            restore_videoconfig_backup,
            backup_videoconfig_now,
            restore_videoconfig_by_id,
            set_videoconfig_readonly,
            get_keybinds_state,
            backup_keybinds_now,
            apply_keybinds,
            restore_keybinds_by_id,
            list_steam_accounts,
            apply_steam_launch_options,
            get_map_and_servers,
            search_player_stats,
            get_match_history,
            record_match_snapshot,
            record_match,
            clear_match_history,
            get_game_process_status,
            start_auto_tracker,
            stop_auto_tracker,
            get_tracker_status,
            get_nvidia_status,
            apply_nvidia_preset,
            check_app_update,
            fetch_remote_json,
            open_external_url,
            check_bilibili_live_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ApexStudio");
}
