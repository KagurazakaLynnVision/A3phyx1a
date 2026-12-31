// Standalone Product-Wide Native-Glass Visual Audit (Offline Edge + Mock Tauri IPC)
// Run after Vite build (`dist-product-host`). Zero network, zero real OS/IPC calls.
// Optional env vars: PW_MODULE (absolute Playwright/Core entry), EDGE_PATH, MATERIAL_OUT.
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const dist = resolve('dist-product-host');
const out = resolve(process.env.MATERIAL_OUT || 'product-host-wide-render');
const origin = 'http://127.0.0.1:49187';

const WALLS = {
  foliage:
    'radial-gradient(ellipse at 24% 36%, #558143, transparent 30%), ' +
    'radial-gradient(ellipse at 68% 85%, #1c5960, transparent 52%), ' +
    'linear-gradient(155deg,#5c7045,#11251a 58%,#102832)',
  split: 'linear-gradient(120deg,#141617 0%,#24262b 31%,#afb6cb 76%,#ebeef6)',
  red: 'linear-gradient(155deg,#a44940,#692738 58%,#351923)',
  purple: 'linear-gradient(155deg,#7859b3,#483473 58%,#271c4e)',
  blue: 'linear-gradient(155deg,#387ca9,#234e74 58%,#162e59)',
  neutral: 'linear-gradient(155deg,#858585,#484848 58%,#242424)',
};

assert.ok(existsSync(resolve(dist, 'index.html')), 'Missing dist-product-host/index.html');
const mocks = readFileSync(
  require.resolve('@tauri-apps/api/mocks').replace(/\.cjs$/, '.js'),
  'utf8',
);

const entry = process.env.PW_MODULE;
const { chromium } = entry
  ? await import(pathToFileURL(resolve(entry)).href)
  : require('playwright-core');

const executablePath =
  process.env.EDGE_PATH ||
  (process.platform === 'darwin'
    ? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
    : undefined);

const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : { channel: 'msedge' }),
  headless: true,
  args: [
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--no-first-run',
  ],
});

mkdirSync(out, { recursive: true });

const report = {
  scope:
    'Supplementary hue transfer test: Home on 4 independently colored external backgrounds, 2 theme settings, mock Tauri IPC. Zero network, zero real OS/DWM. Not a replacement for full product gate.',
  version: browser.version(),
  thresholds: {
    normalTextContrast: 4.5,
    largeTextOrIconContrast: 3.0,
    maxHorizontalOverflowPx: 0,
    maxOpaqueWhiteFraction: 0.08,
    maxSurroundingUiSaturatedFraction: 0.15,
  },
  pages: {},
  keyboardFocus: {},
  fallbacks: {},
  measurementNotes: [],
  offlineRemoteBlocks: [],
  fixtureGaps: [],
  failures: [],
};

const check = (condition, message) => {
  if (!condition) report.failures.push(message);
};

// All 8 navigation groups + representative subpages / tools with strict activation contracts.
const AUDIT_TARGETS = [
  { id: 'home', nav: '首页', waitFor: '.home-status-grid' },
  {
    id: 'game-cfg',
    nav: '游戏配置',
    subtab: '画质 CFG',
    subnavState: 'video:cfg',
    waitFor: '.video-page-title',
    markerText: '画质与调色',
  },
  {
    id: 'game-color',
    nav: '游戏配置',
    subtab: '调色滤镜',
    subnavState: 'video:color',
    waitFor: 'input[type="range"][aria-label="拖动对比原图与调色模拟画面"]',
    allowColorPreviewExclusion: true,
  },
  {
    id: 'game-launch',
    nav: '游戏配置',
    subtab: '启动项',
    subnavState: 'launch',
    waitFor: 'main h1',
    markerText: '启动项设置',
  },
  {
    id: 'game-keybinds',
    nav: '游戏配置',
    subtab: '键位备份',
    subnavState: 'keybinds',
    waitFor: 'main h1',
    markerText: '键位预设与备份',
  },
  { id: 'system', nav: '系统优化', waitFor: '.sys-page-title', markerText: '系统与电源优化' },
  { id: 'stats', nav: '战绩与追分', waitFor: 'main h1', markerText: '战绩与追分' },
  {
    id: 'range-maps',
    nav: '地图与练枪',
    subtab: '地图与延迟',
    subnavState: 'maps',
    waitFor: 'main h1',
    markerText: '地图轮换与服务器状态',
  },
  {
    id: 'range-r5',
    nav: '地图与练枪',
    subtab: 'R5 练枪服',
    subnavState: 'r5',
    waitFor: 'main h1',
    markerText: 'R5 社区服',
  },
  {
    id: 'pro-db',
    nav: '选手与赛事',
    subtab: '职业选手库',
    subnavState: 'prodb',
    waitFor: '.prodb-title',
    markerText: '职业选手库',
  },
  {
    id: 'pro-matches',
    nav: '选手与赛事',
    subtab: '赛事积分榜',
    subnavState: 'matches',
    waitFor: 'main h1',
    markerText: 'ALGS 赛果与训练赛',
  },
  { id: 'news', nav: '版本资讯', waitFor: 'main h1', markerText: '版本与武器榜' },
  {
    id: 'tools-default',
    nav: '工具箱',
    expectedActiveTool: '传家宝保底',
    waitFor: 'main h2',
    markerText: '传家宝保底账本',
  },
  {
    id: 'tools-sens',
    nav: '工具箱',
    toolButton: '灵敏度换算',
    expectedActiveTool: '灵敏度换算',
    waitFor: 'main h2',
    markerText: '灵敏度换算与开镜手感一致',
  },
];

