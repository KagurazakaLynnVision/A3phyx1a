import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { browserInput, obsAuthentication, obsRequest, ObsWebSocket } from '../src/lib/obsWebSocket.ts';

test('OBS v5 uses SHA256, base64 and UTF-8 in both rounds', async () => {
  const hash = s => createHash('sha256').update(s).digest('base64');
  for (const password of ['秘密🔒','test','']) {
    assert.equal(await obsAuthentication(password, 'salt+', 'nonce='), hash(hash(password+'salt+')+'nonce='));
  }
});
test('scene switch and local browser source payload', () => {
  assert.deepEqual(obsRequest('SetCurrentProgramScene','42',{ sceneName:'Live' }), {
    op:6, d:{requestId:'42',requestType:'SetCurrentProgramScene',requestData:{sceneName:'Live'}}
  });
  const source = browserInput('Live',' PNG ',String.raw`C:\皮套\a #%.html`);
  assert.equal(source.inputKind,'browser_source');
  assert.equal(source.inputName,'PNG');
  assert.equal(source.inputSettings.url,'file:///C:/%E7%9A%AE%E5%A5%97/a%20%23%25.html');
  assert.equal(source.inputSettings.local_file, String.raw`C:\皮套\a #%.html`);
  assert.equal(browserInput('Live','A','/tmp/a.html').inputSettings.url,'file:///tmp/a.html');
  for (const bad of ['https://site/a.html','//network/share/a.html','a.html','/tmp/a.exe']) {
    assert.throws(() => browserInput('Live','A',bad));
  }
});
test('Hello, Identify, out-of-order replies, request error and disconnect cleanup', async t => {
  const original = globalThis.WebSocket;
  t.after(() => { globalThis.WebSocket = original; });
  let ws;
  globalThis.WebSocket = class {
    sent = [];
    constructor() { ws = this; }
    send(raw) { this.sent.push(JSON.parse(raw)); }
    receive(op,d) { return this.onmessage({data:JSON.stringify({op,d})}); }
    close() {}
  };
  const obs = new ObsWebSocket();
  for (const authenticated of [false,true]) {
    const connected = obs.connect('localhost',4455,'pw',()=>{});
    await ws.receive(0,{rpcVersion:1, authentication: authenticated ? {salt:'s',challenge:'x'} : undefined});
    assert.equal(ws.sent[0].op,1);
    assert.equal(ws.sent[0].d.authentication,authenticated ? await obsAuthentication('pw','s','x') : undefined);
    await ws.receive(2,{negotiatedRpcVersion:1});
    await connected;
    const version = obs.request('GetVersion');
    const status = obs.request('GetStreamStatus');
    await ws.receive(7,{requestId:ws.sent[2].d.requestId,requestStatus:{result:true},responseData:{outputActive:false}});
    assert.deepEqual(await status,{outputActive:false});
    await ws.receive(7,{requestId:ws.sent[1].d.requestId,requestStatus:{result:false,code:404,comment:'unknown'}});
    await assert.rejects(version,/unknown/);
    const scenes = obs.request('GetSceneList');
    obs.close();
    await assert.rejects(scenes,/断开/);
  }
});
