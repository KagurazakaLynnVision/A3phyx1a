import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();

test('1. 集中开关文件 feature-flags.json 存在且 4 项高危功能默认全为 false', () => {
  const flagPath = path.join(ROOT, 'feature-flags.json');
  assert.equal(fs.existsSync(flagPath), true, 'feature-flags.json 必须存在');
  const raw = JSON.parse(fs.readFileSync(flagPath, 'utf8'));
  assert.equal(raw.displayColorFilter, false);
  assert.equal(raw.displayResolutionSwitch, false);
  assert.equal(raw.micGainAndApo, false);
  assert.equal(raw.systemTweaksAndRegistry, false);
});

test('2. 前端开关模块 isFeatureEnabled 默认全关且 assertFeatureEnabled 抛出明确错误', async () => {
  const modPath = path.join(ROOT, 'src/config/featureFlags.ts');
  assert.equal(fs.existsSync(modPath), true, 'src/config/featureFlags.ts 必须存在');
  const mod = await import(pathToFileURL(modPath).href);
  for (const key of [
    'displayColorFilter',
    'displayResolutionSwitch',
    'micGainAndApo',
    'systemTweaksAndRegistry',
  ] as const) {
    assert.equal(mod.isFeatureEnabled(key), false, `${key} 必须默认关闭`);
    assert.throws(
      () => mod.assertFeatureEnabled(key),
      (err: unknown) => err instanceof Error && err.message.length > 0,
      `${key} 关闭时 assertFeatureEnabled 必须抛错`,
    );
  }
});

test('3. 后端存在集中开关模块 feature_flags.rs 且在 lib.rs 与 system_tweaks.rs 中拦截全部写入命令但放行还原命令', () => {
  const ffPath = path.join(ROOT, 'src-tauri/src/feature_flags.rs');
  assert.equal(fs.existsSync(ffPath), true, 'src-tauri/src/feature_flags.rs 必须存在');
  const libRs = fs.readFileSync(path.join(ROOT, 'src-tauri/src/lib.rs'), 'utf8');
  const tweaksRs = fs.readFileSync(path.join(ROOT, 'src-tauri/src/system_tweaks.rs'), 'utf8');

  assert.match(libRs, /mod feature_flags;/);
  assert.match(libRs, /GatedFeature::DisplayColorFilter/);
  assert.match(libRs, /GatedFeature::DisplayResolutionSwitch/);
  assert.match(libRs, /GatedFeature::MicGainAndApo/);
  assert.match(tweaksRs, /GatedFeature::SystemTweaksAndRegistry/);

  // 确认还原命令不被 require_enabled 拦截
  const restoreBlock = tweaksRs.match(/pub fn restore_safe_system_tweaks[\s\S]*?\n\}/)?.[0] ?? '';
  assert.ok(restoreBlock.length > 0, 'restore_safe_system_tweaks 必须存在');
  assert.equal(restoreBlock.includes('require_enabled'), false, 'restore 命令不能被开关拦截');
});

test('4. 前端 tauriBridge 与自动应用路径均接入开关拦截', () => {
  const bridgeTs = fs.readFileSync(path.join(ROOT, 'src/lib/tauriBridge.ts'), 'utf8');
  const bolinTs = fs.readFileSync(path.join(ROOT, 'src/lib/bolinSession.ts'), 'utf8');
  const autoResTsx = fs.readFileSync(path.join(ROOT, 'src/components/AutoResolutionCard.tsx'), 'utf8');
  const colorTsx = fs.readFileSync(path.join(ROOT, 'src/components/DisplayColorStudio.tsx'), 'utf8');

  assert.match(bridgeTs, /assertFeatureEnabled\('displayColorFilter'\)/);
  assert.match(bridgeTs, /assertFeatureEnabled\('displayResolutionSwitch'\)/);
  assert.match(bridgeTs, /assertFeatureEnabled\('micGainAndApo'\)/);
  assert.match(bridgeTs, /assertFeatureEnabled\('systemTweaksAndRegistry'\)/);
  assert.match(bolinTs, /isFeatureEnabled\('micGainAndApo'\)/);
  assert.match(autoResTsx, /isFeatureEnabled\('displayResolutionSwitch'\)/);
  assert.match(colorTsx, /isFeatureEnabled\('displayColorFilter'\)/);
});