// Offline read-only Tauri IPC mock matching documented Rust/TS contracts
// (src/lib/tauriBridge.ts, src/lib/alsSharedClient.ts, src/lib/packLedgerClient.ts).
// Zero real OS mutations, zero network.
// Unexpected unhandled commands go to window.__unhandledIpc (report.fixtureGaps).
// Intentional offline remote fetch blocks go to window.__offlineRemoteBlocks (separate from fixtureGaps).
function init({ theme, mode }) {
  localStorage.setItem('apex-studio-theme-mode', theme);
  localStorage.setItem(
    'apex-studio-settings',
    JSON.stringify({ autoRefreshIntervalHours: 0, autoCheckUpdatesOnLaunch: false }),
  );
  if (mode === 'off') localStorage.setItem('apex-glass-mode', 'off');
  window.__unhandledIpc = [];
  window.__offlineRemoteBlocks = [];
  Object.defineProperty(navigator, 'platform', { value: 'Win32' });
  mockWindows('main');
  mockConvertFileSrc();

  const DEMO_MAPS = [
    { mode: '匹配模式', currentMap: '世界尽头', currentMapEn: "World's Edge", nextMap: '风暴点', nextMapEn: 'Storm Point', remainingSeconds: 3167 },
    { mode: '排位模式', currentMap: '电流区', currentMapEn: 'E-District', nextMap: '世界尽头', nextMapEn: "World's Edge", remainingSeconds: 3167 },
    { mode: '外卡模式', currentMap: '电流区', currentMapEn: 'E-District', nextMap: '破碎月球', nextMapEn: 'Broken Moon', remainingSeconds: 3167 },
    { mode: '限时模式 · 混战', currentMap: '沃特森塔', currentMapEn: "Wattson's Pylon", nextMap: '骷髅镇 (团队死斗)', nextMapEn: 'Skull Town', remainingSeconds: 467 },
  ];

  const DEMO_SERVERS = [
    { region: 'Tokyo (东京)', group: 'Apex 匹配', status: 'UP', responseTimeMs: 48 },
    { region: 'Singapore (新加坡)', group: 'Apex 匹配', status: 'UP', responseTimeMs: 62 },
    { region: 'Hong Kong, China (中国香港)', group: 'Apex 匹配', status: 'SLOW', responseTimeMs: 118 },
    { region: 'US West (美西)', group: 'Apex 匹配', status: 'UP', responseTimeMs: 152 },
    { region: 'EA Login (亚太)', group: 'EA 登录', status: 'UP', responseTimeMs: 54 },
    { region: 'EA Accounts (全球)', group: 'EA 登录', status: 'UP', responseTimeMs: 81 },
    { region: 'Steam Auth', group: 'Apex 匹配', status: 'UP', responseTimeMs: 42 },
    { region: 'Crossplay 服务', group: '跨平台', status: 'UP', responseTimeMs: 69 },
  ];

  // Offline deterministic ServerLatencyResult[] matching latencyTargets in src/lib/tauriBridge.ts
  const OFFLINE_LATENCY_RESULTS = [
    { id: 'ea-stryder', name: 'Apex 大厅匹配网关', regionGroup: 'EA-Lobby', category: 'ea', host: 'r5-crossplay.r5prod.stryder.respawn.com', minMs: 42, avgMs: 46, jitterMs: 4, lossPct: 0, status: 'good', probeMethod: 'tcp' },
    { id: 'ea-accounts', name: 'EA 账号登录网关', regionGroup: 'EA-Auth', category: 'ea', host: 'accounts.ea.com', minMs: 51, avgMs: 55, jitterMs: 4, lossPct: 0, status: 'good', probeMethod: 'tcp' },
    { id: 'ea-signin', name: 'EA 身份认证服务', regionGroup: 'EA-Auth', category: 'ea', host: 'signin.ea.com', minMs: 54, avgMs: 58, jitterMs: 4, lossPct: 0, status: 'good', probeMethod: 'tcp' },
    { id: 'ea-gateway', name: 'EA 核心接口网关', regionGroup: 'EA-API', category: 'ea', host: 'gateway.ea.com', minMs: 61, avgMs: 66, jitterMs: 5, lossPct: 0, status: 'good', probeMethod: 'tcp' },
    { id: 'tokyo', name: '东京 (Tokyo)', regionGroup: 'APAC-N', category: 'region', host: 'gamelift.ap-northeast-1.amazonaws.com', minMs: 44, avgMs: 48, jitterMs: 4, lossPct: 0, status: 'good', probeMethod: 'tcp' },
    { id: 'hongkong', name: 'Hong Kong, China (中国香港)', regionGroup: 'APAC-S', category: 'region', host: 'dynamodb.ap-east-1.amazonaws.com', minMs: 36, avgMs: 40, jitterMs: 4, lossPct: 0, status: 'good', probeMethod: 'tcp' },
    { id: 'singapore', name: '新加坡 (Singapore)', regionGroup: 'APAC-S', category: 'region', host: 'gamelift.ap-southeast-1.amazonaws.com', minMs: 58, avgMs: 62, jitterMs: 4, lossPct: 0, status: 'good', probeMethod: 'tcp' },
    { id: 'seoul', name: '首尔 (Seoul)', regionGroup: 'APAC-N', category: 'region', host: 'gamelift.ap-northeast-2.amazonaws.com', minMs: 49, avgMs: 53, jitterMs: 4, lossPct: 0, status: 'good', probeMethod: 'tcp' },
    { id: 'sydney', name: '悉尼 (Sydney)', regionGroup: 'APAC-S', category: 'region', host: 'gamelift.ap-southeast-2.amazonaws.com', minMs: 118, avgMs: 124, jitterMs: 6, lossPct: 0, status: 'fair', probeMethod: 'tcp' },
    { id: 'oregon', name: '俄勒冈 (Oregon)', regionGroup: 'NA', category: 'region', host: 'gamelift.us-west-2.amazonaws.com', minMs: 142, avgMs: 149, jitterMs: 7, lossPct: 0, status: 'poor', probeMethod: 'tcp' },
    { id: 'virginia', name: '弗吉尼亚 (Virginia)', regionGroup: 'NA', category: 'region', host: 'gamelift.us-east-1.amazonaws.com', minMs: 178, avgMs: 186, jitterMs: 8, lossPct: 0, status: 'poor', probeMethod: 'tcp' },
    { id: 'frankfurt', name: '法兰克福 (Frankfurt)', regionGroup: 'EMEA', category: 'region', host: 'gamelift.eu-central-1.amazonaws.com', minMs: 162, avgMs: 170, jitterMs: 8, lossPct: 0, status: 'poor', probeMethod: 'tcp' },
    { id: 'london', name: '伦敦 (London)', regionGroup: 'EMEA', category: 'region', host: 'gamelift.eu-west-2.amazonaws.com', minMs: 168, avgMs: 176, jitterMs: 8, lossPct: 0, status: 'poor', probeMethod: 'tcp' },
    { id: 'saopaulo', name: '圣保罗 (São Paulo)', regionGroup: 'SA', category: 'region', host: 'gamelift.sa-east-1.amazonaws.com', minMs: 245, avgMs: 256, jitterMs: 11, lossPct: 0, status: 'poor', probeMethod: 'tcp' },
  ];

  // Offline PackCaptureRuntimeStatus matching src/lib/packLedgerClient.ts
  const packCaptureStatus = (accountId = null) => ({
    running: false,
    phase: 'unavailable',
    accountId: accountId ?? null,
    sessionId: null,
    targetPid: null,
    targetHwnd: null,
    pendingSegments: 0,
    droppedSegments: 0,
    pausedReason: null,
    lastError: null,
    lastCommittedOpeningId: null,
    lastProjectionVersion: null,
    capability: {
      isWindows: true,
      windowsBuild: 26200,
      hasPackAudioTemplate: false,
      rapidocrAvailable: false,
      rapidocrReason: 'rapidocr_not_configured',
      loopbackAvailable: false,
      loopbackReason: 'offline_fixture',
      apexRunning: false,
      apexPid: null,
      apexHwnd: null,
      missingRequirements: ['离线测试 fixture：未启用实时抓帧与音频回环'],
    },
  });

  mockIPC(
    (cmd, args) => {
      switch (cmd) {
        case 'plugin:window|is_maximized':
          return false;
        case 'plugin:window|set_effects':
          if (mode === 'failed' && args?.value) throw Error('disabled');
          return;
        case 'set_main_native_glass':
          return mode !== 'failed' && [1, 2].includes(args?.preset);
        case 'get_game_process_status':
          return { running: false, exeName: null };
        case 'get_system_restore_report':
          return {
            attempted: false,
            hasIssues: false,
            restoredCount: 0,
            remainingCount: 0,
            failures: [],
            manualInstructions: [],
          };
        case 'get_tracker_status':
          return {
            active: false,
            uid: '',
            platform: 'PC',
            lastRp: null,
            lastPoll: null,
            gameRunning: false,
          };
        case 'get_system_utilization':
          return { cpuPercent: 24, ramPercent: 48, gpuPercent: 45, sampledAtMs: Date.now() };
        case 'get_videoconfig_state':
          return {
            config: { 'setting.gamma': '1', 'setting.defaultres': '1920', 'setting.defaultresheight': '1080' },
            path: 'QA/videoconfig.txt',
            exists: true,
            readOnly: true,
            backups: [],
            hasInitialBackup: true,
          };
        case 'list_steam_accounts':
          return { accounts: [], steamRunning: false };
        case 'get_hardware_info':
          return {
            cpu: 'AMD Ryzen 7 7800X3D',
            gpu: 'NVIDIA GeForce RTX 4070',
            vramGb: 12,
            ramGb: 32,
            monitorWidth: 2560,
            monitorHeight: 1440,
            refreshRate: 240,
            maxRefreshRate: 240,
            isNvidia: true,
            isLaptop: false,
          };
        case 'get_display_res_status':
          return {
            supported: true,
            autoEnabled: false,
            applied: false,
            gameRunning: false,
            gameForeground: false,
            currentWidth: 2560,
            currentHeight: 1440,
            currentHz: 240,
            targetWidth: 1920,
            targetHeight: 1440,
            restoreOnAltTab: true,
            lastError: null,
          };
        case 'get_display_filter_status':
          return {
            activePresetId: '',
            supported: true,
            applied: false,
            autoEnabled: false,
            gameRunning: false,
            lastError: null,
            dvcSupported: true,
            dvcApplied: false,
            dvcCurrent: null,
            dvcLastError: null,
          };
        case 'get_nvidia_status':
          return {
            isNvidia: true,
            gpuName: 'NVIDIA GeForce RTX 4070',
            driverVersion: '572.16',
            inspectorAvailable: false,
            hasBackup: false,
            activeMode: 'unknown',
            toolsDir: 'QA/tools',
          };
        case 'get_keybinds_state':
          return { exists: true, path: 'QA/settings.cfg', hasInitialBackup: false, backups: [] };
        case 'read_mouse_fov_settings':
          return {
            settingsPath: 'QA/settings.cfg',
            profilePath: 'QA/profile.cfg',
            settingsExists: true,
            profileExists: true,
            mouseSensitivity: '1.4',
            perScopeEnabled: true,
            zoomedScalars: ['1.0', '1.0', '1.0', '1.0', '1.0', '1.0', '1.0', null],
            fovScale: '1.55',
          };
        case 'get_system_tweaks_status':
          return {
            supported: true,
            hasBackup: false,
            backupDate: null,
            gameDvrEnabled: 1,
            appCaptureEnabled: 1,
            autoGameModeEnabled: null,
          };
        case 'get_latency_tweaks_status':
          return {
            supported: true,
            backupDate: null,
            states: {
              mouse_raw_precision: 'default',
              windowed_game_optimizations: 'default',
              game_dvr_fse_disable: 'default',
            },
            warnings: [],
          };
        case 'get_debloat_status':
          return {
            supported: true,
            backupDate: null,
            states: {
              advertising_id: 'on',
              start_bing_search: 'mixed',
              start_recommendations: 'on',
              taskbar_widgets: 'on',
              taskbar_chat: 'unset',
              content_delivery_suggestions: 'mixed',
              background_apps: 'on',
              tailored_experiences: 'off',
            },
            warnings: [],
          };
        case 'scan_running_bloatware':
          return [];
        case 'get_match_history':
          return [];
        case 'get_active_squad':
          return [];
        case 'get_map_and_servers':
          return {
            maps: DEMO_MAPS,
            servers: DEMO_SERVERS,
            live: false,
            sourceMode: 'demo',
            cacheState: 'unavailable',
          };
        case 'probe_server_latency':
          return OFFLINE_LATENCY_RESULTS;
        case 'scan_r5_installs':
          return {
            installs: [],
            officialSensitivity: '1.4',
            officialBindCount: 68,
            officialFovScale: '1.55',
            officialAdsCount: 8,
            supported: true,
          };
        case 'fetch_r5_servers_and_ping':
          return {
            servers: [],
            pings: [],
            fetchedAt: '00:00:00',
            error: null,
          };
        case 'check_bilibili_live_status':
          return { code: 0, data: {} };
        case 'get_crosshair_status':
          return {
            supported: true,
            config: {
              enabled: false,
              style: 'cross',
              size: 12,
              thickness: 2,
              gap: 3,
              color: '#00ff88',
              opacity: 0.9,
              outline: true,
              outlineThickness: 1,
              centerDot: false,
              dotSize: 2,
              offsetX: 0,
              offsetY: 0,
              monitorIndex: 0,
            },
            visible: false,
            lastError: null,
          };
        case 'list_crosshair_monitors':
          return [];
        case 'get_peripheral_telemetry':
          return {
            supported: false,
            mouse: { connected: false, model: '', connectionMode: 'none' },
            keyboard: { connected: false, model: '' },
            error: null,
          };
        case 'get_mic_status':
          return {
            supported: true,
            boosted: false,
            volumePercent: 68,
            muted: false,
            originalPercent: null,
            defaultMicName: 'Offline Mock Mic',
            defaultMicId: 'mock-mic-0',
            virtualMicFound: false,
            virtualMicName: null,
            virtualMicSwitched: false,
            apoInstalled: false,
            apoConfigPath: null,
            apoActive: false,
            lastError: null,
          };
        case 'get_predator_cutoff':
          return null;
        case 'pack_capture_get_status':
          return packCaptureStatus(args?.accountId ?? null);
        case 'pack_capture_on_account_switched':
          return packCaptureStatus(args?.nextAccountId ?? args?.accountId ?? null);
        case 'fetch_remote_json':
          window.__offlineRemoteBlocks.push(String(args?.url || 'fetch_remote_json'));
          throw Error('Offline audit: remote fetch disabled');
        default:
          window.__unhandledIpc.push(cmd);
          throw Error('Offline fixture unavailable: ' + cmd);
      }
    },
    { shouldMockEvents: true },
  );
}

