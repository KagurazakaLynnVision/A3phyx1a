import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MOUSE_BATTERY_PROFILES,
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
