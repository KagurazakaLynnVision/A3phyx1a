import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const APP_UPDATE_URL = new URL('../src/lib/appUpdate.ts', import.meta.url);
const BANNER_URL = new URL('../src/components/UpdateBanner.tsx', import.meta.url);

const HTTPS = 'https' + '://';
const EXAMPLE_HOST = 'releases.example';

function loadAppUpdate() {
  const raw = fs.readFileSync(APP_UPDATE_URL, 'utf8');
  const js = stripTypeScriptTypes(raw)
    .replace(
      /import\s*\{[\s\S]*?\}\s*from\s*'[^']*endpoints\.ts';/,
      `const DEFAULT_GITHUB_REPO = 'owner/repo'; const buildChannelEndpoints = () => ({ appManifestUrl: '${HTTPS}${EXAMPLE_HOST}/latest.json' });`,
    )
    .replace(/import\s+type\s+\{[\s\S]*?\}\s*from\s*'[^']*';/g, '');
  const esm = `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`;
  return import(esm);
}

// Minimal recursive JSX-to-__h transpiler for testing UpdateBanner.tsx offline with zero external deps.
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
    i++; // `
    while (i < s.length) {
      if (s[i] === '\\') { i += 2; continue; }
      if (s[i] === '$' && s[i + 1] === '{') {
        i = parseBraceContent(s, i + 1).end;
        continue;
      }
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
    i++; // <
    let tag = '';
    while (i < s.length && /[A-Za-z0-9_.$]/.test(s[i])) tag += s[i++];
    const tagExpr = /^[a-z]/.test(tag) ? JSON.stringify(tag) : tag;

    const props = [];
    while (i < s.length) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s.startsWith('/>', i)) {
        return { code: `__h(${tagExpr}, {${props.join(', ')}})`, end: i + 2 };
      }
      if (s[i] === '>') {
        i++;
        break;
      }
      let name = '';
      while (i < s.length && /[A-Za-z0-9_-]/.test(s[i])) name += s[i++];
      if (!name) throw new Error(`Unexpected char in JSX props at ${i}: ${s.slice(i, i + 20)}`);
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s[i] !== '=') {
        props.push(`${JSON.stringify(name)}: true`);
        continue;
      }
      i++; // =
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s[i] === '"' || s[i] === "'") {
        const end = skipString(s, i);
        props.push(`${JSON.stringify(name)}: ${s.slice(i, end)}`);
        i = end;
      } else if (s[i] === '{') {
        const expr = parseBraceContent(s, i);
        props.push(`${JSON.stringify(name)}: (${expr.code})`);
        i = expr.end;
      } else {
        throw new Error(`Unexpected prop value at ${i}: ${s.slice(i, i + 20)}`);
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
      if (ch === '"' || ch === "'") {
        const end = skipString(s, i);
        out += s.slice(i, end);
        i = end;
      } else if (ch === '`') {
        const end = skipTemplate(s, i);
        out += s.slice(i, end);
        i = end;
      } else if (ch === '{') {
        depth++;
        out += ch;
        i++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) return { code: out, end: i + 1 };
        out += ch;
        i++;
      } else if (isJsxStart(s, i)) {
        const jsx = parseJsx(s, i);
        out += jsx.code;
        i = jsx.end;
      } else {
        out += ch;
        i++;
      }
    }
    throw new Error(`Unclosed brace starting at ${start}`);
  }

  let out = '';
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '"' || ch === "'") {
      const end = skipString(code, i);
      out += code.slice(i, end);
      i = end;
    } else if (ch === '`') {
      const end = skipTemplate(code, i);
      out += code.slice(i, end);
      i = end;
    } else if (isJsxStart(code, i)) {
      const jsx = parseJsx(code, i);
      out += jsx.code;
      i = jsx.end;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

function loadUpdateBanner({ canAutoInstall }) {
  const raw = fs.readFileSync(BANNER_URL, 'utf8');
  const withoutImports = raw
    .replace(/^import\s+[\s\S]*?from\s+'[^']*';\s*$/gm, '')
    .replace(/export\s+function\s+UpdateBanner/, 'function UpdateBanner');
  const jsxConverted = transpileJsx(withoutImports);
  const js = stripTypeScriptTypes(jsxConverted);

  const makeComp = (name) => {
    const comp = (props, ...children) => ({ type: name, props: props ?? {}, children });
    Object.defineProperty(comp, 'name', { value: name });
    return comp;
  };
  const context = {
    __h: (type, props, ...children) => {
      const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== true);
      if (typeof type === 'function') return type(props, ...flat);
      return { type, props: props ?? {}, children: flat };
    },
    canAutoInstall,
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
    bridge: { openExternalUrl: async () => {} },
    showToast: () => {},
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

const sampleUpdate = {
  currentVersion: '0.1.24',
  latestVersion: '0.1.25',
  hasUpdate: true,
  pubDate: '2026-12-30T00:00:00Z',
  notes: 'Bug fixes',
  downloadUrl: `${HTTPS}${EXAMPLE_HOST}/releases/download/v0.1.25/app.exe`,
  sha256: 'ab'.repeat(32),
  fallbackUrls: [],
  sourceUrl: `${HTTPS}${EXAMPLE_HOST}/latest.json`,
  status: 'update_available',
};

test('default policy in appUpdate.ts keeps auto-install disabled', async () => {
  const appUpdate = await loadAppUpdate();
  assert.equal(appUpdate.AUTO_INSTALL_SIGNATURE_VERIFIED, false);
  assert.equal(appUpdate.canAutoInstall(sampleUpdate), false);
});

test('manual download error under default disabled auto-install must not show retry-update copy or silent-install steps', async () => {
  const appUpdate = await loadAppUpdate();
  const UpdateBanner = loadUpdateBanner({ canAutoInstall: appUpdate.canAutoInstall });
  const tree = UpdateBanner({
    update: sampleUpdate,
    busy: false,
    progress: null,
    error: '无法打开系统浏览器，请稍后再试',
    onStartUpdate: () => {},
    onDismiss: () => {},
  });

  const labels = findAll(tree, (n) => n.type === 'CrossfadeLabel').map((n) => n.props.value);
  assert.deepEqual(labels, ['重新打开官方发布页']);
  assert.equal(findAll(tree, (n) => n.type === 'RefreshCw').length, 0);
  assert.equal(findAll(tree, (n) => n.type === 'ExternalLink').length, 1);
  assert.equal(findAll(tree, (n) => n.type === 'StepProgress').length, 0);

  const alerts = findAll(tree, (n) => n.props?.role === 'alert');
  assert.equal(alerts.length, 1);
  assert.match(collectText(alerts[0]), /无法打开系统浏览器/);
});

test('manual mode hides silent-install progress bar, steps and phase copy even with stale progress state', async () => {
  const appUpdate = await loadAppUpdate();
  const UpdateBanner = loadUpdateBanner({ canAutoInstall: appUpdate.canAutoInstall });

  const errorTree = UpdateBanner({
    update: sampleUpdate,
    busy: false,
    progress: { phase: 'installing', percent: 80, message: '正在静默安装并自动重启…' },
    error: '手动打开失败',
    onStartUpdate: () => {},
    onDismiss: () => {},
  });
  assert.equal(findAll(errorTree, (n) => n.type === 'StepProgress').length, 0);
  assert.equal(collectText(errorTree).includes('正在静默安装'), false);

  const busyTree = UpdateBanner({
    update: sampleUpdate,
    busy: true,
    progress: { phase: 'downloading', downloaded: 1024 * 1024, total: 2 * 1024 * 1024, percent: 50 },
    error: null,
    onStartUpdate: () => {},
    onDismiss: () => {},
  });
  const busyLabels = findAll(busyTree, (n) => n.type === 'CrossfadeLabel').map((n) => n.props.value);
  assert.deepEqual(busyLabels, ['正在打开官方发布页…']);
  assert.equal(findAll(busyTree, (n) => n.type === 'StepProgress').length, 0);
  assert.equal(collectText(busyTree).includes('正在下载更新'), false);
});

test('manual mode normal state displays official releases page button and external-link icon', async () => {
  const appUpdate = await loadAppUpdate();
  const UpdateBanner = loadUpdateBanner({ canAutoInstall: appUpdate.canAutoInstall });
  let clicked = 0;
  const tree = UpdateBanner({
    update: sampleUpdate,
    busy: false,
    progress: null,
    error: null,
    onStartUpdate: () => { clicked += 1; },
    onDismiss: () => {},
  });

  const labels = findAll(tree, (n) => n.type === 'CrossfadeLabel').map((n) => n.props.value);
  assert.deepEqual(labels, ['前往官方发布页']);
  assert.equal(findAll(tree, (n) => n.type === 'ExternalLink').length, 1);
  assert.equal(findAll(tree, (n) => n.type === 'StepProgress').length, 0);

  const [btn] = findAll(tree, (n) => n.type === 'PressableButton');
  assert.ok(btn);
  btn.props.onClick();
  assert.equal(clicked, 1);
});

test('auto-install branch retains retry-update copy and step progress when direct is enabled (mocked)', () => {
  const UpdateBanner = loadUpdateBanner({ canAutoInstall: () => true });
  const errorTree = UpdateBanner({
    update: sampleUpdate,
    busy: false,
    progress: { phase: 'downloading', downloaded: 512, total: 1024, percent: 50 },
    error: '网络中断',
    onStartUpdate: () => {},
    onDismiss: () => {},
  });
  const labels = findAll(errorTree, (n) => n.type === 'CrossfadeLabel').map((n) => n.props.value);
  assert.deepEqual(labels, ['重试更新']);
  assert.equal(findAll(errorTree, (n) => n.type === 'RefreshCw').length, 1);
  assert.equal(findAll(errorTree, (n) => n.type === 'StepProgress').length, 1);
  assert.equal(findAll(errorTree, (n) => n.type === 'StepProgress')[0].props.failed, true);
});
