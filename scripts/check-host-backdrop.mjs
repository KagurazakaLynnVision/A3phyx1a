// Offline artifact check. Pass --all after building all three Vite modes.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

function assets(dir) {
  const html = readFileSync(dir + '/index.html', 'utf8');
  const js = readdirSync(dir + '/assets').filter(file => file.endsWith('.js'))
    .map(file => readFileSync(dir + '/assets/' + file, 'utf8')).join('\n');
  assert.match(js, /set_main_native_glass/);
  return { html, js };
}

const host = assets('dist-windows-host-backdrop');
assert.match(host.html, /<html data-windows-host-backdrop /);
assert.match(host.html, /:not\(\.tauri-frameless\).*--bg-canvas/);
assert.match(host.js, /backdrop-off/);
assert.match(host.js, /backdrop-policy/);
assert.equal(host.js.match(/set_main_native_glass/g)?.length, 1);
const qa = /product-host|glassqa|桌面 QA|内部测试 · 桌面透视|qa_(?:attach|set|resize|detach)/;
assert.doesNotMatch(host.html + host.js, qa);
assert.doesNotMatch(host.js, /\.(?:clearEffects|setEffects)\(/);

if (process.argv.includes('--all')) {
  const normal = assets('dist');
  const internal = assets('dist-product-host');
  assert.doesNotMatch(normal.html + normal.js, qa);
  assert.match(normal.js, /\.clearEffects\(/);
  assert.match(internal.html, /<html data-product-host /);
  assert.match(internal.js, /product-host-off/);
  assert.match(internal.js, /桌面 QA/);
  for (const bundle of [normal, internal]) {
    assert.doesNotMatch(bundle.html + bundle.js, /windows-host-backdrop|backdrop-off|backdrop-policy/);
  }
}
console.log('HostBackdrop frontend isolation OK');
