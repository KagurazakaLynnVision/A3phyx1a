//! Production-identity Windows candidate. UI-thread ownership comes from setup,
//! never from an IPC argument. Only this module links the backdrop ABI.
use std::{
    cell::{Cell, OnceCell},
    ffi::c_void,
    sync::atomic::{AtomicUsize, Ordering},
};
use tauri::{AppHandle, Manager, WebviewWindow, WindowEvent};

type Hwnd = *mut c_void;
extern "C" {
    fn backdrop_enable(hwnd: Hwnd, compact: i32) -> i32;
    fn backdrop_resize(hwnd: Hwnd) -> i32;
    fn backdrop_disable(hwnd: Hwnd, exiting: i32) -> i32;
}

thread_local! {
    static MAIN: OnceCell<(usize, WebviewWindow)> = const { OnceCell::new() };
    static INVALIDATING: Cell<bool> = const { Cell::new(false) };
}

struct ResetFlag<'a>(&'a Cell<bool>);
impl Drop for ResetFlag<'_> {
    fn drop(&mut self) {
        self.0.set(false);
    }
}

static REVISION: AtomicUsize = AtomicUsize::new(0);

fn invalidate() -> usize {
    REVISION.fetch_add(1, Ordering::SeqCst).wrapping_add(1)
}

fn trusted(url: &tauri::Url) -> bool {
    matches!(url.as_str(), "http://tauri.localhost/" | "http://tauri.localhost/index.html")
}

fn note_disable_result(hr: i32, exiting: bool) -> i32 {
    if hr != 0 && !exiting {
        // On ERROR_BUSY (deferred in C++ detach) or any failure, bump revision
        // and force the frontend back to solid immediately instead of ignoring hr.
        backdrop_invalidated();
    }
    hr
}

pub fn navigation_guard() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("backdrop-navigation")
        .on_navigation(|webview, url| {
            if webview.label() != "main" {
                return true;
            }
            if !trusted(url) {
                return false;
            }
            // A reload must not inherit the previous page's outstanding grant.
            invalidate();
            MAIN.with(|slot| {
                if let Some((raw, _)) = slot.get() {
                    let hr = unsafe { backdrop_disable(*raw as Hwnd, 0) };
                    let _ = note_disable_result(hr, false);
                }
            });
            true
        })
        .build()
}

pub fn setup(app: &tauri::App) -> tauri::Result<()> {
    assert_eq!(app.config().identifier, "com.apexstudio.app");
    let main = app.get_webview_window("main").expect("missing main");
    let raw = main.hwnd()?.0 as usize;
    assert_ne!(raw, 0);
    MAIN.with(|slot| assert!(slot.set((raw, main)).is_ok()));
    Ok(())
}

fn owner(win: &WebviewWindow) -> Option<Hwnd> {
    let raw = win.hwnd().ok()?.0 as usize;
    (win.label() == "main" && MAIN.with(|slot| slot.get().is_some_and(|(saved, _)| *saved == raw)))
        .then_some(raw as Hwnd)
}

#[tauri::command]
pub async fn set_main_native_glass(
    window: WebviewWindow,
    enable: bool,
    compact: bool,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Ok(false);
    }
    let request = invalidate();
    let allowed = enable && tauri::async_runtime::spawn_blocking(|| {
        !crate::hardware::detect_apex_process().running
    }).await.unwrap_or(false);
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    let main = window.clone();
    window.run_on_main_thread(move || {
        let Some(hwnd) = owner(&main) else { return };
        if REVISION.load(Ordering::SeqCst) != request {
            let _ = tx.try_send(false);
            return;
        }
        let ready = allowed && main.url().is_ok_and(|url| trusted(&url))
            && unsafe { backdrop_enable(hwnd, i32::from(compact)) } == 0
            && REVISION.load(Ordering::SeqCst) == request;
        if !ready || tx.try_send(true).is_err() {
            let hr = unsafe { backdrop_disable(hwnd, 0) };
            let _ = note_disable_result(hr, false);
            let _ = tx.try_send(false);
        }
    }).map_err(|e| e.to_string())?;
    Ok(rx.recv().await.unwrap_or(false))
}

fn signal(script: &'static str) {
    MAIN.with(|slot| {
        if let Some((_, main)) = slot.get() {
            if main.eval(script).is_err() {
                // Do not strand an invisible single-instance owner.
                main.app_handle().exit(1);
            }
        }
    });
}

// The HWND subclass has already stopped composition, even for a suspended page.
#[no_mangle]
extern "C" fn backdrop_invalidated() {
    invalidate();
    let entered = INVALIDATING.with(|flag| {
        if flag.get() {
            false
        } else {
            flag.set(true);
            true
        }
    });
    if !entered {
        return;
    }
    let _ = std::panic::catch_unwind(|| {
        INVALIDATING.with(|flag| {
            let _reset = ResetFlag(flag);
            signal(concat!(
                "document.documentElement.classList.remove('tauri-frameless');",
                "delete document.documentElement.dataset.hostGlass;",
                "window.dispatchEvent(new Event('backdrop-off'))"
            ));
        });
    });
}

#[no_mangle]
extern "C" fn backdrop_policy_changed() {
    let _ = std::panic::catch_unwind(|| signal("window.dispatchEvent(new Event('backdrop-policy'))"));
}

pub fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    let Some(main) = window.get_webview_window("main") else { return };
    let Some(hwnd) = owner(&main) else { return };
    match event {
        WindowEvent::CloseRequested { .. } => {
            invalidate();
            let hr = unsafe { backdrop_disable(hwnd, 0) };
            let _ = note_disable_result(hr, false);
        }
        WindowEvent::Focused(false) => {
            let hr = unsafe { backdrop_disable(hwnd, 0) };
            if note_disable_result(hr, false) == 0 {
                backdrop_invalidated();
            }
        }
        WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
            if unsafe { backdrop_resize(hwnd) } != 0 {
                let hr = unsafe { backdrop_disable(hwnd, 0) };
                if note_disable_result(hr, false) == 0 {
                    backdrop_invalidated();
                }
            }
        }
        _ => {}
    }
}

pub fn restore_on_exit(app: &AppHandle) {
    invalidate();
    if let Some(hwnd) = app.get_webview_window("main").as_ref().and_then(owner) {
        let hr = unsafe { backdrop_disable(hwnd, 1) };
        let _ = note_disable_result(hr, true);
    }
}

#[test]
fn only_bundled_main_documents_are_trusted() {
    for (url, expected) in [
        ("http://tauri.localhost/", true),
        ("http://tauri.localhost/index.html", true),
        ("http://localhost:5173/", false),
        ("http://tauri.localhost:5173/", false),
        ("http://tauri.localhost.example/", false),
        ("http://user@tauri.localhost/", false),
        ("http://tauri.localhost/index.html?debug", false),
        ("http://tauri.localhost/other", false),
        ("https://tauri.localhost/", false),
    ] {
        assert_eq!(trusted(&tauri::Url::parse(url).unwrap()), expected, "{url}");
    }
}
