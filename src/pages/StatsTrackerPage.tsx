import { SummaryMonitor } from "../components/SummaryMonitor";
import { getSummarySessionState, startSummarySession } from "../lib/summarySession";
import { copyTextSafe } from '../lib/clipboard';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { MatchDatePickerPopover } from '../components/ui/MatchDatePickerPopover';

function LegendThumb({ src, label, sizeClass }: { src?: string | null; label: string; sizeClass: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (src && !failed && /^https:\/\//i.test(src)) {
    return (
      <img
        src={src}
        alt={label}
        className={`${sizeClass} shrink-0 object-cover`}
        style={{ backgroundColor: 'var(--bg-card)' }}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div
      className={`${sizeClass} flex shrink-0 items-center justify-center text-xs font-bold`}
      style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
    >
      {label.slice(0, 1)}
    </div>
  );
}
import { AlsApiKeyGuide } from "../components/AlsApiKeyGuide";
import { TeammateImpactCard, loadSquadStore, saveSquadStore, type SquadStore } from "../components/TeammateImpactCard";
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MatchActivityHeatmap, { parseMatchDateKey } from '../components/MatchActivityHeatmap';
import { lazy, Suspense } from 'react';
import {
  Camera,
  GripVertical,
  Search,
  UserPlus,
  Trash2,
  Activity,
  TrendingUp,
  TrendingDown,
  Plus,
  ExternalLink,
  KeyRound,
  Lock,
  Play,
  Square,
  RefreshCw,
} from 'lucide-react';
import {
  AppSettings,
  MatchRecord,
  PlayerSnapshot,
  SavedPlayer,
  SteamAccount,
  TrackerStatus,
  bridge,
  isTauri,
  loadSavedPlayers,
  saveSavedPlayers,
} from '../lib/tauriBridge';
import { DEFAULT_GITHUB_REPO } from '../config/endpoints';
import { RankCrest, SeasonRankChip } from '../components/RankBadgeCard';
import {
  formatRankDiv,
  formatSeasonLabel,
  legendToZh,
  loadSeasonRanks,
  mergeSeasonRecordsAndBadges,
  recordSeasonRank,
} from '../lib/rankProfile';
import { TiltCard } from '../components/ui/TiltCard';
import { SlidingNumber } from '../components/ui/SlidingNumber';

const RankingChart = lazy(() => import('../components/RankingChart'));

function SortableSavedChip({
  sp,
  onPick,
  onRemove,
}: {
  sp: SavedPlayer;
  onPick: (sp: SavedPlayer) => void;
  onRemove: (uid: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: sp.uid });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.65 : 1,
        backgroundColor: 'var(--bg-card-subtle)',
        borderColor: isDragging ? 'var(--accent)' : 'var(--border-subtle)',
        color: 'var(--text-secondary)',
      }}
      className="inline-flex items-center gap-1 rounded-lg border py-1 pl-2 pr-2.5 text-xs"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`拖拽调整 ${sp.name} 排序`}
        className="cursor-grab touch-none opacity-45 hover:opacity-90 active:cursor-grabbing"
      >
        <GripVertical className="h-3 w-3" />
      </button>
      <button type="button" onClick={() => onPick(sp)} className="cursor-pointer font-medium hover:underline">
        {sp.name} {sp.label ? `(${sp.label})` : ''}
      </button>
      <button
        type="button"
        onClick={() => onRemove(sp.uid)}
        className="cursor-pointer opacity-50 hover:opacity-100"
        title="移除"
      >
        <Trash2 className="h-3 w-3" />
      </button>
    </div>
  );
}

interface StatsTrackerPageProps {
  settings: AppSettings;
  onSaveSettings?: (next: AppSettings) => void;
  accent?: string;
  resolvedTheme: 'light' | 'dark';
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

export function StatsTrackerPage({ settings, onSaveSettings, resolvedTheme, accent, onToast }: StatsTrackerPageProps) {
  const [query, setQuery] = useState('');
  const [showKeyGuide, setShowKeyGuide] = useState(false);
  const [platform, setPlatform] = useState<'PC' | 'PS4' | 'X1' | 'SWITCH'>('PC');
  const [player, setPlayer] = useState<PlayerSnapshot | null>(null);
  const [isLive, setIsLive] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [savedPlayers, setSavedPlayers] = useState<SavedPlayer[]>(() => loadSavedPlayers());
  const [steamGuideOpen, setSteamGuideOpen] = useState(() => loadSavedPlayers().length === 0);
  const dndSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const handleSavedDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setSavedPlayers((prev) => {
      const oldIdx = prev.findIndex((p) => p.uid === active.id);
      const newIdx = prev.findIndex((p) => p.uid === over.id);
      if (oldIdx < 0 || newIdx < 0) return prev;
      const next = arrayMove(prev, oldIdx, newIdx);
      saveSavedPlayers(next);
      return next;
    });
  };
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [historyState, setHistoryState] = useState<{ accountKey: string; rows: MatchRecord[] }>({
    accountKey: '',
    rows: [],
  });
  const [gameStatus, setGameStatus] = useState<{ running: boolean; exeName: string | null }>({ running: false, exeName: null });
  const [localSteamAccounts, setLocalSteamAccounts] = useState<SteamAccount[]>([]);
  const [bindUidInput, setBindUidInput] = useState('');
  const [bindLabelInput, setBindLabelInput] = useState('');
  const [trackerStatus, setTrackerStatus] = useState<TrackerStatus>({
    active: false,
    uid: '',
    platform: 'PC',
    lastRp: null,
    lastPoll: null,
    gameRunning: false,
  });
  const [trackerTargetKey, setTrackerTargetKey] = useState(() => {
    const first = loadSavedPlayers()[0];
    return first ? `${first.platform}:${first.uid}` : '';
  });

