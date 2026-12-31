import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  ChevronDown,
  Plus,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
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
  extractSelfUidFromAccountKey,
  loadMatchSeasonMap,
  loadTeammateDirectory,
  saveMatchSeasonMap,
  type MatchPairConfidence,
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

function confidenceBadge(c: MatchPairConfidence): { text: string; color: string; bg: string } {
  if (c === 'exact') {
    return { text: '截图匹配', color: 'var(--success)', bg: 'var(--success-soft)' };
  }
  if (c === 'high') {
    return { text: '规则核验', color: 'var(--success)', bg: 'var(--success-soft)' };
  }
  if (c === 'medium') {
    return { text: '规则匹配', color: 'var(--accent-text)', bg: 'var(--accent-soft)' };
  }
  if (c === 'merged') {
    return { text: '合并更新', color: 'var(--text-secondary)', bg: 'var(--bg-hover)' };
  }
  return { text: '时间匹配', color: 'var(--text-muted)', bg: 'var(--bg-card)' };
}

interface TeammateImpactCardProps {
  history: MatchRecord[];
  historyAccountKey?: string;
  store: SquadStore;
  onChangeStore: (next: SquadStore) => void;
  accountKey?: string;
  selfName?: string;
  currentSeason?: string | null;
  seasonRecords?: SeasonRankRecord[];
}

