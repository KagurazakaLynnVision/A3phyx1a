//! Internal Windows implementation of the product glass command. The feature
//! substitutes this module for native_glass.rs, so there is only one DWM writer.
use std::{
    cell::OnceCell,
    ffi::c_void,
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
};
use tauri::{AppHandle, Manager, WebviewWindow, WindowEvent};

// Invalidate work waiting for a process check or a turn on the UI thread.
static REVISION: AtomicUsize = AtomicUsize::new(0);

type Hwnd = *mut c_void;
extern "C" {
    fn qa_attach(hwnd: Hwnd) -> i32;
    fn qa_set(hwnd: Hwnd, mode: i32, blur: i32, tint: i32, light: i32, pane: i32, mix: i32) -> i32;
    fn qa_resize(hwnd: Hwnd) -> i32;
    fn qa_detach(hwnd: Hwnd, exiting: i32) -> i32;
}

// Only the setup thread has this identity. Never reconstruct it from IPC.
thread_local! {
    static MAIN: OnceCell<(usize, WebviewWindow)> = const { OnceCell::new() };
}

pub fn setup(app: &tauri::App) -> tauri::Result<()> {
    assert_eq!(app.config().identifier, "com.apexstudio.glassqa");
    let main = app.get_webview_window("main").expect("missing QA main");
    let raw = main.hwnd()?.0 as usize;
    assert_ne!(raw, 0);
    MAIN.with(|slot| assert!(slot.set((raw, main)).is_ok()));
    Ok(())
}

fn check_main(win: &WebviewWindow) -> Result<Hwnd, String> {
    if win.label() != "main" {
        return Err("main only".into());
    }
    let raw = win.hwnd().map_err(|e| e.to_string())?.0 as usize;
    if !MAIN.with(|slot| slot.get().is_some_and(|(saved, _)| *saved == raw)) {
        return Err("main HWND or thread changed".into());
    }
    Ok(raw as Hwnd)
}

fn result(step: &str, hr: i32) -> Result<(), String> {
    if hr != 0 {
        let error = format!("{step} HRESULT 0x{:08X}", hr as u32);
        eprintln!("[host] {error}");
        Err(error)
    } else {
        Ok(())
    }
}

// Reference keys 1 and 2. No raw mode, effect parameters, label or HWND in IPC.
fn material(preset: u8) -> Option<[i32; 4]> {
    match preset {
        1 => Some([8, 3, -10, 5]),
        2 => Some([18, 6, -26, 11]),
        _ => None,
    }
}

fn apply(win: &WebviewWindow, preset: u8, allowed: bool) -> Result<bool, String> {
    let hwnd = check_main(win)?;
    let update = || -> Result<(), String> {
        let [blur, tint, light, pane] = material(preset).ok_or("invalid preset")?;
        let url = win.url().map_err(|e| e.to_string())?;
        if !allowed || url.scheme() != "http" || url.host_str() != Some("tauri.localhost")
            || url.port().is_some() || !matches!(url.path(), "/" | "/index.html")
        {
            return Err(String::from("HostBackdrop unavailable"));
        }
        result("attach", unsafe { qa_attach(hwnd) })?;
        result("set", unsafe { qa_set(hwnd, 0, blur, tint, light, pane, 100) })
    };
    if preset == 0 {
        result("detach", unsafe { qa_detach(hwnd, 0) })?;
        return Ok(false);
    }
    if let Err(err) = update() {
        result("restore", unsafe { qa_detach(hwnd, 0) })?;
        return Err(err);
    }
    Ok(true)
}

#[tauri::command]
pub async fn set_main_native_glass(window: WebviewWindow, preset: u8) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("main only".into());
    }
    let request = REVISION.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
    // Reuse the application's cached game signal before authorizing an attach.
    // Neither the process query nor the acknowledgement may block the UI thread.
    let allowed = material(preset).is_some()
        && tauri::async_runtime::spawn_blocking(|| !crate::hardware::detect_apex_process().running)
            .await.unwrap_or(false);
    let (tx, rx) = mpsc::channel();
    let main = window.clone();
    window.run_on_main_thread(move || {
        let reply = if REVISION.load(Ordering::SeqCst) == request {
            apply(&main, preset, allowed)
        } else {
            Ok(false)
        };
        let _ = tx.send(reply);
    }).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await.map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?
}

fn opaque(win: &WebviewWindow) {
    REVISION.fetch_add(1, Ordering::SeqCst);
    // A fixed local signal, never interpolated code or error text.
    const STOP: &str = concat!(
        "document.documentElement.classList.remove('tauri-frameless');",
        "window.dispatchEvent(new Event('product-host-off'))"
    );
    if win.eval(STOP).is_err() {
        // Even the WebView is unavailable. Do not leave an invisible instance
        // holding the product's shared lock. Run the normal exit cleanups.
        win.app_handle().exit(1);
    }
}

// Called only from the main HWND subclass after native suspension.
#[no_mangle]
extern "C" fn qa_invalidated() {
    let _ = std::panic::catch_unwind(|| {
        MAIN.with(|slot| {
            if let Some((_, main)) = slot.get() {
                opaque(main);
            }
        });
    });
}

pub fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    let closing = match event {
        WindowEvent::CloseRequested { .. } => true,
        WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
        | WindowEvent::Focused(_) => false,
        _ => return,
    };
    let Some(main) = window.get_webview_window("main") else { return };
    let Ok(hwnd) = check_main(&main) else { return };
    if closing {
        REVISION.fetch_add(1, Ordering::SeqCst);
        let _ = result("close", unsafe { qa_detach(hwnd, 0) });
    } else if result("resize", unsafe { qa_resize(hwnd) }).is_err() {
        let _ = result("restore", unsafe { qa_detach(hwnd, 0) });
        opaque(&main);
    }
}

pub fn restore_on_exit(app: &AppHandle) {
    // WM_DESTROY also releases while the HWND is still valid on normal close.
    if let Some(main) = app.get_webview_window("main") {
        if let Ok(hwnd) = check_main(&main) {
            let _ = result("exit", unsafe { qa_detach(hwnd, 1) });
        }
    }
}

#[test]
fn only_reference_presets_can_attach() {
    assert_eq!(material(1), Some([8, 3, -10, 5]));
    assert_eq!(material(2), Some([18, 6, -26, 11]));
    for id in 0..=u8::MAX {
        assert_eq!(material(id).is_some(), matches!(id, 1 | 2));
    }
}
