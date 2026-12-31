import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '..');
const MINUTE_MS = 60_000;

function transpile(code, fileName = 'snippet.ts') {
  return ts.transpileModule(code, {
    fileName,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
}

function loadGameModeRuntime(document) {
  const source = fs.readFileSync(path.join(ROOT, 'src/lib/gameModeRuntime.ts'), 'utf8');
  const compiled = transpile(source, 'gameModeRuntime.ts');
  const exports = {};
  const module = { exports };
  const context = vm.createContext({
    exports,
    module,
    document,
    MutationObserver: document.__MutationObserver,
  });
  vm.runInContext(compiled, context, { filename: 'gameModeRuntime.ts' });
  return module.exports;
}

function createFakeEnv() {
  let now = 0;
  let nextTimerId = 1;
  const timers = new Map();
  const listeners = new Map();
  const observers = new Set();
  const classes = new Set();
  let hidden = false;

  const notifyObservers = () => {
    for (const obs of [...observers]) {
      obs.callback([{ type: 'attributes', attributeName: 'class' }]);
    }
  };

  const notifyListeners = (type) => {
    for (const fn of [...(listeners.get(type) ?? [])]) {
      fn();
    }
  };

  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
    }
    observe() {
      observers.add(this);
    }
    disconnect() {
      observers.delete(this);
    }
  }

  const document = {
    get hidden() {
      return hidden;
    },
    set hidden(v) {
      const next = Boolean(v);
      if (next !== hidden) {
        hidden = next;
        notifyListeners('visibilitychange');
      }
    },
    documentElement: {
      classList: {
        contains: (name) => classes.has(name),
        add: (name) => {
          if (!classes.has(name)) {
            classes.add(name);
            notifyObservers();
          }
        },
        remove: (name) => {
          if (classes.has(name)) {
            classes.delete(name);
            notifyObservers();
          }
        },
      },
    },
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => {
      listeners.get(type)?.delete(fn);
    },
    __MutationObserver: FakeMutationObserver,
  };

  const windowObj = {
    setInterval(fn, ms) {
      const id = nextTimerId++;
      const interval = Math.max(1, Number(ms) || 1);
      timers.set(id, { id, fn, ms: interval, nextAt: now + interval });
      return id;
    },
    clearInterval(id) {
      timers.delete(id);
    },
  };

  function advanceBy(ms) {
    const target = now + ms;
    while (true) {
      let earliest = null;
      for (const t of timers.values()) {
        if (t.nextAt <= target && (!earliest || t.nextAt < earliest.nextAt || (t.nextAt === earliest.nextAt && t.id < earliest.id))) {
          earliest = t;
        }
      }
      if (!earliest) break;
      now = earliest.nextAt;
      earliest.nextAt = now + earliest.ms;
      earliest.fn();
    }
    now = target;
  }

  return {
    document,
    window: windowObj,
    advanceBy,
    activeTimerCount: () => timers.size,
    activeObserverCount: () => observers.size,
    activeVisibilityListenerCount: () => listeners.get('visibilitychange')?.size ?? 0,
    setGameMode: (on) => (on ? document.documentElement.classList.add('game-mode') : document.documentElement.classList.remove('game-mode')),
    setHidden: (on) => { document.hidden = on; },
  };
}

function extractEffectBody(filePath, marker, occurrence = 1) {
  const src = fs.readFileSync(path.join(ROOT, filePath), 'utf8');
  let idx = -1;
  let from = 0;
  for (let i = 0; i < occurrence; i++) {
    idx = src.indexOf(marker, from);
    assert.notEqual(idx, -1, `Marker not found in ${filePath}: ${marker}`);
    from = idx + marker.length;
  }
  const start = src.lastIndexOf('useEffect(() => {', idx);
  assert.notEqual(start, -1, `useEffect start not found before marker in ${filePath}`);
  const bodyStart = src.indexOf('{', start);
  let depth = 0;
  let bodyEnd = -1;
  for (let i = bodyStart; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        bodyEnd = i;
        break;
      }
    }
  }
  assert.notEqual(bodyEnd, -1, `useEffect body end not found in ${filePath}`);
  return src.slice(bodyStart + 1, bodyEnd);
}

const flushMicrotasks = () => new Promise((r) => setImmediate(r));

