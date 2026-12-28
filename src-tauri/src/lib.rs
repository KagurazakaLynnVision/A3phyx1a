mod als;
mod apex_launcher;
mod auto_duck;
mod battery_alert;
mod crosshair;
mod db;
mod display_filter;
mod display_res;
mod feature_flags;
mod hardware;
mod keybinds;
mod mic;
mod monitor_ddc;
mod nvapi_dvc;
mod nvidia;
mod peripherals;
mod ping;
mod r5;
mod screenshot;
mod summary;
mod steam;
mod system_restore;
mod system_tweaks;
mod tracker;
mod updater;
mod videoconfig;

use tauri::{Manager, State};

#[tauri::command]
async fn probe_server_latency() -> Vec<ping::ServerLatencyResult> {
    ping::probe_apex_servers().await
}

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
fn read_mouse_fov_settings() -> Result<keybinds::CurrentMouseFovSettings, String> {
    keybinds::read_mouse_fov_settings()
}

#[tauri::command]
fn apply_ads_scalars(entries: Vec<keybinds::CvarPatchEntry>) -> Result<keybinds::KeybindsState, String> {
    keybinds::apply_ads_scalars(&entries)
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
    let mut rows = db::get_matches(&conn, platform, uid, limit.unwrap_or(2000))?;
    for row in &mut rows {
        row.screenshot_path = row.screenshot_path.take().filter(|name| screenshot::resolve(&dir, name).is_ok());
    }
    Ok(rows)
}

#[tauri::command]
fn record_match(
    state: State<'_, tracker::TrackerState>,
    app: tauri::AppHandle,
    platform: Option<String>,
    uid: Option<String>,
    record: db::NewMatchRecord,
) -> Result<Vec<db::MatchRecord>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let mut conn = db::open_db(&dir)?;
    let platform = platform.as_deref().unwrap_or_default();
    let uid = uid.as_deref().unwrap_or_default();
    if let Some(name) = &record.screenshot_path {
        screenshot::resolve(&dir, name)?;
    }
    db::insert_match_if_changed(&mut conn, platform, uid, &record)?;
    if let Some(latest_rp) = db::get_last_rp(&conn, platform, uid)? {
        state.sync_last_rp(platform, uid, latest_rp);
    }
    db::get_matches(&conn, platform, uid, 2000)
}

#[tauri::command]
fn record_match_snapshot(
    state: State<'_, tracker::TrackerState>,
    app: tauri::AppHandle,
    platform: Option<String>,
    uid: Option<String>,
    record: db::NewMatchRecord,
) -> Result<Vec<db::MatchRecord>, String> {
    record_match(state, app, platform, uid, record)
}

#[tauri::command]
fn get_active_squad(
    app: tauri::AppHandle,
    platform: String,
    uid: String,
) -> Result<Vec<String>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let conn = db::open_db(&dir)?;
    db::get_active_squad(&conn, &platform, &uid)
}

#[tauri::command]
fn set_active_squad(
    app: tauri::AppHandle,
    platform: String,
    uid: String,
    teammates: Vec<String>,
) -> Result<Vec<String>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let conn = db::open_db(&dir)?;
    db::set_active_squad(&conn, &platform, &uid, &teammates)
}

#[tauri::command]
fn set_match_teammates(
    app: tauri::AppHandle,
    platform: String,
    uid: String,
    match_id: i64,
    teammates: Vec<String>,
) -> Result<Vec<String>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let conn = db::open_db(&dir)?;
    db::set_match_teammates(&conn, &platform, &uid, match_id, &teammates)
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

