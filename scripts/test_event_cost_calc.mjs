import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EVENT_PRESETS,
  buildMilestonePriceLadder,
  calculateEventCost,
  sanitizeMilestoneTiers,
  solveCheapestCoinPlan,
} from '../src/lib/eventCostCalc.ts';

test('milestone_36_new preset computes exact tiered pack cost with zero metals', () => {
  const preset = EVENT_PRESETS.find((p) => p.id === 'milestone_36_new');
  assert.ok(preset, 'milestone_36_new preset must exist');
  const res = calculateEventCost({
    preset,
    currentMetals: 0,
    freePacks: 0,
    alreadyOwned: 0,
  });
  // 1*100 + 2*300 + 2*500 + 7*700 + 24*1000 = 100 + 600 + 1000 + 4900 + 24000 = 30600 AC
  assert.equal(res.totalPool, 36);
  assert.equal(res.discountCutoff, 12);
  assert.equal(res.remainingPaidPacks, 36);
  assert.equal(res.baseCoinsNoMetals, 30600);
  assert.equal(res.coinsAfterMetals, 30600);
});

test('milestone_36_new flags free-pack order penalty when free packs are opened first', () => {
  const preset = EVENT_PRESETS.find((p) => p.id === 'milestone_36_new');
  const res = calculateEventCost({
    preset,
    currentMetals: 0,
    freePacks: 2,
    alreadyOwned: 0,
  });
  // Optimal: buy 34 packs first (1*100 + 2*300 + 2*500 + 7*700 + 22*1000 = 28600), open 2 free last
  // Naive: skip 100 and 300, pay 30600 - 400 = 30200 -> penalty = 1600 AC
  assert.equal(res.remainingPaidPacks, 34);
  assert.equal(res.coinsAfterMetals, 28600);
  assert.equal(res.freePackOrderPenaltyAc, 1600);
});

test('crafting metals displace full-price packs first and warn when displacing discount tiers', () => {
  const preset = EVENT_PRESETS.find((p) => p.id === 'milestone_36_new');
  const resLate = calculateEventCost({
    preset,
    currentMetals: 1650 * 4,
    freePacks: 0,
    alreadyOwned: 28,
  });
  // Remaining 8 full-price packs -> 4 crafted, 0 discount displaced
  assert.equal(resLate.craftedPacks, 4);
  assert.equal(resLate.remainingPaidPacks, 4);
  assert.equal(resLate.metalsDisplacingDiscount, 0);

  const resEarly = calculateEventCost({
    preset,
    currentMetals: 1650 * 30,
    freePacks: 0,
    alreadyOwned: 0,
  });
  // 30 crafted leaves 6 paid packs out of 12 discount packs -> 6 discount slots displaced
  assert.equal(resEarly.metalsDisplacingDiscount, 6);
});

test('sanitizeMilestoneTiers, buildMilestonePriceLadder, and solveCheapestCoinPlan work cleanly', () => {
  const tiers = sanitizeMilestoneTiers([
    { price: 500, count: 2 },
    { price: 100, count: 1 },
  ]);
  assert.deepEqual(tiers, [
    { price: 100, count: 1 },
    { price: 500, count: 2 },
  ]);
  const ladder = buildMilestonePriceLadder(5, tiers, 1000);
  assert.deepEqual(ladder, [100, 500, 500, 1000, 1000]);

  const plan = solveCheapestCoinPlan(1000, false);
  assert.equal(plan.totalCoins, 1000);
  assert.equal(plan.totalRmb, 68);
});

test('metal threshold lines compute exact full-free and optimal no-discount cutoffs', () => {
  const m36 = EVENT_PRESETS.find((p) => p.id === 'milestone_36_new');
  assert.ok(m36.eventExamples && m36.eventExamples.includes('加密核心'));
  const res36 = calculateEventCost({
    preset: m36,
    currentMetals: 0,
    freePacks: 0,
    alreadyOwned: 0,
  });
  // 24 full-price packs * 1650 = 39600 (remaining 12 discount packs cost 100+600+1000+4900 = 6600 AC)
  assert.equal(res36.optimalNoDiscountMetals, 39600);
  assert.equal(res36.optimalNoDiscountCoins, 6600);
  // 36 total packs * 1650 = 59400 for 0 AC
  assert.equal(res36.fullFreeMetalsNeeded, 59400);

  const c24 = EVENT_PRESETS.find((p) => p.id === 'collection_24');
  const resCol = calculateEventCost({
    preset: c24,
    currentMetals: 0,
    freePacks: 0,
    alreadyOwned: 0,
  });
  // 12 * 800 + 12 * 2400 = 38400, no discount ladder so optimal === full-free
  assert.equal(resCol.fullFreeMetalsNeeded, 38400);
  assert.equal(resCol.optimalNoDiscountMetals, 38400);
  assert.equal(resCol.optimalNoDiscountCoins, 0);
});
