import { useEffect, useMemo, useState } from 'react';
import { Calculator, ChevronDown, Coins, Sparkles, Wallet } from 'lucide-react';
import { type WalletStore, loadWalletStore } from '../lib/currencySync';

type EventModeId = 'milestone_36' | 'collection_24' | 'collection_24_half' | 'custom_volt';

interface EventPreset {
  id: EventModeId;
  name: string;
  badge: string;
  desc: string;
  kind: 'milestone' | 'collection' | 'custom';
  defaultTotalPacks: number;
  defaultPackPriceAc: number;
  defaultAllowMetals: boolean;
  defaultMetalsPerPack: number;
  epicCount?: number;
  epicMetals?: number;
  legendaryCount?: number;
  legendaryMetals?: number;
}

const EVENT_PRESETS: EventPreset[] = [
  {
    id: 'milestone_36',
    name: '里程碑 36 箱',
    badge: '阶梯价',
    desc: '经典神话里程碑活动：第 1 箱 100 AC、2–6 箱 500 AC、7–14 箱 700 AC、15–36 箱 1,000 AC；金属 1,650/箱（自动先买便宜档、金属抵扣最贵档）。',
    kind: 'milestone',
    defaultTotalPacks: 36,
    defaultPackPriceAc: 1000,
    defaultAllowMetals: true,
    defaultMetalsPerPack: 1650,
  },
  {
    id: 'collection_24',
    name: '收集活动 24 件',
    badge: '标准价',
    desc: '12 紫（800 金属）+ 12 金（2,400 金属），直购 700 AC/箱。自动优先用金属合紫装再合金装，最省钱。',
    kind: 'collection',
    defaultTotalPacks: 24,
    defaultPackPriceAc: 700,
    defaultAllowMetals: true,
    defaultMetalsPerPack: 2400,
    epicCount: 12,
    epicMetals: 800,
    legendaryCount: 12,
    legendaryMetals: 2400,
  },
  {
    id: 'collection_24_half',
    name: '半价收集 24 件',
    badge: '半价',
    desc: '周年庆等半价收集规则：12 紫（400 金属）+ 12 金（1,200 金属），直购 700 AC/箱。',
    kind: 'collection',
    defaultTotalPacks: 24,
    defaultPackPriceAc: 700,
    defaultAllowMetals: true,
    defaultMetalsPerPack: 1200,
    epicCount: 12,
    epicMetals: 400,
    legendaryCount: 12,
    legendaryMetals: 1200,
  },
  {
    id: 'custom_volt',
    name: '最新神话 / 电冲',
    badge: '可自定义',
    desc: '针对 S31 电冲（Volt · Cryptic Core）及后续新活动：不同期数箱数、单价与是否开放金属兑换可能调整，请按游戏内实际规则微调参数。',
    kind: 'custom',
    defaultTotalPacks: 36,
    defaultPackPriceAc: 700,
    defaultAllowMetals: false,
    defaultMetalsPerPack: 1650,
  },
];

// Official Steam CN Apex Coins pricing (RMB)
const STEAM_CN_PACKS: { coins: number; price: number }[] = [
  { coins: 1000, price: 68 },
  { coins: 2150, price: 138 },
  { coins: 4350, price: 238 },
  { coins: 6700, price: 298 },
  { coins: 11500, price: 498 },
];

export function milestonePackPrice(oneBasedIndex: number): number {
  if (oneBasedIndex <= 1) return 100;
  if (oneBasedIndex <= 6) return 500;
  if (oneBasedIndex <= 14) return 700;
  return 1000;
}

export interface CoinBundlePlan {
  totalRmb: number;
  totalCoins: number;
  surplusCoins: number;
  items: { coins: number; unitPrice: number; count: number }[];
}

