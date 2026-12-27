// node --experimental-strip-types --test scripts/test_apex_glossary.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeApexZh } from '../src/lib/apexGlossary.ts';

test('sanitizeApexZh fixes Akimbo and other machine-translation bloopers', () => {
  assert.equal(
    sanitizeApexZh('双手叉腰的小帮手可能会被加强！'),
    '双持小帮手可能会被加强！',
  );
  assert.equal(
    sanitizeApexZh('推出独奏排位赛与限时隆隆模式，并引入RP退还系统'),
    '推出单排排位与限时乱斗模式，并引入RP 返分系统',
  );
  assert.equal(
    sanitizeApexZh('新传奇角色暴风与全新半程赛第2阶段突击兵职业改动'),
    '新传奇 Tempest与下半赛季（Split 2）突击型传奇改动',
  );
});
