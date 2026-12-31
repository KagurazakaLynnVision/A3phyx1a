import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

const statsTsx = read('src/pages/StatsTrackerPage.tsx');
const keyGuideTsx = read('src/components/AlsApiKeyGuide.tsx');
const toolsTsx = read('src/pages/MysteryToolsPage.tsx');
const heirloomTsx = read('src/components/HeirloomCounterCard.tsx');

/**
 * Extract a verbatim exported function from a TSX source file by balanced braces
 * and compile it with Node's built-in TypeScript stripper so tests run against
 * the exact production implementation without requiring React or a bundler.
 */
function extractExportedFunction<T extends Function>(source: string, fnName: string): T {
  const marker = `export function ${fnName}`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `Could not find "${marker}" in source`);

  const paramsStart = source.indexOf('(', start);
  assert.notEqual(paramsStart, -1, `Could not find "(" for ${fnName}`);

  let parenDepth = 0;
  let paramsEnd = -1;
  for (let i = paramsStart; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        paramsEnd = i;
        break;
      }
    }
  }
  assert.notEqual(paramsEnd, -1, `Unbalanced params for ${fnName}`);

  // Find opening brace of the function body (skipping inline object type annotations in return type)
  let bodyStart = -1;
  let i = paramsEnd + 1;
  let braceDepth = 0;
  let inReturnType = false;
  while (i < source.length) {
    const ch = source[i];
    if (ch === ':' && !inReturnType && braceDepth === 0) {
      inReturnType = true;
      i += 1;
      continue;
    }
    if (ch === '{') {
      // Distinguish function body `{` from return-type object literal `{ ... }`
      const nextChunk = source.slice(i, i + 120);
      const looksLikeTypeLiteral = /^\{\s*(?:ok|allow|uid|platform|blocked|mode|state)\s*:/.test(nextChunk);
      if (inReturnType && looksLikeTypeLiteral) {
        braceDepth += 1;
        i += 1;
        continue;
      }
      if (braceDepth === 0) {
        bodyStart = i;
        break;
      }
      braceDepth += 1;
    } else if (ch === '}') {
      if (braceDepth > 0) braceDepth -= 1;
    }
    i += 1;
  }
  assert.notEqual(bodyStart, -1, `Could not find body "{" for ${fnName}`);

  let depth = 0;
  let bodyEnd = -1;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  for (let j = bodyStart; j < source.length; j += 1) {
    const ch = source[j];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === '`') inTemplate = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        bodyEnd = j;
        break;
      }
    }
  }
  assert.notEqual(bodyEnd, -1, `Unbalanced body braces for ${fnName}`);

  const rawFn = source.slice(start, bodyEnd + 1).replace(/^export\s+/, '');
  const js = stripTypeScriptTypes(rawFn, { mode: 'transform' });
  return vm.runInThisContext(`(${js})`) as T;
}

const deriveTrackerOnboardingState = extractExportedFunction<
  (input: {
    hasApiKey: boolean;
    hasAccount: boolean;
    trackerActive: boolean;
    ocrActive: boolean;
  }) => {
    state: 'empty' | 'needs-account' | 'missing-key' | 'ocr-only' | 'ready';
    effectiveTrackerActive: boolean;
    staleActiveWithoutSource: boolean;
    badgeText: string;
    badgeTone: 'success' | 'info' | 'warning' | 'neutral';
    nextStepAction: 'focus-key' | 'focus-account' | 'start-tracker' | 'none';
    nextStepLabel: string;
    nextStepHint: string;
    steps: { keyReady: boolean; accountReady: boolean; trackerReady: boolean };
  }
>(statsTsx, 'deriveTrackerOnboardingState');

const decideAutoTrackerStart = extractExportedFunction<
  (params: {
    apiKey: string;
    selectedOption: { uid: string; platform: 'PC' | 'PS4' | 'X1' | 'SWITCH' } | null;
    player: { uid: string; platform: 'PC' | 'PS4' | 'X1' | 'SWITCH' } | null;
    query: string;
    platform: 'PC' | 'PS4' | 'X1' | 'SWITCH';
  }) =>
    | { allow: true; targetUid: string; targetPlatform: 'PC' | 'PS4' | 'X1' | 'SWITCH'; apiKey: string }
    | { allow: false; reason: 'missing-key' | 'missing-account'; focusTarget: 'key' | 'account'; message: string }
>(statsTsx, 'decideAutoTrackerStart');

