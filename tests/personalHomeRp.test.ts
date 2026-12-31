import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildHomeAccountOptions,
  computePersonal24hSummary,
  computePersonalCutoffDelta,
  computePersonalRecentSummary,
  evaluateCutoffFreshness,
  formatShortUpdatedAt,
  parseStrictTimestampMs,
  pickDefaultAccountKey,
  resolveAccountCurrentRp,
  type PredatorCutoffInfo,
} from '../src/lib/personalHomeRp.ts';
import type { MatchRecord, SavedPlayer, TrackerStatus } from '../src/lib/tauriBridge.ts';

const NOW_MS = Date.parse('2026-12-31T11:16:49+08:00');

const BUNDLED_CUTOFF: PredatorCutoffInfo = {
  platform: 'PC',
  season: 'S31',
  split: 'Split 2',
  cutoffRp: 17985,
  updatedAt: '2026-12-28 18:39:12 +08:00',
  isBundledSnapshot: true,
};

const ACCOUNT_A: SavedPlayer = { uid: '100001', name: 'AlphaMain', platform: 'PC', label: '主号' };
const ACCOUNT_B: SavedPlayer = { uid: '200002', name: 'BetaSmurf', platform: 'PC', label: '小号' };
const ACCOUNT_PS4: SavedPlayer = { uid: '300003', name: 'ConsoleAcc', platform: 'PS4', label: '主机' };

test('Account options, default selection, and strict per-account RP isolation across 2+ accounts', () => {
  const trackerOnB: TrackerStatus = {
    active: true,
    uid: '200002',
    platform: 'PC',
    lastRp: 18500,
    lastPoll: '11:15:00',
    gameRunning: true,
  };

  const options = buildHomeAccountOptions([ACCOUNT_A, ACCOUNT_B, ACCOUNT_PS4], trackerOnB);
  assert.equal(options.length, 3);
  assert.equal(pickDefaultAccountKey(options, trackerOnB), 'PC:200002');
  assert.equal(pickDefaultAccountKey(options, trackerOnB, 'PC:100001'), 'PC:100001');

  const historyA: MatchRecord[] = [
    { id: 1, timestamp: '2026-12-31 10:00', mapName: '世界尽头', legend: '艾什', rpBefore: 15000, rpAfter: 15210, rpDelta: 210 },
  ];
  const historyB: MatchRecord[] = [];

  // Account A must NOT receive Account B's active tracker RP (18500)
  const rpA = resolveAccountCurrentRp(options[0], historyA, trackerOnB);
  assert.equal(rpA.rp, 15210);
  assert.equal(rpA.source, 'history');

  // Account B receives its own matching active tracker RP (18500)
  const rpB = resolveAccountCurrentRp(options[1], historyB, trackerOnB);
  assert.equal(rpB.rp, 18500);
  assert.equal(rpB.source, 'tracker');

  // Switching to Account A with empty history returns null (no leakage from Account B)
  const rpAEmpty = resolveAccountCurrentRp(options[0], [], trackerOnB);
  assert.equal(rpAEmpty.rp, null);
  assert.equal(rpAEmpty.source, 'none');
});

test('Cutoff delta covers below, equal, and above states with real values', () => {
  const [optA] = buildHomeAccountOptions([ACCOUNT_A], null);

  const below = computePersonalCutoffDelta({
    account: optA,
    currentRp: 16000,
    cutoff: BUNDLED_CUTOFF,
    nowMs: NOW_MS,
  });
  assert.equal(below.status, 'below');
  assert.equal(below.delta, -1985);
  assert.equal(below.absDelta, 1985);
  assert.equal(below.headline, '差 1,985 RP');
  assert.match(below.subline, /16,000/);
  assert.match(below.subline, /17,985/);

  const equal = computePersonalCutoffDelta({
    account: optA,
    currentRp: 17985,
    cutoff: BUNDLED_CUTOFF,
    nowMs: NOW_MS,
  });
  assert.equal(equal.status, 'equal');
  assert.equal(equal.delta, 0);
  assert.equal(equal.headline, '持平 0 RP');

  const above = computePersonalCutoffDelta({
    account: optA,
    currentRp: 19250,
    cutoff: BUNDLED_CUTOFF,
    nowMs: NOW_MS,
  });
  assert.equal(above.status, 'above');
  assert.equal(above.delta, 1265);
  assert.equal(above.headline, '高出 1,265 RP');
});

