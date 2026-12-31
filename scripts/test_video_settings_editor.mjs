import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NONAME_BASE_CONFIG, VIDEO_CONFIG_SCHEMA, VIDEO_PRESETS } from '../src/data/videoPresets.ts';
import { VIDEO_EDITOR_GROUP_NAMES, isAudioGammaLocked, resolveControlKind } from '../src/lib/videoSettingsEditor.ts';

test('VIDEO_CONFIG_SCHEMA covers all 5 groups and preserves exact non-boolean switch values', () => {
  assert.equal(VIDEO_CONFIG_SCHEMA.length, 29);
  const groupNames = new Set(VIDEO_EDITOR_GROUP_NAMES.map(g => g.name));
  for (const field of VIDEO_CONFIG_SCHEMA) {
    assert.ok(groupNames.has(field.group), `unexpected group ${field.group}`);
  }

  const byKey = new Map(VIDEO_CONFIG_SCHEMA.map(f => [f.key, f]));
  assert.deepEqual(byKey.get('setting.shadow_maxdynamic')?.options?.map(o => o.value), ['0', '4']);
  assert.deepEqual(byKey.get('setting.mat_antialias_mode')?.options?.map(o => o.value), ['0', '12']);
  assert.deepEqual(byKey.get('setting.r_decals')?.options?.map(o => o.value), ['0', '256']);

  // Verify total 66 preset options preserved
  const totalOptions = VIDEO_CONFIG_SCHEMA.reduce((acc, f) => acc + (f.options?.length ?? 0), 0);
  assert.equal(totalOptions, 66);
});

test('resolveControlKind routes known and custom values accurately without losing custom settings', () => {
  const byKey = new Map(VIDEO_CONFIG_SCHEMA.map(f => [f.key, f]));
  const decals = byKey.get('setting.r_decals');
  assert.equal(resolveControlKind(decals, '0'), 'switch');
  assert.equal(resolveControlKind(decals, '256'), 'switch');
  assert.equal(resolveControlKind(decals, '128'), 'select');
  assert.equal(resolveControlKind(decals, ''), 'select');

  const lod = byKey.get('setting.r_lod_switch_scale');
  assert.equal(resolveControlKind(lod, '0.600000'), 'segmented');
  assert.equal(resolveControlKind(lod, '0.500000'), 'select');

  const aniso = byKey.get('setting.mat_forceaniso');
  assert.equal(resolveControlKind(aniso, '16'), 'select');

  const width = byKey.get('setting.defaultres');
  assert.equal(resolveControlKind(width, '1920'), 'text');
});

test('isAudioGammaLocked protects gamma and volume only when preserveAudioGamma is active', () => {
  assert.equal(isAudioGammaLocked('setting.gamma', true), true);
  assert.equal(isAudioGammaLocked('setting.sound_volume', true), true);
  assert.equal(isAudioGammaLocked('setting.gamma', false), false);
  assert.equal(isAudioGammaLocked('setting.defaultres', true), false);
});

test('every built-in VIDEO_PRESETS entry maps cleanly onto schema options', () => {
  for (const preset of VIDEO_PRESETS) {
    for (const field of VIDEO_CONFIG_SCHEMA) {
      const v = preset.config[field.key] ?? NONAME_BASE_CONFIG[field.key];
      assert.ok(typeof v === 'string' && v.length > 0, `${preset.id} missing ${field.key}`);
      if (field.type !== 'text') {
        const matched = (field.options ?? []).some(o => o.value === v);
        assert.ok(matched, `${preset.id} value ${field.key}=${v} must exist in schema options`);
      }
    }
  }
});
