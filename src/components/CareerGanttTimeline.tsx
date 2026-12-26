import { useMemo, useState } from 'react';
import { ArrowUpRight, Clock } from 'lucide-react';
import {
  formatDurationShort,
  formatPeriodCompact,
  type CareerRoleTone,
  type CareerStintBar,
  type CareerTimelineModel,
  type CareerTimelineRow,
} from '../data/teamHistoryData';
import { PlayerAvatar } from './PlayerAvatar';
import { isMonoDarkTeamLogo } from '../data/teamLogos';

interface CareerGanttTimelineProps {
  model: CareerTimelineModel;
  mode: 'player' | 'team';
  title?: string;
  onSelectRow?: (targetName: string) => void;
  defaultSort?: 'chronological' | 'active' | 'duration';
  compact?: boolean;
}

const ROLE_LABELS: Record<CareerRoleTone, string> = {
  active: '现役',
  former: '曾效力',
  sub: '替补 / 租借 / 非活跃',
  staff: '教练 / 分析 / 主播',
};

const BAR_CLASS: Record<CareerRoleTone, string> = {
  active: 'bg-[var(--accent)] border border-[var(--accent)] shadow-xs',
  former: 'bg-[var(--text-primary)]/20 dark:bg-white/25 border border-[var(--text-primary)]/15 dark:border-white/20',
  sub: 'bg-amber-500/18 border border-dashed border-amber-500/75',
  staff: 'bg-sky-500/18 border border-dotted border-sky-500/80',
};

const LEGEND_DOT: Record<CareerRoleTone, string> = {
  active: 'bg-[var(--accent)]',
  former: 'bg-[var(--text-primary)]/25 dark:bg-white/30',
  sub: 'bg-amber-500/70',
  staff: 'bg-sky-500/70',
};

function TeamMark({ name, logoPath }: { name: string; logoPath?: string }) {
  const [failed, setFailed] = useState(false);
  if (logoPath && !failed) {
    return (
      <img
        src={logoPath}
        alt=""
        className={`h-5 w-5 shrink-0 bg-transparent object-contain ${isMonoDarkTeamLogo(logoPath) ? 'team-logo-mono-dark' : ''}`}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--bg-card-subtle)] text-[10.5px] font-bold text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]">
      {name.slice(0, 2).toUpperCase()}
    </span>
  );
}

