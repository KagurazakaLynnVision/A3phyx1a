import { useState } from 'react';
import data from '../../presets/legend_meta.json';

type Rank = keyof typeof data.legends[number]['pickRates'];
const medals = ['#d69b21', '#94a3b8', '#c47c45'];

export function LegendPickRates() {
  const [rank, setRank] = useState<Rank>('overall');
  const [query, setQuery] = useState('');
  const sorted = [...data.legends].sort((a, b) => b.pickRates[rank] - a.pickRates[rank]);
  const max = sorted[0]?.pickRates[rank] || 1;
  const matches = sorted.map((legend, index) => ({ legend, index })).filter(({ legend }) =>
    `${legend.nameZh} ${legend.nameEn}`.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <section className="space-y-4 text-xs" style={{ color: 'var(--text-primary)' }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {data.ranks.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={id === rank} onClick={() => setRank(id as Rank)}
              className="cursor-pointer rounded-full px-3 py-2 font-medium transition-colors"
              style={{ background: id === rank ? 'var(--accent-soft)' : 'var(--bg-card)',
                color: id === rank ? 'var(--accent-text)' : 'var(--text-secondary)' }}>
              {label}
            </button>
          ))}
          <a href="#legend-ref-1" className="ml-1 font-mono text-[10px] align-super opacity-75 hover:opacity-100 hover:underline"
            style={{ color: 'var(--accent-text)' }} title="查看数据来源">[1]</a>
        </div>
        <input type="search" aria-label="搜索传奇" placeholder="搜索传奇中英文名" value={query}
          onChange={event => setQuery(event.target.value)} className="rounded-xl border px-3 py-2"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }} />
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,270px),1fr))] gap-3">
        {matches.map(({ legend, index }) => {
          const rate = legend.pickRates[rank];
          const delta = Math.round((rate - legend.pickRates.overall) * 10) / 10;
          return (
            <article key={legend.id} className="gemini-surface flex items-center gap-3 rounded-3xl p-3">
              <div className="relative shrink-0">
                <img src={import.meta.env.BASE_URL + legend.avatar} alt=""
                  className="h-20 w-20 rounded-2xl bg-current/5 object-cover object-top" />
                <span className="absolute -left-1 -top-1 rounded-lg bg-black/70 px-1.5 py-0.5 font-bold text-white"
                  style={{ backgroundColor: medals[index], color: index < 3 ? '#171717' : undefined }}>
                  #{index + 1}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1">
                  <h3 className="text-sm font-semibold">{legend.nameZh}</h3>
                  <strong className="text-lg tabular-nums">{rate.toFixed(1)}%</strong>
                </div>
                <div style={{ color: 'var(--text-muted)' }}>{legend.nameEn}</div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-current/10">
                  <div className="h-full origin-left rounded-full transition-transform duration-200" style={{ background: 'var(--accent)', transform: `scaleX(${Math.max(0, Math.min(1, rate / max))})` }} />
                </div>
                {rank !== 'overall' && (
                  <div className="mt-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    较全段位 {delta > 0 ? '+' : ''}{delta.toFixed(1)} 个百分点
                  </div>
                )}
              </div>
            </article>
          );
        })}
        {!matches.length && <p role="status">未找到匹配的传奇</p>}
      </div>
      <footer id="legend-ref-1" className="rounded-2xl border px-4 py-3 text-[11px] leading-relaxed"
        style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
        <div className="mb-1 font-semibold" style={{ color: 'var(--text-secondary)' }}>参考资料</div>
        <div>
          <span className="mr-1.5 font-mono text-[10px]">[1]</span>
          <a href={data.sourceUrl} target="_blank" rel="noopener noreferrer" className="hover:underline" style={{ color: 'var(--accent-text)' }}>
            Apex Legends Status — Legends Pick Rates
          </a>
          {' · '}更新于 {data.updatedAt} · 立绘版权归 EA / Respawn Entertainment 所有
        </div>
      </footer>
    </section>
  );
}
