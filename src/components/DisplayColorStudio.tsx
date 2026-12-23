import { useEffect, useId, useRef, useState } from 'react';
import { ChevronsLeftRight, ImagePlus } from 'lucide-react';
import { bridge, type DisplayFilterStatus } from '../lib/tauriBridge';
import { generateSharpenNipXml } from '../data/nvidiaPresets';

import {
  DISPLAY_COLOR_PRESETS as presets,
  channelTable,
  resolvePresetId,
  type DisplayColorParams,
  type PresetBrand,
  type PresetId,
} from '../data/displayColorPresets';

const storageKey = 'apex-studio-display-color-v1';
const ids = Object.keys(presets) as PresetId[];
const m10sIds = ids.filter(k => presets[k].brand === 'm10s');
const zowieIds = ids.filter(k => presets[k].brand === 'zowie');
type BrandFilter = 'all' | 'm10s' | 'zowie';
const controls: [keyof DisplayColorParams, string, number, number][] = [
  ['gamma', '伽马 Gamma', 1.6, 2.6], ['blackBoost', '黑平衡 / 暗度平衡', 0, 20],
  ['brightness', '亮度', 20, 100], ['contrast', '对比度', 20, 100],
  ['redGain', '红通道增益', 50, 100], ['greenGain', '绿通道增益', 50, 100],
  ['blueGain', '蓝通道增益', 50, 100], ['saturation', '饱和度 / Color Vibrance', 0, 100],
  ['sharpness', '锐利度', 0, 100],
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
  const { saturation, sharpness, ...curve } = params;
  return { ...curve, presetId: id };
}

const defaultImage = `${import.meta.env.BASE_URL}news/s31-winter-express.webp`;
const button = 'rounded-xl px-3 py-2 font-medium disabled:opacity-50 disabled:cursor-not-allowed';

