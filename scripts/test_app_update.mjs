import assert from 'node:assert/strict';
import fs from 'node:fs';
import pathModule from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as appUpdate from '../src/lib/appUpdate.ts';
import * as endpoints from '../src/config/endpoints.ts';
const { DEFAULT_GITHUB_REPO, buildChannelEndpoints } = endpoints;

const {
  buildInstallerCandidates,
  canAutoInstall,
  isDirectInstallerUrl,
} = appUpdate;

const HTTPS = 'https' + '://';
const HTTP = 'http' + '://';
const relPath = '/releases/download/v1.2.3/app.exe';
const worker = HTTPS + 'proxy.example';
const source = HTTPS + 'github.com/' + DEFAULT_GITHUB_REPO + relPath;
const info = { sourceUrl: worker + '/latest.json', sha256: 'A0'.repeat(32), downloadUrl: source };

test('auto install fails closed without cryptographic signature verification (old HTTPS+SHA assertions updated)', () => {
  // Security update (B3): HTTPS + self-reported SHA-256 is NOT a cryptographic signature.
  // Previously these two assertions expected true; without real signature verification they MUST fail closed (false).
  assert.equal(canAutoInstall(info), false);
  for (const sha256 of [undefined, '', '0'.repeat(63), 'z'.repeat(64)]) {
    assert.equal(canAutoInstall({ ...info, sha256 }), false);
  }
  assert.equal(canAutoInstall({ ...info, sourceUrl: HTTP + 'example.org/latest.json' }), false);
  assert.equal(isDirectInstallerUrl(HTTPS + 'abc.example/download?file=app.exe'), false);
  assert.equal(isDirectInstallerUrl(HTTPS + 'abc.example/APP.MSI?x=1#frag'), true);
  assert.equal(canAutoInstall({ ...info, downloadUrl: '', fallbackUrls: [source] }), false);
});

test('Worker and GitHub fall back to each other only when worker channel is explicitly selected', () => {
  const mirror = HTTPS + 'other.example/app.exe';
  const expected = { primary: worker + relPath, fallbacks: [source, mirror] };
  assert.deepEqual(
    buildInstallerCandidates(source, worker + '/', [source, mirror, mirror, HTTP + 'x/a.exe'], 'worker'),
    expected,
  );
  assert.deepEqual(buildInstallerCandidates(worker + relPath, worker, [mirror], 'worker'), expected);
  const signed = source + '?private=token';
  assert.deepEqual(
    buildInstallerCandidates(signed, worker, [], 'worker'),
    { primary: worker + relPath, fallbacks: [signed] },
  );
  const custom = HTTPS + 'github.com/different/repo' + relPath;
  assert.deepEqual(buildInstallerCandidates(custom, worker, [], 'worker'), { primary: custom, fallbacks: [] });
});

test('official github/jsdelivr channels completely isolate historical workerUrl in manifest and download chains', () => {
  assert.equal(typeof appUpdate.buildManifestCheckCandidates, 'function');
  const staleWorker = HTTPS + 'stale-worker.example';

  for (const channel of ['jsdelivr', 'github']) {
    const endpoints = buildChannelEndpoints(channel, '');
    const manifestCandidates = appUpdate.buildManifestCheckCandidates(channel, endpoints.appManifestUrl, staleWorker);
    assert.ok(manifestCandidates.length >= 1);
    assert.equal(manifestCandidates.some((u) => u.includes('stale-worker.example')), false);
    assert.equal(manifestCandidates[0], endpoints.appManifestUrl);

    const downloadCandidates = buildInstallerCandidates(source, staleWorker, [], channel);
    assert.equal(downloadCandidates.primary, source);
    assert.equal(downloadCandidates.fallbacks.some((u) => u.includes('stale-worker.example')), false);
  }

  // Omitted channel defaults to safe official isolation (never implicitly rewrites to stale worker).
  const defaultCandidates = buildInstallerCandidates(source, staleWorker, []);
  assert.equal(defaultCandidates.primary, source);
  assert.deepEqual(defaultCandidates.fallbacks, []);
});

