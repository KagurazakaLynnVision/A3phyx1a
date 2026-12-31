import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { createGlassController, WINDOWS_NATIVE_GLASS_CMD } from '../src/lib/nativeGlass.ts';

const read = (name: string) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');

function fixture(
  label = 'main',
  set = async () => {},
  clear = async () => {},
  winInvoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> = async (_cmd, args) => Boolean(args?.enable),
) {
  const calls: unknown[] = [];
  const sync = createGlassController(
    async () => ({
      Effect: { LiquidGlassClear: 'liquidGlassClear', UnderWindowBackground: 'underWindowBackground', Acrylic: 'acrylic' },
      EffectState: { Active: 'active' },
      getCurrentWindow: () => ({
        label,
        async setEffects(value: unknown) { calls.push(value); await set(); },
        async clearEffects() { calls.push(null); await clear(); },
      }),
    } as unknown as typeof import('@tauri-apps/api/window')),
    async () => ({
      async invoke(cmd: string, args?: Record<string, unknown>) {
        calls.push([cmd, args]);
        return winInvoke(cmd, args);
      },
    } as unknown as typeof import('@tauri-apps/api/core')),
  );
  return { calls, sync };
}

test('macOS keeps LiquidGlassClear + UnderWindowBackground, Windows uses main-only native DWM command', async () => {
  const { calls, sync } = fixture();
  assert.equal(await sync(true, 'MacIntel'), true);
  assert.equal(await sync(false, 'MacIntel'), false);
  assert.equal(await sync(true, 'Win32'), true);
  assert.equal(await sync(false, 'Win32'), false);
  assert.deepEqual(calls, [
    { effects: ['liquidGlassClear', 'underWindowBackground'], state: 'active', interactive: false },
    null,
    [WINDOWS_NATIVE_GLASS_CMD, { enable: true }],
    [WINDOWS_NATIVE_GLASS_CMD, { enable: false }],
    null,
  ]);
});

test('Windows stays opaque and cleans up when native command returns false (disabled/unverified)', async () => {
  const { calls, sync } = fixture('main', async () => {}, async () => {}, async () => false);
  assert.equal(await sync(true, 'Win32'), false);
  assert.deepEqual(calls, [
    [WINDOWS_NATIVE_GLASS_CMD, { enable: true }],
    null,
  ]);
});

test('unknown platforms and other windows never apply effects or invoke native glass', async () => {
  const main = fixture();
  assert.equal(await main.sync(true, 'Linux x86_64'), false);
  assert.deepEqual(main.calls, []);
  const other = fixture('preview');
  assert.equal(await other.sync(true, 'Win32'), false);
  assert.equal(await other.sync(false, 'Win32'), false);
  assert.deepEqual(other.calls, []);
});

test('IPC and import failures stay opaque, attempt cleanup and allow a later retry', async () => {
  const fail = async () => { throw Error('unavailable'); };
  assert.equal(await createGlassController(fail)(true, 'MacIntel'), false);
  assert.equal(await createGlassController(fail)(true, 'Win32'), false);
  let first = true;
  const { calls, sync } = fixture(
    'main',
    async () => {},
    fail,
    async (_cmd, args) => {
      if (args?.enable && first) {
        first = false;
        throw Error('denied');
      }
      return Boolean(args?.enable);
    },
  );
  assert.equal(await sync(true, 'Win32'), false);
  assert.equal(await sync(false, 'Win32'), false);
  assert.equal(await sync(true, 'Win32'), true);
  assert.deepEqual(calls, [
    [WINDOWS_NATIVE_GLASS_CMD, { enable: true }],
    [WINDOWS_NATIVE_GLASS_CMD, { enable: false }],
    null,
    [WINDOWS_NATIVE_GLASS_CMD, { enable: false }],
    null,
    [WINDOWS_NATIVE_GLASS_CMD, { enable: true }],
  ]);
});

test('an off request during Windows native invoke wins, including a subsequent StrictMode remount', async () => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const { calls, sync } = fixture(
    'main',
    async () => {},
    async () => {},
    async (_cmd, args) => {
      if (args?.enable && calls.length === 1) {
        started.resolve();
        await finish.promise;
      }
      return Boolean(args?.enable);
    },
  );
  const old = sync(true, 'Win32');
  await started.promise;
  const stop = sync(false, 'Win32');
  finish.resolve();
  assert.deepEqual(await Promise.all([old, stop]), [false, false]);
  assert.deepEqual(calls, [
    [WINDOWS_NATIVE_GLASS_CMD, { enable: true }],
    [WINDOWS_NATIVE_GLASS_CMD, { enable: false }],
    null,
  ]);
  assert.deepEqual(await Promise.all([sync(true, 'Win32'), sync(false, 'Win32'), sync(true, 'Win32')]),
    [false, false, true]);
  assert.equal(calls.length, 4);
});

