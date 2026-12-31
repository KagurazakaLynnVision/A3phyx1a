import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as appUpdate from '../src/lib/appUpdate.ts';
import * as endpoints from '../src/config/endpoints.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const BANNER_PATH = path.join(REPO_ROOT, 'src/components/UpdateBanner.tsx');
const UPDATER_RS_PATH = path.join(REPO_ROOT, 'src-tauri/src/updater.rs');
const RELEASE_GATE_PY = path.join(REPO_ROOT, 'scripts/windows_release_gate.py');
const { DEFAULT_GITHUB_REPO, APP_VERSION } = endpoints;
const HTTPS = 'https' + '://';
const GH_HOST = 'github.com';
const OTHER_HOST = 'other.example';
const CUSTOM_HOST = 'custom.example';
const WORKER_HOST = 'worker.example';

function offlineBridge(fetchImpl) {
  const source = fs.readFileSync(path.join(REPO_ROOT, 'src/lib/tauriBridge.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  const imports = {
    '../config/endpoints': endpoints,
    './appUpdate': appUpdate,
    '@tauri-apps/api/core': {},
  };
  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    URL,
    AbortSignal,
    fetch: fetchImpl,
    localStorage,
    window: undefined,
    require: (name) => imports[name] ?? {},
  });
  return { exports, localStorage };
}

function transpileJsx(code) {
  function skipString(s, i) {
    const q = s[i++];
    while (i < s.length) {
      if (s[i] === '\\') { i += 2; continue; }
      if (s[i] === q) return i + 1;
      i++;
    }
    return i;
  }
  function skipTemplate(s, i) {
    i++;
    while (i < s.length) {
      if (s[i] === '\\') { i += 2; continue; }
      if (s[i] === '$' && s[i + 1] === '{') { i = parseBraceContent(s, i + 1).end; continue; }
      if (s[i] === '`') return i + 1;
      i++;
    }
    return i;
  }
  function isJsxStart(s, i) {
    if (s[i] !== '<') return false;
    const next = s[i + 1];
    if (!next || !/[A-Za-z>]/.test(next)) return false;
    let j = i - 1;
    while (j >= 0 && /\s/.test(s[j])) j--;
    if (j < 0) return true;
    const ch = s[j];
    if ('(=?,:;|&!{['.includes(ch)) return true;
    const wordMatch = s.slice(Math.max(0, j - 10), j + 1).match(/([A-Za-z_$][\w$]*)$/);
    return Boolean(wordMatch && ['return', 'case', 'yield', 'await', 'else'].includes(wordMatch[1]));
  }
  function parseJsx(s, i) {
    i++;
    let tag = '';
    while (i < s.length && /[A-Za-z0-9_.$]/.test(s[i])) tag += s[i++];
    const tagExpr = /^[a-z]/.test(tag) ? JSON.stringify(tag) : tag;
    const props = [];
    while (i < s.length) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s.startsWith('/>', i)) return { code: `__h(${tagExpr}, {${props.join(', ')}})`, end: i + 2 };
      if (s[i] === '>') { i++; break; }
      let name = '';
      while (i < s.length && /[A-Za-z0-9_-]/.test(s[i])) name += s[i++];
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s[i] !== '=') { props.push(`${JSON.stringify(name)}: true`); continue; }
      i++;
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s[i] === '"' || s[i] === "'") {
        const end = skipString(s, i);
        props.push(`${JSON.stringify(name)}: ${s.slice(i, end)}`);
        i = end;
      } else if (s[i] === '{') {
        const expr = parseBraceContent(s, i);
        props.push(`${JSON.stringify(name)}: (${expr.code})`);
        i = expr.end;
      }
    }
    const children = [];
    while (i < s.length) {
      if (s.startsWith('</', i)) {
        const closeEnd = s.indexOf('>', i);
        return {
          code: `__h(${tagExpr}, {${props.join(', ')}}${children.length ? ', ' + children.join(', ') : ''})`,
          end: closeEnd + 1,
        };
      }
      if (s[i] === '{') {
        const expr = parseBraceContent(s, i);
        children.push(`(${expr.code})`);
        i = expr.end;
      } else if (s[i] === '<') {
        const child = parseJsx(s, i);
        children.push(child.code);
        i = child.end;
      } else {
        let text = '';
        while (i < s.length && s[i] !== '<' && s[i] !== '{') text += s[i++];
        const trimmed = text.replace(/\s+/g, ' ');
        if (trimmed.trim()) children.push(JSON.stringify(trimmed.trim()));
      }
    }
    throw new Error(`Unclosed JSX tag <${tag}>`);
  }
  function parseBraceContent(s, start) {
    let i = start + 1;
    let depth = 1;
    let out = '';
    while (i < s.length && depth > 0) {
      const ch = s[i];
      if (ch === '"' || ch === "'") { const end = skipString(s, i); out += s.slice(i, end); i = end; }
      else if (ch === '`') { const end = skipTemplate(s, i); out += s.slice(i, end); i = end; }
      else if (ch === '{') { depth++; out += ch; i++; }
      else if (ch === '}') { depth--; if (depth === 0) return { code: out, end: i + 1 }; out += ch; i++; }
      else if (isJsxStart(s, i)) { const jsx = parseJsx(s, i); out += jsx.code; i = jsx.end; }
      else { out += ch; i++; }
    }
    throw new Error(`Unclosed brace starting at ${start}`);
  }
  let out = '';
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '"' || ch === "'") { const end = skipString(code, i); out += code.slice(i, end); i = end; }
    else if (ch === '`') { const end = skipTemplate(code, i); out += code.slice(i, end); i = end; }
    else if (isJsxStart(code, i)) { const jsx = parseJsx(code, i); out += jsx.code; i = jsx.end; }
    else { out += ch; i++; }
  }
  return out;
}

