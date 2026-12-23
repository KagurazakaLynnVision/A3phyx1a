use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayFilterStatus {
    pub supported: bool,
    pub applied: bool,
    pub auto_enabled: bool,
    pub game_running: bool,
    pub last_error: Option<String>,
}

#[derive(Clone, Default)]
pub struct DisplayFilterState(Arc<Mutex<Inner>>);

#[derive(Default)]
struct Inner {
    applied: bool,
    auto_enabled: bool,
    game_running: bool,
    last_error: Option<String>,
    original_ramp: Option<[[u16; 256]; 3]>,
    auto_cancel: Option<Arc<AtomicBool>>,
}

#[cfg(windows)]
mod windows {
    use core::ffi::c_void;
    use std::ptr::null_mut;

    #[link(name = "user32")]
    extern "system" {
        fn GetDC(hwnd: *mut c_void) -> *mut c_void;
        fn ReleaseDC(hwnd: *mut c_void, hdc: *mut c_void) -> i32;
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn GetDeviceGammaRamp(hdc: *mut c_void, ramp: *mut [[u16; 256]; 3]) -> i32;
        fn SetDeviceGammaRamp(hdc: *mut c_void, ramp: *const [[u16; 256]; 3]) -> i32;
    }

    pub(super) fn build_noname_m10s_ramp() -> [[u16; 256]; 3] {
        [0.83, 0.90, 1.00].map(|gain| {
            let mut channel = [0u16; 256];
            for i in 1..256 {
                let x = i as f64 / 255.0;
                let lifted = x.powf(2.0 / 2.2) + 0.07 * (1.0 - x).powi(3) * x.sqrt();
                let y = ((lifted - 0.5) * 1.06 + 0.5) * 1.03 * gain;
                channel[i] = channel[i - 1].max((y.clamp(0.0, 1.0) * 65535.0).round() as u16);
            }
            channel
        })
    }

    fn with_screen_dc(operation: impl FnOnce(*mut c_void) -> i32) -> Result<(), String> {
        // Both GDI operations are synchronous. Release on the acquiring thread even on failure.
        unsafe {
            let dc = GetDC(null_mut());
            if dc.is_null() {
                return Err("无法获取屏幕设备上下文".into());
            }
            let result = operation(dc);
            ReleaseDC(null_mut(), dc);
            if result == 0 {
                return Err("显卡驱动未能读取或设置 Gamma 曲线".into());
            }
        }
        Ok(())
    }

    pub(super) fn read_ramp_windows() -> Result<[[u16; 256]; 3], String> {
        let mut ramp = [[0; 256]; 3];
        with_screen_dc(|dc| unsafe { GetDeviceGammaRamp(dc, &mut ramp) })?;
        Ok(ramp)
    }

    pub(super) fn apply_ramp_windows(ramp: &[[u16; 256]; 3]) -> Result<(), String> {
        with_screen_dc(|dc| unsafe { SetDeviceGammaRamp(dc, ramp) })
    }
}

impl Inner {
    fn status(&self) -> DisplayFilterStatus {
        DisplayFilterStatus {
            supported: cfg!(windows),
            applied: self.applied,
            auto_enabled: self.auto_enabled,
            game_running: self.game_running,
            last_error: self.last_error.clone(),
        }
    }

    #[cfg(windows)]
    fn write_ramp(&mut self, apply: bool) -> Result<(), String> {
        use self::windows::{apply_ramp_windows, build_noname_m10s_ramp, read_ramp_windows};
        if apply {
            if self.original_ramp.is_none() {
                self.original_ramp = Some(read_ramp_windows()?);
            }
            apply_ramp_windows(&build_noname_m10s_ramp())
        } else {
            let ramp = self.original_ramp.unwrap_or_else(|| {
                [std::array::from_fn(|i| i as u16 * 257); 3]
            });
            apply_ramp_windows(&ramp)?;
            self.original_ramp = None;
            Ok(())
        }
    }

    #[cfg(not(windows))]
    fn write_ramp(&mut self, _: bool) -> Result<(), String> {
        Err("系统级硬件色彩滤镜仅支持 Windows 桌面端".into())
    }

    fn switch(&mut self, apply: bool) -> Result<DisplayFilterStatus, String> {
        let result = self.write_ramp(apply);
        self.last_error = result.as_ref().err().cloned();
        result?;
        self.applied = apply;
        Ok(self.status())
    }
}

impl DisplayFilterState {
    pub fn get_status(&self) -> DisplayFilterStatus {
        self.0.lock().unwrap().status()
    }

    pub fn apply_noname_m10s(&self) -> Result<DisplayFilterStatus, String> {
        self.0.lock().unwrap().switch(true)
    }

    pub fn restore(&self) -> Result<DisplayFilterStatus, String> {
        self.0.lock().unwrap().switch(false)
    }

    pub fn set_auto(&self, enabled: bool) -> Result<DisplayFilterStatus, String> {
        let mut inner = self.0.lock().unwrap();
        if let Some(cancel) = inner.auto_cancel.take() {
            cancel.store(true, Ordering::Release);
        }
        inner.auto_enabled = false;
        inner.game_running = false;
        if !enabled {
            if inner.applied {
                return inner.switch(false);
            }
            return Ok(inner.status());
        }
        if !cfg!(windows) {
            return Err("系统级硬件色彩滤镜仅支持 Windows 桌面端".into());
        }

        let cancel = Arc::new(AtomicBool::new(false));
        inner.auto_cancel = Some(cancel.clone());
        inner.auto_enabled = true;
        let state = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut previous = None;
            while !cancel.load(Ordering::Acquire) {
                let running = crate::hardware::detect_apex_process().running;
                {
                    // Check cancellation under the same lock as the write to prevent late reapplication.
                    let mut current = state.0.lock().unwrap();
                    if cancel.load(Ordering::Acquire) {
                        break;
                    }
                    current.game_running = running;
                    // Retry failed transitions, but preserve manual overrides between transitions.
                    if previous != Some(running)
                        && (current.applied == running || current.switch(running).is_ok())
                    {
                        previous = Some(running);
                    }
                }
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            }
        });
        Ok(inner.status())
    }
}
