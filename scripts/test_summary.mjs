// node --experimental-strip-types --test scripts/test_summary.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseSummary, encounters} from '../src/lib/summary.ts';

test('summary preserves leading zeros and skips clipped debug text', () => {
  const a = parseSummary(['MATCH SUMMARY','SQUAD PLACED #2','0 / 5 / 0', '5/1/5', '2/3/2',
    'ID: 01234567890123456789','ID：','0100 0000 0000 0000 0001','0:afbc53a8']);
  assert.deepEqual(a.ids, ['01234567890123456789','01000000000000000001']);
  assert.equal(a.matchCode,'');
  assert.equal(a.rank,'2');
  assert.deepEqual(a.stats,['0/5/0','5/1/5','2/3/2']);
  assert.deepEqual(parseSummary(['ID: 1234','UID: 01234567890123456789']).ids, []);
});
test('only checked IDs contribute once per record', () => {
  const id = '01234567890123456789';
  assert.deepEqual(encounters([{confirmed:true,ids:[id,id]}, {confirmed:false,ids:[id]}, {confirmed:true,ids:[id,'']}]), [[id,2]]);
});
test('APAC-S score snapshot has unique lobby links and valid ranks', () => {
  const {teams, results} = JSON.parse(readFileSync(new URL('../src/data/apacScrims.json',import.meta.url)));
  assert.equal(new Set(results.map(r=>r.url)).size,results.length);
  assert.ok(results.length>=31);
  assert.ok(results.flatMap(r=>r.scores).length>=85);
  for (const r of results) {
    assert.match(r.url,/^https:\/\/eternalesports\.club\/lobbies\/\d+\/[\da-f]+$/);
    assert.equal(new Set(r.scores.map(s=>s.name)).size,r.scores.length);
    for (const s of r.scores) {
      assert.ok(teams.some(t=>t.name===s.name));
      assert.ok(s.rank>=1 && s.rank<=20 && Number.isInteger(s.points));
    }
  }
});

test('a second screenshot of the same match cannot double count a teammate', () => {
  const r = {...parseSummary(['ID: 01000000000000000001','ABCDEF12:2:12345:67890']),confirmed:true};
  assert.equal(r.matchCode,'abcdef12:2:12345:67890');
  assert.deepEqual(encounters([r,r,{...r,matchCode:'abcdef12:2:12345:67891'}]),[[r.ids[0],2]]);
});
