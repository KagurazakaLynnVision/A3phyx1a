import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { runnerImport } from 'vite';

import type { FaceFrame } from '../src/lib/avatar/tracking/faceFrame.ts';

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

const viteRunnerOptions = {
  configFile: false as const,
  esbuild: { jsx: 'automatic' as const },
  plugins: [
    {
      name: 'live2d-test-stubs',
      enforce: 'pre' as const,
      resolveId(source: string) {
        if (/\.css(?:$|\?)/.test(source)) return '\0live2d-test-css';
      },
      load(id: string) {
        if (id === '\0live2d-test-css') return 'export default {}';
        if (id.endsWith('/workshopMascot.ts')) return "export const workshopMascot = () => ['data:image/png;base64,AA==']";
        if (id.endsWith('/SchulteGridPage.tsx')) return 'export const SchulteGridPage = () => null';
      },
    },
  ],
};

function makeSyntheticMoc3Binary(paramIds: string[], version = 5): Uint8Array {
  // Minimal Cubism MOC3 binary layout matching live2d_pipeline._extract_moc3_param_ids:
  // Header 64 bytes ("MOC3", version, endian=0), offset table at byte 64 (80 uint32s),
  // count table at offset 384 (24 bytes; n_params at countOff + 20),
  // 64-byte ASCII parameter ID records starting at paramOff = 448.
  const countOff = 64 + 80 * 4; // 384
  const paramOff = countOff + 64; // 448
  const totalLen = paramOff + paramIds.length * 64;
  const buf = new Uint8Array(totalLen);
  const view = new DataView(buf.buffer);
  buf[0] = 0x4d; // 'M'
  buf[1] = 0x4f; // 'O'
  buf[2] = 0x43; // 'C'
  buf[3] = 0x33; // '3'
  buf[4] = version;
  buf[5] = 0; // little-endian
  view.setUint32(64, countOff, true);
  view.setUint32(64 + 50 * 4, paramOff, true);
  view.setUint32(countOff + 20, paramIds.length, true);
  for (let i = 0; i < paramIds.length; i++) {
    const id = paramIds[i];
    for (let j = 0; j < Math.min(63, id.length); j++) {
      buf[paramOff + i * 64 + j] = id.charCodeAt(j);
    }
  }
  return buf;
}

test('Live2D workbench source has zero camera/mic/CDN/fake-canvas-preview code and contains redacted preflight', () => {
  const files = [...walkFiles('src/lib/avatar/live2d'), 'src/components/avatar/Live2DWorkbenchPanel.tsx'];
  const homeDir = os.homedir();
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    assert.equal(/\bgetUserMedia\b/.test(text), false, `Unexpected camera/mic call in ${file}`);
    assert.equal(/\bnew\s+AudioContext\b/.test(text), false, `Unexpected AudioContext in ${file}`);
    assert.equal(/https?:\/\/cdn\.|jsdelivr|unpkg\.com/.test(text), false, `Unexpected CDN URL in ${file}`);
    assert.equal(homeDir.length > 1 && text.includes(homeDir), false, `Unredacted local home path in ${file}`);
  }
  const panelText = readFileSync('src/components/avatar/Live2DWorkbenchPanel.tsx', 'utf8');
  assert.equal(/<canvas\b/.test(panelText), false, 'Live2DWorkbenchPanel must NOT render a fake <canvas> preview');
});

test('bundled local preflight snapshot truthfully marks .moc3 export as blocked and validates schema', async () => {
  const { module: l2d } = await runnerImport('./src/lib/avatar/live2d/index.ts', viteRunnerOptions);
  const validated = l2d.validatePreflightSnapshot(l2d.BUNDLED_LOCAL_PREFLIGHT);
  assert.equal(validated.schema, 'apex-live2d-preflight');
  assert.equal(validated.upstreamSource.repo, 'shino369/live2d-from-image');
  assert.equal(validated.upstreamSource.commit, '257ec422a364940b49818238b90725b924375ba3');
  assert.equal(validated.moc3ExportStatus, 'blocked');
  assert.equal(validated.intermediateLayersReady, true);
  assert.equal(validated.runtimePreviewReady, false);
  assert.ok(validated.blockers.length >= 3);

  const readiness = l2d.evaluateLive2DReadiness(validated, false);
  assert.equal(readiness.status, 'blocked');
  assert.equal(readiness.canPrepareIntermediateLayers, true);
  assert.equal(readiness.canExportRealMoc3, false);
  assert.equal(readiness.canRenderLive2DPreview, false);
  assert.ok(readiness.missingBlockingTools.some((t: { id: string }) => t.id === 'psd2live'));
  assert.ok(readiness.missingBlockingTools.some((t: { id: string }) => t.id === 'cubismSdk'));

  // Reject malformed preflight JSON
  assert.throws(() => l2d.validatePreflightSnapshot({ schema: 'other', version: 1 }), /schema\/version/);
});