test('main-only ACL, opt-outs, native canvas and DOM optics are gated together', () => {
  const acl = JSON.parse(read('src-tauri/capabilities/default.json'));
  assert.deepEqual(acl.windows, ['main']);
  assert.deepEqual(acl.permissions.filter((p: string) => p.includes('effect')), ['core:window:allow-set-effects']);
  assert.equal(acl.remote, undefined);
  const app = read('src/App.tsx');
  assert.match(app, /desktopApp && settings.transparentRoundedCorners !== false && preference === 'auto'/);
  assert.match(app, /prefers-reduced-transparency: no-preference/);
  assert.match(app, /syncNativeGlass\(requestGlass && !document.hidden/);
  assert.match(app, /requestGlass && effectsReady/);
  assert.match(app, /useRoundedFrame \? 'css' : 'off'/);
  assert.match(app, /GlassSurfaceProvider surface="hybrid" disabled=\{glassMode !== 'auto'\}/);
  assert.match(app, /<LiquidGlassDock\s+disabled=\{glassMode !== 'auto'\}/);
  const hook = read('src/hooks/useGlassPreference.ts');
  for (const media of ['prefers-reduced-transparency: reduce', 'prefers-contrast: more', 'forced-colors: active']) {
    assert.ok(hook.includes(media));
  }
  const css = read('src/index.css');
  assert.match(css, /html\.tauri-frameless[^{}]*\.gemini-ambient,[^{}]*\.app-shell\s*\{\s*background: transparent;/);
  assert.match(css, /html\.tauri-frameless \.aq-rail > \.aq-lens \{ display: none;/);
  assert.match(css, /html\[data-glass-mode="off"\] \.gemini-ambient \{ background: var\(--bg-canvas\)/);
});

test('Rust native_glass enforces public Win32 APIs, main-only PID guard, fail-closed default and exit restore', () => {
  const rs = read('src-tauri/src/native_glass.rs');
  assert.doesNotMatch(rs, /SetWindowCompositionAttribute/);
  assert.doesNotMatch(rs, /ACCENT_POLICY/);
  assert.match(rs, /pub async fn set_main_native_glass\(\s*window: WebviewWindow,\s*state: State<'_, NativeGlassState>,\s*enable: bool,/);
  assert.match(rs, /pub const MAIN_WINDOW_LABEL: &str = "main";/);
  assert.match(rs, /fn GetCurrentProcessId\(\)/);
  assert.match(rs, /fn IsWindow\(/);
  assert.match(rs, /fn GetWindowThreadProcessId\(/);
  assert.match(rs, /fn DwmIsCompositionEnabled\(/);
  assert.match(rs, /fn DwmExtendFrameIntoClientArea\(/);
  assert.match(rs, /fn DwmSetWindowAttribute\(/);
  assert.match(rs, /fn DwmGetWindowAttribute\(/);
  assert.match(rs, /fn DwmEnableBlurBehindWindow\(/);
  assert.match(rs, /window\s*\.run_on_main_thread\(/);
  assert.match(rs, /option_env!\("APEX_WIN_NATIVE_GLASS_MODE"\)/);
  assert.match(rs, /_ => Self::Disabled/);
  assert.match(rs, /mode\.clears_legacy_blur_behind\(\)/);
  assert.match(rs, /CreateRectRgn\(0, 0, -1, -1\)/);

  const libRs = read('src-tauri/src/lib.rs');
  assert.match(libRs, /mod native_glass;/);
  assert.match(libRs, /\.manage\(native_glass::NativeGlassState::default\(\)\)/);
  assert.match(libRs, /native_glass::set_main_native_glass,/);
  assert.match(libRs, /native_glass::restore_on_exit\(app\);/);
});

test('installed Tauri JS serializes macOS effects and Windows main-only native glass through IPC', async (t) => {
  try {
    import.meta.resolve('@tauri-apps/api/mocks');
  } catch {
    return t.skip('Tauri JS package unavailable in this checkout');
  }
  const { mockIPC, mockWindows, clearMocks } = await import('@tauri-apps/api/mocks');
  const calls: unknown[] = [];
  Object.defineProperty(globalThis, 'window', { value: {}, configurable: true });
  try {
    mockWindows('main');
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === WINDOWS_NATIVE_GLASS_CMD) {
        return Boolean((args as { enable?: boolean } | undefined)?.enable);
      }
      return undefined;
    });
    const sync = createGlassController();
    assert.equal(await sync(true, 'MacIntel'), true);
    assert.equal(await sync(false, 'MacIntel'), false);
    assert.equal(await sync(true, 'Win32'), true);
    assert.equal(await sync(false, 'Win32'), false);
    const ipc = (value: unknown) => ['plugin:window|set_effects', { label: 'main', value }];
    assert.deepEqual(calls, [
      ipc({ effects: ['liquidGlassClear', 'underWindowBackground'], state: 'active', interactive: false }),
      ipc(null),
      [WINDOWS_NATIVE_GLASS_CMD, { enable: true }],
      [WINDOWS_NATIVE_GLASS_CMD, { enable: false }],
      ipc(null),
    ]);
  } finally {
    clearMocks();
    Reflect.deleteProperty(globalThis, 'window');
  }
});

test('system changes and failed writes honor off immediately without replacing the saved preference', () => {
  const source = read('src/hooks/useGlassPreference.ts').replace(/^import .*$/m, '').replaceAll('export ', '');
  const queries = new Map<string, EventTarget & { matches: boolean }>();
  const win = Object.assign(new EventTarget(), {
    matchMedia(query: string) {
      const mq = Object.assign(new EventTarget(), { matches: query.includes('min-width') });
      queries.set(query, mq);
      return mq;
    },
  });
  const storage = {
    getItem: () => 'auto',
    setItem() { throw Error('read-only'); },
  };
  const hooks = vm.runInNewContext(stripTypeScriptTypes(source) +
    '\n({ subscribe, effectivePreference, setGlassModePreference, readStoredGlassMode })',
    { window: win, CustomEvent, localStorage: storage });
  const changes: string[] = [];
  const unsubscribe = hooks.subscribe(() => changes.push(hooks.effectivePreference()));
  const system = [...queries].find(([query]) => query.includes('forced-colors'))![1];
  for (const matches of [true, false]) {
    system.matches = matches;
    system.dispatchEvent(new Event('change'));
    assert.equal(hooks.readStoredGlassMode(), 'auto');
  }
  hooks.setGlassModePreference('off');
  unsubscribe();
  system.dispatchEvent(new Event('change'));
  assert.deepEqual(changes, ['off', 'auto', 'off']);
  assert.equal(hooks.readStoredGlassMode(), 'off');
});
