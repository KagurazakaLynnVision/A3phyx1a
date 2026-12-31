import { GlassRange } from './liquid-glass/glass-slider';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Minus, Plus, RefreshCw, SlidersHorizontal } from 'lucide-react';
import {
  CROSSHAIR_PRESETS, DEFAULT_CROSSHAIR_CONFIG, HOTKEY_KEYS, HOTKEY_MODIFIERS,
  normalizeCrosshairConfig, rasterizeCrosshair, selectCrosshairPreset, type CrosshairConfig,
} from '../data/crosshairPresets';
import { isBackgroundThrottled, subscribeThrottleState } from '../lib/gameModeRuntime';
import { bridge, type CrosshairMonitor, type CrosshairStatus } from '../lib/tauriBridge';

const STORAGE_KEY = 'apex-studio-crosshair';
const backgrounds = {
  '暗底': '#16181d',
  '亮底': '#f4f5f6',
  '灰蓝靶场': 'linear-gradient(167deg, transparent 54%, #31455877 54%), linear-gradient(#809aaa, #a1b4be 58%, #566b7a 58%, #435666)',
  '4px 条纹': 'repeating-linear-gradient(90deg, #000 0 4px, #fff 4px 8px)',
};
const input = 'liquid-glass-input min-w-0 rounded-xl h-9 px-3 text-xs';
const smallButton = 'cursor-pointer rounded-lg p-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-30';
const selected = (active: boolean) => active
  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
  : 'bg-[var(--bg-card-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]';

function loadConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return normalizeCrosshairConfig({ ...saved, enabled: false });
  } catch {
    return DEFAULT_CROSSHAIR_CONFIG;
  }
}

type Raster = ReturnType<typeof rasterizeCrosshair>;

function PixelCanvas({ raster, zoom, offsetX = 0, offsetY = 0, thumbnail = false, stripes = false }: {
  raster: Raster; zoom: number; offsetX?: number; offsetY?: number; thumbnail?: boolean; stripes?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const source = document.createElement('canvas');
    source.width = raster.width;
    source.height = raster.height;
    source.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(raster.rgba), raster.width), 0, 0);
    function draw() {
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(canvas.clientWidth * ratio);
      canvas.height = Math.round(canvas.clientHeight * ratio);
      const scale = thumbnail ? Math.max(1, Math.round(ratio * zoom)) : zoom;
      const w = raster.width * scale;
      const h = raster.height * scale;
      if (stripes) {
        // Draw in device pixels so the bands stay 4px wide at 125% / 150% DPI.
        for (let x = 0; x < canvas.width; x += 4) {
          ctx!.fillStyle = x % 8 === 0 ? '#000' : '#fff';
          ctx!.fillRect(x, 0, 4, canvas.height);
        }
      }
      ctx!.imageSmoothingEnabled = false;
      ctx!.drawImage(source, Math.floor((canvas.width - w) / 2) + offsetX,
        Math.floor((canvas.height - h) / 2) + offsetY, w, h);
    }
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    window.addEventListener('resize', draw);
    draw();
    return () => { observer.disconnect(); window.removeEventListener('resize', draw); };
  }, [raster, zoom, offsetX, offsetY, thumbnail, stripes]);
  return <canvas ref={ref} className="block h-full w-full [image-rendering:pixelated]" aria-hidden="true" />;
}

const thumbnails = CROSSHAIR_PRESETS.map(p => ({ ...p, raster: rasterizeCrosshair({ presetId: p.id }) }));

function Slider({ label, value, min, max, unit = 'px', change, fine }: {
  label: string; value: number; min: number; max: number; unit?: string; change: (n: number) => void; fine?: boolean;
}) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-12 shrink-0">{label}</span>
      {fine && <button aria-label={label + '减 1px'} className={smallButton} disabled={value <= min}
        onClick={() => change(value - 1)}><Minus size={13} /></button>}
      <GlassRange aria-label={label} className="min-w-0 flex-1"
        value={value} min={min} max={max} step={1} onChange={e => change(e.currentTarget.valueAsNumber)} />
      {fine && <button aria-label={label + '加 1px'} className={smallButton} disabled={value >= max}
        onClick={() => change(value + 1)}><Plus size={13} /></button>}
      <span className="w-11 text-right font-mono tabular-nums">{value}{unit}</span>
    </div>
  );
}

