import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import { bindHostBackdrop, createBackdropController, watchBackdropGame } from '../src/lib/hostBackdrop.ts';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const json = (path: string) => JSON.parse(read(path));

test('candidate patch preserves shipping identity, NSIS and main, narrowing only the local ACL', () => {
  const base = json('src-tauri/tauri.conf.json');
  const patch = json('src-tauri/host-backdrop/config.json');
  assert.deepEqual(Object.keys(patch).sort(), ['app', 'build']);
  assert.equal(base.identifier, 'com.apexstudio.app');
  assert.equal(base.productName, 'XiaoShuiGuaiLab');
  assert.equal(base.version, json('package.json').version);
  assert.equal(base.bundle.active, true);
  assert.deepEqual(base.bundle.targets, ['nsis']);
  assert.ok(base.bundle.resources.includes('resources/tools/*'));
  assert.equal(base.bundle.windows.nsis.installerHooks, './windows/hooks.nsh');
  assert.match(read('src-tauri/windows/hooks.nsh'), /NSIS_HOOK_PREUNINSTALL[\s\S]*--restore/);
  assert.match(read('src-tauri/src/main.rs'), /#\[cfg\(not\(feature = "product-host"\)\)\][^}]+maybe_run_cli_restore/);
  const restore = read('src-tauri/src/system_restore.rs');
  assert.match(restore, /#\[cfg\(not\(feature = "product-host"\)\)\]\s*let identifier = "com.apexstudio.app"/);
  assert.ok(restore.includes('XiaoShuiGuaiLab_SingleInstance_v1'));
  assert.equal(base.build.frontendDist, '../dist');
  assert.deepEqual(patch.build, {
    devUrl: null, beforeDevCommand: null, beforeBuildCommand: 'npm run build -- --mode windows-host-backdrop',
    frontendDist: '../dist-windows-host-backdrop',
  });
  assert.deepEqual(patch.app.windows, [{
    ...base.app.windows[0], label: 'main', url: 'index.html', noRedirectionBitmap: true, devtools: false,
  }]);
  assert.deepEqual(patch.app.security.capabilities, [{
    identifier: 'backdrop-main', windows: ['main'],
    permissions: json('src-tauri/capabilities/default.json').permissions.filter((p: string) => !p.includes('effects')),
  }]);
});

test('production requires an explicit feature, fixed patch and one writer, QA stays debug only', () => {
  const manifest = read('src-tauri/Cargo.toml');
  assert.match(manifest, /^windows-host-backdrop = \["tauri\/custom-protocol"\]/m);
  assert.doesNotMatch(manifest, /^default\s*=/m);
  const workflow = read('.github/workflows/build-windows.yml');
  // The offline release contract now explicitly builds production host, never QA.
  assert.match(workflow, /--features windows-host-backdrop --config src-tauri\/host-backdrop\/config\.json/);
  assert.match(workflow, /--block-same-version-rc/);
  assert.match(workflow, /WINDOWS_RELEASE_ENABLED/);
  assert.doesNotMatch(workflow, /--features product-host|--mode product-host/);
  const build = read('src-tauri/build.rs');
  // MSVC 14.52 rejects C++/WinRT's experimental coroutine header (STL1011).
  assert.ok(build.includes('"/std:c++20"'));
  assert.ok(build.includes('"/Zc:__cplusplus"'));
  assert.doesNotMatch(build, /std:c\+\+17|_SILENCE_EXPERIMENTAL_COROUTINE/);
  assert.match(build, /assert!\(!\(qa && production\)/);
  assert.match(build, /if qa \{\s*assert_eq!\(env::var\("PROFILE"\).*Ok\("debug"\)/);
  assert.match(build, /else if production [\s\S]*parse\(config\), "Unexpected Tauri override"/);
  assert.match(build, /build_host\("windows-host-backdrop", "backdrop", config\)/);
  const lib = read('src-tauri/src/lib.rs');
  assert.match(lib, /cfg_attr\(feature = "windows-host-backdrop", path = "host_backdrop.rs"\)/);
  assert.match(lib, /not\(any\(feature = "product-host", feature = "windows-host-backdrop"\)\)[^;]+NativeGlassState/);
  assert.equal(lib.match(/native_glass::set_main_native_glass,/g)?.length, 1);
  assert.match(lib, /plugin\(native_glass::navigation_guard\(\)\)/);
  const rust = read('src-tauri/src/host_backdrop.rs');
  const cpp = read('src-tauri/host-backdrop/host.cpp');
  const material = read('src-tauri/host-backdrop/material.h');
  const js = read('src/lib/hostBackdrop.ts');
  assert.doesNotMatch(cpp + material + rust + js, /product-host|glassqa|qa_|setEffects|clearEffects|BitBlt|PrintWindow|GetPixel|SetWindowCompositionAttribute/);
  assert.equal(rust.match(/#\[tauri::command\]/g)?.length, 1);
  assert.match(rust, /fn set_main_native_glass\(\s*window: WebviewWindow,\s*enable: bool,\s*compact: bool,?\s*\)/);
  for (const text of ['main.url()', 'trusted(&url)', 'http://tauri.localhost/index.html', '*saved == raw',
    'run_on_main_thread', 'detect_apex_process', 'REVISION.load', 'WindowEvent::Focused(false)',
    'WindowEvent::CloseRequested', 'WindowEvent::ScaleFactorChanged', 'backdrop_disable(hwnd, 1)']) {
    assert.ok(rust.includes(text), text);
  }
  for (const text of ['GetForegroundWindow() != hwnd', 'WM_ACTIVATEAPP', 'WA_INACTIVE', 'WM_SETTINGCHANGE',
    'WM_DESTROY', 'RemoveWindowSubclass', 'interrupted && active', 'EnableTransparency', 'restoreError',
    'CreateHostBackdropBrush', 'std::clamp(w * .231f, 210.f * scale, 304.f * scale)', '64.f * scale']) {
    assert.ok(material.includes(text), text);
  }
  assert.ok(cpp.includes('{0, 8, 3, -10, 5, 100, compact != 0}'));
  assert.match(read('src/index.css'), /--rail-w: clamp\(210px, 23.1vw, 304px\);\s*--rail-mini: 64px;/);
  const app = read('src/App.tsx');
  assert.match(app, /const productionHost = import.meta.env.MODE === 'windows-host-backdrop'/);
  assert.match(app, /useGlassPreference\(isGameMode\)/);
  assert.match(app, /\(!productionHost \|\| gameStatusKnown\)/);
  assert.match(app, /if \(productionHost\) \{\s*return bindHostBackdrop\(requestGlass/);
  assert.match(app, /\{productHost && \(\s*<ProductHostControls/);
});

test('late success cannot reopen a revoked canvas, lost replies restore and a later grant works', async () => {
  const pending = Promise.withResolvers<boolean>();
  const calls: boolean[] = [];
  const reports: boolean[] = [];
  const send = createBackdropController(async enable => {
    calls.push(enable);
    if (calls.length === 1) return pending.promise;
    if (calls.length === 3 || calls.length === 4) throw Error('lost reply');
    return enable;
  });
  const report = (value: boolean) => reports.push(value);
  const old = send(true, false, report);
  await tick();
  const off = send(false, false, report);
  pending.resolve(true);
  await Promise.all([old, off]);
  await send(true, false, report);
  await send(true, false, report);
  assert.deepEqual(calls, [true, false, true, false, true]);
  assert.deepEqual(reports, [false, false, true]);
});

test('real Tauri JS sends only booleans for main, revokes synchronously and recovers on fresh events', async t => {
  const { mockIPC, mockWindows, clearMocks } = await import('@tauri-apps/api/mocks');
  const policy = Object.assign(new EventTarget(), { matches: true });
  const win = Object.assign(new EventTarget(), { matchMedia: () => policy });
  let compact = false, focused = true;
  let changed: () => void;
  const root = { classList: new Set<string>(), dataset: {} as Record<string, string> };
  const doc = Object.assign(new EventTarget(), {
    hidden: false, hasFocus: () => focused, querySelector: (query: string) =>
      query === '.app-shell' ? { querySelector: () => ({}) } : compact ? {} : null,
    documentElement: { ...root, classList: { remove: (name: string) => root.classList.delete(name) } },
  });
  class Observer {
    constructor(callback: (records: unknown[]) => void) { changed = () => callback([]); }
    observe() {}
    disconnect() {}
  }
  Object.assign(globalThis, { window: win, document: doc, MutationObserver: Observer });
  t.after(() => {
    clearMocks();
    for (const name of ['window', 'document', 'MutationObserver']) Reflect.deleteProperty(globalThis, name);
  });
  const calls: unknown[] = [];
  const ready: boolean[] = [];
  const report = (ok: boolean) => ready.push(ok);
  mockWindows('main');
  mockIPC((cmd, args) => { calls.push([cmd, args]); return true; });
  const first = Promise.withResolvers<void>();
  const cleanup = bindHostBackdrop(true, value => {
    report(value);
    if (value) first.resolve();
  })!;
  await first.promise;
  assert.equal(ready.at(-1), true);
  compact = true;
  changed!();
  await tick();
  const call = (enable: boolean, compact = false) => ['set_main_native_glass', { enable, compact }];
  assert.deepEqual(calls, [call(true), call(true, true)]);
  for (const [target, stop, resume] of [
    [win, 'blur', 'focus'], [win, 'pagehide', 'pageshow'], [win, 'backdrop-off', 'backdrop-policy'],
    [doc, 'visibilitychange', 'visibilitychange'], [policy, 'change', 'change'],
  ] as const) {
    root.classList.add('tauri-frameless');
    root.dataset.hostGlass = 'on';
    doc.hidden = target === doc;
    focused = stop !== 'blur';
    policy.matches = target !== policy;
    const countBeforeStop = calls.length;
    target.dispatchEvent(new Event(stop));
    assert.equal(ready.at(-1), false);
    assert.equal(root.classList.size, 0);
    assert.equal(root.dataset.hostGlass, undefined);
    await tick();
    if (stop === 'backdrop-off') assert.equal(calls.length, countBeforeStop);
    else assert.deepEqual(calls.at(-1), call(false));
    doc.hidden = false;
    focused = policy.matches = true;
    target.dispatchEvent(new Event(resume));
    await tick();
    assert.equal(ready.at(-1), true);
    assert.deepEqual(calls.at(-1), call(true, true));
  }
  cleanup();
  await tick();
  assert.deepEqual(calls.at(-1), call(false));
  const count = calls.length;
  win.dispatchEvent(new Event('focus'));
  mockWindows('preview');
  const other = bindHostBackdrop(true, report)!;
  await tick();
  other();
  await tick();
  assert.equal(ready.at(-1), false);
  assert.equal(calls.length, count);
});

test('pending or failed game checks fail closed, recover, and cannot publish after cleanup', async t => {
  let poll: () => Promise<void>;
  let cleared = false;
  Object.assign(globalThis, { window: {
    setInterval(check: typeof poll, ms: number) { assert.equal(ms, 1500); poll = check; return 7; },
    clearInterval(id: number) { cleared = id === 7; },
  } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const states: (boolean | undefined)[] = [];
  const pending = Promise.withResolvers<{ running: boolean }>();
  let count = 0;
  const cleanup = watchBackdropGame(async () => {
    count++;
    if (count === 2) throw Error('unavailable');
    if (count === 4) return pending.promise;
    return { running: count === 1 };
  }, running => states.push(running));
  await tick();
  await poll!();
  await poll!();
  const old = poll!();
  await poll!();
  pending.resolve({ running: false });
  await old;
  assert.deepEqual(states, [true, undefined, false, undefined]);
  await poll!();
  const last = poll!();
  cleanup();
  await last;
  assert.equal(cleared, true);
  assert.deepEqual(states, [true, undefined, false, undefined, false]);
});
