import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePercent, startUtilizationMonitor, POLL_MS, STALE_MS } from '../src/lib/utilizationMonitor.ts';

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const reading = (extra = {}) => ({
  cpuPercent: 0, ramPercent: null, gpuPercent: 50, sampledAtMs: Date.now(), simulated: false, ...extra,
});

function harness(t, read, throttled = false) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  let listener;
  const env = { throttled, states: [], calls: 0, unsubscribed: false };
  env.stop = startUtilizationMonitor({
    read: () => { env.calls++; return read(env.calls); },
    isThrottled: () => env.throttled,
    subscribe: cb => { listener = cb; return () => { env.unsubscribed = true; }; },
    onState: state => env.states.push(state),
  });
  env.throttle = value => { env.throttled = value; listener(value); };
  env.tick = async ms => { await flush(); mock.timers.tick(ms); await flush(); };
  env.last = () => env.states.at(-1);
  t.after(() => { env.stop(); mock.timers.reset(); });
  return env;
}

test('0 stays 0, null and invalid values are unknown', () => {
  assert.equal(normalizePercent(0), 0);
  assert.equal(normalizePercent(100), 100);
  for (const bad of [null, undefined, NaN, Infinity, -1, 101, '5']) assert.equal(normalizePercent(bad), null);
});

test('first wait, then real 0 and null are kept apart; polls every interval', async t => {
  const env = harness(t, async () => reading());
  assert.deepEqual(env.states[0], { status: 'loading', reading: null });
  await env.tick(0);
  assert.equal(env.last().status, 'live');
  assert.equal(env.last().reading.cpuPercent, 0);
  assert.equal(env.last().reading.ramPercent, null);
  await env.tick(POLL_MS - 1);
  assert.equal(env.calls, 1);
  await env.tick(1);
  assert.equal(env.calls, 2);
});

test('slow request never overlaps and is flagged stale', async t => {
  let resolve;
  const env = harness(t, () => new Promise(r => { resolve = r; }));
  await env.tick(STALE_MS);
  await env.tick(POLL_MS * 4);
  assert.equal(env.calls, 1);
  assert.equal(env.last().status, 'stale');
  resolve(reading());
  await env.tick(0);
  assert.equal(env.last().status, 'live');
});

test('failure keeps the old value marked, then recovers; old timestamps are stale', async t => {
  const env = harness(t, async n => {
    if (n === 2) throw new Error('boom');
    return reading(n === 4 ? { sampledAtMs: Date.now() - STALE_MS - 1 } : {});
  });
  await env.tick(0);
  await env.tick(POLL_MS);
  assert.equal(env.last().status, 'error');
  assert.equal(env.last().reading.gpuPercent, 50);
  await env.tick(POLL_MS);
  assert.equal(env.last().status, 'live');
  await env.tick(POLL_MS);
  assert.equal(env.last().status, 'stale');
});

test('paused at start: no sampling until resumed, then immediately', async t => {
  const env = harness(t, async () => reading(), true);
  await env.tick(POLL_MS * 5);
  assert.equal(env.calls, 0);
  assert.equal(env.last().status, 'paused');
  env.throttle(false);
  await env.tick(0);
  assert.equal(env.calls, 1);
  env.throttle(true);
  await env.tick(POLL_MS * 5);
  assert.equal(env.calls, 1);
  assert.equal(env.last().status, 'paused');
  env.throttle(false);
  await env.tick(0);
  assert.equal(env.calls, 2);
});

test('answer requested before a pause is dropped and re-sampled', async t => {
  const resolvers = [];
  const env = harness(t, () => new Promise(r => resolvers.push(r)));
  await env.tick(0);
  env.throttle(true);
  env.throttle(false);
  assert.equal(env.calls, 1);
  resolvers[0](reading({ gpuPercent: 11 }));
  await env.tick(0);
  assert.equal(env.last().reading, null);
  assert.equal(env.calls, 2);
  resolvers[1](reading({ gpuPercent: 22 }));
  await env.tick(0);
  assert.equal(env.last().reading.gpuPercent, 22);
});

test('cleanup stops timers, listeners and late updates', async t => {
  let resolve;
  const env = harness(t, () => new Promise(r => { resolve = r; }));
  await env.tick(0);
  const seen = env.states.length;
  env.stop();
  resolve(reading());
  await env.tick(STALE_MS * 3);
  assert.equal(env.states.length, seen);
  assert.equal(env.calls, 1);
  assert.ok(env.unsubscribed);
});
