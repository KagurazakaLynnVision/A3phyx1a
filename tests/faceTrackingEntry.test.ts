import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { runnerImport } from 'vite';

const APPROVED_MODEL_SHA256 = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff';

test('直播工坊 keeps the simulated preview separate, bundles local assets, and still fails closed when assets or browser APIs are missing', async () => {
  const runnerOptions = {
    configFile: false as const,
    esbuild: { jsx: 'automatic' as const },
    plugins: [{
      name: 'no-canvas-or-unrelated-css',
      enforce: 'pre' as const,
      // This SSR assertion checks markup, not styles. Bypass CSS with a
      // virtual JS module; Vite's standalone runner has no CSS post cache.
      resolveId(source: string) {
        if (/\.css(?:$|\?)/.test(source)) return '\0face-entry-test-css';
      },
      load(id: string) {
        if (id === '\0face-entry-test-css') return 'export default {}';
        if (id.endsWith('/workshopMascot.ts')) return "export const workshopMascot = () => ['data:image/png;base64,AA==']";
        if (id.endsWith('/SchulteGridPage.tsx')) return 'export const SchulteGridPage = () => null';
      },
    }],
  };
  const { module: { MysteryToolsPage } } = await runnerImport('./src/pages/MysteryToolsPage.tsx', runnerOptions);
  const { module: mediapipe } = await runnerImport('./src/lib/avatar/tracking/mediapipe.ts', runnerOptions);

  assert.equal(mediapipe.hasLocalAssets(), true);
  assert.match(mediapipe.unavailableReason({}), /缺少 MediaPipe 引擎或模型/);

  const validPaths = {
    bundle: '/assets/vision_bundle-hash.mjs',
    loader: '/assets/vision_wasm_internal-hash.js',
    binary: '/assets/vision_wasm_internal-hash.wasm',
    scalarLoader: '/assets/vision_wasm_nosimd_internal-hash.js',
    scalarBinary: '/assets/vision_wasm_nosimd_internal-hash.wasm',
    moduleLoader: '/assets/vision_wasm_module_internal-hash.js',
    moduleBinary: '/assets/vision_wasm_module_internal-hash.wasm',
    model: '/assets/face_landmarker-hash.task',
  };
  const localOrigin = ['http:', '', '127.0.0.1:5173'].join('/');
  const localBase = `${localOrigin}/index.html`;
  const remoteCdn = ['https:', '', 'cdn.example.invalid', 'face_landmarker.task'].join('/');
  const resolved = mediapipe.resolveLocalAssetUrls(validPaths, localBase);
  assert.equal(resolved.model, `${localOrigin}/assets/face_landmarker-hash.task`);
  assert.throws(
    () => mediapipe.resolveLocalAssetUrls({ ...validPaths, model: remoteCdn }, localBase),
    /Non-local asset rejected/,
  );
  assert.throws(
    () => mediapipe.resolveLocalAssetUrls({ ...validPaths, loader: 'data:text/javascript,1' }, localBase),
    /Non-local asset rejected/,
  );

  const html = renderToStaticMarkup(createElement(MysteryToolsPage, { section: 'stream' }));
  assert.match(html, /静态预览|模拟说话预览/);
  assert.match(html, /本地面捕检测/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>打开摄像头/);
  assert.match(html, /当前环境不支持本地面捕/);
});

test('worker uses VIDEO mode, returns only controls, closes images and handles a missing face', async t => {
  const messages: unknown[] = [];
  const worker = { postMessage: (value: unknown) => messages.push(value), onmessage: async (_e: unknown) => {} };
  Object.assign(globalThis, { self: worker });
  t.after(() => { Reflect.deleteProperty(globalThis, 'self'); });
  await import('../src/lib/avatar/tracking/landmarker.worker.ts');
  const fake = `
    export const FilesetResolver = { forVisionTasks: () => ({ wasmLoaderPath: 'vision_wasm_nosimd_internal.js' }) };
    export const FaceLandmarker = {
      createFromOptions(wasm, options) {
        if (wasm.wasmBinaryPath !== 'scalar.wasm' || options.runningMode !== 'VIDEO' ||
            !options.outputFaceBlendshapes || !options.outputFacialTransformationMatrixes ||
            options.numFaces !== 1 || options.baseOptions.modelAssetPath !== 'model.task') throw new Error();
        return {
          detectForVideo(image, ms) {
            if (ms === 300) throw new Error();
            return {
              faceLandmarks: ms === 100 ? [[{}]] : [],
              facialTransformationMatrixes: [{ data: [1] }],
              faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 0.4 }] }]
            };
          },
          close() {}
        };
      }
    };
  `;
  await worker.onmessage({ data: { urls: {
    bundle: 'data:text/javascript,' + encodeURIComponent(fake), scalarBinary: 'scalar.wasm', model: 'model.task',
  } } });
  const image = { close: t.mock.fn() };
  for (const timestampMs of [100, 200, 300]) await worker.onmessage({ data: { image, timestampMs } });
  assert.equal(image.close.mock.callCount(), 3);
  assert.deepEqual(messages, [
    { ready: true },
    { result: { matrix: [1], categories: [{ categoryName: 'jawOpen', score: 0.4 }] } },
    { result: null },
    { error: true },
  ]);
});

