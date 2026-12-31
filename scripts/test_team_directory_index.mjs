import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const require = createRequire(path.join(repoRoot, 'package.json'));
const { createServer } = require('vite');

let viteServer;
let BUILTIN_PLAYER_PRESETS;
let LIQUIPEDIA_DB;
let teamMod;
let txMod;
let hadWindow = false;
let hadLocalStorage = false;

function naiveNormKey(s) {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^()]*\)/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function naiveGetOfficialTeamActivity(teamKeys, dataset) {
  const keys = new Set();
  for (const k of teamKeys) {
    const n = naiveNormKey(k);
    if (n) keys.add(n);
  }
  if (keys.size === 0) return { renames: [], moves: [] };
  return {
    renames: dataset.teamNameChanges.filter(
      (r) => keys.has(naiveNormKey(r.oldName)) || keys.has(naiveNormKey(r.newName)),
    ),
    moves: dataset.rosterMoves.filter((m) => keys.has(naiveNormKey(m.teamName))),
  };
}

function naiveGetOfficialPlayerMoveOnTeam(aliases, allowedTeamKeys, resolveTeamKey, dataset) {
  const playerKeys = new Set();
  for (const a of aliases) {
    const n = naiveNormKey(a);
    if (n.length >= 2) playerKeys.add(n);
  }
  if (playerKeys.size === 0 || allowedTeamKeys.size === 0) return {};
  let latestOnTeam;
  let latestOverall;
  let latestOverallAdd;
  const stamp = (m) => m.resolvedAt || m.date || '';
  for (const m of dataset.rosterMoves) {
    if (!playerKeys.has(naiveNormKey(m.playerName))) continue;
    const ms = stamp(m);
    if (!latestOverall || ms > stamp(latestOverall)) latestOverall = m;
    if (m.action === 'add' && (!latestOverallAdd || ms > stamp(latestOverallAdd))) {
      latestOverallAdd = m;
    }
    const tk = resolveTeamKey(m.teamName);
    if (tk && allowedTeamKeys.has(tk)) {
      if (!latestOnTeam || ms > stamp(latestOnTeam)) latestOnTeam = m;
    }
  }
  return { latestOnTeam, latestOverall, latestOverallAdd };
}

before(async () => {
  hadWindow = typeof globalThis.window !== 'undefined';
  hadLocalStorage = typeof globalThis.localStorage !== 'undefined';
  if (!hadWindow) {
    const memStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
    globalThis.window = { localStorage: memStorage };
  }
  if (!hadLocalStorage) {
    globalThis.localStorage = globalThis.window.localStorage;
  }

  viteServer = await createServer({
    root: repoRoot,
    logLevel: 'error',
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });

  ({ BUILTIN_PLAYER_PRESETS } = await viteServer.ssrLoadModule('/src/data/playerPresets.ts'));
  ({ LIQUIPEDIA_DB } = await viteServer.ssrLoadModule('/src/data/liquipediaPlayers.ts'));
  teamMod = await viteServer.ssrLoadModule('/src/data/teamHistoryData.ts');
  txMod = await viteServer.ssrLoadModule('/src/data/algsTransactions.ts');
});

after(async () => {
  if (viteServer) {
    await viteServer.close();
  }
  if (!hadLocalStorage) delete globalThis.localStorage;
  if (!hadWindow) delete globalThis.window;
});

