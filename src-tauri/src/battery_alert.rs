// Runs outside the WebView: a minimized window may throttle JS timers during a game.
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MINUTES: [u32; 5] = [1, 10, 30, 60, 120];

#[derive(Default)]
struct Clock {
    end: Option<Instant>,
    last: Option<u32>,
    percent: Option<u8>,
}

impl Clock {
    fn sample(&mut self, now: Instant, percent: u8, full_seconds: u32) {
        // Battery reports are integer percentages. A repeated 1% must not restart
        // the last few minutes, and voltage noise must not re-arm a spoken alert.
        if self.percent.is_none_or(|old| percent < old) || self.end.is_none() {
            let remaining = Duration::from_secs(full_seconds as u64) * percent as u32 / 100;
            self.end = Some(now + remaining);
            self.percent = Some(percent);
        } else if let (Some(p), Some(end)) = (self.percent, self.end) {
            // Never extrapolate past the next percentage point while idle.
            let floor = Duration::from_secs(full_seconds as u64) * p.saturating_sub(1) as u32 / 100;
            self.end = Some(end.max(now + floor));
        }
    }
    fn due(&mut self, now: Instant) -> Option<u32> {
        let left = self.end?.saturating_duration_since(now);
        let current = MINUTES
            .into_iter()
            .find(|m| left <= Duration::from_secs(*m as u64 * 60))?;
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
            ..Default::default()
        };
        if seconds == 0 {
            state.name.clear();
            return Ok(());
        }
        if !auto {
            state.clock.sample(Instant::now(), 100, seconds);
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
                    if m.charging == Some(true) || m.connection_mode == "wired" {
                        state.clock = Clock::default();
                    } else if let Some(p) = m.battery_percent.filter(|_| {
                        m.connected
                            && m.connection_mode == "wireless"
                            && m.link_active != Some(false)
                    }) {
                        state.clock.sample(now, p, seconds);
                    } else {
                        state.clock.end = None;
                    }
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
    #[test]
    fn exact_boundaries_once() {
        let start = Instant::now();
        let mut clock = Clock::default();
        clock.sample(start, 50, 18000);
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
        c.sample(t, 50, 36000);
        let later = t + Duration::from_secs(36000);
        c.sample(later, 50, 36000);
        assert_eq!(c.due(later), None);
        c.sample(later, 1, 36000);
        assert_eq!(c.due(later), Some(10));
        let last = later + Duration::from_secs(300);
        c.sample(last, 1, 36000);
        assert_eq!(c.due(last), Some(1));
        assert_eq!(c.due(last), None);
    }
    #[test]
    fn jump_uses_most_urgent_only_and_charging_resets() {
        let mut c = Clock::default();
        let t = Instant::now();
        c.sample(t, 5, 10800);
        assert_eq!(c.due(t), Some(10));
        c.sample(t, 6, 10800);
        assert_eq!(c.due(t), None);
        c.sample(t, 0, 10800);
        assert_eq!(c.due(t), Some(1));
        c = Clock::default();
        assert_eq!(c.due(t), None);
        c.sample(t, 50, 10800);
        assert_eq!(c.due(t), Some(120));
    }
}
