//! Main-window-only Windows native Acrylic (DWM) interface.
//!
//! Security & visual boundaries:
//! - Uses public Win32 APIs only (`kernel32`, `user32`, `gdi32`, `dwmapi`).
//!   Never uses private or undocumented Win32 composition APIs.
//! - Strictly restricted to the `main` `tauri::WebviewWindow` belonging to the current process
//!   (`window.label() == "main"`, `IsWindow(hwnd) != 0`, `GetWindowThreadProcessId(hwnd) == GetCurrentProcessId()`).
//!   Never accepts an HWND, window label, or arbitrary DWM attribute from JavaScript.
//! - Executes all DWM mutations on the main thread, captures the initial `DWMWA_SYSTEMBACKDROP_TYPE`
//!   before first mutation, verifies `HRESULT == 0` plus `DwmGetWindowAttribute(38) == 3` readback,
//!   and immediately restores initial DWM state on failure, disable, or process exit.
//! - IMPORTANT: `HRESULT == 0` and `DwmGetWindowAttribute(38) == 3` confirm only that DWM accepted
//!   the public API calls; they do NOT guarantee visual transparency pass. Final mode promotion
//!   requires real Windows 11 visual verification.
//! - Legacy blur-behind clearing condition: Tao 0.38 enables legacy `DwmEnableBlurBehindWindow`
//!   during `WM_CREATE` when `transparent: true` and `!no_redirection_bitmap`. Clearing it is
//!   strictly gated to `WindowsGlassMode::ClearBlurExtendFull` (and restored with Tao's
//!   `CreateRectRgn(0, 0, -1, -1)` region on disable/failure/exit).
//! - Default compile-time mode is `Disabled` (fail-closed) until visual selection between
//!   `extend-full` and `clear-blur-extend-full` is confirmed. Opt in at build time via
//!   `APEX_WIN_NATIVE_GLASS_MODE=extend-full` or `APEX_WIN_NATIVE_GLASS_MODE=clear-blur-extend-full`.

use std::sync::{Arc, Mutex};
use tauri::{AppHandle, State, WebviewWindow};

pub const MAIN_WINDOW_LABEL: &str = "main";
pub const DWMWA_SYSTEMBACKDROP_TYPE: u32 = 38;
pub const DWMSBT_NONE: u32 = 1;
pub const DWMSBT_TRANSIENTWINDOW: u32 = 3;

/// Restricted compile-time mode for Windows DWM native Acrylic.
///
/// Defaults to `Disabled` so an unconfirmed visual variant is never force-enabled in release builds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowsGlassMode {
    Disabled,
    ExtendFull,
    ClearBlurExtendFull,
}

impl WindowsGlassMode {
    pub const fn from_env_str(raw: Option<&str>) -> Self {
        match raw {
            Some(v) if str_eq_const(v, "extend-full") => Self::ExtendFull,
            Some(v) if str_eq_const(v, "clear-blur-extend-full") => Self::ClearBlurExtendFull,
            _ => Self::Disabled,
        }
    }

    pub const fn is_enabled(self) -> bool {
        !matches!(self, Self::Disabled)
    }

    pub const fn clears_legacy_blur_behind(self) -> bool {
        matches!(self, Self::ClearBlurExtendFull)
    }
}

const fn str_eq_const(a: &str, b: &str) -> bool {
    let a = a.as_bytes();
    let b = b.as_bytes();
    if a.len() != b.len() {
        return false;
    }
    let mut i = 0;
    while i < a.len() {
        if a[i] != b[i] {
            return false;
        }
        i += 1;
    }
    true
}

pub const fn compiled_windows_glass_mode() -> WindowsGlassMode {
    WindowsGlassMode::from_env_str(option_env!("APEX_WIN_NATIVE_GLASS_MODE"))
}

pub fn is_main_window_label(label: &str) -> bool {
    label == MAIN_WINDOW_LABEL
}

pub fn resolve_restore_backdrop(initial_backdrop: Option<u32>) -> u32 {
    match initial_backdrop {
        Some(v) if v != DWMSBT_TRANSIENTWINDOW => v,
        _ => DWMSBT_NONE,
    }
}

pub fn verify_apply_outcome(
    blur_hr: Option<i32>,
    extend_hr: i32,
    set_hr: i32,
    readback_hr: i32,
    readback_backdrop: u32,
) -> bool {
    blur_hr.unwrap_or(0) == 0
        && extend_hr == 0
        && set_hr == 0
        && readback_hr == 0
        && readback_backdrop == DWMSBT_TRANSIENTWINDOW
}

#[derive(Debug, Default)]
struct GlassRuntimeState {
    initial_backdrop: Option<u32>,
    initial_border: Option<u32>,
    border_changed: bool,
    applied: bool,
    cleared_legacy_blur: bool,
}

