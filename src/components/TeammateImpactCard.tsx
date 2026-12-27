import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Crown, Flame, Plus, ScanSearch, Skull, Trash2, UserPlus, Users } from 'lucide-react';
import type { MatchRecord } from '../lib/tauriBridge';
import { PlayerAvatar } from './PlayerAvatar';
import type { SeasonRankRecord } from '../lib/rankProfile';
import { formatSeasonLabel } from '../lib/rankProfile';
import type { SummaryRecord } from '../lib/summary';
import { loadSummaryRecords } from '../lib/summarySession';
import {
  TEAMMATE_ALIAS_EVENT,
  TEAMMATE_ALIAS_KEY,
  computeTeammateStats,
  loadMatchSeasonMap,
  loadTeammateDirectory,
  saveMatchSeasonMap,
  type TeammateComputedStat,
  type TeammateDirectory,
} from '../lib/teammateStats';

const STORAGE_KEY = 'apex-studio-match-squad-v1';

export interface SquadManualEntry {
  id: string;
  timestamp: string;
  rpDelta: number;
  teammates: string[];
  seasonKey?: string;
  seasonLabel?: string;
  note?: string;
}

export interface SquadStore {
  friends: string[];
  activeSquad: string[];
  /** matchId -> teammate names */
  matchTags: Record<string, string[]>;
  /** Optional quick manual entries when user wants to log a squad game directly */
  manualEntries: SquadManualEntry[];
}

const EMPTY_STORE: SquadStore = {
  friends: [],
  activeSquad: [],
  matchTags: {},
  manualEntries: [],
};

function storageKeyFor(account?: string) {
  return account ? `${STORAGE_KEY}:${account}` : STORAGE_KEY;
}

function readAliasNames(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(TEAMMATE_ALIAS_KEY) || '{}') as Record<
      string,
      { label?: string; name?: string }
    >;
    return Array.from(
      new Set(
        Object.values(raw)
          .map((v) => (typeof v?.label === 'string' ? v.label : typeof v?.name === 'string' ? v.name : '').trim())
          .filter(Boolean)
      )
    );
  } catch {
    return [];
  }
}

export function loadSquadStore(account?: string): SquadStore {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKeyFor(account)) || 'null') as Partial<SquadStore> | null;
    const aliasNames = readAliasNames();
    const friends = Array.from(
      new Set([...(parsed?.friends ?? []), ...aliasNames].map((s) => s.trim()).filter(Boolean))
    );
    return {
      friends,
      activeSquad: (parsed?.activeSquad ?? []).filter((n) => friends.includes(n)).slice(0, 2),
      matchTags: parsed?.matchTags && typeof parsed.matchTags === 'object' ? parsed.matchTags : {},
      manualEntries: Array.isArray(parsed?.manualEntries) ? parsed.manualEntries : [],
    };
  } catch {
    return { ...EMPTY_STORE, friends: readAliasNames() };
  }
}

