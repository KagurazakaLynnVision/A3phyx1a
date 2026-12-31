// Runs outside the WebView: a minimized window may throttle JS timers during a game.
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MINUTES: [u32; 5] = [1, 10, 30, 60, 120];
// A rise this large is a recharge we did not observe, not voltage noise.
const RECHARGE: u8 = 10;

#[derive(Default)]
struct Clock {
    end: Option<Instant>,
    last: Option<u32>,
    percent: Option<u8>,
    // Lowest level since alerts were last re-armed, so slow charging adds up.
    low: Option<u8>,
    recent: Vec<u8>,
}

fn share(full_seconds: u32, percent: u8) -> Duration {
    Duration::from_secs(full_seconds as u64) * percent as u32 / 100
}

fn tier(left: Duration) -> Option<u32> {
    MINUTES
        .into_iter()
        .find(|m| left <= Duration::from_secs(*m as u64 * 60))
}

impl Clock {
    fn sample(&mut self, now: Instant, raw: u8, full_seconds: u32) {
        if raw > 100 {
            return;
        }
        // Median of the last three readings drops a single outlier in either
        // direction. With only two, take the higher one.
        self.recent.push(raw);
        if self.recent.len() > 3 {
            self.recent.remove(0);
        }
        if self.recent.len() < 2 {
            return;
        }
        let mut sorted = self.recent.clone();
        sorted.sort_unstable();
        let percent = sorted[sorted.len() / 2];

        let old = self.percent;
        let recharged = self
            .low
            .is_some_and(|low| percent >= low.saturating_add(RECHARGE));
        if recharged {
            let rem = share(full_seconds, percent);
            self.last = tier(rem);
            self.low = Some(percent);
            self.end = Some(now + rem);
            self.percent = Some(percent);
            return;
        }
        self.low = Some(self.low.map_or(percent, |low| low.min(percent)));
        // A one point rise is noise. A repeated value must not restart the countdown.
        let changed = old.is_none_or(|old| percent < old || percent > old.saturating_add(1));
        if changed || self.end.is_none() {
            self.end = Some(now + share(full_seconds, percent));
            self.percent = Some(percent);
        } else if let (Some(p), Some(end)) = (self.percent, self.end) {
            // Never extrapolate past the next percentage point while idle.
            self.end = Some(end.max(now + share(full_seconds, p.saturating_sub(1))));
        }
    }
    // The receiver stopped answering or cable is plugged in: old readings must not outvote new ones.
    // `last` and `low` stay, so brief plug/unplug or reconnecting cannot repeat an alert until real >=10% charge.
    fn lose(&mut self) {
        self.end = None;
        self.recent.clear();
    }
    fn update_reading(
        &mut self,
        now: Instant,
        connected: bool,
        connection_mode: &str,
        charging: Option<bool>,
        link_active: Option<bool>,
        battery_percent: Option<u8>,
        full_seconds: u32,
    ) {
        if charging == Some(true) || connection_mode == "wired" {
            self.lose();
        } else if let Some(p) = battery_percent.filter(|_| {
            connected && connection_mode == "wireless" && link_active != Some(false)
        }) {
            self.sample(now, p, full_seconds);
        } else {
            self.lose();
        }
    }
    // Keep the time already spent at this percentage, at the new drain rate.
    fn retune(&mut self, now: Instant, old_full: u32, new_full: u32) {
        if let Some(end) = self.end {
            let left = if old_full == 0 {
                // No old rate to scale from.
                self.percent.map(|p| share(new_full, p))
            } else {
                Some(
                    end.saturating_duration_since(now)
                        .mul_f64(new_full as f64 / old_full as f64),
                )
            };
            self.end = left.map(|left| now + left);
        }
    }
    fn due(&mut self, now: Instant) -> Option<u32> {
        let left = self.end?.saturating_duration_since(now);
        let current = tier(left)?;
        if self.last.is_some_and(|m| m <= current) {
            return None;
        }
        self.last = Some(current);
        Some(current)
    }
}

#[derive(Default)]
struct Watch {
    generation: u64,
    name: String,
    auto: bool,
    full_seconds: u32,
    clock: Clock,
    failed: bool,
}
#[derive(Default)]
pub struct Monitor(Arc<Mutex<Watch>>);

