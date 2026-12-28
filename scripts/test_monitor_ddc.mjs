// node --test scripts/test_monitor_ddc.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inRange, loadHubPicture, monitorDdc, reconcileDraft, saveHubPicture, validateMonitor } from '../src/lib/monitorDdc.ts';

const state = {
  device: 'A'.repeat(64),
  identified: true,
  controls: [{ code: 16, current: 0, max: 255, original: null, backupError: false, pending: false }],
};

test('allow only two verified controls, with distinct codes and integral raw values', () => {
  const c = state.controls[0];
  const valid = { ...state, controls: [c, { ...c, code: 18, current: 255, original: 0 }] };
  assert.equal(validateMonitor(valid), valid);
  assert.deepEqual(validateMonitor({ ...state, controls: [] }).controls, []);
  for (const bad of [
    { device: '' }, { identified: 1 }, { controls: [c, c] }, { controls: null },
    ...[{ code: 20 }, { current: -1 }, { max: 0 }, { max: 65536 }, { current: 256 },
      { pending: true }, { pending: undefined }, { pending: true, original: 30, backupError: true },
      { original: 256 }, { original: -1 }, { backupError: 'no' }].map(change =>
      ({ controls: [{ ...c, ...change }] })),
  ]) assert.throws(() => validateMonitor({ ...state, ...bad }));
  for (const v of [NaN, Infinity, 0.01, '2', 65536, -1]) assert.equal(inRange(v, 65535), false);
  assert.ok(inRange(65535, 65535));
});

test('apply and restore keep only the unchanged other control’s draft on the same confirmed device', () => {
  const brightness = state.controls[0];
  const contrast = { ...brightness, code: 18, current: 60, original: 40 };
  const previous = { ...state, controls: [brightness, contrast] };
  const draft = { 16: 75, 18: 0 };
  const apply = { kind: 'apply', device: state.device, code: 16, current: 0, max: 255, value: 75, original: null };
  const restore = { kind: 'restore', device: state.device, code: 18, current: 60, max: 255, original: 40 };
  const written = { ...brightness, current: 75, original: 0 };
  const next = { ...state, controls: [contrast, written] };
  assert.deepEqual(reconcileDraft(draft, previous, next, apply), { 18: 0 });
  assert.deepEqual(reconcileDraft(draft, previous, {
    ...state, controls: [brightness, { ...contrast, current: 40 }],
  }, restore), { 16: 75 });
  assert.deepEqual(reconcileDraft(draft, previous, previous, { kind: 'probe' }), {});
  for (const stale of [
    { device: 'B'.repeat(64) }, { identified: false }, { controls: [written] },
    ...[{ current: 61 }, { max: 100 }, { backupError: true }, { pending: true }, { original: 20 }]
      .map(change => ({ controls: [written, { ...contrast, ...change }] })),
  ]) assert.deepEqual(reconcileDraft(draft, previous, { ...next, ...stale }, apply), {});
});

test('mock IPC refuses changed identity, stale readback and missing backups, including restore', async t => {
  const expected = { device: state.device, code: 16, current: 40, max: 255 };
  const apply = { ...expected, kind: 'apply', value: 75, original: null };
  const restore = { ...expected, kind: 'restore', current: 75, original: 40 };
  const read = { ...state.controls[0], current: 75, original: 40 };
  let reply = { ...state, controls: [read] };
  globalThis.window = { __TAURI_INTERNALS__: { invoke(command, { request }) {
    assert.equal(command, 'monitor_ddc');
    assert.ok(request === apply || request === restore);
    return reply;
  } } };
  t.after(() => { delete globalThis.window; });
  assert.equal(await monitorDdc(apply), reply);
  await assert.rejects(monitorDdc(restore));
  for (const bad of [{ device: 'B'.repeat(64) }, { identified: false }, { controls: [] },
    ...[{ current: 74 }, { original: null }, { original: 20 }, { pending: true }, { max: 100 }, { backupError: true }]
      .map(change => ({ controls: [{ ...read, ...change }] }))]) {
    reply = { ...state, controls: [read], ...bad };
    await assert.rejects(monitorDdc(apply));
  }
  reply = { ...state, controls: [{ ...read, current: 40 }] };
  assert.equal(await monitorDdc(restore), reply);
});