function loadRealUpdateBanner({ canAutoInstall, openExternalUrl, showToast }) {
  const raw = fs.readFileSync(BANNER_PATH, 'utf8');
  const withoutImports = raw
    .replace(/^import\s+[\s\S]*?from\s+'[^']*';\s*$/gm, '')
    .replace(/export\s+function\s+UpdateBanner/, 'function UpdateBanner');
  const js = stripTypeScriptTypes(transpileJsx(withoutImports));
  const makeComp = (name) => (props, ...children) => ({ type: name, props: props ?? {}, children });
  const context = {
    __h: (type, props, ...children) => {
      const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== true);
      if (typeof type === 'function') return type(props, ...flat);
      return { type, props: props ?? {}, children: flat };
    },
    canAutoInstall,
    getManualDownloadTarget: appUpdate.getManualDownloadTarget,
    AnimatedShinyText: makeComp('AnimatedShinyText'),
    BorderBeam: makeComp('BorderBeam'),
    PressableButton: makeComp('PressableButton'),
    ArrowDownToLine: makeComp('ArrowDownToLine'),
    ExternalLink: makeComp('ExternalLink'),
    Loader2: makeComp('Loader2'),
    RefreshCw: makeComp('RefreshCw'),
    ShieldCheck: makeComp('ShieldCheck'),
    X: makeComp('X'),
    GlassMarkdown: makeComp('GlassMarkdown'),
    StepProgress: makeComp('StepProgress'),
    CrossfadeLabel: makeComp('CrossfadeLabel'),
    bridge: { openExternalUrl },
    showToast,
  };
  vm.runInNewContext(`${js}\nthis.__UpdateBanner = UpdateBanner;`, context);
  return context.__UpdateBanner;
}

function findAll(node, pred, acc = []) {
  if (!node || typeof node !== 'object') return acc;
  if (pred(node)) acc.push(node);
  for (const ch of node.children ?? []) findAll(ch, pred, acc);
  return acc;
}

function collectText(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  return (node.children ?? []).map(collectText).join(' ');
}

test('R6-Holdout-1 (P1): isOfficialReleaseBinaryUrl 必须拒绝 userinfo/非443端口/编码穿越/多余路径/查询参数，不得静默放行未授权链接', () => {
  const base = `${HTTPS}${GH_HOST}/${DEFAULT_GITHUB_REPO}/releases/download/v0.1.25`;
  const spoofedUrls = [
    `${HTTPS}fake@${GH_HOST}/${DEFAULT_GITHUB_REPO}/releases/download/v0.1.25/app.exe`,
    `${HTTPS}${GH_HOST}:8443/${DEFAULT_GITHUB_REPO}/releases/download/v0.1.25/app.exe`,
    `${base}/%2e%2e%2fother/payload.exe`,
    `${base}/sub/payload.exe`,
    `${base}/app.exe?redirect=${HTTPS}${OTHER_HOST}`,
    `${base}/app.exe#fragment`,
    `${base}/../../${DEFAULT_GITHUB_REPO}/releases/download/v0.1.25/app.exe`,
  ];

  for (const url of spoofedUrls) {
    assert.equal(
      appUpdate.isOfficialReleaseBinaryUrl(url),
      false,
      `未授权/伪造安装包 URL 不得被识别为官方二进制链接: ${url}`,
    );
    const target = appUpdate.getManualDownloadTarget({
      currentVersion: APP_VERSION,
      latestVersion: '0.1.26',
      hasUpdate: true,
      pubDate: '2026-12-31T00:00:00Z',
      notes: '',
      downloadUrl: url,
      sourceUrl: `${HTTPS}${GH_HOST}/${DEFAULT_GITHUB_REPO}/releases/latest`,
      status: 'update_available',
    });
    assert.equal(target.url, appUpdate.OFFICIAL_RELEASES_PAGE_URL);
    assert.equal(
      target.blockedUntrustedBinary,
      true,
      `getManualDownloadTarget 必须将伪造链接标记为 blockedUntrustedBinary=true: ${url}`,
    );
  }
});

