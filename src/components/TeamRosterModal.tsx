import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Clock, ExternalLink, History, Trophy, X } from 'lucide-react';
import { loadLiquipediaDb } from '../data/liquipediaPlayers';
import { BUILTIN_PLAYER_PRESETS } from '../data/playerPresets';
import { getTeamLogoPath } from '../data/teamLogos';
import { buildTeamTimeline, canonicalTeamKey, getTeamArchiveProfile } from '../data/teamHistoryData';
import { PlayerAvatar } from './PlayerAvatar';
import { RegionBadge } from './RegionBadge';

export interface TeamSelection {
  team: string;
  rank: number;
  eventTitle: string;
  eventUrl: string;
  roster?: string[];
}

function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function teamKey(team = '') {
  return canonicalTeamKey(team);
}

interface RoleBadge {
  label: string;
  tone: 'staff' | 'sub' | 'departed' | 'retired';
  priority: number;
}

const roleRules: [RegExp, RoleBadge][] = [
  [/head\s*coach/i, { label: '主教练', tone: 'staff', priority: 2 }],
  [/assistant\s*coach/i, { label: '助教', tone: 'staff', priority: 2 }],
  [/coach/i, { label: '教练', tone: 'staff', priority: 2 }],
  [/analyst/i, { label: '分析师', tone: 'staff', priority: 2 }],
  [/manager/i, { label: '经理', tone: 'staff', priority: 2 }],
  [/streamer|content/i, { label: '主播', tone: 'staff', priority: 2 }],
  [/sub/i, { label: '替补', tone: 'sub', priority: 1 }],
  [/trial|tryout/i, { label: '试训', tone: 'sub', priority: 1 }],
  [/loan/i, { label: '租借', tone: 'sub', priority: 1 }],
  [/inactive|bench/i, { label: '非活跃', tone: 'sub', priority: 1 }],
];

const badgeStyles = {
  staff: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
  sub: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
  departed: 'bg-slate-500/15 text-[var(--text-muted)]',
  retired: 'bg-slate-500/15 text-[var(--text-muted)]',
};

function resolveRoster({ team, roster = [] }: TeamSelection) {
  const target = teamKey(team);
  const names = new Map<string, string>();
  function include(name: string) {
    const key = normalize(name);
    if (key && !names.has(key)) names.set(key, name);
  }

  // Preserve event chip spellings and order, even when a player's team has changed.
  roster.forEach(include);
  const presets = new Map(BUILTIN_PLAYER_PRESETS.map((p) => {
    if (teamKey(p.bio?.team) === target) include(p.name);
    return [normalize(p.name), p] as const;
  }));
  const entries = new Map(loadLiquipediaDb().players.map((entry) => {
    if (teamKey(entry.team) === target) include(entry.name);
    return [entry.name, entry] as const;
  }));

  return Array.from(names, ([key, jumpName]) => {
    const preset = presets.get(key);
    const variants = [...entries.values()].filter(p => normalize(p.name) === key);
    const entry = entries.get(jumpName) ?? variants.find(p => teamKey(p.team) === target) ??
      (variants.length === 1 ? variants[0] : undefined);
    const bio = preset?.bio ?? entry?.bio;
    const teamHistory = preset?.bio?.teamHistory ?? entry?.bio?.teamHistory ?? [];
    const currentTeam = entry?.team || preset?.bio?.team || '';
    const bioStatus = (bio?.status || '').toLowerCase();
    const matchedHistory = teamHistory.filter(h => teamKey(h.team) === target).at(-1);
    const differentTeam = teamKey(currentTeam) !== target;
    const moved = currentTeam && differentTeam;
    let roleBadge: RoleBadge | undefined;
    if (bioStatus.includes('retired')) {
      roleBadge = { label: '已退役', tone: 'retired', priority: 4 };
    } else if (moved || entry?.former === true ||
      (matchedHistory && !/present/i.test(matchedHistory.period) && differentTeam)) {
      roleBadge = {
        label: moved ? `已离队 · 现 ${currentTeam}` : '已离队',
        tone: 'departed',
        priority: 3,
      };
    } else {
      roleBadge = roleRules.find(([pattern]) => pattern.test(matchedHistory?.note ?? ''))?.[1];
    }

    return {
      jumpName,
      roleBadge,
      photoUrl: preset?.photoUrl,
      avatarUrl: preset?.avatarUrl || entry?.photoUrl,
      country: entry?.country || preset?.bio?.nationality || entry?.bio?.nationality,
      region: entry?.region || preset?.region,
      input: preset?.bio?.input || entry?.bio?.input,
    };
  }).sort((a, b) => (a.roleBadge?.priority ?? 0) - (b.roleBadge?.priority ?? 0));
}

