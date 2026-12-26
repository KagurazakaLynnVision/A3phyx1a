//! Desktop-only pixel overlay. No game process or graphics API access.
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrosshairConfig {
    enabled: bool,
    preset_id: String,
    color: String,
    opacity: f64,
    outline_enabled: bool,
    outline_color: String,
    outline_width: i32,
    scale: i32,
    thickness: i32,
    length: i32,
    gap: i32,
    dot: bool,
    dot_size: i32,
    offset_x: i32,
    offset_y: i32,
    monitor_index: u16,
    hotkey: String,
}

impl Default for CrosshairConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            preset_id: "lmb-plus".into(),
            color: "#FFFFFF".into(),
            opacity: 1.0,
            outline_enabled: true,
            outline_color: "#000000".into(),
            outline_width: 1,
            scale: 1,
            thickness: 2,
            length: 3,
            gap: 0,
            dot: false,
            dot_size: 2,
            offset_x: 0,
            offset_y: 0,
            monitor_index: 0,
            hotkey: "F8".into(),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CrosshairStatus {
    supported: bool,
    config: CrosshairConfig,
    visible: bool,
    last_error: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct CrosshairMonitor {
    index: usize,
    primary: bool,
    left: i32,
    top: i32,
    width: i32,
    height: i32,
}

#[cfg(any(windows, test))]
fn hotkey(value: &str) -> Result<(u32, u32), String> {
    let mut keys = value.split('+');
    let key = match keys.next_back() {
        Some("F6") => 0x75,
        Some("F7") => 0x76,
        Some("F8") => 0x77,
        Some("F9") => 0x78,
        Some("F10") => 0x79,
        Some("Insert") => 0x2D,
        Some("Home") => 0x24,
        Some("End") => 0x23,
        _ => return Err("不支持的准星热键".into()),
    };
    let mut mods = 0;
    for name in keys {
        let flag = match name {
            "Ctrl" => 2,
            "Alt" => 1,
            "Shift" => 4,
            _ => return Err("不支持的修饰键".into()),
        };
        if mods & flag != 0 {
            return Err("请勿重复使用同一修饰键".into());
        }
        mods |= flag;
    }
    Ok((mods, key))
}

#[cfg(any(windows, test))]
impl CrosshairConfig {
    fn validate(&self) -> Result<(), String> {
        if !matches!(
            self.preset_id.as_str(),
            "lmb-plus"
                | "lmb-smol-plus"
                | "lmb-dot"
                | "dot"
                | "plus"
                | "gap-4"
                | "ring-outlined"
                | "circle-open"
                | "diamond"
                | "custom"
        ) {
            return Err("未知准星预设".into());
        }
        for color in [&self.color, &self.outline_color] {
            if color.len() != 7
                || !color.starts_with('#')
                || !color[1..].bytes().all(|b| b.is_ascii_hexdigit())
            {
                return Err("准星颜色应为 #RRGGBB".into());
            }
        }
        if !(0.1..=1.0).contains(&self.opacity)
            || !(0..=3).contains(&self.outline_width)
            || !(1..=4).contains(&self.scale)
            || !(1..=8).contains(&self.thickness)
            || !(1..=24).contains(&self.length)
            || !(0..=24).contains(&self.gap)
            || !(1..=10).contains(&self.dot_size)
            || !(-64..=64).contains(&self.offset_x)
            || !(-64..=64).contains(&self.offset_y)
        {
            return Err("准星参数超出允许范围".into());
        }
        hotkey(&self.hotkey)?;
        Ok(())
    }
}

// Integer pixel centres, square dilation, then nearest-neighbour scaling.
// The TS preview uses straight RGBA. A layered DIB needs premultiplied BGRA.
#[cfg(any(windows, test))]
fn render_crosshair_bgra(c: &CrosshairConfig) -> (i32, i32, Vec<u8>) {
    debug_assert!(c.validate().is_ok());
    let id = c.preset_id.as_str();
    let (span, stroke, gap, reach) = match id {
        "lmb-smol-plus" => (6, 2, 0, 6),
        "lmb-dot" | "dot" => (4, 0, 0, 0),
        "plus" | "ring-outlined" | "circle-open" => (12, 2, 0, 12),
        "gap-4" => (18, 2, 4, 12),
        "diamond" => (6, 0, 0, 0),
        "custom" => {
            let gap = if c.gap == 0 {
                0
            } else {
                c.gap + (c.gap + c.thickness) % 2
            };
            let reach = 2 * c.length + if gap == 0 { c.thickness } else { gap };
            let span = reach
                .max(c.thickness)
                .max(if c.dot { c.dot_size } else { 0 });
            (span, c.thickness, gap, reach)
        }
        _ => (8, 2, 0, 8),
    };
    let border = if c.outline_enabled && id != "circle-open" {
        c.outline_width
    } else {
        0
    };
    let n = span + 2 * border;
    let inside = |x: i32, y: i32| {
        let r2 = x * x + y * y;
        let centered = |p: i32, size: i32| (p + (span + size) % 2).abs() < size;
        let arm = |p: i32| {
            let distance = (p + (span + reach) % 2).abs();
            distance >= gap && distance < reach
        };
        match id {
            "lmb-dot" => r2 <= 16,
            "dot" => r2 <= 4,
            "ring-outlined" | "circle-open" => r2 <= 144 && r2 > 64,
            "diamond" => x.abs() + y.abs() <= 6,
            _ => {
                (centered(x, stroke) && arm(y))
                    || (centered(y, stroke) && arm(x))
                    || (id == "custom"
                        && c.dot
                        && centered(x, c.dot_size)
                        && centered(y, c.dot_size))
            }
        }
    };
    let mut mask = vec![0usize; (n * n) as usize];
    for y in border..n - border {
        for x in border..n - border {
            if !inside(2 * x + 1 - n, 2 * y + 1 - n) {
                continue;
            }
            for row in y - border..=y + border {
                for col in x - border..=x + border {
                    let cell = &mut mask[(row * n + col) as usize];
                    *cell = (*cell).max(1);
                }
            }
            mask[(y * n + x) as usize] = 2;
        }
    }
    let alpha = (c.opacity * 255.0).round() as u32;
    let pixel = |hex: &str| {
        let rgb = u32::from_str_radix(&hex[1..], 16).unwrap_or_default();
        let channel = |shift: u32| ((((rgb >> shift) & 255) * alpha + 127) / 255) as u8;
        [channel(0), channel(8), channel(16), alpha as u8]
    };
    let palette = [[0; 4], pixel(&c.outline_color), pixel(&c.color)];
    let width = n * c.scale;
    let mut pixels = Vec::with_capacity((width * width * 4) as usize);
    for y in 0..width {
        for x in 0..width {
            pixels.extend_from_slice(&palette[mask[(y / c.scale * n + x / c.scale) as usize]]);
        }
    }
    (width, width, pixels)
}

#[cfg(any(windows, test))]
impl CrosshairMonitor {
    fn origin(&self, width: i32, height: i32, c: &CrosshairConfig) -> (i32, i32) {
        (
            self.left + (self.width - width).div_euclid(2) + c.offset_x,
            self.top + (self.height - height).div_euclid(2) + c.offset_y,
        )
    }
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::panic::catch_unwind;
    use std::ptr::{null, null_mut};
    use std::sync::{mpsc, Mutex};
    use std::thread::{self, JoinHandle};

    type Handle = *mut c_void;
    type WndProc = unsafe extern "system" fn(Handle, u32, usize, isize) -> isize;
    type MonitorEnumProc = unsafe extern "system" fn(Handle, Handle, *mut Rect, isize) -> i32;
    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }
    #[repr(C)]
    struct Size {
        cx: i32,
        cy: i32,
    }
    #[repr(C)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    #[repr(C)]
    struct MonitorInfo {
        cb_size: u32,
        rc_monitor: Rect,
        _rc_work: Rect,
        flags: u32,
    }
    #[repr(C)]
    struct Msg {
        hwnd: Handle,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        pt: Point,
        l_private: u32,
    }
    #[repr(C)]
    struct WndClassW {
        style: u32,
        wnd_proc: WndProc,
        cls_extra: i32,
        wnd_extra: i32,
        instance: Handle,
        icon: Handle,
        cursor: Handle,
        background: Handle,
        menu_name: *const u16,
        class_name: *const u16,
    }
    #[repr(C)]
    #[derive(Default)]
    struct BitmapInfoHeader {
        size: u32,
        width: i32,
        height: i32,
        planes: u16,
        bit_count: u16,
        compression: u32,
        size_image: u32,
        x_pels_per_meter: i32,
        y_pels_per_meter: i32,
        clr_used: u32,
        clr_important: u32,
    }
    #[repr(C)]
    struct RgbQuad {
        blue: u8,
        green: u8,
        red: u8,
        reserved: u8,
    }
    #[repr(C)]
    struct BitmapInfo {
        header: BitmapInfoHeader,
        colors: [RgbQuad; 1],
    }
    #[repr(C)]
    struct BlendFunction {
        op: u8,
        flags: u8,
        source_constant_alpha: u8,
        alpha_format: u8,
    }

    #[cfg(target_pointer_width = "64")]
    const _: () = {
        assert!(size_of::<WndClassW>() == 72 && size_of::<Msg>() == 48);
        assert!(size_of::<Point>() == 8 && size_of::<Size>() == 8 && size_of::<Rect>() == 16);
        assert!(size_of::<MonitorInfo>() == 40 && size_of::<BitmapInfoHeader>() == 40);
        assert!(size_of::<BitmapInfo>() == 44 && size_of::<BlendFunction>() == 4);
        assert!(std::mem::offset_of!(Msg, l_private) == 44);
        assert!(std::mem::offset_of!(WndClassW, class_name) == 64);
    };

    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentThreadId() -> u32;
        fn GetModuleHandleW(name: *const u16) -> Handle;
    }
    #[link(name = "user32")]
    extern "system" {
        fn SetThreadDpiAwarenessContext(context: Handle) -> Handle;
        fn EnumDisplayMonitors(
            dc: Handle,
            clip: *const Rect,
            callback: MonitorEnumProc,
            data: isize,
        ) -> i32;
        fn GetMonitorInfoW(monitor: Handle, info: *mut MonitorInfo) -> i32;
        fn RegisterClassW(class: *const WndClassW) -> u16;
        fn UnregisterClassW(name: *const u16, instance: Handle) -> i32;
        fn CreateWindowExW(
            ex_style: u32,
            class: *const u16,
            title: *const u16,
            style: u32,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            parent: Handle,
            menu: Handle,
            instance: Handle,
            param: *mut c_void,
        ) -> Handle;
        fn DestroyWindow(hwnd: Handle) -> i32;
        fn ShowWindow(hwnd: Handle, command: i32) -> i32;
        fn DefWindowProcW(hwnd: Handle, msg: u32, w: usize, l: isize) -> isize;
        fn GetMessageW(msg: *mut Msg, hwnd: Handle, min: u32, max: u32) -> i32;
        fn DispatchMessageW(msg: *const Msg) -> isize;
        fn PostThreadMessageW(id: u32, msg: u32, w: usize, l: isize) -> i32;
        fn RegisterHotKey(hwnd: Handle, id: i32, mods: u32, vk: u32) -> i32;
        fn UnregisterHotKey(hwnd: Handle, id: i32) -> i32;
        fn UpdateLayeredWindow(
            hwnd: Handle,
            dst: Handle,
            pos: *mut Point,
            size: *mut Size,
            src: Handle,
            origin: *mut Point,
            key: u32,
            blend: *mut BlendFunction,
            flags: u32,
        ) -> i32;
    }
    #[link(name = "gdi32")]
    extern "system" {
        fn CreateCompatibleDC(dc: Handle) -> Handle;
        fn CreateDIBSection(
            dc: Handle,
            info: *const BitmapInfo,
            usage: u32,
            bits: *mut *mut c_void,
            section: Handle,
            offset: u32,
        ) -> Handle;
        fn SelectObject(dc: Handle, object: Handle) -> Handle;
        fn DeleteObject(object: Handle) -> i32;
        fn DeleteDC(dc: Handle) -> i32;
    }

    const WM_DISPLAYCHANGE: u32 = 0x007E;
    const WM_DPICHANGED: u32 = 0x02E0;
    const WM_HOTKEY: u32 = 0x0312;
    const WM_CLOSE: u32 = 0x0010;
    const WM_REQUEST: u32 = 0x8001;
    const WM_EXIT: u32 = 0x8002;
    const WM_REFRESH: u32 = 0x8003;
    const WS_EX_LAYERED: u32 = 0x80000;
    const WS_EX_TRANSPARENT: u32 = 0x20;
    const WS_EX_TOPMOST: u32 = 0x08;
    const WS_EX_TOOLWINDOW: u32 = 0x80;
    const WS_EX_NOACTIVATE: u32 = 0x08000000;
    const WS_POPUP: u32 = 0x80000000;
    const MOD_NOREPEAT: u32 = 0x4000;
    const SW_HIDE: i32 = 0;
    const SW_SHOWNOACTIVATE: i32 = 4;
    const ULW_ALPHA: u32 = 2;
    const AC_SRC_OVER: u8 = 0;
    const AC_SRC_ALPHA: u8 = 1;
    const DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2: Handle = -4isize as Handle;

    fn failure(context: &str) -> String {
        format!("{context}失败（{}）", std::io::Error::last_os_error())
    }

    unsafe extern "system" fn wnd_proc(hwnd: Handle, msg: u32, w: usize, l: isize) -> isize {
        catch_unwind(|| match msg {
            // Defer resize outside any reentrant UpdateLayeredWindow call.
            WM_DISPLAYCHANGE | WM_DPICHANGED => {
                PostThreadMessageW(GetCurrentThreadId(), WM_REFRESH, 0, 0);
                0
            }
            WM_CLOSE => 0, // Only the owner loop may destroy the window.
            _ => DefWindowProcW(hwnd, msg, w, l),
        })
        .unwrap_or(0)
    }

    unsafe extern "system" fn collect_monitor(
        monitor: Handle,
        _: Handle,
        _: *mut Rect,
        data: isize,
    ) -> i32 {
        catch_unwind(|| {
            let mut info: MonitorInfo = zeroed();
            info.cb_size = size_of::<MonitorInfo>() as u32;
            if GetMonitorInfoW(monitor, &mut info) == 0 {
                return 0;
            }
            let rect = info.rc_monitor;
            let list = &mut *(data as *mut Vec<CrosshairMonitor>);
            list.push(CrosshairMonitor {
                index: 0,
                primary: info.flags & 1 != 0,
                left: rect.left,
                top: rect.top,
                width: rect.right - rect.left,
                height: rect.bottom - rect.top,
            });
            1
        })
        .unwrap_or(0)
    }

    fn monitors() -> Result<Vec<CrosshairMonitor>, String> {
        let mut list = Vec::<CrosshairMonitor>::new();
        let data = &mut list as *mut _ as isize;
        if unsafe { EnumDisplayMonitors(null_mut(), null(), collect_monitor, data) } == 0
            || list.is_empty()
        {
            return Err("无法枚举显示器".into());
        }
        list.sort_by_key(|m| (!m.primary, m.left, m.top));
        for (index, monitor) in list.iter_mut().enumerate() {
            monitor.index = index;
        }
        Ok(list)
    }

    // The DIB is needed only for one upload. Always deselect before deletion.
    struct Surface {
        dc: Handle,
        bitmap: Handle,
        previous: Handle,
    }
    impl Drop for Surface {
        fn drop(&mut self) {
            unsafe {
                if !self.previous.is_null() {
                    SelectObject(self.dc, self.previous);
                }
                if !self.bitmap.is_null() {
                    DeleteObject(self.bitmap);
                }
                DeleteDC(self.dc);
            }
        }
    }

    fn paint(hwnd: Handle, c: &CrosshairConfig) -> Result<(), String> {
        let list = monitors()?;
        let screen = list.get(c.monitor_index as usize).unwrap_or(&list[0]);
        let (w, h, pixels) = render_crosshair_bgra(c);
        // Remove preset padding while preserving its centre. Add one clear
        // pixel on every side, independent of scale.
        let mut left = w;
        let mut top = h;
        let mut right = 0;
        let mut bottom = 0;
        for (i, pixel) in pixels.chunks_exact(4).enumerate() {
            if pixel[3] == 0 {
                continue;
            }
            let (x, y) = (i as i32 % w, i as i32 / w);
            left = left.min(x);
            top = top.min(y);
            right = right.max(x + 1);
            bottom = bottom.max(y + 1);
        }
        if right <= left || bottom <= top {
            return Err("准星图案为空".into());
        }
        let width = right - left + 2;
        let height = bottom - top + 2;
        let (x, y) = screen.origin(w, h, c);
        let mut dst = Point {
            x: x + left - 1,
            y: y + top - 1,
        };
        let mut size = Size {
            cx: width,
            cy: height,
        };
        let mut origin = Point { x: 0, y: 0 };
        let mut blend = BlendFunction {
            op: AC_SRC_OVER,
            flags: 0,
            source_constant_alpha: 255,
            alpha_format: AC_SRC_ALPHA,
        };
        let info = BitmapInfo {
            header: BitmapInfoHeader {
                size: size_of::<BitmapInfoHeader>() as u32,
                width,
                height: -height,
                planes: 1,
                bit_count: 32,
                compression: 0, // top-down BI_RGB
                ..Default::default()
            },
            colors: [RgbQuad {
                blue: 0,
                green: 0,
                red: 0,
                reserved: 0,
            }],
        };
        unsafe {
            let dc = CreateCompatibleDC(null_mut());
            if dc.is_null() {
                return Err(failure("创建准星绘图上下文"));
            }
            let mut surface = Surface {
                dc,
                bitmap: null_mut(),
                previous: null_mut(),
            };
            let mut bits = null_mut();
            surface.bitmap = CreateDIBSection(dc, &info, 0, &mut bits, null_mut(), 0);
            if surface.bitmap.is_null() || bits.is_null() {
                return Err(failure("创建准星位图"));
            }
            // 32 bpp rows are already DWORD-aligned.
            let dib =
                std::slice::from_raw_parts_mut(bits.cast::<u8>(), (width * height * 4) as usize);
            dib.fill(0);
            for row in top..bottom {
                let start = ((row * w + left) * 4) as usize;
                let dest = (((row - top + 1) * width + 1) * 4) as usize;
                let len = ((right - left) * 4) as usize;
                dib[dest..dest + len].copy_from_slice(&pixels[start..start + len]);
            }
            surface.previous = SelectObject(dc, surface.bitmap);
            if surface.previous.is_null() {
                return Err(failure("选择准星位图"));
            }
            if UpdateLayeredWindow(
                hwnd,
                null_mut(),
                &mut dst,
                &mut size,
                dc,
                &mut origin,
                0,
                &mut blend,
                ULW_ALPHA,
            ) == 0
            {
                return Err(failure("更新准星窗口"));
            }
        }
        Ok(())
    }

    struct Overlay {
        hwnd: Handle,
        class: Vec<u16>,
        instance: Handle,
        key_id: i32,
        status: CrosshairStatus,
    }
    impl Drop for Overlay {
        fn drop(&mut self) {
            unsafe {
                if self.status.config.enabled {
                    UnregisterHotKey(self.hwnd, self.key_id);
                }
                if !self.hwnd.is_null() {
                    DestroyWindow(self.hwnd);
                }
                UnregisterClassW(self.class.as_ptr(), self.instance);
            }
        }
    }
    impl Overlay {
        fn create() -> Result<Self, String> {
            unsafe {
                if SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)
                    .is_null()
                {
                    return Err(failure("设置逐屏 DPI 感知"));
                }
                let instance = GetModuleHandleW(null());
                if instance.is_null() {
                    return Err(failure("获取应用句柄"));
                }
                let class: Vec<_> = "ApexStudio.Crosshair\0".encode_utf16().collect();
                let wc = WndClassW {
                    style: 0,
                    wnd_proc,
                    cls_extra: 0,
                    wnd_extra: 0,
                    instance,
                    icon: null_mut(),
                    cursor: null_mut(),
                    background: null_mut(),
                    menu_name: null(),
                    class_name: class.as_ptr(),
                };
                if RegisterClassW(&wc) == 0 {
                    return Err(failure("注册准星窗口类"));
                }
                let mut overlay = Self {
                    hwnd: null_mut(),
                    instance,
                    class,
                    key_id: 1,
                    status: CrosshairStatus {
                        supported: true,
                        config: Default::default(),
                        visible: false,
                        last_error: None,
                    },
                };
                overlay.hwnd = CreateWindowExW(
                    WS_EX_LAYERED
                        | WS_EX_TRANSPARENT
                        | WS_EX_TOPMOST
                        | WS_EX_TOOLWINDOW
                        | WS_EX_NOACTIVATE,
                    overlay.class.as_ptr(),
                    null(),
                    WS_POPUP,
                    0,
                    0,
                    1,
                    1,
                    null_mut(),
                    null_mut(),
                    instance,
                    null_mut(),
                );
                if overlay.hwnd.is_null() {
                    return Err(failure("创建准星窗口"));
                }
                Ok(overlay)
            }
        }

        fn apply(&mut self, c: CrosshairConfig, visible: bool) -> Result<(), String> {
            c.validate()?;
            let old = &self.status.config;
            let (mods, key) = hotkey(&c.hotkey)?;
            let replace = c.enabled && (!old.enabled || (mods, key) != hotkey(&old.hotkey)?);
            // Reserve the new binding before releasing the old one. A failed
            // registration or upload leaves the previous configuration intact.
            let next = 3 - self.key_id;
            unsafe {
                if replace && RegisterHotKey(self.hwnd, next, mods | MOD_NOREPEAT, key) == 0 {
                    let error = std::io::Error::last_os_error();
                    return Err(format!(
                        "无法注册热键 {}，可能已被占用，请换一个组合（{error}）",
                        c.hotkey
                    ));
                }
                if visible {
                    if let Err(error) = paint(self.hwnd, &c) {
                        if replace {
                            UnregisterHotKey(self.hwnd, next);
                        }
                        return Err(error);
                    }
                }
                if old.enabled && (replace || !c.enabled) {
                    UnregisterHotKey(self.hwnd, self.key_id);
                }
                if replace {
                    self.key_id = next;
                }
                if self.status.visible != visible {
                    ShowWindow(self.hwnd, if visible { SW_SHOWNOACTIVATE } else { SW_HIDE });
                }
            }
            self.status.config = c;
            self.status.visible = visible;
            self.status.last_error = None;
            Ok(())
        }

        fn handle(&mut self, action: Action) -> Result<CrosshairStatus, String> {
            match action {
                Action::Status => {}
                Action::Config(c) => {
                    let visible = c.enabled && (!self.status.config.enabled || self.status.visible);
                    self.apply(c, visible)?;
                }
                Action::Enable(enabled) => {
                    let mut config = self.status.config.clone();
                    config.enabled = enabled;
                    self.apply(config, enabled)?;
                }
            }
            Ok(self.status.clone())
        }

        fn run(&mut self, rx: mpsc::Receiver<Request>) {
            let mut msg: Msg = unsafe { zeroed() };
            while unsafe { GetMessageW(&mut msg, null_mut(), 0, 0) } > 0 {
                match msg.message {
                    WM_EXIT => break,
                    WM_REQUEST => match rx.try_recv() {
                        Ok(Request::Monitors(reply)) => {
                            let _ = reply.send(monitors());
                        }
                        Ok(Request::Update(action, reply)) => {
                            let _ = reply.send(self.handle(action));
                        }
                        Err(mpsc::TryRecvError::Disconnected) => break,
                        Err(mpsc::TryRecvError::Empty) => {}
                    },
                    WM_HOTKEY
                        if msg.hwnd == self.hwnd
                            && self.status.config.enabled
                            && msg.w_param == self.key_id as usize =>
                    {
                        if let Err(e) = self.apply(self.status.config.clone(), !self.status.visible)
                        {
                            self.status.last_error = Some(e);
                        }
                    }
                    WM_REFRESH if self.status.visible => {
                        if let Err(e) = paint(self.hwnd, &self.status.config) {
                            self.status.last_error = Some(e);
                        } else {
                            self.status.last_error = None;
                        }
                    }
                    _ => unsafe {
                        DispatchMessageW(&msg);
                    },
                }
            }
        }
    }

    pub(super) enum Action {
        Status,
        Config(CrosshairConfig),
        Enable(bool),
    }
    type Reply<T> = mpsc::Sender<Result<T, String>>;
    pub(super) enum Request {
        Monitors(Reply<Vec<CrosshairMonitor>>),
        Update(Action, Reply<CrosshairStatus>),
    }
    struct Worker {
        tx: mpsc::Sender<Request>,
        thread_id: u32,
        join: JoinHandle<()>,
    }
    impl Worker {
        fn start() -> Result<Self, String> {
            let (tx, rx) = mpsc::channel();
            let (ready, wait) = mpsc::channel();
            let join = thread::Builder::new()
                .name("crosshair".into())
                .spawn(move || {
                    match Overlay::create() {
                        Ok(mut overlay) => {
                            // CreateWindowExW has established this thread's message queue.
                            if ready.send(Ok(unsafe { GetCurrentThreadId() })).is_ok() {
                                overlay.run(rx);
                            }
                        }
                        Err(e) => {
                            let _ = ready.send(Err(e));
                        }
                    }
                })
                .map_err(|e| format!("无法启动准星线程（{e}）"))?;
            match wait
                .recv()
                .unwrap_or_else(|_| Err("准星线程初始化中断".into()))
            {
                Ok(thread_id) => Ok(Self {
                    tx,
                    thread_id,
                    join,
                }),
                Err(e) => {
                    let _ = join.join();
                    Err(e)
                }
            }
        }
        fn stop(self) {
            drop(self.tx);
            // A full message queue drains on the owner thread. Never join a
            // sleeping loop until the exit notification has been delivered.
            while !self.join.is_finished()
                && unsafe { PostThreadMessageW(self.thread_id, WM_EXIT, 0, 0) } == 0
            {
                thread::sleep(std::time::Duration::from_millis(5));
            }
            let _ = self.join.join();
        }
    }

    #[derive(Default)]
    pub struct CrosshairState(Mutex<Lifecycle>);
    #[derive(Default)]
    struct Lifecycle {
        worker: Option<Worker>,
        closed: bool,
    }
    impl CrosshairState {
        pub(super) fn request<T>(
            &self,
            build: impl FnOnce(Reply<T>) -> Request,
        ) -> Result<T, String> {
            let mut state = self.0.lock().map_err(|_| "准星状态不可用")?;
            if state.closed {
                return Err("准星线程正在退出".into());
            }
            if state.worker.is_none() {
                state.worker = Some(Worker::start()?);
            }
            let worker = state.worker.as_ref().unwrap();
            let (reply, rx) = mpsc::channel();
            if worker.tx.send(build(reply)).is_err()
                || unsafe { PostThreadMessageW(worker.thread_id, WM_REQUEST, 0, 0) } == 0
            {
                state.worker.take().unwrap().stop();
                return Err("无法通知准星线程，请重试".into());
            }
            drop(state);
            rx.recv_timeout(std::time::Duration::from_secs(3))
                .map_err(|_| "准星线程未响应")?
        }
    }

    pub fn cleanup_on_exit(state: &CrosshairState) {
        let mut lifecycle = state.0.lock().unwrap_or_else(|e| e.into_inner());
        lifecycle.closed = true;
        if let Some(worker) = lifecycle.worker.take() {
            worker.stop();
        }
    }
}