async fn attach_image(
    app: tauri::AppHandle, platform: String, uid: String, match_id: i64, data: Option<String>,
) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db::open_db(&dir)?;
        let exists: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM matches WHERE id=?1 AND platform=?2 AND uid=?3)",
            rusqlite::params![match_id, platform.trim(), uid.trim()], |row| row.get(0),
        ).map_err(|e| e.to_string())?;
        if !exists { return Err("未找到该账号的对局".to_string()); }
        let name = match data {
            Some(raw) => screenshot::save_screenshot_bytes(&dir, &screenshot::decode(&raw)?)?,
            None => screenshot::capture(&dir)?,
        };
        db::attach_match_screenshot(&conn, &platform, &uid, match_id, &name)?;
        Ok(name)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn capture_match_screenshot(
    app: tauri::AppHandle, platform: String, uid: String, match_id: i64,
) -> Result<String, String> {
    attach_image(app, platform, uid, match_id, None).await
}

#[tauri::command]
async fn upload_match_screenshot(
    app: tauri::AppHandle, platform: String, uid: String, match_id: i64, data_base64: String,
) -> Result<String, String> {
    attach_image(app, platform, uid, match_id, Some(data_base64)).await
}

#[tauri::command]
async fn get_match_screenshot(app: tauri::AppHandle, filename: String) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || screenshot::read_screenshot_data_url(&dir, &filename))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn start_auto_tracker(
    app: tauri::AppHandle,
    state: State<'_, tracker::TrackerState>,
    uid: String,
    platform: String,
    api_key: String,
    interval_sec: u64,
    auto_capture: Option<bool>,
) -> Result<tracker::TrackerStatus, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    state.start(dir, uid, platform, api_key, interval_sec, auto_capture.unwrap_or(false));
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
    let res = app.path().resource_dir().ok();
    nvidia::get_status(dir.as_deref(), res.as_deref())
}

