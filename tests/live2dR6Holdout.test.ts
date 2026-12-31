import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { runnerImport } from 'vite';

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const viteRunnerOptions = {
  configFile: false as const,
  esbuild: { jsx: 'automatic' as const },
};

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

function makeMinimalManifest(): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      Version: 3,
      FileReferences: {
        Moc: 'avatar.moc3',
        Textures: ['textures/atlas_00.png'],
      },
    }),
  );
}

test('R6-1: 15-layer geometric intermediate fixture is strictly distinct from real .moc3 export and export remains blocked', async () => {
  const { module: l2d } = await runnerImport('./src/lib/avatar/live2d/index.ts', viteRunnerOptions);
  const report = JSON.parse(
    readFileSync('scripts/fixtures/live2d-geometric/registration_report.json', 'utf8'),
  );
  assert.equal(report.layer_count, 15);
  assert.equal(report.moc3_generated, false);
  assert.equal(report.moc3_status, 'blocked_missing_psd2live_and_cubism');

  const fixtureFiles = walkFiles('scripts/fixtures/live2d-geometric');
  assert.equal(
    fixtureFiles.some(f => f.toLowerCase().endsWith('.moc3')),
    false,
    'Intermediate 15-layer fixture must contain zero .moc3 binaries',
  );

  const readiness = l2d.evaluateLive2DReadiness(l2d.BUNDLED_LOCAL_PREFLIGHT, false);
  assert.equal(readiness.status, 'blocked');
  assert.equal(readiness.canPrepareIntermediateLayers, true);
  assert.equal(readiness.canExportRealMoc3, false);
  assert.equal(readiness.canRenderLive2DPreview, false);
});

test('R6-2: Forged .moc3 binaries with header-overlapping offsets, invalid endian flag, 0 params, or corrupt param IDs MUST fail validation', async () => {
  const { module: l2d } = await runnerImport('./src/lib/avatar/live2d/index.ts', viteRunnerOptions);
  const manifest = makeMinimalManifest();

  // Counterexample A: 384-byte forged stub where countOff=0 (overlaps 64B header), paramOff=1 (overlaps header), nParams=0
  const forgedOverlap = new Uint8Array(384);
  forgedOverlap.set([0x4d, 0x4f, 0x43, 0x33, 5, 0], 0);
  new DataView(forgedOverlap.buffer).setUint32(64 + 50 * 4, 1, true);
  const resOverlap = l2d.validateMoc3Package({
    'avatar.moc3': forgedOverlap,
    'textures/atlas_00.png': PNG_SIG,
    'avatar.model3.json': manifest,
  });
  assert.equal(
    resOverlap.ok,
    false,
    'Forged 384-byte MOC3 with countOff=0, paramOff=1, nParams=0 must be rejected',
  );

  // Counterexample B: invalid endianness flag raw[5] = 0xff (spec allows only 0 or 1)
  const badEndian = new Uint8Array(512);
  badEndian.set([0x4d, 0x4f, 0x43, 0x33, 5, 0xff], 0);
  const viewB = new DataView(badEndian.buffer);
  viewB.setUint32(64, 384, false);
  viewB.setUint32(64 + 50 * 4, 448, false);
  viewB.setUint32(384 + 20, 1, false);
  badEndian.set(new TextEncoder().encode('ParamAngleX'), 448);
  const resEndian = l2d.validateMoc3Package({
    'avatar.moc3': badEndian,
    'textures/atlas_00.png': PNG_SIG,
    'avatar.model3.json': manifest,
  });
  assert.equal(resEndian.ok, false, 'MOC3 with invalid endianness byte 0xff must be rejected');

  // Counterexample C: valid offsets & nParams=1, but parameter ID slot is empty/all-NUL or contains non-ASCII control bytes
  const corruptParam = new Uint8Array(512);
  corruptParam.set([0x4d, 0x4f, 0x43, 0x33, 5, 0], 0);
  const viewC = new DataView(corruptParam.buffer);
  viewC.setUint32(64, 384, true);
  viewC.setUint32(64 + 50 * 4, 448, true);
  viewC.setUint32(384 + 20, 1, true);
  corruptParam.set([0x01, 0x7f, 0xff], 448);
  const resCorruptParam = l2d.validateMoc3Package({
    'avatar.moc3': corruptParam,
    'textures/atlas_00.png': PNG_SIG,
    'avatar.model3.json': manifest,
  });
  assert.equal(
    resCorruptParam.ok,
    false,
    'MOC3 with non-ASCII/control-byte parameter IDs must be rejected',
  );
});

test('R6-3: validateMoc3Package enforces 256-file / 128 MiB import budget directly (cannot be bypassed by direct callers)', async () => {
  const { module: l2d } = await runnerImport('./src/lib/avatar/live2d/index.ts', viteRunnerOptions);
  const validMoc = new Uint8Array(512);
  validMoc.set([0x4d, 0x4f, 0x43, 0x33, 5, 0], 0);
  const view = new DataView(validMoc.buffer);
  view.setUint32(64, 384, true);
  view.setUint32(64 + 50 * 4, 448, true);
  view.setUint32(384 + 20, 1, true);
  validMoc.set(new TextEncoder().encode('ParamAngleX'), 448);

  const overCountMap = new Map<string, Uint8Array>([
    ['avatar.moc3', validMoc],
    ['textures/atlas_00.png', PNG_SIG],
    ['avatar.model3.json', makeMinimalManifest()],
  ]);
  for (let i = 0; i < 254; i++) {
    overCountMap.set(`extra/f_${i}.txt`, new Uint8Array([65]));
  }
  assert.equal(overCountMap.size, 257);

  const res = l2d.validateMoc3Package(overCountMap);
  assert.equal(res.ok, false, 'validateMoc3Package must reject >256 files directly');
  assert.ok(
    res.issues.some((m: string) => m.includes('256')),
    `Expected file-count budget issue, got: ${JSON.stringify(res.issues)}`,
  );
});

test('R6-4: Live2DWorkbenchPanel enforces PNG magic signature before decode and size/count budgets on layered & preflight imports', () => {
  const panelSrc = readFileSync('src/components/avatar/Live2DWorkbenchPanel.tsx', 'utf8');
  assert.match(
    panelSrc,
    /hasPngSignature/,
    'Live2DWorkbenchPanel.decodePngFileToRgba must verify actual PNG 8-byte magic signature before createImageBitmap',
  );
  assert.match(
    panelSrc,
    /handleImportLayeredFiles[\s\S]*?checkMoc3ImportBudget/,
    'handleImportLayeredFiles must enforce total file count & size budget',
  );
  assert.match(
    panelSrc,
    /handleImportPreflightJson[\s\S]*?file\.size\s*>/,
    'handleImportPreflightJson must enforce a file size upper bound before reading JSON text',
  );
});
