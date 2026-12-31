import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as endpoints from '../src/config/endpoints.ts';
import * as appUpdate from '../src/lib/appUpdate.ts';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const writes: Array<{ key: string; value: string }> = [];
  const removals: string[] = [];
  return {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      const str = String(value);
      writes.push({ key, value: str });
      store.set(key, str);
    },
    removeItem: (key: string) => {
      removals.push(key);
      store.delete(key);
    },
    clear: () => store.clear(),
    get size() {
      return store.size;
    },
    writes,
    removals,
  };
}

function loadOfflineBridge(initialStorage: Record<string, string> = {}) {
  const source = read('src/lib/tauriBridge.ts');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const localStorage = createMemoryStorage(initialStorage);
  const consoleLogs: unknown[][] = [];
  const consoleErrors: unknown[][] = [];
  const consoleWarns: unknown[][] = [];
  const imports: Record<string, unknown> = {
    '../config/endpoints': endpoints,
    './appUpdate': appUpdate,
    '@tauri-apps/api/core': { invoke: () => { throw new Error('offline test: IPC forbidden'); } },
  };
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(outputText, {
    exports,
    localStorage,
    URL,
    AbortSignal,
    console: {
      log: (...args: unknown[]) => consoleLogs.push(args),
      warn: (...args: unknown[]) => consoleWarns.push(args),
      error: (...args: unknown[]) => consoleErrors.push(args),
    },
    require: (name: string) => imports[name] ?? {},
  });
  return {
    localStorage,
    consoleLogs,
    consoleWarns,
    consoleErrors,
    DEFAULT_SETTINGS: exports.DEFAULT_SETTINGS as Record<string, unknown>,
    loadSettings: exports.loadSettings as () => Record<string, unknown>,
  };
}

test('1. 缺失、损坏 JSON、null、数组与原始类型均回退默认值且不改写 localStorage', () => {
  const cases = [
    undefined,
    '{bad json',
    'null',
    '[]',
    '["corrupt"]',
    '123',
    '"hello"',
    'true',
  ];

  for (const raw of cases) {
    const initial: Record<string, string> = raw === undefined ? {} : { 'apex-studio-settings': raw };
    const mod = loadOfflineBridge(initial);
    const loaded = mod.loadSettings();
    assert.deepEqual(loaded, mod.DEFAULT_SETTINGS, `输入 ${String(raw)} 必须回退到默认值`);
    assert.equal('0' in loaded, false, '数组元素不得污染设置对象键');
    assert.equal(mod.localStorage.writes.length, 0, 'loadSettings 不得自动覆盖 localStorage');
    assert.equal(mod.localStorage.removals.length, 0, 'loadSettings 不得删除 localStorage 原字节');
    if (raw !== undefined) {
      assert.equal(mod.localStorage.getItem('apex-studio-settings'), raw);
    }
  }
});

test('2. 混合污染对象：拒绝非法类型/枚举/越界数值，保留合法字段与定制 URL，且不泄露隐私字段', () => {
  const syntheticKey = 'synthetic-secret-key-do-not-log';
  const raw = JSON.stringify({
    alsApiKey: syntheticKey,
    workerUrl: 'https://worker.example',
    sharedAlsProxyUrl: '',
    livePredatorCutoffEnabled: 'yes',
    updateChannel: 'evil-channel',
    appUpdateUrl: 42,
    presetSyncUrl: 'https://custom.example/noname.json',
    streamersSyncUrl: null,
    liquipediaSyncUrl: ['https://bad.example'],
    autoCheckUpdatesOnLaunch: 'true',
    autoRefreshIntervalHours: 999,
    autoTrackEnabled: 1,
    autoTrackIntervalSec: 5,
    transparentRoundedCorners: 'yes',
    numberStyle: 'comic-sans',
    legacyRemovedFlag: true,
    __proto__: { polluted: true },
  });

  const mod = loadOfflineBridge({ 'apex-studio-settings': raw });
  const loaded = mod.loadSettings();

  // 合法字段必须保留
  assert.equal(loaded.alsApiKey, syntheticKey);
  assert.equal(loaded.workerUrl, 'https://worker.example');
  assert.equal(loaded.sharedAlsProxyUrl, '');
  assert.equal(loaded.presetSyncUrl, 'https://custom.example/noname.json');

  // 污染字段必须回退默认值
  assert.equal(loaded.livePredatorCutoffEnabled, mod.DEFAULT_SETTINGS.livePredatorCutoffEnabled);
  assert.equal(loaded.updateChannel, mod.DEFAULT_SETTINGS.updateChannel);
  assert.equal(loaded.appUpdateUrl, mod.DEFAULT_SETTINGS.appUpdateUrl);
  assert.equal(loaded.streamersSyncUrl, mod.DEFAULT_SETTINGS.streamersSyncUrl);
  assert.equal(loaded.liquipediaSyncUrl, mod.DEFAULT_SETTINGS.liquipediaSyncUrl);
  assert.equal(loaded.autoCheckUpdatesOnLaunch, mod.DEFAULT_SETTINGS.autoCheckUpdatesOnLaunch);
  assert.equal(loaded.autoRefreshIntervalHours, mod.DEFAULT_SETTINGS.autoRefreshIntervalHours);
  assert.equal(loaded.autoTrackEnabled, mod.DEFAULT_SETTINGS.autoTrackEnabled);
  assert.equal(loaded.autoTrackIntervalSec, mod.DEFAULT_SETTINGS.autoTrackIntervalSec);
  assert.equal(loaded.transparentRoundedCorners, mod.DEFAULT_SETTINGS.transparentRoundedCorners);
  assert.equal('numberStyle' in loaded, false, '非法 numberStyle 不应覆盖默认值');
  assert.equal('legacyRemovedFlag' in loaded, false, '已移除旧键不应混入 AppSettings');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);

  // 原字节必须未被改写
  assert.equal(mod.localStorage.writes.length, 0);
  assert.equal(mod.localStorage.getItem('apex-studio-settings'), raw);

  // 关键字符串 trim() 不应抛异常
  assert.equal((loaded.alsApiKey as string).trim(), syntheticKey);
  assert.equal((loaded.workerUrl as string).trim(), 'https://worker.example');
  assert.equal((loaded.sharedAlsProxyUrl as string).trim(), '');
  assert.equal((loaded.appUpdateUrl as string).trim(), String(mod.DEFAULT_SETTINGS.appUpdateUrl).trim());

  // 不得打印隐私字段
  const allOutput = JSON.stringify([...mod.consoleLogs, ...mod.consoleWarns, ...mod.consoleErrors]);
  assert.equal(allOutput.includes(syntheticKey), false, '不得打印 alsApiKey');
});

