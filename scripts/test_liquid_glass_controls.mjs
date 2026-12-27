import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clampSliderValue, sliderPercent } from '../src/components/liquid-glass/sliderMath.ts';

test('clampSliderValue clamps to bounds, snaps to decimal/integer steps, and guards non-finite inputs', () => {
  assert.equal(clampSliderValue(150, 0, 100, 1), 100);
  assert.equal(clampSliderValue(-10, 0, 100, 1), 0);
  assert.equal(clampSliderValue(0.34, 0, 1, 0.05), 0.35);
  assert.equal(clampSliderValue(Number.NaN, 10, 50, 5), 10);
  assert.equal(clampSliderValue(32, 50, 10, 5), 30);
});

test('sliderPercent returns bounded percentages and handles zero-width ranges', () => {
  assert.equal(sliderPercent(50, 0, 100), 50);
  assert.equal(sliderPercent(-5, 0, 100), 0);
  assert.equal(sliderPercent(200, 0, 100), 100);
  assert.equal(sliderPercent(10, 10, 10), 0);
});

test('liquid-glass barrel exports all interactive WebGL2 controls', () => {
  const indexSrc = readFileSync(new URL('../src/components/liquid-glass/index.ts', import.meta.url), 'utf8');
  for (const symbol of ['GlassButton', 'GlassSwitch', 'GlassTabs', 'GlassSlider', 'GlassCard', 'GlassBadge', 'GlassLayer']) {
    assert.match(indexSrc, new RegExp(`\\b${symbol}\\b`), `missing export ${symbol}`);
  }
});
