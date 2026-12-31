import './ProDatabasePage.css';
import { CompetitionBadges } from '../components/CompetitionBadges';
import { getPlayerRoleFlags, getWikiRoleFlags } from '../data/algsEligibility';
import { loadView } from '../components/ui/loadView';
import { LiveStreamersBar } from '../components/LiveStreamersBar';
import { StreamerTrafficPanel } from '../components/StreamerTrafficPanel';
import { SocialPlatformLinks } from '../components/SocialPlatformLinks';
import { normalizeRegion } from '../data/regionCompliance';
import { PeripheralThumbnail } from '../components/PeripheralThumbnail';
import { WikiPlayersVirtualGrid } from '../components/WikiPlayersVirtualGrid';
import { DisplaySettingsDisclosure } from '../components/DisplaySettingsDisclosure';
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Fuse from 'fuse.js';
import { AnimatePresence, motion } from 'framer-motion';
import { MOTION_SPRINGS } from '../lib/motion';
import {
  Search,
  ChevronDown,
  X,
  ExternalLink,
  Mouse,
  Monitor,
  Keyboard,
  Headphones,
  Check,
  Database,
  Sparkles,
  Gamepad2,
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
import { PREDATOR_DATA, getPredatorMeta } from '../data/predatorLeaders';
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
  PlayerPresetProfile,
} from '../data/playerPresets';
import { AppSettings, BiliLiveInfo, bridge } from '../lib/tauriBridge';
import {
  CalcSourcePlayer,
} from '../components/SensitivityCalculator';
import { PlayerAvatar } from '../components/PlayerAvatar';
import type { PlayerDetailTarget } from '../components/PlayerDetailModal';
import {
  PERIPHERAL_CATALOG,
  PeripheralCatalogItem,
  PeripheralCategory,
  findPeripheralCatalogUsers,
  matchPeripheralCatalog,
  peripheralModelLabel,
} from '../data/peripheralCatalog';
import type { TeamSelection } from '../components/TeamRosterModal';
import { canonicalPlayerKey, findCuratedPresetForWiki } from '../data/teamHistoryData';

declare const __ALGS_COUNT__: number;
const officialCount = __ALGS_COUNT__;
const AlgsDirectory = loadView(async () => (await import('../components/AlgsDirectory')).AlgsDirectory);

const GearCatalogPanel = lazy(() => import('../components/GearCatalogPanel').then((m) => ({ default: m.GearCatalogPanel })));
const TeamsDirectoryPanel = loadView(async () => (await import('../components/TeamsDirectoryPanel')).TeamsDirectoryPanel);
const PredatorLeaderboardPanel = lazy(() => import('../components/PredatorLeaderboardPanel').then((m) => ({ default: m.PredatorLeaderboardPanel })));
const PlayerDetailModal = lazy(() => import('../components/PlayerDetailModal').then((m) => ({ default: m.PlayerDetailModal })));
const PlayerCompareModal = lazy(() => import('../components/PlayerCompareModal').then((m) => ({ default: m.PlayerCompareModal })));
const TeamRosterModal = lazy(() => import('../components/TeamRosterModal').then((m) => ({ default: m.TeamRosterModal })));
const PeripheralDetailModal = lazy(() => import('../components/PeripheralDetailModal').then((m) => ({ default: m.PeripheralDetailModal })));

