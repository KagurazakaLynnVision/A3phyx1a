import bundleUrl from '@mediapipe/tasks-vision?url&no-inline';
import loaderUrl from '@mediapipe/tasks-vision/vision_wasm_internal.js?url&no-inline';
import binaryUrl from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url&no-inline';
import scalarLoaderUrl from '@mediapipe/tasks-vision/vision_wasm_nosimd_internal.js?url&no-inline';
import scalarBinaryUrl from '@mediapipe/tasks-vision/vision_wasm_nosimd_internal.wasm?url&no-inline';
import moduleLoaderUrl from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url&no-inline';
import moduleBinaryUrl from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url&no-inline';
import type { Detection } from './faceFrame.ts';
import type { FaceModel } from './faceTracker.ts';

// Vite emits hashed local files from the installed official @mediapipe/tasks-vision 0.10.35 package
// and the approved local model. An incomplete distribution stays disabled (fail-closed).
const modelAssets = import.meta.glob<string>(
  './vendor/float16/1/face_landmarker.task',
  { eager: true, import: 'default', query: '?url&no-inline' },
);

const paths = {
  bundle: bundleUrl,
  loader: loaderUrl,
  binary: binaryUrl,
  scalarLoader: scalarLoaderUrl,
  scalarBinary: scalarBinaryUrl,
  moduleLoader: moduleLoaderUrl,
  moduleBinary: moduleBinaryUrl,
  model: modelAssets['./vendor/float16/1/face_landmarker.task'],
};
export type ModelPaths = typeof paths;

const REQUIRED_ASSET_KEYS: readonly (keyof ModelPaths)[] = [
  'bundle',
  'loader',
  'binary',
  'scalarLoader',
  'scalarBinary',
  'moduleLoader',
  'moduleBinary',
  'model',
];

export function hasLocalAssets(assetPaths: Partial<ModelPaths> = paths): boolean {
  return REQUIRED_ASSET_KEYS.every(key => typeof assetPaths[key] === 'string' && assetPaths[key].length > 0);
}

export function resolveLocalAssetUrls(assetPaths: ModelPaths, baseHref: string): ModelPaths {
  const base = new URL(baseHref);
  const resolved = { ...assetPaths };
  for (const key of REQUIRED_ASSET_KEYS) {
    const raw = assetPaths[key];
    if (typeof raw !== 'string' || !raw) throw new Error(`Missing local asset: ${key}`);
    const url = new URL(raw, base);
    if (url.origin !== base.origin || url.protocol !== base.protocol) {
      throw new Error(`Non-local asset rejected: ${key}`);
    }
    resolved[key] = url.href;
  }
  return resolved;
}

export function unavailableReason(assetPaths: Partial<ModelPaths> = paths) {
  if (!hasLocalAssets(assetPaths)) return '本地面捕不可用，缺少 MediaPipe 引擎或模型。';
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' ||
      typeof createImageBitmap === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return '当前环境不支持本地面捕。';
  }
  return '';
}

export async function loadLocalModel(signal: AbortSignal): Promise<FaceModel> {
  if (unavailableReason() || signal.aborted) throw new Error('Face tracking unavailable');
  const urls = resolveLocalAssetUrls(paths, location.href);

  // Classic worker by default (supports SIMD + no-SIMD classic WASM via importScripts).
  // landmarker.worker.ts also detects module workers and switches to vision_wasm_module_internal.
  const worker = new Worker(new URL('./landmarker.worker.ts', import.meta.url));
  let rejectPending: ((e: Error) => void) | undefined;
  let closed = false;
  function close(reason?: Error) {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', onAbort);
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate(); // Also destroys the WASM heap if creation/detection is still blocked.
    rejectPending?.(reason ?? new Error('Face worker stopped'));
    rejectPending = undefined;
  }
  const onAbort = () => close();
  signal.addEventListener('abort', onAbort);
  worker.onerror = () => close(new Error('Face worker runtime error'));
  worker.onmessageerror = () => close(new Error('Face worker message error'));

  function send<T>(data: object, transfer: Transferable[] = []) {
    if (closed) return Promise.reject(new Error('Face worker stopped'));
    if (rejectPending) return Promise.reject(new Error('Face worker busy'));
    return new Promise<T>((resolve, reject) => {
      rejectPending = reject;
      worker.onmessage = event => {
        if (!event.data || event.data.error) {
          return close(new Error(event.data?.message || 'Face worker failed'));
        }
        rejectPending = undefined;
        resolve(event.data.result);
      };
      try {
        worker.postMessage(data, transfer);
      } catch (error) {
        close(error instanceof Error ? error : new Error('Face worker postMessage failed'));
      }
    });
  }
  try {
    await send({ urls });
  } catch (error) {
    close(error instanceof Error ? error : new Error('Face worker initialization failed'));
    throw error;
  }
  return {
    close: () => close(),
    async detect(video, timestampMs) {
      const image = await createImageBitmap(video);
      if (closed) {
        image.close();
        throw new Error('Face worker stopped');
      }
      try {
        return await send<Detection>({ image, timestampMs }, [image]);
      } finally {
        image.close();
      }
    },
  };
}
