import { useState } from 'react';
import { BarChart3, ChevronDown, ExternalLink } from 'lucide-react';
import { STREAMER_TRAFFIC_LIST, type StreamerTrafficEntry } from '../data/streamerTraffic';
import { bridge } from '../lib/tauriBridge';

const regions = [
  ['all', '全部 (14)'],
  ['domestic', '国内 · 贴吧流量级 (8)'],
  ['overseas', '海外 · Twitch 峰值 (6)'],
] as const;
const filterClass = 'rounded-xl px-3 py-2 text-xs text-[var(--text-secondary)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-text)]';

export function StreamerTrafficPanel({ onOpenProfile }: { onOpenProfile?: (playerId: string) => void }) {
  const [expanded, setExpanded] = useState(true);
  const [region, setRegion] = useState<'all' | StreamerTrafficEntry['region']>('all');
  const [daily, setDaily] = useState(false);
  const rows = STREAMER_TRAFFIC_LIST
    .filter(entry => region === 'all' || region === entry.region)
    .flatMap(entry => {
      const value = daily ? entry.latestDailyPeak : entry.peakViewers;
      return value === undefined ? [] : [{ entry, value }];
    })
    .sort((a, b) => b.value - a.value);
  const maxVal = rows[0]?.value ?? 0;

  return (
    <section className="gemini-surface rounded-3xl p-5 text-[var(--text-primary)]">
      <h2>
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
          className="flex w-full items-center gap-2 text-left font-semibold">
          <BarChart3 size={18} className="shrink-0 text-[var(--accent-text)]" />
          主播流量级统计（社区峰值与历史最高在线）
          <ChevronDown size={18} className={`ml-auto shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
      </h2>
      {expanded && (
        <>
          <div className="my-4 flex flex-wrap justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {regions.map(([id, label]) => (
                <button key={id} type="button" className={filterClass} aria-pressed={region === id}
                  onClick={() => setRegion(id)}>{label}</button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              <button type="button" className={filterClass} aria-pressed={!daily} onClick={() => setDaily(false)}>历史峰值排行</button>
              <button type="button" className={filterClass} aria-pressed={daily} onClick={() => setDaily(true)}>最新日峰 (12-22)</button>
            </div>
          </div>
          {!rows.length && <p className="py-4 text-center text-sm text-[var(--text-muted)]">海外频道暂无 12-22 日峰数据</p>}
          <ol className="divide-y divide-[var(--border-subtle)]">
            {rows.map(({ entry, value }, index) => {
              const { playerId, liveUrl } = entry;
              const width = value > 0 ? Math.max(4, Math.round((value / maxVal) * 100)) : 0;
              const color = entry.region === 'domestic' ? 'var(--accent)' : 'var(--success)';
              return (
                <li key={entry.id} className="flex items-center gap-2 py-2 hover:bg-[var(--bg-card-subtle)]">
                  <button type="button" disabled={!playerId || !onOpenProfile}
                    onClick={() => playerId && onOpenProfile?.(playerId)}
                    className="grid min-w-0 flex-1 grid-cols-[2rem_1fr] items-center gap-x-2 gap-y-1 text-left text-xs enabled:cursor-pointer sm:grid-cols-[2rem_14rem_1fr_5rem]">
                    <span className="row-span-2 font-mono text-[var(--text-muted)]">#{index + 1}</span>
                    <span className="flex flex-wrap items-center gap-2 font-semibold">
                      {entry.name}
                      <span className="rounded-full border border-[var(--border-subtle)] px-2 py-0.5 text-[10px] text-[var(--text-secondary)]">{entry.platform}</span>
                    </span>
                    <span className="col-start-2 h-2 overflow-hidden rounded-full bg-[var(--bg-card-subtle)] sm:col-start-3">
                      <span className="block h-full rounded-full" style={{ width: width + '%', backgroundColor: color }} />
                    </span>
                    <strong className="col-start-2 text-sm tabular-nums sm:col-start-4 sm:text-right">{value.toLocaleString()}</strong>
                    <span className="col-start-2 col-end-[-1] leading-relaxed text-[var(--text-muted)]">
                      {daily ? entry.latestDailyDate : entry.peakDate} · {entry.note}
                    </span>
                  </button>
                  <div className="w-8 shrink-0">
                    {liveUrl && (
                      <button type="button" aria-label={entry.name + ' 直播间'} onClick={() => void bridge.openExternalUrl(liveUrl)}
                        className="rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-text)]">
                        <ExternalLink size={15} />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <footer className="mt-3 border-t border-[var(--border-subtle)] pt-3 text-[11px] leading-5 text-[var(--text-muted)]">
            <p>[1] 百度贴吧「天才美少女卡莎吧」iispig《流量级 正式连载！》
              <button type="button" className="text-[var(--accent-text)] hover:underline"
                onClick={() => void bridge.openExternalUrl('https://tieba.baidu.com/p/10674999322')}>p/10674999322</button>
              （2026-12-23 00:45 更新，统计截至 12-22；属社区分钟级统计，非平台官方 API）</p>
            <p>[2] TwitchTracker / Streams Charts 公开历史最高同时在线记录</p>
          </footer>
        </>
      )}
    </section>
  );
}
