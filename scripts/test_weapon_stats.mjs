import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeWeaponMetrics, isValidWeaponTtk } from '../src/lib/weaponStats.ts';

const raw = JSON.parse(fs.readFileSync(new URL('../presets/weapon_ttk.json', import.meta.url), 'utf8'));

test('weapon_ttk.json matches schema and keeps DPS/shots/TTK consistent with base damage & RPM', () => {
  assert.equal(isValidWeaponTtk(raw), true);
  const hp = raw.healthBaseline;
  for (const w of raw.weapons) {
    if (typeof w.rpm !== 'number' || w.rpm <= 0) continue;
    const calc = computeWeaponMetrics(w, hp);
    assert.equal(calc.shots, w.shots, `${w.name}: shots mismatch (expected ${calc.shots}, got ${w.shots})`);
    assert.ok(
      Math.abs((calc.dps ?? 0) - (w.dps ?? 0)) <= 0.11,
      `${w.name}: dps mismatch (expected ${calc.dps}, got ${w.dps})`,
    );
    assert.ok(
      Math.abs((calc.ttk ?? 0) - (w.ttk ?? 0)) <= 0.011,
      `${w.name}: ttk mismatch (expected ${calc.ttk}, got ${w.ttk})`,
    );
  }
});

test('hotfix damage change immediately updates calculated DPS/shots/TTK across armor tiers', () => {
  const car = raw.weapons.find((w) => w.name.includes('C.A.R.'));
  assert.ok(car);
  assert.equal(car.body, 13);
  const purple = computeWeaponMetrics(car, 200);
  const red = computeWeaponMetrics(car, 225);
  assert.equal(purple.dps, 201.5);
  assert.equal(purple.shots, 16);
  assert.equal(purple.ttk, 0.97);
  assert.equal(red.shots, 18);
  assert.ok((red.ttk ?? 0) > (purple.ttk ?? 0));
});
