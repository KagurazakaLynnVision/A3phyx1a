// Zero-injection Windows desktop resolution switcher using official user32 display APIs.
// Uses CDS_FULLSCREEN / temporary flags (never CDS_UPDATEREGISTRY) so a reboot always restores native mode.
use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoResConfig {
    pub width: u32,
    pub height: u32,
    pub restore_on_alt_tab: bool,
}

impl Default for AutoResConfig {
    fn default() -> Self {
        Self {
            width: 1920,
            height: 1440,
            restore_on_alt_tab: true,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayResStatus {
    pub supported: bool,
    pub auto_enabled: bool,
    pub applied: bool,
    pub game_running: bool,
    pub game_foreground: bool,
    pub current_width: u32,
    pub current_height: u32,
    pub current_hz: u32,
    pub target_width: u32,
    pub target_height: u32,
    pub restore_on_alt_tab: bool,
    pub last_error: Option<String>,
}

#[derive(Clone, Default)]
pub struct DisplayResState(Arc<Mutex<Inner>>);

#[derive(Default)]
struct Inner {
    auto_enabled: bool,
    applied: bool,
    game_running: bool,
    game_foreground: bool,
    config: AutoResConfig,
    last_error: Option<String>,
    auto_cancel: Option<Arc<AtomicBool>>,
}

#[cfg(windows)]
mod win_disp {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::ptr::null;

    const ENUM_CURRENT_SETTINGS: i32 = -1;
    const DM_PELSWIDTH: u32 = 0x0008_0000;
    const DM_PELSHEIGHT: u32 = 0x0010_0000;
    const DM_DISPLAYFREQUENCY: u32 = 0x0040_0000;
    const DISP_CHANGE_SUCCESSFUL: i32 = 0;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct DevModeW {
        raw: [u8; 220],
    }

    impl DevModeW {
        fn new() -> Self {
            let mut m = Self { raw: [0; 220] };
            let sz = (size_of::<Self>() as u16).to_le_bytes();
            m.raw[68] = sz[0];
            m.raw[69] = sz[1];
            m
        }
        fn get_u32(&self, offset: usize) -> u32 {
            u32::from_le_bytes([
                self.raw[offset],
                self.raw[offset + 1],
                self.raw[offset + 2],
                self.raw[offset + 3],
            ])
        }
        fn set_u32(&mut self, offset: usize, val: u32) {
            let b = val.to_le_bytes();
            self.raw[offset..offset + 4].copy_from_slice(&b);
        }
        fn width(&self) -> u32 {
            self.get_u32(172)
        }
        fn height(&self) -> u32 {
            self.get_u32(176)
        }
        fn hz(&self) -> u32 {
            self.get_u32(184)
        }
    }

    #[link(name = "user32")]
    extern "system" {
        fn EnumDisplaySettingsW(device: *const u16, mode_num: i32, dev_mode: *mut DevModeW) -> i32;
        fn ChangeDisplaySettingsW(dev_mode: *const DevModeW, flags: u32) -> i32;
        fn GetForegroundWindow() -> *mut c_void;
        fn GetWindowThreadProcessId(hwnd: *mut c_void, pid: *mut u32) -> u32;
    }

    pub fn current_mode() -> (u32, u32, u32) {
        let mut dm = DevModeW::new();
        let ok = unsafe { EnumDisplaySettingsW(null(), ENUM_CURRENT_SETTINGS, &mut dm) };
        if ok == 0 {
            return (0, 0, 0);
        }
        (dm.width(), dm.height(), dm.hz())
    }

    pub fn apply_mode(target_w: u32, target_h: u32) -> Result<u32, String> {
        if target_w < 640 || target_h < 480 || target_w > 7680 || target_h > 4320 {
            return Err("目标分辨率超出安全范围（640×480 – 7680×4320）".into());
        }
        // Find the highest refresh rate supported at (target_w, target_h).
        let mut dm = DevModeW::new();
        let mut best_hz: u32 = 0;
        let mut idx = 0;
        while unsafe { EnumDisplaySettingsW(null(), idx, &mut dm) } != 0 {
            if dm.width() == target_w && dm.height() == target_h && dm.hz() > best_hz {
                best_hz = dm.hz();
            }
            idx += 1;
            if idx > 4096 {
                break;
            }
        }
        if best_hz == 0 {
            return Err(format!(
                "当前显示器不支持 {}×{}。请先在 NVIDIA 控制面板 / 显卡驱动中添加该自定义分辨率。",
                target_w, target_h
            ));
        }

        let mut req = DevModeW::new();
        req.set_u32(72, DM_PELSWIDTH | DM_PELSHEIGHT | DM_DISPLAYFREQUENCY);
        req.set_u32(172, target_w);
        req.set_u32(176, target_h);
        req.set_u32(184, best_hz);

        // flags = 0 applies temporarily in-memory without modifying registry defaults.
        let rc = unsafe { ChangeDisplaySettingsW(&req, 0) };
        if rc != DISP_CHANGE_SUCCESSFUL {
            return Err(format!(
                "切换分辨率 {}×{} @ {}Hz 失败（错误码 {}），请在显卡驱动中确认该分辨率可用。",
                target_w, target_h, best_hz, rc
            ));
        }
        Ok(best_hz)
    }

    pub fn restore_native_mode() -> Result<(), String> {
        let rc = unsafe { ChangeDisplaySettingsW(null(), 0) };
        if rc != DISP_CHANGE_SUCCESSFUL {
            return Err(format!("恢复原生桌面分辨率失败（错误码 {}）", rc));
        }
        Ok(())
    }

    pub fn is_apex_foreground() -> bool {
        let hwnd = unsafe { GetForegroundWindow() };
        if hwnd.is_null() {
            return false;
        }
        let mut pid: u32 = 0;
        unsafe {
            GetWindowThreadProcessId(hwnd, &mut pid);
        }
        if pid == 0 {
            return false;
        }
        let mut sys = sysinfo::System::new();
        let target_pid = sysinfo::Pid::from_u32(pid);
        sys.refresh_processes_specifics(
            sysinfo::ProcessesToUpdate::Some(&[target_pid]),
            false,
            sysinfo::ProcessRefreshKind::new(),
        );
        sys.process(target_pid)
            .map(|p| {
                let n = p.name().to_string_lossy().to_lowercase();
                n == "r5apex_dx12.exe" || n == "r5apex.exe"
            })
            .unwrap_or(false)
    }
}

#[cfg(not(windows))]
mod win_disp {
    pub fn current_mode() -> (u32, u32, u32) {
        (0, 0, 0)
    }
    pub fn apply_mode(_: u32, _: u32) -> Result<u32, String> {
        Err("自动切换桌面分辨率仅支持 Windows 桌面版".into())
    }
    pub fn restore_native_mode() -> Result<(), String> {
        Err("自动切换桌面分辨率仅支持 Windows 桌面版".into())
    }
    pub fn is_apex_foreground() -> bool {
        false
    }
}

impl Inner {
    fn status(&self) -> DisplayResStatus {
        let (cw, ch, chz) = win_disp::current_mode();
        DisplayResStatus {
            supported: cfg!(windows),
            auto_enabled: self.auto_enabled,
            applied: self.applied,
            game_running: self.game_running,
            game_foreground: self.game_foreground,
            current_width: cw,
            current_height: ch,
            current_hz: chz,
            target_width: self.config.width,
            target_height: self.config.height,
            restore_on_alt_tab: self.config.restore_on_alt_tab,
            last_error: self.last_error.clone(),
        }
    }

    fn switch(&mut self, apply: bool) -> Result<DisplayResStatus, String> {
        let res = if apply {
            win_disp::apply_mode(self.config.width, self.config.height).map(|_| ())
        } else {
            win_disp::restore_native_mode()
        };
        self.last_error = res.as_ref().err().cloned();
        res?;
        self.applied = apply;
        Ok(self.status())
    }
}

impl DisplayResState {
    pub fn get_status(&self) -> DisplayResStatus {
        self.0.lock().unwrap().status()
    }

    pub fn apply_now(&self, config: AutoResConfig) -> Result<DisplayResStatus, String> {
        let mut inner = self.0.lock().unwrap();
        inner.config = config;
        inner.switch(true)
    }

    pub fn restore_now(&self) -> Result<DisplayResStatus, String> {
        let mut inner = self.0.lock().unwrap();
        inner.switch(false)
    }

    pub fn set_auto(&self, enabled: bool, config: AutoResConfig) -> Result<DisplayResStatus, String> {
        let mut inner = self.0.lock().unwrap();
        inner.config = config;

        if !enabled {
            if let Some(cancel) = inner.auto_cancel.take() {
                cancel.store(true, Ordering::Release);
            }
            inner.auto_enabled = false;
            inner.game_running = false;
            inner.game_foreground = false;
            if inner.applied {
                return inner.switch(false);
            }
            return Ok(inner.status());
        }

        if !cfg!(windows) {
            return Err("自动切换桌面分辨率仅支持 Windows 桌面版".into());
        }

        // If watcher is already running, just update config in place.
        if inner.auto_enabled {
            return Ok(inner.status());
        }

        let cancel = Arc::new(AtomicBool::new(false));
        inner.auto_cancel = Some(cancel.clone());
        inner.auto_enabled = true;
        inner.last_error = None;

        let state = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut unfocused_ticks: u8 = 0;
            while !cancel.load(Ordering::Acquire) {
                let running = crate::hardware::detect_apex_process().running;
                let fg = running && win_disp::is_apex_foreground();
                {
                    let mut cur = state.0.lock().unwrap();
                    if cancel.load(Ordering::Acquire) {
                        break;
                    }
                    cur.game_running = running;
                    cur.game_foreground = fg;
                    let should_apply = if !running {
                        unfocused_ticks = 0;
                        false
                    } else if cur.config.restore_on_alt_tab {
                        if fg {
                            unfocused_ticks = 0;
                            true
                        } else {
                            unfocused_ticks = unfocused_ticks.saturating_add(1);
                            // Wait 1 extra tick (~1.5s) before restoring on Alt-Tab to avoid flicker on brief popups.
                            if unfocused_ticks < 2 {
                                cur.applied
                            } else {
                                false
                            }
                        }
                    } else {
                        unfocused_ticks = 0;
                        true
                    };

                    if should_apply && !cur.applied {
                        let _ = cur.switch(true);
                    } else if !should_apply && cur.applied {
                        let _ = cur.switch(false);
                    }
                }
                tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
            }
        });

        Ok(inner.status())
    }
}