const bindUidLocally = extractExportedFunction<
  (
    existingPlayers: Array<{ uid: string; name: string; platform: 'PC' | 'PS4' | 'X1' | 'SWITCH'; label?: string }>,
    rawUid: string,
    rawLabel: string,
  ) =>
    | { ok: true; uid: string; players: Array<{ uid: string; name: string; platform: string; label?: string }>; existed: boolean }
    | { ok: false; error: string }
>(statsTsx, 'bindUidLocally');

const resolveHeirloomAccountGate = extractExportedFunction<
  (
    normalizedAccount: string | null,
    hasSavedAccounts: boolean,
  ) => {
    blocked: boolean;
    mode: 'ready' | 'no-bound-accounts' | 'account-unselected';
    title: string;
    description: string;
    actionLabel: string;
  }
>(heirloomTsx, 'resolveHeirloomAccountGate');

const navigateToStatsAccountBinding = extractExportedFunction<
  (
    onNavigateStats?: () => void,
    onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void,
    doc?: { querySelectorAll: (selector: string) => unknown[] } | null,
  ) => boolean
>(toolsTsx, 'navigateToStatsAccountBinding');

test('deriveTrackerOnboardingState covers all 5 states (empty / needs-account / missing-key / ocr-only / ready)', () => {
  // 1. empty (空：无 Key 无账号)
  const empty = deriveTrackerOnboardingState({
    hasApiKey: false,
    hasAccount: false,
    trackerActive: false,
    ocrActive: false,
  });
  assert.equal(empty.state, 'empty');
  assert.equal(empty.effectiveTrackerActive, false);
  assert.equal(empty.staleActiveWithoutSource, false);
  assert.equal(empty.nextStepAction, 'focus-key');
  assert.deepEqual(empty.steps, { keyReady: false, accountReady: false, trackerReady: false });

  // 2. needs-account (已有 Key，待搜索/绑定 UID)
  const needsAccount = deriveTrackerOnboardingState({
    hasApiKey: true,
    hasAccount: false,
    trackerActive: false,
    ocrActive: false,
  });
  assert.equal(needsAccount.state, 'needs-account');
  assert.equal(needsAccount.effectiveTrackerActive, false);
  assert.equal(needsAccount.nextStepAction, 'focus-account');
  assert.deepEqual(needsAccount.steps, { keyReady: true, accountReady: false, trackerReady: false });

  // 3. missing-key (已有绑定账号，缺 ALS Key)
  const missingKey = deriveTrackerOnboardingState({
    hasApiKey: false,
    hasAccount: true,
    trackerActive: false,
    ocrActive: false,
  });
  assert.equal(missingKey.state, 'missing-key');
  assert.equal(missingKey.effectiveTrackerActive, false);
  assert.equal(missingKey.nextStepAction, 'focus-key');
  assert.match(missingKey.nextStepHint, /死后自动截图与结算识别/);
  assert.deepEqual(missingKey.steps, { keyReady: false, accountReady: true, trackerReady: false });

  // 4. ocr-only (仅结算图识别运行中，无需 ALS Key 也能正常工作)
  const ocrOnlyNoKey = deriveTrackerOnboardingState({
    hasApiKey: false,
    hasAccount: true,
    trackerActive: false,
    ocrActive: true,
  });
  assert.equal(ocrOnlyNoKey.state, 'ocr-only');
  assert.equal(ocrOnlyNoKey.effectiveTrackerActive, false);
  assert.equal(ocrOnlyNoKey.badgeText, '仅结算图识别中');
  assert.equal(ocrOnlyNoKey.badgeTone, 'info');
  assert.equal(ocrOnlyNoKey.nextStepAction, 'focus-key');

  const ocrOnlyWithKey = deriveTrackerOnboardingState({
    hasApiKey: true,
    hasAccount: true,
    trackerActive: false,
    ocrActive: true,
  });
  assert.equal(ocrOnlyWithKey.state, 'ocr-only');
  assert.equal(ocrOnlyWithKey.nextStepAction, 'start-tracker');

  // 5. ready (就绪：暂停 / 正常自动追分 / 自动追分+结算识别)
  const readyPaused = deriveTrackerOnboardingState({
    hasApiKey: true,
    hasAccount: true,
    trackerActive: false,
    ocrActive: false,
  });
  assert.equal(readyPaused.state, 'ready');
  assert.equal(readyPaused.effectiveTrackerActive, false);
  assert.equal(readyPaused.badgeText, '追分已暂停');
  assert.equal(readyPaused.nextStepAction, 'start-tracker');

  const readyActive = deriveTrackerOnboardingState({
    hasApiKey: true,
    hasAccount: true,
    trackerActive: true,
    ocrActive: false,
  });
  assert.equal(readyActive.state, 'ready');
  assert.equal(readyActive.effectiveTrackerActive, true);
  assert.equal(readyActive.staleActiveWithoutSource, false);
  assert.equal(readyActive.badgeText, '自动追分中');
  assert.equal(readyActive.nextStepAction, 'none');

  const readyBoth = deriveTrackerOnboardingState({
    hasApiKey: true,
    hasAccount: true,
    trackerActive: true,
    ocrActive: true,
  });
  assert.equal(readyBoth.state, 'ready');
  assert.equal(readyBoth.effectiveTrackerActive, true);
  assert.equal(readyBoth.badgeText, '自动追分 + 结算识别中');
});

