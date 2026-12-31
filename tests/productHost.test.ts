import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import { bindProductHost, createProductHostController } from '../src/lib/productHost.ts';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('QA config embeds only the product main and narrows its existing local permissions', () => {
  const qa = JSON.parse(read('src-tauri/product-host/config.json'));
  const prod = JSON.parse(read('src-tauri/tauri.conf.json'));
  const acl = JSON.parse(read('src-tauri/capabilities/default.json'));
  assert.equal(prod.identifier, 'com.apexstudio.app');
  assert.equal(prod.app.windows[0].noRedirectionBitmap, undefined);
  assert.equal(qa.identifier, 'com.apexstudio.glassqa');
  assert.equal(qa.build.devUrl, null);
  assert.equal(qa.build.frontendDist, '../dist-product-host');
  assert.equal(qa.bundle.active, false);
  assert.equal(qa.app.windows.length, 1);
  const main = qa.app.windows[0];
  for (const prop of ['width', 'height', 'minWidth', 'minHeight', 'decorations', 'transparent', 'shadow']) {
    assert.equal(main[prop], prod.app.windows[0][prop]);
  }
  assert.equal(main.label, 'main');
  assert.equal(main.noRedirectionBitmap, true);
  assert.equal(main.url, 'index.html');
  assert.equal(main.devtools, false);
  assert.deepEqual(qa.app.security.capabilities, [{
    identifier: 'product-host-main', windows: ['main'],
    permissions: acl.permissions.filter((p: string) => !p.includes('effects')),
  }]);
  const build = read('src-tauri/build.rs');
  for (const key of ['CARGO_FEATURE_PRODUCT_HOST', 'x86_64-pc-windows-msvc', 'PROFILE', 'TAURI_CONFIG',
    'cargo:rustc-env=TAURI_CONFIG=', 'crt-static', '"/MD"', '"/MT"', 'data-product-host']) {
    assert.ok(build.includes(key), key);
  }
  assert.match(read('src-tauri/src/main.rs'), /args_os\(\)\.skip\(1\)\.eq\(.*"--product-host"/);
});

test('only the selected feature replaces the original command with an owner-checked preset API', () => {
  const lib = read('src-tauri/src/lib.rs');
  assert.match(lib, /cfg_attr\(feature = "product-host", path = "product_host.rs"\)\]\s*mod native_glass;/);
  const rs = read('src-tauri/src/product_host.rs');
  assert.match(rs, /fn set_main_native_glass\(window: WebviewWindow, preset: u8\)/);
  for (const token of ['win.label() != "main"', '*saved == raw', 'run_on_main_thread', 'detect_apex_process',
    'tauri.localhost', 'WindowEvent::ScaleFactorChanged', 'WindowEvent::Resized', 'WindowEvent::CloseRequested']) {
    assert.ok(rs.includes(token), token);
  }
  const cpp = read('src-tauri/product-host/host.cpp') + read('src-tauri/host-backdrop/material.h');
  for (const token of ['qa_attach', 'qa_set', 'qa_resize', 'qa_detach']) {
    assert.ok(rs.includes(token) && cpp.includes(token));
  }
  for (const token of ['GetAncestor(hwnd, GA_ROOT) == hwnd', 'GetWindowThreadProcessId(hwnd, &pid) == GetCurrentThreadId()',
    'pid == GetCurrentProcessId()', 'CreateHostBackdropBrush', 'DWMWA_COLOR_NONE', 'WS_EX_NOREDIRECTIONBITMAP',
    'EnableTransparency', 'SPI_GETHIGHCONTRAST', 'WM_SETTINGCHANGE', 'WM_SHOWWINDOW', 'SIZE_MINIMIZED', 'WM_DESTROY',
    'IsWindowVisible', 'restoreError', 'target.Close()']) {
    assert.ok(cpp.includes(token), token);
  }
  assert.doesNotMatch(cpp + rs, /BitBlt|PrintWindow|SetWindowCompositionAttribute|GetPixel|reqwest|std::process::Command/);
});

