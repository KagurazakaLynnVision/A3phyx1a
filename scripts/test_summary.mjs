// node --experimental-strip-types --test scripts/test_summary.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseSummary, encounters, recognizeCards, summarize} from '../src/lib/summary.ts';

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

test('champion heading recovers a misread first place and accepts a full hex-last footer', () => {
  const r = parseSummary(['CHAMPIONS','SQUAD','PLACED 71','Damage Dealt','4:1234567:12345678:ab12cd34']);
  assert.equal(r.rank,'1');
  assert.equal(r.matchCode,'4:1234567:12345678:ab12cd34');
  assert.equal(parseSummary(['CHAMPIONS']).rank,'');
  for (const text of ['123456:12345678:ab12cd', '0:ab12cd34', '4:1234567:12345678:ab12cd3']) {
    assert.equal(parseSummary([text]).matchCode,'');
  }
});

test('position assigns cards correctly even if the OCR order is reversed', () => {
  const columns = [0.1,0.4,0.7].flatMap((x,i)=>[
    {text:(i+1)+'/0/3',x,y:0.41},
    {text:'Damage Dealt',x,y:0.45},
    {text:i===1?'1,200':'0',x,y:0.47},
    {text:'15:09',x,y:0.53},
    {text:'951',x,y:0.31},
  ]).reverse();
  const partial = columns.slice(5);
  assert.deepEqual(recognizeCards(partial),[]);
  const cards=recognizeCards(partial,columns);
  assert.equal(cards.length,3);
  assert.deepEqual(cards[1],{combat:'2/0/3',damage:'1200',survival:'15:09'});
  assert.equal(cards[2].damage,'0');
  assert.equal(recognizeCards(columns.filter(b=>b.text!=='Damage Dealt'))[1].damage,'');
});

test('reviewed duplicates take priority, missing damage and non-summary screenshots are excluded',()=>{
  const a={summary:true,rank:'2',matchCode:'1:2:3:abcdef12',cards:[{combat:'0/1/2',damage:'0'}],slot:0};
  const b={...a,confirmed:true,rank:'1',cards:[{combat:'4/1/2',damage:'2345'}]};
  const c={...a,matchCode:'',cards:[{combat:'0/0/0',damage:''}]};
  assert.deepEqual(summarize([a,b,c,{...c,summary:false}]),{
    games:2,wins:1,ranked:2,kills:4,damage:2345,combatSamples:2,damageSamples:1,
  });
});