#[cfg(windows)]
pub use win::{cleanup_on_exit, CrosshairState};
#[cfg(windows)]
use win::{Action, Request};

#[cfg(not(windows))]
#[derive(Default)]
pub struct CrosshairState;
#[cfg(not(windows))]
pub fn cleanup_on_exit(_: &CrosshairState) {}

#[tauri::command]
pub async fn get_crosshair_status(
    state: tauri::State<'_, CrosshairState>,
) -> Result<CrosshairStatus, String> {
    #[cfg(windows)]
    {
        state.request(|reply| Request::Update(Action::Status, reply))
    }
    #[cfg(not(windows))]
    {
        let _ = state;
        Ok(CrosshairStatus {
            supported: false,
            config: Default::default(),
            visible: false,
            last_error: None,
        })
    }
}

#[tauri::command]
pub async fn set_crosshair_config(
    state: tauri::State<'_, CrosshairState>,
    config: CrosshairConfig,
) -> Result<CrosshairStatus, String> {
    #[cfg(windows)]
    {
        state.request(|reply| Request::Update(Action::Config(config), reply))
    }
    #[cfg(not(windows))]
    {
        let _ = (state, config);
        Err("外置准星仅支持 Windows 桌面端".into())
    }
}

#[tauri::command]
pub async fn set_crosshair_enabled(
    state: tauri::State<'_, CrosshairState>,
    enabled: bool,
) -> Result<CrosshairStatus, String> {
    #[cfg(windows)]
    {
        state.request(|reply| Request::Update(Action::Enable(enabled), reply))
    }
    #[cfg(not(windows))]
    {
        let _ = (state, enabled);
        Err("外置准星仅支持 Windows 桌面端".into())
    }
}

