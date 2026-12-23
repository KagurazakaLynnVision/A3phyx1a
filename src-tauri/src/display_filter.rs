use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};

#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayColorProfile {
    preset_id: String,
    gamma: f64,
    black_boost: f64,
    brightness: f64,
    contrast: f64,
    red_gain: f64,
    green_gain: f64,
    blue_gain: f64,
}

#[cfg(any(windows, test))]
impl DisplayColorProfile {
    fn ramp(&self) -> [[u16; 256]; 3] {
        fn bounded(value: f64, min: f64, max: f64, fallback: f64) -> f64 {
            if value.is_finite() { value.clamp(min, max) } else { fallback }
        }
        let exponent = bounded(self.gamma, 1.5, 2.8, 2.2) / 2.2;
        let boost = bounded(self.black_boost, 0.0, 20.0, 0.0) * 0.007;
        let brightness = 1.0 + (bounded(self.brightness, 20.0, 100.0, 50.0) - 50.0) * 0.004;
        let contrast = 1.0 + (bounded(self.contrast, 20.0, 100.0, 50.0) - 50.0) * 0.005;
        [self.red_gain, self.green_gain, self.blue_gain].map(|percent| {
            let gain = bounded(percent / 100.0, 0.45, 1.0, 1.0);
            let mut channel = [0u16; 256];
            for i in 1..256 {
                let x = i as f64 / 255.0;
                let lifted = x.powf(exponent) + boost * (1.0 - x).powi(3) * x.sqrt();
                let y = ((lifted - 0.5) * contrast + 0.5) * brightness * gain;
                channel[i] = channel[i - 1].max((y.clamp(0.0, 1.0) * 65535.0).round() as u16);
            }
            channel
        })
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayFilterStatus {
    pub active_preset_id: String,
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
    profile_pending: bool,
    active_preset_id: String,
    profile: DisplayColorProfile,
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
            active_preset_id: self.active_preset_id.clone(),
            supported: cfg!(windows),
            applied: self.applied,
            auto_enabled: self.auto_enabled,
            game_running: self.game_running,
            last_error: self.last_error.clone(),
        }
    }

    #[cfg(windows)]
    fn write_ramp(&mut self, apply: bool) -> Result<(), String> {
        use self::windows::{apply_ramp_windows, read_ramp_windows};
        if apply {
            if self.original_ramp.is_none() {
                self.original_ramp = Some(read_ramp_windows()?);
            }
            apply_ramp_windows(&self.profile.ramp())
        } else {
            if let Some(ramp) = &self.original_ramp {
                apply_ramp_windows(ramp)?;
            }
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
        self.profile_pending = false;
        self.active_preset_id = if apply { self.profile.preset_id.clone() } else { String::new() };
        self.applied = apply;
        Ok(self.status())
    }
}

impl DisplayFilterState {
    pub fn get_status(&self) -> DisplayFilterStatus {
        self.0.lock().unwrap().status()
    }

    pub fn apply(&self, profile: DisplayColorProfile) -> Result<DisplayFilterStatus, String> {
        let mut inner = self.0.lock().unwrap();
        inner.profile = profile;
        inner.switch(true)
    }

    pub fn restore(&self) -> Result<DisplayFilterStatus, String> {
        self.0.lock().unwrap().switch(false)
    }

    pub fn set_auto(&self, enabled: bool, profile: DisplayColorProfile) -> Result<DisplayFilterStatus, String> {
        let mut inner = self.0.lock().unwrap();
        if enabled {
            inner.profile = profile;
            if inner.auto_enabled {
                // Coalesce slider edits until the next watcher tick.
                inner.profile_pending = inner.game_running;
                return Ok(inner.status());
            }
        }
        if let Some(cancel) = inner.auto_cancel.take() {
            cancel.store(true, Ordering::Release);
        }
        inner.profile_pending = false;
        inner.auto_enabled = false;
        inner.game_running = false;
        if !enabled {
            if inner.original_ramp.is_some() {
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
                    let needs_update = previous != Some(running) || current.profile_pending;
                    let already_restored = !running && current.original_ramp.is_none();
                    if needs_update && (already_restored || current.switch(running).is_ok())
                    {
                        current.profile_pending = false;
                        previous = Some(running);
                    }
                }
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            }
        });
        Ok(inner.status())
    }
}

#[cfg(test)]
mod tests {
    use super::DisplayColorProfile;

    #[test]
    fn neutral_is_identity_and_extremes_remain_readable() {
        let mut profile = DisplayColorProfile {
            gamma: 2.2,
            brightness: 50.0,
            contrast: 50.0,
            red_gain: 100.0,
            green_gain: 100.0,
            blue_gain: 100.0,
            ..Default::default()
        };
        assert_eq!(profile.ramp(), [std::array::from_fn(|i| i as u16 * 257); 3]);
        profile.gamma = 99.0;
        profile.red_gain = -1.0;
        profile.green_gain = f64::NAN;
        profile.brightness = -99.0;
        profile.contrast = 999.0;
        for channel in profile.ramp() {
            assert_eq!(channel[0], 0);
            assert!(channel[255] > 25000);
            assert!(channel.windows(2).all(|pair| pair[0] <= pair[1]));
        }
    }
}
