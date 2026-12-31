import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getPlayerRoleFlags, getWikiRoleFlags } from '../src/data/algsEligibility.ts';

const read = name => JSON.parse(readFileSync(new URL('../presets/' + name + '.json', import.meta.url)));
const players = read('players');
const roles = read('algs_eligibility');
const role = id => getPlayerRoleFlags(players.find(p => p.id === id));

test('all curated profiles use the same tier for badges, filters and preset metadata', () => {
  assert.deepEqual(new Set(Object.keys(roles.curated)), new Set(players.map(p => p.id)));
  for (const p of players) {
    const flags = getPlayerRoleFlags(p);
    assert.equal(flags.isPro, p.isPro, p.id);
    assert.equal(flags.isCC, p.isCC, p.id);
    assert.ok(!flags.isPro || !(flags.isFormer || flags.isCC));
  }
  for (const [title, id] of Object.entries(roles.wikiProfiles)) {
    const { isCreator, ...preset } = role(id);
    assert.deepEqual(getWikiRoleFlags(title), preset, title);
  }
});

test('EA roster references match player, event, team and season, excluding PLQ and LCQ', () => {
  const { players, events } = read('algs_directory');
  const accounts = new Map(players.filter(p => p[0]).map(p => [p[0], p[4]]));
  for (const row of [...Object.values(roles.curated), ...Object.values(roles.wiki)]) {
    const url = roles.sources[row.source];
    assert.match(url, /^https:\/\/(algs\.ea\.com|liquipedia\.net)\//);
    assert.ok(['pro','inactive','retired','cc','unknown'].includes(row.tier));
    if (!row.id) {
      assert.ok(row.note && url.startsWith('https://liquipedia.net/'));
      continue;
    }
    assert.equal(url, events[row.source].url);
    const entries = accounts.get(row.id);
    assert.ok(entries?.some(([i,,teams]) => i === Number(row.source) && teams.includes(row.team)), row.id);
    if (row.tier === 'pro') assert.match(url, /year-6\/split-2-pro-league-(apac-north|apac-south|americas|emea)$/);
    if (row.tier === 'cc' || row.ccTeam) {
      assert.ok(entries.some(([i,,teams,points]) => events[i].url.includes('season=algs-season-6&event=split-2-challenger-circuit') &&
        teams.includes(row.ccTeam || row.team) && points > 0));
    }
  }
});

test('retirement, roster exits, substitutes, CC history and ambiguous handles', () => {
  for (const id of ['xiaokai', 'ras', 'selly', 'verhulst', 'zuni']) {
    assert.ok(role(id).isFormer && !role(id).isPro && !role(id).isCC, id);
  }
  assert.ok(role('xiaokai').isCreator);
  assert.ok(players.find(p => p.id === 'xiaokai').ccHistory.length);
  assert.ok(role('lily').isCC);
  assert.ok(role('gugu_gusenpai').isPro && role('iitztimmy').isPro);
  assert.ok(role('sacred').isPro && !role('sacred').isCC);
  assert.ok(!role('lizhi').isCC && !role('lizhi').isFormer);
  assert.ok(!getWikiRoleFlags('unverified').isPro);
  const custom = getPlayerRoleFlags({id:'xiaokai', isCustom:true, tag:'职业 ALGS PRO', isPro:true, isCC:true, bio:{team:'VKG', status:'Active'}});
  assert.ok(!custom.isPro && !custom.isCC && !custom.isFormer);
});

test('3Mz is CC and a streamer, outside both PRO filters', () => {
  const flags = role('3mz');
  assert.ok(flags.isCC && flags.isCreator);
  assert.ok(!flags.isPro && !flags.isFormer);
  assert.equal(flags.label, '挑战者巡回赛');
  assert.ok(getWikiRoleFlags('3Mz').isCC);
});
