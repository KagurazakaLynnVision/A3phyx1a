import { useEffect, useState } from 'react';
import { ChevronDown, Gift, RotateCcw } from 'lucide-react';

type PackSource = 'level' | 'battlePass' | 'event' | 'purchased';

interface HeirloomHit {
  date: string;
  packs: number;
}

interface HeirloomState {
  count: number;
  breakdown: Record<PackSource, number>;
  hits: HeirloomHit[];
}

const SOURCE_OPTIONS: { id: PackSource; label: string }[] = [
  { id: 'level', label: '等级' },
  { id: 'battlePass', label: '通行证' },
  { id: 'event', label: '活动' },
  { id: 'purchased', label: '商店' },
];

const EMPTY_STATE: HeirloomState = {
  count: 0,
  breakdown: { level: 0, battlePass: 0, event: 0, purchased: 0 },
  hits: [],
};

function storageKey(account?: string) {
  return `apex-studio-heirloom-v1:${account || 'default'}`;
}

function loadState(account?: string): HeirloomState {
  try {
    const raw = localStorage.getItem(storageKey(account));
    if (!raw) return EMPTY_STATE;
    const parsed = JSON.parse(raw) as Partial<HeirloomState>;
    const count = Math.max(0, Math.min(500, Number(parsed.count) || 0));
    const b = parsed.breakdown ?? ({} as Partial<Record<PackSource, number>>);
    const hits = Array.isArray(parsed.hits)
      ? parsed.hits.filter(
          (h): h is HeirloomHit =>
            Boolean(h) && typeof h.date === 'string' && typeof h.packs === 'number'
        )
      : [];
    return {
      count,
      breakdown: {
        level: Math.max(0, Number(b.level) || 0),
        battlePass: Math.max(0, Number(b.battlePass) || 0),
        event: Math.max(0, Number(b.event) || 0),
        purchased: Math.max(0, Number(b.purchased) || 0),
      },
      hits,
    };
  } catch {
    return EMPTY_STATE;
  }
}

export function HeirloomCounterCard({ account }: { account?: string }) {
  const [expanded, setExpanded] = useState(true);
  const [source, setSource] = useState<PackSource>('level');
  const [confirmReset, setConfirmReset] = useState(false);
  const [data, setData] = useState<HeirloomState>(() => loadState(account));

  useEffect(() => {
    setData(loadState(account));
    setConfirmReset(false);
  }, [account]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey(account), JSON.stringify(data));
    } catch {
      // Ignore storage quota errors
    }
  }, [account, data]);

  const remaining = Math.max(0, 500 - data.count);
  const pct = Math.min(100, Math.round((data.count / 500) * 1000) / 10);

  function adjust(delta: number) {
    setConfirmReset(false);
    setData((prev) => {
      const nextCount = Math.max(0, Math.min(500, prev.count + delta));
      const actualDelta = nextCount - prev.count;
      return {
        ...prev,
        count: nextCount,
        breakdown: {
          ...prev.breakdown,
          [source]: Math.max(0, prev.breakdown[source] + actualDelta),
        },
      };
    });
  }

  function setDirectCount(raw: number) {
    setConfirmReset(false);
    const clamped = Math.max(0, Math.min(500, Math.round(raw) || 0));
    setData((prev) => ({ ...prev, count: clamped }));
  }

  function handleResetHit() {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    setData((prev) => ({
      count: 0,
      breakdown: { level: 0, battlePass: 0, event: 0, purchased: 0 },
      hits: prev.count > 0 ? [{ date: today, packs: prev.count }, ...prev.hits].slice(0, 12) : prev.hits,
    }));
    setConfirmReset(false);
  }

  return (
    <section className="gemini-surface rounded-3xl p-5 text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="flex flex-1 cursor-pointer items-center gap-2 text-left"
        >
          <Gift className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <h2 className="text-sm font-semibold">传家宝 500 箱保底计数器</h2>
          <span
            className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
          >
            已开 {data.count} / 500 · 还差 {remaining} 箱
          </span>
          <ChevronDown
            className={`ml-auto h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform ${
              expanded ? 'rotate-180' : ''
            }`}
          />
        </button>
      </div>

      {expanded && (
        <div className="mt-4 space-y-3">
          {/* Progress bar */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>
                来源统计：等级 {data.breakdown.level} · 通行证 {data.breakdown.battlePass} · 活动{' '}
                {data.breakdown.event} · 商店 {data.breakdown.purchased}
              </span>
              <span className="font-mono font-semibold text-[var(--accent-text)]">{pct}%</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-card-subtle)]">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${pct}%`,
                  backgroundColor: data.count >= 400 ? 'var(--warning)' : 'var(--accent)',
                }}
              />
            </div>
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex rounded-2xl bg-[var(--bg-card-subtle)] p-1">
              {SOURCE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={source === opt.id}
                  onClick={() => setSource(opt.id)}
                  className="cursor-pointer rounded-xl px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-text)]"
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {([-1, 1, 5, 10] as const).map((delta) => (
                <button
                  key={delta}
                  type="button"
                  onClick={() => adjust(delta)}
                  className="cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-2.5 py-1.5 font-mono text-xs font-semibold transition-colors hover:border-[var(--accent)] hover:text-[var(--accent-text)]"
                >
                  {delta > 0 ? `+${delta}` : delta}
                </button>
              ))}
              <input
                type="number"
                min={0}
                max={500}
                aria-label="已开箱数"
                value={data.count}
                onChange={(e) => setDirectCount(Number(e.target.value))}
                className="w-20 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-center font-mono text-xs font-semibold outline-none focus:border-[var(--accent)]"
              />
            </div>

            <button
              type="button"
              onClick={handleResetHit}
              onBlur={() => setConfirmReset(false)}
              className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-medium transition-colors"
              style={{
                borderColor: confirmReset ? 'var(--warning)' : 'var(--border-subtle)',
                backgroundColor: confirmReset ? 'var(--warning-soft)' : 'var(--bg-card-subtle)',
                color: confirmReset ? 'var(--warning)' : 'var(--text-secondary)',
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {confirmReset ? '再次点击确认清零并记录出货' : '已出红 / 重置保底'}
            </button>
          </div>

          {data.hits.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <span>历史出货：</span>
              {data.hits.map((h, i) => (
                <span
                  key={`${h.date}-${i}`}
                  className="rounded-full bg-[var(--bg-card-subtle)] px-2.5 py-0.5 font-mono text-[var(--text-secondary)]"
                >
                  {h.date} ({h.packs} 箱)
                </span>
              ))}
            </div>
          )}

          <p className="text-[11px] text-[var(--text-muted)]">
            EA / ALS 公开接口不返回开箱总数，本计数器为本地手动记录（零注入、不触碰游戏进程）。
          </p>
        </div>
      )}
    </section>
  );
}
