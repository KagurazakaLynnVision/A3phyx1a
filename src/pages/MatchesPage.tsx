import { ApacScrims } from "../components/ApacScrims";
import { useState } from 'react';
import { loadView } from '../components/ui/loadView';
import type { TeamSelection } from '../components/TeamRosterModal';
import { ExternalLink, Users } from 'lucide-react';

const RECENT_MAJORS = [
  {
    id: '2026-s2-playoffs',
    tier: '季后赛',
    title: 'ALGS 2026 Split 2 Playoffs',
    date: '2026-10-29 – 11-01',
    location: '美国拉斯维加斯 (Orleans Arena)',
    prize: '$2,000,000',
    note: '9 局赛点总决赛；Zer0 达成职业生涯第 100 场 ALGS 胜利里程碑。',
    url: 'https://liquipedia.net/apexlegends/Apex_Legends_Global_Series/2026/Split_2/Playoffs',
    standings: [
      { rank: 1, team: 'Team Liquid', detail: '91 分 · $600,000', roster: ['Zer0', 'Sikezz', 'Panic'] },
      { rank: 2, team: 'Team Vision', detail: '80 分 · $300,000' },
      { rank: 3, team: 'Forged Wolves', detail: '76 分 · $200,000' },
      { rank: 4, team: 'Aurora Gaming', detail: '71 分 · $150,000' },
      { rank: 5, team: 'Alliance', detail: '$125,000' },
      { rank: 6, team: 'White Grim Reaper', detail: '$100,000' },
    ],
  },
  {
    id: '2026-s1-playoffs',
    tier: '季后赛',
    title: 'ALGS 2026 Split 1 Playoffs (EWC)',
    date: '2026-07-07 – 07-11',
    location: '法国巴黎',
    prize: '$2,000,000',
    note: '与 Esports World Cup 联合举办，赛点制 20 队总决赛。',
    url: 'https://liquipedia.net/apexlegends/Apex_Legends_Global_Series/2026/Split_1/Playoffs',
    standings: [
      { rank: 1, team: 'UNLIMIT', detail: '93 分 · 冠军' },
      { rank: 2, team: 'Team Vision', detail: '87 分' },
      { rank: 3, team: 'Sentinels', detail: '83 分' },
      { rank: 4, team: 'Zedi Esports', detail: '76 分' },
      { rank: 5, team: 'ZETA DIVISION', detail: '69 分' },
    ],
  },
  {
    id: '2026-champs',
    tier: '冠军赛',
    title: 'ALGS Year 5 Championship (2026)',
    date: '2026-01-15 – 01-18',
    location: '日本札幌 (Daiwa House PREMIST DOME)',
    prize: '$2,000,000',
    note: '无赞助黑马 Oblivion 从 LCQ 一路突围，9 局赛点总决赛夺冠。',
    url: 'https://liquipedia.net/apexlegends/Apex_Legends_Global_Series/2025/Championship',
    standings: [
      { rank: 1, team: 'Oblivion', detail: '86 分 · 赛点夺冠', roster: ['Monsoon', 'FunFPS', 'Blinkzr'] },
      { rank: 2, team: 'Team Falcons', detail: '75 分' },
      { rank: 3, team: 'ENTER FORCE.36', detail: '75 分' },
      { rank: 4, team: 'GROW Gaming', detail: '第 4 名' },
      { rank: 5, team: 'S8UL Esports', detail: '第 5 名' },
    ],
  },
];

