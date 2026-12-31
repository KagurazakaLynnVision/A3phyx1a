import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  CheckCircle2,
  Download,
  FolderInput,
  FolderOutput,
  ImagePlus,
  Layers,
  RefreshCw,
  Sliders,
  Sparkles,
} from 'lucide-react';
import type { FaceFrame } from '../../lib/avatar/tracking/faceFrame';
import {
  buildMeshAvatarFolderFromRgba,
  createDefaultAnchorDraft,
  createGeometricAnchorDraft,
  createMeshFolderBundle,
  decodeUserImageFileToRgba,
  encodeRgbaToPngBrowser,
  exportMeshFolderToDirectory,
  listMeshFolderFiles,
  loadMeshFolderFromFileList,
  renderGeometricCharacterRgba,
  SYNTHETIC_FACE_PRESETS,
  type DirectoryHandleLike,
  type MeshAnchorDraft,
  type MeshAvatarFolderBundle,
  type RgbaImage,
  type SyntheticFacePreset,
} from '../../lib/avatar/mesh';
import { MeshAnchorEditorCanvas, type EditorLayerView } from './MeshAnchorEditorCanvas';
import { MeshAvatarStage } from './MeshAvatarStage';

interface Props {
  faceFrameRef?: RefObject<FaceFrame | null>;
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
  active?: boolean;
  onActivate?: () => void;
  onDeactivate?: () => void;
}

const panel = 'gemini-surface form-groups rounded-[26px] p-5';
const title = 'flex items-center gap-2 type-title';
const button = 'liquid-glass-btn inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium disabled:opacity-45';
const primary = button.replace('glass-btn', 'glass-btn-primary');
const hint = 'type-caption reading-width text-[var(--text-muted)]';

type WindowWithDirectoryPicker = Window & {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<DirectoryHandleLike>;
};