async function open(theme, width, height, mode = 'native') {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    colorScheme: theme,
    forcedColors: mode === 'forced' ? 'active' : 'none',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  try {
    await context.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      const file = resolve(dist, '.' + (u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname)));
      if (u.origin !== origin || !file.startsWith(dist + sep) || !existsSync(file)) {
        return route.abort('blockedbyclient');
      }
      return route.fulfill({ path: file });
    });
    await context.addInitScript({
      content: `(()=>{\n${mocks.replace(/^export \{.*\};?$/m, '')}\n(${init})(${JSON.stringify({ theme, mode })})})()`,
    });
    const p = await context.newPage();
    p.on('pageerror', (e) => check(false, `${theme}/${mode}/${width} pageerror: ${e.message}`));
    await p.goto(origin);
    await p.waitForSelector('.home-status-grid');
    await p.waitForFunction((t) => document.documentElement.classList.contains('dark') === (t === 'dark'), theme);
    p.setDefaultTimeout(7000);
    if (mode === 'native') {
      await p.getByRole('button', { name: '2 柔雾' }).click();
      await p.waitForSelector('html.tauri-frameless[data-host-glass="on"] .app-titlebar');
    } else if (mode === 'forced' || mode === 'off' || mode === 'failed') {
      await p.waitForSelector('html:not(.tauri-frameless) .app-titlebar');
    }
    await p.evaluate(() => document.fonts.ready);
    return p;
  } catch (e) {
    await context.close();
    throw e;
  }
}

