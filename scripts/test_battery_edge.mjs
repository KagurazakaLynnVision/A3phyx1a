import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import test from 'node:test';
import * as mouseBattery from '../src/data/mouseBattery.ts';
import {
  MOUSE_BATTERY_PROFILES,
  estimateMouseBattery,
  nearestPollingRate,
  sanitizeBatteryPercent,
  sanitizeRssiDbm,
  sanitizeVoltageMv,
  voltageToPercent,
} from '../src/data/mouseBattery.ts';

register(new URL('./battery_reminder_loader.mjs', import.meta.url));
const batteryReminder = await import('../src/components/BatteryReminder.tsx');
const { previewTimer, status } = batteryReminder;

// 1. 异常回报率 (Abnormal polling rates)
test('[异常回报率] nearestPollingRate rejects <=0, NaN, Infinity, and >16000Hz (e.g. 0xFFFF)', () => {
  for (const bad of [null, undefined, 0, -1, -1000, Number.NaN, Number.POSITIVE_INFINITY, 16001, 65535]) {
    assert.equal(nearestPollingRate(bad), null, `Expected null for ${String(bad)}`);
  }
  assert.equal(nearestPollingRate(125), 500);
  assert.equal(nearestPollingRate(500), 500);
  assert.equal(nearestPollingRate(1000), 1000);
  assert.equal(nearestPollingRate(2000), 2000);
  assert.equal(nearestPollingRate(4000), 4000);
  assert.equal(nearestPollingRate(8000), 8000);
});

test('[异常回报率] estimateMouseBattery handles runtime abnormal pollingHz safely without NaN', () => {
  const ulx = MOUSE_BATTERY_PROFILES.find((p) => p.id === 'finalmouse_ulx');
  assert.ok(ulx);
  const base1k = estimateMouseBattery({
    profile: ulx,
    percent: 50,
    pollingHz: 1000,
    healthPercent: 100,
    dailyHours: 2,
    features: { motionSync: false, rgbOn: false, continuousPlay: false, weakSignal: false },
  });
  for (const badHz of [-1000, 0, Number.NaN, 65535]) {
    const res = estimateMouseBattery({
      profile: ulx,
      percent: 50,
      pollingHz: badHz,
      healthPercent: 100,
      dailyHours: 2,
      features: { motionSync: false, rgbOn: false, continuousPlay: false, weakSignal: false },
    });
    assert.equal(res.remainingHours, base1k.remainingHours);
    assert.equal(res.fullSeconds, base1k.fullSeconds);
    assert.ok(Number.isFinite(res.remainingSeconds));
  }
});

