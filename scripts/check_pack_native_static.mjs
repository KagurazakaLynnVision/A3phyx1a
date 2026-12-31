#!/usr/bin/env node
/**
 * Offline static verification for the Windows pack native CI gate.
 * Zero external dependencies, zero network, zero cargo/npm/curl execution.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function readUtf8(relPath) {
  const full = path.join(REPO_ROOT, relPath);
  assert.ok(fs.existsSync(full), `Missing expected file: ${relPath}`);
  return fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
}

function stripCSharpStringsAndComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = i + 1 < n ? src[i + 1] : '';
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === '@' && next === '"') {
      out += '""';
      i += 2;
      while (i < n) {
        if (src[i] === '"' && src[i + 1] === '"') {
          i += 2;
          continue;
        }
        if (src[i] === '"') {
          i++;
          break;
        }
        if (src[i] === '\n') out += '\n';
        i++;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += quote + quote;
      i++;
      while (i < n) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i++;
          break;
        }
        if (src[i] === '\n') out += '\n';
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function checkBalancedDelimiters(code, label) {
  const stack = [];
  const pairs = { '{': '}', '(': ')', '[': ']' };
  const closing = new Set(['}', ')', ']']);
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (pairs[ch]) {
      stack.push(pairs[ch]);
    } else if (closing.has(ch)) {
      const expected = stack.pop();
      assert.equal(ch, expected, `${label}: unmatched '${ch}' (expected '${expected ?? 'none'}')`);
    }
  }
  assert.equal(stack.length, 0, `${label}: unclosed delimiters remaining: ${stack.join('')}`);
}

function checkCSharp5Compatibility(src, label) {
  const stripped = stripCSharpStringsAndComments(src);
  checkBalancedDelimiters(stripped, label);
  const violations = [];
  if (/\?\.|\?\[/.test(stripped)) violations.push('C# 6+ null-conditional operator (?. / ?[)');
  if (/\bnameof\s*\(/.test(stripped)) violations.push('C# 6+ nameof(...)');
  if (/\bout\s+var\b/.test(stripped)) {
    violations.push('C# 7+ inline out var declaration');
  }
  if (/\.[A-Za-z_][A-Za-z0-9_]*\s*\([^;{}]*\bout\s+(int|uint|long|ulong|bool|string|object|IntPtr|ushort|byte|float|double)\s+[A-Za-z_]/.test(stripped)) {
    violations.push('C# 7+ inline out variable declaration in call');
  }
  if (/\busing\s+var\b/.test(stripped)) violations.push('C# 8+ using var declaration');
  if (/(^|[^A-Za-z0-9_])\$"/.test(src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, ''))) {
    violations.push('C# 6+ interpolated string ($"...")');
  }
  if (/^'@/m.test(src)) violations.push("line starting with '@ breaks PowerShell @'...'@ here-string");
  return violations;
}

function stripPowerShellStringsAndComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = i + 1 < n ? src[i + 1] : '';
    if (ch === '<' && next === '#') {
      i += 2;
      while (i < n && !(src[i] === '#' && src[i + 1] === '>')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === '#') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '@' && (next === '"' || next === "'") && (i + 2 < n && src[i + 2] === '\n')) {
      const q = next;
      const closeMarker = `\n${q}@`;
      const endIdx = src.indexOf(closeMarker, i + 2);
      assert.notEqual(endIdx, -1, `Unterminated PowerShell here-string @${q}...${q}@`);
      out += '""';
      i = endIdx + closeMarker.length;
      continue;
    }
    if (ch === "'") {
      out += "''";
      i++;
      while (i < n) {
        if (src[i] === "'" && src[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (src[i] === "'") {
          i++;
          break;
        }
        if (src[i] === '\n') out += '\n';
        i++;
      }
      continue;
    }
    if (ch === '"') {
      out += '""';
      i++;
      while (i < n) {
        if (src[i] === '`') {
          i += 2;
          continue;
        }
        if (src[i] === '"' && src[i + 1] === '"') {
          i += 2;
          continue;
        }
        if (src[i] === '"') {
          i++;
          break;
        }
        if (src[i] === '\n') out += '\n';
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function checkWorkflowStatic(yml) {
  const issues = [];
  if (/\t/.test(yml)) issues.push('YAML contains tab characters');
  if (!/^name:\s*Windows CI$/m.test(yml)) issues.push('Missing Windows CI workflow name');
  if (!/runs-on:\s*windows-latest/.test(yml)) issues.push('Missing runs-on: windows-latest');
  if (/runs-on:\s*(ubuntu|macos)/i.test(yml)) issues.push('Workflow must remain Windows-only');
  if (!/permissions:\n\s+contents:\s*read/.test(yml)) issues.push('Missing read-only permissions (contents: read)');
  if (/:\s*write\b/.test(yml)) issues.push('Workflow must not request any write permission');
  if (!/cargo check --manifest-path src-tauri\/Cargo\.toml --all-targets/.test(yml)) {
    issues.push('Missing cargo check --manifest-path src-tauri/Cargo.toml --all-targets');
  }
  if (!/cargo test --manifest-path src-tauri\/Cargo\.toml/.test(yml)) {
    issues.push('Missing existing cargo test --manifest-path src-tauri/Cargo.toml');
  }
  if (!/shell:\s*powershell\b/.test(yml)) {
    issues.push('Native helper verification step must use Windows PowerShell (shell: powershell)');
  }
  if (!/powershell\.exe[^\n]*verify_pack_native_windows\.ps1[^\n]*-SelfTestFailureDetection/.test(yml)) {
    issues.push('Missing powershell.exe invocation of scripts/verify_pack_native_windows.ps1 -SelfTestFailureDetection');
  }
  if (/\b(curl|wget|Invoke-WebRequest|Invoke-RestMethod|gh release|git push)\b/i.test(yml)) {
    issues.push('Workflow must not perform network downloads, uploads, or publishing');
  }
  return issues;
}

function runChecks() {
  const passed = [];

  // 1. Workflow checks
  const windowsCi = readUtf8('.github/workflows/windows-ci.yml');
  const wfIssues = checkWorkflowStatic(windowsCi);
  assert.deepEqual(wfIssues, [], `windows-ci.yml issues: ${wfIssues.join('; ')}`);
  assert.ok(fs.existsSync(path.join(REPO_ROOT, '.github/workflows/ci.yml')), 'ci.yml should remain present');
  assert.ok(fs.existsSync(path.join(REPO_ROOT, '.github/workflows/build-windows.yml')), 'build-windows.yml should remain present');
  passed.push('windows-ci.yml (Windows-only, read-only permissions, cargo check --all-targets, cargo test, PS 5.1 gate)');

  // 2. Rust target files & Cargo/lib wiring
  const cargoToml = readUtf8('src-tauri/Cargo.toml');
  assert.match(cargoToml, /\[target\.'cfg\(windows\)'\.dependencies\][\s\S]*winreg\s*=/, 'winreg must be declared for Windows target');
  const libRs = readUtf8('src-tauri/src/lib.rs');
  assert.match(libRs, /^mod pack_capture;/m, 'lib.rs must declare mod pack_capture');
  assert.match(libRs, /^mod pack_ledger;/m, 'lib.rs must declare mod pack_ledger');
  const micRs = readUtf8('src-tauri/src/mic.rs');
  assert.match(
    micRs,
    /#\[cfg\(windows\)\]\s*pub\(crate\)\s+fn\s+audio_ps_command\(cs:\s*&str,\s*action_script:\s*&str\)/,
    'mic.rs must expose #[cfg(windows)] pub(crate) fn audio_ps_command'
  );
  assert.match(micRs, /Command::new\("powershell\.exe"\)/, 'mic::audio_ps_command must use powershell.exe');
  assert.match(micRs, /Add-Type -TypeDefinition @'/, 'mic::audio_ps_command must compile C# with Add-Type');

  const packCaptureRs = readUtf8('src-tauri/src/pack_capture.rs');
  const packLedgerRs = readUtf8('src-tauri/src/pack_ledger.rs');
  for (const inc of ['pack_window_capture.ps1', 'pack_process_audio.cs', 'pack_process_audio.ps1']) {
    assert.ok(packCaptureRs.includes(`include_str!("${inc}")`), `pack_capture.rs must include_str!("${inc}")`);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, 'src-tauri/src', inc)), `Missing included asset: src-tauri/src/${inc}`);
  }
  for (const pairedFn of [
    'pub fn capture_apex_hwnd_png_with_cancel',
    'pub fn probe_windows_build',
    'pub fn probe_verified_apex_target',
    'fn spawn_process_loopback_child',
  ]) {
    const count = packCaptureRs.split(pairedFn).length - 1;
    assert.equal(count, 2, `pack_capture.rs: expected #[cfg(windows)] + #[cfg(not(windows))] pair for ${pairedFn}, found ${count}`);
  }
  const captureTests = (packCaptureRs.match(/#\[test\]/g) || []).length;
  const ledgerTests = (packLedgerRs.match(/#\[test\]/g) || []).length;
  assert.ok(captureTests >= 10, `Expected >=10 Rust tests in pack_capture.rs, found ${captureTests}`);
  assert.ok(ledgerTests >= 11, `Expected >=11 Rust tests in pack_ledger.rs, found ${ledgerTests}`);
  passed.push(`Rust wiring & cfg pairs (pack_capture.rs: ${captureTests} tests, pack_ledger.rs: ${ledgerTests} tests)`);

  // 3. C# helper static C# 5 / PS 5.1 compatibility
  const audioCs = readUtf8('src-tauri/src/pack_process_audio.cs');
  const audioCsViolations = checkCSharp5Compatibility(audioCs, 'pack_process_audio.cs');
  assert.deepEqual(audioCsViolations, [], `pack_process_audio.cs C# 5 issues: ${audioCsViolations.join('; ')}`);
  assert.match(audioCs, /public static class ApexProcessLoopback\b/);
  assert.match(audioCs, /public static int Run\(uint targetPid,\s*int parentPid,\s*int windowsBuild\)/);
  assert.match(audioCs, /public static bool IsVerifiedApexPid\(uint pid\)/);
  assert.doesNotMatch(audioCs, /GetDefaultAudioEndpoint/);
  passed.push('pack_process_audio.cs (C# 5 / Add-Type compatible, no default-endpoint fallback)');

  // 4. Two PowerShell scripts static syntax & invariants
  const audioPs = readUtf8('src-tauri/src/pack_process_audio.ps1');
  checkBalancedDelimiters(stripPowerShellStringsAndComments(audioPs), 'pack_process_audio.ps1');
  for (const p of ['$TargetPid', '$ParentPid', '$WindowsBuild']) {
    assert.ok(audioPs.includes(p), `pack_process_audio.ps1 missing param ${p}`);
  }
  assert.match(audioPs, /\[ApexProcessLoopback\]::Run\(\$TargetPid,\s*\$ParentPid,\s*\$WindowsBuild\)/);

  const windowPs = readUtf8('src-tauri/src/pack_window_capture.ps1');
  checkBalancedDelimiters(stripPowerShellStringsAndComments(windowPs), 'pack_window_capture.ps1');
  for (const p of ['$TargetPid', '$TargetHwnd']) {
    assert.ok(windowPs.includes(p), `pack_window_capture.ps1 missing param ${p}`);
  }
  assert.doesNotMatch(windowPs, /CopyFromScreen/);
  assert.match(windowPs, /PrintWindow/);
  assert.match(windowPs, /IsHungAppWindow/);
  const inlineMatch = windowPs.match(/Add-Type\s+-TypeDefinition\s+@"\n([\s\S]*?)\n"@/);
  assert.ok(inlineMatch, 'pack_window_capture.ps1 must contain Add-Type -TypeDefinition @"..."@');
  const inlineCsViolations = checkCSharp5Compatibility(inlineMatch[1], 'pack_window_capture.ps1 inline C#');
  assert.deepEqual(inlineCsViolations, [], `pack_window_capture.ps1 inline C# issues: ${inlineCsViolations.join('; ')}`);
  passed.push('pack_process_audio.ps1 & pack_window_capture.ps1 (balanced PS syntax + inline C# 5 compatible)');

  // 5. Windows CI verification script static safety audit (strictly zero-capture / zero-execution)
  const verifyPs = readUtf8('scripts/verify_pack_native_windows.ps1');
  checkBalancedDelimiters(stripPowerShellStringsAndComments(verifyPs), 'verify_pack_native_windows.ps1');
  // Windows PowerShell 5.1 actually rejects an unbraced variable followed by a colon.
  const unbracedMethodNameColon = /\$MethodName:/;
  assert.doesNotMatch(verifyPs, unbracedMethodNameColon, 'Use ${MethodName}: in an expandable diagnostic string');
  const brokenMethodNameDiagnostic = verifyPs.replace('${MethodName}:', '$MethodName:');
  assert.notEqual(brokenMethodNameDiagnostic, verifyPs);
  assert.throws(() => assert.doesNotMatch(brokenMethodNameDiagnostic, unbracedMethodNameColon));
  assert.match(verifyPs, /\$psEdition -eq 'Desktop'/);
  assert.match(verifyPs, /Parser\]::ParseInput/);
  assert.match(verifyPs, /Add-Type -TypeDefinition \$audioCs -PassThru -ErrorAction Stop/);
  assert.match(verifyPs, /SelfTestFailureDetection/);
  // Must NEVER execute capture, audio, camera, game window, or Invoke-Expression
  const verifyCodeOnly = stripPowerShellStringsAndComments(verifyPs);
  assert.doesNotMatch(verifyCodeOnly, /\[ApexProcessLoopback\]::Run\s*\(/, 'verify script must never invoke ApexProcessLoopback.Run');
  assert.doesNotMatch(verifyCodeOnly, /\[ApexWindowOnlyCapture\]::(PrintWindow|GetForegroundWindow|IsWindow)\s*\(/, 'verify script must never invoke Win32 capture methods');
  assert.doesNotMatch(verifyCodeOnly, /\b(Invoke-Expression|iex|CopyFromScreen|ActivateAudioInterfaceAsync)\b/, 'verify script must never execute dynamic code or capture APIs');
  passed.push('scripts/verify_pack_native_windows.ps1 (Desktop PS enforcement, compile/parse-only, zero capture calls)');

  // 6. Negative self-tests for this static checker (proving failure detection works offline)
  assert.ok(checkCSharp5Compatibility('class A { void F() { var x = a?.b; } }', 'neg1').length > 0, 'must catch C# 6 ?.');
  assert.ok(checkCSharp5Compatibility('class A { void F() { int.TryParse("1", out int v); } }', 'neg2').length > 0, 'must catch C# 7 out int');
  assert.ok(checkCSharp5Compatibility("class A { /*\n'@\n*/ }", 'neg3').length > 0, "must catch '@ here-string breakout");
  assert.ok(checkWorkflowStatic('name: Windows CI\npermissions:\n  contents: write\nruns-on: ubuntu-latest\n').length >= 3, 'must catch non-Windows / write-permission / missing-step workflow');
  passed.push('offline negative self-tests (C# 6+ syntax, here-string breakout, workflow permission/runner regression)');

  console.log('PASS: Offline Windows native CI gate static check succeeded:');
  for (const item of passed) {
    console.log(`  - ${item}`);
  }
}

runChecks();
