use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};

#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayColorProfile {
    preset_id: String,
    #[cfg_attr(not(any(windows, test)), allow(dead_code))]
    gamma: f64,
    #[cfg_attr(not(any(windows, test)), allow(dead_code))]
    black_boost: f64,
    #[cfg_attr(not(any(windows, test)), allow(dead_code))]
    brightness: f64,
    #[cfg_attr(not(any(windows, test)), allow(dead_code))]
    contrast: f64,
    #[cfg_attr(not(any(windows, test)), allow(dead_code))]
    red_gain: f64,
    #[cfg_attr(not(any(windows, test)), allow(dead_code))]
    green_gain: f64,
    #[cfg_attr(not(any(windows, test)), allow(dead_code))]
    blue_gain: f64,
    #[serde(default)]
    saturation: Option<f64>,
    #[serde(default)]
    use_nvidia_dvc: Option<bool>,
    #[serde(default)]
    #[cfg_attr(not(any(windows, test)), allow(dead_code))]
    shadow_indigo: Option<f64>,
    #[serde(default)]
    #[cfg_attr(not(any(windows, test)), allow(dead_code))]
    shadow_toe: Option<f64>,
    #[serde(default)]
    #[cfg_attr(not(any(windows, test)), allow(dead_code))]
    mid_red: Option<f64>,
    #[serde(default)]
    #[cfg_attr(not(any(windows, test)), allow(dead_code))]
    mid_green: Option<f64>,
    #[serde(default)]
    #[cfg_attr(not(any(windows, test)), allow(dead_code))]
    mid_blue: Option<f64>,
}

