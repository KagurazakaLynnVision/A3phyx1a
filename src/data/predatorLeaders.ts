import rawPredatorData from '../../presets/predator_leaders.json';

export interface PredatorLiveEntry {
  rank: number;
  name: string;
  rp: number;
  legend?: string;
  platform: string;
  url: string;
}

export interface PredatorHistoricalEntry {
  season: string;
  split?: string;
  player: string;
  aliases?: string[];
  platform: string;
  rp?: number;
  sourceUrl: string;
  note?: string;
}

export interface PredatorDataset {
  source: string;
  sourceUrl: string;
  updatedAt: string;
  currentSeason: string;
  currentSplit?: string;
  liveTop: PredatorLiveEntry[];
  historical: PredatorHistoricalEntry[];
}

export function formatSplitZh(split?: string): string {
  if (!split) return '';
  if (/1/.test(split)) return '上半';
  if (/2/.test(split)) return '下半';
  return split;
}

export function formatPeriodLabel(season: string, split?: string): string {
  const sZh = formatSplitZh(split);
  return sZh ? `${season} ${sZh}` : season;
}

export const PREDATOR_DATA: PredatorDataset = rawPredatorData as PredatorDataset;

export interface PlayerPredatorMeta {
  isHistoricalOne: boolean;
  isLiveOne: boolean;
  seasons: string[];
  liveRank?: number;
  liveRp?: number;
  liveUrl?: string;
  sourceUrl: string;
  badgeLabel: string;
  shortLabel: string;
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/twitch\.tv\/?/g, '')
    .replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
}

const KNOWN_HANDLE_ALIASES: Record<string, string[]> = {
  lily: ['xlilys', 'lily'],
  hiswattson: ['hiswattson'],
  dandanshu: ['bjjs012', 'dandanshu'],
  pite174: ['pite174', 'pite'],
  sweetdreams: ['sweetdreams', 'sweet'],
  noname: ['noname'],
};

function matchesPlayer(targetKeys: Set<string>, candidate: string): boolean {
  const c = norm(candidate);
  if (!c) return false;
  if (targetKeys.has(c)) return true;
  // Only allow substring matching for longer distinct Twitch-style handles (e.g. twitch.tv/xLily_s -> xlilys)
  for (const key of targetKeys) {
    if (key.length >= 6 && c.includes(key)) return true;
  }
  return false;
}

export function getPredatorMeta(
  id: string,
  name: string,
  twitchUrl?: string,
): PlayerPredatorMeta | null {
  const keys = new Set<string>();
  const addKey = (val?: string) => {
    if (!val) return;
    const n = norm(val);
    if (n) keys.add(n);
  };
  addKey(id);
  addKey(name.split('·')[0]);
  if (twitchUrl) {
    const m = twitchUrl.match(/twitch\.tv\/([^/?#]+)/i);
    if (m) addKey(m[1]);
  }
  for (const alias of KNOWN_HANDLE_ALIASES[id.toLowerCase()] ?? []) {
    addKey(alias);
  }

  const seasons: string[] = [];
  let histUrl = '';
  for (const h of PREDATOR_DATA.historical) {
    const candidates = [h.player, ...(h.aliases ?? [])];
    if (candidates.some((c) => matchesPlayer(keys, c))) {
      seasons.push(formatPeriodLabel(h.season, h.split));
      if (!histUrl) histUrl = h.sourceUrl;
    }
  }

  let liveHit: PredatorLiveEntry | undefined;
  for (const row of PREDATOR_DATA.liveTop) {
    if (matchesPlayer(keys, row.name)) {
      liveHit = row;
      break;
    }
  }

  const isHistoricalOne = seasons.length > 0;
  const isLiveOne = liveHit?.rank === 1;
  if (!isHistoricalOne && !liveHit) return null;

  const curPeriod = formatPeriodLabel(
    PREDATOR_DATA.currentSeason || '当前赛季',
    PREDATOR_DATA.currentSplit,
  );
  let badgeLabel = '';
  let shortLabel = '';
  if (isLiveOne) {
    badgeLabel = `实时 ${curPeriod} 世一猎 #1`;
    shortLabel = `${curPeriod} 世一猎`;
  } else if (isHistoricalOne) {
    badgeLabel = `世一猎 · ${seasons.join(' / ')}`;
    shortLabel = seasons.length > 1 ? `世一猎 ×${seasons.length}` : `世一猎 ${seasons[0]}`;
  } else if (liveHit) {
    badgeLabel = `实时 ${curPeriod} 猎杀 #${liveHit.rank}`;
    shortLabel = `${curPeriod} #${liveHit.rank}`;
  }

  return {
    isHistoricalOne,
    isLiveOne,
    seasons,
    liveRank: liveHit?.rank,
    liveRp: liveHit?.rp,
    liveUrl: liveHit?.url,
    sourceUrl: liveHit?.url || histUrl || PREDATOR_DATA.sourceUrl,
    badgeLabel,
    shortLabel,
  };
}