// Pixel-level surface & contrast sampler derived from tests/material-render.mjs
// + explicit white-on-white, dark-on-dark, opaque plate, and saturated color-flood detectors.
// When `allowColorPreviewExclusion` is true (ONLY on DisplayColorStudio / game-color),
// excludes ONLY the exact semantic game-screenshot comparison container from surrounding-UI
// saturated flood calculation while reporting raw full-main and preview metrics separately.
// Text/icon WCAG AA contrast sampling is NEVER excluded or relaxed.
async function measurePage({ back, alpha, allowColorPreviewExclusion }) {
  async function pixels(data) {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    if (img.width !== innerWidth || img.height !== innerHeight) {
      throw Error('Expected 1:1 CSS pixels');
    }
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, img.width, img.height).data;
  }

  const bg = await pixels(back);
  const surface = await pixels(alpha);
  const colorCtx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });

  const lum = (rgb) =>
    rgb.slice(0, 3).reduce((sum, c, i) => {
      const v = c / 255;
      return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    }, 0);

  const rows = [];
  function sample(el, box, label, icon) {
    const style = getComputedStyle(el);
    if (style.visibility !== 'visible' || box.width <= 1 || box.height <= 1) return;
    if (box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth) return;
    let opacity = 1;
    for (let a = el; a; a = a.parentElement) {
      const s = getComputedStyle(a);
      opacity *= +s.opacity;
      if (!opacity || s.clipPath === 'inset(50%)' || (a.classList.contains('sr-only') && a.offsetWidth <= 1)) return;
    }
    const x = Math.min(innerWidth - 1, Math.max(0, box.left + box.width / 2));
    const y = Math.min(innerHeight - 1, Math.max(0, box.top + box.height / 2));
    const hit = document.elementFromPoint(x, y);
    if (!hit || !(hit.contains(el) || el.contains(hit) || hit.closest('button')?.contains(el))) return;

    colorCtx.clearRect(0, 0, 1, 1);
    colorCtx.fillStyle = style.color;
    colorCtx.fillRect(0, 0, 1, 1);
    const rgb = Array.from(colorCtx.getImageData(0, 0, 1, 1).data);
    opacity *= rgb[3] / 255;
    const size = parseFloat(style.fontSize);
    const target = icon || size >= 24 || (+style.fontWeight >= 700 && size >= 18.67) ? 3.0 : 4.5;

    let minRatio = Infinity;
    let worstBgLum = 0;
    let worstFgLum = 0;
    for (let j = Math.max(0, Math.floor(y - box.height * 0.25)); j <= Math.min(innerHeight - 1, Math.floor(y + box.height * 0.25)); j += 2) {
      for (let i = Math.max(0, Math.floor(x - box.width * 0.44)); i <= Math.min(innerWidth - 1, Math.floor(x + box.width * 0.44)); i += 2) {
        const n = 4 * (j * innerWidth + i);
        const wall = [bg[n], bg[n + 1], bg[n + 2]];
        const blended = wall.map((v, k) => v + (rgb[k] - v) * opacity);
        const lBg = lum(wall);
        const lFg = lum(blended);
        const r = (Math.max(lBg, lFg) + 0.05) / (Math.min(lBg, lFg) + 0.05);
        if (r < minRatio) {
          minRatio = r;
          worstBgLum = lBg;
          worstFgLum = lFg;
        }
      }
    }
    if (!Number.isFinite(minRatio)) return;
    rows.push({
      label,
      icon,
      size: Number(size.toFixed(1)),
      ink: style.color,
      ratio: Number(minRatio.toFixed(2)),
      target,
      fgLum: Number(worstFgLum.toFixed(3)),
      bgLum: Number(worstBgLum.toFixed(3)),
      disabled: !!el.closest(':disabled,[aria-disabled=true]'),
      whiteOnWhite: minRatio < target && worstFgLum > 0.65 && worstBgLum > 0.65,
      darkOnDark: minRatio < target && worstFgLum < 0.25 && worstBgLum < 0.25,
    });
  }

  const rootEl = document.querySelector('.gemini-ambient') || document.body;
  const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.data.trim() || n.parentElement?.closest('svg,option,script,style')) continue;
    const r = document.createRange();
    r.selectNodeContents(n);
    for (const b of r.getClientRects()) sample(n.parentElement, b, n.data.trim().slice(0, 32), false);
  }
  for (const svg of rootEl.querySelectorAll('svg.lucide')) {
    sample(svg, svg.getBoundingClientRect(), svg.getAttribute('class') || 'icon', true);
  }

  // Exact semantic preview rect ONLY on DisplayColorStudio (game-color):
  // container holding both `img[alt="游戏截图原图"]` and `input[type="range"][aria-label="拖动对比原图与调色模拟画面"]`.
  let colorPreviewRect = null;
  if (allowColorPreviewExclusion) {
    const slider = document.querySelector('input[type="range"][aria-label="拖动对比原图与调色模拟画面"]');
    const container = slider?.parentElement;
    if (container && container.querySelector('img[alt="游戏截图原图"]')) {
      const r = container.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        colorPreviewRect = {
          left: Math.round(r.left),
          top: Math.round(r.top),
          right: Math.round(r.right),
          bottom: Math.round(r.bottom),
          width: Math.round(r.width),
          height: Math.round(r.height),
        };
      }
    }
  }

  const mainEl = document.querySelector('.app-scroll') || document.querySelector('main');
  const mainRect = mainEl ? mainEl.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  let totalMainPx = 0;
  let opaqueWhitePx = 0;
  let opaqueHeavyPx = 0;
  let rawSaturatedColorPx = 0;
  let uiTotalPx = 0;
  let uiSaturatedColorPx = 0;
  let previewTotalPx = 0;
  let previewSaturatedColorPx = 0;

  for (let y = Math.max(0, Math.floor(mainRect.top)); y < Math.min(innerHeight, Math.floor(mainRect.bottom)); y += 2) {
    for (let x = Math.max(0, Math.floor(mainRect.left)); x < Math.min(innerWidth, Math.floor(mainRect.right)); x += 2) {
      totalMainPx++;
      const n = 4 * (y * innerWidth + x);
      const r = surface[n], g = surface[n + 1], b = surface[n + 2], a = surface[n + 3];
      if (a >= 210) {
        opaqueHeavyPx++;
        if (r >= 215 && g >= 215 && b >= 215) opaqueWhitePx++;
      }
      const isSaturated = a >= 140 && Math.max(r, g, b) - Math.min(r, g, b) >= 60;
      if (isSaturated) rawSaturatedColorPx++;

      const inPreview =
        colorPreviewRect !== null &&
        x >= colorPreviewRect.left &&
        x <= colorPreviewRect.right &&
        y >= colorPreviewRect.top &&
        y <= colorPreviewRect.bottom;
      if (inPreview) {
        previewTotalPx++;
        if (isSaturated) previewSaturatedColorPx++;
      } else {
        uiTotalPx++;
        if (isSaturated) uiSaturatedColorPx++;
      }
    }
  }

  // DOM-level large opaque container scan inside main
  const opaqueContainers = [];
  if (mainEl) {
    const mainArea = Math.max(1, mainRect.width * mainRect.height);
    for (const el of mainEl.querySelectorAll('section, article, div, aside, table')) {
      const r = el.getBoundingClientRect();
      if (r.width < 160 || r.height < 100) continue;
      const st = getComputedStyle(el);
      const m = st.backgroundColor.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
      if (!m) continue;
      const a = m[4] === undefined ? 1 : Number(m[4]);
      const areaFrac = (r.width * r.height) / mainArea;
      if (a >= 0.80 && areaFrac >= 0.12) {
        opaqueContainers.push({
          tag: el.tagName.toLowerCase(),
          cls: String(el.className || '').slice(0, 64),
          bg: st.backgroundColor,
          areaFrac: Number(areaFrac.toFixed(3)),
        });
      }
    }
  }

  const overflow = mainEl
    ? Math.max(mainEl.scrollWidth - mainEl.clientWidth, document.documentElement.scrollWidth - innerWidth)
    : document.documentElement.scrollWidth - innerWidth;

  const activeRows = rows.filter((r) => !r.disabled);
  const lowContrast = activeRows.filter((r) => r.ratio < r.target);
  const whiteOnWhite = activeRows.filter((r) => r.whiteOnWhite);
  const darkOnDark = activeRows.filter((r) => r.darkOnDark);
  const rawSaturatedColorFraction = Number((rawSaturatedColorPx / Math.max(1, totalMainPx)).toFixed(4));
  const surroundingUiSaturatedColorFraction = Number((uiSaturatedColorPx / Math.max(1, uiTotalPx)).toFixed(4));

  return {
    overflow,
    sampledCount: activeRows.length,
    minContrast: activeRows.length ? Math.min(...activeRows.map((r) => r.ratio)) : null,
    lowContrastCount: lowContrast.length,
    whiteOnWhiteCount: whiteOnWhite.length,
    darkOnDarkCount: darkOnDark.length,
    lowContrastSamples: lowContrast.slice(0, 10),
    opaqueWhiteFraction: Number((opaqueWhitePx / Math.max(1, totalMainPx)).toFixed(4)),
    opaqueHeavyFraction: Number((opaqueHeavyPx / Math.max(1, totalMainPx)).toFixed(4)),
    rawSaturatedColorFraction,
    surroundingUiSaturatedColorFraction,
    saturatedColorFraction: colorPreviewRect ? surroundingUiSaturatedColorFraction : rawSaturatedColorFraction,
    colorPreviewExclusion: colorPreviewRect
      ? {
          selector: 'input[aria-label="拖动对比原图与调色模拟画面"] parent containing img[alt="游戏截图原图"]',
          rect: colorPreviewRect,
          previewAreaFraction: Number((previewTotalPx / Math.max(1, totalMainPx)).toFixed(4)),
          previewSaturatedFraction: Number((previewSaturatedColorPx / Math.max(1, previewTotalPx)).toFixed(4)),
        }
      : null,
    opaqueContainers: opaqueContainers.slice(0, 8),
  };
}

