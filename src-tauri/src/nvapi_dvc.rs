//! Zero-injection NVIDIA Digital Vibrance Control (DVC) via `nvapi64.dll`.
//!
//! Uses:
//! - Public NVAPI initialization / display enumeration:
//!   - `NvAPI_Initialize` (0x0150E828)
//!   - `NvAPI_EnumNvidiaDisplayHandle` (0x9ABDD40D)
//! - Undocumented private DVC Ex interfaces:
//!   - `NvAPI_GetDVCInfoEx` (0x0E45002D)
//!   - `NvAPI_SetDVCLevelEx` (0x4A82C2B1)
//!
//! Affects the NVIDIA driver display register (same mechanism as VibranceGUI);
//! does not read or modify game memory.

#[derive(Debug, Clone)]
pub struct SavedDvc {
    #[cfg_attr(not(windows), allow(dead_code))]
    pub display_index: u32,
    #[cfg_attr(not(windows), allow(dead_code))]
    pub original_level: i32,
}

#[derive(Debug, Clone, Default)]
pub struct DvcApplyResult {
    pub supported: bool,
    pub applied_level: Option<i32>,
    pub saved: Vec<SavedDvc>,
    pub error: Option<String>,
}

/// Maps UI saturation (0..=100, neutral = 50) onto the driver's reported
/// `[min_level, max_level]` around `default_level`.
///
/// Works across all driver conventions:
/// - Modern drivers:  `min=0, max=100, default=50`
/// - Signed legacy:   `min=-63, max=63, default=0`
/// - Unsigned legacy: `min=0, max=63, default=0` (50..=100 boosts from 0 to 63)
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub fn map_saturation_to_dvc(
    saturation: f64,
    min_level: i32,
    max_level: i32,
    default_level: i32,
) -> i32 {
    if min_level >= max_level {
        return default_level;
    }
    let sat = if saturation.is_finite() {
        saturation.clamp(0.0, 100.0)
    } else {
        50.0
    };
    let def = default_level.clamp(min_level, max_level);
    let raw = if sat <= 50.0 {
        if def <= min_level {
            def as f64
        } else {
            min_level as f64 + (def as f64 - min_level as f64) * (sat / 50.0)
        }
    } else if def >= max_level {
        def as f64
    } else {
        def as f64 + (max_level as f64 - def as f64) * ((sat - 50.0) / 50.0)
    };
    (raw.round() as i64).clamp(min_level as i64, max_level as i64) as i32
}

#[cfg(windows)]
mod imp {
    use super::{map_saturation_to_dvc, DvcApplyResult, SavedDvc};
    use core::ffi::{c_char, c_void};
    use std::mem::{size_of, transmute};
    use std::ptr::null_mut;
    use std::sync::OnceLock;

    const NVAPI_ID_INITIALIZE: u32 = 0x0150_E828;
    const NVAPI_ID_ENUM_DISPLAY_HANDLE: u32 = 0x9ABD_D40D;
    const NVAPI_ID_GET_DVC_INFO_EX: u32 = 0x0E45_002D;
    const NVAPI_ID_SET_DVC_LEVEL_EX: u32 = 0x4A82_C2B1;
    const NVAPI_OK: i32 = 0;
    const NVAPI_END_ENUMERATION: i32 = -7;
    const LOAD_LIBRARY_SEARCH_SYSTEM32: u32 = 0x0000_0800;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NvDisplayDvcInfoEx {
        version: u32,
        current_level: i32,
        min_level: i32,
        max_level: i32,
        default_level: i32,
    }

    impl NvDisplayDvcInfoEx {
        fn new() -> Self {
            Self {
                version: (size_of::<Self>() as u32) | (1u32 << 16),
                current_level: 0,
                min_level: 0,
                max_level: 0,
                default_level: 0,
            }
        }
    }

