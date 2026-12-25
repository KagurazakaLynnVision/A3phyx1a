import { loadView } from '../components/ui/loadView';
import { LiveStreamersBar } from '../components/LiveStreamersBar';
import { StreamerTrafficPanel } from '../components/StreamerTrafficPanel';
import { SocialPlatformLinks } from '../components/SocialPlatformLinks';
import { normalizeRegion } from '../data/regionCompliance';
import { RegionBadge } from '../components/RegionBadge';
import { QqDisplayTip } from '../components/QqDisplayTip';
import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Search,
  ExternalLink,
  Calendar,
  Mouse,
  Monitor,
  Keyboard,
  Headphones,
  Check,
  Database,
  Sparkles,
  Gamepad2,
  Eye,
  Radio,
  BookOpen,
  ArrowUpDown,
  RefreshCw,
  Trophy,
  Flame,
  Users,
} from 'lucide-react';
import { PLAYER_FOLLOWERS, compareByFollowers, formatFollowers, getPlayerFollowerInfo } from '../data/playerFollowers';
import { PREDATOR_DATA, formatPeriodLabel, getPredatorMeta } from '../data/predatorLeaders';
import {
  AlgsRegion,
  LiquipediaPlayerEntry,
  REGION_LABELS,
  REGION_ORDER,
  getFreshnessInfo,
  incrementPlayerVisitCount,
  liquipediaToPlayerProfile,
  loadLiquipediaDb,
  loadPlayerVisitCounts,
} from '../data/liquipediaPlayers';
import {
  BUILTIN_PLAYER_PRESETS,
  getBuiltinAvatarUrl,
  getM10sDisplayTip,
  PlayerPresetProfile,
  hasM10sMonitor,
} from '../data/playerPresets';
import { AppSettings, BiliLiveInfo, bridge } from '../lib/tauriBridge';
import {
  CalcSourcePlayer,
  calcCm360,
} from '../components/SensitivityCalculator';
import { PlayerAvatar } from '../components/PlayerAvatar';
import { PlayerCompareModal, getCompareKey } from '../components/PlayerCompareModal';
import { PlayerDetailModal, PlayerDetailTarget } from '../components/PlayerDetailModal';
import { TeamRosterModal, type TeamSelection } from '../components/TeamRosterModal';

declare const __ALGS_COUNT__: number;
const officialCount = __ALGS_COUNT__;
const AlgsDirectory = loadView(async () => (await import('../components/AlgsDirectory')).AlgsDirectory);

interface ProDatabasePageProps {
  activePlayerId: string;
  customStreamers: PlayerPresetProfile[];
  settings: AppSettings;
  dbRefreshVersion: number;
  lastDbRefreshAt: number;
  onRefreshAllDb: () => Promise<void>;
  refreshingAllDb: boolean;
  onPlayerDbMutated: () => void;
  onSelectAsReference: (profile: PlayerPresetProfile) => void;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
  initialPlayerJump?: string | null;
  onConsumeInitialPlayer?: () => void;
  onOpenSensitivityCalc?: (source: CalcSourcePlayer) => void;
}

function formatRelativeRefresh(ts: number): string {
  if (!ts) return '内置快照';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  return `${Math.floor(diffHour / 24)} 天前`;
}

const wikiText = new WeakMap<LiquipediaPlayerEntry, string>();

type SourceTab = 'dynamic' | 'wiki' | 'algs';
type SortMode = 'followers_cn' | 'followers_global' | 'visits' | 'updated' | 'edpi';

function getChampionMeta(p: PlayerPresetProfile) {
  const titles = p.honors?.titles ?? [];
  const winTitles = titles.filter(
    (t) => /冠军|1st/i.test(t.result) && !/亚军|2nd|季军|3rd/i.test(t.result)
  );
  const mvpCount = titles.filter((t) => /mvp/i.test(t.result)).length;
  const hasBestWin = Boolean(p.honors?.bestPlayoffs && /冠军/.test(p.honors.bestPlayoffs) && !/亚军/.test(p.honors.bestPlayoffs));
  const isChampion = winTitles.length > 0 || hasBestWin;
  if (!isChampion) return null;
  const count = Math.max(winTitles.length, 1);
  const headline = p.honors?.bestPlayoffs || `${winTitles[0].event} · ${winTitles[0].result}`;
  const badgeText =
    count > 1
      ? `${count}× ALGS 冠军${mvpCount > 0 ? ' · MVP' : ''}`
      : `ALGS 冠军${mvpCount > 0 ? ' · MVP' : ''}`;
  const pills = (winTitles.length > 0 ? winTitles : [{ event: headline, result: '冠军' }])
    .slice(0, 3)
    .map((t) => (t.event.length > 34 ? `${t.event.slice(0, 34)}…` : t.event));
  const watermark = count > 1 ? `${count}× CHAMPION` : 'WORLD CHAMPION';
  return { count, mvpCount, headline, badgeText, pills, watermark };
}