test('deriveTrackerOnboardingState never shows fake active when backend trackerActive=true lacks Key or account', () => {
  const staleNoKey = deriveTrackerOnboardingState({
    hasApiKey: false,
    hasAccount: true,
    trackerActive: true,
    ocrActive: false,
  });
  assert.equal(staleNoKey.effectiveTrackerActive, false);
  assert.equal(staleNoKey.staleActiveWithoutSource, true);
  assert.notEqual(staleNoKey.badgeText, '自动追分中');

  const staleNoAccount = deriveTrackerOnboardingState({
    hasApiKey: true,
    hasAccount: false,
    trackerActive: true,
    ocrActive: false,
  });
  assert.equal(staleNoAccount.effectiveTrackerActive, false);
  assert.equal(staleNoAccount.staleActiveWithoutSource, true);
  assert.notEqual(staleNoAccount.badgeText, '自动追分中');
});

test('decideAutoTrackerStart blocks start without Key or account and routes focus accurately', () => {
  // Missing both Key and account -> focus key first (Step 1)
  const missingBoth = decideAutoTrackerStart({
    apiKey: '   ',
    selectedOption: null,
    player: null,
    query: '',
    platform: 'PC',
  });
  assert.equal(missingBoth.allow, false);
  assert.equal(missingBoth.reason, 'missing-key');
  assert.equal(missingBoth.focusTarget, 'key');

  // Bound account exists, but Key missing -> block & focus key
  const missingKey = decideAutoTrackerStart({
    apiKey: '',
    selectedOption: { uid: '1004567890123', platform: 'PC' },
    player: null,
    query: '',
    platform: 'PC',
  });
  assert.equal(missingKey.allow, false);
  assert.equal(missingKey.reason, 'missing-key');
  assert.equal(missingKey.focusTarget, 'key');

  // Key exists, but no account / query -> block & focus account
  const missingAccount = decideAutoTrackerStart({
    apiKey: 'valid-als-key-123456',
    selectedOption: null,
    player: null,
    query: '   ',
    platform: 'PC',
  });
  assert.equal(missingAccount.allow, false);
  assert.equal(missingAccount.reason, 'missing-account');
  assert.equal(missingAccount.focusTarget, 'account');

  // Both Key and account ready -> allow
  const allowed = decideAutoTrackerStart({
    apiKey: '  valid-als-key-123456  ',
    selectedOption: { uid: '1004567890123', platform: 'PC' },
    player: null,
    query: '',
    platform: 'PC',
  });
  assert.equal(allowed.allow, true);
  assert.equal(allowed.targetUid, '1004567890123');
  assert.equal(allowed.targetPlatform, 'PC');
  assert.equal(allowed.apiKey, 'valid-als-key-123456');
});

test('bindUidLocally validates numeric EA UID and preserves all existing user accounts', () => {
  const existing = [
    { uid: '9988776655', name: 'MyMain', platform: 'PC' as const, label: '大号' },
  ];

  const bad = bindUidLocally(existing, 'steam_nick', '测试');
  assert.equal(bad.ok, false);

  const added = bindUidLocally(existing, '1004567890123', '小号');
  assert.equal(added.ok, true);
  assert.equal(added.existed, false);
  assert.equal(added.players.length, 2);
  assert.equal(added.players[0].uid, '1004567890123');
  assert.equal(added.players[0].name, '小号');
  assert.deepEqual(added.players[1], existing[0]);

  // Idempotent on existing UID without mutating or deleting
  const dup = bindUidLocally(added.players as typeof existing, '1004567890123', '覆盖名');
  assert.equal(dup.ok, true);
  assert.equal(dup.existed, true);
  assert.equal(dup.players.length, 2);
  assert.equal(dup.players[0].name, '小号');
});

