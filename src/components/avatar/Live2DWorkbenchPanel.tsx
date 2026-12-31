import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  AlertTriangle,
  Download,
  FileJson,
  FolderCheck,
  ImagePlus,
  Layers,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import type { FaceFrame } from '../../lib/avatar/tracking/faceFrame';
import {
  BUNDLED_LOCAL_PREFLIGHT,
  CUBISM_STANDARD_PARAMETERS,
  LIVE2D_OFFICIAL_PREREQUISITES,
  LIVE2D_SYNTHETIC_POSES,
  evaluateLive2DReadiness,
  inferSemanticTagsFromFileName,
  inspectSinglePngForLive2D,
  mapFaceFrameToLive2DParameters,
  parsePartsMapJson,
  registerLive2DLayersFromRgba,
  sanitizeLayerId,
  validateMoc3Package,
  checkMoc3ImportBudget,
  hasPngSignature,
  validatePreflightSnapshot,
  validatePsd2LiveLayout,
  type Live2DLayerPreflightReport,
  type Live2DPreflightSnapshot,
  type Live2DSyntheticPosePreset,
  type Moc3ValidationReport,
  type RgbaLayerBuffer,
} from '../../lib/avatar/live2d';
import geometricLayoutJson from '../../../scripts/fixtures/live2d-geometric/layers/layout.json';
import geometricReportJson from '../../../scripts/fixtures/live2d-geometric/registration_report.json';

interface Props {
  faceFrameRef?: RefObject<FaceFrame | null>;
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
  initialMoc3Report?: Moc3ValidationReport | null;
}

const panel = 'gemini-surface form-groups rounded-[26px] p-5';
const title = 'flex items-center gap-2 type-title';
const button =
  'liquid-glass-btn inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium disabled:opacity-45';
const primary = button.replace('glass-btn', 'glass-btn-primary');
const hint = 'type-caption reading-width text-[var(--text-muted)]';

async function decodePngFileToRgba(file: File): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  if ((file.type && file.type !== 'image/png') || !file.name.toLowerCase().endsWith('.png')) {
    throw new Error(`仅支持 PNG 分层图：${file.name}`);
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new Error(`PNG 文件过大（上限 20 MB）：${file.name}`);
  }
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (!hasPngSignature(head)) {
    throw new Error(`文件头不是有效 PNG 签名（拒绝伪造或损坏文件）：${file.name}`);
  }
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = bitmap;
    if (width <= 0 || height <= 0 || width > 8192 || height > 8192) {
      throw new Error(`PNG 尺寸超出 1..8192 范围：${width}×${height}`);
    }
    const surface =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(width, height)
        : Object.assign(document.createElement('canvas'), { width, height });
    const ctx = surface.getContext('2d');
    if (!ctx) throw new Error('无法初始化 2D 像素读取上下文');
    ctx.drawImage(bitmap, 0, 0);
    const imgData = ctx.getImageData(0, 0, width, height);
    return { width, height, data: imgData.data };
  } finally {
    bitmap.close();
  }
}