type Player = ReturnType<typeof resolveRoster>[number];

function rosterSummary(players: Player[]) {
  const counts = { active: 0, sub: 0, staff: 0, former: 0 };
  for (const { roleBadge } of players) {
    const tone = roleBadge?.tone;
    counts[tone === 'departed' || tone === 'retired' ? 'former' : tone ?? 'active']++;
  }
  const total = `本地匹配 · ${players.length} 名成员`;
  if (counts.active === players.length) return total;
  const breakdown = [
    counts.active && `${counts.active} 现役`,
    counts.sub && `${counts.sub} 替补等`,
    counts.staff && `${counts.staff} 教练/后勤`,
    counts.former && `${counts.former} 已离队/退役`,
  ].filter(Boolean).join(' · ');
  return `${total}（${breakdown}）`;
}

function Portrait({ player }: { player: Player }) {
  const [failed, setFailed] = useState(false);
  const { photoUrl, jumpName, region, avatarUrl } = player;
  if (!failed && photoUrl && /^player_photos\/[a-zA-Z0-9_-]+\.webp$/.test(photoUrl)) {
    return (
      <img
        src={`${import.meta.env.BASE_URL}${photoUrl}`}
        alt=""
        className="h-16 w-16 rounded-xl object-cover object-top"
        onError={() => setFailed(true)}
      />
    );
  }
  return <PlayerAvatar name={jumpName} region={region} avatarUrl={avatarUrl} size="lg" rounded="xl" />;
}

interface Props {
  selection: TeamSelection;
  onClose: () => void;
  onOpenPlayerProfile?: (name: string) => void;
  onSelectTeam?: (teamName: string) => void;
}

const barToneClasses = {
  active: 'bg-gradient-to-r from-[#04ec90] to-[#00b86b] text-slate-950 font-semibold shadow-sm',
  former: 'bg-slate-500/70 text-white dark:bg-slate-400/55',
  staff: 'bg-sky-500/75 text-white',
  sub: 'bg-amber-500/80 text-slate-950 font-medium',
};

