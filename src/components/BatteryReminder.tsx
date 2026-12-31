import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Volume2 } from 'lucide-react';
import { isTauri } from '../lib/tauriBridge';
import { formatHoursHuman } from '../data/mouseBattery';

type Status = [name: string, automatic: boolean, seconds: number | null, failed: boolean];
const idle: Status = ['', false, null, false];

// The preview timer belongs to the page session, not to the currently mounted tab.
let browserClock: { name: string; end: number; timer: number; failed: boolean } | undefined;
function speak(minutes: number) {
  if (!window.speechSynthesis) throw new Error('此浏览器不支持语音，请使用 Windows 版');
  const line = new SpeechSynthesisUtterance('鼠标续航预计不足' + (minutes >= 60 ? minutes / 60 + '小时' : minutes + '分钟'));
  line.lang = 'zh-CN';
  line.onerror = () => { if (browserClock) browserClock.failed = true; };
  window.speechSynthesis.speak(line);
}

export function previewTimer(name: string, seconds: number) {
  if (browserClock) window.clearInterval(browserClock.timer);
  browserClock = undefined;
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  let last = Infinity;
  function tick() {
    const clock = browserClock;
    if (!clock) return;
    const left = clock.end - Date.now();
    const due = [1, 10, 30, 60, 120].find(m => left <= m * 60000);
    if (due && due < last) {
      last = due;
      try { speak(due); } catch { clock.failed = true; }
    }
    if (left <= 0) { window.clearInterval(clock.timer); browserClock = undefined; }
  }
  browserClock = { name, end: Date.now() + seconds * 1000, timer: window.setInterval(tick, 2000), failed: false };
  tick();
}

export async function status(): Promise<Status> {
  if (isTauri()) return invoke<Status>('battery_watch_status');
  return browserClock ? [browserClock.name, false, Math.max(0, Math.ceil((browserClock.end - Date.now()) / 1000)), browserClock.failed] : idle;
}

export function reminderStatusText(params: {
  name: string;
  auto: boolean;
  remaining: number | null;
  automatic: boolean;
  voltageOnly?: boolean;
}): string {
  const { name, auto, remaining, automatic, voltageOnly } = params;
  if (name) {
    return `${name} · ${auto ? '无线电量跟踪' : '手动倒计时'} · ${remaining == null ? '等待无线电量' : '约剩 ' + formatHoursHuman(Math.ceil(remaining / 60) / 60)}`;
  }
  if (automatic) {
    return '自动读取 ULX，充电时暂停。';
  }
  if (voltageOnly) {
    return '当前仅读到电压（未上报电量百分比），不支持自动电量跟踪，可使用手动倒计时。';
  }
  return '手动估算，充电或改参数后需重启提醒。';
}

export function BatteryReminder({ model, automatic, seconds, voltageOnly = false }: { model: string; automatic: boolean; seconds: number; voltageOnly?: boolean }) {
  const [[name, auto, remaining, failed], setStatus] = useState<Status>(idle);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let mounted = true;
    const read = () => status().then(s => { if (mounted) setStatus(s); }).catch(e => { if (mounted) setError(String(e)); });
    void read();
    const id = window.setInterval(read, 5000);
    return () => { mounted = false; window.clearInterval(id); };
  }, []);
  // Tracks polling rate and feature changes while this card is on screen.
  useEffect(() => {
    if (!isTauri() || !automatic || !auto || name !== model || !Number.isFinite(seconds) || seconds <= 0) return;
    invoke('retune_battery_watch', { name: model, seconds }).catch(e => setError(String(e)));
  }, [automatic, auto, name, model, seconds]);
  async function action(test: boolean) {
    setBusy(true);
    setError('');
    try {
      if (test) {
        if (isTauri()) await invoke('test_battery_voice');
        else speak(10);
      } else {
        const duration = name ? 0 : seconds;
        if (isTauri()) await invoke('set_battery_watch', { name: model, seconds: duration, auto: automatic });
        else previewTimer(model, duration);
        setStatus(await status());
      }
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  return <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-4 text-xs">
    <div className="space-y-1">
      <strong className="flex items-center gap-2 text-sm"><Volume2 size={16}/>续航语音提醒</strong>
      <p className="text-[var(--text-secondary)]">2 小时 · 1 小时 · 30 分钟 · 10 分钟 · 1 分钟</p>
      <p className="text-[var(--text-muted)]" role="status">{reminderStatusText({ name, auto, remaining, automatic, voltageOnly })}{isTauri() ? ' 退出应用后停止。' : ' 游戏内播报需 Windows 版。'}</p>
      {(failed || error) && <p role="alert" className="text-[var(--danger)]">{error || '播放失败，请检查系统语音和输出设备'}</p>}
    </div>
    <div className="flex gap-2">
      <button type="button" className="liquid-glass-btn rounded-xl px-3 py-2" disabled={busy} onClick={() => action(true)}>试听</button>
      <button type="button" className="primary-action liquid-glass-btn-primary rounded-xl px-3 py-2 disabled:opacity-50"
        disabled={busy || (!name && (!Number.isFinite(seconds) || seconds <= 0))} onClick={() => action(false)}>
        {name ? '停止提醒' : automatic ? '开启自动提醒' : '开始倒计时'}
      </button>
    </div>
  </div>;
}
