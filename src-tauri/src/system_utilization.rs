use serde::Serialize;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use sysinfo::System;

const CPU_MIN_REFRESH_INTERVAL: Duration = Duration::from_secs(1);
const GPU_MIN_REFRESH_INTERVAL: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SystemUtilizationSnapshot {
    pub cpu_percent: Option<f64>,
    pub ram_percent: Option<f64>,
    pub gpu_percent: Option<f64>,
    pub sampled_at_ms: u64,
}

struct CpuRamState {
    system: System,
    cpu_primed: bool,
    last_cpu_refresh: Option<Instant>,
    last_cpu_percent: Option<f64>,
}

impl CpuRamState {
    fn new() -> Self {
        Self {
            system: System::new(),
            cpu_primed: false,
            last_cpu_refresh: None,
            last_cpu_percent: None,
        }
    }

    fn sample_cpu_with<F>(&mut self, now: Instant, read_cpu: F) -> Option<f64>
    where
        F: FnOnce(&mut System) -> f32,
    {
        if !self.cpu_primed {
            let _ = read_cpu(&mut self.system);
            self.cpu_primed = true;
            self.last_cpu_refresh = Some(now);
            self.last_cpu_percent = None;
            return None;
        }

        let should_refresh = match self.last_cpu_refresh {
            Some(last) => now.saturating_duration_since(last) >= CPU_MIN_REFRESH_INTERVAL,
            None => true,
        };

        if should_refresh {
            let raw = read_cpu(&mut self.system) as f64;
            self.last_cpu_refresh = Some(now);
            self.last_cpu_percent = sanitize_cpu_percent(raw);
        }

        self.last_cpu_percent
    }

    fn sample_ram(&mut self) -> Option<f64> {
        self.system.refresh_memory();
        compute_ram_percent(self.system.used_memory(), self.system.total_memory())
    }
}

struct GpuCacheState {
    last_refresh: Option<Instant>,
    last_percent: Option<f64>,
}

impl GpuCacheState {
    fn new() -> Self {
        Self {
            last_refresh: None,
            last_percent: None,
        }
    }

    fn should_refresh(&self, now: Instant) -> bool {
        match self.last_refresh {
            Some(last) => now.saturating_duration_since(last) >= GPU_MIN_REFRESH_INTERVAL,
            None => true,
        }
    }

    #[cfg(test)]
    fn sample_with<F>(&mut self, now: Instant, probe: F) -> Option<f64>
    where
        F: FnOnce() -> Option<f64>,
    {
        if self.should_refresh(now) {
            self.last_percent = probe().and_then(sanitize_parsed_percent);
            self.last_refresh = Some(now);
        }
        self.last_percent
    }
}

static CPU_RAM_STATE: OnceLock<Mutex<CpuRamState>> = OnceLock::new();
static GPU_CACHE_STATE: OnceLock<Mutex<GpuCacheState>> = OnceLock::new();

fn round_one_decimal(value: f64) -> f64 {
    let rounded = (value * 10.0).round() / 10.0;
    if rounded == 0.0 { 0.0 } else { rounded }
}

fn sanitize_parsed_percent(value: f64) -> Option<f64> {
    if !value.is_finite() || !(0.0..=100.0).contains(&value) {
        return None;
    }
    Some(round_one_decimal(value))
}

fn sanitize_cpu_percent(value: f64) -> Option<f64> {
    if !value.is_finite() || value < 0.0 {
        return None;
    }
    Some(round_one_decimal(value.min(100.0)))
}

pub fn compute_ram_percent(used_bytes: u64, total_bytes: u64) -> Option<f64> {
    if total_bytes == 0 {
        return None;
    }
    let clamped_used = used_bytes.min(total_bytes);
    let pct = (clamped_used as f64 / total_bytes as f64) * 100.0;
    sanitize_parsed_percent(pct)
}

fn parse_percent_token(token: &str) -> Option<f64> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = trimmed.parse::<f64>().ok()?;
    sanitize_parsed_percent(parsed)
}