test('indexed ALGS transaction lookups match naive linear oracle across all real teams and members', () => {
  const teams = teamMod.buildTeamDirectory(BUILTIN_PLAYER_PRESETS, LIQUIPEDIA_DB.players);
  const tx = txMod.getAlgsTransactions();
  assert.ok(teams.length > 0, 'expected non-empty bundled team directory');

  let checkedPlayers = 0;
  for (const t of teams) {
    const archive = teamMod.TEAM_ARCHIVE_PROFILES[t.key];
    const teamKeys = [t.displayName, t.key, ...(archive?.lineageKeys ?? []), ...t.aliases];

    const indexedActivity = txMod.getOfficialTeamActivity(teamKeys, tx);
    const linearActivity = naiveGetOfficialTeamActivity(teamKeys, tx);
    assert.deepEqual(indexedActivity, linearActivity, `getOfficialTeamActivity mismatch for ${t.key}`);

    const indexedHasRename = txMod.hasOfficialTeamRename(teamKeys, tx);
    assert.equal(indexedHasRename, linearActivity.renames.length > 0, `hasOfficialTeamRename mismatch for ${t.key}`);

    const expectedHasRenames = Boolean((archive?.renames && archive.renames.length > 1) || linearActivity.renames.length > 0);
    assert.equal(t.hasRenames, expectedHasRenames, `team.hasRenames mismatch for ${t.key}`);

    const allowedKeys = new Set([t.key, ...(archive?.lineageKeys ?? [])]);
    const resolveKey = (name) => teamMod.resolveScopedTeamKey(name);

    for (const member of [...t.activeMembers, ...t.formerMembers.slice(0, 2)]) {
      const pk = teamMod.canonicalPlayerKey(member);
      const aliases = [pk, member, ...member.split(/[·|/]/g)];
      const indexedMove = txMod.getOfficialPlayerMoveOnTeam(aliases, allowedKeys, resolveKey, tx);
      const linearMove = naiveGetOfficialPlayerMoveOnTeam(aliases, allowedKeys, resolveKey, tx);
      assert.deepEqual(indexedMove, linearMove, `getOfficialPlayerMoveOnTeam mismatch for ${t.key}/${member}`);
      checkedPlayers += 1;
    }

    // Active members remaining after reconciliation must not be dropped/transferred away under linear oracle
    for (const activeName of t.activeMembers) {
      const pk = teamMod.canonicalPlayerKey(activeName);
      const aliases = [pk, activeName, ...activeName.split(/[·|/]/g)];
      const status = naiveGetOfficialPlayerMoveOnTeam(aliases, allowedKeys, resolveKey, tx);
      const onTeamStamp = status.latestOnTeam?.resolvedAt || status.latestOnTeam?.date || '';
      const addStamp = status.latestOverallAdd?.resolvedAt || status.latestOverallAdd?.date || '';
      assert.notEqual(status.latestOnTeam?.action, 'drop', `${t.key}/${activeName} was officially dropped`);
      if (status.latestOverallAdd && !allowedKeys.has(resolveKey(status.latestOverallAdd.teamName)) && onTeamStamp) {
        assert.ok(addStamp <= onTeamStamp, `${t.key}/${activeName} was officially added elsewhere after on-team move`);
      }
    }
  }
  assert.ok(checkedPlayers >= teams.length, 'expected substantial player move coverage across real dataset');
});

