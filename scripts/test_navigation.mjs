// Navigation registry: completeness, aliases, history, pins and former-name search.
import assert from 'node:assert/strict';
import {
  NAV_GROUPS, ROUTES, TOOLS, TOOL_GROUPS, groupOf, groupTarget, initialHistory,
  parsePins, push, searchRoutes, step, subPages, tabOf,
} from '../src/config/navigation.ts';

assert.deepEqual(NAV_GROUPS.map((g) => g.label),
  ['首页', '游戏配置', '系统优化', '战绩与追分', '地图与练枪', '选手与赛事', '版本资讯', '工具箱']);

// All 12 former pages, each in exactly one group.
const pages = ['home', 'video', 'launch', 'keybinds', 'system', 'stats', 'maps', 'r5', 'tools', 'prodb', 'matches', 'news'];
assert.deepEqual(NAV_GROUPS.flatMap((g) => g.tabs).sort(), [...pages].sort());
assert.deepEqual(Object.keys(ROUTES).sort(), [...pages].sort());

// All 13 tools, once each, in four groups.
const grouped = TOOL_GROUPS.flatMap((g) => g.tools);
assert.equal(TOOL_GROUPS.length, 4);
assert.equal(grouped.length, 13);
assert.deepEqual([...grouped].sort(), Object.keys(TOOLS).sort());

assert.deepEqual(subPages(groupOf('video')).map((p) => p.key),
  ['video:cfg', 'video:color', 'video:nvidia', 'launch', 'keybinds']);
assert.deepEqual(subPages(groupOf('stats')), []);
assert.equal(groupOf('warmup').id, 'tools');
assert.equal(groupTarget(groupOf('r5'), 'r5'), 'r5', 'active group keeps its page');
assert.equal(groupTarget(groupOf('r5'), 'home'), 'maps');

// History covers the picture sections and keeps the old aliases.
let h = initialHistory('home');
h = push(h, 'video');
h = push(h, 'video:color');
h = push(h, 'nvidia');
h = push(h, 'launch');
h = push(h, 'video');
assert.deepEqual(h.stack, ['home', 'video:cfg', 'video:color', 'video:nvidia', 'launch', 'video:nvidia']);
assert.equal(tabOf(h.stack[h.idx]), 'video');
assert.equal(push(h, 'video'), h, 'same page does not grow history');
h = step(step(step(h, -1), -1), -1);
assert.deepEqual([h.stack[h.idx], h.section], ['video:color', 'color']);
h = step(h, 1);
assert.equal(h.stack[h.idx], 'video:nvidia');
h = push(h, 'warmup');
assert.deepEqual(h.stack.slice(-2), ['video:nvidia', 'tools'], 'push drops the forward branch');
assert.equal(step(h, 1), h);
for (let i = 0; i < 80; i++) h = push(h, i % 2 ? 'home' : 'news');
assert.equal(h.stack.length, 30);
assert.equal(h.idx, 29);

// Former names still find their page.
for (const [query, tab] of [['实用小工具', 'tools'], ['神秘小工具', 'tools'], ['系统减负', 'system'], ['主页', 'home'],
  ['画质与调色', 'video'], ['版本与武器榜', 'news'], ['地图与延迟', 'maps'], ['启动项设置', 'launch']]) {
  assert.ok(searchRoutes(query).includes(tab), query);
}
assert.deepEqual(searchRoutes('  '), []);

// Pins saved by the old build stay valid; tools can now be pinned too.
assert.deepEqual(parsePins('["video","tools","tool:battery","warmup","gone",3,"video"]'), ['video', 'tools', 'tool:battery']);
assert.deepEqual(parsePins('{bad'), []);
assert.deepEqual(parsePins(null), []);
console.log('navigation: all checks passed');
