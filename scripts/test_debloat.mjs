import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createServer } from 'vite';

// Load the real bridge with the project's TS/JSON transforms, without listening on a port.
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const { bridge } = await server.ssrLoadModule('/src/lib/tauriBridge.ts').finally(() => server.close());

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