test('restore and apply bind the displayed original, including zero and explicit absence', async t => {
  const change = { device: state.device, code: 16, current: 75, max: 255 };
  const restore = { ...change, kind: 'restore', original: 40 };
  const apply = { ...change, kind: 'apply', original: 40, value: 60 };
  const sent = [];
  let original = 20;
  globalThis.window = { __TAURI_INTERNALS__: { invoke(_, { request }) {
    sent.push(request);
    const current = request.kind === 'apply' ? request.value : original;
    return { ...state, controls: [{ ...state.controls[0], current, original }] };
  } } };
  t.after(() => { delete globalThis.window; });
  for (const request of [apply, restore]) {
    await assert.rejects(monitorDdc({ ...request, original: undefined }));
    await assert.rejects(monitorDdc({ ...request, original: 256 }));
  }
  await assert.rejects(monitorDdc({ ...restore, original: null }));
  assert.equal(sent.length, 0);
  await assert.rejects(monitorDdc(restore));
  await assert.rejects(monitorDdc(apply));
  assert.deepEqual(sent, [restore, apply]);
  original = 0;
  await monitorDdc({ ...restore, original });
  await monitorDdc({ ...apply, original });
  original = 75;
  await monitorDdc({ ...apply, original: null });
});

test('interrupted first change requires a confirmed decision with unchanged hardware', async t => {
  const pending = { ...state.controls[0], current: 45, original: 30, pending: true };
  const change = { device: state.device, code: 16, current: 45, max: 255, original: 30 };
  const keep = { ...change, kind: 'keep' };
  const discard = { ...change, kind: 'discard' };
  let read = pending;
  globalThis.window = { __TAURI_INTERNALS__: { invoke() { return { ...state, controls: [read] }; } } };
  t.after(() => { delete globalThis.window; });
  assert.equal((await monitorDdc({ kind: 'probe' })).controls[0], pending);
  for (const request of [keep, discard]) {
    await assert.rejects(monitorDdc(request));
    await assert.rejects(monitorDdc({ ...request, original: null }));
  }
  read = { ...pending, pending: false, current: 30 };
  await assert.rejects(monitorDdc(keep));
  read = { ...pending, pending: false };
  await monitorDdc(keep);
  await assert.rejects(monitorDdc(discard));
  read = { ...read, original: null };
  await monitorDdc(discard);
  await assert.rejects(monitorDdc(keep));
});

test('save-as writes the selected bytes, including BOM, line endings, duplicate keys and large numbers', async t => {
  const bytes = new TextEncoder().encode('\uFEFF{\r\n "未知":9007199254740993, "x":1e-3, "x":2 }\r\n');
  const file = await loadHubPicture(new File([bytes], '画质.JSON'));
  let result, closed = false;
  globalThis.window = {
    async showSaveFilePicker(options) {
      assert.equal(options.suggestedName, '画质-copy.json');
      return { createWritable: async () => ({
        async write(blob) { result = new Uint8Array(await blob.arrayBuffer()); },
        async close() { closed = true; },
      }) };
    },
  };
  t.after(() => { delete globalThis.window; });
  await saveHubPicture(file);
  assert.equal(closed, true);
  assert.deepEqual(result, bytes);
});

test('save-as propagates cancellation and aborts a failed stream', async t => {
  const picture = await loadHubPicture(new File(['[{}]'], 'test.json'));
  globalThis.window = { async showSaveFilePicker() { throw new DOMException('', 'AbortError'); } };
  t.after(() => { delete globalThis.window; });
  await assert.rejects(saveHubPicture(picture), { name: 'AbortError' });
  let aborted = false;
  window.showSaveFilePicker = async () => ({ createWritable: async () => ({
    async write() { throw new Error('disk full'); },
    async abort() { aborted = true; },
  }) });
  await assert.rejects(saveHubPicture(picture), /disk full/);
  assert.equal(aborted, true);
});

test('reject invalid UTF-8 even inside a string, invalid syntax, wrong extensions and oversized input', async () => {
  for (const data of ['', '  ', '{"open":', '{}[]', new Uint8Array([34, 255, 34])]) {
    await assert.rejects(loadHubPicture(new File([data], 'bad.json')));
  }
  await assert.rejects(loadHubPicture(new File(['{}'], 'bad.json.exe')));
  const limit = 1024 ** 2;
  const edge = new File(['{}'.padEnd(limit)], 'ok.json');
  assert.equal((await loadHubPicture(edge)).blob.size, limit);
  await assert.rejects(loadHubPicture(new File([edge, ' '], 'too-big.json')));
  await assert.rejects(loadHubPicture({ name: 'short.json', size: 5, slice: () => new Blob(['{}']) }));
});
