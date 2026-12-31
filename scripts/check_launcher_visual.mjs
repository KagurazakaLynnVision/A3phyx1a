// Run in an Ego Lite task against two local production previews.
// Pass a fresh task page, the baseline and candidate origins, and an absolute output directory.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function checkLauncher(page, before, after, output) {
  await mkdir(output, { recursive: true });
  const sizes = [[1280, 800], [960, 640], [390, 844], [360, 800]];
  const start = '.apex-launcher-start';
  const steam = '.apex-launcher-steam';
  const modal = 'dialog.apex-launcher-dialog[open]';
  const cdp = (method, params) => page.cdp(method, params);
  const { identifier } = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `if (location.origin === ${JSON.stringify(before)} || location.origin === ${JSON.stringify(after)}) {
      localStorage.setItem('apex-studio-theme-mode', 'dark');
      localStorage.setItem('apex-studio-accent-theme-v3', 'blue');
      localStorage.setItem('apex-studio-sidebar-focus-mode', '0');
    }`,
  });
  try {
    for (const [width, height] of sizes) {
      const mobile = width < 640;
      await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile });
      await cdp('Emulation.setTouchEmulationEnabled', { enabled: mobile });
      for (const [version, origin] of [['before', before], ['after', after]]) {
        await page.goto(origin);
        await page.waitForSelector('.home-features .apex-launcher');
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all(document.getAnimations().filter(a =>
            a.effect?.getTiming().iterations === 1).map(a => a.finished.catch(() => {})));
        });
        const bounds = await page.evaluate(() => {
          const rect = selector => document.querySelector(selector)?.getBoundingClientRect().toJSON();
          const main = document.querySelector('main');
          const primary = document.querySelector('.apex-launcher button');
          const { x, y, width, height } = primary.getBoundingClientRect();
          return {
            width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
            theme: document.documentElement.className, count: document.querySelectorAll('.apex-launcher button[aria-haspopup]').length,
            start: rect('.apex-launcher button'), steam: rect('.apex-launcher-steam'),
            tray: rect('.home-tray'), search: rect('.home-search-btn'),
            overflow: Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - innerWidth),
            covered: !primary.contains(document.elementFromPoint(x + width / 2, y + height / 2)),
          };
        });
        console.log(version, JSON.stringify(bounds));
        assert.deepEqual([bounds.width, bounds.height, bounds.dpr], [width, height, 2]);
        assert.match(bounds.theme, /dark/);
        await page.screenshot({ path: join(output, `web-${version}-${width}x${height}.png`) });
        if (version === 'before') continue;
        assert.equal(bounds.count, 2);
        assert.equal(bounds.covered, false);
        assert.ok(bounds.overflow <= 1 && bounds.start.bottom < height && bounds.start.y >= 0);
        assert.ok(Math.abs(bounds.start.x - bounds.tray.x) <= 1);
        assert.equal(bounds.start.height, mobile ? 52 : 54);
        assert.equal(bounds.start.width, mobile ? bounds.tray.width : 220);
        assert.ok(bounds.steam.height >= 44 && bounds.search.height >= (mobile ? 44 : 40));
        assert.ok(bounds.steam.right <= bounds.tray.right);
        await page.focus('.home-search-btn');
        await page.keyboard.press('Tab');
        for (const [trigger, key] of [[start, 'Enter'], [steam, 'Space']]) {
          assert.ok(await page.evaluate(selector => document.activeElement.matches(selector + ':focus-visible'), trigger));
          await page.keyboard.press(key);
          await page.waitForSelector(modal);
          assert.ok(await page.evaluate(() => document.activeElement.matches('.apex-launcher-close')));
          await page.keyboard.press('Shift+Tab');
          assert.ok(await page.evaluate(() => document.activeElement.matches('dialog footer button:last-child')));
          await page.keyboard.press('Escape');
          await page.waitForSelector(modal, { state: 'hidden' });
          assert.ok(await page.evaluate(selector => document.activeElement.matches(selector), trigger));
          await page.keyboard.press('Tab');
        }
        if (mobile) {
          for (const target of [bounds.start, bounds.steam]) {
            const point = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
            await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
            await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await page.waitForSelector(modal);
            await page.keyboard.press('Escape');
            await page.waitForSelector(modal, { state: 'hidden' });
          }
        }
      }
    }
  } finally {
    await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
    await cdp('Emulation.clearDeviceMetricsOverride', {});
  }
}
