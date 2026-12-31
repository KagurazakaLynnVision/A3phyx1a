import { GlassRange } from './liquid-glass/glass-slider';
import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Download,
  Gauge,
  Mic,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { isBackgroundThrottled, subscribeThrottleState } from '../lib/gameModeRuntime';

interface Rating {
  label: string;
  desc: string;
  tone: 'muted' | 'ok' | 'warn' | 'clip';
}

function getDbfsRating(dbfs: number, peakDbfs: number): Rating {
  if (peakDbfs >= -1.0 || dbfs >= -3.0) {
    return { label: '爆音削波', desc: '信号已触顶失真，队友耳朵危险', tone: 'clip' };
  }
  if (dbfs >= -12) {
    return { label: '声音较大', desc: '大吼 / 近距离喷麦区间，可适当降增益', tone: 'warn' };
  }
  if (dbfs >= -26) {
    return { label: '正常报点', desc: '清晰响亮，适合游戏语音与开黑', tone: 'ok' };
  }
  if (dbfs >= -45) {
    return { label: '轻声 / 环境音', desc: '键盘敲击或轻声说话区间', tone: 'muted' };
  }
  return { label: '安静底噪', desc: '当前麦克风接近静音状态', tone: 'muted' };
}

function fmtDb(v: number | null, offset: number, useSpl: boolean): string {
  if (v == null || !Number.isFinite(v) || v <= -89.5) {
    return useSpl ? '—' : '-∞';
  }
  const n = useSpl ? Math.max(0, v + offset) : v;
  return useSpl ? `≈ ${n.toFixed(1)}` : n.toFixed(1);
}

const HISTORY_LEN = 180; // ~12s at ~15Hz UI tick / ~3s at 60Hz if pushed every frame; we push every 66ms -> ~12s.

