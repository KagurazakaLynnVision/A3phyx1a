import { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { loadLiquipediaDb } from '../data/liquipediaPlayers';
import { BUILTIN_PLAYER_PRESETS } from '../data/playerPresets';
import { PlayerAvatar } from './PlayerAvatar';
import { RegionBadge } from './RegionBadge';

export interface TeamSelection {
  team: string;
  rank: number;
  eventTitle: string;
  eventUrl: string;
  roster?: string[];
}

const aliases: Record<string, string> = {
  wol: 'wolvesesports', vkg: 'vkgaming', rrq: 'rexregumqeon', dcg: 'deepcrossgaming',
  flcn: 'teamfalcons', tl: 'teamliquid', all: 'alliance', e36: 'enterforce36',
  zeta: 'zetadivision', gg: 'gaimingladiators', sen: 'sentinels', gen: 'gengesports',
  aur: 'auroragaming', unl: 'unlimit', rc: 'reject', rid0: 'riddlezero', kn: 'kinotropegaming',
};

function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function teamKey(team = '') {
  const key = normalize(team.normalize('NFKC').replace(/\([^()]*\)/g, ''));
  return aliases[key] ?? key;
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
}

export function TeamRosterModal({ selection, onClose, onOpenPlayerProfile }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const players = useMemo(() => resolveRoster(selection), [selection]);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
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
      className="gemini-surface m-auto max-h-[85dvh] w-[min(92vw,36rem)] rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-0 text-[var(--text-primary)] shadow-2xl backdrop:bg-black/55"
    >
      <div className="p-5">
        <header className="mb-5 flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 font-mono text-xs font-bold text-[var(--accent-text)]">
                #{selection.rank}
              </span>
              <h2 id="team-roster-title" className="text-xl font-bold">{selection.team}</h2>
            </div>
            <p className="mt-2 text-xs text-[var(--text-secondary)]">{selection.eventTitle}</p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">{rosterSummary(players)}</p>
          </div>
          <button type="button" aria-label="关闭阵容" onClick={dismiss}
            className="cursor-pointer rounded-full bg-[var(--bg-card-subtle)] p-2 transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent-text)]">
            <X size={18} />
          </button>
        </header>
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
              查看 Liquipedia 赛事页 <ExternalLink size={14} />
            </a>
          </div>
        )}
      </div>
    </dialog>
  );
}
