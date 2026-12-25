import rawPredatorData from '../../presets/predator_leaders.json';
import type { PlayerPresetProfile } from './playerPresets';
import type { LiquipediaPlayerEntry } from './liquipediaPlayers';

export interface PredatorTapePoint {
  time: string;
  delta: number;
  rp: number;
}

export interface PredatorSplitFinish {
  season: string;
  split: string;
  rp: number;
  rank: string;
}

export interface PredatorLiveEntry {
  rank: number;
  name: string;
  rp: number;
  legend?: string;
  platform: string;
  url: string;
  twitchUrl?: string;
  delta24h?: number;
  games7d?: number;
  netRp7d?: number;
  avgRp7d?: number;
  bestGame7d?: number;
  worstGame7d?: number;
  posRate7d?: number;
  posGames7d?: number;
  negGames7d?: number;
  level?: number;
  lastObserved?: string;
  recentTape?: PredatorTapePoint[];
  splitFinishes?: PredatorSplitFinish[];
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

export interface PredatorSplitCutoff {
  season: string;
  split: string;
  cutoffRp: number;
  approximate?: boolean;
  endedAt?: string;
  sourceUrl: string;
}

export interface PredatorDataset {
  source: string;
  sourceUrl: string;
  updatedAt: string;
  currentSeason: string;
  currentSplit?: string;
  cutoffRp?: number;
  liveTop: PredatorLiveEntry[];
  historical: PredatorHistoricalEntry[];
  splitCutoffs?: PredatorSplitCutoff[];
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

export interface ResolvedPredatorProfile {
  localMatch?:
    | { kind: 'dynamic'; profile: PlayerPresetProfile; label: string }
    | { kind: 'wiki'; entry: LiquipediaPlayerEntry; label: string };
  externalLinks: {
    label: string;
    url: string;
    kind: 'apexranked' | 'liquipedia' | 'twitch' | 'bilibili' | 'source';
  }[];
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

const REVERSE_ALIAS_TO_LOCAL: Record<string, string> = Object.entries(KNOWN_HANDLE_ALIASES).reduce<
  Record<string, string>
>((acc, [localId, aliases]) => {
  for (const a of aliases) {
    acc[norm(a)] = localId;
  }
  acc[norm(localId)] = localId;
  return acc;
}, {});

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

export function extractTwitchUrlFromName(name: string): string | null {
  const m = name.match(/(?:twitch\.tv\/|twitch\s+)([a-zA-Z0-9_]{3,32})/i);
  if (!m) return null;
  const handle = m[1].trim();
  if (!handle || /^(tv|live)$/i.test(handle)) return null;
  return `https://www.twitch.tv/${handle}`;
}

export function resolvePredatorProfile(
  playerName: string,
  aliases: string[] | undefined,
  extraUrls: { apexranked?: string; twitch?: string; source?: string },
  localPlayers: PlayerPresetProfile[],
  wikiPlayers: LiquipediaPlayerEntry[],
): ResolvedPredatorProfile {
  const keys = new Set<string>();
  const addKey = (val?: string) => {
    const n = norm(val || '');
    if (n) keys.add(n);
  };
  addKey(playerName);
  for (const a of aliases ?? []) addKey(a);

  let localMatch: ResolvedPredatorProfile['localMatch'];

  // 1) Check dynamic/curated players first (richest in-app profile)
  for (const k of keys) {
    const mappedId = REVERSE_ALIAS_TO_LOCAL[k];
    if (mappedId) {
      const hit = localPlayers.find((p) => p.id.toLowerCase() === mappedId.toLowerCase());
      if (hit) {
        localMatch = { kind: 'dynamic', profile: hit, label: hit.name.split('·')[0].trim() };
        break;
      }
    }
  }
  if (!localMatch) {
    const dyn = localPlayers.find((p) => {
      const pKeys = new Set<string>();
      const addP = (v?: string) => {
        const n = norm(v || '');
        if (n) pKeys.add(n);
      };
      addP(p.id);
      addP(p.name.split('·')[0]);
      if (p.links?.twitch) {
        const m = p.links.twitch.match(/twitch\.tv\/([^/?#]+)/i);
        if (m) addP(m[1]);
      }
      for (const a of KNOWN_HANDLE_ALIASES[p.id.toLowerCase()] ?? []) addP(a);
      for (const k of keys) {
        if (pKeys.has(k)) return true;
        for (const pk of pKeys) {
          if (pk.length >= 6 && k.includes(pk)) return true;
          if (k.length >= 6 && pk.includes(k)) return true;
        }
      }
      return false;
    });
    if (dyn) {
      localMatch = { kind: 'dynamic', profile: dyn, label: dyn.name.split('·')[0].trim() };
    }
  }

  // 2) Fallback to Liquipedia 727-player DB
  const wiki = wikiPlayers.find((w) => keys.has(norm(w.name)) || keys.has(norm(w.id)));
  if (!localMatch && wiki) {
    localMatch = { kind: 'wiki', entry: wiki, label: wiki.name };
  }

  const externalLinks: ResolvedPredatorProfile['externalLinks'] = [];
  const seen = new Set<string>();
  const pushLink = (
    label: string,
    url: string | undefined | null,
    kind: ResolvedPredatorProfile['externalLinks'][number]['kind'],
  ) => {
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) return;
    seen.add(url);
    externalLinks.push({ label, url, kind });
  };

  pushLink('ApexRanked', extraUrls.apexranked, 'apexranked');
  pushLink(
    'Twitch',
    extraUrls.twitch ||
      (localMatch?.kind === 'dynamic' ? localMatch.profile.links?.twitch : undefined) ||
      extractTwitchUrlFromName(playerName),
    'twitch',
  );
  pushLink(
    'B站',
    localMatch?.kind === 'dynamic' ? localMatch.profile.links?.bilibili : undefined,
    'bilibili',
  );
  pushLink('Liquipedia', wiki?.sourceUrl, 'liquipedia');
  if (extraUrls.source) {
    const isBili = /bilibili\.com/i.test(extraUrls.source);
    const isAr = /apexranked\.com/i.test(extraUrls.source);
    const isLp = /liquipedia\.net/i.test(extraUrls.source);
    pushLink(
      isBili ? '来源视频' : isAr ? 'ApexRanked' : isLp ? 'Liquipedia' : '来源',
      extraUrls.source,
      isBili ? 'bilibili' : isAr ? 'apexranked' : isLp ? 'liquipedia' : 'source',
    );
  }

  return { localMatch, externalLinks };
}
