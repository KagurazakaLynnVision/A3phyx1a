import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialDuck, nextDuck, observeDuck } from '../src/lib/autoDuck.ts';

const run = (...frames) => frames.reduce((s, f) => nextDuck(s, f), initialDuck);
const down = ['Knocked', 'Knocked', 'Knocked'];
test('downed HUD, revival in progress and end screen keywords', () => {
  for (const line of ['被击倒', '击 倒 护 盾','等待救援','KNOCKED','Knockdown Shield','being revived']) {
    assert.equal(observeDuck([line]), 'Knocked');
  }
  for (const line of ['SQUAD ELIMINATED','champion','战队已被淘汰','冠军','MATCH SUMMARY']) {
    assert.equal(observeDuck(['击倒护盾',line]), 'Ended');
  }
  assert.equal(observeDuck(['KNOCKED DOWN opponent']), 'Alive');
  assert.equal(observeDuck(['KNOCKDOWNS 3']), 'Alive');
  assert.equal(observeDuck([]), 'Unavailable');
});
test('consecutive confirmations, gaps and flicker', () => {
  assert.equal(run('Knocked','Alive','Knocked','Knocked').phase, 'Alive');
  assert.equal(run('Knocked','Knocked','Unavailable','Knocked').phase, 'Alive');
  assert.equal(nextDuck(initialDuck,'Knocked',1).phase, 'Knocked');
  assert.equal(run(...down,'Alive','Knocked','Ended').phase, 'Knocked');
});
test('revive, settlement, new round and immediate exit', () => {
  assert.equal(run(...down,'Unavailable','Alive').phase,'Knocked');
  assert.equal(run(...down,'Alive','Alive').phase,'Alive');
  assert.equal(run(...down,'Ended','Ended').phase,'Ended');
  assert.equal(run(...down,'Ended','Ended','Alive','Alive').phase,'Alive');
  assert.deepEqual(run(...down,'Exited'),initialDuck);
});
