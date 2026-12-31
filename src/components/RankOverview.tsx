import { useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { PREDATOR_DATA, formatPeriodLabel, type PredatorTapePoint } from '../data/predatorLeaders';
import {
  rankBuckets,
  rankPath,
  rankTime,
  rankWindow,
  matchesPredatorFilter,
  type PredatorFilterId,
} from '../lib/rankWindow';
import { TickRing, ResultGrid } from './MetricVisuals';
import './RankOverview.css';

const number = new Intl.NumberFormat('zh-CN');
const signed = (n: number) => (n > 0 ? '+' : '') + number.format(n);
const handle = (s: string) => s.replace(/^twitch(?:\.tv\/|\s+)/i, '');
const data = PREDATOR_DATA;
const leaders = data.liveTop;
const sorts = { rank: '榜单排名', delta24h: '24 小时涨分', posRate7d: '7 天正分率' };
type Sort = keyof typeof sorts;

const PERIODS = [12, 24, 36] as const;
const FILTER_CHIPS: { id: PredatorFilterId; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'gain24h', label: '24h 正增长' },
  { id: 'highPos', label: '正分率 ≥65%' },
  { id: 'hasTape', label: '有逐局记录' },
];

function Trend({ tape }: { tape: PredatorTapePoint[] }) {
  const id = useId();
  const [index, setIndex] = useState<number | null>(null);
  const { ticks, points, line } = rankPath(tape.map(row => row.rp));
  if (!points.length) {
    return (
      <div className="ro-empty">
        <strong>暂无逐局记录</strong>
        <span>当前选手暂无公开逐局采样，不进行插值补造。</span>
      </div>
    );
  }
  const current = index ?? points.length - 1;
  const point = points[current];
  const row = tape[current];
  const maxAbsDelta = Math.max(1, ...tape.map(r => Math.abs(r.delta)));
  const barWidth = points.length > 1 ? Math.max(1.4, Math.min(4.2, 66 / points.length)) : 6;
  const detail = `${rankTime(row.time)} · ${number.format(row.rp)} RP（${signed(row.delta)}）`;
  const tooltipBelow = point.y < 38;

  return (
    <div className="ro-trend-block">
      <div className="ro-trend">
        <div className="ro-axis">{ticks.map(n => <span key={n}>{number.format(n)}</span>)}</div>
        <div className="ro-plot">
          {ticks.map((n, i) => <i key={n} style={{ top: i * 25 + '%' }} />)}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            <defs>
              <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".18" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
              </linearGradient>
            </defs>
            {/* Subtle per-match delta magnitude bars grounded on real recentTape deltas */}
            {points.map((pt, i) => {
              const delta = tape[i].delta;
              const h = Math.max(3, (Math.abs(delta) / maxAbsDelta) * 34);
              const isActive = index === i;
              return (
                <rect
                  key={i}
                  x={Math.max(0, Math.min(100 - barWidth, pt.x - barWidth / 2))}
                  y={100 - h}
                  width={barWidth}
                  height={h}
                  rx={0.8}
                  className={
                    isActive
                      ? delta < 0
                        ? 'ro-bar ro-bar-loss ro-bar-active'
                        : 'ro-bar ro-bar-active'
                      : delta < 0
                        ? 'ro-bar ro-bar-loss'
                        : 'ro-bar'
                  }
                />
              );
            })}
            {points.length > 1 && <polygon points={'0,100 ' + line + ' 100,100'} fill={`url(#${id})`} />}
            <polyline
              points={line}
              fill="none"
              vectorEffect="non-scaling-stroke"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinejoin="round"
            />
          </svg>
          <div className="ro-dot" style={{ left: point.x + '%', top: point.y + '%' }} />
          {index !== null && (
            <>
              <span className="ro-cross" style={{ left: point.x + '%' }} />
              <output
                className="ro-tooltip"
                data-origin={tooltipBelow ? 'top' : 'bottom'}
                style={{
                  left: `clamp(86px, ${point.x}%, calc(100% - 86px))`,
                  top: tooltipBelow ? '54%' : '4px',
                }}
              >
                <span className="ro-tt-time">{rankTime(row.time)}</span>
                <span className="ro-tt-val">
                  <b>{number.format(row.rp)} RP</b>
                  <em data-loss={row.delta < 0}>{signed(row.delta)}</em>
                </span>
              </output>
            </>
          )}
          <input
            type="range"
            min="0"
            max={points.length - 1}
            value={current}
            aria-label="查看逐局 RP"
            aria-valuetext={detail}
            onChange={e => setIndex(e.currentTarget.valueAsNumber)}
            onPointerMove={e => {
              if (e.pointerType !== 'mouse') return;
              const rect = e.currentTarget.getBoundingClientRect();
              setIndex(
                Math.max(
                  0,
                  Math.min(
                    points.length - 1,
                    Math.round(((e.clientX - rect.left) / rect.width) * (points.length - 1)),
                  ),
                ),
              );
            }}
            onPointerLeave={e => { if (e.pointerType === 'mouse') setIndex(null); }}
            onBlur={() => setIndex(null)}
            onFocus={() => setIndex(current)}
          />
          <div className="ro-time">
            <span>{rankTime(tape[0].time)}</span>
            {tape.length > 1 && <span>{rankTime(tape[tape.length - 1].time)}</span>}
          </div>
        </div>
      </div>
      <div className="ro-legend" aria-hidden>
        <span className="ro-legend-item"><i className="ro-leg-bar" />单局变动幅</span>
        <span className="ro-legend-item"><i className="ro-leg-line" />累计 RP</span>
        <span className="ro-legend-hint">悬停或方向键查看单局明细</span>
      </div>
    </div>
  );
}

