import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = process.cwd();
const COMPONENT_PATH = path.join(ROOT, 'src/components/DisplayColorStudio.tsx');
const SOURCE = fs.readFileSync(COMPONENT_PATH, 'utf8');

function loadResolveNisGateState() {
  const match = SOURCE.match(
    /export type NisGateMode[\s\S]*?(?=\nexport function DisplayColorStudio\b)/,
  );
  assert.ok(match, 'DisplayColorStudio.tsx 必须导出 resolveNisGateState 及其类型定义');
  const stubbed = `type NvidiaStatus = { inspectorAvailable: boolean };\n${match[0]}`;
  const transpiled = ts.transpileModule(stubbed, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const modExports: Record<string, unknown> = {};
  const fn = new Function('exports', transpiled.outputText);
  fn(modExports);
  const resolveNisGateState = modExports.resolveNisGateState as (input: {
    isTauriEnv: boolean;
    statusLoaded: boolean;
    status: { inspectorAvailable: boolean } | null;
    statusError: string;
    colorFilterEnabled: boolean;
    sharpness: number;
  }) => {
    mode: string;
    badgeLabel: string;
    detail: string;
    canApplyNative: boolean;
    canDisableNative: boolean;
    showApplyButton: boolean;
    exportLevel: number;
    exportLabel: string;
  };
  assert.equal(typeof resolveNisGateState, 'function');
  return resolveNisGateState;
}

const resolveNisGateState = loadResolveNisGateState();

test('1. 网页预览模式下禁用原生写入与关闭，且保留手动导出语义', () => {
  for (const colorFilterEnabled of [false, true]) {
    for (const sharpness of [0, 40]) {
      const state = resolveNisGateState({
        isTauriEnv: false,
        statusLoaded: true,
        status: { inspectorAvailable: true },
        statusError: '',
        colorFilterEnabled,
        sharpness,
      });
      assert.equal(state.mode, 'preview');
      assert.equal(state.canApplyNative, false);
      assert.equal(state.canDisableNative, false);
      assert.match(state.badgeLabel, /网页预览/);
      assert.match(state.detail, /不会修改真实显卡/);
      assert.equal(state.exportLevel, colorFilterEnabled ? sharpness : 0);
      assert.equal(
        state.exportLabel,
        colorFilterEnabled && sharpness > 0 ? '导出锐化 .nip' : '导出关闭锐化 .nip',
      );
    }
  }
});

test('2. Tauri 加载中、读取失败与未通过校验状态下均禁用原生写入与关闭', () => {
  const loading = resolveNisGateState({
    isTauriEnv: true,
    statusLoaded: false,
    status: null,
    statusError: '',
    colorFilterEnabled: true,
    sharpness: 40,
  });
  assert.equal(loading.mode, 'loading');
  assert.equal(loading.canApplyNative, false);
  assert.equal(loading.canDisableNative, false);
  assert.equal(loading.exportLevel, 40);

  const err = resolveNisGateState({
    isTauriEnv: true,
    statusLoaded: true,
    status: null,
    statusError: 'IPC timeout',
    colorFilterEnabled: true,
    sharpness: 40,
  });
  assert.equal(err.mode, 'error');
  assert.equal(err.canApplyNative, false);
  assert.equal(err.canDisableNative, false);
  assert.match(err.detail, /IPC timeout/);

  const unverified = resolveNisGateState({
    isTauriEnv: true,
    statusLoaded: true,
    status: { inspectorAvailable: false },
    statusError: '',
    colorFilterEnabled: true,
    sharpness: 40,
  });
  assert.equal(unverified.mode, 'unverified');
  assert.equal(unverified.canApplyNative, false);
  assert.equal(unverified.canDisableNative, false);
  assert.match(unverified.detail, /SHA-256/);
});

test('3. Tauri 已通过校验时区分启用与关闭语义', () => {
  const flagOffSharp40 = resolveNisGateState({
    isTauriEnv: true,
    statusLoaded: true,
    status: { inspectorAvailable: true },
    statusError: '',
    colorFilterEnabled: false,
    sharpness: 40,
  });
  assert.equal(flagOffSharp40.mode, 'ready');
  assert.equal(flagOffSharp40.showApplyButton, false);
  assert.equal(flagOffSharp40.canApplyNative, false);
  assert.equal(flagOffSharp40.canDisableNative, true);
  assert.equal(flagOffSharp40.exportLevel, 0);
  assert.equal(flagOffSharp40.exportLabel, '导出关闭锐化 .nip');

  const flagOnSharp0 = resolveNisGateState({
    isTauriEnv: true,
    statusLoaded: true,
    status: { inspectorAvailable: true },
    statusError: '',
    colorFilterEnabled: true,
    sharpness: 0,
  });
  assert.equal(flagOnSharp0.mode, 'ready');
  assert.equal(flagOnSharp0.showApplyButton, false, '锐利度为 0 时不应重复渲染第二个关闭按钮');
  assert.equal(flagOnSharp0.canApplyNative, false);
  assert.equal(flagOnSharp0.canDisableNative, true);
  assert.equal(flagOnSharp0.exportLevel, 0);

  const flagOnSharp40 = resolveNisGateState({
    isTauriEnv: true,
    statusLoaded: true,
    status: { inspectorAvailable: true },
    statusError: '',
    colorFilterEnabled: true,
    sharpness: 40,
  });
  assert.equal(flagOnSharp40.mode, 'ready');
  assert.equal(flagOnSharp40.showApplyButton, true);
  assert.equal(flagOnSharp40.canApplyNative, true);
  assert.equal(flagOnSharp40.canDisableNative, true);
  assert.equal(flagOnSharp40.exportLevel, 40);
  assert.equal(flagOnSharp40.exportLabel, '导出锐化 .nip');
});

test('4. DisplayColorStudio.tsx 保持关键门控与契约不回退', () => {
  assert.match(SOURCE, /isFeatureEnabled\('displayColorFilter'\)/);
  assert.match(SOURCE, /isTauri\(\)/);
  assert.match(SOURCE, /bridge\.getNvidiaStatus\(\)/);
  assert.match(SOURCE, /disabled=\{sharpBusy \|\| !nisGate\.canApplyNative\}/);
  assert.match(SOURCE, /disabled=\{sharpBusy \|\| !nisGate\.canDisableNative\}/);
  assert.match(SOURCE, /if \(!nisGate\.canApplyNative\)/);
  assert.match(SOURCE, /if \(!nisGate\.canDisableNative\)/);
  assert.match(SOURCE, /downloadNip\(`ApexLegends_NIS_\$\{level\}\.nip`/);
});
