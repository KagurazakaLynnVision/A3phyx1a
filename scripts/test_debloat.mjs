import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createServer } from 'vite';

// Only the in-memory preview and a mocked Tauri invoke may exercise enabled writes.
// Production flags and the on-disk feature-flags.json must stay unchanged.
async function loadBridge(simulateEnabled = false) {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: simulateEnabled ? [{
      name: 'test-debloat-preview',
      enforce: 'pre',
      load(id) {
        if (id.endsWith('/feature-flags.json')) {
          const flags = JSON.parse(readFileSync(id, 'utf8'));
          return JSON.stringify({ ...flags, systemTweaksAndRegistry: true });
        }
      },
    }] : [],
  });
  try {
    return (await server.ssrLoadModule('/src/lib/tauriBridge.ts')).bridge;
  } finally {
    await server.close();
  }
}

const bridge = await loadBridge(true);

test('shipping defaults block writes before invoking the desktop bridge but allow restore', async () => {
  const production = await loadBridge();
  const calls = [];
  globalThis.window = { __TAURI_INTERNALS__: { invoke: (cmd) => calls.push(cmd) } };
  try {
    await assert.rejects(production.applySafeSystemTweaks(), /默认关闭/);
    await assert.rejects(production.applySafeDebloatTweaks(['advertising_id']), /默认关闭/);
    assert.deepEqual(calls, []);
    await production.restoreSafeDebloatTweaks();
    assert.deepEqual(calls, ['restore_safe_debloat_tweaks']);
  } finally {
    delete globalThis.window;
  }
});

test('separate selections share one restore point without affecting game settings', async () => {
  const initial = structuredClone(await bridge.getDebloatStatus());
  const game = await bridge.applySafeSystemTweaks();
  const first = await bridge.applySafeDebloatTweaks(['advertising_id']);
  assert.ok(first.backupDate);
  assert.deepEqual(first.states, { ...initial.states, advertising_id: 'off' });
  const second = await bridge.applySafeDebloatTweaks(['taskbar_chat', 'start_bing_search']);
  assert.equal(second.backupDate, first.backupDate);
  assert.deepEqual(second.states, { ...first.states, taskbar_chat: 'off', start_bing_search: 'off' });
  const all = await bridge.applySafeDebloatTweaks(Object.keys(initial.states));
  assert.equal(Object.keys(all.states).length, 8);
  assert.ok(Object.values(all.states).every(value => value === 'off'));
  assert.deepEqual(await bridge.restoreSafeDebloatTweaks(), initial);
  assert.deepEqual(await bridge.getSystemTweaksStatus(), game);
  await bridge.restoreSafeSystemTweaks();
});

test('invalid selections and no-ops never create a preview backup', async () => {
  await assert.rejects(bridge.applySafeDebloatTweaks([]));
  await assert.rejects(bridge.applySafeDebloatTweaks(['advertising_id', 'unknown']));
  const unchanged = await bridge.applySafeDebloatTweaks(['tailored_experiences']);
  assert.equal(unchanged.backupDate, null);
  await assert.rejects(bridge.restoreSafeDebloatTweaks());
});

test('desktop bridge invokes the registered commands with selected group IDs only', async () => {
  const calls = [];
  const selected = Object.keys((await bridge.getDebloatStatus()).states);
  globalThis.window = { __TAURI_INTERNALS__: { invoke: (cmd, args) => calls.push([cmd, args]) } };
  try {
    await bridge.getDebloatStatus();
    await bridge.applySafeDebloatTweaks(selected);
    await bridge.restoreSafeDebloatTweaks();
  } finally {
    delete globalThis.window;
  }
  assert.deepEqual(calls, [
    ['get_debloat_status', {}],
    ['apply_safe_debloat_tweaks', { selected }],
    ['restore_safe_debloat_tweaks', {}],
  ]);
  const registration = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  for (const [cmd] of calls) assert.ok(registration.includes('system_tweaks::' + cmd + ','));
  const backend = readFileSync(new URL('../src-tauri/src/system_tweaks.rs', import.meta.url), 'utf8');
  for (const id of selected) assert.ok(backend.includes('("' + id + '",'), id);
});
