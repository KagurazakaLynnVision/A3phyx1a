// Run with an existing Playwright installation and local Chromium/Edge. No dev server.
import assert from 'node:assert/strict';
import { build } from 'vite';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

const result = await build({
  configLoader: 'runner', logLevel: 'error',
  build: { write: false, minify: false, rollupOptions: { input: 'src/main.tsx' } },
  plugins: [{
    name: 'observe-bolin',
    transform(code, id) {
      if (id.endsWith('/src/main.tsx')) return code + '\nimport * as session from "./lib/bolinSession"; window.session = session;';
    },
  }],
});
const files = new Map(result.output.map(file => ['/' + file.fileName, file.code ?? file.source]));
const entry = result.output.find(file => file.isEntry);
const styles = [...entry.viteMetadata.importedCss].map(file => '<link rel="stylesheet" href="/' + file + '">');
files.set('/', '<!doctype html><div id="root"></div>' + styles.join('') + '<script type="module" src="/' + entry.fileName + '"></script>');

const browser = await chromium.launch({
  executablePath: process.env.BOLIN_BROWSER,
  args: ['--disable-background-networking', '--disable-component-update', '--host-resolver-rules=MAP * ~NOTFOUND', '--mute-audio'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => console.error(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const body = url.origin === 'https://bolin.test' && files.get(url.pathname);
    if (!body) return route.abort();
    const contentType = url.pathname === '/' ? 'text/html' : url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript';
    return route.fulfill({ body, contentType });
  });
  await page.addInitScript(() => {
    const mic = { kind: 'audioinput', label: 'USB Mic', deviceId: 'usb' };
    window.tracks = [];
    window.contexts = [];
    Object.defineProperty(navigator, 'mediaDevices', { value: {
      enumerateDevices: async () => [mic],
      async getUserMedia() {
        const track = Object.assign(new EventTarget(), {
          ...mic, readyState: 'live', getSettings: () => mic,
          stop() { this.readyState = 'ended'; },
        });
        tracks.push(track);
        return { getAudioTracks: () => [track], getTracks: () => [track] };
      },
    } });
    window.AudioContext = window.webkitAudioContext = class extends EventTarget {
      destination = {};
      currentTime = 0;
      constructor() { super(); contexts.push(this); }
      async resume() { this.state = 'running'; }
      async close() { this.state = 'closed'; }
      node() {
        const param = { setTargetAtTime() {} };
        return { connect() {}, disconnect() {}, gain: param, Q: param, frequency: param,
          getByteTimeDomainData(buf) { buf.fill(128); }, getByteFrequencyData(buf) { buf.fill(0); } };
      }
      createGain = this.node;
      createBiquadFilter = this.node;
      createMediaStreamSource = this.node;
      createWaveShaper = this.node;
      createAnalyser = this.node;
    };
    window.keys = [];
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') keys.push([e.isTrusted, e.repeat]);
    }, true);
  });
  await page.goto('https://bolin.test/?view=stream');
  const card = page.locator('button[aria-describedby="bolin-guidance"]');
  const badge = page.locator('button[title*="Esc 急停"]');
  const esc = () => page.keyboard.press('Escape');
  const check = async (label, active) => {
    const state = await page.evaluate(() => ({
      active: session.getBolinSessionState().active,
      track: tracks.at(-1)?.readyState, context: contexts.at(-1)?.state,
    }));
    console.log(label, state);
    assert.deepEqual(state, { active, track: active ? 'live' : 'ended', context: active ? 'running' : 'closed' });
  };
  const restart = async () => {
    await badge.waitFor({ state: 'detached' });
    await page.evaluate(() => session.startBolinEngine());
    await badge.waitFor();
  };
  await page.locator('[aria-label="切换工具箱"]').selectOption('bolin', { force: true });
  await page.locator('#bolin-mode').selectOption('local');
  await card.click();
  await badge.waitFor();
  await page.locator('button[title="返回主页"]').click();
  await card.waitFor({ state: 'detached' });
  await check('after navigation', true);
  await page.keyboard.down('Escape');
  await page.keyboard.down('Escape');
  await page.keyboard.up('Escape');
  await check('plain Esc and repeat', false);
  await restart();
  const trigger = page.locator('button[title^="打开全局命令面板"]');
  await trigger.focus();
  await page.keyboard.press('Control+k');
  await page.locator('[aria-label="搜索与命令"]').waitFor();
  await esc();
  await page.locator('[aria-label="搜索与命令"]').waitFor({ state: 'detached' });
  await check('palette Esc', true);
  assert.ok(await trigger.evaluate(el => el === document.activeElement));
  await page.evaluate(() => {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    dialog.showModal();
  });
  await esc();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  await check('native Esc', true);
  await esc();
  await check('closed native Esc', false);
  await page.evaluate(() => document.querySelector('dialog[role="dialog"]').remove());
  await restart();
  await page.locator('button').filter({ hasText: /一键切换/ }).first().click();
  const confirm = page.locator('[role="dialog"]').filter({ has: page.locator('[aria-label="关闭对话框"]') });
  await confirm.waitFor();
  await esc();
  await check('confirm Esc', true);
  assert.ok(await confirm.count(), 'confirmation still mounted during exit');
  await esc();
  await check('immediate Esc', false);
  await confirm.waitFor({ state: 'detached' });
  await restart();
  const classic = page.getByRole('button', { name: '完整侧栏' });
  if (await classic.count()) await classic.click();
  await page.getByRole('button', { name: '侧边栏外观设置' }).click();
  const popover = page.locator('[role="dialog"][data-state="open"]');
  await popover.waitFor();
  await esc();
  await popover.waitFor({ state: 'detached' });
  await check('Radix popover Esc', true);
  await esc();
  await check('after popover Esc', false);
  await restart();
  await page.locator('nav[aria-label="主导航"] button').filter({ hasText: '版本资讯' }).click();
  await page.getByRole('button', { name: '选取率', exact: true }).click();
  await page.locator('article[title*="天赋选择建议"]').first().click();
  const legend = page.getByRole('dialog', { name: '传奇天赋详情' });
  await legend.waitFor();
  await esc();
  await check('legend Esc', true);
  assert.equal(await legend.getAttribute('data-exiting'), '');
  await esc();
  await check('legend exit animation Esc', false);
  assert.ok(await page.evaluate(() => keys.length >= 7 && keys.every(([trusted]) => trusted) && keys.some(([, repeat]) => repeat)));
} finally {
  await browser.close();
}
