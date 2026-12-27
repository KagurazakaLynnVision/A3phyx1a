import { useMemo, useState } from 'react';
import { ArrowRight, Clock, History, Search, Trophy, Users } from 'lucide-react';
import { buildTeamDirectory, type TeamDirectoryEntry } from '../data/teamHistoryData';
import { type LiquipediaPlayerEntry } from '../data/liquipediaPlayers';
import { type PlayerPresetProfile } from '../data/playerPresets';
import { isMonoDarkTeamLogo } from '../data/teamLogos';
import { PlayerAvatar } from './PlayerAvatar';

interface TeamsDirectoryPanelProps {
  query: string;
  setQuery: (val: string) => void;
  curatedPlayers?: PlayerPresetProfile[];
  wikiPlayers?: LiquipediaPlayerEntry[];
  onOpenTeam: (teamName: string) => void;
  onOpenPlayer: (playerName: string) => void;
}

type TeamFilter = 'all' | 'champion' | 'timeline' | 'renames';

function TeamLogoTile({ team }: { team: TeamDirectoryEntry }) {
  const [failed, setFailed] = useState(false);
  if (team.logoPath && !failed) {
    return (
      <img
        src={team.logoPath}
        alt=""
        className={`h-10 w-10 shrink-0 bg-transparent object-contain ${isMonoDarkTeamLogo(team.logoPath) ? 'team-logo-mono-dark' : ''}`}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <PlayerAvatar
      name={team.displayName}
      size="md"
      rounded="xl"
      className="h-10 w-10 ring-1 ring-[var(--border-subtle)]"
    />
  );
}

export function TeamsDirectoryPanel({
  query,
  setQuery,
  curatedPlayers,
  wikiPlayers,
  onOpenTeam,
  onOpenPlayer,
}: TeamsDirectoryPanelProps) {
  const [filter, setFilter] = useState<TeamFilter>('all');
  const [regionFilter, setRegionFilter] = useState<string>('all');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [visibleCount, setVisibleCount] = useState(24);

  const allTeams = useMemo(
    () => buildTeamDirectory(curatedPlayers, wikiPlayers),
    [curatedPlayers, wikiPlayers],
  );

  const yearOptions = useMemo(() => {
    const counts = new Map<number, number>();
    for (const t of allTeams) {
      for (const y of t.activeYears) {
        counts.set(y, (counts.get(y) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => b[0] - a[0]);
  }, [allTeams]);

  const regionOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of allTeams) {
      if (!t.region) continue;
      counts.set(t.region, (counts.get(t.region) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 7);
  }, [allTeams]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const targetYear = yearFilter === 'all' ? null : Number(yearFilter);
    return allTeams.filter((t) => {
      if (filter === 'champion' && !t.isChampion) return false;
      if (filter === 'timeline' && t.timelineCount === 0) return false;
      if (filter === 'renames' && !t.hasRenames) return false;
      if (regionFilter !== 'all' && t.region !== regionFilter) return false;
      if (targetYear !== null && !t.activeYears.includes(targetYear)) return false;
      if (!needle) return true;
      const hay = [
        t.displayName,
        t.region ?? '',
        ...t.aliases,
        ...t.activeMembers,
        ...t.formerMembers,
        ...t.staffMembers,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(needle);
    });
  }, [allTeams, filter, regionFilter, yearFilter, query]);

  const champCount = useMemo(() => allTeams.filter((t) => t.isChampion).length, [allTeams]);
  const timelineCount = useMemo(() => allTeams.filter((t) => t.timelineCount > 0).length, [allTeams]);
  const renameCount = useMemo(() => allTeams.filter((t) => t.hasRenames).length, [allTeams]);
  const shown = filtered.slice(0, visibleCount);

  return (
    <div className="space-y-4">
      {/* Search & filter bar */}
      <div className="gemini-surface space-y-3 rounded-3xl p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 opacity-50" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleCount(24);
              }}
              placeholder="搜索战队名、别名（VKG / TSM / DF）或队员 ID…"
              className="w-full rounded-2xl border py-2.5 pl-10 pr-4 text-xs outline-none focus:border-[var(--accent)]"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
          <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
            共 {filtered.length} 支战队
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', `全部战队 (${allTeams.length})`],
              ['champion', `世界冠军 (${champCount})`],
              ['timeline', `有成员时间轴 (${timelineCount})`],
              ['renames', `有改名沿革 (${renameCount})`],
            ] as const
          ).map(([k, label]) => {
            const active = filter === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setFilter(k);
                  setVisibleCount(24);
                }}
                className="cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors"
                style={{
                  borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: active ? 'var(--accent)' : 'var(--bg-card)',
                  color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                }}
              >
                {label}
              </button>
            );
          })}
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {yearOptions.length > 0 && (
              <select
                aria-label="按年份筛选战队"
                value={yearFilter}
                onChange={(e) => {
                  setYearFilter(e.target.value);
                  setVisibleCount(24);
                }}
                className="cursor-pointer rounded-xl border px-2.5 py-1 text-xs outline-none focus:border-[var(--accent)]"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="all">全部年份</option>
                {yearOptions.map(([y, c]) => (
                  <option key={y} value={String(y)}>
                    {y} 年 ({c})
                  </option>
                ))}
              </select>
            )}
            {regionOptions.length > 0 && (
              <select
                aria-label="按赛区筛选战队"
                value={regionFilter}
                onChange={(e) => {
                  setRegionFilter(e.target.value);
                  setVisibleCount(24);
                }}
                className="cursor-pointer rounded-xl border px-2.5 py-1 text-xs outline-none focus:border-[var(--accent)]"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="all">全部赛区</option>
                {regionOptions.map(([r, c]) => (
                  <option key={r} value={r}>
                    {r} ({c})
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>

      {/* Team cards grid */}
      {shown.length === 0 ? (
        <div className="gemini-surface rounded-3xl p-10 text-center text-xs text-[var(--text-muted)]">
          没有找到匹配的战队，请尝试清除搜索词或筛选条件。
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((team) => {
            const span =
              team.firstYear !== undefined
                ? team.hasPresent
                  ? `${team.firstYear} – 至今`
                  : `${team.firstYear}${team.latestYear && team.latestYear !== team.firstYear ? ` – ${team.latestYear}` : ''}`
                : '';
            const previewActive = team.activeMembers.slice(0, 4);
            const previewFormer = team.formerMembers.slice(0, Math.max(0, 4 - previewActive.length));

            return (
              <div
                key={team.key}
                onClick={() => onOpenTeam(team.displayName)}
                className="gemini-surface gemini-surface-interactive group flex cursor-pointer flex-col justify-between gap-3 rounded-3xl p-4"
              >
                <div className="space-y-3">
                  {/* Top row */}
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <TeamLogoTile team={team} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                            {team.displayName}
                          </h3>
                          {team.isChampion && (
                            <span
                              className="inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[11px] font-semibold"
                              style={{
                                borderColor: 'rgba(217, 119, 6, 0.35)',
                                backgroundColor: 'rgba(245, 158, 11, 0.12)',
                                color: 'var(--warning)',
                              }}
                            >
                              <Trophy className="h-2.5 w-2.5" /> 冠军
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                          {team.region && <span>{team.region}</span>}
                          {span && <span className="font-mono tabular-nums">· {span}</span>}
                        </div>
                      </div>
                    </div>

                    <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--text-primary)]" />
                  </div>

                  {/* Badges */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-card-subtle)] px-2 py-0.5 font-mono tabular-nums text-[var(--text-secondary)]">
                      <Users className="h-3 w-3 opacity-70" />
                      {team.activeMembers.length} 现役
                      {team.formerMembers.length > 0 ? ` · ${team.formerMembers.length} 曾效力` : ''}
                    </span>
                    {team.timelineCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-card-subtle)] px-2 py-0.5 text-[var(--text-primary)]">
                        <Clock className="h-3 w-3 opacity-70" /> 时间轴 {team.timelineCount} 人
                      </span>
                    )}
                    {team.hasRenames && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-card-subtle)] px-2 py-0.5 text-[var(--text-muted)]">
                        <History className="h-3 w-3 opacity-70" /> 改名沿革
                      </span>
                    )}
                  </div>

                  {/* Member chips */}
                  {(previewActive.length > 0 || previewFormer.length > 0) && (
                    <div className="flex flex-wrap gap-1.5">
                      {previewActive.map((m) => (
                        <button
                          key={`a-${m}`}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenPlayer(m);
                          }}
                          className="cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
                          title={`查看 ${m} 选手档案`}
                        >
                          <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-[var(--success)]" />
                          {m.split(' · ')[0]}
                        </button>
                      ))}
                      {previewFormer.map((m) => (
                        <button
                          key={`f-${m}`}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenPlayer(m);
                          }}
                          className="cursor-pointer rounded-full bg-[var(--bg-card-subtle)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                          title={`查看 ${m} 选手档案（曾效力）`}
                        >
                          {m.split(' · ')[0]}
                        </button>
                      ))}
                      {team.totalMembers > previewActive.length + previewFormer.length && (
                        <span className="px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                          +{team.totalMembers - previewActive.length - previewFormer.length}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="border-t border-[var(--border-subtle)] pt-2 text-[10.5px] text-[var(--text-muted)]">
                  点击查看战队改名沿革与队员时间轴
                </div>
              </div>
            );
          })}
        </div>
      )}

      {filtered.length > visibleCount && (
        <div className="text-center">
          <button
            type="button"
            onClick={() => setVisibleCount((n) => n + 24)}
            className="cursor-pointer rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-5 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--accent-soft)]"
          >
            加载更多战队（剩余 {filtered.length - visibleCount} 支）
          </button>
        </div>
      )}
    </div>
  );
}