test('explicit worker/custom channels only check selected source and reject non-HTTPS protocols', () => {
  assert.equal(typeof appUpdate.buildManifestCheckCandidates, 'function');
  const workerManifest = worker + '/update/latest.json';

  // Explicit worker channel checks configured worker URL without leaking to unknown workers.
  const workerList = appUpdate.buildManifestCheckCandidates('worker', workerManifest, worker);
  assert.deepEqual(workerList, [workerManifest]);

  // Worker channel with empty workerUrl returns no worker URL.
  const emptyWorkerList = appUpdate.buildManifestCheckCandidates('worker', '', '');
  assert.deepEqual(emptyWorkerList, []);

  // Explicit custom channel checks ONLY its HTTPS URL and never falls back to worker/official silently.
  const customHttps = HTTPS + 'custom.example/manifest.json';
  assert.deepEqual(appUpdate.buildManifestCheckCandidates('custom', customHttps, worker), [customHttps]);

  // Non-HTTPS protocols are strictly rejected.
  for (const bad of [
    HTTP + 'custom.example/manifest.json',
    'file:///C:/Temp/latest.json',
    'javascript:alert(1)',
    'ftp' + '://custom.example/latest.json',
    '',
  ]) {
    assert.deepEqual(appUpdate.buildManifestCheckCandidates('custom', bad, worker), []);
    assert.deepEqual(appUpdate.buildManifestCheckCandidates('worker', bad, bad), []);
  }
});

test('no-signature gate cannot be bypassed by official allowlist, SHA-256, or forged signature fields', () => {
  const officialManifest = buildChannelEndpoints('jsdelivr', '').appManifestUrl;
  const forgedUpdate = {
    currentVersion: '0.1.24',
    latestVersion: '0.1.25',
    hasUpdate: true,
    pubDate: '2026-12-30T00:00:00Z',
    notes: 'release',
    downloadUrl: source,
    sha256: 'ab'.repeat(32),
    fallbackUrls: [source],
    sourceUrl: officialManifest,
    status: 'update_available',
    signature: 'forged-base64-signature-placeholder',
  };
  assert.equal(canAutoInstall(forgedUpdate), false);
  assert.equal(typeof appUpdate.AUTO_INSTALL_DISABLED_REASON, 'string');
  assert.ok(appUpdate.AUTO_INSTALL_DISABLED_REASON.includes('签名'));
});

test('manual download target always guides to trusted official release page and blocks third-party EXEs', () => {
  assert.equal(typeof appUpdate.getManualDownloadTarget, 'function');
  const officialReleases = `${HTTPS}github.com/${DEFAULT_GITHUB_REPO}/releases/latest`;

  // Third-party/unknown EXE must NEVER be returned for auto-opening.
  const thirdPartyExe = appUpdate.getManualDownloadTarget({
    ...info,
    sourceUrl: HTTPS + 'other.example/latest.json',
    downloadUrl: HTTPS + 'other.example/setup.exe',
  });
  assert.equal(thirdPartyExe.url, officialReleases);
  assert.equal(thirdPartyExe.blockedUntrustedBinary, true);

  // Insecure HTTP link must NEVER be returned.
  const httpLink = appUpdate.getManualDownloadTarget({
    ...info,
    downloadUrl: HTTP + 'example.org/setup.exe',
  });
  assert.equal(httpLink.url, officialReleases);
  assert.equal(httpLink.blockedUntrustedBinary, true);

  // Direct official EXE also guides to trusted official Releases page rather than auto-launching binary.
  const officialExe = appUpdate.getManualDownloadTarget({
    ...info,
    sourceUrl: buildChannelEndpoints('jsdelivr', '').appManifestUrl,
    downloadUrl: source,
  });
  assert.equal(officialExe.url, officialReleases);
  assert.equal(officialExe.blockedUntrustedBinary, false);

  // Official GitHub release tag page is allowed directly.
  const officialTagPage = `${HTTPS}github.com/${DEFAULT_GITHUB_REPO}/releases/tag/v0.1.25`;
  const tagTarget = appUpdate.getManualDownloadTarget({
    ...info,
    sourceUrl: buildChannelEndpoints('github', '').appManifestUrl,
    downloadUrl: officialTagPage,
  });
  assert.equal(tagTarget.url, officialTagPage);
  assert.equal(tagTarget.blockedUntrustedBinary, false);
});

