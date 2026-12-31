import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('R5 启动命令必须无条件拒绝路径，不能访问文件或启动进程', () => {
  const source = readFileSync('src-tauri/src/r5.rs', 'utf8');
  const body = source.match(/pub fn launch_r5_launcher\([^\n]+ \{\n([\s\S]*?)\n\}/)?.[1];
  assert.ok(body);
  assert.match(body.trim(), /^Err\("[^"]+身份[^"]+手动启动[^"]*"\.into\(\)\)$/, 'C:\\Temp\\test-r5r\\launcher.exe 必须被拒绝');
});

test('R5 页面提供手动启动说明，预览模式也拒绝自动启动', () => {
  const page = readFileSync('src/pages/R5CommunityPage.tsx', 'utf8');
  const bridge = readFileSync('src/lib/tauriBridge.ts', 'utf8');
  assert.doesNotMatch(page, /launchR5Launcher|一键打开 R5 启动器/);
  assert.match(page, /手动启动/);
  assert.match(bridge, /async launchR5Launcher\([\s\S]*?throw new Error\([^)]*手动启动/);
});
