import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const batteryAlertRs = readFileSync(resolve(root, 'src-tauri/src/battery_alert.rs'), 'utf8');

const MINUTES = [1, 10, 30, 60, 120];
const RECHARGE = 10;

function shareMs(fullSeconds, percent) {
  return Math.floor((fullSeconds * 1000 * percent) / 100);
}

function tierForMs(leftMs) {
  return MINUTES.find((m) => leftMs <= m * 60_000) ?? null;
}

// Detect whether src-tauri/src/battery_alert.rs contains the patched recharge behavior:
// 1) anchors `self.last` to `tier(rem)` on recharge instead of blindly clearing `self.last = None`
// 2) updates `self.end` and `self.percent` on recharge even when the threshold-crossing step is +1%
const hasAnchoredRechargeTier =
  /let recharged = self\s*\.low\s*\.is_some_and\(\|low\| percent >= low\.saturating_add\(RECHARGE\)\);/.test(batteryAlertRs) &&
  /self\.last = tier\(rem\);/.test(batteryAlertRs) &&
  /self\.end = Some\(now \+ rem\);/.test(batteryAlertRs) &&
  /self\.percent = Some\(percent\);/.test(batteryAlertRs);

class ClockFixture {
  constructor(mode) {
    this.mode = mode; // 'legacy' | 'patched'
    this.end = null;
    this.last = null;
    this.percent = null;
    this.low = null;
    this.recent = [];
  }

  sample(nowMs, raw, fullSeconds) {
    if (raw > 100 || raw < 0) return;
    this.recent.push(raw);
    if (this.recent.length > 3) this.recent.shift();
    if (this.recent.length < 2) return;
    const sorted = [...this.recent].sort((a, b) => a - b);
    const percent = sorted[Math.floor(sorted.length / 2)];

    const old = this.percent;
    const recharged = this.low !== null && percent >= Math.min(255, this.low + RECHARGE);

    if (this.mode === 'patched') {
      if (recharged) {
        const rem = shareMs(fullSeconds, percent);
        this.last = tierForMs(rem);
        this.low = percent;
        this.end = nowMs + rem;
        this.percent = percent;
        return;
      }
      this.low = this.low === null ? percent : Math.min(this.low, percent);
      const changed = old === null || percent < old || percent > old + 1;
      if (changed || this.end === null) {
        this.end = nowMs + shareMs(fullSeconds, percent);
        this.percent = percent;
      } else if (this.percent !== null && this.end !== null) {
        const floorEnd = nowMs + shareMs(fullSeconds, Math.max(0, this.percent - 1));
        this.end = Math.max(this.end, floorEnd);
      }
      return;
    }

    // Legacy behavior (exact mirror of unpatched Clock::sample in battery_alert.rs)
    if (recharged) {
      this.last = null;
      this.low = percent;
    } else {
      this.low = this.low === null ? percent : Math.min(this.low, percent);
    }
    const changed = old === null || percent < old || percent > old + 1;
    if (changed || this.end === null) {
      this.end = nowMs + shareMs(fullSeconds, percent);
      this.percent = percent;
    } else if (this.percent !== null && this.end !== null) {
      const floorEnd = nowMs + shareMs(fullSeconds, Math.max(0, this.percent - 1));
      this.end = Math.max(this.end, floorEnd);
    }
  }

  lose() {
    this.end = null;
    this.recent = [];
  }

  updateReading(nowMs, connected, connectionMode, charging, linkActive, batteryPercent, fullSeconds) {
    if (charging === true || connectionMode === 'wired') {
      this.lose();
    } else if (
      batteryPercent !== null &&
      connected &&
      connectionMode === 'wireless' &&
      linkActive !== false
    ) {
      this.sample(nowMs, batteryPercent, fullSeconds);
    } else {
      this.lose();
    }
  }

  retune(nowMs, oldFull, newFull) {
    if (this.end === null) return;
    if (oldFull === 0) {
      this.end = this.percent === null ? null : nowMs + shareMs(newFull, this.percent);
    } else {
      const left = Math.max(0, this.end - nowMs);
      this.end = nowMs + Math.round((left * newFull) / oldFull);
    }
  }

  due(nowMs) {
    if (this.end === null) return null;
    const left = Math.max(0, this.end - nowMs);
    const current = tierForMs(left);
    if (current === null) return null;
    if (this.last !== null && this.last <= current) return null;
    this.last = current;
    return current;
  }
}

function feed(clock, nowMs, percent, fullSeconds, times = 2) {
  for (let i = 0; i < times; i++) {
    clock.sample(nowMs, percent, fullSeconds);
  }
}

const activeMode = hasAnchoredRechargeTier ? 'patched' : 'legacy';