const DYNAMIC_PAGE_SIZE = 8;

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
  const [selectedGearFilter, setSelectedGearFilter] = useState<PeripheralCatalogItem | null>(null);
  const setSearchQuery = useCallback((next: string) => {
    setSelectedGearFilter(null);
    setQuery(next);
  }, []);
  const deferredQuery = useDeferredValue(query);
  const dynamicQuery = sourceTab === 'dynamic' ? deferredQuery : '';
  const wikiQuery = sourceTab === 'wiki' ? deferredQuery : '';
  const [dynamicVisibleCount, setDynamicVisibleCount] = useState(DYNAMIC_PAGE_SIZE);
  const [openMetaIds, setOpenMetaIds] = useState<Record<string, boolean>>({});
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
  const lastWikiFocusIdRef = useRef<string | null>(null);
  const [restoreWikiFocusId, setRestoreWikiFocusId] = useState<string | null>(null);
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
  const selectedGearUsers = useMemo(
    () => (selectedGearFilter ? findPeripheralCatalogUsers(selectedGearFilter, allCuratedPlayers, liquipediaDb.players) : null),
    [selectedGearFilter, allCuratedPlayers, liquipediaDb.players],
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
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [roleFilter, setRoleFilter] = useState<'all' | 'pro' | 'former' | 'cc' | 'creator'>('all');
  const [liveMap, setLiveMap] = useState<Record<string, BiliLiveInfo>>({});
  const [liveTwitchIds, setLiveTwitchIds] = useState<string[]>([]);
  const [checkingLive, setCheckingLive] = useState(false);

  const livePlayerIds = useMemo(() => {
    const ids = new Set(liveTwitchIds);
    for (const p of allCuratedPlayers) {
      const uid = p.links?.bilibiliUid;
      if (uid && liveMap[uid]?.liveStatus === 1) ids.add(p.id);
    }
    return ids;
  }, [allCuratedPlayers, liveMap, liveTwitchIds]);

  const moreFilterCount = Number(onlyChampions) + Number(onlyPredator);
  const hasFilters = liveScope !== 'all' || roleFilter !== 'all' || onlyLiveNow || moreFilterCount > 0;
  const clearDynamicFilters = useCallback(() => {
    setLiveScope('all');
    setRoleFilter('all');
    setOnlyLiveNow(false);
    setOnlyChampions(false);
    setOnlyPredator(false);
  }, []);

  useEffect(() => {
    setDynamicVisibleCount(DYNAMIC_PAGE_SIZE);
  }, [dynamicQuery, selectedGearFilter, liveScope, onlyLiveNow, onlyChampions, onlyPredator, roleFilter, sortMode]);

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
    setSearchQuery(name);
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

  // Both substring and fuzzy search must respect the same combination of filters.
  const dynamicCandidates = useMemo(() => {
    return allCuratedPlayers.filter((p) => {
      const domestic = p.region === 'CN' || p.region === 'APAC-S';
      if (liveScope !== 'all' && domestic !== (liveScope === 'cn')) return false;
      if (onlyLiveNow && !livePlayerIds.has(p.id)) return false;
      if (onlyChampions && !getChampionMeta(p)) return false;
      if (onlyPredator && !getPredatorMeta(p.id, p.name, p.links?.twitch)) return false;
      if (roleFilter !== 'all') {
        const { isPro, isFormer, isCC, isCreator } = getPlayerRoleFlags(p);
        if (roleFilter === 'pro' && !isPro) return false;
        if (roleFilter === 'former' && !isFormer) return false;
        if (roleFilter === 'cc' && !isCC) return false;
        if (roleFilter === 'creator' && !isCreator) return false;
      }
      return true;
    });
  }, [allCuratedPlayers, liveScope, onlyLiveNow, livePlayerIds, onlyChampions, onlyPredator, roleFilter]);

  const dynamicStreamers = useMemo(() => {
    const q = dynamicQuery.trim().toLowerCase();
    const filtered = selectedGearUsers
      ? dynamicCandidates.filter((p) => selectedGearUsers.curatedIds.has(p.id))
      : dynamicCandidates.filter((p) => {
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
            p.peripherals?.earphones ?? '',
            p.peripherals?.controller ?? '',
          ]
            .join(' ')
            .toLowerCase();
          return hay.includes(q);
        });
    const resolved =
      !selectedGearUsers && filtered.length === 0 && q.length >= 2
        ? new Fuse(dynamicCandidates, {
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
              { name: 'peripherals.headset', weight: 0.8 },
              { name: 'peripherals.earphones', weight: 0.8 },
            ],
          }).search(q).map((r) => r.item)
        : filtered;
    if (!selectedGearUsers && filtered.length === 0 && resolved.length > 0) {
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
        return f.rank;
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
  }, [dynamicCandidates, dynamicQuery, selectedGearUsers, sortMode, visits]);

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
      if (selectedGearUsers) return selectedGearUsers.wikiIds.has(p.id);
      if (!q) return true;
      const cached = wikiText.get(p);
      if (cached !== undefined) return cached.includes(q);
      const country = normalizeRegion(p.country);
      const gear = findCuratedPresetForWiki(p)?.peripherals;
      const hay = [
        p.name, p.wikiTitle, p.bio?.realName, p.bio?.romanizedName, p.bio?.alternateIds?.join(' '),
        p.bio?.teamHistory?.map(h=>h.team).join(' '), p.bio?.input, p.bio?.status,
        p.team,
        country.displayLabel,
        country.labelCn,
        country.code,
        p.country,
        p.region,
        gear?.mouse || p.peripherals.mouse,
        gear?.mousepad || p.peripherals.mousepad,
        gear?.keyboard || p.peripherals.keyboard,
        gear?.monitor || p.peripherals.monitor,
        gear?.headset || p.peripherals.headset,
        gear?.earphones,
        gear?.controller || p.peripherals.controller,
      ]
        .join(' ')
        .toLowerCase();
      wikiText.set(p, hay);
      return hay.includes(q);
    });

    if (!selectedGearUsers && list.length === 0 && q.length >= 3) {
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

    // Each row participates in many comparisons. Resolve its role at most once per sort.
    const tiers = new Map<LiquipediaPlayerEntry, number>();
    const wikiTier = (w: LiquipediaPlayerEntry) => {
      const cached = tiers.get(w);
      if (cached !== undefined) return cached;
      const tier = getWikiRoleFlags(w.wikiTitle).rank;
      tiers.set(w, tier);
      return tier;
    };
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
  }, [liquipediaDb, sourceTab, wikiQuery, selectedGearUsers, regionFilter, teamFilter, onlyFullHw, onlyRecent, sortMode, visits]);

  const handleUseWikiEntry = useCallback((entry: LiquipediaPlayerEntry) => {
    const visitKey = `lp_${entry.id}`;
    recordVisit(visitKey);
    const profile = liquipediaToPlayerProfile(entry);
    onSelectAsReference(profile);
    onToast(`已将 ${entry.name} 设为当前参考`, 'success');
  }, [recordVisit, onSelectAsReference, onToast, visits]);

  const handleUseDynamicEntry = useCallback((profile: PlayerPresetProfile) => {
    recordVisit(profile.id);
    onSelectAsReference(profile);
    onToast(`已将 ${profile.name} 设为当前参考`, 'success');
  }, [recordVisit, onSelectAsReference, onToast]);

  const controls = (
    <>
      {/* Header */}
      <header className="prodb-head">
        <div className="min-w-0">
          <h1 className="prodb-title">职业选手库</h1>
          <details className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
            <summary className="cursor-pointer select-none hover:text-[var(--text-secondary)]">数据来源</summary>
            <p className="mt-1 leading-relaxed">
              ALGS 名单按官方 ID 汇总（{officialCount.toLocaleString()} 个 ID），液体百科含转任教练等人员（{liquipediaDb.total} 位）；各来源有重叠，人数不相加。百科档案快照 2026-12-23，设置库更新于{' '}
              <span className="font-mono">{liquipediaDb.fetchedAt.slice(0, 10)}</span>。
            </p>
          </details>
        </div>
        <div className="flex flex-col items-end gap-1">
          <button
            type="button"
            onClick={() => onRefreshAllDb()}
            disabled={refreshingAllDb}
            className="prodb-btn disabled:opacity-65"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshingAllDb ? 'animate-spin' : ''}`} />
            {refreshingAllDb ? '正在刷新…' : '刷新设置库'}
          </button>
          <span className="prodb-refresh-meta text-[11px]" style={{ color: 'var(--text-muted)' }}>
            上次刷新：{formatRelativeRefresh(lastDbRefreshAt)}
          </span>
        </div>
      </header>

      {/* Player sources */}
      <nav className="prodb-tabs" aria-label="选手数据源">
        {(
          [
            { id: 'dynamic', label: '选手与主播', count: dynamicStreamers.length, icon: Radio },
            { id: 'predator', label: '猎杀榜', count: PREDATOR_DATA.liveTop.length, icon: Flame },
            { id: 'teams', label: '战队档案', count: null, icon: Users },
            { id: 'gear', label: '外设图鉴', count: PERIPHERAL_CATALOG.length, icon: Mouse },
            { id: 'algs', label: 'ALGS 名单', count: officialCount, icon: Database },
            { id: 'wiki', label: 'Liquipedia', count: liquipediaDb.total, icon: BookOpen },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = sourceTab === tab.id;
          return (
            <button
              key={tab.id}
              aria-pressed={active}
              type="button"
              onClick={() => {
                setSourceTab(tab.id);
              }}
              className="prodb-tab-btn"
              style={{ color: active ? 'var(--accent-text)' : 'var(--text-secondary)' }}
            >
              {active && (
                <motion.span
                  layoutId="prodb-source-tab"
                  transition={MOTION_SPRINGS.slide}
                  className="absolute inset-0 rounded-[7px]"
                  style={{ backgroundColor: 'var(--accent-soft)' }}
                />
              )}
              <Icon className="relative z-10 hidden h-3.5 w-3.5 sm:block" />
              <span className="relative z-10">{tab.label}</span>
              {tab.count !== null && (
                <span className="relative z-10 sr-only font-mono text-[11px] text-[var(--text-primary)] sm:not-sr-only">
                  ({tab.count})
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <Suspense fallback={<div role="status" className="p-5 text-sm text-[var(--text-muted)]">正在加载模块…</div>}>
        {sourceTab === 'algs' ? <AlgsDirectory query={query} setQuery={setSearchQuery} onWiki={name => {
          setSearchQuery(name); setRegionFilter('all'); setTeamFilter('all'); setOnlyFullHw(false); setSourceTab('wiki');
        }}/> : sourceTab === 'gear' ? (
          <GearCatalogPanel
            query={query}
            setQuery={setSearchQuery}
            curatedPlayers={allCuratedPlayers}
            wikiPlayers={liquipediaDb.players}
            onSelectGear={setSelectedPeripheral}
          />
        ) : sourceTab === 'teams' ? (
          <TeamsDirectoryPanel
            query={query}
            setQuery={setSearchQuery}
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
          <div className="prodb-toolbar">
            <div className="prodb-toolbar-row">
              <div className="prodb-field prodb-field-search">
                <label htmlFor="prodb-search-input" className="prodb-field-label">
                  搜索
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 opacity-55" />
                  <input
                    id="prodb-search-input"
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                    }}
                    placeholder={
                      sourceTab === 'dynamic'
                        ? '输入选手、主播或外设关键词'
                        : '输入选手 ID、战队、国家或外设'
                    }
                    className="prodb-input"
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
                          setSearchQuery('');
                        }}
                        className="absolute right-0 top-1/2 flex h-full w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </motion.button>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              <div className="prodb-field">
                <label htmlFor="prodb-sort-select" className="prodb-field-label inline-flex items-center gap-1">
                  <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                  排序
                </label>
                <select
                  id="prodb-sort-select"
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  className="prodb-select"
                >
                  <option value="followers_global">全平台粉丝 · PRO 优先</option>
                  <option value="followers_cn">国内粉丝 · PRO 优先</option>
                  <option value="traffic_30d">Twitch 近 30 天日均观众</option>
                  <option value="visits">常访问</option>
                  <option value="updated">最近更新</option>
                  {sourceTab === 'wiki' && <option value="edpi">按 eDPI（低→高）</option>}
                </select>
              </div>

              {sourceTab === 'wiki' && (
                <>
                  <div className="prodb-field">
                    <label htmlFor="prodb-team-select" className="prodb-field-label">
                      战队
                    </label>
                    <select
                      id="prodb-team-select"
                      value={teamFilter}
                      onChange={(e) => {
                        setTeamFilter(e.target.value);
                      }}
                      className="prodb-select max-w-[220px]"
                    >
                      <option value="all">全部战队 ({filteredWiki.length})</option>
                      <option value="__free__">战队未标注 ({teamOptions.freeAgents})</option>
                      {teamOptions.teams.map(([team, count]) => (
                        <option key={team} value={team}>
                          {team} ({count}人)
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    aria-pressed={onlyFullHw}
                    onClick={() => {
                      setOnlyFullHw((v) => !v);
                    }}
                    className="prodb-btn"
                    style={
                      onlyFullHw
                        ? {
                            borderColor: 'var(--success)',
                            backgroundColor: 'var(--success-soft)',
                            color: 'var(--success)',
                          }
                        : undefined
                    }
                  >
                    仅看含外设详情
                  </button>
                  <button
                    type="button"
                    aria-pressed={onlyRecent}
                    onClick={() => {
                      setOnlyRecent((v) => !v);
                    }}
                    className="prodb-btn"
                  >
                    只看近一年更新
                  </button>
                </>
              )}
            </div>

            {/* Region filter (wiki tab only) */}
            {sourceTab === 'wiki' && (
              <div className="prodb-field">
                <span id="prodb-region-label" className="prodb-field-label">
                  赛区
                </span>
                <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="prodb-region-label">
                  <button
                    type="button"
                    aria-pressed={regionFilter === 'all'}
                    onClick={() => {
                      setRegionFilter('all');
                      setTeamFilter('all');
                    }}
                    className="prodb-btn"
                  >
                    全部赛区 ({regionCounts.all})
                  </button>
                  {REGION_ORDER.map((r) => {
                    const active = regionFilter === r;
                    return (
                      <button
                        key={r}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setRegionFilter(r);
                          setTeamFilter('all');
                        }}
                        className="prodb-btn"
                      >
                        {REGION_LABELS[r]} ({regionCounts[r] || 0})
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </Suspense>

      {sourceTab === 'dynamic' && (
        <div className="space-y-2 text-xs" role="group" aria-label="选手筛选">
          <div className="prodb-filter-row">
            <div className="prodb-field">
              <span id="prodb-scope-label" className="prodb-field-label">
                地区
              </span>
              <div role="group" aria-labelledby="prodb-scope-label" className="prodb-seg">
                {([
                  { id: 'cn', label: '国内 / APAC-S' },
                  { id: 'global', label: '海外' },
                  { id: 'all', label: '全部' },
                ] as const).map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={liveScope === id}
                    onClick={() => setLiveScope(id)}
                    className="prodb-seg-btn"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="prodb-field">
              <label htmlFor="prodb-role-select" className="prodb-field-label">
                身份
              </label>
              <select
                id="prodb-role-select"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.currentTarget.value as typeof roleFilter)}
                className="prodb-select"
              >
                <option value="all">全部身份</option>
                <option value="pro">现役 PRO</option>
                <option value="former">退役 / 暂无席位</option>
                <option value="cc">CC 选手</option>
                <option value="creator">主播</option>
              </select>
            </div>

            <label className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={onlyLiveNow}
                onChange={(e) => setOnlyLiveNow(e.currentTarget.checked)}
                className="h-3.5 w-3.5 cursor-pointer accent-[var(--accent)]"
              />
              直播中
            </label>

            <button
              type="button"
              aria-expanded={moreFiltersOpen}
              aria-controls="dynamic-more-filters"
              onClick={() => setMoreFiltersOpen((open) => !open)}
              className="prodb-btn"
            >
              更多筛选
              {moreFilterCount > 0 && (
                <span className="rounded bg-[var(--accent-soft)] px-1.5 text-[var(--accent-text)]">
                  <span className="sr-only">已选</span>
                  {moreFilterCount}
                </span>
              )}
              <ChevronDown aria-hidden="true" className={`h-3.5 w-3.5 transition-transform ${moreFiltersOpen ? 'rotate-180' : ''}`} />
            </button>

            {hasFilters && (
              <button
                type="button"
                onClick={clearDynamicFilters}
                className="prodb-btn"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
                清空筛选
              </button>
            )}
          </div>
          <div id="dynamic-more-filters" hidden={!moreFiltersOpen}>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-[var(--border-subtle)] pt-2">
              <label className="inline-flex min-h-8 cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={onlyChampions}
                  onChange={(e) => setOnlyChampions(e.currentTarget.checked)}
                  className="h-3.5 w-3.5 cursor-pointer accent-[var(--accent)]"
                />
                世界冠军
              </label>
              <label className="inline-flex min-h-8 cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={onlyPredator}
                  onChange={(e) => setOnlyPredator(e.currentTarget.checked)}
                  className="h-3.5 w-3.5 cursor-pointer accent-[var(--accent)]"
                />
                世一猎 / 猎杀榜
              </label>
            </div>
          </div>
        </div>
      )}
    </>
  );

  // Keep large card trees stable during the immediate input render.
  const dynamicContent = useMemo(() => {
    if (sourceTab !== 'dynamic') return null;
    return (
      <div>
        {dynamicStreamers.length === 0 ? (
          <div className="border-y border-[var(--border-subtle)] py-8 text-center text-xs text-[var(--text-muted)]">
            <p role="status">没有符合条件的选手或主播</p>
            <button
              type="button"
              onClick={() => {
                clearDynamicFilters();
                setSearchQuery('');
              }}
              className="prodb-btn mt-3"
            >
              清除筛选及搜索
            </button>
          </div>
        ) : (
          <div className="prodb-player-list">
            {dynamicStreamers.slice(0, dynamicVisibleCount).map((p) => {
              const isSelected = activePlayerId === p.id;
              const vc = visits[p.id] || 0;
              const liveInfo = p.links?.bilibiliUid ? liveMap[p.links.bilibiliUid] : undefined;
              const isLive = livePlayerIds.has(p.id);
              const isReplay = !isLive && liveInfo?.liveStatus === 2;
              const liveTitle = liveInfo?.liveStatus === 1 ? liveInfo.title : undefined;
              const fresh = getFreshnessInfo(p.verifiedDate);
              const followers = PLAYER_FOLLOWERS[p.id];
              const role = getPlayerRoleFlags(p);
              const champ = getChampionMeta(p);
              const pred = getPredatorMeta(p.id, p.name, p.links?.twitch);
              const isHeroChamp = Boolean(champ);
              const isPredHero = !champ && Boolean(pred);
              const isFeatured = isHeroChamp || isPredHero;
              const photoSrc = p.photoUrl
                ? /^https?:\/\//i.test(p.photoUrl)
                  ? p.photoUrl
                  : `${import.meta.env.BASE_URL}${p.photoUrl}`
                : undefined;
              return (
                <article
                  key={p.id}
                  onClick={() => {
                    recordVisit(p.id);
                    setSelectedDetail({ kind: 'dynamic', profile: p });
                  }}
                  data-selected={isSelected ? 'true' : undefined}
                  data-tier={isHeroChamp ? 'champion' : isPredHero ? 'predator' : undefined}
                  className="group streamer-card prodb-player-item"
                >
                  {isFeatured && photoSrc && (
                    <aside className="absolute inset-y-4 right-3 hidden max-h-[220px] w-[18%] flex-col items-end gap-1.5 text-right text-xs text-[var(--text-muted)] lg:flex">
                      <img
                        src={photoSrc}
                        alt=""
                        loading="lazy"
                        className="min-h-0 w-full flex-1 rounded-lg object-cover object-top"
                      />
                      {champ && p.bio?.team && <span>{p.bio.team}</span>}
                    </aside>
                  )}

                  <div className={`flex flex-col ${isFeatured && photoSrc ? 'lg:pr-[21%]' : ''}`}>
                    <div className="grid items-start gap-2.5 md:grid-cols-[minmax(0,1fr)_auto]">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="shrink-0">
                            <PlayerAvatar decorative name={p.name} region={p.region} avatarUrl={p.avatarUrl} />
                          </div>
                          <h2 className="text-[15px] font-semibold leading-5 text-[var(--text-primary)]">
                            <button
                              type="button"
                              className="break-words text-left hover:underline"
                              aria-label={`查看 ${p.name} 详情`}
                            >
                              {p.name}
                            </button>
                          </h2>
                          {champ && (
                            <span
                              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold"
                              style={{
                                backgroundColor: 'var(--warning-soft)',
                                color: 'var(--warning)',
                              }}
                            >
                              <Trophy className="h-3 w-3" />
                              {champ.badgeText}
                            </span>
                          )}
                          {pred && (
                            <span
                              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold"
                              style={{
                                backgroundColor: 'var(--danger-soft)',
                                color: 'var(--danger)',
                              }}
                              title={`来源：${pred.sourceUrl}`}
                            >
                              <Flame className="h-3 w-3" />
                              {pred.badgeLabel}
                            </span>
                          )}
                          <CompetitionBadges role={role} />
                          {role.isCreator && (
                            <span className="text-[11px] font-medium text-[var(--text-muted)]">
                              · 主播
                            </span>
                          )}
                          {(isLive || liveInfo) && (
                            <span
                              className="inline-flex items-center gap-1 text-[11px] font-semibold"
                              style={{
                                color: isLive
                                  ? 'var(--success)'
                                  : isReplay
                                    ? 'var(--warning)'
                                    : 'var(--text-muted)',
                              }}
                              title={(isLive ? liveTitle : liveInfo?.title) || undefined}
                            >
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{
                                  backgroundColor: isLive
                                    ? 'var(--success)'
                                    : isReplay
                                      ? 'var(--warning)'
                                      : 'var(--text-muted)',
                                }}
                              />
                              {isLive
                                ? liveInfo?.liveStatus === 1
                                  ? `直播中${liveTitle ? ` · ${liveTitle.slice(0, 14)}` : ''}`
                                  : 'Twitch 直播中'
                                : isReplay
                                  ? '轮播中'
                                  : '未开播'}
                            </span>
                          )}
                          {vc > 0 && sortMode === 'visits' && (
                            <span className="text-xs text-[var(--text-muted)]">访问 {vc} 次</span>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-[var(--text-secondary)]">
                          {followers && (
                            <span title={formatFollowerBreakdown(followers)}>{formatFollowerBadgeLabel(followers)}</span>
                          )}
                          {followers && <span>{formatTrafficBadgeLabel(followers)}</span>}
                          {(fresh.tone === 'stale' || sortMode === 'updated') && (
                            <span title={fresh.label}>
                              <span className="hidden sm:inline">{fresh.label} · </span>
                              {p.verifiedDate}
                            </span>
                          )}
                          <details
                            open={Boolean(openMetaIds[p.id])}
                            onToggle={(event) => {
                              const isOpen = event.currentTarget.open;
                              setOpenMetaIds((prev) =>
                                Boolean(prev[p.id]) === isOpen ? prev : { ...prev, [p.id]: isOpen },
                              );
                            }}
                            onClick={(event) => event.stopPropagation()}
                            className="max-w-full"
                          >
                            <summary className="cursor-pointer hover:underline">资料说明</summary>
                            {openMetaIds[p.id] && (
                              <>
                                <p className="mt-1 break-words">
                                  {[p.tag, champ?.watermark, pred?.shortLabel, p.sourceLabel, p.verifiedDate, fresh.label]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                                {role.url && (
                                  <a
                                    className="mt-1 inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
                                    href={role.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    {role.description} <ExternalLink className="h-3 w-3 shrink-0" />
                                  </a>
                                )}
                                {champ && <p className="mt-1">{champ.pills.join(' · ')}</p>}
                                {followers && (
                                  <p className="mt-1 whitespace-pre-line">{formatFollowerBreakdown(followers)}</p>
                                )}
                              </>
                            )}
                          </details>
                        </div>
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
                            className="prodb-btn"
                          >
                            查看来源 <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleUseDynamicEntry(p);
                          }}
                          className="prodb-btn-primary primary-action"
                        >
                          {isSelected && <Check className="h-3.5 w-3.5" />}
                          {isSelected ? '当前参考' : '设为当前参考'}
                        </button>
                      </div>
                    </div>

                    {(p.sensitivityMeta || p.autoApply.resolutionLabel || p.autoApply.fov > 0) && (
                      <div className="prodb-spec-strip">
                        {p.sensitivityMeta?.dpi && (
                          <span className="prodb-spec-item">
                            <span className="prodb-spec-key">DPI</span>
                            <span className="prodb-spec-val">{p.sensitivityMeta.dpi}</span>
                          </span>
                        )}
                        {p.sensitivityMeta?.sens !== undefined && (
                          <span className="prodb-spec-item">
                            <span className="prodb-spec-key">Sens</span>
                            <span className="prodb-spec-val">{p.sensitivityMeta.sens}</span>
                          </span>
                        )}
                        {p.sensitivityMeta?.edpi && (
                          <span className="prodb-spec-item">
                            <span className="prodb-spec-key">eDPI</span>
                            <span className="prodb-spec-val">{p.sensitivityMeta.edpi}</span>
                          </span>
                        )}
                        {p.sensitivityMeta?.ads && (
                          <span className="prodb-spec-item max-w-[13rem] truncate" title={`ADS ${p.sensitivityMeta.ads}`}>
                            <span className="prodb-spec-key">ADS</span>
                            <span>{p.sensitivityMeta.ads}</span>
                          </span>
                        )}
                        {p.autoApply.fov > 0 && (
                          <span className="prodb-spec-item">
                            <span className="prodb-spec-key">FOV</span>
                            <span>{p.autoApply.fov}</span>
                          </span>
                        )}
                        {p.autoApply.resolutionLabel && (
                          <span className="prodb-spec-item">
                            <span>{p.autoApply.resolutionLabel}</span>
                          </span>
                        )}
                      </div>
                    )}

                    {p.peripherals && (
                      <div className="prodb-gear-grid">
                        {(
                          [
                            ['mouse', p.peripherals.mouse, Mouse, ''],
                            ['skates', p.peripherals.skates, Sparkles, '脚贴：'],
                            ['keyboard', p.peripherals.keyboard, Keyboard, ''],
                            ['monitor', p.peripherals.monitor, Monitor, ''],
                            ['headset', p.peripherals.headset, Headphones, ''],
                            ['earphones', p.peripherals.earphones, Headphones, '入耳：'],
                            ['controller', p.peripherals.controller, Gamepad2, ''],
                            ['mousepad', p.peripherals.mousepad, Mouse, '垫: '],
                          ] as Array<[string, string | undefined, typeof Mouse, string]>
                        ).map(([field, val, Icon, prefix]) => {
                          if (!val) return null;
                          const isCat = field !== 'skates';
                          const matched = isCat
                            ? matchPeripheralCatalog(val, field === 'earphones' ? 'headset' : (field as PeripheralCategory))
                            : null;
                          const model = peripheralModelLabel(val);
                          const content = (
                            <>
                              <PeripheralThumbnail item={matched} icon={Icon} className="h-6 w-6" />
                              <span className="line-clamp-2 min-w-0 break-words leading-[15px]">
                                {field === 'mousepad' && matched ? model : `${prefix}${model}`}
                              </span>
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
                              className="prodb-gear-item"
                              title={`${val} · 查看参数、在用选手与驱动`}
                            >
                              {content}
                            </button>
                          ) : (
                            <div key={field} className="prodb-gear-item" title={val}>
                              {content}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="mt-2.5 flex items-center gap-x-2 gap-y-2 border-t border-[var(--border-subtle)] pt-2 has-[details[open]]:flex-wrap sm:flex-wrap sm:gap-x-4">
                      <DisplaySettingsDisclosure playerId={p.id} monitor={p.peripherals?.monitor} />
                      <SocialPlatformLinks
                        links={p.links}
                        isLive={isLive}
                        onVisit={() => recordVisit(p.id)}
                        variant="default"
                      />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {dynamicStreamers.length > dynamicVisibleCount && (
          <div className="flex justify-center pt-3">
            <button
              type="button"
              onClick={() => setDynamicVisibleCount((count) => count + DYNAMIC_PAGE_SIZE)}
              className="prodb-btn"
            >
              展开更多（剩余 {dynamicStreamers.length - dynamicVisibleCount} 位）
            </button>
          </div>
        )}
      </div>
    );
  }, [
    sourceTab, clearDynamicFilters, livePlayerIds, openMetaIds,
    dynamicStreamers, dynamicVisibleCount, activePlayerId, sortMode, visits, liveMap, recordVisit, setSelectedDetail, handleUseDynamicEntry,
  ]);

  const handleOpenWikiDetail = useCallback(
    (entry: LiquipediaPlayerEntry, curated: PlayerPresetProfile | undefined) => {
      lastWikiFocusIdRef.current = entry.id;
      recordVisit(`lp_${entry.id}`);
      setSelectedDetail(curated ? { kind: 'dynamic', profile: curated } : { kind: 'wiki', entry });
    },
    [recordVisit, setSelectedDetail],
  );

  const handleClearWikiFilters = useCallback(() => {
    setSearchQuery('');
    setRegionFilter('all');
    setTeamFilter('all');
    setOnlyFullHw(false);
    setOnlyRecent(false);
  }, [setSearchQuery]);

  const handleConsumeWikiFocusRestore = useCallback(() => {
    setRestoreWikiFocusId(null);
  }, []);

  const wikiResetKey = `${wikiQuery}\0${regionFilter}\0${teamFilter}\0${Number(onlyFullHw)}\0${Number(onlyRecent)}\0${sortMode}\0${selectedGearFilter?.id ?? ''}`;

  const wikiContent = sourceTab === 'wiki' ? (
    <WikiPlayersVirtualGrid
      players={filteredWiki}
      resetKey={wikiResetKey}
      visits={visits}
      activePlayerId={activePlayerId}
      customStreamers={customStreamers}
      myDpi={myDpi}
      restoreFocusPlayerId={restoreWikiFocusId}
      onRestoreFocusConsumed={handleConsumeWikiFocusRestore}
      onRecordVisit={recordVisit}
      onOpenDetail={handleOpenWikiDetail}
      onUseWikiEntry={handleUseWikiEntry}
      onOpenSensitivityCalc={onOpenSensitivityCalc}
      onToast={onToast}
      onClearFilters={handleClearWikiFilters}
    />
  ) : null;

  function filterByGear(gear: string, catalogItem?: PeripheralCatalogItem) {
    clearDynamicFilters();
    setRegionFilter('all');
    setTeamFilter('all');
    setOnlyFullHw(false);
    setOnlyRecent(false);
    if (catalogItem) {
      const matched = findPeripheralCatalogUsers(catalogItem, allCuratedPlayers, liquipediaDb.players);
      setSelectedGearFilter(catalogItem);
      setSourceTab(matched.curated.length > 0 ? 'dynamic' : 'wiki');
      setQuery(gear);
      const total = matched.curated.length + matched.wiki.length;
      onToast(`已按外设「${gear}」筛选同款选手（共 ${total} 位）`, 'info');
      return;
    }
    const needle = gear.trim().toLowerCase();
    const hasCuratedMatch = needle.length > 0 && allCuratedPlayers.some((p) => {
      const periph = p.peripherals;
      if (!periph) return false;
      return [
        periph.mouse,
        periph.skates,
        periph.mousepad,
        periph.keyboard,
        periph.monitor,
        periph.headset,
        periph.earphones,
        periph.controller,
      ].some((v) => v?.toLowerCase().includes(needle));
    });
    setSelectedGearFilter(null);
    setSourceTab(hasCuratedMatch ? 'dynamic' : 'wiki');
    setQuery(gear);
    onToast(`已筛选使用「${gear}」的选手`, 'info');
  }

  const detailId = !selectedDetail ? '' : selectedDetail.kind === 'dynamic'
    ? selectedDetail.profile.id
    : `lp_${selectedDetail.entry.id}`;

  return (
    <div className="prodb-page">
      {controls}
      {sourceTab === 'dynamic' && (
        <div className="flex flex-wrap items-start gap-x-3 text-[var(--text-secondary)]">
          <LiveStreamersBar
            liveMap={liveMap}
            onLiveTwitchChange={setLiveTwitchIds}
            refreshingBili={checkingLive}
            onRefreshBili={() => void handleCheckLive(false)}
            onOpenProfile={openStreamerProfile}
          />
          <StreamerTrafficPanel />
        </div>
      )}
      {dynamicContent}
      {wikiContent}

      {compareItems.length > 0 && !compareOpen && !selectedDetail && (
        <button
          type="button"
          onClick={() => setCompareOpen(true)}
          className="fixed right-5 bottom-[var(--dock-clearance)] z-40 inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold shadow-lg transition-opacity hover:opacity-92"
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
            onClose={() => {
              setSelectedDetail(null);
              if (sourceTab === 'wiki' && lastWikiFocusIdRef.current) {
                setRestoreWikiFocusId(lastWikiFocusIdRef.current);
                lastWikiFocusIdRef.current = null;
              }
            }}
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
              onToast(`已将 ${src.name} 载入「工具箱 → 灵敏度换算」`, 'info');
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
