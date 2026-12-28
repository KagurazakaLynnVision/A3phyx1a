import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { gamepadHtml, pngtuberHtml } from '../src/lib/pngtuber.ts';

const frames = ['AA==','AQ==','Ag==','Aw=='].map(data => 'data:image/png;base64,' + data);
async function simulate(html) {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  let next, loudness = 0, pad, mic = 0;
  const calls = [];
  const ctx = {
    drawImage: (img, ...bounds) => calls.push([img.src,...bounds]),
    fillText(text) { calls.push([text,this.fillStyle]); },
    clearRect() {}, beginPath() {}, roundRect() {}, fill() {},
  };
  const parent = {};
  let receive;
  const env = {
    document: {querySelector: () => ({getContext: () => ctx})},
    window: {parent, addEventListener(type, fn) { if (type === 'message') receive = fn; }},
    navigator: {
      mediaDevices: {async getUserMedia() { mic++; return {}; }},
      getGamepads: () => [null,pad],
    },
    AudioContext: class {
      createAnalyser() { return {getFloatTimeDomainData: samples => samples.fill(loudness)}; }
      createMediaStreamSource() { return {connect() {}}; }
      resume() {}
    },
    Image: class {naturalWidth=64;naturalHeight=64;},
    requestAnimationFrame: callback => { next = callback; },
  };
  runInNewContext(script,env);
  await new Promise(resolve => setImmediate(resolve));
  return { mic, update(sensitivity, source = parent) {
    receive({source, data: {type:'avatar-settings', sensitivity, bounce:40}});
  }, draw(time, level=0, gamepad) {
    calls.length=0;
    loudness=level;
    pad=gamepad;
    next(time);
    return calls.slice();
  }};
}

test('standalone avatar draws all four expressions from RMS and blink timing', async () => {
  const app = await simulate(pngtuberHtml(frames));
  assert.equal(app.mic,1);
  assert.equal(app.draw(0)[0][0], frames[0]);
  assert.equal(app.draw(100,0.4)[0][0], frames[1]);
  assert.equal(app.draw(2000)[0][0], frames[2]);
  assert.equal(app.draw(2050,0.4)[0][0], frames[3]);
});
test('single frame animates, missing expressions fall back and preview avoids microphone', async () => {
  const app = await simulate(pngtuberHtml([frames[0]]));
  const rest = app.draw(0)[0];
  const talking = app.draw(2000,0.6)[0];
  assert.equal(talking[0],frames[0]);
  assert.notEqual(talking[2],rest[2]);
  const preview = await simulate(pngtuberHtml(frames,50,35,true));
  assert.equal(preview.mic,0);
  assert.throws(() => pngtuberHtml(['</script><script>throw 1']));
  assert.throws(() => pngtuberHtml(['',frames[1]]));
});
test('gamepad overlay handles a missing controller and highlights a pressed button', async () => {
  const app = await simulate(gamepadHtml());
  assert.equal(app.mic,0);
  assert.equal(app.draw(0).at(-1)[0],'连接手柄并按键激活');
  assert.deepEqual(app.draw(16,0,{buttons:[{value:1}],axes:[]}).find(([label])=>label==='A'),['A','#132936']);
});

test('only valid settings from the parent change the current avatar preview', async () => {
  const app = await simulate(pngtuberHtml(frames,0,35,true));
  app.update(100, {});
  app.update(110);
  assert.equal(app.draw(600)[0][0], frames[0]);
  app.update(100);
  assert.equal(app.draw(640)[0][0], frames[1]);
  app.update(0);
  assert.equal(app.draw(810)[0][0], frames[0]);
  assert.equal(app.mic, 0);
});
