// WebGL2 canvas ownership & instance-generation lifecycle controller for MeshAvatarStage.
// Separates per-effect instance generation from per-canvas WebGL2 context ownership so that:
// - React StrictMode double-mount and same-canvas bundle replacements safely reuse the context.
// - Cleanup checks ownership token, active owner, DOM detachment, and existing context in a microtask
//   before calling WEBGL_lose_context.loseContext() (never calling canvas.getContext() during cleanup).
// - Late async creations or context-lost-during-creation instances self-destruct and trigger final release.

export interface WebGLLoseContextExtensionLike {
  loseContext(): void;
  restoreContext?(): void;
}

export interface WebGLContextLike {
  isContextLost?: () => boolean;
  getExtension?: (name: string) => unknown;
}

export interface MeshCanvasLike {
  isConnected: boolean;
  getContext: (...args: any[]) => unknown;
  addEventListener: (type: string, listener: (event: Event) => void) => void;
  removeEventListener: (type: string, listener: (event: Event) => void) => void;
}

export interface MeshAvatarResourceLike {
  destroy(): void;
  setAutoIdle(on: boolean): void;
  setAutoMotion(on: boolean): void;
  setParameters(
    values: Record<string, number>,
    weight?: number,
    weights?: Record<string, number> | null,
  ): void;
  getParameters(): Record<string, number>;
  advance(seconds: number, fps?: number): void;
  getWebGLContext?: () => WebGLContextLike | null;
}

export type MeshStageStatus = 'idle' | 'loading' | 'ready' | 'error';

export type MicrotaskScheduler = (fn: () => void) => void;

export const CONTEXT_LOST_ERROR_MESSAGE =
  'WebGL2 上下文已中断，请点击「重建网格分层」或重新开启预览。';

interface CanvasOwnershipRecord {
  token: number;
  activeOwnerToken: number | null;
  existingContext: WebGLContextLike | null;
  observerInstalled: boolean;
}

const canvasOwnershipMap = new WeakMap<MeshCanvasLike, CanvasOwnershipRecord>();

function getOrCreateOwnershipRecord(canvas: MeshCanvasLike): CanvasOwnershipRecord {
  let record = canvasOwnershipMap.get(canvas);
  if (!record) {
    record = {
      token: 0,
      activeOwnerToken: null,
      existingContext: null,
      observerInstalled: false,
    };
    canvasOwnershipMap.set(canvas, record);
  }
  return record;
}

/**
 * Observes canvas.getContext('webgl2', ...) transparently so we know the existing WebGL2 context
 * if and only if one was actually created. Cleanup NEVER calls canvas.getContext().
 */
function installCanvasContextObserver(
  canvas: MeshCanvasLike,
  record: CanvasOwnershipRecord,
): void {
  if (record.observerInstalled) return;
  const rawGetContext = canvas.getContext;
  if (typeof rawGetContext !== 'function') return;

  try {
    const wrappedGetContext = function (this: unknown, contextId: string, ...rest: unknown[]) {
      const ctx = rawGetContext.apply(this, [contextId, ...rest]);
      if (contextId === 'webgl2' && ctx && typeof ctx === 'object') {
        record.existingContext = ctx as WebGLContextLike;
      }
      return ctx;
    };
    Object.defineProperty(canvas, 'getContext', {
      value: wrappedGetContext,
      configurable: true,
      writable: true,
    });
    record.observerInstalled = true;
  } catch {
    // Non-configurable canvas mock; optional avatar.getWebGLContext() still provides a fallback.
  }
}

export function recordCanvasWebGLContext(
  canvas: MeshCanvasLike,
  ctx: WebGLContextLike | null | undefined,
): void {
  if (!ctx || typeof ctx !== 'object') return;
  const record = getOrCreateOwnershipRecord(canvas);
  record.existingContext = ctx;
}

export function getRecordedCanvasWebGLContext(canvas: MeshCanvasLike): WebGLContextLike | null {
  return canvasOwnershipMap.get(canvas)?.existingContext ?? null;
}

export function loseExistingWebGLContext(gl: WebGLContextLike | null | undefined): boolean {
  if (!gl) return false;
  try {
    if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
      return false;
    }
    if (typeof gl.getExtension !== 'function') {
      return false;
    }
    const ext = gl.getExtension('WEBGL_lose_context') as
      | WebGLLoseContextExtensionLike
      | null
      | undefined;
    if (!ext || typeof ext.loseContext !== 'function') {
      return false;
    }
    ext.loseContext();
    return true;
  } catch {
    return false;
  }
}

export function acquireCanvasOwnership(canvas: MeshCanvasLike): number {
  const record = getOrCreateOwnershipRecord(canvas);
  installCanvasContextObserver(canvas, record);
  record.token += 1;
  record.activeOwnerToken = record.token;
  return record.token;
}

function scheduleCanvasReleaseCheck(
  canvas: MeshCanvasLike,
  expectedToken: number,
  scheduleMicrotask: MicrotaskScheduler = queueMicrotask,
): void {
  scheduleMicrotask(() => {
    const record = canvasOwnershipMap.get(canvas);
    if (!record) return;
    if (record.token !== expectedToken) return;
    if (record.activeOwnerToken !== null) return;
    if (canvas.isConnected) return;
    if (!record.existingContext) return;
    loseExistingWebGLContext(record.existingContext);
  });
}

