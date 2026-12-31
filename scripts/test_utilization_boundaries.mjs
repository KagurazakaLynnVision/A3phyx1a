import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePercent,
  startUtilizationMonitor,
  POLL_MS,
  STALE_MS,
} from '../src/lib/utilizationMonitor.ts';

const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

const makeReading = (extra = {}) => ({
  cpuPercent: 25,
  ramPercent: 48.2,
  gpuPercent: 50,
  sampledAtMs: Date.now(),
  simulated: false,
  ...extra,
});

function createHarness(t, read, throttled = false) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 });
  let listener;
  const env = { throttled, states: [], calls: 0, unsubscribed: false };
  env.stop = startUtilizationMonitor({
    read: () => {
      env.calls += 1;
      return read(env.calls);
    },
    isThrottled: () => env.throttled,
    subscribe: (cb) => {
      listener = cb;
      return () => {
        env.unsubscribed = true;
      };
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

test('B1: first unsampled state stays null (never pretends 0), then distinguishes primed real 0 from null', async (t) => {
  const env = createHarness(t, async (n) => {
    if (n === 1) {
      // Simulates Rust first collect_system_utilization(): cpu_primed=false -> null, gpu unavailable -> null
      return makeReading({ cpuPercent: null, ramPercent: 48.2, gpuPercent: null });
    }
    // Second sample: CPU primed and truly idle (0%), GPU still unavailable (null)
    return makeReading({ cpuPercent: 0, ramPercent: 48.5, gpuPercent: null });
  });

  // Before first response arrives
  assert.deepEqual(env.states[0], { status: 'loading', reading: null });

  // After first sample resolves
  await env.tick(0);
  assert.equal(env.last().status, 'live');
  assert.equal(env.last().reading.cpuPercent, null, 'Unprimed CPU must stay null, never 0');
  assert.equal(env.last().reading.ramPercent, 48.2);
  assert.equal(env.last().reading.gpuPercent, null, 'Unavailable GPU must stay null, never 0');

  // After second sample resolves
  await env.tick(POLL_MS);
  assert.equal(env.last().status, 'live');
  assert.equal(Object.is(env.last().reading.cpuPercent, 0), true, 'Real idle 0% must stay 0');
  assert.equal(env.last().reading.gpuPercent, null);
});

test('B2: GPU switching lifecycle (active dGPU -> unavailable/detached -> idle 0% new GPU -> active new GPU) never pretends 0 or sticks old value', async (t) => {
  const sequence = [
    { gpuPercent: 72.5 }, // dGPU active
    { gpuPercent: null }, // GPU switched / eGPU detached / probe returns None
    { gpuPercent: 0 },    // New GPU idle at real 0%
    { gpuPercent: 34.8 }, // New GPU under load
  ];
  const env = createHarness(t, async (n) => makeReading(sequence[n - 1] ?? sequence.at(-1)));

  await env.tick(0);
  assert.equal(env.last().reading.gpuPercent, 72.5);

  await env.tick(POLL_MS);
  assert.equal(env.last().status, 'live');
  assert.equal(env.last().reading.gpuPercent, null, 'Switched/detached GPU must become null, not 0 or stale 72.5');

  await env.tick(POLL_MS);
  assert.equal(Object.is(env.last().reading.gpuPercent, 0), true);

  await env.tick(POLL_MS);
  assert.equal(env.last().reading.gpuPercent, 34.8);
});

test('B3: multi-GPU fixture transitions (mixed valid+N/A -> all N/A -> all idle 0%) never fabricate 0', async (t) => {
  const sequence = [
    { cpuPercent: 18, ramPercent: 52, gpuPercent: 74 },   // e.g. GPU0=[N/A], GPU1=74 -> 74
    { cpuPercent: 19, ramPercent: 52, gpuPercent: null }, // e.g. GPU0=[N/A], GPU1=[Not Supported] -> null
    { cpuPercent: 20, ramPercent: 52, gpuPercent: 0 },    // e.g. GPU0=0, GPU1=0 -> 0
  ];
  const env = createHarness(t, async (n) => makeReading(sequence[n - 1] ?? sequence.at(-1)));

  await env.tick(0);
  assert.equal(env.last().reading.gpuPercent, 74);

  await env.tick(POLL_MS);
  assert.equal(env.last().reading.gpuPercent, null);

  await env.tick(POLL_MS);
  assert.equal(Object.is(env.last().reading.gpuPercent, 0), true);
});

test('B4: abnormal metric values normalize to null (never 0) and -0 normalizes to +0', () => {
  assert.equal(Object.is(normalizePercent(-0), 0), true, '-0 must normalize to +0');
  assert.equal(Object.is(normalizePercent(0), 0), true);
  assert.equal(normalizePercent(100), 100);
  for (const bad of [
    null,
    undefined,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    -0.01,
    -1,
    100.01,
    101,
    '0',
    '50',
    {},
    [],
    false,
    true,
  ]) {
    assert.equal(normalizePercent(bad), null, `Abnormal value ${String(bad)} must normalize to null`);
  }
});

test('B5: invalid, zero, NaN, Infinity, or far-future sampledAtMs must be flagged stale (never live) without turning null into 0', async (t) => {
  const badTimestamps = [
    () => Date.now() - STALE_MS - 1,      // expired past
    () => Date.now() + STALE_MS + 1000,   // corrupted far-future timestamp
    () => Number.POSITIVE_INFINITY,       // Infinity
    () => Number.NaN,                     // NaN
    () => 0,                              // Rust current_unix_ms() error fallback 0
    () => -100,                           // negative timestamp
    () => undefined,                      // missing timestamp
  ];
  const env = createHarness(t, async (n) => {
    const tsFn = badTimestamps[n - 1];
    return {
      cpuPercent: null,
      ramPercent: Number.NaN,
      gpuPercent: -5,
      sampledAtMs: tsFn(),
      simulated: false,
    };
  });

  for (let i = 0; i < badTimestamps.length; i++) {
    await env.tick(i === 0 ? 0 : POLL_MS);
    assert.equal(env.last().status, 'stale', `Bad timestamp case #${i + 1} must be flagged stale`);
    assert.equal(env.last().reading.cpuPercent, null);
    assert.equal(env.last().reading.ramPercent, null);
    assert.equal(env.last().reading.gpuPercent, null);
  }
});

test('B6: first-sample error keeps reading=null (never pretends 0) and recovers cleanly', async (t) => {
  const env = createHarness(t, async (n) => {
    if (n === 1) throw new Error('ipc failed');
    return makeReading({ cpuPercent: null, ramPercent: 60, gpuPercent: 0 });
  });

  await env.tick(0);
  assert.equal(env.last().status, 'error');
  assert.equal(env.last().reading, null, 'Initial error must keep reading null, never fabricate 0');

  await env.tick(POLL_MS);
  assert.equal(env.last().status, 'live');
  assert.equal(env.last().reading.cpuPercent, null);
  assert.equal(env.last().reading.ramPercent, 60);
  assert.equal(Object.is(env.last().reading.gpuPercent, 0), true);
});

test('B7: pause -> resume while a previous sample is still hung re-arms watchdog to flag stale (never stuck in loading) and drops late answer', async (t) => {
  const resolvers = [];
  const env = createHarness(t, () => new Promise((r) => resolvers.push(r)));

  // Initial request hangs
  await env.tick(1000);
  assert.equal(env.calls, 1);
  assert.equal(env.last().status, 'loading');

  // Pause and resume while request #1 is STILL pending
  env.throttle(true);
  assert.equal(env.last().status, 'paused');
  env.throttle(false);
  assert.equal(env.last().status, 'loading');
  assert.equal(env.calls, 1, 'Must not overlap while request #1 is still in flight');

  // Advance STALE_MS while request #1 is still hung: watchdog MUST fire stale!
  await env.tick(STALE_MS);
  assert.equal(env.last().status, 'stale', 'Watchdog must re-arm after pause/resume while busy');

  // Request #1 finally resolves late: must be dropped and trigger fresh request #2
  resolvers[0](makeReading({ gpuPercent: 11 }));
  await env.tick(0);
  assert.equal(env.last().reading, null, 'Stale pre-pause answer must be dropped');
  assert.equal(env.calls, 2);

  // Request #2 resolves promptly: live with fresh value
  resolvers[1](makeReading({ gpuPercent: 44 }));
  await env.tick(0);
  assert.equal(env.last().status, 'live');
  assert.equal(env.last().reading.gpuPercent, 44);
});
