import assert from 'node:assert/strict';
import test from 'node:test';
import { computeTeammateStats } from '../src/lib/teammateStats.ts';

const UID_A1 = '100000000000001';
const UID_A2 = '100000000000002'; // alt UID merged into A1
const UID_B = '200000000000001';

test('auto-matches OCR screenshot UIDs to MatchRecord RP deltas within 20 min and computes gain/loss/net per season & all', () => {
  const t1 = Date.parse('2026-11-10T20:00:00Z');
  const t2 = Date.parse('2026-11-15T20:00:00Z');
  const t3 = Date.parse('2026-12-20T20:00:00Z');

  const history = [
    { id: 1, timestamp: '2026-11-10T20:00:00Z', mapName: 'Broken Moon', legend: 'Wraith', rpBefore: 1000, rpAfter: 1180, rpDelta: 180 },
    { id: 2, timestamp: '2026-11-15T20:00:00Z', mapName: 'World Edge', legend: 'Wraith', rpBefore: 1180, rpAfter: 1120, rpDelta: -60 },
    { id: 3, timestamp: '2026-12-20T20:00:00Z', mapName: 'Storm Point', legend: 'Ash', rpBefore: 2000, rpAfter: 2150, rpDelta: 150 },
    // Too far from any screenshot -> should NOT match
    { id: 4, timestamp: '2026-12-21T20:00:00Z', mapName: 'Storm Point', legend: 'Ash', rpBefore: 2150, rpAfter: 2090, rpDelta: -60 },
    // Baseline marker -> ignored
    { id: 5, timestamp: '2026-12-22T20:00:00Z', mapName: '初始基准点', legend: 'Ash', rpBefore: 2090, rpAfter: 2090, rpDelta: 0 },
  ];

  const summaryRecords = [
    { path: 's1.jpg', time: t1 + 5 * 60_000, ids: [UID_A1, UID_B], matchCode: '', rank: '2', stats: [], confirmed: true, manual: false },
    // Uses alt UID A2 that merges into A1
    { path: 's2.jpg', time: t2 - 3 * 60_000, ids: [UID_A2], matchCode: '', rank: '12', stats: [], confirmed: false, manual: false },
    { path: 's3.jpg', time: t3 + 2 * 60_000, ids: [UID_A1], matchCode: '', rank: '1', stats: [], confirmed: true, manual: false },
    // Stale screenshot (>20m from match 4) -> ignored
    { path: 's4.jpg', time: Date.parse('2026-12-21T21:00:00Z'), ids: [UID_B], matchCode: '', rank: '18', stats: [], confirmed: true, manual: false },
  ];

  const directory = {
    [UID_A1]: { label: '老王' },
    [UID_A2]: { label: '老王小号', primaryUid: UID_A1 },
    [UID_B]: { label: '阿强' },
  };

  const seasonMap = { '1': 'season_31_split_1', '2': 'season_31_split_1', '3': 'season_31_split_2' };

  const all = computeTeammateStats({
    history,
    summaryRecords,
    directory,
    friends: ['老王'],
    matchTags: { '1': ['老王'] }, // manual tag for same player MUST NOT double-count with OCR UID_A1!
    manualEntries: [],
    seasonMap,
    selectedSeasonKey: 'all',
  });

  assert.equal(all.ocrLinkedCount, 3);
  assert.equal(all.totalRealMatches, 4);
  assert.equal(all.seasons.length, 2);

  const wang = all.stats.find((s) => s.name === '老王');
  assert.ok(wang);
  assert.equal(wang.games, 3);
  assert.equal(wang.gainRp, 330);
  assert.equal(wang.lossRp, 60);
  assert.equal(wang.totalRp, 270);
  assert.equal(wang.avgRp, 90);
  assert.equal(wang.autoOcrGames, 3);
  assert.equal(wang.manualGames, 0);
  assert.equal(wang.uids.length, 2);
  assert.equal(wang.bySeason.length, 2);

  const s1Only = computeTeammateStats({
    history,
    summaryRecords,
    directory,
    friends: ['老王'],
    matchTags: {},
    manualEntries: [],
    seasonMap,
    selectedSeasonKey: 'season_31_split_1',
  });
  const wangS1 = s1Only.stats.find((s) => s.name === '老王');
  assert.ok(wangS1);
  assert.equal(wangS1.games, 2);
  assert.equal(wangS1.gainRp, 180);
  assert.equal(wangS1.lossRp, 60);
  assert.equal(wangS1.totalRp, 120);
});

test('prefers exact screenshotPath match over closer timestamp', () => {
  const base = Date.parse('2026-12-20T10:00:00Z');
  const res = computeTeammateStats({
    history: [
      { id: 1, timestamp: '2026-12-20T10:00:00Z', mapName: 'E-District', legend: 'Horizon', rpBefore: 500, rpAfter: 440, rpDelta: -60, screenshotPath: 'shots/exact.jpg' },
    ],
    summaryRecords: [
      { path: 'shots/closer.jpg', time: base + 1000, ids: [UID_B], matchCode: '', rank: '10', stats: [], confirmed: true, manual: false },
      { path: 'shots/exact.jpg', time: base + 18 * 60_000, ids: [UID_A1], matchCode: '', rank: '15', stats: [], confirmed: true, manual: false },
    ],
    directory: { [UID_A1]: { label: '精确队友' }, [UID_B]: { label: '无关队友' } },
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: { '1': 'season_31_split_2' },
  });
  assert.equal(res.stats.length, 1);
  assert.equal(res.stats[0].name, '精确队友');
  assert.equal(res.stats[0].lossRp, 60);
});
