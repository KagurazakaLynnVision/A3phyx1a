import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import {
  VK_AUTO_ACCELERATION_CAPABILITY,
  canConfirmAcceleration,
  canLaunchDirectly,
  createApexLauncher,
  isVkAutoAccelerationEnabled,
} from '../src/lib/apexLauncher.ts';

function fixture(overrides = {}, prepareMs, confirmationMs, capability = VK_AUTO_ACCELERATION_CAPABILITY) {
  const phases = [];
  const calls = [];
  const results = { options: 'options', cancel: 'cancelled', prepare: 'manual', ...overrides };
  const launcher = createApexLauncher(phase => phases.push(phase), (action, id) => {
    calls.push([action, id]);
    const response = results[action] ?? 'sent';
    return typeof response === 'function' ? response(id) : Promise.resolve(response);
  }, prepareMs, confirmationMs, capability);
  return { launcher, phases, calls, actions: () => calls.map(([action]) => action) };
}

test('overdue sending IPC (WebView timer stall) fails closed to uncertain and cancels lease', async () => {
  const originalNow = performance.now;
  let clock = 10_000;
  performance.now = () => clock;
  try {
    for (const choice of ['confirmed', 'direct']) {
      const deferred = Promise.withResolvers();
      const { launcher, phases, calls, actions } = fixture({
        prepare: 'manual',
        [choice]: () => deferred.promise,
      });
      launcher.open();
      await flush();
      assert.equal(phases.at(-1), 'manual');

      launcher.launch(choice);
      assert.equal(phases.at(-1), 'sending');

      // Advance monotonic clock past the 9_000ms sending limit before resolving
      // (simulates WebView timer throttling where the IPC promise settles before setTimeout fires).
      clock += 9_500;
      deferred.resolve('sent');
      await flush();

      // Must fail closed to 'uncertain', cancel the active lease, and block further launches.
      assert.equal(phases.at(-1), 'uncertain');
      assert.deepEqual(actions(), ['prepare', choice, 'cancel']);
      assert.equal(calls[0][1], calls[1][1]);
      assert.equal(calls[1][1], calls[2][1]);
      launcher.launch('confirmed');
      launcher.launch('direct');
      assert.deepEqual(actions(), ['prepare', choice, 'cancel']);
    }
  } finally {
    performance.now = originalNow;
  }
});

test('overdue options IPC fails closed to expired (not uncertain) and cancels lease', async () => {
  const originalNow = performance.now;
  let clock = 20_000;
  performance.now = () => clock;
  try {
    const deferred = Promise.withResolvers();
    const { launcher, phases, calls, actions } = fixture({
      options: () => deferred.promise,
    });
    launcher.open(true);
    assert.equal(phases.at(-1), 'reserving');

    clock += 9_500;
    deferred.resolve('options');
    await flush();

    assert.equal(phases.at(-1), 'expired');
    assert.deepEqual(actions(), ['options', 'cancel']);
    assert.equal(calls[0][1], calls[1][1]);
    launcher.launch('direct');
    assert.deepEqual(actions(), ['options', 'cancel']);
  } finally {
    performance.now = originalNow;
  }
});

test('synchronous throw in call() cancels lease and maps pre-send to failed and sending to uncertain', async () => {
  for (const action of ['prepare', 'options', 'confirmed', 'direct']) {
    const { launcher, phases, actions } = fixture({
      prepare: 'manual',
      options: 'options',
      [action]: () => { throw new Error('sync IPC bridge failure'); },
    });
    const useOptions = action === 'options' || action === 'direct';
    launcher.open(useOptions);
    await flush();
    if (action === 'confirmed' || action === 'direct') {
      launcher.launch(action);
      await flush();
    }
    launcher.launch('confirmed');
    launcher.launch('direct');
    assert.deepEqual(actions().slice(-2), [action, 'cancel']);
    assert.equal(
      phases.at(-1),
      action === 'prepare' || action === 'options' ? 'failed' : 'uncertain',
    );
  }
});

test('synchronous close() inside update() callback aborts before native call() is invoked', async () => {
  const calls = [];
  const phases = [];
  let launcher;
  launcher = createApexLauncher(
    phase => {
      phases.push(phase);
      // Simulate gameRunning flipping true synchronously during preparing/sending transition.
      if (phase === 'preparing' || phase === 'sending') {
        launcher.close();
      }
    },
    (action, id) => {
      calls.push([action, id]);
      return Promise.resolve('manual');
    },
  );

  launcher.open();
  await flush();
  // cancel is sent to invalidate the generated ID, but 'prepare' itself must never be invoked.
  assert.deepEqual(calls.map(([a]) => a), ['cancel']);
  assert.deepEqual(phases, ['preparing', 'idle']);
});

