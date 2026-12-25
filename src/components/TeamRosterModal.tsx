import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ExternalLink, History, Trophy, X } from 'lucide-react';
import { loadLiquipediaDb } from '../data/liquipediaPlayers';
import { BUILTIN_PLAYER_PRESETS } from '../data/playerPresets';
import { getTeamLogoPath, isMonoDarkTeamLogo } from '../data/teamLogos';
import { buildTeamTimeline, canonicalTeamKey, getTeamArchiveProfile } from '../data/teamHistoryData';
import { formatAlgsRoleZh, getOfficialTeamActivity } from '../data/algsTransactions';
import { CareerGanttTimeline } from './CareerGanttTimeline';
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
  departed: 'bg-[var(--bg-card)] text-[var(--text-muted)]',
  retired: 'bg-[var(--bg-card)] text-[var(--text-muted)]',
};

function resolveRoster({ team, roster = [] }: TeamSelection) {
  const target = teamKey(team);
  const archive = getTeamArchiveProfile(team);
  const allowedKeys = new Set([target, ...(archive?.lineageKeys ?? [])]);
  const names = new Map<string, string>();
  function include(name: string) {
    const key = normalize(name);
    if (key && !names.has(key)) names.set(key, name);
  }

  // Preserve event chip spellings and order, even when a player's team has changed.
  roster.forEach(include);
  const presets = new Map(BUILTIN_PLAYER_PRESETS.map((p) => {
    if (allowedKeys.has(teamKey(p.bio?.team))) include(p.name);
    if (p.bio?.teamHistory?.some((h) => allowedKeys.has(teamKey(h.team)))) include(p.name);
    return [normalize(p.name), p] as const;
  }));
  const entries = new Map(loadLiquipediaDb().players.map((entry) => {
    if (allowedKeys.has(teamKey(entry.team))) include(entry.name);
    return [entry.name, entry] as const;
  }));

  return Array.from(names, ([key, jumpName]) => {
    const preset = presets.get(key);
    const variants = [...entries.values()].filter(p => normalize(p.name) === key);
    const entry = entries.get(jumpName) ?? variants.find(p => allowedKeys.has(teamKey(p.team))) ??
      (variants.length === 1 ? variants[0] : undefined);
    const bio = preset?.bio ?? entry?.bio;
    const teamHistory = preset?.bio?.teamHistory ?? entry?.bio?.teamHistory ?? [];
    const currentTeam = entry?.team || preset?.bio?.team || '';
    const bioStatus = (bio?.status || '').toLowerCase();
    const matchedHistory = teamHistory.filter(h => allowedKeys.has(teamKey(h.team))).at(-1);
    const differentTeam = currentTeam ? !allowedKeys.has(teamKey(currentTeam)) : true;
    const moved = Boolean(currentTeam && differentTeam);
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
  const total = `共 ${players.length} 名成员`;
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
        className="h-12 w-12 rounded-xl object-cover object-top"
        onError={() => setFailed(true)}
      />
    );
  }
  return <PlayerAvatar name={jumpName} region={region} avatarUrl={avatarUrl} size="md" rounded="xl" />;
}

interface Props {
  selection: TeamSelection;
  onClose: () => void;
  onOpenPlayerProfile?: (name: string) => void;
  onSelectTeam?: (teamName: string) => void;
}

