import { useEffect, useId, useRef, useState } from 'react';
import { ChevronsLeftRight, ImagePlus } from 'lucide-react';
import { bridge, type DisplayFilterStatus } from '../lib/tauriBridge';

import { DISPLAY_COLOR_PRESETS as presets, channelTable, type DisplayColorParams, type PresetId } from '../data/displayColorPresets';

const storageKey = 'apex-studio-display-color-v1';
const ids = Object.keys(presets) as PresetId[];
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
    const saved: Selection = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (saved && ids.includes(saved.id) && controls.every(([key, , min, max]) =>
      Number.isFinite(saved.params[key]) && saved.params[key] >= min && saved.params[key] <= max)) return saved;
  } catch { /* Storage may be unavailable. */ }
  return { id: 'default', params: presets.default.params };
}

function profileOf({ id, params }: Selection) {
  const { saturation, sharpness, ...curve } = params;
  return { ...curve, presetId: id };
}

const defaultImage = `${import.meta.env.BASE_URL}news/s31-winter-express.webp`;
const button = 'rounded-lg border border-[var(--border-subtle)] px-3 py-2 hover:bg-white/10 disabled:opacity-50 disabled:cursor-not-allowed';

export function DisplayColorStudio({ compact, initialPresetId }: { compact?: boolean; initialPresetId?: PresetId }) {
  const filterId = 'studio-' + useId().replace(/:/g, '');
  const [selection, setSelection] = useState(() => load(initialPresetId));
  const { id, params } = selection;
  const preset = presets[id];
  const sharp = params.sharpness * 0.0022;
  const profile = profileOf(selection);
  const modified = controls.some(([key]) => params[key] !== preset.params[key]);
  const [split, setSplit] = useState(50);
  const [image, setImage] = useState(defaultImage);
  const [status, setStatus] = useState<DisplayFilterStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [imageError, setImageError] = useState(false);
  const revision = useRef(0);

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
    const timer = status?.autoEnabled ? window.setInterval(refresh, 2000) : undefined;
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
      void bridge.setDisplayFilterAuto(true, profileOf(next)).catch(e => setError(String(e)));
    }
  }

  function slider([key, title, min, max]: typeof controls[number]) {
    return <label key={key} className="grid gap-1.5">
      <span className="flex justify-between gap-2">{title}
        <output className="font-mono text-[var(--accent-text)]">{key === 'gamma' ? params[key].toFixed(2) : params[key]}</output>
      </span>
      <input type="range" className="w-full accent-[var(--accent)]" min={min} max={max}
        step={key === 'gamma' ? 0.05 : 1} value={params[key]} disabled={busy}
        onChange={event => change({ id, params: { ...params, [key]: event.target.valueAsNumber } })} />
    </label>;
  }

  const disabled = busy || !status?.supported;
  const label = !status ? '正在检测…' : !status.supported ? '仅 Windows 桌面端可用'
    : status.applied ? '运行中' : status.autoEnabled ? '待机监听 Apex' : '未开启';

  return (
    <div className="mt-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 text-xs">
      <div className={compact ? 'grid grid-cols-2 gap-2 mb-3' : 'grid grid-cols-2 lg:grid-cols-4 gap-2 mb-4'}>
        {ids.map(key => <button type="button" key={key} aria-pressed={id === key} disabled={busy}
          onClick={() => change({ id: key, params: presets[key].params })}
          className="rounded-xl border border-[var(--border-subtle)] p-3 text-left transition-colors hover:border-[var(--accent)] aria-pressed:border-[var(--accent)] aria-pressed:bg-emerald-500/10">
          <strong className="block">{presets[key].name}</strong>
          <span className="text-[11px] text-[var(--text-muted)]">{presets[key].badge}</span>
        </button>)}
      </div>
      <p className="mb-3 leading-relaxed text-[var(--text-muted)]">{preset.tags} · {preset.source}<br />{preset.note}</p>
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
          <button type="button" className={button} disabled={busy} onClick={() => change({ id, params: preset.params })}>重置为预设</button>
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
            <span className={`block h-3.5 w-3.5 rounded-full bg-white transition-transform ${status?.autoEnabled ? 'translate-x-3.5' : ''}`} />
          </span>
          打开 Apex 自动切换滤镜（退出自动还原）
        </button>
        <span role="status" className={`rounded-full px-2 py-1 ${status?.applied ? 'bg-emerald-500/15 text-emerald-500' : 'bg-slate-500/10'}`}>{label}{status?.applied && ' · ' + (presets[status.activePresetId as PresetId]?.name ?? status.activePresetId)}</span>
      </div>
      <div className="flex gap-2">
        <button type="button" className={button} disabled={disabled} onClick={() => run(() => { persist(selection); return bridge.applyDisplayColorFilter(profile); })}>立即体验滤镜</button>
        <button type="button" className={button} disabled={disabled} onClick={() => run(bridge.restoreDisplayFilter)}>还原原始色彩</button>
      </div>
      {(error || status?.lastError) && <p role="alert" className="mt-2 text-red-400">{error || status?.lastError}</p>}
      <div className="mt-3 space-y-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
        <p>零注入：Windows 原生 GDI SetDeviceGammaRamp 调整整个桌面色彩，仅检测进程名，不读写游戏内存。无法保证 EA Javelin 零风险。自动模式下退出 Apex 或正常关闭 ApexStudio 时尝试还原。</p>
        <p>GDI 伽马表可调整 Gamma、RGB 色温和亮度 / 对比度曲线，近似模拟黑平衡。饱和度和锐利度仅供预览，可配合 N 卡数字振动和显示器 OSD 调整。GDI 无法完整复刻数字振动、硬件锐化或 DyAc+ 动态清晰度。</p>
        <p>自动模式在 ApexStudio 运行期间生效。游戏运行时调色会同步到整个桌面，已应用时请先还原再对比原图。</p>
      </div>
    </div>
  );
}
