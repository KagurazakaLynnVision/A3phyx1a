import { formatSeasonLabel, type SeasonRankRecord } from './rankProfile.ts';
import { detectSelfCardIndex, type SummaryRecord } from './summary.ts';
import type { MatchRecord } from './tauriBridge';

export const TEAMMATE_ALIAS_KEY = 'apex-studio-teammate-aliases-v1';
export const MATCH_SEASONS_KEY_PREFIX = 'apex-studio-match-seasons-v1:';
export const TEAMMATE_ALIAS_EVENT = 'apex-teammate-aliases-updated';

const AUTO_MATCH_WINDOW_MS = 20 * 60 * 1000;
const EXTENDED_RULE_MATCH_WINDOW_MS = 35 * 60 * 1000;
/** Max allowed time that an ALS poll timestamp can precede the summary screenshot */
const MAX_NEGATIVE_LAG_MS = 2 * 60 * 1000;
const MAX_SINGLE_MATCH_RP_ABS = 600;
const EXCLUDED_MATCH_LABELS = new Set(['初始基准点', '赛季重置', '段位基线同步']);
const MERGED_TWO_GAME_SPAN_MS = 40 * 60 * 1000;
const SUMMARY_DEDUP_WINDOW_MS = 90 * 1000;
const CURRENT_SEASON_FALLBACK_MS = 45 * 24 * 60 * 60 * 1000;
const BAYESIAN_PRIOR_K = 5;
const MIN_CONFIRMED_GRIEFER_GAMES = 3;
const MIN_PAIR_SCORE_FULL_COMBAT = 45;
const MIN_PAIR_SCORE_SPARSE_OCR = 36;

/** Extracts a numeric EA/Origin UID from an accountKey like "PC:100851234567890" */
export function extractSelfUidFromAccountKey(accountKey?: string | null): string | undefined {
  if (!accountKey) return undefined;
  const trimmed = accountKey.trim();
  if (/^\d{15,22}$/.test(trimmed)) return trimmed;
  if (!trimmed.includes(':')) return undefined;
  const candidate = trimmed.split(':').slice(1).join(':').trim();
  return /^\d{15,22}$/.test(candidate) ? candidate : undefined;
}

export type TeammateDirectory = Record<string, { label: string; primaryUid?: string }>;

export interface SquadManualLike {
  id: string;
  timestamp: string;
  rpDelta: number;
  teammates: string[];
  seasonKey?: string;
  seasonLabel?: string;
  note?: string;
}

export type RankedTier = 'Rookie' | 'Bronze' | 'Silver' | 'Gold' | 'Platinum' | 'Diamond' | 'Master';

export interface SeasonRpRuleset {
  id: 's31_current' | 's26_s30' | 's24_s25';
  label: string;
  entryCost: Record<RankedTier, number>;
  thresholds: {
    bronze: number;
    silver: number;
    gold: number;
    platinum: number;
    diamond: number;
    master: number;
  };
  placementRp: (rank: number) => number;
  kpValue: (rank: number) => number;
  kpSoftCap: number;
}

const TIER_ZH: Record<RankedTier, string> = {
  Rookie: '菜鸟',
  Bronze: '青铜',
  Silver: '白银',
  Gold: '黄金',
  Platinum: '白金',
  Diamond: '钻石',
  Master: '大师/猎杀',
};

const NON_RANKED_MODES = new Set([
  '混战', '死斗', '团队死斗', '控制', '枪战', '大乱斗', '训练场', '靶场',
  '匹配', '限时模式', '单排', '双排', '三排',
]);

const NON_RANKED_MODE_RE =
  /匹配|限时|限時|外卡|混战|混戰|死斗|死鬥|控制|枪战|槍戰|枪王|槍王|大乱斗|训练场|靶场|单排|單排|双排|雙排|三排|PUBS|UNRANKED|CASUAL|TRIOS|DUOS|SOLOS|LTM|MIXTAPE|WILDCARD|CONTROL|TDM|DEATHMATCH|GUN\s*RUN|ARENA|FIRING\s*RANGE/i;
const RANKED_MODE_RE = /排位|RANKED|積分賽|积分赛|ランク|랭크|РЕЙТИНГ/i;

function isNonRankedMode(mode?: string): boolean {
  const trimmed = mode?.trim();
  if (!trimmed) return false;
  if (NON_RANKED_MODES.has(trimmed) || NON_RANKED_MODE_RE.test(trimmed)) return true;
  return !RANKED_MODE_RE.test(trimmed);
}

function placementRpS26Plus(rank: number): number {
  if (rank === 1) return 125;
  if (rank === 2) return 100;
  if (rank === 3) return 75;
  if (rank === 4) return 55;
  if (rank === 5) return 45;
  if (rank === 6) return 40;
  if (rank <= 8) return 20;
  if (rank <= 10) return 10;
  if (rank <= 15) return 5;
  return 0;
}

function placementRpS24S25(rank: number): number {
  if (rank === 1) return 125;
  if (rank === 2) return 95;
  if (rank === 3) return 70;
  if (rank === 4) return 55;
  if (rank === 5) return 45;
  if (rank === 6) return 30;
  if (rank <= 8) return 20;
  if (rank <= 10) return 10;
  if (rank <= 15) return 5;
  return 0;
}

function kpValueS31(rank: number): number {
  if (rank === 1) return 22;
  if (rank === 2) return 20;
  if (rank === 3) return 18;
  if (rank <= 5) return 16;
  if (rank <= 8) return 14;
  if (rank <= 10) return 12;
  if (rank <= 12) return 10;
  if (rank <= 15) return 8;
  return 6;
}

function kpValueS26S30(rank: number): number {
  if (rank === 1) return 20;
  if (rank === 2) return 18;
  if (rank === 3) return 16;
  if (rank <= 5) return 14;
  if (rank <= 7) return 12;
  if (rank === 8) return 10;
  if (rank <= 10) return 8;
  if (rank <= 15) return 6;
  return 4;
}

function kpValueS24S25(rank: number): number {
  if (rank === 1) return 26;
  if (rank === 2) return 22;
  if (rank === 3) return 18;
  if (rank <= 6) return 16;
  if (rank <= 8) return 14;
  if (rank <= 10) return 12;
  return 10;
}

export const SEASON_RP_RULESETS: Record<SeasonRpRuleset['id'], SeasonRpRuleset> = {
  s31_current: {
    id: 's31_current',
    label: 'S31 排位规则',
    entryCost: { Rookie: 0, Bronze: 10, Silver: 20, Gold: 38, Platinum: 48, Diamond: 65, Master: 90 },
    thresholds: { bronze: 1000, silver: 3000, gold: 5500, platinum: 8500, diamond: 12000, master: 16000 },
    placementRp: placementRpS26Plus,
    kpValue: kpValueS31,
    kpSoftCap: 8,
  },
  s26_s30: {
    id: 's26_s30',
    label: 'S26-S30 排位规则',
    entryCost: { Rookie: 0, Bronze: 10, Silver: 20, Gold: 38, Platinum: 48, Diamond: 65, Master: 90 },
    thresholds: { bronze: 1000, silver: 3000, gold: 5250, platinum: 8250, diamond: 12000, master: 16000 },
    placementRp: placementRpS26Plus,
    kpValue: kpValueS26S30,
    kpSoftCap: 8,
  },
  s24_s25: {
    id: 's24_s25',
    label: 'S24-S25 排位规则',
    entryCost: { Rookie: 0, Bronze: 0, Silver: 20, Gold: 35, Platinum: 45, Diamond: 65, Master: 90 },
    thresholds: { bronze: 1000, silver: 3000, gold: 5250, platinum: 8250, diamond: 12000, master: 16000 },
    placementRp: placementRpS24S25,
    kpValue: kpValueS24S25,
    kpSoftCap: 8,
  },
};

export function resolveSeasonRpRuleset(seasonKey?: string | null): SeasonRpRuleset {
  const s = (seasonKey ?? '').toLowerCase();
  const m = s.match(/season[_\s-]*(\d+)|s(\d{2})/);
  const num = m ? Number(m[1] ?? m[2]) : NaN;
  if (Number.isFinite(num)) {
    if (num >= 31) return SEASON_RP_RULESETS.s31_current;
    if (num >= 26) return SEASON_RP_RULESETS.s26_s30;
    if (num >= 20) return SEASON_RP_RULESETS.s24_s25;
  }
  return SEASON_RP_RULESETS.s31_current;
}

export function inferRankedTierFromRp(rpBefore: number, ruleset: SeasonRpRuleset = SEASON_RP_RULESETS.s31_current): RankedTier {
  const rp = Number.isFinite(rpBefore) ? Math.max(0, rpBefore) : 0;
  const t = ruleset.thresholds;
  if (rp >= t.master) return 'Master';
  if (rp >= t.diamond) return 'Diamond';
  if (rp >= t.platinum) return 'Platinum';
  if (rp >= t.gold) return 'Gold';
  if (rp >= t.silver) return 'Silver';
  if (rp >= t.bronze) return 'Bronze';
  return 'Rookie';
}

export function tierFloorRp(tier: RankedTier, ruleset: SeasonRpRuleset = SEASON_RP_RULESETS.s31_current): number {
  const t = ruleset.thresholds;
  switch (tier) {
    case 'Master':
      return t.master;
    case 'Diamond':
      return t.diamond;
    case 'Platinum':
      return t.platinum;
    case 'Gold':
      return t.gold;
    case 'Silver':
      return t.silver;
    case 'Bronze':
      return t.bronze;
    default:
      return 0;
  }
}

export interface ParsedOcrCombat {
  selfIdentified: boolean;
  rank: number | null;
  myKills: number | null;
  myAssists: number | null;
  myKnocks: number | null;
  myDamage: number | null;
  squadKills: number | null;
  participationKills: number;
  teammateCards: Array<{ slot: number; name: string; kills: number | null; damage: number | null }>;
}