const RECENT_PRO_LEAGUE = [
  {
    region: 'APAC-S（亚太南）',
    event: 'ALGS 2026 Split 2 Pro League',
    date: '2026-08-21 – 09-13',
    url: 'https://liquipedia.net/apexlegends/Apex_Legends_Global_Series/2026/Split_2/Pro_League/APAC_South',
    teams: [
      { rank: 1, name: 'Rex Regum Qeon (RRQ)', pts: '423 分' },
      { rank: 2, name: 'Wolves Esports (WOL)', pts: '415 分' },
      { rank: 3, name: 'SMP', pts: '367 分' },
      { rank: 4, name: 'Gen.G Esports', pts: '常规赛第 4' },
      { rank: 5, name: 'VK Gaming (VKG)', pts: '常规赛第 5' },
      { rank: 6, name: 'Deep Cross Gaming (DCG)', pts: '常规赛第 6' },
    ],
  },
  {
    region: 'APAC-N（亚太北）',
    event: 'ALGS 2026 Split 2 Pro League',
    date: '2026-08-21 – 09-13',
    url: 'https://liquipedia.net/apexlegends/Apex_Legends_Global_Series/2026/Split_2/Pro_League/APAC_North',
    teams: [
      { rank: 1, name: 'ENTER FORCE.36', pts: '常规赛冠军' },
      { rank: 2, name: 'ZETA DIVISION', pts: '第 2 名' },
      { rank: 3, name: 'REJECT', pts: '第 3 名' },
      { rank: 4, name: 'KINOTROPE gaming', pts: '第 4 名' },
      { rank: 5, name: 'RIDDLE ZERO', pts: '第 5 名' },
    ],
  },
  {
    region: 'EMEA（欧洲）',
    event: 'ALGS 2026 Split 2 Pro League',
    date: '2026-08-21 – 09-13',
    url: 'https://liquipedia.net/apexlegends/Apex_Legends_Global_Series/2026/Split_2/Pro_League/EMEA',
    teams: [
      { rank: 1, name: 'Aurora Gaming', pts: '常规赛冠军' },
      { rank: 2, name: 'Alliance', pts: '第 2 名' },
      { rank: 3, name: 'Gaimin Gladiators', pts: '第 3 名' },
      { rank: 4, name: 'BANDITS', pts: '第 4 名' },
      { rank: 5, name: 'D4C', pts: '第 5 名' },
    ],
  },
  {
    region: 'Americas（美洲 / 北美）',
    event: 'ALGS 2026 Split 2 Pro League',
    date: '2026-08-21 – 09-13',
    url: 'https://liquipedia.net/apexlegends/Apex_Legends_Global_Series/2026/Split_2/Pro_League/Americas',
    teams: [
      { rank: 1, name: 'Team Vision', pts: '122 分 · 常规赛冠军' },
      { rank: 2, name: 'Crazy Thieves', pts: '121 分 · 亚军' },
      { rank: 3, name: 'NRG', pts: '113 分 · 第 3 名' },
      { rank: 4, name: 'Team Falcons', pts: '107 分 · 第 4 名' },
      { rank: 5, name: 'Team Liquid', pts: '103 分 · 第 5 名' },
    ],
  },
];

const OFFICIAL_LINKS = [
  {
    label: 'ALGS 官方赛程与积分',
    desc: 'EA / Battlefy 官方常规赛与总决赛榜单',
    url: 'https://algs.ea.com/',
  },
  {
    label: 'ALS ALGS 实时数据中心',
    desc: '比赛击杀、伤害、实时积分与选手数据',
    url: 'https://apexlegendsstatus.com/algs/',
  },
  {
    label: 'Liquipedia 亚太南 (APAC-S)',
    desc: 'VKG / Wolves / DF / PXX 所在赛区赛程',
    url: 'https://liquipedia.net/apexlegends/Apex_Legends_Global_Series/APAC_South',
  },
  {
    label: 'Liquipedia 亚太北 (APAC-N)',
    desc: '日本 / 韩国赛区常规赛积分',
    url: 'https://liquipedia.net/apexlegends/Apex_Legends_Global_Series/APAC_North',
  },
  {
    label: 'Liquipedia 北美 (NA)',
    desc: 'NA 常规赛与训练赛赛程',
    url: 'https://liquipedia.net/apexlegends/Apex_Legends_Global_Series/North_America',
  },
  {
    label: 'Liquipedia 欧洲 (EMEA)',
    desc: 'EMEA 赛区积分与选手转会',
    url: 'https://liquipedia.net/apexlegends/Apex_Legends_Global_Series/EMEA',
  },
];

const TeamRosterModal = loadView(async () => (await import('../components/TeamRosterModal')).TeamRosterModal);

interface MatchesPageProps {
  onOpenPlayerProfile?: (playerName: string) => void;
}

interface TeamRowProps extends MatchesPageProps {
  selection: TeamSelection;
  detail: string;
  onSelect: (selection: TeamSelection) => void;
}