test('generated synthetic geometric intermediate layers pass SHA-256, PNG header, IoU=1, RGB MAE=0, and psd2live-layout v1 preflight', async () => {
  const { module: l2d } = await runnerImport('./src/lib/avatar/live2d/index.ts', viteRunnerOptions);
  const baseDir = 'scripts/fixtures/live2d-geometric';
  const report = JSON.parse(readFileSync(join(baseDir, 'registration_report.json'), 'utf8'));
  assert.equal(report.moc3_generated, false);
  assert.equal(report.moc3_status, 'blocked_missing_psd2live_and_cubism');
  assert.equal(report.layer_count, 15);
  assert.equal(report.metrics.iou, 1);
  assert.equal(report.metrics.rgb_mae, 0);
  assert.ok(report.metrics.covered_pixels > 0);

  for (const [rel, meta] of Object.entries(report.files as Record<string, { bytes: number; sha256: string }>)) {
    const bytes = readFileSync(join(baseDir, 'layers', rel));
    assert.equal(bytes.byteLength, meta.bytes, `Byte mismatch for ${rel}`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), meta.sha256, `SHA-256 mismatch for ${rel}`);
    if (rel.endsWith('.png')) {
      assert.deepEqual(Uint8Array.from(bytes.subarray(0, 8)), PNG_SIG, `Invalid PNG header for ${rel}`);
    }
  }

  const layoutJson = JSON.parse(readFileSync(join(baseDir, 'layers', 'layout.json'), 'utf8'));
  const preflight = l2d.validatePsd2LiveLayout(layoutJson);
  assert.equal(preflight.ok, true);
  assert.equal(preflight.layerCount, 15);
  assert.deepEqual(preflight.missingDefaultRigTags, []);
  assert.deepEqual(preflight.issues.filter((i: { severity: string }) => i.severity === 'error'), []);
});

test('layout and RGBA layer registration enforces safe paths, 64-byte Cubism IDs, draw order, and silhouette IoU', async () => {
  const { module: l2d } = await runnerImport('./src/lib/avatar/live2d/index.ts', viteRunnerOptions);

  // Single opaque PNG triggers background warning and single-image layer-split warning
  const opaque = new Uint8Array(64 * 64 * 4).fill(255);
  const singleReport = l2d.inspectSinglePngForLive2D('portrait.png', 64, 64, opaque);
  assert.equal(singleReport.ok, true);
  assert.ok(singleReport.issues.some((i: { code: string }) => i.code === 'no-transparent-background'));
  assert.ok(singleReport.issues.some((i: { code: string }) => i.code === 'single-image-needs-layer-split'));

  // Layered RGBA registration computes exact IoU=1 & overlap count
  const w = 16;
  const h = 16;
  const back = new Uint8Array(w * h * 4);
  const neck = new Uint8Array(w * h * 4);
  for (let y = 2; y < 12; y++) {
    for (let x = 2; x < 12; x++) {
      const i = (y * w + x) * 4;
      back[i] = 40; back[i + 1] = 80; back[i + 2] = 160; back[i + 3] = 255;
    }
  }
  for (let y = 6; y < 14; y++) {
    for (let x = 6; x < 10; x++) {
      const i = (y * w + x) * 4;
      neck[i] = 240; neck[i + 1] = 200; neck[i + 2] = 180; neck[i + 3] = 255;
    }
  }
  const layeredOk = l2d.registerLive2DLayersFromRgba('test_char', w, h, [
    { id: 'back_hair', fileName: 'back.png', width: w, height: h, data: back, tags: ['hair', 'back'] },
    { id: 'neck', fileName: 'neck.png', width: w, height: h, data: neck, tags: ['neck'] },
  ]);
  assert.equal(layeredOk.ok, true);
  assert.equal(layeredOk.metrics?.iou, 1);
  assert.equal(layeredOk.metrics?.coveredPixels, 24); // 4x6 overlap region

  // Fail closed on back-hair in front of neck draw-order error
  const badOrder = l2d.registerLive2DLayersFromRgba('bad_order', w, h, [
    { id: 'neck', fileName: 'neck.png', width: w, height: h, data: neck, tags: ['neck'] },
    { id: 'back_hair', fileName: 'back.png', width: w, height: h, data: back, tags: ['hair', 'back'] },
  ]);
  assert.equal(badOrder.ok, false);
  assert.ok(badOrder.issues.some((i: { code: string }) => i.code === 'draw-order-back-hair-in-front-of-neck'));

  // Fail closed on path traversal & >64-byte Cubism ID
  const badLayout = l2d.validatePsd2LiveLayout({
    format: 'psd2live-layout',
    version: 1,
    name: 'bad',
    canvas: { width: 512, height: 512 },
    layers: [
      {
        id: 'a'.repeat(65),
        name: 'long',
        tags: ['face'],
        visible: true,
        opacity: 1,
        image: { path: '../escape.png', width: 100, height: 100 },
        rect: { left: 0, top: 0, width: 100, height: 100 },
      },
    ],
  });
  assert.equal(badLayout.ok, false);
  assert.ok(badLayout.issues.some((i: { code: string }) => i.code === 'id-exceeds-64-bytes'));
  assert.ok(badLayout.issues.some((i: { code: string }) => i.code === 'unsafe-image-path'));
});