export function DecibelMeterCard({
  onToast,
}: {
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}) {
  const [active, setActive] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [useSpl, setUseSpl] = useState(false);
  const [splOffset, setSplOffset] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem('apex-studio-spl-offset'));
      return Number.isFinite(n) && n >= 60 && n <= 130 ? n : 94;
    } catch {
      return 94;
    }
  });

  const [rmsDb, setRmsDb] = useState(-90);
  const [peakDb, setPeakDb] = useState(-90);
  const [maxHoldDb, setMaxHoldDb] = useState(-90);
  const [avgDb, setAvgDb] = useState(-90);
  const [noiseFloorDb, setNoiseFloorDb] = useState<number | null>(null);
  const [calibratingFloor, setCalibratingFloor] = useState(false);
  const [clipCount, setClipCount] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number>(0);
  const historyRef = useRef<number[]>([]);
  const peakHistRef = useRef<number[]>([]);
  const lastUiRef = useRef<number>(0);
  const lastClipAtRef = useRef<number>(0);
  const maxHoldRef = useRef<number>(-90);
  const floorSamplesRef = useRef<number[] | null>(null);
  const floorTimerRef = useRef<number>(0);
  const useSplRef = useRef(useSpl);
  const splOffsetRef = useRef(splOffset);
  const noiseFloorRef = useRef<number | null>(noiseFloorDb);
  const loopRef = useRef<() => void>(() => {});

  useEffect(() => { useSplRef.current = useSpl; }, [useSpl]);
  useEffect(() => { splOffsetRef.current = splOffset; }, [splOffset]);
  useEffect(() => { noiseFloorRef.current = noiseFloorDb; }, [noiseFloorDb]);

  const refreshDevices = async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setDevices(list.filter((d) => d.kind === 'audioinput'));
    } catch {
      // ignore permission errors before mic granted
    }
  };

  useEffect(() => {
    void refreshDevices();
    return () => {
      void stopMeter();
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('apex-studio-spl-offset', String(splOffset));
    } catch {
      // ignore storage errors
    }
  }, [splOffset]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.repeat) return;
      if (document.querySelector('[role="dialog"]')) return;
      void stopMeter();
      onToast?.('已按 Esc 停止分贝检测', 'info');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);

  const stopMeter = async () => {
    if (floorTimerRef.current) {
      window.clearTimeout(floorTimerRef.current);
      floorTimerRef.current = 0;
    }
    floorSamplesRef.current = null;
    setCalibratingFloor(false);

    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (ctxRef.current) {
      try {
        await ctxRef.current.close();
      } catch {
        // ignore close errors
      }
      ctxRef.current = null;
    }
    analyserRef.current = null;
    setActive(false);
  };

  const drawChart = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const targetW = Math.max(320, Math.round(rect.width * dpr));
    const targetH = Math.max(120, Math.round(rect.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const w = canvas.width;
    const h = canvas.height;
    const padL = 44 * dpr;
    const padR = 12 * dpr;
    const padT = 12 * dpr;
    const padB = 18 * dpr;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);
    const dark = document.documentElement.classList.contains('dark');

    const minDb = -72;
    const maxDb = 0;
    const dbToY = (db: number) => {
      const clamped = Math.max(minDb, Math.min(maxDb, db));
      return padT + ((maxDb - clamped) / (maxDb - minDb)) * plotH;
    };

    ctx.clearRect(0, 0, w, h);

    // Gridlines
    const ticks = [0, -12, -24, -48, -60, -72];
    ctx.font = `${10 * dpr}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const t of ticks) {
      const y = dbToY(t);
      ctx.strokeStyle = t === -3 ? 'rgba(239,68,68,0.35)' : dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
      ctx.lineWidth = Math.max(1, dpr * 0.7);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();

      ctx.fillStyle = dark ? 'rgba(255,255,255,0.48)' : 'rgba(0,0,0,0.45)';
      ctx.fillText(useSplRef.current ? `${Math.round(Math.max(0, t + splOffsetRef.current))}` : `${t}`, padL - 6 * dpr, y);
    }

    // Clipping zone line (-3 dBFS)
    ctx.save();
    ctx.setLineDash([4 * dpr, 4 * dpr]);
    ctx.strokeStyle = 'rgba(239,68,68,0.42)';
    const clipY = dbToY(-3);
    ctx.beginPath();
    ctx.moveTo(padL, clipY);
    ctx.lineTo(w - padR, clipY);
    ctx.stroke();

    // Optional measured noise floor line
    const nf = noiseFloorRef.current;
    if (nf != null && Number.isFinite(nf)) {
      ctx.strokeStyle = dark ? 'rgba(48,209,88,0.5)' : 'rgba(31,122,56,0.5)';
      const nfY = dbToY(nf);
      ctx.beginPath();
      ctx.moveTo(padL, nfY);
      ctx.lineTo(w - padR, nfY);
      ctx.stroke();
    }
    ctx.restore();

    const hist = historyRef.current;
    const pHist = peakHistRef.current;
    if (hist.length >= 2) {
      const step = plotW / (HISTORY_LEN - 1);
      const offsetX = padL + (HISTORY_LEN - hist.length) * step;

      // Area fill under RMS curve
      ctx.beginPath();
      ctx.moveTo(offsetX, padT + plotH);
      for (let i = 0; i < hist.length; i++) {
        ctx.lineTo(offsetX + i * step, dbToY(hist[i]));
      }
      ctx.lineTo(offsetX + (hist.length - 1) * step, padT + plotH);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
      grad.addColorStop(0, 'rgba(239,68,68,0.22)');
      grad.addColorStop(0.35, dark ? 'rgba(245,245,247,0.18)' : 'rgba(29,29,31,0.14)');
      grad.addColorStop(1, 'rgba(120,120,128,0.02)');
      ctx.fillStyle = grad;
      ctx.fill();

      // Peak trace (subtle)
      ctx.beginPath();
      for (let i = 0; i < pHist.length; i++) {
        const x = offsetX + i * step;
        const y = dbToY(pHist[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(239,68,68,0.45)';
      ctx.lineWidth = 1.2 * dpr;
      ctx.stroke();

      // RMS main trace
      ctx.beginPath();
      for (let i = 0; i < hist.length; i++) {
        const x = offsetX + i * step;
        const y = dbToY(hist[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      const last = hist[hist.length - 1];
      ctx.strokeStyle = last >= -3 ? '#ef4444' : dark ? '#f5f5f7' : '#1d1d1f';
      ctx.lineWidth = 2 * dpr;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
  };

  const loop = () => {
    const analyser = analyserRef.current;
    if (!analyser) return;
    if (isBackgroundThrottled()) {
      rafRef.current = 0;
      return;
    }

    const data = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(data);

    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      const s = data[i];
      const a = Math.abs(s);
      sumSq += s * s;
      if (a > peak) peak = a;
    }
    const rms = Math.sqrt(sumSq / data.length);
    const curRmsDb = rms > 1e-5 ? Math.max(-90, Math.min(0, 20 * Math.log10(rms))) : -90;
    const curPeakDb = peak > 1e-5 ? Math.max(-90, Math.min(0, 20 * Math.log10(peak))) : -90;

    if (curPeakDb > maxHoldRef.current) {
      maxHoldRef.current = curPeakDb;
    }

    const now = performance.now();
    if (curPeakDb >= -1.0 && now - lastClipAtRef.current > 250) {
      lastClipAtRef.current = now;
      setClipCount((c) => c + 1);
    }

    if (floorSamplesRef.current) {
      floorSamplesRef.current.push(curRmsDb);
    }

    // Update rolling history & UI state at ~15Hz to keep CPU low.
    if (now - lastUiRef.current >= 66) {
      lastUiRef.current = now;
      historyRef.current.push(curRmsDb);
      peakHistRef.current.push(curPeakDb);
      if (historyRef.current.length > HISTORY_LEN) historyRef.current.shift();
      if (peakHistRef.current.length > HISTORY_LEN) peakHistRef.current.shift();

      const recent = historyRef.current.slice(-30);
      const linSum = recent.reduce((acc, db) => acc + Math.pow(10, db / 10), 0);
      const curAvg = recent.length ? Math.max(-90, 10 * Math.log10(linSum / recent.length)) : -90;

      setRmsDb(curRmsDb);
      setPeakDb(curPeakDb);
      setMaxHoldDb(maxHoldRef.current);
      setAvgDb(curAvg);
      drawChart();
    }

    rafRef.current = window.requestAnimationFrame(() => loopRef.current());
  };
  loopRef.current = loop;

  useEffect(() => {
    if (!active) return;
    return subscribeThrottleState((throttled) => {
      if (!throttled && analyserRef.current && !rafRef.current) {
        rafRef.current = window.requestAnimationFrame(() => loopRef.current());
      }
    });
  }, [active]);

  const startMeter = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);

      streamRef.current = stream;
      ctxRef.current = audioCtx;
      analyserRef.current = analyser;
      lastUiRef.current = 0;

      setActive(true);
      await refreshDevices();
      if (!isBackgroundThrottled()) {
        rafRef.current = window.requestAnimationFrame(() => loopRef.current());
      }
      onToast?.('分贝检测已启动（未开启回放，无啸叫风险）', 'success');
    } catch (e) {
      onToast?.(`无法访问麦克风：${String(e)}`, 'warning');
    }
  };

  const handleReset = () => {
    maxHoldRef.current = -90;
    historyRef.current = [];
    peakHistRef.current = [];
    setMaxHoldDb(-90);
    setRmsDb(-90);
    setPeakDb(-90);
    setAvgDb(-90);
    setClipCount(0);
    drawChart();
  };

  const handleCalibrateFloor = () => {
    if (!active) {
      onToast?.('请先点击「开始检测」再测环境底噪', 'warning');
      return;
    }
    floorSamplesRef.current = [];
    setCalibratingFloor(true);
    onToast?.('请保持安静 2 秒，正在采集环境底噪…', 'info');
    if (floorTimerRef.current) window.clearTimeout(floorTimerRef.current);
    floorTimerRef.current = window.setTimeout(() => {
      floorTimerRef.current = 0;
      const samples = floorSamplesRef.current ?? [];
      floorSamplesRef.current = null;
      setCalibratingFloor(false);
      if (!samples.length) return;
      const sorted = [...samples].sort((a, b) => a - b);
      // 35th percentile ignores brief mouse clicks/bumps.
      const floor = sorted[Math.floor(sorted.length * 0.35)];
      setNoiseFloorDb(floor);
      onToast?.(`底噪基准已记录：${fmtDb(floor, splOffset, useSpl)} ${useSpl ? 'dB SPL' : 'dBFS'}`, 'success');
    }, 2000);
  };

  const handleExportSnapshot = () => {
    const out = document.createElement('canvas');
    out.width = 960;
    out.height = 460;
    const c = out.getContext('2d');
    if (!c) return;
    const dark = document.documentElement.classList.contains('dark');
    c.fillStyle = dark ? '#111113' : '#f5f5f7';
    c.fillRect(0, 0, out.width, out.height);

    c.fillStyle = dark ? '#f5f5f7' : '#1d1d1f';
    c.font = 'bold 28px system-ui, -apple-system, sans-serif';
    c.fillText('小水怪实验室 · 音量分贝检测快照', 40, 56);
    c.font = '15px ui-monospace, SFMono-Regular, monospace';
    c.fillStyle = dark ? '#8e8e93' : '#6e6e73';
    c.fillText(new Date().toLocaleString('zh-CN'), 40, 84);

    const unit = useSpl ? 'dB SPL (估算)' : 'dBFS';
    const items = [
      ['实时 RMS', `${fmtDb(rmsDb, splOffset, useSpl)} ${unit}`],
      ['瞬间峰值', `${fmtDb(peakDb, splOffset, useSpl)} ${unit}`],
      ['历史最高', `${fmtDb(maxHoldDb, splOffset, useSpl)} ${unit}`],
      ['削波次数', `${clipCount} 次`],
    ];
    items.forEach(([k, v], i) => {
      const x = 40 + i * 224;
      c.fillStyle = dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)';
      c.fillRect(x, 108, 208, 92);
      c.fillStyle = dark ? '#8e8e93' : '#6e6e73';
      c.font = '14px system-ui, sans-serif';
      c.fillText(k, x + 16, 138);
      c.fillStyle = dark ? '#f5f5f7' : '#1d1d1f';
      c.font = 'bold 24px ui-monospace, SFMono-Regular, monospace';
      c.fillText(v, x + 16, 176);
    });

    if (canvasRef.current) {
      c.drawImage(canvasRef.current, 40, 224, 880, 196);
    }

    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = `分贝检测_${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.png`;
    a.click();
    onToast?.('已导出分贝检测快照 PNG', 'success');
  };

  useEffect(() => {
    drawChart();
  }, [useSpl, splOffset, noiseFloorDb]);

  const rating = getDbfsRating(rmsDb, peakDb);
  const meterPct = Math.max(0, Math.min(100, ((rmsDb + 72) / 72) * 100));
  const peakPct = Math.max(0, Math.min(100, ((peakDb + 72) / 72) * 100));
  const unitLabel = useSpl ? 'dB SPL ≈' : 'dBFS';
  const dynRange = noiseFloorDb != null && maxHoldDb > -89 ? Math.max(0, maxHoldDb - noiseFloorDb) : null;

  return (
    <div className="space-y-4">
      <div className="gemini-surface rounded-[28px] p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
              style={{
                backgroundColor: rating.tone === 'clip' ? 'rgba(239,68,68,0.16)' : 'var(--accent-soft)',
                color: rating.tone === 'clip' ? '#ef4444' : 'var(--accent-text)',
              }}
            >
              <Gauge className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                  音量分贝检测
                </h2>
                <span
                  className="rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
                  style={{
                    backgroundColor:
                      rating.tone === 'clip'
                        ? 'rgba(239,68,68,0.16)'
                        : rating.tone === 'ok'
                          ? 'var(--success-soft)'
                          : 'var(--bg-card-subtle)',
                    color:
                      rating.tone === 'clip'
                        ? '#ef4444'
                        : rating.tone === 'ok'
                          ? 'var(--success)'
                          : 'var(--text-muted)',
                  }}
                >
                  {active ? `${rating.label} · ${rating.desc}` : '待机'}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                直读原始麦克风数字电平（关闭降噪/自动增益），实时监控 RMS、峰值、底噪与爆音削波次数。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => (active ? void stopMeter() : void startMeter())}
              className="inline-flex cursor-pointer items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90"
              style={{
                backgroundColor: active ? 'var(--danger)' : 'var(--accent)',
                color: active ? '#fff' : 'var(--accent-fg)',
              }}
            >
              {active ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              {active ? '停止检测' : '开始检测'}
            </button>
          </div>
        </div>

        {/* KPI tiles */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {[
            { label: '实时音量 (RMS)', value: fmtDb(rmsDb, splOffset, useSpl), sub: unitLabel },
            { label: '瞬间峰值 (Peak)', value: fmtDb(peakDb, splOffset, useSpl), sub: peakDb >= -1 ? 'CLIP!' : unitLabel, alert: peakDb >= -1 },
            { label: '历史最高 (Hold)', value: fmtDb(maxHoldDb, splOffset, useSpl), sub: `2s 均 ${fmtDb(avgDb, splOffset, useSpl)}` },
            {
              label: '环境底噪 / 削波',
              value: noiseFloorDb != null ? fmtDb(noiseFloorDb, splOffset, useSpl) : `${clipCount} 次`,
              sub: noiseFloorDb != null ? `动态 ${dynRange != null ? dynRange.toFixed(0) : '—'} dB · 削波 ${clipCount}` : '点下方「测底噪」',
            },
          ].map((k) => (
            <div
              key={k.label}
              className="rounded-2xl border p-3"
              style={{
                borderColor: k.alert ? 'rgba(239,68,68,0.45)' : 'var(--border-subtle)',
                backgroundColor: 'var(--bg-card-subtle)',
              }}
            >
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {k.label}
              </div>
              <div
                className="mt-1 font-mono text-2xl font-semibold tabular-nums tracking-tight"
                style={{ color: k.alert ? '#ef4444' : 'var(--text-primary)' }}
              >
                {k.value}
              </div>
              <div className="mt-0.5 font-mono text-[10.5px]" style={{ color: k.alert ? '#ef4444' : 'var(--text-muted)' }}>
                {k.sub}
              </div>
            </div>
          ))}
        </div>

        {/* Segmented level bar */}
        <div className="mt-4 rounded-2xl border p-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
          <div className="relative h-3 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-card)' }}>
            <div
              className="h-full origin-left rounded-full transition-transform duration-75 will-change-transform"
              style={{
                transform: `scaleX(${Math.max(0, Math.min(1, meterPct / 100))})`,
                background:
                  rmsDb >= -3
                    ? '#ef4444'
                    : rmsDb >= -12
                      ? 'linear-gradient(90deg, var(--accent) 0%, #f59e0b 100%)'
                      : 'var(--accent)',
              }}
            />
            <div
              className="absolute top-0 h-full w-0.5 transition-[opacity] duration-75 will-change-transform"
              style={{
                left: `${peakPct}%`,
                backgroundColor: peakDb >= -1 ? '#ef4444' : 'var(--text-primary)',
                opacity: peakDb > -89 ? 0.9 : 0,
              }}
            />
          </div>
          <div className="mt-1.5 flex justify-between font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span>{useSpl ? `${Math.max(0, -72 + splOffset)}` : '-72'}</span>
            <span>{useSpl ? `${Math.max(0, -48 + splOffset)}` : '-48'}</span>
            <span>{useSpl ? `${Math.max(0, -24 + splOffset)}` : '-24'}</span>
            <span>{useSpl ? `${Math.max(0, -12 + splOffset)}` : '-12'}</span>
            <span className="text-[var(--danger)]">{useSpl ? `${Math.max(0, -3 + splOffset)} (警戒)` : '-3 / 0 dBFS'}</span>
          </div>
        </div>

        {/* Rolling timeline chart */}
        <div className="mt-4 overflow-hidden rounded-2xl border p-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span className="inline-flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5" />
              最近 12 秒音量曲线（粗线 RMS · 细红线 Peak · 绿虚线底噪）
            </span>
            <span className="font-mono">{active ? '采样中 · Esc 急停' : '已待机'}</span>
          </div>
          <canvas ref={canvasRef} width={760} height={176} className="h-[176px] w-full rounded-xl" />
        </div>

        {/* Controls */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={calibratingFloor}
            onClick={handleCalibrateFloor}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-55"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
          >
            <Activity className="h-3.5 w-3.5" />
            {calibratingFloor ? '采集中…(保持安静 2s)' : '测 2 秒环境底噪'}
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置峰值
          </button>
          <button
            type="button"
            onClick={handleExportSnapshot}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
          >
            <Download className="h-3.5 w-3.5" />
            导出快照 (.png)
          </button>
        </div>
      </div>

      {/* Device + SPL Calibration */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="gemini-surface space-y-3 rounded-[28px] p-5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              检测输入设备
            </h3>
            <button
              type="button"
              onClick={() => {
                void refreshDevices().then(() => onToast?.('已刷新麦克风列表', 'info'));
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
            >
              <RefreshCw className="h-3 w-3" />
              刷新设备
            </button>
          </div>
          <select
            aria-label="输入设备"
            value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}
            className="w-full rounded-xl border px-2.5 py-2 outline-none"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          >
            <option value="">系统默认麦克风</option>
            {devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || `麦克风 ${d.deviceId.slice(0, 6)}`}
              </option>
            ))}
          </select>
          <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            切换设备后如正在运行，请先点「停止检测」再重新「开始检测」。纯本地采集，音频不会上传任何服务器。
          </p>
        </div>

        <div className="gemini-surface space-y-3 rounded-[28px] p-5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              dB SPL 声压近似校准（可选）
            </h3>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={useSpl}
                onChange={(e) => setUseSpl(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              显示估算 dB SPL
            </label>
          </div>
          <div className="rounded-xl p-2.5" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
            <div className="mb-1 flex items-center justify-between">
              <span style={{ color: 'var(--text-secondary)' }}>校准偏移（0 dBFS 对应声压）</span>
              <span className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
                +{splOffset} dB
              </span>
            </div>
            <GlassRange aria-label="校准偏移"
              min={60}
              max={130}
              value={splOffset}
              onChange={(e) => setSplOffset(Number(e.target.value))}
              className="w-full"
            />
          </div>
          <p className="flex items-start gap-1.5 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              普通电脑麦克风无出厂声压标定，严格测量的是相对满刻度的数字电平 <strong>dBFS</strong>；只有用实体声级计或手机参考值手动调整偏移后，dB SPL 才具参考意义。
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}