test('a slow native attach cannot override solid or an unmount followed by a new preset', async () => {
  const finish = Promise.withResolvers<boolean>();
  const calls: number[] = [];
  const ready: boolean[] = [];
  const sync = createProductHostController(async id => {
    calls.push(id);
    return id === 1 ? finish.promise : id !== 0;
  });
  const report = (value: boolean) => ready.push(value);
  const first = sync(1, report);
  await tick();
  assert.deepEqual(calls, [1]);
  const stop = sync(0, report);
  finish.resolve(true);
  await Promise.all([first, stop]);
  assert.deepEqual(calls, [1, 0]);
  assert.deepEqual(ready, [false]);
  await Promise.all([sync(1, report), sync(0, report), sync(2, report)]);
  assert.deepEqual(calls, [1, 0, 2]);
  assert.deepEqual(ready, [false, true]);
});

test('failed IPC attempts a detach, remains solid, and permits retry', async () => {
  const calls: number[] = [];
  const sync = createProductHostController(async id => {
    calls.push(id);
    if (calls.length <= 2) throw Error('no reply');
    return true;
  });
  const result: boolean[] = [];
  await sync(1, value => result.push(value));
  await sync(2, value => result.push(value));
  assert.deepEqual(calls, [1, 0, 2]);
  assert.deepEqual(result, [false, true]);
});

test('native suspension, hidden page, navigation and cleanup revoke outstanding grants', async () => {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  Object.defineProperty(globalThis, 'window', { value: win, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
  try {
    for (const event of ['product-host-off', 'visibilitychange', 'pagehide']) {
      const calls: number[] = [];
      const ready: boolean[] = [];
      let resets = 0;
      const send = createProductHostController(async id => { calls.push(id); return id !== 0; });
      const unmount = bindProductHost(2, value => ready.push(value), () => resets++, send);
      await tick();
      assert.deepEqual(ready, [false, true]);
      doc.hidden = event === 'visibilitychange';
      (doc.hidden ? doc : win).dispatchEvent(new Event(event));
      assert.equal(ready.at(-1), false);
      await tick();
      assert.deepEqual(calls, [2, 0]);
      unmount!();
      doc.hidden = false;
      win.dispatchEvent(new Event('product-host-off'));
      assert.equal(resets, 1);
    }
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  }
});

test('real Tauri JS serialization sends a preset only and refuses other windows', async () => {
  const { mockIPC, mockWindows, clearMocks } = await import('@tauri-apps/api/mocks');
  Object.defineProperty(globalThis, 'window', { value: new EventTarget(), configurable: true });
  Object.defineProperty(globalThis, 'document', { value: new EventTarget(), configurable: true });
  const calls: unknown[] = [];
  try {
    for (const label of ['main', 'preview']) {
      mockWindows(label);
      mockIPC((cmd, args) => { calls.push([cmd, args]); return true; });
      const finish = Promise.withResolvers<boolean>();
      const cleanup = bindProductHost(1, ok => { if (ok) finish.resolve(true); }, () => finish.resolve(false));
      assert.equal(await finish.promise, label === 'main');
      cleanup!();
      await tick();
    }
    assert.deepEqual(calls, [
      ['set_main_native_glass', { preset: 1 }],
      ['set_main_native_glass', { preset: 0 }],
    ]);
  } finally {
    clearMocks();
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  }
});

test('rendered QA controls reflect the acknowledged preset and send all three real selections', async () => {
  const { createRequire } = await import('node:module');
  const { transpileModule, ModuleKind, JsxEmit, ScriptTarget } = await import('typescript');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { outputText } = transpileModule(read('src/components/ProductHostControls.tsx'), {
    compilerOptions: { module: ModuleKind.CommonJS, jsx: JsxEmit.ReactJSX, target: ScriptTarget.ES2022 },
  });
  const bundle = {};
  new Function('exports', 'require', outputText)(bundle, createRequire(import.meta.url));
  const { ProductHostControls } = bundle as typeof import('../src/components/ProductHostControls.tsx');
  const chosen: number[] = [];
  const select = (id: number) => chosen.push(id);
  const controls = ProductHostControls({ allowed: true, active: 2, select });
  const html = renderToStaticMarkup(controls);
  assert.match(html, /aria-pressed="true"[^>]*>2 柔雾/);
  assert.equal(html.match(/<button /g)?.length, 3);
  for (const button of controls.props.children[1]) button.props.onClick();
  assert.deepEqual(chosen, [0, 1, 2]);
  const locked = renderToStaticMarkup(ProductHostControls({ allowed: false, active: 0, select }));
  assert.equal(locked.match(/ disabled=""/g)?.length, 2);
  assert.match(locked, /aria-pressed="true"[^>]*>实底/);
});