test('validateMoc3Package rejects fake/incomplete exports and verifies binary MOC3 + model3 + physics3 consistency', async () => {
  const { module: l2d } = await runnerImport('./src/lib/avatar/live2d/index.ts', viteRunnerOptions);
  const enc = new TextEncoder();

  // Reject empty or fake .moc3 header
  assert.equal(l2d.validateMoc3Package({}).ok, false);
  const fakeHeader = l2d.validateMoc3Package({
    'avatar.moc3': enc.encode('NOT3_FAKE_HEADER_DATA_PADDING_000000000000000000000000000000000000'),
    'avatar.model3.json': enc.encode(JSON.stringify({ Version: 3, FileReferences: { Moc: 'avatar.moc3', Textures: [] } })),
  });
  assert.equal(fakeHeader.ok, false);
  assert.ok(fakeHeader.issues.some((m: string) => m.includes('无效或截断的 .moc3 文件头')));

  // Reject path traversal inside model3.json
  const validMoc = makeSyntheticMoc3Binary(['ParamAngleX', 'ParamEyeLOpen', 'ParamMouthOpenY', 'ParamFringeX'], 5);
  const traversal = l2d.validateMoc3Package({
    'avatar.moc3': validMoc,
    'avatar.model3.json': enc.encode(JSON.stringify({
      Version: 3,
      FileReferences: { Moc: 'avatar.moc3', Textures: ['../../secret.png'] },
    })),
  });
  assert.equal(traversal.ok, false);
  assert.ok(traversal.issues.some((m: string) => m.includes('相对路径')));

  // Flag unmatched physics3 output parameter ID
  const unmatchedPhysics = l2d.validateMoc3Package({
    'avatar.moc3': validMoc,
    'textures/atlas_00.png': PNG_SIG,
    'avatar.physics3.json': enc.encode(JSON.stringify({
      PhysicsSettings: [{ Output: [{ Destination: { Id: 'ParamTruncatedMissing' } }] }],
    })),
    'avatar.model3.json': enc.encode(JSON.stringify({
      Version: 3,
      FileReferences: { Moc: 'avatar.moc3', Textures: ['textures/atlas_00.png'], Physics: 'avatar.physics3.json' },
      Groups: [
        { Name: 'EyeBlink', Ids: ['ParamEyeLOpen'] },
        { Name: 'LipSync', Ids: ['ParamMouthOpenY'] },
      ],
    })),
  });
  assert.equal(unmatchedPhysics.ok, true);
  assert.deepEqual(unmatchedPhysics.physicsUnmatchedOutputs, ['ParamTruncatedMissing']);

  // Complete consistent Cubism 5 export passes with zero unmatched physics outputs
  const fullOk = l2d.validateMoc3Package(
    {
      'avatar.moc3': validMoc,
      'textures/atlas_00.png': PNG_SIG,
      'avatar.physics3.json': enc.encode(JSON.stringify({
        PhysicsSettings: [{ Output: [{ Destination: { Id: 'ParamFringeX' } }] }],
      })),
      'avatar.vtube.json': enc.encode(JSON.stringify({ FileReferences: { Model: 'avatar.model3.json' } })),
      'avatar.model3.json': enc.encode(JSON.stringify({
        Version: 3,
        FileReferences: { Moc: 'avatar.moc3', Textures: ['textures/atlas_00.png'], Physics: 'avatar.physics3.json' },
        Groups: [
          { Name: 'EyeBlink', Ids: ['ParamEyeLOpen'] },
          { Name: 'LipSync', Ids: ['ParamMouthOpenY'] },
        ],
      })),
    },
    { requireVtubeJson: true },
  );
  assert.equal(fullOk.ok, true);
  assert.equal(fullOk.moc3?.magic, 'MOC3');
  assert.equal(fullOk.moc3?.version, 5);
  assert.equal(fullOk.moc3?.paramCount, 4);
  assert.deepEqual(fullOk.physicsUnmatchedOutputs, []);
  assert.equal(fullOk.vtubeJson, 'avatar.vtube.json');
});

