use serde::Serialize;

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MouseTelemetry {
    pub connected: bool,
    pub model: String,
    pub vendor_id: Option<u16>,
    pub product_id: Option<u16>,
    pub connection_mode: String, // "wireless" | "wired" | "none"
    pub battery_percent: Option<u8>,
    pub battery_voltage_mv: Option<u16>,
    pub charging: Option<bool>,
    pub dpi: Option<u16>,
    pub polling_rate_hz: Option<u16>,
    pub motion_sync: Option<bool>,
    pub lift_off_distance_mm: Option<u8>,
    pub rssi_dbm: Option<i8>,
    pub link_active: Option<bool>,
    pub mouse_firmware: Option<String>,
    pub dongle_rf_firmware: Option<String>,
    pub dongle_usb_firmware: Option<String>,
    pub serial: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyboardTelemetry {
    pub connected: bool,
    pub model: String,
    pub vendor_id: Option<u16>,
    pub product_id: Option<u16>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeripheralTelemetryResponse {
    pub supported: bool,
    pub mouse: MouseTelemetry,
    pub keyboard: KeyboardTelemetry,
    pub error: Option<String>,
}

/// Finalmouse's official ULX battery-voltage calibration curve (from XPANEL / OpenMouse).
pub fn finalmouse_battery_percent(millivolts: u16) -> u8 {
    if millivolts == 0 {
        return 0;
    }
    let v = millivolts as f64;
    let voltages = [3000.0, 3620.0, 3660.0, 3740.0, 3880.0, 4170.0, 4380.0];
    let percents = [0.2, 5.0, 10.0, 25.0, 50.0, 75.0, 100.0];
    if v >= voltages[voltages.len() - 1] {
        return 100;
    }
    if v <= voltages[0] {
        return 0;
    }
    for i in 0..voltages.len() - 1 {
        let lo = voltages[i];
        let hi = voltages[i + 1];
        if v >= lo && v <= hi {
            let frac = (v - lo) / (hi - lo);
            return (percents[i] + (percents[i + 1] - percents[i]) * frac)
                .round()
                .clamp(0.0, 100.0) as u8;
        }
    }
    0
}

fn read_ascii(bytes: &[u8], field: &mut Option<String>) -> bool {
    let len = bytes.iter().take_while(|b| matches!(**b, b' '..=b'~')).count();
    let text = std::str::from_utf8(&bytes[..len]).unwrap_or_default().trim();
    if text.is_empty() {
        return false;
    }
    *field = Some(text.to_owned());
    true
}

/// Decode one Finalmouse ULX input report (report ID byte included at index 0).
pub fn apply_finalmouse_report(report: &[u8], out: &mut MouseTelemetry) -> bool {
    if report.len() < 4 {
        return false;
    }
    let report_id = report[0];
    if report_id != 0x05 && report_id != 0x03 {
        return false;
    }
    let inner_len = report[1] as usize;
    let cmd = report[2];
    let payload_len = report[3] as usize;
    if inner_len < 2 + payload_len || 2 + inner_len > report.len() {
        return false;
    }
    let payload = &report[4..4 + payload_len];

    if report_id == 0x03 {
        return cmd == 10 && read_ascii(payload, &mut out.dongle_usb_firmware);
    }

    match cmd {
        3 | 16 if payload.len() >= 2 => {
            out.dpi = Some(u16::from_le_bytes([payload[0], payload[1]]));
            true
        }
        4 | 17 if payload.len() >= 2 => {
            let hz = u16::from_le_bytes([payload[0], payload[1]]);
            if hz > 0 {
                out.polling_rate_hz = Some(hz);
                return true;
            }
            false
        }
        5 if payload.len() >= 2 => {
            let mv = u16::from_le_bytes([payload[0], payload[1]]);
            if (2800..=4600).contains(&mv) {
                out.battery_voltage_mv = Some(mv);
                out.battery_percent = Some(finalmouse_battery_percent(mv));
                return true;
            }
            false
        }
        11 => read_ascii(payload, &mut out.dongle_rf_firmware),
        12 => read_ascii(payload, &mut out.mouse_firmware),
        13 if !payload.is_empty() => {
            out.rssi_dbm = Some(payload[0] as i8);
            true
        }
        14 => read_ascii(payload, &mut out.serial),
        18 if !payload.is_empty() => {
            out.motion_sync = Some(payload[0] == 1);
            true
        }
        21 if !payload.is_empty() => {
            out.lift_off_distance_mm = Some(payload[0]);
            true
        }
        36 if !payload.is_empty() => {
            out.link_active = Some(payload[0] != 0);
            true
        }
        37 if !payload.is_empty() => {
            out.charging = Some(payload[0] != 0);
            true
        }
        38 if payload.len() >= 3 && payload[0] <= 100 => {
            out.battery_percent = Some(payload[0]);
            let mv = u16::from_le_bytes([payload[1], payload[2]]);
            if (2800..=4600).contains(&mv) {
                out.battery_voltage_mv = Some(mv);
            }
            true
        }
        _ => false,
    }
}

#[cfg(target_os = "windows")]
mod win {
    use super::*;
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::ptr::{null, null_mut};
    use std::time::{Duration, Instant};

    const DIGCF_PRESENT: u32 = 0x02;
    const DIGCF_DEVICEINTERFACE: u32 = 0x10;
    const GENERIC_READ: u32 = 0x8000_0000;
    const GENERIC_WRITE: u32 = 0x4000_0000;
    const FILE_SHARE_READ: u32 = 0x01;
    const FILE_SHARE_WRITE: u32 = 0x02;
    const OPEN_EXISTING: u32 = 3;
    const FILE_FLAG_OVERLAPPED: u32 = 0x4000_0000;
    const INVALID_HANDLE_VALUE: isize = -1;
    const ERROR_IO_PENDING: u32 = 997;
    const ERROR_NO_MORE_ITEMS: u32 = 259;
    const WAIT_OBJECT_0: u32 = 0;
    const WAIT_TIMEOUT: u32 = 258;
    const HIDP_STATUS_SUCCESS: i32 = 0x0011_0000;
    const FINALMOUSE_VID: u16 = 0x361D;
    const WOOTING_VID: u16 = 0x31E3;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    #[repr(C)]
    struct SpDeviceInterfaceData {
        cb_size: u32,
        interface_class_guid: Guid,
        flags: u32,
        reserved: usize,
    }

    #[repr(C)]
    struct HiddAttributes {
        size: u32,
        vendor_id: u16,
        product_id: u16,
        version_number: u16,
    }

    #[repr(C)]
    struct HidpCaps {
        usage: u16,
        usage_page: u16,
        input_report_byte_length: u16,
        output_report_byte_length: u16,
        feature_report_byte_length: u16,
        reserved: [u16; 17],
        number_link_collection_nodes: u16,
        number_input_button_caps: u16,
        number_input_value_caps: u16,
        number_input_data_indices: u16,
        number_output_button_caps: u16,
        number_output_value_caps: u16,
        number_output_data_indices: u16,
        number_feature_button_caps: u16,
        number_feature_value_caps: u16,
        number_feature_data_indices: u16,
    }

    #[repr(C)]
    struct Overlapped {
        internal: usize,
        internal_high: usize,
        offset: u32,
        offset_high: u32,
        h_event: *mut c_void,
    }

    const _: () = {
        assert!(size_of::<SpDeviceInterfaceData>() == 24 + size_of::<usize>());
        assert!(size_of::<Overlapped>() == 8 + 3 * size_of::<usize>());
        assert!(size_of::<HiddAttributes>() == 12);
        assert!(size_of::<HidpCaps>() == 64);
    };

    #[link(name = "hid")]
    extern "system" {
        fn HidD_GetHidGuid(hid_guid: *mut Guid);
        fn HidD_GetAttributes(handle: *mut c_void, attrs: *mut HiddAttributes) -> u8;
        fn HidD_GetPreparsedData(handle: *mut c_void, preparsed: *mut *mut c_void) -> u8;
        fn HidD_FreePreparsedData(preparsed: *mut c_void) -> u8;
        fn HidP_GetCaps(preparsed: *mut c_void, caps: *mut HidpCaps) -> i32;
    }

    #[link(name = "setupapi")]
    extern "system" {
        fn SetupDiGetClassDevsW(
            class_guid: *const Guid,
            enumerator: *const u16,
            hwnd_parent: *mut c_void,
            flags: u32,
        ) -> isize;
        fn SetupDiEnumDeviceInterfaces(
            device_info_set: isize,
            device_info_data: *const c_void,
            interface_class_guid: *const Guid,
            member_index: u32,
            device_interface_data: *mut SpDeviceInterfaceData,
        ) -> i32;
        fn SetupDiGetDeviceInterfaceDetailW(
            device_info_set: isize,
            device_interface_data: *mut SpDeviceInterfaceData,
            detail_data: *mut u8,
            detail_data_size: u32,
            required_size: *mut u32,
            device_info_data: *mut c_void,
        ) -> i32;
        fn SetupDiDestroyDeviceInfoList(device_info_set: isize) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateFileW(
            file_name: *const u16,
            desired_access: u32,
            share_mode: u32,
            security_attributes: *const c_void,
            creation_disposition: u32,
            flags_and_attributes: u32,
            template_file: *mut c_void,
        ) -> *mut c_void;
        fn CloseHandle(handle: *mut c_void) -> i32;
        fn WriteFile(
            file: *mut c_void,
            buffer: *const u8,
            bytes_to_write: u32,
            bytes_written: *mut u32,
            overlapped: *mut Overlapped,
        ) -> i32;
        fn ReadFile(
            file: *mut c_void,
            buffer: *mut u8,
            bytes_to_read: u32,
            bytes_read: *mut u32,
            overlapped: *mut Overlapped,
        ) -> i32;
        fn CreateEventW(
            event_attributes: *const c_void,
            manual_reset: i32,
            initial_state: i32,
            name: *const u16,
        ) -> *mut c_void;
        fn ResetEvent(event: *mut c_void) -> i32;
        fn WaitForSingleObject(handle: *mut c_void, milliseconds: u32) -> u32;
        fn GetOverlappedResult(
            file: *mut c_void,
            overlapped: *mut Overlapped,
            bytes_transferred: *mut u32,
            wait: i32,
        ) -> i32;
        fn CancelIoEx(file: *mut c_void, overlapped: *mut Overlapped) -> i32;
        fn GetLastError() -> u32;
    }

    struct DeviceInfoSet(isize);
    impl Drop for DeviceInfoSet {
        fn drop(&mut self) {
            unsafe {
                SetupDiDestroyDeviceInfoList(self.0);
            }
        }
    }

    struct HandleGuard(*mut c_void);
    impl Drop for HandleGuard {
        fn drop(&mut self) {
            if !self.0.is_null() && self.0 as isize != INVALID_HANDLE_VALUE {
                unsafe {
                    CloseHandle(self.0);
                }
            }
        }
    }

    unsafe fn finish_io(
        handle: *mut c_void,
        ov: *mut Overlapped,
        event: *mut c_void,
        started: i32,
        timeout_ms: u32,
    ) -> Option<usize> {
        let mut transferred = 0;
        if started == 0 {
            if GetLastError() != ERROR_IO_PENDING {
                return None;
            }
            let wait = WaitForSingleObject(event, timeout_ms);
            if wait != WAIT_OBJECT_0 {
                // Cancellation only requests completion. Drain even if it raced with success.
                CancelIoEx(handle, ov);
                GetOverlappedResult(handle, ov, &mut transferred, 1);
                return (wait == WAIT_TIMEOUT).then_some(0);
            }
        }
        if GetOverlappedResult(handle, ov, &mut transferred, 1) == 0 || transferred == 0 {
            return None;
        }
        Some(transferred as usize)
    }

    unsafe fn overlapped_write(handle: *mut c_void, data: &[u8], timeout_ms: u32) -> bool {
        let ev = HandleGuard(CreateEventW(null(), 1, 0, null()));
        if ev.0.is_null() {
            return false;
        }
        let mut ov: Overlapped = std::mem::zeroed();
        ov.h_event = ev.0;
        let ptr = std::ptr::addr_of_mut!(ov);
        let ok = WriteFile(handle, data.as_ptr(), data.len() as u32, null_mut(), ptr);
        finish_io(handle, ptr, ev.0, ok, timeout_ms) == Some(data.len())
    }

    unsafe fn overlapped_read(
        handle: *mut c_void,
        buf: &mut [u8],
        event: *mut c_void,
        timeout_ms: u32,
    ) -> Option<usize> {
        if ResetEvent(event) == 0 {
            return None;
        }
        let mut ov: Overlapped = std::mem::zeroed();
        ov.h_event = event;
        let ptr = std::ptr::addr_of_mut!(ov);
        let len = buf.len();
        let ok = ReadFile(handle, buf.as_mut_ptr(), len as u32, null_mut(), ptr);
        finish_io(handle, ptr, event, ok, timeout_ms).filter(|&n| n <= len)
    }

    unsafe fn query_finalmouse_handle(
        handle: *mut c_void,
        in_len: usize,
        out_len: usize,
        is_dongle: bool,
        telemetry: &mut MouseTelemetry,
    ) -> bool {
        let mut cmd = vec![0u8; out_len];
        // Command 21: liftOffDistance (read)
        cmd[0] = 0x04;
        cmd[1] = 0x02;
        cmd[2] = 0x80 | 21;
        cmd[3] = 0x00;
        let _ = overlapped_write(handle, &cmd, 150);

        // Command 96: wakeAll (returns DPI, polling rate, voltage mV, motion sync, RSSI, charging, FW)
        cmd[2] = 0x80 | 96;
        if !overlapped_write(handle, &cmd, 150) {
            return false;
        }

        if is_dongle {
            cmd.fill(0);
            cmd[0] = 0x02;
            cmd[1] = 0x02;
            cmd[2] = 0x80 | 10;
            cmd[3] = 0x00;
            let _ = overlapped_write(handle, &cmd, 120);
        }

        let ev = HandleGuard(CreateEventW(null(), 1, 0, null()));
        if ev.0.is_null() {
            return false;
        }

        let mut buf = vec![0u8; in_len];
        let mut got_any = false;
        let deadline = Instant::now() + Duration::from_millis(850);
        let mut last_packet = Instant::now();
        while Instant::now() < deadline {
            let Some(n) = overlapped_read(handle, &mut buf, ev.0, 120) else {
                break;
            };
            if n > 0 {
                if apply_finalmouse_report(&buf[..n], telemetry) {
                    got_any = true;
                    last_packet = Instant::now();
                }
            } else if got_any && last_packet.elapsed() >= Duration::from_millis(160) {
                break;
            }
        }
        got_any
    }

    fn wooting_model_name(pid: u16) -> &'static str {
        match pid {
            0x1320 | 0x1321 | 0x1322 => "Wooting 60HE / 60HE+",
            0x1310 | 0x1311 | 0x1312 => "Wooting 60HE",
            0x1400..=0x14FF => "Wooting 80HE",
            0x1200..=0x12FF => "Wooting Two HE",
            _ => "Wooting 磁轴键盘",
        }
    }

    pub fn read_all() -> PeripheralTelemetryResponse {
        let mut res = PeripheralTelemetryResponse {
            supported: true,
            mouse: MouseTelemetry {
                connection_mode: "none".to_string(),
                ..Default::default()
            },
            keyboard: KeyboardTelemetry::default(),
            error: None,
        };

        unsafe {
            let mut guid = Guid {
                data1: 0,
                data2: 0,
                data3: 0,
                data4: [0; 8],
            };
            HidD_GetHidGuid(&mut guid);
            let dev_set = SetupDiGetClassDevsW(&guid, null(), null_mut(), DIGCF_PRESENT | DIGCF_DEVICEINTERFACE);
            if dev_set == INVALID_HANDLE_VALUE {
                res.error = Some("枚举 USB HID 设备失败".to_string());
                return res;
            }

            let devices = DeviceInfoSet(dev_set);
            let mut fm_candidates: Vec<(u16, Vec<u16>, usize, usize)> = Vec::new();
            let mut idx: u32 = 0;

            loop {
                let mut di = SpDeviceInterfaceData {
                    cb_size: size_of::<SpDeviceInterfaceData>() as u32,
                    interface_class_guid: guid,
                    flags: 0,
                    reserved: 0,
                };
                if SetupDiEnumDeviceInterfaces(dev_set, null(), &guid, idx, &mut di) == 0 {
                    if GetLastError() != ERROR_NO_MORE_ITEMS {
                        res.error = Some("枚举 USB HID 接口失败".to_string());
                        return res;
                    }
                    break;
                }
                idx += 1;

                let mut req_len: u32 = 0;
                SetupDiGetDeviceInterfaceDetailW(dev_set, &mut di, null_mut(), 0, &mut req_len, null_mut());
                // DevicePath starts at byte 4 on both ABIs. cbSize includes padding on x64.
                let cb_detail: u32 = if size_of::<usize>() == 8 { 8 } else { 6 };
                if !(8..=131_072).contains(&req_len) || req_len % 2 != 0 {
                    continue;
                }
                let capacity = req_len;
                let mut detail_buf = vec![0u32; (capacity as usize + 3) / 4];
                detail_buf[0] = cb_detail;

                if SetupDiGetDeviceInterfaceDetailW(
                    dev_set,
                    &mut di,
                    detail_buf.as_mut_ptr().cast(),
                    capacity,
                    &mut req_len,
                    null_mut(),
                ) == 0
                {
                    continue;
                }

                if !(8..=capacity).contains(&req_len) || req_len % 2 != 0 {
                    continue;
                }
                // The u32 storage is initialized, aligned and at least req_len bytes long.
                let words = std::slice::from_raw_parts(
                    detail_buf.as_ptr().cast::<u16>(),
                    req_len as usize / 2,
                );
                let Some(end) = words[2..].iter().position(|&w| w == 0) else {
                    continue;
                };
                let path_u16 = words[2..2 + end].to_vec();
                let path_lower = String::from_utf16_lossy(&path_u16).to_ascii_lowercase();

                if path_lower.contains("vid_31e3") && !res.keyboard.connected {
                    let pid = extract_hex_after(&path_lower, "pid_");
                    res.keyboard = KeyboardTelemetry {
                        connected: true,
                        model: pid.map(wooting_model_name).unwrap_or("Wooting 磁轴键盘").to_string(),
                        vendor_id: Some(WOOTING_VID),
                        product_id: pid,
                    };
                }

                if !path_lower.contains("vid_361d") {
                    continue;
                }
                let mut path_z = path_u16;
                path_z.push(0);
                let handle = HandleGuard(CreateFileW(
                    path_z.as_ptr(),
                    GENERIC_READ | GENERIC_WRITE,
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                    null(),
                    OPEN_EXISTING,
                    FILE_FLAG_OVERLAPPED,
                    null_mut(),
                ));
                if handle.0.is_null() || handle.0 as isize == INVALID_HANDLE_VALUE {
                    continue;
                }

                let mut attrs = HiddAttributes {
                    size: size_of::<HiddAttributes>() as u32,
                    vendor_id: 0,
                    product_id: 0,
                    version_number: 0,
                };
                if HidD_GetAttributes(handle.0, &mut attrs) == 0 || attrs.vendor_id != FINALMOUSE_VID {
                    continue;
                }

                let mut preparsed: *mut c_void = null_mut();
                if HidD_GetPreparsedData(handle.0, &mut preparsed) == 0 {
                    continue;
                }
                let mut caps = HidpCaps {
                    usage: 0,
                    usage_page: 0,
                    input_report_byte_length: 0,
                    output_report_byte_length: 0,
                    feature_report_byte_length: 0,
                    reserved: [0; 17],
                    number_link_collection_nodes: 0,
                    number_input_button_caps: 0,
                    number_input_value_caps: 0,
                    number_input_data_indices: 0,
                    number_output_button_caps: 0,
                    number_output_value_caps: 0,
                    number_output_data_indices: 0,
                    number_feature_button_caps: 0,
                    number_feature_value_caps: 0,
                    number_feature_data_indices: 0,
                };
                let ok_caps = HidP_GetCaps(preparsed, &mut caps);
                HidD_FreePreparsedData(preparsed);

                if ok_caps == HIDP_STATUS_SUCCESS
                    && matches!(attrs.product_id, 0x0100 | 0x0102)
                    && caps.usage_page == 0xFF00
                    && caps.input_report_byte_length >= 64
                    && caps.output_report_byte_length >= 64
                {
                    fm_candidates.push((
                        attrs.product_id,
                        path_z,
                        caps.input_report_byte_length as usize,
                        caps.output_report_byte_length as usize,
                    ));
                }
            }

            drop(devices);

            // A plugged-in receiver alone does not establish a wireless link.
            fm_candidates.sort_by_key(|(pid, _, _, _)| *pid != 0x0102);

            for (pid, path_z, in_len, out_len) in fm_candidates {
                let handle = HandleGuard(CreateFileW(
                    path_z.as_ptr(),
                    GENERIC_READ | GENERIC_WRITE,
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                    null(),
                    OPEN_EXISTING,
                    FILE_FLAG_OVERLAPPED,
                    null_mut(),
                ));
                if handle.0.is_null() || handle.0 as isize == INVALID_HANDLE_VALUE {
                    continue;
                }
                let mut telemetry = MouseTelemetry {
                    connected: true,
                    model: "Finalmouse UltralightX (ULX)".to_string(),
                    vendor_id: Some(FINALMOUSE_VID),
                    product_id: Some(pid),
                    connection_mode: if pid == 0x0102 {
                        "wired".to_string()
                    } else {
                        "wireless".to_string()
                    },
                    ..Default::default()
                };
                let is_dongle = pid != 0x0102;
                if query_finalmouse_handle(handle.0, in_len, out_len, is_dongle, &mut telemetry) {
                    if is_dongle && telemetry.link_active == Some(false) {
                        continue;
                    }
                    if telemetry.battery_percent.is_some() {
                        res.mouse = telemetry;
                        break;
                    }
                }
            }
        }

        res
    }

    fn extract_hex_after(text: &str, prefix: &str) -> Option<u16> {
        let pos = text.find(prefix)?;
        let start = pos + prefix.len();
        let hex = text.get(start..start + 4)?;
        if !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        u16::from_str_radix(hex, 16).ok()
    }

    #[test]
    fn rejects_malformed_pid() {
        assert_eq!(extract_hex_after("设备pid_132a", "pid_"), Some(0x132a));
        for path in ["pid_12鼠", "pid_+123", "pid_0"] {
            assert_eq!(extract_hex_after(path, "pid_"), None);
        }
    }
}

pub fn read_peripherals() -> PeripheralTelemetryResponse {
    #[cfg(target_os = "windows")]
    {
        // The page and background reminder share one HID receiver.
        static RECEIVER: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = RECEIVER.lock().unwrap_or_else(|err| err.into_inner());
        win::read_all()
    }
    #[cfg(not(target_os = "windows"))]
    {
        PeripheralTelemetryResponse {
            supported: false,
            mouse: MouseTelemetry {
                connection_mode: "none".to_string(),
                ..Default::default()
            },
            keyboard: KeyboardTelemetry::default(),
            error: Some("仅 Windows 桌面版支持直接读取 USB HID 电量".to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finalmouse_curve_matches_xpanel_reference() {
        assert_eq!(finalmouse_battery_percent(0), 0);
        assert_eq!(finalmouse_battery_percent(3000), 0);
        assert_eq!(finalmouse_battery_percent(3740), 25);
        assert_eq!(finalmouse_battery_percent(3880), 50);
        assert_eq!(finalmouse_battery_percent(4170), 75);
        assert_eq!(finalmouse_battery_percent(4364), 98);
        assert_eq!(finalmouse_battery_percent(4400), 100);
    }

    #[test]
    fn rejects_truncated_or_padded_reports_and_trims_binary_suffix() {
        let mut t = MouseTelemetry::default();
        for packet in [[5, 3, 5, 2, 12, 17], [5, 5, 5, 2, 12, 17], [5, 4, 5, 3, 12, 17]] {
            assert!(!apply_finalmouse_report(&packet, &mut t));
        }
        assert!(!apply_finalmouse_report(&[5, 5, 38, 3, 255, 0, 0], &mut t));
        assert_eq!(t.battery_percent, None);
        assert!(apply_finalmouse_report(&[5, 7, 12, 5, b'8', b'.', b'1', 255, 1], &mut t));
        assert_eq!(t.mouse_firmware.as_deref(), Some("8.1"));
    }

    #[test]
    fn decodes_real_ulx_capture_packets() {
        let mut t = MouseTelemetry::default();
        // Real captured packets from live Finalmouse ULX hardware:
        assert!(apply_finalmouse_report(&[0x05, 0x04, 3, 2, 0x40, 0x06], &mut t));
        assert!(apply_finalmouse_report(&[0x05, 0x04, 4, 2, 0xA0, 0x0F], &mut t));
        assert!(apply_finalmouse_report(&[0x05, 0x04, 5, 2, 0x0C, 0x11], &mut t));
        assert!(apply_finalmouse_report(&[0x05, 0x03, 18, 1, 0x00], &mut t));
        assert!(apply_finalmouse_report(&[0x05, 0x03, 21, 1, 0x01], &mut t));
        assert!(apply_finalmouse_report(&[0x05, 0x03, 13, 1, 0xE9], &mut t));
        assert!(apply_finalmouse_report(&[0x05, 0x03, 36, 1, 0x01], &mut t));
        assert!(apply_finalmouse_report(&[0x05, 0x03, 37, 1, 0x00], &mut t));
        assert!(apply_finalmouse_report(
            &[0x05, 16, 12, 14, b'8', b'.', b'0', b'.', b'3', b'-', b'7', b'7', b'b', b'd', b'2', b'3', b'5', 0],
            &mut t
        ));

        assert_eq!(t.dpi, Some(1600));
        assert_eq!(t.polling_rate_hz, Some(4000));
        assert_eq!(t.battery_voltage_mv, Some(4364));
        assert_eq!(t.battery_percent, Some(98));
        assert_eq!(t.motion_sync, Some(false));
        assert_eq!(t.lift_off_distance_mm, Some(1));
        assert_eq!(t.rssi_dbm, Some(-23));
        assert_eq!(t.link_active, Some(true));
        assert_eq!(t.charging, Some(false));
        assert_eq!(t.mouse_firmware.as_deref(), Some("8.0.3-77bd235"));
    }
}