impl Monitor {
    pub fn status(&self) -> (String, bool, Option<u64>, bool) {
        let state = self.0.lock().unwrap();
        (
            state.name.clone(),
            state.auto,
            state
                .clock
                .end
                .map(|t| t.saturating_duration_since(Instant::now()).as_secs()),
            state.failed,
        )
    }

    /// Polling rate or features changed while automatic tracking is running.
    pub fn retune(&self, name: &str, seconds: u32) {
        let mut state = self.0.lock().unwrap();
        if !state.auto || state.name != name || seconds == 0 || seconds > 5_400_000 {
            return;
        }
        let old = state.full_seconds;
        if old != seconds {
            state.clock.retune(Instant::now(), old, seconds);
            state.full_seconds = seconds;
        }
    }

    pub fn configure(&self, name: String, seconds: u32, auto: bool) -> Result<(), String> {
        if seconds > 5_400_000 || name.len() > 200 {
            return Err("无效的续航参数".into());
        }
        let shared = self.0.clone();
        let mut state = shared.lock().unwrap();
        let generation = state.generation + 1;
        *state = Watch {
            generation,
            name,
            auto,
            full_seconds: seconds,
            ..Default::default()
        };
        if seconds == 0 {
            state.name.clear();
            return Ok(());
        }
        if !auto {
            // `seconds` is already the remaining time entered by the user.
            state.clock.end = Some(Instant::now() + Duration::from_secs(seconds as u64));
        }
        drop(state);
        std::thread::spawn(move || {
            let mut read_at = Instant::now();
            loop {
                if shared.lock().unwrap().generation != generation {
                    break;
                }
                let sample = if auto && Instant::now() >= read_at {
                    read_at = Instant::now() + Duration::from_secs(30);
                    Some(crate::peripherals::read_peripherals().mouse)
                } else {
                    None
                };
                let mut state = shared.lock().unwrap();
                if state.generation != generation {
                    break;
                }
                let now = Instant::now();
                if let Some(m) = sample {
                    let full = state.full_seconds;
                    state.clock.update_reading(
                        now,
                        m.connected,
                        &m.connection_mode,
                        m.charging,
                        m.link_active,
                        m.battery_percent,
                        full,
                    );
                }
                let alert = state.clock.due(now);
                if !auto && state.clock.end.is_some_and(|t| t <= now) {
                    state.name.clear();
                }
                let done = state.name.is_empty();
                drop(state);
                if let Some(minutes) = alert {
                    let failed = announce(minutes).is_err();
                    let mut state = shared.lock().unwrap();
                    if state.generation != generation {
                        break;
                    }
                    state.failed = failed;
                }
                if done {
                    break;
                }
                std::thread::sleep(Duration::from_secs(2));
            }
        });
        Ok(())
    }
}

