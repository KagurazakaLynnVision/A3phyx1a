import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = path.resolve(import.meta.dirname, '..');
const libRs = fs.readFileSync(path.join(rootDir, 'src-tauri', 'src', 'lib.rs'), 'utf8');
const mainRs = fs.readFileSync(path.join(rootDir, 'src-tauri', 'src', 'main.rs'), 'utf8');
const hooksNsh = fs.readFileSync(path.join(rootDir, 'src-tauri', 'windows', 'hooks.nsh'), 'utf8');

function simulateNsisPreUninstall(opts: { binaryExists: boolean; execOutput: string }) {
  if (!opts.binaryExists) {
    return { proceeded: false, reason: 'missing_binary', exitCode: null };
  }
  const popped = opts.execOutput;
  if (popped !== '0') {
    return { proceeded: false, reason: 'restore_failed', exitCode: popped };
  }
  return { proceeded: true, reason: 'ok', exitCode: '0' };
}

test('1. lib.rs maybe_run_cli_restore 返回 Option<i32> 并区分干净/异常/错误退出码', () => {
  assert.match(libRs, /pub fn maybe_run_cli_restore\(\) -> Option<i32>/);
  assert.match(libRs, /fn cli_restore_exit_code\(/);
  assert.match(libRs, /if report\.has_issues[\s\S]*?1[\s\S]*?else[\s\S]*?0/);
  assert.match(libRs, /Err\(err\)[\s\S]*?2/);
  assert.match(libRs, /mod cli_restore_tests/);
});

test('2. main.rs 保留 product-host 限制并在 --restore 时以对应退出码退出而不启动 GUI', () => {
  assert.match(mainRs, /#\[cfg\(feature = "product-host"\)\]/);
  assert.match(mainRs, /Internal QA requires --product-host alone\./);
  assert.match(mainRs, /if let Some\(code\) = apex_studio_lib::maybe_run_cli_restore\(\)/);
  assert.match(mainRs, /std::process::exit\(code\);/);
  assert.equal(mainRs.includes('if apex_studio_lib::maybe_run_cli_restore() {\n        return;'), false);
});

test('3. hooks.nsh 先关闭主程序，缺失二进制与非 0/error/timeout 退出码均 Pop 并 Abort', () => {
  const checkPos = hooksNsh.indexOf('CheckIfAppIsRunning');
  const existsPos = hooksNsh.indexOf('IfFileExists "$INSTDIR\\${MAINBINARYNAME}.exe" +3 0');
  const execPos = hooksNsh.indexOf('nsExec::ExecToLog');
  const popPos = hooksNsh.indexOf('Pop $0');
  const cmpPos = hooksNsh.indexOf('StrCmp $0 "0" +4 0');

  assert.ok(checkPos >= 0, '缺少 CheckIfAppIsRunning');
  assert.ok(existsPos > checkPos, 'IfFileExists 必须在 CheckIfAppIsRunning 之后');
  assert.ok(execPos > existsPos, 'ExecToLog 必须在 IfFileExists 之后');
  assert.ok(popPos > execPos, 'Pop $0 必须在 ExecToLog 之后');
  assert.ok(cmpPos > popPos, 'StrCmp 必须在 Pop $0 之后');

  assert.equal((hooksNsh.match(/\/SD IDOK/g) ?? []).length, 2, '静默卸载不能阻塞等待弹窗');
  assert.ok(hooksNsh.includes('Push $0'), '保留调用者 $0 寄存器');
  const aborts = hooksNsh.match(/\bAbort\b/g) ?? [];
  assert.equal(aborts.length, 2, '缺失二进制与恢复失败两处分支都必须 Abort');

  assert.deepEqual(simulateNsisPreUninstall({ binaryExists: true, execOutput: '0' }), {
    proceeded: true,
    reason: 'ok',
    exitCode: '0',
  });
  for (const code of ['1', '2', 'error', 'timeout', '']) {
    assert.deepEqual(simulateNsisPreUninstall({ binaryExists: true, execOutput: code }), {
      proceeded: false,
      reason: 'restore_failed',
      exitCode: code,
    });
  }
  assert.deepEqual(simulateNsisPreUninstall({ binaryExists: false, execOutput: '0' }), {
    proceeded: false,
    reason: 'missing_binary',
    exitCode: null,
  });
});