export function TeamRosterModal({ selection, onClose, onOpenPlayerProfile, onSelectTeam }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const players = useMemo(() => resolveRoster(selection), [selection]);
  const archive = useMemo(() => getTeamArchiveProfile(selection.team), [selection.team]);
  const timeline = useMemo(() => buildTeamTimeline(selection.team), [selection.team]);
  const logoSrc = getTeamLogoPath(selection.team);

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

  return (
    <dialog
      ref={dialog}
      aria-labelledby="team-roster-title"
      onCancel={dismiss}
      onClick={(e) => { if (e.target === e.currentTarget) dismiss(); }}
      className="gemini-surface m-auto max-h-[88dvh] w-[min(94vw,60rem)] overflow-y-auto rounded-[28px] border border-[var(--border-subtle)] bg-[var(--bg-card)] p-0 text-[var(--text-primary)] shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      {archive?.photoUrl ? (
        <div className="relative overflow-hidden">
          <img
            src={`${import.meta.env.BASE_URL}${archive.photoUrl}`}
            alt={archive.photoCaption || selection.team}
            className="h-48 w-full object-cover object-center sm:h-56"
          />
          <div
            className="absolute inset-0"
            style={{
              background: 'linear-gradient(180deg, rgba(12,12,14,0.22) 0%, rgba(12,12,14,0.68) 58%, rgba(12,12,14,0.94) 100%)',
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
                  src={logoSrc}
                  alt=""
                  className={`h-10 w-10 bg-transparent object-contain drop-shadow-[0_1px_6px_rgba(0,0,0,0.65)] ${isMonoDarkTeamLogo(logoSrc) ? 'invert' : ''}`}
                />
              )}
              {selection.rank > 0 && (
                <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-black">
                  #{selection.rank}
                </span>
              )}
              <h2 id="team-roster-title" className="text-2xl font-bold tracking-tight">
                {archive.displayName || selection.team}
              </h2>
              {archive.isChampion && (
                <span
                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold"
                  style={{
                    borderColor: 'rgba(251, 191, 36, 0.55)',
                    background: 'rgba(251, 191, 36, 0.22)',
                    color: '#fde68a',
                  }}
                >
                  <Trophy className="h-3.5 w-3.5 text-amber-300" />
                  ALGS 世界冠军
                </span>
              )}
            </div>
            {archive.photoCaption && (
              <p className="mt-1.5 text-xs text-white/80">{archive.photoCaption}</p>
            )}
            {archive.honors && archive.honors.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {archive.honors.map((h) => (
                  <span
                    key={h.event}
                    className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/45 px-2.5 py-1 text-[11px] font-medium text-white/95 backdrop-blur-md"
                  >
                    <Trophy className="h-3 w-3 text-amber-300" />
                    {h.event} · {h.result}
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
                    src={logoSrc}
                    alt=""
                    className={`h-9 w-9 bg-transparent object-contain ${isMonoDarkTeamLogo(logoSrc) ? 'team-logo-mono-dark' : ''}`}
                  />
                )}
                {selection.rank > 0 && (
                  <span className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 font-mono text-xs font-bold text-[var(--accent-fg)]">
                    #{selection.rank}
                  </span>
                )}
                <h2 id="team-roster-title" className="text-xl font-bold tracking-tight">
                  {archive?.displayName || selection.team}
                </h2>
                {archive?.isChampion && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold"
                    style={{
                      borderColor: 'rgba(217, 119, 6, 0.35)',
                      backgroundColor: 'rgba(245, 158, 11, 0.12)',
                      color: 'var(--warning)',
                    }}
                  >
                    <Trophy className="h-3 w-3" /> ALGS 世界冠军
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-xs text-[var(--text-secondary)]">{selection.eventTitle}</p>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">{rosterSummary(players)}</p>
              {archive?.honors && archive.honors.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {archive.honors.map((h) => (
                    <span
                      key={h.event}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-card-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                    >
                      <Trophy className="h-3 w-3 text-amber-500" />
                      {h.event} · {h.result}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              aria-label="关闭阵容"
              onClick={dismiss}
              className="cursor-pointer rounded-full bg-[var(--bg-card-subtle)] p-2 transition-colors hover:bg-[var(--accent-soft)]"
            >
              <X size={18} />
            </button>
          </header>
        </div>
      )}

      <div className="space-y-5 p-5">
        {/* Rename lineage */}
        {archive?.renames && archive.renames.length > 1 && (
          <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/55 p-3.5">
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <History className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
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
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'cursor-pointer border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                      }`}
                    >
                      <div className="font-semibold">{step.name}</div>
                      <div className={`font-mono text-[10px] tabular-nums ${isCurrent ? 'opacity-80' : 'text-[var(--text-muted)]'}`}>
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

        {/* Official ALGS team renames & roster moves (algs.ea.com) */}
        {(() => {
          const official = getOfficialTeamActivity([
            selection.team,
            canonicalTeamKey(selection.team),
            ...(archive?.lineageKeys ?? []),
          ]);
          if (official.renames.length === 0 && official.moves.length === 0) return null;
          return (
            <section className="space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/55 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                  <History className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  ALGS 官方更名与阵容变动
                </div>
                <a
                  href="https://algs.ea.com/en/transactions"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[10.5px] text-[var(--accent-text)] hover:underline"
                >
                  algs.ea.com <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              {official.renames.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {official.renames.slice(0, 6).map((r) => (
                    <span
                      key={r.id}
                      className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 text-[11px] text-[var(--text-primary)]"
                    >
                      <span className="text-[var(--text-secondary)]">{r.oldName}</span>
                      <ArrowRight className="h-3 w-3 text-[var(--text-muted)]" />
                      <strong className="font-semibold">{r.newName}</strong>
                      <span className="font-mono text-[9.5px] text-[var(--text-muted)]">{r.date}</span>
                    </span>
                  ))}
                </div>
              )}
              {official.moves.length > 0 && (
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {official.moves.slice(0, 8).map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-card)] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0 truncate">
                        <button
                          type="button"
                          onClick={() => {
                            dismiss();
                            onOpenPlayerProfile?.(m.playerName);
                          }}
                          className="cursor-pointer font-semibold text-[var(--text-primary)] hover:text-[var(--accent-text)] hover:underline"
                        >
                          {m.playerName}
                        </button>
                        <span className="ml-1 text-[10px] text-[var(--text-muted)]">({formatAlgsRoleZh(m.role)})</span>
                        <span
                          className="ml-1.5 font-medium"
                          style={{ color: m.action === 'add' ? 'var(--success)' : 'var(--warning)' }}
                        >
                          {m.action === 'add' ? '加入' : '离队'}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[9.5px] tabular-nums text-[var(--text-muted)]">
                        {m.date}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })()}

        {/* Unified horizontal Gantt timeline: Team -> Players */}
        {timeline.rows.length > 0 && (
          <CareerGanttTimeline
            model={timeline}
            mode="team"
            onSelectRow={(playerName) => {
              dismiss();
              onOpenPlayerProfile?.(playerName);
            }}
          />
        )}

        {/* Roster cards */}
        <div>
          <div className="mb-2.5 flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span className="font-semibold text-[var(--text-secondary)]">战队成员列表</span>
            <span className="font-mono tabular-nums">{rosterSummary(players)}</span>
          </div>
          {players.length ? (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {players.map((player) => (
                <button
                  key={player.jumpName}
                  type="button"
                  onClick={() => {
                    dismiss();
                    onOpenPlayerProfile?.(player.jumpName);
                  }}
                  className={`flex cursor-pointer items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/75 p-3 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]${
                    player.roleBadge?.tone === 'departed' || player.roleBadge?.tone === 'retired' ? ' opacity-70' : ''
                  }`}
                >
                  <span className="shrink-0"><Portrait player={player} /></span>
                  <span className="min-w-0 space-y-0.5 text-xs text-[var(--text-secondary)] [overflow-wrap:anywhere]">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <strong className="truncate text-sm text-[var(--text-primary)]">{player.jumpName}</strong>
                      {player.roleBadge && (
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${badgeStyles[player.roleBadge.tone]}`}>
                          {player.roleBadge.label}
                        </span>
                      )}
                    </span>
                    <RegionBadge raw={player.country || player.region} />
                    {player.input && <span className="block truncate text-[10.5px] text-[var(--text-muted)]">{player.input}</span>}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl bg-[var(--bg-card-subtle)] px-3 py-8 text-center text-sm">
              <p className="text-[var(--text-muted)]">本地选手库暂未收录该队名单</p>
              <a
                href={selection.eventUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-fg)] hover:opacity-90"
              >
                查看 Liquipedia 战队页 <ExternalLink size={14} />
              </a>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
