import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TRAFFIC_CURVE_DATES, TRAFFIC_CURVE_SERIES, TWITCH_CURVES } from '../src/data/streamerTraffic.ts';

test('traffic curves preserve account names and gaps across platforms', () => {
  const all = [...TRAFFIC_CURVE_SERIES, ...TWITCH_CURVES];
  assert.equal(new Set(all.map(s => s.id)).size, all.length);
  assert.equal(TRAFFIC_CURVE_SERIES.find(s => s.id === 'tianshu').name, '甜药Jamren');
  assert.ok(TWITCH_CURVES.length >= 6);
  assert.ok(TWITCH_CURVES.every(s => s.login && s.values.length === TRAFFIC_CURVE_DATES.length));
  assert.ok(all.every(s => s.values.every(v => v === null || (Number.isInteger(v) && v > 0))));
  assert.ok(TWITCH_CURVES.some(s => s.values.includes(null)));
});

test('S29 through S31 split 1 have unique PC leaders and cutoff records', () => {
  const data = JSON.parse(readFileSync(new URL('../presets/predator_leaders.json', import.meta.url)));
  for (const [season, split] of [[29,1],[29,2],[30,1],[30,2],[31,1]]) {
    const match = row => row.season === 'S' + season && row.split === 'Split ' + split;
    const leaders = data.historical.filter(match);
    const cutoffs = data.splitCutoffs.filter(match);
    assert.equal(leaders.length, 1);
    assert.equal(cutoffs.length, 1);
    const [leader] = leaders;
    assert.equal(leader.platform, 'PC');
    assert.ok(leader.player && leader.rp > cutoffs[0].cutoffRp && cutoffs[0].cutoffRp > 0);
    assert.ok(leader.sourceUrl.includes('s' + season + '-split' + split));
  }
});
