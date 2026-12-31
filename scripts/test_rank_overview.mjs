import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  rankWindow,
  rankPath,
  rankTime,
  rankBuckets,
  matchesPredatorFilter,
} from '../src/lib/rankWindow.ts';

test('正分率包含平局，空窗口不报零，连负保留最大负数', () => {
  assert.deepEqual(rankWindow([3,0,-4]), {positive:1,negative:1,even:1,rate:33,peak:3});
  assert.equal(rankWindow([]).rate, null);
  assert.equal(rankWindow([-16,-7]).peak,-7);
});
test('RP 图支持空数据、单点和恒值', () => {
  assert.equal(rankPath([]).line,'');
  assert.deepEqual(rankPath([95]).points,[{x:50,y:50}]);
  assert.equal(rankPath([16,16]).line, '0,50 100,50');
});
test('按原始 RP 等距绘图，首尾及每个点都在坐标轴内', () => {
  const scores = [52000,51107,51900,55702,52671];
  const {ticks,points} = rankPath(scores);
  assert.equal(points[0].x,0);
  assert.equal(points.at(-1).x,100);
  for (const [i,p] of points.entries()) {
    assert.ok(p.y >= 0 && p.y <= 100);
    assert.equal(Math.round(ticks[0] - p.y / 100 * (ticks[0] - ticks[4])),scores[i]);
  }
});

test('本地化原始时刻，不替来源假定时区', () => {
  assert.equal(rankTime('Dec 28 12:26 am'), '12月28日 00:26');
  assert.equal(rankTime('Jan 1 12:00 pm'), '1月1日 12:00');
  assert.equal(rankTime('Dec 27 7:26 pm'), '12月27日 19:26');
  assert.equal(rankTime('未知'), '未知');
});

test('单局分档与猎杀榜筛选严格基于真实值，空窗口与缺省字段不虚构命中', () => {
  const buckets = rankBuckets([240, 150, 80, 0, -59, -60, -90]);
  assert.deepEqual(
    buckets.map(b => [b.id, b.count]),
    [
      ['burst', 2],
      ['steady', 1],
      ['minorLoss', 2],
      ['earlyDrop', 2],
    ],
  );
  assert.deepEqual(rankBuckets([]).map(b => b.count), [0, 0, 0, 0]);

  assert.equal(matchesPredatorFilter({ delta24h: 100, posRate7d: 72, recentTape: [1] }, 'all'), true);
  assert.equal(matchesPredatorFilter({ delta24h: 100 }, 'gain24h'), true);
  assert.equal(matchesPredatorFilter({ delta24h: -10 }, 'gain24h'), false);
  assert.equal(matchesPredatorFilter({}, 'gain24h'), false);
  assert.equal(matchesPredatorFilter({ posRate7d: 65 }, 'highPos'), true);
  assert.equal(matchesPredatorFilter({ posRate7d: 64.9 }, 'highPos'), false);
  assert.equal(matchesPredatorFilter({ recentTape: [] }, 'hasTape'), false);
  assert.equal(matchesPredatorFilter({ recentTape: [{}] }, 'hasTape'), true);
});
