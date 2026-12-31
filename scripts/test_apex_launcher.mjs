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

// Synthetic Level-B capability fixture used ONLY to verify the two-phase
// automatic handoff state machine in isolated unit tests. Production always
// defaults to VK_AUTO_ACCELERATION_CAPABILITY (Level A, fail-closed).
const AUTHORIZED_TEST_CAPABILITY = Object.freeze({
  enabled: true,
  deliveryLevel: 'B',
  officialAuthorizationVerified: true,
  trustedPublisherVerified: true,
  windowsLiveVerified: true,
  blockers: Object.freeze([]),
});

function fixture(overrides = {}, prepareMs, confirmationMs, capability = AUTHORIZED_TEST_CAPABILITY) {
  const phases = [];
  const calls = [];
  const results = { options: 'options', cancel: 'cancelled', prepare: 'connected', ...overrides };
  const launcher = createApexLauncher(phase => phases.push(phase), (action, id) => {
    calls.push([action, id]);
    const response = results[action] ?? 'sent';
    return Promise.resolve(typeof response === 'function' ? response() : response);
  }, prepareMs, confirmationMs, capability);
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
  const { launcher, phases, actions } = fixture({}, undefined, undefined, VK_AUTO_ACCELERATION_CAPABILITY);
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

// --- Astra Work Order B: Level-A fail-closed, authorization, signature, Steam-only, multi-window & matrix tests ---

test('default capability is Level A fail-closed and blocks any automatic VK handoff', async () => {
  assert.equal(VK_AUTO_ACCELERATION_CAPABILITY.enabled, false);
  assert.equal(VK_AUTO_ACCELERATION_CAPABILITY.deliveryLevel, 'A');
  assert.equal(VK_AUTO_ACCELERATION_CAPABILITY.officialAuthorizationVerified, false);
  assert.equal(VK_AUTO_ACCELERATION_CAPABILITY.trustedPublisherVerified, false);
  assert.equal(VK_AUTO_ACCELERATION_CAPABILITY.windowsLiveVerified, false);
  assert.deepEqual(VK_AUTO_ACCELERATION_CAPABILITY.blockers, [
    'official_authorization_unverified',
    'trusted_publisher_unverified',
    'windows_live_verification_pending',
  ]);
  assert.equal(isVkAutoAccelerationEnabled(), false);

  // Any single missing gate must still fail closed.
  for (const partial of [
    { ...AUTHORIZED_TEST_CAPABILITY, enabled: false },
    { ...AUTHORIZED_TEST_CAPABILITY, deliveryLevel: 'A' },
    { ...AUTHORIZED_TEST_CAPABILITY, officialAuthorizationVerified: false },
    { ...AUTHORIZED_TEST_CAPABILITY, trustedPublisherVerified: false },
    { ...AUTHORIZED_TEST_CAPABILITY, windowsLiveVerified: false },
    { ...AUTHORIZED_TEST_CAPABILITY, blockers: ['trusted_publisher_unverified'] },
  ]) {
    assert.equal(isVkAutoAccelerationEnabled(partial), false);
  }

  // Even if an unexpected "connected" arrives under default Level A, TS fails
  // closed, cancels the lease, and never invokes "automatic".
  const { launcher, phases, actions } = fixture(
    { prepare: 'connected' },
    undefined,
    undefined,
    VK_AUTO_ACCELERATION_CAPABILITY,
  );
  launcher.open();
  await flush();
  launcher.launch('confirmed');
  launcher.launch('direct');
  assert.deepEqual(actions(), ['prepare', 'cancel']);
  assert.deepEqual(phases, ['preparing', 'failed']);
});

test('Level A manual confirmation and Steam-only paths remain fully usable with zero automatic VK actions', async () => {
  for (const choice of ['confirmed', 'direct']) {
    const { launcher, phases, calls, actions } = fixture(
      { prepare: 'manual' },
      undefined,
      undefined,
      VK_AUTO_ACCELERATION_CAPABILITY,
    );
    launcher.open();
    await flush();
    assert.equal(phases.at(-1), 'manual');
    assert.equal(canConfirmAcceleration('manual'), true);
    assert.equal(canLaunchDirectly('manual'), true);
    launcher.launch(choice);
    await flush();
    assert.deepEqual(actions(), ['prepare', choice]);
    assert.equal(calls[0][1], calls[1][1]);
    assert.deepEqual(phases, ['preparing', 'manual', 'sending', 'sent']);
  }

  // Steam-only route ("options" -> "direct") never calls "prepare" or "automatic".
  const steamOnly = fixture({}, undefined, undefined, VK_AUTO_ACCELERATION_CAPABILITY);
  steamOnly.launcher.open(true);
  await flush();
  assert.equal(steamOnly.phases.at(-1), 'options');
  assert.equal(canConfirmAcceleration('options'), false);
  assert.equal(canLaunchDirectly('options'), true);
  steamOnly.launcher.launch('confirmed');
  assert.deepEqual(steamOnly.actions(), ['options']);
  steamOnly.launcher.launch('direct');
  await flush();
  assert.deepEqual(steamOnly.actions(), ['options', 'direct']);
  assert.deepEqual(steamOnly.phases, ['reserving', 'options', 'sending', 'sent']);
});

test('untrusted or missing VK installation blocks confirmed acceleration and only permits Steam-only or cancel', async () => {
  const { launcher, phases, actions } = fixture(
    { prepare: 'missing' },
    undefined,
    undefined,
    VK_AUTO_ACCELERATION_CAPABILITY,
  );
  launcher.open();
  await flush();
  assert.equal(phases.at(-1), 'missing');
  assert.equal(canConfirmAcceleration('missing'), false);
  assert.equal(canLaunchDirectly('missing'), true);
  launcher.launch('confirmed');
  assert.deepEqual(actions(), ['prepare']);
  launcher.launch('direct');
  await flush();
  assert.deepEqual(actions(), ['prepare', 'direct']);
  assert.equal(phases.at(-1), 'sent');
});

test('cross-window simultaneous clicks allow at most one active reservation while the peer gets busy', async () => {
  let held = false;
  const gateCall = async (action, id) => {
    if (action === 'prepare' || action === 'options') {
      if (held) return 'busy';
      held = true;
      return action === 'options' ? 'options' : 'manual';
    }
    if (action === 'cancel') {
      held = false;
      return 'cancelled';
    }
    return 'sent';
  };
  const phasesA = [];
  const phasesB = [];
  const winA = createApexLauncher(p => phasesA.push(p), gateCall);
  const winB = createApexLauncher(p => phasesB.push(p), gateCall);
  winA.open();
  winB.open();
  await flush();
  assert.equal(phasesA.at(-1), 'manual');
  assert.equal(phasesB.at(-1), 'busy');
  winB.launch('confirmed');
  winB.launch('direct');
  assert.equal(phasesB.at(-1), 'busy');
  winA.close();
  await flush();
});

const source = name => readFileSync(new URL('../src-tauri/src/apex_launcher.' + name, import.meta.url), 'utf8');
const ps1 = source('ps1');
const rs = source('rs');
const [common, verify, prepare] = ps1.split(/# (?:Verification|Preparation) only/);
const steam = rs.match(/const STEAM: &str = r#"([\s\S]*?)"#;/)[1];
const gameCheck = rs.match(/const GAME_CHECK: &str = r#"([\s\S]*?)"#;/)[1];

test('Authenticode publisher signature and authorization checks run strictly before any VK execution', () => {
  assert.match(common, /function Test-TrustedSignature[\s\S]+Get-AuthenticodeSignature -LiteralPath \$path/);
  assert.match(common, /\$sig\.Status -ne 'Valid'/);
  assert.match(common, /\$sig\.SignerCertificate\.Subject/);
  assert.match(common, /\$sig\.SignerCertificate\.Thumbprint/);
  assert.match(common, /function Assert-TrustedVk[\s\S]+APEX_VK_AUTO_AUTHORIZED -cne '1'/);
  assert.match(common, /Test-TrustedSignature \$launch \$subjects \$thumbprints/);
  assert.match(common, /Test-TrustedSignature \$vk \$subjects \$thumbprints/);
  assert.match(common, /\$versions -notcontains \$ver/);

  // Must run Assert-TrustedVk BEFORE Start-Process in Preparation and BEFORE Read-CurrentCard in Verification.
  const prepAssert = prepare.indexOf('Assert-TrustedVk');
  const prepStart = prepare.indexOf('Start-Process -FilePath $launch');
  assert.ok(prepAssert !== -1 && prepStart !== -1 && prepAssert < prepStart);

  const verifyAssert = verify.indexOf('Assert-TrustedVk');
  const verifyRead = verify.indexOf('Read-CurrentCard');
  assert.ok(verifyAssert !== -1 && verifyRead !== -1 && verifyAssert < verifyRead);
});

test('Rust native policy fails closed by default, strips external VK env vars, and isolates Steam-only / Level-A paths', () => {
  assert.match(rs, /official_authorization_verified:\s*false/);
  assert.match(rs, /trusted_publisher_verified:\s*false/);
  assert.match(rs, /windows_live_verified:\s*false/);
  assert.match(rs, /trusted_publisher_subjects:\s*&\[\]/);
  assert.match(rs, /trusted_publisher_thumbprints:\s*&\[\]/);
  assert.match(rs, /supported_versions:\s*&\[\]/);
  assert.match(rs, /\.env_remove\("APEX_VK_AUTO_AUTHORIZED"\)/);
  assert.match(rs, /\.env_remove\("APEX_VK_TRUSTED_SUBJECTS"\)/);
  assert.match(rs, /\.env_remove\("APEX_VK_TRUSTED_THUMBPRINTS"\)/);
  assert.match(rs, /\.env_remove\("APEX_VK_SUPPORTED_VERSIONS"\)/);
  assert.match(rs, /\.env_remove\("APEX_VK_PROOF"\)/);

  // Level-A GAME_CHECK and Steam-only scripts must have zero VK references or actions.
  assert.doesNotMatch(gameCheck, /VeryKuai|Launch\.exe|InvokePattern|Start-Process|steam:\/\//i);
  assert.match(gameCheck, /r5apex[\s\S]+r5apex_dx12[\s\S]+exit 22/);
  assert.doesNotMatch(steam, /VeryKuai|Launch\.exe|InvokePattern/i);
});

test('automatic handoff checks the same unique accelerated card without VK startup or invocation', () => {
  const automatic = common + verify + steam;
  assert.match(common, /if \(\$null -ne \$visible\) \{ exit 22 \}/); // multi-window fail closed
  assert.match(common, /\[WindowVisualState\]::Minimized/); // minimized fail closed
  assert.match(common, /\$null -ne \$card -or/); // multi-card fail closed
  assert.match(common, /Get-ElementId \$card/);
  assert.match(common, /停止加速/);
  assert.match(prepare, /Out\.WriteLine\(\$state\.Proof\)/);
  assert.match(verify, /Assert-TrustedVk[\s\S]+\$env:APEX_VK_PROOF/);
  for (const sample of ['first', 'final']) {
    assert.ok(verify.includes('$' + sample + ' = Read-CurrentCard'));
    assert.ok(verify.includes('!$' + sample + '.Connected -or $' + sample + '.Proof -cne $expected'));
  }
  assert.doesNotMatch(automatic, /InvokePattern|\.Invoke\(|Start-Process -FilePath \$launch/);
  assert.doesNotMatch(common + prepare, /steam:\/\//i);
  assert.match(steam, /r5apex[\s\S]+r5apex_dx12[\s\S]+steam:\/\/rungameid\/1172470/);
});

test('a suspended helper checks its deadline before each external action and emits no raw sensitive logs', () => {
  assert.match(common, /function Assert-InTime[^}]+APEX_LAUNCH_UNTIL/);
  assert.match(prepare, /Assert-InTime\s+Start-Process -FilePath \$launch/);
  assert.match(prepare, /Assert-InTime\s+\$pattern\.Invoke\(\)/);
  assert.match(steam, /APEX_LAUNCH_UNTIL\) \{ exit 24 \}\s+Start-Process/);
  // Sanitized logging check: no raw debug prints leaking paths, proofs, credentials, or accounts.
  assert.doesNotMatch(rs, /\b(?:println!|eprintln!|dbg!)\s*\(/);
  assert.doesNotMatch(ps1, /\b(?:Write-Host|Write-Warning|Write-Verbose|Write-Debug)\b/i);
});

test('Windows PowerShell 5.1 -Command fits the 32767 UTF-16 unit CreateProcessW limit', () => {
  // Allow the full system_dir buffer, quoted paths, CRLF checkouts and terminating NUL.
  const prefix = '"' + 'x'.repeat(260) + '\\WindowsPowerShell\\v1.0\\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "';
  for (const script of [common + prepare, common + verify + steam, steam, gameCheck]) {
    const command = prefix + script.replace(/\r?\n/g, '\r\n').replaceAll('"', '\\"') + '"\0';
    assert.ok(command.length <= 32_767, 'oversize PowerShell command: ' + command.length);
  }
});