test('closing from idle or terminal phases emits zero spurious cancel IPCs and blocks non-idle re-open', async () => {
  const terminalResults = ['unsupported', 'running', 'busy', 'recent', 'expired', 'uncertain', 'failed'];

  // Closing from idle emits no IPC.
  {
    const { launcher, phases, actions } = fixture();
    launcher.close();
    assert.deepEqual(actions(), []);
    assert.deepEqual(phases, ['idle']);
  }

  for (const result of terminalResults) {
    const { launcher, phases, actions } = fixture({ prepare: result });
    launcher.open();
    await flush();
    assert.equal(phases.at(-1), result);

    // Non-idle open() and preview() must be ignored until closed.
    launcher.open();
    launcher.open(true);
    launcher.preview();
    launcher.launch('confirmed');
    launcher.launch('direct');
    assert.deepEqual(actions(), ['prepare']);
    assert.equal(phases.at(-1), result);

    // Closing a terminal phase must not send a spurious cancel IPC.
    launcher.close();
    await flush();
    assert.deepEqual(actions(), ['prepare']);
    assert.equal(phases.at(-1), 'idle');
  }

  // Closing after terminal 'sent' also emits no spurious cancel IPC.
  {
    const { launcher, phases, actions } = fixture({ prepare: 'manual', confirmed: 'sent' });
    launcher.open();
    await flush();
    launcher.launch('confirmed');
    await flush();
    assert.equal(phases.at(-1), 'sent');
    launcher.open();
    launcher.launch('confirmed');
    launcher.launch('direct');
    launcher.close();
    await flush();
    assert.deepEqual(actions(), ['prepare', 'confirmed']);
    assert.equal(phases.at(-1), 'idle');
  }
});

test('Level A capability descriptor is deeply frozen against runtime mutation', () => {
  assert.equal(Object.isFrozen(VK_AUTO_ACCELERATION_CAPABILITY), true);
  assert.equal(Object.isFrozen(VK_AUTO_ACCELERATION_CAPABILITY.blockers), true);
  assert.throws(() => {
    // @ts-expect-error runtime immutability check
    VK_AUTO_ACCELERATION_CAPABILITY.enabled = true;
  }, TypeError);
  assert.throws(() => {
    // @ts-expect-error runtime immutability check
    VK_AUTO_ACCELERATION_CAPABILITY.blockers.push('extra');
  }, TypeError);
  assert.equal(isVkAutoAccelerationEnabled(), false);
});

test('UI contract: disabled gray state, duplicate-click/repeat guards, and complete phase gating', () => {
  const tsx = readFileSync(new URL('../src/components/ApexLauncher.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/components/ApexLauncher.css', import.meta.url), 'utf8');

  // Disabled / gray state when gameRunning is true.
  assert.match(tsx, /if \(gameRunning \|\| phase !== 'idle'\) return;/);
  assert.match(tsx, /if \(gameRunning\) launcher\.close\(\);/);
  assert.match(tsx, /aria-disabled=\{gameRunning\}/);
  assert.match(tsx, /\{!gameRunning && \(\s*<button[^>]*className="apex-launcher-steam"/);
  assert.match(css, /\.apex-launcher-start\[aria-disabled="true"\]\s*\{[^}]*cursor:\s*not-allowed/);

  // Duplicate-click & key-repeat capture protection on both launcher container and modal dialog.
  assert.match(tsx, /function preventDoubleClick\(event: MouseEvent\)\s*\{\s*if \(event\.detail > 1\) event\.stopPropagation\(\);/);
  assert.match(tsx, /function preventRepeat\(event: KeyboardEvent\)\s*\{\s*if \(event\.repeat && \(event\.key === 'Enter' \|\| event\.key === ' '\)\) event\.preventDefault\(\);/);
  const doubleClickHandlers = tsx.match(/onClickCapture=\{preventDoubleClick\}/g) ?? [];
  const repeatHandlers = tsx.match(/onKeyDownCapture=\{preventRepeat\}/g) ?? [];
  assert.equal(doubleClickHandlers.length, 2);
  assert.equal(repeatHandlers.length, 2);

  // Every non-idle phase has copy and strict confirmable/direct gating.
  const allNonIdlePhases = [
    'preparing', 'reserving', 'sending', 'options', 'manual', 'timeout', 'vkRecent',
    'expired', 'missing', 'unsupported', 'running', 'busy', 'recent', 'sent', 'uncertain', 'failed',
  ];
  for (const p of allNonIdlePhases) {
    assert.match(tsx, new RegExp(`\\b${p}:\\s*\\[`));
    const expectedConfirm = ['manual', 'timeout', 'vkRecent'].includes(p);
    const expectedDirect = expectedConfirm || ['options', 'missing'].includes(p);
    assert.equal(canConfirmAcceleration(p), expectedConfirm, `canConfirmAcceleration(${p})`);
    assert.equal(canLaunchDirectly(p), expectedDirect, `canLaunchDirectly(${p})`);
  }
});

test('Rust & PS1 fail-closed boundaries: ID validation, reparse-point check, and Level A execute guard', () => {
  const rs = readFileSync(new URL('../src-tauri/src/apex_launcher.rs', import.meta.url), 'utf8');
  const ps1 = readFileSync(new URL('../src-tauri/src/apex_launcher.ps1', import.meta.url), 'utf8');

  // Request ID bounds validation on Windows command entrypoint.
  assert.match(rs, /if id\.is_empty\(\) \|\| id\.len\(\) > 64 \{\s*return "failed";\s*\}/);
  // Defense-in-depth Level A guard inside execute() and handoff() even if script_for were bypassed.
  assert.match(rs, /if action == Action::Automatic && !CURRENT_VK_AUTO_POLICY\.is_auto_enabled\(\)/);
  assert.match(rs, /if prepare \{\s*if !CURRENT_VK_AUTO_POLICY\.is_auto_enabled\(\) \{\s*return;\s*\}/);
  // ReparsePoint (symlink/junction) guard on directory, Launch.exe, and VeryKuai.exe in PS1.
  assert.match(ps1, /\[IO\.FileAttributes\]::ReparsePoint/);
  assert.match(ps1, /!\(Test-Entry \$launch\) -or !\(Test-Entry \$vk\) -or[\s\S]*GetAttributes\(\$dir\)\s*-band\s*\[IO\.FileAttributes\]::ReparsePoint/);
});
