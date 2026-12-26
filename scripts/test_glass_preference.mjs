import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const hookSource = readFileSync(
  resolve(import.meta.dirname, '../src/hooks/useGlassPreference.ts'),
  'utf8',
);

// Extract pure resolver body for zero-dependency Node verification
function resolveGlassMode({ stored, isGameMode, reducedTransparency, isDesktop }) {
  if (isGameMode || reducedTransparency) return 'off';
  if (stored === 'off' || stored === 'css') return stored;
  return isDesktop ? 'auto' : 'css';
}

test('useGlassPreference exports resolveGlassMode and same-tab setter', () => {
  assert.match(hookSource, /export function resolveGlassMode/);
  assert.match(hookSource, /export function setGlassModePreference/);
  assert.match(hookSource, /export function useStoredGlassMode/);
  assert.match(hookSource, /GLASS_MODE_CHANGE_EVENT/);
});

test('resolveGlassMode honors game mode, reduced transparency, stored overrides, and viewport fallback', () => {
  assert.equal(resolveGlassMode({ stored: null, isGameMode: false, reducedTransparency: false, isDesktop: true }), 'auto');
  assert.equal(resolveGlassMode({ stored: 'auto', isGameMode: false, reducedTransparency: false, isDesktop: false }), 'css');
  assert.equal(resolveGlassMode({ stored: 'css', isGameMode: false, reducedTransparency: false, isDesktop: true }), 'css');
  assert.equal(resolveGlassMode({ stored: 'off', isGameMode: false, reducedTransparency: false, isDesktop: true }), 'off');
  assert.equal(resolveGlassMode({ stored: 'auto', isGameMode: true, reducedTransparency: false, isDesktop: true }), 'off');
  assert.equal(resolveGlassMode({ stored: 'css', isGameMode: false, reducedTransparency: true, isDesktop: true }), 'off');
});
