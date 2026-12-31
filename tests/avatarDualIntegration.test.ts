import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { runnerImport } from 'vite';

import type { FaceFrame } from '../src/lib/avatar/tracking/faceFrame.ts';

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

async function encodePngNode(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray): Promise<Uint8Array> {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width, false);
  view.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = deflateSync(raw);
  const chunks = [PNG_SIG, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0))];
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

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
      name: 'dual-avatar-qa-stubs',
      enforce: 'pre' as const,
      resolveId(source: string) {
        if (/\.css(?:$|\?)/.test(source)) return '\0dual-avatar-qa-css';
      },
      load(id: string) {
        if (id === '\0dual-avatar-qa-css') return 'export default {}';
        if (id.endsWith('/workshopMascot.ts')) return "export const workshopMascot = () => ['data:image/png;base64,AA==']";
        if (id.endsWith('/SchulteGridPage.tsx')) return 'export const SchulteGridPage = () => null';
      },
    },
  ],
};

test('shared FaceFrame maps consistently across Mesh and LivLiv and resets cleanly on invalid/NaN frames', async () => {
  const [{ module: mesh }, { module: livlivDriver }] = await Promise.all([
    runnerImport('./src/lib/avatar/mesh/index.ts', viteRunnerOptions),
    runnerImport('./src/lib/avatar/livliv/driver.ts', viteRunnerOptions),
  ]);

  const makeLivLivFrame = () => ({
    dt: 1 / 30,
    time: 0,
    tracked: false,
    params: {
      angleX: 0,
      angleY: 0,
      angleZ: 0,
      eyeLOpen: 1,
      eyeROpen: 1,
      eyeBallX: 0,
      eyeBallY: 0,
      mouthOpen: 0,
      smile: 0,
      breath: 0,
    },
  });

  // Subject winks left eye (eyeOpenLeft = 0.05) and turns right in image (+yaw = 18, +pitch = 10, +roll = 8)
  const frame: FaceFrame = {
    yaw: 18,
    pitch: 10,
    roll: 8,
    eyeOpenLeft: 0.05,
    eyeOpenRight: 1,
    gazeX: 0.4,
    gazeY: -0.3,
    jaw: 0.65,
    smile: 0.5,
    timestampMs: 1234,
    valid: true,
    confidence: 0.95,
  };

  // Unmirrored: subject left eye is on image-right in both renderers.
  // Mesh: eye1 (image-right) reads eyeLOpen; eye0 (image-left) reads eyeROpen.
  // LivLiv: eye_R (image-right) reads eyeROpen; eye_L (image-left) reads eyeLOpen.
  const meshUnmirrored = mesh.mapFaceFrameToMeshParameters(frame, { mirror: false, gain: 1 });
  const latest: { current: FaceFrame | null } = { current: frame };
  const driver = livlivDriver.faceDriver(latest);
  const livlivFrame = makeLivLivFrame();
  driver.update(livlivFrame);

  assert.equal(livlivFrame.tracked, true);
  assert.equal(meshUnmirrored.angleX, 18);
  assert.equal(livlivFrame.params.angleX, 18);
  assert.equal(meshUnmirrored.angleY, 10);
  assert.equal(livlivFrame.params.angleY, 10);
  // Mesh applyHead uses -P.angleZ so angleZ = -roll for CW; LivLiv rotates CW on +angleZ
  assert.equal(meshUnmirrored.angleZ, -8);
  assert.equal(livlivFrame.params.angleZ, 8);

  // Image-right eye blinks, image-left eye stays open in both engines (unmirrored)
  assert.equal(meshUnmirrored.eyeLOpen, 0);
  assert.equal(meshUnmirrored.eyeROpen, 1);
  assert.equal(livlivFrame.params.eyeROpen, 0.05);
  assert.equal(livlivFrame.params.eyeLOpen, 1);

  // Mouth opens on jaw > 0 in both engines
  assert.ok(meshUnmirrored.mouthOpen > 0.6 && meshUnmirrored.mouthOpen <= 1);
  assert.equal(livlivFrame.params.mouthOpen, 0.65);

  // Invalid / null / NaN frames must reset strictly to neutral in BOTH engines
  const invalidFrame: FaceFrame = { ...frame, valid: false };
  const nanFrame: FaceFrame = { ...frame, yaw: Number.NaN, eyeOpenLeft: Number.POSITIVE_INFINITY };

  assert.deepEqual(mesh.mapFaceFrameToMeshParameters(null), mesh.MESH_NEUTRAL_PARAMETERS);
  assert.deepEqual(mesh.mapFaceFrameToMeshParameters(invalidFrame), mesh.MESH_NEUTRAL_PARAMETERS);
  assert.deepEqual(mesh.mapFaceFrameToMeshParameters(nanFrame), mesh.MESH_NEUTRAL_PARAMETERS);

  for (const bad of [null, invalidFrame, nanFrame] as const) {
    latest.current = bad;
    const f = makeLivLivFrame();
    driver.update(f);
    assert.equal(f.tracked, false);
    assert.equal(f.params.angleX, 0);
    assert.equal(f.params.eyeLOpen, 1);
    assert.equal(f.params.eyeROpen, 1);
    assert.equal(f.params.mouthOpen, 0);
  }
});

