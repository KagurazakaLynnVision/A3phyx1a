import { useEffect, useMemo, useRef, useState } from 'react';
import { Crown, Flame, Plus, Skull, Trash2, UserPlus, Users } from 'lucide-react';
import type { MatchRecord } from '../lib/tauriBridge';

const STORAGE_KEY = 'apex-studio-match-squad-v1';
const ALIAS_KEY = 'apex-studio-teammate-aliases-v1';

export interface SquadManualEntry {
  id: string;
  timestamp: string;
  rpDelta: number;
  teammates: string[];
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
    const raw = JSON.parse(localStorage.getItem(ALIAS_KEY) || '{}') as Record<string, { name?: string }>;
    return Array.from(
      new Set(
        Object.values(raw)
          .map(v => v?.name?.trim() || '')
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
    const friends = Array.from(new Set([...(parsed?.friends ?? []), ...aliasNames].map(s => s.trim()).filter(Boolean)));
    return {
      friends,
      activeSquad: (parsed?.activeSquad ?? []).filter(n => friends.includes(n)).slice(0, 2),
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

interface FriendStat {
  name: string;
  games: number;
  totalRp: number;
  avgRp: number;
  positiveGames: number;
  winRate: number;
  bestRp: number;
  worstRp: number;
}

function titleFor(stat: FriendStat): { text: string; tone: 'carry' | 'grief' | 'neutral' } {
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
}

export function TeammateImpactCard({ history, store, onChangeStore }: TeammateImpactCardProps) {
  const [newFriend, setNewFriend] = useState('');
  const [sortMode, setSortMode] = useState<'carry' | 'grief'>('carry');
  const [quickRp, setQuickRp] = useState('');
  const [quickNote, setQuickNote] = useState('');
  const [showQuickForm, setShowQuickForm] = useState(false);
  const autoTaggedIdsRef = useRef<Set<string>>(new Set());

  // Auto-tag each newly added real match at most once so manual removals are respected
  useEffect(() => {
    if (store.activeSquad.length === 0 || history.length === 0) return;
    const latest = history[history.length - 1];
    if (!latest || latest.mapName === '初始基准点') return;
    const key = String(latest.id);
    if (store.matchTags[key] || autoTaggedIdsRef.current.has(key)) return;
    // Only auto-tag matches recorded within the last 3 minutes so old history is not retroactively overwritten
    const ts = new Date(latest.timestamp.replace(' ', 'T')).getTime();
    if (!Number.isFinite(ts) || Date.now() - ts > 3 * 60 * 1000) return;
    autoTaggedIdsRef.current.add(key);
    onChangeStore({
      ...store,
      matchTags: { ...store.matchTags, [key]: [...store.activeSquad] },
    });
  }, [history, store, onChangeStore]);

  const stats = useMemo<FriendStat[]>(() => {
    const map = new Map<string, { rps: number[] }>();
    for (const name of store.friends) {
      map.set(name, { rps: [] });
    }
    for (const m of history) {
      const tags = store.matchTags[String(m.id)];
      if (!tags || tags.length === 0) continue;
      for (const name of tags) {
        const entry = map.get(name) ?? { rps: [] };
        entry.rps.push(m.rpDelta);
        map.set(name, entry);
      }
    }
    for (const manual of store.manualEntries) {
      for (const name of manual.teammates) {
        const entry = map.get(name) ?? { rps: [] };
        entry.rps.push(manual.rpDelta);
        map.set(name, entry);
      }
    }

    const list: FriendStat[] = [];
    for (const [name, { rps }] of map.entries()) {
      if (rps.length === 0) continue;
      const totalRp = rps.reduce((a, b) => a + b, 0);
      const positiveGames = rps.filter(v => v > 0).length;
      list.push({
        name,
        games: rps.length,
        totalRp,
        avgRp: Math.round(totalRp / rps.length),
        positiveGames,
        winRate: Math.round((positiveGames / rps.length) * 100),
        bestRp: Math.max(...rps),
        worstRp: Math.min(...rps),
      });
    }
    return list;
  }, [history, store]);

  const sortedStats = useMemo(() => {
    return [...stats].sort((a, b) =>
      sortMode === 'carry'
        ? b.totalRp - a.totalRp || b.avgRp - a.avgRp
        : a.totalRp - b.totalRp || a.avgRp - b.avgRp
    );
  }, [stats, sortMode]);

  const bestCarry = useMemo(() => {
    const candidates = stats.filter(s => s.totalRp > 0).sort((a, b) => b.totalRp - a.totalRp || b.avgRp - a.avgRp);
    return candidates[0] ?? null;
  }, [stats]);

  const biggestGriefer = useMemo(() => {
    const candidates = stats.filter(s => s.totalRp < 0).sort((a, b) => a.totalRp - b.totalRp || a.avgRp - b.avgRp);
    return candidates[0] ?? null;
  }, [stats]);

  const maxAbsRp = Math.max(1, ...stats.map(s => Math.abs(s.totalRp)));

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
      const filtered = v.filter(n => n !== name);
      if (filtered.length > 0) nextTags[k] = filtered;
    }
    onChangeStore({
      friends: store.friends.filter(n => n !== name),
      activeSquad: store.activeSquad.filter(n => n !== name),
      matchTags: nextTags,
      manualEntries: store.manualEntries
        .map(e => ({ ...e, teammates: e.teammates.filter(n => n !== name) }))
        .filter(e => e.teammates.length > 0),
    });
  }

  function toggleActiveSquad(name: string) {
    const exists = store.activeSquad.includes(name);
    const nextActive = exists
      ? store.activeSquad.filter(n => n !== name)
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
      note: quickNote.trim() || undefined,
    };
    onChangeStore({ ...store, manualEntries: [entry, ...store.manualEntries].slice(0, 200) });
    setQuickRp('');
    setQuickNote('');
  }

  return (
    <div className="gemini-surface rounded-3xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[var(--accent-text)]" />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              好友带飞 / 坑比统计榜
            </h2>
            <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent-text)]">
              谁最牛逼 · 谁最坑
            </span>
          </div>
          <p className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            添加常排好友并勾选「当前车队」，新记录的加减分会自动归入对应好友；也可以在下方对局记录表里随时点选补标队友。
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowQuickForm(v => !v)}
          className="liquid-glass-btn inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
        >
          <Plus className="h-3.5 w-3.5" />
          {showQuickForm ? '收起速记' : '手动速记一局'}
        </button>
      </div>

      {/* Add friend + Active squad picker */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={newFriend}
            onChange={e => setNewFriend(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') addFriend(); }}
            placeholder="输入好友昵称（如：老王）"
            className="liquid-glass-input w-44 rounded-xl px-3 py-1.5 text-xs outline-none"
          />
          <button
            type="button"
            onClick={addFriend}
            className="liquid-glass-btn-primary inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium text-white"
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
            {store.friends.map(name => {
              const active = store.activeSquad.includes(name);
              return (
                <div
                  key={name}
                  className={`inline-flex items-center gap-1 rounded-full border pl-2.5 pr-1 py-0.5 text-xs transition-colors ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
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
            onChange={e => setQuickRp(e.target.value)}
            placeholder="RP 变动（如 185 或 -65）"
            className="liquid-glass-input w-44 rounded-xl px-3 py-1.5 font-mono text-xs outline-none"
          />
          <input
            type="text"
            value={quickNote}
            onChange={e => setQuickNote(e.target.value)}
            placeholder="备注（可选，如：落地白给）"
            className="liquid-glass-input w-44 rounded-xl px-3 py-1.5 text-xs outline-none"
          />
          <button
            type="button"
            disabled={store.activeSquad.length === 0 || !quickRp || Number(quickRp) === 0}
            onClick={addQuickEntry}
            className="liquid-glass-btn-primary cursor-pointer rounded-xl px-3 py-1.5 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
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
                  最牛逼 · 头号大腿
                </span>
                {bestCarry && (
                  <span className="rounded-full bg-white/60 px-2 py-0.5 text-[10px] font-medium dark:bg-black/25" style={{ color: 'var(--success)' }}>
                    {titleFor(bestCarry).text}
                  </span>
                )}
              </div>
              {bestCarry ? (
                <div className="mt-2.5 flex items-baseline justify-between gap-2">
                  <div>
                    <div className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>{bestCarry.name}</div>
                    <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      同排 {bestCarry.games} 局 · 加分率 {bestCarry.winRate}% · 最高单局 +{bestCarry.bestRp}
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="text-xl font-bold" style={{ color: 'var(--success)' }}>+{bestCarry.totalRp} RP</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>场均 +{bestCarry.avgRp}</div>
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                  目前还没有净加分的好友，快去抱条大腿！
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
                  最坑比 · 掉分元凶
                </span>
                {biggestGriefer && (
                  <span className="rounded-full bg-white/60 px-2 py-0.5 text-[10px] font-medium dark:bg-black/25" style={{ color: 'var(--danger)' }}>
                    {titleFor(biggestGriefer).text}
                  </span>
                )}
              </div>
              {biggestGriefer ? (
                <div className="mt-2.5 flex items-baseline justify-between gap-2">
                  <div>
                    <div className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>{biggestGriefer.name}</div>
                    <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      同排 {biggestGriefer.games} 局 · 加分率 {biggestGriefer.winRate}% · 最惨单局 {biggestGriefer.worstRp}
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="text-xl font-bold" style={{ color: 'var(--danger)' }}>{biggestGriefer.totalRp} RP</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>场均 {biggestGriefer.avgRp}</div>
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                  全员正分！暂时没有查出坑比。
                </p>
              )}
            </div>
          </div>

          {/* Full leaderboard */}
          <div className="mt-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                全部好友红黑榜（{stats.length} 人）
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
                return (
                  <div
                    key={item.name}
                    className="rounded-2xl border px-3.5 py-2.5 text-xs"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="w-5 font-mono text-[11px] font-bold" style={{ color: 'var(--text-muted)' }}>
                          #{idx + 1}
                        </span>
                        <strong style={{ color: 'var(--text-primary)' }}>{item.name}</strong>
                        <span
                          className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor: badge.tone === 'carry' ? 'var(--success-soft)' : badge.tone === 'grief' ? 'var(--danger-soft)' : 'var(--bg-hover)',
                            color: badge.tone === 'carry' ? 'var(--success)' : badge.tone === 'grief' ? 'var(--danger)' : 'var(--text-muted)',
                          }}
                        >
                          {badge.text}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 font-mono text-[11px]">
                        <span style={{ color: 'var(--text-muted)' }}>
                          {item.games} 局 · 胜率 {item.winRate}% · 场均 {item.avgRp >= 0 ? `+${item.avgRp}` : item.avgRp}
                        </span>
                        <span
                          className="min-w-[68px] text-right font-bold"
                          style={{ color: positive ? 'var(--success)' : 'var(--danger)' }}
                        >
                          {positive ? `+${item.totalRp}` : item.totalRp} RP
                        </span>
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
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : (
        <div
          className="mt-4 rounded-2xl border border-dashed px-4 py-5 text-center text-xs"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
        >
          先添加 1–2 位常排好友，勾选「当前车队」或给下方对局记录标上队友，就能自动统计谁带你飞、谁在演你。
        </div>
      )}
    </div>
  );
}
