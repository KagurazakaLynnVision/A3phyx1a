import { lazy, memo, Suspense, useState } from 'react';
import { ChevronDown, ExternalLink, TrendingUp } from 'lucide-react';
import { TRAFFIC_CURVE_DATES, TRAFFIC_CURVE_SERIES, TWITCH_CURVES } from '../data/streamerTraffic';
import { bridge } from '../lib/tauriBridge';

const TrafficChart = lazy(() => import('./TrafficChart'));
const ranges = [[7, '7 天'], [14, '14 天'], [0, '全部']] as const;
const sources = { '国内': TRAFFIC_CURVE_SERIES, Twitch: TWITCH_CURVES, '海内外': [...TRAFFIC_CURVE_SERIES, ...TWITCH_CURVES] };

export const StreamerTrafficPanel = memo(function StreamerTrafficPanel() {
  const [expanded, setExpanded] = useState(true);
  const [days, setDays] = useState(14);
  const [hidden, setHidden] = useState<string[]>([]);

  const [source, setSource] = useState<keyof typeof sources>('国内');
  const rows = sources[source];
  const end = Math.min(...rows.map(row => row.values.length));
  const span = days || end;

  function toggleCurve(id: string) {
    setHidden(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]);
  }

  return (
    <section className="gemini-surface rounded-3xl p-4 sm:p-5 text-[var(--text-primary)]">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold sm:text-base">
          <TrendingUp size={18} className="text-[var(--accent-text)]" />
          主播每日峰值
        </h2>
        <div className="flex rounded-full bg-[var(--bg-card-subtle)] p-0.5">
          {(Object.keys(sources) as (keyof typeof sources)[]).map(key =>
            <button key={key} type="button" aria-pressed={key === source}
              className="rounded-full px-3 py-1 text-xs aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-text)]"
              onClick={() => { setSource(key); setHidden([]); }}>{key}</button>)}
        </div>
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
          <p className="mt-3 text-xs text-[var(--text-muted)]">2026 年 {TRAFFIC_CURVE_DATES[end - span]} 至 {TRAFFIC_CURVE_DATES[end - 1]} · 区间峰值</p>
          <div className="mt-2 mb-1 flex flex-wrap gap-1.5">
            {rows.map(({ id, name, color, values, login }) => (
              <button key={id} type="button" aria-pressed={!hidden.includes(id)}
                onClick={() => toggleCurve(id)}
                className="flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] px-2.5 py-1 text-xs transition-opacity aria-[pressed=false]:opacity-40">
                <span className={source === '海内外' && login ? 'size-2 rotate-45' : 'size-2 rounded-full'} style={{ backgroundColor: color }} />
                {name}
                <span className="tabular-nums text-[var(--text-secondary)]">
                  {Math.max(...values.slice(end - span, end).map(n => n ?? 0)).toLocaleString('en-US').replace(/^0$/, '—')}
                </span>
              </button>
            ))}
          </div>
          <Suspense fallback={<div className="h-[260px]" aria-busy="true" />}>
            <TrafficChart rows={rows} end={end} days={span} hidden={hidden} />
          </Suspense>
          <footer className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
            {source !== 'Twitch' && <button type="button" className="inline-flex items-center gap-1 hover:text-[var(--accent-text)]"
              onClick={() => void bridge.openExternalUrl('https://tieba.baidu.com/p/10674999322')}>
              国内 · iispig《流量级》<ExternalLink size={12} />
            </button>}
            {source !== '国内' && <details>
              <summary className="cursor-pointer">Twitch · SullyGnome 场次峰值，按北京时间开播日归档</summary>
              <div className="flex flex-wrap gap-3">{TWITCH_CURVES.map(row =>
                <button key={row.id} className="text-[var(--accent-text)]" onClick={() =>
                  void bridge.openExternalUrl(`https://sullygnome.com/channel/${row.login}/30/streams`)}>{row.name} ↗</button>)}</div>
            </details>}
            {source === '海内外' && <span>虚线为 Twitch，平台统计口径不同。</span>}
          </footer>
        </>
      )}
    </section>
  );
});