#[tauri::command]
fn apply_nvidia_preset(
    app: tauri::AppHandle,
    mode: String,
    nip_xml: String,
) -> Result<String, String> {
    if mode == "sharpen" {
        feature_flags::require_enabled(feature_flags::GatedFeature::DisplayColorFilter)?;
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let res = app.path().resource_dir().ok();
    nvidia::apply_preset(&dir, res.as_deref(), &mode, &nip_xml)
}

#[tauri::command]
async fn download_nvidia_inspector(app: tauri::AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    nvidia::download_inspector(&dir).await
}

#[tauri::command]
fn open_nvidia_tools_dir(app: tauri::AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    nvidia::open_tools_dir(&dir)
}

#[tauri::command]
fn scan_r5_installs() -> r5::R5ScanResult {
    r5::scan_r5()
}

#[tauri::command]
fn apply_r5_low_shadow(
    cfg_path: String,
    sensitivity: String,
    copy_official_binds: bool,
    copy_official_feel: bool,
    snippet_body: String,
) -> Result<String, String> {
    r5::apply_low_shadow_cfg(
        cfg_path,
        sensitivity,
        copy_official_binds,
        copy_official_feel,
        snippet_body,
    )
}

#[tauri::command]
fn sync_r5_official_binds(cfg_path: String) -> Result<String, String> {
    r5::sync_official_binds_only(cfg_path)
}

#[tauri::command]
fn apply_r5_launch_options(cfg_path: String, launch_options: String) -> Result<String, String> {
    r5::apply_r5_launch_options(cfg_path, launch_options)
}

#[tauri::command]
fn restore_r5_cfg(cfg_path: String) -> Result<String, String> {
    r5::restore_cfg_backup(cfg_path)
}

#[tauri::command]
fn launch_r5_launcher(launcher_path: String) -> Result<String, String> {
    r5::launch_r5_launcher(launcher_path)
}

#[tauri::command]
fn open_r5_cfg_dir(cfg_path: String) -> Result<String, String> {
    r5::open_r5_cfg_dir(cfg_path)
}

#[tauri::command]
async fn fetch_r5_servers_and_ping() -> r5::R5ServersResult {
    r5::fetch_r5_servers_and_ping().await
}

#[tauri::command]
async fn probe_r5_custom_host(host: String) -> r5::R5EndpointPing {
    r5::probe_r5_custom_host(host).await
}

#[tauri::command]
async fn check_app_update(
    manifest_url: String,
    current_version: String,
) -> updater::AppUpdateInfo {
    updater::check_app_update(&manifest_url, &current_version).await
}

#[tauri::command]
async fn install_app_update(
    app: tauri::AppHandle,
    url: String,
    expected_sha256: String,
    fallback_urls: Option<Vec<String>>,
    events: tauri::ipc::Channel<serde_json::Value>,
) -> Result<String, String> {
    updater::download_and_install_update(
        app,
        url,
        expected_sha256,
        fallback_urls.unwrap_or_default(),
        events,
    )
    .await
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
fn set_battery_watch(state: State<'_, battery_alert::Monitor>, name: String, seconds: u32, auto: bool) -> Result<(), String> {
    state.configure(name, seconds, auto)
}

#[tauri::command]
fn battery_watch_status(state: State<'_, battery_alert::Monitor>) -> (String, bool, Option<u64>, bool) {
    state.status()
}

#[tauri::command]
async fn test_battery_voice() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| battery_alert::announce(10))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_peripheral_telemetry() -> Result<peripherals::PeripheralTelemetryResponse, String> {
    tauri::async_runtime::spawn_blocking(peripherals::read_peripherals)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn check_bilibili_live_status(uids: Vec<u64>) -> Result<serde_json::Value, String> {
    updater::check_bilibili_live_status(uids).await
}

#[tauri::command]
fn get_display_filter_status(
    state: State<'_, display_filter::DisplayFilterState>,
) -> display_filter::DisplayFilterStatus {
    state.get_status()
}

#[tauri::command]
fn apply_display_color_filter(
    profile: display_filter::DisplayColorProfile,
    state: State<'_, display_filter::DisplayFilterState>,
) -> Result<display_filter::DisplayFilterStatus, String> {
    feature_flags::require_enabled(feature_flags::GatedFeature::DisplayColorFilter)?;
    state.apply(profile)
}

#[tauri::command]
fn restore_display_filter(
    state: State<'_, display_filter::DisplayFilterState>,
) -> Result<display_filter::DisplayFilterStatus, String> {
    state.restore()
}

#[tauri::command]
fn set_display_filter_auto(
    profile: display_filter::DisplayColorProfile,
    state: State<'_, display_filter::DisplayFilterState>,
    enabled: bool,
) -> Result<display_filter::DisplayFilterStatus, String> {
    if enabled {
        feature_flags::require_enabled(feature_flags::GatedFeature::DisplayColorFilter)?;
    }
    state.set_auto(enabled, profile)
}

#[tauri::command]
fn get_display_res_status(
    state: State<'_, display_res::DisplayResState>,
) -> display_res::DisplayResStatus {
    state.get_status()
}

#[tauri::command]
fn apply_display_res_now(
    config: display_res::AutoResConfig,
    state: State<'_, display_res::DisplayResState>,
) -> Result<display_res::DisplayResStatus, String> {
    feature_flags::require_enabled(feature_flags::GatedFeature::DisplayResolutionSwitch)?;
    state.apply_now(config)
}

#[tauri::command]
fn restore_display_res_now(
    state: State<'_, display_res::DisplayResState>,
) -> Result<display_res::DisplayResStatus, String> {
    state.restore_now()
}

#[tauri::command]
fn set_display_res_auto(
    enabled: bool,
    config: display_res::AutoResConfig,
    state: State<'_, display_res::DisplayResState>,
) -> Result<display_res::DisplayResStatus, String> {
    if enabled {
        feature_flags::require_enabled(feature_flags::GatedFeature::DisplayResolutionSwitch)?;
    }
    state.set_auto(enabled, config)
}

#[tauri::command]
async fn get_mic_status(state: State<'_, mic::MicBoostState>) -> Result<mic::MicStatus, String> {
    let mic = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || mic.get_status())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_mic_boost(
    enabled: bool,
    state: State<'_, mic::MicBoostState>,
) -> Result<mic::MicStatus, String> {
    if enabled {
        feature_flags::require_enabled(feature_flags::GatedFeature::MicGainAndApo)?;
    }
    let mic = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || mic.set_boost(enabled))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_mic_settings() -> Result<(), String> {
    mic::open_recording_panel()
}

#[tauri::command]
async fn apply_apo_bolin(
    params: mic::ApoBolinParams,
    state: State<'_, mic::MicBoostState>,
) -> Result<mic::MicStatus, String> {
    feature_flags::require_enabled(feature_flags::GatedFeature::MicGainAndApo)?;
    let mic = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || mic.apply_apo(params))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn clear_apo_bolin(state: State<'_, mic::MicBoostState>) -> Result<mic::MicStatus, String> {
    let mic = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || mic.clear_apo())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn switch_default_mic_to_virtual(
    enabled: bool,
    state: State<'_, mic::MicBoostState>,
) -> Result<mic::MicStatus, String> {
    if enabled {
        feature_flags::require_enabled(feature_flags::GatedFeature::MicGainAndApo)?;
    }
    let mic = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || mic.switch_default_to_virtual(enabled))
        .await
        .map_err(|e| e.to_string())?
}

// Only create a new HTML file in Downloads. Never accept a destination from the WebView.
#[tauri::command]
async fn export_overlay(app: tauri::AppHandle, kind: String, html: String) -> Result<String, String> {
    if !matches!(kind.as_str(), "avatar" | "gamepad") || html.len() > 40 * 1024 * 1024 {
        return Err("导出类型无效或文件超过 40 MB".into());
    }
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Write;
        let name = format!("apex-{}-{}.html", kind, chrono::Utc::now().timestamp_millis());
        let path = dir.join(name);
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&path)
            .map_err(|e| e.to_string())?;
        file.write_all(html.as_bytes()).map_err(|e| e.to_string())?;
        Ok::<String, String>(path.to_string_lossy().into_owned())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_system_restore_report(
    state: State<'_, system_restore::RecoveryReportState>,
) -> system_restore::RecoveryReport {
    state.get()
}

pub fn maybe_run_cli_restore() -> bool {
    if !system_restore::is_restore_cli_arg(std::env::args()) {
        return false;
    }
    match system_restore::run_headless_restore() {
        Ok(report) => {
            if report.has_issues {
                eprintln!(
                    "System restore finished with {} remaining issue(s): {:?}",
                    report.remaining_count, report.failures
                );
            }
        }
        Err(err) => {
            eprintln!("System restore aborted: {err}");
        }
    }
    true
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _single_instance_guard = match system_restore::SingleInstanceGuard::try_acquire() {
        system_restore::SingleInstanceOutcome::Acquired(guard) => Some(guard),
        system_restore::SingleInstanceOutcome::AlreadyRunning => {
            eprintln!("Another XiaoShuiGuaiLab instance is already running; exiting without running startup restore.");
            return;
        }
        system_restore::SingleInstanceOutcome::Failed(err) => {
            eprintln!("Single-instance lock failed ({err}); continuing without startup auto-restore.");
            None
        }
    };
    let is_primary_instance = _single_instance_guard.is_some();

    tauri::Builder::default()
        .manage(crosshair::CrosshairState::default())
        .manage(display_filter::DisplayFilterState::default())
        .manage(display_res::DisplayResState::default())
        .manage(mic::MicBoostState::default())
        .manage(auto_duck::AutoDuck::default())
        .manage(battery_alert::Monitor::default())
        .manage(system_restore::RecoveryReportState::default())
        .setup(move |app| {
            let restore_dir = app
                .path()
                .app_data_dir()
                .ok()
                .or_else(system_restore::SystemRestoreStore::default_app_data_dir);
            if let Some(dir) = restore_dir {
                let store = system_restore::SystemRestoreStore::new(&dir);
                app.state::<display_filter::DisplayFilterState>()
                    .attach_restore_store(store.clone());
                app.state::<mic::MicBoostState>()
                    .attach_restore_store(store.clone());
                if let Some(report) = system_restore::startup_recover_if_primary(
                    is_primary_instance,
                    &store,
                    &mut system_restore::LiveRestoreBackend,
                ) {
                    if report.has_issues {
                        eprintln!("Startup system restore reported issues: {:?}", report);
                    }
                    app.state::<system_restore::RecoveryReportState>().set(report);
                }
            }
            if is_primary_instance {
                app.state::<auto_duck::AutoDuck>().recover(app.handle(), false);
            }
            Ok(())
        })
        .manage(summary::Monitor::default())
        .manage(tracker::TrackerState::default())
        .invoke_handler(tauri::generate_handler![
            get_system_restore_report,
            crosshair::get_crosshair_status,
            crosshair::set_crosshair_config,
            crosshair::set_crosshair_enabled,
            crosshair::list_crosshair_monitors,
            get_display_filter_status,
            apply_display_color_filter,
            restore_display_filter,
            set_display_filter_auto,
            get_display_res_status,
            apply_display_res_now,
            restore_display_res_now,
            set_display_res_auto,
            get_mic_status,
            set_mic_boost,
            open_mic_settings,
            apply_apo_bolin,
            clear_apo_bolin,
            switch_default_mic_to_virtual,
            auto_duck::start_auto_duck,
            auto_duck::stop_auto_duck,
            auto_duck::set_auto_duck,
            summary::start_summary,
            summary::stop_summary,
            summary::trigger_summary_burst,
            probe_server_latency,
            get_hardware_info,
            system_tweaks::get_system_tweaks_status,
            system_tweaks::scan_running_bloatware,
            system_tweaks::open_windows_setting,
            system_tweaks::apply_safe_system_tweaks,
            system_tweaks::restore_safe_system_tweaks,
            system_tweaks::get_debloat_status,
            system_tweaks::apply_safe_debloat_tweaks,
            system_tweaks::restore_safe_debloat_tweaks,
            system_tweaks::get_latency_tweaks_status,
            system_tweaks::apply_safe_latency_tweaks,
            system_tweaks::restore_safe_latency_tweaks,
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
            read_mouse_fov_settings,
            apply_ads_scalars,
            apex_launcher::apex_launcher,
            monitor_ddc::monitor_ddc,
            monitor_ddc::open_inzone_hub,
            list_steam_accounts,
            apply_steam_launch_options,
            get_map_and_servers,
            search_player_stats,
            get_match_history,
            record_match_snapshot,
            record_match,
            get_active_squad,
            set_active_squad,
            set_match_teammates,
            clear_match_history,
            get_game_process_status,
            capture_match_screenshot,
            upload_match_screenshot,
            get_match_screenshot,
            start_auto_tracker,
            stop_auto_tracker,
            get_tracker_status,
            get_nvidia_status,
            apply_nvidia_preset,
            download_nvidia_inspector,
            open_nvidia_tools_dir,
            scan_r5_installs,
            apply_r5_low_shadow,
            sync_r5_official_binds,
            apply_r5_launch_options,
            restore_r5_cfg,
            launch_r5_launcher,
            open_r5_cfg_dir,
            fetch_r5_servers_and_ping,
            probe_r5_custom_host,
            check_app_update,
            install_app_update,
            fetch_remote_json,
            export_overlay,
            open_external_url,
            set_battery_watch,
            battery_watch_status,
            test_battery_voice,
            get_peripheral_telemetry,
            check_bilibili_live_status,
        ])
        .build(tauri::generate_context!())
        .expect("error while building ApexStudio")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<auto_duck::AutoDuck>().recover(app, true);
                crosshair::cleanup_on_exit(&app.state::<crosshair::CrosshairState>());
                let state = app.state::<display_filter::DisplayFilterState>();
                // Stop the watcher and restore any active ramp/DVC before exit.
                if let Err(e) = state.set_auto(false, Default::default()) {
                    eprintln!("Display restoration failed on exit: {e}");
                    let _ = state.set_auto(false, Default::default());
                }
                let res_state = app.state::<display_res::DisplayResState>();
                let _ = res_state.set_auto(false, Default::default());
                let mic_state = app.state::<mic::MicBoostState>();
                mic_state.restore_on_exit();
                let summary_state = app.state::<summary::Monitor>();
                summary_state.stop_child();
            }
        });
}