test('same-timestamp tie-breaking and multi-alias activity order remain stable vs linear scan', () => {
  const baseTx = txMod.getAlgsTransactions();
  const resolveKey = (name) => teamMod.resolveScopedTeamKey(name);

  // 1. Equal non-empty timestamps across distinct aliases: earlier rosterMoves index must win regardless of alias order
  const tieDataset = {
    ...baseTx,
    fetchedAt: '2026-12-30T00:00:00Z',
    teamNameChanges: [
      {
        id: 7001,
        season: 'Y5',
        region: 'APAC-S',
        oldName: 'AlphaTag',
        newName: 'BetaTag',
        date: '2026-04-01',
        resolvedAt: '2026-04-01T10:00:00Z',
      },
      {
        id: 7002,
        season: 'Y5',
        region: 'APAC-S',
        oldName: 'BetaTag',
        newName: 'GammaTag',
        date: '2026-05-01',
        resolvedAt: '2026-05-01T10:00:00Z',
      },
      {
        id: 7003,
        season: 'Y5',
        region: 'APAC-S',
        oldName: 'AlphaTag',
        newName: 'DeltaTag',
        date: '2026-06-01',
        resolvedAt: '2026-06-01T10:00:00Z',
      },
    ],
    rosterMoves: [
      {
        id: 9001,
        season: 'Y5',
        region: 'APAC-S',
        eventName: 'Split 1',
        teamName: 'VK Gaming',
        action: 'add',
        role: 'player',
        playerName: 'TieAliasA',
        date: '2026-05-01',
        resolvedAt: '2026-05-01T12:00:00Z',
      },
      {
        id: 9002,
        season: 'Y5',
        region: 'APAC-S',
        eventName: 'Split 1',
        teamName: 'VK Gaming',
        action: 'drop',
        role: 'player',
        playerName: 'TieAliasB',
        date: '2026-05-01',
        resolvedAt: '2026-05-01T12:00:00Z',
      },
      {
        id: 9003,
        season: 'Y5',
        region: 'NA',
        eventName: 'Split 1',
        teamName: 'AlphaTag',
        action: 'add',
        role: 'player',
        playerName: 'EmptyStampA',
        date: '',
        resolvedAt: '',
      },
      {
        id: 9004,
        season: 'Y5',
        region: 'NA',
        eventName: 'Split 1',
        teamName: 'BetaTag',
        action: 'drop',
        role: 'player',
        playerName: 'EmptyStampB',
        date: '',
        resolvedAt: '',
      },
    ],
  };

  for (const aliases of [
    ['TieAliasB', 'TieAliasA'],
    ['TieAliasA', 'TieAliasB'],
  ]) {
    const indexed = txMod.getOfficialPlayerMoveOnTeam(aliases, new Set(['vkgaming']), resolveKey, tieDataset);
    const linear = naiveGetOfficialPlayerMoveOnTeam(aliases, new Set(['vkgaming']), resolveKey, tieDataset);
    assert.deepEqual(indexed, linear);
    assert.equal(indexed.latestOnTeam?.id, 9001);
    assert.equal(indexed.latestOverall?.id, 9001);
    assert.equal(indexed.latestOverallAdd?.id, 9001);
  }

  // 2. Empty-stamp tie-breaking across distinct aliases
  const emptyIndexed = txMod.getOfficialPlayerMoveOnTeam(
    ['EmptyStampB', 'EmptyStampA'],
    new Set(['alphatag', 'betatag']),
    resolveKey,
    tieDataset,
  );
  const emptyLinear = naiveGetOfficialPlayerMoveOnTeam(
    ['EmptyStampB', 'EmptyStampA'],
    new Set(['alphatag', 'betatag']),
    resolveKey,
    tieDataset,
  );
  assert.deepEqual(emptyIndexed, emptyLinear);
  assert.equal(emptyIndexed.latestOnTeam?.id, 9003);

  // 3. Multi-alias activity deduplication and original dataset ordering
  const multiActivity = txMod.getOfficialTeamActivity(['GammaTag', 'BetaTag', 'AlphaTag'], tieDataset);
  const multiLinear = naiveGetOfficialTeamActivity(['GammaTag', 'BetaTag', 'AlphaTag'], tieDataset);
  assert.deepEqual(multiActivity, multiLinear);
  assert.deepEqual(
    multiActivity.renames.map((r) => r.id),
    [7001, 7002, 7003],
  );
  assert.deepEqual(
    multiActivity.moves.map((m) => m.id),
    [9003, 9004],
  );
});