const setWall = (p, wall) =>
  p.evaluate((value) => {
    const s = document.documentElement.style;
    if (value) s.setProperty('background', value, 'important');
    else s.removeProperty('background');
  }, wall);

// Strictly navigate and verify activation of top nav, subtab, tool button, and target view marker.
// Never silently skip a missing subtab, tool button, or view marker.
async function navigateTo(p, target) {
  const navBtn = p.locator(`.aq-rail nav [aria-label="${target.nav}"]`);
  await navBtn.waitFor({ state: 'visible', timeout: 5000 });
  await navBtn.click();
  await p.waitForFunction(
    (label) => {
      const btn = document.querySelector(`.aq-rail nav [aria-label="${label}"]`);
      return Boolean(btn && btn.getAttribute('aria-current'));
    },
    target.nav,
    { timeout: 5000 },
  );

  let activeSubtabState = null;
  if (target.subtab) {
    const subBtn = p.locator('.subnav button', { hasText: target.subtab }).first();
    if (!(await subBtn.isVisible().catch(() => false))) {
      throw Error(`Subtab button "${target.subtab}" not visible under "${target.nav}"`);
    }
    await subBtn.click();
    await p.waitForFunction(
      ({ label, expectedState }) => {
        const nav = document.querySelector('.subnav');
        if (!nav) return false;
        const buttons = Array.from(nav.querySelectorAll('button'));
        const activeBtn = buttons.find((b) => (b.textContent || '').trim().includes(label));
        const btnActive = activeBtn?.getAttribute('aria-current') === 'page';
        const stateMatch = !expectedState || nav.getAttribute('data-state') === expectedState;
        return Boolean(btnActive && stateMatch);
      },
      { label: target.subtab, expectedState: target.subnavState || null },
      { timeout: 5000 },
    );
    activeSubtabState = await p.locator('.subnav').getAttribute('data-state');
  }

  let activeToolLabel = null;
  if (target.toolButton) {
    const toolBtn = p.locator('nav.tool-picker button', { hasText: target.toolButton }).first();
    if (!(await toolBtn.isVisible().catch(() => false))) {
      throw Error(`ToolPicker button "${target.toolButton}" not visible`);
    }
    await toolBtn.click();
  }
  if (target.expectedActiveTool) {
    await p.waitForFunction(
      (label) => {
        const buttons = Array.from(document.querySelectorAll('nav.tool-picker button'));
        const btn = buttons.find((b) => (b.textContent || '').trim().includes(label));
        return btn?.getAttribute('aria-current') === 'true';
      },
      target.expectedActiveTool,
      { timeout: 5000 },
    );
    activeToolLabel = target.expectedActiveTool;
  }

  await p.waitForSelector(target.waitFor, { state: 'visible', timeout: 5000 });
  if (target.markerText) {
    await p.waitForFunction(
      ({ selector, text }) => {
        const nodes = Array.from(document.querySelectorAll(selector));
        return nodes.some((n) => (n.textContent || '').includes(text));
      },
      { selector: target.waitFor, text: target.markerText },
      { timeout: 5000 },
    );
  }

  await p.waitForTimeout(160);
  await p.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    if (sc) sc.scrollTop = 0;
  });

  return {
    nav: target.nav,
    subtab: target.subtab || null,
    subnavState: activeSubtabState,
    activeTool: activeToolLabel,
    markerVerified: target.markerText || target.waitFor,
  };
}

