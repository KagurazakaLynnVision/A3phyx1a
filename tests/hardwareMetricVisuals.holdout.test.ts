import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { rankWindow } from '../src/lib/rankWindow.ts';
import { resolveBatteryLevelState } from '../src/data/mouseBattery.ts';

type MetricVisualsModule = {
  TickRing: (props: { percent: number; label: string }) => React.ReactElement;
  ResultGrid: (props: { deltas: number[] }) => React.ReactElement;
  BatteryLevel: (props: { percent?: number | null; color?: string }) => React.ReactElement;
};

async function loadMetricVisuals(): Promise<MetricVisualsModule> {
  const sourcePath = new URL('../src/components/MetricVisuals.tsx', import.meta.url);
  const rawTsx = readFileSync(sourcePath, 'utf8');
  // Strip CSS side-effect import and inject already-resolved modules for pure offline Node SSR testing.
  const stripped = rawTsx
    .replace(/import\s+['"]\.\/MetricVisuals\.css['"];?\s*/g, '')
    .replace(/import\s+\{\s*resolveBatteryLevelState\s*\}\s+from\s+['"]\.\.\/data\/mouseBattery['"];?/, 'const resolveBatteryLevelState = globalThis.__HOLDOUT_BATTERY__;')
    .replace(
      /import\s+\{\s*rankWindow\s*\}\s+from\s+['"]\.\.\/lib\/rankWindow['"];?/,
      'const rankWindow = globalThis.__HOLDOUT_RANK_WINDOW__;',
    )
    .replace(
      /import\s+\{\s*useId\s*\}\s+from\s+['"]react['"];?/,
      'const { useId } = globalThis.__HOLDOUT_REACT__;',
    );

  const transpiled = ts.transpileModule(stripped, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
    },
  });

  (globalThis as Record<string, unknown>).__HOLDOUT_REACT__ = React;
  (globalThis as Record<string, unknown>).__HOLDOUT_RANK_WINDOW__ = rankWindow;
  (globalThis as Record<string, unknown>).__HOLDOUT_BATTERY__ = resolveBatteryLevelState;

  const moduleBody = `const React = globalThis.__HOLDOUT_REACT__;\n${transpiled.outputText}`;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(moduleBody, 'utf8').toString('base64')}`;
  return (await import(dataUrl)) as MetricVisualsModule;
}

const visualsPromise = loadMetricVisuals();
const cssSource = readFileSync(new URL('../src/components/MetricVisuals.css', import.meta.url), 'utf8');

test('BatteryLevel: invalid values are unknown, genuine zero stays zero and valid samples retain the meter', async () => {
  const { BatteryLevel } = await visualsPromise;
  for (const invalid of [NaN, Infinity, -Infinity, -15, 135, null, undefined]) {
    const html = renderToStaticMarkup(React.createElement(BatteryLevel, {percent: invalid}));
    assert.doesNotMatch(html, /NaN|Infinity|aria-valuenow|width:|<svg\b/i);
    assert.match(html, /role="img"/);
    assert.match(html, /aria-label="鼠标电量：未知"/);
    assert.match(html, /data-unknown="true"/);
  }
  for (const value of [0, 62, 100]) {
    const html = renderToStaticMarkup(React.createElement(BatteryLevel, {percent:value}));
    assert.match(html, /role="meter"/);
    assert.match(html, new RegExp('aria-valuenow="' + value + '"'));
    assert.match(html, new RegExp('width:' + value + '%'));
    assert.match(html, /data-unknown="false"/);
  }
  assert.match(renderToStaticMarkup(React.createElement(BatteryLevel, {percent:62})), /<svg\b/);
});

test('TickRing: non-finite values render safe placeholder with 0 ticks, and out-of-range values clamp displayed percent', async () => {
  const { TickRing } = await visualsPromise;

  for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const html = renderToStaticMarkup(React.createElement(TickRing, { percent: invalid, label: '保底进度' }));
    assert.doesNotMatch(html, /NaN|Infinity/i, `unexpected non-finite text for ${String(invalid)}: ${html}`);
    assert.equal((html.match(/tick-filled/g) ?? []).length, 0, `expected 0 filled ticks for ${String(invalid)}`);
    assert.match(html, /<strong>--<\/strong>/, `expected placeholder -- for ${String(invalid)}, got: ${html}`);
  }

  const underHtml = renderToStaticMarkup(React.createElement(TickRing, { percent: -12, label: '正分率' }));
  assert.match(underHtml, /<strong>0<small>%<\/small><\/strong>/);
  assert.equal((underHtml.match(/tick-filled/g) ?? []).length, 0);

  const overHtml = renderToStaticMarkup(React.createElement(TickRing, { percent: 128, label: '正分率' }));
  assert.match(overHtml, /<strong>100<small>%<\/small><\/strong>/);
  assert.equal((overHtml.match(/tick-filled/g) ?? []).length, 60);

  const normalHtml = renderToStaticMarkup(React.createElement(TickRing, { percent: 50, label: '正分率' }));
  assert.match(normalHtml, /<strong>50<small>%<\/small><\/strong>/);
  assert.equal((normalHtml.match(/tick-filled/g) ?? []).length, 30);
});

test('ResultGrid: ignores NaN/Infinity samples without poisoning opacity or counts, and renders empty state on empty/all-invalid samples', async () => {
  const { ResultGrid } = await visualsPromise;

  // Mixed valid + corrupted samples
  const mixedHtml = renderToStaticMarkup(
    React.createElement(ResultGrid, { deltas: [40, -20, Number.NaN, Number.POSITIVE_INFINITY] }),
  );
  assert.doesNotMatch(mixedHtml, /NaN|Infinity/i, `corrupted sample leaked into markup: ${mixedHtml}`);
  assert.equal((mixedHtml.match(/<i\b/g) ?? []).length, 2, 'only finite samples should render cells');
  assert.match(mixedHtml, /正分 <b>1<\/b>/);
  assert.match(mixedHtml, /负分 <b>1<\/b>/);
  assert.doesNotMatch(mixedHtml, /持平/, 'NaN must not be miscounted as even');

  // Empty sample and all-invalid sample
  for (const emptyLike of [[], [Number.NaN, Number.NEGATIVE_INFINITY]]) {
    const html = renderToStaticMarkup(React.createElement(ResultGrid, { deltas: emptyLike }));
    assert.doesNotMatch(html, /NaN|Infinity/i);
    assert.match(html, /class="result-empty"/, `expected empty state for ${JSON.stringify(emptyLike)}, got: ${html}`);
  }
  assert.match(cssSource, /\.result-empty\b/, 'MetricVisuals.css must define .result-empty styling');

  // Normal samples remain backward-compatible
  const normalHtml = renderToStaticMarkup(React.createElement(ResultGrid, { deltas: [25, -10, 0] }));
  assert.equal((normalHtml.match(/<i\b/g) ?? []).length, 3);
  assert.match(normalHtml, /正分 <b>1<\/b>/);
  assert.match(normalHtml, /负分 <b>1<\/b>/);
  assert.match(normalHtml, /持平 <b>1<\/b>/);
});