export function CrosshairOverlayCard() {
  const [config, setConfig] = useState(loadConfig);
  const [status, setStatus] = useState<CrosshairStatus | null>(null);
  const [screens, setScreens] = useState<CrosshairMonitor[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [bg, setBg] = useState<keyof typeof backgrounds>('灰蓝靶场');
  const [zoom, setZoom] = useState(4);
  const raster = useMemo(() => rasterizeCrosshair(config), [config]);
  const pending = useRef<Promise<void>>(Promise.resolve());
  const revision = useRef(0);
  const enabled = status?.config.enabled ?? false;

  function refreshScreens() {
    bridge.listCrosshairMonitors().then(setScreens).catch(e => setError(String(e)));
  }

  useEffect(() => {
    let active = true;
    bridge.getCrosshairStatus().then(s => {
      if (!active) return;
      setStatus(s);
      if (s.config.enabled) setConfig(s.config);
      if (s.supported) refreshScreens();
    }).catch(e => { if (active) setError(String(e)); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!enabled || busy) return;
    let active = true;
    const refresh = async () => {
      if (!active || isBackgroundThrottled()) return;
      const current = revision.current;
      try {
        const s = await bridge.getCrosshairStatus();
        if (active && current === revision.current) setStatus(s);
      } catch (e) {
        if (active) setError(String(e));
      }
    };
    const timer = window.setInterval(() => { void refresh(); }, 1000);
    const unsubscribe = subscribeThrottleState((throttled) => {
      if (!throttled) void refresh();
    });
    return () => { active = false; window.clearInterval(timer); unsubscribe(); };
  }, [enabled, busy]);

  function remember(c: CrosshairConfig) {
    setConfig(c);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...c, enabled: false })); } catch { /* Private browsing */ }
  }

  function edit(patch: Partial<CrosshairConfig>) {
    const next = normalizeCrosshairConfig({ ...config, ...patch, enabled });
    remember(next);
    setError('');
    if (!enabled) return;
    // Serialize native updates and coalesce slider changes while an IPC is pending.
    const current = ++revision.current;
    pending.current = pending.current.then(async () => {
      if (current !== revision.current) return;
      try {
        const s = await bridge.setCrosshairConfig(next);
        if (current === revision.current) setStatus(s);
      } catch (e) {
        if (current !== revision.current) return;
        setError(String(e));
        const s = await bridge.getCrosshairStatus().catch(() => null);
        if (s && current === revision.current) { setStatus(s); remember(s.config); }
      }
    });
  }

  async function toggle() {
    setBusy(true);
    setError('');
    try {
      await pending.current;
      if (!enabled) await bridge.setCrosshairConfig({ ...config, enabled: false });
      const s = await bridge.setCrosshairEnabled(!enabled);
      setStatus(s);
      remember(s.config);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const custom = (patch: Partial<CrosshairConfig>) => edit({ ...patch, presetId: 'custom' });
  const hotkey = config.hotkey.split('+');
  const mainKey = hotkey.at(-1)!;
  const state = !status ? (error ? '未连接 · 仅预览' : '正在连接') : !status.supported ? '仅预览 · 桌面图层需 Windows'
    : !enabled ? '未启用' : status.visible ? '桌面已显示' : '热键已隐藏';
  const missingScreen = config.monitorIndex > 0 && !screens.some(m => m.index === config.monitorIndex);

  return (
    <section className="gemini-surface form-groups rounded-3xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="flex items-center gap-2 type-title"><Crosshair size={19} />外置准星</h2>
          <span className="text-xs text-[var(--text-muted)]" role="status">{state}</span>
        </div>
        <button role="switch" aria-label="启用外置准星" aria-checked={enabled} disabled={!status?.supported || busy}
          onClick={toggle} className="flex cursor-pointer items-center gap-2 text-sm disabled:cursor-default disabled:opacity-50">
          桌面图层
          <span className={`flex h-6 w-11 rounded-full p-0.5 ${enabled ? 'justify-end bg-emerald-500' : 'bg-zinc-400'}`}>
            <span className="size-5 rounded-full bg-white shadow" />
          </span>
        </button>
      </div>
      {(error || status?.lastError) && <p role="alert" className="text-sm text-[var(--danger)]">{error || status?.lastError}</p>}
      <fieldset disabled={busy} className="grid min-w-0 items-start gap-6 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
            <span className="font-medium">像素预览 <span className="ml-2 font-mono text-[var(--text-muted)]">{raster.width} × {raster.height} px</span></span>
            <div className="flex gap-1">
              {[1, 4].map(z => <button key={z} aria-pressed={zoom === z} onClick={() => setZoom(z)}
                className={`cursor-pointer rounded-lg px-3 py-1 font-mono ${selected(zoom === z)}`}>{z}×</button>)}
            </div>
          </div>
          <div className="relative h-56 overflow-hidden rounded-2xl" style={{ background: backgrounds[bg] }}>
            {bg === '灰蓝靶场' && <div aria-hidden className="absolute inset-0" style={{
              background: 'repeating-radial-gradient(circle at center, transparent 0 33px, #ffffff38 33px 34px)',
            }} />}
            <div className="absolute inset-0">
              <PixelCanvas raster={raster} zoom={zoom} stripes={bg === '4px 条纹'}
                offsetX={zoom === 1 ? config.offsetX : 0} offsetY={zoom === 1 ? config.offsetY : 0} />
            </div>
            <span className="absolute bottom-2 left-2 rounded-md bg-black/60 px-2 py-1 text-[10px] text-white">
              {zoom === 1 ? '原始像素 · 含偏移' : '局部放大 · 居中检查'}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(backgrounds) as (keyof typeof backgrounds)[]).map(name =>
              <button key={name} aria-pressed={bg === name} onClick={() => setBg(name)}
                className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-xs ${selected(bg === name)}`}>
                <span className="size-3 rounded border border-zinc-400" style={{ background: backgrounds[name] }} />{name}
              </button>)}
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
            {thumbnails.map(p => (
              <button key={p.id} title={p.id} aria-pressed={config.presetId === p.id}
                onClick={() => edit(selectCrosshairPreset(config, p.id))}
                className={`min-w-0 cursor-pointer rounded-xl p-1 text-[11px] ${selected(config.presetId === p.id)}`}>
                <div className="mb-1 h-12 rounded-lg bg-slate-700"><PixelCanvas raster={p.raster} zoom={2} thumbnail /></div>
                {p.name}
              </button>
            ))}
            <button aria-pressed={config.presetId === 'custom'} onClick={() => custom({})}
              className={`cursor-pointer rounded-xl p-1 text-[11px] ${selected(config.presetId === 'custom')}`}>
              <span className="mb-1 flex h-12 items-center justify-center"><SlidersHorizontal size={18} /></span>自定义
            </button>
          </div>
        </div>
        <div className="min-w-0 form-groups type-caption">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {(['color', 'outlineColor'] as const).map(key => (
              <label className="flex items-center gap-1.5" key={key}>
                {key === 'color' ? '主色' : '描边色'}
                <input type="color" className="size-7 cursor-pointer rounded" value={config[key]} onChange={e => edit({ [key]: e.target.value })} />
                <span className="font-mono">{config[key]}</span>
              </label>
            ))}
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={config.outlineEnabled} onChange={e => edit({
                outlineEnabled: e.target.checked, outlineWidth: config.outlineWidth || 1,
                presetId: config.presetId === 'circle-open' ? 'ring-outlined' : config.presetId,
              })} />描边
            </label>
          </div>
          <Slider label="透明度" min={10} max={100} unit="%" value={Math.round(100 * config.opacity)} change={n => edit({ opacity: n / 100 })} />
          <Slider label="描边宽" min={0} max={3} value={config.outlineEnabled ? config.outlineWidth : 0}
            change={n => edit({ outlineWidth: n, outlineEnabled: n > 0, presetId: n && config.presetId === 'circle-open' ? 'ring-outlined' : config.presetId })} />
          <Slider label="缩放" min={1} max={4} unit="×" value={config.scale} change={scale => edit({ scale })} />
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">自定义十字</span>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={config.dot}
                onChange={e => custom({ dot: e.target.checked })} />中心点</label>
            </div>
            <Slider label="粗细" min={1} max={8} value={config.thickness} change={thickness => custom({ thickness })} />
            <Slider label="臂长" min={1} max={24} value={config.length} change={length => custom({ length })} />
            <Slider label="间距" min={0} max={24} value={config.gap} change={gap => custom({ gap })} />
            <Slider label="点大小" min={1} max={10} value={config.dotSize} change={dotSize => custom({ dotSize, dot: true })} />
            <p className="type-caption text-[var(--text-muted)]">调整本组参数会切换到自定义。为保持对称，非零间距与粗细奇偶不同时，间距增加 1px。</p>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="crosshair-screen">显示器</label>
            <select id="crosshair-screen" className={input + ' flex-1'} value={config.monitorIndex} disabled={!screens.length}
              onChange={e => edit({ monitorIndex: Number(e.target.value) })}>
              {!screens.length && <option value={0}>主屏</option>}
              {missingScreen && <option value={config.monitorIndex}>所选显示器不可用，暂用主屏</option>}
              {screens.map(m => <option value={m.index} key={m.index}>{m.primary ? '主屏' : '显示器 ' + (m.index + 1)} · {m.width} × {m.height} ({m.left}, {m.top})</option>)}
            </select>
            <button className={smallButton} disabled={!status?.supported} aria-label="刷新显示器" onClick={refreshScreens}><RefreshCw size={15} /></button>
          </div>
          <Slider label="X 偏移" fine min={-64} max={64} value={config.offsetX} change={offsetX => edit({ offsetX })} />
          <Slider label="Y 偏移" fine min={-64} max={64} value={config.offsetY} change={offsetY => edit({ offsetY })} />
          <div className="flex flex-wrap items-center gap-3">
            <span>显隐热键</span>
            {HOTKEY_MODIFIERS.map(mod => <label key={mod} className="flex items-center gap-1">
              <input type="checkbox" checked={hotkey.includes(mod)} onChange={e => edit({
                hotkey: [...HOTKEY_MODIFIERS.filter(m => m === mod ? e.target.checked : hotkey.includes(m)), mainKey].join('+'),
              })} />{mod}
            </label>)}
            <select className={input + ' flex-1'} value={mainKey} aria-label="热键主键"
              onChange={e => edit({ hotkey: [...hotkey.slice(0, -1), e.target.value].join('+') })}>
              {HOTKEY_KEYS.map(key => <option key={key}>{key}</option>)}
            </select>
          </div>
          <p className="type-hint text-[var(--text-muted)]">开启图层后按 {config.hotkey} 切换显隐，关闭图层即释放热键。</p>
          {config.hotkey === 'F9' && <p>「战绩与追分」也使用 F9 抓拍。需要同时使用时，请为准星加上修饰键。</p>}
        </div>
      </fieldset>
      <div className="space-y-1 type-caption reading-width text-[var(--text-secondary)]">
        <p>纯桌面顶层穿透图层，零注入，不读写游戏内存，不 Hook DirectX。部分赛事或平台禁用外部准星，请先核对规则。</p>
        <p>Win11 无边框或 DX12 全屏优化下通常可见。若被真正的独占全屏挡住，请切换到无边框，或用显示器硬件准星。</p>
        <p>透明顶层可能改变 MPO 呈现模式，建议在游戏内对比开关前后的帧时间。</p>
      </div>
    </section>
  );
}