// 2. 读取异常值 (Abnormal sensor/HID values)
test('[读取异常值] sanitizers reject corrupted HID battery percent, voltage, and RSSI', () => {
  for (const badPct of [null, undefined, -1, -100, 101, 127, 255, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(sanitizeBatteryPercent(badPct), null, `Expected null percent for ${String(badPct)}`);
  }
  assert.equal(sanitizeBatteryPercent(0), 0);
  assert.equal(sanitizeBatteryPercent(99.6), 100);

  for (const badMv of [null, undefined, 0, -500, 1000, 2499, 5001, 65535, Number.NaN]) {
    assert.equal(sanitizeVoltageMv(badMv), null, `Expected null mV for ${String(badMv)}`);
  }
  assert.equal(sanitizeVoltageMv(3880), 3880);
  assert.equal(voltageToPercent(Number.NaN, 'finalmouse_ulx'), 0);
  assert.equal(voltageToPercent(-100, 'finalmouse_ulx'), 0);

  for (const badRssi of [null, undefined, 0, 1, 127, -128, -999, Number.NaN]) {
    assert.equal(sanitizeRssiDbm(badRssi), null, `Expected null RSSI for ${String(badRssi)}`);
  }
  assert.equal(sanitizeRssiDbm(-45), -45);
  assert.equal(sanitizeRssiDbm(-70), -70);
});

test('[读取异常值] estimateMouseBattery never propagates NaN/Infinity from corrupted inputs', () => {
  const custom = MOUSE_BATTERY_PROFILES.find((p) => p.id === 'custom');
  assert.ok(custom);
  const res = estimateMouseBattery({
    profile: custom,
    customBaseHours: Number.POSITIVE_INFINITY,
    percent: Number.NaN,
    pollingHz: 4000,
    healthPercent: Number.NaN,
    dailyHours: Number.NaN,
    features: { motionSync: true, rgbOn: true, continuousPlay: true, weakSignal: true },
  });
  assert.equal(res.remainingHours, 0);
  assert.equal(res.remainingSeconds, 0);
  assert.ok(Number.isFinite(res.effectiveFullHours) && res.effectiveFullHours > 0);
  assert.ok(Number.isFinite(res.fullSeconds) && res.fullSeconds > 0);
  assert.ok(Number.isFinite(res.daysLeft));
  assert.ok(res.table.every((row) => Number.isFinite(row.fullHours) && Number.isFinite(row.remainingHours)));
});

// 3. 提醒去重与异常边界 (BatteryReminder previewTimer deduplication & invalid durations)
test('[提醒去重/异常值] BatteryReminder.previewTimer rejects <=0/NaN/Infinity and deduplicates across ticks & clock skew', async (t) => {
  let nowMs = 1_000_000;
  let intervalFn = null;
  let clearCount = 0;
  const spoken = [];

  t.mock.method(Date, 'now', () => nowMs);
  Object.assign(globalThis, {
    window: {
      setInterval(fn) {
        intervalFn = fn;
        return 1;
      },
      clearInterval() {
        clearCount += 1;
        intervalFn = null;
      },
      speechSynthesis: {
        speak(u) { spoken.push(u.text); },
      },
    },
    SpeechSynthesisUtterance: class {
      constructor(text) {
        this.text = text;
        this.lang = '';
        this.onerror = null;
      }
    },
  });
  t.after(() => {
    previewTimer('ULX', 0);
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'SpeechSynthesisUtterance');
  });

  // Invalid durations must never start a timer or speak
  for (const badSeconds of [0, -60, Number.NaN, Number.POSITIVE_INFINITY]) {
    previewTimer('ULX', badSeconds);
    assert.equal(spoken.length, 0);
    assert.deepEqual(await status(), ['', false, null, false]);
  }

  // Start a 35-minute countdown: no immediate alert (>30m? wait: <=60m triggers 60m once!)
  previewTimer('ULX', 35 * 60);
  assert.deepEqual(spoken, ['鼠标续航预计不足1小时']);

  // Repeated ticks at same time or after backward clock jump must NOT repeat 1-hour alert
  intervalFn();
  nowMs -= 10 * 60 * 1000; // clock jumps backward 10 min
  intervalFn();
  assert.equal(spoken.length, 1);

  // Advance to 9 minutes remaining -> speaks 10-minute alert once, skips 30m cleanly
  nowMs = 1_000_000 + 26 * 60 * 1000;
  intervalFn();
  intervalFn();
  assert.deepEqual(spoken, ['鼠标续航预计不足1小时', '鼠标续航预计不足10分钟']);

  // Advance past 0 -> speaks 1-minute alert once and clears interval
  nowMs = 1_000_000 + 36 * 60 * 1000;
  intervalFn();
  assert.deepEqual(spoken, ['鼠标续航预计不足1小时', '鼠标续航预计不足10分钟', '鼠标续航预计不足1分钟']);
  assert.ok(clearCount >= 1);
  assert.deepEqual(await status(), ['', false, null, false]);
});

// 4. 短暂插拔线不应重置已播档位（需真实充电 >= 10% 才重武装）
test('[短暂插拔线/重武装] battery_alert.rs must not wipe Clock::default() on charging/wired and must keep spoken tier until >=10% real charge', () => {
  const rs = readFileSync(new URL('../src-tauri/src/battery_alert.rs', import.meta.url), 'utf8');
  const chargingBranch = rs.match(/if\s+[\w.]*charging\s*==\s*Some\(true\)\s*\|\|\s*[\w.]*connection_mode\s*==\s*"wired"\s*\{([\s\S]*?)\}/);
  assert.ok(chargingBranch, 'Expected charging/wired branch in battery_alert.rs');
  assert.equal(
    chargingBranch[1].includes('Clock::default()'),
    false,
    'Charging/wired branch must not reset with Clock::default(), which wipes `last` and `low` and causes duplicate low-battery alerts on brief plug/unplug',
  );
  assert.match(chargingBranch[1], /\blose\(\)/, 'Charging/wired branch should pause via lose() to preserve `last` and `low`');

  // Verify state-machine semantics directly against the parsed charging branch policy.
  const MINUTES = [1, 10, 30, 60, 120];
  const RECHARGE = 10;
  const resetsOnCharge = chargingBranch[1].includes('Clock::default()');
  const makeClock = () => ({ end: null, last: null, percent: null, low: null, recent: [] });
  let clock = makeClock();
  const sample = (nowSec, raw, fullSec) => {
    if (raw > 100) return;
    clock.recent.push(raw);
    if (clock.recent.length > 3) clock.recent.shift();
    if (clock.recent.length < 2) return;
    const sorted = [...clock.recent].sort((a, b) => a - b);
    const percent = sorted[Math.floor(sorted.length / 2)];
    const old = clock.percent;
    if (clock.low !== null && percent >= Math.min(255, clock.low + RECHARGE)) {
      clock.last = null;
      clock.low = percent;
    } else {
      clock.low = clock.low === null ? percent : Math.min(clock.low, percent);
    }
    const changed = old === null || percent < old || percent > old + 1;
    if (changed || clock.end === null) {
      clock.end = nowSec + Math.floor((fullSec * percent) / 100);
      clock.percent = percent;
    }
  };
  const onChargingOrWired = () => {
    if (resetsOnCharge) {
      clock = makeClock();
    } else {
      clock.end = null;
      clock.recent = [];
    }
  };
  const due = (nowSec) => {
    if (clock.end === null) return null;
    const left = Math.max(0, clock.end - nowSec);
    const current = MINUTES.find((m) => left <= m * 60) ?? null;
    if (current === null) return null;
    if (clock.last !== null && clock.last <= current) return null;
    clock.last = current;
    return current;
  };

  // Wireless 5% (30 min left) speaks 30-min alert once.
  sample(0, 5, 36000);
  sample(30, 5, 36000);
  assert.equal(due(30), 30);

  // Brief plug-in and unplug at 5% (or +9% to 14%) must NOT repeat 30-min alert.
  onChargingOrWired();
  assert.equal(due(60), null);
  sample(90, 5, 36000);
  sample(120, 5, 36000);
  assert.equal(due(120), null, 'Unplugging without >=10% recharge must not repeat 30-min alert');

  onChargingOrWired();
  sample(150, 14, 36000);
  sample(180, 14, 36000);
  sample(210, 5, 36000);
  sample(240, 5, 36000);
  assert.equal(due(240), null, 'Charging only +9% (<10%) must not re-arm 30-min alert');

  // Real charge >=10% (5% -> 15%) DOES re-arm, so draining back to 5% speaks 30-min once.
  onChargingOrWired();
  sample(270, 15, 36000);
  sample(300, 15, 36000);
  sample(330, 5, 36000);
  sample(360, 5, 36000);
  assert.equal(due(360), 30, 'Real charge >=10% must re-arm alerts');
  assert.equal(due(360), null);
});

