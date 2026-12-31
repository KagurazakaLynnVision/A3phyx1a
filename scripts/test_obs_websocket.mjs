import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { obsAuthentication, obsRequest, browserInput } from '../src/lib/obsWebSocket.ts';

test('obsRequest returns exact op6 shape', () => {
  const req = obsRequest('GetVersion', 'req-123');
  assert.deepStrictEqual(req, { op: 6, d: { requestType: 'GetVersion', requestId: 'req-123', requestData: {} } });
});
test('browserInput encodes Windows path with space as %20', () => {
  const res = browserInput('Scene1', 'Browser', 'C:/My Folder/index.html');
  assert.strictEqual(res.inputSettings.url, 'file:///C:/My%20Folder/index.html');
});
test('browserInput rejects https URL', () => {
  assert.throws(() => browserInput('S', 'I', 'https://example.com/index.html'), /请输入 OBS 所在电脑的本地 HTML 绝对路径/);
});
test('OBS v5 two-stage authentication matches independent SHA256/base64 reference', async () => {
  const password = 'FAKE_LOCAL_QA_PASSWORD';
  const salt = 'FAKE_SALT';
  const challenge = 'FAKE_CHALLENGE';
  const hash = value => createHash('sha256').update(value, 'utf8').digest('base64');
  assert.equal(await obsAuthentication(password, salt, challenge), hash(hash(password + salt) + challenge));
});
test('POSIX browser-source path and fragment character are percent encoded', () => {
  const r = browserInput('Scene1', 'Browser', '/tmp/mock #1.html');
  assert.equal(r.inputSettings.url, 'file:///tmp/mock%20%231.html');
});
