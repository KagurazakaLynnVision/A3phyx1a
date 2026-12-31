import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeTeammateStats,
  deduplicateSummaryRecords,
  estimateMatchRpFromOcr,
  extractSelfUidFromAccountKey,
  inferRankedTierFromRp,
} from '../src/lib/teammateStats.ts';

const UID_A1 = '100000000000001';
const UID_A2 = '100000000000002'; // alt UID merged into A1
const UID_B = '200000000000001';
const UID_C = '300000000000001';

// Only a recognised self slot can establish the other players. Never
// infer the missing column of a partial result from the order of its cards.
function trio(mate, second = '', stats = []) {
  return {
    slot: 1,
    cards: [{ col: 0, name: mate, combat: stats[0] }, { col: 1, name: 'Me', combat: stats[1] }, { col: 2, name: second }],
  };
}

test('auto-matches OCR screenshot UIDs to MatchRecord RP deltas within 20 min and computes gain/loss/net per season & all', () => {
  const t1 = Date.parse('2026-11-10T20:00:00Z');
  const t2 = Date.parse('2026-11-15T20:00:00Z');
  const t3 = Date.parse('2026-12-20T20:00:00Z');

  const history = [
    { id: 1, timestamp: '2026-11-10T20:00:00Z', mapName: 'Broken Moon', legend: 'Wraith', rpBefore: 12000, rpAfter: 12180, rpDelta: 180 },
    { id: 2, timestamp: '2026-11-15T20:00:00Z', mapName: 'World Edge', legend: 'Wraith', rpBefore: 12180, rpAfter: 12120, rpDelta: -60 },
    { id: 3, timestamp: '2026-12-20T20:00:00Z', mapName: 'Storm Point', legend: 'Ash', rpBefore: 12500, rpAfter: 12650, rpDelta: 150 },
    // Too far from any screenshot -> should NOT match
    { id: 4, timestamp: '2026-12-21T20:00:00Z', mapName: 'Storm Point', legend: 'Ash', rpBefore: 12650, rpAfter: 12590, rpDelta: -60 },
    // Baseline marker -> ignored
    { id: 5, timestamp: '2026-12-22T20:00:00Z', mapName: '初始基准点', legend: 'Ash', rpBefore: 12590, rpAfter: 12590, rpDelta: 0 },
  ];

  const summaryRecords = [
    { ...trio('老王', '阿强'), path: 's1.jpg', time: t1 - 5 * 60_000, ids: [UID_A1, UID_B], matchCode: '', rank: '2', stats: [], confirmed: true, manual: false },
    { ...trio('老王'), path: 's2.jpg', time: t2 - 3 * 60_000, ids: [UID_A2], matchCode: '', rank: '12', stats: [], confirmed: false, manual: false },
    { ...trio('老王'), path: 's3.jpg', time: t3 + 2 * 60_000, ids: [UID_A1], matchCode: '', rank: '1', stats: [], confirmed: true, manual: false },
    // Stale screenshot (>20m from match 4, no RP/kills confirmation) -> ignored
    { ...trio('阿强'), path: 's4.jpg', time: Date.parse('2026-12-21T21:00:00Z'), ids: [UID_B], matchCode: '', rank: '18', stats: [], confirmed: true, manual: false },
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

  const unknownSelf = summaryRecords.map(({ cards, slot, ...raw }) => raw);
  assert.equal(computeTeammateStats({
    history, summaryRecords: unknownSelf, directory, friends: [], matchTags: {}, manualEntries: [], seasonMap,
  }).ocrLinkedCount, 0);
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
      { ...trio('无关队友'), path: 'shots/closer.jpg', time: base + 1000, ids: [UID_B], matchCode: '', rank: '10', stats: [], confirmed: true, manual: false },
      { ...trio('精确队友'), path: 'shots/exact.jpg', time: base + 18 * 60_000, ids: [UID_A1], matchCode: '', rank: '15', stats: [], confirmed: true, manual: false },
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

test('estimates S31 Ranked RP including Challenger (-30%), Normal, Goliath (+50%) and tier floor clamp', () => {
  assert.equal(inferRankedTierFromRp(12500), 'Diamond');
  assert.equal(inferRankedTierFromRp(9000), 'Platinum');
  assert.equal(inferRankedTierFromRp(16500), 'Master');

  // Diamond (-65 normal, -46 challenger, -98 goliath), #3 (+75), 4 kills + 2 assists (6 KP * 18 = +108) -> expected +118 RP
  const est = estimateMatchRpFromOcr(
    {
      path: 'd3.jpg',
      time: Date.now(),
      ids: [UID_A1],
      matchCode: '',
      rank: '3',
      stats: ['1/1/1', '4/2/5', '1/0/1'],
      cards: [
        { combat: '1/1/1', damage: '600', survival: '15:00', name: 'Teammate1' },
        { combat: '4/2/5', damage: '1850', survival: '15:00', name: 'Me' },
        { combat: '1/0/1', damage: '420', survival: '15:00', name: 'Teammate2' },
      ],
      slot: 1,
      confirmed: true,
      manual: false,
    },
    12500,
    'season_31_split_1',
  );
  assert.ok(est);
  assert.equal(est.expectedRp, 118);
  assert.ok(est.candidates.includes(118)); // Normal (-65)
  assert.ok(est.candidates.includes(85));  // Goliath (-98)
  assert.ok(est.candidates.includes(137)); // Challenger (-46)
});

test('regression 1: consecutive identical -65 losses preserve monotonic chronological order without crossing', () => {
  const t1 = Date.parse('2026-12-26T20:00:00Z');
  const t2 = Date.parse('2026-12-26T20:06:00Z');

  const res = computeTeammateStats({
    history: [
      { id: 101, timestamp: '2026-12-26T20:00:00Z', mapName: 'Broken Moon', legend: 'Ash', rpBefore: 12500, rpAfter: 12435, rpDelta: -65 },
      { id: 102, timestamp: '2026-12-26T20:06:00Z', mapName: 'Broken Moon', legend: 'Ash', rpBefore: 12435, rpAfter: 12370, rpDelta: -65 },
    ],
    summaryRecords: [
      {
        path: 'loss1.jpg',
        time: t1 + 60_000,
        ids: [UID_A1],
        matchCode: '',
        rank: '18',
        mode: '排位赛',
        cards: [
          { col: 0, combat: '0/0/0', damage: '50', survival: '01:00', name: 'FirstMate' },
          { col: 1, combat: '0/0/0', damage: '120', survival: '01:05', name: 'Me' },
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0'],
        confirmed: true,
        manual: false,
      },
      {
        path: 'loss2.jpg',
        time: t2 + 60_000,
        ids: [UID_B],
        matchCode: '',
        rank: '19',
        mode: '排位赛',
        cards: [
          { col: 0, combat: '0/0/0', damage: '40', survival: '00:55', name: 'SecondMate' },
          { col: 1, combat: '0/0/0', damage: '90', survival: '01:00', name: 'Me' },
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0'],
        confirmed: true,
        manual: false,
      },
    ],
    directory: {},
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: { '101': 'season_31_split_1', '102': 'season_31_split_1' },
  });

  assert.equal(res.matchedGames.length, 2);
  assert.equal(res.matchedGames[0].matchId, 101);
  assert.equal(res.matchedGames[0].participants[0].name, 'FirstMate');
  assert.equal(res.matchedGames[1].matchId, 102);
  assert.equal(res.matchedGames[1].participants[0].name, 'SecondMate');
});

test('regression 2: detects 2 consecutive games merged into 1 ALS RP update (+118 and -65 => +53) without falsely splitting RP', () => {
  const t1 = Date.parse('2026-12-26T21:00:00Z');
  const t2 = Date.parse('2026-12-26T21:14:00Z');

  const res = computeTeammateStats({
    history: [
      // Single ALS poll after two games: +118 and -65 combined into +53 RP
      { id: 301, timestamp: '2026-12-26T21:16:00Z', mapName: 'Storm Point', legend: 'Ash', rpBefore: 12500, rpAfter: 12553, rpDelta: 53 },
    ],
    summaryRecords: [
      {
        path: 'g1.jpg',
        time: t1,
        ids: [UID_A1],
        matchCode: '',
        rank: '3',
        mode: '排位赛',
        cards: [
          { col: 0, combat: '1/1/1', damage: '650', survival: '15:00', name: 'Alice' },
          { col: 1, combat: '4/2/5', damage: '1850', survival: '15:00', name: 'Me' },
        ],
        slot: 1,
        stats: ['1/1/1', '4/2/5'],
        confirmed: true,
        manual: false,
      },
      {
        path: 'g2.jpg',
        time: t2,
        ids: [UID_B],
        matchCode: '',
        rank: '18',
        mode: '排位赛',
        cards: [
          { col: 0, combat: '0/0/0', damage: '50', survival: '01:00', name: 'Bob' },
          { col: 1, combat: '0/0/0', damage: '90', survival: '01:00', name: 'Me' },
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0'],
        confirmed: true,
        manual: false,
      },
    ],
    directory: {},
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: { '301': 'season_31_split_1' },
  });

  assert.equal(res.mergedTwoGameUpdates, 1);
  assert.equal(res.matchedGames[0].matchConfidence, 'merged');
  assert.equal(res.matchedGames[0].mergedSummaries, true);
  // Must NOT falsely credit +53 RP to Bob or Alice!
  assert.equal(res.stats.length, 0);
});

test('regression 3: Goliath lobby (+50% entry cost, -98 RP in Diamond) matches with high confidence and no false rejection', () => {
  const t1 = Date.parse('2026-12-26T22:00:00Z');
  const res = computeTeammateStats({
    history: [
      // Diamond Goliath match: entry cost 65 * 1.5 = 98, #19 + 0 kills = -98 RP
      { id: 401, timestamp: '2026-12-26T22:00:00Z', mapName: 'Broken Moon', legend: 'Bang', rpBefore: 12500, rpAfter: 12402, rpDelta: -98 },
    ],
    summaryRecords: [
      {
        path: 'goliath.jpg',
        time: t1 + 60_000,
        ids: [UID_B],
        matchCode: '',
        rank: '19',
        mode: '排位赛',
        cards: [
          { col: 0, combat: '0/0/0', damage: '40', survival: '00:50', name: 'GoliathMate' },
          { col: 1, combat: '0/0/0', damage: '100', survival: '00:55', name: 'Me' },
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0'],
        confirmed: true,
        manual: false,
      },
    ],
    directory: {},
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: { '401': 'season_31_split_1' },
  });

  assert.equal(res.ocrLinkedCount, 1);
  assert.equal(res.matchedGames[0].matchConfidence, 'high');
  assert.equal(res.stats[0].name, 'GoliathMate');
  assert.equal(res.stats[0].totalRp, -98);
});

test('regression 4: 1 UID + 2 teammate card names NEVER misbinds the UID and keeps strictly 1 card = 1 person', () => {
  const t1 = Date.parse('2026-12-27T12:00:00Z');
  const res = computeTeammateStats({
    history: [
      { id: 501, timestamp: '2026-12-27T12:00:00Z', mapName: 'Storm Point', legend: 'Bang', rpBefore: 9000, rpAfter: 8952, rpDelta: -48 },
    ],
    summaryRecords: [
      {
        path: 'one_uid_two_names.jpg',
        time: t1 + 60_000,
        ids: [UID_B], // Only 1 UID captured, unknown which of Alice/Bob it belongs to!
        matchCode: '',
        rank: '17',
        mode: '排位赛',
        cards: [
          { combat: '0/0/0', damage: '50', survival: '01:10', name: 'Alice' },
          { combat: '0/0/0', damage: '120', survival: '01:15', name: 'Me' },
          { combat: '0/0/0', damage: '40', survival: '01:05', name: 'Bob' },
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0', '0/0/0'],
        confirmed: true,
        manual: false,
      },
    ],
    directory: {},
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: { '501': 'season_31_split_1' },
  });

  // Strictly 1 card = 1 person: ONLY Alice and Bob (2 people, NOT 3!), and UID_B stays unbound in summaryUids
  assert.equal(res.stats.length, 2);
  assert.deepEqual(res.matchedGames[0].summaryUids, [UID_B]);
  const alice = res.stats.find((s) => s.name === 'Alice');
  const bob = res.stats.find((s) => s.name === 'Bob');
  assert.ok(alice && bob);
  assert.equal(alice.uids.length, 0);
  assert.equal(alice.isTentativeIdentity, true);
  assert.equal(bob.uids.length, 0);
  assert.equal(bob.isTentativeIdentity, true);
});

test('Claude sandbox counterexample 1: 2 teammate names + 2 UIDs (unaliased) produces 2 people, NOT 4', () => {
  const t1 = Date.parse('2026-12-27T12:30:00Z');
  const res = computeTeammateStats({
    history: [
      { id: 601, timestamp: '2026-12-27T12:30:00Z', mapName: 'Broken Moon', legend: 'Ash', rpBefore: 12500, rpAfter: 12435, rpDelta: -65 },
    ],
    summaryRecords: [
      {
        path: 'two_names_two_uids.jpg',
        time: t1 + 30_000,
        ids: [UID_A1, UID_B, UID_C], // UID_C is selfUid -> filtered out
        matchCode: '',
        rank: '18',
        mode: '排位赛',
        cards: [
          { combat: '0/0/0', damage: '60', survival: '01:00', name: 'Alice' },
          { combat: '0/0/0', damage: '110', survival: '01:05', name: 'Me' },
          { combat: '0/0/0', damage: '30', survival: '00:55', name: 'Bob' },
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0', '0/0/0'],
        confirmed: true,
        manual: false,
      },
    ],
    directory: {},
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: { '601': 'season_31_split_1' },
    selfUid: UID_C,
  });

  assert.equal(res.stats.length, 2);
  assert.deepEqual(res.matchedGames[0].summaryUids, [UID_A1, UID_B]);
});

test('Claude sandbox counterexample 2: 1 readable name + 1 unreadable name (2 teammate cards) + 1 UID does NOT misbind UID', () => {
  const t1 = Date.parse('2026-12-27T13:00:00Z');
  const res = computeTeammateStats({
    history: [
      { id: 602, timestamp: '2026-12-27T13:00:00Z', mapName: 'Broken Moon', legend: 'Ash', rpBefore: 12500, rpAfter: 12435, rpDelta: -65 },
    ],
    summaryRecords: [
      {
        path: 'one_readable_two_slots.jpg',
        time: t1 + 30_000,
        ids: [UID_B],
        matchCode: '',
        rank: '18',
        mode: '排位赛',
        cards: [
          { combat: '0/0/0', damage: '60', survival: '01:00', name: 'Alice' },
          { combat: '0/0/0', damage: '110', survival: '01:05', name: 'Me' },
          { combat: '0/0/0', damage: '30', survival: '00:55', name: '' }, // unreadable 2nd teammate card
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0', '0/0/0'],
        confirmed: true,
        manual: false,
      },
    ],
    directory: {},
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: { '602': 'season_31_split_1' },
  });

  assert.equal(res.stats.length, 1);
  assert.equal(res.stats[0].name, 'Alice');
  assert.equal(res.stats[0].uids.length, 0); // soloPair is false because there are 2 teammate cards!
});

test('Claude sandbox counterexample 3: #1 with 4 kills vs actual -65 RP is REJECTED by MIN_PAIR_SCORE', () => {
  const t1 = Date.parse('2026-12-27T13:30:00Z');
  const res = computeTeammateStats({
    history: [
      { id: 603, timestamp: '2026-12-27T13:30:00Z', mapName: 'Broken Moon', legend: 'Ash', rpBefore: 12500, rpAfter: 12435, rpDelta: -65 },
    ],
    summaryRecords: [
      {
        path: 'win_vs_loss.jpg',
        time: t1 + 30_000,
        ids: [UID_A1],
        matchCode: '',
        rank: '1',
        mode: '排位赛',
        cards: [
          { col: 0, combat: '2/1/2', damage: '1200', survival: '18:00', name: 'InnocentMate' },
          { col: 1, combat: '4/2/4', damage: '2100', survival: '18:00', name: 'Me' },
        ],
        slot: 1,
        stats: ['2/1/2', '4/2/4'],
        confirmed: true,
        manual: false,
      },
    ],
    directory: {},
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: { '603': 'season_31_split_1' },
  });

  assert.equal(res.ocrLinkedCount, 0);
  assert.equal(res.stats.length, 0);
});

test('Claude sandbox counterexample 4: RP update 15 min BEFORE screenshot (lag = -15m) is REJECTED by causality', () => {
  const mt = Date.parse('2026-12-27T14:00:00Z');
  const res = computeTeammateStats({
    history: [
      { id: 604, timestamp: '2026-12-27T14:00:00Z', mapName: 'Broken Moon', legend: 'Ash', rpBefore: 12500, rpAfter: 12435, rpDelta: -65 },
    ],
    summaryRecords: [
      {
        path: 'future_shot.jpg',
        time: mt + 15 * 60_000, // screenshot taken 15m AFTER ALS poll -> lag = -15m (impossible)
        ids: [UID_A1],
        matchCode: '',
        rank: '18',
        mode: '排位赛',
        cards: [
          { col: 0, combat: '0/0/0', damage: '50', survival: '01:00', name: 'LateShotMate' },
          { col: 1, combat: '0/0/0', damage: '100', survival: '01:00', name: 'Me' },
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0'],
        confirmed: true,
        manual: false,
      },
    ],
    directory: {},
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: { '604': 'season_31_split_1' },
  });

  assert.equal(res.ocrLinkedCount, 0);
  assert.equal(res.stats.length, 0);
});

test('Claude sandbox counterexample 5: untracked legend with killsDelta=0, myKills=0, pred -26 vs +120 at 30m is REJECTED', () => {
  const t1 = Date.parse('2026-12-27T15:00:00Z');
  const res = computeTeammateStats({
    history: [
      // Wraith has kills tracker equipped (killsDelta: 3), but Crypto does NOT (killsDelta: 0)
      { id: 605, timestamp: '2026-12-27T14:00:00Z', mapName: 'Storm Point', legend: 'Wraith', rpBefore: 5500, rpAfter: 5620, rpDelta: 120, killsDelta: 3 },
      { id: 606, timestamp: '2026-12-27T15:30:00Z', mapName: 'Storm Point', legend: 'Crypto', rpBefore: 5620, rpAfter: 5740, rpDelta: 120, killsDelta: 0 },
    ],
    summaryRecords: [
      {
        path: 'crypto_zero.jpg',
        time: t1, // 30m before match 606
        ids: [UID_A1],
        matchCode: '',
        rank: '10',
        mode: '排位赛',
        cards: [
          { col: 0, combat: '0/0/0', damage: '100', survival: '05:00', name: 'WrongMate' },
          { col: 1, combat: '0/0/0', damage: '120', survival: '05:00', name: 'Me' },
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0'],
        confirmed: true,
        manual: false,
      },
    ],
    directory: {},
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: { '605': 'season_31_split_1', '606': 'season_31_split_1' },
  });

  assert.equal(res.ocrLinkedCount, 0);
  assert.equal(res.stats.length, 0);
});

test('Claude sandbox counterexample 6: dedup preserves aliasPaths so exact screenshotPath anchor still binds', () => {
  const t1 = Date.parse('2026-12-27T16:00:00Z');
  const res = computeTeammateStats({
    history: [
      {
        id: 607,
        timestamp: '2026-12-27T16:00:00Z',
        mapName: 'E-District',
        legend: 'Horizon',
        rpBefore: 12500,
        rpAfter: 12435,
        rpDelta: -65,
        screenshotPath: 'shots/early_unconfirmed.jpg',
      },
    ],
    summaryRecords: [
      // Earlier unconfirmed capture referenced by match.screenshotPath, superseded in dedup by later confirmed capture
      {
        path: 'shots/early_unconfirmed.jpg',
        time: t1 + 10_000,
        ids: [],
        matchCode: 'M607',
        rank: '18',
        mode: '排位赛',
        cards: [
          { col: 0, combat: '0/0/0', damage: '50', survival: '01:00', name: 'AnchorMate' },
          { col: 1, combat: '0/0/0', damage: '100', survival: '01:00', name: 'Me' },
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0'],
        confirmed: false,
        manual: false,
      },
      {
        path: 'shots/later_confirmed.jpg',
        time: t1 + 25_000,
        ids: [UID_A1],
        matchCode: 'M607',
        rank: '18',
        mode: '排位赛',
        cards: [
          { col: 0, combat: '0/0/0', damage: '50', survival: '01:00', name: 'AnchorMate' },
          { col: 1, combat: '0/0/0', damage: '100', survival: '01:00', name: 'Me' },
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0'],
        confirmed: true,
        manual: false,
      },
    ],
    directory: { [UID_A1]: { label: 'AnchorMate' } },
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: { '607': 'season_31_split_1' },
  });

  assert.equal(res.matchedGames.length, 1);
  assert.equal(res.matchedGames[0].matchConfidence, 'exact');
  assert.equal(res.stats[0].name, 'AnchorMate');
  assert.deepEqual(res.stats[0].uids, [UID_A1]);
});

test('Claude P0 #2 & P1 #8: missing slot never turns self into teammate; teammate at -5 vs -30 baseline is NOT a griefer', () => {
  const base = Date.parse('2026-12-27T17:00:00Z');
  const history = [];
  const summaryRecords = [];

  // 10 games with HelpfulMate averaging -5 RP (Gold: -38 + #10 (+10) + 2*12 (+24) = -4)
  for (let i = 0; i < 10; i++) {
    const t = base + i * 25 * 60_000;
    history.push({
      id: 700 + i,
      timestamp: new Date(t).toISOString(),
      mapName: 'Broken Moon',
      legend: 'Ash',
      rpBefore: 6000,
      rpAfter: 5995,
      rpDelta: -5,
    });
    summaryRecords.push({
      path: `help_${i}.jpg`,
      time: t - 30_000,
      ids: [UID_A1],
      matchCode: '',
      rank: '10',
      mode: '排位赛',
      cards: [
        { col: 0, combat: '2/1/2', damage: '700', survival: '08:00', name: 'HelpfulMate' },
        { col: 1, combat: '2/0/2', damage: '600', survival: '08:00', name: 'Me' },
      ],
      slot: 1,
      stats: ['2/1/2', '2/0/2'],
      confirmed: true,
      manual: false,
    });
  }

  // 10 solo games without HelpfulMate averaging -38 RP
  for (let i = 0; i < 10; i++) {
    const t = base + (10 + i) * 25 * 60_000;
    history.push({
      id: 720 + i,
      timestamp: new Date(t).toISOString(),
      mapName: 'Broken Moon',
      legend: 'Ash',
      rpBefore: 6000,
      rpAfter: 5962,
      rpDelta: -38,
    });
  }

  // 1 game with missing `slot` (undefined) -> must NOT fabricate self as teammate!
  const missingSlotTime = base + 25 * 25 * 60_000;
  history.push({
    id: 799,
    timestamp: new Date(missingSlotTime).toISOString(),
    mapName: 'Broken Moon',
    legend: 'Ash',
    rpBefore: 6000,
    rpAfter: 5962,
    rpDelta: -38,
  });
  summaryRecords.push({
    path: 'missing_slot.jpg',
    time: missingSlotTime - 30_000,
    ids: [],
    matchCode: '',
    rank: '18',
    mode: '排位赛',
    cards: [
      { combat: '0/0/0', damage: '50', survival: '01:00', name: 'MyOwnName' },
      { combat: '0/0/0', damage: '60', survival: '01:00', name: 'RandomA' },
    ],
    // slot intentionally omitted!
    stats: ['0/0/0', '0/0/0'],
    confirmed: true,
    manual: false,
  });

  const res = computeTeammateStats({
    history,
    summaryRecords,
    directory: { [UID_A1]: { label: 'HelpfulMate' } },
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: {},
  });

  // Missing slot record produced zero teammates
  assert.equal(res.stats.find((s) => s.name === 'MyOwnName'), undefined);

  // HelpfulMate (-5 avg vs -38 baseline) has positive shrunkEffectRp -> NOT a griefer!
  const helpful = res.stats.find((s) => s.name === 'HelpfulMate');
  assert.ok(helpful);
  assert.equal(helpful.games, 10);
  assert.equal(helpful.totalRp, -50);
  assert.ok(helpful.shrunkEffectRp > 0);
  assert.equal(helpful.isAutoGriefer, false);
  assert.equal(helpful.rankableGriefer, false);
  assert.equal(res.autoGriefers.length, 0);
});

test('requires three verified games for classification and deduplicates double-captured screenshots', () => {
  const base = Date.parse('2026-12-27T10:00:00Z');
  const history = [
    { id: 1, timestamp: new Date(base).toISOString(), mapName: 'M', legend: 'Ash', rpBefore: 12500, rpAfter: 12460, rpDelta: -40 },
    { id: 2, timestamp: new Date(base + 30 * 60_000).toISOString(), mapName: 'M', legend: 'Ash', rpBefore: 12460, rpAfter: 12420, rpDelta: -40 },
    { id: 3, timestamp: new Date(base + 60 * 60_000).toISOString(), mapName: 'M', legend: 'Ash', rpBefore: 12420, rpAfter: 12380, rpDelta: -40 },
    { id: 4, timestamp: new Date(base + 90 * 60_000).toISOString(), mapName: 'M', legend: 'Ash', rpBefore: 12380, rpAfter: 12340, rpDelta: -40 },
    { id: 5, timestamp: new Date(base + 120 * 60_000).toISOString(), mapName: 'M', legend: 'Ash', rpBefore: 12340, rpAfter: 12275, rpDelta: -65 },
    // Baseline solo games so player's overall baseline isn't skewed to -65
    { id: 6, timestamp: new Date(base + 180 * 60_000).toISOString(), mapName: 'M', legend: 'Ash', rpBefore: 12275, rpAfter: 12285, rpDelta: 10 },
    { id: 7, timestamp: new Date(base + 210 * 60_000).toISOString(), mapName: 'M', legend: 'Ash', rpBefore: 12285, rpAfter: 12295, rpDelta: 10 },
    { id: 8, timestamp: new Date(base + 240 * 60_000).toISOString(), mapName: 'M', legend: 'Ash', rpBefore: 12295, rpAfter: 12305, rpDelta: 10 },
  ];

  const summaryRecords = [
    // Duplicate capture of game 1 (15s apart, same rank & stats) -> deduplicated!
    { path: 'g1_a.jpg', time: base + 10_000, ids: [UID_A1], matchCode: '', rank: '14', mode: '排位赛', stats: ['0/0/0', '1/0/1'], slot: 1, confirmed: false, manual: false },
    { path: 'g1_b.jpg', time: base + 25_000, ids: [UID_A1], matchCode: '', rank: '14', mode: '排位赛', stats: ['0/0/0', '1/0/1'], slot: 1, confirmed: true, manual: false },
    { path: 'g2.jpg', time: base + 30 * 60_000 + 20_000, ids: [UID_A1], matchCode: '', rank: '14', mode: '排位赛', stats: ['0/0/0', '1/0/1'], slot: 1, confirmed: true, manual: false },
    { path: 'g3.jpg', time: base + 60 * 60_000 + 20_000, ids: [UID_A1], matchCode: '', rank: '14', mode: '排位赛', stats: ['0/0/0', '1/0/1'], slot: 1, confirmed: true, manual: false },
    { path: 'g4.jpg', time: base + 90 * 60_000 + 20_000, ids: [UID_A1], matchCode: '', rank: '14', mode: '排位赛', stats: ['0/0/0', '1/0/1'], slot: 1, confirmed: true, manual: false },
    { path: 'g5.jpg', time: base + 120 * 60_000 + 20_000, ids: [UID_B], matchCode: '', rank: '18', mode: '排位赛', stats: ['0/0/0', '0/0/0'], slot: 1, confirmed: true, manual: false },
  ].map((rec) => ({ ...rec, ...trio(rec.ids[0] === UID_B ? '路人一局' : '惯犯老王', '', rec.stats) }));

  assert.equal(deduplicateSummaryRecords(summaryRecords).length, 5);

  const res = computeTeammateStats({
    history,
    summaryRecords,
    directory: { [UID_A1]: { label: '惯犯老王' }, [UID_B]: { label: '路人一局' } },
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: {},
  });

  assert.equal(res.autoGriefers.length, 1);
  assert.equal(res.autoGriefers[0].name, '惯犯老王');
  assert.equal(res.autoGriefers[0].rankableGriefer, true);
  assert.equal(res.autoGriefers[0].verifiedGames, 4);
  const single = res.stats.find((row) => row.name === '路人一局');
  assert.ok(single);
  assert.equal(single.isAutoGriefer, false);
  assert.equal(single.rankableGriefer, false);
  assert.equal(single.verifiedGames, 1);
});

test('cross-match UID overlap alone must not bind a player, even when the third teammate changes', () => {
  const base = Date.parse('2026-12-28T10:00:00Z');
  const res = computeTeammateStats({
    history: [
      { id: 801, timestamp: new Date(base).toISOString(), mapName: 'Broken Moon', legend: 'Ash', rpBefore: 12500, rpAfter: 12435, rpDelta: -65 },
      { id: 802, timestamp: new Date(base + 30 * 60_000).toISOString(), mapName: 'Broken Moon', legend: 'Ash', rpBefore: 12435, rpAfter: 12370, rpDelta: -65 },
    ],
    summaryRecords: [
      {
        path: 'trio1.jpg',
        time: base - 20_000,
        ids: [UID_A1, UID_B],
        matchCode: '',
        rank: '18',
        mode: '排位赛',
        cards: [
          { combat: '0/0/0', damage: '50', survival: '01:00', name: 'Alice' },
          { combat: '0/0/0', damage: '100', survival: '01:00', name: 'Me' },
          { combat: '0/0/0', damage: '40', survival: '01:00', name: 'Bob' },
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0', '0/0/0'],
        confirmed: true,
        manual: false,
      },
      {
        path: 'trio2.jpg',
        time: base + 30 * 60_000 - 20_000,
        ids: [UID_A1, UID_C],
        matchCode: '',
        rank: '18',
        mode: '排位赛',
        cards: [
          { combat: '0/0/0', damage: '60', survival: '01:00', name: 'Alice' },
          { combat: '0/0/0', damage: '110', survival: '01:00', name: 'Me' },
          { combat: '0/0/0', damage: '30', survival: '01:00', name: 'Charlie' },
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0', '0/0/0'],
        confirmed: true,
        manual: false,
      },
    ],
    directory: {},
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: {},
  });

  const alice = res.stats.find((s) => s.name === 'Alice');
  const bob = res.stats.find((s) => s.name === 'Bob');
  const charlie = res.stats.find((s) => s.name === 'Charlie');
  assert.ok(alice && bob && charlie);
  assert.deepEqual(alice.uids, []);
  assert.equal(alice.isTentativeIdentity, true);
  assert.equal(alice.games, 2);
  assert.equal(bob.uids.length, 0);
  assert.equal(charlie.uids.length, 0);
});

test('Claude Round 3 #2 & #3 & #4: contradicting sparse OCR rejected when real complete OCR is nearby; verifiedGames vs games consistent; extractSelfUidFromAccountKey handles real formats', () => {
  assert.equal(extractSelfUidFromAccountKey('PC:100851234567890'), '100851234567890');
  assert.equal(extractSelfUidFromAccountKey('PS4:200000000000001'), '200000000000001');
  assert.equal(extractSelfUidFromAccountKey('PC:PlayerNickname'), undefined);
  assert.equal(extractSelfUidFromAccountKey(''), undefined);

  const t1 = Date.parse('2026-12-28T11:00:00Z');
  const res = computeTeammateStats({
    history: [
      { id: 901, timestamp: new Date(t1).toISOString(), mapName: 'Storm Point', legend: 'Ash', rpBefore: 12500, rpAfter: 12435, rpDelta: -65 },
    ],
    summaryRecords: [
      {
        path: 'sparse_contradict.jpg',
        time: t1 - 5_000,
        ids: [UID_B],
        matchCode: '',
        rank: '1',
        mode: '排位赛',
        stats: [],
        confirmed: true,
        manual: false,
      },
      {
        path: 'complete_real.jpg',
        time: t1 - 120_000,
        ids: [UID_A1],
        matchCode: '',
        rank: '18',
        mode: '排位赛',
        cards: [
          { col: 0, combat: '0/0/0', damage: '50', survival: '01:00', name: 'RealMate' },
          { col: 1, combat: '0/0/0', damage: '90', survival: '01:00', name: 'Me' },
        ],
        slot: 1,
        stats: ['0/0/0', '0/0/0'],
        confirmed: true,
        manual: false,
      },
    ],
    directory: {},
    friends: [],
    matchTags: {},
    manualEntries: [],
    seasonMap: { '901': 'season_31_split_1' },
  });

  assert.equal(res.matchedGames.length, 1);
  assert.equal(res.matchedGames[0].summaryPath, 'complete_real.jpg');
  assert.equal(res.stats[0].name, 'RealMate');
  assert.equal(res.stats[0].verifiedGames, 1);
});
