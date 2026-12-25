import { useEffect, useRef, useState } from 'react';
import { Grid3X3, History, RotateCcw, Trophy } from 'lucide-react';
import './SchulteGridPage.css';

const storageKey = 'apex-studio-schulte-v1';
const sizes = [3, 4, 5, 6];
const options = { fade: '已点淡化', color: '色彩干扰' };
type Score = { size: number; reverse: boolean; ms: number; misses: number };
type Records = { best: Record<string, number>; recent: Score[] };
const empty: Records = { best: {}, recent: [] };

function readRecords(): Records {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (data?.best && Array.isArray(data.recent)) {
      return {
        best: Object.fromEntries(Object.entries<number>(data.best).filter(([, ms]) => Number.isFinite(ms) && ms >= 0)),
        recent: data.recent.filter((s: Score) => s && sizes.includes(s.size) && typeof s.reverse === 'boolean'
          && Number.isFinite(s.ms) && Number.isInteger(s.misses)).slice(0, 10),
      };
    }
  } catch { /* Storage may be unavailable. */ }
  return empty;
}

function shuffle(size: number) {
  const cells = Array.from({ length: size ** 2 }, (_, i) => i + 1);
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  return cells;
}

const time = (ms: number) => (ms / 1000).toFixed(2).padStart(5, '0') + 's';
const tier = (ms: number) => ms <= 15000 ? '猎杀级' : ms <= 22000 ? '大师级' : ms <= 30000 ? '钻石级' : '热身中';

