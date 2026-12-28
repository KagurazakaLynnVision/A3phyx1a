export type EventModeId =
  | 'milestone_36_new'
  | 'milestone_36_classic'
  | 'milestone_28'
  | 'collection_24'
  | 'collection_24_half'
  | 'custom_volt';

export interface MilestoneDiscountTier {
  price: number;
  count: number;
}

export interface EventPreset {
  id: EventModeId;
  name: string;
  badge: string;
  eventExamples?: string;
  desc: string;
  kind: 'milestone' | 'collection' | 'custom';
  defaultTotalPacks: number;
  defaultPackPriceAc: number;
  defaultAllowMetals: boolean;
  defaultMetalsPerPack: number;
  /** Discount tiers strictly cheaper than defaultPackPriceAc (sorted ascending when applied) */
  defaultTiers?: MilestoneDiscountTier[];
  epicCount?: number;
  epicMetals?: number;
  legendaryCount?: number;
  legendaryMetals?: number;
}

export const EVENT_PRESETS: EventPreset[] = [
  {
    id: 'milestone_36_new',
    name: '新版里程碑 36 箱',
    badge: 'S31 电冲 · 第12箱截止',
    eventExamples: 'S31 破译天机：加密核心电冲 (Cryptic Core Volt) 等 36 箱季节里程碑',
    desc: '当前 S31「破译天机 / Cipher」神话电冲「加密核心（Cryptic Core）」属于 36 箱季节里程碑模板（非 24 件收集活动）。默认阶梯：第 1 箱 100 AC、2–3 箱 300 AC、4–5 箱 500 AC、6–12 箱 700 AC（共 12 箱折扣），第 13–36 箱原价 1,000 AC（满 36 箱 30,600 AC）。若游戏内截止箱数微调，可在下方直接修改。',
    kind: 'milestone',
    defaultTotalPacks: 36,
    defaultPackPriceAc: 1000,
    defaultAllowMetals: true,
    defaultMetalsPerPack: 1650,
    defaultTiers: [
      { price: 100, count: 1 },
      { price: 300, count: 2 },
      { price: 500, count: 2 },
      { price: 700, count: 7 },
    ],
  },
  {
    id: 'milestone_36_classic',
    name: '经典里程碑 36 箱',
    badge: '第15箱截止',
    eventExamples: '暗影社会、FF7 联动等早期 36 箱里程碑',
    desc: '经典 36 箱里程碑（如暗影社会 / FF7）：第 1 箱 100 AC、2–6 箱 500 AC、7–15 箱 700 AC（共 15 箱折扣），第 16–36 箱原价 1,000 AC（满 36 箱 29,900 AC；留 1 免费包到最后 28,900 AC）。',
    kind: 'milestone',
    defaultTotalPacks: 36,
    defaultPackPriceAc: 1000,
    defaultAllowMetals: true,
    defaultMetalsPerPack: 1650,
    defaultTiers: [
      { price: 100, count: 1 },
      { price: 300, count: 0 },
      { price: 500, count: 5 },
      { price: 700, count: 9 },
    ],
  },
  {
    id: 'milestone_28',
    name: '里程碑 28 箱',
    badge: '第16箱截止',
    eventExamples: '威望皮 28 箱里程碑活动',
    desc: '28 箱里程碑（如威望皮活动）：1–2 箱 100 AC、3–6 箱 300 AC、7–11 箱 500 AC、12–16 箱 700 AC（共 16 箱折扣），第 17–28 箱原价 1,000 AC（满 28 箱 19,400 AC）。',
    kind: 'milestone',
    defaultTotalPacks: 28,
    defaultPackPriceAc: 1000,
    defaultAllowMetals: true,
    defaultMetalsPerPack: 1650,
    defaultTiers: [
      { price: 100, count: 2 },
      { price: 300, count: 4 },
      { price: 500, count: 5 },
      { price: 700, count: 5 },
    ],
  },
  {
    id: 'collection_24',
    name: '收集活动 24 件',
    badge: '标准价',
    eventExamples: '常规 24 件传家宝收集活动（无阶梯折扣）',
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
    eventExamples: '周年庆等半价收集活动',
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
    name: '自定义 / 新活动',
    badge: '可调阶梯',
    eventExamples: 'S31 电冲或后续新活动若阶梯有调整可在此覆盖',
    desc: '针对 S31 电冲及后续任意新活动：可自由开关折扣阶梯、修改总箱数、各折扣档箱数、原价与金属兑换规则。',
    kind: 'custom',
    defaultTotalPacks: 36,
    defaultPackPriceAc: 1000,
    defaultAllowMetals: true,
    defaultMetalsPerPack: 1650,
    defaultTiers: [
      { price: 100, count: 1 },
      { price: 300, count: 2 },
      { price: 500, count: 2 },
      { price: 700, count: 7 },
    ],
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

export function sanitizeMilestoneTiers(tiers: MilestoneDiscountTier[] | undefined): MilestoneDiscountTier[] {
  if (!Array.isArray(tiers)) return [];
  return tiers
    .filter((t) => t && Number.isFinite(t.price) && Number.isFinite(t.count))
    .map((t) => ({
      price: Math.max(50, Math.min(3000, Math.floor(t.price))),
      count: Math.max(0, Math.min(100, Math.floor(t.count))),
    }))
    .sort((a, b) => a.price - b.price);
}

/**
 * Builds a monotonically non-decreasing per-pack AC price array of exact length `totalPool`.
 * Overflowing tier counts are safely truncated at `totalPool`.
 */
export function buildMilestonePriceLadder(
  totalPool: number,
  tiers: MilestoneDiscountTier[] | undefined,
  fullPriceAc = 1000,
): number[] {
  const pool = Math.max(1, Math.min(100, Math.floor(Number.isFinite(totalPool) ? totalPool : 36)));
  const full = Math.max(100, Math.min(3000, Math.floor(Number.isFinite(fullPriceAc) ? fullPriceAc : 1000)));
  const sortedTiers = sanitizeMilestoneTiers(tiers).filter((t) => t.price < full && t.count > 0);

  const prices: number[] = [];
  for (const tier of sortedTiers) {
    for (let i = 0; i < tier.count && prices.length < pool; i += 1) {
      prices.push(tier.price);
    }
  }
  while (prices.length < pool) {
    prices.push(full);
  }
  return prices;
}

/** Backward-compatible helper using the 2025–2026 New 36-pack milestone ladder (cutoff at pack 12). */
export function milestonePackPrice(oneBasedIndex: number): number {
  const idx = Math.max(1, Math.floor(oneBasedIndex));
  if (idx <= 1) return 100;
  if (idx <= 3) return 300;
  if (idx <= 5) return 500;
  if (idx <= 12) return 700;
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

  const UNIT = 50;
  const scaledTarget = Math.ceil(target / UNIT);
  const maxPackScaled = Math.max(...packs.map((p) => Math.ceil(p.coins / UNIT)));
  const limit = scaledTarget + maxPackScaled;

  const priceCents = packs.map((p) => Math.round(p.price * 100));
  const coinUnits = packs.map((p) => p.coins / UNIT);

  const dp = new Int32Array(limit + 1);
  dp.fill(0x3fffffff);
  const prevPack = new Int8Array(limit + 1);
  prevPack.fill(-1);
  dp[0] = 0;

  for (let i = 1; i <= limit; i += 1) {
    for (let j = 0; j < packs.length; j += 1) {
      const c = coinUnits[j];
      if (i >= c && dp[i - c] + priceCents[j] < dp[i]) {
        dp[i] = dp[i - c] + priceCents[j];
        prevPack[i] = j;
      }
    }
  }

  let bestState = scaledTarget;
  for (let i = scaledTarget + 1; i <= limit; i += 1) {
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

export interface EventCostBreakdown {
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
  /** Tiered-pricing metadata (populated for milestone & tiered custom modes) */
  isTiered: boolean;
  totalPool: number;
  discountCutoff: number;
  remainingDiscountPacks: number;
  paidDiscountPacks: number;
  paidFullPricePacks: number;
  recommendedCraftedPacks: number;
  metalsDisplacingDiscount: number;
  freePacksDisplacingDiscount: number;
  /** Extra AC wasted if unopened free packs were opened FIRST instead of LAST */
  freePackOrderPenaltyAc: number;
  /** Exact metals needed to cover all remaining items/packs with 0 AC spent (白嫖线) */
  fullFreeMetalsNeeded: number;
  /** Exact metals needed to replace ONLY full-price (non-discounted) tail packs (最划算线) */
  optimalNoDiscountMetals: number;
  /** AC needed for the remaining discounted packs when stopping at optimalNoDiscountMetals */
  optimalNoDiscountCoins: number;
  optimalOrderSteps: string[];
}

export interface CalculateEventCostParams {
  preset: EventPreset;
  currentMetals: number;
  freePacks: number;
  alreadyOwned: number;
  customTotalPacks?: number;
  customPackPriceAc?: number;
  customAllowMetals?: boolean;
  customMetalsPerPack?: number;
  /** Optional override for milestone/custom discount tiers */
  customTiers?: MilestoneDiscountTier[];
  /** In custom mode, whether to use tiered discounts (true) or flat price (false) */
  customUseTiers?: boolean;
}

export function calculateEventCost(params: CalculateEventCostParams): EventCostBreakdown {
  const { preset } = params;
  const metals = Math.max(0, Math.floor(Number.isFinite(params.currentMetals) ? params.currentMetals : 0));
  const owned = Math.max(0, Math.floor(Number.isFinite(params.alreadyOwned) ? params.alreadyOwned : 0));
  const free = Math.max(0, Math.floor(Number.isFinite(params.freePacks) ? params.freePacks : 0));

  if (preset.kind === 'collection') {
    const epicTotal = preset.epicCount ?? 12;
    const legTotal = preset.legendaryCount ?? 12;
    const totalPool = epicTotal + legTotal;
    const epicCost = preset.epicMetals ?? 800;
    const legCost = preset.legendaryMetals ?? 2400;
    const packPrice = preset.defaultPackPriceAc;
    const effectiveOwned = Math.min(totalPool, owned);
    const remainingAfterOwned = Math.max(0, totalPool - effectiveOwned);
    const effectiveFree = Math.min(remainingAfterOwned, free);
    const totalNeeded = Math.max(0, remainingAfterOwned - effectiveFree);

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

    const optimalOrderSteps: string[] = [];
    if (craftedEpics > 0 || craftedLegendaries > 0) {
      optimalOrderSteps.push(`先用金属定向合成 ${craftedEpics} 紫 + ${craftedLegendaries} 金`);
    }
    if (remainingPaidPacks > 0) {
      optimalOrderSteps.push(`再购买 ${remainingPaidPacks} 个活动箱（${packPrice} AC/箱）`);
    }
    if (effectiveFree > 0) {
      optimalOrderSteps.push(`最后开启 ${effectiveFree} 个免费活动箱（避免抽到原本计划用金属合的紫装）`);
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
      isTiered: false,
      totalPool,
      discountCutoff: 0,
      remainingDiscountPacks: 0,
      paidDiscountPacks: 0,
      paidFullPricePacks: remainingPaidPacks,
      recommendedCraftedPacks: craftedPacks,
      metalsDisplacingDiscount: 0,
      freePacksDisplacingDiscount: 0,
      freePackOrderPenaltyAc: 0,
      fullFreeMetalsNeeded: maxEpicByRemaining * epicCost + maxLegByRemaining * legCost,
      optimalNoDiscountMetals: maxEpicByRemaining * epicCost + maxLegByRemaining * legCost,
      optimalNoDiscountCoins: 0,
      optimalOrderSteps,
    };
  }

  const isTieredMode = preset.kind === 'milestone' || (preset.kind === 'custom' && params.customUseTiers !== false);
  const totalPool =
    preset.kind === 'custom'
      ? Math.max(1, Math.min(100, Math.floor(Number.isFinite(params.customTotalPacks) ? params.customTotalPacks! : preset.defaultTotalPacks)))
      : preset.defaultTotalPacks;
  const fullPriceAc =
    preset.kind === 'custom'
      ? Math.max(100, Math.min(3000, Math.floor(Number.isFinite(params.customPackPriceAc) ? params.customPackPriceAc! : preset.defaultPackPriceAc)))
      : preset.defaultPackPriceAc;
  const allowMetals = preset.kind === 'custom' ? Boolean(params.customAllowMetals) : preset.defaultAllowMetals;
  const metalsPerPack = Math.max(
    100,
    Math.floor(
      Number.isFinite(params.customMetalsPerPack) && preset.kind === 'custom'
        ? params.customMetalsPerPack!
        : preset.defaultMetalsPerPack,
    ),
  );

  const activeTiers = isTieredMode ? (params.customTiers ?? preset.defaultTiers ?? []) : [];
  const allPrices = isTieredMode
    ? buildMilestonePriceLadder(totalPool, activeTiers, fullPriceAc)
    : Array.from({ length: totalPool }, () => fullPriceAc);

  const discountCutoff = allPrices.filter((p) => p < fullPriceAc).length;
  const effectiveOwned = Math.min(totalPool, owned);
  const remainingPrices = allPrices.slice(effectiveOwned);
  const itemsToAcquire = remainingPrices.length;
  const effectiveFree = Math.min(itemsToAcquire, free);

  // Optimal strategy: hold unopened free packs & crafted packs until AFTER discounted AC packs,
  // so they eliminate the MOST EXPENSIVE tail slots!
  const basePaidPacksNoMetals = Math.max(0, itemsToAcquire - effectiveFree);
  const baseCoinsNoMetals = remainingPrices
    .slice(0, basePaidPacksNoMetals)
    .reduce((sum, p) => sum + p, 0);

  // Compute how much extra AC would be wasted if the user opened free packs FIRST (consuming cheap prefix slots)
  const naiveCoinsIfFreeFirst = remainingPrices
    .slice(effectiveFree)
    .reduce((sum, p) => sum + p, 0);
  const freePackOrderPenaltyAc = Math.max(0, naiveCoinsIfFreeFirst - baseCoinsNoMetals);

  const craftedPacks = allowMetals
    ? Math.min(basePaidPacksNoMetals, Math.floor(metals / metalsPerPack))
    : 0;
  const metalsUsed = craftedPacks * metalsPerPack;
  const remainingMetals = metals - metalsUsed;

  const remainingPaidPacks = Math.max(0, basePaidPacksNoMetals - craftedPacks);
  const coinsAfterMetals = remainingPrices
    .slice(0, remainingPaidPacks)
    .reduce((sum, p) => sum + p, 0);
  const coinsSavedByMetals = baseCoinsNoMetals - coinsAfterMetals;

  const remainingDiscountPacks = Math.max(0, discountCutoff - effectiveOwned);
  const paidDiscountPacks = Math.min(remainingPaidPacks, remainingDiscountPacks);
  const paidFullPricePacks = Math.max(0, remainingPaidPacks - paidDiscountPacks);

  // Max crafted packs that only replace full-price slots without displacing discounted AC tiers
  const recommendedCraftedPacks = Math.max(0, basePaidPacksNoMetals - remainingDiscountPacks);
  const metalsDisplacingDiscount = Math.max(0, craftedPacks - recommendedCraftedPacks);
  const freePacksDisplacingDiscount = Math.max(0, remainingDiscountPacks - basePaidPacksNoMetals);

  let nextMetalGap: number | null = null;
  let nextStepHint = '';
  if (allowMetals && remainingPaidPacks > 0) {
    nextMetalGap = metalsPerPack - remainingMetals;
    const savedNext = remainingPrices[remainingPaidPacks - 1];
    nextStepHint =
      savedNext < fullPriceAc
        ? `再攒 ${nextMetalGap.toLocaleString()} 金属可再抵 1 箱，但该箱仅值 ${savedNext} AC（折扣档），直接用金币买更划算`
        : `再攒 ${nextMetalGap.toLocaleString()} 金属可再抵 1 箱原价包，多省 ${savedNext} 金币`;
  } else if (!allowMetals && itemsToAcquire > 0) {
    nextStepHint = '当前模式设为不支持金属兑换；若游戏内开放了合成，请开启上方「允许金属兑换箱子」。';
  }

  const optimalOrderSteps: string[] = [];
  if (itemsToAcquire > 0) {
    if (paidDiscountPacks > 0) {
      const startNo = effectiveOwned + 1;
      const endNo = effectiveOwned + paidDiscountPacks;
      optimalOrderSteps.push(`先用金币买第 ${startNo}–${endNo} 箱（吃满剩余 ${paidDiscountPacks} 箱折扣价）`);
    }
    if (paidFullPricePacks > 0) {
      const startNo = effectiveOwned + paidDiscountPacks + 1;
      const endNo = effectiveOwned + remainingPaidPacks;
      optimalOrderSteps.push(`再用金币买第 ${startNo}–${endNo} 箱（原价 ${fullPriceAc} AC/箱）`);
    }
    const tailParts: string[] = [];
    if (craftedPacks > 0) tailParts.push(`金属兑 ${craftedPacks} 箱`);
    if (effectiveFree > 0) tailParts.push(`开 ${effectiveFree} 个免费箱`);
    if (tailParts.length > 0) {
      optimalOrderSteps.push(`最后再执行「${tailParts.join(' + ')}」抵扣最贵尾段槽位`);
    }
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
    coinsSavedByMetals,
    nextMetalGap,
    nextStepHint,
    isTiered: isTieredMode,
    totalPool,
    discountCutoff,
    remainingDiscountPacks,
    paidDiscountPacks,
    paidFullPricePacks,
    recommendedCraftedPacks,
    metalsDisplacingDiscount,
    freePacksDisplacingDiscount,
    freePackOrderPenaltyAc,
    fullFreeMetalsNeeded: allowMetals ? basePaidPacksNoMetals * metalsPerPack : 0,
    optimalNoDiscountMetals: allowMetals ? recommendedCraftedPacks * metalsPerPack : 0,
    optimalNoDiscountCoins: allowMetals
      ? remainingPrices.slice(0, Math.min(basePaidPacksNoMetals, remainingDiscountPacks)).reduce((sum, p) => sum + p, 0)
      : baseCoinsNoMetals,
    optimalOrderSteps,
  };
}