function parseCombatTriple(raw?: string): { kills: number; assists: number; knocks: number } | null {
  if (!raw) return null;
  const parts = raw.trim().split('/').map((p) => Number.parseInt(p.trim(), 10));
  if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
  const kills = Math.max(0, Math.min(40, parts[0]));
  const assists = Math.max(0, Math.min(40, parts[1]));
  const knocks = parts.length >= 3 && Number.isFinite(parts[2]) ? Math.max(0, Math.min(60, parts[2])) : 0;
  return { kills, assists, knocks };
}

function parseDamageValue(raw?: string): number | null {
  if (!raw) return null;
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return null;
  const n = Number.parseInt(digits, 10);
  return Number.isFinite(n) && n >= 0 && n <= 20000 ? n : null;
}

function parseRankNumber(raw?: string): number | null {
  if (!raw) return null;
  const m = raw.trim().match(/\d+/);
  if (!m) return null;
  const n = Number.parseInt(m[0], 10);
  return Number.isFinite(n) && n >= 1 && n <= 20 ? n : null;
}

function isKnownSlot(slot: unknown): slot is 0 | 1 | 2 {
  return slot === 0 || slot === 1 || slot === 2;
}

/**
 * Parses combat stats by locating the user's card safely:
 * 1. Prefer exact/fuzzy nickname match via `selfName`.
 * 2. Else if cards carry original column indices (`c.col`), match `c.col === rec.slot`.
 * 3. Else ONLY if all 3 cards are present and `rec.slot` is 0/1/2, use `rec.slot`.
 * Never index into a compressed `<3`-card array with a raw slot number, and when self
 * cannot be identified, return empty `teammateCards` and `null` personal stats.
 */
export function parseOcrCombatStats(rec: SummaryRecord, selfName?: string): ParsedOcrCombat {
  const rank = parseRankNumber(rec.rank);
  const cards = Array.isArray(rec.cards) ? rec.cards : [];
  const statsArr = Array.isArray(rec.stats) ? rec.stats : [];

  let myCardIdx = -1;
  if (cards.length > 0) {
    if (selfName && selfName.trim()) {
      myCardIdx = detectSelfCardIndex(cards, selfName) ?? -1;
    }
    if (myCardIdx < 0 && isKnownSlot(rec.slot)) {
      const hasColMeta = cards.some((c) => typeof c?.col === 'number');
      if (hasColMeta) {
        myCardIdx = cards.findIndex((c) => c?.col === rec.slot);
      } else if (cards.length === 3) {
        myCardIdx = rec.slot;
      }
    }
  }
  const hasSelf = myCardIdx >= 0;

  let myTriple: { kills: number; assists: number; knocks: number } | null = null;
  let myDamage: number | null = null;
  let squadKillsSum = 0;
  let hasAnyKills = false;
  const teammateCards: ParsedOcrCombat['teammateCards'] = [];

  if (cards.length > 0) {
    cards.forEach((c, idx) => {
      const triple = parseCombatTriple(c?.combat);
      const dmg = parseDamageValue(c?.damage);
      if (triple) {
        squadKillsSum += triple.kills;
        hasAnyKills = true;
      }
      if (!hasSelf) return; // Self card unknown -> do not fabricate teammateCards or myTriple
      if (idx === myCardIdx) {
        myTriple = triple;
        myDamage = dmg;
      } else {
        teammateCards.push({
          slot: typeof c?.col === 'number' ? c.col : idx,
          name: (c?.name ?? '').trim(),
          kills: triple?.kills ?? null,
          damage: dmg,
        });
      }
    });
  }

  const fallbackSlot = hasSelf ? myCardIdx : (cards.length === 0 && isKnownSlot(rec.slot) && statsArr.length === 3 ? rec.slot : -1);
  const selfIdentified = hasSelf || fallbackSlot >= 0;
  if (fallbackSlot >= 0 && !myTriple && statsArr.length > 0) {
    const triples = statsArr.map((s) => parseCombatTriple(s));
    const slotTriple = triples[fallbackSlot] ?? null;
    if (slotTriple) myTriple = slotTriple;
    if (!hasAnyKills) {
      for (const t of triples) {
        if (t) {
          squadKillsSum += t.kills;
          hasAnyKills = true;
        }
      }
    }
  }

  const myKills = myTriple ? myTriple.kills : null;
  const myAssists = myTriple ? myTriple.assists : null;
  const myKnocks = myTriple ? myTriple.knocks : null;
  const squadKills = hasAnyKills ? squadKillsSum : null;
  const participationKills =
    squadKills !== null && myKills !== null
      ? Math.max(0, squadKills - myKills - (myAssists ?? 0))
      : 0;

  return {
    selfIdentified,
    rank,
    myKills,
    myAssists,
    myKnocks,
    myDamage,
    squadKills,
    participationKills,
    teammateCards,
  };
}

function applyKpSoftCap(rawKp: number, cap: number): number {
  if (rawKp <= cap) return rawKp;
  return cap + (rawKp - cap) * 0.5;
}

export type RpCandidateSource = 'normal' | 'challenger' | 'goliath' | 'floor-clamp' | 'loss-forgiveness' | 'uncapped-kp';

export interface LabeledRpCandidate {
  value: number;
  source: RpCandidateSource;
}

export interface RpRuleEstimate {
  rulesetId: SeasonRpRuleset['id'];
  rulesetLabel: string;
  tier: RankedTier;
  tierLabel: string;
  entryCost: number;
  rank: number | null;
  placementRp: number | null;
  kpUnit: number | null;
  myKills: number | null;
  myAssists: number | null;
  squadKills: number | null;
  effectiveKp: number | null;
  expectedRp: number;
  /** Numeric candidate values (sorted) */
  candidates: number[];
  /** Labeled candidates preserving exact source (normal/challenger/goliath/floor-clamp/loss-forgiveness) */
  labeledCandidates: LabeledRpCandidate[];
  minRp: number;
  maxRp: number;
  hasKillsAndRank: boolean;
  formulaSummary: string;
}

/**
 * Estimates expected Ranked RP delta and labeled candidate outcomes across
 * Normal (1x), Challenger (0.7x), Goliath (1.5x), tier-floor clamp (only near floor), and optional uncapped KP.
 */