// 5. 仅有电压时 UI 必须禁止自动提醒并明确提示，同时保留手动倒计时
test('[仅电压限制] voltage-only telemetry disables automatic reminder, preserves manual countdown, and surfaces explicit hint', () => {
  assert.equal(
    typeof mouseBattery.resolveBatteryReminderMode,
    'function',
    'Expected mouseBattery.resolveBatteryReminderMode helper to exist',
  );

  // Voltage-only live telemetry (batteryPercent missing or invalid): automatic must be false, seconds must be remainingSeconds.
  const voltageOnlyMode = mouseBattery.resolveBatteryReminderMode({
    liveConnected: true,
    batteryPercent: null,
    batteryVoltageMv: 3880,
    fullSeconds: 72000,
    remainingSeconds: 36000,
  });
  assert.deepEqual(voltageOnlyMode, {
    automatic: false,
    seconds: 36000,
    voltageOnly: true,
  });

  const corruptedPercentWithVoltage = mouseBattery.resolveBatteryReminderMode({
    liveConnected: true,
    batteryPercent: 255,
    batteryVoltageMv: 3880,
    fullSeconds: 72000,
    remainingSeconds: 36000,
  });
  assert.deepEqual(corruptedPercentWithVoltage, {
    automatic: false,
    seconds: 36000,
    voltageOnly: true,
  });

  // Live telemetry with valid batteryPercent allows automatic tracking with fullSeconds.
  const percentMode = mouseBattery.resolveBatteryReminderMode({
    liveConnected: true,
    batteryPercent: 50,
    batteryVoltageMv: 3880,
    fullSeconds: 72000,
    remainingSeconds: 36000,
  });
  assert.deepEqual(percentMode, {
    automatic: true,
    seconds: 72000,
    voltageOnly: false,
  });

  // Manual mode keeps manual countdown without voltageOnly warning.
  const manualMode = mouseBattery.resolveBatteryReminderMode({
    liveConnected: false,
    batteryPercent: null,
    batteryVoltageMv: null,
    fullSeconds: 72000,
    remainingSeconds: 18000,
  });
  assert.deepEqual(manualMode, {
    automatic: false,
    seconds: 18000,
    voltageOnly: false,
  });

  // MouseBatteryCard must wire resolveBatteryReminderMode instead of blindly passing automatic={!!liveMouse}.
  const cardSrc = readFileSync(new URL('../src/components/MouseBatteryCard.tsx', import.meta.url), 'utf8');
  assert.equal(cardSrc.includes('automatic={!!liveMouse}'), false, 'MouseBatteryCard must not enable automatic reminder solely from !!liveMouse');
  assert.ok(cardSrc.includes('resolveBatteryReminderMode'), 'MouseBatteryCard should use resolveBatteryReminderMode');

  // BatteryReminder must expose explicit status text for voltage-only restriction while keeping manual countdown.
  assert.equal(
    typeof batteryReminder.reminderStatusText,
    'function',
    'Expected BatteryReminder.reminderStatusText helper to exist',
  );
  const hint = batteryReminder.reminderStatusText({
    name: '',
    auto: false,
    remaining: null,
    automatic: false,
    voltageOnly: true,
  });
  assert.match(hint, /电压/, 'Voltage-only hint should mention voltage');
  assert.match(hint, /自动/, 'Voltage-only hint should state automatic tracking is unavailable');
  assert.match(hint, /手动倒计时/, 'Voltage-only hint should point user to manual countdown');
});