export function TeamRosterModal({ selection, onClose, onOpenPlayerProfile, onSelectTeam }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const players = useMemo(() => resolveRoster(selection), [selection]);
  const archive = useMemo(() => getTeamArchiveProfile(selection.team), [selection.team]);
  const timeline = useMemo(() => buildTeamTimeline(selection.team), [selection.team]);
  const [timelineSort, setTimelineSort] = useState<'chronological' | 'active'>('chronological');
  const logoSrc = getTeamLogoPath(selection.team);

  const sortedTimelineRows = useMemo(() => {
    if (timelineSort === 'chronological') return timeline.rows;
    return [...timeline.rows].sort(
      (a, b) => Number(b.isActive) - Number(a.isActive) || a.firstStartMs - b.firstStartMs
    );
  }, [timeline.rows, timelineSort]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    return () => { if (element.open) element.close(); };
  }, []);

  function dismiss() {
    dialog.current?.close();
    onClose();
  }

  const spanMs = Math.max(1, timeline.maxMs - timeline.minMs);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="team-roster-title"
      onCancel={dismiss}
      onClick={(e) => { if (e.target === e.currentTarget) dismiss(); }}
      className="gemini-surface m-auto max-h-[88dvh] w-[min(94vw,56rem)] overflow-y-auto rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-0 text-[var(--text-primary)] shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      {archive?.photoUrl ? (
        <div className={`relative overflow-hidden ${archive.isChampion ? 'champion-hero-card' : ''}`}>
          <img
            src={`${import.meta.env.BASE_URL}${archive.photoUrl}`}
            alt={archive.photoCaption || selection.team}
            className="h-52 w-full object-cover object-center sm:h-64"
          />
          <div
            className="absolute inset-0"
            style={{
              background: archive.isChampion
                ? 'linear-gradient(180deg, rgba(10,14,19,0.28) 0%, rgba(10,14,19,0.68) 55%, rgba(10,14,19,0.95) 100%)'
                : 'linear-gradient(180deg, rgba(10,14,19,0.22) 0%, rgba(10,14,19,0.88) 100%)',
            }}
          />
          <button
            type="button"
            aria-label="关闭阵容"
            onClick={dismiss}
            className="absolute right-4 top-4 z-20 cursor-pointer rounded-full bg-black/50 p-2 text-white backdrop-blur-md transition-colors hover:bg-black/75"
          >
            <X size={18} />
          </button>
          <div className="absolute inset-x-0 bottom-0 z-10 p-5 text-white">
            <div className="flex flex-wrap items-center gap-2.5">
              {logoSrc && (
                <img
                  src={`${import.meta.env.BASE_URL}${logoSrc}`}
                  alt=""
                  className="h-10 w-10 rounded-xl bg-white/15 p-1 object-contain backdrop-blur-md ring-1 ring-white/25"
                />
              )}
              {selection.rank > 0 && (
                <span className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 font-mono text-xs font-bold text-[var(--accent-fg)]">
                  #{selection.rank}
                </span>
              )}
              <h2 id="team-roster-title" className="text-2xl font-bold tracking-tight">
                {archive.displayName || selection.team}
              </h2>
              {archive.isChampion && (
                <span
                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold"
                  style={{
                    borderColor: 'rgba(251, 191, 36, 0.6)',
                    background: 'linear-gradient(135deg, rgba(251,191,36,0.34), rgba(217,119,6,0.24))',
                    color: '#fde68a',
                  }}
                >
                  <Trophy className="h-3.5 w-3.5 text-amber-300" />
                  ALGS 世界冠军战队
                </span>
              )}
            </div>
            {archive.photoCaption && (
              <p className="mt-1.5 text-xs text-slate-200/90">{archive.photoCaption}</p>
            )}
            {archive.honors && archive.honors.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {archive.honors.map((h) => (
                  <span
                    key={h.event}
                    className="inline-flex items-center gap-1 rounded-full border border-amber-300/40 bg-black/45 px-2.5 py-1 text-[11px] font-medium text-amber-100 backdrop-blur-md"
                  >
                    🏆 {h.event} · {h.result}
                    {h.prize ? ` (${h.prize})` : ''}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="border-b border-[var(--border-subtle)] p-5 pb-4">
          <header className="flex items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                {logoSrc && (
                  <img
                    src={`${import.meta.env.BASE_URL}${logoSrc}`}
                    alt=""
                    className="h-8 w-8 rounded-xl bg-[var(--bg-card-subtle)] p-1 object-contain"
                  />
                )}
                {selection.rank > 0 && (
                  <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 font-mono text-xs font-bold text-[var(--accent-text)]">
                    #{selection.rank}
                  </span>
                )}
                <h2 id="team-roster-title" className="text-xl font-bold">
                  {archive?.displayName || selection.team}
                </h2>
                {archive?.isChampion && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-600 dark:text-amber-300">
                    <Trophy className="h-3 w-3" /> ALGS 世界冠军
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-xs text-[var(--text-secondary)]">{selection.eventTitle}</p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">{rosterSummary(players)}</p>
              {archive?.honors && archive.honors.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {archive.honors.map((h) => (
                    <span
                      key={h.event}
                      className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300"
                    >
                      🏆 {h.event} · {h.result}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <button type="button" aria-label="关闭阵容" onClick={dismiss}
              className="cursor-pointer rounded-full bg-[var(--bg-card-subtle)] p-2 transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent-text)]">
              <X size={18} />
            </button>
          </header>
        </div>
      )}

      <div className="space-y-5 p-5">
        {archive?.renames && archive.renames.length > 0 && (
          <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/70 p-3.5">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <History className="h-3.5 w-3.5 text-[var(--accent-text)]" />
              战队改名与沿革历史
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {archive.renames.map((step, idx) => {
                const isCurrent = canonicalTeamKey(step.name) === canonicalTeamKey(selection.team);
                return (
                  <div key={`${step.name}-${step.period}`} className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!onSelectTeam || isCurrent}
                      onClick={() => onSelectTeam?.(step.name)}
                      className={`rounded-xl border px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                        isCurrent
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                          : 'cursor-pointer border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                      }`}
                    >
                      <div className="font-semibold">{step.name}</div>
                      <div className="font-mono text-[10px] text-[var(--text-muted)]">
                        {step.period}{step.note ? ` · ${step.note}` : ''}
                      </div>
                    </button>
                    {idx < archive.renames!.length - 1 && (
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {sortedTimelineRows.length > 0 && (
          <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/65 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                  队员变更时间轴（X 轴时间 · Y 轴选手 · 共 {sortedTimelineRows.length} 人）
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[10.5px]">
                <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                  <span className="h-2 w-2 rounded-full bg-[#00b86b]" /> 现役
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                  <span className="h-2 w-2 rounded-full bg-slate-500" /> 曾效力
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                  <span className="h-2 w-2 rounded-full bg-amber-500" /> 替补/试训
                </span>
                <div className="liquid-glass-segment inline-flex rounded-xl p-0.5">
                  <button
                    type="button"
                    onClick={() => setTimelineSort('chronological')}
                    className={`cursor-pointer rounded-lg px-2 py-0.5 text-[10.5px] font-medium ${
                      timelineSort === 'chronological' ? 'liquid-glass-lens text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    按入队顺序
                  </button>
                  <button
                    type="button"
                    onClick={() => setTimelineSort('active')}
                    className={`cursor-pointer rounded-lg px-2 py-0.5 text-[10.5px] font-medium ${
                      timelineSort === 'active' ? 'liquid-glass-lens text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    现役置顶
                  </button>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="min-w-[540px]">
                <div className="mb-1.5 grid grid-cols-[128px_1fr] items-center gap-3 text-[10px] font-mono text-[var(--text-muted)]">
                  <span className="pl-1">选手</span>
                  <div className="relative h-4">
                    {timeline.years.map((year) => {
                      const leftPct = Math.max(
                        0,
                        Math.min(100, ((Date.UTC(year, 0, 1) - timeline.minMs) / spanMs) * 100)
                      );
                      return (
                        <span
                          key={year}
                          className="absolute -translate-x-1/2"
                          style={{ left: `${leftPct}%` }}
                        >
                          {year}
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  {sortedTimelineRows.map((row) => (
                    <div
                      key={row.playerName}
                      className="grid grid-cols-[128px_1fr] items-center gap-3 rounded-xl bg-[var(--bg-card)]/80 px-2 py-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          dismiss();
                          onOpenPlayerProfile?.(row.playerName);
                        }}
                        className="flex min-w-0 cursor-pointer items-center gap-1.5 text-left text-xs font-medium text-[var(--text-primary)] hover:text-[var(--accent-text)]"
                        title={`查看 ${row.playerName} 档案`}
                      >
                        <span className="truncate">{row.playerName}</span>
                      </button>

                      <div className="relative h-6 overflow-hidden rounded-lg bg-black/5 dark:bg-white/5">
                        {timeline.years.map((year) => {
                          const leftPct = ((Date.UTC(year, 0, 1) - timeline.minMs) / spanMs) * 100;
                          return (
                            <span
                              key={year}
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-y-0 w-px bg-black/8 dark:bg-white/8"
                              style={{ left: `${leftPct}%` }}
                            />
                          );
                        })}

                        {row.stints.map((stint, sIdx) => {
                          const leftPct = Math.max(0, ((stint.startMs - timeline.minMs) / spanMs) * 100);
                          const widthPct = Math.max(
                            2.2,
                            Math.min(100 - leftPct, ((stint.endMs - stint.startMs) / spanMs) * 100)
                          );
                          return (
                            <div
                              key={`${stint.period}-${sIdx}`}
                              title={`${row.playerName} · ${stint.team}${stint.note ? ` (${stint.note})` : ''}\n${stint.period}`}
                              className={`absolute top-1 bottom-1 flex items-center overflow-hidden rounded-md px-1.5 text-[9.5px] leading-none whitespace-nowrap ${barToneClasses[stint.roleTone]}`}
                              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            >
                              {widthPct >= 14 && (
                                <span className="truncate">
                                  {stint.team}{stint.note ? ` · ${stint.note}` : ''}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}

        <div>
          <div className="mb-2.5 flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span className="font-semibold text-[var(--text-secondary)]">战队成员列表</span>
            <span>{rosterSummary(players)}</span>
          </div>
          {players.length ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {players.map((player) => (
                <button
                  key={player.jumpName}
                  type="button"
                  onClick={() => {
                    dismiss();
                    onOpenPlayerProfile?.(player.jumpName);
                  }}
                  className={`flex cursor-pointer items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-3 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]${player.roleBadge?.tone === 'departed' || player.roleBadge?.tone === 'retired' ? ' opacity-75' : ''}`}
                >
                  <span className="shrink-0"><Portrait player={player} /></span>
                  <span className="min-w-0 space-y-1 text-xs text-[var(--text-secondary)] [overflow-wrap:anywhere]">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <strong className="text-base text-[var(--text-primary)]">{player.jumpName}</strong>
                      {player.roleBadge && (
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${badgeStyles[player.roleBadge.tone]}`}>
                          {player.roleBadge.label}
                        </span>
                      )}
                    </span>
                    <RegionBadge raw={player.country || player.region} />
                    {player.input && <span className="block text-[var(--text-muted)]">{player.input}</span>}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl bg-[var(--bg-card-subtle)] px-3 py-8 text-center text-sm">
              <p>本地选手库暂未收录该队名单</p>
              <a href={selection.eventUrl} target="_blank" rel="noopener noreferrer"
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[var(--accent-soft)] px-4 py-2 font-medium text-[var(--accent-text)] hover:underline">
                查看 Liquipedia 战队页 <ExternalLink size={14} />
              </a>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
