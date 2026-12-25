import type { PlayerSnapshot, SeasonBadgeInfo } from './tauriBridge';

export type TierKey =
  | 'predator'
  | 'master'
  | 'diamond'
  | 'platinum'
  | 'gold'
  | 'silver'
  | 'bronze'
  | 'rookie'
  | 'unranked';

export interface SeasonRankRecord {
  seasonKey: string;
  seasonLabel: string;
  rankName: string;
  rankDiv: number;
  rp: number;
  rankImg?: string;
  ladderPos?: number;
  updatedAt: string;
}

export function normalizeTierKey(raw: string): TierKey {
  const s = (raw || '').trim().toLowerCase();
  if (s.includes('predator') || s.includes('猎杀')) return 'predator';
  if (s.includes('master') || s.includes('大师')) return 'master';
  if (s.includes('diamond') || s.includes('钻石')) return 'diamond';
  if (s.includes('platinum') || s.includes('铂金')) return 'platinum';
  if (s.includes('gold') || s.includes('黄金')) return 'gold';
  if (s.includes('silver') || s.includes('白银')) return 'silver';
  if (s.includes('bronze') || s.includes('青铜')) return 'bronze';
  if (s.includes('rookie') || s.includes('菜鸟') || s.includes('新秀')) return 'rookie';
  return 'unranked';
}

export function tierLabelZh(raw: string): string {
  const map: Record<TierKey, string> = {
    predator: 'Apex 猎杀者',
    master: '大师',
    diamond: '钻石',
    platinum: '铂金',
    gold: '黄金',
    silver: '白银',
    bronze: '青铜',
    rookie: '菜鸟',
    unranked: '未定级',
  };
  return map[normalizeTierKey(raw)];
}

export function formatRankDiv(rankName: string, rankDiv: number): string {
  const key = normalizeTierKey(rankName);
  if (key === 'predator' || key === 'master' || key === 'unranked') return '';
  if (rankDiv === 1) return 'I';
  if (rankDiv === 2) return 'II';
  if (rankDiv === 3) return 'III';
  if (rankDiv === 4) return 'IV';
  return rankDiv > 0 ? String(rankDiv) : '';
}

export function formatSeasonLabel(raw?: string): string {
  if (!raw) return '当前赛季';
  const m = raw.trim().match(/season[_\s-]*(\d+)(?:[_\s-]*split[_\s-]*(\d+))?/i);
  if (m) {
    return m[2] ? `S${m[1]}·S${m[2]}` : `S${m[1]}`;
  }
  const s = raw.trim().match(/^s(\d+)$/i);
  if (s) return `S${s[1]}`;
  return raw.trim();
}

export function extractSeasonNumber(label: string): number {
  const m = label.match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

const SEASON_STORE_PREFIX = 'apex-studio-season-ranks-v1:';

export function loadSeasonRanks(platform?: string, uid?: string): SeasonRankRecord[] {
  if (!platform || !uid) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(`${SEASON_STORE_PREFIX}${platform}:${uid}`) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is SeasonRankRecord => !!item && typeof item.seasonKey === 'string' && typeof item.rp === 'number');
  } catch {
    return [];
  }
}

export function recordSeasonRank(snapshot: PlayerSnapshot): SeasonRankRecord[] {
  if (!snapshot.uid || !snapshot.rankedSeason) {
    return loadSeasonRanks(snapshot.platform, snapshot.uid);
  }
  const key = snapshot.rankedSeason.trim().toLowerCase();
  const label = formatSeasonLabel(snapshot.rankedSeason);
  const prev = loadSeasonRanks(snapshot.platform, snapshot.uid);
  const existing = prev.find((r) => r.seasonKey === key);

  const shouldReplace =
    !existing ||
    snapshot.rp >= existing.rp ||
    (normalizeTierKey(snapshot.rankName) !== 'unranked' && normalizeTierKey(existing.rankName) === 'unranked');

  const nextEntry: SeasonRankRecord = shouldReplace
    ? {
        seasonKey: key,
        seasonLabel: label,
        rankName: tierLabelZh(snapshot.rankName),
        rankDiv: snapshot.rankDiv,
        rp: snapshot.rp,
        rankImg: snapshot.rankImg || existing?.rankImg,
        ladderPos: snapshot.ladderPos && snapshot.ladderPos > 0 ? snapshot.ladderPos : existing?.ladderPos,
        updatedAt: snapshot.timestamp,
      }
    : existing;

  const merged = [nextEntry, ...prev.filter((r) => r.seasonKey !== key)]
    .sort((a, b) => extractSeasonNumber(b.seasonLabel) - extractSeasonNumber(a.seasonLabel) || b.seasonKey.localeCompare(a.seasonKey))
    .slice(0, 12);

  try {
    localStorage.setItem(`${SEASON_STORE_PREFIX}${snapshot.platform}:${snapshot.uid}`, JSON.stringify(merged));
  } catch {
    /* ignore restricted storage */
  }
  return merged;
}

/** Merge any ranked season badges reported by ALS `global.badges` (for older seasons not yet locally cached). */
export function mergeSeasonRecordsAndBadges(
  records: SeasonRankRecord[],
  badges?: SeasonBadgeInfo[],
): SeasonRankRecord[] {
  if (!badges || badges.length === 0) return records;
  const seenSeasons = new Set(records.map((r) => r.seasonLabel.split('·')[0].toUpperCase()));
  const extra: SeasonRankRecord[] = [];
  for (const b of badges) {
    const label = formatSeasonLabel(b.season || b.name);
    const root = label.split('·')[0].toUpperCase();
    if (!root.startsWith('S') || seenSeasons.has(root)) continue;
    const tierKey = normalizeTierKey(b.tier || b.name);
    if (tierKey === 'unranked') continue;
    seenSeasons.add(root);
    extra.push({
      seasonKey: `badge-${root.toLowerCase()}`,
      seasonLabel: label,
      rankName: tierLabelZh(tierKey),
      rankDiv: 0,
      rp: b.value && b.value >= 1000 ? b.value : 0,
      updatedAt: '',
    });
  }
  return [...records, ...extra]
    .sort((a, b) => extractSeasonNumber(b.seasonLabel) - extractSeasonNumber(a.seasonLabel))
    .slice(0, 12);
}

const LEGEND_ZH: Record<string, string> = {
  Wraith: '恶灵',
  Pathfinder: '探路者',
  Bangalore: '班加罗尔',
  Bloodhound: '寻血猎犬',
  Gibraltar: '直布罗陀',
  Lifeline: '命脉',
  Mirage: '幻象',
  Caustic: '侵蚀',
  Octane: '动力小子',
  Wattson: '沃特森',
  Crypto: '密客',
  Revenant: '亡灵',
  Loba: '罗芭',
  Rampart: '兰伯特',
  Horizon: '地平线',
  Fuse: '暴雷',
  Valkyrie: '瓦尔基里',
  Seer: '希尔',
  Ash: '艾什',
  'Mad Maggie': '疯玛吉',
  Newcastle: '纽卡斯尔',
  Vantage: '万蒂奇',
  Catalyst: '卡特莉丝',
  Ballistic: '弹道',
  Conduit: '导管',
  Alter: '变幻',
  Sparrow: '麻雀',
};

export function legendToZh(name?: string): string {
  if (!name) return '未知传奇';
  return LEGEND_ZH[name] ?? name;
}
