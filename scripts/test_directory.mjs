import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = file => JSON.parse(readFileSync(new URL('../presets/'+file+'.json', import.meta.url)));
const wiki=read('wiki_catalog');
const {players,events}=read('algs_directory');

test('all historic settings resolve without collapsing distinct case-sensitive pages',()=>{
  const pages=new Map(wiki.map(p=>[p.wikiTitle,p]));
  assert.equal(pages.size,wiki.length);
  assert.equal(new Set(wiki.map(p=>p.id)).size,wiki.length);
  const livePlayers=read('liquipedia_players').players;
  assert.equal(new Set(livePlayers.map(p=>p.wikiTitle)).size,livePlayers.length);
  for(const p of livePlayers){
    assert.ok(p.wikiTitle && p.sourceUrl.startsWith('https://liquipedia.net/apexlegends/'),p.wikiTitle);
  }
  assert.notEqual(pages.get('Leon').id,pages.get('LeoN').id);
  for(const p of wiki){
    assert.ok(p.name && p.bio && p.region);
    if(p.photoUrl) assert.ok(p.photoUrl.startsWith('https://liquipedia.net/commons/images/'));
    for(const h of p.bio.teamHistory??[]) assert.ok(h.period && h.team);
  }
});

test('every ALGS ID is unique and has traceable competition entries',()=>{
  const seen=new Set();
  for(const [id,names,,photo,entries] of players){
    assert.ok(names.length && entries.length);
    const key=id || '?'+names[0];
    assert.ok(!seen.has(key),key);
    seen.add(key);
    if(photo) assert.match(photo,/^[a-zA-Z0-9._-]+$/);
    const pairs=new Set();
    for(const [i,r,teams] of entries){
      assert.ok(events[i].url.startsWith('https://algs.ea.com/'));
      assert.ok(r && Array.isArray(teams));
      assert.ok(!pairs.has(i+r));
      pairs.add(i+r);
      if(!id) assert.equal(events[i].year,4);
    }
  }
  assert.ok(players.filter(p=>p[0]).length>=12947);
});

test('MDY White (MDYW), VK Gaming (VKG), VKMDY, and MDY remain distinct teams', async () => {
  const { TEAM_LOGO_ALIASES } = await import('../src/data/teamLogos.ts');
  assert.equal(TEAM_LOGO_ALIASES.mdyw, 'mdywhite');
  assert.equal(TEAM_LOGO_ALIASES.mdyb, 'mdyblack');
  assert.equal(TEAM_LOGO_ALIASES.vkg, 'vkgaming');
  assert.equal(TEAM_LOGO_ALIASES.vkmdy, undefined);

  const src = readFileSync(new URL('../src/data/teamHistoryData.ts', import.meta.url), 'utf8');
  const aliasBlock = src.match(/export const TEAM_ALIASES:[\s\S]*?\n\};/)?.[0] ?? '';
  assert.match(aliasBlock, /\bmdyw:\s*'mdywhite'/);
  assert.match(aliasBlock, /\bmdyb:\s*'mdyblack'/);
  assert.match(aliasBlock, /\bvkg:\s*'vkgaming'/);
  assert.doesNotMatch(aliasBlock, /\bvkmdy\b/);
  assert.doesNotMatch(aliasBlock, /\bmdyw:\s*'vkgaming'/);

  const vkgBlock = src.match(/vkgaming:\s*\{[\s\S]*?lineageKeys:\s*\[([^\]]*)\]/)?.[1] ?? '';
  const mdywBlock = src.match(/mdywhite:\s*\{[\s\S]*?lineageKeys:\s*\[([^\]]*)\]/)?.[1] ?? '';
  assert.ok(vkgBlock.includes("'vkgaming'") && !vkgBlock.includes("'mdywhite'"), `vkgaming lineageKeys: ${vkgBlock}`);
  assert.ok(mdywBlock.includes("'mdywhite'") && !mdywBlock.includes("'vkgaming'"), `mdywhite lineageKeys: ${mdywBlock}`);
});

