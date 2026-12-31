import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const micPath = path.resolve(import.meta.dirname, "../src-tauri/src/mic.rs");
const source = fs.readFileSync(micPath, "utf8");

function extractFunctionBody(src: string, signature: string): string {
  const start = src.indexOf(signature);
  assert.notEqual(start, -1, `missing function signature: ${signature}`);
  const open = src.indexOf("{", start);
  assert.notEqual(open, -1, `missing opening brace for: ${signature}`);
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  assert.fail(`unclosed brace for: ${signature}`);
}

test("run_mic_ps uses bounded timeout runner instead of bare .output()", () => {
  const body = extractFunctionBody(source, "fn run_mic_ps(");
  assert.match(body, /run_command_with_timeout\(/);
  assert.match(body, /finalize_mic_ps_output\(/);
  assert.doesNotMatch(body, /\.output\s*\(/);

  const finalize = extractFunctionBody(source, "fn finalize_mic_ps_output(");
  assert.match(finalize, /out\.stdout_truncated/);
  assert.match(finalize, /out\.stdout_incomplete/);
  assert.match(finalize, /out\.stdout_read_error/);
  assert.match(finalize, /out\.stderr_incomplete/);
  assert.match(finalize, /out\.stderr_read_error/);
  assert.match(finalize, /return Err\(/);
});

test("bounded runner drains stdout/stderr concurrently with bounded recv_timeout and verifies reap", () => {
  const runner = extractFunctionBody(source, "fn run_command_with_timeout(");
  assert.match(runner, /Stdio::null\(\)/);
  assert.match(runner, /Stdio::piped\(\)/);
  assert.match(runner, /spawn_bounded_pipe_reader/);
  assert.match(runner, /child\.try_wait\(\)/);
  assert.match(runner, /child\.kill\(\)\.err\(\)/);
  assert.match(runner, /format_mic_timeout_error\(/);
  assert.match(runner, /终止或回收未确认/);
  assert.doesNotMatch(runner, /let _ = child\.kill\(\)/);
  assert.match(runner, /recv_timeout\(/);
  assert.doesNotMatch(runner, /\.join\s*\(/);
  assert.doesNotMatch(runner, /child\.wait\s*\(\)/);

  const reader = extractFunctionBody(source, "fn spawn_bounded_pipe_reader<");
  assert.match(reader, /read_error\s*=\s*true/);
  assert.match(reader, /tx\.send\(\(out,\s*truncated,\s*read_error\)\)/);
});

test("audio_ps_command keeps CREATE_NO_WINDOW flag and P0 restore guards remain intact", () => {
  const psCmd = extractFunctionBody(source, "pub(crate) fn audio_ps_command(");
  assert.match(psCmd, /creation_flags\(0x0800_0000\)/);
  assert.match(source, /pub\(crate\) fn restore_on_exit_with</);
  assert.match(source, /pub\(crate\) struct ApoTarget/);
  assert.match(source, /pub\(crate\) fn strip_apo_bolin_block\(/);
});