test('Counterexample 1: stepwise small recharge (5 -> 8 -> 11 -> 14 -> 17 and 5 -> 10 -> 15 -> 25) must NOT fire false alerts while rising, and must re-arm lower tiers', () => {
  const t = 1_000_000;
  for (const path of [[10, 15, 25], [8, 11, 14, 17]]) {
    const c = new ClockFixture(activeMode);
    feed(c, t, 5, 10800, 2);
    assert.equal(c.due(t), 10);

    for (const p of path) {
      feed(c, t, p, 10800, 2);
      assert.equal(
        c.due(t),
        null,
        `Stepwise recharge to ${p}% in path [${path}] must NOT speak a false low-battery alert while charging upward`,
      );
    }

    // After recharging above 10-min tier, draining back to 5% must re-arm and speak 10-min once.
    feed(c, t, 5, 10800, 2);
    assert.equal(c.due(t), 10);
    assert.equal(c.due(t), null);
  }
});

test('Counterexample 2: stepwise small recharge on high-drain 1h profile (5 -> 8 -> 11 -> 14 -> 15) must NOT duplicate 10-min alert and must update percent/end on +1% crossing', () => {
  const t = 1_000_000;
  const full = 3600; // 1h full (1% = 36s; 5% = 3m, 15% = 9m)
  const c = new ClockFixture(activeMode);
  feed(c, t, 5, full, 2);
  assert.equal(c.due(t), 10);

  for (const p of [8, 11, 14, 15]) {
    feed(c, t, p, full, 2);
    assert.equal(
      c.due(t),
      null,
      `High-drain stepwise recharge to ${p}% must NOT duplicate the 10-min alert while rising`,
    );
  }

  // On the +1% crossing step (14% -> 15%), percent and end must advance to 15% (540s), not stay stale at 14% (504s).
  assert.equal(c.low, 15);
  assert.equal(c.percent, 15, 'Crossing RECHARGE via +1% (14 -> 15) must not leave clock.percent stale at 14');
  assert.equal(c.end - t, shareMs(full, 15), 'Crossing RECHARGE via +1% (14 -> 15) must update clock.end to 15%');

  // Lower tier (1 min) remains armed and fires once when draining to 1%.
  feed(c, t, 1, full, 2);
  assert.equal(c.due(t), 1);
  assert.equal(c.due(t), null);
});

test('Regression: median outlier rejection, retune scaling, and disconnect/reconnect with brief plug-unplug stay intact', () => {
  const t = 1_000_000;
  const c = new ClockFixture(activeMode);

  // Median drops single outlier
  feed(c, t, 60, 36000, 3);
  c.sample(t, 1, 36000);
  assert.equal(c.due(t), null);
  assert.equal(c.end - t, 21600_000);

  // Disconnect & reconnect at low battery, brief plug-in (+9% only) does not re-arm; +10% re-arms cleanly without speaking upward
  const c2 = new ClockFixture(activeMode);
  for (let i = 0; i < 2; i++) c2.updateReading(t, true, 'wireless', false, true, 5, 36000);
  assert.equal(c2.due(t), 30);

  c2.updateReading(t, true, 'wired', true, true, 14, 36000);
  assert.equal(c2.end, null);
  for (let i = 0; i < 2; i++) c2.updateReading(t, true, 'wireless', false, true, 14, 36000);
  assert.equal(c2.due(t), null);
  for (let i = 0; i < 2; i++) c2.updateReading(t, true, 'wireless', false, true, 5, 36000);
  assert.equal(c2.due(t), null);

  // Real >=10% recharge (5 -> 15%, 90 min) must not speak 120-min alert upward, and must re-arm 30-min tier
  c2.updateReading(t, true, 'wired', true, true, 15, 36000);
  for (let i = 0; i < 2; i++) c2.updateReading(t, true, 'wireless', false, true, 15, 36000);
  assert.equal(c2.due(t), null);
  for (let i = 0; i < 2; i++) c2.updateReading(t, true, 'wireless', false, true, 5, 36000);
  assert.equal(c2.due(t), 30);
  assert.equal(c2.due(t), null);

  // Retune scales remaining time without repeating already-spoken tier
  const c3 = new ClockFixture(activeMode);
  feed(c3, t, 10, 36000, 2);
  assert.equal(c3.due(t), 60);
  const later = t + 600_000;
  c3.retune(later, 36000, 14400);
  assert.equal(c3.end - later, 1200_000);
  assert.equal(c3.due(later), 30);
  c3.retune(later, 14400, 36000);
  assert.equal(c3.due(later), null);
  c3.retune(later, 36000, 14400);
  assert.equal(c3.due(later), null);
});