/** Exact DP solver for cheapest combination of official Steam CN coin packs covering `neededCoins`. */
export function solveCheapestCoinPlan(neededCoins: number, eaPlayDiscount: boolean): CoinBundlePlan {
  const target = Math.max(0, Math.min(1_000_000, Math.ceil(Number.isFinite(neededCoins) ? neededCoins : 0)));
  if (target === 0) {
    return { totalRmb: 0, totalCoins: 0, surplusCoins: 0, items: [] };
  }

  const packs = STEAM_CN_PACKS.map((p) => ({
    coins: p.coins,
    price: eaPlayDiscount ? Math.round(p.price * 90) / 100 : p.price,
  }));

  // Scale down coin units by GCD (50) for fast, exact DP
  const UNIT = 50;
  const scaledTarget = Math.ceil(target / UNIT);
  const maxPackScaled = Math.max(...packs.map((p) => Math.ceil(p.coins / UNIT)));
  const limit = scaledTarget + maxPackScaled;

  // Use integer cents to avoid floating-point drift
  const priceCents = packs.map((p) => Math.round(p.price * 100));
  const coinUnits = packs.map((p) => p.coins / UNIT);

  const dp = new Int32Array(limit + 1);
  dp.fill(0x3fffffff);
  const prevPack = new Int8Array(limit + 1);
  prevPack.fill(-1);
  dp[0] = 0;

  for (let i = 1; i <= limit; i++) {
    for (let j = 0; j < packs.length; j++) {
      const c = coinUnits[j];
      if (i >= c && dp[i - c] + priceCents[j] < dp[i]) {
        dp[i] = dp[i - c] + priceCents[j];
        prevPack[i] = j;
      }
    }
  }

  let bestState = scaledTarget;
  for (let i = scaledTarget + 1; i <= limit; i++) {
    if (dp[i] < dp[bestState] || (dp[i] === dp[bestState] && i < bestState)) {
      bestState = i;
    }
  }

  const counts = new Array(packs.length).fill(0);
  let cur = bestState;
  while (cur > 0 && prevPack[cur] !== -1) {
    const pIdx = prevPack[cur];
    counts[pIdx] += 1;
    cur -= coinUnits[pIdx];
  }

  const items = packs
    .map((p, idx) => ({ coins: p.coins, unitPrice: p.price, count: counts[idx] }))
    .filter((item) => item.count > 0)
    .reverse();

  const totalCoins = items.reduce((sum, item) => sum + item.coins * item.count, 0);
  return {
    totalRmb: Math.round(dp[bestState]) / 100,
    totalCoins,
    surplusCoins: Math.max(0, totalCoins - target),
    items,
  };
}

interface EventCostBreakdown {
  baseCoinsNoMetals: number;
  craftedEpics: number;
  craftedLegendaries: number;
  craftedPacks: number;
  metalsUsed: number;
  remainingMetals: number;
  remainingPaidPacks: number;
  coinsAfterMetals: number;
  coinsSavedByMetals: number;
  nextMetalGap: number | null;
  nextStepHint: string;
}

