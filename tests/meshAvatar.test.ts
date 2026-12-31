import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { runnerImport } from 'vite';

import type { FaceFrame } from '../src/lib/avatar/tracking/faceFrame.ts';

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

// Minimal spec-compliant RGBA PNG encoder using Node built-in zlib (zero third-party deps).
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
    raw[y * (stride + 1)] = 0; // filter None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width, false);
  view.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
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
      name: 'mesh-test-stubs',
      enforce: 'pre' as const,
      resolveId(source: string) {
        if (/\.css(?:$|\?)/.test(source)) return '\0mesh-test-css';
      },
      load(id: string) {
        if (id === '\0mesh-test-css') return 'export default {}';
        if (id.endsWith('/workshopMascot.ts')) return "export const workshopMascot = () => ['data:image/png;base64,AA==']";
        if (id.endsWith('/SchulteGridPage.tsx')) return 'export const SchulteGridPage = () => null';
      },
    },
  ],
};

test('vendored mesh-avatar@0.11.1 runtime matches UPSTREAM-MANIFEST SHA-256 and has zero fflate/mic/camera/CDN references', () => {
  const runtimeRoot = 'src/lib/avatar/mesh/runtime';
  const manifest = JSON.parse(readFileSync(join(runtimeRoot, 'UPSTREAM-MANIFEST.json'), 'utf8'));
  assert.equal(manifest.repo, 'shinshin86/mesh-avatar-studio');
  assert.equal(manifest.version, '0.11.1');
  assert.equal(manifest.commit, '9612f5d69886b728890de14fa06c359124922a14');
  assert.equal(manifest.license, 'MIT');
  assert.equal(manifest.files.length, 33);

  for (const entry of manifest.files) {
    const bytes = readFileSync(join(runtimeRoot, entry.localPath));
    assert.equal(bytes.byteLength, entry.localPatch?.bytes ?? entry.bytes, `Byte size mismatch for ${entry.localPath}`);
    const actualSha = createHash('sha256').update(bytes).digest('hex');
    assert.equal(actualSha, entry.localPatch?.sha256 ?? entry.sha256, `SHA-256 mismatch for ${entry.localPath}`);
    if (entry.localPatch) assert.match(entry.localPatch.reason, /Apex Studio/);
  }

  const licenseText = readFileSync(join(runtimeRoot, 'LICENSE'), 'utf8');
  assert.match(licenseText, /MIT License/);
  assert.match(licenseText, /Copyright \(c\) 2026 Yuki Shindo/);

  // Scan all files under src/lib/avatar/mesh and src/components/avatar for disallowed APIs or fflate imports.
  const meshFiles = [...walkFiles('src/lib/avatar/mesh'), ...walkFiles('src/components/avatar')];
  for (const file of meshFiles) {
    if (file.endsWith('.json') || file.endsWith('LICENSE')) continue;
    const text = readFileSync(file, 'utf8');
    assert.equal(/\bfrom\s+['"]fflate['"]/.test(text), false, `Unexpected fflate import in ${file}`);
    assert.equal(/\bgetUserMedia\b/.test(text), false, `Unexpected camera/mic call in ${file}`);
    assert.equal(/\bnew\s+AudioContext\b/.test(text), false, `Unexpected AudioContext in ${file}`);
    assert.equal(/https?:\/\/cdn\.|jsdelivr|unpkg\.com/.test(text), false, `Unexpected CDN URL in ${file}`);
  }
});

test('single-image skinning builds an official validateAvatarFiles-passing folder bundle with real eye inpainting and hairmask', async () => {
  const { module: mesh } = await runnerImport('./src/lib/avatar/mesh/index.ts', viteRunnerOptions);

  const source = mesh.renderGeometricCharacterRgba(256, 256);
  const draft = mesh.createGeometricAnchorDraft(256, 256);
  const built = await mesh.buildMeshAvatarFolderFromRgba(source, draft, encodePngNode);

  try {
    // Official validator returns 0 errors
    assert.deepEqual(mesh.validateAvatarFiles(built.bundle.files), []);
    assert.deepEqual(mesh.validateRig(built.rig), []);
    assert.equal(built.bundle.manifest.format, 'mesh-avatar');
    assert.equal(built.bundle.manifest.version, 1);

    // Verify all required official v1 files exist and PNGs have valid headers
    const expectedFiles = [
      'avatar.json',
      'rig.json',
      'source.png',
      'built/layers.json',
      'built/base.png',
      'built/hairmask.png',
      'built/eye0_ball.png',
      'built/eye0_low.png',
      'built/eye0_crease.png',
      'built/eye0_lash.png',
      'built/eye1_ball.png',
      'built/eye1_low.png',
      'built/eye1_crease.png',
      'built/eye1_lash.png',
    ];
    for (const rel of expectedFiles) {
      const bytes = built.bundle.files[rel];
      assert.ok(bytes instanceof Uint8Array && bytes.byteLength > 0, `Missing ${rel}`);
      if (rel.endsWith('.png')) {
        assert.deepEqual(bytes.subarray(0, 8), PNG_SIG, `Invalid PNG header for ${rel}`);
      }
    }

    // Verify eye curves match official 24-sample constraints (top <= bot, corners meet)
    for (const eye of built.rig.eyes) {
      assert.equal(eye.top.length, 24);
      assert.equal(eye.bot.length, 24);
      assert.ok(eye.x0 < eye.x1);
      assert.equal(eye.top[0], eye.bot[0]);
      assert.equal(eye.top[23], eye.bot[23]);
      for (let i = 0; i < 24; i++) assert.ok(eye.top[i] <= eye.bot[i]);
    }

    // Verify eye center in base.png was genuinely inpainted (sclera/iris replaced with skin tone)
    const ex = Math.round(draft.eyeRight.cx);
    const ey = Math.round(draft.eyeRight.cy);
    const idx = (ey * source.width + ex) * 4;
    const origDelta =
      Math.abs(source.data[idx] - built.previewLayers.base.data[idx]) +
      Math.abs(source.data[idx + 1] - built.previewLayers.base.data[idx + 1]) +
      Math.abs(source.data[idx + 2] - built.previewLayers.base.data[idx + 2]);
    assert.ok(origDelta > 80, `Expected eye center in base.png to be inpainted (delta=${origDelta})`);

    // Verify hairmask.png marks hair crown (>0) and excludes nose/cheek center (0)
    const crownIdx = (Math.round(draft.head.cy - draft.head.ry * 0.9) * source.width + Math.round(draft.head.cx)) * 4;
    const centerIdx = (Math.round(draft.head.cy + draft.head.ry * 0.25) * source.width + Math.round(draft.head.cx)) * 4;
    assert.ok(built.previewLayers.hairmask.data[crownIdx] > 100, 'Expected non-zero red channel in hair crown');
    assert.equal(built.previewLayers.hairmask.data[centerIdx], 0, 'Expected zero red channel in face skin center');

    // Verify official archive asset store serves layers.json and base.png with zero fetch()
    const store = mesh.getArchiveAssets(built.bundle.assets);
    assert.ok(store, 'Expected registerArchiveAssets store on bundle.assets');
    assert.equal(store.has('layers.json'), true);
    assert.equal(store.has('base.png'), true);
    const layersMeta = store.readJson('layers.json') as { size: number[] };
    assert.deepEqual(layersMeta.size, [256, 256]);
    assert.deepEqual(store.readBytes('base.png').subarray(0, 8), PNG_SIG);
  } finally {
    built.bundle.release();
  }
});

test('folder export/reload round-trip succeeds for official folders and fails closed on path traversal or missing files', async () => {
  const { module: mesh } = await runnerImport('./src/lib/avatar/mesh/index.ts', viteRunnerOptions);

  const source = mesh.renderGeometricCharacterRgba(256, 256);
  const draft = mesh.createGeometricAnchorDraft(256, 256);
  const built = await mesh.buildMeshAvatarFolderFromRgba(source, draft, encodePngNode);

  // Export to an in-memory DirectoryHandleLike mock
  const writtenMap = new Map<string, Uint8Array>();
  const makeDir = (prefix: string): unknown => ({
    async getDirectoryHandle(name: string) {
      return makeDir(prefix ? `${prefix}/${name}` : name);
    },
    async getFileHandle(name: string) {
      const key = prefix ? `${prefix}/${name}` : name;
      return {
        async createWritable() {
          return {
            async write(data: Uint8Array) {
              writtenMap.set(key, new Uint8Array(data));
            },
            async close() {},
          };
        },
      };
    },
  });

  const writtenPaths = await mesh.exportMeshFolderToDirectory(built.bundle, makeDir('') as never);
  assert.equal(writtenPaths.length, built.bundle.fileList.length);
  built.bundle.release();

  // Reload from simulated webkitdirectory FileList with a root folder prefix + .DS_Store noise
  const fileEntries = [
    ...Array.from(writtenMap.entries()).map(([rel, bytes]) => ({
      name: rel.split('/').at(-1)!,
      webkitRelativePath: `exported-avatar/${rel}`,
      async arrayBuffer() {
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      },
    })),
    {
      name: '.DS_Store',
      webkitRelativePath: 'exported-avatar/.DS_Store',
      async arrayBuffer() {
        return new Uint8Array([1, 2, 3]).buffer;
      },
    },
  ];

  const reloaded = await mesh.loadMeshFolderFromFileList(fileEntries);
  assert.equal(reloaded.manifest.name, draft.name);
  assert.equal(reloaded.rig.image.width, 256);
  assert.equal(reloaded.fileList.includes('.DS_Store'), false);

  const store = mesh.getArchiveAssets(reloaded.assets);
  assert.ok(store?.has('eye0_lash.png'));
  reloaded.release();
  assert.throws(() => store?.readBytes('base.png'), /released/);

  // Fail closed on path traversal
  await assert.rejects(
    () =>
      mesh.loadMeshFolderFromFileList([
        {
          name: 'evil.png',
          webkitRelativePath: 'exported-avatar/../../evil.png',
          async arrayBuffer() {
            return new Uint8Array([1]).buffer;
          },
        },
      ]),
    /Unsafe folder file path rejected/,
  );

  // Fail closed on missing required built/base.png
  const incompleteEntries = fileEntries.filter(e => !e.webkitRelativePath.endsWith('built/base.png'));
  await assert.rejects(() => mesh.loadMeshFolderFromFileList(incompleteEntries), /built\/base\.png: missing file/);
});

test('FaceFrame maps to official mesh-avatar setParameters for blink, head turn, gaze, and mouth open', async () => {
  const { module: mesh } = await runnerImport('./src/lib/avatar/mesh/index.ts', viteRunnerOptions);

  const frame: FaceFrame = {
    yaw: 20,
    pitch: 12,
    roll: 10,
    eyeOpenLeft: 0.05, // subject left eye blinking
    eyeOpenRight: 1,
    gazeX: 0.5,
    gazeY: 0.4,
    jaw: 0.7,
    smile: 0.6,
    timestampMs: 2000,
    valid: true,
    confidence: 1,
  };

  const mirrored = mesh.mapFaceFrameToMeshParameters(frame, { mirror: true, gain: 1 });
  assert.equal(mirrored.angleX, -20);
  assert.equal(mirrored.angleY, 12);
  assert.equal(mirrored.angleZ, 10);
  // Mirrored: subject left eye (blinking) -> eyeROpen (image-left eye0)
  assert.equal(mirrored.eyeROpen, 0);
  assert.equal(mirrored.eyeLOpen, 1);
  assert.equal(mirrored.gazeX, -0.5);
  assert.equal(mirrored.gazeY, 0.4);
  assert.ok(mirrored.mouthOpen > 0.7 && mirrored.mouthOpen <= 1);
  assert.ok(mirrored.mouthForm < 0); // smile widens mouth toward "i"

  const unmirrored = mesh.mapFaceFrameToMeshParameters(frame, { mirror: false, gain: 1 });
  assert.equal(unmirrored.angleX, 20);
  assert.equal(unmirrored.angleZ, -10);
  assert.equal(unmirrored.eyeLOpen, 0);
  assert.equal(unmirrored.eyeROpen, 1);

  // Clamps extreme values to official PARAMS bounds
  const extreme = mesh.mapFaceFrameToMeshParameters(
    { ...frame, yaw: 90, pitch: -90, roll: 90, jaw: 5, smile: 5 },
    { mirror: true, gain: 2 },
  );
  assert.equal(extreme.angleX, -30);
  assert.equal(extreme.angleY, -30);
  assert.equal(extreme.angleZ, 30);
  assert.equal(extreme.mouthOpen, 1);
  assert.equal(extreme.blush, 0.4);
});

test('MeshAvatarStudioPanel renders SSR-safely inside 直播工坊 without regressing FaceTrackingPanel', async () => {
  const { module: { MysteryToolsPage } } = await runnerImport('./src/pages/MysteryToolsPage.tsx', viteRunnerOptions);
  const html = renderToStaticMarkup(createElement(MysteryToolsPage, { section: 'stream' }));
  assert.match(html, /本地面捕检测/);
  assert.match(html, /Mesh Avatar Studio · 单图制皮与 WebGL2 网格引擎/);
  assert.match(html, /data-mesh-studio-panel/);
  assert.match(html, /导出官方文件夹/);
  assert.match(html, /重载官方文件夹/);
  assert.match(html, /fflate@0\.8\.3/);
});