test('Mesh folder loader rejects prototype pollution, duplicate paths, oversized files before read, and control chars', async () => {
  const { module: mesh } = await runnerImport('./src/lib/avatar/mesh/index.ts', viteRunnerOptions);
  const enc = new TextEncoder();

  // 1. Pre-read entry.size cap (> 16 MiB) fails without invoking arrayBuffer()
  let readCalled = false;
  await assert.rejects(
    () =>
      mesh.loadMeshFolderFromFileList([
        {
          name: 'huge.png',
          size: 17 * 1024 * 1024,
          webkitRelativePath: 'bad/built/base.png',
          async arrayBuffer() {
            readCalled = true;
            return new Uint8Array([1]).buffer;
          },
        },
      ]),
    /exceeds maximum size/,
  );
  assert.equal(readCalled, false, 'Oversized entry should be rejected before reading bytes');

  // 2. Duplicate normalized path rejected
  await assert.rejects(
    () =>
      mesh.loadMeshFolderFromFileList([
        {
          name: 'avatar.json',
          webkitRelativePath: 'root/avatar.json',
          async arrayBuffer() {
            return enc.encode('{}').buffer;
          },
        },
        {
          name: 'avatar.json',
          webkitRelativePath: 'root/avatar.json',
          async arrayBuffer() {
            return enc.encode('{}').buffer;
          },
        },
      ]),
    /Duplicate folder file path rejected/,
  );

  // 3. Control character / colon path rejected
  await assert.rejects(
    () =>
      mesh.loadMeshFolderFromFileList([
        {
          name: 'bad:name.json',
          webkitRelativePath: 'root/bad:name.json',
          async arrayBuffer() {
            return enc.encode('{}').buffer;
          },
        },
      ]),
    /Unsafe folder file path rejected/,
  );

  // 4. Prototype pollution key in avatar.json inside an otherwise valid bundle rejected
  const source = mesh.renderGeometricCharacterRgba(128, 128);
  const draft = mesh.createGeometricAnchorDraft(128, 128);
  const built = await mesh.buildMeshAvatarFolderFromRgba(source, draft, encodePngNode);
  try {
    const tamperedFiles = {
      ...built.bundle.files,
      'avatar.json': enc.encode('{"format":"mesh-avatar","version":1,"name":"Evil","__proto__":{"polluted":true}}'),
    };
    assert.throws(
      () => mesh.createMeshFolderBundle(tamperedFiles, 'Evil'),
      /disallowed key __proto__/,
    );
  } finally {
    built.bundle.release();
  }
});

test('StreamWorkshopCard defaults to PNG-only mode (0 active real-time avatar WebGL/RAF) with explicit mode switcher', async () => {
  const { module: { MysteryToolsPage } } = await runnerImport('./src/pages/MysteryToolsPage.tsx', viteRunnerOptions);
  const html = renderToStaticMarkup(createElement(MysteryToolsPage, { section: 'stream' }));

  // Explicit mutually exclusive mode switcher is present and defaults to "none" (original PNG mode)
  assert.match(html, /data-avatar-mode-switcher/);
  assert.match(html, /data-avatar-mode="none"/);
  assert.match(html, /仅原 PNG（关闭实时皮套）/);
  assert.match(html, /Mesh 网格皮套/);
  assert.match(html, /LivLiv 皮套/);

  // Both real-time avatar panels render in idle state by default (no auto-start WebGL2 / RAF)
  assert.match(html, /data-mesh-active="false"/);
  assert.match(html, /data-mesh-stage-idle/);
  assert.match(html, /data-livliv-panel/);
  assert.match(html, /data-livliv-active="false"/);

  // Original PNGTuber controls remain intact
  assert.match(html, /直播工坊/);
  assert.match(html, /本地面捕检测/);
});

test('MeshAvatarStage gates RAF on active live tracking and handles webglcontextlost; dual engines make zero extra device/network calls', () => {
  const stageSrc = readFileSync('src/components/avatar/MeshAvatarStage.tsx', 'utf8');
  const lifecycleSrc = readFileSync('src/components/avatar/meshWebglLifecycle.ts', 'utf8');
  assert.match(stageSrc, /createMeshStageController/);
  assert.match(lifecycleSrc, /canvas\.addEventListener\('webglcontextlost', onContextLost\)/);
  assert.match(lifecycleSrc, /event\.preventDefault\(\)/);
  assert.match(lifecycleSrc, /canvas\.removeEventListener\('webglcontextlost', onContextLost\)/);
  assert.match(stageSrc, /if \(status !== 'ready' \|\| !followLiveFace\) return;/);

  const scanTargets = [
    'src/components/StreamWorkshopCard.tsx',
    'src/components/LivLivPanel.tsx',
    ...walkFiles('src/components/avatar'),
    ...walkFiles('src/lib/avatar/mesh'),
    ...walkFiles('src/lib/avatar/livliv'),
  ];

  const disallowedCdn = new RegExp('cdn\\.|jsdelivr|unpkg', 'i');
  for (const file of scanTargets) {
    if (file.endsWith('.json') || file.endsWith('LICENSE')) continue;
    const src = readFileSync(file, 'utf8');
    assert.equal(/\bgetUserMedia\b/.test(src), false, `Unexpected getUserMedia in ${file}`);
    assert.equal(/\bnew\s+AudioContext\b/.test(src), false, `Unexpected AudioContext in ${file}`);
    assert.equal(disallowedCdn.test(src), false, `Unexpected CDN reference in ${file}`);
  }
});
