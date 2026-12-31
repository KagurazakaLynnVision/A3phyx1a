import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

describe('P1-04 / P1-05 subpage design convergence', () => {
  const pages = [
    { name: 'VideoConfigPage', tsx: 'src/pages/VideoConfigPage.tsx', css: 'src/pages/VideoConfigPage.css', titleClass: 'video-page-title' },
    { name: 'SystemTweaksPage', tsx: 'src/pages/SystemTweaksPage.tsx', css: 'src/pages/SystemTweaksPage.css', titleClass: 'sys-page-title' },
    { name: 'ProDatabasePage', tsx: 'src/pages/ProDatabasePage.tsx', css: 'src/pages/ProDatabasePage.css', titleClass: 'prodb-title' },
  ] as const;

  for (const page of pages) {
    it(`${page.name} imports scoped CSS, uses 18/24px title, and avoids rounded-3xl card bloat`, () => {
      const tsx = read(page.tsx);
      const css = read(page.css);

      assert.match(tsx, new RegExp(`import\\s+['"]\\./${page.name}\\.css['"]`), `${page.name} should import its dedicated CSS`);
      assert.match(tsx, new RegExp(`className="[^"]*${page.titleClass}[^"]*"`), `${page.name} should use compact title class`);
      assert.doesNotMatch(tsx, /\brounded-3xl\b/, `${page.name} should not use heavy rounded-3xl outer cards`);
      assert.doesNotMatch(tsx, /\bgemini-surface\b/, `${page.name} should not wrap normal sections in heavy gemini-surface cards`);

      assert.match(css, /font-size:\s*18px;/, `${page.css} should set 18px page title`);
      assert.match(css, /line-height:\s*24px;/, `${page.css} should set 24px page title line-height`);
      assert.match(css, /:focus-visible\s*\{[\s\S]*?outline:\s*2px\s+solid/, `${page.css} should enforce 2px focus-visible outline`);
      assert.match(css, /prefers-reduced-motion:\s*reduce/, `${page.css} should honor prefers-reduced-motion`);
      assert.match(css, /html\.game-mode/, `${page.css} should disable transitions in game-mode`);
      assert.match(css, /min-height:\s*44px;/, `${page.css} should enforce 44px mobile touch targets`);
    });
  }

  it('VideoConfigPage uses compact 2-column preset selector instead of min-h-24 cards', () => {
    const tsx = read('src/pages/VideoConfigPage.tsx');
    const css = read('src/pages/VideoConfigPage.css');

    assert.doesNotMatch(tsx, /\bmin-h-24\b/, 'VideoConfigPage should not use oversized min-h-24 preset cards');
    assert.match(tsx, /className="video-preset-grid"/);
    assert.match(tsx, /aria-pressed=\{active\}/);
    assert.match(tsx, /preserveAudioGamma/);
    assert.match(css, /\.video-preset-grid[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  });

  it('SystemTweaksPage separates real current state from planned state and keeps independent confirmation dialogs', () => {
    const tsx = read('src/pages/SystemTweaksPage.tsx');

    // Planned selections are cleared when writes are disabled in both LatencyTweaksPanel and DebloatPanel
    const chosenMatches = tsx.match(/const chosen = tweaksEnabled \? available\.filter\(id => selected\.includes\(id\)\) : \[\];/g) ?? [];
    assert.equal(chosenMatches.length, 2, 'Both LatencyTweaksPanel and DebloatPanel must clear planned selection when writes are disabled');
    assert.match(tsx, /当前：/);
    assert.match(tsx, /拟应用/);
    assert.match(tsx, /拟关闭/);
    assert.match(tsx, /<dialog\s+ref=/, 'SystemTweaksPage must retain native <dialog> confirmation for risky actions');
    assert.match(tsx, /htmlFor="sys-verdict-filter"/, 'Encyclopedia verdict filter must have visible label');
    assert.match(tsx, /htmlFor="sys-category-filter"/, 'Encyclopedia category filter must have visible label');
    assert.match(tsx, /htmlFor="sys-search-filter"/, 'Encyclopedia keyword filter must have visible label');
  });

  it('ProDatabasePage provides persistent visible labels, removes outline-none, and keeps all 6 source tabs & modals', () => {
    const tsx = read('src/pages/ProDatabasePage.tsx');

    assert.doesNotMatch(tsx, /\boutline-none\b/, 'ProDatabasePage must not strip keyboard focus outlines with outline-none');
    assert.match(tsx, /htmlFor="prodb-search-input"/);
    assert.match(tsx, /htmlFor="prodb-sort-select"/);
    assert.match(tsx, /htmlFor="prodb-team-select"/);
    assert.match(tsx, /htmlFor="prodb-role-select"/);
    assert.match(tsx, /id="prodb-scope-label"/);
    assert.match(tsx, /aria-labelledby="prodb-scope-label"/);

    for (const tabId of ['dynamic', 'predator', 'teams', 'gear', 'algs', 'wiki']) {
      assert.match(tsx, new RegExp(`id:\\s*'${tabId}'`), `ProDatabasePage must retain source tab ${tabId}`);
    }
    assert.match(tsx, /<PlayerDetailModal/);
    assert.match(tsx, /<PlayerCompareModal/);
    assert.match(tsx, /<TeamRosterModal/);
    assert.match(tsx, /<PeripheralDetailModal/);
  });
});