test('resolveHeirloomAccountGate distinguishes no-bound-accounts vs account-unselected vs ready', () => {
  const noAccounts = resolveHeirloomAccountGate(null, false);
  assert.equal(noAccounts.blocked, true);
  assert.equal(noAccounts.mode, 'no-bound-accounts');
  assert.match(noAccounts.description, /战绩与追分/);
  assert.doesNotMatch(noAccounts.description, /请在上方「记账账号」选择/);
  assert.equal(noAccounts.actionLabel, '前往「战绩与追分」绑定账号');

  const unselected = resolveHeirloomAccountGate(null, true);
  assert.equal(unselected.blocked, true);
  assert.equal(unselected.mode, 'account-unselected');
  assert.match(unselected.description, /请在上方「记账账号」选择/);

  const ready = resolveHeirloomAccountGate('PC:1004567890123', true);
  assert.equal(ready.blocked, false);
  assert.equal(ready.mode, 'ready');
});

test('navigateToStatsAccountBinding handles callback, simulated shell nav click, and missing nav failure', () => {
  // 1. Direct callback
  let callbackCalled = 0;
  assert.equal(
    navigateToStatsAccountBinding(() => {
      callbackCalled += 1;
    }),
    true,
  );
  assert.equal(callbackCalled, 1);

  // 2. Simulated DOM shell nav button click
  let clicked = 0;
  const fakeDoc = {
    querySelectorAll: () => [
      {
        textContent: '首页',
        getAttribute: () => null,
        click: () => {
          throw new Error('Should not click 首页');
        },
      },
      {
        textContent: '战绩与追分',
        getAttribute: () => '战绩与追分',
        click: () => {
          clicked += 1;
        },
      },
    ],
  };
  assert.equal(navigateToStatsAccountBinding(undefined, undefined, fakeDoc), true);
  assert.equal(clicked, 1);

  // 3. Missing nav target -> explicit toast & returns false
  const toasts: Array<{ msg: string; tone?: string }> = [];
  const emptyDoc = { querySelectorAll: () => [] };
  assert.equal(
    navigateToStatsAccountBinding(
      undefined,
      (msg, tone) => toasts.push({ msg, tone }),
      emptyDoc,
    ),
    false,
  );
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].msg, /战绩与追分/);
});

test('accessible persistent labels, non-empty tracker select, and guard contracts across all 4 owned files', () => {
  // AlsApiKeyGuide: persistent <label htmlFor={resolvedInputId}> + id={resolvedInputId} + inputRef
  assert.match(keyGuideTsx, /<label[\s\S]*htmlFor=\{resolvedInputId\}[\s\S]*ALS API Key/);
  assert.match(keyGuideTsx, /id=\{resolvedInputId\}[\s\S]*ref=\{inputRef\}/);

  // StatsTrackerPage: non-empty select option, persistent labels, progressive 3-step bar, start gate before bridge.startAutoTracker
  assert.match(statsTsx, /<label[\s\S]*htmlFor=\{trackerAccountSelectId\}[\s\S]*追分账号/);
  assert.match(statsTsx, /<option value="">暂无已绑定账号（请先搜索或绑定）<\/option>/);
  assert.match(statsTsx, /1\. 准备 Key/);
  assert.match(statsTsx, /2\. 搜索 \/ 绑定账号/);
  assert.match(statsTsx, /3\. 开启追分/);
  assert.match(statsTsx, /<label htmlFor=\{platformSelectId\}/);
  assert.match(statsTsx, /<label htmlFor=\{playerQueryInputId\}/);
  assert.match(statsTsx, /<label htmlFor=\{bindUidInputId\}/);
  assert.match(statsTsx, /<label htmlFor=\{bindLabelInputId\}/);

  const decidePos = statsTsx.indexOf('decideAutoTrackerStart(');
  const startCallPos = statsTsx.indexOf('bridge.startAutoTracker(');
  assert.ok(decidePos > 0 && startCallPos > decidePos, 'decideAutoTrackerStart must gate bridge.startAutoTracker');

  // MysteryToolsPage: clickable empty-state nav button, persistent labels, never mutates savedPlayers
  assert.match(toolsTsx, /尚未绑定记账账号/);
  assert.match(toolsTsx, /前往「战绩与追分」绑定账号/);
  assert.match(toolsTsx, /<label htmlFor=\{accountSelectId\}/);
  assert.match(toolsTsx, /<label htmlFor=\{mobileToolSelectId\}/);
  assert.doesNotMatch(toolsTsx, /saveSavedPlayers/);

  // HeirloomCounterCard: preserves read-only legacyDefaultCount notice + persistent labels
  assert.match(heirloomTsx, /legacyDefaultCount !== null/);
  assert.match(heirloomTsx, /<label htmlFor=\{packKindId\}/);
  assert.match(heirloomTsx, /<label htmlFor=\{manualNoteId\}/);
  assert.match(heirloomTsx, /<label htmlFor=\{baselineInputId\}/);
});
