import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const tsxSource = readFileSync(
  new URL('../src/components/LiveStreamersBar.tsx', import.meta.url),
  'utf8',
);

function loadTwitchHelpers({
  fetchImpl,
  nowImpl,
}: {
  fetchImpl: typeof fetch;
  nowImpl: () => number;
}) {
  // Extract the pure Twitch caching/cooldown/check block from LiveStreamersBar.tsx
  const blockMatch = tsxSource.match(
    /type Status = keyof typeof labels;[\s\S]*?(?=export function useTwitchLiveStatus)/,
  );
  assert.ok(blockMatch, 'Could not locate Twitch helper block in LiveStreamersBar.tsx');

  // Remove StackedAvatar JSX component (not needed for headless polling logic tests)
  const withoutJsx = blockMatch[0].replace(
    /function StackedAvatar\([\s\S]*?^\}\n/m,
    '',
  );

  const labelsLine = tsxSource.match(/^const labels = .*$/m)?.[0] ?? '';
  const js = stripTypeScriptTypes(labelsLine + '\n' + withoutJsx).replace(/^export /gm, '');

  const fakeWindow = {
    setTimeout,
    clearTimeout,
  };
  const fakeDate = {
    now: nowImpl,
  };

  const factory = new Function(
    'window',
    'fetch',
    'Date',
    js +
      '\nreturn { checkTwitch, resetTwitchCacheForTest, getTwitchCacheForInit: typeof getFreshTwitchCache === "function" ? getFreshTwitchCache : null, getTwitchCooldownUntil: typeof getTwitchCooldownUntil === "function" ? getTwitchCooldownUntil : null, TWITCH_CACHE_TTL_MS };',
  );
  return factory(fakeWindow, fetchImpl, fakeDate) as {
    checkTwitch: (login: string, controller: AbortController) => Promise<{ status: string; detail?: string }>;
    resetTwitchCacheForTest: () => void;
    getTwitchCacheForInit: (() => unknown) | null;
    getTwitchCooldownUntil: (() => number) | null;
    TWITCH_CACHE_TTL_MS: number;
  };
}

test('non-uptime 200 OK text (rate limit / error banner / static text) must NOT be marked live', async () => {
  const suspiciousBodies = [
    'Rate limit exceeded',
    'Too many requests',
    'Service temporarily unavailable',
    'Channel suspended',
    '<!doctype html><html>503</html>',
    'Static known channel bio',
  ];

  for (const body of suspiciousBodies) {
    const mod = loadTwitchHelpers({
      nowImpl: () => 1_000_000,
      fetchImpl: (async () =>
        new Response(body, { status: 200, headers: { 'content-type': 'text/plain' } })) as typeof fetch,
    });
    const res = await mod.checkTwitch('imperialhal__', new AbortController());
    assert.equal(
      res.status,
      'unknown',
      `body ${JSON.stringify(body)} must classify as unknown, got ${JSON.stringify(res)}`,
    );
  }
});

test('valid Twitch uptime string classifies as live, offline classifies as offline', async () => {
  const modLive = loadTwitchHelpers({
    nowImpl: () => 1_000_000,
    fetchImpl: (async () =>
      new Response('2 hours, 14 minutes, 5 seconds', { status: 200 })) as typeof fetch,
  });
  const live = await modLive.checkTwitch('imperialhal__', new AbortController());
  assert.deepEqual(live, { status: 'live', detail: '2 hours, 14 minutes, 5 seconds' });

  const modOffline = loadTwitchHelpers({
    nowImpl: () => 1_000_000,
    fetchImpl: (async () =>
      new Response('imperialhal__ is offline', { status: 200 })) as typeof fetch,
  });
  const offline = await modOffline.checkTwitch('imperialhal__', new AbortController());
  assert.deepEqual(offline, { status: 'offline' });
});

test('HTTP 429 with Retry-After enforces cooldown and blocks early retry before expiry', async () => {
  let now = 1_000_000;
  let fetchCalls = 0;
  const mod = loadTwitchHelpers({
    nowImpl: () => now,
    fetchImpl: (async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': '60' },
        });
      }
      return new Response('1 hour, 5 minutes', { status: 200 });
    }) as typeof fetch,
  });

  // First call hits 429 Retry-After: 60
  const r1 = await mod.checkTwitch('imperialhal__', new AbortController());
  assert.equal(r1.status, 'unknown');
  assert.equal(fetchCalls, 1);

  // 30s later (before 60s cooldown expires): MUST NOT call fetch
  now += 30_000;
  const r2 = await mod.checkTwitch('iitztimmy', new AbortController());
  assert.equal(r2.status, 'unknown');
  assert.equal(fetchCalls, 1, 'must not retry before Retry-After cooldown elapses');

  // 61s after initial 429: cooldown expired, fetch is allowed again
  now += 31_000;
  const r3 = await mod.checkTwitch('iitztimmy', new AbortController());
  assert.equal(r3.status, 'live');
  assert.equal(fetchCalls, 2);
});

test('expired twitchCache must not be used to initialize live state on remount/throttle', () => {
  // Verify LiveStreamersBar.tsx guards initial state with TTL check instead of raw twitchCache?.data
  assert.doesNotMatch(
    tsxSource,
    /useState<Record<string,\s*TwitchInfo>>\(\(\)\s*=>\s*twitchCache\?\.data\s*\?\?\s*\{\}\)/,
    'useState must not blindly hydrate expired twitchCache.data without checking TWITCH_CACHE_TTL_MS',
  );
});