pub fn parse_ioreg_gpu_utilization(output: &str) -> Option<f64> {
    const KEY: &str = "\"Device Utilization %\"";
    let mut search_from = 0;
    let mut max_percent: Option<f64> = None;

    while let Some(rel_idx) = output[search_from..].find(KEY) {
        let after_key_idx = search_from + rel_idx + KEY.len();
        search_from = after_key_idx;

        let after_key = output[after_key_idx..].trim_start();
        let Some(after_eq) = after_key.strip_prefix('=') else {
            continue;
        };
        let rhs = after_eq.trim_start();
        let token_end = rhs
            .find(|ch: char| ch.is_ascii_whitespace() || matches!(ch, ',' | '}' | ';' | ')'))
            .unwrap_or(rhs.len());
        let token = &rhs[..token_end];

        if let Some(value) = parse_percent_token(token) {
            max_percent = Some(match max_percent {
                Some(prev) => prev.max(value),
                None => value,
            });
        }
    }

    max_percent
}

pub fn parse_nvidia_smi_gpu_utilization(output: &str) -> Option<f64> {
    let mut max_percent: Option<f64> = None;

    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(value) = parse_percent_token(trimmed) {
            max_percent = Some(match max_percent {
                Some(prev) => prev.max(value),
                None => value,
            });
        }
    }

    max_percent
}

