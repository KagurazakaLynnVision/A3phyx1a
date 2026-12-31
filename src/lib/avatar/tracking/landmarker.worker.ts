import type { Detection } from './faceFrame.ts';
import type { ModelPaths } from './mediapipe.ts';

type Request = { urls: ModelPaths } | { image: ImageBitmap; timestampMs: number };
type Landmarker = {
  detectForVideo(image: ImageBitmap, timestampMs: number): {
    faceLandmarks: unknown[][];
    facialTransformationMatrixes: { data: number[] }[];
    faceBlendshapes: { categories: NonNullable<Detection>['categories'] }[];
  };
  close(): void;
};

type WasmFileset = {
  wasmLoaderPath: string;
  wasmBinaryPath: string;
};

declare const importScripts: ((...urls: string[]) => void) | undefined;

let model: Landmarker | undefined;

function isModuleWorkerScope(): boolean {
  if (typeof importScripts !== 'function') return false;
  try {
    // Zero-argument importScripts() is a no-op in classic workers and throws TypeError in module workers.
    importScripts();
    return false;
  } catch {
    return true;
  }
}

function assertLocalWorkerUrls(urls: Partial<ModelPaths>): void {
  if (typeof location === 'undefined' || !location.origin || location.origin === 'null') return;
  for (const value of Object.values(urls)) {
    if (!value) continue;
    const resolved = new URL(value, location.href);
    if (resolved.origin !== location.origin || resolved.protocol !== location.protocol) {
      throw new Error('Non-local asset rejected in worker');
    }
  }
}

function selectWasmFileset(u: ModelPaths, simd: boolean, moduleWorker: boolean): WasmFileset {
  if (moduleWorker) {
    if (!simd) throw new Error('Module worker requires WebAssembly SIMD');
    if (!u.moduleLoader || !u.moduleBinary) throw new Error('Missing module WASM assets');
    return { wasmLoaderPath: u.moduleLoader, wasmBinaryPath: u.moduleBinary };
  }
  return {
    wasmLoaderPath: simd ? u.loader : u.scalarLoader,
    wasmBinaryPath: simd ? u.binary : u.scalarBinary,
  };
}

function cleanupWorkerState(): void {
  const current = model;
  model = undefined;
  if (current) {
    try {
      current.close();
    } catch {
      // Ignore secondary cleanup errors so failure notifications still complete.
    }
  }
  // Clear Emscripten globals that @mediapipe/tasks-vision may leave behind on aborted init.
  const scope = self as unknown as { ModuleFactory?: unknown; Module?: unknown };
  scope.ModuleFactory = undefined;
  scope.Module = undefined;
}

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    if ('urls' in data) {
      cleanupWorkerState();
      const u = data.urls;
      assertLocalWorkerUrls(u);
      const { FaceLandmarker, FilesetResolver } = await import(/* @vite-ignore */ u.bundle);
      // Use the public resolver for SIMD feature detection only; Vite hashes the actual local files.
      const files = await FilesetResolver.forVisionTasks('.');
      const simd = !files.wasmLoaderPath.includes('nosimd');
      const moduleWorker = isModuleWorkerScope();
      const wasmFileset = selectWasmFileset(u, simd, moduleWorker);
      model = await FaceLandmarker.createFromOptions(wasmFileset, {
        baseOptions: { modelAssetPath: u.model, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numFaces: 1,
        minFaceDetectionConfidence: 0.5,
        minFacePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      });
      self.postMessage({ ready: true });
      return;
    }
    if (!model) throw new Error('Face landmarker not initialized');
    const face = model.detectForVideo(data.image, data.timestampMs);
    const matrix = face.facialTransformationMatrixes[0]?.data;
    const categories = face.faceBlendshapes[0]?.categories;
    const result: Detection = face.faceLandmarks[0]?.length && matrix && categories
      ? { matrix, categories } : null;
    self.postMessage({ result });
  } catch {
    cleanupWorkerState();
    self.postMessage({ error: true });
  } finally {
    if ('image' in data) data.image.close();
  }
};
