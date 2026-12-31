import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

// Inspect the actual React entry points and handlers without a native runtime.
test('the shared launcher exposes both preview paths and blocks clicks while Apex runs', async t => {
  const controls = new Map();
  globalThis.launcherReact = {
    Fragment,
    createElement(type, props, ...children) {
      if (type === 'button' && props.className?.startsWith('apex-launcher-')) {
        controls.set(props.className, props);
      }
      return createElement(type, props, ...children);
    },
  };
  const server = await createServer({
    configFile: false,
    esbuild: { jsx: 'transform', jsxFactory: 'launcherReact.createElement', jsxFragment: 'launcherReact.Fragment' },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
  });
  t.after(async () => {
    await server.close();
    delete globalThis.launcherReact;
    delete globalThis.window;
  });
  const { ApexLauncherProvider } = await server.ssrLoadModule('/src/components/ApexLauncher.tsx');
  const { TitleBar } = await server.ssrLoadModule('/src/components/TitleBar.tsx');
  const { HomePage } = await server.ssrLoadModule('/src/pages/HomePage.tsx');
  const render = (isHome, gameRunning = false) => {
    controls.clear();
    return renderToStaticMarkup(createElement(ApexLauncherProvider, { gameRunning },
      createElement(TitleBar, { isHome }),
      isHome && createElement(HomePage, { onNavigate() {} }),
    ));
  };
  const preview = render(true);
  assert.match(preview, /快速检索.*启动 Apex.*开局前核对.*启动项设置/);
  assert.equal(preview.match(/class="home-feat-card/g)?.length, 6);
  assert.match(preview, /启动 Apex.*预览.*VK 加速 → Steam.*仅用 Steam 启动.*仅 Windows 桌面版支持启动/);
  assert.equal(preview.match(/<dialog\b/g)?.length, 1);
  assert.equal(controls.get('apex-launcher-start')['aria-haspopup'], 'dialog');
  assert.equal(controls.get('apex-launcher-steam')['aria-label'], '仅用 Steam 启动');
  for (const entry of ['apex-launcher-start', 'apex-launcher-steam']) {
    render(true);
    controls.get(entry).onClick({ currentTarget: {} });
    controls.get('apex-launcher-close').onClick();
  }
  assert.doesNotMatch(render(false), /apex-launcher-start/);

  const calls = [];
  globalThis.window = { __TAURI_INTERNALS__: { invoke: async (command, args) => {
    calls.push([command, args.action]);
    return 'unsupported';
  } } };
  for (const isHome of [true, false]) {
    const markup = render(isHome);
    assert.equal(markup.match(/<dialog\b/g)?.length, 1);
    assert.equal(markup.match(/class="apex-launcher-start"/g)?.length, 1);
    assert.match(markup, isHome ? /apex-launcher-home/ : /apex-launcher-compact/);
    assert.doesNotMatch(markup, /预览/);
    assert.match(render(isHome, true), /Apex 已在运行/);
    assert.equal(controls.has('apex-launcher-steam'), false);
    const running = controls.get('apex-launcher-start');
    assert.equal(running['aria-disabled'], true);
    running.onClick({ currentTarget: {} });
    assert.deepEqual(calls, []);
  }
  for (const [entry, action] of [['start', 'prepare'], ['steam', 'options']]) {
    render(true);
    const trigger = controls.get('apex-launcher-' + entry);
    trigger.onClick({ currentTarget: {} });
    trigger.onClick({ currentTarget: {} });
    controls.get('apex-launcher-close').onClick();
    assert.deepEqual(calls.splice(0), [['apex_launcher', action], ['apex_launcher', 'cancel']]);
  }
});

test('launcher foreground, outline and secondary text meet contrast targets in all themes', () => {
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  const luminance = hex => {
    const [r, g, b] = hex.slice(1).match(/../g).map(channel => {
      const value = parseInt(channel, 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
  };
  const contrast = (a, b) => Math.max(luminance(a), luminance(b)) / Math.min(luminance(a), luminance(b));
  const colors = block => Object.fromEntries([...block.matchAll(/--([\w-]+): (#[\da-f]{6})\b/gi)]
    .map(([, name, value]) => [name, value]));
  const light = colors(css.match(/:root\s*\{([^}]+)\}/)[1]);
  const dark = colors(css.match(/\.dark\s*\{([^}]+)\}/)[1]);
  let themes = 0;
  for (const [, selector, block] of css.matchAll(/([^\n]+\[data-accent="\w+"\])\s*\{([^}]+)\}/g)) {
    const theme = colors(block);
    if (!theme['accent-fg']) continue;
    const canvas = theme['bg-canvas'] ?? (selector.startsWith('.dark') ? dark : light)['bg-canvas'];
    assert.ok(contrast(theme['action-bg'] ?? theme.accent, theme['accent-fg']) >= 4.5, selector);
    assert.ok(contrast(canvas, theme['accent-text']) >= 4.5, selector);
    themes++;
  }
  assert.equal(themes, 14);
});
