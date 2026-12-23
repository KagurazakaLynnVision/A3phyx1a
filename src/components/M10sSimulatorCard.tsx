import { useEffect, useRef, useState } from 'react';
import { ChevronsLeftRight, ImagePlus } from 'lucide-react';
import { bridge, type DisplayFilterStatus } from '../lib/tauriBridge';

const defaultImage = `${import.meta.env.BASE_URL}news/s31-winter-express.webp`;
// 17 samples of gamma 2.0/2.2 with shadow lift, 1.08 contrast and 1.04 brightness.
const lut = '0 0.06492 0.14664 0.22188 0.2935 0.36283 0.43064 0.49741 0.56348 0.62906 0.69432 0.75935 0.82419 0.88886 0.95335 1 1';
const button = 'rounded-lg border border-[var(--border-subtle)] px-3 py-2 hover:bg-white/10 disabled:opacity-50 disabled:cursor-not-allowed';

export function M10sSimulatorCard() {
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

  const disabled = busy || !status?.supported;
  const label = !status ? '正在检测…' : !status.supported ? '仅 Windows 桌面端可用'
    : status.applied ? '运行中' : status.autoEnabled ? '待机监听 Apex' : '未开启';

  return (
    <div className="mt-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 text-xs">
      <svg className="sr-only" aria-hidden="true">
        <defs>
          <filter id="noname-m10s-sim" colorInterpolationFilters="sRGB">
            <feComponentTransfer>
              <feFuncR type="table" tableValues={lut} />
              <feFuncG type="table" tableValues={lut} />
              <feFuncB type="table" tableValues={lut} />
            </feComponentTransfer>
            <feColorMatrix type="matrix" values="0.83 0 0 0 0  0 0.90 0 0 0  0 0 1.00 0 0  0 0 0 1 0" />
            <feConvolveMatrix order="3" kernelMatrix="0 -0.22 0 -0.22 1.88 -0.22 0 -0.22 0" preserveAlpha="true" />
          </filter>
        </defs>
      </svg>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">无名 · Sony INZONE M10S 画面对比</h4>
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
      <div className="relative isolate select-none overflow-hidden rounded-xl bg-black text-white focus-within:ring-2 focus-within:ring-sky-400">
        <img className="block w-full" src={image} alt="游戏截图原图" draggable={false}
          onError={() => { setImageError(true); setImage(defaultImage); }} />
        <img className="absolute inset-0 h-full w-full" src={image} alt="" draggable={false}
          style={{ filter: 'url(#noname-m10s-sim)', clipPath: `inset(0 0 0 ${split}%)` }} />
        <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow" style={{ left: `${split}%` }}>
          <span className="absolute left-1/2 top-1/2 grid h-8 w-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-black shadow-lg">
            <ChevronsLeftRight size={18} />
          </span>
        </div>
        <div className="absolute inset-x-2 top-2 flex justify-between text-[10px] font-medium">
          <span className="rounded-md bg-black/70 px-2 py-1">原图（sRGB）</span>
          <span className="rounded-md bg-black/70 px-2 py-1">无名 M10S 模拟（FPS Pro+）</span>
        </div>
        <input type="range" min={0} max={100} value={split} aria-label="拖动对比原图与无名 M10S 模拟画面"
          className="absolute inset-0 m-0 h-full w-full cursor-ew-resize touch-none opacity-0"
          onChange={event => setSplit(event.target.valueAsNumber)} />
      </div>
      {imageError && <p role="alert">图片加载失败，请重新选择截图。</p>}
      <div className="my-3 flex flex-wrap items-center justify-between gap-2">
        <button type="button" role="switch" aria-checked={!!status?.autoEnabled} disabled={disabled}
          className="flex items-center gap-2 text-left disabled:opacity-50"
          onClick={() => run(() => bridge.setDisplayFilterAuto(!status?.autoEnabled))}>
          <span className={`w-8 shrink-0 rounded-full p-0.5 ${status?.autoEnabled ? 'bg-sky-500' : 'bg-slate-500'}`}>
            <span className={`block h-3.5 w-3.5 rounded-full bg-white transition-transform ${status?.autoEnabled ? 'translate-x-3.5' : ''}`} />
          </span>
          打开 Apex 自动切换滤镜（退出自动还原）
        </button>
        <span role="status" className={`rounded-full px-2 py-1 ${status?.applied ? 'bg-emerald-500/15 text-emerald-500' : 'bg-slate-500/10'}`}>{label}</span>
      </div>
      <div className="flex gap-2">
        <button type="button" className={button} disabled={disabled} onClick={() => run(bridge.applyNonameM10sFilter)}>立即体验滤镜</button>
        <button type="button" className={button} disabled={disabled} onClick={() => run(bridge.restoreDisplayFilter)}>还原默认色彩</button>
      </div>
      {(error || status?.lastError) && <p role="alert" className="mt-2 text-red-400">{error || status?.lastError}</p>}
      <div className="mt-3 space-y-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
        <p>零注入：Windows 原生 GDI SetDeviceGammaRamp 调整整个桌面色彩，仅检测进程名，不读写游戏内存。无法保证 EA Javelin 零风险。自动模式下退出 Apex 或正常关闭 ApexStudio 时尝试还原。</p>
        <p>模拟色温 RGB 83/90/100、Gamma 2.0、暗度平衡 6 与对比度。锐化仅用于预览，饱和度与锐利度需在 NVIDIA 控制面板或显示器 OSD 微调。非 OLED 面板无法 100% 复刻硬件曲线。</p>
      </div>
    </div>
  );
}
