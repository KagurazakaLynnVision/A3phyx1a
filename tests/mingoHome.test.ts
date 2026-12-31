import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

const homeTsx = read('src/pages/HomePage.tsx');
const homeCss = read('src/pages/HomePage.css');
const statsTsx = read('src/pages/StatsTrackerPage.tsx');

test('HomePage removes thick nested card slabs and uses Mingo hairline bands', () => {
  assert.match(homeCss, /\.home-features\.home-workspace\s*\{[^}]*gap:\s*8px;/);
  assert.match(homeTsx, /aria-labelledby="home-features-heading"[\s\S]*<h1 id="home-features-heading"[^>]*>\s*<TextEffect page="home">首页<\/TextEffect>/);
  assert.match(homeTsx, /<header className="home-head">[\s\S]*快速检索[\s\S]*<ApexLauncher \/>\s*<\/header>/);
  assert.match(homeCss, /@container \(width > 520px\)\s*\{\s*\.home-search-btn\s*\{[^}]*grid-area:\s*1 \/ 2;/);
  assert.match(homeCss, /\.home-features-title,\s*\.home-tray-connected\s*\{[^}]*clip-path:\s*inset\(50%\);/);
  assert.match(homeTsx, /desktop \? '已连接本机桌面状态' : '网页预览 · 本机状态不可用'/);

  // Pre-game tray is no longer an outer 20px bordered card box wrapping 4 bg-card boxes
  assert.match(homeCss, /\.home-tray\s*\{[\s\S]*background:\s*transparent;[\s\S]*border:\s*0;[\s\S]*border-bottom:\s*1px solid var\(--hw-line\);/);
  assert.match(homeCss, /\.home-status-card\s*\{[\s\S]*background:\s*transparent;[\s\S]*border:\s*0;[\s\S]*border-right:\s*1px solid var\(--hw-line\);/);
  assert.equal(homeCss.includes('--hw-tray:'), false, 'Should not retain legacy opaque --hw-tray card backdrop');

  // 6 shortcuts stay transparent at rest and highlight via --hw-hover / --hw-down
  assert.match(homeCss, /\.home-workspace \.home-feat-card\s*\{[\s\S]*background:\s*transparent;/);
  assert.match(homeCss, /\.home-workspace \.home-feat-card:hover\s*\{[\s\S]*background:\s*var\(--hw-hover\);/);

  // KPI strip uses continuous panel wash + hairline top/bottom dividers rather than opaque bg-card box
  assert.match(homeCss, /\.home-kpi-strip\s*\{[\s\S]*background:\s*var\(--hw-wash\);[\s\S]*border:\s*0;[\s\S]*border-top:\s*1px solid var\(--hw-line\);[\s\S]*border-bottom:\s*1px solid var\(--hw-line\);/);
});

test('HomePage keeps Launch Apex prominent with clear VK manual-confirm and Steam direct launch layout', () => {
  const start = homeCss.match(/\.home-features \.apex-launcher-start\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(start, /width:\s*176px;/);
  assert.match(start, /height:\s*36px;/);
  assert.match(start, /background:\s*color-mix\(in srgb, var\(--hw-ink\) 12%, transparent\);/);
  assert.match(start, /color:\s*var\(--hw-ink\);/);
  assert.match(homeCss, /@container \(max-width: 520px\)[\s\S]*\.apex-launcher-start\s*\{[^}]*width:\s*100%;[^}]*height:\s*48px;/);
  assert.match(homeCss, /@media \(width < 640px\), \(pointer: coarse\)\s*\{[^}]*\.apex-launcher-start,[^}]*min-height:\s*44px;/);
  assert.match(homeCss, /\.home-features \.apex-launcher-route\s*\{[\s\S]*grid-column:\s*2;[\s\S]*font-weight:\s*600;/);
  assert.match(homeCss, /\.home-features \.apex-launcher-steam\s*\{[^}]*grid-column:\s*2;[^}]*color:\s*var\(--hw-ink\);/);
  assert.match(homeCss, /@container \(max-width: 520px\)\s*\{[\s\S]*\.home-features \.apex-launcher-route\s*\{\s*grid-column:\s*1;\s*\}[\s\S]*\.home-features \.apex-launcher-steam\s*\{[\s\S]*grid-column:\s*2;[\s\S]*min-height:\s*44px;/);
});

test('HomePage preserves all business logic, callbacks, 6 shortcuts, 4 status rows, 4 personal/hardware KPIs, and removes RankOverview', () => {
  // Preserve DOM order required by launcher/home checks (快速检索 -> ApexLauncher -> 开局前核对 -> 6 home-feat-card -> home-kpi-strip)
  const searchIdx = homeTsx.indexOf('快速检索');
  const launcherIdx = homeTsx.indexOf('<ApexLauncher />');
  const trayIdx = homeTsx.indexOf('开局前核对');
  const featGridIdx = homeTsx.indexOf('className="home-feat-grid"');
  const kpiIdx = homeTsx.indexOf('className="home-kpi-strip"');
  assert.ok(searchIdx > 0 && searchIdx < launcherIdx && launcherIdx < trayIdx && trayIdx < featGridIdx && featGridIdx < kpiIdx);

  // RankOverview & PC 猎杀榜 big section must NOT be rendered on HomePage
  assert.equal(homeTsx.includes('RankOverview'), false, 'HomePage must not import or render RankOverview');
  assert.equal(homeTsx.includes('PC 猎杀榜'), false, 'HomePage must not render PC 猎杀榜 section');

  // Zero #1 leader data leakage into personal KPIs
  for (const forbidden of ['liveTop', 'topLeader', 'leaderTape', 'leaderLast24', 'leaderLast12', '榜首']) {
    assert.equal(homeTsx.includes(forbidden), false, `HomePage must not reference leader token: ${forbidden}`);
  }

  // All 6 shortcuts and tabs intact
  for (const tab of ["tab: 'video'", "tab: 'launch'", "tab: 'prodb'", "tab: 'matches'", "tab: 'stats'", "tab: 'tools'"]) {
    assert.ok(homeTsx.includes(tab), `Missing shortcut ${tab}`);
  }
  // All 4 pre-game status items with icon+title left (.home-status-heading) and status right (.home-status-badge)
  for (const title of ['画质配置与备份', '系统还原保护', '战绩追踪账号', '省帧与工具箱']) {
    assert.ok(homeTsx.includes(`<h3>${title}</h3>`), `Missing status item ${title}`);
  }
  assert.equal((homeTsx.match(/className="home-status-heading"/g) ?? []).length, 4);
  assert.ok((homeTsx.match(/onPreload\?\./g) ?? []).length >= 10, 'Expected hover+focus preloads on 4 status items and 6 shortcuts');

  assert.match(homeTsx, /bridge\s*\.getMatchHistory\(selectedAccount\.platform, selectedAccount\.uid\)/);
  // Real data bindings & personal RP helpers preserved
  for (const token of [
    'startUtilizationMonitor',
    'bridge.getVideoConfigState',
    'bridge.getSystemRestoreReport',
    'bridge.getTrackerStatus',

    'PREDATOR_DATA',
    'computePersonalCutoffDelta',
    'computePersonalRecentSummary',
    'computePersonal24hSummary',
    'openCommandPalette',
  ]) {
    assert.ok(homeTsx.includes(token), `Missing preserved runtime binding: ${token}`);
  }
});

test('StatsTrackerPage provides an independent collapsed-by-default RankOverview entry', () => {
  assert.ok(statsTsx.includes("import { RankOverview } from '../components/RankOverview'"));
  assert.ok(statsTsx.includes('useState(false)'), 'Leaderboard collapsible state should default to closed');
  assert.ok(statsTsx.includes('实时猎杀榜'), 'StatsTrackerPage should expose 实时猎杀榜 collapsible entry');
  assert.match(statsTsx, /predatorBoardOpen\s*&&\s*\([\s\S]*<RankOverview\s*\/>/);
});

test('HomePage mobile density, >=44px touch targets, and all accessibility/fallback contracts stay intact', () => {
  assert.match(homeCss, /@container \(max-width: 520px\)\s*\{[\s\S]*\.home-status-card\s*\{[\s\S]*min-height:\s*52px;[\s\S]*padding:\s*7px 2px;/);
  assert.match(homeCss, /@container \(max-width: 520px\)\s*\{[\s\S]*\.home-workspace \.home-feat-grid\s*\{[\s\S]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/);
  assert.match(homeCss, /@media \(width < 640px\), \(pointer: coarse\)\s*\{[^}]*\.home-search-btn,[^}]*\.apex-launcher-steam,[^}]*min-height:\s*44px;/);
  assert.match(homeCss, /:focus-visible\s*\{[\s\S]*outline:\s*2px solid var\(--focus-ring, var\(--accent-text\)\);/);
  assert.match(homeCss, /@media \(prefers-reduced-transparency: reduce\), \(prefers-contrast: more\)/);
  assert.match(homeCss, /\[data-glass-mode="off"\]/);
  assert.match(homeCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(homeCss, /html\.game-mode \.home-workspace \*/);
});


test('Tracker card uses the selected account and no default 常用 label', () => {
  assert.ok(!homeTsx.includes('当前常用'));
  assert.match(homeTsx, /const trackerDesc = selectedAccount/);
  assert.match(homeTsx, /添加自己的账号/);
  assert.equal((homeTsx.match(/className="home-kpi-cell"/g) ?? []).length, 4);
  assert.match(homeTsx, /前往绑定账号[\s\S]*暂无真实对局记录[\s\S]*未绑定账号/);
});
