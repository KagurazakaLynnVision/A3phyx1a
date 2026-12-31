// Build a standalone offline page. Open the printed path in a WebGL2 browser.
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const fixture = await readFile('src/lib/avatar/livliv/drop.livliv');
const source = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { StreamWorkshopCard } from './src/components/StreamWorkshopCard';
import sample from './src/lib/avatar/livliv/drop.livliv?url&inline';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const require = (ok, message) => { if (!ok) throw new Error(message); };
const click = text => {
  const button = [...document.querySelectorAll('button')].find(b => b.textContent === text);
  require(button, text);
  button.focus();
  require(document.activeElement === button, 'focus ' + text);
  button.click();
};
const canvas = () => document.querySelector('canvas[aria-label="LivLiv 皮套预览"]');
const status = () => canvas()?.previousElementSibling.textContent;
async function ready(label) {
  for (let i = 0; i < 100 && status() !== label; i++) await wait(30);
  require(status() === label, 'load: ' + status());
  await wait(150);
  const gl = canvas().getContext('webgl2');
  require(gl instanceof WebGL2RenderingContext, 'WebGL2');
  return gl;
}
const neutral = { timestampMs: 0, valid: true, confidence: 1, yaw: 0, pitch: 0, roll: 0,
  eyeOpenLeft: 1, eyeOpenRight: 1, gazeX: 0, gazeY: 0, jaw: 0, smile: 0 };
async function pixels(gl, motion) {
  window.syntheticFrame({ ...neutral, ...motion });
  await wait(250);
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  const rgba = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  require(gl.getError() === gl.NO_ERROR, 'WebGL error');
  let white = 0, mouth = 0, pink = 0, count = 0, sumY = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const y = 1 - Math.floor(i / 4 / w) / h;
    const [r, g, b, a] = rgba.subarray(i, i + 4);
    if (a < 200) continue;
    if (r > 225 && g > 225 && b > 225) { white++; sumY += y; }
    if (r < 60 && g < 90 && b < 110 && y > .57 && y < .73 && Math.abs(i / 4 % w / w - .5) < .1) mouth++;
    if (r > 230 && g < 180 && b > 100) pink++;
    count++;
  }
  require(count > w * h * .2, 'empty canvas');
  return { white, mouth, pink, eyeY: sumY / white };
}
async function run() {
  const root = createRoot(document.getElementById('app'));
  root.render(<React.StrictMode><StreamWorkshopCard /></React.StrictMode>);
  await wait(200);
  require(document.querySelector('iframe[title="模拟说话预览"],img[alt="静态预览"]'), 'PNG preview');
  click('选择测试皮套');
  const gl = await ready('小水滴 · 手制几何测试皮套');
  const rest = await pixels(gl, {});
  const blink = await pixels(gl, { eyeOpenLeft: 0, eyeOpenRight: 0 });
  const up = await pixels(gl, { pitch: 27 });
  const jaw = await pixels(gl, { jaw: 1 });
  const smile = await pixels(gl, { smile: 1 });
  const reset = await pixels(gl, { valid: false, jaw: 1 });
  const stats = { rest, blink, up, jaw, smile, reset };
  document.querySelector('pre').textContent = JSON.stringify(stats);
  require(rest.white > 100 && blink.white < rest.white * .1, 'blink');
  require(up.eyeY < rest.eyeY - .015, 'pitch up');
  require(jaw.mouth > rest.mouth * 2 && jaw.pink > rest.pink + 20, 'jaw');
  require(smile.pink > rest.pink + 50, 'smile');
  require(reset.white === rest.white && reset.mouth === rest.mouth, 'neutral');
  const input = document.querySelector('input[accept=".livliv"]');
  let opened = false;
  input.addEventListener('click', e => { e.preventDefault(); opened = true; });
  click('导入 .livliv');
  require(opened, 'file picker');
  const files = new DataTransfer();
  files.items.add(new File([Uint8Array.from(atob(sample.split(',')[1]), c => c.charCodeAt(0))], 'test.livliv'));
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  const imported = await ready('test.livliv');
  require(imported !== gl && !input.value, 'import replacement');
  click('关闭预览');
  await wait(150);
  require(!canvas() && gl.isContextLost() && imported.isContextLost(), 'release');
  click('选择测试皮套');
  const last = await ready('小水滴 · 手制几何测试皮套');
  root.unmount();
  await wait(150);
  require(last.isContextLost(), 'unmount release');
  return 'PASS ' + JSON.stringify(stats);
}
run().then(window.finish, error => window.finish('FAIL ' + error.message + ' ' + document.querySelector('pre').textContent));
`;

const bundle = await build({
  stdin: { contents: source, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'offline-workshop',
    setup(build) {
      // The real panel still receives the callback, but no camera or tracking assets are used.
      build.onLoad({ filter: /tracking\/faceTracker\.ts$/ }, () => ({
        contents: 'export class FaceTracker { constructor(load,state,emit) { window.syntheticFrame = emit; } stop() {} }',
      }));
      build.onLoad({ filter: /tracking\/mediapipe\.ts$/ }, () => ({
        contents: 'export const unavailableReason = () => "synthetic", loadLocalModel = null;',
      }));
      build.onResolve({ filter: /\.livliv\?url&inline$/ }, () => ({ path: 'fixture', namespace: 'local' }));
      build.onLoad({ filter: /^fixture$/, namespace: 'local' }, () => ({
        contents: 'export default "data:application/octet-stream;base64,' + fixture.toString('base64') + '";',
      }));
    },
  }],
});
const folder = resolve('node_modules/.cache/livliv-check');
await mkdir(folder, { recursive: true });
const path = resolve(folder, 'workshop.html');
await writeFile(path, `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; frame-src 'self'">
<style>canvas{width:256px;height:256px}pre{white-space:pre-wrap}</style>
<pre>Running…</pre><div id="app"></div>
<script>
window.finish = result => { document.querySelector('pre').textContent = result; window.webkit?.messageHandlers.result?.postMessage(result); };
window.onerror = error => window.finish('FAIL ' + error);
</script><script>${bundle.outputFiles[0].text.replaceAll('</script', '<\\/script')}</script>`);
console.log(path);