export function ProDatabasePage({
  activePlayerId,
  customStreamers,
  settings,
  dbRefreshVersion,
  lastDbRefreshAt,
  onRefreshAllDb,
  refreshingAllDb,
  onPlayerDbMutated,
  onSelectAsReference,
  onToast,
  initialPlayerJump,
  onConsumeInitialPlayer,
  onOpenSensitivityCalc,
}: ProDatabasePageProps) {
  const [sourceTab, setSourceTab] = useState<SourceTab>('dynamic');
  const [query, setQuery] = useState('');
  const dynamicQuery = sourceTab === 'dynamic' ? query : '';
  const wikiQuery = sourceTab === 'wiki' ? query : '';
  const [regionFilter, setRegionFilter] = useState<'all' | AlgsRegion>('all');
  const [teamFilter, setTeamFilter] = useState<string>('all');
  const [onlyFullHw, setOnlyFullHw] = useState(false);
  const [onlyRecent, setOnlyRecent] = useState(false);
  const [compareItems, setCompareItems] = useState<PlayerDetailTarget[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);

  const toggleCompare = (target: PlayerDetailTarget) => {
    const key = getCompareKey(target);
    setCompareItems((prev) => {
      if (prev.some((x) => getCompareKey(x) === key)) {
        return prev.filter((x) => getCompareKey(x) !== key);
      }
      if (prev.length >= 3) {
        onToast('横评对比最多同时选择 3 位选手', 'warning');
        return prev;
      }
      const name = target.kind === 'dynamic' ? target.profile.name : target.entry.name;
      onToast(`已将「${name}」加入横评对比（${prev.length + 1}/3）`, 'info');
      return [...prev, target];
    });
  };
  const [sortMode, setSortMode] = useState<SortMode>('followers_cn');
  const [visibleCount, setVisibleCount] = useState(30);
  const [visits, setVisits] = useState<Record<string, number>>(() => loadPlayerVisitCounts());
  const [myDpi] = useState<number>(() => {
    const saved = Number(localStorage.getItem('apex-studio-my-dpi'));
    return saved >= 50 && saved <= 32000 ? saved : 800;
  });
  const liquipediaDb = useMemo(() => loadLiquipediaDb(), [dbRefreshVersion]);
  const [selectedDetail, updateDetail] = useState<PlayerDetailTarget | null>(null);
  const [selectedTeam, setSelectedTeam] = useState<TeamSelection | null>(null);

  const openTeamModal = (teamName: string) => {
    updateDetail(null);
    setSelectedTeam({
      team: teamName,
      rank: 0,
      eventTitle: '战队档案 · 改名沿革与队员时间轴',
      eventUrl: `https://liquipedia.net/apexlegends/${encodeURIComponent(teamName.replace(/\s+/g, '_'))}`,
    });
  };

  const openPlayerByName = (name: string) => {
    const norm = name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
    const dyn = customStreamers.find(
      (p) =>
        p.name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '') === norm ||
        p.name.toLowerCase().includes(name.toLowerCase())
    );
    if (dyn) {
      recordVisit(dyn.id);
      updateDetail({ kind: 'dynamic', profile: dyn });
      return;
    }
    const wiki = liquipediaDb.players.find(
      (p) => p.name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '') === norm
    );
    if (wiki) {
      recordVisit(`lp_${wiki.id}`);
      updateDetail({ kind: 'wiki', entry: wiki });
    } else {
      onToast(`本地暂未收录 ${name} 的详细设置档案`, 'info');
    }
  };
  const [refreshingSingle, setRefreshingSingle] = useState(false);
  const [liveScope, setLiveScope] = useState<'all' | 'cn' | 'global'>('all');
  const [onlyLiveNow, setOnlyLiveNow] = useState(false);
  const [onlyChampions, setOnlyChampions] = useState(false);
  const [onlyPredator, setOnlyPredator] = useState(false);
  const [onlyCC, setOnlyCC] = useState(false);
  const [liveMap, setLiveMap] = useState<Record<string, BiliLiveInfo>>({});
  const [checkingLive, setCheckingLive] = useState(false);

  const biliUids = useMemo(() => {
    const set = new Set<string>();
    for (const p of [...BUILTIN_PLAYER_PRESETS, ...customStreamers]) {
      const uid = p.links?.bilibiliUid;
      if (uid && /^\d+$/.test(uid)) set.add(uid);
    }
    return Array.from(set);
  }, [customStreamers]);

  const handleCheckLive = async (silent = false) => {
    if (biliUids.length === 0) return;
    setCheckingLive(true);
    try {
      const map = await bridge.checkBilibiliLiveStatuses(biliUids, settings.workerUrl);
      if (Object.keys(map).length > 0) {
        setLiveMap(map);
        const liveCount = Object.values(map).filter((x) => x.liveStatus === 1).length;
        if (!silent) {
          onToast(`已更新 B 站直播间状态：当前 ${liveCount} 位正在直播`, 'success');
        }
      } else if (!silent) {
        onToast('当前浏览器预览受跨域限制；桌面客户端或配置 Cloudflare Worker 后可实时刷新开播状态', 'info');
      }
    } finally {
      setCheckingLive(false);
    }
  };

  useEffect(() => {
    void handleCheckLive(true);
  }, []);

  useEffect(() => {
    const name = initialPlayerJump?.trim();
    if (!name) return;
    const needle = name.toLowerCase();
    const dynList = [...customStreamers, ...BUILTIN_PLAYER_PRESETS];
    const dynMatch =
      dynList.find((p) => p.id.toLowerCase() === needle || p.name.toLowerCase() === needle ||
        p.name.split(' · ')[0].toLowerCase() === needle);
    if (dynMatch) {
      setSourceTab('dynamic');
      setSelectedDetail({ kind: 'dynamic', profile: dynMatch });
      setVisits(incrementPlayerVisitCount(dynMatch.id));
      onConsumeInitialPlayer?.();
      return;
    }
    const candidates = liquipediaDb.players.filter(p =>
      p.name.toLowerCase() === needle || p.wikiTitle.toLowerCase() === needle);
    const wikiMatch = candidates.find(p => p.wikiTitle === name) ??
      candidates.find(p => p.name === name) ?? (candidates.length === 1 ? candidates[0] : undefined);
    if (wikiMatch) {
      setSourceTab('wiki');
      setSelectedDetail({ kind: 'wiki', entry: wikiMatch });
      setVisits(incrementPlayerVisitCount(`lp_${wikiMatch.id}`));
      onConsumeInitialPlayer?.();
      return;
    }
    setSourceTab(candidates.length ? 'wiki' : 'algs');
    setQuery(name);
    onToast(`「${name}」未能唯一匹配，请核对搜索结果`, 'info');
    onConsumeInitialPlayer?.();
  }, [initialPlayerJump, customStreamers, liquipediaDb.players, onConsumeInitialPlayer, onToast]);

  const detailRequest = useRef(0);
  function setSelectedDetail(target: PlayerDetailTarget | null) {
    detailRequest.current++;
    setRefreshingSingle(false);
    updateDetail(target);
  }

  function openStreamerProfile(playerId: string) {
    const profile = [...customStreamers, ...BUILTIN_PLAYER_PRESETS].find(p => p.id === playerId);
    if (!profile) return;
    setSelectedDetail({ kind: 'dynamic', profile });
    setVisits(incrementPlayerVisitCount(profile.id));
  }

  const handleRefreshSingle = async (target: PlayerDetailTarget) => {
    const request = ++detailRequest.current;
    setRefreshingSingle(true);
    try {
      if (target.kind === 'wiki') {
        const res = await bridge.refreshSingleLiquipediaPlayer(target.entry);
        if (request !== detailRequest.current) return;
        if (res.ok) {
          setSelectedDetail({ kind: 'wiki', entry: res.entry });
          onPlayerDbMutated();
          onToast(
            res.changedFields.length > 0
              ? `已更新 ${res.entry.name}：${res.changedFields.join('、')}`
              : `${res.entry.name} 当前已是 Liquipedia 最新参数`,
            'success',
          );
        } else {
          onToast(`刷新 ${target.entry.name} 失败：${res.error ?? '网络错误'}`, 'warning');
        }
      } else {
        await onRefreshAllDb();
      }
    } finally {
      if (request === detailRequest.current) setRefreshingSingle(false);
    }
  };

  const recordVisit = (key: string) => {
    setVisits(incrementPlayerVisitCount(key));
  };

  // Source 1: Dynamic / Live-stream streamers (all 25 verified CN + Global streamers/pros + custom imports)
  const dynamicStreamers = useMemo(() => {
    const byId = new Map<string, PlayerPresetProfile>();
    for (const p of BUILTIN_PLAYER_PRESETS) byId.set(p.id, p);
    for (const p of customStreamers) {
      if (!p.id.startsWith('lp_')) byId.set(p.id, p);
    }
    const list = Array.from(byId.values());
    const q = dynamicQuery.trim().toLowerCase();
    const filtered = list.filter((p) => {
      if (liveScope === 'cn' && p.region !== 'CN' && p.region !== 'APAC-S') return false;
      if (liveScope === 'global' && (p.region === 'CN' || p.region === 'APAC-S')) return false;
      if (onlyLiveNow) {
        const uid = p.links?.bilibiliUid;
        if (!uid || liveMap[uid]?.liveStatus !== 1) return false;
      }
      if (onlyChampions && !getChampionMeta(p)) return false;
      if (onlyPredator && !getPredatorMeta(p.id, p.name, p.links?.twitch)) return false;
      if (onlyCC && !p.isCC) return false;
      if (!q) return true;
      const hay = [
        p.name,
        p.bio?.alternateIds?.join(' '),
        p.bio?.realName,
        p.bio?.romanizedName,
        normalizeRegion(p.bio?.nationality || p.region).displayLabel,
        p.tag,
        p.region,
        p.sourceLabel,
        p.links?.bilibiliLabel ?? '',
        p.peripherals?.mouse ?? '',
        p.peripherals?.skates ?? '',
        p.peripherals?.mousepad ?? '',
        p.peripherals?.keyboard ?? '',
        p.peripherals?.monitor ?? '',
        p.peripherals?.headset ?? '',
        p.peripherals?.controller ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
    if (sortMode === 'followers_cn' || sortMode === 'followers_global') {
      const scope = sortMode === 'followers_cn' ? 'cn' : 'global';
      return [...filtered].sort((a, b) => {
        const cmp = compareByFollowers(getPlayerFollowerInfo(a.id, a.name), getPlayerFollowerInfo(b.id, b.name), scope);
        if (cmp !== 0) return cmp;
        return (visits[b.id] || 0) - (visits[a.id] || 0);
      });
    }
    if (sortMode === 'visits') {
      return [...filtered].sort((a, b) => (visits[b.id] || 0) - (visits[a.id] || 0));
    }
    return [...filtered].sort((a, b) => (b.verifiedDate || '').localeCompare(a.verifiedDate || ''));
  }, [customStreamers, dynamicQuery, sortMode, visits, liveScope, onlyLiveNow, onlyChampions, onlyPredator, onlyCC, liveMap]);

  // Region counts for Liquipedia tab
  const regionCounts = useMemo(() => {
    const map: Record<string, number> = { all: liquipediaDb.players.length };
    for (const r of REGION_ORDER) map[r] = 0;
    for (const p of liquipediaDb.players) {
      map[p.region] = (map[p.region] || 0) + 1;
    }
    return map;
  }, [liquipediaDb]);

  // Team list scoped to currently selected region
  const teamOptions = useMemo(() => {
    const counts: Record<string, number> = {};
    let freeAgents = 0;
    for (const p of liquipediaDb.players) {
      if (regionFilter !== 'all' && p.region !== regionFilter) continue;
      if (!p.team) {
        freeAgents += 1;
      } else {
        counts[p.team] = (counts[p.team] || 0) + 1;
      }
    }
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { teams: sorted, freeAgents };
  }, [liquipediaDb, regionFilter]);

  // Source 2: Liquipedia Wiki players filtered by region / team / query & sorted
  const filteredWiki = useMemo(() => {
    if (sourceTab !== 'wiki') return [];
    const q = wikiQuery.trim().toLowerCase();
    const list = liquipediaDb.players.filter((p) => {
      if (regionFilter !== 'all' && p.region !== regionFilter) return false;
      if (teamFilter === '__free__' && p.team) return false;
      if (teamFilter !== 'all' && teamFilter !== '__free__' && p.team !== teamFilter) return false;
      if (onlyFullHw && !p.hasFullHardware) return false;
      if (onlyRecent) {
        const d = (p.lastUpdated || '').slice(0, 10);
        const cutoff = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
        if (!d || d < cutoff) return false;
      }
      if (!q) return true;
      const cached = wikiText.get(p);
      if (cached !== undefined) return cached.includes(q);
      const country = normalizeRegion(p.country);
      const hay = [
        p.name, p.wikiTitle, p.bio?.realName, p.bio?.romanizedName, p.bio?.alternateIds?.join(' '),
        p.bio?.teamHistory?.map(h=>h.team).join(' '), p.bio?.input, p.bio?.status,
        p.team,
        country.displayLabel,
        country.labelCn,
        country.code,
        p.country,
        p.region,
        p.peripherals.mouse,
        p.peripherals.mousepad,
        p.peripherals.keyboard,
        p.peripherals.monitor,
        p.peripherals.headset,
        p.peripherals.controller,
      ]
        .join(' ')
        .toLowerCase();
      wikiText.set(p, hay);
      return hay.includes(q);
    });

    const sorted = [...list].sort((a, b) => {
      if (sortMode === 'followers_cn' || sortMode === 'followers_global') {
        const scope = sortMode === 'followers_cn' ? 'cn' : 'global';
        const cmp = compareByFollowers(getPlayerFollowerInfo(a.id, a.name), getPlayerFollowerInfo(b.id, b.name), scope);
        if (cmp !== 0) return cmp;
        const vDiff = (visits[`lp_${b.id}`] || 0) - (visits[`lp_${a.id}`] || 0);
        if (vDiff !== 0) return vDiff;
        return (b.lastUpdated || '').localeCompare(a.lastUpdated || '');
      }
      if (sortMode === 'visits') {
        const diff = (visits[`lp_${b.id}`] || 0) - (visits[`lp_${a.id}`] || 0);
        if (diff !== 0) return diff;
        return (b.lastUpdated || '').localeCompare(a.lastUpdated || '');
      }
      if (sortMode === 'edpi') {
        const ea = parseFloat(a.edpi) || 999999;
        const eb = parseFloat(b.edpi) || 999999;
        return ea - eb;
      }
      const d = (b.lastUpdated || '').localeCompare(a.lastUpdated || '');
      if (d !== 0) return d;
      return (b.hasFullHardware ? 1 : 0) - (a.hasFullHardware ? 1 : 0);
    });
    return sorted;
  }, [liquipediaDb, sourceTab, wikiQuery, regionFilter, teamFilter, onlyFullHw, onlyRecent, sortMode, visits]);

  const visibleWiki = filteredWiki.slice(0, visibleCount);

  const handleUseWikiEntry = (entry: LiquipediaPlayerEntry) => {
    const visitKey = `lp_${entry.id}`;
    recordVisit(visitKey);
    const profile = liquipediaToPlayerProfile(entry);
    onSelectAsReference(profile);
    onToast(`已将 ${entry.name} 设为当前参考（已累计访问 ${(visits[visitKey] || 0) + 1} 次）`, 'success');
  };

  const handleUseDynamicEntry = (profile: PlayerPresetProfile) => {
    recordVisit(profile.id);
    onSelectAsReference(profile);
    onToast(`已将 ${profile.name} 设为当前参考`, 'success');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              主播与职业选手数据库
            </h1>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              <Database className="h-3 w-3" />
              ALGS {officialCount.toLocaleString()} 个 ID · 百科 {liquipediaDb.total} 位
            </span>
          </div>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            ALGS 名单按官方 ID 汇总，百科含转任教练等人员。各来源有重叠，人数不相加。百科档案快照 2026-12-23（设置库更新于
            <span className="font-mono">{liquipediaDb.fetchedAt.slice(0, 10)}</span>）。
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <button
            type="button"
            onClick={() => onRefreshAllDb()}
            disabled={refreshingAllDb}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90 disabled:opacity-65"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshingAllDb ? 'animate-spin' : ''}`} />
            {refreshingAllDb ? '正在刷新选手库…' : '刷新选手设置'}
          </button>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            上次刷新：{formatRelativeRefresh(lastDbRefreshAt)} ·{' '}
            {settings.autoRefreshIntervalHours > 0
              ? `每 ${settings.autoRefreshIntervalHours}h 自动检查`
              : '仅手动刷新'}
          </span>
        </div>
      </div>

      <LiveStreamersBar
        liveMap={liveMap}
        refreshingBili={checkingLive}
        onRefreshBili={() => void handleCheckLive(false)}
        onOpenProfile={openStreamerProfile}
      />
      <StreamerTrafficPanel />

      {/* Player sources */}
      <div className="gemini-surface flex flex-wrap items-center justify-between gap-3 rounded-3xl p-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'dynamic', label: '动态 / 直播间', count: dynamicStreamers.length, icon: Radio },
              { id: 'algs', label: 'ALGS 官方名单', count: officialCount, icon: Database },
              { id: 'wiki', label: '液体百科 (Liquipedia)', count: liquipediaDb.total, icon: BookOpen },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = sourceTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setSourceTab(tab.id);
                  setVisibleCount(30);
                }}
                className="relative inline-flex cursor-pointer items-center gap-2 rounded-2xl px-4 py-2 text-xs font-semibold transition-colors"
                style={{ color: active ? 'var(--accent-text)' : 'var(--text-secondary)' }}
              >
                {active && (
                  <motion.span
                    layoutId="prodb-source-tab"
                    transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                    className="absolute inset-0 rounded-2xl"
                    style={{ backgroundColor: 'var(--accent-soft)' }}
                  />
                )}
                <Icon className="relative z-10 h-3.5 w-3.5" />
                <span className="relative z-10">{tab.label}</span>
                <span className="relative z-10 font-mono text-[10.5px] opacity-75">({tab.count})</span>
              </button>
            );
          })}
        </div>

        {sourceTab !== 'algs' && <>
        <div className="flex items-center gap-1.5 pr-2 text-xs" style={{ color: 'var(--text-muted)' }}>
          <ArrowUpDown className="h-3.5 w-3.5" />
          <select
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
            aria-label="排序方式"
            className="cursor-pointer rounded-xl border px-2.5 py-1.5 text-xs font-medium outline-none focus:border-[var(--accent)]"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <option value="followers_cn">按粉丝排序（国内优先）</option>
            <option value="followers_global">按粉丝排序（全球总榜）</option>
            <option value="visits">按被访问次数（高→低）</option>
            <option value="updated">按最新更新日期</option>
            {sourceTab === 'wiki' && <option value="edpi">按 eDPI（低→高）</option>}
          </select>
        </div>
        </>}
      </div>

      {sourceTab === 'algs' ? <AlgsDirectory query={query} setQuery={setQuery} onWiki={name => {
        setQuery(name); setRegionFilter('all'); setTeamFilter('all'); setOnlyFullHw(false); setSourceTab('wiki'); setVisibleCount(30);
      }}/> : (
      <div className="gemini-surface space-y-3 rounded-3xl p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 opacity-50" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleCount(30);
              }}
              placeholder={
                sourceTab === 'dynamic'
                  ? '搜索动态/直播间主播、鼠标、键盘、显示器…'
                  : '搜索选手 ID、战队、国家、鼠标、鼠标垫、显示器…'
              }
              className="w-full rounded-2xl border py-2.5 pl-10 pr-4 text-xs outline-none focus:border-[var(--accent)]"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          {sourceTab === 'wiki' && (
            <>
              <select
                value={teamFilter}
                onChange={(e) => {
                  setTeamFilter(e.target.value);
                  setVisibleCount(30);
                }}
                aria-label="按战队筛选"
                className="max-w-[220px] cursor-pointer rounded-2xl border px-3 py-2.5 text-xs font-medium outline-none focus:border-[var(--accent)]"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="all">全部战队 ({filteredWiki.length})</option>
                <option value="__free__">战队未标注 ({teamOptions.freeAgents})</option>
                {teamOptions.teams.map(([team, count]) => (
                  <option key={team} value={team}>
                    {team} ({count}人)
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => {
                  setOnlyFullHw((v) => !v);
                  setVisibleCount(30);
                }}
                className="cursor-pointer rounded-2xl border px-3.5 py-2.5 text-xs font-medium transition-colors"
                style={{
                  borderColor: onlyFullHw ? 'var(--success)' : 'var(--border-subtle)',
                  backgroundColor: onlyFullHw ? 'var(--success-soft)' : 'var(--bg-card)',
                  color: onlyFullHw ? 'var(--success)' : 'var(--text-secondary)',
                }}
              >
                仅看含外设详情
              </button>
              <button
                type="button"
                onClick={() => {
                  setOnlyRecent((v) => !v);
                  setVisibleCount(30);
                }}
                className="cursor-pointer rounded-2xl border px-3.5 py-2.5 text-xs font-medium transition-colors"
                style={{
                  borderColor: onlyRecent ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: onlyRecent ? 'var(--accent-soft)' : 'var(--bg-card)',
                  color: onlyRecent ? 'var(--accent-text)' : 'var(--text-secondary)',
                }}
              >
                只看近一年更新
              </button>
            </>
          )}
        </div>

        {/* Region pills (wiki tab only) */}
        {sourceTab === 'wiki' && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setRegionFilter('all');
                setTeamFilter('all');
                setVisibleCount(30);
              }}
              className="cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-all"
              style={{
                borderColor: regionFilter === 'all' ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: regionFilter === 'all' ? 'var(--accent-soft)' : 'var(--bg-card)',
                color: regionFilter === 'all' ? 'var(--accent-text)' : 'var(--text-secondary)',
              }}
            >
              全部赛区 ({regionCounts.all})
            </button>
            {REGION_ORDER.map((r) => {
              const active = regionFilter === r;
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setRegionFilter(r);
                    setTeamFilter('all');
                    setVisibleCount(30);
                  }}
                  className="cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-all"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                    color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                  }}
                >
                  {REGION_LABELS[r]} ({regionCounts[r] || 0})
                </button>
              );
            })}
          </div>
        )}
      </div>

      )}
      {/* ===== TAB 1: 动态 / 直播间 ===== */}
      {sourceTab === 'dynamic' && (
        <div className="space-y-4">
          {/* Scope & Live status toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: '全部海内外' },
                  { id: 'cn', label: '国内 / APAC-S' },
                  { id: 'global', label: '海外 (NA / EMEA / APAC-N)' },
                ] as const
              ).map((opt) => {
                const active = liveScope === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLiveScope(opt.id)}
                    className="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-medium transition-colors"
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
                onClick={() => setOnlyLiveNow((v) => !v)}
                className="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-medium transition-colors"
                style={{
                  borderColor: onlyLiveNow ? 'var(--success)' : 'var(--border-subtle)',
                  backgroundColor: onlyLiveNow ? 'var(--success-soft)' : 'var(--bg-card)',
                  color: onlyLiveNow ? 'var(--success)' : 'var(--text-secondary)',
                }}
              >
                仅看直播中
              </button>
              <button
                type="button"
                onClick={() => setOnlyChampions((v) => !v)}
                className="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-medium transition-colors"
                style={{
                  borderColor: onlyChampions ? 'rgba(245, 158, 11, 0.7)' : 'var(--border-subtle)',
                  backgroundColor: onlyChampions ? 'rgba(251, 191, 36, 0.16)' : 'var(--bg-card)',
                  color: onlyChampions ? '#d97706' : 'var(--text-secondary)',
                }}
              >
                <Trophy className="mr-1 inline h-3 w-3" />
                仅看世界冠军
              </button>
              <button
                type="button"
                onClick={() => setOnlyPredator((v) => !v)}
                className="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-medium transition-colors"
                style={{
                  borderColor: onlyPredator ? 'rgba(239, 68, 68, 0.72)' : 'var(--border-subtle)',
                  backgroundColor: onlyPredator ? 'rgba(239, 68, 68, 0.16)' : 'var(--bg-card)',
                  color: onlyPredator ? '#ef4444' : 'var(--text-secondary)',
                }}
              >
                <Flame className="mr-1 inline h-3 w-3" />
                仅看世一猎/猎杀榜
              </button>
              <button
                type="button"
                onClick={() => setOnlyCC((v) => !v)}
                className="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-medium transition-colors"
                style={{
                  borderColor: onlyCC ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: onlyCC ? 'var(--accent-soft)' : 'var(--bg-card)',
                  color: onlyCC ? 'var(--accent-text)' : 'var(--text-secondary)',
                }}
              >
                仅看 CC
              </button>
            </div>
            <button
              type="button"
              onClick={() => void handleCheckLive(false)}
              disabled={checkingLive}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium hover:bg-[var(--bg-hover)] disabled:opacity-60"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
            >
              <RefreshCw className={`h-3 w-3 ${checkingLive ? 'animate-spin' : ''}`} />
              {checkingLive ? '检测中…' : '刷新开播状态'}
            </button>
            {PREDATOR_DATA.liveTop[0] && (
              <a
                href={PREDATOR_DATA.liveTop[0].url || PREDATOR_DATA.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85"
                style={{
                  borderColor: 'rgba(239, 68, 68, 0.45)',
                  backgroundColor: 'rgba(239, 68, 68, 0.12)',
                  color: '#ef4444',
                }}
                title={`数据更新：${PREDATOR_DATA.updatedAt}（按赛季上/下半独立记录）`}
              >
                <Flame className="h-3 w-3" />
                实时 {formatPeriodLabel(PREDATOR_DATA.currentSeason, PREDATOR_DATA.currentSplit)} #1：{PREDATOR_DATA.liveTop[0].name}
                <span className="font-mono opacity-80">{PREDATOR_DATA.liveTop[0].rp.toLocaleString()} RP</span>
              </a>
            )}
          </div>

          {dynamicStreamers.length === 0 && (
            <div className="gemini-surface rounded-3xl p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              当前筛选条件下暂无主播（若开启了「仅看直播中」，请先点击「刷新开播状态」或在桌面端查看实时状态）。
            </div>
          )}

          {dynamicStreamers.map((p) => {
            const isSelected = activePlayerId === p.id;
            const vc = visits[p.id] || 0;
            const liveInfo = p.links?.bilibiliUid ? liveMap[p.links.bilibiliUid] : undefined;
            const champ = getChampionMeta(p);
            const pred = getPredatorMeta(p.id, p.name, p.links?.twitch);
            const isHeroChamp = Boolean(champ && p.photoUrl);
            const isPredHero = !champ && Boolean(pred);
            const isDarkHero = isHeroChamp || isPredHero;
            const photoSrc = p.photoUrl
              ? /^https?:\/\//i.test(p.photoUrl)
                ? p.photoUrl
                : `${import.meta.env.BASE_URL}${p.photoUrl}`
              : undefined;
            return (
              <div
                key={p.id}
                onClick={() => {
                  recordVisit(p.id);
                  setSelectedDetail({ kind: 'dynamic', profile: p });
                }}
                className={`group streamer-card gemini-surface gemini-surface-interactive relative cursor-pointer overflow-hidden rounded-3xl border p-5 ${
                  isHeroChamp ? 'champion-hero-card text-white' : isPredHero ? 'predator-hero-card text-white' : ''
                }`}
                style={{
                  borderColor: isSelected
                    ? 'var(--accent)'
                    : isHeroChamp
                      ? 'rgba(245, 196, 81, 0.52)'
                      : isPredHero
                        ? 'rgba(239, 68, 68, 0.58)'
                        : 'var(--border-subtle)',
                  boxShadow: isSelected
                    ? '0 0 0 1px var(--accent), var(--shadow-card)'
                    : isHeroChamp
                      ? '0 14px 36px -14px rgba(180, 125, 18, 0.34), inset 0 1px 0 rgba(255, 232, 163, 0.48)'
                      : isPredHero
                        ? '0 14px 36px -14px rgba(220, 38, 38, 0.38), inset 0 1px 0 rgba(252, 165, 165, 0.4)'
                        : undefined,
                  ...(isDarkHero
                    ? ({
                        '--bg-card-subtle': isPredHero ? 'rgba(32, 12, 14, 0.62)' : 'rgba(15, 23, 32, 0.58)',
                        '--bg-card': isPredHero ? 'rgba(32, 12, 14, 0.56)' : 'rgba(15, 23, 32, 0.52)',
                        '--border-subtle': isPredHero ? 'rgba(252, 165, 165, 0.18)' : 'rgba(255, 255, 255, 0.14)',
                        '--text-primary': '#f8fafc',
                        '--text-secondary': 'rgba(241, 245, 249, 0.92)',
                        '--text-muted': 'rgba(226, 203, 206, 0.82)',
                        '--accent-text': isPredHero ? '#fca5a5' : '#6ee7b7',
                      } as React.CSSProperties)
                    : {}),
                }}
              >
                {isPredHero && (
                  <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                    {photoSrc && (
                      <img
                        src={photoSrc}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover object-[78%_18%] transition-transform duration-700 ease-out group-hover:scale-[1.045]"
                      />
                    )}
                    <div
                      className="absolute inset-0"
                      style={{
                        background: photoSrc
                          ? 'linear-gradient(96deg, rgba(24,8,10,0.95) 0%, rgba(28,10,12,0.88) 48%, rgba(45,12,16,0.52) 76%, rgba(69,10,10,0.28) 100%)'
                          : 'linear-gradient(125deg, #1b0a0d 0%, #2d0d12 56%, #450a0a 100%)',
                      }}
                    />
                    <div
                      className="absolute inset-0"
                      style={{
                        background:
                          'radial-gradient(520px circle at 90% 14%, rgba(239,68,68,0.32), transparent 58%)',
                      }}
                    />
                    {pred && (
                      <div className="absolute bottom-3.5 right-4 hidden select-none text-right lg:block">
                        <div className="font-mono text-[10px] font-bold tracking-[0.24em] text-red-200/85 drop-shadow">
                          {pred.isLiveOne || pred.isHistoricalOne ? 'APEX PREDATOR #1' : `PREDATOR #${pred.liveRank}`}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] font-semibold text-white/80 drop-shadow">
                          {pred.shortLabel}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {isHeroChamp && photoSrc && (
                  <>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0"
                    >
                      <img
                        src={photoSrc}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover object-[78%_18%] transition-transform duration-700 ease-out group-hover:scale-[1.045]"
                      />
                      <div
                        className="absolute inset-0"
                        style={{
                          background:
                            'linear-gradient(96deg, rgba(10,14,19,0.95) 0%, rgba(10,14,19,0.86) 46%, rgba(12,18,26,0.44) 74%, rgba(12,18,26,0.16) 100%)',
                        }}
                      />
                      <div
                        className="absolute inset-0"
                        style={{
                          background:
                            'radial-gradient(560px circle at 90% 12%, rgba(251,191,36,0.24), transparent 56%)',
                        }}
                      />
                      {champ && (
                        <div className="absolute bottom-3.5 right-4 hidden select-none text-right lg:block">
                          <div className="font-mono text-[10px] font-bold tracking-[0.26em] text-amber-200/80 drop-shadow">
                            {champ.watermark}
                          </div>
                          {p.bio?.team && (
                            <div className="mt-0.5 font-mono text-[11px] font-semibold text-white/85 drop-shadow">
                              {p.bio.team}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </>
                )}

                <div className={`relative z-10 ${isDarkHero ? 'lg:pr-[24%]' : ''}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className={isHeroChamp ? 'rounded-2xl p-0.5 ring-2 ring-amber-300/80 shadow-[0_0_16px_rgba(251,191,36,0.45)]' : isPredHero ? 'rounded-2xl p-0.5 ring-2 ring-red-400/85 shadow-[0_0_16px_rgba(239,68,68,0.5)]' : ''}>
                        <PlayerAvatar name={p.name} region={p.region} avatarUrl={p.avatarUrl} />
                      </div>
                      <h2
                        className={isDarkHero ? 'text-lg font-bold tracking-tight' : 'text-base font-semibold'}
                        style={{ color: isDarkHero ? '#ffffff' : 'var(--text-primary)' }}
                      >
                        {p.name}
                      </h2>
                      {champ && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold tracking-wide"
                          style={{
                            borderColor: 'rgba(251, 191, 36, 0.55)',
                            background: 'linear-gradient(135deg, rgba(251,191,36,0.28), rgba(217,119,6,0.22))',
                            color: '#fde68a',
                          }}
                        >
                          <Trophy className="h-3 w-3 text-amber-300" />
                          {champ.badgeText}
                        </span>
                      )}
                      {pred && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold tracking-wide"
                          style={{
                            borderColor: 'rgba(248, 113, 113, 0.65)',
                            background: 'linear-gradient(135deg, rgba(220,38,38,0.34), rgba(153,27,27,0.3))',
                            color: '#fecaca',
                          }}
                          title={`来源：${pred.sourceUrl}`}
                        >
                          <Flame className="h-3 w-3 text-red-300" />
                          {pred.badgeLabel}
                        </span>
                      )}
                      <span
                        className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                      >
                        {p.tag}
                      </span>
                      {liveInfo && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                          style={{
                            backgroundColor:
                              liveInfo.liveStatus === 1
                                ? 'var(--success-soft)'
                                : liveInfo.liveStatus === 2
                                  ? 'var(--warning-soft)'
                                  : isDarkHero
                                    ? 'rgba(255,255,255,0.12)'
                                    : 'var(--bg-card-subtle)',
                            color:
                              liveInfo.liveStatus === 1
                                ? isDarkHero ? '#6ee7b7' : 'var(--success)'
                                : liveInfo.liveStatus === 2
                                  ? isDarkHero ? '#fde68a' : 'var(--warning)'
                                  : isDarkHero
                                    ? 'rgba(255,255,255,0.72)'
                                    : 'var(--text-muted)',
                          }}
                          title={liveInfo.title || undefined}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${liveInfo.liveStatus === 1 ? 'animate-pulse' : ''}`}
                            style={{
                              backgroundColor:
                                liveInfo.liveStatus === 1
                                  ? 'var(--success)'
                                  : liveInfo.liveStatus === 2
                                    ? 'var(--warning)'
                                    : 'var(--text-muted)',
                            }}
                          />
                          {liveInfo.liveStatus === 1
                            ? `直播中${liveInfo.title ? ` · ${liveInfo.title.slice(0, 14)}` : ''}`
                            : liveInfo.liveStatus === 2
                              ? '轮播中'
                              : '未开播'}
                        </span>
                      )}
                      {(() => {
                        const fresh = getFreshnessInfo(p.verifiedDate);
                        return (
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10.5px]"
                            style={{
                              backgroundColor: isDarkHero
                                ? 'rgba(255,255,255,0.12)'
                                : fresh.tone === 'fresh'
                                  ? 'var(--success-soft)'
                                  : fresh.tone === 'stale'
                                    ? 'var(--warning-soft, rgba(245, 158, 11, 0.14))'
                                    : 'var(--bg-card-subtle)',
                              color: isDarkHero
                                ? 'rgba(255,255,255,0.82)'
                                : fresh.tone === 'fresh'
                                  ? 'var(--success)'
                                  : fresh.tone === 'stale'
                                    ? 'var(--warning, #d97706)'
                                    : 'var(--text-secondary)',
                            }}
                          >
                            <Calendar className="h-3 w-3" /> {fresh.label} · {p.verifiedDate}
                          </span>
                        );
                      })()}
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10.5px]"
                        style={{
                          backgroundColor: isDarkHero ? 'rgba(255,255,255,0.12)' : 'var(--bg-card-subtle)',
                          color: isDarkHero ? 'rgba(255,255,255,0.75)' : 'var(--text-muted)',
                        }}
                      >
                        <Eye className="h-3 w-3" /> 访问 {vc} 次
                      </span>
                      {PLAYER_FOLLOWERS[p.id] && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10.5px]"
                          style={{
                            backgroundColor: isDarkHero ? 'rgba(255,255,255,0.14)' : 'var(--accent-soft)',
                            color: isDarkHero ? '#f8fafc' : 'var(--accent-text)',
                          }}
                          title={`${PLAYER_FOLLOWERS[p.id].platform} 公开粉丝数快照（${PLAYER_FOLLOWERS[p.id].date}）`}
                        >
                          <Users className="h-3 w-3" /> {formatFollowers(PLAYER_FOLLOWERS[p.id].count)} · {PLAYER_FOLLOWERS[p.id].platform}
                        </span>
                      )}
                    </div>
                    {champ && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {champ.pills.map((title) => (
                          <span
                            key={title}
                            className="inline-flex items-center gap-1 rounded-full border border-amber-300/35 bg-amber-400/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-100 backdrop-blur-sm"
                          >
                            🏆 {title}
                          </span>
                        ))}
                      </div>
                    )}
                    <p
                      className="mt-1 text-xs"
                      style={{ color: isDarkHero ? 'rgba(226,232,240,0.78)' : 'var(--text-muted)' }}
                    >
                      来源：{p.sourceLabel} · 点击卡片查看全部已知设置与外设
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {p.sourceUrl && (
                      <a
                        href={p.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => {
                          e.stopPropagation();
                          recordVisit(p.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                      >
                        原来源 <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleUseDynamicEntry(p);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-white"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      {isSelected && <Check className="h-3.5 w-3.5" />}
                      {isSelected ? '当前参考' : '设为当前参考'}
                    </button>
                  </div>
                </div>

                {(p.sensitivityMeta || p.autoApply.resolutionLabel || p.autoApply.fov > 0) && (
                  <div className="mt-3 flex flex-wrap gap-1.5 font-mono text-[11px]">
                    {p.sensitivityMeta?.dpi && (
                      <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>
                        DPI {p.sensitivityMeta.dpi}
                      </span>
                    )}
                    {p.sensitivityMeta?.sens !== undefined && (
                      <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>
                        Sens {p.sensitivityMeta.sens}
                      </span>
                    )}
                    {p.sensitivityMeta?.edpi && (
                      <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
                        eDPI {p.sensitivityMeta.edpi}
                      </span>
                    )}
                    {p.sensitivityMeta?.ads && (
                      <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
                        ADS {p.sensitivityMeta.ads}
                      </span>
                    )}
                    {p.autoApply.fov > 0 && (
                      <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
                        FOV {p.autoApply.fov}
                      </span>
                    )}
                    {p.autoApply.resolutionLabel && (
                      <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}>
                        {p.autoApply.resolutionLabel}
                      </span>
                    )}
                  </div>
                )}

                {p.peripherals && (
                  <div className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2 lg:grid-cols-3">
                    {p.peripherals.mouse && (
                      <div className="flex items-center gap-2 rounded-2xl px-3 py-2" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                        <Mouse className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                        <span className="break-words">{p.peripherals.mouse}</span>
                      </div>
                    )}
                    {p.peripherals.skates && (
                      <div className="flex items-center gap-2 rounded-2xl px-3 py-2" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                        <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                        <span className="break-words">脚贴：{p.peripherals.skates}</span>
                      </div>
                    )}
                    {p.peripherals.keyboard && (
                      <div className="flex items-center gap-2 rounded-2xl px-3 py-2" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                        <Keyboard className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                        <span className="break-words">{p.peripherals.keyboard}</span>
                      </div>
                    )}
                    {p.peripherals.monitor && (
                      <div className="flex items-center gap-2 rounded-2xl px-3 py-2" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                        <Monitor className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                        <span className="break-words">{p.peripherals.monitor}</span>
                      </div>
                    )}
                    {p.peripherals.headset && (
                      <div className="flex items-center gap-2 rounded-2xl px-3 py-2 sm:col-span-2" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                        <Headphones className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                        <span className="break-words">{p.peripherals.headset}</span>
                      </div>
                    )}
                    {p.peripherals.controller && (
                      <div className="flex items-center gap-2 rounded-2xl px-3 py-2" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                        <Gamepad2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                        <span className="break-words">{p.peripherals.controller}</span>
                      </div>
                    )}
                    {p.peripherals.mousepad && (
                      <div className="flex items-center gap-2 rounded-2xl px-3 py-2" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                        <span className="shrink-0 text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>垫:</span>
                        <span className="break-words">{p.peripherals.mousepad}</span>
                      </div>
                    )}
                  </div>
                )}

                <QqDisplayTip playerId={p.id} />
                {hasM10sMonitor(p.peripherals?.monitor) && (() => {
                    const m10sTip = getM10sDisplayTip(p.id);
                    return (
                      <div
                        className="mt-3 rounded-2xl border px-3.5 py-2.5 text-[11px] leading-relaxed"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          borderColor: 'color-mix(in srgb, var(--accent) 25%, transparent)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold" style={{ color: 'var(--accent-text)' }}>
                            {m10sTip.title}
                          </span>
                          <a
                            href={m10sTip.downloadUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10.5px] font-semibold transition-opacity hover:opacity-85"
                            style={{ backgroundColor: 'var(--bg-card)', color: 'var(--accent-text)' }}
                          >
                            {m10sTip.downloadLabel}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                        {m10sTip.items && m10sTip.items.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {m10sTip.items.map((item) => (
                              <span
                                key={item}
                                className="rounded-lg px-2 py-0.5 text-[10.5px] font-medium"
                                style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
                              >
                                {item}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="mt-1.5 opacity-85" style={{ color: 'var(--text-muted)' }}>
                          {m10sTip.note}
                        </div>
                      </div>
                    );
                  })()}

                <SocialPlatformLinks
                  links={p.links}
                  isLive={liveInfo?.liveStatus === 1}
                  onVisit={() => recordVisit(p.id)}
                  variant={isDarkHero ? 'champion' : 'default'}
                />
                </div>
              </div>
            );
          })}

          <div
            className="rounded-3xl border border-dashed p-5 text-center text-xs leading-relaxed"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}
          >
            想添加其他国内主播（直播间滚动文字、无公开接口）？<br />
            可将整理好的 <code className="font-mono">.json</code> 在「设置与动态同步 → 社区主播预设导入/导出」中导入，或截图发给我帮你录入预设库。
          </div>
        </div>
      )}

      {/* ===== TAB 2: 液体百科 (Liquipedia) ===== */}
      {sourceTab === 'wiki' && (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {visibleWiki.map((p) => {
              const visitKey = `lp_${p.id}`;
              const vc = visits[visitKey] || 0;
              const isSelected = activePlayerId === visitKey;
              return (
                <div
                  key={`${p.id}-${p.name}`}
                  onClick={() => {
                    recordVisit(visitKey);
                    setSelectedDetail({ kind: 'wiki', entry: p });
                  }}
                  className="wiki-card gemini-surface gemini-surface-interactive flex cursor-pointer flex-col justify-between rounded-3xl p-4"
                  style={{ borderColor: isSelected ? 'var(--accent)' : 'var(--border-subtle)' }}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <PlayerAvatar name={p.name} region={p.region} avatarUrl={p.photoUrl || getBuiltinAvatarUrl(p.id)} size="sm" />
                          <span className="truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {p.name}
                          </span>
                          <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                            style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
                          >
                            {p.region}
                          </span>
                          {p.team && (
                            <span
                              className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                            >
                              {p.team}
                            </span>
                          )}
                          {p.former && <span className="text-[10px] text-[var(--text-muted)]">工作人员分类</span>}
                          {p.hasFullHardware && (
                            <span
                              className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                              style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                            >
                              外设详情
                            </span>
                          )}
                          {(() => {
                            const pred = getPredatorMeta(p.id, p.name);
                            if (!pred) return null;
                            return (
                              <span
                                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold"
                                style={{
                                  borderColor: 'rgba(239, 68, 68, 0.5)',
                                  backgroundColor: 'rgba(239, 68, 68, 0.14)',
                                  color: '#ef4444',
                                }}
                                title={pred.badgeLabel}
                              >
                                <Flame className="h-2.5 w-2.5" />
                                {pred.shortLabel}
                              </span>
                            );
                          })()}
                          {(() => {
                            const f = getPlayerFollowerInfo(p.id, p.name);
                            if (!f) return null;
                            return (
                              <span
                                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px]"
                                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                                title={`${f.platform} 公开粉丝数快照（${f.date}）`}
                              >
                                <Users className="h-2.5 w-2.5" />
                                {formatFollowers(f.count)} · {f.platform}
                              </span>
                            );
                          })()}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          {p.bio?.status && <span>{p.bio.status} · {p.bio.teamHistory?.length ?? 0} 段履历</span>}
                          {p.lastUpdated && (() => {
                            const fresh = getFreshnessInfo(p.lastUpdated);
                            return (
                              <span
                                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px]"
                                style={{
                                  backgroundColor:
                                    fresh.tone === 'stale'
                                      ? 'rgba(245, 158, 11, 0.14)'
                                      : fresh.tone === 'fresh'
                                        ? 'var(--success-soft)'
                                        : 'transparent',
                                  color:
                                    fresh.tone === 'stale'
                                      ? '#d97706'
                                      : fresh.tone === 'fresh'
                                        ? 'var(--success)'
                                        : 'var(--text-muted)',
                                }}
                              >
                                <Calendar className="h-3 w-3" />
                                {p.lastUpdated || '未标注'}
                                {fresh.tone === 'stale' ? ' · 建议刷新' : ''}
                              </span>
                            );
                          })()}
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Eye className="h-3 w-3" />
                            访问 {vc} 次
                          </span>
                          <RegionBadge raw={p.country} compact />
                        </div>
                      </div>

                      <a
                        href={p.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => {
                          e.stopPropagation();
                          recordVisit(visitKey);
                        }}
                        className="shrink-0 rounded-xl p-1.5 transition-colors hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-muted)' }}
                        title="查看 Liquipedia 原页"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>

                    {(p.dpi || p.sensitivity) && (
                      <div className="mt-3 space-y-1.5">
                        <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                          {p.dpi && (
                            <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>
                              DPI {p.dpi}
                            </span>
                          )}
                          {p.sensitivity && (
                            <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>
                              Sens {p.sensitivity}
                            </span>
                          )}
                          {p.edpi && (
                            <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
                              eDPI {p.edpi}
                            </span>
                          )}
                          {p.ads && (
                            <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
                              ADS {p.ads}
                            </span>
                          )}
                          {p.pollingRate && (
                            <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}>
                              {p.pollingRate}
                            </span>
                          )}
                        </div>
                        {Number(p.dpi) > 0 && Number(p.sensitivity) > 0 && (() => {
                          const pDpi = Number(p.dpi);
                          const pSens = Number(p.sensitivity);
                          const converted = (pDpi * pSens) / Math.max(1, myDpi);
                          const cm = calcCm360(pDpi, pSens);
                          return (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                recordVisit(visitKey);
                                onOpenSensitivityCalc?.({ name: p.name, dpi: pDpi, sens: pSens });
                                onToast(`已将 ${p.name} 载入「神秘小工具 → 灵敏度换算」`, 'info');
                              }}
                              className="cursor-pointer rounded-lg px-2 py-0.5 font-mono text-[10.5px] transition-opacity hover:opacity-85"
                              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                              title="点击前往「神秘小工具 → 灵敏度换算」"
                            >
                              按 {myDpi} DPI 换算：填 {converted.toFixed(3)} · {cm.toFixed(1)} cm/360°
                            </button>
                          );
                        })()}
                      </div>
                    )}

                    <div className="mt-3 space-y-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {p.peripherals.controller && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Gamepad2 className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">手柄：{p.peripherals.controller}</span>
                        </div>
                      )}
                      {p.peripherals.mouse && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Mouse className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">鼠标：{p.peripherals.mouse}</span>
                        </div>
                      )}
                      {p.peripherals.mousepad && (
                        <div className="truncate pl-4.5 opacity-85">鼠标垫：{p.peripherals.mousepad}</div>
                      )}
                      {p.peripherals.keyboard && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Keyboard className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">键盘：{p.peripherals.keyboard}</span>
                        </div>
                      )}
                      {p.peripherals.monitor && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Monitor className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">
                            显示器：{p.peripherals.monitor}
                            {p.peripherals.resolution ? ` (${p.peripherals.resolution})` : ''}
                          </span>
                        </div>
                      )}
                      {p.peripherals.headset && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Headphones className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">耳机：{p.peripherals.headset}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div
                    className="mt-3 flex items-center justify-between border-t pt-2.5"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        recordVisit(visitKey);
                        setSelectedDetail({ kind: 'wiki', entry: p });
                      }}
                      className="cursor-pointer text-[10.5px] font-medium hover:underline"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      点击查看全部详情
                    </button>
                    <button
                      disabled={!p.hasFullHardware && !(Number(p.dpi) && Number(p.sensitivity))}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleUseWikiEntry(p);
                      }}
                      className="disabled:hidden inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-medium transition-colors"
                      style={{
                        backgroundColor: isSelected ? 'var(--accent)' : 'var(--accent-soft)',
                        color: isSelected ? '#fff' : 'var(--accent-text)',
                      }}
                    >
                      {isSelected && <Check className="h-3 w-3" />}
                      {isSelected ? '当前参考' : '设为当前参考'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {filteredWiki.length > visibleCount && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleCount((n) => n + 30)}
                className="cursor-pointer rounded-2xl border px-5 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-secondary)',
                }}
              >
                加载更多（剩余 {filteredWiki.length - visibleCount} 位）
              </button>
            </div>
          )}

          <p className="text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
            注：被访问次数统计当前客户端本地热度（开源无后端追踪）；以后接入 Cloudflare Worker 后可升级为全网访问排行榜。
          </p>
        </>
      )}

      <PlayerDetailModal
        target={selectedDetail}
        onClose={() => setSelectedDetail(null)}
        myDpi={myDpi}
        visitCount={
          selectedDetail
            ? visits[
                selectedDetail.kind === 'dynamic'
                  ? selectedDetail.profile.id
                  : `lp_${selectedDetail.entry.id}`
              ] || 0
            : 0
        }
        isSelected={
          selectedDetail
            ? activePlayerId ===
              (selectedDetail.kind === 'dynamic'
                ? selectedDetail.profile.id
                : `lp_${selectedDetail.entry.id}`)
            : false
        }
        onSetAsReference={(t) => {
          if (t.kind === 'dynamic') {
            handleUseDynamicEntry(t.profile);
          } else {
            handleUseWikiEntry(t.entry);
          }
        }}
        onLoadCalculator={(src) => {
          onOpenSensitivityCalc?.(src);
          onToast(`已将 ${src.name} 载入「神秘小工具 → 灵敏度换算」`, 'info');
        }}
        onRefreshSingle={handleRefreshSingle}
        refreshing={refreshingSingle}
        onOpenTeam={openTeamModal}
        onFilterByGear={(gear) => {
          setSourceTab('wiki');
          setRegionFilter('all');
          setTeamFilter('all');
          setOnlyFullHw(false);
          setOnlyRecent(false);
          setQuery(gear);
          setVisibleCount(30);
          onToast(`已筛选使用「${gear}」的选手`, 'info');
        }}
        isInCompare={selectedDetail ? compareItems.some((x) => getCompareKey(x) === getCompareKey(selectedDetail)) : false}
        onToggleCompare={toggleCompare}
        onToast={onToast}
      />

      <PlayerCompareModal
        open={compareOpen}
        items={compareItems}
        onClose={() => setCompareOpen(false)}
        onRemove={(k) => setCompareItems((prev) => prev.filter((x) => getCompareKey(x) !== k))}
        onClear={() => setCompareItems([])}
      />

      {compareItems.length > 0 && !compareOpen && !selectedDetail && (
        <button
          type="button"
          onClick={() => setCompareOpen(true)}
          className="fixed right-5 bottom-24 z-40 inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold shadow-lg transition-transform hover:scale-105"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          打开横评对比 ({compareItems.length}/3)
        </button>
      )}

      {selectedTeam && (
        <TeamRosterModal
          key={selectedTeam.team}
          selection={selectedTeam}
          onClose={() => setSelectedTeam(null)}
          onOpenPlayerProfile={openPlayerByName}
          onSelectTeam={openTeamModal}
        />
      )}
    </div>
  );
}
