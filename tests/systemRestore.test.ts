import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = path.resolve(import.meta.dirname, '..');

test('1. 存在系统原始值持久化与启动恢复模块 system_restore.rs，且覆盖 4 类设置与损坏保护', () => {
  const restoreRs = path.join(rootDir, 'src-tauri', 'src', 'system_restore.rs');
  assert.equal(fs.existsSync(restoreRs), true, '缺少 src-tauri/src/system_restore.rs');
  const src = fs.readFileSync(restoreRs, 'utf8');
  for (const token of [
    'dvc_displays',
    'mic_volumes',
    'default_recording_device',
    'apo_configs',
    'StateFileError::Corrupted',
    'SingleInstanceGuard',
    'run_headless_restore',
  ]) {
    assert.ok(src.includes(token), `system_restore.rs 缺少关键实现标识：${token}`);
  }
});

test('2. main.rs 支持 --restore 参数，lib.rs 接入单实例互斥与启动自动恢复', () => {
  const mainRs = fs.readFileSync(path.join(rootDir, 'src-tauri', 'src', 'main.rs'), 'utf8');
  assert.ok(mainRs.includes('--restore') || mainRs.includes('is_restore_cli_arg'), 'main.rs 未处理 --restore 卸载还原参数');

  const libRs = fs.readFileSync(path.join(rootDir, 'src-tauri', 'src', 'lib.rs'), 'utf8');
  assert.ok(libRs.includes('mod system_restore;'), 'lib.rs 未声明 mod system_restore');
  assert.ok(libRs.includes('SingleInstanceGuard'), 'lib.rs 未启用单实例锁');
  assert.ok(libRs.includes('get_system_restore_report'), 'lib.rs 未注册 get_system_restore_report 命令');
});

test('3. tauri.conf.json 仅打 NSIS 且配置 installerHooks：先 CheckIfAppIsRunning 再 --restore', () => {
  const conf = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'src-tauri', 'tauri.conf.json'), 'utf8')
  );
  assert.deepEqual(conf.bundle?.targets, ['nsis'], 'bundle.targets 应仅包含 nsis');
  const hooksRel = conf.bundle?.windows?.nsis?.installerHooks;
  assert.equal(typeof hooksRel, 'string', '缺少 bundle.windows.nsis.installerHooks 配置');

  const hooksPath = path.resolve(rootDir, 'src-tauri', hooksRel);
  assert.equal(fs.existsSync(hooksPath), true, `hooks 文件不存在：${hooksPath}`);
  const hooksContent = fs.readFileSync(hooksPath, 'utf8');
  assert.ok(hooksContent.includes('NSIS_HOOK_PREUNINSTALL'), 'hooks.nsh 缺少 NSIS_HOOK_PREUNINSTALL');
  const checkPos = hooksContent.indexOf('CheckIfAppIsRunning');
  const restorePos = hooksContent.indexOf('--restore');
  assert.ok(checkPos >= 0, 'hooks.nsh 未在 --restore 之前调用 CheckIfAppIsRunning');
  assert.ok(restorePos > checkPos, 'hooks.nsh 必须先调用 CheckIfAppIsRunning 关闭主程序，再执行 --restore');
});

test('4. display_filter.rs 与 mic.rs 在修改系统前落盘原始值，且 DVC 使用稳定显示器标识', () => {
  const dfRs = fs.readFileSync(path.join(rootDir, 'src-tauri', 'src', 'display_filter.rs'), 'utf8');
  assert.ok(dfRs.includes('record_dvc_originals'), 'display_filter.rs 未在改 DVC 前落盘原始值');

  const nvapiRs = fs.readFileSync(path.join(rootDir, 'src-tauri', 'src', 'nvapi_dvc.rs'), 'utf8');
  assert.ok(nvapiRs.includes('EnumDisplayDevicesW'), 'nvapi_dvc.rs 应使用 EnumDisplayDevicesW 获取稳定显示器 PnP 标识');
  assert.ok(nvapiRs.includes('match_dvc_display_target'), 'nvapi_dvc.rs 缺少严格显示器标识匹配函数 match_dvc_display_target');

  const micRs = fs.readFileSync(path.join(rootDir, 'src-tauri', 'src', 'mic.rs'), 'utf8');
  assert.ok(micRs.includes('record_mic_volume_originals'), 'mic.rs 未在改麦克风音量前落盘原始值');
  assert.ok(micRs.includes('record_default_recording_device'), 'mic.rs 未在切默认录音设备前落盘原始值');
  assert.ok(micRs.includes('record_apo_config'), 'mic.rs 未在写 Equalizer APO 前落盘记录');
});
