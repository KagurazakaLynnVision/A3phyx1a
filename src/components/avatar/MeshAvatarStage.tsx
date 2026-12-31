import { useEffect, useRef, useState, type RefObject } from 'react';
import type { FaceFrame } from '../../lib/avatar/tracking/faceFrame';
import {
  clampMeshParameters,
  createMeshAvatar,
  mapFaceFrameToMeshParameters,
  type MeshAvatar,
  type MeshAvatarFolderBundle,
} from '../../lib/avatar/mesh';
import {
  createMeshStageController,
  scheduleCanvasUnmountRelease,
  type MeshAvatarResourceLike,
  type MeshCanvasLike,
  type MeshStageController,
  type MeshStageStatus,
} from './meshWebglLifecycle';

export type ManualMeshOverride = Partial<
  Record<'angleX' | 'angleY' | 'angleZ' | 'eyeROpen' | 'eyeLOpen' | 'mouthOpen', number>
>;

export function resolveMeshStageParameters(
  frame: FaceFrame | null | undefined,
  options: { mirror: boolean; gain: number },
  manualOverride: ManualMeshOverride | null | undefined,
): Record<string, number> {
  const mapped = mapFaceFrameToMeshParameters(frame, options);
  return manualOverride ? clampMeshParameters({ ...mapped, ...manualOverride }) : mapped;
}

export function bindMeshStageCanvasMount<TAvatar extends MeshAvatarResourceLike>(
  controller: MeshStageController<TAvatar>,
  canvas: MeshCanvasLike,
  createAvatar: (targetCanvas: MeshCanvasLike) => Promise<TAvatar>,
): () => void {
  let disposed = false;
  let unmountCurrent = controller.mountBundle(canvas, createAvatar);

  const onContextRestored = () => {
    if (disposed || !canvas.isConnected) return;
    unmountCurrent();
    unmountCurrent = controller.mountBundle(canvas, createAvatar);
  };
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  return () => {
    disposed = true;
    canvas.removeEventListener('webglcontextrestored', onContextRestored);
    unmountCurrent();
  };
}

interface Props {
  bundle: MeshAvatarFolderBundle | null;
  faceFrameRef?: RefObject<FaceFrame | null>;
  followLiveFace: boolean;
  mirror: boolean;
  gain: number;
  syntheticFrame: FaceFrame | null;
  manualOverride: ManualMeshOverride | null;
  poseLabel: string;
  onParamsUpdate?: (params: Record<string, number>) => void;
}