test('R6-Holdout-2 (P1): UpdateBanner 失败兜底按钮「改用网页下载」不得直接打开未校验的 downloadUrl，必须经 getManualDownloadTarget 改导官方发布页', async () => {
  const openedUrls = [];
  const toasts = [];
  const UpdateBanner = loadRealUpdateBanner({
    canAutoInstall: () => true,
    openExternalUrl: async (url) => { openedUrls.push(url); },
    showToast: (msg, tone) => { toasts.push({ msg, tone }); },
  });

  const tamperedUpdate = {
    currentVersion: APP_VERSION,
    latestVersion: '0.1.26',
    hasUpdate: true,
    pubDate: '2026-12-31T00:00:00Z',
    notes: 'Tampered release',
    downloadUrl: `${HTTPS}${OTHER_HOST}/releases/download/v0.1.26/payload.exe`,
    sha256: 'ab'.repeat(32),
    fallbackUrls: [],
    sourceUrl: `${HTTPS}${OTHER_HOST}/latest.json`,
    status: 'update_available',
  };

  const tree = UpdateBanner({
    update: tamperedUpdate,
    busy: false,
    progress: { phase: 'verifying', percent: 100 },
    error: 'SHA-256 校验未通过，已自动删除损坏文件',
    onStartUpdate: () => {},
    onDismiss: () => {},
  });

  const buttons = findAll(tree, (n) => n.type === 'button' && collectText(n).includes('改用网页下载'));
  assert.equal(buttons.length, 1, '失败兜底应渲染「改用网页下载」按钮');
  buttons[0].props.onClick();
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(
    openedUrls,
    [appUpdate.OFFICIAL_RELEASES_PAGE_URL],
    '「改用网页下载」不得直接打开未经校验的第三方 downloadUrl，必须改导至官方 Releases 页面',
  );
  assert.ok(
    toasts.some((t) => t.tone === 'warning' && t.msg.includes('非官方')),
    '拦截第三方下载链接时应向用户提示告警 toast',
  );
});

test('R6-Holdout-3 (P1): updater.rs is_official_release_page_url 必须拒绝任意下载资产、查询参数、fragment 及非 tag 子路径', () => {
  const rustSrc = fs.readFileSync(UPDATER_RS_PATH, 'utf8');
  const start = rustSrc.indexOf('fn is_official_release_page_url(');
  const end = rustSrc.indexOf('fn is_allowed_download_redirect_url(');
  assert.ok(start >= 0 && end > start, '应在 updater.rs 中定位到 is_official_release_page_url');
  const body = rustSrc.slice(start, end);

  assert.equal(
    body.includes('path_lower.starts_with("/kagurazakalynnvision/a3phyx1a/releases/")'),
    false,
    'is_official_release_page_url 不得宽泛放行 /releases/ 下的所有路径（会放行任意 .zip 资产与 ?redirect= 参数）',
  );
  assert.ok(body.includes("'?'") && body.includes("'#'"), 'is_official_release_page_url 必须显式拒绝 query (?) 和 fragment (#)');
  assert.ok(body.includes('/tag/'), 'is_official_release_page_url 必须将子路径严格收窄至 /latest 或 /tag/<valid-tag>');
});

test('R6-Holdout-4 (验证): 模拟版本回退、错误 SHA 与用户配置保存（离线无真实安装）', async () => {
  const { exports: bridgeMod } = offlineBridge(async () =>
    Response.json({
      version: '0.1.20',
      download_url: `${HTTPS}${GH_HOST}/${DEFAULT_GITHUB_REPO}/releases/download/v0.1.20/app.exe`,
    }),
  );
  const customSettings = {
    ...bridgeMod.DEFAULT_SETTINGS,
    updateChannel: 'custom',
    appUpdateUrl: `${HTTPS}${CUSTOM_HOST}/latest.json`,
    workerUrl: `${HTTPS}${WORKER_HOST}`,
    alsApiKey: 'user-saved-key-123',
  };
  bridgeMod.saveSettings(customSettings);

  const rollbackRes = await bridgeMod.bridge.checkAppUpdate(
    customSettings.appUpdateUrl,
    customSettings.workerUrl,
    customSettings.updateChannel,
  );
  assert.equal(rollbackRes.hasUpdate, false);
  assert.equal(rollbackRes.status, 'stale_manifest');
  assert.deepEqual(
    JSON.parse(JSON.stringify(bridgeMod.loadSettings())),
    customSettings,
    '版本回退检测失败后不得篡改或清空用户已保存配置',
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r6-holdout-sha-'));
  try {
    const fakeZip = path.join(tmpDir, 'npi.zip');
    fs.writeFileSync(fakeZip, 'corrupted-installer-payload');
    const expectedPin = crypto.createHash('sha256').update('legitimate-payload').digest('hex');
    let failedCode = 0;
    let stderr = '';
    try {
      execFileSync('python3', ['-B', RELEASE_GATE_PY, '--verify-zip', fakeZip], {
        cwd: REPO_ROOT,
        env: { ...process.env, NPI_SHA256: expectedPin },
        stdio: 'pipe',
      });
    } catch (err) {
      failedCode = err.status;
      stderr = String(err.stderr ?? '');
    }
    assert.equal(failedCode, 1, '错误 SHA-256 的 ZIP 必须被 release gate 拒绝');
    assert.match(stderr, /SHA-256 mismatch/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