export function releaseCanvasOwnership(
  canvas: MeshCanvasLike,
  token: number,
  scheduleMicrotask: MicrotaskScheduler = queueMicrotask,
): void {
  const record = canvasOwnershipMap.get(canvas);
  if (!record) return;
  if (record.activeOwnerToken === token) {
    record.activeOwnerToken = null;
  }
  scheduleCanvasReleaseCheck(canvas, token, scheduleMicrotask);
}

/**
 * Handles final unmount when bundle was already null before the canvas detached from DOM.
 * Does nothing if no context was ever created on this canvas.
 */
export function scheduleCanvasUnmountRelease(
  canvas: MeshCanvasLike,
  scheduleMicrotask: MicrotaskScheduler = queueMicrotask,
): void {
  const record = canvasOwnershipMap.get(canvas);
  if (!record) return;
  const expectedToken = record.token;
  scheduleCanvasReleaseCheck(canvas, expectedToken, scheduleMicrotask);
}

function scheduleLateSettlementRelease(
  canvas: MeshCanvasLike,
  scheduleMicrotask: MicrotaskScheduler = queueMicrotask,
): void {
  const record = canvasOwnershipMap.get(canvas);
  if (!record) return;
  const snapshotToken = record.token;
  scheduleCanvasReleaseCheck(canvas, snapshotToken, scheduleMicrotask);
}

export interface MeshStageLifecycleCallbacks<
  TAvatar extends MeshAvatarResourceLike = MeshAvatarResourceLike,
> {
  onStatusChange: (status: MeshStageStatus) => void;
  onErrorMessageChange: (message: string) => void;
  onAvatarChange: (avatar: TAvatar | null) => void;
  onReady?: (avatar: TAvatar) => void;
}

export interface MeshStageController<
  TAvatar extends MeshAvatarResourceLike = MeshAvatarResourceLike,
> {
  mountBundle(
    canvas: MeshCanvasLike,
    createAvatar: (canvas: MeshCanvasLike) => Promise<TAvatar>,
  ): () => void;
  unmountCanvas(canvas: MeshCanvasLike): void;
  getGeneration(): number;
  getActiveAvatar(): TAvatar | null;
}

export function createMeshStageController<
  TAvatar extends MeshAvatarResourceLike = MeshAvatarResourceLike,
>(
  callbacks: MeshStageLifecycleCallbacks<TAvatar>,
  scheduleMicrotask: MicrotaskScheduler = queueMicrotask,
): MeshStageController<TAvatar> {
  let generation = 0;
  let activeAvatar: TAvatar | null = null;

  return {
    mountBundle(canvas, createAvatar) {
      generation += 1;
      const gen = generation;
      const ownerToken = acquireCanvasOwnership(canvas);
      let disposed = false;
      let instance: TAvatar | null = null;

      const isCurrent = () => !disposed && generation === gen;

      callbacks.onStatusChange('loading');
      callbacks.onErrorMessageChange('');

      const onContextLost = (event: Event) => {
        if (typeof event?.preventDefault === 'function') {
          event.preventDefault();
        }
        if (!isCurrent()) return;
        // Invalidate this generation so any in-flight creation self-destructs on settlement.
        disposed = true;
        generation += 1;
        if (instance) {
          instance.destroy();
          if (activeAvatar === instance) {
            activeAvatar = null;
            callbacks.onAvatarChange(null);
          }
          instance = null;
        }
        callbacks.onStatusChange('error');
        callbacks.onErrorMessageChange(CONTEXT_LOST_ERROR_MESSAGE);
      };
      canvas.addEventListener('webglcontextlost', onContextLost);

      void (async () => {
        try {
          const avatar = await createAvatar(canvas);
          if (typeof avatar.getWebGLContext === 'function') {
            recordCanvasWebGLContext(canvas, avatar.getWebGLContext());
          }
          if (!isCurrent()) {
            avatar.destroy();
            scheduleLateSettlementRelease(canvas, scheduleMicrotask);
            return;
          }
          avatar.setAutoIdle(false);
          avatar.setAutoMotion(false);
          instance = avatar;
          activeAvatar = avatar;
          callbacks.onAvatarChange(avatar);
          callbacks.onStatusChange('ready');
          callbacks.onReady?.(avatar);
        } catch (err) {
          if (isCurrent()) {
            callbacks.onStatusChange('error');
            callbacks.onErrorMessageChange(err instanceof Error ? err.message : String(err));
          } else {
            scheduleLateSettlementRelease(canvas, scheduleMicrotask);
          }
        }
      })();

      return () => {
        disposed = true;
        if (generation === gen) {
          generation += 1;
        }
        canvas.removeEventListener('webglcontextlost', onContextLost);
        if (instance) {
          instance.destroy();
          if (activeAvatar === instance) {
            activeAvatar = null;
            callbacks.onAvatarChange(null);
          }
          instance = null;
        }
        releaseCanvasOwnership(canvas, ownerToken, scheduleMicrotask);
      };
    },

    unmountCanvas(canvas) {
      scheduleCanvasUnmountRelease(canvas, scheduleMicrotask);
    },

    getGeneration() {
      return generation;
    },

    getActiveAvatar() {
      return activeAvatar;
    },
  };
}
