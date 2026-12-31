import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import * as monitor from '../src/lib/utilizationMonitor.ts';

const { startUtilizationMonitor, POLL_MS, STALE_MS } = monitor;
const __dirname = dirname(fileURLToPath(import.meta.url));
const GAUGE_TSX_PATH = resolve(__dirname, '../src/components/SystemUtilizationGauges.tsx');

const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

const makeReading = (extra = {}) => ({
  cpuPercent: 42,
  ramPercent: 60,
  gpuPercent: 30,
  sampledAtMs: Date.now(),
  simulated: false,
  ...extra,
});

function createHarness(t, read, throttled = false) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 });
  let listener;
  const env = { throttled, states: [], calls: 0 };
  env.stop = startUtilizationMonitor({
    read: () => {
      env.calls += 1;
      return read(env.calls);
    },
    isThrottled: () => env.throttled,
    subscribe: (cb) => {
      listener = cb;
      return () => {};
    },
    onState: (state) => env.states.push(state),
  });
  env.throttle = (value) => {
    env.throttled = value;
    listener(value);
  };
  env.tick = async (ms) => {
    await flush();
    mock.timers.tick(ms);
    await flush();
  };
  env.last = () => env.states.at(-1);
  t.after(() => {
    env.stop();
    mock.timers.reset();
  });
  return env;
}

test('P2-1: invalid timestamp after a valid reading must flag stale without overwriting previous valid reading with fake values', async (t) => {
  const badSamples = [
    () => ({ cpuPercent: 99, ramPercent: 98, gpuPercent: 97, sampledAtMs: 0, simulated: false }),
    () => ({ cpuPercent: 88, ramPercent: 87, gpuPercent: 86, sampledAtMs: Number.NaN, simulated: false }),
    () => ({ cpuPercent: 77, ramPercent: 76, gpuPercent: 75, sampledAtMs: Date.now() + STALE_MS + 5000, simulated: false }),
  ];
  const env = createHarness(t, async (n) => {
    if (n === 1) return makeReading({ cpuPercent: 42, ramPercent: 60, gpuPercent: 0 });
    return badSamples[n - 2]();
  });

  await env.tick(0);
  assert.equal(env.last().status, 'live');
  assert.equal(env.last().reading.cpuPercent, 42);
  assert.equal(Object.is(env.last().reading.gpuPercent, 0), true);

  for (let i = 0; i < badSamples.length; i++) {
    await env.tick(POLL_MS);
    assert.equal(env.last().status, 'stale', `Invalid timestamp #${i + 1} must stay stale`);
    assert.equal(env.last().reading.cpuPercent, 42, `Invalid timestamp #${i + 1} must not overwrite CPU with fake data`);
    assert.equal(env.last().reading.ramPercent, 60, `Invalid timestamp #${i + 1} must not overwrite RAM with fake data`);
    assert.equal(Object.is(env.last().reading.gpuPercent, 0), true, `Invalid timestamp #${i + 1} must preserve real 0% GPU`);
  }
});

test('P2-2: invalid timestamp on first sample must not expose untrusted numeric payload as fake data', async (t) => {
  const env = createHarness(t, async () => ({
    cpuPercent: 95,
    ramPercent: 85,
    gpuPercent: 75,
    sampledAtMs: 0,
    simulated: false,
  }));

  await env.tick(0);
  assert.equal(env.last().status, 'stale');
  assert.equal(env.last().reading?.cpuPercent ?? null, null, 'Untrusted timestamp payload must not display fake CPU');
  assert.equal(env.last().reading?.ramPercent ?? null, null, 'Untrusted timestamp payload must not display fake RAM');
  assert.equal(env.last().reading?.gpuPercent ?? null, null, 'Untrusted timestamp payload must not display fake GPU');
});

test('P2-3a: all-missing first reading with fresh timestamp must not claim live', async (t) => {
  const envFirst = createHarness(t, async () => ({
    cpuPercent: null,
    ramPercent: Number.NaN,
    gpuPercent: -1,
    sampledAtMs: Date.now(),
    simulated: false,
  }));
  await envFirst.tick(0);
  assert.equal(envFirst.last().status, 'stale', 'All-missing first sample must not be reported as live');
  assert.equal(monitor.hasUtilizationSample?.(envFirst.last().reading), false);
});

