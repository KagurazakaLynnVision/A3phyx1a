import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

const indexCss = read('src/index.css');
const appTsx = read('src/App.tsx');
const hostCpp = read('src-tauri/product-host/host.cpp') + read('src-tauri/host-backdrop/material.h');

test('CSS defines Apple full-window rounded corners and top-layer single neutral specular rim', () => {
  // Keeps baseline :root token while applying responsive Apple radius on active frameless glass
  assert.match(indexCss, /--shell-radius:\s*14px;/);
  assert.match(
    indexCss,
    /html\.tauri-frameless:not\(\.game-mode, \[data-glass-mode="off"\], \.window-maximized\)\s*\{\s*--shell-radius:\s*clamp\(14px, 2\.2vmin, 20px\);/,
  );

  // Outer .gemini-ambient clips children cleanly with border-radius and overflow: hidden
  assert.match(
    indexCss,
    /html\.tauri-frameless:not\(\.game-mode, \[data-glass-mode="off"\], \.window-maximized\) \.gemini-ambient,[\s\S]*?position:\s*relative;[\s\S]*?border-width:\s*0;[\s\S]*?border-radius:\s*var\(--shell-radius\);[\s\S]*?overflow:\s*hidden;/,
  );

  // Single thin highlight rim sits above children via ::after with pointer-events: none and neutral tokens
  assert.match(
    indexCss,
    /html\.tauri-frameless:not\(\.game-mode, \[data-glass-mode="off"\], \.window-maximized\) \.gemini-ambient::after\s*\{[\s\S]*?content:\s*"";[\s\S]*?position:\s*absolute;[\s\S]*?inset:\s*0;[\s\S]*?border-radius:\s*inherit;[\s\S]*?pointer-events:\s*none;[\s\S]*?box-shadow:\s*inset 0 0 0 1px var\(--shell-rim\),\s*inset 0 1px 0 var\(--shell-rim-top\);/,
  );

  // Transparent passthrough outside corners remains intact (never fake black backing)
  assert.match(
    indexCss,
    /html\.tauri-frameless,\s*html\.tauri-frameless body,\s*html\.tauri-frameless #root\s*\{\s*background:\s*transparent !important;/,
  );
});

test('Maximized, game-mode, solid, reduced-transparency, high-contrast, and forced-colors disable rounded frame and rim', () => {
  assert.match(
    indexCss,
    /html\.window-maximized \.gemini-ambient,\s*html\.tauri-frameless\[data-host-glass="on"\]\.window-maximized \.gemini-ambient,\s*html\.game-mode \.gemini-ambient,\s*html\[data-glass-mode="off"\] \.gemini-ambient\s*\{\s*border-radius:\s*0;\s*border-width:\s*0;\s*box-shadow:\s*none;\s*\}/,
  );
  assert.match(
    indexCss,
    /html\.window-maximized \.gemini-ambient::after,\s*html\.game-mode \.gemini-ambient::after,\s*html\[data-glass-mode="off"\] \.gemini-ambient::after\s*\{\s*content:\s*none;\s*\}/,
  );
  assert.match(
    indexCss,
    /@media \(prefers-reduced-transparency: reduce\), \(prefers-contrast: more\), \(forced-colors: active\)\s*\{\s*html\.tauri-frameless \.gemini-ambient\s*\{\s*border-radius:\s*0;\s*border-width:\s*0;\s*box-shadow:\s*none;\s*\}\s*html\.tauri-frameless \.gemini-ambient::after\s*\{\s*content:\s*none;\s*\}\s*\}/,
  );
});

test('App.tsx reflects windowMaximized onto documentElement class list and cleans up on unmount', () => {
  assert.match(appTsx, /root\.classList\.toggle\('window-maximized', windowMaximized\);/);
  assert.match(appTsx, /root\.classList\.remove\('tauri-frameless'\);/);
  assert.match(appTsx, /root\.classList\.remove\('window-maximized'\);/);
  assert.match(appTsx, /onMaximizedChange=\{setWindowMaximized\}/);
});

test('host.cpp saves, sets, resyncs on resize/maximize, and restores DWMWA_WINDOW_CORNER_PREFERENCE without SetWindowRgn', () => {
  assert.match(hostCpp, /DWM_WINDOW_CORNER_PREFERENCE corner = DWMWCP_DEFAULT;/);
  assert.match(hostCpp, /changedCorner\{\}/);
  assert.match(hostCpp, /IsZoomed\(hwnd\) \? DWMWCP_DONOTROUND : DWMWCP_ROUND/);
  assert.match(hostCpp, /DwmGetWindowAttribute\(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &corner, sizeof corner\)/);
  assert.match(hostCpp, /DwmSetWindowAttribute\(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &desired, sizeof desired\)/);
  assert.match(hostCpp, /if \(changedCorner\) record\(DwmSetWindowAttribute\(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &corner, sizeof corner\)\);/);
  assert.match(hostCpp, /active->syncCorner\(\);/);
  assert.match(hostCpp, /DWMWA_BORDER_COLOR, &noBorder/);
  assert.match(hostCpp, /DWMWA_COLOR_NONE/);
  // Must never use SetWindowRgn (would break HostBackdropBrush / WS_EX_NOREDIRECTIONBITMAP)
  assert.doesNotMatch(hostCpp, /SetWindowRgn/);
});