async function runScenario(spec) {
  const env = createFakeEnv();
  const runtime = loadGameModeRuntime(env.document);

  let ipcCalls = 0;
  let stateUpdates = 0;
  let errors = 0;
  let deferredResolvers = [];

  const createDeferredBridgeCall = (payload, hold = false) => {
    ipcCalls++;
    if (hold) {
      return new Promise((resolve) => {
        deferredResolvers.push(() => resolve(payload));
      });
    }
    return Promise.resolve(payload);
  };

  let holdInflight = false;
  const bridge = {
    getCrosshairStatus: () => createDeferredBridgeCall({ supported: true, visible: true, config: { enabled: true } }, holdInflight),
    getDisplayFilterStatus: () => createDeferredBridgeCall({ supported: true, autoEnabled: true, applied: false }, holdInflight),
    getDisplayResStatus: () => createDeferredBridgeCall({ supported: true, autoEnabled: true, applied: false }, holdInflight),
    getGameProcessStatus: () => createDeferredBridgeCall({ running: false, exeName: null }, holdInflight),
    getTrackerStatus: () => createDeferredBridgeCall({ active: true, uid: '123456', platform: 'PC', lastRp: 1000, lastPoll: '12:00', gameRunning: false }, holdInflight),
  };

  const body = extractEffectBody(spec.file, spec.marker);
  const compiled = transpile(`(function() { ${body} })()`, spec.name);
  const sandbox = vm.createContext({
    document: env.document,
    window: env.window,
    bridge,
    isBackgroundThrottled: runtime.isBackgroundThrottled,
    subscribeThrottleState: runtime.subscribeThrottleState,
    // CrosshairOverlayCard
    enabled: true,
    busy: false,
    revision: { current: 0 },
    setStatus: () => { stateUpdates++; },
    setError: () => { errors++; },
    // DisplayColorStudio
    status: { autoEnabled: true },
    // AutoResolutionCard (uses bridge, setStatus)
    // StatsTrackerPage
    setGameStatus: () => { stateUpdates++; },
    setTrackerStatus: () => { stateUpdates++; },
    historyUid: '123456',
    historyPlatform: 'PC',
    lastSeenRpRef: { current: 1000 },
    fetchHistoryForAccount: () => { ipcCalls++; return Promise.resolve([]); },
  });

  const cleanup = vm.runInContext(compiled, sandbox, { filename: spec.name });
  await flushMicrotasks();

  // Record initial mount calls separately (some components fetch once on mount)
  const mountIpc = ipcCalls;
  const mountUpdates = stateUpdates;

  // Phase 1: game-mode ON, window visible (document.hidden === false) for 60s
  ipcCalls = 0;
  stateUpdates = 0;
  env.setGameMode(true);
  await flushMicrotasks();
  env.advanceBy(MINUTE_MS);
  await flushMicrotasks();
  const gameModeIpcPerMin = ipcCalls;
  const gameModeUpdatesPerMin = stateUpdates;

  // Phase 2: resume from game-mode -> foreground (0ms, measure immediate catch-up)
  ipcCalls = 0;
  stateUpdates = 0;
  env.setGameMode(false);
  await flushMicrotasks();
  const resumeCatchUpIpc = ipcCalls;

  // Phase 3: normal foreground for 60s
  ipcCalls = 0;
  stateUpdates = 0;
  env.advanceBy(MINUTE_MS);
  await flushMicrotasks();
  const foregroundIpcPerMin = ipcCalls;

  // Phase 4: hidden (document.hidden === true) for 60s
  ipcCalls = 0;
  env.setHidden(true);
  await flushMicrotasks();
  env.advanceBy(MINUTE_MS);
  await flushMicrotasks();
  const hiddenIpcPerMin = ipcCalls;

  // Phase 5: in-flight IPC resolves AFTER cleanup (leak check)
  env.setHidden(false);
  await flushMicrotasks();
  holdInflight = true;
  env.advanceBy(spec.intervalMs);
  const inflightBeforeCleanup = deferredResolvers.length;
  stateUpdates = 0;
  if (typeof cleanup === 'function') cleanup();
  const timersAfterCleanup = env.activeTimerCount();
  const observersAfterCleanup = env.activeObserverCount();
  const listenersAfterCleanup = env.activeVisibilityListenerCount();
  for (const resolve of deferredResolvers) resolve();
  deferredResolvers = [];
  await flushMicrotasks();
  const postCleanupStateUpdates = stateUpdates;

  return {
    name: spec.name,
    intervalMs: spec.intervalMs,
    mountIpc,
    mountUpdates,
    gameModeIpcPerMin,
    gameModeUpdatesPerMin,
    hiddenIpcPerMin,
    foregroundIpcPerMin,
    resumeCatchUpIpc,
    inflightBeforeCleanup,
    postCleanupStateUpdates,
    timersAfterCleanup,
    observersAfterCleanup,
    listenersAfterCleanup,
    errors,
  };
}

const specs = [
  { name: 'CrosshairOverlayCard', file: 'src/components/CrosshairOverlayCard.tsx', marker: 'bridge.getCrosshairStatus()', intervalMs: 1000 },
  { name: 'DisplayColorStudio', file: 'src/components/DisplayColorStudio.tsx', marker: 'bridge.getDisplayFilterStatus()', intervalMs: 2500 },
  { name: 'AutoResolutionCard', file: 'src/components/AutoResolutionCard.tsx', marker: 'bridge.getDisplayResStatus()', intervalMs: 3000 },
  { name: 'StatsTrackerPage', file: 'src/pages/StatsTrackerPage.tsx', marker: 'bridge.getTrackerStatus().then((st) => {', intervalMs: 15000 },
];

// CrosshairOverlayCard has two `bridge.getCrosshairStatus()` calls (mount + interval).
// Use a more specific marker for the interval effect.
specs[0].marker = 'const current = revision.current;';
specs[3].marker = 'if (\n          historyUid &&';

const results = [];
for (const spec of specs) {
  results.push(await runScenario(spec));
}

const totalGameModeIpc = results.reduce((s, r) => s + r.gameModeIpcPerMin, 0);
const totalHiddenIpc = results.reduce((s, r) => s + r.hiddenIpcPerMin, 0);
const totalForegroundIpc = results.reduce((s, r) => s + r.foregroundIpcPerMin, 0);
const totalPostCleanupUpdates = results.reduce((s, r) => s + r.postCleanupStateUpdates, 0);

console.log(JSON.stringify({
  summary: {
    totalGameModeIpcPerMin: totalGameModeIpc,
    totalHiddenIpcPerMin: totalHiddenIpc,
    totalForegroundIpcPerMin: totalForegroundIpc,
    totalPostCleanupUpdates,
  },
  components: results,
}, null, 2));
