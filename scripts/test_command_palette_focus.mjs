import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server;
let restorePaletteFocus;

before(async () => {
  server = await createServer({
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  ({ restorePaletteFocus } = await server.ssrLoadModule('/src/lib/modalFocus.ts'));
});

after(async () => {
  delete globalThis.document;
  await server.close();
});

function afterUnmount() {
  const body = {};
  globalThis.document = { body, activeElement: body, querySelector: () => null };
  const control = (tabIndex) => ({
    tabIndex,
    isConnected: true,
    closest: () => null,
    getClientRects: () => [{}],
    focus(options) {
      assert.deepEqual(options, { preventScroll: true });
      document.activeElement = this;
    },
  });
  return { trigger: control(0), main: control(-1) };
}

test('return to the original control after lazy input removal, including a tap that never focused the button', () => {
  for (const entry of ['390px dock', '1440px rail', 'classic sidebar', 'Ctrl+K input']) {
    const { trigger, main } = afterUnmount();
    restorePaletteFocus(trigger, main);
    assert.equal(document.activeElement, trigger, entry);
  }
});

test('use main when a breakpoint or navigation removes the opener, or a shortcut has no target', () => {
  for (const changes of [
    { isConnected: false, closest: () => assert.fail('detached opener inspected') },
    { getClientRects: () => [] },
    { checkVisibility: () => false },
    { closest: (selector) => selector.includes('[inert]') ? {} : null },
    { disabled: true },
    null,
  ]) {
    const { trigger, main } = afterUnmount();
    restorePaletteFocus(changes && Object.assign(trigger, changes), main);
    assert.equal(document.activeElement, main);
  }
});

test('a command that moves focus or opens another dialog keeps ownership', () => {
  const { trigger, main } = afterUnmount();
  const next = {};
  document.activeElement = next;
  restorePaletteFocus(trigger, main);
  assert.equal(document.activeElement, next);
  document.activeElement = document.body;
  document.querySelector = () => ({});
  restorePaletteFocus(trigger, main);
  assert.equal(document.activeElement, document.body);
});

test('every button passes its own element before lazy mount and all dismissals share the App close path', () => {
  const read = (path) => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
  const app = read('App.tsx');
  const palette = read('components/CommandPalette.tsx');
  assert.match(read('components/LiquidGlassDock.tsx'), /onOpenPalette\(e.currentTarget\)/);
  assert.match(read('components/ApexRail.tsx'), /onSearch\(e.currentTarget\)/);
  assert.match(read('components/ApexRail.tsx'), /onBrowsePresets\(e.currentTarget\)/);
  assert.equal(read('components/Sidebar.tsx').match(/onOpenCommandPalette\(e.currentTarget\)/g)?.length, 2);
  assert.match(app, /paletteTrigger.current = trigger;[\s\S]*setPaletteOpen\(true\)/);
  assert.match(app, /openPalette\(document.activeElement instanceof HTMLElement/);
  assert.match(app, /useLayoutEffect\(\(\) => \{[\s\S]*restorePaletteFocus\(trigger, mainRef.current\)/);
  assert.match(app, /onOpenChange=\{setPaletteOpen\}/);
  assert.match(palette, /useModalEscape\(open, \(\) => onOpenChange\(false\)\)/);
  assert.match(palette, /onClick=\{\(\) => onOpenChange\(false\)\}/);
  assert.match(palette, /onOpenChange\(false\);\s*fn\(\);/);
});