test('Cutoff delta rejects cross-platform, cross-season/split, unbound, missing RP, and unavailable cutoff', () => {
  const [optA, optPs4] = buildHomeAccountOptions([ACCOUNT_A, ACCOUNT_PS4], null);

  const crossPlatform = computePersonalCutoffDelta({
    account: optPs4,
    currentRp: 19000,
    cutoff: BUNDLED_CUTOFF,
    nowMs: NOW_MS,
  });
  assert.equal(crossPlatform.status, 'platform-mismatch');
  assert.equal(crossPlatform.delta, null);
  assert.equal(crossPlatform.headline, '跨平台不计算');

  const crossSeason = computePersonalCutoffDelta({
    account: optA,
    currentRp: 19000,
    accountSeasonTag: 'S30 Split 2',
    cutoff: BUNDLED_CUTOFF,
    nowMs: NOW_MS,
  });
  assert.equal(crossSeason.status, 'season-mismatch');
  assert.equal(crossSeason.delta, null);

  const noAccount = computePersonalCutoffDelta({
    account: null,
    currentRp: null,
    cutoff: BUNDLED_CUTOFF,
    nowMs: NOW_MS,
  });
  assert.equal(noAccount.status, 'no-account');
  assert.equal(noAccount.delta, null);

  const noRp = computePersonalCutoffDelta({
    account: optA,
    currentRp: null,
    cutoff: BUNDLED_CUTOFF,
    nowMs: NOW_MS,
  });
  assert.equal(noRp.status, 'no-rp');
  assert.equal(noRp.delta, null);

  const noCutoff = computePersonalCutoffDelta({
    account: optA,
    currentRp: 15000,
    cutoff: { ...BUNDLED_CUTOFF, cutoffRp: null },
    nowMs: NOW_MS,
  });
  assert.equal(noCutoff.status, 'cutoff-unavailable');
  assert.equal(noCutoff.delta, null);
});

test('Cutoff freshness explicitly flags stale, bundled static snapshots, and unknown timestamps', () => {
  // 2026-12-28 18:39:12 +08:00 vs 2026-12-31 11:16:49 +08:00 (~64.6h old)
  const staleBundled = evaluateCutoffFreshness(BUNDLED_CUTOFF.updatedAt, NOW_MS, {
    isBundledSnapshot: true,
  });
  assert.equal(staleBundled.status, 'stale');
  assert.equal(staleBundled.isStale, true);
  assert.equal(staleBundled.badge, '静态快照·已过期');

  // Even a recent bundled snapshot must NOT pretend to be live
  const freshBundled = evaluateCutoffFreshness('2026-12-31 10:00:00 +08:00', NOW_MS, {
    isBundledSnapshot: true,
  });
  assert.equal(freshBundled.isStale, true);
  assert.equal(freshBundled.badge, '静态快照');

  // Live within 24h when not bundled
  const live = evaluateCutoffFreshness('2026-12-31 10:00:00 +08:00', NOW_MS, {
    isBundledSnapshot: false,
  });
  assert.equal(live.status, 'live');
  assert.equal(live.isStale, false);

  // Missing / invalid timestamp
  const unknown = evaluateCutoffFreshness('', NOW_MS);
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.isStale, true);

  assert.equal(formatShortUpdatedAt(BUNDLED_CUTOFF.updatedAt), '12-28 18:39');
});

