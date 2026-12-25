import { useEffect, useMemo, useState } from 'react';
import Select from 'react-select';
import { ArrowRight, ExternalLink, History, Search, UserMinus, UserPlus, Users } from 'lucide-react';
import { buildGlassSelectStyles, type SelectOption } from './ui/glassSelectStyles';
import {
  BUNDLED_ALGS_TRANSACTIONS,
  formatAlgsRoleZh,
  refreshAlgsTransactions,
  type AlgsTransactionsDataset,
} from '../data/algsTransactions';
import { getTeamLogoPath } from '../data/teamLogos';
import { isMonoDarkTeamLogo } from '../data/teamLogos';

interface AlgsTransactionsPanelProps {
  onSelectTeam: (team: string, eventTitle: string, eventUrl: string) => void;
  onOpenPlayerProfile?: (name: string) => void;
}

const REGIONS = ['all', 'APAC-S', 'APAC-N', 'EMEA', 'Americas'] as const;
type TabMode = 'renames' | 'moves';

function OfficialLogo({ name, url }: { name: string; url?: string }) {
  const local = getTeamLogoPath(name);
  const [failed, setFailed] = useState(false);
  const src = local && !failed ? local : url && !failed ? url : '';
  if (src) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
        className={`h-5 w-5 shrink-0 bg-transparent object-contain ${local && isMonoDarkTeamLogo(local) ? 'team-logo-mono-dark' : ''}`}
      />
    );
  }
  return (
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[var(--bg-card)] font-mono text-[8.5px] font-bold text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]">
      {name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || '?'}
    </span>
  );
}

