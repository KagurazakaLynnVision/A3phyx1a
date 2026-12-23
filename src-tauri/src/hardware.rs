use serde::Serialize;
use sysinfo::System;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareInfo {
    pub cpu: String,
    pub gpu: String,
    pub vram_gb: u32,
    pub ram_gb: u32,
    pub monitor_width: u32,
    pub monitor_height: u32,
    pub refresh_rate: u32,
    pub max_refresh_rate: Option<u32>,
    pub is_nvidia: bool,
    pub is_laptop: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameProcessStatus {
    pub running: bool,
    pub exe_name: Option<String>,
}

pub fn collect_hardware_info() -> HardwareInfo {
    let mut sys = System::new_all();
    sys.refresh_cpu_all();
    sys.refresh_memory();

    let cpu = sys
        .cpus()
        .first()
        .map(|c| c.brand().trim().to_string())
        .unwrap_or_else(|| "Unknown CPU".to_string());
    let ram_gb = (sys.total_memory() / (1024 * 1024 * 1024)).max(1) as u32;

    let mut gpu = "Unknown GPU".to_string();
    let mut vram_gb = 8u32;
    let mut is_nvidia = false;
    let mut monitor_width = 1920u32;
    let mut monitor_height = 1080u32;
    let mut refresh_rate = 144u32;
    let mut max_refresh_rate: Option<u32> = None;

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut gpu_cmd = std::process::Command::new("powershell");
        gpu_cmd.creation_flags(0x0800_0000);
        if let Ok(out) = gpu_cmd
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "$list = @(Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate,MaxRefreshRate); $pick = $list | Where-Object { $_.Name -match 'NVIDIA|GeForce|RTX|GTX' -and $_.Name -notmatch 'Virtual|Mobile Monitor' } | Select-Object -First 1; if (-not $pick) { $pick = $list | Where-Object { $_.Name -notmatch 'Virtual|Mobile Monitor|Microsoft Basic' -and $_.CurrentHorizontalResolution -gt 0 } | Select-Object -First 1 }; if (-not $pick) { $pick = $list | Where-Object { $_.Name -notmatch 'Virtual|Mobile Monitor' } | Select-Object -First 1 }; if (-not $pick) { $pick = $list | Select-Object -First 1 }; $pick | ConvertTo-Json -Compress",
            ])
            .output()
        {
            if let Ok(text) = String::from_utf8(out.stdout) {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(text.trim()) {
                    if let Some(name) = v.get("Name").and_then(|x| x.as_str()) {
                        gpu = name.to_string();
                        is_nvidia = name.to_lowercase().contains("nvidia");
                    }
                    if let Some(ram) = v.get("AdapterRAM").and_then(|x| x.as_u64()) {
                        if ram > 0 {
                            vram_gb = ((ram as f64) / (1024.0 * 1024.0 * 1024.0)).round() as u32;
                        }
                    }
                    if let Some(w) = v.get("CurrentHorizontalResolution").and_then(|x| x.as_u64()) {
                        monitor_width = w as u32;
                    }
                    if let Some(h) = v.get("CurrentVerticalResolution").and_then(|x| x.as_u64()) {
                        monitor_height = h as u32;
                    }
                    if let Some(r) = v.get("CurrentRefreshRate").and_then(|x| x.as_u64()) {
                        refresh_rate = r as u32;
                    }
                    if let Some(r) = v.get("MaxRefreshRate").and_then(|x| x.as_u64()) {
                        if r > 0 {
                            max_refresh_rate = Some(r as u32);
                        }
                    }
                }
            }
        }

        // AdapterRAM in WMI is a 32-bit uint capped at 4 GB; query nvidia-smi for exact VRAM.
        if is_nvidia {
            let mut vram_cmd = std::process::Command::new("nvidia-smi");
            vram_cmd.creation_flags(0x0800_0000);
            if let Ok(out) = vram_cmd
                .args(["--query-gpu=memory.total", "--format=csv,noheader,nounits"])
                .output()
            {
                if let Ok(text) = String::from_utf8(out.stdout) {
                    if let Some(mib) = text.lines().next().and_then(|l| l.trim().parse::<f64>().ok()) {
                        if mib > 0.0 {
                            vram_gb = (mib / 1024.0).round().max(1.0) as u32;
                        }
                    }
                }
            }
        }

        let display_probe = r#"
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class PrimaryDisplay {
    // DEVMODEW layout, retaining only the fields used by this probe.
    [StructLayout(LayoutKind.Explicit, Size = 220)]
    private struct DisplayMode {
        [FieldOffset(68)] public ushort dmSize;
        [FieldOffset(172)] public uint dmPelsWidth;
        [FieldOffset(176)] public uint dmPelsHeight;
        [FieldOffset(184)] public uint dmDisplayFrequency;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool EnumDisplaySettings(string device, int index, ref DisplayMode mode);

    public static uint[] Read() {
        const int ENUM_CURRENT_SETTINGS = -1;
        var mode = new DisplayMode { dmSize = (ushort)Marshal.SizeOf(typeof(DisplayMode)) };
        if (!EnumDisplaySettings(null, ENUM_CURRENT_SETTINGS, ref mode)) return null;
        uint curW = mode.dmPelsWidth, curH = mode.dmPelsHeight, curHz = mode.dmDisplayFrequency;
        uint maxHz = 0;
        for (int i = 0; EnumDisplaySettings(null, i, ref mode); i++) {
            if (mode.dmPelsWidth == curW && mode.dmPelsHeight == curH)
                maxHz = Math.Max(maxHz, mode.dmDisplayFrequency);
        }
        return new uint[] { curW, curH, curHz, maxHz };
    }
}
'@
ConvertTo-Json -InputObject ([PrimaryDisplay]::Read()) -Compress
"#;
        let mut disp_cmd = std::process::Command::new("powershell");
        disp_cmd.creation_flags(0x0800_0000);
        if let Ok(out) = disp_cmd
            .args(["-NoProfile", "-NonInteractive", "-Command", display_probe])
            .output()
        {
            if let Ok([cur_w, cur_h, cur_hz, max_hz]) =
                serde_json::from_slice::<[u32; 4]>(&out.stdout)
            {
                if cur_w > 0 && cur_h > 0 && cur_hz > 0 && max_hz > 0 {
                    monitor_width = cur_w;
                    monitor_height = cur_h;
                    refresh_rate = cur_hz;
                    max_refresh_rate = Some(max_hz.max(cur_hz));
                }
            }
        }
    }

    if let Some(m) = max_refresh_rate {
        if m < refresh_rate {
            max_refresh_rate = Some(refresh_rate);
        }
    }

    HardwareInfo {
        cpu,
        gpu,
        vram_gb,
        ram_gb,
        monitor_width,
        monitor_height,
        refresh_rate,
        max_refresh_rate,
        is_nvidia,
        is_laptop: false,
    }
}

pub fn detect_apex_process() -> GameProcessStatus {
    let mut sys = System::new();
    sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::All,
        true,
        sysinfo::ProcessRefreshKind::new(),
    );
    for p in sys.processes().values() {
        let name = p.name().to_string_lossy().to_lowercase();
        if name == "r5apex_dx12.exe" || name == "r5apex.exe" {
            return GameProcessStatus {
                running: true,
                exe_name: Some(name),
            };
        }
    }
    GameProcessStatus {
        running: false,
        exe_name: None,
    }
}
