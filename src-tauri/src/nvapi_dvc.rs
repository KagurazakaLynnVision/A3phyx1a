//! Zero-injection NVIDIA Digital Vibrance Control (DVC) via `nvapi64.dll`.
//!
//! Uses:
//! - Public NVAPI initialization / display enumeration:
//!   - `NvAPI_Initialize` (0x0150E828)
//!   - `NvAPI_EnumNvidiaDisplayHandle` (0x9ABDD40D)
//!   - `NvAPI_GetAssociatedNvidiaDisplayName` (0x22A78B05)
//!   - `NvAPI_DISP_GetDisplayIdByDisplayName` (0xAE457190)
//! - Undocumented private DVC Ex interfaces:
//!   - `NvAPI_GetDVCInfoEx` (0x0E45002D)
//!   - `NvAPI_SetDVCLevelEx` (0x4A82C2B1)
//! - Win32 `EnumDisplayDevicesW(..., EDD_GET_DEVICE_INTERFACE_NAME)` to bind each
//!   display to its stable PnP monitor interface ID (`pnp:\\?\DISPLAY#...`), falling
//!   back to NVAPI `displayId` (`nvapi:0x...`).
//!
//! Restore NEVER falls back to volatile `display_index`: if a saved stable display ID
//! cannot be uniquely matched on restore, that display is skipped and kept on disk
//! for manual restoration.