// Real keyboard focus traversal via Tab / Shift+Tab (never programmatic .focus()).
async function tabTo(p, selector, id, { reverse = false, maxSteps = 45 } = {}) {
  const key = reverse ? 'Shift+Tab' : 'Tab';
  for (let step = 1; step <= maxSteps; step++) {
    await p.keyboard.press(key);
    const matched = await p.evaluate((sel) => {
      const el = document.activeElement;
      return Boolean(el && el.matches(sel));
    }, selector);
    if (matched) {
      const state = await p.evaluate(() => {
        const el = document.activeElement;
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(
          Math.min(innerWidth - 1, Math.max(0, r.x + r.width / 2)),
          Math.min(innerHeight - 1, Math.max(0, r.y + r.height / 2)),
        );
        return {
          tag: el.tagName.toLowerCase(),
          label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40),
          visible: el.matches(':focus-visible'),
          outline: st.outline,
          outlineWidth: parseFloat(st.outlineWidth) || 0,
          outlineOffset: st.outlineOffset,
          boxShadow: st.boxShadow,
          exposed: Boolean(hit && (el.contains(hit) || hit.contains(el))),
        };
      });
      report.keyboardFocus[id] = { key, steps: step, ...state };
      check(
        state.visible && state.outlineWidth >= 2 && state.exposed,
        `${id} real ${key} focus ring missing or occluded (visible=${state.visible}, outlineWidth=${state.outlineWidth}px, exposed=${state.exposed})`,
      );
      return state;
    }
  }
  report.keyboardFocus[id] = { key, steps: maxSteps, reached: false };
  check(false, `${id} could not reach ${selector} via ${key} within ${maxSteps} presses`);
  return null;
}

