import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowDown,
  ChevronDown,
  ChevronUp,
  Crown,
  ExternalLink,
  Flame,
  Info,
  Search,
  Sparkles,
  TrendingUp,
  Trophy,
  User,
} from 'lucide-react';
import {
  PREDATOR_DATA,
  PredatorHistoricalEntry,
  PredatorTapePoint,
  formatPeriodLabel,
  resolvePredatorProfile,
  type ResolvedPredatorProfile,
} from '../data/predatorLeaders';
import type { PlayerPresetProfile } from '../data/playerPresets';
import type { LiquipediaPlayerEntry } from '../data/liquipediaPlayers';
import { PlayerAvatar } from './PlayerAvatar';

interface PredatorLeaderboardPanelProps {
  localPlayers: PlayerPresetProfile[];
  wikiPlayers: LiquipediaPlayerEntry[];
  onOpenDynamic: (profile: PlayerPresetProfile) => void;
  onOpenWiki: (entry: LiquipediaPlayerEntry) => void;
}

type LiveSortKey = 'rp' | 'delta24h' | 'avgRp7d' | 'posRate7d' | 'bestGame7d' | 'games7d';
type HistoryViewMode = 'timeline' | 'ranking';
type EraFilter = 'all' | 'modern' | 'mid' | 'early';

const ALS_FINAL_LEADERBOARD_URL = 'https://apexlegendsstatus.com/live-ranked-leaderboards/Battle_Royale/PC';

const PENDING_SPLITS = [
  { season: 'S31', split: 'Split 1', label: 'S31 上半', cutoff: '~29,410' },
  { season: 'S30', split: 'Split 2', label: 'S30 下半', cutoff: '~44,314' },
  { season: 'S30', split: 'Split 1', label: 'S30 上半', cutoff: '~42,279' },
  { season: 'S29', split: 'Split 2', label: 'S29 下半', cutoff: '46,946' },
  { season: 'S29', split: 'Split 1', label: 'S29 上半', cutoff: '61,011' },
];

const SORT_OPTIONS: { id: LiveSortKey; label: string }[] = [
  { id: 'rp', label: '总分 RP' },
  { id: 'delta24h', label: '24h 涨分' },
  { id: 'avgRp7d', label: '7D 场均' },
  { id: 'posRate7d', label: '正分率' },
  { id: 'bestGame7d', label: '最佳单局' },
  { id: 'games7d', label: '7D 局数' },
];

const ERA_OPTIONS: { id: EraFilter; label: string }[] = [
  { id: 'all', label: '全部 S2–S31' },
  { id: 'modern', label: '近期 S20–S31' },
  { id: 'mid', label: '中期 S10–S19' },
  { id: 'early', label: '早期 S2–S9' },
];

function displayHandle(raw: string): string {
  return raw.replace(/^twitch\.tv\//i, '').replace(/^twitch\s+/i, '');
}

function fmtSigned(n?: number): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  return `${n > 0 ? '+' : ''}${n.toLocaleString()}`;
}

