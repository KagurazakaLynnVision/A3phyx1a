import { GlassRange } from './liquid-glass/glass-slider';
import { useEffect, useId, useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { ChevronsLeftRight, Copy, ImagePlus } from 'lucide-react';
import { InzoneM10s } from './InzoneM10s';
import { isBackgroundThrottled, subscribeThrottleState } from '../lib/gameModeRuntime';
import { bridge, isTauri, type DisplayFilterStatus, type NvidiaStatus } from '../lib/tauriBridge';
import { featureDisabledMessage, isFeatureEnabled } from '../config/featureFlags';
import { copyTextSafe } from '../lib/clipboard';
import { downloadNip, generateSharpenNipXml } from '../data/nvidiaPresets';

import {
  DISPLAY_COLOR_PRESETS as presets,
  buildFreestyleRecipe,
  channelTable,
  resolvePresetId,
  type DisplayColorParams,
  type PresetBrand,
  type PresetId,
} from '../data/displayColorPresets';

const storageKey = 'apex-studio-display-color-v2';
const ids = Object.keys(presets) as PresetId[];
const m10sIds = ids.filter(k => presets[k].brand === 'm10s');
const zowieIds = ids.filter(k => presets[k].brand === 'zowie');
const sceneIds = ids.filter(k => presets[k].brand === 'scene');
type BrandFilter = 'all' | 'm10s' | 'zowie' | 'scene';
type SliderKey = 'gamma' | 'blackBoost' | 'brightness' | 'contrast' | 'redGain' | 'greenGain' | 'blueGain' | 'saturation' | 'sharpness';
const controls: [SliderKey, string, number, number][] = [
  ['gamma', '伽马 Gamma', 1.6, 2.6], ['blackBoost', '黑平衡 / 暗度平衡', 0, 20],
  ['brightness', '亮度', 20, 100], ['contrast', '对比度', 20, 100],
  ['redGain', '红通道增益', 50, 100], ['greenGain', '绿通道增益', 50, 100],
  ['blueGain', '蓝通道增益', 50, 100], ['saturation', 'N 卡数字振动（饱和度）', 0, 100],
  ['sharpness', 'N 卡锐利度（NIS 2.0）', 0, 100],
];

type Selection = { id: PresetId; params: DisplayColorParams };

function load(initial?: PresetId): Selection {
  if (initial) return { id: initial, params: presets[initial].params };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null') as { id?: string; params?: DisplayColorParams } | null;
    const resolved = saved?.id ? resolvePresetId(saved.id) : null;
    if (saved?.params && resolved && controls.every(([key, , min, max]) =>
      Number.isFinite(saved.params![key]) && saved.params![key] >= min && saved.params![key] <= max)) {
      return { id: resolved, params: saved.params };
    }
  } catch { /* Storage may be unavailable. */ }
  return { id: 'default', params: presets.default.params };
}

function profileOf({ id, params }: Selection) {
  const { sharpness: _, ...curve } = params;
  return { ...curve, presetId: id, useNvidiaDvc: true };
}

const PREVIEW_SCENES = [
  { id: 'breakerwharf', label: '碎岸码头 (S21)', src: `${import.meta.env.BASE_URL}guides/bm_s21_breakerwharf.webp`, refSrc: `${import.meta.env.BASE_URL}guides/bm_s15_breakerwharf_ref.webp` },
  { id: 'cliffside', label: '悬崖 (S21)', src: `${import.meta.env.BASE_URL}guides/bm_s21_cliffside.webp` },
  { id: 'solarpods', label: '太阳能舱 (S21)', src: `${import.meta.env.BASE_URL}guides/bm_s21_solarpods.webp` },
] as const;

const defaultImage = PREVIEW_SCENES[0].src;
const button = 'rounded-xl px-3 py-2 font-medium disabled:opacity-50 disabled:cursor-not-allowed';

export type NisGateMode = 'preview' | 'loading' | 'error' | 'unverified' | 'ready';