test('shared FaceFrame maps cleanly to Cubism standard parameters with mirror/clamp/neutral fallback', async () => {
  const { module: l2d } = await runnerImport('./src/lib/avatar/live2d/index.ts', viteRunnerOptions);

  const neutral = l2d.mapFaceFrameToLive2DParameters(null);
  assert.equal(neutral.ParamAngleX, 0);
  assert.equal(neutral.ParamEyeLOpen, 1);
  assert.equal(neutral.ParamMouthOpenY, 0);

  const frame: FaceFrame = {
    yaw: 20,
    pitch: 10,
    roll: -8,
    eyeOpenLeft: 0.05,
    eyeOpenRight: 0.95,
    gazeX: 0.4,
    gazeY: -0.3,
    jaw: 0.8,
    smile: 0.7,
    timestampMs: 1234,
    valid: true,
    confidence: 1,
  };
  const mirrored = l2d.mapFaceFrameToLive2DParameters(frame, { mirror: true, gain: 1 });
  assert.equal(mirrored.ParamAngleX, -20);
  assert.equal(mirrored.ParamAngleY, 10);
  assert.equal(mirrored.ParamAngleZ, -8);
  assert.equal(mirrored.ParamEyeROpen, 0);
  assert.equal(mirrored.ParamEyeLOpen, 0.95);
  assert.equal(mirrored.ParamEyeBallX, -0.4);
  assert.ok(mirrored.ParamMouthOpenY > 0.8 && mirrored.ParamMouthOpenY <= 1);

  const unmirrored = l2d.mapFaceFrameToLive2DParameters(frame, { mirror: false, gain: 1 });
  assert.equal(unmirrored.ParamAngleX, 20);
  assert.equal(unmirrored.ParamEyeLOpen, 0);
  assert.equal(unmirrored.ParamEyeROpen, 0.95);

  const invalid = l2d.mapFaceFrameToLive2DParameters({ ...frame, valid: false });
  assert.deepEqual(invalid, neutral);
});

test('Live2DWorkbenchPanel renders SSR-safely inside StreamWorkshopCard alongside PNGTuber, FaceTracking, Mesh, and LivLiv', async () => {
  const { module: { MysteryToolsPage } } = await runnerImport('./src/pages/MysteryToolsPage.tsx', viteRunnerOptions);
  const html = renderToStaticMarkup(createElement(MysteryToolsPage, { section: 'stream' }));
  // Existing features preserved
  assert.match(html, /会说话的头像/);
  assert.match(html, /本地面捕检测/);
  assert.match(html, /Mesh Avatar Studio/);
  assert.match(html, /LivLiv 皮套/);
  // New Live2D workbench present and explicitly blocked with no fake preview
  assert.match(html, /data-live2d-workbench-panel/);
  assert.match(html, /Live2D 真实导出准备台/);
  assert.match(html, /已阻塞 · 尚未生成可验证 \.moc3/);
  assert.match(html, /不显示任何 Canvas 伪预览/);
  assert.match(html, /PSD2Live/);
  assert.match(html, /live2dcubismcore\.min\.js/);
  // Confirm zero <canvas> inside the Live2D section
  const live2dSection = html.slice(html.indexOf('data-live2d-workbench-panel'));
  const sectionEnd = live2dSection.indexOf('</section>');
  assert.equal(/<canvas\b/.test(live2dSection.slice(0, sectionEnd)), false);
});