#[cfg(target_os = "windows")]
pub fn announce(minutes: u32) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    let time = match minutes {
        120 => "两小时",
        60 => "一小时",
        30 => "三十分钟",
        10 => "十分钟",
        1 => "一分钟",
        _ => return Err("无效的提醒时间".into()),
    };
    // Only fixed phrases. No user strings, foreground windows or game hooks.
    let script = format!(
        r#"$ErrorActionPreference='Stop'
try {{
  $voice=New-Object -ComObject SAPI.SpVoice
  $zh=$voice.GetVoices('Language=804')
  if ($zh.Count -gt 0) {{ $voice.Voice=$zh.Item(0); $voice.Speak('鼠标续航预计不足{time}') }}
  else {{ $voice.Speak('Mouse battery. Less than {minutes} minutes left.') }}
}} catch {{ [Console]::Beep(880,220); [Console]::Beep(1175,280) }}"#
    );
    let exe = std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("无法定位系统语音")?)
        .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let status = Command::new(exe)
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .creation_flags(0x0800_0000)
        .status()
        .map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("系统语音播放失败，请检查音频输出".into())
    }
}
#[cfg(not(target_os = "windows"))]
pub fn announce(_: u32) -> Result<(), String> {
    Err("系统语音仅支持 Windows 版".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn feed(c: &mut Clock, at: Instant, percent: u8, full: u32, times: usize) {
        for _ in 0..times {
            c.sample(at, percent, full);
        }
    }
    fn left(c: &Clock, at: Instant) -> u64 {
        c.end.unwrap().saturating_duration_since(at).as_secs()
    }
    #[test]
    fn exact_boundaries_once() {
        let start = Instant::now();
        let mut clock = Clock::default();
        feed(&mut clock, start, 50, 18000, 2);
        for minute in [120, 60, 30, 10, 1] {
            let t = start + Duration::from_secs(9000 - 60 * minute as u64);
            assert_eq!(clock.due(t - Duration::from_millis(1)), None);
            assert_eq!(clock.due(t), Some(minute));
            assert_eq!(clock.due(t), None);
        }
    }
    #[test]
    fn idle_mouse_does_not_drain_and_last_percent_counts_down() {
        let mut c = Clock::default();
        let t = Instant::now();
        feed(&mut c, t, 50, 36000, 2);
        let later = t + Duration::from_secs(36000);
        c.sample(later, 50, 36000);
        assert_eq!(c.due(later), None);
        feed(&mut c, later, 1, 36000, 2);
        assert_eq!(c.due(later), Some(10));
        let last = later + Duration::from_secs(300);
        c.sample(last, 1, 36000);
        assert_eq!(c.due(last), Some(1));
        assert_eq!(c.due(last), None);
    }
    #[test]
    fn single_outlier_is_ignored_even_as_first_reading() {
        let t = Instant::now();
        let mut c = Clock::default();
        feed(&mut c, t, 60, 36000, 3);
        c.sample(t, 1, 36000);
        assert_eq!(c.due(t), None);
        assert_eq!(left(&c, t), 21600);
        let mut c = Clock::default();
        c.sample(t, 1, 36000);
        assert_eq!(c.due(t), None);
        c.sample(t, 60, 36000);
        assert_eq!(left(&c, t), 21600);
    }
    #[test]
    fn unseen_recharge_recovers_and_rearms() {
        let t = Instant::now();
        let mut c = Clock::default();
        feed(&mut c, t, 5, 36000, 2);
        assert_eq!(c.due(t), Some(30));
        feed(&mut c, t, 100, 36000, 2);
        assert_eq!(left(&c, t), 36000);
        feed(&mut c, t, 5, 36000, 2);
        assert_eq!(c.due(t), Some(30));
    }
    #[test]
    fn small_rise_never_repeats_an_alert() {
        let t = Instant::now();
        let mut c = Clock::default();
        feed(&mut c, t, 5, 10800, 2);
        assert_eq!(c.due(t), Some(10));
        feed(&mut c, t, 8, 10800, 2);
        assert_eq!(c.due(t), None);
        feed(&mut c, t, 0, 10800, 2);
        assert_eq!(c.due(t), Some(1));
    }
    #[test]
    fn retune_scales_the_time_left() {
        let t = Instant::now();
        let mut c = Clock::default();
        feed(&mut c, t, 50, 36000, 2);
        c.retune(t, 36000, 14400);
        assert_eq!(left(&c, t), 7200);
        assert_eq!(c.due(t), Some(120));
    }
    #[test]
    fn slow_charge_rearms_alerts() {
        let t = Instant::now();
        // The second path never rises by 10 in a single step.
        for path in [&[10, 15, 25][..], &[8, 11, 14, 17][..]] {
            let mut c = Clock::default();
            feed(&mut c, t, 5, 10800, 2);
            assert_eq!(c.due(t), Some(10));
            for &p in path {
                feed(&mut c, t, p, 10800, 2);
                c.due(t);
            }
            feed(&mut c, t, 5, 10800, 2);
            assert_eq!(c.due(t), Some(10), "{path:?}");
        }
    }
    #[test]
    fn rise_below_threshold_does_not_rearm() {
        let t = Instant::now();
        let mut c = Clock::default();
        feed(&mut c, t, 5, 10800, 2);
        assert_eq!(c.due(t), Some(10));
        for p in [8, 11, 14, 5] {
            feed(&mut c, t, p, 10800, 2);
            assert_eq!(c.due(t), None, "{p}");
        }
    }
    #[test]
    fn reconnect_ignores_readings_from_before() {
        let t = Instant::now();
        let mut c = Clock::default();
        feed(&mut c, t, 5, 36000, 3);
        assert_eq!(c.due(t), Some(30));
        c.lose();
        c.sample(t, 80, 36000);
        assert_eq!(c.end, None);
        assert_eq!(c.due(t), None);
        c.sample(t, 80, 36000);
        assert_eq!(left(&c, t), 28800);
        assert_eq!(c.due(t), None);
        // Reconnecting at the same level must not speak again.
        let mut c = Clock::default();
        feed(&mut c, t, 5, 36000, 2);
        assert_eq!(c.due(t), Some(30));
        c.lose();
        feed(&mut c, t, 5, 36000, 2);
        assert_eq!(c.due(t), None);
    }
    #[test]
    fn retune_from_zero_full_time_does_not_panic() {
        let t = Instant::now();
        let mut c = Clock::default();
        feed(&mut c, t, 50, 0, 2);
        c.retune(t, 0, 36000);
        assert_eq!(left(&c, t), 18000);
        c.percent = None;
        c.retune(t, 0, 36000);
        assert_eq!(c.end, None);

        let monitor = Monitor::default();
        {
            let mut state = monitor.0.lock().unwrap();
            state.name = "mouse".into();
            state.auto = true;
            state.clock.end = Some(t);
        }
        monitor.retune("mouse", 3600);
        assert_eq!(monitor.0.lock().unwrap().full_seconds, 3600);
    }
    #[test]
    fn retune_round_trip_keeps_time_and_does_not_repeat() {
        let t = Instant::now();
        let mut c = Clock::default();
        feed(&mut c, t, 10, 36000, 2);
        assert_eq!(c.due(t), Some(60));
        let later = t + Duration::from_secs(600);
        c.retune(later, 36000, 14400);
        assert_eq!(left(&c, later), 1200);
        assert_eq!(c.due(later), Some(30));
        c.retune(later, 14400, 36000);
        assert_eq!(left(&c, later), 3000);
        assert_eq!(c.due(later), None);
        c.retune(later, 36000, 14400);
        assert_eq!(c.due(later), None);
    }
    #[test]
    fn abnormal_battery_percent_over_100_is_ignored_and_does_not_rearm() {
        let t = Instant::now();
        let mut c = Clock::default();
        feed(&mut c, t, 5, 36000, 2);
        assert_eq!(c.due(t), Some(30));

        // Disconnect and receive corrupted HID bytes (>100, e.g. 0x7F / 0xFF) mixed with 5%.
        c.lose();
        c.sample(t, 255, 36000);
        c.sample(t, 5, 36000);
        assert_eq!(c.end, None);
        assert_eq!(c.due(t), None);

        c.sample(t, 127, 36000);
        c.sample(t, 255, 36000);
        assert_eq!(c.end, None);

        // Second valid 5% reading restores countdown without re-arming or repeating 30-min alert.
        c.sample(t, 5, 36000);
        assert_eq!(left(&c, t), 1800);
        assert_eq!(c.due(t), None);
    }
    #[test]
    fn consecutive_disconnects_then_recovery_deduplicates_and_advances() {
        let t = Instant::now();
        let mut c = Clock::default();
        feed(&mut c, t, 5, 36000, 2);
        assert_eq!(c.due(t), Some(30));

        // Repeated disconnects with partial single-sample blips in between.
        c.lose();
        c.sample(t + Duration::from_secs(30), 5, 36000);
        c.lose();
        c.lose();
        assert_eq!(c.end, None);

        // Full recovery at same 5% must not repeat 30-min alert.
        let t2 = t + Duration::from_secs(120);
        feed(&mut c, t2, 5, 36000, 2);
        assert_eq!(c.due(t2), None);

        // Further drop to 1% (360s = 6 min) triggers 10-min alert once and deduplicates.
        feed(&mut c, t2, 1, 36000, 2);
        assert_eq!(c.due(t2), Some(10));
        assert_eq!(c.due(t2), None);
    }
    #[test]
    fn consecutive_disconnects_with_offline_recharge_rearms_once() {
        let t = Instant::now();
        let mut c = Clock::default();
        feed(&mut c, t, 5, 36000, 2);
        assert_eq!(c.due(t), Some(30));

        for _ in 0..3 {
            c.lose();
        }
        // Mouse was recharged offline to 50% before reconnecting.
        feed(&mut c, t, 50, 36000, 2);
        assert_eq!(left(&c, t), 18000);
        assert_eq!(c.due(t), None);

        // Draining back to 5% should speak 30-min alert once, then deduplicate.
        feed(&mut c, t, 5, 36000, 2);
        assert_eq!(c.due(t), Some(30));
        assert_eq!(c.due(t), None);
    }
    #[test]
    fn abnormal_retune_values_rejected_and_disconnect_retune_applies_on_recovery() {
        let t = Instant::now();
        let monitor = Monitor::default();
        assert!(monitor.configure("ULX".into(), 5_400_001, true).is_err());
        {
            let mut state = monitor.0.lock().unwrap();
            state.name = "ULX".into();
            state.auto = true;
            state.full_seconds = 36000;
            feed(&mut state.clock, t, 10, 36000, 2);
            assert_eq!(state.clock.due(t), Some(60));
            state.clock.lose();
        }
        // Abnormal retune seconds (0 and >5_400_000) must be ignored.
        monitor.retune("ULX", 0);
        monitor.retune("ULX", 5_400_001);
        assert_eq!(monitor.0.lock().unwrap().full_seconds, 36000);

        // Valid retune while disconnected applies on recovery without repeating 60-min alert.
        monitor.retune("ULX", 14400);
        assert_eq!(monitor.0.lock().unwrap().full_seconds, 14400);
        let mut state = monitor.0.lock().unwrap();
        let full = state.full_seconds;
        feed(&mut state.clock, t, 10, full, 2);
        assert_eq!(left(&state.clock, t), 1440);
        // 1440s = 24 min -> advances to 30-min alert once, never repeats 60-min.
        assert_eq!(state.clock.due(t), Some(30));
        assert_eq!(state.clock.due(t), None);
    }
    #[test]
    fn brief_plug_unplug_keeps_spoken_tier_until_real_recharge_10_percent() {
        let t = Instant::now();
        let mut c = Clock::default();
        for _ in 0..2 {
            c.update_reading(t, true, "wireless", Some(false), Some(true), Some(5), 36000);
        }
        assert_eq!(c.due(t), Some(30));

        // Brief plug-in (charging or wired) pauses countdown without wiping `last`/`low`.
        c.update_reading(t, true, "wired", Some(true), Some(true), Some(20), 36000);
        assert_eq!(c.end, None);
        assert_eq!(c.due(t), None);

        // Unplugging at same 5% must not repeat the 30-min alert.
        for _ in 0..2 {
            c.update_reading(t, true, "wireless", Some(false), Some(true), Some(5), 36000);
        }
        assert_eq!(left(&c, t), 1800);
        assert_eq!(c.due(t), None);

        // Brief charge rising only +9% (5% -> 14%) still does not re-arm 30-min alert.
        c.update_reading(t, true, "wired", Some(true), Some(true), Some(14), 36000);
        for _ in 0..2 {
            c.update_reading(t, true, "wireless", Some(false), Some(true), Some(14), 36000);
        }
        for _ in 0..2 {
            c.update_reading(t, true, "wireless", Some(false), Some(true), Some(5), 36000);
        }
        assert_eq!(c.due(t), None);

        // Real charge >=10% (5% -> 15%) re-arms alerts after returning to wireless.
        c.update_reading(t, true, "wired", Some(true), Some(true), Some(15), 36000);
        for _ in 0..2 {
            c.update_reading(t, true, "wireless", Some(false), Some(true), Some(15), 36000);
        }
        for _ in 0..2 {
            c.update_reading(t, true, "wireless", Some(false), Some(true), Some(5), 36000);
        }
        assert_eq!(c.due(t), Some(30));
        assert_eq!(c.due(t), None);
    }
    #[test]
    fn missing_percent_pauses_without_estimating_from_voltage() {
        let t = Instant::now();
        let mut c = Clock::default();
        for _ in 0..3 {
            c.update_reading(t, true, "wireless", Some(false), Some(true), None, 36000);
        }
        assert_eq!(c.end, None);
        assert_eq!(c.due(t), None);
    }
}
