import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const require = createRequire(path.join(repoRoot, 'package.json'));
const { createServer } = require('vite');

let viteServer;
let modalFocusMod;
let escapeMod;
let gridMod;
let LIQUIPEDIA_DB;
let hadWindow = false;
let hadLocalStorage = false;
let hadDocument = false;

class FakeElement {
  constructor(tagName, attrs = {}, parent = null) {
    this.tagName = tagName.toUpperCase();
    this.attrs = { ...attrs };
    this.parentElement = parent;
    this.children = [];
    this.disabled = Boolean(attrs.disabled);
    this.tabIndex =
      attrs.tabindex !== undefined ? Number(attrs.tabindex) : this.isNativelyFocusable() ? 0 : -1;
    this.isConnected = true;
    this.focusCalls = [];
    if (parent) parent.children.push(this);
  }

  isNativelyFocusable() {
    return (
      this.tagName === 'BUTTON' ||
      (this.tagName === 'A' && Boolean(this.attrs.href)) ||
      this.tagName === 'INPUT' ||
      this.tagName === 'SELECT' ||
      this.tagName === 'TEXTAREA' ||
      this.tagName === 'SUMMARY'
    );
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? String(this.attrs[name]) : null;
  }

  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) && this.attrs[name] !== false;
  }

  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (selector === '[hidden], [inert]') {
        if (cur.hasAttribute('hidden') || cur.hasAttribute('inert')) return cur;
      } else if (selector === 'details:not([open])') {
        if (cur.tagName === 'DETAILS' && !cur.hasAttribute('open')) return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (matchesSimpleSelector(child, selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  focus(options) {
    this.focusCalls.push(options ?? null);
    if (globalThis.document) {
      globalThis.document.activeElement = this;
    }
  }
}

function matchesSimpleSelector(el, selector) {
  if (selector.includes('a[href]')) {
    return (
      (el.tagName === 'A' && el.hasAttribute('href')) ||
      (el.tagName === 'BUTTON' && !el.disabled && !el.hasAttribute('disabled')) ||
      (el.tagName === 'INPUT' && !el.disabled && el.getAttribute('type') !== 'hidden') ||
      (el.tagName === 'SELECT' && !el.disabled) ||
      (el.tagName === 'TEXTAREA' && !el.disabled) ||
      el.tagName === 'SUMMARY' ||
      (el.hasAttribute('tabindex') && el.getAttribute('tabindex') !== '-1') ||
      el.getAttribute('contenteditable') === 'true'
    );
  }
  if (selector === '[role="dialog"][aria-modal="true"]') {
    return el.getAttribute('role') === 'dialog' && el.getAttribute('aria-modal') === 'true';
  }
  if (selector === 'dialog[open]') {
    return el.tagName === 'DIALOG' && el.hasAttribute('open');
  }
  if (selector === '[role="dialog"], dialog[open]') {
    return el.getAttribute('role') === 'dialog' || (el.tagName === 'DIALOG' && el.hasAttribute('open'));
  }
  return false;
}

function createFakeDom() {
  const root = new FakeElement('div', { id: 'root' });
  const body = new FakeElement('body', {}, root);
  const doc = {
    body,
    documentElement: root,
    activeElement: body,
    querySelector(selector) {
      return root.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector) {
      return root.querySelectorAll(selector);
    },
  };
  return { root, body, doc };
}

function makeKeyEvent(key, extra = {}) {
  let defaultPrevented = false;
  return {
    key,
    shiftKey: Boolean(extra.shiftKey),
    altKey: Boolean(extra.altKey),
    ctrlKey: Boolean(extra.ctrlKey),
    metaKey: Boolean(extra.metaKey),
    repeat: Boolean(extra.repeat),
    isComposing: Boolean(extra.isComposing),
    get defaultPrevented() {
      return defaultPrevented;
    },
    preventDefault() {
      defaultPrevented = true;
    },
  };
}

before(async () => {
  hadWindow = typeof globalThis.window !== 'undefined';
  hadLocalStorage = typeof globalThis.localStorage !== 'undefined';
  hadDocument = typeof globalThis.document !== 'undefined';
  if (!hadWindow) {
    const memStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    globalThis.window = { localStorage: memStorage };
  }
  if (!hadLocalStorage) {
    globalThis.localStorage = globalThis.window.localStorage;
  }

  viteServer = await createServer({
    root: repoRoot,
    logLevel: 'error',
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
  });

  modalFocusMod = await viteServer.ssrLoadModule('/src/lib/modalFocus.ts');
  escapeMod = await viteServer.ssrLoadModule('/src/hooks/useModalEscape.ts');
  gridMod = await viteServer.ssrLoadModule('/src/lib/wikiVirtualGrid.ts');
  ({ LIQUIPEDIA_DB } = await viteServer.ssrLoadModule('/src/data/liquipediaPlayers.ts'));
});

after(async () => {
  if (viteServer) await viteServer.close();
  if (!hadDocument) delete globalThis.document;
  if (!hadLocalStorage) delete globalThis.localStorage;
  if (!hadWindow) delete globalThis.window;
});

test('opening PlayerDetailModal for iiTzTimmy moves initial focus out of background card into dialog close button (390px & desktop)', () => {
  const timmy = LIQUIPEDIA_DB.players.find((p) => p.name.toLowerCase() === 'iitztimmy');
  assert.ok(timmy, 'expected iiTzTimmy to exist in LIQUIPEDIA_DB');

  // Verify row lookup works for both 390px (1-col) and desktop (2-col)
  for (const width of [390, 1440]) {
    const cols = gridMod.getWikiGridColumns(width);
    const rowIdx = gridMod.findWikiItemRowIndex(LIQUIPEDIA_DB.players, timmy.id, cols);
    assert.ok(rowIdx >= 0, `expected valid row index for iiTzTimmy at ${width}px`);

    const { body, doc } = createFakeDom();
    globalThis.document = doc;

    // Background virtual grid card trigger button holds focus on click
    const bgTrigger = new FakeElement(
      'button',
      { 'data-wiki-player-id': timmy.id, 'aria-label': `查看 ${timmy.name} 详情` },
      body,
    );
    bgTrigger.focus();
    assert.equal(doc.activeElement, bgTrigger);

    // PlayerDetailModal mounts with role=dialog, aria-modal=true, tabIndex=-1
    const dialog = new FakeElement(
      'div',
      { role: 'dialog', 'aria-modal': 'true', 'aria-label': '选手详情', tabindex: '-1' },
      body,
    );
    const refreshBtn = new FakeElement('button', { type: 'button' }, dialog);
    const sourceLink = new FakeElement('a', { href: timmy.sourceUrl }, dialog);
    const closeBtn = new FakeElement('button', { type: 'button', 'aria-label': '关闭' }, dialog);
    const footerCloseBtn = new FakeElement('button', { type: 'button' }, dialog);

    assert.equal(escapeMod.topModal(), dialog);
    const focused = modalFocusMod.focusInitialModalTarget(dialog, closeBtn, doc.activeElement);

    assert.equal(focused, closeBtn, `at ${width}px initial focus should land on close button`);
    assert.equal(doc.activeElement, closeBtn);
    assert.notEqual(doc.activeElement, bgTrigger, 'initial focus must NOT remain on background trigger');
    assert.equal(dialog.contains(doc.activeElement), true);
    assert.deepEqual(closeBtn.focusCalls.at(-1), { preventScroll: true });

    // Verify all dialog interactive controls are discoverable in order
    const focusables = modalFocusMod.getModalFocusableElements(dialog);
    assert.deepEqual(focusables, [refreshBtn, sourceLink, closeBtn, footerCloseBtn]);
  }
});

test('Tab and Shift+Tab trap focus inside PlayerDetailModal without leaking to background, and respect hidden/closed details & nested modals', () => {
  const { body, doc } = createFakeDom();
  globalThis.document = doc;

  const bgButton = new FakeElement('button', { 'data-wiki-player-id': 'iitztimmy' }, body);
  const dialog = new FakeElement(
    'div',
    { role: 'dialog', 'aria-modal': 'true', tabindex: '-1' },
    body,
  );
  const firstBtn = new FakeElement('button', {}, dialog);
  const disabledBtn = new FakeElement('button', { disabled: true }, dialog);
  const hiddenWrap = new FakeElement('div', { hidden: true }, dialog);
  new FakeElement('button', {}, hiddenWrap);
  const closedDetails = new FakeElement('details', {}, dialog);
  const summaryEl = new FakeElement('summary', {}, closedDetails);
  new FakeElement('button', {}, closedDetails); // hidden inside closed <details>
  const lastBtn = new FakeElement('button', {}, dialog);

  const focusables = modalFocusMod.getModalFocusableElements(dialog);
  assert.deepEqual(focusables, [firstBtn, summaryEl, lastBtn]);
  assert.ok(!focusables.includes(disabledBtn));

  // Shift+Tab on first focusable wraps to last
  firstBtn.focus();
  const shiftWrap = makeKeyEvent('Tab', { shiftKey: true });
  modalFocusMod.trapModalTabKey(shiftWrap, dialog, escapeMod.topModal() === dialog, doc.activeElement);
  assert.equal(shiftWrap.defaultPrevented, true);
  assert.equal(doc.activeElement, lastBtn);

  // Tab on last focusable wraps to first
  const fwdWrap = makeKeyEvent('Tab', { shiftKey: false });
  modalFocusMod.trapModalTabKey(fwdWrap, dialog, escapeMod.topModal() === dialog, doc.activeElement);
  assert.equal(fwdWrap.defaultPrevented, true);
  assert.equal(doc.activeElement, firstBtn);

  // Middle element Tab lets native browser traversal handle movement inside dialog
  summaryEl.focus();
  const midTab = makeKeyEvent('Tab', { shiftKey: false });
  modalFocusMod.trapModalTabKey(midTab, dialog, escapeMod.topModal() === dialog, doc.activeElement);
  assert.equal(midTab.defaultPrevented, false);

  // If focus somehow escaped to background button, Tab pulls it back into dialog
  bgButton.focus();
  const rescueTab = makeKeyEvent('Tab', { shiftKey: false });
  modalFocusMod.trapModalTabKey(rescueTab, dialog, escapeMod.topModal() === dialog, doc.activeElement);
  assert.equal(rescueTab.defaultPrevented, true);
  assert.equal(doc.activeElement, firstBtn);

  // Nested modal on top (e.g. PeripheralDetailModal): PlayerDetailModal must yield
  const nestedDialog = new FakeElement(
    'div',
    { role: 'dialog', 'aria-modal': 'true', tabindex: '-1' },
    body,
  );
  const nestedBtn = new FakeElement('button', {}, nestedDialog);
  nestedBtn.focus();
  assert.equal(escapeMod.topModal(), nestedDialog);
  const nestedTab = makeKeyEvent('Tab', { shiftKey: false });
  modalFocusMod.trapModalTabKey(nestedTab, dialog, escapeMod.topModal() === dialog, doc.activeElement);
  assert.equal(nestedTab.defaultPrevented, false);
  assert.equal(doc.activeElement, nestedBtn);

  // Zero-focusable dialog falls back to dialog container itself (tabIndex=-1)
  const emptyDialog = new FakeElement(
    'div',
    { role: 'dialog', 'aria-modal': 'true', tabindex: '-1' },
    body,
  );
  const fallback = modalFocusMod.focusInitialModalTarget(emptyDialog, null, bgButton);
  assert.equal(fallback, emptyDialog);
  assert.equal(doc.activeElement, emptyDialog);
  const emptyTab = makeKeyEvent('Tab');
  modalFocusMod.trapModalTabKey(emptyTab, emptyDialog, true, doc.activeElement);
  assert.equal(emptyTab.defaultPrevented, true);
  assert.equal(doc.activeElement, emptyDialog);
});

test('Escape closes PlayerDetailModal first without triggering Bolin emergency stop, and restores focus to background trigger', () => {
  const { body, doc } = createFakeDom();
  globalThis.document = doc;

  const bgTrigger = new FakeElement('button', { 'data-wiki-player-id': 'iitztimmy' }, body);
  bgTrigger.focus();

  const dialog = new FakeElement(
    'div',
    { role: 'dialog', 'aria-modal': 'true', tabindex: '-1' },
    body,
  );
  const closeBtn = new FakeElement('button', { 'aria-label': '关闭' }, dialog);
  modalFocusMod.focusInitialModalTarget(dialog, closeBtn, doc.activeElement);
  assert.equal(doc.activeElement, closeBtn);

  let modalClosedCount = 0;
  let bolinStopCount = 0;

  // Model capture before the dialog's bubble listener.
  const onBolinEscapeCapture = (event) => {
    if (
      event.key === 'Escape' &&
      !event.repeat &&
      !event.isComposing &&
      !escapeMod.topModal()
    ) {
      bolinStopCount += 1;
    }
  };

  // Mirrors useModalEscape bubble-phase handler
  const onModalEscapeBubble = (event) => {
    if (event.key !== 'Escape' || event.isComposing || event.repeat || event.defaultPrevented) return;
    if (escapeMod.topModal() !== dialog) return;
    event.preventDefault();
    modalClosedCount += 1;
    // Unmount modal and restore focus to originating player trigger
    body.children = body.children.filter((child) => child !== dialog);
    bgTrigger.focus({ preventScroll: true });
  };

  // 1st Escape while PlayerDetailModal is open: modal closes, Bolin does NOT stop, focus restores
  const esc1 = makeKeyEvent('Escape');
  onBolinEscapeCapture(esc1);
  onModalEscapeBubble(esc1);
  assert.equal(esc1.defaultPrevented, true);
  assert.equal(modalClosedCount, 1);
  assert.equal(bolinStopCount, 0, 'Bolin emergency stop must NOT fire while PlayerDetailModal is open');
  assert.equal(doc.activeElement, bgTrigger, 'focus must return to original player trigger after Escape');

  // 2nd Escape after modal closed: Bolin emergency stop triggers normally
  const esc2 = makeKeyEvent('Escape');
  onBolinEscapeCapture(esc2);
  onModalEscapeBubble(esc2);
  assert.equal(bolinStopCount, 1);
  assert.equal(modalClosedCount, 1);
});

test('source-level integration guards preserve PlayerDetailModal focus wiring, Bolin Esc guard, and untouched sibling modals', () => {
  const modalSrc = fs.readFileSync(path.join(repoRoot, 'src/components/PlayerDetailModal.tsx'), 'utf8');
  assert.match(modalSrc, /import \{ topModal, useModalEscape \} from '\.\.\/hooks\/useModalEscape';/);
  assert.match(modalSrc, /import \{ focusInitialModalTarget, trapModalTabKey \} from '\.\.\/lib\/modalFocus';/);
  assert.match(modalSrc, /ref=\{closeButtonRef\}/);
  assert.match(modalSrc, /aria-label="关闭"/);
  assert.match(modalSrc, /role="dialog"/);
  assert.match(modalSrc, /aria-modal="true"/);
  assert.match(modalSrc, /tabIndex=\{-1\}/);
  assert.match(modalSrc, /focusInitialModalTarget\(dialog\.current, closeButtonRef\.current\)/);
  assert.match(modalSrc, /trapModalTabKey\(event, dialog\.current, topModal\(\) === dialog\.current\)/);

  const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /useLayoutEffect\(\(\) => bindBolinEscape\(modalOpen\), \[modalOpen\]\)/);

  const virtualGridSrc = fs.readFileSync(path.join(repoRoot, 'src/components/WikiPlayersVirtualGrid.tsx'), 'utf8');
  assert.match(virtualGridSrc, /data-wiki-player-id=\{p\.id\}/);
  assert.match(virtualGridSrc, /restoreFocusPlayerId/);
});
