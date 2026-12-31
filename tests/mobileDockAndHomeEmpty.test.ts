import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NAV_GROUPS } from '../src/config/navigation.ts';
import {
  buildHomeAccountOptions,
  computePersonal24hSummary,
  computePersonalCutoffDelta,
  computePersonalRecentSummary,
} from '../src/lib/personalHomeRp.ts';

const root = resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

const dockTsx = read('src/components/LiquidGlassDock.tsx');
const dockCss = read('src/components/LiquidGlassDock.css');
const homeTsx = read('src/pages/HomePage.tsx');
const homeCss = read('src/pages/HomePage.css');

test('P2-06: Mobile dock collapses to single-row (~56px) with 44px touch targets and collapsible tools tray', () => {
  assert.equal(NAV_GROUPS.length, 8, 'All 8 primary nav groups must be preserved');
  assert.match(dockTsx, /import '\.\/LiquidGlassDock\.css';/);

  // Desktop (>=640px) keeps inline utilities via display: contents and hides mobile toggle
  assert.match(dockCss, /\.dock-mobile-tools-toggle\s*\{\s*display:\s*none;\s*\}/);
  assert.match(dockCss, /\.dock-utilities\s*\{\s*display:\s*contents;\s*\}/);

  // Mobile (<640px / 39.99rem) switches to single-row nowrap pill with 6px padding (44 + 12 = 56px)
  assert.match(
    dockCss,
    /@media \(max-width: 39\.99rem\)\s*\{[\s\S]*\.app-dock \.liquid-glass-pill\s*\{[\s\S]*flex-wrap:\s*nowrap;[\s\S]*padding:\s*6px;/,
  );
  // 8 nav buttons & toggle & expanded utility buttons all stay >=44x44px
  assert.match(dockCss, /\.dock-tabs button\s*\{\s*width:\s*44px;\s*min-width:\s*44px;\s*height:\s*44px;/);
  assert.match(dockCss, /\.dock-mobile-tools-toggle\s*\{[\s\S]*width:\s*44px;\s*min-width:\s*44px;\s*height:\s*44px;/);
  assert.match(dockCss, /\.dock-utilities\[data-open="true"\] button\s*\{[\s\S]*min-width:\s*44px;\s*height:\s*44px;/);

  // Synced mobile scroll clearance with safe-area-inset-bottom (reduced from 8.5rem double-row to 5.25rem single-row)
  assert.match(
    dockCss,
    /\.app-shell:has\(\.app-dock\)\s*\{\s*--dock-clearance:\s*calc\(5\.25rem \+ env\(safe-area-inset-bottom\)\);\s*\}/,
  );

  // All 3 utility actions remain reachable (Search, Theme, Settings) plus accessible toggle & Escape focus restore
  assert.match(dockTsx, /aria-expanded=\{toolsOpen\}/);
  assert.match(dockTsx, /aria-controls="dock-utilities-tray"/);
  assert.match(dockTsx, /id="dock-utilities-tray"/);
  assert.match(dockTsx, /e\.key === 'Escape'[\s\S]*toolsToggleRef\.current\?\.focus\(\)/);
  assert.match(dockTsx, /title="搜索与命令"/);
  assert.match(dockTsx, /title=\{themeLabel\}/);
  assert.match(dockTsx, /title="设置与更新端口"/);

  // Respects game-mode, glass-mode off, reduced-transparency, and high-contrast fallbacks
  assert.match(dockCss, /:is\(\.game-mode, \[data-glass-mode="off"\]\)/);
  assert.match(dockCss, /@media \(prefers-reduced-transparency: reduce\), \(prefers-contrast: more\)/);
});

test('P2-07: HomePage unbound empty state hides fake dots, bars, and sparkline while preserving real bound charts', () => {
  // Unbound bar merges duplicate links into a single 前往绑定账号 CTA and clarifies 无名 preset is not an account
  assert.match(
    homeTsx,
    /accountOptions\.length > 0 \? \([\s\S]*战绩与追分[\s\S]*\) : \([\s\S]*左侧「无名」仅为画面预设，非战绩账号[\s\S]*前往绑定账号[\s\S]*\)/,
  );
  assert.match(homeTsx, /左侧「无名」仅作画面预设，非追踪账号/);

  // KPI 1: Cutoff sparkline is gated behind selectedAccount and explicitly labeled 猎杀门槛历史 when bound
  assert.match(
    homeTsx,
    /\{selectedAccount \? \([\s\S]*<span className="home-kpi-spark-label">猎杀门槛历史<\/span>[\s\S]*<svg className="home-mini-svg"[\s\S]*\) : \([\s\S]*未绑定账号 · 暂不绘制走势图[\s\S]*\)\}/,
  );

  // KPI 2: Hardware utilization keeps explicit 网页模拟 / real status badge
  assert.match(homeTsx, /utilReading\?\.simulated \? \(\s*<span className="home-kpi-pill">网页模拟<\/span>/);

  // KPI 3: 24-dot matrix only renders when selectedAccount && recentSummary.count > 0
  assert.match(
    homeTsx,
    /\{selectedAccount && recentSummary\.count > 0 \? \([\s\S]*className="home-dot-matrix"[\s\S]*\) : \([\s\S]*className="home-kpi-empty"[\s\S]*未绑定账号 · 无个人对局点阵[\s\S]*\)\}/,
  );

  // KPI 4: 12-bar strip only renders when selectedAccount && summary24h.matchCount24h > 0
  assert.match(
    homeTsx,
    /\{selectedAccount && summary24h\.matchCount24h > 0 \? \([\s\S]*className="home-bar-strip"[\s\S]*\) : \([\s\S]*className="home-kpi-empty"[\s\S]*未绑定账号 · 无 24h 变动柱图[\s\S]*\)\}/,
  );

  // Empty state styling exists in HomePage.css
  assert.match(homeCss, /\.home-kpi-preset-note\s*\{/);
  assert.match(homeCss, /\.home-kpi-empty\s*\{/);
  assert.match(homeCss, /\.home-kpi-spark-label\s*\{/);

  // No public leaderboard on HomePage and live predator cutoff remains opt-in (default off)
  assert.equal(homeTsx.includes('RankOverview'), false);
  assert.match(homeTsx, /const livePredatorEnabled = settings\.livePredatorCutoffEnabled === true;/);
});

test('P2-07 data contract: empty savedPlayers produces zero accounts and honest empty summaries', () => {
  const opts = buildHomeAccountOptions([], null);
  assert.equal(opts.length, 0);

  const delta = computePersonalCutoffDelta({
    account: null,
    currentRp: null,
    cutoff: {
      platform: 'PC',
      season: 'S28',
      split: 'Split 2',
      cutoffRp: 24000,
      updatedAt: '2026-03-01T00:00:00Z',
      isBundledSnapshot: true,
      sourceKind: 'bundled-snapshot',
    },
    nowMs: Date.now(),
  });
  assert.equal(delta.status, 'no-account');
  assert.equal(delta.headline, '未绑定账号');

  const recent = computePersonalRecentSummary([], 24);
  assert.equal(recent.status, 'empty');
  assert.equal(recent.count, 0);

  const s24 = computePersonal24hSummary([], Date.now(), 12);
  assert.equal(s24.status, 'empty');
  assert.equal(s24.matchCount24h, 0);
});