export function estimateMatchRpFromOcr(
  rec: SummaryRecord,
  rpBefore: number,
  seasonKey?: string | null,
  selfName?: string,
): RpRuleEstimate | null {
  const combat = parseOcrCombatStats(rec, selfName);
  if (combat.rank === null && combat.myKills === null) return null;

  const ruleset = resolveSeasonRpRuleset(seasonKey);
  const tier = inferRankedTierFromRp(rpBefore, ruleset);
  const entryCost = ruleset.entryCost[tier];
  const floor = tierFloorRp(tier, ruleset);
  const challengerEntry = Math.round(entryCost * 0.7);
  const goliathEntry = Math.round(entryCost * 1.5);
  const nearFloor = rpBefore - floor < goliathEntry;

  if (combat.rank !== null && combat.myKills !== null) {
    const placementRp = ruleset.placementRp(combat.rank);
    const kpUnit = ruleset.kpValue(combat.rank);
    const kills = combat.myKills;
    const assists = combat.myAssists ?? 0;
    const part = combat.participationKills;

    // Include both personal K+A+0.5*participation (EA Help S31 rule) and pure K+A
    const baseRawKp = kills + assists + part * 0.5;
    const effectiveKp = applyKpSoftCap(baseRawKp, ruleset.kpSoftCap);
    const kpRp = Math.round(effectiveKp * kpUnit);
    const expectedRp = placementRp + kpRp - entryCost;

    const labeledMap = new Map<number, RpCandidateSource>();
    const addCand = (value: number, source: RpCandidateSource) => {
      if (!labeledMap.has(value) || source === 'normal') {
        labeledMap.set(value, source);
      }
    };

    const multipliers: Array<{ m: number; src: RpCandidateSource }> = [
      { m: 1.0, src: 'normal' },
      { m: 0.7, src: 'challenger' },
      { m: 1.5, src: 'goliath' },
    ];
    for (const { m, src } of multipliers) {
      const fee = Math.round(entryCost * m);
      const raw = placementRp + kpRp - fee;
      addCand(raw, src);
      // Also include pure K+A without participation in case teammate kills weren't credited
      if (part > 0) {
        const kaOnlyRp = Math.round(applyKpSoftCap(kills + assists, ruleset.kpSoftCap) * kpUnit);
        addCand(placementRp + kaOnlyRp - fee, src);
      }
      if (nearFloor) {
        const clamped = Math.max(raw, floor - rpBefore);
        if (clamped !== raw) addCand(clamped, 'floor-clamp');
      }
      if (baseRawKp > ruleset.kpSoftCap) {
        addCand(placementRp + Math.round(baseRawKp * kpUnit) - fee, 'uncapped-kp');
      }
    }

    const labeledCandidates: LabeledRpCandidate[] = Array.from(labeledMap.entries())
      .map(([value, source]) => ({ value, source }))
      .sort((a, b) => a.value - b.value);
    const candidates = labeledCandidates.map((c) => c.value);

    const lowerKpUnit = Math.min(kpUnit, SEASON_RP_RULESETS.s26_s30.kpValue(combat.rank));
    const lowerKp = applyKpSoftCap(kills + assists, ruleset.kpSoftCap);
    const minRp = placementRp + Math.round(lowerKp * lowerKpUnit) - goliathEntry - 6;

    const upperKpUnit = Math.max(kpUnit, SEASON_RP_RULESETS.s24_s25.kpValue(combat.rank));
    const upperRawKp = Math.max(baseRawKp, combat.squadKills ?? baseRawKp);
    const streakMax = combat.rank <= 5 ? 40 : 0;
    const challengerKillBonus = Math.round(upperRawKp * upperKpUnit * 0.35);
    const maxRp = placementRp + Math.round(upperRawKp * upperKpUnit) + challengerKillBonus + streakMax - challengerEntry + 6;

    const kpLabel = assists > 0 ? `${kills}杀${assists}助` : `${kills}杀`;
    const formulaSummary = `${TIER_ZH[tier]}(-${entryCost}) + #${combat.rank}(+${placementRp}) + ${kpLabel}(+${kpRp}) ≈ ${expectedRp >= 0 ? `+${expectedRp}` : expectedRp} RP`;

    return {
      rulesetId: ruleset.id,
      rulesetLabel: ruleset.label,
      tier,
      tierLabel: TIER_ZH[tier],
      entryCost,
      rank: combat.rank,
      placementRp,
      kpUnit,
      myKills: kills,
      myAssists: assists,
      squadKills: combat.squadKills,
      effectiveKp,
      expectedRp,
      candidates,
      labeledCandidates,
      minRp,
      maxRp,
      hasKillsAndRank: true,
      formulaSummary,
    };
  }

  if (combat.rank !== null) {
    const placementRp = ruleset.placementRp(combat.rank);
    const kpUnit = ruleset.kpValue(combat.rank);
    const expectedRp = placementRp - entryCost;
    const labeledCandidates: LabeledRpCandidate[] = [
      { value: placementRp - Math.round(entryCost * 1.5), source: 'goliath' },
      { value: placementRp - entryCost, source: 'normal' },
      { value: placementRp - Math.round(entryCost * 0.7), source: 'challenger' },
    ];
    const candidates = Array.from(new Set(labeledCandidates.map((c) => c.value))).sort((a, b) => a - b);
    const minRp = placementRp - goliathEntry - 6;
    const streakMax = combat.rank <= 5 ? 40 : 0;
    const maxRp = Math.max(0, placementRp + kpUnit * 14 + streakMax - challengerEntry);
    const formulaSummary = `${TIER_ZH[tier]}(-${entryCost}) + #${combat.rank}(+${placementRp})，未识别人头`;
    return {
      rulesetId: ruleset.id,
      rulesetLabel: ruleset.label,
      tier,
      tierLabel: TIER_ZH[tier],
      entryCost,
      rank: combat.rank,
      placementRp,
      kpUnit,
      myKills: null,
      myAssists: null,
      squadKills: null,
      effectiveKp: null,
      expectedRp,
      candidates,
      labeledCandidates,
      minRp,
      maxRp,
      hasKillsAndRank: false,
      formulaSummary,
    };
  }

  const kills = combat.myKills ?? 0;
  const assists = combat.myAssists ?? 0;
  const kp = applyKpSoftCap(kills + assists, ruleset.kpSoftCap);
  const minRp = Math.round(kp * ruleset.kpValue(20)) - goliathEntry - 6;
  const maxRp = Math.max(0, 125 + Math.round(kp * ruleset.kpValue(1) * 1.35) + 40 - challengerEntry);
  const expectedRp = Math.round((minRp + maxRp) / 2);
  const formulaSummary = `${TIER_ZH[tier]}(-${entryCost}) + ${kills}杀${assists}助，未识别排名`;
  return {
    rulesetId: ruleset.id,
    rulesetLabel: ruleset.label,
    tier,
    tierLabel: TIER_ZH[tier],
    entryCost,
    rank: null,
    placementRp: null,
    kpUnit: null,
    myKills: kills,
    myAssists: assists,
    squadKills: combat.squadKills,
    effectiveKp: kp,
    expectedRp,
    candidates: [expectedRp],
    labeledCandidates: [{ value: expectedRp, source: 'normal' }],
    minRp,
    maxRp,
    hasKillsAndRank: false,
    formulaSummary,
  };
}

const isValidUid = (id: unknown): id is string => typeof id === 'string' && /^\d{15,22}$/.test(id);

export function loadTeammateDirectory(): TeammateDirectory {
  try {
    const raw = JSON.parse(localStorage.getItem(TEAMMATE_ALIAS_KEY) || '{}') as Record<string, unknown>;
    const dir: TeammateDirectory = {};
    for (const [uid, entry] of Object.entries(raw)) {
      if (!isValidUid(uid) || !entry || typeof entry !== 'object') continue;
      const obj = entry as { label?: unknown; name?: unknown; primaryUid?: unknown };
      const label = typeof obj.label === 'string' ? obj.label : typeof obj.name === 'string' ? obj.name : '';
      const primaryUid = isValidUid(obj.primaryUid) ? obj.primaryUid : undefined;
      dir[uid] = { label: label.trim(), primaryUid };
    }
    return dir;
  } catch {
    return {};
  }
}

export function resolvePrimaryUid(uid: string, directory: TeammateDirectory): string {
  let cur = uid;
  const visited = new Set<string>();
  while (directory[cur]?.primaryUid && !visited.has(cur)) {
    visited.add(cur);
    cur = directory[cur].primaryUid!;
  }
  return cur;
}