export function RankOverview() {
  const [selected, setSelected] = useState(leaders[0]);
  const [limit, setLimit] = useState<number>(36);
  const [sort, setSort] = useState<Sort>('rank');
  const [filter, setFilter] = useState<PredatorFilterId>('all');
  const periodBtnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const filterBtnRefs = useRef<(HTMLButtonElement | null)[]>([]);

  if (!selected) return null;
  const tape = (selected.recentTape ?? []).slice(-limit);
  const deltas = tape.map(item => item.delta);
  const { rate, peak } = rankWindow(deltas);
  const buckets = rankBuckets(deltas);
  const rows = [...leaders].sort((a, b) =>
    sort === 'rank' ? a.rank - b.rank : (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity),
  );
  const matchedCount = rows.filter(p => matchesPredatorFilter(p, filter)).length;
  const change = selected.delta24h;

  function onPeriodKeyDown(idx: number, e: React.KeyboardEvent<HTMLButtonElement>) {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % PERIODS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + PERIODS.length) % PERIODS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = PERIODS.length - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      setLimit(PERIODS[nextIdx]);
      periodBtnRefs.current[nextIdx]?.focus();
    }
  }

  function onFilterKeyDown(idx: number, e: React.KeyboardEvent<HTMLButtonElement>) {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % FILTER_CHIPS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + FILTER_CHIPS.length) % FILTER_CHIPS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = FILTER_CHIPS.length - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      setFilter(FILTER_CHIPS[nextIdx].id);
      filterBtnRefs.current[nextIdx]?.focus();
    }
  }

  return (
    <section className="rank-overview" aria-label="PC 猎杀榜概览">
      <header className="ro-head">
        <h2>
          PC 猎杀榜 <small>{formatPeriodLabel(data.currentSeason, data.currentSplit)}</small>
        </h2>
        <span>{data.updatedAt.slice(0, 16)} 更新</span>
      </header>
      <div className="ro-columns">
        <section className="ro-surface ro-main">
          <div className="ro-head">
            <h3>
              <span>#{selected.rank}</span> {handle(selected.name)}
            </h3>
            <div className="ro-period" role="group" aria-label="最近局数">
              {PERIODS.map((n, idx) => (
                <button
                  key={n}
                  ref={el => { periodBtnRefs.current[idx] = el; }}
                  type="button"
                  aria-pressed={n === limit}
                  onClick={() => setLimit(n)}
                  onKeyDown={e => onPeriodKeyDown(idx, e)}
                >
                  {n} 局
                </button>
              ))}
            </div>
          </div>
          <div className="ro-score-bar">
            <div className="ro-score">
              <strong>{number.format(selected.rp)}</strong> RP
              {change != null && (
                <span className="ro-delta-pill" data-loss={change < 0}>
                  {signed(change)} <small>24 小时</small>
                </span>
              )}
            </div>
            <div className="ro-meta-chips">
              {selected.games7d != null && (
                <span className="ro-meta-chip">
                  7 天 <b>{selected.games7d}</b> 局
                </span>
              )}
              {selected.posRate7d != null && (
                <span className="ro-meta-chip">
                  7 天正分 <b>{selected.posRate7d}%</b>
                </span>
              )}
            </div>
          </div>
          <Trend key={selected.rank + '-' + limit} tape={tape} />
        </section>

        <section className="ro-surface ro-side">
          <div className="ro-head">
            <h3>对局表现</h3>
            <span>近 {tape.length} 局</span>
          </div>
          {rate !== null ? (
            <>
              <div className="ro-results">
                <TickRing key={selected.rank + '-' + limit} percent={rate} label="正分率" />
                <div>
                  <ResultGrid deltas={deltas} />
                </div>
              </div>
              <div className="ro-buckets" aria-label="单局分档分布">
                {buckets.map(b => {
                  const lit = tape.length > 0 ? Math.round((b.count / tape.length) * 14) : 0;
                  return (
                    <div className="ro-bucket-row" key={b.id}>
                      <span className="ro-bucket-name">{b.label}</span>
                      <span className="ro-bucket-ticks" aria-hidden>
                        {Array.from({ length: 14 }, (_, i) => (
                          <i
                            key={i}
                            className={
                              i < lit
                                ? b.tone === 'gain'
                                  ? 'on-gain'
                                  : b.tone === 'loss'
                                    ? 'on-loss'
                                    : 'on'
                                : undefined
                            }
                          />
                        ))}
                      </span>
                      <span className="ro-bucket-count">
                        {b.count}/{tape.length}
                      </span>
                      <span className="ro-bucket-range" data-tone={b.tone}>
                        {b.rangeLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="ro-empty">暂无近期对局分布</div>
          )}
          <div className="ro-head ro-peak">
            <span>单局最高</span>
            <b>{peak === null ? '—' : signed(peak) + ' RP'}</b>
          </div>
        </section>
      </div>

      <section className="ro-surface ro-list">
        <div className="ro-head ro-list-toolbar">
          <div className="ro-list-title-wrap">
            <h3>选手排名</h3>
            <span className="ro-list-count">
              {filter === 'all' ? `共 ${rows.length} 位` : `命中 ${matchedCount} / ${rows.length}`}
            </span>
          </div>
          <div className="ro-list-controls">
            <div className="ro-filters" role="group" aria-label="榜单筛选">
              {FILTER_CHIPS.map((chip, idx) => (
                <button
                  key={chip.id}
                  ref={el => { filterBtnRefs.current[idx] = el; }}
                  type="button"
                  className="ro-filter-chip"
                  aria-pressed={filter === chip.id}
                  onClick={() => setFilter(chip.id)}
                  onKeyDown={e => onFilterKeyDown(idx, e)}
                >
                  {chip.label}
                </button>
              ))}
            </div>
            <label className="ro-sort-label">
              <select aria-label="排名排序" value={sort} onChange={e => setSort(e.target.value as Sort)}>
                {Object.entries(sorts).map(([key, name]) => (
                  <option key={key} value={key}>{name}</option>
                ))}
              </select>
              <ChevronDown size={14} aria-hidden />
            </label>
          </div>
        </div>

        <div className="ro-row ro-labels" aria-hidden>
          <span>排名</span>
          <span>选手</span>
          <span>总分 RP</span>
          <span>24 小时</span>
          <span>7 天正分率</span>
          <span>近期走势</span>
        </div>

        {rows.map(p => {
          const matched = matchesPredatorFilter(p, filter);
          return (
            <button
              type="button"
              className="ro-row"
              data-dimmed={filter !== 'all' && !matched}
              key={p.rank}
              onClick={e => {
                setSelected(p);
                const charts = e.currentTarget.closest('.rank-overview')?.querySelector('.ro-columns');
                if (charts && charts.getBoundingClientRect().top < 0) {
                  charts.scrollIntoView({ block: 'start' });
                }
              }}
              aria-pressed={selected.rank === p.rank}
              title={'查看 ' + handle(p.name) + ' 的近期对局'}
            >
              <span>#{p.rank}</span>
              <b>{handle(p.name)}</b>
              <span>
                {number.format(p.rp)}
                <span className="sr-only"> RP</span>
              </span>
              <span data-loss={(p.delta24h ?? 0) < 0}>
                <span className="sr-only">24 小时</span>
                {p.delta24h == null ? '—' : signed(p.delta24h)}
              </span>
              <span>
                <span className="sr-only">7 天正分率</span>
                {p.posRate7d == null ? (
                  '—'
                ) : (
                  <>
                    <i style={{ backgroundSize: p.posRate7d + '% 100%' }} />
                    {p.posRate7d}%
                  </>
                )}
              </span>
              <span>
                {p.recentTape?.length ? (
                  <svg viewBox="0 -6 100 112" preserveAspectRatio="none" aria-hidden>
                    <polyline
                      points={rankPath(p.recentTape.map(r => r.rp)).line}
                      fill="none"
                      stroke="currentColor"
                      strokeLinejoin="round"
                      strokeWidth="1.6"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                ) : (
                  '—'
                )}
              </span>
            </button>
          );
        })}
      </section>
      <footer>ApexRanked · 排名与逐局记录的采样时间可能不同</footer>
    </section>
  );
}