async function auditCurrentPage(p, key, target, wallKeys, activation) {
  await setWall(p, null);
  const hideCss =
    'body * { -webkit-text-fill-color:transparent!important; text-shadow:none!important } body svg { visibility:hidden!important }';
  const mask = await p.addStyleTag({ content: hideCss });
  const alpha = (await p.screenshot({ omitBackground: true, animations: 'disabled' })).toString('base64');
  await mask.evaluate((e) => e.remove());

  const wallResults = { activation };
  for (const wKey of wallKeys) {
    await setWall(p, WALLS[wKey]);
    await p.mouse.move(3, 3);
    await p.screenshot({ path: resolve(out, `${key}-${wKey}.png`), animations: 'disabled' });
    const h = await p.addStyleTag({ content: hideCss });
    const back = (await p.screenshot({ animations: 'disabled' })).toString('base64');
    await h.evaluate((e) => e.remove());

    const res = await p.evaluate(measurePage, {
      alpha,
      back,
      allowColorPreviewExclusion: Boolean(target.allowColorPreviewExclusion),
    });
    wallResults[wKey] = res;

    if (res.colorPreviewExclusion) {
      report.measurementNotes.push({
        view: `${key}/${wKey}`,
        note: 'Excluded semantic DisplayColorStudio game-screenshot comparison preview from saturated UI flood only; surrounding UI flood and all WCAG AA contrast checks measured unrelaxed.',
        rawSaturatedColorFraction: res.rawSaturatedColorFraction,
        surroundingUiSaturatedColorFraction: res.surroundingUiSaturatedColorFraction,
        previewAreaFraction: res.colorPreviewExclusion.previewAreaFraction,
      });
    }

    check(res.overflow <= 0, `${key}/${wKey} horizontal overflow=${res.overflow}px`);
    check(res.whiteOnWhiteCount === 0, `${key}/${wKey} white-on-white count=${res.whiteOnWhiteCount}`);
    check(res.darkOnDarkCount === 0, `${key}/${wKey} dark-on-dark count=${res.darkOnDarkCount}`);
    check(
      res.lowContrastCount === 0,
      `${key}/${wKey} low contrast (${res.lowContrastCount}): ${res.lowContrastSamples.map((s) => `${s.label}(${s.ratio})`).join(', ')}`,
    );
    check(res.opaqueWhiteFraction <= 0.08, `${key}/${wKey} thick white slab fraction=${res.opaqueWhiteFraction}`);
    check(
      res.surroundingUiSaturatedColorFraction <= 0.15,
      `${key}/${wKey} saturated colored UI flood fraction=${res.surroundingUiSaturatedColorFraction} (raw=${res.rawSaturatedColorFraction})`,
    );
  }
  return wallResults;
}