function downloadJsonFile(fileName: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Live2DWorkbenchPanel({ faceFrameRef, onToast, initialMoc3Report = null }: Props) {
  const [preflight, setPreflight] = useState<Live2DPreflightSnapshot>(BUNDLED_LOCAL_PREFLIGHT);
  const [prepReport, setPrepReport] = useState<Live2DLayerPreflightReport | null>(() => {
    const validated = validatePsd2LiveLayout(geometricLayoutJson);
    return {
      ...validated,
      metrics: {
        iou: geometricReportJson.metrics.iou,
        rgbMae: geometricReportJson.metrics.rgb_mae,
        coveredPixels: geometricReportJson.metrics.covered_pixels,
        canvasWidth: geometricReportJson.canvas.width,
        canvasHeight: geometricReportJson.canvas.height,
      },
    };
  });
  const [prepSourceLabel, setPrepSourceLabel] = useState<string>(
    '本地离线合成几何角色中间层（Python 3.9.6 + Pillow 11.3.0 + NumPy 2.0.2 生成）',
  );
  const [moc3Report, setMoc3Report] = useState<Moc3ValidationReport | null>(initialMoc3Report);
  const [busy, setBusy] = useState(false);

  const [followLiveFace, setFollowLiveFace] = useState(false);
  const [mirror, setMirror] = useState(true);
  const [gain, setGain] = useState(1);
  const [poseId, setPoseId] = useState<Live2DSyntheticPosePreset['id']>('neutral');
  const [liveFrameTick, setLiveFrameTick] = useState(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!followLiveFace) return;
    timerRef.current = window.setInterval(() => {
      setLiveFrameTick(t => t + 1);
    }, 100);
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      timerRef.current = null;
    };
  }, [followLiveFace]);

  const staticMoc3Ok = Boolean(moc3Report?.ok);
  const readiness = useMemo(
    () => evaluateLive2DReadiness(preflight, false),
    [preflight],
  );

  const activePose = LIVE2D_SYNTHETIC_POSES.find(p => p.id === poseId) ?? LIVE2D_SYNTHETIC_POSES[0];
  const mappedParams = useMemo(() => {
    void liveFrameTick;
    const sourceFrame = followLiveFace ? (faceFrameRef?.current ?? null) : activePose.frame;
    return mapFaceFrameToLive2DParameters(sourceFrame, { mirror, gain });
  }, [followLiveFace, faceFrameRef, activePose, mirror, gain, liveFrameTick]);

  async function handleImportSinglePng(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const decoded = await decodePngFileToRgba(file);
      const report = inspectSinglePngForLive2D(file.name, decoded.width, decoded.height, decoded.data);
      setPrepReport(report);
      setPrepSourceLabel(`自有单图预检：${file.name} (${decoded.width}×${decoded.height})`);
      onToast?.(report.ok ? `单图预检完成：${file.name}` : '单图预检发现阻断错误', report.ok ? 'info' : 'warning');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 'warning');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportLayeredFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    try {
      const files = Array.from(fileList);
      const budget = checkMoc3ImportBudget(files);
      if (!budget.ok) {
        throw new Error(budget.reason || '分层导入超出文件数或总大小限制');
      }
      const layoutFile = files.find(f => f.name.toLowerCase() === 'layout.json');
      if (layoutFile && files.length === 1) {
        const parsed = JSON.parse(await layoutFile.text());
        const report = validatePsd2LiveLayout(parsed);
        setPrepReport(report);
        setPrepSourceLabel(`导入 layout.json：${layoutFile.name}`);
        onToast?.(
          report.ok ? `layout.json 校验通过（${report.layerCount} 层）` : 'layout.json 校验失败',
          report.ok ? 'success' : 'warning',
        );
        return;
      }

      const partsFile = files.find(f => f.name.toLowerCase() === 'parts.json');
      const pngFiles = files.filter(f => f.name.toLowerCase().endsWith('.png'));
      if (pngFiles.length === 0) {
        throw new Error('请至少选择一个 .png 分层文件，或单独导入 layout.json');
      }

      const pngMap = new Map<string, File>();
      for (const f of pngFiles) {
        pngMap.set(f.name, f);
      }

      if (partsFile) {
        const partsMap = parsePartsMapJson(JSON.parse(await partsFile.text()));
        const refFile = pngMap.get(partsMap.reference.split('/').pop() || partsMap.reference);
        const refDecoded = refFile ? await decodePngFileToRgba(refFile) : null;
        const buffers: RgbaLayerBuffer[] = [];
        for (const entry of partsMap.layers) {
          const baseName = entry.file.split('/').pop() || entry.file;
          const layerFile = pngMap.get(baseName);
          if (!layerFile) throw new Error(`parts.json 引用的图层文件缺失：${entry.file}`);
          const dec = await decodePngFileToRgba(layerFile);
          buffers.push({
            id: entry.id,
            fileName: layerFile.name,
            width: dec.width,
            height: dec.height,
            data: dec.data,
            tags: entry.tags,
            origin: entry.origin,
          });
        }
        const cw = refDecoded ? refDecoded.width : buffers[0].width;
        const ch = refDecoded ? refDecoded.height : buffers[0].height;
        const report = registerLive2DLayersFromRgba(partsMap.name, cw, ch, buffers, refDecoded?.data ?? null);
        setPrepReport(report);
        setPrepSourceLabel(`导入分层包（parts.json + ${buffers.length} PNG）`);
        onToast?.(report.ok ? '分层注册与预检通过' : '分层预检存在错误，请查看详情', report.ok ? 'success' : 'warning');
        return;
      }

      const buffers: RgbaLayerBuffer[] = [];
      let cw = 0;
      let ch = 0;
      const usedIds = new Set<string>();
      for (let i = 0; i < pngFiles.length; i++) {
        const f = pngFiles[i];
        const dec = await decodePngFileToRgba(f);
        if (i === 0) {
          cw = dec.width;
          ch = dec.height;
        }
        let id = sanitizeLayerId(f.name, i);
        let suffix = 2;
        while (usedIds.has(id)) {
          id = `${sanitizeLayerId(f.name, i)}_${suffix++}`;
        }
        usedIds.add(id);
        buffers.push({
          id,
          fileName: f.name,
          width: dec.width,
          height: dec.height,
          data: dec.data,
          tags: inferSemanticTagsFromFileName(f.name),
        });
      }
      const report = registerLive2DLayersFromRgba('user_layered_import', cw, ch, buffers, null);
      setPrepReport(report);
      setPrepSourceLabel(`导入自有分层 PNG（${buffers.length} 张，${cw}×${ch}）`);
      onToast?.(report.ok ? `已预检 ${buffers.length} 个分层并生成 layout.json` : '分层预检存在错误', report.ok ? 'success' : 'warning');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 'warning');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportPreflightJson(file: File | undefined) {
    if (!file) return;
    try {
      if (file.size > 2 * 1024 * 1024) {
        throw new Error('本地探测 JSON 文件过大（上限 2 MB）');
      }
      const parsed = JSON.parse(await file.text());
      const valid = validatePreflightSnapshot(parsed);
      setPreflight(valid);
      onToast?.(`已载入本地工具链探测报告（${valid.probedAt}）`, 'success');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 'warning');
    }
  }

  async function handleValidateMoc3Folder(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    try {
      const files = Array.from(fileList);
      const budget = checkMoc3ImportBudget(files);
      if (!budget.ok) {
        setMoc3Report(null);
        throw new Error(budget.reason || '导出目录超出限制');
      }
      const map = new Map<string, Uint8Array>();
      for (const file of files) {
        const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        const parts = rawRel.split('/').filter(Boolean);
        const rel = parts.length > 1 ? parts.slice(1).join('/') : parts[0];
        if (!rel || rel.startsWith('.')) continue;
        map.set(rel, new Uint8Array(await file.arrayBuffer()));
      }
      const report = validateMoc3Package(map);
      setMoc3Report(report);
      onToast?.(
        report.ok
          ? `.moc3 仅静态结构校验通过（Cubism v${report.moc3?.version ?? '?'}；官方 SDK/VTube 运行时未验）`
          : `校验未通过：${report.issues[0] || '缺少真实 .moc3 导出文件'}`,
        report.ok ? 'info' : 'warning',
      );
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 'warning');
    } finally {
      setBusy(false);
    }
  }

  const statusToneClass = 'border-amber-500/40 bg-amber-500/10 text-amber-200';

  return (
    <section className={panel} data-live2d-workbench-panel>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={title}>
          <Layers size={19} />
          Live2D 真实导出准备台（PSD2Live / Cubism 预检）
        </h2>
        <span
          data-live2d-status-badge
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${statusToneClass}`}
        >
          <AlertTriangle size={13} />
          {staticMoc3Ok
            ? '仅静态结构通过 · SDK/VTube 运行时未验'
            : readiness.status === 'ready_to_run'
              ? '外部工具就绪 · 待导出验证 .moc3'
              : '已阻塞 · 尚未生成可验证 .moc3'}
        </span>
      </div>

      <p className={hint} data-live2d-headline>
        {readiness.headline}。严格遵循 <code>shino369/live2d-from-image</code>（MIT）与 <code>psd2live-layout</code> v1 协议：
        仅验证 <code>.moc3</code> 二进制包结构，不代表 Cubism 实际载入成功；<strong>未接入真实 Live2D Cubism / PSD2Live 运行时引擎前不显示任何 Canvas 伪预览</strong>。
        参数映射仅复用上方共享 <code>FaceFrame</code>，<strong>不新增摄像头或麦克风采集</strong>。
      </p>

      {/* Blockers banner — never hidden by static MOC3 structure checks */}
      {preflight.blockers.length > 0 && (
        <div
          role="status"
          data-live2d-blockers
          className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-[var(--text-primary)]"
        >
          <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-amber-200">
            <ShieldAlert size={14} />
            当前阻断项（实测本机：{preflight.host.platform}/{preflight.host.arch} · {preflight.host.cpu} · {preflight.host.totalMemGb} GB RAM）
          </div>
          <ul className="list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
            {preflight.blockers.map(item => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Action toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <label className={primary + ' cursor-pointer focus-within:ring-2'}>
          <ImagePlus size={14} />
          导入自有单图 PNG 预检
          <input
            type="file"
            className="sr-only"
            accept="image/png"
            disabled={busy}
            onChange={e => {
              void handleImportSinglePng(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>

        <label className={button + ' cursor-pointer focus-within:ring-2'}>
          <Layers size={14} />
          导入分层 PNG / parts.json / layout.json
          <input
            type="file"
            className="sr-only"
            multiple
            accept="image/png,.json,application/json"
            disabled={busy}
            onChange={e => {
              void handleImportLayeredFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </label>

        <label className={button + ' cursor-pointer focus-within:ring-2'}>
          <FolderCheck size={14} />
          校验真实 .moc3 导出目录
          <input
            type="file"
            className="sr-only"
            multiple
            webkitdirectory=""
            disabled={busy}
            data-live2d-moc3-input
            onChange={e => {
              void handleValidateMoc3Folder(e.target.files);
              e.target.value = '';
            }}
          />
        </label>

        <label className={button + ' cursor-pointer focus-within:ring-2'}>
          <FileJson size={14} />
          载入本地探测 JSON
          <input
            type="file"
            className="sr-only"
            accept=".json,application/json"
            disabled={busy}
            onChange={e => {
              void handleImportPreflightJson(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>

        <button
          type="button"
          className={button}
          disabled={!prepReport?.layout}
          onClick={() => {
            if (prepReport?.layout) {
              downloadJsonFile(`${prepReport.layout.name || 'live2d'}.layout.json`, prepReport.layout);
              onToast?.('已导出 psd2live-layout v1 JSON（供安装 PSD2Live 后输入）', 'success');
            }
          }}
        >
          <Download size={14} />
          导出 layout.json
        </button>
      </div>

      {/* Main 2-column grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Left: Intermediate Layer Preflight + Real MOC3 Gate */}
        <div className="flex min-w-0 flex-col gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--text-primary)]">1. 中间层与 psd2live-layout v1 预检</span>
            <span className={prepReport?.ok ? 'text-emerald-400' : 'text-amber-300'}>
              {prepReport?.ok ? '结构通过' : '存在阻断项'}
            </span>
          </div>
          <p className={hint}>{prepSourceLabel}</p>

          {prepReport && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2 font-mono text-[11px] sm:grid-cols-3">
                <div>画布: {prepReport.canvas ? `${prepReport.canvas.width}×${prepReport.canvas.height}` : '无效'}</div>
                <div>图层数: {prepReport.layerCount}</div>
                <div>模式: {prepReport.mode}</div>
                {prepReport.metrics && (
                  <>
                    <div>轮廓 IoU: {prepReport.metrics.iou.toFixed(4)}</div>
                    <div>RGB MAE: {prepReport.metrics.rgbMae.toFixed(4)}</div>
                    <div>重叠像素: {prepReport.metrics.coveredPixels}</div>
                  </>
                )}
              </div>

              <div className="text-[11px] text-[var(--text-secondary)]">
                语义标签覆盖（{prepReport.coveredSemanticTags.length}）：
                <span className="font-mono"> {prepReport.coveredSemanticTags.join(', ') || '无'}</span>
              </div>

              {prepReport.missingDefaultRigTags.length > 0 && (
                <p className="text-[11px] text-amber-300">
                  缺少默认表情绑定标签：{prepReport.missingDefaultRigTags.join(', ')}
                </p>
              )}

              {prepReport.issues.length > 0 && (
                <ul className="list-disc space-y-1 pl-4 text-[11px] text-amber-200">
                  {prepReport.issues.map((issue, idx) => (
                    <li key={`${issue.code}-${idx}`}>
                      [{issue.severity}] {issue.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Real MOC3 Validation Status — NO fake canvas preview */}
          <div className="mt-2 border-t border-[var(--border-subtle)] pt-3" data-live2d-moc3-gate>
            <div className="mb-1 font-semibold text-[var(--text-primary)]">2. 真实 .moc3 导出验证与预览策略</div>
            <p className={hint}>
              未接入真实 Live2D Cubism 5 SDK Core（<code>live2dcubismcore.min.js</code>）或 PSD2Live 运行时，<strong>本面板不显示任何 Canvas 伪预览</strong>。
            </p>
            {moc3Report ? (
              <div className="mt-2 space-y-1 rounded-xl border border-[var(--border-subtle)] p-2.5 text-[11px]">
                <div className="font-semibold text-amber-300">
                  {moc3Report.ok
                    ? `仅静态结构校验通过：${moc3Report.moc3?.path}（Cubism v${moc3Report.moc3?.version}，${moc3Report.moc3?.bytes} bytes；官方 Cubism SDK / VTube Studio 运行时未验）`
                    : `校验失败（${moc3Report.issues.length} 项错误）`}
                </div>
                {moc3Report.issues.map((msg, i) => (
                  <div key={i} className="text-amber-200">
                    • {msg}
                  </div>
                ))}
                {moc3Report.warnings.map((msg, i) => (
                  <div key={i} className="text-[var(--text-secondary)]">
                    ! {msg}
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-amber-200">
                尚未导入真实 <code>.moc3</code> 导出目录；安装 PSD2Live 并导出后，点击上方「校验真实 .moc3 导出目录」核验二进制头、<code>.model3.json</code> 引用与 <code>physics3.json</code> 参数匹配。
              </p>
            )}
          </div>
        </div>

        {/* Right: Shared FaceFrame -> Cubism Parameter Telemetry (No Camera, No Fake Canvas) */}
        <div className="flex min-w-0 flex-col gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[var(--text-primary)]">3. 共享 FaceFrame → Cubism 参数映射（纯数值预检）</span>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={followLiveFace}
                onChange={e => setFollowLiveFace(e.target.checked)}
              />
              读取上方共享 FaceFrame
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <label className="inline-flex items-center gap-1">
              <input type="checkbox" checked={mirror} onChange={e => setMirror(e.target.checked)} />
              自拍镜像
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
            {!followLiveFace && (
              <div className="flex flex-wrap gap-1">
                {LIVE2D_SYNTHETIC_POSES.map(preset => (
                  <button
                    key={preset.id}
                    type="button"
                    className={button + (poseId === preset.id ? ' ring-1 ring-[var(--accent)]' : '')}
                    onClick={() => setPoseId(preset.id)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div
            data-live2d-param-telemetry
            className="grid grid-cols-2 gap-1.5 font-mono text-[11px] sm:grid-cols-3"
          >
            {CUBISM_STANDARD_PARAMETERS.map(spec => (
              <div
                key={spec.id}
                className="rounded-lg border border-[var(--border-subtle)] px-2 py-1"
                title={`${spec.label} [${spec.min}, ${spec.max}]`}
              >
                <div className="truncate text-[10px] text-[var(--text-muted)]">{spec.id}</div>
                <div className="font-semibold text-[var(--text-primary)]">
                  {(mappedParams[spec.id] ?? spec.defaultValue).toFixed(2)}
                </div>
              </div>
            ))}
          </div>
          <p className={hint}>
            说明：此处仅验证共享 <code>FaceFrame</code> 到 Cubism 5 标准参数（<code>ParamAngleX/Y/Z</code>、<code>ParamEyeL/ROpen</code>、<code>ParamMouthOpenY</code> 等）的数值映射与限幅，非实时 Live2D 渲染。
          </p>
        </div>
      </div>

      {/* Local Toolchain Detection & Required Official Downloads */}
      <details className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4 text-xs" open>
        <summary className="flex cursor-pointer items-center gap-1.5 font-semibold text-[var(--text-primary)]">
          <Wrench size={14} />
          本机外部工具链实测结果与必需官方下载清单（探测时间：{preflight.probedAt}）
        </summary>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {preflight.tools.map(tool => (
            <div
              key={tool.id}
              className="rounded-xl border border-[var(--border-subtle)] p-2.5 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2 font-medium">
                <span className="truncate text-[var(--text-primary)]">{tool.name}</span>
                <span className={tool.available ? 'text-emerald-400' : tool.blockingForMoc3 ? 'text-amber-300' : 'text-[var(--text-muted)]'}>
                  {tool.available ? '可用' : tool.blockingForMoc3 ? '阻断缺失' : '缺失'}
                </span>
              </div>
              <div className="mt-1 font-mono text-[10px] text-[var(--text-secondary)]">
                版本：{tool.version || '未安装'} · 要求：{tool.requiredVersion}
              </div>
              <div className="mt-1 text-[10px] text-[var(--text-muted)]">{tool.detail}</div>
            </div>
          ))}
        </div>

        <div className="mt-4 space-y-2 border-t border-[var(--border-subtle)] pt-3">
          <div className="font-semibold text-[var(--text-primary)]">解除阻塞所需的官方下载、容量、许可与下一步</div>
          {LIVE2D_OFFICIAL_PREREQUISITES.map(req => (
            <div key={req.id} className="rounded-xl border border-[var(--border-subtle)] p-2.5 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-primary)]">{req.name}</span>
                <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                  {req.requiredVersion} · {req.estimatedSize}
                </span>
              </div>
              <div className="mt-1 text-[var(--text-secondary)]">许可：{req.license}</div>
              <div className="mt-0.5 text-[var(--text-muted)]">硬件/说明：{req.hardwareNote}</div>
              <div className="mt-0.5 text-[var(--text-muted)]">下一步：{req.nextStep}</div>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}