test('3. 合法旧设置（含定制 URL、合法枚举、有效区间数值与 numberStyle）完整保留', () => {
  const raw = JSON.stringify({
    alsApiKey: 'legacy-key',
    workerUrl: 'https://legacy-worker.example',
    sharedAlsProxyUrl: 'https://shared-proxy.example',
    livePredatorCutoffEnabled: true,
    updateChannel: 'custom',
    appUpdateUrl: 'https://custom.example/latest.json',
    presetSyncUrl: 'https://custom.example/noname.json',
    streamersSyncUrl: 'https://custom.example/players.json',
    liquipediaSyncUrl: 'https://custom.example/liquipedia.json',
    autoCheckUpdatesOnLaunch: false,
    autoRefreshIntervalHours: 0,
    autoTrackEnabled: false,
    autoTrackIntervalSec: 60,
    transparentRoundedCorners: false,
    numberStyle: 'default',
  });

  const mod = loadOfflineBridge({ 'apex-studio-settings': raw });
  const loaded = mod.loadSettings();

  assert.deepEqual({ ...loaded }, JSON.parse(raw));
  assert.equal(mod.localStorage.writes.length, 0);
});

test('4. 污染字符串字段（null/数字）不会导致首页/启动 trim() 抛错', () => {
  const raw = JSON.stringify({
    alsApiKey: null,
    workerUrl: 12345,
    sharedAlsProxyUrl: false,
    appUpdateUrl: null,
    presetSyncUrl: {},
    streamersSyncUrl: [],
    liquipediaSyncUrl: 0,
  });

  const mod = loadOfflineBridge({ 'apex-studio-settings': raw });
  const loaded = mod.loadSettings();

  for (const key of [
    'alsApiKey',
    'workerUrl',
    'sharedAlsProxyUrl',
    'appUpdateUrl',
    'presetSyncUrl',
    'streamersSyncUrl',
    'liquipediaSyncUrl',
  ]) {
    assert.equal(typeof loaded[key], 'string', `${key} 必须是 string`);
    assert.doesNotThrow(() => (loaded[key] as string).trim());
  }
});

test('5. 数值边界检查：拒绝负数、NaN/Infinity、字符串数字与过小轮询间隔', () => {
  const badNumbers = [
    { autoRefreshIntervalHours: -1, autoTrackIntervalSec: 0 },
    { autoRefreshIntervalHours: 25, autoTrackIntervalSec: 19 },
    { autoRefreshIntervalHours: '12', autoTrackIntervalSec: '45' },
    { autoRefreshIntervalHours: null, autoTrackIntervalSec: null },
    { autoRefreshIntervalHours: 1e9, autoTrackIntervalSec: Number.MAX_SAFE_INTEGER + 1 },
    { autoRefreshIntervalHours: -2, autoTrackIntervalSec: 20.5 },
  ];

  for (const payload of badNumbers) {
    const mod = loadOfflineBridge({ 'apex-studio-settings': JSON.stringify(payload) });
    const loaded = mod.loadSettings();
    assert.equal(loaded.autoRefreshIntervalHours, mod.DEFAULT_SETTINGS.autoRefreshIntervalHours);
    assert.equal(loaded.autoTrackIntervalSec, mod.DEFAULT_SETTINGS.autoTrackIntervalSec);
  }

  // Preserve intentionally slow existing polling intervals; Rust accepts u64 seconds.
  const slow = loadOfflineBridge({ 'apex-studio-settings': JSON.stringify({ autoTrackIntervalSec: 7200 }) });
  assert.equal(slow.loadSettings().autoTrackIntervalSec, 7200);

  for (const hours of [0, 6, 12, 24]) {
    const mod = loadOfflineBridge({
      'apex-studio-settings': JSON.stringify({ autoRefreshIntervalHours: hours, autoTrackIntervalSec: 20 }),
    });
    const loaded = mod.loadSettings();
    assert.equal(loaded.autoRefreshIntervalHours, hours);
    assert.equal(loaded.autoTrackIntervalSec, 20);
  }
});