#[derive(Debug, Clone)]
pub struct SavedDvc {
    #[cfg_attr(not(windows), allow(dead_code))]
    pub display_id: String,
    #[cfg_attr(not(windows), allow(dead_code))]
    pub display_name: Option<String>,
    #[cfg_attr(not(windows), allow(dead_code))]
    pub display_index: Option<u32>,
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

/// Returns true only when `id` is a verified stable display identifier
/// (`pnp:<device_interface_path>` or `nvapi:0x<hex>`), never a volatile index.
pub fn is_stable_display_id(id: &str) -> bool {
    let trimmed = id.trim();
    if let Some(rest) = trimmed.strip_prefix("pnp:") {
        return !rest.trim().is_empty();
    }
    if let Some(rest) = trimmed.strip_prefix("nvapi:") {
        return !rest.trim().is_empty();
    }
    false
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub enum DvcMatchResult {
    Matched { current_index: u32 },
    NotFound(String),
    Ambiguous(String),
    UnstableIdentifier(String),
}

/// Strictly matches a saved stable display ID against currently enumerated displays
/// `(current_nvapi_index, current_stable_id)`.
/// NEVER falls back to `display_index`: returns an explicit mismatch error instead.
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub fn match_dvc_display_target(
    saved_display_id: &str,
    current_displays: &[(u32, Option<String>)],
) -> DvcMatchResult {
    if !is_stable_display_id(saved_display_id) {
        return DvcMatchResult::UnstableIdentifier(
            "该 DVC 记录缺少稳定的显示器硬件标识（旧版序号记录），为防止拔插/重排后误改其他显示器已跳过自动还原".into(),
        );
    }

    let matches: Vec<u32> = current_displays
        .iter()
        .filter_map(|(idx, cid)| {
            if cid.as_deref() == Some(saved_display_id) {
                Some(*idx)
            } else {
                None
            }
        })
        .collect();

    match matches.as_slice() {
        [only_idx] => DvcMatchResult::Matched {
            current_index: *only_idx,
        },
        [] => DvcMatchResult::NotFound(format!(
            "未匹配到原显示器（标识 {}，可能已拔出或更换接口），为防止误改其他显示器已跳过自动还原",
            saved_display_id
        )),
        _ => DvcMatchResult::Ambiguous(format!(
            "检测到多个显示器共享相同标识（{}），为防止误改已跳过自动还原",
            saved_display_id
        )),
    }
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

#[cfg(any(windows, test))]
const NVAPI_OK: i32 = 0;

#[cfg(any(windows, test))]
#[repr(C)]
#[derive(Clone, Copy)]
struct NvDisplayDvcInfoEx {
    version: u32,
    current_level: i32,
    min_level: i32,
    max_level: i32,
    default_level: i32,
}

#[cfg(any(windows, test))]
impl NvDisplayDvcInfoEx {
    fn new() -> Self {
        Self {
            version: (std::mem::size_of::<Self>() as u32) | (1u32 << 16),
            current_level: 0,
            min_level: 0,
            max_level: 0,
            default_level: 0,
        }
    }
}

#[cfg(any(windows, test))]
fn restore_exact(
    original: i32,
    mut read: impl FnMut(&mut NvDisplayDvcInfoEx) -> i32,
    write: impl FnOnce(&mut NvDisplayDvcInfoEx) -> i32,
) -> Result<(), String> {
    let mut info = NvDisplayDvcInfoEx::new();
    let status = read(&mut info);
    if status != NVAPI_OK {
        return Err(format!("读取 DVC 失败（状态码 {status}）"));
    }
    let (min, max) = (info.min_level, info.max_level);
    if min >= max || !(min..=max).contains(&original) {
        return Err(format!("DVC 原值 {original} 无法在当前驱动范围 {min}..={max} 内还原，已跳过写入"));
    }
    info.current_level = original;
    let status = write(&mut info);
    if status != NVAPI_OK {
        return Err(format!("写入 DVC 失败（状态码 {status}）"));
    }

    // The setter can mutate its argument. Only a fresh driver query proves recovery.
    let mut verified = NvDisplayDvcInfoEx::new();
    let status = read(&mut verified);
    if status != NVAPI_OK {
        return Err(format!("DVC 回读失败（状态码 {status}）"));
    }
    if verified.min_level >= verified.max_level
        || !(verified.min_level..=verified.max_level).contains(&original)
        || verified.current_level != original
    {
        return Err(format!(
            "DVC 回读未确认原值 {original}（当前值 {}，范围 {}..={}）",
            verified.current_level, verified.min_level, verified.max_level
        ));
    }
    Ok(())
}

#[cfg(test)]
pub(crate) fn restore_with_test_driver(
    original: i32,
    min: i32,
    max: i32,
    write: impl FnOnce(i32),
) -> Result<(), String> {
    let current = std::cell::Cell::new(0);
    restore_exact(
        original,
        |info| {
            info.min_level = min;
            info.max_level = max;
            info.current_level = current.get();
            NVAPI_OK
        },
        |info| {
            write(info.current_level);
            current.set(info.current_level);
            NVAPI_OK
        },
    )
}

#[cfg(windows)]
mod imp {
    use super::{
        is_stable_display_id, map_saturation_to_dvc, match_dvc_display_target, restore_exact,
        DvcApplyResult, DvcMatchResult, NvDisplayDvcInfoEx, SavedDvc, NVAPI_OK,
    };
    use core::ffi::{c_char, c_void, CStr};
    use std::mem::{size_of, transmute};
    use std::ptr::null_mut;
    use std::sync::OnceLock;

    const NVAPI_ID_INITIALIZE: u32 = 0x0150_E828;
    const NVAPI_ID_ENUM_DISPLAY_HANDLE: u32 = 0x9ABD_D40D;
    const NVAPI_ID_GET_ASSOCIATED_DISPLAY_NAME: u32 = 0x22A7_8B05;
    const NVAPI_ID_DISP_GET_DISPLAY_ID_BY_NAME: u32 = 0xAE45_7190;
    const NVAPI_ID_GET_DVC_INFO_EX: u32 = 0x0E45_002D;
    const NVAPI_ID_SET_DVC_LEVEL_EX: u32 = 0x4A82_C2B1;
    const NVAPI_END_ENUMERATION: i32 = -7;
    const LOAD_LIBRARY_SEARCH_SYSTEM32: u32 = 0x0000_0800;
    const EDD_GET_DEVICE_INTERFACE_NAME: u32 = 0x0000_0001;

    #[repr(C)]
    struct DisplayDeviceW {
        cb: u32,
        device_name: [u16; 32],
        device_string: [u16; 128],
        state_flags: u32,
        device_id: [u16; 128],
        device_key: [u16; 128],
    }

    impl DisplayDeviceW {
        fn new() -> Self {
            Self {
                cb: size_of::<Self>() as u32,
                device_name: [0; 32],
                device_string: [0; 128],
                state_flags: 0,
                device_id: [0; 128],
                device_key: [0; 128],
            }
        }
    }

    type QueryInterfaceFn = unsafe extern "C" fn(u32) -> *const c_void;
    type InitializeFn = unsafe extern "C" fn() -> i32;
    type EnumDisplayFn = unsafe extern "C" fn(u32, *mut usize) -> i32;
    type GetDisplayNameFn = unsafe extern "C" fn(usize, *mut c_char) -> i32;
    type GetDisplayIdByNameFn = unsafe extern "C" fn(*const c_char, *mut u32) -> i32;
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

    #[link(name = "user32")]
    extern "system" {
        fn EnumDisplayDevicesW(
            lp_device: *const u16,
            i_dev_num: u32,
            lp_display_device: *mut DisplayDeviceW,
            dw_flags: u32,
        ) -> i32;
    }

    struct NvApiDvc {
        enum_display: EnumDisplayFn,
        get_display_name: Option<GetDisplayNameFn>,
        get_display_id_by_name: Option<GetDisplayIdByNameFn>,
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
            let name_raw = query(NVAPI_ID_GET_ASSOCIATED_DISPLAY_NAME);
            let id_raw = query(NVAPI_ID_DISP_GET_DISPLAY_ID_BY_NAME);
            Some(NvApiDvc {
                enum_display: transmute(enum_raw),
                get_display_name: (!name_raw.is_null()).then(|| transmute(name_raw)),
                get_display_id_by_name: (!id_raw.is_null()).then(|| transmute(id_raw)),
                get_dvc_ex: transmute(get_raw),
                set_dvc_ex: transmute(set_raw),
            })
        })
        .as_ref()
    }

    fn utf16_z_to_string(buf: &[u16]) -> String {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..len]).trim().to_string()
    }

    /// Resolves `(stable_display_id, friendly_name)` for an NVAPI display handle.
    /// Prefers Windows PnP monitor interface ID (`pnp:\\?\DISPLAY#...`) via `EnumDisplayDevicesW`,
    /// falling back to NVAPI `displayId` (`nvapi:0x...`). Returns `None` if neither is available.
    fn resolve_display_identity(nv: &NvApiDvc, handle: usize) -> (Option<String>, Option<String>) {
        let Some(get_name) = nv.get_display_name else {
            return (None, None);
        };
        let mut name_buf = [0 as c_char; 64];
        let status = unsafe { get_name(handle, name_buf.as_mut_ptr()) };
        if status != NVAPI_OK {
            return (None, None);
        }
        let gdi_name = unsafe { CStr::from_ptr(name_buf.as_ptr()) }
            .to_string_lossy()
            .trim()
            .to_string();
        if gdi_name.is_empty() {
            return (None, None);
        }

        let wide_gdi: Vec<u16> = gdi_name.encode_utf16().chain(std::iter::once(0)).collect();
        let mut mon = DisplayDeviceW::new();
        let ok = unsafe {
            EnumDisplayDevicesW(
                wide_gdi.as_ptr(),
                0,
                &mut mon,
                EDD_GET_DEVICE_INTERFACE_NAME,
            )
        };
        let friendly = if ok != 0 {
            let s = utf16_z_to_string(&mon.device_string);
            (!s.is_empty()).then_some(s)
        } else {
            None
        };
        if ok != 0 {
            let pnp = utf16_z_to_string(&mon.device_id);
            if !pnp.is_empty() {
                return (Some(format!("pnp:{}", pnp)), friendly.or(Some(gdi_name)));
            }
        }

        if let Some(get_id) = nv.get_display_id_by_name {
            let mut disp_id: u32 = 0;
            if unsafe { get_id(name_buf.as_ptr(), &mut disp_id) } == NVAPI_OK && disp_id != 0 {
                return (
                    Some(format!("nvapi:{:#010x}", disp_id)),
                    friendly.or(Some(gdi_name)),
                );
            }
        }

        (None, friendly.or(Some(gdi_name)))
    }

    struct EnumeratedDisplay {
        index: u32,
        handle: usize,
        stable_id: Option<String>,
        display_name: Option<String>,
    }

    fn enumerate_displays(nv: &NvApiDvc) -> Vec<EnumeratedDisplay> {
        let mut out = Vec::new();
        for idx in 0..64u32 {
            let mut handle: usize = 0;
            let enum_status = unsafe { (nv.enum_display)(idx, &mut handle) };
            if enum_status == NVAPI_END_ENUMERATION || enum_status != NVAPI_OK || handle == 0 {
                break;
            }
            let (stable_id, display_name) = resolve_display_identity(nv, handle);
            out.push(EnumeratedDisplay {
                index: idx,
                handle,
                stable_id,
                display_name,
            });
        }
        out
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

        for disp in enumerate_displays(nv) {
            let mut info = NvDisplayDvcInfoEx::new();
            let get_status = unsafe { (nv.get_dvc_ex)(disp.handle, 0, &mut info) };
            if get_status != NVAPI_OK {
                last_err = Some(format!(
                    "读取显示器 {} N 卡数字振动失败（状态码 {}）",
                    disp.index, get_status
                ));
                continue;
            }
            if info.min_level >= info.max_level {
                last_err = Some(format!(
                    "显示器 {} 返回异常 DVC 范围（{}..={}），已跳过",
                    disp.index, info.min_level, info.max_level
                ));
                continue;
            }
            any_readable = true;
            let Some(stable_id) = disp.stable_id.filter(|id| is_stable_display_id(id)) else {
                last_err = Some(format!(
                    "显示器 {} 无法获取稳定硬件标识，为防止拔插/重排后误还原已跳过修改",
                    disp.index
                ));
                continue;
            };
            let original_level = info.current_level;
            let target = map_saturation_to_dvc(
                saturation,
                info.min_level,
                info.max_level,
                info.default_level,
            );
            info.current_level = target;
            let set_status = unsafe { (nv.set_dvc_ex)(disp.handle, 0, &mut info) };
            if set_status == NVAPI_OK {
                if !saved.iter().any(|s| s.display_id == stable_id) {
                    saved.push(SavedDvc {
                        display_id: stable_id,
                        display_name: disp.display_name,
                        display_index: Some(disp.index),
                        original_level,
                    });
                }
                last_applied = Some(target);
            } else {
                last_err = Some(format!(
                    "设置显示器 {} N 卡数字振动失败（状态码 {}）",
                    disp.index, set_status
                ));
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

    /// Attempts to restore every saved display by strictly matching its stable display ID.
    /// Returns `(remaining_unsaved, first_error)` so unmatched/failed entries are NEVER
    /// applied to a wrong display and are kept on disk for manual recovery.
    pub fn restore(saved: &[SavedDvc]) -> (Vec<SavedDvc>, Option<String>) {
        let Some(nv) = api() else {
            return (
                saved.to_vec(),
                Some("未检测到 System32/nvapi64.dll，无法还原数字振动".into()),
            );
        };
        let current = enumerate_displays(nv);
        let id_table: Vec<(u32, Option<String>)> = current
            .iter()
            .map(|d| (d.index, d.stable_id.clone()))
            .collect();

        let mut remaining = Vec::new();
        let mut first_err: Option<String> = None;

        for entry in saved {
            let target_idx = match match_dvc_display_target(&entry.display_id, &id_table) {
                DvcMatchResult::Matched { current_index } => current_index,
                DvcMatchResult::NotFound(msg)
                | DvcMatchResult::Ambiguous(msg)
                | DvcMatchResult::UnstableIdentifier(msg) => {
                    remaining.push(entry.clone());
                    if first_err.is_none() {
                        first_err = Some(msg);
                    }
                    continue;
                }
            };

            let Some(disp) = current.iter().find(|d| d.index == target_idx) else {
                remaining.push(entry.clone());
                if first_err.is_none() {
                    first_err = Some(format!(
                        "显示器 {} 句柄已失效，已保留还原记录待手动处理",
                        entry.display_id
                    ));
                }
                continue;
            };

            let result = restore_exact(
                entry.original_level,
                |info| unsafe { (nv.get_dvc_ex)(disp.handle, 0, info) },
                |info| unsafe { (nv.set_dvc_ex)(disp.handle, 0, info) },
            );
            if let Err(reason) = result {
                remaining.push(entry.clone());
                if first_err.is_none() {
                    first_err = Some(format!("还原显示器 {} 失败：{reason}", entry.display_id));
                }
            }
        }
        (remaining, first_err)
    }

    /// Reads current DVC levels and stable hardware IDs for all connected NVIDIA displays
    /// WITHOUT modifying them. Refuses if no connected display has a stable hardware ID.
    pub fn read_current_displays() -> Result<Vec<crate::system_restore::SavedDvcRecord>, String> {
        let Some(nv) = api() else {
            return Err("未检测到 System32/nvapi64.dll（需 NVIDIA 显卡驱动）".into());
        };
        let mut records = Vec::new();
        let mut last_err: Option<String> = None;
        for disp in enumerate_displays(nv) {
            let mut info = NvDisplayDvcInfoEx::new();
            let get_status = unsafe { (nv.get_dvc_ex)(disp.handle, 0, &mut info) };
            if get_status != NVAPI_OK || info.min_level >= info.max_level {
                last_err = Some(format!(
                    "读取显示器 {} N 卡数字振动失败（状态码 {}）",
                    disp.index, get_status
                ));
                continue;
            }
            let Some(stable_id) = disp.stable_id.filter(|id| is_stable_display_id(id)) else {
                return Err(format!(
                    "无法获取显示器 {} 的稳定硬件标识，为防止拔插/重排后误改其他显示器已拒绝修改 DVC",
                    disp.index
                ));
            };
            records.push(crate::system_restore::SavedDvcRecord {
                display_id: stable_id,
                display_index: Some(disp.index),
                display_name: disp.display_name,
                original_level: info.current_level,
            });
        }
        if records.is_empty() {
            return Err(last_err.unwrap_or_else(|| "未枚举到支持 DVC 的 N 卡显示器".into()));
        }
        Ok(records)
    }

    pub fn restore_single(display_id: &str, original_level: i32) -> Result<(), String> {
        let (remaining, err) = restore(&[SavedDvc {
            display_id: display_id.to_string(),
            display_name: None,
            display_index: None,
            original_level,
        }]);
        if remaining.is_empty() && err.is_none() {
            Ok(())
        } else {
            Err(err.unwrap_or_else(|| format!("显示器 {} 还原数字振动失败", display_id)))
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

    pub fn restore(saved: &[SavedDvc]) -> (Vec<SavedDvc>, Option<String>) {
        if saved.is_empty() {
            return (Vec::new(), None);
        }
        (saved.to_vec(), Some("N 卡数字振动控制仅支持 Windows 桌面端".into()))
    }

    pub fn read_current_displays() -> Result<Vec<crate::system_restore::SavedDvcRecord>, String> {
        Err("N 卡数字振动控制仅支持 Windows 桌面端".into())
    }

    pub fn restore_single(_display_id: &str, _original_level: i32) -> Result<(), String> {
        Err("N 卡数字振动控制仅支持 Windows 桌面端".into())
    }
}

pub use imp::{apply, is_supported, read_current_displays, restore, restore_single};

#[cfg(test)]
mod tests {
    use super::{is_stable_display_id, map_saturation_to_dvc, match_dvc_display_target, DvcMatchResult};

    #[test]
    fn restore_writes_exact_boundaries_and_requires_fresh_readback() {
        for original in [-63, 63] {
            let actual = std::cell::Cell::new(0);
            let mut reads = 0;
            super::restore_exact(
                original,
                |info| {
                    reads += 1;
                    info.min_level = -63;
                    info.max_level = 63;
                    info.current_level = actual.get();
                    0
                },
                |info| {
                    actual.set(info.current_level);
                    0
                },
            )
            .unwrap();
            assert_eq!(reads, 2);
            assert_eq!(actual.get(), original);
        }
    }

    #[test]
    fn restore_rejects_unverified_driver_success() {
        for (status, min, max, current) in [(-1, 0, 100, 50), (0, 0, 100, 49), (0, 50, 50, 50)] {
            let mut reads = 0;
            let result = super::restore_exact(
                50,
                |info| {
                    reads += 1;
                    if reads == 1 {
                        info.max_level = 100;
                        return 0;
                    }
                    info.min_level = min;
                    info.max_level = max;
                    info.current_level = current;
                    status
                },
                |_| 0,
            );
            assert_eq!(reads, 2);
            assert!(result.is_err());
        }
    }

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

    #[test]
    fn stable_display_id_matches_even_after_display_index_reordering() {
        let current = vec![
            (0, Some("pnp:\\\\?\\DISPLAY#GSM5B55#other".to_string())),
            (1, Some("pnp:\\\\?\\DISPLAY#BNQ7F91#main".to_string())),
        ];
        // Even though BNQ7F91 moved from index 0 to index 1, it matches index 1 precisely.
        assert_eq!(
            match_dvc_display_target("pnp:\\\\?\\DISPLAY#BNQ7F91#main", &current),
            DvcMatchResult::Matched { current_index: 1 }
        );
    }

    #[test]
    fn mismatched_or_unplugged_display_is_never_restored_to_another_display() {
        let current = vec![(0, Some("pnp:\\\\?\\DISPLAY#GSM5B55#other".to_string()))];
        assert!(matches!(
            match_dvc_display_target("pnp:\\\\?\\DISPLAY#BNQ7F91#unplugged", &current),
            DvcMatchResult::NotFound(_)
        ));
    }

    #[test]
    fn ambiguous_or_legacy_index_only_display_id_is_rejected() {
        let dup = vec![
            (0, Some("nvapi:0x80061000".to_string())),
            (1, Some("nvapi:0x80061000".to_string())),
        ];
        assert!(matches!(
            match_dvc_display_target("nvapi:0x80061000", &dup),
            DvcMatchResult::Ambiguous(_)
        ));

        let single = vec![(0, Some("pnp:\\\\?\\DISPLAY#BNQ7F91#main".to_string()))];
        assert!(!is_stable_display_id(""));
        assert!(!is_stable_display_id("0"));
        assert!(matches!(
            match_dvc_display_target("", &single),
            DvcMatchResult::UnstableIdentifier(_)
        ));
        assert!(matches!(
            match_dvc_display_target("0", &single),
            DvcMatchResult::UnstableIdentifier(_)
        ));
    }
}