export function MeshAvatarStage({
  bundle,
  faceFrameRef,
  followLiveFace,
  mirror,
  gain,
  syntheticFrame,
  manualOverride,
  poseLabel,
  onParamsUpdate,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const avatarRef = useRef<MeshAvatar | null>(null);
  const controllerRef = useRef<MeshStageController<MeshAvatar> | null>(null);
  const [status, setStatus] = useState<MeshStageStatus>('idle');
  const [errorMessage, setErrorMessage] = useState('');

  const driveRef = useRef({
    faceFrameRef,
    followLiveFace,
    mirror,
    gain,
    syntheticFrame,
    manualOverride,
    onParamsUpdate,
  });
  driveRef.current = {
    faceFrameRef,
    followLiveFace,
    mirror,
    gain,
    syntheticFrame,
    manualOverride,
    onParamsUpdate,
  };

  // Release any existing WebGL2 context if this canvas unmounts while bundle is already null.
  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (canvas) {
        scheduleCanvasUnmountRelease(canvas);
      }
    };
  }, []);

  // Mount real official createMeshAvatar(canvas, { rig, assets }) whenever bundle changes,
  // and automatically recover if the browser restores a lost WebGL2 context.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !bundle) {
      setStatus('idle');
      return;
    }

    if (!controllerRef.current) {
      controllerRef.current = createMeshStageController<MeshAvatar>({
        onStatusChange: setStatus,
        onErrorMessageChange: setErrorMessage,
        onAvatarChange: (next) => {
          avatarRef.current = next;
        },
        onReady: (avatar) => {
          const {
            faceFrameRef: liveFaceRef,
            followLiveFace: live,
            mirror: m,
            gain: g,
            syntheticFrame: syn,
            manualOverride: man,
            onParamsUpdate: cb,
          } = driveRef.current;
          const sourceFrame = live ? liveFaceRef?.current : syn;
          const nextParams = resolveMeshStageParameters(sourceFrame, { mirror: m, gain: g }, man);
          avatar.setParameters(nextParams, 1);
          avatar.advance(0.12, 60);
          cb?.(avatar.getParameters());
        },
      });
    }

    return bindMeshStageCanvasMount(controllerRef.current, canvas, (targetCanvas) =>
      createMeshAvatar(targetCanvas as HTMLCanvasElement, {
        rig: bundle.rig,
        assets: bundle.assets,
        manual: true,
      }),
    );
  }, [bundle, faceFrameRef]);

  // Apply deterministic synthetic/manual pose changes immediately without waiting for camera.
  useEffect(() => {
    const avatar = avatarRef.current;
    if (!avatar || status !== 'ready' || followLiveFace) return;
    const nextParams = resolveMeshStageParameters(syntheticFrame, { mirror, gain }, manualOverride);
    avatar.setParameters(nextParams, 1);
    avatar.advance(0.12, 60);
    onParamsUpdate?.(avatar.getParameters());
  }, [status, followLiveFace, mirror, gain, syntheticFrame, manualOverride, onParamsUpdate]);

  // 30 fps render pump ONLY while live face tracking is enabled (avoids idle RAF spinning on static poses).
  useEffect(() => {
    if (status !== 'ready' || !followLiveFace) return;
    let raf = 0;
    let lastDraw = 0;
    let lastReport = 0;
    const pump = (now: number) => {
      raf = requestAnimationFrame(pump);
      const avatar = avatarRef.current;
      if (!avatar) return;
      if (now - lastDraw < 33) return;
      const dtSec = lastDraw === 0 ? 1 / 30 : Math.min(0.05, (now - lastDraw) / 1000);
      lastDraw = now;

      const { mirror: m, gain: g, manualOverride: man, onParamsUpdate: cb } = driveRef.current;
      const nextParams = resolveMeshStageParameters(faceFrameRef?.current, { mirror: m, gain: g }, man);
      avatar.setParameters(nextParams, 1);
      avatar.advance(dtSec, 30);

      if (cb && now - lastReport >= 160) {
        lastReport = now;
        cb(avatar.getParameters());
      }
    };
    raf = requestAnimationFrame(pump);
    return () => cancelAnimationFrame(raf);
  }, [status, followLiveFace, faceFrameRef]);

  return (
    <div
      data-mesh-stage
      data-mesh-status={status}
      data-mesh-pose={poseLabel}
      data-mesh-files={bundle?.fileList.length ?? 0}
      className="relative flex aspect-square w-full max-w-full items-center justify-center overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]"
    >
      <canvas
        ref={canvasRef}
        data-mesh-webgl-canvas
        className="h-full w-full block"
      />
      <span className="pointer-events-none absolute top-2.5 left-3 rounded-lg bg-black/55 px-2 py-0.5 text-[11px] text-white backdrop-blur-sm">
        {status === 'ready'
          ? `WebGL2 实时网格 · ${poseLabel}`
          : status === 'loading'
            ? '正在初始化 WebGL2 网格引擎…'
            : status === 'error'
              ? 'WebGL2 引擎初始化失败'
              : '等待单图或官方目录模型'}
      </span>
      {status === 'error' && (
        <div
          role="alert"
          className="absolute inset-x-3 bottom-3 rounded-xl border border-amber-500/40 bg-black/75 p-2.5 text-xs text-amber-200"
        >
          {errorMessage || '当前环境不支持 WebGL2 渲染'}
        </div>
      )}
    </div>
  );
}
