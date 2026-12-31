import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import { createBackdropController } from '../src/lib/hostBackdrop.ts';


test('hanging enable IPC never blocks priority revoke and does not duplicate concurrent revokes', async () => {
  const hangingEnable = Promise.withResolvers<boolean>();
  const revokeReply = Promise.withResolvers<boolean>();
  const calls: Array<{ enable: boolean; compact: boolean }> = [];
  const reports: boolean[] = [];

  const send = createBackdropController(async (enable, compact) => {
    calls.push({ enable, compact });
    if (enable) return hangingEnable.promise;
    return revokeReply.promise;
  });

  const report = (ok: boolean) => reports.push(ok);
  const oldEnable = send(true, false, report);
  await tick();
  assert.equal(calls.length, 1);

  // Repeated revokes while enable is still hanging must send only ONE priority disable,
  // and the latest revoke request must still report false when it settles.
  const r1 = send(false, false, report);
  const r2 = send(false, false, report);
  await tick();
  assert.deepEqual(calls, [
    { enable: true, compact: false },
    { enable: false, compact: false },
  ]);

  // Once the priority revoke IPC returns, callers settle without waiting for the hanging enable.
  revokeReply.resolve(false);
  await Promise.all([r1, r2]);
  assert.deepEqual(reports, [false]);

  // A late enable success after revoke must never reopen the canvas.
  hangingEnable.resolve(true);
  await oldEnable;
  assert.deepEqual(reports, [false]);
});

test('new enable waits until both old enable and pending priority revoke finish', async () => {
  const firstEnable = Promise.withResolvers<boolean>();
  const revokeReply = Promise.withResolvers<boolean>();
  const calls: Array<{ enable: boolean; compact: boolean }> = [];
  const reports: boolean[] = [];

  const send = createBackdropController(async (enable, compact) => {
    calls.push({ enable, compact });
    if (calls.length === 1) return firstEnable.promise;
    if (calls.length === 2) return revokeReply.promise;
    return enable;
  });

  const p1 = send(true, false, v => reports.push(v));
  await tick();
  const r = send(false, false, v => reports.push(v));
  const p2 = send(true, true, v => reports.push(v));
  await tick();

  // First enable completes while priority revoke is STILL pending.
  firstEnable.resolve(true);
  await p1;
  await tick();
  // p2 must NOT start yet while revoke is still in flight.
  assert.deepEqual(calls, [
    { enable: true, compact: false },
    { enable: false, compact: false },
  ]);
  assert.deepEqual(reports, []);

  // Once revoke settles, p2 can finally run and become ready.
  revokeReply.resolve(false);
  await Promise.all([r, p2]);
  assert.deepEqual(calls, [
    { enable: true, compact: false },
    { enable: false, compact: false },
    { enable: true, compact: true },
  ]);
  assert.deepEqual(reports, [true]);
});

test('failed priority revoke keeps UI solid and does not fake native revocation', async () => {
  const hangingEnable = Promise.withResolvers<boolean>();
  const reports: boolean[] = [];
  const calls: boolean[] = [];

  const send = createBackdropController(async enable => {
    calls.push(enable);
    if (enable) return hangingEnable.promise;
    throw new Error('ERROR_BUSY');
  });

  const report = (ok: boolean) => reports.push(ok);
  const oldEnable = send(true, false, report);
  await tick();
  await send(false, false, report);
  assert.deepEqual(calls, [true, false]);
  assert.deepEqual(reports, [false]);

  // Hanging enable eventually resolves true: stale revision must be ignored.
  hangingEnable.resolve(true);
  await oldEnable;
  assert.deepEqual(reports, [false]);

  // A subsequent fresh intent still succeeds cleanly.
  await send(true, true, report);
  assert.deepEqual(calls, [true, false, true]);
  assert.deepEqual(reports, [false, true]);
});

test('synchronous throw from apply never wedges controller and keeps UI solid', async () => {
  const calls: boolean[] = [];
  const reports: boolean[] = [];
  const send = createBackdropController((enable => {
    calls.push(enable);
    if (calls.length === 1) throw new Error('sync enable throw');
    if (calls.length === 2) throw new Error('sync rollback throw');
    return Promise.resolve(enable);
  }) as (enable: boolean, compact: boolean) => Promise<boolean>);

  await send(true, false, v => reports.push(v));
  assert.deepEqual(calls, [true, false]);
  assert.deepEqual(reports, [false]);

  await send(true, true, v => reports.push(v));
  assert.deepEqual(calls, [true, false, true]);
  assert.deepEqual(reports, [false, true]);
});

test('bounded single-slot pending queue drops stale intermediate enable requests', async () => {
  const first = Promise.withResolvers<boolean>();
  const calls: Array<{ enable: boolean; compact: boolean }> = [];
  const reports: boolean[] = [];

  const send = createBackdropController(async (enable, compact) => {
    calls.push({ enable, compact });
    if (calls.length === 1) return first.promise;
    return enable;
  });

  const p1 = send(true, false, v => reports.push(v));
  const p2 = send(true, true, v => reports.push(v));
  const p3 = send(true, false, v => reports.push(v));
  await tick();
  assert.equal(calls.length, 1);

  first.resolve(true);
  await Promise.all([p1, p2, p3]);
  // Intermediate p2 (compact=true) must be coalesced away; only latest p3 runs.
  assert.deepEqual(calls, [
    { enable: true, compact: false },
    { enable: true, compact: false },
  ]);
  assert.deepEqual(reports, [true]);
});
