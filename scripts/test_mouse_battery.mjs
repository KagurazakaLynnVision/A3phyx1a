import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MOUSE_BATTERY_PROFILES,
  batterySaverHint,
  estimateMouseBattery,
  formatHoursHuman,
  voltageToPercent,
} from '../src/data/mouseBattery.ts';

test('voltageToPercent maps 1S LiPo bounds and Finalmouse XPANEL curve', () => {
  assert.equal(voltageToPercent(4200), 100);
  assert.equal(voltageToPercent(4300), 100);
  assert.equal(voltageToPercent(3300), 0);
  assert.equal(voltageToPercent(3200), 0);
  const mid = voltageToPercent(3850);
  assert.equal(mid, 54);
  assert.ok(voltageToPercent(4000) > voltageToPercent(3800));
  // Real Finalmouse ULX XPANEL curve check
  assert.equal(voltageToPercent(4364, 'finalmouse_ulx'), 98);
  assert.equal(voltageToPercent(3880, 'finalmouse_ulx'), 50);
  assert.equal(voltageToPercent(3740, 'finalmouse_ulx'), 25);
});

test('higher polling rate and features reduce remaining hours monotonically', () => {
  const ulx = MOUSE_BATTERY_PROFILES.find((p) => p.id === 'finalmouse_ulx');
  assert.ok(ulx);
  const base = estimateMouseBattery({
    profile: ulx,
    percent: 100,
    pollingHz: 1000,
    healthPercent: 100,
    dailyHours: 2,
    features: { motionSync: false, rgbOn: false, continuousPlay: false, weakSignal: false },
  });
  const highHz = estimateMouseBattery({
    profile: ulx,
    percent: 100,
    pollingHz: 8000,
    healthPercent: 100,
    dailyHours: 2,
    features: { motionSync: true, rgbOn: false, continuousPlay: true, weakSignal: false },
  });
  assert.equal(base.remainingHours, 80);
  assert.ok(highHz.remainingHours < base.remainingHours / 4);
  assert.equal(highHz.table.length, 5);
  assert.ok(highHz.table.find((r) => r.hz === 1000).remainingHours > highHz.remainingHours);
});

test('ULX ignores RGB toggle since it has no RGB hardware', () => {
  const ulx = MOUSE_BATTERY_PROFILES.find((p) => p.id === 'finalmouse_ulx');
  const off = estimateMouseBattery({
    profile: ulx,
    percent: 50,
    pollingHz: 4000,
    healthPercent: 100,
    dailyHours: 3,
    features: { motionSync: false, rgbOn: false, continuousPlay: false, weakSignal: false },
  });
  const on = estimateMouseBattery({
    profile: ulx,
    percent: 50,
    pollingHz: 4000,
    healthPercent: 100,
    dailyHours: 3,
    features: { motionSync: false, rgbOn: true, continuousPlay: false, weakSignal: false },
  });
  assert.equal(off.remainingHours, on.remainingHours);
  assert.equal(off.totalDrainMultiplier, on.totalDrainMultiplier);
});

test('formatHoursHuman handles minutes, hours, and days cleanly', () => {
  assert.equal(formatHoursHuman(0), '0 分钟');
  assert.equal(formatHoursHuman(0.5), '30 分钟');
  assert.equal(formatHoursHuman(3.5), '3 小时 30 分钟');
  assert.equal(formatHoursHuman(28), '1 天 4 小时');
});

const estimate = (percent, pollingHz, id = 'finalmouse_ulx') => estimateMouseBattery({
  profile: MOUSE_BATTERY_PROFILES.find((profile) => profile.id === id),
  percent, pollingHz, healthPercent: 100, dailyHours: 3,
  features: { motionSync: false, rgbOn: false, continuousPlay: true, weakSignal: false },
});

test('simulation respects polling limits and 500Hz drain breakdown', () => {
  assert.deepEqual(estimate(50, 8000, 'gpx_superlight_1'), estimate(50, 1000, 'gpx_superlight_1'));
  const slow = estimate(70, 500);
  assert.equal(slow.breakdown[0].extraMultiplier, 0.87);
  assert.equal(slow.breakdown[1].sharePct, 13);
  assert.equal(batterySaverHint(slow, 500), null);
});

test('battery suggestions require a supported rate and a visible gain', () => {
  assert.equal(batterySaverHint(estimate(0, 8000), 8000), null);
  assert.equal(batterySaverHint(estimate(1, 4000), 4000), null);
  assert.equal(batterySaverHint(estimate(60, 1000), 1000), null);
  assert.equal(batterySaverHint(estimate(60, 8000, 'gpx_superlight_1'), 8000), null);
  const result = estimate(73, 4000);
  const hint = batterySaverHint(result, 4000);
  assert.equal(hint.lowerHz, 2000);
  assert.equal(Number((hint.targetRemaining - result.remainingHours).toFixed(1)), hint.gain);
});

test('display carries rounded minutes across hours and days', () => {
  assert.equal(formatHoursHuman(0.999), '1 小时');
  assert.equal(formatHoursHuman(23.999), '1 天');
  assert.equal(formatHoursHuman(24.5), '1 天 30 分钟');
  assert.equal(formatHoursHuman(NaN), '0 分钟');
  assert.equal(estimate(0, 8000).remainingMinutes, 0);
  assert.equal(estimate(1, 8000).remainingMinutes, 9);
});

test('searchable profiles are distinct and reminders use unrounded seconds', () => {
  const profiles = MOUSE_BATTERY_PROFILES.filter(p => p.id !== 'custom');
  assert.ok(profiles.length >= 57);
  assert.equal(new Set(profiles.map(p => p.id)).size, profiles.length);
  const profile = MOUSE_BATTERY_PROFILES.find(p => p.id === 'custom');
  const result = estimateMouseBattery({
    profile, customBaseHours: 5, percent: 1, pollingHz: 1000, dailyHours: 2,
    healthPercent: 50,
    features: { motionSync: false, rgbOn: false, continuousPlay: false, weakSignal: false },
  });
  assert.equal(result.fullSeconds, 9000);
  assert.equal(result.remainingSeconds, 90);
});