test('native auto-install mock cannot be bypassed when signature verification is absent', async () => {
  assert.equal(typeof appUpdate.assertAutoInstallAllowed, 'function');
  let nativeInvokeCalls = 0;
  const mockNativeInstall = async () => {
    appUpdate.assertAutoInstallAllowed();
    nativeInvokeCalls += 1;
    return 'installed';
  };
  await assert.rejects(mockNativeInstall, /签名/);
  assert.equal(nativeInvokeCalls, 0);
});

test('Rust backend download_and_install_update fails closed before any network or installer execution', () => {
  const updaterPath = pathModule.resolve(import.meta.dirname, '../src-tauri/src/updater.rs');
  const rustSrc = fs.readFileSync(updaterPath, 'utf8');
  const fnIdx = rustSrc.indexOf('pub async fn download_and_install_update');
  assert.ok(fnIdx >= 0, 'download_and_install_update must exist in updater.rs');
  const fnBody = rustSrc.slice(fnIdx);
  const gateIdx = fnBody.indexOf('ensure_auto_install_allowed()?');
  const clientIdx = fnBody.indexOf('Client::builder()');
  const spawnIdx = fnBody.indexOf('spawn_silent_installer_and_relaunch');
  assert.ok(gateIdx > 0, 'download_and_install_update must call ensure_auto_install_allowed()?');
  assert.ok(clientIdx > gateIdx, 'fail-closed gate must run before reqwest Client::builder()');
  assert.ok(spawnIdx > gateIdx, 'fail-closed gate must run before spawning installer');
});

test('official channel ignores any residual custom manifest even without matching worker URL', () => {
  for (const channel of ['github', 'jsdelivr']) {
    const other = channel === 'github' ? 'jsdelivr' : 'github';
    const allowed = [buildChannelEndpoints(channel, '').appManifestUrl, buildChannelEndpoints(other, '').appManifestUrl];
    for (const stale of ['https://old-custom.example/update/latest.json', 'https://proxy.example.evil/manifest.json', 'https://proxy.example/update/latest.json', '']) {
      assert.deepEqual(appUpdate.buildManifestCheckCandidates(channel, stale, 'https://proxy.example'), allowed);
    }
  }
});

test('manual release page rejects non-page paths, ambiguous URLs and arbitrary assets', () => {
  const base = `https://github.com/${DEFAULT_GITHUB_REPO}/releases`;
  const expected = base + '/latest';
  for (const raw of [
    base + '/download/v0.1.25/archive.zip',
    base + '/tag/v0.1.25/extra',
    base + '/tag/v0.1.25?redirect=https://other.example',
    base + '/tag/v0.1.25#fragment',
    base + '/tag/a%2fb',
    base.replace('github.com', 'github.com:8443') + '/tag/v0.1.25',
    base.replace('github.com', 'fake@github.com') + '/tag/v0.1.25',
  ]) {
    const result = appUpdate.getManualDownloadTarget({ ...info, downloadUrl: raw });
    assert.equal(result.url, expected, raw);
    assert.equal(result.blockedUntrustedBinary, true, raw);
  }
});

test('manual pages use a canonical origin and reject ambiguous raw paths before URL normalization', () => {
  const base = `https://github.com/${DEFAULT_GITHUB_REPO}/releases`;
  for (const suffix of ['', '/latest', '/tag/v1.2.3-rc.1+build', '/tag/release_2']) {
    const raw = base.replace('github.com', 'GITHUB.COM:443') + suffix;
    assert.equal(appUpdate.getManualDownloadTarget({ ...info, downloadUrl: raw }).url, base + suffix);
  }
  for (const suffix of ['/tag/.', '/tag/..', '/tag/a..b', '/tag/a.lock', '/tag/.hidden',
    '/tag/v1.', '/tag/v1%2e2', '/tag/v1\\extra', '/tag/a\nb', '/tag/v1?', '/tag/v1#',
    '/tag/v1/../v2', '/download/../latest', '/archive.zip', '/latest/', '/tag/']) {
    assert.equal(appUpdate.isTrustedOfficialReleasePage(base + suffix), false, suffix);
  }
  for (const host of ['@github.com', 'github.com:', 'github.com.', 'gith%75b.com', 'github.com.evil']) {
    assert.equal(appUpdate.isTrustedOfficialReleasePage(base.replace('github.com', host)), false, host);
  }
});

