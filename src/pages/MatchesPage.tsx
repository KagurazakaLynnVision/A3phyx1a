import { useEffect, useMemo, useState } from 'react';
import {
  Trophy,
  Plus,
  Trash2,
  ExternalLink,
  Download,
  Upload,
  RotateCcw,
  Flame,
  Calendar,
} from 'lucide-react';

interface MatchGameEntry {
  placement: number; // 1..20
  kills: number;
}

interface TeamStanding {
  id: string;
  name: string;
  tag: string;
  region: string;
  games: MatchGameEntry[];
}

interface TournamentData {
  title: string;
  matchPointThreshold: number;
  updatedAt: string;
  teams: TeamStanding[];
}

function parseTournament(raw: string): TournamentData {
  const data = JSON.parse(raw);
  const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
  if (typeof data?.title !== 'string' || !text(data.updatedAt) || !Number.isFinite(data.matchPointThreshold)
    || !Array.isArray(data.teams)) throw new Error('赛事标题、日期、赛点阈值或队伍列表格式错误');
  for (const team of data.teams) {
    if (!text(team?.id) || !text(team.name) || !text(team.region) || !Array.isArray(team.games)) {
      throw new Error('队伍 ID、名称、赛区或对局列表格式错误');
    }
    const tag = team.tag ?? team.short ?? team.name.slice(0, 4);
    if ('short' in team && !text(team.short)) throw new Error('队伍简称必须是非空字符串');
    if (!text(tag)) throw new Error('队伍简称必须是非空字符串');
    team.tag = tag;
    for (const game of team.games) {
      if (!Number.isFinite(game?.placement) || game.placement < 1 || !Number.isFinite(game.kills) || game.kills < 0) {
        throw new Error('对局排名须为至少 1 的数字，击杀数须为非负数字');
      }
    }
  }
  return data;
}

const LS_TOURNAMENT = 'apex-studio-tournament-v1';

// Official ALGS Placement Points table (index = placement - 1)
const ALGS_PLACEMENT_POINTS = [12, 9, 7, 5, 4, 3, 3, 2, 2, 2, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];

export function placementToPoints(placement: number): number {
  if (!Number.isFinite(placement) || placement < 1 || placement > 20) return 0;
  return ALGS_PLACEMENT_POINTS[Math.floor(placement) - 1] ?? 0;
}

function calcTeamTotals(team: TeamStanding): { placementPts: number; killPts: number; totalPts: number; wins: number } {
  let placementPts = 0;
  let killPts = 0;
  let wins = 0;
  for (const g of team.games) {
    placementPts += placementToPoints(g.placement);
    killPts += Math.max(0, Math.floor(g.kills || 0));
    if (g.placement === 1) wins += 1;
  }
  return { placementPts, killPts, totalPts: placementPts + killPts, wins };
}

const DEFAULT_TOURNAMENT: TournamentData = {
  title: 'ALGS 常规赛 / 训练赛积分表（演示模板）',
  matchPointThreshold: 50,
  updatedAt: new Date().toISOString().slice(0, 10),
  teams: [
    {
      id: 'vkg',
      name: 'VK Gaming',
      tag: 'VKG',
      region: 'APAC-S',
      games: [
        { placement: 1, kills: 11 },
        { placement: 4, kills: 6 },
        { placement: 2, kills: 9 },
      ],
    },
    {
      id: 'wol',
      name: 'Wolves Esports',
      tag: 'WOL',
      region: 'APAC-S',
      games: [
        { placement: 2, kills: 8 },
        { placement: 1, kills: 10 },
        { placement: 6, kills: 4 },
      ],
    },
    {
      id: 'df',
      name: 'DreamFire',
      tag: 'DF',
      region: 'APAC-S',
      games: [
        { placement: 5, kills: 7 },
        { placement: 3, kills: 9 },
        { placement: 1, kills: 8 },
      ],
    },
    {
      id: 'pxx',
      name: 'Pork Xiaolongbao Xpert',
      tag: 'PXX',
      region: 'APAC-S',
      games: [
        { placement: 7, kills: 5 },
        { placement: 2, kills: 7 },
        { placement: 8, kills: 3 },
      ],
    },
    {
      id: 'fnatic',
      name: 'FNATIC',
      tag: 'FNC',
      region: 'APAC-N',
      games: [
        { placement: 3, kills: 6 },
        { placement: 8, kills: 4 },
        { placement: 4, kills: 5 },
      ],
    },
  ],
};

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
      { rank: 1, name: 'Team Vision', pts: '常规赛冠军' },
      { rank: 2, name: 'Crazy Thieves', pts: '亚军' },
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