test('folder budget bounds and adversarial MOC3 and PNG structures', async () => {
  const { module: l2d } = await runnerImport('./src/lib/avatar/live2d/index.ts', viteRunnerOptions);
  const limit = 128 * 1024 * 1024;
  for (const files of [[], Array.from({length:257}, () => ({size:0})), [{size:-1}], [{size:NaN}], [{size:Number.MAX_SAFE_INTEGER+1}], [{size:limit},{size:1}]]) {
    assert.equal(l2d.checkMoc3ImportBudget(files).ok, false);
  }
  assert.equal(l2d.checkMoc3ImportBudget([{size:limit}]).ok, true);
  const manifest = new TextEncoder().encode(JSON.stringify({Version:3, FileReferences:{Moc:'a.moc3',Textures:['a.png']}}));
  const truncated = new Uint8Array(64); truncated.set([77,79,67,51,5,0]);
  const valid = makeSyntheticMoc3Binary(['ParamAngleX']);
  const pack = (moc: Uint8Array, png: Uint8Array) => l2d.validateMoc3Package({'a.moc3':moc, 'a.png':png, 'a.model3.json':manifest});
  assert.equal(pack(truncated,PNG_SIG).ok,false);
  assert.equal(pack(valid,new TextEncoder().encode('fake png')).ok,false);
  assert.equal(pack(valid,PNG_SIG).ok,true); // structure-only fixture, not renderer verification
});

test('validateMoc3Package rejects missing, empty, non-array, or invalid-item FileReferences.Textures', async () => {
  const { module: l2d } = await runnerImport('./src/lib/avatar/live2d/index.ts', viteRunnerOptions);
  const enc = new TextEncoder();
  const validMoc = makeSyntheticMoc3Binary(['ParamAngleX', 'ParamEyeLOpen', 'ParamMouthOpenY'], 5);

  const runWithRefs = (fileRefs: Record<string, unknown>) =>
    l2d.validateMoc3Package({
      'avatar.moc3': validMoc,
      'textures/atlas_00.png': PNG_SIG,
      'avatar.model3.json': enc.encode(JSON.stringify({ Version: 3, FileReferences: fileRefs })),
    });

  // 1) Missing Textures field
  const missingTex = runWithRefs({ Moc: 'avatar.moc3' });
  assert.equal(missingTex.ok, false, 'Missing FileReferences.Textures must be rejected');
  assert.ok(missingTex.issues.some((m: string) => m.includes('Textures')));

  // 2) Empty Textures array
  const emptyTex = runWithRefs({ Moc: 'avatar.moc3', Textures: [] });
  assert.equal(emptyTex.ok, false, 'Empty FileReferences.Textures: [] must be rejected');
  assert.ok(emptyTex.issues.some((m: string) => m.includes('Textures')));

  // 3) Non-array Textures value
  const nonArrayTex = runWithRefs({ Moc: 'avatar.moc3', Textures: 'textures/atlas_00.png' });
  assert.equal(nonArrayTex.ok, false, 'Non-array FileReferences.Textures must be rejected');
  assert.ok(nonArrayTex.issues.some((m: string) => m.includes('Textures')));

  // 4) Textures array containing invalid non-string / empty items alongside a valid PNG
  const dirtyTex = runWithRefs({ Moc: 'avatar.moc3', Textures: ['textures/atlas_00.png', '', 123, null] });
  assert.equal(dirtyTex.ok, false, 'Textures array with empty/non-string items must be rejected');
  assert.ok(dirtyTex.issues.some((m: string) => m.includes('Textures')));

  // 5) Textures array containing whitespace-only string
  const blankTex = runWithRefs({ Moc: 'avatar.moc3', Textures: ['   '] });
  assert.equal(blankTex.ok, false, 'Textures array with whitespace-only item must be rejected');
  assert.ok(blankTex.issues.some((m: string) => m.includes('Textures')));
});

