import { lazy, memo, Suspense, useMemo, useState } from 'react';
import { ChevronDown, ExternalLink, TrendingUp } from 'lucide-react';
import { TWITCH_CURVES } from '../data/streamerTraffic';
import { bridge } from '../lib/tauriBridge';
import {
  formatTrafficDateRange,
  formatWindowPeakLabel,
  selectTrafficWindow,
  TRAFFIC_SOURCES,
  type TrafficSourceKey,
} from './trafficChartHelpers';

const TrafficChart = lazy(() => import('./TrafficChart'));
const ranges = [[7, '7 天'], [14, '14 天'], [0, '全部']] as const;

export const StreamerTrafficPanel = memo(function StreamerTrafficPanel() {
  const [expanded, setExpanded] = useState(false);
  const [days, setDays] = useState(14);
  const [hidden, setHidden] = useState<string[]>([]);

  const [source, setSource] = useState<TrafficSourceKey>('国内');
  const { rows, dates } = useMemo(() => selectTrafficWindow(source, days), [source, days]);

  function toggleCurve(id: string) {
    setHidden(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]);
  }

  return (
    <section className={expanded ? 'basis-full min-w-0' : ''}>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(open => !open)}
        className="flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium hover:bg-[var(--bg-hover)]">
        <TrendingUp size={15} />主播每日峰值
        <ChevronDown size={14} className={expanded ? 'rotate-180' : ''} />
      </button>
      {expanded && (
        <>
          <header className="mt-2 flex flex-wrap items-center gap-2">
            <div className="flex rounded-full bg-[var(--bg-card-subtle)] p-0.5">
              {(Object.keys(TRAFFIC_SOURCES) as TrafficSourceKey[]).map(key =>
                <button key={key} type="button" aria-pressed={key === source}
                  className="rounded-full px-3 py-1 text-xs aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--text-primary)]"
                  onClick={() => { setSource(key); setHidden([]); }}>{key}</button>)}
            </div>
            <div className="ml-auto flex items-center gap-2">
              <div className="flex rounded-full bg-[var(--bg-card-subtle)] p-0.5">
                {ranges.map(([count, label]) => (
                  <button key={count} type="button" aria-pressed={days === count}
                    onClick={() => setDays(count)}
                    className="rounded-full px-2.5 py-1 text-xs text-[var(--text-secondary)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--text-primary)]">
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </header>
          <p className="mt-3 text-xs text-[var(--text-muted)]">{formatTrafficDateRange(dates)}</p>
          <Suspense fallback={<div className="h-[260px]" aria-busy="true" />}>
            <TrafficChart rows={rows} dates={dates} hidden={hidden} />
          </Suspense>
          <div className="mt-2 mb-1 flex flex-wrap gap-1.5" aria-label="显示或隐藏主播曲线" role="group">
            {rows.map(({ id, name, color, values, login }) => (
              <button key={id} type="button" aria-pressed={!hidden.includes(id)}
                onClick={() => toggleCurve(id)}
                className="flex items-center gap-1.5 rounded-lg bg-[var(--bg-card-subtle)] px-2.5 py-1 text-xs aria-[pressed=false]:bg-transparent aria-[pressed=false]:line-through">
                <span className={source === '海内外' && login ? 'size-2 rotate-45' : 'size-2 rounded-full'} style={{ backgroundColor: color }} />
                {name}
                <span className="tabular-nums text-[var(--text-secondary)]">
                  {formatWindowPeakLabel(values)}
                </span>
              </button>
            ))}
          </div>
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