export function AlgsTransactionsPanel({
  onSelectTeam,
  onOpenPlayerProfile,
}: AlgsTransactionsPanelProps) {
  const [data, setData] = useState<AlgsTransactionsDataset>(BUNDLED_ALGS_TRANSACTIONS);
  const [tab, setTab] = useState<TabMode>('renames');
  const [region, setRegion] = useState<(typeof REGIONS)[number]>('all');
  const [season, setSeason] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(18);

  useEffect(() => {
    let cancelled = false;
    refreshAlgsTransactions()
      .then((next) => {
        if (!cancelled) setData(next);
      })
      .catch(() => {
        // Keep bundled dataset silently when offline.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const seasonNames = useMemo(
    () => Array.from(new Set(data.seasons.map((s) => s.name))).sort().reverse(),
    [data.seasons],
  );

  const seasonOptions = useMemo<SelectOption[]>(
    () => [
      { value: 'all', label: '全部赛季' },
      ...seasonNames.map((s) => ({ value: s, label: s })),
    ],
    [seasonNames],
  );
  const seasonSelectStyles = useMemo(() => buildGlassSelectStyles<false>(140), []);

  const filteredRenames = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.teamNameChanges.filter((r) => {
      if (region !== 'all' && r.region !== region) return false;
      if (season !== 'all' && r.season !== season) return false;
      if (!q) return true;
      return `${r.oldName} ${r.newName} ${r.region} ${r.season}`.toLowerCase().includes(q);
    });
  }, [data.teamNameChanges, region, season, query]);

  const filteredMoves = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.rosterMoves.filter((m) => {
      if (region !== 'all' && m.region !== region) return false;
      if (season !== 'all' && m.season !== season) return false;
      if (!q) return true;
      return `${m.playerName} ${m.teamName} ${m.eventName} ${m.region} ${m.role}`.toLowerCase().includes(q);
    });
  }, [data.rosterMoves, region, season, query]);

  const totalCount = tab === 'renames' ? filteredRenames.length : filteredMoves.length;
  const shownRenames = filteredRenames.slice(0, visibleCount);
  const shownMoves = filteredMoves.slice(0, visibleCount);

  return (
    <section className="gemini-surface space-y-4 rounded-3xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              官方战队更名与选手转会（algs.ea.com）
            </h2>
            <span
              className="rounded-full px-2 py-0.5 font-mono text-[10.5px] font-medium"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              官方核准 · {data.teamNameChangesCount} 条更名 / {data.keptRosterMovesCount} 条近期阵容变动
            </span>
          </div>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            数据同步自 EA ALGS 官方 Transaction 记录（Year 4–6）；更新于 {data.fetchedAt.slice(0, 10)}。
          </p>
        </div>
        <a
          href={data.sourceUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex shrink-0 items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-text)' }}
        >
          ALGS 官方页 <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-full border p-0.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
          {(
            [
              ['renames', `战队更名 (${filteredRenames.length})`, History],
              ['moves', `选手转会 (${filteredMoves.length})`, Users],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setVisibleCount(18);
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: active ? 'var(--accent)' : 'transparent',
                  color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                }}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
        </div>

        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 opacity-50" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleCount(18);
            }}
            placeholder={tab === 'renames' ? '搜索旧队名 / 新队名…' : '搜索选手 ID / 战队名 / 赛事…'}
            className="w-full rounded-xl border py-1.5 pl-8 pr-3 text-xs outline-none focus:border-[var(--accent)]"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {REGIONS.map((r) => {
            const active = region === r;
            return (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setRegion(r);
                  setVisibleCount(18);
                }}
                className="cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors"
                style={{
                  borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                  color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                }}
              >
                {r === 'all' ? '全部赛区' : r}
              </button>
            );
          })}
          <Select<SelectOption, false>
            inputId="algs-tx-season"
            aria-label="筛选 ALGS 赛季"
            value={seasonOptions.find((o) => o.value === season) ?? seasonOptions[0]}
            options={seasonOptions}
            isSearchable
            menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
            styles={seasonSelectStyles}
            onChange={(opt) => {
              setSeason(opt?.value ?? 'all');
              setVisibleCount(18);
            }}
          />
        </div>
      </div>

      {/* Content */}
      {tab === 'renames' ? (
        shownRenames.length > 0 ? (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {shownRenames.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs"
                style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectTeam(r.oldName, `ALGS ${r.season} 官方更名 · ${r.date}`, data.sourceUrl)}
                    className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-1 py-0.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <OfficialLogo name={r.oldName} />
                    <span className="truncate">{r.oldName}</span>
                  </button>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  <button
                    type="button"
                    onClick={() => onSelectTeam(r.newName, `ALGS ${r.season} 官方更名 · ${r.date}`, data.sourceUrl)}
                    className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-1 py-0.5 font-semibold text-[var(--text-primary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-text)]"
                  >
                    <OfficialLogo name={r.newName} url={r.logoLight} />
                    <span className="truncate">{r.newName}</span>
                  </button>
                </div>
                <div className="shrink-0 text-right font-mono text-[10px] leading-tight text-[var(--text-muted)]">
                  <div>{r.date}</div>
                  <div>{r.region}</div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="py-6 text-center text-xs text-[var(--text-muted)]">当前筛选条件下暂无战队更名记录</p>
        )
      ) : shownMoves.length > 0 ? (
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {shownMoves.map((m) => {
            const isAdd = m.action === 'add';
            return (
              <div
                key={m.id}
                className="flex items-center justify-between gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs"
                style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                    style={{
                      backgroundColor: isAdd ? 'var(--success-soft)' : 'var(--warning-soft)',
                      color: isAdd ? 'var(--success)' : 'var(--warning)',
                    }}
                    title={isAdd ? '加入阵容' : '移出阵容'}
                  >
                    {isAdd ? <UserPlus className="h-3.5 w-3.5" /> : <UserMinus className="h-3.5 w-3.5" />}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenPlayerProfile?.(m.playerName)}
                        className="cursor-pointer font-semibold text-[var(--text-primary)] hover:text-[var(--accent-text)] hover:underline"
                      >
                        {m.playerName}
                      </button>
                      <span className="rounded bg-[var(--bg-card)] px-1.5 py-px text-[9.5px] text-[var(--text-muted)]">
                        {formatAlgsRoleZh(m.role)}
                      </span>
                      <span className="text-[11px]" style={{ color: isAdd ? 'var(--success)' : 'var(--warning)' }}>
                        {isAdd ? '加入' : '离队'}
                      </span>
                      <button
                        type="button"
                        onClick={() => onSelectTeam(m.teamName, `${m.eventName || m.season} · ${m.date}`, data.sourceUrl)}
                        className="inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--accent-text)] hover:underline"
                      >
                        <OfficialLogo name={m.teamName} />
                        <span className="truncate">{m.teamName}</span>
                      </button>
                    </div>
                    <div className="mt-0.5 truncate text-[10.5px] text-[var(--text-muted)]">
                      {m.region}{m.eventName ? ` · ${m.eventName}` : ''}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                  {m.date}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="py-6 text-center text-xs text-[var(--text-muted)]">当前筛选条件下暂无选手转会记录</p>
      )}

      {totalCount > visibleCount && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setVisibleCount((n) => n + 24)}
            className="cursor-pointer rounded-full border px-4 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
          >
            展开更多（剩余 {totalCount - visibleCount} 条）
          </button>
        </div>
      )}
    </section>
  );
}