function fmtAvg(n?: number): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(1)}`;
}

function parseSeasonNum(season: string): number {
  const m = season.match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

function splitScore(season: string, split?: string): number {
  const n = parseSeasonNum(season);
  const s = split && /2/.test(split) ? 2 : split && /1/.test(split) ? 1 : 2;
  return n * 10 + s;
}

function calcBestStreak(tape?: PredatorTapePoint[]): number {
  if (!tape || tape.length === 0) return 0;
  let best = 0;
  let cur = 0;
  for (const pt of tape) {
    if (pt.delta > 0) {
      cur++;
      if (cur > best) best = cur;
    } else if (pt.delta < 0) {
      cur = 0;
    }
  }
  return best;
}

function InteractiveTapeChart({ tape }: { tape?: PredatorTapePoint[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  if (!tape || tape.length === 0) {
    return (
      <div className="py-3 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
        暂未抓取到该选手近期对局波动
      </div>
    );
  }
  const maxAbs = Math.max(...tape.map((t) => Math.abs(t.delta)), 100);
  const active = hoverIdx !== null ? tape[hoverIdx] : null;

  return (
    <div className="space-y-2">
      <div
        className="flex h-24 items-center gap-1"
        onMouseLeave={() => setHoverIdx(null)}
        role="img"
        aria-label={`最近 ${tape.length} 局 RP 波动柱状图`}
      >
        {tape.map((pt, i) => {
          const isUp = pt.delta >= 0;
          const pct = Math.max(12, Math.round((Math.abs(pt.delta) / maxAbs) * 100));
          const isHovered = hoverIdx === i;

          return (
            <button
              key={`${pt.time}-${i}`}
              type="button"
              onMouseEnter={() => setHoverIdx(i)}
              onFocus={() => setHoverIdx(i)}
              onClick={(e) => {
                e.stopPropagation();
                setHoverIdx(i);
              }}
              aria-label={`${pt.time} ${fmtSigned(pt.delta)} RP`}
              className="flex h-full flex-1 cursor-pointer flex-col items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            >
              <div className="flex h-1/2 w-full items-end justify-center pb-[1px]">
                {isUp && (
                  <span
                    className="block w-full max-w-[11px] rounded-t-[2px] transition-[opacity,background-color]"
                    style={{
                      height: `${pct}%`,
                      backgroundColor: 'var(--danger)',
                      opacity: isHovered ? 1 : 0.78,
                      transform: isHovered ? 'scaleX(1.18)' : undefined,
                    }}
                  />
                )}
              </div>
              <span
                className="block h-[1px] w-full"
                style={{ backgroundColor: 'var(--border-subtle)' }}
              />
              <div className="flex h-1/2 w-full items-start justify-center pt-[1px]">
                {!isUp && (
                  <span
                    className="block w-full max-w-[11px] rounded-b-[2px] transition-[opacity,background-color]"
                    style={{
                      height: `${pct}%`,
                      backgroundColor: 'var(--text-muted)',
                      opacity: isHovered ? 0.95 : 0.45,
                      transform: isHovered ? 'scaleX(1.18)' : undefined,
                    }}
                  />
                )}
              </div>
            </button>
          );
        })}
      </div>

      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 font-mono text-[11px] tabular-nums"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)',
        }}
      >
        {active ? (
          <>
            <span>{active.time}</span>
            <span
              className="font-bold"
              style={{ color: active.delta >= 0 ? 'var(--danger)' : 'var(--text-primary)' }}
            >
              本局 {fmtSigned(active.delta)} RP
            </span>
            <span>结算 {active.rp.toLocaleString()} RP</span>
          </>
        ) : (
          <>
            <span className="font-sans" style={{ color: 'var(--text-muted)' }}>
              悬停或点击柱条查看单局时间与结算总分
            </span>
            <span>近 {tape.length} 局（旧 → 新）</span>
          </>
        )}
      </div>
    </div>
  );
}

function PlayerNameAction({
  label,
  rawTitle,
  resolved,
  fallbackUrl,
  onOpenResolved,
  className = '',
}: {
  label: string;
  rawTitle?: string;
  resolved: ResolvedPredatorProfile;
  fallbackUrl?: string;
  onOpenResolved: (r: ResolvedPredatorProfile) => void;
  className?: string;
}) {
  if (resolved.localMatch) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpenResolved(resolved);
        }}
        title={rawTitle ? `${rawTitle}（点击打开站内档案）` : '点击打开站内档案'}
        className={`cursor-pointer truncate text-left transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${className}`}
        style={{ color: 'var(--text-primary)' }}
      >
        {label}
      </button>
    );
  }
  const href = resolved.externalLinks[0]?.url || fallbackUrl;
  if (href) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => e.stopPropagation()}
        title={rawTitle ? `${rawTitle}（新标签打开主页）` : '新标签打开主页'}
        className={`inline-flex max-w-full items-center gap-1 truncate transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${className}`}
        style={{ color: 'var(--text-primary)' }}
      >
        <span className="truncate">{label}</span>
        <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-45" />
      </a>
    );
  }
  return (
    <span className={`truncate ${className}`} style={{ color: 'var(--text-primary)' }} title={rawTitle}>
      {label}
    </span>
  );
}

export const PredatorLeaderboardPanel: React.FC<PredatorLeaderboardPanelProps> = ({
  localPlayers,
  wikiPlayers,
  onOpenDynamic,
  onOpenWiki,
}) => {
  const [sortKey, setSortKey] = useState<LiveSortKey>('rp');
  // Collapsed by default so all 10 players fit cleanly in one viewport
  const [expandedRank, setExpandedRank] = useState<number | null>(null);
  const [historyQuery, setHistoryQuery] = useState('');
  const [eraFilter, setEraFilter] = useState<EraFilter>('all');
  const [onlyLinkedHistory, setOnlyLinkedHistory] = useState(false);
  const [historyMode, setHistoryMode] = useState<HistoryViewMode>('timeline');

  const curPeriod = formatPeriodLabel(
    PREDATOR_DATA.currentSeason || '当前赛季',
    PREDATOR_DATA.currentSplit,
  );
  const cutoffRp = PREDATOR_DATA.cutoffRp;

  const openResolved = (resolved: ResolvedPredatorProfile) => {
    if (!resolved.localMatch) return;
    if (resolved.localMatch.kind === 'dynamic') onOpenDynamic(resolved.localMatch.profile);
    else onOpenWiki(resolved.localMatch.entry);
  };

  const avatarOf = (resolved: ResolvedPredatorProfile): string | undefined => {
    if (resolved.localMatch?.kind === 'dynamic') {
      return resolved.localMatch.profile.photoUrl || resolved.localMatch.profile.avatarUrl;
    }
    return undefined;
  };

  const aliasesOf = (resolved: ResolvedPredatorProfile, extra?: readonly string[]): string[] => {
    const list: string[] = [...(extra ?? [])];
    if (resolved.localMatch?.kind === 'dynamic') {
      list.push(resolved.localMatch.profile.id, resolved.localMatch.profile.name);
    } else if (resolved.localMatch?.kind === 'wiki') {
      list.push(resolved.localMatch.entry.id, resolved.localMatch.entry.name);
    }
    return list;
  };

  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const inspectPlayerTape = (rank: number) => {
    setExpandedRank(rank);
    requestAnimationFrame(() => {
      document.getElementById(`pred-row-${rank}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    });
  };

  const enrichedTop = useMemo(() => {
    const top1Rp = PREDATOR_DATA.liveTop[0]?.rp ?? 0;
    return PREDATOR_DATA.liveTop.map((row) => ({
      row,
      gapToOne: row.rp - top1Rp,
      pctOfOne: top1Rp > 0 ? Math.max(8, Math.round((row.rp / top1Rp) * 100)) : 100,
      resolved: resolvePredatorProfile(
        row.name,
        undefined,
        { apexranked: row.url, twitch: row.twitchUrl },
        localPlayers,
        wikiPlayers,
      ),
    }));
  }, [localPlayers, wikiPlayers]);

  const sortedTop = useMemo(() => {
    const list = [...enrichedTop];
    list.sort((a, b) => {
      if (sortKey === 'rp') return b.row.rp - a.row.rp;
      const av = (a.row[sortKey] as number | undefined) ?? -999999;
      const bv = (b.row[sortKey] as number | undefined) ?? -999999;
      return bv - av || b.row.rp - a.row.rp;
    });
    return list;
  }, [enrichedTop, sortKey]);

  const top3 = enrichedTop.slice(0, 3);
  const leader = enrichedTop[0]?.row;
  const runnerUp = enrichedTop[1]?.row;
  const leadGap = leader && runnerUp ? leader.rp - runnerUp.rp : 0;

  const enrichedHistory = useMemo(() => {
    return PREDATOR_DATA.historical.map((h) => ({
      entry: h,
      resolved: resolvePredatorProfile(
        h.player,
        h.aliases,
        { source: h.sourceUrl },
        localPlayers,
        wikiPlayers,
      ),
    }));
  }, [localPlayers, wikiPlayers]);

  const linkedHistCount = enrichedHistory.filter((x) => Boolean(x.resolved.localMatch)).length;

  const matchesEra = (season: string) => {
    if (eraFilter === 'all') return true;
    const n = parseSeasonNum(season);
    if (eraFilter === 'modern') return n >= 20;
    if (eraFilter === 'mid') return n >= 10 && n <= 19;
    return n <= 9;
  };

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    return enrichedHistory.filter(({ entry, resolved }) => {
      if (onlyLinkedHistory && !resolved.localMatch) return false;
      if (!matchesEra(entry.season)) return false;
      if (!q) return true;
      return (
        entry.player.toLowerCase().includes(q) ||
        entry.season.toLowerCase().includes(q) ||
        (entry.split || '').toLowerCase().includes(q) ||
        (entry.note || '').toLowerCase().includes(q) ||
        (entry.aliases || []).some((a) => a.toLowerCase().includes(q)) ||
        (resolved.localMatch?.label.toLowerCase().includes(q) ?? false)
      );
    });
  }, [enrichedHistory, historyQuery, eraFilter, onlyLinkedHistory]);

  // Verified seasons only (pending S29–S31 S1 shown in compact strip above!)
  const seasonRows = useMemo(() => {
    type CellData = {
      entry: PredatorHistoricalEntry;
      resolved: ResolvedPredatorProfile;
    };
    const bySeason = new Map<
      string,
      { seasonNum: number; split1?: CellData; split2?: CellData; full?: CellData }
    >();
    const ensure = (s: string) => {
      if (!bySeason.has(s)) bySeason.set(s, { seasonNum: parseSeasonNum(s) });
      return bySeason.get(s)!;
    };

    for (const item of filteredHistory) {
      const bucket = ensure(item.entry.season);
      const sp = item.entry.split || '';
      if (/1/.test(sp)) bucket.split1 = item;
      else if (/2/.test(sp)) bucket.split2 = item;
      else bucket.full = item;
    }

    return Array.from(bySeason.entries())
      .sort((a, b) => b[1].seasonNum - a[1].seasonNum)
      .map(([season, data]) => ({ season, ...data }));
  }, [filteredHistory]);

  const titleRanking = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        displayName: string;
        count: number;
        latestScore: number;
        seasons: { label: string; score: number }[];
        resolved: ResolvedPredatorProfile;
      }
    >();
    for (const item of enrichedHistory) {
      const k = item.resolved.localMatch
        ? `local:${item.resolved.localMatch.kind}:${
            item.resolved.localMatch.kind === 'dynamic'
              ? item.resolved.localMatch.profile.id
              : item.resolved.localMatch.entry.id
          }`
        : `ext:${item.entry.player.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '')}`;
      if (!map.has(k)) {
        map.set(k, {
          key: k,
          displayName: item.entry.player,
          count: 0,
          latestScore: 0,
          seasons: [],
          resolved: item.resolved,
        });
      }
      const row = map.get(k)!;
      const sc = splitScore(item.entry.season, item.entry.split);
      row.count += 1;
      if (sc > row.latestScore) row.latestScore = sc;
      row.seasons.push({
        label: formatPeriodLabel(item.entry.season, item.entry.split),
        score: sc,
      });
    }
    const q = historyQuery.trim().toLowerCase();
    return Array.from(map.values())
      .map((r) => ({ ...r, seasons: r.seasons.sort((a, b) => b.score - a.score) }))
      .filter((r) => {
        if (onlyLinkedHistory && !r.resolved.localMatch) return false;
        if (eraFilter !== 'all' && !r.seasons.some((s) => matchesEra(s.label))) return false;
        if (!q) return true;
        return (
          r.displayName.toLowerCase().includes(q) ||
          r.seasons.some((s) => s.label.toLowerCase().includes(q)) ||
          (r.resolved.localMatch?.label.toLowerCase().includes(q) ?? false)
        );
      })
      .sort((a, b) => b.count - a.count || b.latestScore - a.latestScore);
  }, [enrichedHistory, historyQuery, eraFilter, onlyLinkedHistory]);

  const showLiveCurrentBanner =
    eraFilter !== 'mid' && eraFilter !== 'early' && !historyQuery.trim() && !onlyLinkedHistory;

  const renderSortHeader = (key: LiveSortKey, label: string, align: 'left' | 'right' = 'right') => {
    const active = sortKey === key;
    return (
      <button
        type="button"
        onClick={() => setSortKey(key)}
        className={`inline-flex cursor-pointer items-center gap-0.5 transition-colors hover:text-[var(--text-primary)] ${
          align === 'right' ? 'ml-auto justify-end' : 'justify-start'
        }`}
        style={{
          color: active ? 'var(--text-primary)' : 'var(--text-muted)',
          fontWeight: active ? 700 : 500,
        }}
      >
        <span>{label}</span>
        {active && <ArrowDown className="h-2.5 w-2.5" />}
      </button>
    );
  };

  return (
    <div className="space-y-5">
      {/* ===== 1. Compact Header & Quick Jump Strip ===== */}
      <div
        className="gemini-surface flex flex-wrap items-center justify-between gap-4 rounded-3xl border px-5 py-4"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundImage:
            'radial-gradient(520px 160px at 0% 0%, var(--danger-soft), transparent 65%)',
        }}
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10.5px] font-bold"
              style={{
                backgroundColor: 'var(--danger-soft)',
                color: 'var(--danger)',
              }}
            >
              <Flame className="h-3 w-3" />
              {curPeriod} · PC 猎杀榜
            </span>
            <h2 className="text-base font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              实时前十 & 历代定榜世一猎
            </h2>
          </div>

          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums"
            style={{ color: 'var(--text-secondary)' }}
          >
            {cutoffRp && (
              <span>
                #750 猎杀线 <strong className="font-mono" style={{ color: 'var(--text-primary)' }}>{cutoffRp.toLocaleString()}</strong> RP
              </span>
            )}
            {leadGap > 0 && (
              <span>
                #1 领先 #2 <strong className="font-mono" style={{ color: 'var(--danger)' }}>+{leadGap.toLocaleString()}</strong>
              </span>
            )}
            <span style={{ color: 'var(--text-muted)' }}>
              更新于 <span className="font-mono">{PREDATOR_DATA.updatedAt.slice(5, 16)}</span> · 数据{' '}
              <a
                href={PREDATOR_DATA.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="underline decoration-dotted underline-offset-2 hover:opacity-80"
              >
                ApexRanked
              </a>
              {' / '}
              <a
                href="https://www.bilibili.com/video/BV1JYQ6BCEMw"
                target="_blank"
                rel="noreferrer"
                className="underline decoration-dotted underline-offset-2 hover:opacity-80"
              >
                BV1JYQ6BCEMw
              </a>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => scrollToSection('predator-live-top10')}
            className="cursor-pointer rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-primary)',
            }}
          >
            实时 Top 10 ↓
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('predator-history')}
            className="cursor-pointer rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-primary)',
            }}
          >
            历代终榜 S2–S31 ↓
          </button>
        </div>
      </div>

      {/* ===== 2. Olympic Podium (#2 · #1 · #3 on desktop, #1 · #2 · #3 in DOM/mobile) ===== */}
      <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-3">
        {top3.map(({ row, gapToOne, resolved }) => {
          const isFirst = row.rank === 1;
          const isSecond = row.rank === 2;
          const accentColor = isFirst ? 'var(--danger)' : isSecond ? '#94a3b8' : '#b45309';
          const orderClass = isFirst
            ? 'order-1 md:order-2 md:pb-1'
            : isSecond
            ? 'order-2 md:order-1'
            : 'order-3 md:order-3';
          const label = displayHandle(row.name);

          return (
            <div
              key={row.rank}
              className={`gemini-surface relative flex flex-col gap-3 rounded-3xl border p-4 transition-transform duration-200 hover:-translate-y-0.5 ${orderClass} ${
                isFirst ? 'md:py-5' : ''
              }`}
              style={{
                borderColor: isFirst ? 'var(--danger)' : 'var(--border-subtle)',
                borderWidth: isFirst ? '1px' : undefined,
                backgroundImage: isFirst
                  ? 'radial-gradient(320px 150px at 50% 0%, var(--danger-soft), transparent 72%)'
                  : undefined,
              }}
            >
              {/* Identity + Score */}
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="relative shrink-0">
                    {resolved.localMatch ? (
                      <button
                        type="button"
                        onClick={() => openResolved(resolved)}
                        className="block cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                        title={`打开 ${label} 站内档案`}
                      >
                        <PlayerAvatar
                          name={label}
                          avatarUrl={avatarOf(resolved)}
                          aliases={aliasesOf(resolved, [row.name])}
                          size={isFirst ? 'md' : 'sm'}
                          rounded="xl"
                        />
                      </button>
                    ) : (
                      <PlayerAvatar
                        name={label}
                        avatarUrl={avatarOf(resolved)}
                        aliases={aliasesOf(resolved, [row.name])}
                        size={isFirst ? 'md' : 'sm'}
                        rounded="xl"
                      />
                    )}
                    <span
                      className="pointer-events-none absolute -bottom-1 -right-1 flex h-4.5 w-4.5 items-center justify-center rounded-full font-mono text-[10px] font-black text-white shadow-sm"
                      style={{ backgroundColor: accentColor }}
                    >
                      {isFirst ? <Crown className="h-2.5 w-2.5" /> : row.rank}
                    </span>
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10.5px] font-bold" style={{ color: accentColor }}>
                        #{row.rank}
                      </span>
                      <PlayerNameAction
                        label={label}
                        rawTitle={row.name}
                        resolved={resolved}
                        fallbackUrl={row.url}
                        onOpenResolved={openResolved}
                        className={isFirst ? 'text-[15px] font-extrabold' : 'text-[13.5px] font-bold'}
                      />
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px]">
                      {row.legend && (
                        <span style={{ color: 'var(--text-secondary)' }}>{row.legend}</span>
                      )}
                      {resolved.localMatch && (
                        <button
                          type="button"
                          onClick={() => openResolved(resolved)}
                          className="inline-flex cursor-pointer items-center gap-0.5 rounded-full px-1.5 py-0 text-[10.5px] font-semibold"
                          style={{
                            backgroundColor: 'var(--accent-soft)',
                            color: 'var(--accent-text)',
                          }}
                        >
                          <User className="h-2.5 w-2.5" />
                          {resolved.localMatch.kind === 'dynamic' ? '精编' : '百科'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="shrink-0 text-right font-mono tabular-nums">
                  <div
                    className={`font-extrabold tracking-tight ${isFirst ? 'text-xl' : 'text-lg'}`}
                    style={{ color: isFirst ? 'var(--danger)' : 'var(--text-primary)' }}
                  >
                    {row.rp.toLocaleString()}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {isFirst ? '领跑中' : `距 #1 ${fmtSigned(gapToOne)}`}
                  </div>
                </div>
              </div>

              {/* Clean 3-stat row (no clutter) */}
              <div
                className="grid grid-cols-3 divide-x rounded-2xl border py-2 text-center font-mono tabular-nums"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-card)',
                }}
              >
                <div className="px-1">
                  <div className="font-sans text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    24h 涨分
                  </div>
                  <div className="text-[11.5px] font-bold" style={{ color: 'var(--success)' }}>
                    {fmtSigned(row.delta24h)}
                  </div>
                </div>
                <div className="px-1" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="font-sans text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    7D 场均
                  </div>
                  <div className="text-[11.5px] font-bold" style={{ color: 'var(--text-primary)' }}>
                    {fmtAvg(row.avgRp7d)}
                  </div>
                </div>
                <div className="px-1" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="font-sans text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    正分率
                  </div>
                  <div className="text-[11.5px] font-bold" style={{ color: 'var(--text-primary)' }}>
                    {row.posRate7d !== undefined ? `${row.posRate7d}%` : '—'}
                  </div>
                </div>
              </div>

              {/* Clear separated footer actions */}
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <div className="flex items-center gap-2" style={{ color: 'var(--text-muted)' }}>
                  {row.twitchUrl && (
                    <a
                      href={row.twitchUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 hover:text-[var(--text-primary)] hover:underline"
                    >
                      Twitch
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  )}
                  <a
                    href={row.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 hover:text-[var(--text-primary)] hover:underline"
                  >
                    ApexRanked
                    <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                </div>

                <button
                  type="button"
                  onClick={() => inspectPlayerTape(row.rank)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  近 36 局
                  <ChevronDown className="h-3 w-3 opacity-65" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* ===== 3. Scannable Live Top 10 Table (Collapsed by Default) ===== */}
      <section
        id="predator-live-top10"
        className="gemini-surface scroll-mt-4 overflow-hidden rounded-3xl border"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="flex flex-wrap items-center justify-between gap-2.5 border-b px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4" style={{ color: 'var(--danger)' }} />
            <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              {curPeriod} 实时 Top 10 明细
            </h3>
            <span className="hidden text-[11px] sm:inline" style={{ color: 'var(--text-muted)' }}>
              点表头排序 · 点选手名看主页 · 点行展开 36 局 RP 波动
            </span>
          </div>

          {/* Mobile-only sort chips */}
          <div className="flex flex-wrap gap-1 md:hidden">
            {SORT_OPTIONS.map((opt) => {
              const active = sortKey === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSortKey(opt.id)}
                  className="cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent)' : 'var(--bg-card)',
                    color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {sortKey !== 'rp' && (
            <button
              type="button"
              onClick={() => setSortKey('rp')}
              className="hidden cursor-pointer text-[11px] font-medium underline decoration-dotted underline-offset-2 hover:opacity-80 md:inline"
              style={{ color: 'var(--text-muted)' }}
            >
              恢复按总分排序
            </button>
          )}
        </div>

        {/* Clickable Desktop Column Headers */}
        <div
          className="hidden grid-cols-[44px_minmax(180px,1.5fr)_minmax(130px,1.1fr)_82px_94px_66px_96px_104px_64px] items-center gap-2 border-b px-5 py-2 text-[10.5px] md:grid"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-muted)',
          }}
        >
          <div>名次</div>
          <div>选手 · 传奇</div>
          <div>{renderSortHeader('rp', '总分 RP', 'left')}</div>
          <div className="text-right">{renderSortHeader('delta24h', '24h 涨分')}</div>
          <div className="text-right">{renderSortHeader('avgRp7d', '7D 场均')}</div>
          <div className="text-right">{renderSortHeader('posRate7d', '正分率')}</div>
          <div className="text-right">{renderSortHeader('bestGame7d', '最佳 / 最差')}</div>
          <div className="text-center">近 18 局</div>
          <div className="text-right">操作</div>
        </div>

        <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
          {sortedTop.map(({ row, gapToOne, pctOfOne, resolved }) => {
            const isExpanded = expandedRank === row.rank;
            const isFirst = row.rank === 1;
            const rankTint =
              row.rank === 1
                ? 'var(--danger)'
                : row.rank === 2
                ? '#94a3b8'
                : row.rank === 3
                ? '#b45309'
                : undefined;
            const tapePos = row.recentTape?.filter((t) => t.delta > 0).length ?? 0;
            const tapeNeg = row.recentTape?.filter((t) => t.delta < 0).length ?? 0;
            const bestStreak = calcBestStreak(row.recentTape);
            const label = displayHandle(row.name);

            return (
              <div key={row.rank} id={`pred-row-${row.rank}`} style={{ borderColor: 'var(--border-subtle)' }}>
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  onClick={() => setExpandedRank(isExpanded ? null : row.rank)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setExpandedRank(isExpanded ? null : row.rank);
                    }
                  }}
                  className="grid cursor-pointer grid-cols-1 items-center gap-2 px-5 py-2.5 transition-colors hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)] md:grid-cols-[44px_minmax(180px,1.5fr)_minmax(130px,1.1fr)_82px_94px_66px_96px_104px_64px]"
                  style={{ backgroundColor: isExpanded ? 'var(--bg-hover)' : undefined }}
                >
                  {/* Rank (always true ladder rank) */}
                  <div className="flex items-center justify-between md:justify-start">
                    <span
                      className="inline-flex h-6.5 w-6.5 items-center justify-center rounded-lg font-mono text-[11.5px] font-extrabold tabular-nums"
                      style={{
                        backgroundColor: isFirst ? 'var(--danger-soft)' : 'var(--bg-card)',
                        color: rankTint ?? 'var(--text-secondary)',
                        border: `1px solid ${isFirst ? 'var(--danger)' : 'var(--border-subtle)'}`,
                      }}
                    >
                      {row.rank}
                    </span>
                    <span
                      className="font-mono text-sm font-bold tabular-nums md:hidden"
                      style={{ color: isFirst ? 'var(--danger)' : 'var(--text-primary)' }}
                    >
                      {row.rp.toLocaleString()} RP
                    </span>
                  </div>

                  {/* Player Name (clickable!) + subtle Legend/Local badge */}
                  <div className="flex min-w-0 items-center gap-2">
                    <PlayerAvatar
                      name={label}
                      avatarUrl={avatarOf(resolved)}
                      aliases={aliasesOf(resolved, [row.name])}
                      size="xs"
                      rounded="full"
                      className="h-6 w-6"
                    />
                    <PlayerNameAction
                      label={label}
                      rawTitle={row.name}
                      resolved={resolved}
                      fallbackUrl={row.url}
                      onOpenResolved={openResolved}
                      className="text-[13px] font-bold"
                    />
                    {resolved.localMatch && (
                      <span
                        className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          color: 'var(--accent-text)',
                        }}
                      >
                        {resolved.localMatch.kind === 'dynamic' ? '精编' : '百科'}
                      </span>
                    )}
                    {row.legend && (
                      <span
                        className="hidden shrink-0 truncate rounded-md px-1.5 py-0.5 text-[11px] lg:inline"
                        style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}
                      >
                        {row.legend}
                      </span>
                    )}
                  </div>

                  {/* RP + Progress Bar */}
                  <div className="hidden space-y-1 md:block">
                    <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                      <span
                        className="text-[12.5px] font-bold"
                        style={{ color: isFirst ? 'var(--danger)' : 'var(--text-primary)' }}
                      >
                        {row.rp.toLocaleString()}
                      </span>
                      <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {isFirst ? '领跑' : fmtSigned(gapToOne)}
                      </span>
                    </div>
                    <div className="h-1 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-card)' }}>
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${pctOfOne}%`,
                          backgroundColor: isFirst ? 'var(--danger)' : 'var(--accent)',
                          opacity: isFirst ? 0.9 : 0.65,
                        }}
                      />
                    </div>
                  </div>

                  {/* 24h delta */}
                  <div
                    className="hidden text-right font-mono text-xs font-semibold tabular-nums md:block"
                    style={{ color: 'var(--success)' }}
                  >
                    {fmtSigned(row.delta24h)}
                  </div>

                  {/* 7D avg + games */}
                  <div className="hidden text-right font-mono tabular-nums md:block">
                    <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {fmtAvg(row.avgRp7d)}
                    </div>
                    <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      {row.games7d ? `${row.games7d} 局` : '—'}
                    </div>
                  </div>

                  {/* Pos rate */}
                  <div
                    className="hidden text-right font-mono text-xs font-semibold tabular-nums md:block"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {row.posRate7d !== undefined ? `${row.posRate7d}%` : '—'}
                  </div>

                  {/* Best / Worst */}
                  <div className="hidden text-right font-mono text-[11px] tabular-nums md:block">
                    <span className="font-semibold" style={{ color: 'var(--danger)' }}>
                      {fmtSigned(row.bestGame7d)}
                    </span>
                    <span className="mx-0.5 opacity-35">/</span>
                    <span style={{ color: 'var(--text-muted)' }}>{fmtSigned(row.worstGame7d)}</span>
                  </div>

                  {/* Quiet Sparkline Preview */}
                  <div className="hidden h-5 items-end gap-[1.5px] md:flex" aria-hidden="true">
                    {(row.recentTape?.slice(-18) ?? []).map((pt, i) => {
                      const h = Math.min(100, Math.max(18, Math.round((Math.abs(pt.delta) / 600) * 100)));
                      return (
                        <span
                          key={i}
                          className="block flex-1 rounded-[1px]"
                          style={{
                            height: `${h}%`,
                            backgroundColor: pt.delta >= 0 ? 'var(--danger)' : 'var(--text-muted)',
                            opacity: pt.delta >= 0 ? 0.72 : 0.35,
                          }}
                        />
                      );
                    })}
                  </div>

                  {/* Clean right-aligned actions */}
                  <div className="hidden items-center justify-end gap-1.5 md:flex">
                    <a
                      href={row.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      title="打开 ApexRanked 主页"
                      className="inline-flex h-6.5 w-6.5 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--bg-card)]"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <span
                      className="inline-flex h-6.5 w-6.5 items-center justify-center rounded-lg"
                      style={{ color: 'var(--text-muted)' }}
                      title={isExpanded ? '收起 36 局详情' : '展开 36 局详情'}
                    >
                      {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </span>
                  </div>

                  {/* Mobile compact summary */}
                  <div
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10.5px] tabular-nums md:hidden"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <span style={{ color: 'var(--success)' }}>24h {fmtSigned(row.delta24h)}</span>
                    <span>场均 {fmtAvg(row.avgRp7d)}</span>
                    <span>正分率 {row.posRate7d !== undefined ? `${row.posRate7d}%` : '—'}</span>
                    <span style={{ color: 'var(--danger)' }}>最高 {fmtSigned(row.bestGame7d)}</span>
                  </div>
                </div>

                <AnimatePresence initial={false}>
                  {isExpanded && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2, ease: 'easeOut' }}
                      className="overflow-hidden border-t"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-input)',
                      }}
                    >
                      <div className="space-y-3 px-5 py-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
                              #{row.rank} {label} · 近 {row.recentTape?.length ?? 0} 局逐局变动
                            </span>
                            {row.level && (
                              <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                Lv.{row.level}
                              </span>
                            )}
                            {row.lastObserved && (
                              <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                · {row.lastObserved}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                            <span>
                              正 / 负：<strong style={{ color: 'var(--danger)' }}>{tapePos}</strong> / {tapeNeg}
                            </span>
                            <span>
                              最长连正：<strong>{bestStreak}</strong> 局
                            </span>
                            {cutoffRp && (
                              <span>
                                超猎杀线：<strong>+{(row.rp - cutoffRp).toLocaleString()}</strong>
                              </span>
                            )}
                          </div>
                        </div>

                        <InteractiveTapeChart tape={row.recentTape} />

                        {/* Action links inside drawer */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {resolved.localMatch && (
                              <button
                                type="button"
                                onClick={() => openResolved(resolved)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold hover:opacity-85"
                                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                              >
                                <User className="h-3 w-3" />
                                打开站内完整档案
                              </button>
                            )}
                            {resolved.externalLinks.map((lnk) => (
                              <a
                                key={lnk.url}
                                href={lnk.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
                                style={{
                                  borderColor: 'var(--border-subtle)',
                                  backgroundColor: 'var(--bg-card)',
                                  color: 'var(--text-secondary)',
                                }}
                              >
                                {lnk.label}
                                <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                              </a>
                            ))}
                          </div>
                          {row.splitFinishes && row.splitFinishes.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
                              {row.splitFinishes.slice(0, 4).map((sf) => (
                                <span
                                  key={`${sf.season}-${sf.split}`}
                                  className="rounded-md border px-1.5 py-0.5"
                                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}
                                >
                                  {formatPeriodLabel(sf.season, sf.split)} {sf.rank}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </section>

      {/* ===== 4. Historical #1 Final Standings (Verified First, Calm & Uniform) ===== */}
      <section
        id="predator-history"
        className="gemini-surface scroll-mt-4 overflow-hidden rounded-3xl border"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="space-y-3 border-b px-5 py-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Trophy className="h-4 w-4" style={{ color: 'var(--danger)' }} />
              <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                历代赛季定榜世一猎终榜
              </h3>
              <span
                className="rounded-full px-2 py-0.5 font-mono text-[10.5px] font-medium tabular-nums"
                style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                已核验 {enrichedHistory.length} 期 · {linkedHistCount} 期可直开站内档案
              </span>
            </div>

            <div
              className="inline-flex rounded-full border p-0.5"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}
            >
              {(
                [
                  { id: 'timeline', label: '按赛季时间' },
                  { id: 'ranking', label: '多冠榜' },
                ] as const
              ).map((m) => {
                const active = historyMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setHistoryMode(m.id)}
                    className="cursor-pointer rounded-full px-3 py-1 text-[11px] font-semibold transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--accent)' : 'transparent',
                      color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                    }}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 opacity-45" />
              <input
                type="text"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="搜赛季或选手（如 S28、HisWattson、Effect、蛋蛋鼠）"
                className="w-full rounded-2xl border py-1.5 pl-9 pr-3 text-xs outline-none focus:border-[var(--accent)]"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {ERA_OPTIONS.map((opt) => {
                const active = eraFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setEraFilter(opt.id)}
                    className="cursor-pointer rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition-colors"
                    style={{
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                      color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setOnlyLinkedHistory((v) => !v)}
                className="cursor-pointer rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition-colors"
                style={{
                  borderColor: onlyLinkedHistory ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: onlyLinkedHistory ? 'var(--accent-soft)' : 'var(--bg-card)',
                  color: onlyLinkedHistory ? 'var(--accent-text)' : 'var(--text-secondary)',
                }}
              >
                仅站内档案
              </button>
            </div>
          </div>

          {/* Compact single-line pending strip instead of 5 big dashed empty cards */}
          {historyMode === 'timeline' && showLiveCurrentBanner && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-dashed px-3.5 py-2 text-[11px]"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-secondary)',
              }}
            >
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span className="font-semibold" style={{ color: 'var(--text-muted)' }}>
                  近期待补录（#750 线）：
                </span>
                {PENDING_SPLITS.map((p) => (
                  <span key={`${p.season}-${p.split}`} className="font-mono text-[10.5px] tabular-nums">
                    <span className="font-sans" style={{ color: 'var(--text-secondary)' }}>
                      {p.label}
                    </span>{' '}
                    <span style={{ color: 'var(--text-muted)' }}>{p.cutoff}</span>
                  </span>
                ))}
              </div>
              <a
                href={ALS_FINAL_LEADERBOARD_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 font-semibold underline decoration-dotted underline-offset-2 hover:opacity-80"
                style={{ color: 'var(--text-primary)' }}
              >
                去 ALS 终榜补录
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
        </div>

        {historyMode === 'timeline' ? (
          <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {/* Current live split pinned cleanly at top */}
            {showLiveCurrentBanner && leader && enrichedTop[0] && (
              <div
                className="grid grid-cols-1 items-center gap-2.5 px-5 py-3 md:grid-cols-[72px_1fr]"
                style={{ backgroundColor: 'var(--danger-soft)' }}
              >
                <div className="flex items-center gap-1.5 md:flex-col md:items-start md:gap-0">
                  <span className="font-mono text-sm font-extrabold" style={{ color: 'var(--danger)' }}>
                    {PREDATOR_DATA.currentSeason}
                  </span>
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--danger)' }}>
                    下半进行中
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5"
                  style={{ borderColor: 'var(--danger)', backgroundColor: 'var(--bg-card)' }}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold"
                      style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
                    >
                      <Sparkles className="h-2.5 w-2.5" />
                      实时 #1
                    </span>
                    <PlayerNameAction
                      label={displayHandle(leader.name)}
                      rawTitle={leader.name}
                      resolved={enrichedTop[0].resolved}
                      fallbackUrl={leader.url}
                      onOpenResolved={openResolved}
                      className="text-[13px] font-extrabold"
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-xs font-extrabold tabular-nums" style={{ color: 'var(--danger)' }}>
                      {leader.rp.toLocaleString()} RP
                    </span>
                    <a
                      href={leader.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 text-[10.5px] font-medium hover:underline"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      ApexRanked
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  </div>
                </div>
              </div>
            )}

            {/* Column labels for desktop timeline */}
            <div
              className="hidden grid-cols-[72px_1fr] gap-2.5 px-5 py-1.5 text-[11px] font-medium md:grid"
              style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}
            >
              <div>赛季</div>
              <div className="grid grid-cols-2 gap-2.5 px-1">
                <div>Split 1 · 上半赛段</div>
                <div>Split 2 · 下半赛段</div>
              </div>
            </div>

            {seasonRows.length === 0 && (
              <div className="p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                未找到匹配的赛季或世一猎记录。
              </div>
            )}

            {seasonRows.map(({ season, split1, split2, full }) => {
              const renderCell = (
                splitTag: string,
                item?: { entry: PredatorHistoricalEntry; resolved: ResolvedPredatorProfile },
              ) => {
                if (!item) {
                  return (
                    <div
                      className="flex min-h-[48px] items-center px-3.5 text-[11px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      —
                    </div>
                  );
                }
                const { entry, resolved } = item;
                const isBanNote = /封号|疑似|实际/.test(entry.note || '');
                const primaryExt = resolved.externalLinks.find((l) => l.kind !== 'source') || resolved.externalLinks[0];

                return (
                  <div
                    className="flex min-h-[48px] items-center justify-between gap-2 rounded-2xl border px-3.5 py-2 transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      borderColor: resolved.localMatch ? 'var(--border-strong)' : 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-card)',
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <PlayerAvatar
                        name={entry.player}
                        avatarUrl={avatarOf(resolved)}
                        aliases={aliasesOf(resolved, entry.aliases)}
                        size="xs"
                        rounded="full"
                        className="h-6 w-6"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="shrink-0 text-[11px] font-medium md:hidden"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {splitTag}
                          </span>
                          <PlayerNameAction
                            label={entry.player}
                            rawTitle={entry.note || entry.player}
                            resolved={resolved}
                            fallbackUrl={entry.sourceUrl}
                            onOpenResolved={openResolved}
                            className="text-[13px] font-bold"
                          />
                        {resolved.localMatch && (
                          <span
                            className="shrink-0 rounded px-1 py-0 text-[10.5px] font-semibold"
                            style={{
                              backgroundColor: 'var(--accent-soft)',
                              color: 'var(--accent-text)',
                            }}
                          >
                            {resolved.localMatch.kind === 'dynamic' ? '精编' : '百科'}
                          </span>
                        )}
                        {isBanNote && (
                          <span
                            className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0 text-[10.5px] font-semibold"
                            style={{
                              backgroundColor: 'var(--warning-soft)',
                              color: 'var(--warning)',
                            }}
                            title={entry.note}
                          >
                            <Info className="h-2.5 w-2.5" />
                            核注
                          </span>
                        )}
                      </div>
                        {isBanNote && entry.note && (
                          <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            {entry.note.split('· 来源')[0].trim()}
                          </div>
                        )}
                      </div>
                    </div>

                    {primaryExt && (
                      <a
                        href={primaryExt.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        title={`打开 ${primaryExt.label}`}
                        className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--bg-input)]"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <span className="hidden sm:inline">{primaryExt.label}</span>
                        <ExternalLink className="h-2.5 w-2.5 opacity-70" />
                      </a>
                    )}
                  </div>
                );
              };

              return (
                <div
                  key={season}
                  className="grid grid-cols-1 items-center gap-2.5 px-5 py-2 md:grid-cols-[72px_1fr]"
                >
                  <div className="flex items-center gap-2 md:flex-col md:items-start md:gap-0">
                    <span className="font-mono text-[13px] font-extrabold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                      {season}
                    </span>
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {full ? '单赛段' : '双赛段'}
                    </span>
                  </div>

                  {full ? (
                    <div>{renderCell('全赛季', full)}</div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {renderCell('上半', split1)}
                      {renderCell('下半', split2)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 p-5 sm:grid-cols-2 lg:grid-cols-3">
            {titleRanking.map((item, idx) => {
              const primaryExt =
                item.resolved.externalLinks.find((l) => l.kind !== 'source') ||
                item.resolved.externalLinks[0];
              return (
                <div
                  key={item.key}
                  className="flex flex-col justify-between gap-2.5 rounded-2xl border p-3.5 transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    borderColor: item.count >= 2 ? 'var(--danger)' : 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-card)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="font-mono text-[11px] font-bold"
                          style={{ color: item.count >= 2 ? 'var(--danger)' : 'var(--text-muted)' }}
                        >
                          #{idx + 1}
                        </span>
                        <PlayerAvatar
                          name={item.displayName}
                          avatarUrl={avatarOf(item.resolved)}
                          aliases={aliasesOf(item.resolved)}
                          size="xs"
                          rounded="full"
                          className="h-6 w-6"
                        />
                        <PlayerNameAction
                          label={item.displayName}
                          resolved={item.resolved}
                          onOpenResolved={openResolved}
                          className="text-[13.5px] font-bold"
                        />
                        {item.resolved.localMatch && (
                          <span
                            className="shrink-0 rounded px-1 py-0 text-[10.5px] font-semibold"
                            style={{
                              backgroundColor: 'var(--accent-soft)',
                              color: 'var(--accent-text)',
                            }}
                          >
                            {item.resolved.localMatch.kind === 'dynamic' ? '精编' : '百科'}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {item.seasons.map((s) => (
                          <span
                            key={s.label}
                            className="rounded-md px-1.5 py-0.5 font-mono text-[11px]"
                            style={{
                              backgroundColor: 'var(--bg-input)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            {s.label}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <span
                        className="rounded-full px-2 py-0.5 font-mono text-[11px] font-extrabold tabular-nums"
                        style={{
                          backgroundColor: item.count >= 2 ? 'var(--danger-soft)' : 'var(--bg-input)',
                          color: item.count >= 2 ? 'var(--danger)' : 'var(--text-secondary)',
                        }}
                      >
                        ×{item.count}
                      </span>
                      {primaryExt && (
                        <a
                          href={primaryExt.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 text-[11px] hover:underline"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {primaryExt.label}
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