test('G-Wolves (游狼) mouse lineup & peripheral usage ranking sort descending without duplicate players', async () => {
  const {
    PERIPHERAL_CATALOG,
    RANKED_PERIPHERAL_CATEGORIES,
    matchPeripheralCatalog,
    buildPeripheralUsageRanking,
  } = await import('../src/data/peripheralCatalog.ts');
  const gwolvesItems = PERIPHERAL_CATALOG.filter((item) => item.brand.includes('G-Wolves'));
  assert.ok(gwolvesItems.length >= 17, `expected >= 17 G-Wolves catalog items, got ${gwolvesItems.length}`);
  assert.equal(matchPeripheralCatalog('WARG', 'mouse')?.id, 'gwolves_warg_8k');
  assert.equal(matchPeripheralCatalog('G-Wolves Warg 8K (游狼 WARG)', 'mouse')?.id, 'gwolves_warg_8k');
  assert.equal(matchPeripheralCatalog('G-Wolves HTX Ultra 8K', 'mouse')?.id, 'gwolves_htx_ultra_8k');
  assert.equal(matchPeripheralCatalog('HTX Ultra', 'mouse')?.id, 'gwolves_htx_ultra_8k');
  assert.equal(matchPeripheralCatalog('G-Wolves HTX 4K', 'mouse')?.id, 'gwolves_htx_4k_ace');
  assert.equal(matchPeripheralCatalog('G-Wolves HTS+ 4K', 'mouse')?.id, 'gwolves_hts_plus');
  assert.equal(matchPeripheralCatalog('G-Wolves HTS Plus Pro 8K', 'mouse')?.id, 'gwolves_hts_plus_pro_8k');
  assert.equal(matchPeripheralCatalog('G-Wolves HSK Pro V2.0 8khz', 'mouse')?.id, 'gwolves_hsk_pro');
  assert.equal(matchPeripheralCatalog('G-Wolves Hati-S Wireless', 'mouse')?.id, 'gwolves_hati_s');
  assert.equal(matchPeripheralCatalog('G-Wolves Hati ACE Wireless', 'mouse')?.id, 'gwolves_htm_plus_8k');
  assert.equal(matchPeripheralCatalog('G-Wolves Skoll', 'mouse')?.id, 'gwolves_skoll');
  assert.equal(matchPeripheralCatalog('G-Wolves Fenrir Pro 8K', 'mouse')?.id, 'gwolves_fenrir_8k');
  assert.equal(matchPeripheralCatalog('G-Wolves VUK 8K', 'mouse')?.id, 'gwolves_vuk_8k');
  assert.equal(matchPeripheralCatalog('G-Wolves LYCAN 8K', 'mouse')?.id, 'gwolves_lycan_8k');

  const curated = read('players');
  const livePlayers = read('liquipedia_players').players;
  assert.deepEqual(RANKED_PERIPHERAL_CATEGORIES, ['mouse', 'keyboard', 'monitor', 'controller']);
  for (const cat of RANKED_PERIPHERAL_CATEGORIES) {
    const ranking = buildPeripheralUsageRanking(cat, curated, livePlayers);
    assert.ok(ranking.totalPlayers > 0, `${cat} should have ranked players`);
    assert.ok(ranking.entries.length > 0, `${cat} should have ranked entries`);
    for (let i = 1; i < ranking.entries.length; i += 1) {
      assert.ok(
        ranking.entries[i - 1].count >= ranking.entries[i].count,
        `${cat} ranking must be sorted descending at index ${i}`,
      );
    }
  }
  const mouseRanking = buildPeripheralUsageRanking('mouse', curated, livePlayers);
  assert.ok(mouseRanking.entries.some((e) => e.key === 'gwolves_warg_8k' && e.count >= 1));

  // Verify zero "未入库型号" labels and bare-brand filtering across all 4 categories
  for (const cat of RANKED_PERIPHERAL_CATEGORIES) {
    const ranking = buildPeripheralUsageRanking(cat, curated, livePlayers);
    const uncataloged = ranking.entries.filter((e) => e.brand === '未入库型号');
    assert.equal(uncataloged.length, 0, `${cat} must have 0 未入库型号 entries`);
  }

  // Verify bare brand strings are filtered and fresher wiki gear supersedes older curated gear
  const freshTest = buildPeripheralUsageRanking(
    'mouse',
    [
      {
        id: 'test_pro',
        name: 'TestPro',
        verifiedDate: '2025-01-01',
        peripherals: { mouse: 'Logitech G Pro X Superlight' },
      },
      {
        id: 'bare_brand_pro',
        name: 'BareBrandPro',
        verifiedDate: '2025-01-01',
        peripherals: { mouse: 'Logitech' },
      },
    ],
    [
      {
        id: 'test_pro',
        name: 'TestPro',
        lastUpdated: '2026-06-01',
        peripherals: { mouse: 'Razer Viper V3 Pro' },
      },
    ],
  );
  assert.equal(freshTest.totalPlayers, 1, 'bare brand string should be filtered out');
  assert.equal(freshTest.entries[0].key, 'razer_viper_v3_pro', 'fresher wiki peripheral should supersede older curated');
});

