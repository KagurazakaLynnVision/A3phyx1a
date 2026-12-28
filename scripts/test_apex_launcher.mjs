import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { canConfirmAcceleration, canLaunchDirectly, createApexLauncher } from '../src/lib/apexLauncher.ts';

function fixture(overrides = {}, prepareMs, confirmationMs) {
  const phases = [];
  const calls = [];
  const results = { options: 'options', cancel: 'cancelled', prepare: 'connected', ...overrides };
  const launcher = createApexLauncher(phase => phases.push(phase), (action, id) => {
    calls.push([action, id]);
    const response = results[action] ?? 'sent';
    return Promise.resolve(typeof response === 'function' ? response() : response);
  }, prepareMs, confirmationMs);
  return { launcher, phases, calls, actions: () => calls.map(([action]) => action) };
}

test('only a live positive preparation commits once with its original ID', async () => {
  const { launcher, phases, calls, actions } = fixture();
  launcher.open();
  launcher.open();
  launcher.launch('direct');
  await flush();
  launcher.close();
  assert.deepEqual(actions(), ['prepare', 'automatic']);
  assert.equal(calls[0][1], calls[1][1]);
  assert.deepEqual(phases, ['preparing', 'sending', 'sent', 'idle']);
});

test('layout cleanup invalidates even an already resolved connection before its microtask', async () => {
  const component = readFileSync(new URL('../src/components/ApexLauncher.tsx', import.meta.url), 'utf8');
  assert.match(component, /useLayoutEffect\(\(\) => \(\) => launcher\.close\(\)/);
  for (const cancel of [() => Promise.reject(), () => { throw Error('offline'); }, new Promise(() => {})]) {
    const { launcher, phases, actions } = fixture({ cancel });
    launcher.open();
    launcher.close();
    await flush();
    assert.deepEqual(actions(), ['prepare', 'cancel']);
    assert.deepEqual(phases, ['preparing', 'idle']);
  }
});

test('cancellation discards a late success even after reopening', async () => {
  const old = Promise.withResolvers();
  const next = Promise.withResolvers();
  const pending = [old, next];
  const { launcher, phases, calls, actions } = fixture({ prepare: () => pending.shift().promise });
  launcher.open();
  launcher.close();
  launcher.open();
  old.resolve('connected');
  await flush();
  assert.equal(phases.at(-1), 'preparing');
  next.resolve('manual');
  await flush();
  assert.equal(phases.at(-1), 'manual');
  launcher.close();
  assert.deepEqual(actions(), ['prepare', 'cancel', 'prepare', 'cancel']);
  assert.equal(calls[0][1], calls[1][1]);
  assert.notEqual(calls[0][1], calls[2][1]);
  assert.equal(calls[2][1], calls[3][1]);
});

test('IPC timeout cancels and invalidates the lease even if success arrives later', async () => {
  const late = Promise.withResolvers();
  const { launcher, phases, actions } = fixture({ prepare: late.promise }, 5);
  launcher.open();
  await new Promise(resolve => setTimeout(resolve, 15));
  late.resolve('connected');
  await flush();
  launcher.launch('confirmed');
  launcher.launch('direct');
  assert.equal(phases.at(-1), 'expired');
  assert.deepEqual(actions(), ['prepare', 'cancel']);
});

test('a changed card at final verification requires a new explicit decision on the same lease', async () => {
  const { launcher, phases, calls, actions } = fixture({ automatic: 'manual' });
  launcher.open();
  await flush();
  assert.deepEqual(actions(), ['prepare', 'automatic']);
  assert.equal(phases.at(-1), 'manual');
  launcher.launch('confirmed');
  launcher.launch('confirmed');
  await flush();
  assert.deepEqual(actions(), ['prepare', 'automatic', 'confirmed']);
  assert.equal(new Set(calls.map(([, id]) => id)).size, 1);
});

test('direct and manual choices require their own reservation, including options-only dialogs', async () => {
  for (const result of ['manual', 'timeout', 'missing', 'options']) {
    const { launcher, phases, calls, actions } = fixture({ prepare: result });
    const options = result === 'options';
    launcher.open(options);
    launcher.launch('direct');
    await flush();
    assert.equal(phases.at(-1), result);
    launcher.launch('confirmed');
    launcher.launch('direct');
    await flush();
    assert.deepEqual(actions(), [
      options ? 'options' : 'prepare',
      ['manual', 'timeout'].includes(result) ? 'confirmed' : 'direct',
    ]);
    assert.equal(calls[0][1], calls[1][1]);
  }
});

test('VK cooldown waits for one explicit choice on the original permit, unlike Steam cooldown', async () => {
  for (const choice of ['confirmed', 'direct']) {
    const send = Promise.withResolvers();
    const { launcher, phases, calls, actions } = fixture({ prepare: 'vkRecent', [choice]: send.promise });
    launcher.open();
    launcher.open(true);
    launcher.launch('direct');
    await flush();
    assert.deepEqual(phases, ['preparing', 'vkRecent']);
    assert.deepEqual(actions(), ['prepare']);
    assert.ok(canConfirmAcceleration(phases.at(-1)));
    assert.ok(canLaunchDirectly(phases.at(-1)));
    launcher.open();
    launcher.launch(choice);
    launcher.launch('confirmed');
    launcher.launch('direct');
    assert.equal(phases.at(-1), 'sending');
    send.resolve('sent');
    await flush();
    launcher.launch(choice);
    launcher.close();
    assert.deepEqual(actions(), ['prepare', choice]);
    assert.equal(calls[0][1], calls[1][1]);
    assert.deepEqual(phases, ['preparing', 'vkRecent', 'sending', 'sent', 'idle']);
  }
  assert.equal(canConfirmAcceleration('recent'), false);
  assert.equal(canLaunchDirectly('recent'), false);
});

test('only prepare can grant a manual permit via vkRecent', async () => {
  for (const action of ['options', 'automatic', 'confirmed', 'direct']) {
    const { launcher, phases, actions } = fixture({
      prepare: action === 'automatic' ? 'connected' : 'vkRecent',
      [action]: 'vkRecent',
    });
    launcher.open(action === 'options');
    await flush();
    if (action === 'confirmed' || action === 'direct') launcher.launch(action);
    await flush();
    launcher.launch('confirmed');
    launcher.launch('direct');
    assert.deepEqual(actions(), action === 'options' ? ['options', 'cancel'] : ['prepare', action, 'cancel']);
    assert.equal(phases.at(-1), 'failed');
  }
});

test('a reservation reply cannot report a Steam handoff', async () => {
  for (const action of ['prepare', 'options']) {
    const { launcher, phases, actions } = fixture({ [action]: 'sent' });
    launcher.open(action === 'options');
    await flush();
    assert.equal(phases.at(-1), 'failed');
    assert.deepEqual(actions(), [action, 'cancel']);
  }
});

test('closing vkRecent invalidates the permit even with broken cancel IPC and late replies', async () => {
  const late = Promise.withResolvers();
  const results = [late.promise, 'vkRecent', 'recent'];
  const { launcher, phases, actions, calls } = fixture({
    prepare: () => results.shift(), cancel: () => Promise.reject(Error('offline')),
  });
  launcher.open();
  launcher.close();
  launcher.open();
  await flush();
  assert.equal(phases.at(-1), 'vkRecent');
  launcher.close();
  launcher.launch('confirmed');
  launcher.open();
  await flush();
  late.resolve('vkRecent');
  await flush();
  launcher.launch('confirmed');
  launcher.launch('direct');
  assert.equal(phases.at(-1), 'recent');
  assert.deepEqual(actions(), ['prepare', 'cancel', 'prepare', 'cancel', 'prepare']);
  assert.equal(calls[0][1], calls[1][1]);
  assert.equal(calls[2][1], calls[3][1]);
  assert.equal(new Set(calls.map(([, id]) => id)).size, 3);
});

test('vkRecent expires even if an input event beats the overdue confirmation timer', async () => {
  for (const beforeTimer of [true, false]) {
    const { launcher, phases, calls, actions } = fixture({ prepare: 'vkRecent' }, undefined, 0);
    launcher.open();
    await Promise.resolve();
    assert.equal(phases.at(-1), 'vkRecent');
    if (!beforeTimer) {
      await new Promise(resolve => setTimeout(resolve, 10));
      assert.equal(phases.at(-1), 'expired');
    }
    launcher.launch('confirmed');
    launcher.launch('direct');
    assert.deepEqual(phases, ['preparing', 'vkRecent', 'expired']);
    assert.deepEqual(actions(), ['prepare', 'cancel']);
    assert.equal(calls[0][1], calls[1][1]);
  }
});

test('lost or late Steam replies after vkRecent never unlock another send', async () => {
  for (const choice of ['direct', 'confirmed']) {
    const late = Promise.withResolvers();
    const { launcher, phases, actions } = fixture({ prepare: 'vkRecent', [choice]: late.promise });
    launcher.open();
    await flush();
    launcher.launch(choice);
    if (choice === 'direct') {
      late.reject(Error('IPC lost'));
    } else {
      launcher.close();
      late.resolve('sent');
    }
    await flush();
    launcher.launch('confirmed');
    launcher.launch('direct');
    assert.equal(phases.at(-1), choice === 'direct' ? 'uncertain' : 'idle');
    assert.deepEqual(actions(), ['prepare', choice, 'cancel']);
  }
});

test('web preview has no reservation, confirmation, cancellation or native side effects', () => {
  const { launcher, phases, actions } = fixture();
  launcher.preview();
  launcher.preview();
  launcher.launch('confirmed');
  launcher.launch('direct');
  launcher.close();
  assert.deepEqual(phases, ['unsupported', 'idle']);
  assert.deepEqual(actions(), []);
});

test('confirmation expiry and closing during verification both cancel the active ID', async () => {
  const waiting = fixture({}, undefined, 5);
  waiting.launcher.open(true);
  await new Promise(resolve => setTimeout(resolve, 15));
  waiting.launcher.launch('direct');
  assert.equal(waiting.phases.at(-1), 'expired');
  assert.deepEqual(waiting.actions(), ['options', 'cancel']);
  const late = Promise.withResolvers();
  const { launcher, phases, calls, actions } = fixture({ automatic: late.promise });
  launcher.open();
  await flush();
  launcher.close();
  late.resolve('manual');
  await flush();
  launcher.launch('confirmed');
  assert.equal(phases.at(-1), 'idle');
  assert.deepEqual(actions(), ['prepare', 'automatic', 'cancel']);
  assert.equal(calls[0][1], calls[2][1]);
});

test('transport errors cancel the reservation and never retry or offer a second handoff', async () => {
  for (const action of ['prepare', 'options', 'automatic', 'direct', 'confirmed']) {
    const { launcher, phases, actions } = fixture({
      prepare: action === 'confirmed' ? 'manual' : 'connected',
      [action]: () => Promise.reject(Error('IPC lost')),
    });
    const options = action === 'options' || action === 'direct';
    launcher.open(options);
    await flush();
    if (action === 'confirmed' || action === 'direct') launcher.launch(action);
    await flush();
    launcher.launch('direct');
    assert.deepEqual(actions().slice(-2), [action, 'cancel']);
    assert.equal(phases.at(-1), ['prepare', 'options'].includes(action) ? 'failed' : 'uncertain');
  }
});

test('terminal native failures do not grant confirmation or direct launch', async () => {
  for (const result of ['running', 'unsupported', 'busy', 'recent', 'failed', 'expired']) {
    const { launcher, phases, actions } = fixture({ prepare: result });
    launcher.open();
    await flush();
    launcher.launch('confirmed');
    launcher.launch('direct');
    assert.deepEqual(actions(), ['prepare']);
    assert.equal(phases.at(-1), result);
  }
});

const source = name => readFileSync(new URL('../src-tauri/src/apex_launcher.' + name, import.meta.url), 'utf8');
const [common, verify, prepare] = source('ps1').split(/# (?:Verification|Preparation) only/);
const steam = source('rs').match(/const STEAM: &str = r#"([\s\S]*?)"#;/)[1];

test('automatic handoff checks the same unique accelerated card without VK startup or invocation', () => {
  const automatic = common + verify + steam;
  assert.match(common, /\$null -ne \$card -or/);
  assert.match(common, /Get-ElementId \$card/);
  assert.match(common, /停止加速/);
  assert.match(prepare, /Out\.WriteLine\(\$state\.Proof\)/);
  assert.match(verify, /Assert-Supported[\s\S]+\$env:APEX_VK_PROOF/);
  for (const sample of ['first', 'final']) {
    assert.ok(verify.includes('$' + sample + ' = Read-CurrentCard'));
    assert.ok(verify.includes('!$' + sample + '.Connected -or $' + sample + '.Proof -cne $expected'));
  }
  assert.doesNotMatch(automatic, /InvokePattern|\.Invoke\(|Start-Process -FilePath \$launch/);
  assert.doesNotMatch(common + prepare, /steam:\/\//i);
  assert.match(steam, /r5apex[\s\S]+r5apex_dx12[\s\S]+steam:\/\/rungameid\/1172470/);
});

test('a suspended helper checks its deadline before each external action', () => {
  assert.match(common, /function Assert-InTime[^}]+APEX_LAUNCH_UNTIL/);
  assert.match(prepare, /Assert-InTime\s+Start-Process -FilePath \$launch/);
  assert.match(prepare, /Assert-InTime\s+\$pattern\.Invoke\(\)/);
  assert.match(steam, /APEX_LAUNCH_UNTIL\) \{ exit 24 \}\s+Start-Process/);
});

test('Windows PowerShell 5.1 -Command fits the 32767 UTF-16 unit CreateProcessW limit', () => {
  // Allow the full system_dir buffer, quoted paths, CRLF checkouts and terminating NUL.
  const prefix = '"' + 'x'.repeat(260) + '\\WindowsPowerShell\\v1.0\\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "';
  for (const script of [common + prepare, common + verify + steam, steam]) {
    const command = prefix + script.replace(/\r?\n/g, '\r\n').replaceAll('"', '\\"') + '"\0';
    assert.ok(command.length <= 32_767, 'oversize PowerShell command: ' + command.length);
  }
});