#[cfg(target_os = "macos")]
fn probe_gpu_utilization() -> Option<f64> {
    let output = std::process::Command::new("ioreg")
        .args(["-r", "-d", "1", "-w", "0", "-c", "IOAccelerator"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_ioreg_gpu_utilization(&stdout)
}

#[cfg(target_os = "windows")]
fn probe_gpu_utilization() -> Option<f64> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let output = std::process::Command::new("nvidia-smi")
        .args([
            "--query-gpu=utilization.gpu",
            "--format=csv,noheader,nounits",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_nvidia_smi_gpu_utilization(&stdout)
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn probe_gpu_utilization() -> Option<f64> {
    None
}

fn sample_gpu_cached(now: Instant) -> Option<f64> {
    let cache = GPU_CACHE_STATE.get_or_init(|| Mutex::new(GpuCacheState::new()));
    let needs_refresh = {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if !guard.should_refresh(now) {
            return guard.last_percent;
        }
        true
    };

    let sampled = if needs_refresh {
        probe_gpu_utilization().and_then(sanitize_parsed_percent)
    } else {
        None
    };

    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    guard.last_percent = sampled;
    guard.last_refresh = Some(now);
    guard.last_percent
}

fn current_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub fn collect_system_utilization() -> SystemUtilizationSnapshot {
    let now = Instant::now();
    let state_lock = CPU_RAM_STATE.get_or_init(|| Mutex::new(CpuRamState::new()));

    let (cpu_percent, ram_percent) = {
        let mut state = state_lock.lock().unwrap_or_else(|e| e.into_inner());
        let cpu = state.sample_cpu_with(now, |sys| {
            sys.refresh_cpu_usage();
            sys.global_cpu_usage()
        });
        let ram = state.sample_ram();
        (cpu, ram)
    };

    let gpu_percent = sample_gpu_cached(now);

    SystemUtilizationSnapshot {
        cpu_percent,
        ram_percent,
        gpu_percent,
        sampled_at_ms: current_unix_ms(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_ioreg_handles_bounds_invalid_and_missing() {
        assert_eq!(
            parse_ioreg_gpu_utilization(r#""PerformanceStatistics" = {"Device Utilization %"=0}"#,),
            Some(0.0)
        );
        assert_eq!(
            parse_ioreg_gpu_utilization(r#""PerformanceStatistics" = {"Device Utilization %"=100}"#,),
            Some(100.0)
        );
        assert_eq!(
            parse_ioreg_gpu_utilization(
                r#""PerformanceStatistics" = {"Device Utilization %" = 37.46, "Tiler Utilization %"=12}"#,
            ),
            Some(37.5)
        );
        assert_eq!(
            parse_ioreg_gpu_utilization(
                r#""Device Utilization %"=12,"Device Utilization %"=84"#,
            ),
            Some(84.0)
        );
        assert_eq!(
            parse_ioreg_gpu_utilization(r#""Device Utilization %"=-1"#),
            None
        );
        assert_eq!(
            parse_ioreg_gpu_utilization(r#""Device Utilization %"=101"#),
            None
        );
        assert_eq!(
            parse_ioreg_gpu_utilization(r#""Device Utilization %"=NaN"#),
            None
        );
        assert_eq!(
            parse_ioreg_gpu_utilization(r#""Device Utilization %"=inf"#),
            None
        );
        assert_eq!(
            parse_ioreg_gpu_utilization(r#""Device Utilization %"=abc"#),
            None
        );
        assert_eq!(
            parse_ioreg_gpu_utilization(r#""Device Utilization %"=}"#,),
            None
        );
        assert_eq!(
            parse_ioreg_gpu_utilization(r#""Renderer Utilization %"=42"#),
            None
        );
        assert_eq!(parse_ioreg_gpu_utilization(""), None);
    }

    #[test]
    fn parse_nvidia_smi_handles_bounds_invalid_and_missing() {
        assert_eq!(parse_nvidia_smi_gpu_utilization("0\n"), Some(0.0));
        assert_eq!(parse_nvidia_smi_gpu_utilization("100\n"), Some(100.0));
        assert_eq!(parse_nvidia_smi_gpu_utilization("18\n74\n"), Some(74.0));
        assert_eq!(parse_nvidia_smi_gpu_utilization("-1\n"), None);
        assert_eq!(parse_nvidia_smi_gpu_utilization("101\n"), None);
        assert_eq!(parse_nvidia_smi_gpu_utilization("NaN\n"), None);
        assert_eq!(parse_nvidia_smi_gpu_utilization("inf\n"), None);
        assert_eq!(parse_nvidia_smi_gpu_utilization("[N/A]\n"), None);
        assert_eq!(parse_nvidia_smi_gpu_utilization("   \n"), None);
    }

    #[test]
    fn compute_ram_percent_handles_bounds_and_zero_total() {
        assert_eq!(compute_ram_percent(0, 1024), Some(0.0));
        assert_eq!(compute_ram_percent(512, 1024), Some(50.0));
        assert_eq!(compute_ram_percent(1024, 1024), Some(100.0));
        assert_eq!(compute_ram_percent(2048, 1024), Some(100.0));
        assert_eq!(compute_ram_percent(0, 0), None);
        assert_eq!(compute_ram_percent(100, 0), None);
    }

    #[test]
    fn cpu_state_distinguishes_unprimed_from_zero_and_throttles_refresh() {
        let mut state = CpuRamState::new();
        let t0 = Instant::now();

        assert_eq!(state.sample_cpu_with(t0, |_| 42.0), None);

        let mut called = false;
        assert_eq!(
            state.sample_cpu_with(t0 + Duration::from_millis(500), |_| {
                called = true;
                10.0
            }),
            None
        );
        assert!(!called);

        assert_eq!(
            state.sample_cpu_with(t0 + Duration::from_secs(1), |_| 0.0),
            Some(0.0)
        );

        assert_eq!(
            state.sample_cpu_with(t0 + Duration::from_millis(1500), |_| 88.0),
            Some(0.0)
        );

        assert_eq!(
            state.sample_cpu_with(t0 + Duration::from_secs(3), |_| f32::NAN),
            None
        );
        assert_eq!(
            state.sample_cpu_with(t0 + Duration::from_secs(5), |_| f32::INFINITY),
            None
        );
    }

    #[test]
    fn gpu_cache_throttles_probes_and_preserves_none() {
        let mut cache = GpuCacheState::new();
        let t0 = Instant::now();
        let mut probes = 0;

        assert_eq!(
            cache.sample_with(t0, || {
                probes += 1;
                None
            }),
            None
        );
        assert_eq!(probes, 1);

        assert_eq!(
            cache.sample_with(t0 + Duration::from_secs(1), || {
                probes += 1;
                Some(50.0)
            }),
            None
        );
        assert_eq!(probes, 1);

        assert_eq!(
            cache.sample_with(t0 + Duration::from_secs(2), || {
                probes += 1;
                Some(0.0)
            }),
            Some(0.0)
        );
        assert_eq!(probes, 2);
    }

    #[test]
    fn snapshot_serializes_camel_case_with_nulls_and_zeros() {
        let snapshot = SystemUtilizationSnapshot {
            cpu_percent: None,
            ram_percent: Some(0.0),
            gpu_percent: None,
            sampled_at_ms: 1700000000000,
        };
        let json = serde_json::to_value(&snapshot).expect("serialize snapshot");
        assert_eq!(json["cpuPercent"], serde_json::Value::Null);
        assert_eq!(json["ramPercent"], serde_json::json!(0.0));
        assert_eq!(json["gpuPercent"], serde_json::Value::Null);
        assert_eq!(json["sampledAtMs"], serde_json::json!(1700000000000u64));
    }
}