export function calculateEventCost(params: {
  preset: EventPreset;
  currentMetals: number;
  freePacks: number;
  alreadyOwned: number;
  customTotalPacks: number;
  customPackPriceAc: number;
  customAllowMetals: boolean;
  customMetalsPerPack: number;
}): EventCostBreakdown {
  const { preset } = params;
  const metals = Math.max(0, Math.floor(params.currentMetals) || 0);
  const owned = Math.max(0, Math.floor(params.alreadyOwned) || 0);
  const free = Math.max(0, Math.floor(params.freePacks) || 0);

  if (preset.kind === 'collection') {
    const epicTotal = preset.epicCount ?? 12;
    const legTotal = preset.legendaryCount ?? 12;
    const epicCost = preset.epicMetals ?? 800;
    const legCost = preset.legendaryMetals ?? 2400;
    const packPrice = preset.defaultPackPriceAc;
    const totalNeeded = Math.max(0, epicTotal + legTotal - owned - free);

    // Greedy optimal: craft cheapest (Epic) items first to remove the maximum number of 700 AC packs
    const maxEpicByRemaining = Math.min(epicTotal, totalNeeded);
    const craftedEpics = Math.min(maxEpicByRemaining, Math.floor(metals / epicCost));
    let remMetals = metals - craftedEpics * epicCost;

    const maxLegByRemaining = Math.max(0, Math.min(legTotal, totalNeeded - craftedEpics));
    const craftedLegendaries = Math.min(maxLegByRemaining, Math.floor(remMetals / legCost));
    remMetals -= craftedLegendaries * legCost;

    const craftedPacks = craftedEpics + craftedLegendaries;
    const remainingPaidPacks = Math.max(0, totalNeeded - craftedPacks);
    const baseCoinsNoMetals = totalNeeded * packPrice;
    const coinsAfterMetals = remainingPaidPacks * packPrice;

    let nextMetalGap: number | null = null;
    let nextStepHint = '';
    if (remainingPaidPacks > 0) {
      if (craftedEpics < maxEpicByRemaining) {
        nextMetalGap = epicCost - remMetals;
        nextStepHint = `再攒 ${nextMetalGap.toLocaleString()} 金属可多合 1 件紫装，再省 ${packPrice} 金币`;
      } else if (craftedLegendaries < maxLegByRemaining) {
        nextMetalGap = legCost - remMetals;
        nextStepHint = `再攒 ${nextMetalGap.toLocaleString()} 金属可多合 1 件金装，再省 ${packPrice} 金币`;
      }
    }

    return {
      baseCoinsNoMetals,
      craftedEpics,
      craftedLegendaries,
      craftedPacks,
      metalsUsed: metals - remMetals,
      remainingMetals: remMetals,
      remainingPaidPacks,
      coinsAfterMetals,
      coinsSavedByMetals: baseCoinsNoMetals - coinsAfterMetals,
      nextMetalGap,
      nextStepHint,
    };
  }

  if (preset.kind === 'milestone') {
    const totalPool = preset.defaultTotalPacks;
    const effectiveOwned = Math.min(totalPool, owned);
    const remainingAfterOwned = Math.max(0, totalPool - effectiveOwned);
    const effectiveFree = Math.min(remainingAfterOwned, free);
    const itemsToAcquire = Math.max(0, remainingAfterOwned - effectiveFree);

    // Free packs fill the earliest indices first; paid packs scale from lowest to highest
    const startIdx = effectiveOwned + effectiveFree + 1;
    const prices: number[] = [];
    for (let i = startIdx; i <= totalPool; i++) {
      prices.push(milestonePackPrice(i));
    }
    const baseCoinsNoMetals = prices.reduce((a, b) => a + b, 0);

    const metalsPerPack = preset.defaultMetalsPerPack;
    const craftedPacks = Math.min(itemsToAcquire, Math.floor(metals / metalsPerPack));
    const metalsUsed = craftedPacks * metalsPerPack;
    const remainingMetals = metals - metalsUsed;

    // Optimal strategy: buy cheapest AC packs first, replace the MOST expensive packs with Crafting Metals
    const remainingPaidPacks = Math.max(0, itemsToAcquire - craftedPacks);
    const coinsAfterMetals = prices.slice(0, remainingPaidPacks).reduce((a, b) => a + b, 0);

    let nextMetalGap: number | null = null;
    let nextStepHint = '';
    if (remainingPaidPacks > 0) {
      nextMetalGap = metalsPerPack - remainingMetals;
      const savedNext = prices[remainingPaidPacks - 1];
      nextStepHint = `再攒 ${nextMetalGap.toLocaleString()} 金属可再抵 1 箱，多省 ${savedNext} 金币`;
    }

    return {
      baseCoinsNoMetals,
      craftedEpics: 0,
      craftedLegendaries: 0,
      craftedPacks,
      metalsUsed,
      remainingMetals,
      remainingPaidPacks,
      coinsAfterMetals,
      coinsSavedByMetals: baseCoinsNoMetals - coinsAfterMetals,
      nextMetalGap,
      nextStepHint,
    };
  }

  // Custom event mode (e.g., S31 Mythic Volt Cryptic Core or any future event)
  const totalPool = Math.max(1, Math.min(100, Math.floor(params.customTotalPacks) || 36));
  const packPrice = Math.max(100, Math.min(3000, Math.floor(params.customPackPriceAc) || 700));
  const itemsToAcquire = Math.max(0, totalPool - owned - free);
  const baseCoinsNoMetals = itemsToAcquire * packPrice;

  const metalsPerPack = Math.max(100, Math.floor(params.customMetalsPerPack) || 1650);
  const craftedPacks = params.customAllowMetals
    ? Math.min(itemsToAcquire, Math.floor(metals / metalsPerPack))
    : 0;
  const metalsUsed = craftedPacks * metalsPerPack;
  const remainingMetals = metals - metalsUsed;
  const remainingPaidPacks = Math.max(0, itemsToAcquire - craftedPacks);
  const coinsAfterMetals = remainingPaidPacks * packPrice;

  let nextMetalGap: number | null = null;
  let nextStepHint = '';
  if (params.customAllowMetals && remainingPaidPacks > 0) {
    nextMetalGap = metalsPerPack - remainingMetals;
    nextStepHint = `再攒 ${nextMetalGap.toLocaleString()} 金属可多换 1 箱，省 ${packPrice} 金币`;
  } else if (!params.customAllowMetals && itemsToAcquire > 0) {
    nextStepHint = '当前模式设为不支持金属兑换；若游戏内开放了合成，请勾选上方开关。';
  }

  return {
    baseCoinsNoMetals,
    craftedEpics: 0,
    craftedLegendaries: 0,
    craftedPacks,
    metalsUsed,
    remainingMetals,
    remainingPaidPacks,
    coinsAfterMetals,
    coinsSavedByMetals: baseCoinsNoMetals - coinsAfterMetals,
    nextMetalGap,
    nextStepHint,
  };
}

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
}