interface MatchesPageProps {
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
  onOpenPlayerProfile?: (playerName: string) => void;
}

export function MatchesPage({ onToast, onOpenPlayerProfile }: MatchesPageProps) {
  const [view, setView] = useState<'results' | 'tracker'>('results');
  const [data, setData] = useState<TournamentData>(() => {
    try {
      const raw = localStorage.getItem(LS_TOURNAMENT);
      if (raw) {
        return parseTournament(raw);
      }
    } catch {
      // Fallback
    }
    return DEFAULT_TOURNAMENT;
  });

  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamTag, setNewTeamTag] = useState('');
  const [newTeamRegion, setNewTeamRegion] = useState('APAC-S');
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [addPlacement, setAddPlacement] = useState(1);
  const [addKills, setAddKills] = useState(5);

  useEffect(() => {
    localStorage.setItem(LS_TOURNAMENT, JSON.stringify(data));
  }, [data]);

  const sortedTeams = useMemo(() => {
    return data.teams
      .map((team) => ({ team, totals: calcTeamTotals(team) }))
      .sort((a, b) => {
        if (b.totals.totalPts !== a.totals.totalPts) return b.totals.totalPts - a.totals.totalPts;
        if (b.totals.wins !== a.totals.wins) return b.totals.wins - a.totals.wins;
        return b.totals.killPts - a.totals.killPts;
      });
  }, [data.teams]);

  const maxGames = useMemo(
    () => Math.max(0, ...data.teams.map((t) => t.games.length)),
    [data.teams],
  );

  const handleAddTeam = () => {
    const name = newTeamName.trim();
    if (!name) return;
    const tag = (newTeamTag.trim() || name.slice(0, 4)).toUpperCase();
    setData((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString().slice(0, 10),
      teams: [
        ...prev.teams,
        { id: `t_${Date.now()}`, name, tag, region: newTeamRegion, games: [] },
      ],
    }));
    setNewTeamName('');
    setNewTeamTag('');
    onToast(`已添加战队：${name}`, 'success');
  };

  const handleRemoveTeam = (id: string) => {
    setData((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString().slice(0, 10),
      teams: prev.teams.filter((t) => t.id !== id),
    }));
  };

  const handleAddGame = (teamId: string) => {
    const p = Math.max(1, Math.min(20, Math.floor(addPlacement) || 20));
    const k = Math.max(0, Math.floor(addKills) || 0);
    setData((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString().slice(0, 10),
      teams: prev.teams.map((t) =>
        t.id === teamId ? { ...t, games: [...t.games, { placement: p, kills: k }] } : t,
      ),
    }));
    const pts = placementToPoints(p) + k;
    onToast(`已录入一局（第 ${p} 名 / ${k} 杀 = +${pts} 分）`, 'success');
  };

  const handleRemoveLastGame = (teamId: string) => {
    setData((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString().slice(0, 10),
      teams: prev.teams.map((t) =>
        t.id === teamId ? { ...t, games: t.games.slice(0, -1) } : t,
      ),
    }));
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apex_standings_${data.updatedAt}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('已导出积分表 JSON', 'success');
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = parseTournament(await file.text());
      setData(parsed);
      onToast(`已导入赛事积分表：${parsed.title}`, 'success');
    } catch (err) {
      onToast(`导入失败：${String(err)}`, 'warning');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              赛场与常规赛积分表
            </h1>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              <Trophy className="h-3 w-3" /> ALGS 标准计分
            </span>
          </div>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            按 ALGS 官方规则自动计算（1st=12, 2nd=9, 3rd=7, 4th=5, 5th=4, 6–7=3, 8–10=2, 11–15=1, 16–20=0 + 每击杀 1 分），支持自建训练赛/水友赛积分并导出分享。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-2xl border p-1" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}>
            {(
              [
                { id: 'results', label: '近期官方赛果' },
                { id: 'tracker', label: '自建计分板' },
              ] as const
            ).map((tab) => {
              const active = view === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setView(tab.id)}
                  className="cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                    color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          {view === 'tracker' && (
            <>
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                <Download className="h-3.5 w-3.5" /> 导出 JSON
              </button>
              <label
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                <Upload className="h-3.5 w-3.5" /> 导入 JSON
                <input type="file" accept=".json,application/json" onChange={handleImportJson} className="hidden" />
              </label>
              <button
                type="button"
                onClick={() => {
                  setData(DEFAULT_TOURNAMENT);
                  onToast('已重置为演示常规赛积分表', 'info');
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}
              >
                <RotateCcw className="h-3.5 w-3.5" /> 重置模板
              </button>
            </>
          )}
        </div>
      </div>

      {view === 'results' && (
        <div className="space-y-6">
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
                        <div
                          key={s.rank}
                          className="rounded-xl px-2.5 py-1.5 text-xs"
                          style={{
                            backgroundColor: s.rank === 1 ? 'var(--warning-soft)' : 'var(--bg-card-subtle)',
                          }}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className="font-mono text-[11px] font-bold"
                                style={{ color: s.rank === 1 ? 'var(--warning)' : 'var(--text-muted)' }}
                              >
                                #{s.rank}
                              </span>
                              <span className="min-w-0 [overflow-wrap:anywhere] font-semibold" style={{ color: 'var(--text-primary)' }}>
                                {s.team}
                              </span>
                            </div>
                            <span className="min-w-0 [overflow-wrap:anywhere] text-right text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
                              {s.detail}
                            </span>
                          </div>
                          {'roster' in s && Array.isArray(s.roster) && s.roster.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1 pl-5">
                              {s.roster.map((playerName) => (
                                <button
                                  key={playerName}
                                  type="button"
                                  onClick={() => onOpenPlayerProfile?.(playerName)}
                                  className="cursor-pointer rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                                  style={{
                                    borderColor: 'var(--border-subtle)',
                                    backgroundColor: 'var(--bg-card)',
                                    color: 'var(--accent-text)',
                                  }}
                                  title={`查看 ${playerName} 百科主页`}
                                >
                                  {playerName}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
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
                      <div
                        key={t.rank}
                        className="flex items-center justify-between rounded-xl px-3 py-1.5 text-xs"
                        style={{ backgroundColor: 'var(--bg-card-subtle)' }}
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="w-5 font-mono text-[11px] font-bold"
                            style={{ color: t.rank === 1 ? 'var(--warning)' : 'var(--text-muted)' }}
                          >
                            #{t.rank}
                          </span>
                          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {t.name}
                          </span>
                        </div>
                        <span className="font-mono text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          {t.pts}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {view === 'tracker' && (
        <div className="space-y-6">
      {/* Tournament Settings Bar */}
      <div className="gemini-surface flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4">
        <div className="flex flex-1 flex-wrap items-center gap-3 min-w-[240px]">
          <input
            type="text"
            value={data.title}
            onChange={(e) => setData({ ...data, title: e.target.value })}
            className="min-w-[220px] flex-1 rounded-xl border px-3 py-1.5 text-sm font-semibold outline-none focus:border-[var(--accent)]"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          />
          <label className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
            赛点门槛
            <input
              type="number"
              min={20}
              max={120}
              value={data.matchPointThreshold}
              onChange={(e) => setData({ ...data, matchPointThreshold: Math.max(10, Number(e.target.value) || 50) })}
              className="w-16 rounded-xl border px-2 py-1 text-center font-mono text-xs outline-none focus:border-[var(--accent)]"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            分
          </label>
        </div>
        <span className="inline-flex items-center gap-1 font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
          <Calendar className="h-3.5 w-3.5" /> {data.updatedAt} · 共 {maxGames} 局
        </span>
      </div>

      {/* Standings Table */}
      <div className="gemini-surface overflow-hidden rounded-3xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr
                className="border-b text-[11px] font-semibold"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}
              >
                <th className="px-4 py-3">#</th>
                <th className="px-4 py-3">战队</th>
                <th className="px-3 py-3">赛区</th>
                <th className="px-3 py-3 text-right">局数</th>
                <th className="px-3 py-3 text-right">吃鸡</th>
                <th className="px-3 py-3 text-right">排名分</th>
                <th className="px-3 py-3 text-right">击杀分</th>
                <th className="px-4 py-3 text-right">总积分</th>
                <th className="px-4 py-3 text-right">录分 / 操作</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {sortedTeams.map(({ team, totals }, idx) => {
                const isMp = totals.totalPts >= data.matchPointThreshold;
                const isEditing = editingTeamId === team.id;
                return (
                  <tr
                    key={team.id}
                    className="transition-colors hover:bg-[var(--bg-hover)]"
                    style={{ backgroundColor: isMp ? 'var(--warning-soft)' : undefined }}
                  >
                    <td className="px-4 py-3 font-mono font-semibold" style={{ color: idx < 3 ? 'var(--accent-text)' : 'var(--text-muted)' }}>
                      {idx + 1}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md px-1.5 py-0.5 font-mono text-[10.5px] font-semibold" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                          {team.tag}
                        </span>
                        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {team.name}
                        </span>
                        {isMp && (
                          <span
                            className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-bold"
                            style={{ backgroundColor: '#f59e0b', color: '#1a1200' }}
                          >
                            <Flame className="h-2.5 w-2.5" /> 赛点
                          </span>
                        )}
                      </div>
                      {team.games.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1 font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          {team.games.map((g, gi) => (
                            <span key={gi} className="rounded px-1.5 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                              G{gi + 1}: #{g.placement}/{g.kills}K
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {team.region}
                    </td>
                    <td className="px-3 py-3 text-right font-mono">{team.games.length}</td>
                    <td className="px-3 py-3 text-right font-mono">{totals.wins}</td>
                    <td className="px-3 py-3 text-right font-mono">{totals.placementPts}</td>
                    <td className="px-3 py-3 text-right font-mono">{totals.killPts}</td>
                    <td className="px-4 py-3 text-right font-mono text-sm font-bold" style={{ color: 'var(--accent-text)' }}>
                      {totals.totalPts}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {isEditing ? (
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <label className="inline-flex items-center gap-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            排名
                            <input
                              type="number"
                              min={1}
                              max={20}
                              value={addPlacement}
                              onChange={(e) => setAddPlacement(Number(e.target.value))}
                              className="w-12 rounded-lg border px-1.5 py-0.5 text-center font-mono text-[11px]"
                              style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                            />
                          </label>
                          <label className="inline-flex items-center gap-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            击杀
                            <input
                              type="number"
                              min={0}
                              max={57}
                              value={addKills}
                              onChange={(e) => setAddKills(Number(e.target.value))}
                              className="w-12 rounded-lg border px-1.5 py-0.5 text-center font-mono text-[11px]"
                              style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => handleAddGame(team.id)}
                            className="cursor-pointer rounded-lg px-2 py-1 text-[11px] font-semibold text-white"
                            style={{ backgroundColor: 'var(--accent)' }}
                          >
                            + 记分
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTeamId(null)}
                            className="cursor-pointer rounded-lg px-1.5 py-1 text-[11px]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            收起
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingTeamId(team.id)}
                            className="cursor-pointer rounded-xl px-2.5 py-1 text-[11px] font-medium"
                            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                          >
                            + 录一局
                          </button>
                          {team.games.length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveLastGame(team.id)}
                              className="cursor-pointer rounded-xl border px-2 py-1 text-[10.5px]"
                              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                              title="撤销最后一局"
                            >
                              撤销
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveTeam(team.id)}
                            className="cursor-pointer rounded-lg p-1 opacity-50 hover:opacity-100"
                            style={{ color: 'var(--danger)' }}
                            title="删除战队"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Add team row */}
        <div
          className="flex flex-wrap items-center gap-2 border-t p-4"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
        >
          <input
            type="text"
            value={newTeamName}
            onChange={(e) => setNewTeamName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAddTeam()}
            placeholder="新战队全称（如：Team Falcons）"
            className="min-w-[180px] flex-1 rounded-xl border px-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          />
          <input
            type="text"
            value={newTeamTag}
            onChange={(e) => setNewTeamTag(e.target.value)}
            placeholder="简称（如 FLCN）"
            className="w-36 rounded-xl border px-3 py-1.5 font-mono text-xs uppercase outline-none focus:border-[var(--accent)]"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          />
          <select
            value={newTeamRegion}
            onChange={(e) => setNewTeamRegion(e.target.value)}
            className="rounded-xl border px-2.5 py-1.5 text-xs outline-none"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          >
            <option value="APAC-S">APAC-S</option>
            <option value="APAC-N">APAC-N</option>
            <option value="NA">NA</option>
            <option value="EMEA">EMEA</option>
            <option value="SA">SA</option>
            <option value="自定义">自定义</option>
          </select>
          <button
            type="button"
            onClick={handleAddTeam}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <Plus className="h-3.5 w-3.5" /> 添加战队
          </button>
        </div>
      </div>
      </div>
      )}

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
    </div>
  );
}
