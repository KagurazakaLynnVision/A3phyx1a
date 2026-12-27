import { loadView } from '../components/ui/loadView';
import { LiveStreamersBar } from '../components/LiveStreamersBar';
import { StreamerTrafficPanel } from '../components/StreamerTrafficPanel';
import { SocialPlatformLinks } from '../components/SocialPlatformLinks';
import { normalizeRegion } from '../data/regionCompliance';
import { RegionBadge } from '../components/RegionBadge';
import { QqDisplayTip } from '../components/QqDisplayTip';
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Fuse from 'fuse.js';
import { AnimatePresence, motion } from 'framer-motion';
import { MOTION_SPRINGS } from '../lib/motion';
import {
  Search,
  X,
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
import {
  PLAYER_FOLLOWERS,
  compareByDailyTraffic,
  compareByFollowers,
  formatFollowerBadgeLabel,
  formatFollowerBreakdown,
  formatTrafficBadgeLabel,
  getPlayerFollowerInfo,
} from '../data/playerFollowers';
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
import type { PlayerDetailTarget } from '../components/PlayerDetailModal';
import {
  PERIPHERAL_CATALOG,
  PeripheralCatalogItem,
  PeripheralCategory,
  getPeripheralImageUrl,
  matchPeripheralCatalog,
} from '../data/peripheralCatalog';
import type { TeamSelection } from '../components/TeamRosterModal';
import { buildTeamDirectory, canonicalPlayerKey, findCuratedPresetForWiki, formatPlayerStatusZh, isNonTeamStatus } from '../data/teamHistoryData';
import { collectPlayerAliases, resolveUnifiedHonors } from '../data/unifiedPlayer';

declare const __ALGS_COUNT__: number;
const officialCount = __ALGS_COUNT__;
const AlgsDirectory = loadView(async () => (await import('../components/AlgsDirectory')).AlgsDirectory);

const GearCatalogPanel = lazy(() => import('../components/GearCatalogPanel').then((m) => ({ default: m.GearCatalogPanel })));
const TeamsDirectoryPanel = lazy(() => import('../components/TeamsDirectoryPanel').then((m) => ({ default: m.TeamsDirectoryPanel })));
const PredatorLeaderboardPanel = lazy(() => import('../components/PredatorLeaderboardPanel').then((m) => ({ default: m.PredatorLeaderboardPanel })));
const PlayerDetailModal = lazy(() => import('../components/PlayerDetailModal').then((m) => ({ default: m.PlayerDetailModal })));
const PlayerCompareModal = lazy(() => import('../components/PlayerCompareModal').then((m) => ({ default: m.PlayerCompareModal })));
const TeamRosterModal = lazy(() => import('../components/TeamRosterModal').then((m) => ({ default: m.TeamRosterModal })));
const PeripheralDetailModal = lazy(() => import('../components/PeripheralDetailModal').then((m) => ({ default: m.PeripheralDetailModal })));

const DYNAMIC_PAGE_SIZE = 18;

// Keep the comparison modal out of the initial bundle. Match its exported key format.
function getCompareKey(target: PlayerDetailTarget) {
  return target.kind === 'dynamic' ? `d:${target.profile.id}` : `w:${target.entry.id}`;
}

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

type SourceTab = 'dynamic' | 'wiki' | 'algs' | 'teams' | 'predator' | 'gear';
type SortMode = 'followers_cn' | 'followers_global' | 'traffic_30d' | 'visits' | 'updated' | 'edpi';

function getPlayerRoleFlags(p: PlayerPresetProfile): { isPro: boolean; isCC: boolean; isCreator: boolean } {
  // Current competitive tier: `CC` badge reflects current CC status (`p.isCC`),
  // while past CC/PLQ runs remain preserved inside `p.ccHistory` in the detail modal.
  const isCC = Boolean(p.isCC);
  const status = (p.bio?.status || '').toLowerCase();
  const hasCurrentTeam = Boolean(p.bio?.team && p.bio.team.trim() && !isNonTeamStatus(p.bio.team));
  const isSubstitute =
    status.includes('sub') ||
    /替补|substitute/i.test(p.tag || '') ||
    (p.bio?.teamHistory ?? []).some(
      (h) => /present|now|至今/i.test(h.period || '') && /sub/i.test(h.note || ''),
    );
  const isRetired = status.includes('retired');
  const isPro =
    p.isPro !== undefined
      ? Boolean(p.isPro)
      : isSubstitute
        ? true
        : isCC
          ? false
          : hasCurrentTeam || /职业|ALGS/.test(p.tag || '') || (status === 'active' && (p.bio?.teamHistory?.length ?? 0) > 0);
  const isCreator = Boolean(
    p.isCreator ||
    /主播|身法参考/.test(p.tag || '') ||
    (!isPro && !isCC)
  );
  return { isPro, isCC, isCreator };
}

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
  const deferredQuery = useDeferredValue(query);
  const dynamicQuery = sourceTab === 'dynamic' ? deferredQuery : '';
  const wikiQuery = sourceTab === 'wiki' ? deferredQuery : '';
  const [dynamicVisibleCount, setDynamicVisibleCount] = useState(DYNAMIC_PAGE_SIZE);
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
  const [sortMode, setSortMode] = useState<SortMode>('followers_global');
  const [visibleCount, setVisibleCount] = useState(30);
  const [visits, setVisits] = useState<Record<string, number>>(() => loadPlayerVisitCounts());
  const [myDpi] = useState<number>(() => {
    const saved = Number(localStorage.getItem('apex-studio-my-dpi'));
    return saved >= 50 && saved <= 32000 ? saved : 800;
  });
  const allCuratedPlayers = useMemo(() => {
    const byId = new Map<string, PlayerPresetProfile>();
    for (const p of BUILTIN_PLAYER_PRESETS) byId.set(p.id, p);
    for (const p of customStreamers) {
      if (!p.id.startsWith('lp_')) byId.set(p.id, p);
    }
    return Array.from(byId.values());
  }, [customStreamers]);
  const liquipediaDb = useMemo(() => loadLiquipediaDb(), [dbRefreshVersion]);
  const teamsCount = useMemo(
    () => buildTeamDirectory(allCuratedPlayers, liquipediaDb.players).length,
    [allCuratedPlayers, liquipediaDb.players],
  );
  const [selectedDetail, updateDetail] = useState<PlayerDetailTarget | null>(null);
  const [selectedTeam, setSelectedTeam] = useState<TeamSelection | null>(null);
  const [selectedPeripheral, setSelectedPeripheral] = useState<PeripheralCatalogItem | null>(null);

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
    const allDyn = [...customStreamers, ...BUILTIN_PLAYER_PRESETS];
    const dyn =
      findCuratedPresetForWiki({ name }, customStreamers) ||
      allDyn.find(
        (p) =>
          canonicalPlayerKey(p.name) === canonicalPlayerKey(name) ||
          p.name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '') === norm ||
          p.name.toLowerCase().includes(name.toLowerCase()),
      );
    if (dyn) {
      recordVisit(dyn.id);
      updateDetail({ kind: 'dynamic', profile: dyn });
      return;
    }
    const wiki = liquipediaDb.players.find(
      (p) => p.name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '') === norm || p.wikiTitle.toLowerCase() === name.toLowerCase(),
    );
    if (wiki) {
      recordVisit(`lp_${wiki.id}`);
      updateDetail({ kind: 'wiki', entry: wiki });
    } else {
      onToast(`本地暂未收录 ${name} 的详细设置档案`, 'info');
    }
  };
  const [refreshingSingle, setRefreshingSingle] = useState(false);
  const [liveScope, setLiveScope] = useState<'all' | 'cn' | 'global'>('cn');
  const [onlyLiveNow, setOnlyLiveNow] = useState(false);
  const [onlyChampions, setOnlyChampions] = useState(false);
  const [onlyPredator, setOnlyPredator] = useState(false);
  const [roleFilter, setRoleFilter] = useState<'all' | 'pro' | 'cc' | 'creator'>('all');
  const [liveMap, setLiveMap] = useState<Record<string, BiliLiveInfo>>({});
  const [checkingLive, setCheckingLive] = useState(false);

  useEffect(() => {
    setDynamicVisibleCount(DYNAMIC_PAGE_SIZE);
  }, [dynamicQuery, liveScope, onlyLiveNow, onlyChampions, onlyPredator, roleFilter, sortMode]);

  const biliUids = useMemo(() => {
    const set = new Set<string>();
    for (const p of [...BUILTIN_PLAYER_PRESETS, ...customStreamers]) {
      const uid = p.links?.bilibiliUid;
      if (uid && /^\d+$/.test(uid)) set.add(uid);
    }
    return Array.from(set);
  }, [customStreamers]);

  const handleCheckLive = useCallback(async (silent = false) => {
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
  }, [biliUids, settings.workerUrl, onToast]);

  useEffect(() => {
    void handleCheckLive(true);
  }, []);

  const detailRequest = useRef(0);
  const setSelectedDetail = useCallback((target: PlayerDetailTarget | null) => {
    detailRequest.current++;
    setRefreshingSingle(false);
    updateDetail(target);
  }, []);

  useEffect(() => {
    const name = initialPlayerJump?.trim();
    if (!name) return;
    const needle = name.toLowerCase();
    const dynList = [...customStreamers, ...BUILTIN_PLAYER_PRESETS];
    const dynMatch =
      findCuratedPresetForWiki({ name }, customStreamers) ||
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
  }, [initialPlayerJump, customStreamers, liquipediaDb.players, onConsumeInitialPlayer, onToast, setSelectedDetail]);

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

  const recordVisit = useCallback((key: string) => {
    setVisits(incrementPlayerVisitCount(key));
  }, []);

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
      if (roleFilter !== 'all') {
        const { isPro, isCC, isCreator } = getPlayerRoleFlags(p);
        if (roleFilter === 'pro' && !isPro) return false;
        if (roleFilter === 'cc' && !isCC) return false;
        if (roleFilter === 'creator' && !isCreator) return false;
      }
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
    const resolved =
      filtered.length === 0 && q.length >= 2
        ? new Fuse(list.filter((p) => {
            if (liveScope === 'cn' && p.region !== 'CN' && p.region !== 'APAC-S') return false;
            if (liveScope === 'global' && (p.region === 'CN' || p.region === 'APAC-S')) return false;
            if (onlyLiveNow) {
              const uid = p.links?.bilibiliUid;
              if (!uid || liveMap[uid]?.liveStatus !== 1) return false;
            }
            if (onlyChampions && !getChampionMeta(p)) return false;
            if (onlyPredator && !getPredatorMeta(p.id, p.name, p.links?.twitch)) return false;
            if (roleFilter !== 'all') {
              const { isPro, isCC, isCreator } = getPlayerRoleFlags(p);
              if (roleFilter === 'pro' && !isPro) return false;
              if (roleFilter === 'cc' && !isCC) return false;
              if (roleFilter === 'creator' && !isCreator) return false;
            }
            return true;
          }), {
            threshold: 0.36,
            ignoreLocation: true,
            keys: [
              { name: 'name', weight: 3 },
              { name: 'bio.alternateIds', weight: 2.5 },
              { name: 'bio.realName', weight: 2 },
              { name: 'bio.romanizedName', weight: 2 },
              { name: 'tag', weight: 1.5 },
              { name: 'peripherals.mouse', weight: 1 },
              { name: 'peripherals.keyboard', weight: 1 },
              { name: 'peripherals.mousepad', weight: 0.8 },
            ],
          }).search(q).map((r) => r.item)
        : filtered;
    if (filtered.length === 0 && resolved.length > 0) {
      return resolved;
    }
    if (sortMode === 'traffic_30d') {
      return [...resolved].sort((a, b) => {
        const cmp = compareByDailyTraffic(getPlayerFollowerInfo(a.id, a.name), getPlayerFollowerInfo(b.id, b.name));
        if (cmp !== 0) return cmp;
        return (visits[b.id] || 0) - (visits[a.id] || 0);
      });
    }
    if (sortMode === 'followers_cn' || sortMode === 'followers_global') {
      const scope = sortMode === 'followers_cn' ? 'cn' : 'global';
      const tierOf = (p: PlayerPresetProfile) => {
        const f = getPlayerRoleFlags(p);
        return f.isPro ? 0 : f.isCC ? 1 : 2;
      };
      return [...resolved].sort((a, b) => {
        const tDiff = tierOf(a) - tierOf(b);
        if (tDiff !== 0) return tDiff;
        const cmp = compareByFollowers(getPlayerFollowerInfo(a.id, a.name), getPlayerFollowerInfo(b.id, b.name), scope);
        if (cmp !== 0) return cmp;
        return (visits[b.id] || 0) - (visits[a.id] || 0);
      });
    }
    if (sortMode === 'visits') {
      return [...resolved].sort((a, b) => (visits[b.id] || 0) - (visits[a.id] || 0));
    }
    return [...resolved].sort((a, b) => (b.verifiedDate || '').localeCompare(a.verifiedDate || ''));
  }, [customStreamers, dynamicQuery, sortMode, visits, liveScope, onlyLiveNow, onlyChampions, onlyPredator, roleFilter, liveMap]);

  // Region counts for Liquipedia tab
  const regionCounts = useMemo(() => {
    if (sourceTab !== 'wiki') return {} as Record<string, number>;
    const map: Record<string, number> = { all: liquipediaDb.players.length };
    for (const r of REGION_ORDER) map[r] = 0;
    for (const p of liquipediaDb.players) {
      map[p.region] = (map[p.region] || 0) + 1;
    }
    return map;
  }, [liquipediaDb, sourceTab]);

  // Team list scoped to currently selected region
  const teamOptions = useMemo(() => {
    if (sourceTab !== 'wiki') return { teams: [], freeAgents: 0 };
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
  }, [liquipediaDb, regionFilter, sourceTab]);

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

    if (list.length === 0 && q.length >= 3) {
      const basePool = liquipediaDb.players.filter((p) => {
        if (regionFilter !== 'all' && p.region !== regionFilter) return false;
        if (teamFilter === '__free__' && p.team) return false;
        if (teamFilter !== 'all' && teamFilter !== '__free__' && p.team !== teamFilter) return false;
        if (onlyFullHw && !p.hasFullHardware) return false;
        if (onlyRecent) {
          const d = (p.lastUpdated || '').slice(0, 10);
          const cutoff = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
          if (!d || d < cutoff) return false;
        }
        return true;
      });
      const fuzzyMatches = new Fuse(basePool, {
        threshold: 0.34,
        ignoreLocation: true,
        keys: [
          { name: 'name', weight: 3 },
          { name: 'wikiTitle', weight: 2.5 },
          { name: 'bio.alternateIds', weight: 2.2 },
          { name: 'bio.romanizedName', weight: 2 },
          { name: 'team', weight: 2 },
          { name: 'peripherals.mouse', weight: 1 },
          { name: 'peripherals.keyboard', weight: 1 },
        ],
      }).search(q).map((r) => r.item);
      if (fuzzyMatches.length > 0) return fuzzyMatches;
    }

    const sorted = [...list].sort((a, b) => {
      if (sortMode === 'traffic_30d') {
        const cmp = compareByDailyTraffic(getPlayerFollowerInfo(a.id, a.name), getPlayerFollowerInfo(b.id, b.name));
        if (cmp !== 0) return cmp;
        const vDiff = (visits[`lp_${b.id}`] || 0) - (visits[`lp_${a.id}`] || 0);
        if (vDiff !== 0) return vDiff;
        return (b.lastUpdated || '').localeCompare(a.lastUpdated || '');
      }
      if (sortMode === 'followers_cn' || sortMode === 'followers_global') {
        const scope = sortMode === 'followers_cn' ? 'cn' : 'global';
        const wikiTier = (w: LiquipediaPlayerEntry) => {
          const curated = findCuratedPresetForWiki(w);
          if (curated) {
            const f = getPlayerRoleFlags(curated);
            return f.isPro ? 0 : f.isCC ? 1 : 2;
          }
          const st = (w.bio?.status || '').toLowerCase();
          return w.team && st !== 'retired' ? 0 : 2;
        };
        const tDiff = wikiTier(a) - wikiTier(b);
        if (tDiff !== 0) return tDiff;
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

  const handleUseWikiEntry = useCallback((entry: LiquipediaPlayerEntry) => {
    const visitKey = `lp_${entry.id}`;
    recordVisit(visitKey);
    const profile = liquipediaToPlayerProfile(entry);
    onSelectAsReference(profile);
    onToast(`已将 ${entry.name} 设为当前参考（已累计访问 ${(visits[visitKey] || 0) + 1} 次）`, 'success');
  }, [recordVisit, onSelectAsReference, onToast, visits]);

  const handleUseDynamicEntry = useCallback((profile: PlayerPresetProfile) => {
    recordVisit(profile.id);
    onSelectAsReference(profile);
    onToast(`已将 ${profile.name} 设为当前参考`, 'success');
  }, [recordVisit, onSelectAsReference, onToast]);

  const controls = (
    <>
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
              { id: 'predator', label: '猎杀榜 / 世一猎', count: PREDATOR_DATA.liveTop.length, icon: Flame },
              { id: 'teams', label: '战队档案', count: teamsCount, icon: Users },
              { id: 'gear', label: '外设图鉴', count: PERIPHERAL_CATALOG.length, icon: Mouse },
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
                    transition={MOTION_SPRINGS.slide}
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

        {sourceTab !== 'algs' && sourceTab !== 'teams' && sourceTab !== 'predator' && sourceTab !== 'gear' && <>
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
            <option value="followers_global">按粉丝排序（PRO优先 → CC · 全平台）</option>
            <option value="followers_cn">按粉丝排序（PRO优先 → CC · 国内优先）</option>
            <option value="traffic_30d">按近 30 天日均观众（Twitch）</option>
            <option value="visits">按被访问次数（高→低）</option>
            <option value="updated">按最新更新日期</option>
            {sourceTab === 'wiki' && <option value="edpi">按 eDPI（低→高）</option>}
          </select>
        </div>
        </>}
      </div>

      <Suspense fallback={<div role="status" className="p-5 text-sm text-[var(--text-muted)]">正在加载模块…</div>}>
        {sourceTab === 'algs' ? <AlgsDirectory query={query} setQuery={setQuery} onWiki={name => {
          setQuery(name); setRegionFilter('all'); setTeamFilter('all'); setOnlyFullHw(false); setSourceTab('wiki'); setVisibleCount(30);
        }}/> : sourceTab === 'gear' ? (
          <GearCatalogPanel
            query={query}
            setQuery={setQuery}
            curatedPlayers={allCuratedPlayers}
            wikiPlayers={liquipediaDb.players}
            onSelectGear={setSelectedPeripheral}
          />
        ) : sourceTab === 'teams' ? (
          <TeamsDirectoryPanel
            query={query}
            setQuery={setQuery}
            curatedPlayers={allCuratedPlayers}
            wikiPlayers={liquipediaDb.players}
            onOpenTeam={openTeamModal}
            onOpenPlayer={openPlayerByName}
          />
        ) : sourceTab === 'predator' ? (
          <PredatorLeaderboardPanel
            localPlayers={[...BUILTIN_PLAYER_PRESETS, ...customStreamers].filter(
              (p, idx, arr) => arr.findIndex((x) => x.id === p.id) === idx,
            )}
            wikiPlayers={liquipediaDb.players}
            onOpenDynamic={(profile) => {
              setSelectedDetail({ kind: 'dynamic', profile });
              setVisits(incrementPlayerVisitCount(profile.id));
            }}
            onOpenWiki={(entry) => {
              setSelectedDetail({ kind: 'wiki', entry });
              setVisits(incrementPlayerVisitCount(`lp_${entry.id}`));
            }}
          />
        ) : (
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
                  className="w-full rounded-2xl border py-2.5 pl-10 pr-10 text-xs outline-none focus:border-[var(--accent)]"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
                <AnimatePresence>
                  {query.length > 0 && (
                    <motion.button
                      key="prodb-search-clear"
                      type="button"
                      aria-label="清空搜索"
                      initial={{ scale: 0.4, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={{ scale: 0.4, opacity: 0 }}
                      whileTap={{ scale: 0.86 }}
                      transition={MOTION_SPRINGS.pinch}
                      onClick={() => {
                        setQuery('');
                        setVisibleCount(30);
                      }}
                      className="absolute right-2.5 top-1/2 flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </motion.button>
                  )}
                </AnimatePresence>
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
                  className="cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-[color,background-color,border-color]"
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
                      className="cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-[color,background-color,border-color]"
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
      </Suspense>
    </>
  );

  // Keep large card trees stable during the immediate input render.
  const dynamicContent = useMemo(() => {
    if (sourceTab !== 'dynamic') return null;
    return (
        <div className="space-y-4">
          {/* Scope & Live status toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'cn', label: '国内 / APAC-S' },
                  { id: 'global', label: '全球（海外）' },
                  { id: 'all', label: '全部' },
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
                      backgroundColor: active ? 'var(--accent)' : 'var(--bg-card)',
                      color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
              <span className="mx-0.5 h-3.5 w-px bg-[var(--border-subtle)]" aria-hidden="true" />
              {(
                [
                  { id: 'pro', label: 'PRO' },
                  { id: 'cc', label: 'CC' },
                  { id: 'creator', label: '主播' },
                ] as const
              ).map((opt) => {
                const active = roleFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setRoleFilter((prev) => (prev === opt.id ? 'all' : opt.id))}
                    className="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors"
                    style={{
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                      color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                    }}
                  >
                    仅看 {opt.label}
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
              <button
                type="button"
                onClick={() => {
                  setSourceTab('predator');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85"
                style={{
                  borderColor: 'rgba(239, 68, 68, 0.45)',
                  backgroundColor: 'rgba(239, 68, 68, 0.12)',
                  color: '#ef4444',
                }}
                title={`点击查看实时 Top 10 与历代定榜终榜 · 更新于 ${PREDATOR_DATA.updatedAt}`}
              >
                <Flame className="h-3 w-3" />
                实时 {formatPeriodLabel(PREDATOR_DATA.currentSeason, PREDATOR_DATA.currentSplit)} #1：{PREDATOR_DATA.liveTop[0].name}
                <span className="font-mono opacity-80">{PREDATOR_DATA.liveTop[0].rp.toLocaleString()} RP</span>
              </button>
            )}
          </div>

          {dynamicStreamers.length === 0 && (
            <div className="gemini-surface rounded-3xl p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              当前筛选条件下暂无主播（若开启了「仅看直播中」，请先点击「刷新开播状态」或在桌面端查看实时状态）。
            </div>
          )}

          {dynamicStreamers.slice(0, dynamicVisibleCount).map((p) => {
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
                        className="h-full w-full object-cover object-[78%_18%] transition-transform duration-200 ease-out group-hover:scale-[1.03]"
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
                        <div className="font-mono text-[11px] font-bold tracking-[0.24em] text-red-200/85 drop-shadow">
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
                        className="h-full w-full object-cover object-[78%_18%] transition-transform duration-200 ease-out group-hover:scale-[1.03]"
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
                          <div className="font-mono text-[11px] font-bold tracking-[0.26em] text-amber-200/80 drop-shadow">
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
                      {(() => {
                        const { isPro, isCC, isCreator } = getPlayerRoleFlags(p);
                        return (
                          <>
                            {isPro && (
                              <span
                                className="rounded-full border px-2 py-0.5 font-mono text-[11px] font-bold tracking-wider"
                                style={{
                                  borderColor: isDarkHero ? 'rgba(255,255,255,0.4)' : 'var(--accent)',
                                  backgroundColor: isDarkHero ? 'rgba(255,255,255,0.16)' : 'var(--accent)',
                                  color: isDarkHero ? '#ffffff' : 'var(--accent-fg)',
                                }}
                                title="现役职业选手 / 替补 (PRO)"
                              >
                                PRO
                              </span>
                            )}
                            {isCC && (
                              <span
                                className="rounded-full border px-2 py-0.5 font-mono text-[11px] font-bold tracking-wider"
                                style={{
                                  borderColor: isDarkHero ? 'rgba(255,255,255,0.32)' : 'var(--border-strong)',
                                  backgroundColor: isDarkHero ? 'rgba(255,255,255,0.1)' : 'var(--bg-card-subtle)',
                                  color: isDarkHero ? 'rgba(255,255,255,0.9)' : 'var(--text-primary)',
                                }}
                                title={
                                  p.ccHistory?.length
                                    ? `ALGS 挑战者赛 (CC)：${p.ccHistory[0].event} · ${p.ccHistory[0].team}`
                                    : 'ALGS 挑战者赛 (Challenger Circuit)'
                                }
                              >
                                CC
                              </span>
                            )}
                            {isCreator && (
                              <span
                                className="rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                                style={{
                                  borderColor: isDarkHero ? 'rgba(255,255,255,0.24)' : 'var(--border-subtle)',
                                  backgroundColor: isDarkHero ? 'rgba(255,255,255,0.08)' : 'var(--bg-card-subtle)',
                                  color: isDarkHero ? 'rgba(255,255,255,0.8)' : 'var(--text-secondary)',
                                }}
                                title="内容创作者 / 主播 (Content Creator)"
                              >
                                主播
                              </span>
                            )}
                          </>
                        );
                      })()}
                      <span
                        className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                        style={{
                          backgroundColor: isDarkHero ? 'rgba(255,255,255,0.12)' : 'var(--bg-card-subtle)',
                          color: isDarkHero ? 'rgba(255,255,255,0.82)' : 'var(--text-secondary)',
                        }}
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
                        <>
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10.5px]"
                            style={{
                              backgroundColor: isDarkHero ? 'rgba(255,255,255,0.14)' : 'var(--accent-soft)',
                              color: isDarkHero ? '#f8fafc' : 'var(--accent-text)',
                            }}
                            title={formatFollowerBreakdown(PLAYER_FOLLOWERS[p.id])}
                          >
                            <Users className="h-3 w-3" /> {formatFollowerBadgeLabel(PLAYER_FOLLOWERS[p.id])}
                          </span>
                          {formatTrafficBadgeLabel(PLAYER_FOLLOWERS[p.id]) && (
                            <span
                              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10.5px]"
                              style={{
                                borderColor: isDarkHero ? 'rgba(255,255,255,0.22)' : 'var(--border-subtle)',
                                backgroundColor: isDarkHero ? 'rgba(255,255,255,0.08)' : 'var(--bg-card-subtle)',
                                color: isDarkHero ? 'rgba(255,255,255,0.92)' : 'var(--text-secondary)',
                              }}
                              title={formatFollowerBreakdown(PLAYER_FOLLOWERS[p.id])}
                            >
                              {formatTrafficBadgeLabel(PLAYER_FOLLOWERS[p.id])}
                            </span>
                          )}
                        </>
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
                    {([
                      ['mouse', p.peripherals.mouse, Mouse, ''],
                      ['skates', p.peripherals.skates, Sparkles, '脚贴：'],
                      ['keyboard', p.peripherals.keyboard, Keyboard, ''],
                      ['monitor', p.peripherals.monitor, Monitor, ''],
                      ['headset', p.peripherals.headset, Headphones, ''],
                      ['controller', p.peripherals.controller, Gamepad2, ''],
                      ['mousepad', p.peripherals.mousepad, Mouse, '垫: '],
                    ] as Array<[string, string | undefined, typeof Mouse, string]>).map(([field, val, Icon, prefix]) => {
                      if (!val) return null;
                      const isCat = field !== 'skates';
                      const matched = isCat ? matchPeripheralCatalog(val, field as PeripheralCategory) : null;
                      const spanCls = field === 'headset' ? 'sm:col-span-2' : '';
                      const content = (
                        <>
                          {matched ? (
                            <img
                              src={getPeripheralImageUrl(matched)}
                              alt={matched.name}
                              loading="lazy"
                              draggable={false}
                              className="h-8 w-8 shrink-0 object-contain drop-shadow-[0_3px_6px_rgba(0,0,0,0.2)]"
                            />
                          ) : field === 'mousepad' ? (
                            <span className="shrink-0 text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>垫:</span>
                          ) : (
                            <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                          )}
                          <span className="break-words">{field === 'mousepad' && matched ? val : `${prefix}${val}`}</span>
                        </>
                      );
                      return matched ? (
                        <button
                          key={field}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedPeripheral(matched);
                          }}
                          className={`flex cursor-pointer items-center gap-2 rounded-2xl border border-transparent px-2.5 py-1.5 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] ${spanCls}`}
                          style={{ backgroundColor: 'var(--bg-card-subtle)' }}
                          title={`点击查看「${matched.name}」参数、在用选手与驱动`}
                        >
                          {content}
                        </button>
                      ) : (
                        <div
                          key={field}
                          className={`flex items-center gap-2 rounded-2xl px-3 py-2 ${spanCls}`}
                          style={{ backgroundColor: 'var(--bg-card-subtle)' }}
                        >
                          {content}
                        </div>
                      );
                    })}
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

          {dynamicStreamers.length > dynamicVisibleCount && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setDynamicVisibleCount((count) => count + DYNAMIC_PAGE_SIZE)}
                className="cursor-pointer rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-5 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
              >
                展开更多（剩余 {dynamicStreamers.length - dynamicVisibleCount} 位）
              </button>
            </div>
          )}

          <div
            className="rounded-3xl border border-dashed p-5 text-center text-xs leading-relaxed"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}
          >
            想添加其他国内主播（直播间滚动文字、无公开接口）？<br />
            可将整理好的 <code className="font-mono">.json</code> 在「设置与动态同步 → 社区主播预设导入/导出」中导入，或截图发给我帮你录入预设库。
          </div>
        </div>
    );
  }, [
    sourceTab, liveScope, roleFilter, onlyLiveNow, onlyChampions, onlyPredator, checkingLive, handleCheckLive,
    dynamicStreamers, dynamicVisibleCount, activePlayerId, visits, liveMap, recordVisit, setSelectedDetail, handleUseDynamicEntry,
  ]);

  const wikiContent = useMemo(() => {
    if (sourceTab !== 'wiki') return null;
    const visibleWiki = filteredWiki.slice(0, visibleCount);
    return (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {visibleWiki.map((p) => {
              const visitKey = `lp_${p.id}`;
              const vc = visits[visitKey] || 0;
              const isSelected = activePlayerId === visitKey;
              const curated = findCuratedPresetForWiki(p, customStreamers);
              const curatedRole = curated ? getPlayerRoleFlags(curated) : null;
              const wikiHonors = resolveUnifiedHonors(
                collectPlayerAliases(curated, p),
                curated?.honors,
                curated?.links?.liquipedia || p.sourceUrl,
              );
              const effDpi = curated?.sensitivityMeta?.dpi ? String(curated.sensitivityMeta.dpi) : p.dpi;
              const effSens = curated?.sensitivityMeta?.sens ? String(curated.sensitivityMeta.sens) : p.sensitivity;
              const effEdpi =
                curated?.sensitivityMeta?.dpi && curated?.sensitivityMeta?.sens
                  ? String(Math.round(curated.sensitivityMeta.dpi * curated.sensitivityMeta.sens))
                  : curated?.sensitivityMeta?.edpi
                    ? String(curated.sensitivityMeta.edpi)
                    : p.edpi;
              const effAds = curated?.sensitivityMeta?.ads ? String(curated.sensitivityMeta.ads) : p.ads;
              const effPoll = curated?.sensitivityMeta?.pollingRate || p.pollingRate;
              const effPeripherals = {
                controller: curated?.peripherals?.controller || p.peripherals.controller,
                mouse: curated?.peripherals?.mouse || p.peripherals.mouse,
                mousepad: curated?.peripherals?.mousepad || p.peripherals.mousepad,
                keyboard: curated?.peripherals?.keyboard || p.peripherals.keyboard,
                monitor: curated?.peripherals?.monitor || p.peripherals.monitor,
                resolution: curated?.peripherals?.resolution || p.peripherals.resolution,
                headset: curated?.peripherals?.headset || p.peripherals.headset,
              };
              const effUpdated =
                curated?.verifiedDate && (!p.lastUpdated || curated.verifiedDate > p.lastUpdated)
                  ? curated.verifiedDate
                  : p.lastUpdated;
              const effStatus = formatPlayerStatusZh(curated?.bio?.status || p.bio?.status);
              const effAvatar = curated?.photoUrl || curated?.avatarUrl || p.photoUrl || getBuiltinAvatarUrl(p.id);
              const validTeam = p.team && !isNonTeamStatus(p.team) ? p.team : '';
              return (
                <div
                  key={`${p.id}-${p.name}`}
                  onClick={() => {
                    recordVisit(visitKey);
                    setSelectedDetail(curated ? { kind: 'dynamic', profile: curated } : { kind: 'wiki', entry: p });
                  }}
                  className="wiki-card gemini-surface gemini-surface-interactive flex cursor-pointer flex-col justify-between rounded-3xl p-4"
                  style={{ borderColor: isSelected ? 'var(--accent)' : 'var(--border-subtle)' }}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <PlayerAvatar name={p.name} region={p.region} avatarUrl={effAvatar} size="sm" />
                          <span className="truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {p.name}
                          </span>
                          <span
                            className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                            style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
                          >
                            {p.region}
                          </span>
                          {(curatedRole?.isPro || (!curated && !p.former && (Boolean(validTeam) || (p.bio?.status || '').toLowerCase() === 'active'))) && (
                            <span
                              className="rounded-full px-1.5 py-0.5 font-mono text-[10.5px] font-bold tracking-wider"
                              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                              title="职业选手 / 替补 PRO"
                            >
                              PRO
                            </span>
                          )}
                          {curated && (
                            <span
                              className="rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold"
                              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                              title="已合并精编个人介绍、设置与外设"
                            >
                              精编联动
                            </span>
                          )}
                          {(wikiHonors?.championCount ?? 0) > 0 && (
                            <span className="rounded-full bg-[#f59e0b] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1a1200]">
                              🏆 {wikiHonors!.championCount}冠
                            </span>
                          )}
                          {(wikiHonors?.mvpCount ?? 0) > 0 && (
                            <span className="rounded-full border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 text-[10.5px] font-bold text-[var(--warning)]">
                              {wikiHonors!.mvpCount}MVP
                            </span>
                          )}
                          {validTeam && (
                            <span
                              className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                            >
                              {validTeam}
                            </span>
                          )}
                          {p.former && <span className="text-[11px] text-[var(--text-muted)]">工作人员分类</span>}
                          {(p.hasFullHardware || Boolean(curated?.peripherals?.mouse)) && (
                            <span
                              className="rounded-full px-2 py-0.5 text-[11px] font-medium"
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
                                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold"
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
                            const traffic = formatTrafficBadgeLabel(f);
                            return (
                              <>
                                <span
                                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px]"
                                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                                  title={formatFollowerBreakdown(f)}
                                >
                                  <Users className="h-2.5 w-2.5" />
                                  {formatFollowerBadgeLabel(f)}
                                </span>
                                {traffic && (
                                  <span
                                    className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px]"
                                    style={{
                                      borderColor: 'var(--border-subtle)',
                                      backgroundColor: 'var(--bg-card-subtle)',
                                      color: 'var(--text-secondary)',
                                    }}
                                    title={formatFollowerBreakdown(f)}
                                  >
                                    {traffic}
                                  </span>
                                )}
                              </>
                            );
                          })()}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          {effStatus && <span>{effStatus} · {p.bio?.teamHistory?.length ?? 0} 段履历</span>}
                          {effUpdated && (() => {
                            const fresh = getFreshnessInfo(effUpdated);
                            return (
                              <span
                                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px]"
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
                                {effUpdated || '未标注'}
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
                        {curated?.sourceLabel && (
                          <div className="mt-1 line-clamp-1 text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
                            {curated.sourceLabel}
                          </div>
                        )}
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

                    {(effDpi || effSens) && (
                      <div className="mt-3 space-y-1.5">
                        <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                          {effDpi && (
                            <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>
                              DPI {effDpi}
                            </span>
                          )}
                          {effSens && (
                            <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>
                              Sens {effSens}
                            </span>
                          )}
                          {effEdpi && (
                            <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
                              eDPI {effEdpi}
                            </span>
                          )}
                          {effAds && (
                            <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
                              ADS {effAds}
                            </span>
                          )}
                          {effPoll && (
                            <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}>
                              {effPoll}
                            </span>
                          )}
                        </div>
                        {Number(effDpi) > 0 && Number(effSens) > 0 && (() => {
                          const pDpi = Number(effDpi);
                          const pSens = Number(effSens);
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
                      {effPeripherals.controller && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Gamepad2 className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">手柄：{effPeripherals.controller}</span>
                        </div>
                      )}
                      {effPeripherals.mouse && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Mouse className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">鼠标：{effPeripherals.mouse}</span>
                        </div>
                      )}
                      {effPeripherals.mousepad && (
                        <div className="truncate pl-4.5 opacity-85">鼠标垫：{effPeripherals.mousepad}</div>
                      )}
                      {effPeripherals.keyboard && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Keyboard className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">键盘：{effPeripherals.keyboard}</span>
                        </div>
                      )}
                      {effPeripherals.monitor && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Monitor className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">
                            显示器：{effPeripherals.monitor}
                            {effPeripherals.resolution ? ` (${effPeripherals.resolution})` : ''}
                          </span>
                        </div>
                      )}
                      {effPeripherals.headset && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Headphones className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">耳机：{effPeripherals.headset}</span>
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
                        setSelectedDetail(curated ? { kind: 'dynamic', profile: curated } : { kind: 'wiki', entry: p });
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
    );
  }, [
    sourceTab, filteredWiki, visibleCount, visits, activePlayerId, customStreamers, myDpi,
    recordVisit, setSelectedDetail, onOpenSensitivityCalc, onToast, handleUseWikiEntry,
  ]);

  function filterByGear(gear: string) {
    setSourceTab('wiki');
    setRegionFilter('all');
    setTeamFilter('all');
    setOnlyFullHw(false);
    setOnlyRecent(false);
    setQuery(gear);
    setVisibleCount(30);
    onToast(`已筛选使用「${gear}」的选手`, 'info');
  }

  const detailId = !selectedDetail ? '' : selectedDetail.kind === 'dynamic'
    ? selectedDetail.profile.id
    : `lp_${selectedDetail.entry.id}`;

  return (
    <div className="space-y-6">
      {controls}
      {dynamicContent}
      {wikiContent}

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

      <Suspense fallback={null}>
        {selectedDetail && (
          <PlayerDetailModal
            target={selectedDetail}
            allPresets={[...customStreamers, ...BUILTIN_PLAYER_PRESETS]}
            wikiPlayers={liquipediaDb.players}
            onClose={() => setSelectedDetail(null)}
            myDpi={myDpi}
            visitCount={visits[detailId] || 0}
            isSelected={activePlayerId === detailId}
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
            onOpenPeripheral={setSelectedPeripheral}
            onFilterByGear={filterByGear}
            isInCompare={compareItems.some((x) => getCompareKey(x) === getCompareKey(selectedDetail))}
            onToggleCompare={toggleCompare}
            onToast={onToast}
          />
        )}

        {compareOpen && (
          <PlayerCompareModal
            open={compareOpen}
            items={compareItems}
            onClose={() => setCompareOpen(false)}
            onRemove={(k) => setCompareItems((prev) => prev.filter((x) => getCompareKey(x) !== k))}
            onClear={() => setCompareItems([])}
          />
        )}

        {selectedTeam && (
          <TeamRosterModal
            key={selectedTeam.team}
            selection={selectedTeam}
            curatedPlayers={allCuratedPlayers}
            wikiPlayers={liquipediaDb.players}
            onClose={() => setSelectedTeam(null)}
            onOpenPlayerProfile={openPlayerByName}
            onSelectTeam={openTeamModal}
          />
        )}

        {selectedPeripheral && (
          <PeripheralDetailModal
            item={selectedPeripheral}
            curatedPlayers={allCuratedPlayers}
            wikiPlayers={liquipediaDb.players}
            onClose={() => setSelectedPeripheral(null)}
            onOpenCuratedPlayer={(profile) => {
              setSelectedDetail({ kind: 'dynamic', profile });
              setVisits(incrementPlayerVisitCount(profile.id));
            }}
            onOpenWikiPlayer={(entry) => {
              setSelectedDetail({ kind: 'wiki', entry });
              setVisits(incrementPlayerVisitCount(`lp_${entry.id}`));
            }}
            onFilterByGear={filterByGear}
          />
        )}
      </Suspense>
    </div>
  );
}
