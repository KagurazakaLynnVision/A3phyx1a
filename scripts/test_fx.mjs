import assert from 'node:assert/strict';
import test from 'node:test';
import { staggerDelay, titleWords } from '../src/components/fx/timing.ts';
import { tabIndexForKey } from '../src/components/fx/tabs.ts';

test('入场延迟按项递增，长列表、负值和无效索引均有界', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 100].map(i => staggerDelay(i, false)), [0, 36, 72, 108, 144, 180, 180]);
  for (const index of [-1, NaN, Infinity]) assert.equal(staggerDelay(index, false), 0);
});

test('省帧或减少动态效果时所有项立即显示', () => {
  for (const index of [0, 1, 4, 10, 100]) assert.equal(staggerDelay(index, true), 0);
});

test('标题按词切分，保留中英文、符号与空白', () => {
  for (const text of ['核心功能', 'Apex  Studio · 新功能', '🎮  系统优化', '']) {
    assert.equal(titleWords(text).join(''), text);
  }
  assert.ok(titleWords('核心功能').length > 1);
  assert.ok(titleWords('Apex Studio').includes('Studio'));
});

test('键盘切换支持首尾循环，原生确认与离开键不拦截', () => {
  assert.equal(tabIndexForKey('ArrowRight', 12, 13), 0);
  assert.equal(tabIndexForKey('ArrowLeft', 0, 13), 12);
  assert.equal(tabIndexForKey('Home', 3, 13), 0);
  assert.equal(tabIndexForKey('End', 3, 13), 12);
  for (const key of ['Tab', 'Enter', ' ', 'Escape']) assert.equal(tabIndexForKey(key, 2, 13), null);
  assert.equal(tabIndexForKey('Home', 0, 0), null);
});