export function DisplayColorStudio({ compact, initialPresetId }: { compact?: boolean; initialPresetId?: PresetId }) {
  const filterId = 'studio-' + useId().replace(/:/g, '');
  const [selection, setSelection] = useState(() => load(initialPresetId));
  const [brandFilter, setBrandFilter] = useState<BrandFilter>('all');
  const { id, params } = selection;
  const preset = presets[id];
  const sharp = params.sharpness * 0.0022;
  const profile = profileOf(selection);
  const modified = controls.some(([key]) => params[key] !== preset.params[key]);
  const [split, setSplit] = useState(50);
  const [image, setImage] = useState(defaultImage);
  const [status, setStatus] = useState<DisplayFilterStatus>();
  const [busy, setBusy] = useState(false);
  const [sharpBusy, setSharpBusy] = useState(false);
  const [sharpMsg, setSharpMsg] = useState('');
  const [error, setError] = useState('');
  const [imageError, setImageError] = useState(false);
  const revision = useRef(0);
  const autoSyncTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => {
    if (autoSyncTimer.current) window.clearTimeout(autoSyncTimer.current);
  }, []);

  useEffect(() => () => {
    if (image !== defaultImage) URL.revokeObjectURL(image);
  }, [image]);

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
      if (!document.hidden) void refresh();
    }, 2500) : undefined;
    return () => {
      revision.current++;
      window.clearInterval(timer);
    };
  }, [busy, status?.autoEnabled]);

  async function run(action: () => Promise<DisplayFilterStatus>) {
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

  function change(next: Selection) {
    setSelection(next);
    persist(next);
    const curveChanged = id !== next.id || controls.slice(0, 7).some(([key]) => params[key] !== next.params[key]);
    if (status?.autoEnabled && curveChanged) {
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
      <input type="range" className="gemini-slider my-1.5 w-full"
        style={{ backgroundSize: `${100 * (params[key] - min) / (max - min)}% 100%` }} min={min} max={max}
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
            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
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
    <div className="gemini-surface mt-4 rounded-3xl p-4 text-xs">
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
                ['m10s', 'Sony M10S 档位'],
                ['zowie', 'ZOWIE 卓威档位'],
              ] as const).map(([key, text]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setBrandFilter(key)}
                  className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                    brandFilter === key
                      ? 'liquid-glass-lens text-[var(--accent-text)]'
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

          {(brandFilter === 'all' || brandFilter === 'm10s') && (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wide text-[var(--text-secondary)]">
                  Sony INZONE M10S 预设档位
                </span>
                <span className="text-[10px] text-[var(--text-muted)]">FPS Pro+ / FPS Pro (TN 模拟) / Game 1</span>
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
                <span className="text-[10px] text-[var(--text-muted)]">Gamer 2 / FPS 1 / FPS 2 / Standard</span>
              </div>
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                {zowieIds.map(renderPresetCard)}
              </div>
            </div>
          )}
        </div>
      )}
      <p className="mb-3 leading-relaxed text-[var(--text-muted)]">{preset.tags} · {preset.source}{preset.note && <><br />{preset.note}</>}</p>
      <div className={compact ? '' : 'grid items-start gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(300px,1fr)]'}>
      <div>
      <svg className="sr-only" aria-hidden="true">
        <defs>
          <filter id={filterId} colorInterpolationFilters="sRGB">
            <feComponentTransfer>
              <feFuncR type="table" tableValues={channelTable(params, params.redGain)} />
              <feFuncG type="table" tableValues={channelTable(params, params.greenGain)} />
              <feFuncB type="table" tableValues={channelTable(params, params.blueGain)} />
            </feComponentTransfer>
            <feColorMatrix type="saturate" values={String(params.saturation / 50)} />
            <feConvolveMatrix order="3" kernelMatrix={`0 ${-sharp} 0 ${-sharp} ${1 + 4 * sharp} ${-sharp} 0 ${-sharp} 0`} preserveAlpha="true" />
          </filter>
        </defs>
      </svg>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">{preset.name} · {modified ? '自定义' : '画面对比'}</h4>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 hover:bg-white/10 focus-within:ring-2">
          <ImagePlus size={15} /> 换自己的游戏截图对比
          <input className="sr-only" type="file" accept="image/*" onChange={event => {
            const file = event.target.files?.[0];
            if (file) {
              setImageError(false);
              setImage(URL.createObjectURL(file));
            }
            event.target.value = '';
          }} />
        </label>
      </div>
      <div className="relative isolate select-none overflow-hidden rounded-xl bg-black text-white focus-within:ring-2 focus-within:ring-emerald-400">
        <img className="block w-full" src={image} alt="游戏截图原图" draggable={false}
          onError={() => { setImageError(true); setImage(defaultImage); }} />
        <img className="absolute inset-0 h-full w-full" src={image} alt="" draggable={false}
          style={{ filter: `url(#${filterId})`, clipPath: `inset(0 0 0 ${split}%)` }} />
        <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow" style={{ left: `${split}%` }}>
          <span className="absolute left-1/2 top-1/2 grid h-8 w-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-black shadow-lg">
            <ChevronsLeftRight size={18} />
          </span>
        </div>
        <div className="absolute inset-x-2 top-2 flex justify-between text-[10px] font-medium">
          <span className="rounded-md bg-black/70 px-2 py-1">原图（sRGB）</span>
          <span className="rounded-md bg-black/70 px-2 py-1">{preset.name} 模拟</span>
        </div>
        <input type="range" min={0} max={100} value={split} aria-label="拖动对比原图与调色模拟画面"
          className="absolute inset-0 m-0 h-full w-full cursor-ew-resize touch-none opacity-0"
          onChange={event => setSplit(event.target.valueAsNumber)} />
      </div>
      {imageError && <p role="alert">图片加载失败，请重新选择截图。</p>}
      </div>
      <details open={!compact} className="mt-3 xl:mt-0">
        <summary className="cursor-pointer text-sm font-semibold">自由调色盘</summary>
        <div className="my-3 flex items-center justify-between">
          <strong>GDI 实效参数</strong>
          <button type="button" className={`liquid-glass-btn ${button}`} disabled={busy} onClick={() => change({ id, params: preset.params })}>重置为预设</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">{controls.slice(0, 7).map(slider)}</div>
        <h5 className="my-3 font-semibold">预览模拟参考 · 硬件 / 驱动专属</h5>
        <div className="grid gap-3 sm:grid-cols-2">{controls.slice(7).map(slider)}</div>
      </details>
      </div>
      <div className="my-3 flex flex-wrap items-center justify-between gap-2">
        <button type="button" role="switch" aria-checked={!!status?.autoEnabled} disabled={disabled}
          className="flex items-center gap-2 text-left disabled:opacity-50"
          onClick={() => run(() => { if (!status?.autoEnabled) persist(selection); return bridge.setDisplayFilterAuto(!status?.autoEnabled, profile); })}>
          <span className={`w-8 shrink-0 rounded-full p-0.5 ${status?.autoEnabled ? 'bg-[var(--accent)]' : 'bg-slate-500'}`}>
            <span className={`block h-3.5 w-3.5 rounded-full transition-transform ${status?.autoEnabled ? 'translate-x-3.5 bg-[var(--accent-fg)]' : 'bg-white'}`} />
          </span>
          打开 Apex 自动切换滤镜（退出自动还原）
        </button>
        <span role="status" className={`rounded-full px-2 py-1 ${status?.applied ? 'bg-emerald-500/15 text-[var(--accent-text)]' : 'bg-slate-500/10'}`}>{label}{status?.applied && ' · ' + (presets[status.activePresetId as PresetId]?.name ?? status.activePresetId)}</span>
      </div>
      <div className="flex gap-2">
        <button type="button" className={`liquid-glass-btn-primary ${button}`} disabled={disabled} onClick={() => run(() => { persist(selection); return bridge.applyDisplayColorFilter(profile); })}>立即体验滤镜</button>
        <button type="button" className={`liquid-glass-btn ${button}`} disabled={disabled} onClick={() => run(bridge.restoreDisplayFilter)}>还原原始色彩</button>
      </div>

      {/* NVIDIA driver-level NIS 2.0 sharpening (real edge sharpening, Apex-only profile) */}
      <div
        className="mt-4 space-y-2 rounded-2xl border p-3.5 text-xs"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong className="text-[var(--text-primary)]">N 卡驱动级锐化 · 复原 M10S / 卓威清晰度</strong>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              当前锐利度 <span className="font-mono font-semibold text-[var(--text-primary)]">{params.sharpness}</span>%（写入 Apex 独立 Profile，不动桌面；推荐 25–50 防过锐白边）。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={sharpBusy}
              onClick={async () => {
                setSharpBusy(true);
                setSharpMsg('');
                try {
                  const lvl = Math.max(0, Math.min(100, Math.round(params.sharpness)));
                  const xml = generateSharpenNipXml(lvl);
                  const msg = await bridge.applyNvidiaPreset(lvl > 0 ? 'sharpen' : 'sharpen_off', xml);
                  setSharpMsg(msg);
                } catch (e) {
                  setSharpMsg(`写入失败：${String(e)}`);
                } finally {
                  setSharpBusy(false);
                }
              }}
              className={`liquid-glass-btn-primary ${button}`}
            >
              {sharpBusy ? '写入中…' : params.sharpness > 0 ? `写入 N 卡锐化 (${Math.round(params.sharpness)}%)` : '关闭 N 卡锐化'}
            </button>
            <button
              type="button"
              disabled={sharpBusy}
              onClick={async () => {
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
          </div>
        </div>
        {sharpMsg && <p role="status" className="text-[11px] font-medium text-[var(--accent-text)]">{sharpMsg}</p>}
        <p className="text-[10.5px] leading-relaxed text-[var(--text-muted)]">
          原理：通过官方 <code>nvidiaProfileInspector</code> 写入驱动原生 <strong>NIS 2.0</strong> 四项参数（<code>0x00598949 / 0x00ABAC31 / 0x00ABAC21 / 0x00ABAB21</code>，含 <code>r5apex_dx12.exe</code>），零注入。若新驱动未生效，请先在 NVIDIA App / 控制面板 →「管理 3D 设置」→「图像缩放」启用一次以激活驱动管线。
        </p>
      </div>
      {(error || status?.lastError) && <p role="alert" className="mt-2 text-[var(--danger)]">{error || status?.lastError}</p>}
      <div className="mt-3 space-y-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
        <p>零注入：Windows 原生 GDI SetDeviceGammaRamp 调整整个桌面色彩，仅检测进程名，不读写游戏内存。无法保证 EA Javelin 零风险。自动模式下退出 Apex 或正常关闭小水怪实验室时尝试还原。</p>
        <p>GDI 伽马表可调整 Gamma、RGB 色温和亮度 / 对比度曲线，近似模拟黑平衡；锐利度现已支持上方「N 卡驱动级锐化」写入 Apex 独立 Profile。饱和度（数字振动）与 DyAc+ 动态清晰度仍需配合 N 卡控制面板或显示器 OSD 调整。</p>
        <p>自动模式在小水怪实验室运行期间生效。游戏运行时调色会同步到整个桌面，已应用时请先还原再对比原图。</p>
      </div>
    </div>
  );
}