export function TeammateImpactCard({
  history,
  historyAccountKey,
  store,
  onChangeStore,
  accountKey = '',
  selfName = '',
  currentSeason = null,
  seasonRecords = [],
}: TeammateImpactCardProps) {
  const effectiveHistoryAccountKey = historyAccountKey ?? accountKey;
  const [newFriend, setNewFriend] = useState('');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [selectedSeason, setSelectedSeason] = useState<string>('all');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [quickRp, setQuickRp] = useState('');
  const [quickNote, setQuickNote] = useState('');
  const [showManualDrawer, setShowManualDrawer] = useState(false);
  const [manualSquad, setManualSquad] = useState<string[]>([]);
  const [summaryRecords, setSummaryRecords] = useState<SummaryRecord[]>(() =>
    accountKey ? loadSummaryRecords(accountKey) : []
  );
  const [directory, setDirectory] = useState<TeammateDirectory>(() => loadTeammateDirectory());
  const [seasonMapState, setSeasonMapState] = useState<{ accountKey: string; map: Record<string, string> }>(() => ({
    accountKey,
    map: loadMatchSeasonMap(accountKey),
  }));
  const seasonMap = seasonMapState.accountKey === accountKey ? seasonMapState.map : {};

  // Sync OCR summary records, teammate UID directory, match season map, and reset manual draft on account switch
  useEffect(() => {
    setSummaryRecords(accountKey ? loadSummaryRecords(accountKey) : []);
    setSeasonMapState({ accountKey, map: loadMatchSeasonMap(accountKey) });
    setManualSquad([]);
    setQuickRp('');
    setQuickNote('');
    setNewFriend('');
    setExpandedKey(null);
  }, [accountKey]);

  useEffect(() => {
    const onSummaryUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ account?: string; records?: SummaryRecord[] }>).detail;
      if (!detail || detail.account !== accountKey) return;
      setSummaryRecords(detail.records ?? loadSummaryRecords(accountKey));
    };
    const onAliasUpdated = () => {
      setDirectory(loadTeammateDirectory());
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

  // Persist current rankedSeason against newly recorded matches only when history and seasonMap both match accountKey
  useEffect(() => {
    if (!accountKey || !currentSeason || history.length === 0) return;
    if (effectiveHistoryAccountKey !== accountKey) return;
    if (seasonMapState.accountKey !== accountKey) return;
    const latest = history[history.length - 1];
    if (!latest || latest.mapName === '初始基准点') return;
    const key = String(latest.id);
    if (seasonMapState.map[key]) return;
    const ts = Date.parse(latest.timestamp.replace(' ', 'T'));
    if (!Number.isFinite(ts) || Date.now() - ts > 12 * 60 * 60 * 1000) return;
    const next = { ...seasonMapState.map, [key]: currentSeason };
    setSeasonMapState({ accountKey, map: next });
    saveMatchSeasonMap(accountKey, next);
  }, [accountKey, currentSeason, effectiveHistoryAccountKey, history, seasonMapState]);


  const selfUid = useMemo(() => extractSelfUidFromAccountKey(accountKey), [accountKey]);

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
        selfUid,
        selfName,
      }),
    [history, summaryRecords, directory, store, seasonMap, currentSeason, seasonRecords, selectedSeason, selfUid, selfName]
  );

  // Reset invalid season selection if account changes
  useEffect(() => {
    if (selectedSeason !== 'all' && !result.seasons.some((s) => s.key === selectedSeason)) {
      setSelectedSeason('all');
    }
  }, [selectedSeason, result.seasons]);

  const { stats } = result;

  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of stats) {
      counts.set(s.name, (counts.get(s.name) ?? 0) + 1);
    }
    return new Set(Array.from(counts.entries()).filter(([, c]) => c > 1).map(([n]) => n));
  }, [stats]);

  const sortedStats = useMemo(() => {
    return [...stats].sort((a, b) =>
      sortDir === 'desc'
        ? b.totalRp - a.totalRp || b.games - a.games || b.winRate - a.winRate
        : a.totalRp - b.totalRp || b.games - a.games || a.winRate - b.winRate
    );
  }, [stats, sortDir]);

  function addFriend() {
    const trimmed = newFriend.trim();
    if (!trimmed) return;
    if (!store.friends.includes(trimmed)) {
      onChangeStore({ ...store, friends: [...store.friends, trimmed] });
    }
    setNewFriend('');
  }

  function removeFriend(name: string) {
    setManualSquad((prev) => prev.filter((n) => n !== name));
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

  function toggleManualSquad(name: string) {
    setManualSquad((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name].slice(-2)
    );
  }

  function addQuickEntry() {
    const rp = Number(quickRp);
    if (!Number.isFinite(rp) || rp === 0 || manualSquad.length === 0) return;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const entry: SquadManualEntry = {
      id: `m-${Date.now()}`,
      timestamp: ts,
      rpDelta: Math.round(rp),
      teammates: [...manualSquad],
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

  const unmatchedCount = Math.max(0, result.totalRealMatches - result.ocrLinkedCount);

  return (
    <div className="gemini-surface rounded-3xl p-5">
      {/* Compact single-row header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[var(--accent-text)]" />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              同排统计
            </h2>
            <span
              className="rounded-full px-2 py-0.5 text-[11px]"
              style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}
            >
              仅供参考 · 少于 3 局不下结论
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setSelectedSeason('all')}
              className="cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors"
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
                  className="cursor-pointer rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors"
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

          {store.activeSquad.length > 0 && (
            <span
              className="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
              title="新记录的对局会自动标记以下队友"
            >
              自动标记：{store.activeSquad.join('、')}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {stats.length > 1 && (
            <button
              type="button"
              onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
              className="liquid-glass-btn inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
            >
              <ArrowDownUp className="h-3.5 w-3.5" />
              {sortDir === 'desc' ? '按净 RP 降序' : '按净 RP 升序'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowManualDrawer((v) => !v)}
            className="liquid-glass-btn inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" />
            {showManualDrawer ? '收起' : '手动补录'}
          </button>
        </div>
      </div>

      {/* Collapsible Manual Entry & Fixed Squad Drawer */}
      {showManualDrawer && (
        <div
          className="mt-3 space-y-3 rounded-xl p-3 text-xs"
          style={{ backgroundColor: 'var(--bg-card-subtle)' }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newFriend}
                onChange={(e) => setNewFriend(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') addFriend();
                }}
                placeholder="队友昵称"
                className="liquid-glass-input w-40 rounded-xl px-3 py-1.5 text-xs outline-none"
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
                  固定车队（新对局自动标记，最多 2 人）：
                </span>
                {store.friends.map((name) => {
                  const active = store.activeSquad.includes(name);
                  return (
                    <div
                      key={`auto-${name}`}
                      className={`inline-flex items-center gap-1 rounded-full border py-0.5 pl-2.5 pr-1 text-xs transition-colors ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent-text)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleActiveSquad(name)}
                        className="cursor-pointer"
                      >
                        {active ? `✓ ${name}` : name}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeFriend(name)}
                        className="cursor-pointer rounded-full p-0.5 opacity-55 hover:opacity-100"
                        title={`删除 ${name}`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-2 border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
            {store.friends.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  补录本局同排（不影响自动标记，最多 2 人）：
                </span>
                {store.friends.map((name) => {
                  const active = manualSquad.includes(name);
                  return (
                    <button
                      key={`manual-${name}`}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleManualSquad(name)}
                      className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent-text)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {active ? `✓ ${name}` : name}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <span style={{ color: 'var(--text-secondary)' }}>
                本局同排：{manualSquad.length > 0 ? manualSquad.join('、') : '先勾选 1–2 位队友'}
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
                placeholder="备注（可选）"
                className="liquid-glass-input w-40 rounded-xl px-3 py-1.5 text-xs outline-none"
              />
              <button
                type="button"
                disabled={manualSquad.length === 0 || !quickRp || Number(quickRp) === 0}
                onClick={addQuickEntry}
                className="cursor-pointer rounded-xl px-3 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                记录
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single clean teammate table */}
      {sortedStats.length > 0 ? (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr
                className="border-b text-[11px]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
              >
                <th className="py-2 pr-3 font-medium">队友</th>
                <th className="px-3 py-2 text-right font-medium">同排局数</th>
                <th className="px-3 py-2 text-right font-medium">胜率</th>
                <th className="py-2 pl-3 text-right font-medium">净 RP</th>
                <th className="w-7 py-2" aria-label="展开明细" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]/60">
              {sortedStats.map((item) => {
                const positive = item.totalRp >= 0;
                const canExpand = item.recentMatches.length > 0 || item.bySeason.length > 0;
                const isOpen = expandedKey === item.key;
                const showUidTail = duplicateNames.has(item.name) && item.uids.length > 0;
                const toggleRow = () => {
                  if (canExpand) setExpandedKey(isOpen ? null : item.key);
                };

                return (
                  <Fragment key={item.key}>
                    <tr
                      className={`transition-colors ${canExpand ? 'hover:bg-[var(--bg-hover)]' : ''}`}
                    >
                      <td className="py-2.5 pr-3">
                        {canExpand ? (
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            onClick={toggleRow}
                            className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg text-left"
                          >
                            <PlayerAvatar name={item.name} size="xs" rounded="full" className="h-6 w-6 shrink-0" />
                            <span
                              className="truncate font-medium"
                              style={{ color: 'var(--text-primary)' }}
                              title={item.uids.length > 0 ? `UID: ${item.uids.join(', ')}` : item.name}
                            >
                              {item.name}
                            </span>
                            {showUidTail && (
                              <span className="rounded bg-[var(--bg-card-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                                ·{item.uids[0].slice(-4)}
                              </span>
                            )}
                          </button>
                        ) : (
                          <div className="flex items-center gap-2.5">
                            <PlayerAvatar name={item.name} size="xs" rounded="full" className="h-6 w-6 shrink-0" />
                            <span
                              className="truncate font-medium"
                              style={{ color: 'var(--text-primary)' }}
                              title={item.uids.length > 0 ? `UID: ${item.uids.join(', ')}` : item.name}
                            >
                              {item.name}
                            </span>
                            {showUidTail && (
                              <span className="rounded bg-[var(--bg-card-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                                ·{item.uids[0].slice(-4)}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td
                        className="px-3 py-2.5 text-right font-mono tabular-nums"
                        style={{ color: item.games < 3 ? 'var(--text-muted)' : 'var(--text-secondary)' }}
                      >
                        {item.games < 3 ? `数据不足 (${item.games} 局)` : item.games}
                      </td>
                      <td
                        className="px-3 py-2.5 text-right font-mono tabular-nums"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {item.winRate}%
                      </td>
                      <td
                        className="py-2.5 pl-3 text-right font-mono font-semibold tabular-nums"
                        style={{ color: positive ? 'var(--success)' : 'var(--danger)' }}
                      >
                        {positive ? `+${item.totalRp}` : item.totalRp}
                      </td>
                      <td className="py-2.5 pl-2 text-right">
                        {canExpand && (
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            aria-label={`${isOpen ? '收起' : '展开'} ${item.name} 明细`}
                            onClick={toggleRow}
                            className="inline-flex cursor-pointer items-center justify-center rounded-md p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          >
                            <ChevronDown
                              className={`h-3.5 w-3.5 transition-transform ${
                                isOpen ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                        )}
                      </td>
                    </tr>

                    {isOpen && (
                      <tr>
                        <td
                          colSpan={5}
                          className="rounded-b-xl px-3.5 py-3"
                          style={{ backgroundColor: 'var(--bg-card-subtle)' }}
                        >
                          <div className="space-y-3">
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                              <span>场均 {item.avgRp >= 0 ? `+${item.avgRp}` : item.avgRp} RP</span>
                              <span style={{ color: 'var(--success)' }}>加 +{item.gainRp}</span>
                              <span style={{ color: 'var(--danger)' }}>减 -{item.lossRp}</span>
                              {item.avgTeammateDamage !== null && item.avgMyDamage !== null && (
                                <span>场均伤害 队友 {item.avgTeammateDamage} / 我 {item.avgMyDamage}</span>
                              )}
                              {item.uids.length > 0 && (
                                <span style={{ color: 'var(--text-muted)' }}>UID {item.uids.join(', ')}</span>
                              )}
                            </div>

                            {item.recentMatches.length > 0 && (
                              <div className="space-y-1.5">
                                <div className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                                  逐局记录（{item.recentMatches.length} 局）
                                </div>
                                {item.recentMatches.map((m) => {
                                  const conf = confidenceBadge(m.matchConfidence);
                                  return (
                                    <div
                                      key={`${item.key}-${m.matchId}`}
                                      className="rounded-xl border px-3 py-2 text-[11px]"
                                      style={{
                                        borderColor: 'var(--border-subtle)',
                                        backgroundColor: 'var(--bg-card)',
                                      }}
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="font-mono text-[var(--text-muted)]">{m.timestamp}</span>
                                          <span className="font-medium text-[var(--text-primary)]">{m.mapName}</span>
                                          {m.ocrRank !== null && (
                                            <span className="rounded bg-[var(--bg-card-subtle)] px-1.5 py-0.5 font-mono">
                                              #{m.ocrRank}
                                            </span>
                                          )}
                                          {m.ocrKills !== null && (
                                            <span className="rounded bg-[var(--bg-card-subtle)] px-1.5 py-0.5 font-mono">
                                              {m.ocrKills}杀{m.ocrAssists !== null ? `/${m.ocrAssists}助` : ''}
                                            </span>
                                          )}
                                          <span
                                            className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                                            style={{ backgroundColor: conf.bg, color: conf.color }}
                                          >
                                            {conf.text}
                                          </span>
                                        </div>

                                        <div className="flex items-center gap-2 font-mono tabular-nums">
                                          {m.expectedRp !== null && (
                                            <span className="text-[10.5px] text-[var(--text-muted)]">
                                              预计 {m.expectedRp >= 0 ? `+${m.expectedRp}` : m.expectedRp}
                                            </span>
                                          )}
                                          <span
                                            className="font-bold"
                                            style={{ color: m.rpDelta >= 0 ? 'var(--success)' : 'var(--danger)' }}
                                          >
                                            {m.rpDelta >= 0 ? `+${m.rpDelta}` : m.rpDelta} RP
                                          </span>
                                        </div>
                                      </div>
                                      {(m.formulaSummary || m.matchSignals.length > 0) && (
                                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[var(--text-muted)]">
                                          {m.formulaSummary && <span>{m.formulaSummary}</span>}
                                          {m.matchSignals.length > 0 && (
                                            <span>· 依据：{m.matchSignals.join(' / ')}</span>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {item.bySeason.length > 0 && (
                              <div>
                                <div className="mb-1 text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                                  赛季汇总
                                </div>
                                <div className="grid grid-cols-[1fr_56px_72px_72px_78px] gap-2 pb-1 text-[11px] text-[var(--text-muted)]">
                                  <span>赛季</span>
                                  <span className="text-right">局数</span>
                                  <span className="text-right">加分</span>
                                  <span className="text-right">减分</span>
                                  <span className="text-right">净 RP</span>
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
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          className="mt-4 rounded-2xl border border-dashed px-4 py-5 text-center text-xs"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
        >
          {selectedSeason !== 'all'
            ? `${seasonLabel} 暂无同排记录。`
            : '暂无同排记录。开启自动追分与结算图识别，或点击「手动补录」添加记录。'}
        </div>
      )}

      {unmatchedCount > 0 && (
        <details className="mt-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          <summary className="cursor-pointer select-none hover:text-[var(--text-secondary)]">
            未匹配 {unmatchedCount} 局 · 查看原因
          </summary>
          <p className="mt-1 leading-relaxed">
            部分对局缺少结算页截图、为多局合并更新或未能通过 RP 规则与截图时间对应，因此未计入同排统计；可通过「手动补录」补充。
          </p>
        </details>
      )}
    </div>
  );
}
