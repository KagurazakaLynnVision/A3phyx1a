mod als;
mod db;
mod hardware;
mod nvidia;
mod steam;
mod videoconfig;

use tauri::Manager;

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
fn get_match_history(app: tauri::AppHandle) -> Result<Vec<db::MatchRecord>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    db::list_matches(&dir)
}

#[tauri::command]
fn record_match_snapshot(
    app: tauri::AppHandle,
    record: db::NewMatchRecord,
) -> Result<Vec<db::MatchRecord>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    db::insert_match(&dir, &record)?;
    db::list_matches(&dir)
}

#[tauri::command]
fn get_game_process_status() -> hardware::GameProcessStatus {
    hardware::detect_apex_process()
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_hardware_info,
            get_videoconfig_state,
            apply_videoconfig,
            restore_videoconfig_backup,
            set_videoconfig_readonly,
            list_steam_accounts,
            apply_steam_launch_options,
            get_map_and_servers,
            search_player_stats,
            get_match_history,
            record_match_snapshot,
            get_game_process_status,
            get_nvidia_status,
            apply_nvidia_preset,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ApexStudio");
}