const STORAGE_KEY = 'apex-studio-metals-calc-v1';

const DEFAULT_STATE: SavedCalcState = {
  modeId: 'milestone_36',
  currentMetals: 0,
  currentCoins: 0,
  freePacks: 0,
  alreadyOwned: 0,
  eaPlay: false,
  customTotalPacks: 36,
  customPackPriceAc: 700,
  customAllowMetals: false,
  customMetalsPerPack: 1650,
};

function loadState(account?: string): SavedCalcState {
  try {
    const raw = localStorage.getItem(account ? `${STORAGE_KEY}:${account}` : STORAGE_KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<SavedCalcState>;
    const validMode = EVENT_PRESETS.some((p) => p.id === parsed.modeId)
      ? (parsed.modeId as EventModeId)
      : DEFAULT_STATE.modeId;
    return {
      modeId: validMode,
      currentMetals: Math.max(0, Number(parsed.currentMetals) || 0),
      currentCoins: Math.max(0, Number(parsed.currentCoins) || 0),
      freePacks: Math.max(0, Number(parsed.freePacks) || 0),
      alreadyOwned: Math.max(0, Number(parsed.alreadyOwned) || 0),
      eaPlay: Boolean(parsed.eaPlay),
      customTotalPacks: Math.max(1, Math.min(100, Number(parsed.customTotalPacks) || 36)),
      customPackPriceAc: Math.max(100, Math.min(3000, Number(parsed.customPackPriceAc) || 700)),
      customAllowMetals: Boolean(parsed.customAllowMetals),
      customMetalsPerPack: Math.max(100, Number(parsed.customMetalsPerPack) || 1650),
    };
  } catch {
    return DEFAULT_STATE;
  }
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
      }),
    [preset, state]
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
                  <div className="text-[10px] text-[var(--text-muted)]">制造金属</div>
                  <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                    {wallet.latest.metals.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl bg-[var(--bg-card)] px-3 py-1.5">
                  <div className="text-[10px] text-[var(--text-muted)]">传奇代币</div>
                  <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                    {wallet.latest.tokens.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl bg-[var(--bg-card)] px-3 py-1.5">
                  <div className="text-[10px] text-[var(--text-muted)]">Apex 金币</div>
                  <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                    {wallet.latest.coins.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl bg-[var(--bg-card)] px-3 py-1.5">
                  <div className="text-[10px] text-[var(--text-muted)]">异界碎片</div>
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
                      <span className="text-[10px] text-[var(--text-muted)]">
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
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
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
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                        active
                          ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'bg-black/5 text-[var(--text-muted)] dark:bg-white/10'
                      }`}
                    >
                      {p.badge}
                    </span>
                  </div>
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
              <span className="truncate text-[var(--text-secondary)]">免费活动箱数</span>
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

          {/* Custom rule fields for latest Mythic Volt / new events */}
          {preset.kind === 'custom' && (
            <div className="grid gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/75 p-3.5 sm:grid-cols-2 lg:grid-cols-4">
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
                <span className="text-[var(--text-secondary)]">单箱金币价 (AC)</span>
                <input
                  type="number"
                  min={100}
                  step={50}
                  value={state.customPackPriceAc}
                  onChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      customPackPriceAc: Math.max(100, Math.min(3000, Number(e.target.value) || 700)),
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
                  <span>允许金属兑换箱子</span>
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      state.customAllowMetals ? 'bg-[var(--accent)]' : 'bg-slate-400/60'
                    }`}
                  />
                </button>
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

          {breakdown.nextStepHint && (
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]/70 px-3.5 py-2 text-[11.5px] text-[var(--text-secondary)]">
              💡 {breakdown.nextStepHint}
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