test('worker selects module WASM in module-worker scope and cleans up globals on init failure', async t => {
  const messages: unknown[] = [];
  const worker: Record<string, unknown> = {
    postMessage: (value: unknown) => messages.push(value),
    onmessage: async (_e: unknown) => {},
  };
  Object.assign(globalThis, {
    self: worker,
    importScripts: () => { throw new TypeError('Module scripts do not support importScripts'); },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'self');
    Reflect.deleteProperty(globalThis, 'importScripts');
  });
  await import(`../src/lib/avatar/tracking/landmarker.worker.ts?module-test=${Date.now()}`);

  const moduleOk = `
    export const FilesetResolver = { forVisionTasks: () => ({ wasmLoaderPath: './vision_wasm_internal.js' }) };
    export const FaceLandmarker = {
      createFromOptions(wasm) {
        if (wasm.wasmLoaderPath !== 'module.js' || wasm.wasmBinaryPath !== 'module.wasm') {
          throw new Error('Expected module WASM fileset');
        }
        return { detectForVideo: () => ({ faceLandmarks: [], facialTransformationMatrixes: [], faceBlendshapes: [] }), close() {} };
      }
    };
  `;
  const onmessage = worker.onmessage as (event: { data: unknown }) => Promise<void>;
  await onmessage({
    data: {
      urls: {
        bundle: 'data:text/javascript,' + encodeURIComponent(moduleOk),
        loader: 'classic.js',
        binary: 'classic.wasm',
        scalarLoader: 'scalar.js',
        scalarBinary: 'scalar.wasm',
        moduleLoader: 'module.js',
        moduleBinary: 'module.wasm',
        model: 'model.task',
      },
    },
  });
  assert.deepEqual(messages, [{ ready: true }]);

  const initFail = `
    export const FilesetResolver = { forVisionTasks: () => ({ wasmLoaderPath: './vision_wasm_internal.js' }) };
    export const FaceLandmarker = {
      createFromOptions() {
        self.ModuleFactory = () => {};
        self.Module = { dirty: true };
        throw new Error('Simulated WASM init failure');
      }
    };
  `;
  await onmessage({
    data: {
      urls: {
        bundle: 'data:text/javascript,' + encodeURIComponent(initFail),
        moduleLoader: 'module.js',
        moduleBinary: 'module.wasm',
        model: 'model.task',
      },
    },
  });
  assert.equal(worker.ModuleFactory, undefined);
  assert.equal(worker.Module, undefined);

  const image = { close: t.mock.fn() };
  await onmessage({ data: { image, timestampMs: 400 } });
  assert.equal(image.close.mock.callCount(), 1);
  assert.deepEqual(messages, [{ ready: true }, { error: true }, { error: true }]);
});

test('approved local MediaPipe model and SDK/WASM assets pass SHA256 and zero-CDN integrity checks', () => {
  const modelBytes = readFileSync('src/lib/avatar/tracking/vendor/float16/1/face_landmarker.task');
  const actualSha = createHash('sha256').update(modelBytes).digest('hex');
  assert.equal(actualSha, APPROVED_MODEL_SHA256);

  const pkg = JSON.parse(readFileSync('node_modules/@mediapipe/tasks-vision/package.json', 'utf8'));
  assert.equal(pkg.version, '0.10.35');
  assert.equal(pkg.license, 'Apache-2.0');

  const bundleText = readFileSync('node_modules/@mediapipe/tasks-vision/vision_bundle.mjs', 'utf8');
  assert.equal(bundleText.includes('cdn.jsdelivr'), false);
  assert.equal(bundleText.includes('storage.googleapis'), false);

  for (const rel of [
    'wasm/vision_wasm_internal.js',
    'wasm/vision_wasm_internal.wasm',
    'wasm/vision_wasm_nosimd_internal.js',
    'wasm/vision_wasm_nosimd_internal.wasm',
    'wasm/vision_wasm_module_internal.js',
    'wasm/vision_wasm_module_internal.wasm',
  ]) {
    const bytes = readFileSync(`node_modules/@mediapipe/tasks-vision/${rel}`);
    assert.ok(bytes.byteLength > 100_000, `Expected non-empty official asset: ${rel}`);
  }
});
