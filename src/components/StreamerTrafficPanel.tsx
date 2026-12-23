import { lazy, memo, Suspense, useState } from 'react';
import { ChevronDown, ExternalLink, TrendingUp } from 'lucide-react';
import { TRAFFIC_CURVE_DATES, TRAFFIC_CURVE_SERIES } from '../data/streamerTraffic';
import { bridge } from '../lib/tauriBridge';

const TrafficChart = lazy(() => import('./TrafficChart'));
const ranges = [[7, '近 7 天'], [14, '近 14 天'], [TRAFFIC_CURVE_DATES.length, '12 月']] as const;

export const StreamerTrafficPanel = memo(function StreamerTrafficPanel() {
  const [expanded, setExpanded] = useState(true);
  const [days, setDays] = useState(14);
  const [hidden, setHidden] = useState<string[]>([]);

  function toggleCurve(id: string) {
    setHidden(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]);
  }

  return (
    <section className="gemini-surface rounded-3xl p-4 sm:p-5 text-[var(--text-primary)]">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold sm:text-base">
          <TrendingUp size={18} className="text-[var(--accent-text)]" />
          主播流量级曲线（每日峰值趋势）
        </h2>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex rounded-full bg-[var(--bg-card-subtle)] p-0.5">
            {ranges.map(([count, label]) => (
              <button key={count} type="button" aria-pressed={days === count}
                onClick={() => setDays(count)}
                className="rounded-full px-2.5 py-1 text-xs text-[var(--text-secondary)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-text)]">
                {label}
              </button>
            ))}
          </div>
          <button type="button" aria-expanded={expanded} aria-label={expanded ? '收起曲线' : '展开曲线'}
            onClick={() => setExpanded(!expanded)} className="p-1">
            <ChevronDown size={16} className={expanded ? 'rotate-180' : ''} />
          </button>
        </div>
      </header>
      {expanded && (
        <>
          <div className="mt-3 mb-1 flex flex-wrap gap-1.5">
            {TRAFFIC_CURVE_SERIES.map(({ id, name, color, values }) => (
              <button key={id} type="button" aria-pressed={!hidden.includes(id)}
                onClick={() => toggleCurve(id)}
                className="flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] px-2.5 py-1 text-xs transition-opacity aria-[pressed=false]:opacity-40">
                <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
                {name}
                <span className="tabular-nums text-[var(--text-secondary)]">
                  {values[values.length - 1].toLocaleString('en-US')}
                </span>
              </button>
            ))}
          </div>
          <Suspense fallback={<div className="h-[260px]" aria-busy="true" />}>
            <TrafficChart days={days} hidden={hidden} />
          </Suspense>
          <footer className="mt-1 flex items-center gap-3 overflow-x-auto whitespace-nowrap text-[11px] text-[var(--text-muted)]">
            <button type="button" className="inline-flex items-center gap-1 hover:text-[var(--accent-text)]"
              onClick={() => void bridge.openExternalUrl('https://tieba.baidu.com/p/10674999322')}>
              贴吧「天才美少女卡莎吧」iispig《流量级 正式连载！》<ExternalLink size={12} />
            </button>
            0 = 当日未开播或未录得有效峰值
          </footer>
        </>
      )}
    </section>
  );
});
