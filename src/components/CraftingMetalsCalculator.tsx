import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Calculator, ChevronDown, Coins, ListOrdered, RotateCcw, Sparkles, Wallet } from 'lucide-react';
import { type WalletStore, loadWalletStore } from '../lib/currencySync';
import {
  EVENT_PRESETS,
  type CoinBundlePlan,
  type EventModeId,
  type EventPreset,
  type MilestoneDiscountTier,
  calculateEventCost,
  milestonePackPrice,
  sanitizeMilestoneTiers,
  solveCheapestCoinPlan,
} from '../lib/eventCostCalc';

export { milestonePackPrice, solveCheapestCoinPlan, calculateEventCost, type CoinBundlePlan };

interface SavedCalcState {
  modeId: EventModeId;
  currentMetals: number;
  currentCoins: number;
  freePacks: number;
  alreadyOwned: number;
  eaPlay: boolean;
  customTotalPacks: number;
  customPackPriceAc: number;
  customAllowMetals: boolean;
  customMetalsPerPack: number;
  customUseTiers: boolean;
  tierOverrides: Partial<Record<EventModeId, MilestoneDiscountTier[]>>;
}

const STORAGE_KEY = 'apex-studio-metals-calc-v1';

const DEFAULT_STATE: SavedCalcState = {
  modeId: 'milestone_36_new',
  currentMetals: 0,
  currentCoins: 0,
  freePacks: 0,
  alreadyOwned: 0,
  eaPlay: false,
  customTotalPacks: 36,
  customPackPriceAc: 1000,
  customAllowMetals: true,
  customMetalsPerPack: 1650,
  customUseTiers: true,
  tierOverrides: {},
};

function migrateModeId(raw: unknown): EventModeId {
  if (raw === 'milestone_36') return 'milestone_36_new';
  if (typeof raw === 'string' && EVENT_PRESETS.some((p) => p.id === raw)) {
    return raw as EventModeId;
  }
  return DEFAULT_STATE.modeId;
}

