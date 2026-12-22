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

    #[cfg(windows)]
    {
        if let Ok(out) = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "Get-CimInstance Win32_VideoController | Select-Object -First 1 Name,AdapterRAM,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate | ConvertTo-Json -Compress",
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
                        vram_gb = ((ram as f64) / (1024.0 * 1024.0 * 1024.0)).round() as u32;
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
                }
            }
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
        is_nvidia,
        is_laptop: false,
    }
}

pub fn detect_apex_process() -> GameProcessStatus {
    let mut sys = System::new();
    sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::All,
        true,
        sysinfo::ProcessRefreshKind::nothing(),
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