try {
  for (const theme of ['light', 'dark']) {
    for (const [w, h] of [
      [1240, 820],

    ]) {
      const p = await open(theme, w, h, 'native');
      const prefix = `${theme}-${w}`;
      const wallKeys = ['red', 'purple', 'blue', 'neutral'];
      try {
        for (const target of AUDIT_TARGETS.filter(t => t.id === 'home')) {
          const id = `${prefix}-${target.id}`;
          try {
            const activation = await navigateTo(p, target);
            report.pages[id] = await auditCurrentPage(p, id, target, wallKeys, activation);
          } catch (err) {
            report.failures.push(`${id} navigation/audit error: ${err.message}`);
          }
        }

        // Real keyboard focus traversal (Tab & Shift+Tab) + fallback restoration checks on 1240 viewport
        if (w === 1240) {
          await navigateTo(p, AUDIT_TARGETS[1]); // 游戏配置 -> 画质 CFG (has .subnav)
          await setWall(p, WALLS.foliage);
          // Start keyboard traversal from top of document without programmatic .focus() on target
          await p.mouse.click(2, 2);
          await tabTo(p, '.aq-search', `${prefix}-tab-search`);
          await tabTo(p, '.subnav button', `${prefix}-tab-subnav`, { maxSteps: 45 });
          // Verify reverse keyboard traversal (Shift+Tab) leaves .subnav button cleanly and Tab returns
          await p.keyboard.press('Shift+Tab');
          await tabTo(p, '.subnav button', `${prefix}-shift-tab-return-subnav`, { maxSteps: 5 });

          // Preset 0 (实底) fallback restoration check
          await p.getByRole('button', { name: '实底', exact: true }).click();
          await p.waitForSelector('html:not(.tauri-frameless) .app-titlebar');
          await setWall(p, null);
          await p.screenshot({ path: resolve(out, `${prefix}-fallback-preset0.png`), animations: 'disabled' });
          const p0 = await p.evaluate(() => ({
            darkClass: document.documentElement.classList.contains('dark'),
            frameless: document.documentElement.classList.contains('tauri-frameless'),
            hostGlass: document.documentElement.dataset.hostGlass || '',
            ambientBg: getComputedStyle(document.querySelector('.gemini-ambient')).backgroundColor,
          }));
          report.fallbacks[`${prefix}-preset0`] = p0;
          check(p0.darkClass === (theme === 'dark') && !p0.frameless && p0.hostGlass === '', `${prefix} preset 0 restore`);

          // Re-enable glass and verify game-mode fallback restoration
          await p.getByRole('button', { name: '2 柔雾' }).click();
          await p.waitForSelector('html.tauri-frameless[data-host-glass="on"] .app-titlebar');
          await p.locator('.title-actions button[title*="游戏中自动"]').click();
          await p.waitForSelector('html.game-mode:not(.tauri-frameless)');
          const gm = await p.evaluate(() => ({
            darkClass: document.documentElement.classList.contains('dark'),
            frameless: document.documentElement.classList.contains('tauri-frameless'),
            gameMode: document.documentElement.classList.contains('game-mode'),
            hostGlass: document.documentElement.dataset.hostGlass || '',
          }));
          report.fallbacks[`${prefix}-gamemode`] = gm;
          check(gm.darkClass === (theme === 'dark') && gm.gameMode && !gm.frameless && gm.hostGlass === '', `${prefix} game-mode restore`);
        }

        const unhandled = await p.evaluate(() => Array.from(new Set(window.__unhandledIpc || [])));
        if (unhandled.length) {
          report.fixtureGaps.push({ context: prefix, unhandledIpc: unhandled });
        }
        const remoteBlocks = await p.evaluate(() => Array.from(new Set(window.__offlineRemoteBlocks || [])));
        if (remoteBlocks.length) {
          report.offlineRemoteBlocks.push({ context: prefix, blockedUrls: remoteBlocks });
        }
      } finally {
        await p.context().close();
      }
    }

    // forced-colors fail-closed verification
    const pf = await open(theme, 1240, 820, 'forced');
    try {
      const fc = await pf.evaluate(() => ({
        frameless: document.documentElement.classList.contains('tauri-frameless'),
        hostGlass: document.documentElement.dataset.hostGlass || '',
      }));
      report.fallbacks[`forced-${theme}`] = fc;
      check(!fc.frameless && fc.hostGlass === '', `forced-${theme} must fail closed`);
    } finally {
      await pf.context().close();
    }
  }
} finally {
  await browser.close();
  writeFileSync(resolve(out, 'results.json'), JSON.stringify(report, null, 2));
}

if (report.failures.length) {
  console.error(`Product-wide audit found ${report.failures.length} failure(s). See ${resolve(out, 'results.json')}`);
  process.exitCode = 1;
} else {
  console.log(`Supplementary hue audit passed across ${Object.keys(report.pages).length} page views. Results: ${resolve(out, 'results.json')}`);
}