test('real bundled data preserves key archive invariants without hardcoding total team count', () => {
  const teams = teamMod.buildTeamDirectory(BUILTIN_PLAYER_PRESETS, LIQUIPEDIA_DB.players);
  const profileKeys = Object.keys(teamMod.TEAM_ARCHIVE_PROFILES);
  assert.ok(teams.length >= profileKeys.length, 'directory must include at least all curated archive profiles');

  const seenKeys = new Set();
  for (let i = 0; i < teams.length; i += 1) {
    const t = teams[i];
    assert.ok(t.key && t.displayName, `team at ${i} must have key and displayName`);
    assert.ok(!seenKeys.has(t.key), `duplicate team key: ${t.key}`);
    seenKeys.add(t.key);

    assert.equal(
      t.totalMembers,
      t.activeMembers.length + t.staffMembers.length + t.formerMembers.length,
      `totalMembers sum mismatch for ${t.key}`,
    );
    assert.ok(t.totalMembers > 0 || t.isChampion, `non-champion empty team should be filtered: ${t.key}`);

    // Disjoint member buckets by canonical player key
    const activeSet = new Set(t.activeMembers.map((m) => teamMod.canonicalPlayerKey(m)));
    const staffSet = new Set(t.staffMembers.map((m) => teamMod.canonicalPlayerKey(m)));
    for (const m of t.staffMembers) {
      assert.ok(!activeSet.has(teamMod.canonicalPlayerKey(m)), `staff overlaps active in ${t.key}: ${m}`);
    }
    for (const m of t.formerMembers) {
      const pk = teamMod.canonicalPlayerKey(m);
      assert.ok(!activeSet.has(pk) && !staffSet.has(pk), `former overlaps active/staff in ${t.key}: ${m}`);
    }

    // Active years ascending
    for (let y = 1; y < t.activeYears.length; y += 1) {
      assert.ok(t.activeYears[y - 1] < t.activeYears[y], `activeYears not strictly ascending in ${t.key}`);
    }
    if (t.firstYear !== undefined && t.latestYear !== undefined) {
      assert.ok(t.firstYear <= t.latestYear, `firstYear > latestYear in ${t.key}`);
    }

    // Global sort invariant
    if (i > 0) {
      const prev = teams[i - 1];
      const cmp =
        Number(t.isChampion) - Number(prev.isChampion) ||
        t.timelineCount - prev.timelineCount ||
        t.totalMembers - prev.totalMembers ||
        prev.displayName.localeCompare(t.displayName);
      assert.ok(cmp <= 0, `sort order violated between ${prev.key} and ${t.key}`);
    }
  }

  // Key curated archive separation & attributes
  const byKey = new Map(teams.map((t) => [t.key, t]));
  for (const key of ['vkgaming', 'mdywhite', 'dreamfire', 'edwardgaming', 'wolvesesports', 'tsm', 'teamfalcons', 'alliance']) {
    assert.ok(byKey.has(key), `expected key archive team: ${key}`);
  }
  assert.equal(byKey.get('vkgaming').isChampion, true);
  assert.equal(byKey.get('mdywhite').isChampion, false);
  assert.equal(byKey.get('mdywhite').hasRenames, true);
  assert.equal(byKey.get('dreamfire').hasRenames, true);
  assert.equal(byKey.get('edwardgaming').hasRenames, true);
  assert.equal(byKey.get('wolvesesports').hasRenames, true);
  assert.equal(byKey.get('tsm').isChampion, true);
  assert.equal(byKey.get('teamfalcons').isChampion, true);
  assert.equal(byKey.get('alliance').isChampion, true);

  // Scoped timelines for key archives remain valid
  for (const teamName of ['DreamFire', 'VK Gaming']) {
    const timeline = teamMod.buildTeamTimeline(teamName, BUILTIN_PLAYER_PRESETS, LIQUIPEDIA_DB.players);
    assert.ok(timeline.rows.length > 0, `${teamName} timeline must have rows`);
    for (let i = 1; i < timeline.rows.length; i += 1) {
      assert.ok(timeline.rows[i - 1].firstStartMs <= timeline.rows[i].firstStartMs);
    }
  }
});