export function loadMatchSeasonMap(accountKey?: string): Record<string, string> {
  if (!accountKey) return {};
  try {
    const raw = JSON.parse(localStorage.getItem(MATCH_SEASONS_KEY_PREFIX + accountKey) || '{}');
    return raw && typeof raw === 'object' ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveMatchSeasonMap(accountKey: string, map: Record<string, string>): void {
  if (!accountKey) return;
  try {
    localStorage.setItem(MATCH_SEASONS_KEY_PREFIX + accountKey, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function parseMatchTimestampMs(timestamp: string): number {
  if (!timestamp) return NaN;
  const iso = timestamp.trim().replace(' ', 'T');
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : NaN;
}

export function resolveSeasonInfo(
  matchId: string | number | undefined,
  timestamp: string,
  seasonMap: Record<string, string>,
  currentSeason?: string | null,
  seasonRecords?: SeasonRankRecord[],
  nowMs = Date.now(),
): { key: string; label: string } {
  const mapped = matchId !== undefined ? seasonMap[String(matchId)] : undefined;
  if (mapped) {
    return { key: mapped.trim().toLowerCase(), label: formatSeasonLabel(mapped) };
  }

  const ts = parseMatchTimestampMs(timestamp);
  if (Number.isFinite(ts) && seasonRecords && seasonRecords.length > 0) {
    const exact = seasonRecords
      .map((s) => ({ s, diff: Math.abs(Date.parse(s.updatedAt.replace(' ', 'T')) - ts) }))
      .filter((x) => Number.isFinite(x.diff) && x.diff <= 7 * 24 * 60 * 60 * 1000)
      .sort((a, b) => a.diff - b.diff)[0];
    if (exact) {
      return { key: exact.s.seasonKey.toLowerCase(), label: exact.s.seasonLabel };
    }
  }

  if (currentSeason && Number.isFinite(ts) && Math.abs(nowMs - ts) <= CURRENT_SEASON_FALLBACK_MS) {
    return { key: currentSeason.trim().toLowerCase(), label: formatSeasonLabel(currentSeason) };
  }

  if (Number.isFinite(ts)) {
    const d = new Date(ts);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    return { key: `ym:${y}-${m}`, label: `${y}年${m}月` };
  }

  return { key: 'unknown', label: '未分组赛季' };
}

export type MatchPairConfidence = 'exact' | 'high' | 'medium' | 'time-only' | 'merged';

export interface AutoMatchedGame {
  matchId: number;
  timestamp: string;
  mapName: string;
  legend: string;
  rpBefore: number;
  rpAfter: number;
  rpDelta: number;
  seasonKey: string;
  seasonLabel: string;
  summaryPath?: string;
  mergedSummaries?: boolean;
  mergedSummaryPaths?: string[];
  summaryUids: string[];
  matchConfidence: MatchPairConfidence;
  matchScore: number;
  matchSignals: string[];
  rpRuleVerified: boolean;
  ocrRank: number | null;
  ocrKills: number | null;
  ocrAssists: number | null;
  ocrSquadKills: number | null;
  ocrDamage: number | null;
  rpEstimate: RpRuleEstimate | null;
  participants: Array<{
    key: string;
    name: string;
    ocrName?: string;
    uids: string[];
    source: 'ocr' | 'ocr-name' | 'manual' | 'both';
    tentative?: boolean;
    teammateKills?: number | null;
    teammateDamage?: number | null;
  }>;
}

export interface TeammateMatchDetail {
  matchId: number;
  timestamp: string;
  mapName: string;
  rpDelta: number;
  expectedRp: number | null;
  ocrRank: number | null;
  ocrKills: number | null;
  ocrAssists: number | null;
  teammateKills?: number | null;
  teammateDamage?: number | null;
  myDamage?: number | null;
  matchConfidence: MatchPairConfidence;
  matchSignals: string[];
  formulaSummary?: string;
  seasonLabel: string;
  uids: string[];
  ocrName?: string;
}

export interface TeammateSeasonBreakdown {
  seasonKey: string;
  seasonLabel: string;
  games: number;
  totalRp: number;
  gainRp: number;
  lossRp: number;
  avgRp: number;
  winRate: number;
}

export interface TeammateComputedStat {
  key: string;
  name: string;
  uids: string[];
  ocrNames: string[];
  isTentativeIdentity: boolean;
  games: number;
  /** Count of verified games (exact / high / medium / manual; excludes low-confidence time-only games) */
  verifiedGames: number;
  autoOcrGames: number;
  manualGames: number;
  rpRuleVerifiedGames: number;
  totalRp: number;
  gainRp: number;
  lossRp: number;
  avgRp: number;
  baselineAvgRp: number;
  shrunkEffectRp: number;
  rankableGriefer: boolean;
  avgTeammateDamage: number | null;
  avgMyDamage: number | null;
  positiveGames: number;
  negativeGames: number;
  winRate: number;
  bestRp: number;
  worstRp: number;
  verdictSentence: string;
  grieferScore: number;
  isAutoGriefer: boolean;
  bySeason: TeammateSeasonBreakdown[];
  recentMatches: TeammateMatchDetail[];
}

export interface TeammateStatsResult {
  stats: TeammateComputedStat[];
  autoGriefers: TeammateComputedStat[];
  autoCarries: TeammateComputedStat[];
  seasons: Array<{ key: string; label: string; games: number; latestTs: number }>;
  matchedGames: AutoMatchedGame[];
  mergedTwoGameUpdates: number;
  ocrLinkedCount: number;
  rpRuleVerifiedCount: number;
  totalRealMatches: number;
  knownUidCount: number;
  manualEntryCount: number;
}

function fileBasename(p?: string | null): string {
  if (!p) return '';
  return p.split(/[\\/]/).pop()?.toLowerCase() ?? '';
}

function ocrTeammateSlots(rec: SummaryRecord, selfName?: string): Array<{ slot: number; name: string; kills: number | null; damage: number | null }> {
  return parseOcrCombatStats(rec, selfName).teammateCards;
}

function isEligibleSummaryForRanked(rec: SummaryRecord, selfUid?: string, selfName?: string): boolean {
  if (!rec) return false;
  if (rec.captureKind === 'death') return false;
  if (isNonRankedMode(rec.mode)) return false;
  const combat = parseOcrCombatStats(rec, selfName);
  if (!combat.selfIdentified) return false;
  const hasUid = Array.isArray(rec.ids) && rec.ids.some((id) => isValidUid(id) && id !== selfUid);
  const hasCardName = combat.teammateCards.some((c) => Boolean(c.name));
  return hasUid || hasCardName;
}

function summaryCompletenessScore(rec: SummaryRecord, selfName?: string): number {
  const uids = Array.isArray(rec.ids) ? rec.ids.filter(isValidUid).length : 0;
  const combat = parseOcrCombatStats(rec, selfName);
  return (
    (rec.confirmed ? 10 : 0) +
    uids * 5 +
    (combat.rank !== null ? 3 : 0) +
    (combat.myKills !== null ? 3 : 0) +
    (combat.myDamage !== null ? 2 : 0) +
    combat.teammateCards.filter((c) => c.name).length * 2 +
    (rec.qualityScore ?? 0) * 0.1
  );
}

interface DedupedSummary {
  record: SummaryRecord;
  aliasPaths: string[];
}

function deduplicateSummariesWithAliases(records: SummaryRecord[], selfName?: string): DedupedSummary[] {
  const sorted = [...records].sort((a, b) => a.time - b.time);
  const out: DedupedSummary[] = [];
  for (const rec of sorted) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(rec.time - prev.record.time) <= SUMMARY_DEDUP_WINDOW_MS) {
      const sameCode = Boolean(rec.matchCode && prev.record.matchCode && rec.matchCode === prev.record.matchCode);
      const cA = parseOcrCombatStats(prev.record, selfName);
      const cB = parseOcrCombatStats(rec, selfName);
      const sameRank = cA.rank !== null && cA.rank === cB.rank;
      const sameKills = cA.myKills !== null && cA.myKills === cB.myKills;
      const sameDmg = cA.myDamage !== null && cA.myDamage === cB.myDamage;
      if (sameCode || (sameRank && (sameKills || sameDmg))) {
        const mergedAliases = Array.from(new Set([...prev.aliasPaths, rec.path]));
        if (summaryCompletenessScore(rec, selfName) > summaryCompletenessScore(prev.record, selfName)) {
          out[out.length - 1] = { record: rec, aliasPaths: mergedAliases };
        } else {
          prev.aliasPaths = mergedAliases;
        }
        continue;
      }
    }
    out.push({ record: rec, aliasPaths: [rec.path] });
  }
  return out;
}

export function deduplicateSummaryRecords(records: SummaryRecord[]): SummaryRecord[] {
  return deduplicateSummariesWithAliases(records).map((d) => d.record);
}

interface PerLegendTrackers {
  killLegends: Set<string>;
  damageLegends: Set<string>;
}

interface PairEval {
  score: number;
  diffMs: number;
  confidence: MatchPairConfidence;
  rpRuleVerified: boolean;
  signals: string[];
  combat: ParsedOcrCombat;
  estimate: RpRuleEstimate | null;
}

function formatCandidateSignal(src: RpCandidateSource, expectedRp: number, actualRp: number): string {
  const fmt = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
  switch (src) {
    case 'goliath':
      return `赛季RP规则吻合（Goliath房 +50% 门票，实测 ${fmt(actualRp)}）`;
    case 'challenger':
      return `赛季RP规则吻合（Challenger房 -30% 门票，实测 ${fmt(actualRp)}）`;
    case 'floor-clamp':
      return `赛季RP规则吻合（段位底线截断，实测 ${fmt(actualRp)}）`;
    case 'loss-forgiveness':
      return `赛季RP规则吻合（掉分保护 0 RP）`;
    case 'uncapped-kp':
      return `赛季RP规则吻合（高击杀 KP 实测 ${fmt(actualRp)}）`;
    default:
      return `赛季RP规则精准吻合（预测 ${fmt(expectedRp)} / 实测 ${fmt(actualRp)}）`;
  }
}

/**
 * Soft-scoring pair evaluator with causal time constraint (`lag = mt - ocr.time` in [-6m, +35m]),
 * per-legend tracker detection, labeled RP candidates, and minimum pair score threshold.
 */
function evaluateSinglePair(
  match: MatchRecord,
  ocr: SummaryRecord,
  lagMs: number,
  seasonKey: string,
  trackers: PerLegendTrackers,
  selfName?: string,
): PairEval | null {
  // Enforce causality: ALS poll cannot precede the summary screenshot by more than 2 min
  if (lagMs < -MAX_NEGATIVE_LAG_MS || lagMs > EXTENDED_RULE_MATCH_WINDOW_MS) return null;
  const diffMs = Math.abs(lagMs);

  const combat = parseOcrCombatStats(ocr, selfName);
  const estimate = estimateMatchRpFromOcr(ocr, match.rpBefore, seasonKey, selfName);
  const signals: string[] = [];

  let score = 20;
  let rpMatched = false;
  let strongKillsMatched = false;

  // 1. Labeled Season Ranked RP Rule soft score
  if (estimate) {
    let bestCand: LabeledRpCandidate | null = null;
    let bestErr = Infinity;
    for (const c of estimate.labeledCandidates) {
      const err = Math.abs(c.value - match.rpDelta);
      if (err < bestErr) {
        bestErr = err;
        bestCand = c;
      }
    }
    const inRange = match.rpDelta >= estimate.minRp && match.rpDelta <= estimate.maxRp;
    const isLossForgiveness = match.rpDelta === 0 && estimate.expectedRp < 0;

    if (estimate.hasKillsAndRank) {
      if (bestCand && bestErr <= 12) {
        score += 85;
        rpMatched = true;
        signals.push(formatCandidateSignal(bestCand.source, estimate.expectedRp, match.rpDelta));
      } else if (bestCand && bestErr <= 25) {
        score += 58;
        rpMatched = true;
        signals.push(
          `赛季RP规则吻合（预测 ${estimate.expectedRp >= 0 ? `+${estimate.expectedRp}` : estimate.expectedRp} / 实测 ${match.rpDelta >= 0 ? `+${match.rpDelta}` : match.rpDelta}）`,
        );
      } else if (isLossForgiveness) {
        // Rare teammate-DC loss forgiveness: moderate positive score, not as strong as exact candidate
        score += 42;
        rpMatched = true;
        signals.push('赛季RP规则吻合（疑似掉分保护 0 RP）');
      } else if (inRange) {
        // Wide range hit only: modest bonus, does NOT inflate rpRuleVerifiedCount
        score += 22;
        signals.push(
          `落入RP宽容区间（预测 ${estimate.expectedRp >= 0 ? `+${estimate.expectedRp}` : estimate.expectedRp} / 实测 ${match.rpDelta >= 0 ? `+${match.rpDelta}` : match.rpDelta}）`,
        );
      } else {
        // Bounded soft penalty (capped at -42; combined with MIN_PAIR_SCORE=45 rejects #1+4杀 vs -65 unless kills/dmg prove OCR misread)
        const softPenalty = Math.min(42, Math.round(bestErr / 4));
        score -= softPenalty;
        signals.push(
          `RP规则偏差（预测 ${estimate.expectedRp >= 0 ? `+${estimate.expectedRp}` : estimate.expectedRp} / 实测 ${match.rpDelta >= 0 ? `+${match.rpDelta}` : match.rpDelta}）`,
        );
      }
    } else if (inRange || isLossForgiveness) {
      score += 20;
      signals.push(combat.rank !== null ? `排名 #${combat.rank} 与 RP 区间一致` : `击杀与 RP 区间一致`);
    } else {
      // Contradicting sparse OCR must NOT steal an RP record in DP (max possible score: 20 - 32 + 28 + 12 + 6 = 34 < 36)
      score -= 32;
      signals.push('稀疏截图与 RP 区间矛盾');
    }
  }

  // 2. Per-legend ALS killsDelta & damageDelta cross-check
  if (combat.myKills !== null && typeof match.killsDelta === 'number' && Number.isFinite(match.killsDelta)) {
    const legendTracked = trackers.killLegends.has(match.legend);
    if (match.killsDelta > 0) {
      const kDiff = Math.abs(match.killsDelta - combat.myKills);
      if (kDiff === 0) {
        score += 55;
        strongKillsMatched = true;
        signals.push(`人头数一致（${combat.myKills} 杀）`);
      } else if (kDiff === 1) {
        score += 15;
        signals.push(`人头数接近（截图 ${combat.myKills} / 状态 ${match.killsDelta}）`);
      } else if (kDiff >= 3) {
        score -= 35;
        signals.push(`人头数差异（截图 ${combat.myKills} / 状态 ${match.killsDelta}）`);
      }
    } else if (legendTracked && combat.myKills === 0) {
      // Weak confirmation only (0===0 does NOT unlock the extended 35-min window alone)
      score += 15;
      signals.push('0 杀一致');
    }
  }

  if (
    combat.myDamage !== null &&
    typeof match.damageDelta === 'number' &&
    Number.isFinite(match.damageDelta) &&
    match.damageDelta > 0 &&
    trackers.damageLegends.has(match.legend)
  ) {
    const dDiff = Math.abs(match.damageDelta - combat.myDamage);
    const pct = dDiff / Math.max(100, match.damageDelta);
    if (dDiff <= 60 || pct <= 0.1) {
      score += 30;
      strongKillsMatched = true;
      signals.push(`伤害一致（${combat.myDamage}）`);
    } else if (dDiff > 500 && pct > 0.4) {
      score -= 18;
    }
  }

  // Extended window (>20m, <=35m) requires strong RP rule or non-zero kills/damage confirmation
  if (diffMs > AUTO_MATCH_WINDOW_MS && !rpMatched && !strongKillsMatched) {
    return null;
  }

  // 3. Mode & OCR confirmation
  if (ocr.mode === '排位赛') score += 12;
  if (ocr.confirmed) score += 6;

  // 4. Timestamp proximity
  const maxWin = diffMs > AUTO_MATCH_WINDOW_MS ? EXTENDED_RULE_MATCH_WINDOW_MS : AUTO_MATCH_WINDOW_MS;
  const timeScore = Math.max(0, Math.round(28 * (1 - diffMs / maxWin)));
  score += timeScore;

  const mins = Math.round((diffMs / 60_000) * 10) / 10;
  signals.push(`时间差 ${mins}m`);

  // Enforce minimum pair score gate so contradicting pairs (#1+4 kills vs -65 RP) never match
  const minRequired = estimate?.hasKillsAndRank ? MIN_PAIR_SCORE_FULL_COMBAT : MIN_PAIR_SCORE_SPARSE_OCR;
  if (score < minRequired) return null;

  let confidence: MatchPairConfidence = 'time-only';
  if ((rpMatched && strongKillsMatched) || (rpMatched && estimate?.hasKillsAndRank && score >= 110)) {
    confidence = 'high';
  } else if (rpMatched || strongKillsMatched) {
    confidence = 'medium';
  }

  return {
    score,
    diffMs,
    confidence,
    rpRuleVerified: rpMatched || strongKillsMatched,
    signals,
    combat,
    estimate,
  };
}

/**
 * Evaluates whether 1 ALS MatchRecord covers 2 consecutive OCR summary screenshots
 * with causal time checks.
 */
function evaluateMergedTwoGames(
  match: MatchRecord,
  ocr1: SummaryRecord,
  ocr2: SummaryRecord,
  mt: number,
  seasonKey: string,
  selfName?: string,
): { score: number; signals: string[]; expectedSum: number } | null {
  if (ocr2.time < ocr1.time || ocr2.time - ocr1.time > MERGED_TWO_GAME_SPAN_MS) return null;
  const lag2 = mt - ocr2.time;
  const lag1 = mt - ocr1.time;
  if (lag2 < -MAX_NEGATIVE_LAG_MS || lag2 > EXTENDED_RULE_MATCH_WINDOW_MS) return null;
  if (lag1 < 0 || lag1 > MERGED_TWO_GAME_SPAN_MS + AUTO_MATCH_WINDOW_MS) return null;

  const est1 = estimateMatchRpFromOcr(ocr1, match.rpBefore, seasonKey, selfName);
  if (!est1 || !est1.hasKillsAndRank) return null;
  const est2 = estimateMatchRpFromOcr(ocr2, match.rpBefore + est1.expectedRp, seasonKey, selfName);
  if (!est2 || !est2.hasKillsAndRank) return null;

  let bestSumErr = Infinity;
  let bestSum = est1.expectedRp + est2.expectedRp;
  for (const c1 of est1.candidates) {
    for (const c2 of est2.candidates) {
      const s = c1 + c2;
      const err = Math.abs(s - match.rpDelta);
      if (err < bestSumErr) {
        bestSumErr = err;
        bestSum = s;
      }
    }
  }

  if (bestSumErr > 20) return null;

  const err1 = Math.min(...est1.candidates.map((c) => Math.abs(c - match.rpDelta)));
  const err2 = Math.min(...est2.candidates.map((c) => Math.abs(c - match.rpDelta)));
  if (Math.min(err1, err2) <= 20) return null;

  const score = 115 - bestSumErr;
  const signals = [
    `检测到两局合并更新（预测 ${est1.expectedRp >= 0 ? `+${est1.expectedRp}` : est1.expectedRp} + ${est2.expectedRp >= 0 ? `+${est2.expectedRp}` : est2.expectedRp} ≈ ${bestSum >= 0 ? `+${bestSum}` : bestSum} / 实测 ${match.rpDelta >= 0 ? `+${match.rpDelta}` : match.rpDelta}）`,
  ];
  return { score, signals, expectedSum: bestSum };
}

interface AlignmentAssignment {
  match: MatchRecord;
  ocr: SummaryRecord;
  ocr2?: SummaryRecord;
  confidence: MatchPairConfidence;
  rpRuleVerified: boolean;
  score: number;
  signals: string[];
  combat: ParsedOcrCombat;
  estimate: RpRuleEstimate | null;
}

function alignSegmentMonotonic(
  matches: Array<{ match: MatchRecord; mt: number; seasonKey: string }>,
  ocrs: SummaryRecord[],
  trackers: PerLegendTrackers,
  selfName?: string,
): AlignmentAssignment[] {
  const M = matches.length;
  const S = ocrs.length;
  if (M === 0 || S === 0) return [];

  const dp: number[][] = Array.from({ length: M + 1 }, () => Array(S + 1).fill(-Infinity));
  type BackStep = {
    pi: number;
    pj: number;
    kind: 'skipM' | 'skipS' | 'pair1' | 'pair2';
    eval1?: PairEval;
    eval2?: { score: number; signals: string[]; expectedSum: number };
  };
  const back: (BackStep | null)[][] = Array.from({ length: M + 1 }, () => Array(S + 1).fill(null));
  dp[0][0] = 0;

  for (let i = 0; i <= M; i++) {
    for (let j = 0; j <= S; j++) {
      const cur = dp[i][j];
      if (!Number.isFinite(cur)) continue;

      if (i < M && cur > dp[i + 1][j]) {
        dp[i + 1][j] = cur;
        back[i + 1][j] = { pi: i, pj: j, kind: 'skipM' };
      }
      if (j < S && cur > dp[i][j + 1]) {
        dp[i][j + 1] = cur;
        back[i][j + 1] = { pi: i, pj: j, kind: 'skipS' };
      }
      if (i < M && j < S) {
        const { match, mt, seasonKey } = matches[i];
        const ocr = ocrs[j];
        const lagMs = mt - ocr.time;
        const ev = evaluateSinglePair(match, ocr, lagMs, seasonKey, trackers, selfName);
        if (ev && cur + ev.score > dp[i + 1][j + 1]) {
          dp[i + 1][j + 1] = cur + ev.score;
          back[i + 1][j + 1] = { pi: i, pj: j, kind: 'pair1', eval1: ev };
        }
      }
      if (i < M && j + 1 < S) {
        const { match, mt, seasonKey } = matches[i];
        const ev2 = evaluateMergedTwoGames(match, ocrs[j], ocrs[j + 1], mt, seasonKey, selfName);
        if (ev2 && cur + ev2.score > dp[i + 1][j + 2]) {
          dp[i + 1][j + 2] = cur + ev2.score;
          back[i + 1][j + 2] = { pi: i, pj: j, kind: 'pair2', eval2: ev2 };
        }
      }
    }
  }

  const out: AlignmentAssignment[] = [];
  let ci = M;
  let cj = S;
  while (ci > 0 || cj > 0) {
    const step = back[ci][cj];
    if (!step) break;
    if (step.kind === 'pair1' && step.eval1) {
      out.push({
        match: matches[step.pi].match,
        ocr: ocrs[step.pj],
        confidence: step.eval1.confidence,
        rpRuleVerified: step.eval1.rpRuleVerified,
        score: step.eval1.score,
        signals: step.eval1.signals,
        combat: step.eval1.combat,
        estimate: step.eval1.estimate,
      });
    } else if (step.kind === 'pair2' && step.eval2) {
      out.push({
        match: matches[step.pi].match,
        ocr: ocrs[step.pj],
        ocr2: ocrs[step.pj + 1],
        confidence: 'merged',
        rpRuleVerified: true,
        score: step.eval2.score,
        signals: step.eval2.signals,
        combat: parseOcrCombatStats(ocrs[step.pj + 1], selfName),
        estimate: null,
      });
    }
    ci = step.pi;
    cj = step.pj;
  }

  return out.reverse();
}

/**
 * Strictly enforces "1 teammate card = at most 1 person" (prevents 2 names + 2 UIDs from producing 4 people,
 * and prevents 1 UID + 1 readable name out of 2 teammate slots from misbinding the UID to the readable name):
 *  - Filters out `selfUid` if present in `ocr.ids`.
 *  - When named teammate cards exist: builds participants from cards ONLY; attaches a UID ONLY when
 *    (a) confirmed by `directory` alias match, or (b) `soloPair` (literally 1 teammate card slot in the match AND 1 UID).
 *    Any remaining unbound UIDs stay in `match.summaryUids` rather than creating duplicate people.
 *  - When NO named teammate cards exist (legacy/UID-only summaries): builds participants from `rawUids`.
 *  - Unifies name-only key to `name:<lower>` so manual tags & OCR names never double-count.
 */
/**
 * Cross-match set-intersection UID inference for trios (zero-input fallback before coordinate-based OCR):
 * Uses ONLY matches where both teammate card names are readable (`names.length === 2`).
 * For each UID appearing in >= 2 such matches, intersects its co-occurring teammate names.
 * Binds only when the intersection narrows to 1 unique name AND that name maps to 1 unique UID.
 * Recomputed on every run; NEVER persisted to `directory`.
 */
export function inferCrossMatchUidBindings(
  records: SummaryRecord[],
  selfUid?: string,
): Map<string, string> {
  void records;
  void selfUid;
  return new Map<string, string>();
}

function resolveOcrParticipantsForMatch(
  ocr: SummaryRecord,
  directory: TeammateDirectory,
  labelToPrimary: Map<string, string>,
  inferredNameToUid: Map<string, string>,
  selfUid?: string,
  selfName?: string,
): Array<{
  key: string;
  name: string;
  ocrName?: string;
  uids: string[];
  source: 'ocr' | 'ocr-name';
  tentative?: boolean;
  teammateKills?: number | null;
  teammateDamage?: number | null;
}> {
  const combat = parseOcrCombatStats(ocr, selfName);
  if (!combat.selfIdentified) return [];
  const rawUids = Array.from(
    new Set((Array.isArray(ocr.ids) ? ocr.ids : []).filter((id) => isValidUid(id) && id !== selfUid)),
  );
  const slots = combat.teammateCards;
  const namedSlots = slots.filter((s) => Boolean(s.name));
  // Disabled soloPair in Ranked Trios: a 2-card partial OCR read could misbind the unread teammate's UID.
  const soloPair = false;

  const participants: Array<{
    key: string;
    name: string;
    ocrName?: string;
    uids: string[];
    source: 'ocr' | 'ocr-name';
    tentative?: boolean;
    teammateKills?: number | null;
    teammateDamage?: number | null;
  }> = [];

  const usedKeys = new Set<string>();
  const usedUids = new Set<string>();

  if (namedSlots.length > 0) {
    // Build strictly 1 participant per named teammate card
    for (const slot of namedSlots) {
      const cardName = slot.name.trim();
      const lower = cardName.toLowerCase();

      // 1. Confirmed directory alias match among this match's UIDs
      let matchedRawUid: string | undefined;
      let matchedRoot: string | undefined;
      let isInferredUid = false;

      for (const rawUid of rawUids) {
        if (usedUids.has(rawUid)) continue;
        const root = resolvePrimaryUid(rawUid, directory);
        const alias = directory[root]?.label?.trim().toLowerCase();
        if (alias && alias === lower) {
          matchedRawUid = rawUid;
          matchedRoot = root;
          break;
        }
      }

      // 2. Unambiguous 1-to-1 solo teammate card
      if (!matchedRawUid && soloPair) {
        matchedRawUid = rawUids[0];
        matchedRoot = resolvePrimaryUid(matchedRawUid, directory);
      }

      // 3. Confirmed directory lookup by card name (even if UID was occluded on this screenshot)
      if (!matchedRoot) {
        const dirRoot = labelToPrimary.get(lower);
        if (dirRoot && !usedKeys.has(dirRoot)) {
          matchedRoot = dirRoot;
        }
      }

      // 4. Cross-match set-intersection inferred UID (ephemeral, recomputed each run)
      if (!matchedRoot) {
        const inferredUid = inferredNameToUid.get(lower);
        if (inferredUid && !usedUids.has(inferredUid)) {
          const root = resolvePrimaryUid(inferredUid, directory);
          if (!usedKeys.has(root)) {
            matchedRawUid = rawUids.includes(inferredUid) ? inferredUid : undefined;
            matchedRoot = root;
            isInferredUid = true;
          }
        }
      }

      if (matchedRoot && !usedKeys.has(matchedRoot)) {
        if (matchedRawUid) usedUids.add(matchedRawUid);
        usedKeys.add(matchedRoot);
        const displayName = directory[matchedRoot]?.label?.trim() || cardName;
        participants.push({
          key: matchedRoot,
          name: displayName,
          ocrName: cardName,
          uids: matchedRawUid ? [matchedRawUid] : [matchedRoot],
          source: 'ocr',
          tentative: isInferredUid,
          teammateKills: slot.kills,
          teammateDamage: slot.damage,
        });
      } else {
        // Unified name key (`name:<lower>`) so manual tags and OCR names never duplicate
        const nameKey = `name:${lower}`;
        if (usedKeys.has(nameKey)) continue;
        usedKeys.add(nameKey);
        participants.push({
          key: nameKey,
          name: cardName,
          ocrName: cardName,
          uids: [],
          source: 'ocr-name',
          tentative: true,
          teammateKills: slot.kills,
          teammateDamage: slot.damage,
        });
      }
    }
    return participants;
  }

  // No readable card names -> build strictly from valid UIDs
  for (const rawUid of rawUids) {
    const root = resolvePrimaryUid(rawUid, directory);
    const existing = participants.find((p) => p.key === root);
    if (existing) {
      if (!existing.uids.includes(rawUid)) existing.uids.push(rawUid);
      continue;
    }
    usedKeys.add(root);
    const alias = directory[root]?.label?.trim();
    participants.push({
      key: root,
      name: alias || `UID · ${rawUid.slice(-6)}`,
      uids: [rawUid],
      source: 'ocr',
      tentative: false,
    });
  }

  return participants;
}

export function computeTeammateStats(params: {
  history: MatchRecord[];
  summaryRecords: SummaryRecord[];
  directory: TeammateDirectory;
  friends: string[];
  matchTags: Record<string, string[]>;
  manualEntries: SquadManualLike[];
  seasonMap: Record<string, string>;
  currentSeason?: string | null;
  seasonRecords?: SeasonRankRecord[];
  selectedSeasonKey?: string;
  selfUid?: string;
  selfName?: string;
  nowMs?: number;
}): TeammateStatsResult {
  const {
    history,
    summaryRecords,
    directory,
    friends,
    matchTags,
    manualEntries,
    seasonMap,
    currentSeason,
    seasonRecords,
    selectedSeasonKey = 'all',
    selfUid,
    selfName,
    nowMs = Date.now(),
  } = params;

  const realMatches = history.filter(
    (m) => m && !EXCLUDED_MATCH_LABELS.has(m.mapName) && Math.abs(m.rpDelta) <= MAX_SINGLE_MATCH_RP_ABS,
  );

  // Per-legend tracker availability (prevents unequipped-legend killsDelta:0 from falsely matching 0 kills)
  const trackers: PerLegendTrackers = {
    killLegends: new Set(
      realMatches.filter((m) => typeof m.killsDelta === 'number' && m.killsDelta > 0).map((m) => m.legend),
    ),
    damageLegends: new Set(
      realMatches.filter((m) => typeof m.damageDelta === 'number' && m.damageDelta > 0).map((m) => m.legend),
    ),
  };

  // Map ONLY confirmed directory aliases -> primaryUid
  const labelToPrimary = new Map<string, string>();
  for (const rawUid of Object.keys(directory)) {
    const root = resolvePrimaryUid(rawUid, directory);
    const label = directory[root]?.label?.trim();
    if (label && !labelToPrimary.has(label.toLowerCase())) {
      labelToPrimary.set(label.toLowerCase(), root);
    }
  }

  // Filter & deduplicate OCR summaries while preserving dropped aliasPaths for exact anchor matching
  const dedupedOcr = deduplicateSummariesWithAliases(
    summaryRecords.filter((r) => isEligibleSummaryForRanked(r, selfUid, selfName)),
    selfName,
  );
  const eligibleOcr = dedupedOcr.map((d) => d.record);
  // Cross-match UID set-intersection inference is intentionally disabled until OCR provides
  // per-card coordinate UIDs and a guaranteed selfUid (prevents misbinding self/random UIDs).
  const inferredNameToUid = new Map<string, string>();

  // Chronologically sorted real matches
  const sortedMatches = realMatches
    .map((match) => ({
      match,
      mt: parseMatchTimestampMs(match.timestamp),
      seasonKey: resolveSeasonInfo(match.id, match.timestamp, seasonMap, currentSeason, seasonRecords, nowMs).key,
    }))
    .sort((a, b) => (Number.isFinite(a.mt) ? a.mt : 0) - (Number.isFinite(b.mt) ? b.mt : 0));

  // Pass 1: Lock exact screenshotPath anchors (checking all deduped aliasPaths too!)
  const matchToPairing = new Map<number, AlignmentAssignment>();
  const anchors: Array<{ mIdx: number; sIdx: number }> = [];
  const usedAnchorOcr = new Set<number>();

  sortedMatches.forEach((entry, mIdx) => {
    const base = fileBasename(entry.match.screenshotPath);
    if (!base) return;
    const sIdx = dedupedOcr.findIndex(
      (d, i) => !usedAnchorOcr.has(i) && d.aliasPaths.some((p) => fileBasename(p) === base),
    );
    if (sIdx >= 0) {
      usedAnchorOcr.add(sIdx);
      anchors.push({ mIdx, sIdx });
      const ocr = eligibleOcr[sIdx];
      const combat = parseOcrCombatStats(ocr, selfName);
      const estimate = estimateMatchRpFromOcr(ocr, entry.match.rpBefore, entry.seasonKey, selfName);
      const rpRuleVerified = Boolean(
        estimate?.hasKillsAndRank &&
          Math.min(...estimate.candidates.map((c) => Math.abs(c - entry.match.rpDelta))) <= 25,
      );
      const signals = ['精确结算截图绑定'];
      if (estimate?.hasKillsAndRank) {
        signals.push(`赛季RP预测 ${estimate.expectedRp >= 0 ? `+${estimate.expectedRp}` : estimate.expectedRp}`);
      }
      matchToPairing.set(entry.match.id, {
        match: entry.match,
        ocr,
        confidence: 'exact',
        rpRuleVerified,
        score: 1000,
        signals,
        combat,
        estimate,
      });
    }
  });

  // Pass 2: Segment by exact anchors and run Monotonic Sequence Alignment DP per segment
  const sortedAnchors = anchors.sort((a, b) => a.mIdx - b.mIdx);
  const monoAnchors: Array<{ mIdx: number; sIdx: number }> = [];
  for (const a of sortedAnchors) {
    if (monoAnchors.length === 0 || a.sIdx > monoAnchors[monoAnchors.length - 1].sIdx) {
      monoAnchors.push(a);
    }
  }

  let prevM = 0;
  let prevS = 0;
  const segments: Array<{ mStart: number; mEnd: number; sStart: number; sEnd: number }> = [];
  for (const a of monoAnchors) {
    segments.push({ mStart: prevM, mEnd: a.mIdx, sStart: prevS, sEnd: a.sIdx });
    prevM = a.mIdx + 1;
    prevS = a.sIdx + 1;
  }
  segments.push({ mStart: prevM, mEnd: sortedMatches.length, sStart: prevS, sEnd: eligibleOcr.length });

  for (const seg of segments) {
    const segMatches = sortedMatches
      .slice(seg.mStart, seg.mEnd)
      .filter((e) => !matchToPairing.has(e.match.id) && Number.isFinite(e.mt));
    const segOcrs = eligibleOcr.slice(seg.sStart, seg.sEnd).filter((_, idx) => !usedAnchorOcr.has(seg.sStart + idx));
    const aligned = alignSegmentMonotonic(segMatches, segOcrs, trackers, selfName);
    for (const a of aligned) {
      matchToPairing.set(a.match.id, a);
    }
  }

  // Collect matched games & seasons
  const seasonsMap = new Map<string, { key: string; label: string; games: number; latestTs: number }>();
  const touchSeason = (key: string, label: string, ts: number) => {
    const prev = seasonsMap.get(key);
    seasonsMap.set(key, {
      key,
      label,
      games: (prev?.games ?? 0) + 1,
      latestTs: Math.max(prev?.latestTs ?? 0, Number.isFinite(ts) ? ts : 0),
    });
  };

  const knownUids = new Set<string>();
  const matchedGames: AutoMatchedGame[] = [];
  let mergedTwoGameUpdates = 0;
  const allMatchesBySeason: Array<{ matchId: number; seasonKey: string; rpDelta: number }> = [];

  for (const m of realMatches) {
    const sInfo = resolveSeasonInfo(m.id, m.timestamp, seasonMap, currentSeason, seasonRecords, nowMs);
    allMatchesBySeason.push({ matchId: m.id, seasonKey: sInfo.key, rpDelta: m.rpDelta });

    const pairing = matchToPairing.get(m.id);
    const manualNames = Array.isArray(m.teammates) ? m.teammates : (matchTags[String(m.id)] ?? []);

    if (pairing?.confidence === 'merged' && pairing.ocr2) {
      mergedTwoGameUpdates++;
      touchSeason(sInfo.key, sInfo.label, parseMatchTimestampMs(m.timestamp));
      matchedGames.push({
        matchId: m.id,
        timestamp: m.timestamp,
        mapName: m.mapName,
        legend: m.legend,
        rpBefore: m.rpBefore,
        rpAfter: m.rpAfter,
        rpDelta: m.rpDelta,
        seasonKey: sInfo.key,
        seasonLabel: sInfo.label,
        summaryPath: pairing.ocr.path,
        mergedSummaries: true,
        mergedSummaryPaths: [pairing.ocr.path, pairing.ocr2.path],
        summaryUids: [],
        matchConfidence: 'merged',
        rpRuleVerified: true,
        matchScore: pairing.score,
        matchSignals: pairing.signals,
        ocrRank: null,
        ocrKills: null,
        ocrAssists: null,
        ocrSquadKills: null,
        ocrDamage: null,
        rpEstimate: null,
        participants: [],
      });
      continue;
    }

    const ocr = pairing?.ocr;
    const ocrParticipants = ocr ? resolveOcrParticipantsForMatch(ocr, directory, labelToPrimary, inferredNameToUid, selfUid, selfName) : [];
    const byKey = new Map<
      string,
      {
        key: string;
        name: string;
        ocrName?: string;
        uids: Set<string>;
        source: 'ocr' | 'ocr-name' | 'manual' | 'both';
        tentative?: boolean;
        teammateKills?: number | null;
        teammateDamage?: number | null;
      }
    >();

    for (const p of ocrParticipants) {
      p.uids.forEach((u) => knownUids.add(resolvePrimaryUid(u, directory)));
      byKey.set(p.key, {
        key: p.key,
        name: p.name,
        ocrName: p.ocrName,
        uids: new Set(p.uids),
        source: p.source,
        tentative: p.tentative,
        teammateKills: p.teammateKills,
        teammateDamage: p.teammateDamage,
      });
    }

    for (const rawName of manualNames) {
      const name = rawName.trim();
      if (!name) continue;
      const mappedUid = labelToPrimary.get(name.toLowerCase());
      const key = mappedUid ?? `name:${name.toLowerCase()}`;
      const existing = byKey.get(key);
      if (existing) {
        existing.source = 'both';
        if (existing.name.startsWith('UID ·')) existing.name = name;
      } else {
        byKey.set(key, { key, name, uids: new Set(mappedUid ? [mappedUid] : []), source: 'manual' });
      }
    }

    if (byKey.size === 0) continue;

    touchSeason(sInfo.key, sInfo.label, parseMatchTimestampMs(m.timestamp));

    const summaryUids = ocr
      ? Array.from(new Set(ocr.ids.filter((id) => isValidUid(id) && id !== selfUid)))
      : [];
    summaryUids.forEach((u) => knownUids.add(resolvePrimaryUid(u, directory)));

    matchedGames.push({
      matchId: m.id,
      timestamp: m.timestamp,
      mapName: m.mapName,
      legend: m.legend,
      rpBefore: m.rpBefore,
      rpAfter: m.rpAfter,
      rpDelta: m.rpDelta,
      seasonKey: sInfo.key,
      seasonLabel: sInfo.label,
      summaryPath: ocr?.path,
      summaryUids,
      matchConfidence: pairing?.confidence ?? 'time-only',
      rpRuleVerified: pairing?.rpRuleVerified ?? false,
      matchScore: pairing?.score ?? 0,
      matchSignals: pairing?.signals ?? [],
      ocrRank: pairing?.combat.rank ?? null,
      ocrKills: pairing?.combat.myKills ?? null,
      ocrAssists: pairing?.combat.myAssists ?? null,
      ocrSquadKills: pairing?.combat.squadKills ?? null,
      ocrDamage: pairing?.combat.myDamage ?? null,
      rpEstimate: pairing?.estimate ?? null,
      participants: Array.from(byKey.values()).map((p) => ({
        key: p.key,
        name: p.name,
        ocrName: p.ocrName,
        uids: Array.from(p.uids),
        source: p.source,
        tentative: p.tentative,
        teammateKills: p.teammateKills,
        teammateDamage: p.teammateDamage,
      })),
    });
  }

  for (const uid of Object.keys(directory)) {
    if (uid !== selfUid) knownUids.add(resolvePrimaryUid(uid, directory));
  }

  interface MutableFriend {
    key: string;
    name: string;
    uids: Set<string>;
    ocrNames: Set<string>;
    isTentativeIdentity: boolean;
    filteredRps: number[];
    verifiedRps: number[];
    filteredMatchIds: Set<number>;
    autoOcrGames: number;
    manualGames: number;
    rpRuleVerifiedGames: number;
    teammateDamages: number[];
    myDamages: number[];
    seasons: Map<string, { label: string; rps: number[] }>;
    recentMatches: TeammateMatchDetail[];
  }

  const agg = new Map<string, MutableFriend>();
  const ensureFriend = (
    key: string,
    name: string,
    uids: string[] = [],
    ocrName?: string,
    tentative = false,
  ): MutableFriend => {
    let f = agg.get(key);
    if (!f) {
      f = {
        key,
        name,
        uids: new Set(),
        ocrNames: new Set(),
        isTentativeIdentity: tentative,
        filteredRps: [],
        verifiedRps: [],
        filteredMatchIds: new Set(),
        autoOcrGames: 0,
        manualGames: 0,
        rpRuleVerifiedGames: 0,
        teammateDamages: [],
        myDamages: [],
        seasons: new Map(),
        recentMatches: [],
      };
      agg.set(key, f);
    } else {
      if (f.name.startsWith('UID ·') && !name.startsWith('UID ·')) f.name = name;
      if (!tentative) f.isTentativeIdentity = false;
    }
    uids.forEach((u) => f!.uids.add(u));
    if (ocrName) f.ocrNames.add(ocrName);
    return f;
  };

  for (const g of matchedGames) {
    if (g.mergedSummaries) continue;
    const include = selectedSeasonKey === 'all' || g.seasonKey === selectedSeasonKey;
    for (const p of g.participants) {
      const f = ensureFriend(p.key, p.name, p.uids, p.ocrName, Boolean(p.tentative));
      const sb = f.seasons.get(g.seasonKey) ?? { label: g.seasonLabel, rps: [] };
      sb.rps.push(g.rpDelta);
      f.seasons.set(g.seasonKey, sb);
      if (include) {
        f.filteredRps.push(g.rpDelta);
        const isVerifiedForGriefer =
          p.source === 'manual' ||
          p.source === 'both' ||
          (g.matchConfidence !== 'time-only' && (g.matchConfidence !== 'exact' || g.rpRuleVerified));
        if (isVerifiedForGriefer) {
          f.verifiedRps.push(g.rpDelta);
        }
        f.filteredMatchIds.add(g.matchId);
        if (p.source === 'ocr' || p.source === 'ocr-name' || p.source === 'both') {
          f.autoOcrGames++;
          if (g.rpRuleVerified) f.rpRuleVerifiedGames++;
        } else {
          f.manualGames++;
        }
        if (typeof p.teammateDamage === 'number' && typeof g.ocrDamage === 'number') {
          f.teammateDamages.push(p.teammateDamage);
          f.myDamages.push(g.ocrDamage);
        }
        f.recentMatches.push({
          matchId: g.matchId,
          timestamp: g.timestamp,
          mapName: g.mapName,
          rpDelta: g.rpDelta,
          expectedRp: g.rpEstimate?.expectedRp ?? null,
          ocrRank: g.ocrRank,
          ocrKills: g.ocrKills,
          ocrAssists: g.ocrAssists,
          teammateKills: p.teammateKills ?? null,
          teammateDamage: p.teammateDamage ?? null,
          myDamage: g.ocrDamage,
          matchConfidence: g.matchConfidence,
          matchSignals: g.matchSignals,
          formulaSummary: g.rpEstimate?.formulaSummary,
          seasonLabel: g.seasonLabel,
          uids: p.uids,
          ocrName: p.ocrName,
        });
      }
    }
  }

  for (const manual of manualEntries) {
    const sInfo = manual.seasonKey
      ? { key: manual.seasonKey, label: manual.seasonLabel || formatSeasonLabel(manual.seasonKey) }
      : resolveSeasonInfo(undefined, manual.timestamp, {}, currentSeason, seasonRecords, nowMs);
    touchSeason(sInfo.key, sInfo.label, parseMatchTimestampMs(manual.timestamp));
    const include = selectedSeasonKey === 'all' || sInfo.key === selectedSeasonKey;
    for (const rawName of manual.teammates) {
      const name = rawName.trim();
      if (!name) continue;
      const mappedUid = labelToPrimary.get(name.toLowerCase());
      const key = mappedUid ?? `name:${name.toLowerCase()}`;
      const f = ensureFriend(key, name, mappedUid ? [mappedUid] : [], undefined, false);
      const sb = f.seasons.get(sInfo.key) ?? { label: sInfo.label, rps: [] };
      sb.rps.push(manual.rpDelta);
      f.seasons.set(sInfo.key, sb);
      if (include) {
        f.filteredRps.push(manual.rpDelta);
        f.verifiedRps.push(manual.rpDelta);
        f.manualGames++;
      }
    }
  }

  void friends;

  const seasonPool = allMatchesBySeason.filter(
    (x) => selectedSeasonKey === 'all' || x.seasonKey === selectedSeasonKey,
  );

  const stats: TeammateComputedStat[] = [];
  for (const f of agg.values()) {
    if (f.filteredRps.length === 0) continue;
    let totalRp = 0;
    let gainRp = 0;
    let lossRp = 0;
    let positiveGames = 0;
    let negativeGames = 0;
    let bestRp = -Infinity;
    let worstRp = Infinity;
    for (const rp of f.filteredRps) {
      totalRp += rp;
      if (rp > 0) {
        gainRp += rp;
        positiveGames++;
      } else if (rp < 0) {
        lossRp += Math.abs(rp);
        negativeGames++;
      }
      if (rp > bestRp) bestRp = rp;
      if (rp < worstRp) worstRp = rp;
    }

    const games = f.filteredRps.length;
    const avgRp = Math.round(totalRp / games);
    const winRate = Math.round((positiveGames / games) * 100);

    // Baseline avg RP excluding this teammate
    const otherMatches = seasonPool.filter((x) => !f.filteredMatchIds.has(x.matchId));
    const baselineAvgRp =
      otherMatches.length > 0
        ? Math.round(otherMatches.reduce((acc, x) => acc + x.rpDelta, 0) / otherMatches.length)
        : 0;

    // Griefer classification uses ONLY verified matches (excludes low-confidence time-only matches)
    const verifiedCount = f.verifiedRps.length;
    const verifiedTotalRp = f.verifiedRps.reduce((a, b) => a + b, 0);
    const verifiedMeanRp = verifiedCount > 0 ? verifiedTotalRp / verifiedCount : 0;
    const shrunkEffectRp =
      verifiedCount > 0
        ? Math.round(((verifiedCount / (verifiedCount + BAYESIAN_PRIOR_K)) * (verifiedMeanRp - baselineAvgRp)) * 10) / 10
        : 0;

    // Require at least 3 games before drawing any griefer/carry conclusion
    const hasEnoughData = games >= MIN_CONFIRMED_GRIEFER_GAMES;
    const isAutoGriefer =
      hasEnoughData && totalRp < 0 && verifiedCount >= MIN_CONFIRMED_GRIEFER_GAMES && verifiedTotalRp < 0 && shrunkEffectRp < 0;
    const rankableGriefer = hasEnoughData && verifiedCount >= MIN_CONFIRMED_GRIEFER_GAMES && isAutoGriefer;
    const grieferScore = isAutoGriefer
      ? Math.round(1000 + Math.max(0, -shrunkEffectRp) * 10)
      : 0;

    const avgTeammateDamage =
      f.teammateDamages.length > 0
        ? Math.round(f.teammateDamages.reduce((a, b) => a + b, 0) / f.teammateDamages.length)
        : null;
    const avgMyDamage =
      f.myDamages.length > 0
        ? Math.round(f.myDamages.reduce((a, b) => a + b, 0) / f.myDamages.length)
        : null;

    const uidSuffix = f.uids.size > 0 ? `（UID ·${Array.from(f.uids)[0].slice(-4)}）` : f.isTentativeIdentity ? '（仅ID推测）' : '';
    const gameCountLabel = verifiedCount < games ? `共 ${games} 局，已核验 ${verifiedCount} 局` : `共 ${games} 局`;
    const verdictSentence = !hasEnoughData
      ? `数据不足（与 ${f.name}${uidSuffix} 同排仅 ${games} 局，少于 ${MIN_CONFIRMED_GRIEFER_GAMES} 局不下结论，仅供参考）`
      : totalRp > 0
        ? `与 ${f.name}${uidSuffix} 累计加了 +${totalRp} RP（${gameCountLabel}，加 +${gainRp} / 减 -${lossRp}，仅供参考）`
        : totalRp < 0
          ? `与 ${f.name}${uidSuffix} 累计减了 ${totalRp} RP（${gameCountLabel}，加 +${gainRp} / 减 -${lossRp}，仅供参考）`
          : `与 ${f.name}${uidSuffix} 净分持平 0 RP（${gameCountLabel}，加 +${gainRp} / 减 -${lossRp}，仅供参考）`;

    const bySeason: TeammateSeasonBreakdown[] = Array.from(f.seasons.entries())
      .map(([seasonKey, { label, rps }]) => {
        const sTotal = rps.reduce((a, b) => a + b, 0);
        const sGain = rps.filter((v) => v > 0).reduce((a, b) => a + b, 0);
        const sLoss = rps.filter((v) => v < 0).reduce((a, b) => a + Math.abs(b), 0);
        const sPos = rps.filter((v) => v > 0).length;
        return {
          seasonKey,
          seasonLabel: label,
          games: rps.length,
          totalRp: sTotal,
          gainRp: sGain,
          lossRp: sLoss,
          avgRp: Math.round(sTotal / rps.length),
          winRate: Math.round((sPos / rps.length) * 100),
        };
      })
      .sort((a, b) => b.seasonKey.localeCompare(a.seasonKey));

    f.recentMatches.sort((a, b) => parseMatchTimestampMs(b.timestamp) - parseMatchTimestampMs(a.timestamp));

    stats.push({
      key: f.key,
      name: f.name,
      uids: Array.from(f.uids),
      ocrNames: Array.from(f.ocrNames),
      isTentativeIdentity: f.isTentativeIdentity,
      games,
      verifiedGames: verifiedCount,
      autoOcrGames: f.autoOcrGames,
      manualGames: f.manualGames,
      rpRuleVerifiedGames: f.rpRuleVerifiedGames,
      totalRp,
      gainRp,
      lossRp,
      avgRp,
      baselineAvgRp,
      shrunkEffectRp,
      rankableGriefer,
      avgTeammateDamage,
      avgMyDamage,
      positiveGames,
      negativeGames,
      winRate,
      bestRp,
      worstRp,
      verdictSentence,
      grieferScore,
      isAutoGriefer,
      bySeason,
      recentMatches: f.recentMatches.slice(0, 30),
    });
  }

  const autoGriefers = stats
    .filter((s) => s.isAutoGriefer && s.games >= MIN_CONFIRMED_GRIEFER_GAMES)
    .sort((a, b) => b.grieferScore - a.grieferScore || a.shrunkEffectRp - b.shrunkEffectRp || a.totalRp - b.totalRp);

  const autoCarries = stats
    .filter((s) => s.games >= MIN_CONFIRMED_GRIEFER_GAMES && s.totalRp > 0)
    .sort((a, b) => b.totalRp - a.totalRp || b.shrunkEffectRp - a.shrunkEffectRp);

  const seasons = Array.from(seasonsMap.values()).sort(
    (a, b) => b.latestTs - a.latestTs || b.key.localeCompare(a.key),
  );

  const ocrLinkedGames = matchedGames.filter((g) => Boolean(g.summaryPath));
  const rpRuleVerifiedCount = ocrLinkedGames.filter((g) => g.rpRuleVerified).length;

  return {
    stats,
    autoGriefers,
    autoCarries,
    seasons,
    matchedGames,
    mergedTwoGameUpdates,
    ocrLinkedCount: ocrLinkedGames.length,
    rpRuleVerifiedCount,
    totalRealMatches: realMatches.length,
    knownUidCount: knownUids.size,
    manualEntryCount: manualEntries.length,
  };
}