#[tauri::command]
pub async fn list_crosshair_monitors(
    state: tauri::State<'_, CrosshairState>,
) -> Result<Vec<CrosshairMonitor>, String> {
    #[cfg(windows)]
    {
        state.request(Request::Monitors)
    }
    #[cfg(not(windows))]
    {
        let _ = state;
        Ok(vec![])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dimensions_and_premultiplication() {
        for (id, size) in [
            ("lmb-plus", 10),
            ("lmb-smol-plus", 8),
            ("lmb-dot", 6),
            ("dot", 6),
            ("plus", 14),
            ("gap-4", 20),
            ("ring-outlined", 14),
            ("circle-open", 12),
            ("diamond", 8),
        ] {
            let config = CrosshairConfig {
                preset_id: id.into(),
                ..Default::default()
            };
            let (w, h, bgra) = render_crosshair_bgra(&config);
            assert_eq!((w, h), (size, size));
            assert_eq!(bgra.len(), (w * h * 4) as usize);
        }
        let c = CrosshairConfig {
            color: "#FE8040".into(),
            opacity: 0.5,
            ..Default::default()
        };
        let (_, _, p) = render_crosshair_bgra(&c);
        assert_eq!(&p[176..180], &[32, 64, 127, 128]);
        assert_eq!(&p[16..20], &[0, 0, 0, 128]);
        assert_eq!(&p[..4], &[0; 4]);
    }

    #[test]
    fn signed_physical_coordinates_and_pixel_parity() {
        let mut m = CrosshairMonitor {
            index: 1,
            primary: false,
            left: -2560,
            top: -120,
            width: 2560,
            height: 1440,
        };
        let mut c = CrosshairConfig::default();
        assert_eq!(m.origin(10, 10, &c), (-1285, 595));
        c.offset_x = 1;
        c.offset_y = -1;
        assert_eq!(m.origin(9, 9, &c), (-1285 + 1, 595 - 1));
        m.width += 1;
        assert_eq!(m.origin(9, 9, &c).0, -1283);
    }

    #[test]
    fn reject_invalid_inputs_before_allocating_or_registering() {
        assert_eq!(hotkey("Ctrl+Alt+Shift+F8"), Ok((7, 0x77)));
        assert!(hotkey("Alt+Alt+Insert").is_err());
        assert!(hotkey("F11").is_err());
        let mut c = CrosshairConfig::default();
        c.scale = i32::MAX;
        assert!(c.validate().is_err());
        c.scale = 1;
        c.color = "#ffffff00".into();
        assert!(c.validate().is_err());
    }
}
