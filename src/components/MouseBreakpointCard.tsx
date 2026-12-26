import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, MousePointerClick, RotateCcw, ShieldAlert } from 'lucide-react';

interface Point {
  x: number;
  y: number;
  t: number;
  dt: number;
  isBreak: boolean;
}

interface MouseStats {
  samples: number;
  liveHz: number;
  avgHz: number;
  peakHz: number;
  maxGapMs: number;
  breaks: number;
  peakSpeedPx: number;
  doubleClicks: number;
  minLeftGapMs: number | null;
  minRightGapMs: number | null;
  scrollReversals: number;
}

const EMPTY_STATS: MouseStats = {
  samples: 0,
  liveHz: 0,
  avgHz: 0,
  peakHz: 0,
  maxGapMs: 0,
  breaks: 0,
  peakSpeedPx: 0,
  doubleClicks: 0,
  minLeftGapMs: null,
  minRightGapMs: null,
  scrollReversals: 0,
};

export const MouseBreakpointCard: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointsRef = useRef<Point[]>([]);
  const dtsRef = useRef<number[]>([]);
  const lastEventRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const lastLeftDownRef = useRef<number | null>(null);
  const lastRightDownRef = useRef<number | null>(null);
  const lastScrollDirRef = useRef<{ dir: number; t: number } | null>(null);
  const statsRef = useRef<MouseStats>({ ...EMPTY_STATS });

  const [expectedHz, setExpectedHz] = useState<number>(1000);
  const [thresholdMs, setThresholdMs] = useState<number>(4);
  const [stats, setStats] = useState<MouseStats>({ ...EMPTY_STATS });
  const [active, setActive] = useState(false);

  const drawCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle hairline grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const pts = pointsRef.current;
    if (pts.length < 2) return;

    // Continuous trail
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      if (b.isBreak) {
        ctx.strokeStyle = 'rgba(220, 38, 38, 0.85)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 2;
      } else {
        ctx.strokeStyle = 'rgba(14, 165, 233, 0.72)';
        ctx.setLineDash([]);
        ctx.lineWidth = 1.6;
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Sample dots & breakpoint rings
    for (const p of pts) {
      if (p.isBreak) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(14, 165, 233, 0.65)';
        ctx.fill();
      }
    }
  };

  const reset = () => {
    pointsRef.current = [];
    dtsRef.current = [];
    lastEventRef.current = null;
    lastLeftDownRef.current = null;
    lastRightDownRef.current = null;
    lastScrollDirRef.current = null;
    statsRef.current = { ...EMPTY_STATS };
    setStats({ ...EMPTY_STATS });
    drawCanvas();
  };

  useEffect(() => {
    const syncTimer = window.setInterval(() => {
      setStats({ ...statsRef.current });
    }, 100);
    return () => window.clearInterval(syncTimer);
  }, []);

  const handlePointerSamples = (e: PointerEvent) => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
    const events = coalesced.length > 0 ? coalesced : [e];

    for (const ev of events) {
      const x = (ev.clientX - rect.left) * scaleX;
      const y = (ev.clientY - rect.top) * scaleY;
      const t = ev.timeStamp;
      const prev = lastEventRef.current;
      let dt = 0;
      let isBreak = false;

      if (prev) {
        dt = t - prev.t;
        if (dt > 0.05 && dt < 250) {
          const dist = Math.hypot(x - prev.x, y - prev.y);
          const speed = (dist / dt) * 1000;
          const s = statsRef.current;
          s.samples += 1;
          s.liveHz = Math.round(1000 / dt);
          if (s.liveHz > s.peakHz && s.liveHz <= 10000) s.peakHz = s.liveHz;
          if (dt > s.maxGapMs) s.maxGapMs = dt;
          if (speed > s.peakSpeedPx) s.peakSpeedPx = Math.round(speed);

          // Flag breakpoint when gap exceeds threshold AND cursor actually moved
          if (dt >= thresholdMs && dist >= 4) {
            isBreak = true;
            s.breaks += 1;
          }

          dtsRef.current.push(dt);
          if (dtsRef.current.length > 300) dtsRef.current.shift();
          const avgDt = dtsRef.current.reduce((a, b) => a + b, 0) / dtsRef.current.length;
          s.avgHz = avgDt > 0 ? Math.round(1000 / avgDt) : 0;
        }
      }
      lastEventRef.current = { x, y, t };
      pointsRef.current.push({ x, y, t, dt, isBreak });
      if (pointsRef.current.length > 650) pointsRef.current.shift();
    }
    drawCanvas();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onMove = (e: Event) => handlePointerSamples(e as PointerEvent);
    canvas.addEventListener('pointerrawupdate', onMove);
    canvas.addEventListener('pointermove', onMove);
    return () => {
      canvas.removeEventListener('pointerrawupdate', onMove);
      canvas.removeEventListener('pointermove', onMove);
    };
  });

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const now = performance.now();
    const s = statsRef.current;
    if (e.button === 0) {
      if (lastLeftDownRef.current !== null) {
        const gap = Math.round(now - lastLeftDownRef.current);
        if (gap < 1500) {
          s.minLeftGapMs = s.minLeftGapMs === null ? gap : Math.min(s.minLeftGapMs, gap);
          if (gap < 60) s.doubleClicks += 1;
        }
      }
      lastLeftDownRef.current = now;
    } else if (e.button === 2) {
      if (lastRightDownRef.current !== null) {
        const gap = Math.round(now - lastRightDownRef.current);
        if (gap < 1500) {
          s.minRightGapMs = s.minRightGapMs === null ? gap : Math.min(s.minRightGapMs, gap);
          if (gap < 60) s.doubleClicks += 1;
        }
      }
      lastRightDownRef.current = now;
    }
    setStats({ ...s });
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const dir = e.deltaY > 0 ? 1 : e.deltaY < 0 ? -1 : 0;
    if (!dir) return;
    const now = performance.now();
    const prev = lastScrollDirRef.current;
    if (prev && prev.dir !== dir && now - prev.t < 90) {
      statsRef.current.scrollReversals += 1;
      setStats({ ...statsRef.current });
    }
    lastScrollDirRef.current = { dir, t: now };
  };

  const breakRate = stats.samples > 0 ? ((stats.breaks / stats.samples) * 100).toFixed(2) : '0.00';
  const expectedDt = (1000 / Math.max(125, expectedHz)).toFixed(2);
  const recentDts = dtsRef.current.slice(-100);
  const maxChartDt = Math.max(thresholdMs * 1.4, ...recentDts, 5);

  return (
    <div className="space-y-4">
      <div className="gemini-surface flex flex-wrap items-center justify-between gap-3 rounded-3xl p-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <MousePointerClick className="h-5 w-5" style={{ color: 'var(--accent)' }} />
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              鼠标断触 / 丢帧 / 回报率测试
            </h2>
          </div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            内置 Web 端高频轨迹采集（`pointerrawupdate` + `getCoalescedEvents`），快速画圈或横向甩动即可标红断点与丢帧。
            <span className="ml-1 inline-flex flex-wrap gap-2">
              <a
                href="https://github.com/alopezo/mouse-skip-detector"
                target="_blank"
                rel="noreferrer"
                className="underline decoration-dotted hover:opacity-80"
              >
                Mouse Skip Detector <ExternalLink className="inline h-2.5 w-2.5" />
              </a>
              <a
                href="https://github.com/XBAB-Tech/MousePlotter"
                target="_blank"
                rel="noreferrer"
                className="underline decoration-dotted hover:opacity-80"
              >
                MousePlotter <ExternalLink className="inline h-2.5 w-2.5" />
              </a>
              <a
                href="https://github.com/Nuitfanee/ClickSyncMouseTester"
                target="_blank"
                rel="noreferrer"
                className="underline decoration-dotted hover:opacity-80"
              >
                ClickSyncMouseTester <ExternalLink className="inline h-2.5 w-2.5" />
              </a>
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={expectedHz}
            onChange={(e) => {
              const hz = Number(e.target.value);
              setExpectedHz(hz);
              setThresholdMs(Math.max(2, Math.round((1000 / hz) * 3)));
            }}
            className="cursor-pointer rounded-xl border px-2.5 py-2 text-xs font-mono outline-none"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            aria-label="目标回报率"
          >
            {[500, 1000, 2000, 4000, 8000].map((hz) => (
              <option key={hz} value={hz}>
                目标 {hz} Hz ({(1000 / hz).toFixed(2)} ms)
              </option>
            ))}
          </select>

          <label className="flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px]" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}>
            <span style={{ color: 'var(--text-muted)' }}>断点阈值</span>
            <input
              type="number"
              min={1}
              max={40}
              step={0.5}
              value={thresholdMs}
              onChange={(e) => setThresholdMs(Math.max(1, Number(e.target.value) || 4))}
              className="w-12 bg-transparent text-center font-mono tabular-nums outline-none"
            />
            <span style={{ color: 'var(--text-muted)' }}>ms</span>
          </label>

          <button
            type="button"
            onClick={reset}
            className="inline-flex cursor-pointer items-center gap-1 rounded-2xl border px-3 py-2 text-xs font-medium hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置
          </button>
        </div>
      </div>

      {/* KPI Tiles */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: '实时回报率', val: `${stats.liveHz} Hz`, sub: `期望 ~${expectedDt} ms` },
          { label: '平均回报率', val: `${stats.avgHz} Hz`, sub: `峰值 ${stats.peakHz} Hz` },
          { label: '断触 / 丢帧', val: String(stats.breaks), sub: `密度 ${breakRate}%`, danger: stats.breaks > 0 },
          { label: '最大间隔', val: `${stats.maxGapMs.toFixed(1)} ms`, sub: `阈值 ${thresholdMs} ms`, danger: stats.maxGapMs >= thresholdMs },
          { label: '峰值移速', val: `${stats.peakSpeedPx} px/s`, sub: `采样 ${stats.samples} 点` },
          { label: '双击 / 回滚', val: `${stats.doubleClicks} / ${stats.scrollReversals}`, sub: '微动 / 编码器参考', danger: stats.doubleClicks > 0 || stats.scrollReversals > 0 },
        ].map((k) => (
          <div
            key={k.label}
            className="gemini-surface rounded-2xl border px-3.5 py-2.5"
            style={{
              borderColor: k.danger ? 'var(--danger)' : 'var(--border-subtle)',
              backgroundColor: k.danger ? 'var(--danger-soft)' : undefined,
            }}
          >
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {k.label}
            </div>
            <div
              className="mt-0.5 font-mono text-base font-bold tabular-nums"
              style={{ color: k.danger ? 'var(--danger)' : 'var(--text-primary)' }}
            >
              {k.val}
            </div>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {k.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Interactive Canvas Area */}
      <div className="gemini-surface overflow-hidden rounded-3xl border" style={{ borderColor: 'var(--border-subtle)' }}>
        <div
          className="flex items-center justify-between border-b px-4 py-2 text-[11px]"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
        >
          <span>{active ? '采集中：快速画圆 / 左右甩动测试丢帧断点（红圈 = 断点）' : '将鼠标移入下方画布即可开始实时采样'}</span>
          <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
            蓝色轨迹 = 正常 · 红色虚线/圆环 = 丢帧/断触
          </span>
        </div>
        <canvas
          ref={canvasRef}
          width={1040}
          height={340}
          onPointerEnter={() => setActive(true)}
          onPointerLeave={() => {
            setActive(false);
            lastEventRef.current = null;
          }}
          className="block h-[300px] w-full cursor-crosshair touch-none select-none"
          style={{ backgroundColor: 'var(--bg-input)' }}
        />
      </div>

      {/* Bottom 2 columns: Interval Histogram + Click/Scroll micro-test */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="gemini-surface rounded-3xl p-4">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold">
            <span>最近 100 次采样间隔（ms）</span>
            <span className="font-mono text-[11px]" style={{ color: 'var(--danger)' }}>
              虚线阈值 {thresholdMs} ms
            </span>
          </div>
          <div className="relative flex h-24 items-end gap-[2px] rounded-xl p-2" style={{ backgroundColor: 'var(--bg-input)' }}>
            {recentDts.map((dt, idx) => {
              const pct = Math.min(100, Math.max(4, Math.round((dt / maxChartDt) * 100)));
              const over = dt >= thresholdMs;
              return (
                <span
                  key={idx}
                  className="block flex-1 rounded-t-[1px]"
                  style={{
                    height: `${pct}%`,
                    backgroundColor: over ? 'var(--danger)' : 'var(--accent)',
                    opacity: over ? 0.95 : 0.55,
                  }}
                />
              );
            })}
            <span
              className="pointer-events-none absolute inset-x-0 border-t border-dashed"
              style={{
                bottom: `${Math.min(100, Math.round((thresholdMs / maxChartDt) * 100))}%`,
                borderColor: 'var(--danger)',
              }}
            />
          </div>
        </div>

        <div
          onMouseDown={handleMouseDown}
          onWheel={handleWheel}
          onContextMenu={(e) => e.preventDefault()}
          className="gemini-surface flex select-none flex-col justify-between gap-2 rounded-3xl border border-dashed p-4"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          <div className="space-y-1">
            <div className="text-xs font-semibold">微动双击 & 滚轮回滚速测区</div>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              在此框内快速左/右键点击或连续滚动滚轮。若最小点击间隔 &lt; 60 ms 会计入疑似双击；高速同向滚动中出现反向脉冲会计入疑似回滚。
            </div>
          </div>
          <div className="flex flex-wrap gap-3 font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
            <span>左键最小间隔：{stats.minLeftGapMs !== null ? `${stats.minLeftGapMs} ms` : '—'}</span>
            <span>右键最小间隔：{stats.minRightGapMs !== null ? `${stats.minRightGapMs} ms` : '—'}</span>
            <span>回滚脉冲：{stats.scrollReversals}</span>
          </div>
          <div className="flex items-start gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" />
            <span>
              浏览器会受系统调度与屏幕刷新率影响（4K/8K 回报率通常受 Chromium 事件合并影响）；若需驱动级 Raw Input 精确测定，建议同时对照上方 GitHub 开源桌面工具。
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