function loadState(account?: string): SavedCalcState {
  try {
    const raw = localStorage.getItem(account ? `${STORAGE_KEY}:${account}` : STORAGE_KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<SavedCalcState> & { modeId?: string };
    const modeId = migrateModeId(parsed.modeId);
    const tierOverrides: Partial<Record<EventModeId, MilestoneDiscountTier[]>> = {};
    if (parsed.tierOverrides && typeof parsed.tierOverrides === 'object') {
      for (const [k, v] of Object.entries(parsed.tierOverrides)) {
        const key = migrateModeId(k);
        if (Array.isArray(v) && v.length > 0) {
          tierOverrides[key] = sanitizeMilestoneTiers(v);
        }
      }
    }
    return {
      modeId,
      currentMetals: Math.max(0, Number(parsed.currentMetals) || 0),
      currentCoins: Math.max(0, Number(parsed.currentCoins) || 0),
      freePacks: Math.max(0, Number(parsed.freePacks) || 0),
      alreadyOwned: Math.max(0, Number(parsed.alreadyOwned) || 0),
      eaPlay: Boolean(parsed.eaPlay),
      customTotalPacks: Math.max(1, Math.min(100, Number(parsed.customTotalPacks) || 36)),
      customPackPriceAc: Math.max(100, Math.min(3000, Number(parsed.customPackPriceAc) || 1000)),
      customAllowMetals: parsed.customAllowMetals === undefined ? true : Boolean(parsed.customAllowMetals),
      customMetalsPerPack: Math.max(100, Number(parsed.customMetalsPerPack) || 1650),
      customUseTiers: parsed.customUseTiers === undefined ? true : Boolean(parsed.customUseTiers),
      tierOverrides,
    };
  } catch {
    return DEFAULT_STATE;
  }
}

function getDefaultTiersForPreset(preset: EventPreset): MilestoneDiscountTier[] {
  return (preset.defaultTiers ?? [
    { price: 100, count: 1 },
    { price: 300, count: 2 },
    { price: 500, count: 2 },
    { price: 700, count: 7 },
  ]).map((t) => ({ ...t }));
}

export function CraftingMetalsCalculator({ account }: { account?: string }) {
  const [expanded, setExpanded] = useState(true);
  const [state, setState] = useState<SavedCalcState>(() => loadState(account));
  const [wallet, setWallet] = useState<WalletStore>(() => loadWalletStore(account));

  useEffect(() => {
    setState(loadState(account));
    setWallet(loadWalletStore(account));
  }, [account]);

  useEffect(() => {
    const onCurrency = (ev: Event) => {
      const detail = (ev as CustomEvent<{ account?: string }>).detail;
      if (detail?.account && account && detail.account !== account) return;
      const nextWallet = loadWalletStore(account);
      setWallet(nextWallet);
      if (nextWallet.latest) {
        setState((prev) => ({
          ...prev,
          currentMetals: nextWallet.latest!.metals,
          currentCoins: nextWallet.latest!.coins,
        }));
      }
    };
    window.addEventListener('apex-currency-updated', onCurrency);
    return () => window.removeEventListener('apex-currency-updated', onCurrency);
  }, [account]);

  useEffect(() => {
    try {
      localStorage.setItem(account ? `${STORAGE_KEY}:${account}` : STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [account, state]);

  const preset = EVENT_PRESETS.find((p) => p.id === state.modeId) ?? EVENT_PRESETS[0];
  const isTieredActive =
    preset.kind === 'milestone' || (preset.kind === 'custom' && state.customUseTiers);

  const activeTiers = useMemo(() => {
    const override = state.tierOverrides[preset.id];
    return override && override.length > 0 ? override : getDefaultTiersForPreset(preset);
  }, [preset, state.tierOverrides]);

  const hasCustomTierOverride = Boolean(state.tierOverrides[preset.id]);

  const updateTierCount = (tierIdx: number, nextCount: number) => {
    const safeCount = Math.max(0, Math.min(100, Math.floor(nextCount) || 0));
    setState((prev) => {
      const base = prev.tierOverrides[preset.id]
        ? prev.tierOverrides[preset.id]!.map((t) => ({ ...t }))
        : getDefaultTiersForPreset(preset);
      if (base[tierIdx]) {
        base[tierIdx].count = safeCount;
      }
      return {
        ...prev,
        tierOverrides: {
          ...prev.tierOverrides,
          [preset.id]: base,
        },
      };
    });
  };

  const resetTiers = () => {
    setState((prev) => {
      const nextOverrides = { ...prev.tierOverrides };
      delete nextOverrides[preset.id];
      return { ...prev, tierOverrides: nextOverrides };
    });
  };

  const breakdown = useMemo(
    () =>
      calculateEventCost({
        preset,
        currentMetals: state.currentMetals,
        freePacks: state.freePacks,
        alreadyOwned: state.alreadyOwned,
        customTotalPacks: state.customTotalPacks,
        customPackPriceAc: state.customPackPriceAc,
        customAllowMetals: state.customAllowMetals,
        customMetalsPerPack: state.customMetalsPerPack,
        customTiers: isTieredActive ? activeTiers : undefined,
        customUseTiers: state.customUseTiers,
      }),
    [preset, state, isTieredActive, activeTiers]
  );

  const coinsToTopUp = Math.max(0, breakdown.coinsAfterMetals - state.currentCoins);
  const noMetalCoinsToTopUp = Math.max(0, breakdown.baseCoinsNoMetals - state.currentCoins);

  const coinPlan = useMemo(
    () => solveCheapestCoinPlan(coinsToTopUp, state.eaPlay),
    [coinsToTopUp, state.eaPlay]
  );
  const noMetalPlan = useMemo(
    () => solveCheapestCoinPlan(noMetalCoinsToTopUp, state.eaPlay),
    [noMetalCoinsToTopUp, state.eaPlay]
  );

  const rmbSaved = Math.max(0, Math.round((noMetalPlan.totalRmb - coinPlan.totalRmb) * 100) / 100);
  const effectiveMetalsPerPack =
    preset.kind === 'custom' ? state.customMetalsPerPack : preset.defaultMetalsPerPack;

  return (
    <section className="gemini-surface rounded-3xl p-5 text-[var(--text-primary)]">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full cursor-pointer flex-wrap items-center gap-2 text-left"
      >
        <Calculator className="h-4 w-4 shrink-0 text-[var(--accent)]" />
        <h2 className="text-sm font-semibold">金属与活动保底计算器</h2>
        <span
          className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold"
          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
        >
          {coinPlan.totalRmb > 0 ? `还需 ¥${coinPlan.totalRmb}` : '已可白嫖 / 无需再充'}
        </span>
        <span className="hidden text-[11px] text-[var(--text-muted)] sm:inline">
          Steam 国区直充最优凑单 · 自动抵扣现有金属与金币
        </span>
        <ChevronDown
          className={`ml-auto h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform ${
            expanded ? 'rotate-180' : ''
          }`}
        />
      </button>

      {expanded && (
        <div className="mt-4 space-y-4">
          {/* Auto-synced lobby / pack currency wallet */}
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                <Wallet className="h-3.5 w-3.5 text-[var(--accent)]" />
                大厅 / 开箱自动记录钱包
              </div>
              <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                {wallet.latest
                  ? `最近识别：${wallet.latest.timestamp}（${wallet.latest.source === 'pack' ? '开箱后' : '进大厅'}）`
                  : '开启「战绩页 · 结算识别」或「死后刷抖音」OCR 后，进大厅/开箱自动填入'}
              </span>
            </div>
            {wallet.latest && (
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-xl bg-[var(--bg-card)] px-3 py-1.5">
                  <div className="text-[11px] text-[var(--text-muted)]">制造金属</div>
                  <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                    {wallet.latest.metals.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl bg-[var(--bg-card)] px-3 py-1.5">
                  <div className="text-[11px] text-[var(--text-muted)]">传奇代币</div>
                  <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                    {wallet.latest.tokens.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl bg-[var(--bg-card)] px-3 py-1.5">
                  <div className="text-[11px] text-[var(--text-muted)]">Apex 金币</div>
                  <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                    {wallet.latest.coins.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl bg-[var(--bg-card)] px-3 py-1.5">
                  <div className="text-[11px] text-[var(--text-muted)]">异界碎片</div>
                  <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                    {wallet.latest.exotics !== null ? wallet.latest.exotics.toLocaleString() : '—'}
                  </div>
                </div>
              </div>
            )}
            {wallet.history.length > 0 && (
              <details className="mt-2 text-[11px] text-[var(--text-secondary)]">
                <summary className="cursor-pointer select-none text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                  查看货币变动记录（{wallet.history.length} 条）
                </summary>
                <div className="mt-1.5 max-h-32 space-y-1 overflow-y-auto font-mono">
                  {wallet.history.map((h) => (
                    <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg-card)] px-2.5 py-1">
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {h.timestamp.slice(5)} · {h.source === 'pack' ? '开箱' : '大厅'}
                      </span>
                      <span>
                        金属 {h.metals.toLocaleString()}{h.metalsDelta !== 0 ? ` (${h.metalsDelta > 0 ? '+' : ''}${h.metalsDelta})` : ''} · 金币 {h.coins.toLocaleString()}{h.coinsDelta !== 0 ? ` (${h.coinsDelta > 0 ? '+' : ''}${h.coinsDelta})` : ''} · 代币 {h.tokens.toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>

          {/* Event mode selector */}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {EVENT_PRESETS.map((p) => {
              const active = p.id === state.modeId;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setState((prev) => ({ ...prev, modeId: p.id }))}
                  className={`cursor-pointer rounded-2xl border p-3 text-left transition-colors ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <strong className="text-xs font-semibold text-[var(--text-primary)]">{p.name}</strong>
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${
                        active
                          ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'bg-black/5 text-[var(--text-muted)] dark:bg-white/10'
                      }`}
                    >
                      {p.badge}
                    </span>
                  </div>
                  {p.eventExamples && (
                    <div className="mt-1 line-clamp-1 text-[10.5px] text-[var(--text-muted)]">
                      {p.eventExamples}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
          <p className="text-[11.5px] leading-relaxed text-[var(--text-muted)]">{preset.desc}</p>

          {/* Core inputs */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <label className="grid min-w-0 gap-1 text-xs">
              <span className="truncate text-[var(--text-secondary)]">现有制造金属</span>
              <input
                type="number"
                min={0}
                step={100}
                value={state.currentMetals}
                onChange={(e) =>
                  setState((prev) => ({ ...prev, currentMetals: Math.max(0, Math.min(9_999_999, Number(e.target.value) || 0)) }))
                }
                className="liquid-glass-input h-10 w-full min-w-0 rounded-xl px-3 font-mono text-sm font-semibold outline-none"
                placeholder="例如 9600"
              />
            </label>
            <label className="grid min-w-0 gap-1 text-xs">
              <span className="truncate text-[var(--text-secondary)]">现有 Apex 金币</span>
              <input
                type="number"
                min={0}
                step={100}
                value={state.currentCoins}
                onChange={(e) =>
                  setState((prev) => ({ ...prev, currentCoins: Math.max(0, Math.min(9_999_999, Number(e.target.value) || 0)) }))
                }
                className="liquid-glass-input h-10 w-full min-w-0 rounded-xl px-3 font-mono text-sm font-semibold outline-none"
                placeholder="例如 1000"
              />
            </label>
            <label className="grid min-w-0 gap-1 text-xs">
              <span className="truncate text-[var(--text-secondary)]">已有活动物品/箱数</span>
              <input
                type="number"
                min={0}
                max={100}
                value={state.alreadyOwned}
                onChange={(e) =>
                  setState((prev) => ({ ...prev, alreadyOwned: Math.max(0, Number(e.target.value) || 0) }))
                }
                className="liquid-glass-input h-10 w-full min-w-0 rounded-xl px-3 font-mono text-sm font-semibold outline-none"
              />
            </label>
            <label className="grid min-w-0 gap-1 text-xs">
              <span className="truncate text-[var(--text-secondary)]">未开免费活动箱数</span>
              <input
                type="number"
                min={0}
                max={36}
                value={state.freePacks}
                onChange={(e) =>
                  setState((prev) => ({ ...prev, freePacks: Math.max(0, Number(e.target.value) || 0) }))
                }
                className="liquid-glass-input h-10 w-full min-w-0 rounded-xl px-3 font-mono text-sm font-semibold outline-none"
              />
            </label>
            <div className="flex items-end">
              <button
                type="button"
                role="switch"
                aria-checked={state.eaPlay}
                onClick={() => setState((prev) => ({ ...prev, eaPlay: !prev.eaPlay }))}
                className={`flex h-10 w-full cursor-pointer items-center justify-between rounded-xl border px-3 text-xs font-medium transition-colors ${
                  state.eaPlay
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                <span>EA Play 9 折</span>
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    state.eaPlay ? 'bg-[var(--accent)]' : 'bg-slate-400/60'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Custom rule fields for latest Mythic / new events */}
          {preset.kind === 'custom' && (
            <div className="grid gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/75 p-3.5 sm:grid-cols-2 lg:grid-cols-5">
              <label className="grid gap-1 text-xs">
                <span className="text-[var(--text-secondary)]">活动总箱数</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={state.customTotalPacks}
                  onChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      customTotalPacks: Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                    }))
                  }
                  className="liquid-glass-input h-9 rounded-xl px-3 font-mono text-xs font-semibold outline-none"
                />
              </label>
              <label className="grid gap-1 text-xs">
                <span className="text-[var(--text-secondary)]">原价单箱 (AC)</span>
                <input
                  type="number"
                  min={100}
                  step={50}
                  value={state.customPackPriceAc}
                  onChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      customPackPriceAc: Math.max(100, Math.min(3000, Number(e.target.value) || 1000)),
                    }))
                  }
                  className="liquid-glass-input h-9 rounded-xl px-3 font-mono text-xs font-semibold outline-none"
                />
              </label>
              <label className="grid gap-1 text-xs">
                <span className="text-[var(--text-secondary)]">单箱金属兑换价</span>
                <input
                  type="number"
                  min={100}
                  step={50}
                  disabled={!state.customAllowMetals}
                  value={state.customMetalsPerPack}
                  onChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      customMetalsPerPack: Math.max(100, Number(e.target.value) || 1650),
                    }))
                  }
                  className="liquid-glass-input h-9 rounded-xl px-3 font-mono text-xs font-semibold outline-none disabled:opacity-45"
                />
              </label>
              <div className="flex items-end">
                <button
                  type="button"
                  role="switch"
                  aria-checked={state.customAllowMetals}
                  onClick={() =>
                    setState((prev) => ({ ...prev, customAllowMetals: !prev.customAllowMetals }))
                  }
                  className={`flex h-9 w-full cursor-pointer items-center justify-between rounded-xl border px-3 text-xs font-medium transition-colors ${
                    state.customAllowMetals
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                  }`}
                >
                  <span>允许金属兑换</span>
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      state.customAllowMetals ? 'bg-[var(--accent)]' : 'bg-slate-400/60'
                    }`}
                  />
                </button>
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  role="switch"
                  aria-checked={state.customUseTiers}
                  onClick={() =>
                    setState((prev) => ({ ...prev, customUseTiers: !prev.customUseTiers }))
                  }
                  className={`flex h-9 w-full cursor-pointer items-center justify-between rounded-xl border px-3 text-xs font-medium transition-colors ${
                    state.customUseTiers
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                  }`}
                >
                  <span>启用阶梯折扣</span>
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      state.customUseTiers ? 'bg-[var(--accent)]' : 'bg-slate-400/60'
                    }`}
                  />
                </button>
              </div>
            </div>
          )}

          {/* Editable milestone discount tiers */}
          {isTieredActive && (
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/75 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-[var(--text-primary)]">
                  折扣阶梯箱数设置
                  <span className="ml-2 font-mono text-[11px] font-normal text-[var(--text-muted)]">
                    当前共 {breakdown.discountCutoff} 箱折扣 · 第 {Math.min(breakdown.totalPool, breakdown.discountCutoff + 1)}–{breakdown.totalPool} 箱原价
                  </span>
                </div>
                {hasCustomTierOverride && (
                  <button
                    type="button"
                    onClick={resetTiers}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    恢复默认阶梯
                  </button>
                )}
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {activeTiers.map((tier, idx) => (
                  <label key={`${tier.price}-${idx}`} className="grid gap-1">
                    <span className="text-[11px] text-[var(--text-secondary)]">{tier.price} AC 档箱数</span>
                    <input
                      type="number"
                      min={0}
                      max={breakdown.totalPool}
                      value={tier.count}
                      onChange={(e) => updateTierCount(idx, Number(e.target.value))}
                      className="liquid-glass-input h-9 rounded-xl px-2.5 font-mono text-xs font-semibold outline-none"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Metal threshold lines (白嫖线 vs 最划算线) */}
          {breakdown.fullFreeMetalsNeeded > 0 && (
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-[var(--text-primary)]">
                  金属阈值线（白嫖线 vs 最划算线）
                </div>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  当前金属 {state.currentMetals.toLocaleString()} / {breakdown.fullFreeMetalsNeeded.toLocaleString()}
                </span>
              </div>
              <div className="relative mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                <div
                  className="h-full w-full origin-left rounded-full transition-transform duration-200 ease-out"
                  style={{
                    transform: `scaleX(${Math.min(1, state.currentMetals / breakdown.fullFreeMetalsNeeded)})`,
                    backgroundColor: 'var(--accent)',
                  }}
                />
                {breakdown.isTiered && breakdown.optimalNoDiscountMetals < breakdown.fullFreeMetalsNeeded && (
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-amber-500"
                    style={{
                      left: `${Math.min(100, (breakdown.optimalNoDiscountMetals / breakdown.fullFreeMetalsNeeded) * 100)}%`,
                    }}
                    title={`最划算线：${breakdown.optimalNoDiscountMetals.toLocaleString()} 金属`}
                  />
                )}
              </div>
              <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                <div className="rounded-xl border border-amber-500/25 bg-[var(--bg-card)] px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                      {breakdown.isTiered ? '最划算线（抵完原价无折扣箱）' : '最划算线（等同白嫖线）'}
                    </span>
                    <strong className="font-mono text-xs text-[var(--text-primary)]">
                      {breakdown.optimalNoDiscountMetals.toLocaleString()} 金属
                    </strong>
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">
                    {breakdown.isTiered
                      ? `抵完 ${breakdown.recommendedCraftedPacks} 个原价箱，剩余折扣箱用金币花 ${breakdown.optimalNoDiscountCoins.toLocaleString()} AC 最值`
                      : '收集活动无阶梯折扣，全部用金属合（先紫后金）最省金币'}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[var(--accent-text)]">
                      白嫖线（0 AC 全抵）
                    </span>
                    <strong className="font-mono text-xs text-[var(--text-primary)]">
                      {breakdown.fullFreeMetalsNeeded.toLocaleString()} 金属
                    </strong>
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">
                    {state.currentMetals >= breakdown.fullFreeMetalsNeeded
                      ? '已达白嫖线，可直接 0 AC 拉满（留金属抵原价更划算）'
                      : `还差 ${(breakdown.fullFreeMetalsNeeded - state.currentMetals).toLocaleString()} 金属可 0 AC 全白嫖`}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Result summary cards */}
          <div className="grid gap-3 lg:grid-cols-3">
            <div
              className="rounded-2xl border p-4"
              style={{
                borderColor: 'color-mix(in srgb, var(--accent) 32%, var(--border-subtle))',
                backgroundColor: 'var(--accent-soft)',
              }}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--accent-text)]">
                <Wallet className="h-4 w-4" />
                预估最少需充（人民币）
              </div>
              <div className="mt-2 font-mono text-3xl font-bold text-[var(--text-primary)]">
                ¥{coinPlan.totalRmb.toLocaleString('zh-CN')}
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                {rmbSaved > 0
                  ? `金属帮你省了约 ¥${rmbSaved}（无金属需 ¥${noMetalPlan.totalRmb}）`
                  : coinsToTopUp === 0
                    ? '现有金属与金币已足够直接拉满！'
                    : `需补 ${coinsToTopUp.toLocaleString()} 金币（${state.eaPlay ? '已按 EA Play 9 折' : '原价直充'}）`}
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                <Sparkles className="h-4 w-4 text-[var(--accent)]" />
                最优金属消耗方案
              </div>
              <div className="mt-2 text-sm font-semibold text-[var(--text-primary)]">
                {preset.kind === 'collection'
                  ? `先合 ${breakdown.craftedEpics} 紫 + ${breakdown.craftedLegendaries} 金，再买 ${breakdown.remainingPaidPacks} 箱`
                  : `金属抵 ${breakdown.craftedPacks} 箱，金币直购 ${breakdown.remainingPaidPacks} 箱`}
              </div>
              <div className="mt-1.5 space-y-0.5 text-[11px] text-[var(--text-muted)]">
                <div>
                  消耗 <strong className="font-mono text-[var(--text-primary)]">{breakdown.metalsUsed.toLocaleString()}</strong> 金属 ·
                  剩 <strong className="font-mono text-[var(--text-primary)]">{breakdown.remainingMetals.toLocaleString()}</strong> 金属
                </div>
                <div>
                  剩余需金币 <strong className="font-mono text-[var(--text-primary)]">{breakdown.coinsAfterMetals.toLocaleString()}</strong> AC
                  {breakdown.coinsSavedByMetals > 0 && `（省 ${breakdown.coinsSavedByMetals.toLocaleString()} AC）`}
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                <Coins className="h-4 w-4 text-amber-500" />
                Steam 国区推荐凑单组合
              </div>
              {coinPlan.items.length > 0 ? (
                <>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {coinPlan.items.map((item) => (
                      <span
                        key={item.coins}
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 font-mono text-xs font-semibold"
                      >
                        {item.coins.toLocaleString()} AC × {item.count}
                        <span className="ml-1 font-normal text-[var(--text-muted)]">(¥{item.unitPrice})</span>
                      </span>
                    ))}
                  </div>
                  <div className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                    合计实得 {coinPlan.totalCoins.toLocaleString()} AC，买完还多 {coinPlan.surplusCoins.toLocaleString()} AC
                  </div>
                </>
              ) : (
                <div className="mt-2 text-xs text-[var(--text-muted)]">无需额外充值金币。</div>
              )}
            </div>
          </div>

          {/* Optimal purchase / crafting order */}
          {breakdown.optimalOrderSteps.length > 0 && (
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/75 p-3.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                <ListOrdered className="h-3.5 w-3.5 text-[var(--accent)]" />
                推荐执行顺序（避免踩坑多花金币）
              </div>
              <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-[11.5px] text-[var(--text-secondary)]">
                {breakdown.optimalOrderSteps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>
          )}

          {/* Warnings for suboptimal free-pack order or metals displacing discounted tiers */}
          {(breakdown.freePackOrderPenaltyAc > 0 || breakdown.metalsDisplacingDiscount > 0) && (
            <div className="space-y-2">
              {breakdown.freePackOrderPenaltyAc > 0 && (
                <div className="flex items-start gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-[11.5px] text-[var(--warning)]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    <strong>别先开免费箱！</strong>如果你把 {state.freePacks} 个免费箱留到最后再开，可抵扣最贵的原价槽位；如果现在先开，会吃掉前排低价折扣档，白白多花{' '}
                    <strong className="font-mono">{breakdown.freePackOrderPenaltyAc.toLocaleString()} AC</strong>。
                  </span>
                </div>
              )}
              {breakdown.metalsDisplacingDiscount > 0 && (
                <div className="flex items-start gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-[11.5px] text-[var(--warning)]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    <strong>金属溢出折扣档提醒：</strong>拉满共需用金属兑 {breakdown.craftedPacks} 箱，其中有 {breakdown.metalsDisplacingDiscount} 箱会顶替掉低价折扣档（不如留金属下期抵 1,000 AC 原价箱）。若想金属价值最大化，本期最多只用金属兑{' '}
                    <strong className="font-mono">{breakdown.recommendedCraftedPacks}</strong> 箱（{(breakdown.recommendedCraftedPacks * effectiveMetalsPerPack).toLocaleString()} 金属），其余折扣箱用金币直购。
                  </span>
                </div>
              )}
            </div>
          )}

          {breakdown.nextStepHint && (
            <div className="flex items-start gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/70 px-3.5 py-2 text-[11.5px] text-[var(--text-secondary)]">
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <span>{breakdown.nextStepHint}</span>
            </div>
          )}

          <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
            计价依据：Steam 国区直充档位（1000=¥68 / 2150=¥138 / 4350=¥238 / 6700=¥298 / 11500=¥498）。未计入网页商城加赠或第三方点卡波动，实际以游戏内结算为准。
          </p>
        </div>
      )}
    </section>
  );
}