export function saveSquadStore(store: SquadStore, account?: string) {
  try {
    localStorage.setItem(storageKeyFor(account), JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

function titleFor(stat: TeammateComputedStat): { text: string; tone: 'carry' | 'grief' | 'neutral' } {
  if (stat.avgRp >= 60) return { text: '上分核弹 · 纯大腿', tone: 'carry' };
  if (stat.totalRp > 0 && stat.winRate >= 60) return { text: '稳定带飞发动机', tone: 'carry' };
  if (stat.totalRp > 0) return { text: '福星队友', tone: 'carry' };
  if (stat.avgRp <= -40) return { text: '落地成盒赞助商', tone: 'grief' };
  if (stat.totalRp < 0 && stat.winRate <= 35) return { text: '全队减分引擎', tone: 'grief' };
  if (stat.totalRp < 0) return { text: '暗中演我嫌疑人', tone: 'grief' };
  return { text: '五五开吉祥物', tone: 'neutral' };
}

interface TeammateImpactCardProps {
  history: MatchRecord[];
  store: SquadStore;
  onChangeStore: (next: SquadStore) => void;
  accountKey?: string;
  currentSeason?: string | null;
  seasonRecords?: SeasonRankRecord[];
}

export function TeammateImpactCard({
  history,
  store,
  onChangeStore,
  accountKey = '',
  currentSeason = null,
  seasonRecords = [],
}: TeammateImpactCardProps) {
  const [newFriend, setNewFriend] = useState('');
  const [sortMode, setSortMode] = useState<'carry' | 'grief'>('carry');
  const [selectedSeason, setSelectedSeason] = useState<string>('all');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [quickRp, setQuickRp] = useState('');
  const [quickNote, setQuickNote] = useState('');
  const [showQuickForm, setShowQuickForm] = useState(false);
  const [summaryRecords, setSummaryRecords] = useState<SummaryRecord[]>(() =>
    accountKey ? loadSummaryRecords(accountKey) : []
  );
  const [directory, setDirectory] = useState<TeammateDirectory>(() => loadTeammateDirectory());
  const [seasonMap, setSeasonMap] = useState<Record<string, string>>(() => loadMatchSeasonMap(accountKey));
  const autoTaggedIdsRef = useRef<Set<string>>(new Set());

  // Sync OCR summary records, teammate UID directory, and match season map
  useEffect(() => {
    setSummaryRecords(accountKey ? loadSummaryRecords(accountKey) : []);
    setSeasonMap(loadMatchSeasonMap(accountKey));
  }, [accountKey]);

  useEffect(() => {
    const onSummaryUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ account?: string; records?: SummaryRecord[] }>).detail;
      if (!detail || detail.account !== accountKey) return;
      setSummaryRecords(detail.records ?? loadSummaryRecords(accountKey));
    };
    const onAliasUpdated = () => {
      setDirectory(loadTeammateDirectory());
      // Keep manual friends list synced with newly labeled OCR aliases
      const aliases = readAliasNames();
      if (aliases.length > 0) {
        const merged = Array.from(new Set([...store.friends, ...aliases]));
        if (merged.length !== store.friends.length) {
          onChangeStore({ ...store, friends: merged });
        }
      }
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === TEAMMATE_ALIAS_KEY) {
        setDirectory(loadTeammateDirectory());
      } else if (accountKey && ev.key === `apex-summary:v1:${accountKey}`) {
        setSummaryRecords(loadSummaryRecords(accountKey));
      }
    };
    window.addEventListener('apex-summary-records-updated', onSummaryUpdated);
    window.addEventListener(TEAMMATE_ALIAS_EVENT, onAliasUpdated);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('apex-summary-records-updated', onSummaryUpdated);
      window.removeEventListener(TEAMMATE_ALIAS_EVENT, onAliasUpdated);
      window.removeEventListener('storage', onStorage);
    };
  }, [accountKey, store, onChangeStore]);

  // Persist current rankedSeason against newly recorded matches so per-season stats stay exact later
  useEffect(() => {
    if (!accountKey || !currentSeason || history.length === 0) return;
    const latest = history[history.length - 1];
    if (!latest || latest.mapName === '初始基准点') return;
    const key = String(latest.id);
    if (seasonMap[key]) return;
    const ts = Date.parse(latest.timestamp.replace(' ', 'T'));
    if (!Number.isFinite(ts) || Date.now() - ts > 12 * 60 * 60 * 1000) return;
    const next = { ...seasonMap, [key]: currentSeason };
    setSeasonMap(next);
    saveMatchSeasonMap(accountKey, next);
  }, [accountKey, currentSeason, history, seasonMap]);

  // Auto-tag each newly added real match with active squad at most once
  useEffect(() => {
    if (store.activeSquad.length === 0 || history.length === 0) return;
    const latest = history[history.length - 1];
    if (!latest || latest.mapName === '初始基准点') return;
    const key = String(latest.id);
    if (store.matchTags[key] || autoTaggedIdsRef.current.has(key)) return;
    const ts = new Date(latest.timestamp.replace(' ', 'T')).getTime();
    if (!Number.isFinite(ts) || Date.now() - ts > 3 * 60 * 1000) return;
    autoTaggedIdsRef.current.add(key);
    onChangeStore({
      ...store,
      matchTags: { ...store.matchTags, [key]: [...store.activeSquad] },
    });
  }, [history, store, onChangeStore]);

  const result = useMemo(
    () =>
      computeTeammateStats({
        history,
        summaryRecords,
        directory,
        friends: store.friends,
        matchTags: store.matchTags,
        manualEntries: store.manualEntries,
        seasonMap,
        currentSeason,
        seasonRecords,
        selectedSeasonKey: selectedSeason,
      }),
    [history, summaryRecords, directory, store, seasonMap, currentSeason, seasonRecords, selectedSeason]
  );

  // Reset invalid season selection if account changes
  useEffect(() => {
    if (selectedSeason !== 'all' && !result.seasons.some((s) => s.key === selectedSeason)) {
      setSelectedSeason('all');
    }
  }, [selectedSeason, result.seasons]);

  const { stats } = result;

  const sortedStats = useMemo(() => {
    return [...stats].sort((a, b) =>
      sortMode === 'carry'
        ? b.totalRp - a.totalRp || b.avgRp - a.avgRp
        : a.totalRp - b.totalRp || a.avgRp - b.avgRp
    );
  }, [stats, sortMode]);

  const bestCarry = useMemo(() => {
    return stats
      .filter((s) => s.totalRp > 0)
      .sort((a, b) => b.totalRp - a.totalRp || b.avgRp - a.avgRp)[0] ?? null;
  }, [stats]);

  const biggestGriefer = useMemo(() => {
    return stats
      .filter((s) => s.totalRp < 0)
      .sort((a, b) => a.totalRp - b.totalRp || a.avgRp - b.avgRp)[0] ?? null;
  }, [stats]);

  const maxAbsRp = Math.max(1, ...stats.map((s) => Math.abs(s.totalRp)));

  function addFriend() {
    const trimmed = newFriend.trim();
    if (!trimmed) return;
    if (!store.friends.includes(trimmed)) {
      onChangeStore({ ...store, friends: [...store.friends, trimmed] });
    }
    setNewFriend('');
  }

  function removeFriend(name: string) {
    const nextTags: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(store.matchTags)) {
      const filtered = v.filter((n) => n !== name);
      if (filtered.length > 0) nextTags[k] = filtered;
    }
    onChangeStore({
      friends: store.friends.filter((n) => n !== name),
      activeSquad: store.activeSquad.filter((n) => n !== name),
      matchTags: nextTags,
      manualEntries: store.manualEntries
        .map((e) => ({ ...e, teammates: e.teammates.filter((n) => n !== name) }))
        .filter((e) => e.teammates.length > 0),
    });
  }

  function toggleActiveSquad(name: string) {
    const exists = store.activeSquad.includes(name);
    const nextActive = exists
      ? store.activeSquad.filter((n) => n !== name)
      : [...store.activeSquad, name].slice(-2);
    onChangeStore({ ...store, activeSquad: nextActive });
  }

  function addQuickEntry() {
    const rp = Number(quickRp);
    if (!Number.isFinite(rp) || rp === 0 || store.activeSquad.length === 0) return;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const entry: SquadManualEntry = {
      id: `m-${Date.now()}`,
      timestamp: ts,
      rpDelta: Math.round(rp),
      teammates: [...store.activeSquad],
      seasonKey: currentSeason ? currentSeason.trim().toLowerCase() : undefined,
      seasonLabel: currentSeason ? formatSeasonLabel(currentSeason) : undefined,
      note: quickNote.trim() || undefined,
    };
    onChangeStore({ ...store, manualEntries: [entry, ...store.manualEntries].slice(0, 200) });
    setQuickRp('');
    setQuickNote('');
  }

  const seasonLabel =
    selectedSeason === 'all'
      ? '全赛季'
      : result.seasons.find((s) => s.key === selectedSeason)?.label ?? selectedSeason;

  return (
    <div className="gemini-surface rounded-3xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Users className="h-4 w-4 text-[var(--accent-text)]" />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              好友带飞 / 坑比统计榜
            </h2>
            <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-text)]">
              UID 自动归并 · {seasonLabel}
            </span>
          </div>
          <p className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            自动将结算截图识别到的队友 UID 与前后 20 分钟内的比赛状态加减分记录 1 对 1 匹配，统计与每位队友累计加分、减分及净分；也支持手动勾选补标。
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowQuickForm((v) => !v)}
          className="liquid-glass-btn inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
        >
          <Plus className="h-3.5 w-3.5" />
          {showQuickForm ? '收起速记' : '手动速记一局'}
        </button>
      </div>

      {/* Auto-match status + Season switcher */}
      <div
        className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2 text-[11px]"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
      >
        <div className="flex flex-wrap items-center gap-2 text-[var(--text-secondary)]">
          <ScanSearch className="h-3.5 w-3.5 shrink-0 opacity-70" />
          <span>
            自动识别匹配：
            <strong className="mx-1 font-mono tabular-nums text-[var(--text-primary)]">
              {result.ocrLinkedCount} / {result.totalRealMatches}
            </strong>
            局
          </span>
          <span className="text-[var(--text-muted)]">·</span>
          <span>
            已收录队友 UID{' '}
            <strong className="font-mono tabular-nums text-[var(--text-primary)]">
              {result.knownUidCount}
            </strong>{' '}
            人
          </span>
          {result.manualEntryCount > 0 && (
            <>
              <span className="text-[var(--text-muted)]">·</span>
              <span>速记 {result.manualEntryCount} 局</span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setSelectedSeason('all')}
            className="cursor-pointer rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium transition-colors"
            style={{
              borderColor: selectedSeason === 'all' ? 'var(--accent)' : 'var(--border-subtle)',
              backgroundColor: selectedSeason === 'all' ? 'var(--accent)' : 'var(--bg-card)',
              color: selectedSeason === 'all' ? 'var(--accent-fg)' : 'var(--text-secondary)',
            }}
          >
            全赛季
          </button>
          {result.seasons.map((s) => {
            const active = selectedSeason === s.key;
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => setSelectedSeason(s.key)}
                className="cursor-pointer rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums transition-colors"
                style={{
                  borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: active ? 'var(--accent)' : 'var(--bg-card)',
                  color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                }}
              >
                {s.label} ({s.games})
              </button>
            );
          })}
        </div>
      </div>

      {/* Add friend + Active squad picker */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={newFriend}
            onChange={(e) => setNewFriend(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addFriend();
            }}
            placeholder="输入好友昵称（如：老王）"
            className="liquid-glass-input w-44 rounded-xl px-3 py-1.5 text-xs outline-none"
          />
          <button
            type="button"
            onClick={addFriend}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <UserPlus className="h-3.5 w-3.5" />
            添加
          </button>
        </div>

        {store.friends.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              当前车队（最多选 2 人）：
            </span>
            {store.friends.map((name) => {
              const active = store.activeSquad.includes(name);
              return (
                <div
                  key={name}
                  className={`inline-flex items-center gap-1 rounded-full border py-0.5 pl-2.5 pr-1 text-xs transition-colors ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent-text)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleActiveSquad(name)}
                    className="cursor-pointer"
                    title={active ? '点击移出当前车队' : '点击加入当前车队'}
                  >
                    {active ? `✓ ${name}` : name}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeFriend(name)}
                    className="cursor-pointer rounded-full p-0.5 opacity-55 hover:opacity-100"
                    title={`删除好友 ${name}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Optional quick manual RP entry */}
      {showQuickForm && (
        <div
          className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border p-3 text-xs"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
        >
          <span style={{ color: 'var(--text-secondary)' }}>
            车队：{store.activeSquad.length > 0 ? store.activeSquad.join('、') : '请先在上方勾选 1-2 位好友'}
          </span>
          <input
            type="number"
            value={quickRp}
            onChange={(e) => setQuickRp(e.target.value)}
            placeholder="RP 变动（如 185 或 -65）"
            className="liquid-glass-input w-44 rounded-xl px-3 py-1.5 font-mono text-xs outline-none"
          />
          <input
            type="text"
            value={quickNote}
            onChange={(e) => setQuickNote(e.target.value)}
            placeholder="备注（可选，如：落地白给）"
            className="liquid-glass-input w-44 rounded-xl px-3 py-1.5 text-xs outline-none"
          />
          <button
            type="button"
            disabled={store.activeSquad.length === 0 || !quickRp || Number(quickRp) === 0}
            onClick={addQuickEntry}
            className="cursor-pointer rounded-xl px-3 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            记入榜单
          </button>
        </div>
      )}

      {/* Spotlight: Best Carry vs Biggest Griefer */}
      {stats.length > 0 ? (
        <>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <div
              className="rounded-2xl border p-4"
              style={{
                borderColor: 'color-mix(in srgb, var(--success) 28%, var(--border-subtle))',
                backgroundColor: 'var(--success-soft)',
              }}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--success)' }}>
                  <Crown className="h-4 w-4" />
                  最牛逼 · 头号大腿（{seasonLabel}）
                </span>
                {bestCarry && (
                  <span
                    className="rounded-full bg-white/60 px-2 py-0.5 text-[11px] font-medium dark:bg-black/25"
                    style={{ color: 'var(--success)' }}
                  >
                    {titleFor(bestCarry).text}
                  </span>
                )}
              </div>
              {bestCarry ? (
                <div className="mt-2.5 flex items-center justify-between gap-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PlayerAvatar name={bestCarry.name} size="md" rounded="full" />
                    <div className="min-w-0">
                      <div className="truncate text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                        {bestCarry.name}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {bestCarry.games} 局 · 加分 +{bestCarry.gainRp} / 减分 -{bestCarry.lossRp}
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="text-xl font-bold" style={{ color: 'var(--success)' }}>
                      +{bestCarry.totalRp} RP
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      场均 +{bestCarry.avgRp} · 胜率 {bestCarry.winRate}%
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                  {seasonLabel} 还没有净加分的队友，快去抱条大腿！
                </p>
              )}
            </div>

            <div
              className="rounded-2xl border p-4"
              style={{
                borderColor: 'color-mix(in srgb, var(--danger) 28%, var(--border-subtle))',
                backgroundColor: 'var(--danger-soft)',
              }}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--danger)' }}>
                  <Skull className="h-4 w-4" />
                  最坑比 · 掉分元凶（{seasonLabel}）
                </span>
                {biggestGriefer && (
                  <span
                    className="rounded-full bg-white/60 px-2 py-0.5 text-[11px] font-medium dark:bg-black/25"
                    style={{ color: 'var(--danger)' }}
                  >
                    {titleFor(biggestGriefer).text}
                  </span>
                )}
              </div>
              {biggestGriefer ? (
                <div className="mt-2.5 flex items-center justify-between gap-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PlayerAvatar name={biggestGriefer.name} size="md" rounded="full" />
                    <div className="min-w-0">
                      <div className="truncate text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                        {biggestGriefer.name}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {biggestGriefer.games} 局 · 加分 +{biggestGriefer.gainRp} / 减分 -{biggestGriefer.lossRp}
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="text-xl font-bold" style={{ color: 'var(--danger)' }}>
                      {biggestGriefer.totalRp} RP
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      场均 {biggestGriefer.avgRp} · 胜率 {biggestGriefer.winRate}%
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                  全员正分！{seasonLabel} 暂时没有查出坑比。
                </p>
              )}
            </div>
          </div>

          {/* Full leaderboard */}
          <div className="mt-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                全部队友红黑榜（{seasonLabel} · {stats.length} 人）
                {selectedSeason === 'all' && result.seasons.length > 1 && (
                  <span className="ml-1.5 font-normal text-[var(--text-muted)]">点击条目可展开各赛季明细</span>
                )}
              </span>
              <div className="liquid-glass-segment inline-flex items-center gap-1 rounded-xl p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSortMode('carry')}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 font-medium ${
                    sortMode === 'carry' ? 'liquid-glass-lens text-[var(--accent-text)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  <Flame className="mr-1 inline h-3 w-3" />
                  按最牛逼排
                </button>
                <button
                  type="button"
                  onClick={() => setSortMode('grief')}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 font-medium ${
                    sortMode === 'grief' ? 'liquid-glass-lens text-[var(--danger)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  <Skull className="mr-1 inline h-3 w-3" />
                  按最坑排
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {sortedStats.map((item, idx) => {
                const badge = titleFor(item);
                const widthPct = Math.max(8, Math.round((Math.abs(item.totalRp) / maxAbsRp) * 100));
                const positive = item.totalRp >= 0;
                const canExpand = item.bySeason.length > 0;
                const isOpen = expandedKey === item.key;

                return (
                  <div
                    key={item.key}
                    className="rounded-2xl border text-xs transition-colors"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
                  >
                    <button
                      type="button"
                      onClick={() => canExpand && setExpandedKey(isOpen ? null : item.key)}
                      className="block w-full cursor-pointer px-3.5 py-2.5 text-left"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="w-5 font-mono text-[11px] font-bold" style={{ color: 'var(--text-muted)' }}>
                            #{idx + 1}
                          </span>
                          <PlayerAvatar name={item.name} size="xs" rounded="full" className="h-6 w-6" />
                          <strong className="truncate" style={{ color: 'var(--text-primary)' }}>
                            {item.name}
                          </strong>
                          {item.uids.length > 0 && (
                            <span
                              className="rounded-md bg-[var(--bg-card)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)]"
                              title={`匹配 UID：${item.uids.join(', ')}`}
                            >
                              UID ·{item.uids[0].slice(-4)}
                              {item.uids.length > 1 ? ` +${item.uids.length - 1}` : ''}
                            </span>
                          )}
                          <span
                            className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                            style={{
                              backgroundColor:
                                badge.tone === 'carry'
                                  ? 'var(--success-soft)'
                                  : badge.tone === 'grief'
                                    ? 'var(--danger-soft)'
                                    : 'var(--bg-hover)',
                              color:
                                badge.tone === 'carry'
                                  ? 'var(--success)'
                                  : badge.tone === 'grief'
                                    ? 'var(--danger)'
                                    : 'var(--text-muted)',
                            }}
                          >
                            {badge.text}
                          </span>
                          {item.autoOcrGames > 0 && (
                            <span className="rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10.5px] text-[var(--accent-text)]">
                              自动 {item.autoOcrGames}
                            </span>
                          )}
                          {item.manualGames > 0 && (
                            <span className="rounded-full bg-[var(--bg-card)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                              手动 {item.manualGames}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5 font-mono text-[11px] tabular-nums">
                          <span style={{ color: 'var(--success)' }}>+{item.gainRp}</span>
                          <span style={{ color: 'var(--danger)' }}>-{item.lossRp}</span>
                          <span style={{ color: 'var(--text-muted)' }}>
                            {item.games}局 · {item.winRate}% · 均{item.avgRp >= 0 ? `+${item.avgRp}` : item.avgRp}
                          </span>
                          <span
                            className="min-w-[68px] text-right font-bold"
                            style={{ color: positive ? 'var(--success)' : 'var(--danger)' }}
                          >
                            {positive ? `+${item.totalRp}` : item.totalRp} RP
                          </span>
                          {canExpand && (
                            <ChevronDown
                              className={`h-3.5 w-3.5 text-[var(--text-muted)] transition-transform ${
                                isOpen ? 'rotate-180' : ''
                              }`}
                            />
                          )}
                        </div>
                      </div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
                        <div
                          className="h-full origin-left rounded-full transition-transform duration-200"
                          style={{
                            transform: `scaleX(${Math.max(0, Math.min(1, widthPct / 100))})`,
                            backgroundColor: positive ? 'var(--success)' : 'var(--danger)',
                          }}
                        />
                      </div>
                    </button>

                    {isOpen && (
                      <div
                        className="border-t px-3.5 py-2.5"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <div className="grid grid-cols-[1fr_56px_72px_72px_78px] gap-2 pb-1 text-[11px] text-[var(--text-muted)]">
                          <span>赛季</span>
                          <span className="text-right">局数</span>
                          <span className="text-right">累计加分</span>
                          <span className="text-right">累计减分</span>
                          <span className="text-right">净分</span>
                        </div>
                        <div className="divide-y divide-[var(--border-subtle)]/50 font-mono text-[11px] tabular-nums">
                          {item.bySeason.map((sb) => (
                            <div
                              key={sb.seasonKey}
                              className="grid grid-cols-[1fr_56px_72px_72px_78px] items-center gap-2 py-1"
                            >
                              <span className="font-sans font-medium text-[var(--text-primary)]">
                                {sb.seasonLabel}
                              </span>
                              <span className="text-right text-[var(--text-secondary)]">{sb.games}</span>
                              <span className="text-right" style={{ color: 'var(--success)' }}>
                                +{sb.gainRp}
                              </span>
                              <span className="text-right" style={{ color: 'var(--danger)' }}>
                                -{sb.lossRp}
                              </span>
                              <span
                                className="text-right font-semibold"
                                style={{ color: sb.totalRp >= 0 ? 'var(--success)' : 'var(--danger)' }}
                              >
                                {sb.totalRp >= 0 ? `+${sb.totalRp}` : sb.totalRp}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : (
        <div
          className="mt-4 rounded-2xl border border-dashed px-4 py-5 text-center text-xs leading-relaxed"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
        >
          {selectedSeason !== 'all'
            ? `${seasonLabel} 暂无匹配的同排记录，试试切换回「全赛季」。`
            : '开启上方「结算页识别」并抓取队友 UID 后，系统会自动匹配前后 20 分钟内的比赛加减分记录并归入榜单；也可以先添加好友勾选「当前车队」或手动速记一局。'}
        </div>
      )}
    </div>
  );
}