#[derive(Default)]
pub struct NativeGlassState {
    inner: Arc<Mutex<GlassRuntimeState>>,
}

/// Enable or disable Windows native DWM Acrylic for the invoking `main` window only.
///
/// Returns `Ok(true)` only when:
/// 1. Running on Windows with an explicitly enabled compile-time mode,
/// 2. `enable == true`,
/// 3. The invoking window is `main` and owned by the current process,
/// 4. DWM composition is enabled, all DWM calls return `S_OK (0)`, and
///    `DwmGetWindowAttribute(38)` reads back `DWMSBT_TRANSIENTWINDOW (3)`.
///
/// Any failure or `enable == false` restores the captured initial DWM state and returns `Ok(false)`.
#[tauri::command]
pub async fn set_main_native_glass(
    window: WebviewWindow,
    state: State<'_, NativeGlassState>,
    enable: bool,
) -> Result<bool, String> {
    if !is_main_window_label(window.label()) {
        return Ok(false);
    }

    #[cfg(target_os = "windows")]
    {
        let mode = compiled_windows_glass_mode();
        if enable && !mode.is_enabled() {
            return Ok(false);
        }

        let inner = Arc::clone(&state.inner);
        let win_for_main = window.clone();
        let (tx, rx) = std::sync::mpsc::sync_channel::<bool>(1);

        window
            .run_on_main_thread(move || {
                let result = if enable {
                    win32::apply_on_main_thread(&win_for_main, &inner, mode)
                } else {
                    win32::restore_on_main_thread(&win_for_main, &inner);
                    false
                };
                let _ = tx.send(result);
            })
            .map_err(|err| format!("native_glass_main_thread_dispatch_failed:{err}"))?;

        let applied = tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or(false))
            .await
            .unwrap_or(false);
        Ok(applied)
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (state, enable);
        Ok(false)
    }
}

