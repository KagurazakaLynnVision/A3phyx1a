import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url));
const css = read('src/index.css').toString();
const notices = read('THIRD_PARTY_NOTICES.md').toString();

test('the UI loads the verified upright variable font from the package', () => {
  const filename = 'source-sans-3-variable-upright.woff2';
  const font = read('public/fonts/' + filename);
  const blob = createHash('sha1').update('blob ' + font.length + '\0').update(font).digest('hex');
  assert.equal(blob, '96cc9fd06ceb275ec3d6103ad97c5647212c88c5');
  assert.match(css, /@font-face\s*\{[^}]*font-family: "Source Sans 3";[^}]*url\("\/fonts\/source-sans-3-variable-upright\.woff2"\)[^}]*font-weight: 200 900;[^}]*font-display: swap;/);
  assert.match(css, /--font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Source Sans 3"/);
  assert.doesNotMatch(css, /\bInter\b|url\(['"]?https?:/);
  assert.doesNotMatch(css, /font-feature-settings: "cv/);
  assert.doesNotMatch(css, /SF Pro|SFPro/i);
});

test('both bundled fonts carry their own OFL notices', () => {
  for (const name of ['Source-Sans-3', 'Source-Serif-4']) {
    const license = name + '-LICENSE.txt';
    assert.match(read('public/fonts/' + license).toString(), /SIL Open Font License, Version 1\.1/);
    assert.ok(notices.includes(license));
  }
  assert.match(notices, /3\.052R/);
});

test('shared type roles use the Tailwind scale and preserve Chinese spacing', () => {
  assert.match(css, /\.type-display\s*\{[^}]*font-size: var\(--text-2xl\);[^}]*line-height: var\(--leading-display\)/);
  assert.match(css, /--leading-display: 1\.25;/);
  assert.match(css, /\.type-title\s*\{[^}]*font-size: var\(--text-lg\)/);
  assert.match(css, /\.type-body\s*\{[^}]*font-size: var\(--text-sm\)/);
  assert.match(css, /\.type-caption[^{}]*\{[^}]*font-size: var\(--text-xs\)/);
  assert.match(css, /:lang\(zh\)\s*\{ letter-spacing: normal;/);
  assert.match(css, /::placeholder\s*\{[^}]*color: var\(--text-muted\)/);
});

test('precise values and optional metric serif retain separate roles', () => {
  assert.match(css, /--font-mono: [^;]*monospace;/);
  assert.match(css, /\.font-mono[^{}]*\{[^}]*font-variant-numeric: tabular-nums;/);
  assert.match(css, /font-family: "Metric Serif";[^}]*url\("\/fonts\/source-serif-4-latin-standard-normal.woff2"\)[^}]*unicode-range: U\+0025, U\+002B-003A, U\+2212;/);
  assert.match(css, /\[data-number-style="serif"\] \.metric-value\s*\{[^}]*font-family: "Metric Serif", var\(--font-sans\);[^}]*lining-nums tabular-nums;/);
});