function TeamRow({ selection, detail, onSelect, onOpenPlayerProfile }: TeamRowProps) {
  const { rank, team, roster } = selection;
  return (
    <div
      className="relative rounded-xl px-2.5 py-1.5 text-xs"
      style={{ backgroundColor: rank === 1 ? 'var(--warning-soft)' : 'var(--bg-card-subtle)' }}
    >
      {/* Stretch the team button across the row while keeping profile chips independent. */}
      <button
        type="button"
        aria-haspopup="dialog"
        title={`查看阵容 · ${team}`}
        onClick={() => onSelect(selection)}
        className="group flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 text-left after:absolute after:inset-0 after:rounded-xl after:transition-shadow hover:after:ring-1 hover:after:ring-[var(--accent)] focus-visible:after:ring-2 focus-visible:after:ring-[var(--accent)]"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="font-mono text-[11px] font-bold" style={{ color: rank === 1 ? 'var(--warning)' : 'var(--text-muted)' }}>
            #{rank}
          </span>
          <span className="font-semibold text-[var(--text-primary)] [overflow-wrap:anywhere]">{team}</span>
          <Users size={13} aria-hidden="true" className="shrink-0 text-[var(--text-muted)] group-hover:text-[var(--accent)]" />
          <span className="sr-only">查看阵容</span>
        </span>
        <span className="text-[11px] text-[var(--text-secondary)]">{detail}</span>
      </button>
      {roster && roster.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1 pl-5">
          {roster.map((playerName) => (
            <button
              key={playerName}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenPlayerProfile?.(playerName);
              }}
              className="relative z-10 cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-soft)]"
              title={`查看 ${playerName} 百科主页`}
            >
              {playerName}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function MatchesPage({ onOpenPlayerProfile }: MatchesPageProps) {
  const [selection, setSelection] = useState<TeamSelection | null>(null);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
          ALGS 赛果与训练赛
        </h1>
        <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
          查看亚太南队伍训练赛分数及 2026 年官方赛事排名。
        </p>
      </header>
      <ApacScrims />

      <div className="space-y-3">
        <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          2026 冠军赛与季后赛（Liquipedia 核对赛果）
        </h2>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {RECENT_MAJORS.map((ev) => (
            <div key={ev.id} className="gemini-surface flex flex-col justify-between rounded-3xl p-5">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[10.5px] font-bold"
                    style={{
                      backgroundColor: ev.tier === '冠军赛' ? '#f59e0b' : 'var(--accent-soft)',
                      color: ev.tier === '冠军赛' ? '#1a1200' : 'var(--accent-text)',
                    }}
                  >
                    {ev.tier}
                  </span>
                  <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    {ev.date}
                  </span>
                </div>
                <h3 className="mt-2.5 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {ev.title}
                </h3>
                <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {ev.location} · 奖金池 {ev.prize}
                </div>
                <div className="mt-3 space-y-1.5">
                  {ev.standings.map((s) => (
                    <TeamRow
                      key={s.rank}
                      selection={{ team: s.team, rank: s.rank, roster: s.roster, eventTitle: ev.title, eventUrl: ev.url }}
                      detail={s.detail}
                      onSelect={setSelection}
                      onOpenPlayerProfile={onOpenPlayerProfile}
                    />
                  ))}
                </div>
                <p className="mt-3 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  {ev.note}
                </p>
              </div>
              <a
                href={ev.url}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-text)' }}
              >
                查看完整 Liquipedia 积分榜 <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          常规赛 · ALGS 2026 Split 2 Pro League 各赛区排名（2026-08-21 – 09-13）
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {RECENT_PRO_LEAGUE.map((reg) => (
            <div key={reg.region} className="gemini-surface rounded-3xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {reg.region}
                  </div>
                  <div className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    {reg.event} · {reg.date}
                  </div>
                </div>
                <a
                  href={reg.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[10.5px] font-medium hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-text)' }}
                >
                  百科详表 <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <div className="mt-3 space-y-1.5">
                {reg.teams.map((t) => (
                  <TeamRow
                    key={t.rank}
                    selection={{ team: t.name, rank: t.rank, eventTitle: `${reg.event} · ${reg.region}`, eventUrl: reg.url }}
                    detail={t.pts}
                    onSelect={setSelection}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Official ALGS & Liquipedia Standings Directory */}
      <div>
        <h2 className="mb-3 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          官方常规赛 / ALGS 积分直达
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {OFFICIAL_LINKS.map((link) => (
            <a
              key={link.url}
              href={link.url}
              target="_blank"
              rel="noreferrer"
              className="gemini-surface gemini-surface-interactive flex items-start justify-between gap-2 rounded-2xl p-4"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {link.label}
                </div>
                <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {link.desc}
                </div>
              </div>
              <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-60" style={{ color: 'var(--accent)' }} />
            </a>
          ))}
        </div>
      </div>
      {selection && (
        <TeamRosterModal
          selection={selection}
          onClose={() => setSelection(null)}
          onOpenPlayerProfile={onOpenPlayerProfile}
        />
      )}
    </div>
  );
}