export function CareerGanttTimeline({
  model,
  mode,
  title,
  onSelectRow,
  defaultSort = 'chronological',
  compact = false,
}: CareerGanttTimelineProps) {
  const [sortBy, setSortBy] = useState<'chronological' | 'active' | 'duration'>(defaultSort);
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const sortedRows = useMemo(() => {
    const list = [...model.rows];
    if (sortBy === 'active') {
      list.sort(
        (a, b) =>
          Number(b.isActive) - Number(a.isActive) ||
          b.latestEndMs - a.latestEndMs ||
          a.firstStartMs - b.firstStartMs
      );
    } else if (sortBy === 'duration') {
      list.sort((a, b) => b.totalDurationMs - a.totalDurationMs || a.firstStartMs - b.firstStartMs);
    } else {
      list.sort((a, b) => a.firstStartMs - b.firstStartMs || b.latestEndMs - a.latestEndMs);
    }
    return list;
  }, [model.rows, sortBy]);

  const spanMs = Math.max(1, model.maxMs - model.minMs);

  const selected = useMemo<{ row: CareerTimelineRow; stint: CareerStintBar } | null>(() => {
    if (!activeKey) return null;
    for (const row of sortedRows) {
      for (let i = 0; i < row.stints.length; i++) {
        if (`${row.id}::${i}` === activeKey) return { row, stint: row.stints[i] };
      }
    }
    return null;
  }, [activeKey, sortedRows]);

  const rolesPresent = useMemo(() => {
    const s = new Set<CareerRoleTone>();
    for (const r of model.rows) for (const st of r.stints) s.add(st.roleTone);
    return (['active', 'former', 'sub', 'staff'] as CareerRoleTone[]).filter((k) => s.has(k));
  }, [model.rows]);

  if (sortedRows.length === 0) return null;

  const heading =
    title ??
    (mode === 'player'
      ? `战队效力时间轴 · 共 ${sortedRows.length} 支`
      : `队员变更时间轴 · 共 ${sortedRows.length} 人`);

  const labelCol = mode === 'player' ? '战队' : '选手';
  const showNowPct = Math.min(100, Math.max(0, ((Date.now() - model.minMs) / spanMs) * 100));

  return (
    <div className={`rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] ${compact ? 'p-3.5' : 'p-4'}`}>
      {/* Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
          <h4 className="text-xs font-semibold text-[var(--text-primary)]">{heading}</h4>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="hidden flex-wrap items-center gap-2 text-[10.5px] text-[var(--text-muted)] sm:flex">
            {rolesPresent.map((tone) => (
              <span key={tone} className="inline-flex items-center gap-1">
                <span className={`h-2 w-2 rounded-full ${LEGEND_DOT[tone]}`} />
                {tone === 'sub' ? '替补/租借' : tone === 'staff' ? '教练/主播' : ROLE_LABELS[tone]}
              </span>
            ))}
          </div>
          <div className="inline-flex rounded-xl bg-[var(--bg-card-subtle)] p-0.5 text-[10.5px]">
            {(
              [
                ['chronological', '按时间'],
                ['active', '现役置顶'],
                ['duration', '按时长'],
              ] as const
            ).map(([k, label]) => {
              const active = sortBy === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSortBy(k)}
                  className={`cursor-pointer rounded-[10px] px-2.5 py-1 font-medium transition-colors ${
                    active
                      ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs ring-1 ring-[var(--border-subtle)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Horizontal Gantt */}
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[520px]">
          {/* Axis row */}
          <div className="mb-1.5 grid grid-cols-[148px_1fr_64px] items-center gap-3 text-[11px] font-mono tabular-nums text-[var(--text-muted)] sm:grid-cols-[164px_1fr_68px]">
            <span className="pl-1 font-sans text-[10.5px]">{labelCol}</span>
            <div className="relative h-4 px-1">
              {model.years.map((year, idx) => {
                const isFirst = idx === 0;
                const isLast = idx === model.years.length - 1;
                const pct = Math.max(0, Math.min(100, ((Date.UTC(year, 0, 1) - model.minMs) / spanMs) * 100));
                const align = isFirst
                  ? 'translate-x-0'
                  : isLast && pct > 90
                    ? '-translate-x-full'
                    : '-translate-x-1/2';
                // Skip cramped intermediate labels when span > 8 years
                if (model.years.length > 8 && !isFirst && !isLast && idx % 2 === 1) return null;
                return (
                  <span
                    key={year}
                    className={`absolute top-0 ${align} whitespace-nowrap`}
                    style={{ left: `${pct}%` }}
                  >
                    {year}
                  </span>
                );
              })}
            </div>
            <span className="pr-1 text-right font-sans text-[10.5px]">累计时长</span>
          </div>

          {/* Data rows */}
          <div className="divide-y divide-[var(--border-subtle)]/60 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/40">
            {sortedRows.map((row) => {
              const rowSelected = selected?.row.id === row.id;
              return (
                <div
                  key={row.id}
                  className={`grid grid-cols-[148px_1fr_64px] items-center gap-3 px-2 py-2 transition-colors sm:grid-cols-[164px_1fr_68px] ${
                    rowSelected ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {/* Row Label */}
                  {onSelectRow ? (
                    <button
                      type="button"
                      onClick={() => onSelectRow(row.targetName)}
                      className="group flex min-w-0 cursor-pointer items-center gap-2 text-left"
                      title={mode === 'player' ? `打开 ${row.label} 战队档案` : `打开 ${row.label} 选手档案`}
                    >
                      {mode === 'player' ? (
                        <TeamMark name={row.label} logoPath={row.logoPath} />
                      ) : (
                        <PlayerAvatar
                          name={row.label}
                          region={row.region}
                          avatarUrl={row.avatarUrl}
                          size="xs"
                          rounded="md"
                        />
                      )}
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--text-primary)] group-hover:underline">
                        {row.label}
                      </span>
                      {row.isActive && (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--success)]" title="现役" />
                      )}
                      {row.stints.length > 1 && (
                        <span className="shrink-0 font-mono text-[10.5px] text-[var(--text-muted)]">
                          ×{row.stints.length}
                        </span>
                      )}
                    </button>
                  ) : (
                    <div className="flex min-w-0 items-center gap-2">
                      {mode === 'player' ? (
                        <TeamMark name={row.label} logoPath={row.logoPath} />
                      ) : (
                        <PlayerAvatar
                          name={row.label}
                          region={row.region}
                          avatarUrl={row.avatarUrl}
                          size="xs"
                          rounded="md"
                        />
                      )}
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--text-primary)]">
                        {row.label}
                      </span>
                      {row.isActive && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--success)]" />}
                    </div>
                  )}

                  {/* Timeline track */}
                  <div className="relative flex h-6 items-center">
                    {/* Year vertical hairline grid */}
                    {model.years.map((year) => {
                      const pct = ((Date.UTC(year, 0, 1) - model.minMs) / spanMs) * 100;
                      if (pct <= 0.5 || pct >= 99.5) return null;
                      return (
                        <span
                          key={year}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-y-0 w-px bg-[var(--border-subtle)]"
                          style={{ left: `${pct}%` }}
                        />
                      );
                    })}
                    {/* Present marker line */}
                    {model.hasActive && showNowPct > 2 && showNowPct <= 100 && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 border-r border-dashed border-[var(--text-muted)]/45"
                        style={{ left: `${showNowPct}%` }}
                      />
                    )}
                    {/* Base subtle track */}
                    <div className="relative h-2.5 w-full rounded-full bg-black/[0.04] dark:bg-white/[0.05]">
                      {row.stints.map((stint, sIdx) => {
                        const key = `${row.id}::${sIdx}`;
                        const isPicked = activeKey === key;
                        const leftPct = Math.max(0, ((stint.startMs - model.minMs) / spanMs) * 100);
                        const widthPct = Math.max(
                          1.6,
                          Math.min(100 - leftPct, ((stint.endMs - stint.startMs) / spanMs) * 100)
                        );
                        return (
                          <button
                            key={key}
                            type="button"
                            aria-label={`${row.label} ${stint.label} ${stint.period}`}
                            onMouseEnter={() => setActiveKey(key)}
                            onFocus={() => setActiveKey(key)}
                            onClick={() => setActiveKey(isPicked ? null : key)}
                            className={`absolute top-1/2 h-3 -translate-y-1/2 cursor-pointer rounded-full transition-transform ${
                              BAR_CLASS[stint.roleTone]
                            } ${isPicked ? 'z-10 scale-y-125 ring-2 ring-[var(--accent)]/40' : 'hover:scale-y-115'}`}
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          />
                        );
                      })}
                    </div>
                  </div>

                  {/* Cumulative duration */}
                  <div className="pr-1 text-right font-mono text-[10.5px] tabular-nums text-[var(--text-secondary)]">
                    {formatDurationShort(row.totalDurationMs)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Inline Detail Inspector Strip */}
      <div className="mt-2.5 flex min-h-[38px] flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/60 px-3 py-2 text-[11px]">
        {selected ? (
          <>
            <div className="flex flex-wrap items-center gap-2 text-[var(--text-secondary)]">
              <span className={`h-2 w-2 rounded-full ${LEGEND_DOT[selected.stint.roleTone]}`} />
              <strong className="font-semibold text-[var(--text-primary)]">{selected.row.label}</strong>
              {selected.stint.label !== selected.row.label && (
                <span className="rounded-md bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]">
                  {selected.stint.label}
                </span>
              )}
              <span className="font-mono tabular-nums text-[var(--text-primary)]">
                {formatPeriodCompact(selected.stint.period)}
                {selected.stint.fuzzy ? '（约）' : ''}
              </span>
              <span className="font-mono tabular-nums text-[var(--text-muted)]">
                · {formatDurationShort(selected.stint.endMs - selected.stint.startMs)}
              </span>
              <span className="rounded-full bg-[var(--bg-card)] px-2 py-0.5 text-[11px] text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]">
                {selected.stint.note || ROLE_LABELS[selected.stint.roleTone]}
              </span>
            </div>
            {onSelectRow && (
              <button
                type="button"
                onClick={() => onSelectRow(selected.row.targetName)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--bg-card)] px-2 py-1 text-[10.5px] font-medium text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)] transition-colors hover:bg-[var(--accent-soft)]"
              >
                {mode === 'player' ? '查看战队档案' : '查看选手档案'}
                <ArrowUpRight className="h-3 w-3" />
              </button>
            )}
          </>
        ) : (
          <span className="text-[var(--text-muted)]">
            悬停或点击任意时间条查看起止日期、时长与身份备注；点击左侧{labelCol}名可直接跳转。
          </span>
        )}
      </div>
    </div>
  );
}
