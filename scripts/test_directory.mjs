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