test('array add, delete, and replace invalidate caches and never return stale results', () => {
  const baselineTeams = teamMod.buildTeamDirectory(BUILTIN_PLAYER_PRESETS, LIQUIPEDIA_DB.players);
  const baseCount = baselineTeams.length;

  // 1. curatedPlayers: add -> in-place replace -> delete
  const customCurated = [
    ...BUILTIN_PLAYER_PRESETS,
    {
      ...BUILTIN_PLAYER_PRESETS[0],
      id: 'reg_test_curated_player',
      name: 'RegTestCuratedPlayer',
      region: 'APAC-S',
      verifiedDate: '2026-12-29',
      bio: {
        team: 'RegCuratedAlpha',
        status: 'active',
        teamHistory: [{ team: 'RegCuratedAlpha', period: '2025-01 – Present' }],
      },
    },
  ];
  const afterCuratedAdd = teamMod.buildTeamDirectory(customCurated, LIQUIPEDIA_DB.players);
  assert.equal(afterCuratedAdd.length, baseCount + 1);
  const addedTeam = afterCuratedAdd.find((t) => t.key === 'regcuratedalpha');
  assert.ok(addedTeam && addedTeam.activeMembers.includes('RegTestCuratedPlayer') && addedTeam.timelineCount === 1);

  customCurated[customCurated.length - 1] = {
    ...customCurated[customCurated.length - 1],
    bio: {
      team: 'RegCuratedBeta',
      status: 'active',
      teamHistory: [{ team: 'RegCuratedBeta', period: '2025-01 – Present' }],
    },
  };
  const afterCuratedReplace = teamMod.buildTeamDirectory(customCurated, LIQUIPEDIA_DB.players);
  assert.equal(afterCuratedReplace.find((t) => t.key === 'regcuratedalpha'), undefined);
  assert.ok(afterCuratedReplace.find((t) => t.key === 'regcuratedbeta')?.activeMembers.includes('RegTestCuratedPlayer'));

  customCurated.pop();
  const afterCuratedDelete = teamMod.buildTeamDirectory(customCurated, LIQUIPEDIA_DB.players);
  assert.equal(afterCuratedDelete.length, baseCount);
  assert.equal(afterCuratedDelete.find((t) => t.key === 'regcuratedbeta'), undefined);

  // 2. wikiPlayers: add -> in-place replace (former toggle) -> delete
  const customWiki = LIQUIPEDIA_DB.players.slice();
  customWiki.push({
    ...LIQUIPEDIA_DB.players[0],
    id: 'reg_test_wiki_player',
    name: 'RegTestWikiPlayer',
    wikiTitle: 'RegTestWikiPlayer',
    team: 'RegWikiSquad',
    region: 'NA',
    former: false,
    lastUpdated: '2026-12-30',
  });
  const afterWikiAdd = teamMod.buildTeamDirectory(BUILTIN_PLAYER_PRESETS, customWiki);
  assert.ok(afterWikiAdd.find((t) => t.key === 'regwikisquad')?.activeMembers.includes('RegTestWikiPlayer'));

  customWiki[customWiki.length - 1] = { ...customWiki[customWiki.length - 1], former: true };
  const afterWikiReplace = teamMod.buildTeamDirectory(BUILTIN_PLAYER_PRESETS, customWiki);
  const wikiTeam = afterWikiReplace.find((t) => t.key === 'regwikisquad');
  assert.ok(wikiTeam && wikiTeam.activeMembers.length === 0 && wikiTeam.formerMembers.includes('RegTestWikiPlayer'));

  customWiki.pop();
  const afterWikiDelete = teamMod.buildTeamDirectory(BUILTIN_PLAYER_PRESETS, customWiki);
  assert.equal(afterWikiDelete.find((t) => t.key === 'regwikisquad'), undefined);

  // 3. AlgsTransactionsDataset: push -> pop -> array replace (same length) -> rosterMoves push/splice -> fetchedAt change
  const baseTx = txMod.getAlgsTransactions();
  const mutableTx = {
    ...baseTx,
    teamNameChanges: baseTx.teamNameChanges.slice(),
    rosterMoves: baseTx.rosterMoves.slice(),
  };
  assert.equal(txMod.hasOfficialTeamRename(['RegRenameNewOrg'], mutableTx), false);

  mutableTx.teamNameChanges.push({
    id: 999101,
    season: 'Y5',
    region: 'NA',
    oldName: 'RegRenameOldOrg',
    newName: 'RegRenameNewOrg',
    date: '2026-12-30',
    resolvedAt: '2026-12-30T01:00:00Z',
  });
  assert.equal(txMod.hasOfficialTeamRename(['RegRenameNewOrg'], mutableTx), true);
  assert.equal(txMod.getOfficialTeamActivity(['RegRenameNewOrg'], mutableTx).renames.length, 1);

  // Replace entire array with same length
  mutableTx.teamNameChanges = [
    ...mutableTx.teamNameChanges.slice(0, -1),
    {
      id: 999102,
      season: 'Y5',
      region: 'NA',
      oldName: 'RegRenameOldOrg',
      newName: 'RegRenameReplacedOrg',
      date: '2026-12-30',
      resolvedAt: '2026-12-30T01:30:00Z',
    },
  ];
  assert.equal(txMod.hasOfficialTeamRename(['RegRenameNewOrg'], mutableTx), false);
  assert.equal(txMod.hasOfficialTeamRename(['RegRenameReplacedOrg'], mutableTx), true);

  // Delete via pop
  mutableTx.teamNameChanges.pop();
  assert.equal(txMod.hasOfficialTeamRename(['RegRenameReplacedOrg'], mutableTx), false);

  // rosterMoves push & splice delete
  const resolveKey = (name) => teamMod.resolveScopedTeamKey(name);
  mutableTx.rosterMoves.push({
    id: 999103,
    season: 'Y5',
    region: 'NA',
    eventName: 'Split 2',
    teamName: 'RegWikiSquad',
    action: 'drop',
    role: 'player',
    playerName: 'RegTestWikiPlayer',
    date: '2026-12-30',
    resolvedAt: '2026-12-30T02:00:00Z',
  });
  assert.equal(
    txMod.getOfficialPlayerMoveOnTeam(['RegTestWikiPlayer'], new Set(['regwikisquad']), resolveKey, mutableTx).latestOnTeam?.action,
    'drop',
  );
  mutableTx.rosterMoves.splice(mutableTx.rosterMoves.length - 1, 1);
  assert.equal(
    txMod.getOfficialPlayerMoveOnTeam(['RegTestWikiPlayer'], new Set(['regwikisquad']), resolveKey, mutableTx).latestOnTeam,
    undefined,
  );
});