test('Recent summary filters out non-match markers, caps at 24, and distinguishes pos/neg/zero/empty/unavailable', () => {
  const mixedHistory: MatchRecord[] = [
    { id: 1, timestamp: '2026-12-30 18:00', mapName: '初始基准点', legend: '艾什', rpBefore: 14000, rpAfter: 14000, rpDelta: 0 },
    { id: 2, timestamp: '2026-12-30 18:30', mapName: '世界尽头', legend: '艾什', rpBefore: 14000, rpAfter: 14120, rpDelta: 120 },
    { id: 3, timestamp: '2026-12-30 19:00', mapName: '段位基线同步', legend: '艾什', rpBefore: 14120, rpAfter: 14500, rpDelta: 380 },
    { id: 4, timestamp: '2026-12-30 19:30', mapName: '风暴点', legend: '探路者', rpBefore: 14500, rpAfter: 14460, rpDelta: -40 },
    { id: 5, timestamp: '2026-12-30 20:00', mapName: '赛季重置', legend: '探路者', rpBefore: 14460, rpAfter: 10000, rpDelta: -4460 },
    { id: 6, timestamp: '2026-12-31 09:00', mapName: '电流区', legend: '罗芭', rpBefore: 10000, rpAfter: 10000, rpDelta: 0 },
    { id: 7, timestamp: '2026-12-31 10:00', mapName: '实时快照', legend: '艾什', rpBefore: 10000, rpAfter: 10085, rpDelta: 85 },
  ];

  const recent = computePersonalRecentSummary(mixedHistory, 24);
  assert.equal(recent.status, 'ready');
  assert.equal(recent.count, 4); // markers 1, 3, 5 excluded
  assert.equal(recent.positive, 2);
  assert.equal(recent.negative, 1);
  assert.equal(recent.even, 1);
  assert.equal(recent.rate, 50);
  assert.equal(recent.totalDelta, 165); // 120 - 40 + 0 + 85
  assert.equal(recent.hasSnapshotRows, true);
  assert.deepEqual(recent.items.map((i) => i.state), ['pos', 'neg', 'even', 'pos']);

  // Marker-only history is treated as empty
  const markerOnly = computePersonalRecentSummary([mixedHistory[0]], 24);
  assert.equal(markerOnly.status, 'empty');
  assert.equal(markerOnly.rate, null);

  // Null history (service/storage error) is treated as unavailable
  const unavailable = computePersonalRecentSummary(null, 24);
  assert.equal(unavailable.status, 'unavailable');
});

test('24h summary enforces strict 24h window and refuses to guess year-less timestamps', () => {
  assert.equal(parseStrictTimestampMs('12-21 19:15'), null);
  assert.ok(parseStrictTimestampMs('2026-12-31 10:30') != null);

  const history: MatchRecord[] = [
    // Outside 24h (> 24h before 2026-12-31 11:16:49)
    { id: 1, timestamp: '2026-12-30 10:00 +08:00', mapName: '世界尽头', legend: '艾什', rpBefore: 15000, rpAfter: 15200, rpDelta: 200 },
    // Marker inside 24h (must be excluded)
    { id: 2, timestamp: '2026-12-31 08:00 +08:00', mapName: '段位基线同步', legend: '艾什', rpBefore: 15200, rpAfter: 16000, rpDelta: 800 },
    // Inside 24h
    { id: 3, timestamp: '2026-12-30 22:00 +08:00', mapName: '风暴点', legend: '艾什', rpBefore: 16000, rpAfter: 16150, rpDelta: 150 },
    { id: 4, timestamp: '2026-12-31 09:45 +08:00', mapName: '电流区', legend: '探路者', rpBefore: 16150, rpAfter: 16095, rpDelta: -55 },
  ];

  const sum24 = computePersonal24hSummary(history, NOW_MS, 12);
  assert.equal(sum24.status, 'ready');
  assert.equal(sum24.matchCount24h, 2);
  assert.equal(sum24.delta24h, 95); // 150 - 55
  assert.equal(sum24.bars.length, 2);
  assert.equal(sum24.maxAbsDelta, 150);

  // Ambiguous year-less timestamps only -> status 'unknown' (not fabricated 24h sum)
  const ambiguousOnly: MatchRecord[] = [
    { id: 10, timestamp: '12-31 10:00', mapName: '电流区', legend: '艾什', rpBefore: 10000, rpAfter: 10100, rpDelta: 100 },
  ];
  const unknown24 = computePersonal24hSummary(ambiguousOnly, NOW_MS, 12);
  assert.equal(unknown24.status, 'unknown');
  assert.equal(unknown24.delta24h, null);
  assert.equal(unknown24.unparseableCount, 1);

  // Valid timestamps but all older than 24h -> status 'empty'
  const oldOnly = computePersonal24hSummary([history[0]], NOW_MS, 12);
  assert.equal(oldOnly.status, 'empty');
  assert.equal(oldOnly.delta24h, null);
});

test('legacy local timestamps remain relative to local zone', () => {
 const now = new Date(2026,11,31,11,16,49).getTime();
 const row: MatchRecord = { id:101,timestamp:'2026-12-31 09:45',mapName:'电流区',legend:'探路者',rpBefore:200,rpAfter:145,rpDelta:-55 };
 assert.equal(computePersonal24hSummary([row],now).delta24h,-55);
});
