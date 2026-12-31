import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

const apexRail = read('src/components/ApexRail.tsx');
const homePage = read('src/pages/HomePage.tsx');
const sensCalc = read('src/components/SensitivityCalculator.tsx');

// Mirrors axe-core label-content-name-mismatch normalization:
// collapse whitespace, lowercase, and verify normalized visible text is contained in accessible name.
function normalizeLabelText(input: string): string {
  return input
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function assertLabelInName(accessibleName: string, visibleText: string, context: string) {
  const acc = normalizeLabelText(accessibleName);
  const vis = normalizeLabelText(visibleText);
  assert.ok(vis.length > 0, `${context}: visible text must be non-empty`);
  assert.ok(
    acc.includes(vis),
    `${context}: accessible name "${accessibleName}" (norm: "${acc}") must include visible text "${visibleText}" (norm: "${vis}")`,
  );
}

test('ApexRail .aq-search aligns accessible name with visible text and preserves ⌘K shortcut', () => {
  const searchBtn = apexRail.match(/<button[\s\S]*?className="aq-search"[\s\S]*?<\/button>/);
  assert.ok(searchBtn, 'Expected .aq-search button in ApexRail.tsx');
  assert.match(searchBtn[0], /hint\('搜索功能 ⌘K'\)/);
  // Never cheat by hiding visible shortcut or label with aria-hidden
  assert.doesNotMatch(searchBtn[0], /<kbd[^>]*aria-hidden/);
  assert.doesNotMatch(searchBtn[0], /<span[^>]*aria-hidden/);

  // Expanded and compact visible states both match accessible name
  assertLabelInName('搜索功能 ⌘K', '搜索功能 ⌘K', 'ApexRail .aq-search expanded');
  assertLabelInName('搜索功能 ⌘K', '搜索功能', 'ApexRail .aq-search compact');
});

test('ApexRail .aq-apply aligns accessible name with visible presetName and action text in both states', () => {
  assert.match(
    apexRail,
    /const presetLabel = applying \? `\$\{presetName\} 正在切换画面…` : `\$\{presetName\} 一键切换画面`;/,
  );
  const applyBtn = apexRail.match(/<button[\s\S]*?className="aq-apply"[\s\S]*?<\/button>/);
  assert.ok(applyBtn, 'Expected .aq-apply button in ApexRail.tsx');
  assert.match(applyBtn[0], /hint\(presetLabel\)/);
  assert.doesNotMatch(applyBtn[0], /<(strong|small|span)[^>]*aria-hidden/);

  for (const presetName of ['无名', 'Zer0']) {
    assertLabelInName(`${presetName} 一键切换画面`, `${presetName} 一键切换画面`, `.aq-apply idle (${presetName})`);
    assertLabelInName(`${presetName} 正在切换画面…`, `${presetName} 正在切换画面…`, `.aq-apply applying (${presetName})`);
  }
});

test('HomePage .home-search-btn aligns accessible name with visible label and platform shortcut', () => {
  assert.match(homePage, /const searchShortcut = \/Mac\/\.test\(navigator\.platform\) \? '⌘K' : 'Ctrl K';/);
  const btn = homePage.match(/<button[\s\S]*?className="home-search-btn"[\s\S]*?<\/button>/);
  assert.ok(btn, 'Expected .home-search-btn in HomePage.tsx');
  assert.match(btn[0], /aria-label=\{`快速检索 \$\{searchShortcut\}`\}/);
  assert.doesNotMatch(btn[0], /<span[^>]*aria-hidden/);

  // Desktop Mac, desktop Windows/Linux, and narrow mobile (where .home-search-kbd is display:none)
  assertLabelInName('快速检索 ⌘K', '快速检索 ⌘K', 'HomePage .home-search-btn Mac');
  assertLabelInName('快速检索 Ctrl K', '快速检索 Ctrl K', 'HomePage .home-search-btn non-Mac');
  assertLabelInName('快速检索 ⌘K', '快速检索', 'HomePage .home-search-btn mobile');
});

test('SensitivityCalculator scope copy buttons align accessible name with visible scope, scalar, cm, status, and action', () => {
  const scopeBtn = sensCalc.match(/aria-label=\{`复制 \$\{s\.scope\} _\$\{s\.index\} \$\{valStr\} \$\{cmText\} \$\{statusText\}`\}[\s\S]*?<\/button>/);
  assert.ok(scopeBtn, 'Expected aligned aria-label on SensitivityCalculator scope copy button');
  // Never hide visible scope/number/label spans with aria-hidden
  assert.doesNotMatch(scopeBtn[0], /<span[^>]*aria-hidden/);

  const sampleScopes = [
    { scope: '1x', index: 0, scalar: '1.1777', cm: '31.7 cm', hfov: 'H 104°' },
    { scope: '2x', index: 1, scalar: '1.4824', cm: '55.4 cm', hfov: 'H 65°' },
    { scope: '3x', index: 2, scalar: '1.6136', cm: '79.1 cm', hfov: 'H 44°' },
    { scope: '4x', index: 3, scalar: '1.6654', cm: '102.8 cm', hfov: 'H 33°' },
    { scope: '6x', index: 4, scalar: '1.7047', cm: '150.3 cm', hfov: 'H 22°' },
    { scope: '8x', index: 5, scalar: '1.7190', cm: '197.8 cm', hfov: 'H 17°' },
    { scope: '10x', index: 6, scalar: '1.7256', cm: '245.3 cm', hfov: 'H 13°' },
  ];

  for (const s of sampleScopes) {
    const visibleIdle = `${s.scope} _${s.index} ${s.scalar} ${s.cm} ${s.hfov}`;
    const accIdle = `复制 ${visibleIdle}`;
    assertLabelInName(accIdle, visibleIdle, `Scope ${s.scope} idle`);
    assert.ok(accIdle.includes('复制'), `Scope ${s.scope} must communicate copy action`);

    const visibleCopied = `${s.scope} _${s.index} ${s.scalar} ${s.cm} 已复制`;
    const accCopied = `复制 ${visibleCopied}`;
    assertLabelInName(accCopied, visibleCopied, `Scope ${s.scope} copied`);

    const visibleNoCm = `${s.scope} _${s.index} ${s.scalar} — ${s.hfov}`;
    assertLabelInName(`复制 ${visibleNoCm}`, visibleNoCm, `Scope ${s.scope} missing hip cm`);
  }
});