    type QueryInterfaceFn = unsafe extern "C" fn(u32) -> *const c_void;
    type InitializeFn = unsafe extern "C" fn() -> i32;
    type EnumDisplayFn = unsafe extern "C" fn(u32, *mut usize) -> i32;
    type GetDvcInfoExFn = unsafe extern "C" fn(usize, u32, *mut NvDisplayDvcInfoEx) -> i32;
    type SetDvcLevelExFn = unsafe extern "C" fn(usize, u32, *mut NvDisplayDvcInfoEx) -> i32;

    #[link(name = "kernel32")]
    extern "system" {
        fn LoadLibraryExA(
            lp_lib_file_name: *const c_char,
            h_file: *mut c_void,
            dw_flags: u32,
        ) -> *mut c_void;
        fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const c_char) -> *const c_void;
    }

    struct NvApiDvc {
        enum_display: EnumDisplayFn,
        get_dvc_ex: GetDvcInfoExFn,
        set_dvc_ex: SetDvcLevelExFn,
    }

    // Function pointers live inside nvapi64.dll for the process lifetime and never get unloaded.
    unsafe impl Send for NvApiDvc {}
    unsafe impl Sync for NvApiDvc {}

    fn api() -> Option<&'static NvApiDvc> {
        static API: OnceLock<Option<NvApiDvc>> = OnceLock::new();
        API.get_or_init(|| unsafe {
            let module = LoadLibraryExA(
                b"nvapi64.dll\0".as_ptr() as *const c_char,
                null_mut(),
                LOAD_LIBRARY_SEARCH_SYSTEM32,
            );
            if module.is_null() {
                return None;
            }
            let qi_raw = GetProcAddress(module, b"nvapi_QueryInterface\0".as_ptr() as *const c_char);
            if qi_raw.is_null() {
                return None;
            }
            let query: QueryInterfaceFn = transmute(qi_raw);
            let init_raw = query(NVAPI_ID_INITIALIZE);
            let enum_raw = query(NVAPI_ID_ENUM_DISPLAY_HANDLE);
            let get_raw = query(NVAPI_ID_GET_DVC_INFO_EX);
            let set_raw = query(NVAPI_ID_SET_DVC_LEVEL_EX);
            if init_raw.is_null() || enum_raw.is_null() || get_raw.is_null() || set_raw.is_null() {
                return None;
            }
            let init: InitializeFn = transmute(init_raw);
            if init() != NVAPI_OK {
                return None;
            }
            Some(NvApiDvc {
                enum_display: transmute(enum_raw),
                get_dvc_ex: transmute(get_raw),
                set_dvc_ex: transmute(set_raw),
            })
        })
        .as_ref()
    }

    pub fn is_supported() -> bool {
        let Some(nv) = api() else {
            return false;
        };
        for idx in 0..64u32 {
            let mut handle: usize = 0;
            let enum_status = unsafe { (nv.enum_display)(idx, &mut handle) };
            if enum_status == NVAPI_END_ENUMERATION || enum_status != NVAPI_OK || handle == 0 {
                break;
            }
            let mut info = NvDisplayDvcInfoEx::new();
            let get_status = unsafe { (nv.get_dvc_ex)(handle, 0, &mut info) };
            if get_status == NVAPI_OK && info.min_level < info.max_level {
                return true;
            }
        }
        false
    }

    pub fn apply(saturation: f64, existing_saved: &[SavedDvc]) -> DvcApplyResult {
        let Some(nv) = api() else {
            return DvcApplyResult {
                supported: false,
                error: Some("未检测到 System32/nvapi64.dll（需 NVIDIA 显卡驱动）".into()),
                ..Default::default()
            };
        };

        let mut saved = existing_saved.to_vec();
        let mut any_readable = false;
        let mut last_applied: Option<i32> = None;
        let mut last_err: Option<String> = None;

        for idx in 0..64u32 {
            let mut handle: usize = 0;
            let enum_status = unsafe { (nv.enum_display)(idx, &mut handle) };
            if enum_status == NVAPI_END_ENUMERATION || enum_status != NVAPI_OK || handle == 0 {
                break;
            }
            let mut info = NvDisplayDvcInfoEx::new();
            let get_status = unsafe { (nv.get_dvc_ex)(handle, 0, &mut info) };
            if get_status != NVAPI_OK {
                last_err = Some(format!("读取显示器 {} N 卡数字振动失败（状态码 {}）", idx, get_status));
                continue;
            }
            if info.min_level >= info.max_level {
                last_err = Some(format!(
                    "显示器 {} 返回异常 DVC 范围（{}..={}），已跳过",
                    idx, info.min_level, info.max_level
                ));
                continue;
            }
            any_readable = true;
            let original_level = info.current_level;
            let target = map_saturation_to_dvc(
                saturation,
                info.min_level,
                info.max_level,
                info.default_level,
            );
            info.current_level = target;
            let set_status = unsafe { (nv.set_dvc_ex)(handle, 0, &mut info) };
            if set_status == NVAPI_OK {
                if !saved.iter().any(|s| s.display_index == idx) {
                    saved.push(SavedDvc {
                        display_index: idx,
                        original_level,
                    });
                }
                last_applied = Some(target);
            } else {
                last_err = Some(format!("设置显示器 {} N 卡数字振动失败（状态码 {}）", idx, set_status));
            }
        }

        if !any_readable && saved.is_empty() {
            return DvcApplyResult {
                supported: false,
                error: last_err.or_else(|| Some("未枚举到支持 DVC 的 N 卡显示器".into())),
                ..Default::default()
            };
        }

        DvcApplyResult {
            supported: any_readable || !saved.is_empty(),
            applied_level: last_applied,
            saved,
            error: last_err,
        }
    }

    /// Attempts to restore every saved display. Returns `(remaining_unsaved, first_error)`
    /// so failed entries are never silently discarded and can be retried.
    pub fn restore(saved: &[SavedDvc]) -> (Vec<SavedDvc>, Option<String>) {
        let Some(nv) = api() else {
            return (saved.to_vec(), Some("未检测到 System32/nvapi64.dll，无法还原数字振动".into()));
        };
        let mut remaining = Vec::new();
        let mut first_err: Option<String> = None;
        for entry in saved {
            let mut handle: usize = 0;
            let enum_status = unsafe { (nv.enum_display)(entry.display_index, &mut handle) };
            if enum_status != NVAPI_OK || handle == 0 {
                remaining.push(entry.clone());
                if first_err.is_none() {
                    first_err = Some(format!(
                        "未找到显示器 {}（状态码 {}），已保留还原记录待重试",
                        entry.display_index, enum_status
                    ));
                }
                continue;
            }
            let mut info = NvDisplayDvcInfoEx::new();
            let get_status = unsafe { (nv.get_dvc_ex)(handle, 0, &mut info) };
            if get_status != NVAPI_OK || info.min_level >= info.max_level {
                remaining.push(entry.clone());
                if first_err.is_none() {
                    first_err = Some(format!(
                        "还原显示器 {} 读取 DVC 失败或范围异常（状态码 {}）",
                        entry.display_index, get_status
                    ));
                }
                continue;
            }
            info.current_level = entry.original_level.clamp(info.min_level, info.max_level);
            let set_status = unsafe { (nv.set_dvc_ex)(handle, 0, &mut info) };
            if set_status != NVAPI_OK {
                remaining.push(entry.clone());
                if first_err.is_none() {
                    first_err = Some(format!(
                        "还原显示器 {} 写入 DVC 失败（状态码 {}）",
                        entry.display_index, set_status
                    ));
                }
            }
        }
        (remaining, first_err)
    }

    /// Reads current DVC levels for all connected NVIDIA displays WITHOUT modifying them.
    /// Used to persist original values to disk before applying any change.
    pub fn read_current_displays() -> Result<Vec<crate::system_restore::SavedDvcRecord>, String> {
        let Some(nv) = api() else {
            return Err("未检测到 System32/nvapi64.dll（需 NVIDIA 显卡驱动）".into());
        };
        let mut records = Vec::new();
        let mut last_err: Option<String> = None;
        for idx in 0..64u32 {
            let mut handle: usize = 0;
            let enum_status = unsafe { (nv.enum_display)(idx, &mut handle) };
            if enum_status == NVAPI_END_ENUMERATION || enum_status != NVAPI_OK || handle == 0 {
                break;
            }
            let mut info = NvDisplayDvcInfoEx::new();
            let get_status = unsafe { (nv.get_dvc_ex)(handle, 0, &mut info) };
            if get_status != NVAPI_OK || info.min_level >= info.max_level {
                last_err = Some(format!("读取显示器 {} N 卡数字振动失败（状态码 {}）", idx, get_status));
                continue;
            }
            records.push(crate::system_restore::SavedDvcRecord {
                display_index: idx,
                display_name: None,
                original_level: info.current_level,
            });
        }
        if records.is_empty() {
            return Err(last_err.unwrap_or_else(|| "未枚举到支持 DVC 的 N 卡显示器".into()));
        }
        Ok(records)
    }

    pub fn restore_single(display_index: u32, original_level: i32) -> Result<(), String> {
        let (remaining, err) = restore(&[SavedDvc {
            display_index,
            original_level,
        }]);
        if remaining.is_empty() && err.is_none() {
            Ok(())
        } else {
            Err(err.unwrap_or_else(|| format!("显示器 {} 还原数字振动失败", display_index)))
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::{DvcApplyResult, SavedDvc};

    pub fn is_supported() -> bool {
        false
    }

    pub fn apply(_saturation: f64, _existing_saved: &[SavedDvc]) -> DvcApplyResult {
        DvcApplyResult {
            supported: false,
            error: Some("N 卡数字振动控制仅支持 Windows 桌面端".into()),
            ..Default::default()
        }
    }

    pub fn restore(_saved: &[SavedDvc]) -> (Vec<SavedDvc>, Option<String>) {
        (Vec::new(), None)
    }

    pub fn read_current_displays() -> Result<Vec<crate::system_restore::SavedDvcRecord>, String> {
        Err("N 卡数字振动控制仅支持 Windows 桌面端".into())
    }

    pub fn restore_single(_display_index: u32, _original_level: i32) -> Result<(), String> {
        Err("N 卡数字振动控制仅支持 Windows 桌面端".into())
    }
}

pub use imp::{apply, is_supported, read_current_displays, restore, restore_single};

#[cfg(test)]
mod tests {
    use super::map_saturation_to_dvc;

    #[test]
    fn maps_modern_zero_to_hundred_range() {
        assert_eq!(map_saturation_to_dvc(0.0, 0, 100, 50), 0);
        assert_eq!(map_saturation_to_dvc(30.0, 0, 100, 50), 30);
        assert_eq!(map_saturation_to_dvc(50.0, 0, 100, 50), 50);
        assert_eq!(map_saturation_to_dvc(70.0, 0, 100, 50), 70);
        assert_eq!(map_saturation_to_dvc(100.0, 0, 100, 50), 100);
    }

    #[test]
    fn maps_legacy_signed_and_unsigned_ranges() {
        assert_eq!(map_saturation_to_dvc(50.0, -63, 63, 0), 0);
        assert_eq!(map_saturation_to_dvc(0.0, -63, 63, 0), -63);
        assert_eq!(map_saturation_to_dvc(100.0, -63, 63, 0), 63);
        assert_eq!(map_saturation_to_dvc(30.0, 0, 63, 0), 0);
        assert_eq!(map_saturation_to_dvc(100.0, 0, 63, 0), 63);
    }

    #[test]
    fn handles_inverted_and_extreme_ranges_without_panicking() {
        assert_eq!(map_saturation_to_dvc(50.0, 10, 5, 7), 7);
        assert_eq!(map_saturation_to_dvc(25.0, i32::MIN, i32::MAX, 0), i32::MIN / 2);
        assert_eq!(map_saturation_to_dvc(f64::NAN, 0, 100, 50), 50);
    }
}