test('P2-3b: all-missing reading with fresh timestamp after valid reading must flag stale without overwriting', async (t) => {
  const envAfter = createHarness(t, async (n) => {
    if (n === 1) return makeReading({ cpuPercent: 15, ramPercent: 55, gpuPercent: 0 });
    return {
      cpuPercent: null,
      ramPercent: undefined,
      gpuPercent: 150,
      sampledAtMs: Date.now(),
      simulated: false,
    };
  });
  await envAfter.tick(0);
  assert.equal(envAfter.last().status, 'live');
  await envAfter.tick(POLL_MS);
  assert.equal(envAfter.last().status, 'stale', 'All-missing sample after valid reading must flag stale');
  assert.equal(envAfter.last().reading.cpuPercent, 15, 'All-missing sample must not overwrite valid CPU');
  assert.equal(envAfter.last().reading.ramPercent, 55, 'All-missing sample must not overwrite valid RAM');
  assert.equal(Object.is(envAfter.last().reading.gpuPercent, 0), true, 'All-missing sample must preserve valid 0% GPU');
});

test('P2-4: SVG aria-label contract distinguishes 0%, null unknown, no-sample, and stale/error/paused states', () => {
  assert.equal(typeof monitor.getGaugeAriaLabel, 'function', 'getGaugeAriaLabel helper must be exported');
  assert.equal(typeof monitor.getGaugeLabelText, 'function', 'getGaugeLabelText helper must be exported');
  assert.equal(typeof monitor.getUtilizationStatusText, 'function', 'getUtilizationStatusText helper must be exported');

  const liveSample = {
    status: 'live',
    reading: { cpuPercent: 0, ramPercent: 48, gpuPercent: null, sampledAtMs: 1_700_000_000_000, simulated: false },
  };
  // 0% displays normally; null in a live sample is "未知"
  assert.equal(monitor.getGaugeAriaLabel('CPU', 0, liveSample), 'CPU占用率 0%');
  assert.equal(monitor.getGaugeAriaLabel('GPU', null, liveSample), 'GPU占用率 未知');
  assert.equal(monitor.getGaugeLabelText('CPU', 0, liveSample), 'CPU');
  assert.equal(monitor.getGaugeLabelText('GPU', null, liveSample), 'GPU · 未知');

  // No sample (loading / initial timeout / initial error / initial paused / all-missing invalid) -> "暂无样本", distinct from "未知" and "数据已过期"
  const noSampleLoading = { status: 'loading', reading: null };
  assert.match(monitor.getGaugeAriaLabel('CPU', null, noSampleLoading), /暂无样本/);
  assert.doesNotMatch(monitor.getGaugeAriaLabel('CPU', null, noSampleLoading), /数据已过期/);
  assert.equal(monitor.getGaugeLabelText('CPU', null, noSampleLoading), 'CPU · 暂无样本');

  const noSampleTimeout = { status: 'stale', reading: null };
  assert.match(monitor.getGaugeAriaLabel('CPU', null, noSampleTimeout), /暂无样本/);
  assert.match(monitor.getGaugeAriaLabel('CPU', null, noSampleTimeout), /读取超时/);
  assert.match(monitor.getUtilizationStatusText(noSampleTimeout), /暂无样本/);

  const noSampleInvalid = {
    status: 'stale',
    reading: { cpuPercent: null, ramPercent: null, gpuPercent: null, sampledAtMs: 0, simulated: false },
  };
  assert.match(monitor.getGaugeAriaLabel('CPU', null, noSampleInvalid), /暂无样本/);
  assert.doesNotMatch(monitor.getUtilizationStatusText(noSampleInvalid), /^数据已过期$/);

  // Real stale / error (disconnected) / paused WITH a prior sample MUST include expired status in SVG aria-label
  for (const status of ['stale', 'error', 'paused']) {
    const state = { status, reading: liveSample.reading };
    const cpuAria = monitor.getGaugeAriaLabel('CPU', 0, state);
    const gpuAria = monitor.getGaugeAriaLabel('GPU', null, state);
    assert.match(cpuAria, /0%/, `${status} must still display real 0%`);
    assert.match(cpuAria, /已过期/, `${status} SVG aria-label must announce expired state`);
    assert.match(gpuAria, /未知/, `${status} with prior sample must keep null metric as 未知`);
    assert.match(gpuAria, /已过期/, `${status} SVG aria-label for null metric must also announce expired state`);
  }
});

test('P2-5: SystemUtilizationGauges.tsx wires status-aware ARIA and status helpers to SVG rings', () => {
  const src = readFileSync(GAUGE_TSX_PATH, 'utf8');
  assert.match(src, /getGaugeAriaLabel\(/, 'Ring SVG must use getGaugeAriaLabel so stale/error/paused states reach aria-label');
  assert.match(src, /getGaugeLabelText\(/, 'Ring label must use getGaugeLabelText to distinguish no-sample vs unknown');
  assert.match(src, /getUtilizationStatusText\(/, 'Status banner must use getUtilizationStatusText');
});