test('validateMoc3Package explicitly distinguishes static structure check from real SDK/VTube/camera verification', async () => {
  const { module: l2d } = await runnerImport('./src/lib/avatar/live2d/index.ts', viteRunnerOptions);
  const enc = new TextEncoder();
  const validMoc = makeSyntheticMoc3Binary(['ParamAngleX'], 5);

  const staticOk = l2d.validateMoc3Package({
    'avatar.moc3': validMoc,
    'textures/atlas_00.png': PNG_SIG,
    'avatar.model3.json': enc.encode(
      JSON.stringify({
        Version: 3,
        FileReferences: { Moc: 'avatar.moc3', Textures: ['textures/atlas_00.png'] },
      }),
    ),
  });
  assert.equal(staticOk.ok, true);
  assert.deepEqual(staticOk.verificationBoundary, {
    staticStructureOnly: true,
    officialSdkVerified: false,
    vtubeStudioRuntimeVerified: false,
    cameraTrackingVerified: false,
  });

  const emptyReport = l2d.validateMoc3Package({});
  assert.equal(emptyReport.ok, false);
  assert.deepEqual(emptyReport.verificationBoundary, {
    staticStructureOnly: true,
    officialSdkVerified: false,
    vtubeStudioRuntimeVerified: false,
    cameraTrackingVerified: false,
  });
});

test('Live2DWorkbenchPanel preserves toolchain blockers and never equates static MOC3 pass with SDK/VTube runtime verification', async () => {
  const panelSource = readFileSync('src/components/avatar/Live2DWorkbenchPanel.tsx', 'utf8');
  assert.equal(
    /preflight\.blockers\.length\s*>\s*0\s*&&\s*!moc3Report\?\.ok/.test(panelSource),
    false,
    'preflight.blockers banner must NOT be hidden when static moc3Report.ok is true',
  );
  assert.equal(
    /evaluateLive2DReadiness\(\s*preflight\s*,\s*Boolean\(\s*moc3Report\?\.ok\s*\)\s*\)/.test(panelSource),
    false,
    'Static moc3Report.ok must NOT be passed as real SDK/VTube verified into evaluateLive2DReadiness',
  );

  const { module: l2d } = await runnerImport('./src/lib/avatar/live2d/index.ts', viteRunnerOptions);
  const { module: { Live2DWorkbenchPanel } } = await runnerImport(
    './src/components/avatar/Live2DWorkbenchPanel.tsx',
    viteRunnerOptions,
  );
  const enc = new TextEncoder();
  const validMoc = makeSyntheticMoc3Binary(['ParamAngleX', 'ParamEyeLOpen', 'ParamMouthOpenY'], 5);
  const staticOkReport = l2d.validateMoc3Package({
    'avatar.moc3': validMoc,
    'textures/atlas_00.png': PNG_SIG,
    'avatar.model3.json': enc.encode(
      JSON.stringify({
        Version: 3,
        FileReferences: { Moc: 'avatar.moc3', Textures: ['textures/atlas_00.png'] },
      }),
    ),
  });
  assert.equal(staticOkReport.ok, true);

  const html = renderToStaticMarkup(createElement(Live2DWorkbenchPanel, { initialMoc3Report: staticOkReport }));
  // Blockers banner MUST remain visible when preflight has blockers
  assert.match(html, /data-live2d-blockers/, 'Toolchain blockers banner must remain visible after static MOC3 pass');
  // Status badge must explicitly distinguish static structure pass vs unverified SDK/VTube runtime
  assert.match(html, /仅静态结构通过/);
  assert.match(html, /未验/);
  // Must NOT show emerald verified badge while toolchain blockers exist
  const badgeMatch = html.match(/data-live2d-status-badge[^>]*class="([^"]+)"/);
  assert.ok(badgeMatch, 'Status badge should be rendered');
  assert.equal(badgeMatch[1].includes('emerald'), false, 'Status badge must not turn emerald verified while blockers exist');
  // Gate section must explicitly state static-only boundary & no fake canvas
  assert.match(html, /仅静态结构校验通过/);
  assert.match(html, /官方 Cubism/);
  assert.equal(/<canvas\b/.test(html), false, 'Must never render a fake <canvas> preview');
});