test('refreshAlgsTransactionsWithMeta updates cachedDataset and buildTeamDirectory immediately via local mock', async () => {
  const beforeTeams = teamMod.buildTeamDirectory(BUILTIN_PLAYER_PRESETS, LIQUIPEDIA_DB.players);
  const sampleTeam = beforeTeams.find((t) => !t.hasRenames && t.activeMembers.length > 0);
  assert.ok(sampleTeam, 'expected at least one team with active members and hasRenames=false');
  const samplePlayer = sampleTeam.activeMembers[0];

  const baseTx = txMod.getAlgsTransactions();
  const refreshedDataset = {
    ...baseTx,
    fetchedAt: '2099-01-01T00:00:00Z',
    teamNameChanges: [
      ...baseTx.teamNameChanges,
      {
        id: 888801,
        season: 'Y6',
        region: sampleTeam.region || 'NA',
        oldName: sampleTeam.displayName,
        newName: `${sampleTeam.displayName} Prime`,
        date: '2099-01-01',
        resolvedAt: '2099-01-01T00:00:00Z',
      },
    ],
    rosterMoves: [
      ...baseTx.rosterMoves,
      {
        id: 888802,
        season: 'Y6',
        region: sampleTeam.region || 'NA',
        eventName: 'Split 1',
        teamName: sampleTeam.displayName,
        action: 'drop',
        role: 'player',
        playerName: samplePlayer,
        date: '2099-01-01',
        resolvedAt: '2099-01-01T00:00:00Z',
      },
    ],
  };

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => refreshedDataset,
  });
  try {
    const res = await txMod.refreshAlgsTransactionsWithMeta();
    assert.equal(res.updated, true);

    const afterTeams = teamMod.buildTeamDirectory(BUILTIN_PLAYER_PRESETS, LIQUIPEDIA_DB.players);
    const updatedTeam = afterTeams.find((t) => t.key === sampleTeam.key);
    assert.ok(updatedTeam, 'expected updated team to remain in directory');
    assert.equal(updatedTeam.hasRenames, true, 'refreshed rename must immediately flip hasRenames');
    assert.ok(!updatedTeam.activeMembers.includes(samplePlayer), 'dropped player must leave activeMembers');
    assert.ok(updatedTeam.formerMembers.includes(samplePlayer), 'dropped player must move to formerMembers');
  } finally {
    globalThis.fetch = origFetch;
  }
});