export interface NisGateInput {
  isTauriEnv: boolean;
  statusLoaded: boolean;
  status: NvidiaStatus | null;
  statusError: string;
  colorFilterEnabled: boolean;
  sharpness: number;
}

export interface NisGateState {
  mode: NisGateMode;
  badgeLabel: string;
  detail: string;
  canApplyNative: boolean;
  canDisableNative: boolean;
  showApplyButton: boolean;
  exportLevel: number;
  exportLabel: string;
}

export function resolveNisGateState(input: NisGateInput): NisGateState {
  const { isTauriEnv, statusLoaded, status, statusError, colorFilterEnabled, sharpness } = input;
  const exportLevel = colorFilterEnabled ? sharpness : 0;
  const exportLabel = colorFilterEnabled && sharpness > 0 ? '导出锐化 .nip' : '导出关闭锐化 .nip';
  const showApplyButton = colorFilterEnabled && sharpness > 0;

  if (!isTauriEnv) {
    return {
      mode: 'preview',
      badgeLabel: '网页预览模拟 · 仅手动导出',
      detail: '当前为网页预览模式，不会修改真实显卡配置；已禁用直接写入与关闭按钮，仍可预览画面效果并手动导出 .nip 文件。',
      canApplyNative: false,
      canDisableNative: false,
      showApplyButton,
      exportLevel,
      exportLabel,
    };
  }

  if (statusError) {
    return {
      mode: 'error',
      badgeLabel: '组件状态读取失败 · 仅手动导出',
      detail: `无法读取 NVIDIA 组件校验状态（${statusError}），已禁用直接写入与关闭按钮。请先导出 .nip，在官方发布页手动核验工具后自行导入。`,
      canApplyNative: false,
      canDisableNative: false,
      showApplyButton,
      exportLevel,
      exportLabel,
    };
  }

  if (!statusLoaded) {
    return {
      mode: 'loading',
      badgeLabel: '正在核验组件 · 仅手动导出',
      detail: '正在检查随包 NVIDIA Profile Inspector 的 SHA-256 校验状态，完成前暂禁用直接写入与关闭按钮。',
      canApplyNative: false,
      canDisableNative: false,
      showApplyButton,
      exportLevel,
      exportLabel,
    };
  }

  if (status?.inspectorAvailable !== true) {
    return {
      mode: 'unverified',
      badgeLabel: '组件未通过校验 · 仅手动导出',
      detail: '仅 Windows 版可使用通过 SHA-256 校验的随包组件。应用不会自动下载或运行用户目录中的工具。请导出 .nip，在官方发布页手动核验工具后自行导入。',
      canApplyNative: false,
      canDisableNative: false,
      showApplyButton,
      exportLevel,
      exportLabel,
    };
  }

  return {
    mode: 'ready',
    badgeLabel: '已通过 SHA-256 校验',
    detail: '',
    canApplyNative: showApplyButton,
    canDisableNative: true,
    showApplyButton,
    exportLevel,
    exportLabel,
  };
}