/// Best-effort DWM restoration during `tauri::RunEvent::Exit` (already on main thread).
pub fn restore_on_exit(app: &AppHandle) {
    #[cfg(target_os = "windows")]
    {
        use tauri::Manager;
        let state = app.state::<NativeGlassState>();
        if let Some(main_win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
            win32::restore_on_main_thread(&main_win, &state.inner);
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
    }
}

#[cfg(target_os = "windows")]
mod win32 {
    use super::*;
    use std::ffi::c_void;
    use std::ptr::null_mut;

    type Hwnd = *mut c_void;
    type Hrgn = *mut c_void;
    type Bool = i32;
    type Hresult = i32;

    const DWMWA_BORDER_COLOR: u32 = 34;
    const DWMWA_COLOR_NONE: u32 = 0xFFFF_FFFE;
    const DWMWA_COLOR_DEFAULT: u32 = 0xFFFF_FFFF;

    const DWM_BB_ENABLE: u32 = 0x0000_0001;
    const DWM_BB_BLURREGION: u32 = 0x0000_0002;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Margins {
        cx_left_width: i32,
        cx_right_width: i32,
        cy_top_height: i32,
        cy_bottom_height: i32,
    }

    const FULL_MARGINS: Margins = Margins {
        cx_left_width: -1,
        cx_right_width: -1,
        cy_top_height: -1,
        cy_bottom_height: -1,
    };

    const ZERO_MARGINS: Margins = Margins {
        cx_left_width: 0,
        cx_right_width: 0,
        cy_top_height: 0,
        cy_bottom_height: 0,
    };

    #[repr(C, packed(1))]
    #[derive(Clone, Copy)]
    struct DwmBlurBehind {
        dw_flags: u32,
        f_enable: Bool,
        h_rgn_blur: Hrgn,
        f_transition_on_maximized: Bool,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentProcessId() -> u32;
    }

    #[link(name = "user32")]
    extern "system" {
        fn IsWindow(hwnd: Hwnd) -> Bool;
        fn GetWindowThreadProcessId(hwnd: Hwnd, lpdw_process_id: *mut u32) -> u32;
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn CreateRectRgn(x1: i32, y1: i32, x2: i32, y2: i32) -> Hrgn;
        fn DeleteObject(ho: *mut c_void) -> Bool;
    }

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmIsCompositionEnabled(pf_enabled: *mut Bool) -> Hresult;
        fn DwmGetWindowAttribute(
            hwnd: Hwnd,
            dw_attribute: u32,
            pv_attribute: *mut c_void,
            cb_attribute: u32,
        ) -> Hresult;
        fn DwmSetWindowAttribute(
            hwnd: Hwnd,
            dw_attribute: u32,
            pv_attribute: *const c_void,
            cb_attribute: u32,
        ) -> Hresult;
        fn DwmExtendFrameIntoClientArea(hwnd: Hwnd, p_mar_inset: *const Margins) -> Hresult;
        fn DwmEnableBlurBehindWindow(
            hwnd: Hwnd,
            p_blur_behind: *const DwmBlurBehind,
        ) -> Hresult;
    }

    fn validated_main_hwnd(window: &WebviewWindow) -> Option<Hwnd> {
        if !is_main_window_label(window.label()) {
            return None;
        }
        let raw = window.hwnd().ok()?;
        let hwnd = (raw.0 as isize) as Hwnd;
        if hwnd.is_null() || unsafe { IsWindow(hwnd) } == 0 {
            return None;
        }
        let own_pid = unsafe { GetCurrentProcessId() };
        let mut hwnd_pid: u32 = 0;
        unsafe {
            let _ = GetWindowThreadProcessId(hwnd, &mut hwnd_pid);
        }
        if hwnd_pid == 0 || hwnd_pid != own_pid {
            return None;
        }
        Some(hwnd)
    }

    fn dwm_composition_enabled() -> bool {
        let mut enabled: Bool = 0;
        let hr = unsafe { DwmIsCompositionEnabled(&mut enabled) };
        hr == 0 && enabled != 0
    }

    fn query_backdrop(hwnd: Hwnd) -> (Hresult, u32) {
        let mut backdrop: u32 = 0;
        let hr = unsafe {
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_SYSTEMBACKDROP_TYPE,
                (&mut backdrop as *mut u32).cast::<c_void>(),
                std::mem::size_of::<u32>() as u32,
            )
        };
        (hr, backdrop)
    }

    fn restore_hwnd(hwnd: Hwnd, state: &mut GlassRuntimeState) {
        let _ = unsafe { DwmExtendFrameIntoClientArea(hwnd, &ZERO_MARGINS) };

        if state.cleared_legacy_blur {
            let region = unsafe { CreateRectRgn(0, 0, -1, -1) };
            let restore_bb = DwmBlurBehind {
                dw_flags: DWM_BB_ENABLE | DWM_BB_BLURREGION,
                f_enable: 1,
                h_rgn_blur: region,
                f_transition_on_maximized: 0,
            };
            let _ = unsafe { DwmEnableBlurBehindWindow(hwnd, &restore_bb) };
            if !region.is_null() {
                unsafe {
                    let _ = DeleteObject(region);
                }
            }
            state.cleared_legacy_blur = false;
        }

        if state.border_changed {
            let border = state.initial_border.unwrap_or(DWMWA_COLOR_DEFAULT);
            let _ = unsafe {
                DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR,
                    (&border as *const u32).cast::<c_void>(), std::mem::size_of::<u32>() as u32)
            };
            state.border_changed = false;
            state.initial_border = None;
        }
        let target_backdrop = resolve_restore_backdrop(state.initial_backdrop);
        let _ = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_SYSTEMBACKDROP_TYPE,
                (&target_backdrop as *const u32).cast::<c_void>(),
                std::mem::size_of::<u32>() as u32,
            )
        };
        state.applied = false;
    }

    pub fn apply_on_main_thread(
        window: &WebviewWindow,
        state_lock: &Arc<Mutex<GlassRuntimeState>>,
        mode: WindowsGlassMode,
    ) -> bool {
        if !mode.is_enabled() {
            return false;
        }
        let Some(hwnd) = validated_main_hwnd(window) else {
            return false;
        };
        if !dwm_composition_enabled() {
            return false;
        }

        let Ok(mut state) = state_lock.lock() else {
            return false;
        };

        if !state.applied && state.initial_backdrop.is_none() {
            let (init_hr, init_val) = query_backdrop(hwnd);
            if init_hr == 0 {
                state.initial_backdrop = Some(init_val);
            }
        }

        let mut cleared_now = false;
        let blur_hr = if mode.clears_legacy_blur_behind() {
            let clear_bb = DwmBlurBehind {
                dw_flags: DWM_BB_ENABLE,
                f_enable: 0,
                h_rgn_blur: null_mut(),
                f_transition_on_maximized: 0,
            };
            let hr = unsafe { DwmEnableBlurBehindWindow(hwnd, &clear_bb) };
            if hr == 0 {
                cleared_now = true;
                state.cleared_legacy_blur = true;
            }
            Some(hr)
        } else {
            None
        };

        let extend_hr = unsafe { DwmExtendFrameIntoClientArea(hwnd, &FULL_MARGINS) };

        let backdrop = DWMSBT_TRANSIENTWINDOW;
        let set_hr = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_SYSTEMBACKDROP_TYPE,
                (&backdrop as *const u32).cast::<c_void>(),
                std::mem::size_of::<u32>() as u32,
            )
        };

        if !state.border_changed {
            let mut initial_border: u32 = 0;
            let hr = unsafe {
                DwmGetWindowAttribute(hwnd, DWMWA_BORDER_COLOR,
                    (&mut initial_border as *mut u32).cast::<c_void>(), std::mem::size_of::<u32>() as u32)
            };
            state.initial_border = (hr == 0).then_some(initial_border);
        }
        let border = DWMWA_COLOR_NONE;
        let border_hr = unsafe {
            DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR,
                (&border as *const u32).cast::<c_void>(), std::mem::size_of::<u32>() as u32)
        };
        if border_hr == 0 {
            state.border_changed = true;
        }
        let (readback_hr, readback_backdrop) = query_backdrop(hwnd);

        if border_hr == 0 && verify_apply_outcome(blur_hr, extend_hr, set_hr, readback_hr, readback_backdrop) {
            state.applied = true;
            true
        } else {
            if cleared_now {
                state.cleared_legacy_blur = true;
            }
            restore_hwnd(hwnd, &mut state);
            false
        }
    }

    pub fn restore_on_main_thread(
        window: &WebviewWindow,
        state_lock: &Arc<Mutex<GlassRuntimeState>>,
    ) {
        let Ok(mut state) = state_lock.lock() else {
            return;
        };
        if !state.applied && !state.cleared_legacy_blur && !state.border_changed {
            return;
        }
        if let Some(hwnd) = validated_main_hwnd(window) {
            restore_hwnd(hwnd, &mut state);
        } else {
            state.applied = false;
            state.cleared_legacy_blur = false;
            state.border_changed = false;
            state.initial_border = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mode_parsing_is_fail_closed_by_default() {
        assert_eq!(WindowsGlassMode::from_env_str(None), WindowsGlassMode::Disabled);
        assert_eq!(WindowsGlassMode::from_env_str(Some("")), WindowsGlassMode::Disabled);
        assert_eq!(WindowsGlassMode::from_env_str(Some("off")), WindowsGlassMode::Disabled);
        assert_eq!(WindowsGlassMode::from_env_str(Some("baseline")), WindowsGlassMode::Disabled);
        assert_eq!(WindowsGlassMode::from_env_str(Some("unknown")), WindowsGlassMode::Disabled);
        assert!(!WindowsGlassMode::Disabled.is_enabled());
        assert!(!WindowsGlassMode::Disabled.clears_legacy_blur_behind());
    }

    #[test]
    fn mode_parsing_accepts_only_verified_variants() {
        assert_eq!(
            WindowsGlassMode::from_env_str(Some("extend-full")),
            WindowsGlassMode::ExtendFull
        );
        assert!(WindowsGlassMode::ExtendFull.is_enabled());
        assert!(!WindowsGlassMode::ExtendFull.clears_legacy_blur_behind());

        assert_eq!(
            WindowsGlassMode::from_env_str(Some("clear-blur-extend-full")),
            WindowsGlassMode::ClearBlurExtendFull
        );
        assert!(WindowsGlassMode::ClearBlurExtendFull.is_enabled());
        assert!(WindowsGlassMode::ClearBlurExtendFull.clears_legacy_blur_behind());
    }

    #[test]
    fn main_window_label_guard_is_strict() {
        assert!(is_main_window_label("main"));
        assert!(!is_main_window_label("Main"));
        assert!(!is_main_window_label("preview"));
        assert!(!is_main_window_label(""));
    }

    #[test]
    fn restore_backdrop_preserves_initial_non_acrylic_value() {
        assert_eq!(resolve_restore_backdrop(Some(0)), 0);
        assert_eq!(resolve_restore_backdrop(Some(1)), 1);
        assert_eq!(resolve_restore_backdrop(Some(2)), 2);
        assert_eq!(resolve_restore_backdrop(Some(DWMSBT_TRANSIENTWINDOW)), DWMSBT_NONE);
        assert_eq!(resolve_restore_backdrop(None), DWMSBT_NONE);
    }

    #[test]
    fn verify_apply_outcome_requires_all_ok_and_readback_3() {
        assert!(verify_apply_outcome(None, 0, 0, 0, DWMSBT_TRANSIENTWINDOW));
        assert!(verify_apply_outcome(Some(0), 0, 0, 0, DWMSBT_TRANSIENTWINDOW));
        assert!(!verify_apply_outcome(Some(-1), 0, 0, 0, DWMSBT_TRANSIENTWINDOW));
        assert!(!verify_apply_outcome(None, -1, 0, 0, DWMSBT_TRANSIENTWINDOW));
        assert!(!verify_apply_outcome(None, 0, -1, 0, DWMSBT_TRANSIENTWINDOW));
        assert!(!verify_apply_outcome(None, 0, 0, -1, DWMSBT_TRANSIENTWINDOW));
        assert!(!verify_apply_outcome(None, 0, 0, 0, DWMSBT_NONE));
    }
}
