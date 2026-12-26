import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInstallerCandidates, canAutoInstall, isDirectInstallerUrl } from '../src/lib/appUpdate.ts';
import { DEFAULT_GITHUB_REPO } from '../src/config/endpoints.ts';

const path = '/releases/download/v1.2.3/app.exe';
const worker = 'https://proxy.example';
const source = 'https://github.com/' + DEFAULT_GITHUB_REPO + path;
const info = { sourceUrl: worker + '/latest.json', sha256: 'A0'.repeat(32), downloadUrl: source };

test('auto install requires an HTTPS source, a full digest and an installer pathname', () => {
  assert.equal(canAutoInstall(info), true);
  for (const sha256 of [undefined, '', '0'.repeat(63), 'z'.repeat(64)]) {
    assert.equal(canAutoInstall({ ...info, sha256 }), false);
  }
  assert.equal(canAutoInstall({ ...info, sourceUrl: 'http://example.org/latest.json' }), false);
  assert.equal(isDirectInstallerUrl('https://abc.example/download?file=app.exe'), false);
  assert.equal(isDirectInstallerUrl('https://abc.example/APP.MSI?x=1#frag'), true);
  assert.equal(canAutoInstall({ ...info, downloadUrl: '', fallbackUrls: [source] }), true);
});

test('Worker and GitHub fall back to each other without proxying other repositories', () => {
  const mirror = 'https://other.example/app.exe';
  const expected = { primary: worker + path, fallbacks: [source, mirror] };
  assert.deepEqual(buildInstallerCandidates(source, worker + '/', [source, mirror, mirror, 'http://x/a.exe']), expected);
  assert.deepEqual(buildInstallerCandidates(worker + path, worker, [mirror]), expected);
  const signed = source + '?private=token';
  assert.deepEqual(buildInstallerCandidates(signed, worker), { primary: worker + path, fallbacks: [signed] });
  const custom = 'https://github.com/different/repo' + path;
  assert.deepEqual(buildInstallerCandidates(custom, worker), { primary: custom, fallbacks: [] });
});