  const trackerOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: { key: string; uid: string; platform: 'PC' | 'PS4' | 'X1' | 'SWITCH'; name: string; label: string }[] = [];
    for (const sp of savedPlayers) {
      const key = `${sp.platform}:${sp.uid}`;
      if (!seen.has(key)) {
        seen.add(key);
        list.push({ key, uid: sp.uid, platform: sp.platform, name: sp.name, label: `${sp.name} (${sp.uid})` });
      }
    }
    if (player) {
      const key = `${player.platform}:${player.uid}`;
      if (!seen.has(key)) {
        seen.add(key);
        list.push({ key, uid: player.uid, platform: player.platform, name: player.name, label: `${player.name} (${player.uid})` });
      }
    }
    if (trackerStatus.active && trackerStatus.uid) {
      const plat = (trackerStatus.platform as 'PC' | 'PS4' | 'X1' | 'SWITCH') || 'PC';
      const key = `${plat}:${trackerStatus.uid}`;
      if (!seen.has(key)) {
        seen.add(key);
        list.push({ key, uid: trackerStatus.uid, platform: plat, name: trackerStatus.uid, label: trackerStatus.uid });
      }
    }
    return list;
  }, [savedPlayers, player, trackerStatus.active, trackerStatus.uid, trackerStatus.platform]);

  const effectiveTrackerOption = useMemo(
    () => trackerOptions.find((o) => o.key === trackerTargetKey) ?? trackerOptions[0] ?? null,
    [trackerOptions, trackerTargetKey]
  );
  const effectiveTrackerKey = effectiveTrackerOption?.key ?? '';

  const historyPlayer = player
    ?? (effectiveTrackerOption
      ? savedPlayers.find((p) => `${p.platform}:${p.uid}` === effectiveTrackerOption.key)
        ?? (trackerStatus.uid && `${trackerStatus.platform}:${trackerStatus.uid}` === effectiveTrackerOption.key
          ? { uid: trackerStatus.uid, platform: effectiveTrackerOption.platform, name: effectiveTrackerOption.name }
          : undefined)
      : undefined)
    ?? savedPlayers[0];

  const historyPlatform = historyPlayer?.platform;
  const historyUid = historyPlayer?.uid;
  const historyPlayerName = historyPlayer && 'name' in historyPlayer && historyPlayer.name
    ? historyPlayer.name
    : historyUid ?? '';
  const accountKey = historyUid && historyPlatform ? `${historyPlatform}:${historyUid}` : '';
  const playerMatchesAccount = Boolean(player && `${player.platform}:${player.uid}` === accountKey);

  const activeAccountKeyRef = useRef(accountKey);
  activeAccountKeyRef.current = accountKey;
  const historyReqSeqRef = useRef(0);
  const activeSquadReqSeqRef = useRef(0);
  const searchSeqRef = useRef(0);
  const [recordingSnapshot, setRecordingSnapshot] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);

  const historyReady = !accountKey || historyState.accountKey === accountKey;
  const history = historyReady ? historyState.rows : [];

  const commitHistoryForAccount = useCallback((targetKey: string, rows: MatchRecord[], reqSeq?: number) => {
    if (activeAccountKeyRef.current !== targetKey) return;
    if (reqSeq !== undefined && reqSeq !== historyReqSeqRef.current) return;
    setHistoryState({ accountKey: targetKey, rows });
  }, []);

  const fetchHistoryForAccount = useCallback(async (targetPlatform: string, targetUid: string) => {
    const targetKey = `${targetPlatform}:${targetUid}`;
    const reqSeq = ++historyReqSeqRef.current;
    const rows = await bridge.getMatchHistory(targetPlatform, targetUid);
    commitHistoryForAccount(targetKey, rows, reqSeq);
    return rows;
  }, [commitHistoryForAccount]);

  const [squadStore, setSquadStore] = useState<SquadStore>(() => loadSquadStore(accountKey));

  useEffect(() => {
    const local = loadSquadStore(accountKey);
    setSquadStore(local);
    if (!historyPlatform || !historyUid || !accountKey) return;
    const targetKey = accountKey;
    const reqSeq = ++activeSquadReqSeqRef.current;
    void bridge.getActiveSquad(historyPlatform, historyUid).then((remote) => {
      if (activeAccountKeyRef.current !== targetKey || activeSquadReqSeqRef.current !== reqSeq) return;
      if (remote.length > 0) {
        const mergedFriends = Array.from(new Set([...local.friends, ...remote]));
        const synced = { ...local, friends: mergedFriends, activeSquad: remote };
        setSquadStore(synced);
        saveSquadStore(synced, targetKey);
      } else if (local.activeSquad.length > 0) {
        void bridge.setActiveSquad(historyPlatform, historyUid, local.activeSquad).catch(() => {});
      }
    }).catch(() => {});
  }, [accountKey, historyPlatform, historyUid]);

  const updateSquadStore = useCallback((next: SquadStore) => {
    setSquadStore((prev) => {
      const squadChanged =
        prev.activeSquad.length !== next.activeSquad.length ||
        prev.activeSquad.some((name, idx) => name !== next.activeSquad[idx]);
      if (squadChanged && historyPlatform && historyUid) {
        activeSquadReqSeqRef.current += 1;
        void bridge.setActiveSquad(historyPlatform, historyUid, next.activeSquad).catch(() => {});
      }
      return next;
    });
    saveSquadStore(next, accountKey);
  }, [accountKey, historyPlatform, historyUid]);

  const toggleMatchTeammate = (matchId: number, friendName: string) => {
    if (!historyReady || !historyPlatform || !historyUid) return;
    const key = String(matchId);
    const targetKey = `${historyPlatform}:${historyUid}`;
    const row = history.find((r) => r.id === matchId);
    const current = Array.isArray(row?.teammates) ? row.teammates : (squadStore.matchTags[key] ?? []);
    const nextList = current.includes(friendName)
      ? current.filter(n => n !== friendName)
      : [...current, friendName].slice(-2);
    const nextTags = { ...squadStore.matchTags };
    if (nextList.length > 0) nextTags[key] = nextList;
    else delete nextTags[key];
    updateSquadStore({ ...squadStore, matchTags: nextTags });
    setHistoryState((prev) =>
      prev.accountKey === targetKey
        ? { ...prev, rows: prev.rows.map((r) => (r.id === matchId ? { ...r, teammates: nextList } : r)) }
        : prev
    );
    void bridge.setMatchTeammates(historyPlatform, historyUid, matchId, nextList).catch(() => {
      onToast('保存同排标记失败', 'warning');
    });
  };
  const [autoCapture, setAutoCapture] = useState(() => localStorage.getItem('apex-auto-capture') === 'true');
  const [viewer, setViewer] = useState<{ match: MatchRecord; url: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (viewer && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [viewer]);

  async function attach(match: MatchRecord, file: File) {
    if (!historyPlatform || !historyUid || !historyReady) return;
    const targetKey = `${historyPlatform}:${historyUid}`;
    try {
      if (file.size > 8388608) throw new Error('截图超过 8 MB');
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const screenshotPath = await bridge.uploadMatchScreenshot(historyPlatform, historyUid, match.id, data);
      setHistoryState((prev) =>
        prev.accountKey === targetKey
          ? { ...prev, rows: prev.rows.map((row) => (row.id === match.id ? { ...row, screenshotPath } : row)) }
          : prev
      );
      onToast('已保存结算图', 'success');
    } catch (err) {
      onToast(String(err), 'warning');
    }
  }

  const [trackerBusy, setTrackerBusy] = useState(false);
  const lastSeenRpRef = useRef<number | null>(null);

  const toSteam64 = (steamId3: string): string => {
    try {
      return (BigInt(steamId3) + 76561197960265728n).toString();
    } catch {
      return '';
    }
  };

  const handleBindByUid = async () => {
    const cleanUid = bindUidInput.trim();
    if (!/^\d{6,}$/.test(cleanUid)) {
      onToast('请输入从 ALS 网站查到的纯数字 EA UID（至少 6 位）', 'warning');
      return;
    }
    setQuery(cleanUid);
    setPlatform('PC');
    if (!await handleSearch(cleanUid, 'PC')) return;
    const exists = savedPlayers.some((p) => p.uid === cleanUid);
    if (!exists) {
      const next = [
        { uid: cleanUid, name: bindLabelInput.trim() || `EA-${cleanUid.slice(-4)}`, platform: 'PC' as const, label: 'UID 绑定' },
        ...savedPlayers,
      ];
      setSavedPlayers(next);
      saveSavedPlayers(next);
    }
    setTrackerTargetKey(`PC:${cleanUid}`);
    setSteamGuideOpen(false);
    setBindUidInput('');
    setBindLabelInput('');
    onToast(`已绑定 EA UID：${cleanUid}`, 'success');
  };

  const formatNowTs = () => {
    const now = new Date();
    return `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(
      now.getHours(),
    ).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  };

  const recordLiveSnapshot = async (snap: PlayerSnapshot, currentList: MatchRecord[]) => {
    const lastRp = currentList[currentList.length - 1]?.rpAfter;
    if (lastRp === snap.rp && currentList.length > 0) return currentList;
    const before = lastRp ?? snap.rp;
    const delta = snap.rp - before;
    const targetKey = `${snap.platform}:${snap.uid}`;
    const reqSeq = ++historyReqSeqRef.current;
    const next = await bridge.recordMatchSnapshot({
      timestamp: formatNowTs(),
      mapName: currentList.length === 0 ? '初始基准点' : '实时快照',
      legend: snap.selectedLegend.split(' ')[0] || '未知传奇',
      rpBefore: before,
      rpAfter: snap.rp,
      rpDelta: delta,
    }, snap.platform, snap.uid);
    commitHistoryForAccount(targetKey, next, reqSeq);
    return next;
  };

  const handleSearch = async (targetQuery = query, targetPlatform = platform, overrideSettings = settings) => {
    if (!targetQuery.trim()) return false;
    const seq = ++searchSeqRef.current;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await bridge.searchPlayer(targetQuery, targetPlatform, overrideSettings);
      if (seq !== searchSeqRef.current) return false;
      setPlayer(res.error || !res.live ? null : res.player);
      setIsLive(!res.error && res.live && !!res.player);
      if (res.error || !res.live || !res.player) {
        const error = res.error || '未查到实时玩家数据';
        setSearchError(error);
        onToast(error, 'warning');
        return false;
      }
      const targetKey = `${res.player.platform}:${res.player.uid}`;
      activeAccountKeyRef.current = targetKey;
      if (!trackerStatus.active) {
        setTrackerTargetKey(targetKey);
      }
      const latestList = await fetchHistoryForAccount(res.player.platform, res.player.uid);
      if (seq !== searchSeqRef.current) return false;
      const lastRp = latestList[latestList.length - 1]?.rpAfter;
      if (latestList.length === 0 || lastRp !== res.player.rp) {
        await recordLiveSnapshot(res.player, latestList);
        if (seq !== searchSeqRef.current) return false;
        onToast(
          latestList.length === 0
            ? `已记录起始 RP：${res.player.rp}`
            : `已记录 RP 变化：${res.player.rp - (lastRp ?? res.player.rp) >= 0 ? '+' : ''}${res.player.rp - (lastRp ?? res.player.rp)} RP`,
          'success',
        );
      }
      return true;
    } catch (err) {
      if (seq !== searchSeqRef.current) return false;
      onToast(`查询或记录失败：${String(err)}`, 'warning');
      return false;
    } finally {
      if (seq === searchSeqRef.current) setSearching(false);
    }
  };

  useEffect(() => {
    let active = true;
    setSelectedDate(null);
    setConfirmingClear(false);
    historyReqSeqRef.current += 1;
    if (!historyUid || !historyPlatform) {
      setHistoryState({ accountKey: '', rows: [] });
      return () => { active = false; };
    }
    const targetKey = `${historyPlatform}:${historyUid}`;
    setHistoryState((prev) => (prev.accountKey === targetKey ? prev : { accountKey: '', rows: [] }));
    void fetchHistoryForAccount(historyPlatform, historyUid).catch(() => {
      if (active) onToast('读取战绩失败', 'warning');
    });
    return () => { active = false; };
  }, [historyPlatform, historyUid, fetchHistoryForAccount, onToast]);

  useEffect(() => {
    bridge.getGameProcessStatus().then(setGameStatus).catch(() => {});
    bridge.getTrackerStatus().then((st) => {
      setTrackerStatus(st);
      lastSeenRpRef.current = st.lastRp;
      if (st.uid) setTrackerTargetKey(`${st.platform || 'PC'}:${st.uid}`);
    }).catch(() => {});
    bridge.listSteamAccounts().then((r) => setLocalSteamAccounts(r.accounts)).catch(() => {});
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      bridge.getGameProcessStatus().then(setGameStatus).catch(() => {});
      bridge.getTrackerStatus().then((st) => {
        setTrackerStatus(st);
        if (
          historyUid &&
          historyPlatform &&
          st.uid === historyUid &&
          st.platform === historyPlatform &&
          st.lastRp !== null &&
          st.lastRp !== lastSeenRpRef.current
        ) {
          void fetchHistoryForAccount(historyPlatform, historyUid).catch(() => {});
        }
        lastSeenRpRef.current = st.lastRp;
      }).catch(() => {});
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [historyPlatform, historyUid, fetchHistoryForAccount]);

  const handleSaveInlineKey = (cleanKey: string) => {
    const clean = cleanKey.trim();
    if (!clean) {
      onToast('请先粘贴从 portal.apexlegendsapi.com 获取的 API Key', 'warning');
      return;
    }
    const next = { ...settings, alsApiKey: clean };
    onSaveSettings?.(next);
    if (query.trim()) {
      void handleSearch(query, platform, next);
    }
  };

  const handleToggleAutoTracker = async () => {
    setTrackerBusy(true);
    try {
      if (trackerStatus.active) {
        const st = await bridge.stopAutoTracker();
        setTrackerStatus(st);
        onToast('已停止自动追分', 'info');
        return;
      }
      const targetUid = (effectiveTrackerOption?.uid || player?.uid || query).trim();
      const targetPlatform = effectiveTrackerOption?.platform ?? player?.platform ?? platform;
      if (!targetUid) {
        onToast('请先选择或输入要追踪的玩家 UID / ID', 'warning');
        return;
      }
      if (!settings.alsApiKey.trim()) {
        onToast('请先在设置中填入 ALS API Key', 'warning');
      }
      const st = await bridge.startAutoTracker(
        targetUid,
        targetPlatform,
        settings.alsApiKey.trim(),
        Math.max(20, settings.autoTrackIntervalSec || 45),
        autoCapture,
      );
      setTrackerStatus(st);
      if (autoCapture && isTauri() && navigator.userAgent.includes('Windows') && !getSummarySessionState().active) {
        const acct = `${targetPlatform}:${targetUid}`;
        const savedSlot = localStorage.getItem('apex-summary:v1:' + acct + ':slot');
        const slot = savedSlot === '0' ? 0 : savedSlot === '2' ? 2 : 1;
        void startSummarySession({ account: acct, slot, automatic: true });
      }
      onToast(
        autoCapture
          ? `已开启自动追分与结算图识别（${targetUid} · 每 ${Math.max(20, settings.autoTrackIntervalSec || 45)}s 轮询）`
          : `已开启自动追分（${targetUid} · 每 ${Math.max(20, settings.autoTrackIntervalSec || 45)}s 轮询）`,
        'success',
      );
    } catch (e) {
      onToast(`切换自动追分失败：${String(e)}`, 'warning');
    } finally {
      setTrackerBusy(false);
    }
  };

  const [seasonRecords, setSeasonRecords] = useState<ReturnType<typeof loadSeasonRanks>>([]);

  useEffect(() => {
    if (!player) {
      setSeasonRecords([]);
      return;
    }
    setSeasonRecords(isLive ? recordSeasonRank(player) : loadSeasonRanks(player.platform, player.uid));
  }, [player, isLive]);

  const handleSaveCurrent = () => {
    if (!player) return;
    if (savedPlayers.some((p) => p.uid === player.uid)) {
      onToast('该账号已在收藏列表中', 'info');
      return;
    }
    const next = [...savedPlayers, { uid: player.uid, name: player.name, platform: player.platform }];
    setSavedPlayers(next);
    saveSavedPlayers(next);
    onToast(`已收藏 ${player.name}`, 'success');
  };

  const handleRemoveSaved = (uid: string) => {
    const removed = savedPlayers.find((p) => p.uid === uid);
    const next = savedPlayers.filter((p) => p.uid !== uid);
    setSavedPlayers(next);
    saveSavedPlayers(next);
    if (removed && trackerTargetKey === `${removed.platform}:${removed.uid}`) {
      const removedKey = `${removed.platform}:${removed.uid}`;
      const fallback = next[0]
        ? `${next[0].platform}:${next[0].uid}`
        : player && `${player.platform}:${player.uid}` !== removedKey
          ? `${player.platform}:${player.uid}`
          : '';
      setTrackerTargetKey(fallback);
    }
  };

  const handleRecordCurrentSnapshot = async () => {
    if (!player || !isLive || !playerMatchesAccount || !historyPlatform || !historyUid || !historyReady || recordingSnapshot) {
      if (!recordingSnapshot) onToast('请先搜索获取到实时玩家数据后再记录', 'warning');
      return;
    }
    const targetKey = `${historyPlatform}:${historyUid}`;
    setRecordingSnapshot(true);
    try {
      const res = await bridge.searchPlayer(historyUid, historyPlatform, settings);
      if (activeAccountKeyRef.current !== targetKey) return;
      if (res.error || !res.live || !res.player) {
        onToast(res.error || '刷新实时 RP 失败，未写入记录', 'warning');
        return;
      }
      const freshPlayer = res.player;
      setPlayer(freshPlayer);
      const latestList = await fetchHistoryForAccount(historyPlatform, historyUid);
      if (activeAccountKeyRef.current !== targetKey) return;
      const lastRp = latestList[latestList.length - 1]?.rpAfter;
      if (latestList.length > 0 && lastRp === freshPlayer.rp) {
        onToast(`当前 RP（${freshPlayer.rp}）与最新记录一致，无需重复记录`, 'info');
        return;
      }
      const before = lastRp ?? freshPlayer.rp;
      const delta = freshPlayer.rp - before;
      const reqSeq = ++historyReqSeqRef.current;
      const next = await bridge.recordMatchSnapshot({
        timestamp: formatNowTs(),
        mapName: latestList.length === 0 ? '初始基准点' : '手动快照',
        legend: freshPlayer.selectedLegend.split(' ')[0] || '未知传奇',
        rpBefore: before,
        rpAfter: freshPlayer.rp,
        rpDelta: delta,
      }, historyPlatform, historyUid);
      commitHistoryForAccount(targetKey, next, reqSeq);
      onToast(`已记录最新 RP：${freshPlayer.rp}（${delta >= 0 ? `+${delta}` : delta} RP）`, 'success');
    } catch (err) {
      onToast(`记录失败：${String(err)}`, 'warning');
    } finally {
      setRecordingSnapshot(false);
    }
  };

  const handleClearHistory = async () => {
    if (!historyPlayer || !historyPlatform || !historyUid || !historyReady) return;
    const targetKey = `${historyPlatform}:${historyUid}`;
    setConfirmingClear(false);
    try {
      const deleted = await bridge.clearMatchHistory(historyPlatform, historyUid);
      historyReqSeqRef.current += 1;
      commitHistoryForAccount(targetKey, []);
      if (trackerStatus.uid === historyUid && trackerStatus.platform === historyPlatform) {
        lastSeenRpRef.current = null;
        setTrackerStatus(prev => ({ ...prev, lastRp: null }));
      }
      onToast(`已清空 ${deleted} 条记录`, 'success');
    } catch (err) {
      onToast(`清空失败：${String(err)}`, 'warning');
    }
  };

  const rows = selectedDate
    ? [...history].reverse().filter(m => parseMatchDateKey(m.timestamp) === selectedDate)
    : history.slice(-10).reverse();
  const totalDelta = history.reduce((acc, m) => acc + m.rpDelta, 0);
  const isSingleBaseline = history.length === 1 && history[0].mapName === '初始基准点';
  const trackingDifferentAccount =
    trackerStatus.active &&
    Boolean(trackerStatus.uid) &&
    `${trackerStatus.platform}:${trackerStatus.uid}` !== accountKey;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              战绩与追分
            </h1>
            {historyUid && historyPlatform && (
              <span
                className="rounded-full px-2.5 py-0.5 font-mono text-xs"
                style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
              >
                正在查看：{historyPlatform} · {historyPlayerName} ({historyUid})
              </span>
            )}
            {trackingDifferentAccount && (
              <span
                className="rounded-full px-2.5 py-0.5 font-mono text-xs"
                style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
              >
                正在追踪：{trackerStatus.platform} · {trackerStatus.uid}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            通过 UID 追踪排位 RP 变化并记录同排对局。
          </p>
        </div>

        <div
          className="inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-medium"
          style={{
            backgroundColor: gameStatus.running ? 'var(--success-soft)' : 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
            color: gameStatus.running ? 'var(--success)' : 'var(--text-secondary)',
          }}
        >
          <Activity className="h-3.5 w-3.5" />
          {gameStatus.running ? `已检测到 ${gameStatus.exeName}` : '未检测到游戏运行'}
        </div>
      </div>

      {/* Auto Tracker Controls */}
      <div className="gemini-surface rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold"
              style={{
                backgroundColor: trackerStatus.active ? 'var(--success-soft)' : 'var(--bg-card-subtle)',
                color: trackerStatus.active ? 'var(--success)' : 'var(--text-secondary)',
              }}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: trackerStatus.active ? 'var(--success)' : 'var(--text-muted)' }}
              />
              {trackerStatus.active ? '自动追分中' : '追分已暂停'}
            </span>

            <select
              value={effectiveTrackerKey}
              onChange={(e) => setTrackerTargetKey(e.target.value)}
              disabled={trackerStatus.active}
              className="rounded-lg border px-2.5 py-1.5 text-xs outline-none disabled:opacity-60"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            >
              {trackerOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>

            <span className="font-mono text-xs" style={{ color: 'var(--text-muted)' }}>
              间隔 {Math.max(20, settings.autoTrackIntervalSec || 45)}s
              {trackerStatus.lastError?.trim() && <span role="status" style={{ color: 'var(--accent-text)' }}> · {trackerStatus.lastError}</span>}
              {trackerStatus.lastPoll ? ` · 上次 ${trackerStatus.lastPoll}` : ''}
              {trackerStatus.lastRp !== null ? ` · RP ${trackerStatus.lastRp}` : ''}
            </span>
          </div>

          <div className="space-y-1 text-xs">
            <label className="flex items-center gap-2">
              <input type="checkbox" role="switch" checked={autoCapture}
                disabled={trackerBusy || trackerStatus.active || !isTauri()}
                onChange={e => {
                  localStorage.setItem('apex-auto-capture', String(e.target.checked));
                  setAutoCapture(e.target.checked);
                }} />
              追分时开启结算图识别
            </label>
            <p className="text-xs text-[var(--text-muted)]">建议使用无边框窗口以避免全屏黑屏，停止追分后可修改</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!historyPlatform || !historyUid}
              onClick={() => {
                if (historyPlatform && historyUid) {
                  void fetchHistoryForAccount(historyPlatform, historyUid).catch(() => {});
                }
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              title="刷新对局记录"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleToggleAutoTracker}
              disabled={trackerBusy}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
              style={{
                backgroundColor: trackerStatus.active ? 'var(--danger)' : 'var(--accent)',
                color: trackerStatus.active ? 'var(--danger-fg)' : 'var(--accent-fg)',
              }}
            >
              {trackerStatus.active ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {trackerStatus.active ? '停止追分' : '开启追分'}
            </button>
          </div>
        </div>
        {!settings.alsApiKey.trim() || showKeyGuide ? (
          <div className="mt-3 space-y-2">
            <AlsApiKeyGuide
              settings={settings}
              onSaveKey={(clean) => handleSaveInlineKey(clean)}
              onToast={onToast}
              saveLabel={query.trim() ? '保存并查询' : '保存并测试'}
            />
            {settings.alsApiKey.trim() && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowKeyGuide(false)}
                  className="cursor-pointer text-xs hover:underline"
                  style={{ color: 'var(--text-muted)' }}
                >
                  收起
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="h-3 w-3" style={{ color: 'var(--success)' }} />
              已配置 ALS API Key
            </span>
            <button
              type="button"
              onClick={() => setShowKeyGuide(true)}
              className="cursor-pointer font-medium hover:underline"
              style={{ color: 'var(--accent-text)' }}
            >
              更换 Key
            </button>
          </div>
        )}
      </div>

      {/* Search bar */}
      <div className="gemini-surface rounded-2xl p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={platform}
            onChange={(e) => setPlatform(e.target.value as 'PC' | 'PS4' | 'X1' | 'SWITCH')}
            className="rounded-lg border px-3 py-2 text-xs font-medium outline-none focus:border-[var(--accent)]"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          >
            <option value="PC">PC (Origin/Steam)</option>
            <option value="PS4">PlayStation</option>
            <option value="X1">Xbox</option>
            <option value="SWITCH">Switch</option>
          </select>
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 opacity-50" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
              placeholder="输入玩家 ID 或 UID…"
              className="w-full rounded-lg border py-2 pl-9 pr-3 text-xs outline-none focus:border-[var(--accent)]"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
          </div>
          <button
            type="button"
            onClick={() => handleSearch()}
            disabled={searching}
            className="cursor-pointer rounded-lg px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {searching ? '查询中…' : '搜索玩家'}
          </button>
        </div>

        {/* Saved chips (draggable via dnd-kit) */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>已绑定账号：</span>
          <DndContext sensors={dndSensors} collisionDetection={closestCenter} onDragEnd={handleSavedDragEnd}>
            <SortableContext items={savedPlayers.map((p) => p.uid)} strategy={horizontalListSortingStrategy}>
              {savedPlayers.map((sp) => (
                <SortableSavedChip
                  key={sp.uid}
                  sp={sp}
                  onPick={(item) => {
                    const target = /^\d{6,}$/.test(item.uid) ? item.uid : item.name;
                    setQuery(target);
                    setPlatform(item.platform);
                    void handleSearch(target, item.platform);
                  }}
                  onRemove={handleRemoveSaved}
                />
              ))}
            </SortableContext>
          </DndContext>
        </div>
      </div>

      {/* Steam UID lookup */}
      <details
        open={steamGuideOpen}
        onToggle={(e) => setSteamGuideOpen(e.currentTarget.open)}
        className="gemini-surface group rounded-2xl p-5"
      >
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            <KeyRound className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <span>用 Steam 查找 EA UID</span>
          </div>
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {steamGuideOpen ? '收起' : '展开'}
          </span>
        </summary>
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              Steam 昵称可能搜不到。请在 ALS 网站用 Steam 登录，再把数字 EA UID 粘贴到这里。
            </p>
            <button
              type="button"
              onClick={() => bridge.openExternalUrl('https://apexlegendsstatus.com/stats/')}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-opacity hover:opacity-90"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              前往 ALS
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          </div>

          {localSteamAccounts.length > 0 && (
            <div
              className="flex flex-wrap items-center gap-2 rounded-2xl border px-3.5 py-2.5 text-xs"
              style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
            >
              <span style={{ color: 'var(--text-muted)' }}>本机 Steam 账号：</span>
              {localSteamAccounts.map((acc) => {
                const s64 = toSteam64(acc.steamId3);
                return (
                  <div
                    key={acc.steamId3}
                    className="inline-flex items-center gap-1 rounded-lg border py-0.5 pl-2.5 pr-1 font-mono text-xs"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        if (!s64) {
                          onToast('无法复制 Steam64 ID', 'warning');
                          return;
                        }
                        const ok = await copyTextSafe(s64);
                        onToast(
                          ok ? `已复制 Steam64 ID (${s64})` : '复制失败',
                          ok ? 'info' : 'warning',
                        );
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 hover:underline"
                      title="复制 Steam64 ID"
                    >
                      <span>{acc.personaName}</span>
                      {s64 && <span style={{ color: 'var(--accent-text)' }}>{s64}</span>}
                    </button>
                    {s64 && (
                      <button
                        type="button"
                        onClick={() => bridge.openExternalUrl(`https://apexlegendsstatus.com/profile/uid/PC/${s64}`)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 font-sans text-xs font-medium hover:bg-[var(--bg-hover)]"
                        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                      >
                        打开 ALS 主页
                        <ExternalLink className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={bindUidInput}
              onChange={(e) => setBindUidInput(e.target.value)}
              placeholder="粘贴纯数字 EA UID"
              className="min-w-[220px] flex-1 rounded-lg border px-3.5 py-2 font-mono text-xs outline-none focus:border-[var(--accent)]"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            <input
              type="text"
              value={bindLabelInput}
              onChange={(e) => setBindLabelInput(e.target.value)}
              placeholder="备注名（可选）"
              className="w-40 rounded-lg border px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            />
            <button
              type="button"
              onClick={handleBindByUid}
              className="cursor-pointer rounded-lg px-4 py-2 text-xs font-semibold transition-colors"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              绑定 UID
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5" style={{ color: 'var(--success)' }} />
              在浏览器中登录 Steam。请勿在本工具中输入密码。
            </span>
            <details className="text-xs">
              <summary className="cursor-pointer select-none hover:text-[var(--text-secondary)]">数据与隐私</summary>
              <div className="mt-1.5 flex flex-wrap items-center gap-3">
                <span>仅通过公开 UID 查询 ALS 数据，不读写游戏内存。</span>
                <button
                  type="button"
                  onClick={() => bridge.openExternalUrl(`https://github.com/${DEFAULT_GITHUB_REPO}/blob/main/src-tauri/src/als.rs`)}
                  className="inline-flex cursor-pointer items-center gap-1 font-mono underline"
                  style={{ color: 'var(--accent-text)' }}
                >
                  als.rs <ExternalLink className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => bridge.openExternalUrl(`https://github.com/${DEFAULT_GITHUB_REPO}/blob/main/src-tauri/src/steam.rs`)}
                  className="inline-flex cursor-pointer items-center gap-1 font-mono underline"
                  style={{ color: 'var(--accent-text)' }}
                >
                  steam.rs <ExternalLink className="h-3 w-3" />
                </button>
              </div>
            </details>
          </div>
        </div>
      </details>

      {/* Search Error Banner */}
      {searchError && (
        <div
          className="liquid-glass-subtle flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        >
          <span className="leading-relaxed">{searchError}</span>
          {query.trim() && (
            <button
              type="button"
              onClick={() => {
                const q = query.trim();
                const url = /^\d{6,}$/.test(q)
                  ? `https://apexlegendsstatus.com/profile/uid/${platform}/${encodeURIComponent(q)}`
                  : `https://apexlegendsstatus.com/profile/${platform}/${encodeURIComponent(q)}`;
                bridge.openExternalUrl(url);
              }}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)', backgroundColor: 'var(--bg-card)' }}
            >
              在 ALS 官网查看「{query.trim()}」
              <ExternalLink className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {/* Player card */}
      {player && (() => {
        const seasonList = mergeSeasonRecordsAndBadges(seasonRecords, player.seasonBadges);
        const rankDivRoman = formatRankDiv(player.rankName, player.rankDiv);
        const stateText =
          player.state === 'inMatch' ? '对局中' : player.state === 'lobby' ? '大厅在线' : '离线';
        const partyText =
          player.partyFull === true ? '小队已满' : player.partyFull === false ? '小队未满' : '';
        return (
        <TiltCard className="p-6" intensity={4}>
          <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr]">
            <div className="min-w-0 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <LegendThumb
                    src={player.selectedLegendIcon}
                    label={legendToZh(player.selectedLegend)}
                    sizeClass="h-12 w-12 rounded-2xl border border-[var(--border-subtle)]"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {player.name}
                      </h2>
                      <span className="rounded-full px-2 py-0.5 text-xs font-medium" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                        {player.platform} · LV.{player.level}
                      </span>
                      <span className="rounded-full px-2 py-0.5 text-xs" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}>
                        {isLive ? '实时数据' : '演示快照'}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs" style={{ color: 'var(--text-muted)' }}>
                      <span>UID: {player.uid}</span>
                      <span>·</span>
                      <span>{stateText}{partyText ? ` · ${partyText}` : ''}</span>
                      <span>·</span>
                      <span>{legendToZh(player.selectedLegend)}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSaveCurrent}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  收藏
                </button>
              </div>

              {/* Current rank */}
              <div
                className="flex flex-wrap items-center gap-4 rounded-2xl border p-4"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
              >
                <RankCrest
                  rankName={player.rankName}
                  rankImg={player.rankImg ?? undefined}
                  seasonLabel={player.rankedSeason ? formatSeasonLabel(player.rankedSeason) : undefined}
                  size={64}
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                    <span>{player.rankedSeason ? formatSeasonLabel(player.rankedSeason) : '当前赛季'} · 排位段位</span>
                    {player.ladderPos && player.ladderPos > 0 && (
                      <span className="rounded-full px-2 py-0.5 font-mono font-semibold" style={{ backgroundColor: 'rgba(220,38,38,0.14)', color: '#ef4444' }}>
                        #{player.ladderPos}
                      </span>
                    )}
                    {player.topPercent && player.topPercent > 0 && !player.ladderPos && (
                      <span className="rounded-full px-2 py-0.5 font-mono" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
                        前 {player.topPercent.toFixed(1)}%
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-baseline gap-3">
                    <div className="text-lg font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                      {player.rankName} {rankDivRoman}
                    </div>
                    <div className="flex items-baseline gap-2">
                      <SlidingNumber value={player.rp} className="metric-value font-mono text-lg font-semibold" />
                      <span className="text-xs" style={{ color: 'var(--text-muted)' }}>RP</span>
                      {player.rpDelta !== 0 && (
                        <span
                          className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold"
                          style={{
                            backgroundColor: player.rpDelta >= 0 ? 'var(--success-soft)' : 'var(--danger-soft)',
                            color: player.rpDelta >= 0 ? 'var(--success)' : 'var(--danger)',
                          }}
                        >
                          {player.rpDelta >= 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                          {player.rpDelta >= 0 ? `+${player.rpDelta}` : player.rpDelta}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Per-season ranked badges */}
              <div className="space-y-1.5">
                <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                  赛季段位记录
                </div>
                {seasonList.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {seasonList.map((rec) => (
                      <SeasonRankChip key={rec.seasonKey} record={rec} />
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed px-3.5 py-2.5 text-xs" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
                    实时查询后会自动记录当前赛季最高段位与 RP。
                  </div>
                )}
              </div>
            </div>

            {/* Right: Top 3 Legends + Current Legend Trackers */}
            <div className="min-w-0 space-y-3">
              {player.topLegends && player.topLegends.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                    常用传奇 Top 3
                  </div>
                  <div className="space-y-2">
                    {player.topLegends.map((lg) => (
                      <div
                        key={lg.name}
                        className="flex items-center gap-3 rounded-2xl border px-3.5 py-2.5"
                        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
                      >
                        <LegendThumb
                          src={lg.icon}
                          label={legendToZh(lg.name)}
                          sizeClass="h-10 w-10 rounded-2xl"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {legendToZh(lg.name)}
                          </div>
                          <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-xs" style={{ color: 'var(--text-secondary)' }}>
                            <span>击杀 {lg.kills !== null && lg.kills !== undefined && lg.kills > 0 ? lg.kills.toLocaleString() : '—'}</span>
                            <span>伤害 {lg.damage !== null && lg.damage !== undefined && lg.damage > 0 ? lg.damage.toLocaleString() : '—'}</span>
                            <span>胜场 {lg.wins !== null && lg.wins !== undefined && lg.wins > 0 ? lg.wins.toLocaleString() : '—'}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                  当前追踪器（{legendToZh(player.selectedLegend)}）
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {player.trackers.map((t) => (
                    <div key={t.name} className="rounded-2xl px-3 py-2 text-center" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                      <div className="truncate text-xs" style={{ color: 'var(--text-muted)' }}>{t.name}</div>
                      <div className="mt-0.5 font-mono text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {t.value > 0 ? t.value.toLocaleString() : '—'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </TiltCard>
        );
      })()}

      <MatchActivityHeatmap
        history={history}
        resolvedTheme={resolvedTheme}
        selectedDate={selectedDate}
        onSelectDate={setSelectedDate}
      />

      {/* ECharts RP Trend */}
      <div className="gemini-surface rounded-2xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              RP 走势
            </h2>
            <span className="font-mono text-xs" style={{ color: 'var(--text-muted)' }}>
              {history.length} 条记录 · 净变动 {totalDelta >= 0 ? `+${totalDelta}` : totalDelta} RP
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isLive && player && playerMatchesAccount && historyReady && (
              <button
                type="button"
                disabled={recordingSnapshot}
                onClick={handleRecordCurrentSnapshot}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Plus className="h-3.5 w-3.5" />
                {recordingSnapshot ? '刷新记录中…' : '记录当前 RP'}
              </button>
            )}
            {historyPlayer && historyReady && history.length > 0 && (
              confirmingClear ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleClearHistory}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
                    style={{ backgroundColor: 'var(--danger)', color: 'var(--danger-fg)' }}
                  >
                    确认清空
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingClear(false)}
                    className="inline-flex cursor-pointer items-center rounded-lg border px-2.5 py-1.5 text-xs transition-colors hover:bg-[var(--bg-hover)]"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmingClear(true)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                  title={`清空 ${historyPlatform} · ${historyUid} 的记录`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  清空
                </button>
              )
            )}
          </div>
        </div>
        {history.length === 0 ? (
          <div
            className="flex h-44 items-center justify-center rounded-2xl border border-dashed px-6 text-center text-xs"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
          >
            还没有记录。搜索玩家后会保存当前 RP。
          </div>
        ) : (
          <>
            {isSingleBaseline && (
              <p className="mb-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                已记录起始 RP，分数变化后会显示走势。
              </p>
            )}
            <Suspense fallback={<div className="h-64" aria-busy="true" />}>
              <RankingChart history={history} resolvedTheme={resolvedTheme} accent={accent} />
            </Suspense>
          </>
        )}
      </div>

      <TeammateImpactCard
        history={history}
        historyAccountKey={historyReady ? accountKey : ''}
        store={squadStore}
        onChangeStore={updateSquadStore}
        accountKey={accountKey}
        selfName={playerMatchesAccount ? player!.name : ''}
        currentSeason={playerMatchesAccount ? (player!.rankedSeason ?? null) : null}
        seasonRecords={playerMatchesAccount ? seasonRecords : []}
      />

      {viewer && (
        <dialog ref={dialog} role="dialog" aria-modal="true" aria-label="对局结算图"
          onClose={() => setViewer(null)}
          onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}
          className="m-auto w-[94vw] max-w-6xl rounded-2xl border border-white/20 bg-slate-950/80 p-0 text-white shadow-2xl backdrop-blur-xl backdrop:bg-black/60 backdrop:backdrop-blur-sm">
          <div className="p-4">
            <header className="mb-3 flex items-center justify-between gap-3 text-sm">
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                <strong>结算图</strong>
                <span>{viewer.match.timestamp}</span><span>{viewer.match.mapName}</span>
                <span>RP 变动 {viewer.match.rpDelta > 0 ? '+' : ''}{viewer.match.rpDelta}</span>
                <span>结算 RP {viewer.match.rpAfter}</span>
              </div>
              <button className="shrink-0 rounded-lg bg-white/10 px-3 py-1 hover:bg-white/20"
                onClick={() => dialog.current?.close()}>关闭</button>
            </header>
            <img className="max-h-[76vh] w-full rounded-2xl object-contain" src={viewer.url} alt="对局结算截图" />
          </div>
        </dialog>
      )}
      {/* Match log table */}
      <div className="gemini-surface overflow-hidden rounded-2xl">
        <div className="border-b px-5 py-3 text-xs font-semibold" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}>
          <div className="flex flex-wrap items-center gap-3">
            最近对局
            <MatchDatePickerPopover
              history={history}
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
            />
            {selectedDate ? (
              <>
                <span className="rounded-full bg-[var(--accent-soft)] px-2 py-1 text-[var(--accent-text)]">
                  共 {rows.length} 场
                </span>
                <button type="button" className="cursor-pointer text-[var(--accent-text)] hover:underline" onClick={() => setSelectedDate(null)}>
                  清除筛选
                </button>
              </>
            ) : history.length > 10 && (
              <span className="font-normal text-[var(--text-muted)]">共 {history.length} 场，显示最近 10 场</span>
            )}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 bg-[var(--bg-card)]">
              <tr style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}>
                <th className="px-5 py-2.5 font-medium">时间</th>
                <th className="px-4 py-2.5 font-medium">地图</th>
                <th className="px-4 py-2.5 font-medium">传奇</th>
                <th className="px-4 py-2.5 text-right font-medium">变动</th>
                <th className="px-4 py-2.5 text-right font-medium">结算 RP</th>
                <th className="px-5 py-2.5 text-right font-medium">击杀 / 伤害增量</th>
                <th className="px-4 py-2.5 font-medium">同排好友</th>
                <th className="px-4 py-2.5 font-medium">截图</th>
              </tr>
            </thead>
            <tbody>
              {selectedDate && !rows.length && (
                <tr><td colSpan={8} className="p-5 text-center text-[var(--text-muted)]">{selectedDate} 暂无对局记录</td></tr>
              )}
              {rows.map((m) => (
                <tr key={m.id} className="border-t" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <td className="px-5 py-2.5 font-mono tabular-nums">{m.timestamp}</td>
                  <td className="px-4 py-2.5">{m.mapName}</td>
                  <td className="px-4 py-2.5">{m.legend}</td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums" style={{ color: m.rpDelta >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                    {m.rpDelta >= 0 ? `+${m.rpDelta}` : m.rpDelta}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono font-medium tabular-nums" style={{ color: 'var(--text-primary)' }}>
                    {m.rpAfter}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono tabular-nums">
                    {m.killsDelta ?? '--'} / {m.damageDelta ?? '--'}
                  </td>
                  <td className="px-4 py-2.5">
                    {squadStore.friends.length === 0 ? (
                      <span className="text-xs text-[var(--text-muted)]">—</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {squadStore.friends.map(name => {
                          const rowTags = Array.isArray(m.teammates) ? m.teammates : (squadStore.matchTags[String(m.id)] ?? []);
                          const tagged = rowTags.includes(name);
                          return (
                            <button
                              key={name}
                              type="button"
                              onClick={() => toggleMatchTeammate(m.id, name)}
                              className={`cursor-pointer rounded-lg px-2 py-0.5 text-xs transition-colors ${
                                tagged
                                  ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent-text)]'
                                  : 'bg-black/5 text-[var(--text-muted)] hover:text-[var(--text-primary)] dark:bg-white/10'
                              }`}
                            >
                              {tagged ? `✓ ${name}` : name}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5">
                    {m.screenshotPath && (
                      <button className="mr-3 inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2 py-1 text-[var(--accent-fg)] hover:brightness-110"
                        onClick={() => bridge.getMatchScreenshot(m.screenshotPath!)
                          .then(url => setViewer({ match: m, url })).catch(err => onToast(String(err), 'warning'))}>
                        <Camera size={13} />结算图
                      </button>
                    )}
                    <label className="cursor-pointer rounded-lg opacity-70 hover:opacity-100 focus-within:ring-2">
                      补图
                      <input type="file" className="sr-only" accept="image/png,image/jpeg" onChange={e => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) void attach(m, file);
                      }} />
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Settlement OCR Companion Tool */}
      <SummaryMonitor key={historyPlatform + ":" + historyUid} account={historyUid ? historyPlatform + ":" + historyUid : ""} player={playerMatchesAccount ? player : null} history={history} attach={attach} />
    </div>
  );
}
