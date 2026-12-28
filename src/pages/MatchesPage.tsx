import { ApacScrims } from "../components/ApacScrims";
import { useCallback, useEffect, useMemo, useState } from 'react';
import useEmblaCarousel from 'embla-carousel-react';
import { loadView } from '../components/ui/loadView';
import type { TeamSelection } from '../components/TeamRosterModal';
import { AlgsTransactionsPanel } from '../components/AlgsTransactionsPanel';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ExternalLink, Users } from 'lucide-react';
import { getTeamLogoPath, isMonoDarkTeamLogo } from '../data/teamLogos';
import { buildChannelEndpoints } from '../config/endpoints';
import bundledAlgsMajors from '../../presets/algs_majors.json';

interface AlgsStanding {
  rank: number;
  team: string;
  detail: string;
  roster?: string[];
}

interface AlgsMajorEvent {
  id: string;
  year: number;
  tier: string;
  title: string;
  date: string;
  sortDate: string;
  location: string;
  prize: string;
  status: string;
  url: string;
  standings: AlgsStanding[];
  mvp?: { player: string; team: string };
  note?: string;
}

interface AlgsMajorsDataset {
  updatedAt: string;
  source: string;
  years: number[];
  events: AlgsMajorEvent[];
}

const BUNDLED_MAJORS = bundledAlgsMajors as AlgsMajorsDataset;

function TeamLogoMini({ team }: { team: string }) {
  const src = getTeamLogoPath(team);
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        className={`h-5 w-5 shrink-0 bg-transparent object-contain ${isMonoDarkTeamLogo(src) ? 'team-logo-mono-dark' : ''}`}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span className="inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded bg-[var(--bg-card)] font-mono text-[10.5px] font-bold text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]">
      {team.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || '?'}
    </span>
  );
}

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
  {
    label: 'Eternal Esports Club (EEC)',
    desc: 'ALGS 国际训练赛分组、跳点与实时积分',
    url: 'https://eternalesports.club/',
  },
  {
    label: 'Overstat 赛事与训练赛',
    desc: '亚太南及各赛区训练赛、杯赛与圈型统计',
    url: 'https://overstat.gg/',
  },
  {
    label: 'B 站 · 毕生温柔_',
    desc: 'CN 赛事资讯、战队冠名/更名与签约动态校准参考',
    url: 'https://space.bilibili.com/34220881',
  },
];

const TeamRosterModal = loadView(async () => (await import('../components/TeamRosterModal')).TeamRosterModal);

interface MatchesPageProps {
  onOpenPlayerProfile?: (playerName: string) => void;
}

interface TeamRowProps extends MatchesPageProps {
  selection: TeamSelection;
  detail: string;
  mvp?: string;
  onSelect: (selection: TeamSelection) => void;
}