export function DisplayColorStudio({ compact, initialPresetId }: { compact?: boolean; initialPresetId?: PresetId }) {
  const filterId = 'studio-' + useId().replace(/:/g, '');
  const [selection, setSelection] = useState(() => load(initialPresetId));
  const [brandFilter, setBrandFilter] = useState<BrandFilter>('all');
  const { id, params } = selection;
  const preset = presets[id];
  const presetParams: DisplayColorParams = preset.params;
  const sharp = params.sharpness * 0.0022;
  const profile = profileOf(selection);
  const modified = controls.some(([key]) => params[key] !== presetParams[key]);
  const [split, setSplit] = useState(50);
  const [image, setImage] = useState<string>(defaultImage);
  const [showS15Ref, setShowS15Ref] = useState(false);
  const [isWide, setIsWide] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1280 : false));
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1280px)');
    const onChange = () => setIsWide(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const { getRootProps, getInputProps, isDragActive, open: openScreenshotPicker } = useDropzone({
    accept: { 'image/*': [] },
    multiple: false,
    noClick: true,
    onDropAccepted: (files) => {
      const file = files[0];
      if (!file) return;
      setImageError(false);
      setShowS15Ref(false);
      setImage(URL.createObjectURL(file));
    },
  });
  const [status, setStatus] = useState<DisplayFilterStatus>();
  const [nvidiaStatus, setNvidiaStatus] = useState<NvidiaStatus | null>(null);
  const [nvidiaStatusLoaded, setNvidiaStatusLoaded] = useState(false);
  const [nvidiaStatusError, setNvidiaStatusError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sharpBusy, setSharpBusy] = useState(false);
  const [sharpMsg, setSharpMsg] = useState('');
  const [freestyleMsg, setFreestyleMsg] = useState('');
  const [error, setError] = useState('');
  const freestyle = buildFreestyleRecipe(id, params);
  const [imageError, setImageError] = useState(false);
  const revision = useRef(0);
  const autoSyncTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => {
    if (autoSyncTimer.current) window.clearTimeout(autoSyncTimer.current);
  }, []);

  useEffect(() => () => {
    if (image.startsWith('blob:')) URL.revokeObjectURL(image);
  }, [image]);

  useEffect(() => {
    if (!isTauri()) {
      setNvidiaStatus(null);
      setNvidiaStatusError('');
      setNvidiaStatusLoaded(true);
      return;
    }
    let active = true;
    bridge.getNvidiaStatus()
      .then((next) => {
        if (!active) return;
        setNvidiaStatus(next);
        setNvidiaStatusError('');
        setNvidiaStatusLoaded(true);
      })
      .catch((e) => {
        if (!active) return;
        setNvidiaStatus(null);
        setNvidiaStatusError(String(e));
        setNvidiaStatusLoaded(true);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (busy) return;
    const id = ++revision.current;
    async function refresh() {
      try {
        const next = await bridge.getDisplayFilterStatus();
        if (revision.current === id) setStatus(next);
      } catch (e) {
        if (revision.current === id) setError(String(e));
      }
    }
    void refresh();
    const timer = status?.autoEnabled ? window.setInterval(() => {
      if (!isBackgroundThrottled()) void refresh();
    }, 2500) : undefined;
    const unsubscribe = subscribeThrottleState((throttled) => {
      if (!throttled) void refresh();
    });
    return () => {
      revision.current++;
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [busy, status?.autoEnabled]);

  async function run(action: () => Promise<DisplayFilterStatus>) {
    if (autoSyncTimer.current) {
      window.clearTimeout(autoSyncTimer.current);
      autoSyncTimer.current = undefined;
    }
    revision.current++;
    setBusy(true);
    setError('');
    try {
      setStatus(await action());
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  function persist(next: Selection) {
    try { localStorage.setItem(storageKey, JSON.stringify(next)); }
    catch { setError('无法保存调色参数，请检查本地存储权限。'); }
  }

  const colorFilterEnabled = isFeatureEnabled('displayColorFilter');
  const nisGate = resolveNisGateState({
    isTauriEnv: isTauri(),
    statusLoaded: nvidiaStatusLoaded,
    status: nvidiaStatus,
    statusError: nvidiaStatusError,
    colorFilterEnabled,
    sharpness: params.sharpness,
  });

  function change(next: Selection) {
    setSelection(next);
    persist(next);
    const curveChanged = id !== next.id || controls.slice(0, 8).some(([key]) => params[key] !== next.params[key]);
    if (colorFilterEnabled && status?.autoEnabled && curveChanged) {
      if (autoSyncTimer.current) window.clearTimeout(autoSyncTimer.current);
      autoSyncTimer.current = window.setTimeout(() => {
        void bridge.setDisplayFilterAuto(true, profileOf(next)).catch(e => setError(String(e)));
      }, 140);
    }
  }

  function slider([key, title, min, max]: typeof controls[number]) {
    return <label key={key} className="grid gap-1.5">
      <span className="flex justify-between gap-2">{title}
        <output className="font-mono text-[var(--accent-text)]">{key === 'gamma' ? params[key].toFixed(2) : params[key]}</output>
      </span>
      <GlassRange className="w-full"
        min={min} max={max}
        step={key === 'gamma' ? 0.05 : 1} value={params[key]} disabled={busy}
        onChange={event => change({ id, params: { ...params, [key]: event.target.valueAsNumber } })} />
    </label>;
  }

  const disabled = busy || !status?.supported;
  const label = !status ? '正在检测…' : !status.supported ? '仅 Windows 桌面端可用'
    : status.applied ? '运行中' : status.autoEnabled ? '待机监听 Apex' : '未开启';

  const compactBrand: PresetBrand = initialPresetId ? presets[initialPresetId].brand : 'm10s';
  const compactIds: PresetId[] = [
    ...(compactBrand === 'zowie' ? zowieIds : m10sIds),
    'default',
  ];

  function renderPresetCard(key: PresetId) {
    const item = presets[key];
    const active = id === key;
    return (
      <button
        type="button"
        key={key}
        aria-pressed={active}
        disabled={busy}
        onClick={() => change({ id: key, params: item.params })}
        className="liquid-glass-btn rounded-2xl p-3 text-left"
      >
        <div className="flex items-center justify-between gap-1.5">
          <strong className="truncate">{item.name}</strong>
          <span
            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${
              item.kind === 'pro'
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'bg-slate-500/10 text-[var(--text-muted)]'
            }`}
          >
            {item.badge}
          </span>
        </div>
        <span className="mt-1 block truncate text-[11px] text-[var(--text-muted)]">{item.tags}</span>
      </button>
    );
  }

  return (
    <>
    {!compact && <h1 className="sr-only">调色滤镜</h1>}
    {!compact && <InzoneM10s />}
    <div className="gemini-surface mt-4 rounded-3xl p-4 text-xs">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
            style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
          >
            GPU 调色模拟 · N 卡管线
          </span>
          <span className="text-[11px] text-[var(--text-muted)]">
            一键应用系统 Gamma 曲线与 NVIDIA 数字振动（退出自动还原）；NIS 锐化需单独写入，退出不会自动还原。
          </span>
        </div>
        {status && (
          <span className="rounded-full bg-slate-500/10 px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
            {status.dvcSupported
              ? status.dvcApplied && status.dvcCurrent !== null && status.dvcCurrent !== undefined
                ? `NVAPI 数字振动运行中 · ${status.dvcCurrent}`
                : 'NVAPI 数字振动已就绪'
              : 'NVAPI 数字振动：仅 Windows N 卡实机生效'}
          </span>
        )}
      </div>
      {compact ? (
        <div className="mb-3 grid grid-cols-2 gap-2">
          {compactIds.map(renderPresetCard)}
        </div>
      ) : (
        <div className="mb-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="liquid-glass-segment inline-flex items-center gap-1 rounded-2xl p-1">
              {([
                ['all', '全部档位'],
                ['scene', '场景还原'],
                ['m10s', 'Sony M10S 档位'],
                ['zowie', 'ZOWIE 卓威档位'],
              ] as const).map(([key, text]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setBrandFilter(key)}
                  className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                    brandFilter === key
                      ? 'liquid-glass-lens text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {text}
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-pressed={id === 'default'}
              disabled={busy}
              onClick={() => change({ id: 'default', params: presets.default.params })}
              className="liquid-glass-btn rounded-xl px-3 py-1.5 text-xs font-medium"
            >
              标准原色 (sRGB)
            </button>
          </div>

          {(brandFilter === 'all' || brandFilter === 'scene') && sceneIds.length > 0 && (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wide text-[var(--text-secondary)]">
                  经典地图 / 场景还原滤镜
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">老版本残月冷钢蓝 · 全走 N 卡实效</span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {sceneIds.map(renderPresetCard)}
              </div>
            </div>
          )}

          {(brandFilter === 'all' || brandFilter === 'm10s') && (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wide text-[var(--text-secondary)]">
                  Sony INZONE M10S 预设档位
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">FPS Pro+ / FPS Pro (TN 模拟) / Game 1</span>
              </div>
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                {m10sIds.map(renderPresetCard)}
              </div>
            </div>
          )}

          {(brandFilter === 'all' || brandFilter === 'zowie') && (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wide text-[var(--text-secondary)]">
                  ZOWIE 卓威 XL 系列预设档位
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">Gamer 2 / FPS 1 / FPS 2 / Standard</span>
              </div>
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                {zowieIds.map(renderPresetCard)}
              </div>
            </div>
          )}
        </div>
      )}
      <p className="mb-3 leading-relaxed text-[var(--text-muted)]">{preset.tags} · {preset.source}{preset.note && <><br />{preset.note}</>}</p>
      {(() => {
        const previewPane = (
          <div {...getRootProps()} className="relative min-w-0">
            <input {...getInputProps()} aria-label="拖拽上传对比截图" />
            {isDragActive && (
              <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-[var(--accent)] bg-black/55 text-xs font-semibold text-white backdrop-blur-sm">
                松开即可载入截图进行色彩对比
              </div>
            )}
            <svg className="sr-only" aria-hidden="true">
              <defs>
                <filter id={filterId} colorInterpolationFilters="sRGB">
                  <feColorMatrix in="SourceGraphic" type="saturate" values={String(params.saturation / 50)} result="dvc" />
                  <feComponentTransfer in="dvc" result="graded">
                    <feFuncR type="table" tableValues={channelTable(params, params.redGain, 0)} />
                    <feFuncG type="table" tableValues={channelTable(params, params.greenGain, 1)} />
                    <feFuncB type="table" tableValues={channelTable(params, params.blueGain, 2)} />
                  </feComponentTransfer>
                  <feConvolveMatrix in="graded" order="3" kernelMatrix={`0 ${-sharp} 0 ${-sharp} ${1 + 4 * sharp} ${-sharp} 0 ${-sharp} 0`} edgeMode="duplicate" preserveAlpha="true" />
                </filter>
              </defs>
            </svg>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{preset.name} · {modified ? '自定义' : '画面对比'}</h2>
              <div className="flex flex-wrap items-center gap-1.5">
                {PREVIEW_SCENES.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => {
                      setImageError(false);
                      setShowS15Ref(false);
                      setImage(sc.src);
                    }}
                    className={`cursor-pointer rounded-lg border px-2 py-1 text-[10.5px] font-medium transition-colors ${
                      image === sc.src
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                        : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {sc.label}
                  </button>
                ))}
                {image === PREVIEW_SCENES[0].src && (
                  <button
                    type="button"
                    onClick={() => setShowS15Ref((v) => !v)}
                    className={`cursor-pointer rounded-lg border px-2 py-1 text-[10.5px] font-medium transition-colors ${
                      showS15Ref
                        ? 'border-amber-500/50 bg-amber-500/15 text-[var(--warning)]'
                        : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {showS15Ref ? '切回滤镜模拟' : '对比 S15 原版参考'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={openScreenshotPicker}
                  className="flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 hover:bg-white/10 focus-visible:ring-2"
                >
                  <ImagePlus size={14} /> 换图 / 拖入截图
                </button>
              </div>
            </div>
            <div className="relative isolate select-none overflow-hidden rounded-xl bg-black text-white focus-within:ring-2 focus-within:ring-emerald-400">
              <img className="block w-full" src={image} alt="游戏截图原图" draggable={false}
                onError={() => { setImageError(true); setImage(defaultImage); }} />
              <img className="absolute inset-0 h-full w-full" src={showS15Ref && image === PREVIEW_SCENES[0].src ? PREVIEW_SCENES[0].refSrc : image} alt="" draggable={false}
                style={{
                  filter: showS15Ref && image === PREVIEW_SCENES[0].src ? 'none' : `url(#${filterId})`,
                  clipPath: `inset(0 0 0 ${split}%)`,
                }} />
              <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow" style={{ left: `${split}%` }}>
                <span className="absolute left-1/2 top-1/2 grid h-8 w-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-black shadow-lg">
                  <ChevronsLeftRight size={18} />
                </span>
              </div>
              <div className="absolute inset-x-2 top-2 flex justify-between text-[11px] font-medium">
                <span className="rounded-md bg-black/70 px-2 py-1">
                  {image.startsWith('blob:') ? '原图（sRGB）' : '原图（S21 新残月 / sRGB）'}
                </span>
                <span className="rounded-md bg-black/70 px-2 py-1">
                  {showS15Ref && image === PREVIEW_SCENES[0].src ? 'S15 旧版实拍参考' : `${preset.name} 模拟`}
                </span>
              </div>
              <input type="range" min={0} max={100} value={split} aria-label="拖动对比原图与调色模拟画面"
                className="absolute inset-0 m-0 h-full w-full cursor-ew-resize touch-none opacity-0"
                onChange={event => setSplit(event.target.valueAsNumber)} />
            </div>
            {imageError && <p role="alert">图片加载失败，请重新选择截图。</p>}
          </div>
        );

        const controlsPane = (
          <details open={!compact} className="mt-3 min-w-0 xl:mt-0">
            <summary className="cursor-pointer text-sm font-semibold">N 卡自由调色盘</summary>
            <div className="my-3 flex items-center justify-between gap-2">
              <strong>N 卡实效参数（自动切换 / 退出还原）</strong>
              <button type="button" className={`liquid-glass-btn ${button}`} disabled={busy} onClick={() => change({ id, params: preset.params })}>重置为预设</button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">{controls.slice(0, 8).map(slider)}</div>
            <h3 className="my-3 font-semibold">Apex 独立 Profile（点下方按钮写入）</h3>
            <div className="grid gap-3 sm:grid-cols-2">{controls.slice(8).map(slider)}</div>
          </details>
        );

        if (!compact && isWide) {
          return (
            <Group orientation="horizontal" className="items-start">
              <Panel defaultSize="60%" minSize="38%" className="min-w-0 pr-2.5">
                {previewPane}
              </Panel>
              <Separator
                aria-label="拖动调整画面对比与调色盘宽度"
                className="group relative flex w-3 shrink-0 cursor-col-resize items-center justify-center self-stretch rounded-full transition-colors hover:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
              >
                <span className="h-10 w-1 rounded-full bg-[var(--border-strong)] transition-colors group-hover:bg-[var(--accent)]" />
              </Separator>
              <Panel defaultSize="40%" minSize="26%" className="min-w-0 pl-2.5">
                {controlsPane}
              </Panel>
            </Group>
          );
        }

        return (
          <div className={compact ? '' : 'grid items-start gap-5'}>
            {previewPane}
            {controlsPane}
          </div>
        );
      })()}
      {!colorFilterEnabled && (
        <p className="my-3 rounded-xl bg-amber-500/12 px-3 py-2 text-[11px] text-[var(--warning)]">
          {featureDisabledMessage('displayColorFilter')}
        </p>
      )}
      <div className="my-3 flex flex-wrap items-center justify-between gap-2">
        <button type="button" role="switch" aria-checked={!!status?.autoEnabled} disabled={disabled || (!status?.autoEnabled && !colorFilterEnabled)}
          className="flex items-center gap-2 text-left disabled:opacity-50"
          onClick={() => {
            const nextEnabled = !status?.autoEnabled;
            if (nextEnabled && !colorFilterEnabled) {
              setError(featureDisabledMessage('displayColorFilter'));
              return;
            }
            void run(() => { if (nextEnabled) persist(selection); return bridge.setDisplayFilterAuto(nextEnabled, profile); });
          }}>
          <span className={`w-8 shrink-0 rounded-full p-0.5 ${status?.autoEnabled ? 'bg-[var(--accent)]' : 'bg-slate-500'}`}>
            <span className={`block h-3.5 w-3.5 rounded-full transition-transform ${status?.autoEnabled ? 'translate-x-3.5 bg-[var(--accent-fg)]' : 'bg-white'}`} />
          </span>
          打开 Apex 自动切换滤镜（退出自动还原）
        </button>
        <span role="status" className={`rounded-full px-2 py-1 ${status?.applied ? 'bg-emerald-500/15 text-[var(--accent-text)]' : 'bg-slate-500/10'}`}>
          {label}
          {status?.applied && ' · ' + (presets[status.activePresetId as PresetId]?.name ?? status.activePresetId)}
          {status?.dvcApplied && status.dvcCurrent !== null && status.dvcCurrent !== undefined && ` · 数字振动 ${status.dvcCurrent}`}
        </span>
      </div>
      <div className="flex gap-2">
        {colorFilterEnabled && (
          <button type="button" className={`liquid-glass-btn-primary ${button}`} disabled={disabled} onClick={() => {
            if (!colorFilterEnabled) { setError(featureDisabledMessage('displayColorFilter')); return; }
            void run(() => { persist(selection); return bridge.applyDisplayColorFilter(profile); });
          }}>应用 N 卡滤镜</button>
        )}
        <button type="button" className={`liquid-glass-btn ${button}`} disabled={disabled} onClick={() => run(bridge.restoreDisplayFilter)}>还原原始色彩与振动</button>
      </div>

      {/* NVIDIA driver-level NIS 2.0 sharpening (real edge sharpening, Apex-only profile) */}
      <div
        className="mt-4 space-y-2 rounded-2xl border p-3.5 text-xs"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-[var(--text-primary)]">N 卡驱动级锐化 · 复原 M10S / 卓威清晰度</strong>
              <span className="rounded-full bg-slate-500/10 px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                {nisGate.badgeLabel}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              当前锐利度 <span className="font-mono font-semibold text-[var(--text-primary)]">{params.sharpness}</span>%（写入 Apex 独立 Profile，不动桌面；推荐 25–50 防过锐白边）。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {nisGate.showApplyButton && (
              <button
                type="button"
                disabled={sharpBusy || !nisGate.canApplyNative}
                onClick={async () => {
                  if (!nisGate.canApplyNative) {
                    setSharpMsg(nisGate.detail || featureDisabledMessage('displayColorFilter'));
                    return;
                  }
                  const lvl = params.sharpness;
                  if (lvl > 0 && !colorFilterEnabled) {
                    setSharpMsg(featureDisabledMessage('displayColorFilter'));
                    return;
                  }
                  setSharpBusy(true);
                  setSharpMsg('');
                  try {
                    const xml = generateSharpenNipXml(lvl);
                    const msg = await bridge.applyNvidiaPreset('sharpen', xml);
                    setSharpMsg(msg);
                  } catch (e) {
                    setSharpMsg(`写入失败：${String(e)}`);
                  } finally {
                    setSharpBusy(false);
                  }
                }}
                className={`liquid-glass-btn-primary ${button}`}
              >
                {sharpBusy ? '写入中…' : `写入 N 卡锐化 (${params.sharpness}%)`}
              </button>
            )}
            <button
              type="button"
              disabled={sharpBusy || !nisGate.canDisableNative}
              onClick={async () => {
                if (!nisGate.canDisableNative) {
                  setSharpMsg(nisGate.detail);
                  return;
                }
                setSharpBusy(true);
                setSharpMsg('');
                try {
                  const msg = await bridge.applyNvidiaPreset('sharpen_off', generateSharpenNipXml(0));
                  setSharpMsg(msg);
                } catch (e) {
                  setSharpMsg(`关闭失败：${String(e)}`);
                } finally {
                  setSharpBusy(false);
                }
              }}
              className={`liquid-glass-btn ${button}`}
            >
              关闭锐化
            </button>
            <button
              type="button"
              onClick={() => {
                const level = nisGate.exportLevel;
                try {
                  downloadNip(`ApexLegends_NIS_${level}.nip`, generateSharpenNipXml(level));
                  setSharpMsg('请在手动核验的 NVIDIA Profile Inspector 中导入 .nip 文件。');
                } catch (e) {
                  setSharpMsg(String(e));
                }
              }}
              className={`liquid-glass-btn ${button}`}
            >
              {nisGate.exportLabel}
            </button>
          </div>
        </div>
        {nisGate.mode !== 'ready' && (
          <p role="status" className="text-[11px] leading-relaxed text-[var(--text-muted)]">
            {nisGate.detail}
          </p>
        )}
        {sharpMsg && <p role="status" className="text-[11px] font-medium text-[var(--accent-text)]">{sharpMsg}</p>}
        <p className="text-[10.5px] leading-relaxed text-[var(--text-muted)]">
          原理：通过官方 <code>nvidiaProfileInspector</code> 写入驱动原生 <strong>NIS 2.0</strong> 四项参数（<code>0x00598949 / 0x00ABAC31 / 0x00ABAC21 / 0x00ABAB21</code>，含 <code>r5apex_dx12.exe</code>），零注入。若新驱动未生效，请先在 NVIDIA App / 控制面板 →「管理 3D 设置」→「图像缩放」启用一次以激活驱动管线。
        </p>
      </div>
      {/* NVIDIA Freestyle (Alt+F3) in-game filter preset (.ini) */}
      <div
        className="mt-3 space-y-2 rounded-2xl border p-3.5 text-xs"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <strong className="text-[var(--text-primary)]">N 卡 Alt+F3 游戏滤镜 · 局部光照 / Clarity / HDR（1D LUT 做不到的部分）</strong>
            <p className="mt-0.5 leading-relaxed text-[11px] text-[var(--text-muted)]">
              {freestyle.summary}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={async () => {
                const ok = await copyTextSafe(freestyle.summary);
                setFreestyleMsg(ok ? '已复制 Alt+F3 参数，进游戏按 Alt+F3 照填即可（注意不要与上方色彩曲线叠开）。' : '复制失败，请手动选中参数复制。');
              }}
              className={`liquid-glass-btn inline-flex items-center gap-1.5 ${button}`}
            >
              <Copy size={13} /> 复制参数
            </button>
          </div>
        </div>
        {freestyleMsg && <p role="status" className="text-[11px] font-medium text-[var(--accent-text)]">{freestyleMsg}</p>}
        <p className="text-[10.5px] leading-relaxed text-[var(--text-muted)]">
          能力边界（<strong>二选一，切勿叠开</strong>）：上方「1D LUT + NVAPI 数字振动」零注入即可精准还原全局影调、暖中性岩色与饱和度（退出自动还原）；若需要<strong>局部阴影/高光分离、Clarity 清晰度、HDR Toning</strong>，请关闭上方桌面滤镜并按此配方在 <strong>Alt+F3 游戏滤镜</strong> 内手填（<strong>紫树选择性转绿 / 原版天空盒 / 体积雾</strong> 需语义遮罩或引擎资产，零注入手段均无法实现）。因 NVIDIA 未公开 Freestyle <code>.ini</code> 序列化规范，暂不提供未经实机验证的导出文件。
        </p>
      </div>
      {(error || status?.lastError || status?.dvcLastError) && (
        <p role="alert" className="mt-2 text-[var(--danger)]">
          {[...new Set([error, status?.lastError, status?.dvcLastError].filter(Boolean))].join(' · ')}
        </p>
      )}
      <div className="mt-3 space-y-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
        <p>零注入 N 卡链路：数字振动直接调用官方 <code>nvapi64.dll</code>（<code>NvAPI_SetDVCLevelEx</code>，与 VibranceGUI 同源）；色彩曲线写入显卡显示 LUT（与 N 卡控制面板「调整桌面颜色设置」同源）；锐化写入 Apex 独立 NIS 2.0 Profile；均不读写游戏内存，但无法保证 EA Javelin 零风险。自动模式下退出 Apex 或关闭小水怪实验室时尝试自动还原色彩与数字振动。</p>
        <p>若希望完全不改动桌面色彩或担心反作弊对背景工具敏感，请关闭上方自动切换并改用「N 卡 Alt+F3 游戏滤镜」；DyAc+ 动态清晰度仍需通过显示器 OSD 调整。</p>
      </div>
    </div>
    </>
  );
}