// Execute the real bridge with isolated imports and a fetch stub. The VM has no network or native IPC.
function offlineBridge(fetch, invoke) {
  const source = fs.readFileSync(new URL('../src/lib/tauriBridge.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const imports = {
    '../config/endpoints': endpoints,
    './appUpdate': appUpdate,
    '@tauri-apps/api/core': { invoke },
  };
  const exports = {};
  vm.runInNewContext(outputText, {
    exports, URL, AbortSignal, fetch,
    window: invoke ? { __TAURI_INTERNALS__: {} } : undefined,
    require: (name) => imports[name] ?? {},
  });
  return exports.bridge;
}

test('official web checks reject redirects before following Location and only retry the other official URL', async () => {
  for (const channel of ['github', 'jsdelivr']) {
    const other = channel === 'github' ? 'jsdelivr' : 'github';
    const allowed = [channel, other].map((id) => buildChannelEndpoints(id, '').appManifestUrl);
    const calls = [];
    const bridge = offlineBridge(async (url, options) => {
      calls.push(url);
      if (options.redirect === 'error') throw new TypeError('redirect rejected');
      calls.push('https://other.example/redirected.json');
      return Response.json({ version: '99.0.0' });
    });
    const result = await bridge.checkAppUpdate('https://old-custom.example/latest.json', worker, channel);
    assert.deepEqual(calls, allowed);
    assert.equal(result.hasUpdate, false);
    assert.equal(result.status, 'unreachable');
  }
});

test('official fallback can still return a valid manifest and the bridge rejects unsigned install before IPC', async () => {
  const calls = [];
  const bridge = offlineBridge(async (url, options) => {
    calls.push(url);
    if (calls.length === 1) throw new TypeError('redirect rejected');
    assert.equal(options.redirect, 'error');
    return Response.json({ version: `${Number(endpoints.APP_VERSION.split('.')[0]) + 1}.0.0` });
  });
  const result = await bridge.checkAppUpdate('', worker, 'github');
  assert.equal(result.hasUpdate, true);
  assert.equal(result.sourceUrl, buildChannelEndpoints('jsdelivr', '').appManifestUrl);
  const ipc = [];
  const native = offlineBridge(undefined, (name, args) => {
    ipc.push([name, args.manifestUrl]);
    return result;
  });
  const nativeResult = await native.checkAppUpdate(worker + '/latest.json', worker, 'jsdelivr');
  assert.equal(nativeResult.latestVersion, result.latestVersion);
  await assert.rejects(native.installAppUpdate(source, info.sha256, () => {}), /签名/);
  // Both official sources are checked at most once to avoid a stale CDN masking a newer release.
  assert.deepEqual(ipc, [
    ['check_app_update', result.sourceUrl],
    ['check_app_update', buildChannelEndpoints('github', '').appManifestUrl],
  ]);
});

test('explicit worker and custom checks use only the selected manifest and preserve the saved configuration', async () => {
  for (const channel of ['worker', 'custom']) {
    const manifest = channel === 'worker' ? worker + '/update/latest.json' : 'https://custom.example/latest.json';
    const calls = [];
    const bridge = offlineBridge(async (url, options) => {
      calls.push([url, options.redirect]);
      return Response.json({ version: `${Number(endpoints.APP_VERSION.split('.')[0]) + 1}.0.0` });
    });
    const result = await bridge.checkAppUpdate(manifest, worker, channel);
    assert.equal(result.hasUpdate, true);
    assert.deepEqual(calls, [[manifest, 'error']]);
  }
});

test('native manifest client disables redirects before sending and rejects non-success before JSON', () => {
  const rust = fs.readFileSync(new URL('../src-tauri/src/updater.rs', import.meta.url), 'utf8');
  const builder = rust.slice(rust.indexOf('fn build_client('), rust.indexOf('fn empty_info('));
  const check = rust.slice(rust.indexOf('pub async fn check_app_update('), rust.indexOf('pub async fn fetch_remote_json('));
  assert.match(check, /build_client\(current_version, true\)/);
  assert.match(builder, /if https_only\s*\{[^}]*\.redirect\(reqwest::redirect::Policy::none\(\)\)/);
  assert.ok(builder.indexOf('.redirect(') < builder.indexOf('.build()'));
  assert.match(check, /if !response\.status\(\)\.is_success\(\)/);
  assert.ok(check.indexOf('!response.status().is_success()') < check.indexOf('response.json()'));
});