function TeamRow({ selection, detail, mvp, onSelect, onOpenPlayerProfile }: TeamRowProps) {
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
          <span className="w-5 shrink-0 font-mono text-[11px] font-bold tabular-nums" style={{ color: rank === 1 ? 'var(--warning)' : 'var(--text-muted)' }}>
            #{rank}
          </span>
          <TeamLogoMini team={team} />
          <span className="font-semibold text-[var(--text-primary)] [overflow-wrap:anywhere]">{team}</span>
          <Users size={12} aria-hidden="true" className="shrink-0 text-[var(--text-muted)] group-hover:text-[var(--accent)]" />
          <span className="sr-only">查看阵容</span>
        </span>
        <span className="text-[11px] text-[var(--text-secondary)]">{detail}</span>
      </button>
      {roster && roster.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1 pl-5">
          {roster.map((playerName) => {
            const isMvp = Boolean(mvp && playerName.toLowerCase() === mvp.toLowerCase());
            return (
              <button
                key={playerName}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenPlayerProfile?.(playerName);
                }}
                className="relative z-10 inline-flex min-h-[28px] cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--accent-soft)]"
                style={
                  isMvp
                    ? {
                        borderColor: 'rgba(217, 119, 6, 0.45)',
                        backgroundColor: 'rgba(245, 158, 11, 0.14)',
                        color: 'var(--warning)',
                      }
                    : {
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-card)',
                        color: 'var(--accent-text)',
                      }
                }
                title={isMvp ? `查看 ${playerName} 百科主页（赛事 MVP）` : `查看 ${playerName} 百科主页`}
              >
                <span>{playerName}</span>
                {isMvp && (
                  <span className="rounded bg-amber-500/20 px-1 py-px font-mono text-[10.5px] font-bold leading-none tracking-wide text-[var(--warning)]">
                    MVP
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function MatchesPage({ onOpenPlayerProfile }: MatchesPageProps) {
  const [selection, setSelection] = useState<TeamSelection | null>(null);
  const [expandedMajors, setExpandedMajors] = useState<Record<string, boolean>>({});
  const [majorsData, setMajorsData] = useState<AlgsMajorsDataset>(BUNDLED_MAJORS);
  const [selectedYear, setSelectedYear] = useState<number | 'all'>(2026);

  useEffect(() => {
    let cancelled = false;
    const url = buildChannelEndpoints('jsdelivr', '').algsMajorsUrl;
    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((remote: AlgsMajorsDataset | null) => {
        if (!cancelled && remote && Array.isArray(remote.events) && remote.events.length > 0) {
          setMajorsData(remote);
        }
      })
      .catch(() => {
        // Keep bundled dataset silently when offline.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const visibleMajors = useMemo(() => {
    if (selectedYear === 'all') return majorsData.events;
    return majorsData.events.filter((e) => e.year === selectedYear);
  }, [majorsData.events, selectedYear]);

  const useCarousel = visibleMajors.length > 3;
  const [emblaRef, emblaApi] = useEmblaCarousel({ align: 'start', dragFree: false, containScroll: 'trimSnaps' });
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);

  const syncCarouselButtons = useCallback(() => {
    if (!emblaApi) return;
    setCanPrev(emblaApi.canScrollPrev());
    setCanNext(emblaApi.canScrollNext());
  }, [emblaApi]);

  useEffect(() => {
    if (!emblaApi) return;
    emblaApi.reInit();
    syncCarouselButtons();
    emblaApi.on('select', syncCarouselButtons);
    emblaApi.on('reInit', syncCarouselButtons);
    return () => {
      emblaApi.off('select', syncCarouselButtons);
      emblaApi.off('reInit', syncCarouselButtons);
    };
  }, [emblaApi, syncCarouselButtons, visibleMajors.length]);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
          ALGS 赛果与训练赛
        </h1>
        <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
          查看亚太南队伍训练赛分数及 2019–2027 年官方赛事排名（每周自动从 Liquipedia 同步，更新于 {majorsData.updatedAt}）。
        </p>
      </header>
      <ApacScrims />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            ALGS 冠军赛与季后赛（Liquipedia 核对赛果）
          </h2>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="按年份筛选赛事">
            {majorsData.years.map((year) => {
              const active = selectedYear === year;
              const count = majorsData.events.filter((e) => e.year === year).length;
              return (
                <button
                  key={year}
                  type="button"
                  onClick={() => setSelectedYear(year)}
                  className="min-h-[28px] cursor-pointer rounded-full border px-3 py-1 font-mono text-[11px] font-medium tabular-nums transition-colors"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent)' : 'var(--bg-card)',
                    color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                  }}
                >
                  {year}
                  <span className="ml-1 opacity-70">{count}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setSelectedYear('all')}
              className="min-h-[28px] cursor-pointer rounded-full border px-3 py-1 text-[11px] font-medium transition-colors"
              style={{
                borderColor: selectedYear === 'all' ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: selectedYear === 'all' ? 'var(--accent)' : 'var(--bg-card)',
                color: selectedYear === 'all' ? 'var(--accent-fg)' : 'var(--text-secondary)',
              }}
            >
              全部 ({majorsData.events.length})
            </button>
          </div>
        </div>
        {(selectedYear === 2020 || selectedYear === 2021) && (
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            注：{selectedYear} 年受疫情影响取消全球线下 Major，此页收录 Liquipedia 各赛区线上总决赛 / 夏季季后赛赛果。
          </p>
        )}
        {useCarousel && (
          <div className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span>共 {visibleMajors.length} 场赛事 · 支持左右拖拽或按钮切换</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!canPrev}
                onClick={() => emblaApi?.scrollPrev()}
                aria-label="上一场赛事"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-35"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!canNext}
                onClick={() => emblaApi?.scrollNext()}
                aria-label="下一场赛事"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-35"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
        <div ref={useCarousel ? emblaRef : undefined} className={useCarousel ? 'overflow-hidden' : ''}>
        <div className={useCarousel ? 'flex gap-4' : 'grid grid-cols-1 gap-4 lg:grid-cols-3'}>
          {visibleMajors.map((ev, evIdx) => {
            const expanded = Boolean(expandedMajors[ev.id]);
            const shownStandings = expanded ? ev.standings : ev.standings.slice(0, 10);
            const champRoster = ev.standings[0]?.roster ?? [];
            const mvpInChamp = Boolean(
              ev.mvp && champRoster.some((p) => p.toLowerCase() === ev.mvp!.player.toLowerCase()),
            );
            const externalMvp = ev.mvp && !mvpInChamp ? ev.mvp : undefined;
            return (
            <div key={ev.id} className={`gemini-surface flex flex-col justify-between rounded-3xl p-5 ${useCarousel ? 'w-full min-w-0 shrink-0 md:w-[calc(50%-0.5rem)] lg:w-[calc(33.333%-0.667rem)]' : ''}`}>
              <div>
                <div className="flex flex-col lg:min-h-[6.75rem]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[10.5px] font-bold"
                      style={{
                        backgroundColor:
                          ev.tier === '冠军赛'
                            ? '#f59e0b'
                            : ev.status === 'upcoming'
                              ? 'var(--bg-card-subtle)'
                              : 'var(--accent-soft)',
                        color:
                          ev.tier === '冠军赛'
                            ? '#1a1200'
                            : ev.status === 'upcoming'
                              ? 'var(--text-secondary)'
                              : 'var(--accent-text)',
                      }}
                    >
                      {ev.status === 'upcoming' ? `${ev.tier} · 即将开赛` : ev.tier}
                    </span>
                    <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      {ev.date}
                    </span>
                  </div>
                  <h3 className="mt-2.5 text-sm font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>
                    {ev.title}
                    <a
                      href={ev.url}
                      target="_blank"
                      rel="noreferrer"
                      title="查看 Liquipedia 原始赛果引用"
                      className="ml-1 whitespace-nowrap align-super font-mono text-[11px] font-semibold hover:underline"
                      style={{ color: 'var(--accent-text)' }}
                    >
                      [{evIdx + 1}]
                    </a>
                  </h3>
                  <div className="mt-1 text-[11px] leading-snug" style={{ color: 'var(--text-muted)' }}>
                    {[ev.location, ev.prize !== '待公布' ? `奖金池 ${ev.prize}` : '', ev.standings.length > 0 ? `共 ${ev.standings.length} 队` : '']
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                {shownStandings.length > 0 ? (
                  <div className="mt-3 space-y-1.5">
                    {shownStandings.map((s) => (
                      <div key={s.rank} className="space-y-1">
                        <TeamRow
                          selection={{ team: s.team, rank: s.rank, roster: s.roster, eventTitle: ev.title, eventUrl: ev.url }}
                          detail={s.detail}
                          mvp={s.rank === 1 && mvpInChamp ? ev.mvp?.player : undefined}
                          onSelect={setSelection}
                          onOpenPlayerProfile={onOpenPlayerProfile}
                        />
                        {s.rank === 1 && externalMvp && (
                          <div className="flex flex-wrap items-center gap-1.5 px-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-[var(--warning)]">
                              赛事 MVP
                            </span>
                            <button
                              type="button"
                              onClick={() => onOpenPlayerProfile?.(externalMvp.player)}
                              className="cursor-pointer font-semibold hover:underline"
                              style={{ color: 'var(--warning)' }}
                            >
                              {externalMvp.player}
                            </button>
                            {externalMvp.team && <span>（{externalMvp.team}）</span>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div
                    className="mt-3 rounded-xl px-3 py-4 text-center text-[11px]"
                    style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}
                  >
                    赛事尚未开赛或暂无公开最终排名
                  </div>
                )}
                {ev.standings.length > 10 && (
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedMajors((prev) => ({ ...prev, [ev.id]: !prev[ev.id] }))
                    }
                    className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl border py-1.5 text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {expanded ? (
                      <>
                        收起至前 10 名 <ChevronUp className="h-3.5 w-3.5" />
                      </>
                    ) : (
                      <>
                        展开全部 {ev.standings.length} 支决赛队伍 <ChevronDown className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                )}
                {ev.note && (
                  <p className="mt-3 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    {ev.note}
                  </p>
                )}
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
            );
          })}
        </div>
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

      {/* Official ALGS team renames & roster moves (algs.ea.com) */}
      <AlgsTransactionsPanel
        onSelectTeam={(team, eventTitle, eventUrl) =>
          setSelection({ team, rank: 0, eventTitle, eventUrl })
        }
        onOpenPlayerProfile={onOpenPlayerProfile}
      />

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