#[cfg(any(windows, test))]
impl DisplayColorProfile {
    fn ramp(&self) -> [[u16; 256]; 3] {
        fn bounded(value: f64, min: f64, max: f64, fallback: f64) -> f64 {
            if value.is_finite() { value.clamp(min, max) } else { fallback }
        }
        let s_indigo = bounded(self.shadow_indigo.unwrap_or(0.0), 0.0, 100.0, 0.0);
        let s_toe = bounded(self.shadow_toe.unwrap_or(0.0), 0.0, 100.0, 0.0);
        let mid_offsets = [
            bounded(self.mid_red.unwrap_or(0.0), -0.15, 0.15, 0.0),
            bounded(self.mid_green.unwrap_or(0.0), -0.15, 0.15, 0.0),
            bounded(self.mid_blue.unwrap_or(0.0), -0.15, 0.15, 0.0),
        ];
        let advanced = s_indigo != 0.0 || s_toe != 0.0 || mid_offsets.iter().any(|&v| v != 0.0);

        if !advanced {
            // Preserve exact legacy ramp math for existing presets (bit-identical).
            let exponent = bounded(self.gamma, 1.5, 2.8, 2.2) / 2.2;
            let boost = bounded(self.black_boost, 0.0, 20.0, 0.0) * 0.007;
            let brightness = 1.0 + (bounded(self.brightness, 20.0, 100.0, 50.0) - 50.0) * 0.004;
            let contrast = 1.0 + (bounded(self.contrast, 20.0, 100.0, 50.0) - 50.0) * 0.005;
            return [self.red_gain, self.green_gain, self.blue_gain].map(|percent| {
                let gain = bounded(percent / 100.0, 0.45, 1.0, 1.0);
                let mut channel = [0u16; 256];
                for i in 1..256 {
                    let x = i as f64 / 255.0;
                    let lifted = x.powf(exponent) + boost * (1.0 - x).powi(3) * x.sqrt();
                    let y = ((lifted - 0.5) * contrast + 0.5) * brightness * gain;
                    channel[i] = channel[i - 1].max((y.clamp(0.0, 1.0) * 65535.0).round() as u16);
                }
                channel
            });
        }

        // Endpoint-preserving split-tone LUT designed with gpt-6.3-astra:
        // keeps pure black (0) and pure white (65535) exact and enforces strict monotonicity.
        let exponent = bounded(self.gamma, 1.5, 2.8, 2.2) / 2.2;
        let boost = bounded(self.black_boost, 0.0, 20.0, 0.0);
        let brightness = bounded(self.brightness, 0.0, 100.0, 50.0);
        let contrast = bounded(self.contrast, 0.0, 100.0, 50.0);
        let indigo_weights = [-0.020, -0.060, 0.080];
        let gains = [self.red_gain, self.green_gain, self.blue_gain];

        std::array::from_fn(|ch| {
            let gain = bounded(gains[ch] / 100.0, 0.45, 1.15, 1.0);
            let mut channel = [0u16; 256];
            let mut previous: u32 = 0;
            for i in 0..256 {
                let val = if i == 0 {
                    0
                } else if i == 255 {
                    65535
                } else {
                    let x = i as f64 / 255.0;
                    let u = x.powf(exponent);
                    let bell = 4.0 * u * (1.0 - u);
                    let s_curve = bell * (u - 0.5);
                    let toe = (256.0 / 27.0) * u * (1.0 - u).powi(3);
                    let mid = bell * bell;
                    let shadow = (3125.0 / 256.0) * u * (1.0 - u).powi(4);
                    let z = ((u - 0.72) / 0.25).clamp(0.0, 1.0);
                    let protect = 1.0 - z * z * (3.0 - 2.0 * z);
                    let base = u
                        + (brightness - 50.0) * 0.003 * bell
                        + (contrast - 50.0) * 0.005 * s_curve
                        + boost * 0.0015 * toe
                        + s_toe * 0.0006 * toe;
                    let y = base
                        + protect
                            * (mid_offsets[ch] * mid
                                + indigo_weights[ch] * (s_indigo / 100.0) * shadow
                                + (gain - 1.0) * u * bell);
                    let raw = (y.clamp(0.0, 1.0) * 65535.0).round() as u32;
                    let lo = previous + 1;
                    let hi = 65535 - (255 - i as u32);
                    raw.clamp(lo, hi)
                };
                previous = val;
                channel[i] = val as u16;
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
    pub dvc_supported: bool,
    pub dvc_applied: bool,
    pub dvc_current: Option<i32>,
    pub dvc_last_error: Option<String>,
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
    original_dvc: Option<Vec<crate::nvapi_dvc::SavedDvc>>,
    dvc_applied: bool,
    dvc_current: Option<i32>,
    dvc_last_error: Option<String>,
    auto_cancel: Option<Arc<AtomicBool>>,
    restore_store: Option<crate::system_restore::SystemRestoreStore>,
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
        with_screen_dc(|dc| unsafe { SetDeviceGammaRamp(dc, ramp) })?;
        // Windows can return TRUE while silently ignoring SetDeviceGammaRamp (e.g. HDR/ICC override).
        if let Ok(readback) = read_ramp_windows() {
            let max_diff = (0..3)
                .flat_map(|c| (0..256).map(move |i| (c, i)))
                .map(|(c, i)| ramp[c][i].abs_diff(readback[c][i]))
                .max()
                .unwrap_or(0);
            if max_diff > 8192 {
                return Err("系统似乎未真正应用 Gamma 曲线（可能受 HDR 或显卡色彩管理锁定）".into());
            }
        }
        Ok(())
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
            dvc_supported: crate::nvapi_dvc::is_supported(),
            dvc_applied: self.dvc_applied,
            dvc_current: self.dvc_current,
            dvc_last_error: self.dvc_last_error.clone(),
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

    fn restore_dvc(&mut self) -> Result<(), String> {
        let mut saved = self.original_dvc.clone().unwrap_or_default();
        if saved.is_empty() {
            if let Some(ref store) = self.restore_store {
                match store.load_checked() {
                    Ok(Some(persisted)) => {
                        saved = persisted
                            .dvc_displays
                            .values()
                            .map(|r| crate::nvapi_dvc::SavedDvc {
                                display_id: r.display_id.clone(),
                                display_name: r.display_name.clone(),
                                display_index: r.display_index,
                                original_level: r.original_level,
                            })
                            .collect();
                    }
                    Ok(None) => {}
                    Err(corrupted) => {
                        let msg = corrupted.to_user_message();
                        self.dvc_last_error = Some(msg.clone());
                        return Err(msg);
                    }
                }
            }
        }
        if saved.is_empty() {
            self.dvc_applied = false;
            self.dvc_current = None;
            self.dvc_last_error = None;
            return Ok(());
        }
        let (remaining, err) = crate::nvapi_dvc::restore(&saved);
        let succeeded_ids: Vec<String> = saved
            .iter()
            .filter(|s| !remaining.iter().any(|r| r.display_id == s.display_id))
            .map(|s| s.display_id.clone())
            .collect();
        if !succeeded_ids.is_empty() {
            if let Some(ref store) = self.restore_store {
                let _ = store.clear_dvc_displays(&succeeded_ids);
            }
        }
        if remaining.is_empty() {
            self.original_dvc = None;
            self.dvc_applied = false;
            self.dvc_current = None;
        } else {
            self.original_dvc = Some(remaining.clone());
            self.dvc_applied = true;
        }
        let final_err = err.map(|msg| {
            if remaining.is_empty() {
                msg
            } else {
                let steps: Vec<String> = remaining
                    .iter()
                    .map(|r| {
                        crate::system_restore::manual_steps_dvc(
                            &crate::system_restore::SavedDvcRecord {
                                display_id: r.display_id.clone(),
                                display_index: r.display_index,
                                display_name: r.display_name.clone(),
                                original_level: r.original_level,
                            },
                        )
                    })
                    .collect();
                format!("{}。已保留磁盘还原记录；{}", msg, steps.join(" "))
            }
        });
        self.dvc_last_error = final_err.clone();
        match final_err {
            Some(msg) => Err(msg),
            None => Ok(()),
        }
    }

    fn switch(&mut self, apply: bool) -> Result<DisplayFilterStatus, String> {
        if apply {
            let want_dvc = self.profile.use_nvidia_dvc.unwrap_or(true);
            let dvc_sat = self.profile.saturation.filter(|_| want_dvc);
            // Persist original DVC values to disk BEFORE touching display hardware.
            // If persisting fails (or state file is corrupted), abort without modifying DVC or ramp.
            if dvc_sat.is_some() && crate::nvapi_dvc::is_supported() {
                if let Some(ref store) = self.restore_store {
                    let current_displays = crate::nvapi_dvc::read_current_displays().map_err(|e| {
                        self.dvc_last_error = Some(e.clone());
                        e
                    })?;
                    store.record_dvc_originals(&current_displays).map_err(|e| {
                        self.dvc_last_error = Some(e.clone());
                        e
                    })?;
                }
            }

            let ramp_result = self.write_ramp(true);
            self.last_error = ramp_result.as_ref().err().cloned();
            ramp_result?;

            if let Some(sat) = dvc_sat {
                let existing = self.original_dvc.as_deref().unwrap_or(&[]);
                let res = crate::nvapi_dvc::apply(sat, existing);
                if res.supported {
                    if !res.saved.is_empty() {
                        self.original_dvc = Some(res.saved);
                    }
                    self.dvc_applied = res.applied_level.is_some();
                    self.dvc_current = res.applied_level;
                    self.dvc_last_error = res.error;
                } else {
                    self.dvc_applied = false;
                    self.dvc_current = None;
                    self.dvc_last_error = res.error;
                }
            } else {
                let _ = self.restore_dvc();
            }
            self.profile_pending = false;
            self.active_preset_id = self.profile.preset_id.clone();
            self.applied = true;
            return Ok(self.status());
        }

        let ramp_result = self.write_ramp(false);
        self.last_error = ramp_result.as_ref().err().cloned();
        let dvc_result = self.restore_dvc();
        ramp_result?;
        dvc_result?;
        self.profile_pending = false;
        self.active_preset_id = String::new();
        self.applied = false;
        Ok(self.status())
    }
}

impl DisplayFilterState {
    pub fn attach_restore_store(&self, store: crate::system_restore::SystemRestoreStore) {
        self.0.lock().unwrap().restore_store = Some(store);
    }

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
            if inner.original_ramp.is_some() || inner.original_dvc.is_some() {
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
                    let already_restored = !running && current.original_ramp.is_none() && current.original_dvc.is_none();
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

    #[test]
    fn split_tone_presets_preserve_endpoints_and_are_strictly_monotonic() {
        let s15 = DisplayColorProfile {
            gamma: 2.1,
            brightness: 86.0,
            contrast: 100.0,
            red_gain: 100.0,
            green_gain: 100.0,
            blue_gain: 100.0,
            mid_red: Some(0.066),
            mid_green: Some(-0.001),
            mid_blue: Some(-0.068),
            ..Default::default()
        };
        let cold = DisplayColorProfile {
            gamma: 2.12,
            black_boost: 2.0,
            brightness: 54.0,
            contrast: 53.0,
            red_gain: 100.0,
            green_gain: 100.0,
            blue_gain: 100.0,
            shadow_indigo: Some(65.0),
            shadow_toe: Some(22.0),
            mid_red: Some(-0.0435),
            mid_green: Some(0.0),
            mid_blue: Some(0.0493),
            ..Default::default()
        };
        for profile in [s15, cold] {
            let ramp = profile.ramp();
            for channel in ramp {
                assert_eq!(channel[0], 0);
                assert_eq!(channel[255], 65535);
                assert!(channel.windows(2).all(|pair| pair[0] < pair[1]));
            }
        }
        // S15 warm daylight restores red above blue in midtones.
        let s15_ramp = DisplayColorProfile {
            gamma: 2.1,
            brightness: 86.0,
            contrast: 100.0,
            red_gain: 100.0,
            green_gain: 100.0,
            blue_gain: 100.0,
            mid_red: Some(0.066),
            mid_green: Some(-0.001),
            mid_blue: Some(-0.068),
            ..Default::default()
        }
        .ramp();
        assert!(s15_ramp[0][128] > s15_ramp[2][128]);
    }
}