test('team lineage is strictly scoped by roster period and tag swaps never merge', () => {
  const src = readFileSync(new URL('../src/data/teamHistoryData.ts', import.meta.url), 'utf8');

  const dfBlock = src.match(/dreamfire:\s*\{[\s\S]*?lineageRules:\s*\[([\s\S]*?)\],\s*\},/)?.[0] ?? '';
  const dfLineage = dfBlock.match(/lineageKeys:\s*\[([^\]]*)\]/)?.[1] ?? '';
  assert.ok(dfLineage.includes("'dreamfire'") && dfLineage.includes("'mountainseagaming'"));
  assert.ok(!dfLineage.includes("'edwardgaming'"), 'EDG must not be in unbounded dreamfire lineageKeys');
  assert.ok(!dfLineage.includes("'weibogaming'"), 'WBG must not be in unbounded dreamfire lineageKeys');
  assert.ok(!dfLineage.includes("'goat'"), 'GoaT must not be in unbounded dreamfire lineageKeys');

  // Verify date-scoped rules exist and GoaT is explicitly marked as tag_swap
  assert.match(dfBlock, /key:\s*'edwardgaming',[\s\S]*?kind:\s*'collab_tag',[\s\S]*?2025-05-10 – 2025-08-25/);
  assert.match(dfBlock, /key:\s*'weibogaming',[\s\S]*?kind:\s*'collab_tag',[\s\S]*?2026-04-01/);
  assert.match(dfBlock, /key:\s*'goat',[\s\S]*?kind:\s*'tag_swap'/);

  // Verify EDG does not unconditionally absorb DreamFire
  const edgBlock = src.match(/edwardgaming:\s*\{[\s\S]*?lineageRules:\s*\[([\s\S]*?)\],\s*\},/)?.[0] ?? '';
  const edgLineage = edgBlock.match(/lineageKeys:\s*\[([^\]]*)\]/)?.[1] ?? '';
  assert.ok(edgLineage.includes("'edwardgaming'") && !edgLineage.includes("'dreamfire'"));
  assert.match(edgBlock, /key:\s*'meiduiyaobyd',[\s\S]*?kind:\s*'collab_tag'/);

  // Verify tag_swap is explicitly skipped in resolveScopedTeamKey
  assert.match(src, /if \(rule\.kind === 'tag_swap'\) continue;/);
  // Verify buildPlayerTimeline, buildTeamTimeline, and buildTeamDirectory use period-aware resolution
  assert.match(src, /const key = resolveScopedTeamKey\(cleanName, h\.period\);/);
  assert.match(src, /matchesTeamLineage\(h\.team, h\.period, key\)/);
  assert.match(src, /ensureTeam\(h\.team, p\.region, h\.period\)/);

  // Verify Wolves Esports <-> SaWeiQi 冠名 lineage exists and is time-scoped
  const wolBlock = src.match(/wolvesesports:\s*\{[\s\S]*?lineageRules:\s*\[([\s\S]*?)\],\s*\},/)?.[0] ?? '';
  assert.match(wolBlock, /key:\s*'saweiqiesport',[\s\S]*?kind:\s*'collab_tag'/);
  assert.match(wolBlock, /key:\s*'dabingsaweiqi',[\s\S]*?kind:\s*'collab_tag'/);
  assert.match(wolBlock, /guangzhouwolves/);
});
