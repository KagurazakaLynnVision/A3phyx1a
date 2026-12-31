import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildPeripheralUsageRanking,
  findPeripheralCatalogUsers,
  getPeripheralById,
  matchPeripheralCatalog,
  matchPeripheralCatalogItems,
  peripheralModelLabel,
  resolveEffectivePeripheralUsers,
} from '../src/data/peripheralCatalog.ts';

test('compact gear labels omit notes and keep both model names', () => {
  assert.equal(peripheralModelLabel('Sony INZONE M10S（24.5寸模式 · 具体一代/二代未确认）'), 'Sony INZONE M10S');
  assert.equal(peripheralModelLabel('ZOWIE XL2546K (240Hz TN)'), 'ZOWIE XL2546K');
  assert.equal(peripheralModelLabel('GameSir (8K) / DualSense Edge（原装）'), 'GameSir / DualSense Edge');
  assert.equal(peripheralModelLabel('Wooting 60HE+'), 'Wooting 60HE+');
});

test('gear source snapshots have independent, dated references', () => {
  const players = JSON.parse(readFileSync(new URL('../presets/players.json', import.meta.url)));
  const records = players.flatMap(player => player.history ?? []).filter(row => row.gearDate);
  assert.ok(records.length > 0);
  for (const row of records) {
    assert.match(row.gearDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(row.gearDate <= row.date);
    assert.equal(new URL(row.sourceUrl).protocol, 'https:');
    assert.ok(row.source && row.summary);
  }
});

test('headset usage counts an in-ear-only player and keeps dual-device players unique', () => {
  const players = [
    { id: 'one', peripherals: { earphones: 'Shure SE215' } },
    { id: 'two', peripherals: { headset: 'INZONE H9', earphones: 'CX 300-II' } },
  ];
  const rows = resolveEffectivePeripheralUsers('headset', players, []);
  assert.deepEqual(rows.map(row => row.raw), ['Shure SE215', 'INZONE H9']);
  assert.deepEqual(resolveEffectivePeripheralUsers('mouse', players, []), []);
});

test('second-generation H9 never opens first-generation hardware specifications', () => {
  assert.equal(matchPeripheralCatalog('Sony INZONE H9', 'headset')?.id, 'sony_inzone_h9');
  for (const model of ['H9 II', 'H9 Ⅱ', 'H9 2']) {
    assert.notEqual(matchPeripheralCatalog('Sony INZONE ' + model, 'headset')?.id, 'sony_inzone_h9');
  }
});

test('multi-model mousepads match every listed model without merging distinct AbyssGaming pads', () => {
  assert.deepEqual(
    matchPeripheralCatalogItems('空翎 / 雾雨', 'mousepad').map(item => item.id),
    ['abyssgaming_kongling', 'kirisame_hyori'],
  );
  assert.equal(matchPeripheralCatalog('空翎 / 雾雨', 'mousepad')?.id, 'abyssgaming_kongling');
  assert.deepEqual(
    matchPeripheralCatalogItems('ABYSS-空翎（2026-12-22 直播间贴片确认）', 'mousepad').map(item => item.id),
    ['abyssgaming_kongling'],
  );
  assert.deepEqual(
    matchPeripheralCatalogItems('AbyssGaming 空翎 / 红玉', 'mousepad').map(item => item.id),
    ['abyssgaming_kongling', 'abyssgaming_scarlet'],
  );
  assert.deepEqual(
    matchPeripheralCatalogItems('有翼-Alatus', 'mousepad').map(item => item.id),
    ['abyssgaming_kongling'],
  );
  assert.deepEqual(matchPeripheralCatalogItems('Abyss Gaming 琉璃', 'mousepad'), []);
  assert.deepEqual(
    matchPeripheralCatalogItems('AbyssGaming 紅玉（玻璃墊）', 'mousepad').map(item => item.id),
    ['abyssgaming_scarlet'],
  );
  assert.deepEqual(
    matchPeripheralCatalogItems('Kirisame雾雨', 'mousepad').map(item => item.id),
    ['kirisame_hyori'],
  );
  // Single-model records keep strict single matching.
  assert.deepEqual(
    matchPeripheralCatalogItems('Ducky One 2 Mini', 'keyboard').map(item => item.id),
    ['ducky_one_2_mini'],
  );
  assert.deepEqual(
    matchPeripheralCatalogItems('PSYCHE GEAR FEYR 绯刃 / Artisan Hayate Otsu V2', 'mousepad').map(item => item.id),
    ['artisan_hayate_otsu'],
  );
});

test('kongling reverse lookup and ranking include noname, eastyy, and wenxx without double counting or merging liuli/scarlet', () => {
  const curated = JSON.parse(readFileSync(new URL('../presets/players.json', import.meta.url)));
  const wikiRaw = JSON.parse(readFileSync(new URL('../presets/liquipedia_players.json', import.meta.url)));
  const wiki = Array.isArray(wikiRaw) ? wikiRaw : wikiRaw.players;

  const kongling = getPeripheralById('abyssgaming_kongling');
  const hyori = getPeripheralById('kirisame_hyori');
  const scarlet = getPeripheralById('abyssgaming_scarlet');
  assert.ok(kongling && hyori && scarlet);

  const noname = curated.find(player => player.id === 'noname');
  assert.equal(noname?.peripherals?.mousepad, '空翎 / 雾雨');

  const konglingUsers = findPeripheralCatalogUsers(kongling, curated, wiki);
  assert.deepEqual(
    konglingUsers.curated.map(entry => entry.player.id).sort(),
    ['eastyy_dengyuandong', 'noname', 'wenxx'],
  );
  assert.deepEqual(konglingUsers.wiki, []);
  assert.deepEqual(Array.from(konglingUsers.curatedIds).sort(), ['eastyy_dengyuandong', 'noname', 'wenxx']);
  assert.deepEqual(Array.from(konglingUsers.wikiIds).sort(), ['noname', 'wenxx']);

  // Noname remains listed under Kirisame Hyori (雾雨), while pure Kongling/Scarlet users are not.
  const hyoriUsers = findPeripheralCatalogUsers(hyori, curated, wiki);
  assert.ok(hyoriUsers.curatedIds.has('noname'));
  assert.ok(!hyoriUsers.curatedIds.has('eastyy_dengyuandong'));
  assert.ok(!hyoriUsers.curatedIds.has('wenxx'));

  // Scarlet (红玉) includes WenXx and pure Scarlet users, never Noname (空翎/雾雨) or Eastyy (纯空翎).
  const scarletUsers = findPeripheralCatalogUsers(scarlet, curated, wiki);
  assert.ok(scarletUsers.curatedIds.has('wenxx'));
  assert.ok(scarletUsers.curatedIds.has('ssssshaoooo'));
  assert.ok(!scarletUsers.curatedIds.has('noname'));
  assert.ok(!scarletUsers.curatedIds.has('eastyy_dengyuandong'));

  // Ranking counts match detail modal counts with unique totalPlayers and no double-counting.
  const ranking = buildPeripheralUsageRanking('mousepad', curated, wiki);
  const konglingRow = ranking.entries.find(entry => entry.key === 'abyssgaming_kongling');
  const hyoriRow = ranking.entries.find(entry => entry.key === 'kirisame_hyori');
  const scarletRow = ranking.entries.find(entry => entry.key === 'abyssgaming_scarlet');
  assert.equal(konglingRow?.count, konglingUsers.curated.length + konglingUsers.wiki.length);
  assert.equal(hyoriRow?.count, hyoriUsers.curated.length + hyoriUsers.wiki.length);
  assert.equal(scarletRow?.count, scarletUsers.curated.length + scarletUsers.wiki.length);
  assert.equal(ranking.totalPlayers, resolveEffectivePeripheralUsers('mousepad', curated, wiki).length);
});

test('source precedence still lets newer wiki data supersede older curated multi-model mousepads', () => {
  const kongling = getPeripheralById('abyssgaming_kongling');
  assert.ok(kongling);
  const curated = [
    {
      id: 'noname',
      links: { liquipedia: 'https://liquipedia.net/apexlegends/Noname' },
      peripherals: { mousepad: '空翎 / 雾雨', updatedAt: '2026-01-01' },
    },
  ];
  const wiki = [
    {
      id: 'noname',
      wikiTitle: 'Noname',
      hardwareUpdated: '2026-06-01',
      peripherals: { mousepad: 'Abyss Gaming 琉璃' },
    },
  ];
  const matched = findPeripheralCatalogUsers(kongling, curated, wiki);
  assert.equal(matched.curated.length, 0);
  assert.equal(matched.wiki.length, 0);
  assert.equal(matched.curatedIds.size, 0);
  assert.equal(matched.wikiIds.size, 0);
});