function Timer({ start, final }: { start: number | null; final?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (final !== undefined) {
      el.textContent = time(final);
      return;
    }
    if (start === null) {
      el.textContent = time(0);
      return;
    }
    let frame = 0;
    let lastDraw = 0;
    const tick = (now: number) => {
      // Update DOM directly (~30fps) so 480Hz monitors never burn React renders during drills.
      if (now - lastDraw >= 32) {
        lastDraw = now;
        el.textContent = time(performance.now() - start);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [start, final]);
  return <span ref={ref}>{time(final ?? 0)}</span>;
}

function newRound(size: number) {
  return { cells: shuffle(size), hits: 0, misses: 0, start: null as number | null,
    result: null as { ms: number; pb: boolean } | null };
}

export function SchulteGridPage() {
  const [size, setSize] = useState(5);
  const [reverse, setReverse] = useState(false);
  const [settings, setSettings] = useState({ fade: true, color: false });
  const [round, setRound] = useState(() => newRound(5));
  const [records, setRecords] = useState(readRecords);
  const [saveFailed, setSaveFailed] = useState(false);
  // Synchronous ref avoids stale-closure misses/drops when players click faster than React commits a render.
  const roundRef = useRef(round);
  roundRef.current = round;
  const recordsRef = useRef(records);
  recordsRef.current = records;
  const { cells, hits, misses, start, result } = round;
  const total = size ** 2;
  const target = reverse ? total - hits : hits + 1;
  const mode = size + (reverse ? '-desc' : '-asc');
  const best = records.best[mode];

  function resetRound(nextSize = size) {
    const fresh = newRound(nextSize);
    roundRef.current = fresh;
    setRound(fresh);
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== 'r' || event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select'))) return;
      resetRound(size);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [size]);

  function save(next: Records) {
    recordsRef.current = next;
    setRecords(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setSaveFailed(false);
    } catch { setSaveFailed(true); }
  }

  function flashCell(button: HTMLButtonElement, kind: 'hit' | 'miss') {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    button.getAnimations().forEach(animation => animation.cancel());
    if (kind === 'hit') {
      button.animate([
        { boxShadow: 'inset 0 0 0 3px var(--success)' },
        { boxShadow: 'inset 0 0 0 0 transparent' },
      ], { duration: 180, easing: 'ease-out' });
      return;
    }
    button.animate([
      { boxShadow: 'inset 0 0 0 3px #ff4655', transform: reduced ? 'none' : 'translateX(-3px)' },
      { boxShadow: 'inset 0 0 0 3px #ff4655', transform: reduced ? 'none' : 'translateX(3px)' },
      { boxShadow: 'inset 0 0 0 0 transparent', transform: 'none' },
    ], { duration: 220, easing: 'ease-out' });
  }

  function pick(value: number, button: HTMLButtonElement) {
    const cur = roundRef.current;
    if (cur.result) return;
    const curTarget = reverse ? total - cur.hits : cur.hits + 1;
    // Ignore rapid double-clicks on numbers that were already cleared so they never count as false misses.
    const alreadyCleared = reverse ? value > curTarget : value < curTarget;
    if (alreadyCleared) return;

    const now = performance.now();
    if (value !== curTarget) {
      flashCell(button, 'miss');
      const nextMiss = { ...cur, misses: cur.misses + 1 };
      roundRef.current = nextMiss;
      setRound(nextMiss);
      return;
    }

    flashCell(button, 'hit');
    const startedAt = cur.start ?? now;
    const nextHits = cur.hits + 1;
    const next = { ...cur, start: startedAt, hits: nextHits };
    if (nextHits === total) {
      const ms = now - startedAt;
      const prevRecords = recordsRef.current;
      const prevBest = prevRecords.best[mode];
      const pb = prevBest === undefined || ms < prevBest;
      next.result = { ms, pb };
      save({
        best: pb ? { ...prevRecords.best, [mode]: ms } : prevRecords.best,
        recent: [{ size, reverse, ms, misses: cur.misses }, ...prevRecords.recent].slice(0, 10),
      });
    }
    roundRef.current = next;
    setRound(next);
  }

  return (
    <section className="schulte mx-auto max-w-5xl space-y-4 text-sm tabular-nums">
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <Grid3X3 style={{ color: 'var(--success)' }} size={28} />
          <div><h1 className="text-xl font-bold">舒尔特方格</h1><p>赛前视域与手眼热身</p></div>
        </div>
        <button className="liquid-glass-btn flex items-center gap-2 rounded-full px-4 py-2" onClick={() => resetRound(size)}>
          <RotateCcw size={15} />重新洗牌<kbd className="hidden rounded border border-[var(--border-strong)] px-1 text-xs sm:block">R</kbd>
        </button>
      </header>
      <div className="flex flex-wrap gap-3 text-xs font-semibold">
        <div role="group" aria-label="方格大小" className="liquid-glass-segment flex rounded-full p-1">
          {sizes.map(n => <button key={n} aria-pressed={size === n} className={size === n ? 'liquid-glass-lens' : ''}
            onClick={() => { if (size !== n) { setSize(n); resetRound(n); } }}>{n}×{n}</button>)}
        </div>
        <div role="group" aria-label="方向" className="liquid-glass-segment flex rounded-full p-1">
          {[false, true].map(desc => <button key={String(desc)} aria-pressed={reverse === desc}
            className={reverse === desc ? 'liquid-glass-lens' : ''}
            onClick={() => { if (reverse !== desc) { setReverse(desc); resetRound(size); } }}>
            {desc ? `倒序 ${total} → 1` : `正序 1 → ${total}`}
          </button>)}
        </div>
      </div>
      <div className="grid items-start gap-4 md:grid-cols-[1fr_260px]">
        <div className="gemini-surface rounded-3xl p-4">
          <div className="mb-4 flex items-center justify-between text-xs">
            <span>{result ? '热身完成' : start === null ? `点击 ${target} 开始计时` : `下一个目标 · ${target}`}</span>
            <div className="mx-4 h-1 flex-1 overflow-hidden rounded-full bg-[var(--recess)]">
              <div
                className="h-full origin-left rounded-full transition-transform duration-150 will-change-transform"
                style={{ backgroundColor: 'var(--success)', transform: `scaleX(${hits / total})` }}
              />
            </div>{hits} / {total}
          </div>
          <div className="schulte-board relative mx-auto grid aspect-square select-none gap-1.5 sm:gap-2"
            style={{ gridTemplateColumns: `repeat(${size}, 1fr)` }}>
            {cells.map(value => (
              <button key={value} type="button" disabled={!!result}
                className="schulte-cell font-semibold"
                data-dim={settings.fade && (reverse ? value > target : value < target)}
                style={{ backgroundColor: settings.color ? `hsl(${value * 137.5} 82% 60% / 19%)` : undefined }}
                onPointerDown={event => {
                  if (!event.isPrimary || event.button !== 0 || roundRef.current.result) return;
                  event.preventDefault();
                  pick(value, event.currentTarget);
                }}
                onClick={event => {
                  // Only keyboard activation (Enter/Space) falls through here; mouse/touch fires on pointerdown for zero release lag.
                  if (event.detail !== 0) return;
                  pick(value, event.currentTarget);
                }}>{value}</button>
            ))}
            {result && <div role="status" className="gemini-surface absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-2xl !bg-[var(--bg-card)]">
              <div className="flex items-center gap-2 font-bold" style={{ color: 'var(--success)' }}>
                <Trophy size={19} />{size === 5 ? tier(result.ms) : '热身完成'}{result.pb && ' · 新纪录'}
              </div>
              <strong className="text-4xl">{time(result.ms)}</strong>
              <p>误点 {misses} 次 · 准确率 {(100 * total / (total + misses)).toFixed(1)}%</p>
              <button type="button" className="liquid-glass-btn-primary rounded-full px-6 py-2 font-bold" onClick={() => resetRound(size)}>再来一局</button>
            </div>}
          </div>
          <div className="mt-4 flex flex-wrap justify-center gap-3 text-xs">
            {(Object.keys(options) as Array<keyof typeof options>).map(key => (
              <button key={key} role="switch" aria-checked={settings[key]} className="flex items-center gap-1.5"
                onClick={() => setSettings({ ...settings, [key]: !settings[key] })}>
                <span className="schulte-switch" />{options[key]}
              </button>
            ))}
          </div>
        </div>
        <aside className="space-y-4">
          <dl className="gemini-surface grid grid-cols-2 gap-y-4 rounded-3xl p-5">
            <div><dt>当前目标</dt><dd style={{ color: 'var(--success)' }}>{result ? '完成' : target}</dd></div>
            <div><dt>实时用时</dt><dd><Timer start={start} final={result?.ms} /></dd></div>
            <div><dt>误点次数</dt><dd>{misses}</dd></div>
            <div><dt>当前模式 PB</dt><dd>{best === undefined ? '—' : time(best)}</dd></div>
          </dl>
          <div className="gemini-surface rounded-3xl p-5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-semibold"><History size={16} />最近成绩</h2>
              <button disabled={!records.recent.length} className="text-xs disabled:opacity-50"
                onClick={() => { if (window.confirm('清空最近成绩和所有模式的个人纪录？')) save(empty); }}>清空记录</button>
            </div>
            {saveFailed && <p role="alert">无法保存到本地，成绩仅在本页有效。</p>}
            <ol className="mt-3 max-h-44 overflow-auto text-xs">
              {records.recent.map((s, i) => <li key={i} className="flex justify-between border-t border-[var(--border-subtle)] py-2">
                <span>{s.size}×{s.size} {s.reverse ? '倒序' : '正序'}</span><span>误点 {s.misses}</span><b>{time(s.ms)}</b>
              </li>)}
            </ol>
            {!records.recent.length && <p>完成首局后，成绩会显示在这里。</p>}
          </div>
          <div className="gemini-surface rounded-3xl p-5">
            <h2 className="mb-2 font-semibold">FPS 视域热身</h2>
            <p>保持视线落在方格中央区域，用余光扫视下一个数字。开排位前打 2–3 局，先求点准，再提速。</p>
          </div>
        </aside>
      </div>
    </section>
  );
}