export function MeshAvatarStudioPanel({ faceFrameRef, onToast, active = true, onActivate, onDeactivate }: Props) {
  const [sourceRgba, setSourceRgba] = useState<RgbaImage | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string>('自制几何测试角色（合法合成图）');
  const [draft, setDraft] = useState<MeshAnchorDraft>(() => createGeometricAnchorDraft(512, 512));
  const [bundle, setBundle] = useState<MeshAvatarFolderBundle | null>(null);
  const [basePreview, setBasePreview] = useState<RgbaImage | null>(null);
  const [hairmaskPreview, setHairmaskPreview] = useState<RgbaImage | null>(null);
  const [eyeRects, setEyeRects] = useState<Record<string, [number, number, number, number]>>({});
  const [layerView, setLayerView] = useState<EditorLayerView>('anchors');
  const [building, setBuilding] = useState(false);
  const [statusNote, setStatusNote] = useState<string>('尚未构建');
  const [roundTripNote, setRoundTripNote] = useState<string>('');
  const [showExportFiles, setShowExportFiles] = useState(false);

  const [followLiveFace, setFollowLiveFace] = useState(false);
  const [mirror, setMirror] = useState(true);
  const [gain, setGain] = useState(1);
  const [presetId, setPresetId] = useState<SyntheticFacePreset['id']>('neutral');
  const [manualOverride, setManualOverride] = useState<
    Partial<Record<'angleX' | 'angleY' | 'angleZ' | 'eyeROpen' | 'eyeLOpen' | 'mouthOpen', number>> | null
  >(null);
  const [liveParams, setLiveParams] = useState<Record<string, number>>({});

  const bundleRef = useRef<MeshAvatarFolderBundle | null>(null);
  const buildVersionRef = useRef(0);

  const replaceBundle = useCallback((next: MeshAvatarFolderBundle | null) => {
    const prev = bundleRef.current;
    bundleRef.current = next;
    setBundle(next);
    if (prev && prev !== next) {
      prev.release();
    }
  }, []);

  useEffect(() => () => {
    bundleRef.current?.release();
    bundleRef.current = null;
  }, []);

  const rebuildLayers = useCallback(
    async (rgba: RgbaImage, nextDraft: MeshAnchorDraft, label?: string) => {
      const ticket = ++buildVersionRef.current;
      setBuilding(true);
      setRoundTripNote('');
      try {
        const result = await buildMeshAvatarFolderFromRgba(rgba, nextDraft, encodeRgbaToPngBrowser);
        if (ticket !== buildVersionRef.current) {
          result.bundle.release();
          return;
        }
        setDraft(result.draft);
        setBasePreview(result.previewLayers.base);
        setHairmaskPreview(result.previewLayers.hairmask);
        setEyeRects(result.previewLayers.eyeRects);
        replaceBundle(result.bundle);
        setStatusNote(
          `已构建官方 v1 文件夹模型（${result.bundle.fileList.length} 文件，${Math.round(result.bundle.totalBytes / 1024)} KB），validateAvatarFiles 校验通过`,
        );
        if (label) setSourceLabel(label);
      } catch (err) {
        if (ticket === buildVersionRef.current) {
          const msg = err instanceof Error ? err.message : String(err);
          setStatusNote(`构建失败：${msg}`);
          onToast?.(`制皮重建失败：${msg}`, 'warning');
        }
      } finally {
        if (ticket === buildVersionRef.current) {
          setBuilding(false);
        }
      }
    },
    [onToast, replaceBundle],
  );

  // Load the legal self-made geometric test character on demand when Mesh mode is active.
  const loadGeometricTestAvatar = useCallback(() => {
    onActivate?.();
    const rgba = renderGeometricCharacterRgba(512, 512);
    const nextDraft = createGeometricAnchorDraft(512, 512);
    setSourceRgba(rgba);
    setDraft(nextDraft);
    void rebuildLayers(rgba, nextDraft, '自制几何测试角色（合法合成图）');
  }, [onActivate, rebuildLayers]);

  useEffect(() => {
    if (!active) {
      buildVersionRef.current++;
      setBuilding(false);
      replaceBundle(null);
      return;
    }
    if (!bundleRef.current) {
      if (sourceRgba) void rebuildLayers(sourceRgba, draft);
      else loadGeometricTestAvatar();
    }
  }, [active]);

  async function handleUploadSingleImage(file: File | undefined) {
    if (!file) return;
    onActivate?.();
    const ticket = ++buildVersionRef.current;
    setBuilding(true);
    try {
      const rgba = await decodeUserImageFileToRgba(file, 1024);
      if (ticket !== buildVersionRef.current) return;
      const cleanName = file.name.replace(/\.[^.]+$/, '') || 'User Single Image';
      const nextDraft = createDefaultAnchorDraft(rgba.width, rgba.height, cleanName);
      setSourceRgba(rgba);
      setDraft(nextDraft);
      await rebuildLayers(rgba, nextDraft, `自有单图：${file.name} (${rgba.width}×${rgba.height})`);
      onToast?.(`已导入单图 ${file.name} 并生成网格分层`, 'success');
    } catch (err) {
      if (ticket === buildVersionRef.current) {
        const msg = err instanceof Error ? err.message : String(err);
        setBuilding(false);
        onToast?.(msg, 'warning');
      }
    }
  }

  async function handleReloadFolder(files: FileList | null) {
    if (!files || files.length === 0) return;
    onActivate?.();
    const ticket = ++buildVersionRef.current;
    setBuilding(true);
    try {
      const loaded = await loadMeshFolderFromFileList(Array.from(files));
      if (ticket !== buildVersionRef.current) {
        loaded.release();
        return;
      }
      replaceBundle(loaded);
      setSourceLabel(`已重载官方文件夹模型：${loaded.manifest.name}`);
      setStatusNote(
        `已通过官方 validateAvatarFiles & parseRig 校验并重载（${loaded.fileList.length} 文件，${loaded.rig.image.width}×${loaded.rig.image.height}）`,
      );
      setRoundTripNote(`官方文件夹重载成功：${loaded.manifest.name}`);
      onToast?.(`已重载官方文件夹模型「${loaded.manifest.name}」`, 'success');
    } catch (err) {
      if (ticket === buildVersionRef.current) {
        const msg = err instanceof Error ? err.message : String(err);
        setStatusNote(`文件夹重载失败：${msg}`);
        onToast?.(`文件夹校验失败：${msg}`, 'warning');
      }
    } finally {
      if (ticket === buildVersionRef.current) {
        setBuilding(false);
      }
    }
  }

  async function handleExportFolder() {
    if (!bundle) return;
    const win = typeof window !== 'undefined' ? (window as WindowWithDirectoryPicker) : null;
    if (win?.showDirectoryPicker) {
      try {
        const dir = await win.showDirectoryPicker({ mode: 'readwrite' });
        const written = await exportMeshFolderToDirectory(bundle, dir);
        setRoundTripNote(`已导出官方 v1 文件夹（${written.length} 文件：avatar.json, rig.json, built/*）`);
        onToast?.(`已导出 ${written.length} 个官方模型文件到所选文件夹`, 'success');
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    setShowExportFiles(true);
    setRoundTripNote('当前环境未启用 showDirectoryPicker，已在下方展开官方目录文件清单供逐项下载（不伪造 .mavatar）');
  }

  function handleRoundTripVerify() {
    if (!bundle) return;
    try {
      // Clone raw bytes to prove export -> reload independence through createMeshFolderBundle().
      const cloned: Record<string, Uint8Array> = Object.create(null);
      for (const path of bundle.fileList) {
        cloned[path] = new Uint8Array(bundle.files[path]);
      }
      const reloaded = createMeshFolderBundle(cloned, bundle.manifest.name);
      replaceBundle(reloaded);
      const summary = `导出/重载闭环通过：${reloaded.fileList.length} 文件（avatar.json + rig.json + built/layers.json + ${reloaded.fileList.filter(f => f.endsWith('.png')).length} PNG），零网络请求`;
      setRoundTripNote(summary);
      onToast?.('官方文件夹模型导出/重载自检通过', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setRoundTripNote(`闭环重载失败：${msg}`);
      onToast?.(msg, 'warning');
    }
  }

  function downloadSingleFile(path: string, bytes: Uint8Array, mimeType: string) {
    const blob = new Blob([new Uint8Array(bytes)], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = path.replace(/\//g, '__');
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const activePreset = SYNTHETIC_FACE_PRESETS.find(p => p.id === presetId) ?? SYNTHETIC_FACE_PRESETS[0];
  const poseLabel = followLiveFace
    ? '跟随本机面捕 FaceFrame'
    : manualOverride
      ? '手动参数调试'
      : `合成帧：${activePreset.label}`;

  return (
    <section className={panel} data-mesh-studio-panel data-mesh-active={active ? 'true' : 'false'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={title}>
          <Sparkles size={19} />
          Mesh Avatar Studio · 单图制皮与 WebGL2 网格引擎
        </h2>
        <span className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
          官方 runtime 0.11.1 · MIT · 离线目录模式
        </span>
      </div>

      <p className={hint}>
        基于官方 <code>createMeshAvatar(canvas, {'{ rig, assets }'})</code> WebGL2 引擎：导入用户自有单图或自制几何角色，手动调整眼嘴锚点与轮廓/分层后实时驱动眨眼、转头、张嘴。
        仅复用上方本地面捕的 <code>FaceFrame</code>，<strong>不启动额外摄像头或麦克风</strong>。单文件 <code>.mavatar</code> 归档依赖未安装的 <code>fflate@0.8.3</code>，当前仅输出/重载官方合法文件夹格式（不伪造 <code>.mavatar</code>）。
      </p>

      {/* Top action toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <label className={primary + ' cursor-pointer focus-within:ring-2'}>
          <ImagePlus size={14} />
          上传自有单图
          <input
            type="file"
            className="sr-only"
            accept="image/png,image/jpeg,image/webp"
            disabled={building}
            onChange={e => {
              void handleUploadSingleImage(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>

        <button
          type="button"
          className={button}
          disabled={building}
          data-mesh-load-geometric
          onClick={loadGeometricTestAvatar}
        >
          <Sparkles size={14} />
          加载自制几何测试角色
        </button>

        <button
          type="button"
          className={button}
          disabled={!bundle || building}
          data-mesh-export-folder
          onClick={() => void handleExportFolder()}
        >
          <FolderOutput size={14} />
          导出官方文件夹
        </button>

        <label className={button + ' cursor-pointer focus-within:ring-2'}>
          <FolderInput size={14} />
          重载官方文件夹
          <input
            type="file"
            className="sr-only"
            multiple
            webkitdirectory=""
            disabled={building}
            data-mesh-reload-folder-input
            onChange={e => {
              void handleReloadFolder(e.target.files);
              e.target.value = '';
            }}
          />
        </label>

        <button
          type="button"
          className={button}
          disabled={!bundle || building}
          data-mesh-roundtrip-btn
          onClick={handleRoundTripVerify}
        >
          <CheckCircle2 size={14} />
          验证导出/重载闭环
        </button>

        {active && onDeactivate && (
          <button type="button" className={button} data-mesh-close-preview onClick={onDeactivate}>
            关闭 Mesh 预览
          </button>
        )}
      </div>

      {/* Main 2-column studio grid */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Left: Single-image anchor & layering editor */}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-[var(--text-primary)]">{sourceLabel}</span>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ['anchors', '锚点'],
                  ['base', '补全底图'],
                  ['hairmask', '头发遮罩'],
                  ['eyes', '眼部切层'],
                ] as const
              ).map(([view, label]) => (
                <button
                  key={view}
                  type="button"
                  className={button + (layerView === view ? ' ring-1 ring-[var(--accent)]' : '')}
                  onClick={() => setLayerView(view)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <MeshAnchorEditorCanvas
            source={sourceRgba}
            basePreview={basePreview}
            hairmaskPreview={hairmaskPreview}
            eyeRects={eyeRects}
            draft={draft}
            layerView={layerView}
            onChangeDraft={setDraft}
            onCommitDrag={() => {
              if (sourceRgba) void rebuildLayers(sourceRgba, draft);
            }}
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={primary}
              disabled={!sourceRgba || building}
              data-mesh-rebuild-btn
              onClick={() => {
                if (sourceRgba) void rebuildLayers(sourceRgba, draft);
              }}
            >
              <RefreshCw size={14} className={building ? 'animate-spin' : ''} />
              {building ? '正在切层与皮肤补全…' : '重建网格分层'}
            </button>
            <span className={hint} role="status" data-mesh-status-note>
              {statusNote}
            </span>
          </div>

          <details className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-3 text-xs">
            <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-[var(--text-primary)]">
              <Sliders size={14} />
              眼嘴锚点与轮廓/分层参数编辑
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                右眼中心 X / Y（图左 eye0）：{Math.round(draft.eyeRight.cx)}, {Math.round(draft.eyeRight.cy)}
                <input
                  type="range"
                  min={20}
                  max={draft.imageWidth - 20}
                  value={draft.eyeRight.cx}
                  onChange={e => setDraft(p => ({ ...p, eyeRight: { ...p.eyeRight, cx: e.target.valueAsNumber } }))}
                />
                <input
                  type="range"
                  min={20}
                  max={draft.imageHeight - 20}
                  value={draft.eyeRight.cy}
                  onChange={e => setDraft(p => ({ ...p, eyeRight: { ...p.eyeRight, cy: e.target.valueAsNumber } }))}
                />
              </label>

              <label className="flex flex-col gap-1">
                左眼中心 X / Y（图右 eye1）：{Math.round(draft.eyeLeft.cx)}, {Math.round(draft.eyeLeft.cy)}
                <input
                  type="range"
                  min={20}
                  max={draft.imageWidth - 20}
                  value={draft.eyeLeft.cx}
                  onChange={e => setDraft(p => ({ ...p, eyeLeft: { ...p.eyeLeft, cx: e.target.valueAsNumber } }))}
                />
                <input
                  type="range"
                  min={20}
                  max={draft.imageHeight - 20}
                  value={draft.eyeLeft.cy}
                  onChange={e => setDraft(p => ({ ...p, eyeLeft: { ...p.eyeLeft, cy: e.target.valueAsNumber } }))}
                />
              </label>

              <label className="flex flex-col gap-1">
                眼眶宽 / 高：{Math.round(draft.eyeRight.rx)} × {Math.round(draft.eyeRight.ry)} px
                <input
                  type="range"
                  min={8}
                  max={Math.round(draft.imageWidth * 0.16)}
                  value={draft.eyeRight.rx}
                  onChange={e => {
                    const rx = e.target.valueAsNumber;
                    setDraft(p => ({ ...p, eyeRight: { ...p.eyeRight, rx }, eyeLeft: { ...p.eyeLeft, rx } }));
                  }}
                />
                <input
                  type="range"
                  min={5}
                  max={Math.round(draft.imageHeight * 0.1)}
                  value={draft.eyeRight.ry}
                  onChange={e => {
                    const ry = e.target.valueAsNumber;
                    setDraft(p => ({ ...p, eyeRight: { ...p.eyeRight, ry }, eyeLeft: { ...p.eyeLeft, ry } }));
                  }}
                />
              </label>

              <label className="flex flex-col gap-1">
                嘴部中心 Y / 半宽：{Math.round(draft.mouth.cy)} / {Math.round(draft.mouth.halfLen)} px
                <input
                  type="range"
                  min={24}
                  max={draft.imageHeight - 24}
                  value={draft.mouth.cy}
                  onChange={e => setDraft(p => ({ ...p, mouth: { ...p.mouth, cy: e.target.valueAsNumber } }))}
                />
                <input
                  type="range"
                  min={8}
                  max={Math.round(draft.imageWidth * 0.18)}
                  value={draft.mouth.halfLen}
                  onChange={e => setDraft(p => ({ ...p, mouth: { ...p.mouth, halfLen: e.target.valueAsNumber } }))}
                />
              </label>

              <label className="flex flex-col gap-1">
                头部轮廓范围（weightOutline）：{draft.head.silhouetteScale.toFixed(2)}× · 颈线 Y {Math.round(draft.head.neckY)}
                <input
                  type="range"
                  min={1.05}
                  max={1.7}
                  step={0.02}
                  value={draft.head.silhouetteScale}
                  onChange={e => setDraft(p => ({ ...p, head: { ...p.head, silhouetteScale: e.target.valueAsNumber } }))}
                />
                <input
                  type="range"
                  min={Math.round(draft.head.cy + draft.head.ry * 0.6)}
                  max={draft.imageHeight - 16}
                  value={draft.head.neckY}
                  onChange={e => setDraft(p => ({ ...p, head: { ...p.head, neckY: e.target.valueAsNumber } }))}
                />
              </label>

              <label className="flex flex-col gap-1">
                发丝遮罩阈值：{draft.hair.maskContrast.toFixed(2)} · 睫毛暗度阈值：{draft.skinning.lashDarkDelta}
                <input
                  type="range"
                  min={0.08}
                  max={0.65}
                  step={0.02}
                  value={draft.hair.maskContrast}
                  onChange={e => setDraft(p => ({ ...p, hair: { ...p.hair, maskContrast: e.target.valueAsNumber } }))}
                />
                <input
                  type="range"
                  min={10}
                  max={72}
                  value={draft.skinning.lashDarkDelta}
                  onChange={e => setDraft(p => ({ ...p, skinning: { ...p.skinning, lashDarkDelta: e.target.valueAsNumber } }))}
                />
              </label>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={draft.hair.enabled}
                  onChange={e => setDraft(p => ({ ...p, hair: { ...p.hair, enabled: e.target.checked } }))}
                />
                启用头发物理摆动（hairmask + strands）
              </label>
              <button
                type="button"
                className={button}
                disabled={!sourceRgba || building}
                onClick={() => {
                  if (sourceRgba) void rebuildLayers(sourceRgba, draft);
                }}
              >
                <Layers size={13} />
                应用参数并重建分层
              </button>
            </div>
          </details>
        </div>

        {/* Right: Real WebGL2 mesh engine & FaceFrame mapping stage */}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5 font-medium">
              <input
                type="checkbox"
                checked={followLiveFace}
                onChange={e => {
                  setFollowLiveFace(e.target.checked);
                  if (e.target.checked) setManualOverride(null);
                }}
              />
              跟随本机面捕 FaceFrame
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1">
                <input type="checkbox" checked={mirror} onChange={e => setMirror(e.target.checked)} />
                镜像
              </label>
              <label className="inline-flex items-center gap-1">
                幅度 {gain.toFixed(2)}×
                <input
                  type="range"
                  className="w-20"
                  min={0.4}
                  max={1.8}
                  step={0.05}
                  value={gain}
                  onChange={e => setGain(e.target.valueAsNumber)}
                />
              </label>
            </div>
          </div>

          {active ? (
            <MeshAvatarStage
              bundle={bundle}
              faceFrameRef={faceFrameRef}
              followLiveFace={followLiveFace}
              mirror={mirror}
              gain={gain}
              syntheticFrame={activePreset.frame}
              manualOverride={manualOverride}
              poseLabel={poseLabel}
              onParamsUpdate={setLiveParams}
            />
          ) : (
            <div
              data-mesh-stage-idle
              className="flex aspect-square w-full max-w-full flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4 text-center"
            >
              <p className={hint}>Mesh WebGL2 预览当前已暂停（0 GPU 上下文、0 RAF 占用）。点击下方按钮或切换至 Mesh 模式即可启用。</p>
              <button type="button" className={primary} data-mesh-activate-btn onClick={loadGeometricTestAvatar}>
                <Sparkles size={14} />
                启用 Mesh 网格预览
              </button>
            </div>
          )}

          {/* Synthetic FaceFrame pose triggers (no camera / no microphone) */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-[var(--text-secondary)]">合成 FaceFrame 动作测试（免摄像头）</span>
            <div className="flex flex-wrap gap-1.5">
              {SYNTHETIC_FACE_PRESETS.map(preset => (
                <button
                  key={preset.id}
                  type="button"
                  data-mesh-preset={preset.id}
                  className={
                    button +
                    (!followLiveFace && !manualOverride && presetId === preset.id ? ' ring-1 ring-[var(--accent)]' : '')
                  }
                  onClick={() => {
                    setFollowLiveFace(false);
                    setManualOverride(null);
                    setPresetId(preset.id);
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Live parameter telemetry */}
          <div
            data-mesh-telemetry
            className="grid grid-cols-2 gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-3 font-mono text-[11px] sm:grid-cols-3"
          >
            <div>angleX: {(liveParams.angleX ?? 0).toFixed(1)}°</div>
            <div>angleY: {(liveParams.angleY ?? 0).toFixed(1)}°</div>
            <div>angleZ: {(liveParams.angleZ ?? 0).toFixed(1)}°</div>
            <div>eyeROpen: {(liveParams.eyeROpen ?? 1).toFixed(2)}</div>
            <div>eyeLOpen: {(liveParams.eyeLOpen ?? 1).toFixed(2)}</div>
            <div>mouthOpen: {(liveParams.mouthOpen ?? 0).toFixed(2)}</div>
          </div>

          {roundTripNote && (
            <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]" role="status" data-mesh-roundtrip-note>
              {roundTripNote}
            </p>
          )}
        </div>
      </div>

      {/* Fallback official folder files export list */}
      {showExportFiles && bundle && (
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-3 text-xs">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">官方 v1 目录模型文件清单（{bundle.fileList.length} 项）</span>
            <button type="button" className={button} onClick={() => setShowExportFiles(false)}>
              收起清单
            </button>
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {listMeshFolderFiles(bundle).map(item => (
              <button
                key={item.path}
                type="button"
                className={button + ' justify-between text-left font-mono text-[11px]'}
                onClick={() => downloadSingleFile(item.path, item.bytes, item.mimeType)}
              >
                <span className="truncate">{item.path}</span>
                <span className="inline-flex shrink-0 items-center gap-1 opacity-75">
                  {Math.max(1, Math.round(item.bytes.byteLength / 1024))}K
                  <Download size={12} />
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
