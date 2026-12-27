import { loadLiquipediaDb, type LiquipediaPlayerEntry } from './liquipediaPlayers';
import { BUILTIN_PLAYER_PRESETS, type PlayerPresetProfile, type TeamHistoryItem } from './playerPresets';
import { getTeamLogoPath } from './teamLogos';
import { getOfficialPlayerMoveOnTeam, getOfficialTeamActivity } from './algsTransactions';

export interface TeamRenameStep {
  name: string;
  period: string;
  note?: string;
}

export interface TeamHonorEntry {
  event: string;
  result: string;
  prize?: string;
  roster?: string[];
}

export interface TeamArchiveProfile {
  key: string;
  displayName: string;
  region?: string;
  photoUrl?: string;
  photoCaption?: string;
  photoPosition?: string;
  isChampion?: boolean;
  honors?: TeamHonorEntry[];
  renames?: TeamRenameStep[];
  /** Additional normalized keys treated as the same lineage for timeline aggregation */
  lineageKeys?: string[];
}

export type CareerRoleTone = 'active' | 'former' | 'staff' | 'sub';

export interface CareerStintBar {
  label: string;
  subLabel?: string;
  period: string;
  startMs: number;
  endMs: number;
  isPresent: boolean;
  fuzzy?: boolean;
  note?: string;
  roleTone: CareerRoleTone;
}

export interface CareerTimelineRow {
  id: string;
  label: string;
  /** Used when jumping to a team archive or player profile */
  targetName: string;
  avatarUrl?: string;
  logoPath?: string;
  region?: string;
  stints: CareerStintBar[];
  firstStartMs: number;
  latestEndMs: number;
  totalDurationMs: number;
  isActive: boolean;
}

export interface CareerTimelineModel {
  rows: CareerTimelineRow[];
  minMs: number;
  maxMs: number;
  years: number[];
  hasActive: boolean;
}

export interface TeamDirectoryEntry {
  key: string;
  displayName: string;
  region?: string;
  logoPath?: string;
  photoUrl?: string;
  isChampion: boolean;
  hasRenames: boolean;
  honorsCount: number;
  activeMembers: string[];
  formerMembers: string[];
  staffMembers: string[];
  totalMembers: number;
  timelineCount: number;
  firstYear?: number;
  latestYear?: number;
  activeYears: number[];
  hasPresent: boolean;
  aliases: string[];
}

export const TEAM_ALIASES: Record<string, string> = {
  wol: 'wolvesesports',
  vkg: 'vkgaming',
  mdyw: 'mdywhite',
  mdyb: 'mdyblack',
  rrq: 'rexregumqeon',
  dcg: 'deepcrossgaming',
  flcn: 'teamfalcons',
  tl: 'teamliquid',
  teamliquidalienware: 'teamliquid',
  all: 'alliance',
  e36: 'enterforce36',
  zeta: 'zetadivision',
  gg: 'gaimingladiators',
  sen: 'sentinels',
  gen: 'gengesports',
  aur: 'auroragaming',
  unl: 'unlimit',
  rc: 'reject',
  rejectwinnity: 'reject',
  rid0: 'riddlezero',
  kn: 'kinotropegaming',
  df: 'dreamfire',
  edg: 'edwardgaming',
  tsmftx: 'tsm',
  dz: 'darkzeroesports',
  ssg: 'spacestationgaming',
  cr: 'crazyraccoon',
  fnc: 'fnatic',
  lg: 'luminositygaming',
  c9: 'cloud9',
  mst: 'moist',
  fur: 'furiaesports',
  furia: 'furiaesports',
  '100t': '100thieves',
  stal: 'stallions',
  nrg: 'nrg',
  t1: 't1',
  t1korea: 't1',
};

export function cleanTeamDisplayName(name = ''): string {
  return name.replace(/^[›»>\s]+/, '').trim();
}

export function normalizeTeamText(value: string) {
  return cleanTeamDisplayName(value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export function canonicalTeamKey(team = '') {
  const key = normalizeTeamText(cleanTeamDisplayName(team).normalize('NFKC').replace(/\([^()]*\)/g, ''));
  return TEAM_ALIASES[key] ?? key;
}

export const TEAM_ARCHIVE_PROFILES: Record<string, TeamArchiveProfile> = {
  vkgaming: {
    key: 'vkgaming',
    displayName: 'VK Gaming',
    region: 'APAC-S / CN',
    photoUrl: 'team_photos/vkgaming.webp',
    photoCaption: 'VK Gaming 夺得 ALGS 2025 Midseason Playoffs (EWC 利雅得) 世界冠军现场',
    photoPosition: '50% 28%',
    isChampion: true,
    honors: [
      {
        event: 'ALGS 2025 Midseason Playoffs (EWC 利雅得)',
        result: '世界冠军',
        prize: '$600,000',
        roster: ['Apex-QQ', 'Kasssa', 'LqDuD'],
      },
    ],
    renames: [
      { name: 'VK Gaming', period: '2023 – Present', note: '现用队名' },
    ],
    lineageKeys: ['vkgaming'],
  },
  mdywhite: {
    key: 'mdywhite',
    displayName: 'MDY White',
    region: 'APAC-S / CN',
    renames: [
      { name: 'MDY White', period: '2021 – Present', note: '独立战队（与 VK Gaming 非同一战队）' },
    ],
    lineageKeys: ['mdywhite'],
  },
  dreamfire: {
    key: 'dreamfire',
    displayName: 'DreamFire',
    region: 'APAC-S / CN',
    photoUrl: 'team_photos/dreamfire.webp',
    photoCaption: 'DreamFire 出征 ALGS 伯明翰锦标赛全队现场合照',
    photoPosition: '50% 26%',
    isChampion: false,
    honors: [
      { event: 'ALGS 2023 Championship (伯明翰)', result: '季军 (#3) · CN 历史突破', roster: ['Roieee', '3Mz', 'Pite'] },
    ],
    renames: [
      { name: 'DreamFire', period: '2020-06 – 2023-01', note: '建队' },
      { name: 'Mountain Sea Gaming', period: '2023-01', note: '短暂更名' },
      { name: 'DreamFire', period: '2023-01 – 2025-05', note: '恢复队名' },
      { name: 'EDward Gaming', period: '2025-05 – 2025-08', note: 'EWC 合作联名' },
      { name: 'DreamFire', period: '2025-08 – Present', note: '恢复 DreamFire' },
    ],
    lineageKeys: ['dreamfire', 'mountainseagaming', 'edwardgaming'],
  },
  edwardgaming: {
    key: 'edwardgaming',
    displayName: 'EDward Gaming',
    region: 'APAC-S / CN',
    photoUrl: 'team_photos/dreamfire.webp',
    photoCaption: '2025 EWC 赛季与 DreamFire 核心班底联名出征',
    photoPosition: '50% 26%',
    renames: [
      { name: 'DreamFire', period: '2020 – 2025-05', note: '原班底' },
      { name: 'EDward Gaming', period: '2025-05 – 2025-08', note: 'EWC 联名期' },
      { name: 'DreamFire', period: '2025-08 – Present', note: '合作结束恢复' },
    ],
    lineageKeys: ['edwardgaming', 'dreamfire'],
  },
  alliance: {
    key: 'alliance',
    displayName: 'Alliance',
    region: 'EMEA',
    photoUrl: 'team_photos/alliance.webp',
    photoCaption: 'Alliance 夺得 2024 Esports World Cup (EWC 利雅得) 世界冠军',
    photoPosition: '50% 34%',
    isChampion: true,
    honors: [
      { event: '2024 Esports World Cup (EWC 利雅得)', result: '世界冠军', prize: '$600,000', roster: ['Hakis', 'Effect', 'Unlucky'] },
    ],
    renames: [
      { name: 'Alliance', period: '2019 – Present', note: 'EMEA 传奇常青树' },
    ],
    lineageKeys: ['alliance'],
  },
  tsm: {
    key: 'tsm',
    displayName: 'TSM',
    region: 'NA',
    photoUrl: 'team_photos/tsm.webp',
    photoCaption: 'TSM 夺得 ALGS 2023 Championship (伯明翰) 世界冠军',
    photoPosition: '50% 30%',
    isChampion: true,
    honors: [
      { event: 'ALGS 2023 Championship (伯明翰)', result: '世界冠军', prize: '$600,000', roster: ['ImperialHal', 'Reps', 'Verhulst'] },
      { event: 'ALGS 2023 Split 1 Playoffs (伦敦)', result: '世界冠军', prize: '$300,000', roster: ['ImperialHal', 'Reps', 'Verhulst'] },
      { event: '2019 Preseason Invitational (波兰)', result: '世界冠军', roster: ['ImperialHal', 'Reps', 'Albralelie'] },
    ],
    renames: [
      { name: 'TSM', period: '2019-03 – 2021-06', note: '初创王朝' },
      { name: 'TSM FTX', period: '2021-06 – 2022-11', note: '冠名合作期' },
      { name: 'TSM', period: '2022-11 – Present', note: '恢复 TSM' },
    ],
    lineageKeys: ['tsm', 'tsmftx'],
  },
  darkzeroesports: {
    key: 'darkzeroesports',
    displayName: 'DarkZero Esports',
    region: 'NA / APAC-S',
    photoUrl: 'team_photos/darkzeroesports.webp',
    photoCaption: 'DarkZero Esports 夺得 ALGS 2022 Championship (罗利) 世界冠军',
    photoPosition: '50% 15%',
    isChampion: true,
    honors: [
      { event: 'ALGS 2023 Split 2 Playoffs (伦敦)', result: '世界冠军', prize: '$300,000', roster: ['Zer0', 'Genburten', 'Xynew'] },
      { event: 'ALGS 2022 Championship (罗利)', result: '世界冠军', prize: '$500,000', roster: ['Zer0', 'Genburten', 'Sharky'] },
      { event: 'ALGS 2022 Split 2 Playoffs (斯德哥尔摩)', result: '世界冠军（Reignite 时期）', roster: ['Zer0', 'Sharky', 'Jmw'] },
    ],
    renames: [
      { name: 'Reignite', period: '2021-03 – 2022-06', note: 'APAC-S 夺冠班底' },
      { name: 'DarkZero Esports', period: '2022-06 – Present', note: '收购并转战 NA' },
    ],
    lineageKeys: ['darkzeroesports', 'reignite'],
  },
  teamfalcons: {
    key: 'teamfalcons',
    displayName: 'Team Falcons',
    region: 'NA',
    isChampion: true,
    honors: [
      { event: 'ALGS 2025 Open (新奥尔良)', result: '世界冠军', roster: ['Zer0', 'ImperialHal', 'Wxltzy'] },
    ],
    renames: [
      { name: 'DarkZero / TSM 冠军核心组建', period: '2024-05', note: '银河战舰成立' },
      { name: 'Team Falcons', period: '2024-05 – Present', note: '现用队名' },
    ],
    lineageKeys: ['teamfalcons'],
  },
  spacestationgaming: {
    key: 'spacestationgaming',
    displayName: 'Spacestation Gaming',
    region: 'NA',
    photoUrl: 'team_photos/spacestationgaming.webp',
    photoCaption: 'Spacestation Gaming 夺得 ALGS 2024 Split 2 Playoffs (曼海姆) 世界冠军',
    photoPosition: '50% 18%',
    isChampion: true,
    honors: [
      { event: 'ALGS 2024 Split 2 Playoffs (曼海姆)', result: '世界冠军', prize: '$300,000', roster: ['Phony', 'Xynew', 'Koyful'] },
    ],
    renames: [
      { name: 'Spacestation Gaming', period: '2019 – Present' },
    ],
    lineageKeys: ['spacestationgaming'],
  },
  teamliquid: {
    key: 'teamliquid',
    displayName: 'Team Liquid',
    region: 'Americas',
    photoUrl: 'team_photos/teamliquid.webp',
    photoCaption: 'Team Liquid 出征 ALGS 2026 Split 2 Playoffs (拉斯维加斯) 全队合照',
    photoPosition: '50% 16%',
    isChampion: true,
    honors: [
      { event: 'ALGS 2026 Split 2 Playoffs (拉斯维加斯)', result: '世界冠军', prize: '$600,000' },
    ],
    renames: [
      { name: 'Team Liquid', period: '2019 – 2022', note: '初代分部' },
      { name: 'Team Liquid Alienware', period: '2024 – Present', note: '回归并联合冠名' },
    ],
    lineageKeys: ['teamliquid', 'teamliquidalienware'],
  },
  unlimit: {
    key: 'unlimit',
    displayName: 'UNLIMIT',
    region: 'APAC-N',
    photoUrl: 'team_photos/unlimit.webp',
    photoCaption: 'UNLIMIT 夺得 ALGS 2026 Split 1 Playoffs (EWC 巴黎) 世界冠军',
    photoPosition: '50% 34%',
    isChampion: true,
    honors: [
      { event: 'ALGS 2026 Split 1 Playoffs (EWC 巴黎)', result: '世界冠军', prize: '$600,000' },
    ],
    renames: [
      { name: 'GHS Professional', period: '2024 – 2025', note: '前身阵容' },
      { name: 'UNLIMIT', period: '2025 – Present', note: '现用队名' },
    ],
    lineageKeys: ['unlimit', 'ghsprofessional'],
  },
  reject: {
    key: 'reject',
    displayName: 'REJECT',
    region: 'APAC-N',
    isChampion: true,
    honors: [
      { event: 'ALGS 2024 Split 1 Playoffs (洛杉矶)', result: '世界冠军（REJECT Winnity）', prize: '$300,000', roster: ['SangJoon', 'Obly', 'KaronPe'] },
    ],
    renames: [
      { name: 'REJECT', period: '2020 – 2024-03', note: '日本豪门' },
      { name: 'REJECT Winnity', period: '2024-03 – 2024-08', note: '冠军联名期' },
      { name: 'REJECT', period: '2024-08 – Present', note: '恢复 REJECT' },
    ],
    lineageKeys: ['reject', 'rejectwinnity'],
  },
};

export function getTeamArchiveProfile(teamName: string): TeamArchiveProfile | undefined {
  const key = canonicalTeamKey(teamName);
  return TEAM_ARCHIVE_PROFILES[key];
}

function parseDatePart(raw: string, isEnd: boolean): { ms: number; fuzzy: boolean } | null {
  const s = raw.trim();
  if (!s) return null;
  if (/present|now|至今/i.test(s)) return { ms: Date.now(), fuzzy: false };
  const fuzzy = /\?/.test(s);
  const ymd = s.match(/^(\d{4})-(\d{1,2}|\?\?)-(\d{1,2}|\?\?)$/);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = ymd[2] === '??' ? (isEnd ? 12 : 1) : Number(ymd[2]);
    const day = ymd[3] === '??' ? (isEnd ? 28 : 1) : Number(ymd[3]);
    return { ms: Date.UTC(year, Math.max(0, Math.min(11, month - 1)), Math.max(1, Math.min(31, day))), fuzzy };
  }
  const ym = s.match(/^(\d{4})-(\d{1,2})$/);
  if (ym) return { ms: Date.UTC(Number(ym[1]), Number(ym[2]) - 1, isEnd ? 28 : 1), fuzzy };
  const y = s.match(/^(\d{4})$/);
  if (y) return { ms: Date.UTC(Number(y[1]), isEnd ? 11 : 0, isEnd ? 31 : 1), fuzzy: true };
  return null;
}

export function parseCareerPeriod(period: string): { startMs: number; endMs: number; isPresent: boolean; fuzzy: boolean } | null {
  const parts = period.split(/\s*[–—-]{1,2}\s*(?=\d{4}|Present|Now|至今)/i);
  if (parts.length < 2) {
    const single = parseDatePart(period, false);
    if (!single) return null;
    return { startMs: single.ms, endMs: single.ms + 30 * 86400_000, isPresent: false, fuzzy: single.fuzzy };
  }
  const start = parseDatePart(parts[0], false);
  const endRaw = parts[parts.length - 1];
  const isPresent = /present|now|至今/i.test(endRaw);
  const end = parseDatePart(endRaw, true);
  if (!start || !end) return null;
  return {
    startMs: start.ms,
    endMs: Math.max(end.ms, start.ms + 14 * 86400_000),
    isPresent,
    fuzzy: start.fuzzy || end.fuzzy,
  };
}

function detectRoleTone(note: string | undefined, isPresent: boolean): CareerRoleTone {
  if (note && /coach|analyst|manager|streamer|content/i.test(note)) return 'staff';
  if (note && /sub|trial|tryout|loan|stand-in|inactive|bench/i.test(note)) return 'sub';
  return isPresent ? 'active' : 'former';
}

export function formatDurationShort(ms: number): string {
  const days = Math.max(1, Math.round(ms / 86400_000));
  if (days < 45) return `${days}天`;
  const totalMonths = Math.round(days / 30.4375);
  if (totalMonths < 12) return `${totalMonths}个月`;
  const years = Math.floor(totalMonths / 12);
  const remMonths = totalMonths % 12;
  return remMonths === 0 ? `${years}年` : `${years}年${remMonths}个月`;
}

export function formatPeriodCompact(period: string): string {
  return period
    .replace(/(\d{4})-(\d{2})-\?\?/g, '$1-$2')
    .replace(/(\d{4})-\?\?-\?\?/g, '$1')
    .replace(/Present/i, '至今');
}

function mergeAxisBounds(rows: CareerTimelineRow[]): { minMs: number; maxMs: number; years: number[]; hasActive: boolean } {
  if (rows.length === 0) {
    const now = Date.now();
    return { minMs: now, maxMs: now, years: [], hasActive: false };
  }
  const rawMin = Math.min(...rows.map((r) => r.firstStartMs));
  const rawMax = Math.max(...rows.map((r) => r.latestEndMs));
  const minYear = new Date(rawMin).getUTCFullYear();
  const maxYear = Math.max(minYear, new Date(rawMax).getUTCFullYear());
  const minMs = Date.UTC(minYear, 0, 1);
  const hasActive = rows.some((r) => r.isActive);
  const maxMs = hasActive ? Math.max(rawMax, Date.now()) : Math.max(rawMax, Date.UTC(maxYear, 11, 31));
  const years: number[] = [];
  for (let y = minYear; y <= maxYear; y++) years.push(y);
  return { minMs, maxMs, years, hasActive };
}

const NON_TEAM_STATUS_KEYS = new Set([
  'retired',
  'inactive',
  'break',
  'freeagent',
  'fa',
  'none',
  'suspended',
  'banned',
  'militaryservice',
  'streaming',
  'contentcreator',
  'paused',
]);

export function isNonTeamStatus(raw?: string): boolean {
  if (!raw) return true;
  const k = cleanTeamDisplayName(raw).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return !k || NON_TEAM_STATUS_KEYS.has(k);
}

export function formatPlayerStatusZh(status?: string): string {
  const s = (status || '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'active') return '现役';
  if (s === 'substitute' || s === 'sub') return '替补 PRO';
  if (s === 'retired') return '已退役';
  if (s === 'inactive') return '暂休';
  if (s === 'coach') return '教练';
  if (s === 'analyst') return '分析师';
  return status || '';
}

const EXTRA_PLAYER_ALIASES: Record<string, string> = {
  noname: 'noname',
  qq: 'apex_qq',
  qianqian: 'apex_qq',
  jr: 'apex_jr',
  jonnyr: 'apex_jr',
  apexjr: 'apex_jr',
  bjjs012: 'dandanshu',
  蛋蛋鼠的bj: 'dandanshu',
  dandanshu: 'dandanshu',
  lqdud: 'lqdud_laodiao',
  老吊quq: 'lqdud_laodiao',
  xiaokai: 'xiaokai',
  卡师傅: 'xiaokai',
  kasssa: 'kasssa_kasha',
  天才美少女卡莎: 'kasssa_kasha',
  xlilys: 'lily',
  lily: 'lily',
  sweet: 'sweetdreams',
  pite: 'pite174',
  pite174: 'pite174',
};

function extractLpSlug(url?: string): string {
  if (!url || !url.includes('/apexlegends/')) return '';
  const tail = url.split('/apexlegends/')[1].split('#')[0].split('?')[0];
  try {
    return decodeURIComponent(tail);
  } catch {
    return tail;
  }
}

let cachedPlayerAliasMap: Map<string, string> | null = null;
function getPlayerAliasMap(): Map<string, string> {
  if (cachedPlayerAliasMap) return cachedPlayerAliasMap;
  const map = new Map<string, string>();
  const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  for (const [k, v] of Object.entries(EXTRA_PLAYER_ALIASES)) {
    map.set(norm(k), v);
  }
  for (const p of BUILTIN_PLAYER_PRESETS) {
    const canon = norm(p.id);
    map.set(canon, p.id);
    for (const part of p.name.split(/[·|/]/)) {
      const pk = norm(part);
      if (pk.length >= 2) map.set(pk, p.id);
    }
    const nk = norm(p.name);
    if (nk) map.set(nk, p.id);
    const lpSlug = norm(extractLpSlug(p.links?.liquipedia));
    if (lpSlug.length >= 2) map.set(lpSlug, p.id);
    const biliLabel = norm(p.links?.bilibiliLabel || '');
    if (biliLabel.length >= 2) map.set(biliLabel, p.id);
    for (const alt of p.algsAliases ?? []) {
      const ak = norm(alt);
      if (ak.length >= 2) map.set(ak, p.id);
    }
    for (const alt of p.bio?.alternateIds ?? []) {
      const ak = norm(alt);
      if (ak.length >= 2) map.set(ak, p.id);
    }
  }
  cachedPlayerAliasMap = map;
  return map;
}

export function canonicalPlayerKey(name: string): string {
  const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const map = getPlayerAliasMap();
  const full = norm(name);
  if (map.has(full)) return map.get(full)!;
  const head = norm(name.split(/[·|/]/)[0] || '');
  if (head && map.has(head)) return map.get(head)!;
  return head || full;
}

export function findCuratedPresetForWiki(
  entry: { id?: string; name: string; wikiTitle?: string; sourceUrl?: string },
  extraPresets?: typeof BUILTIN_PLAYER_PRESETS,
) {
  const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const keys = new Set(
    [
      canonicalPlayerKey(entry.name),
      canonicalPlayerKey(entry.wikiTitle || ''),
      norm(entry.name),
      norm(entry.id || ''),
      norm(entry.wikiTitle || ''),
      norm(extractLpSlug(entry.sourceUrl)),
    ].filter(Boolean),
  );
  const pool = extraPresets?.length
    ? [...extraPresets, ...BUILTIN_PLAYER_PRESETS]
    : BUILTIN_PLAYER_PRESETS;
  return pool.find((p) => {
    const pKey = canonicalPlayerKey(p.name);
    const lpSlug = norm(extractLpSlug(p.links?.liquipedia));
    if (keys.has(p.id) || keys.has(pKey) || keys.has(norm(p.id))) return true;
    if (lpSlug && keys.has(lpSlug)) return true;
    if ((p.algsAliases ?? []).some((a) => keys.has(norm(a)))) return true;
    if ((p.bio?.alternateIds ?? []).some((a) => a.length >= 2 && keys.has(norm(a)))) return true;
    return false;
  });
}

function sumMergedDuration(stints: CareerStintBar[]): number {
  if (!stints.length) return 0;
  const intervals = stints
    .map((s) => [s.startMs, s.endMs] as const)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [curS, curE] = intervals[0];
  for (let i = 1; i < intervals.length; i++) {
    const [s, e] = intervals[i];
    if (s <= curE) {
      curE = Math.max(curE, e);
    } else {
      total += curE - curS;
      curS = s;
      curE = e;
    }
  }
  total += curE - curS;
  return total;
}

/**
 * Perspective 1: Player -> Teams (Y axis = teams, X axis = time).
 */
export function buildPlayerTimeline(history: TeamHistoryItem[] | undefined): CareerTimelineModel {
  if (!history || history.length === 0) {
    return { rows: [], ...mergeAxisBounds([]) };
  }
  const byTeam = new Map<string, { displayName: string; stints: CareerStintBar[] }>();

  for (const h of history) {
    const cleanName = cleanTeamDisplayName(h.team);
    if (!cleanName || isNonTeamStatus(cleanName)) continue;
    const parsed = parseCareerPeriod(h.period);
    if (!parsed) continue;
    const key = canonicalTeamKey(cleanName);
    const archive = TEAM_ARCHIVE_PROFILES[key];
    const group = byTeam.get(key) ?? { displayName: archive?.displayName ?? cleanName, stints: [] };

    const dup = group.stints.some(
      (s) =>
        Math.abs(s.startMs - parsed.startMs) < 5 * 86400_000 &&
        Math.abs(s.endMs - parsed.endMs) < 5 * 86400_000 &&
        (s.note ?? '') === (h.note ?? '')
    );
    if (dup) continue;

    group.stints.push({
      label: cleanName,
      subLabel: h.note,
      period: h.period,
      startMs: parsed.startMs,
      endMs: parsed.endMs,
      isPresent: parsed.isPresent,
      fuzzy: parsed.fuzzy,
      note: h.note,
      roleTone: detectRoleTone(h.note, parsed.isPresent),
    });
    byTeam.set(key, group);
  }

  const rows: CareerTimelineRow[] = Array.from(byTeam.entries()).map(([key, group]) => {
    group.stints.sort((a, b) => a.startMs - b.startMs);
    const last = group.stints[group.stints.length - 1];
    return {
      id: key,
      label: group.displayName,
      targetName: last?.label || group.displayName,
      logoPath: getTeamLogoPath(group.displayName) || getTeamLogoPath(last?.label),
      stints: group.stints,
      firstStartMs: group.stints[0].startMs,
      latestEndMs: Math.max(...group.stints.map((s) => s.endMs)),
      totalDurationMs: sumMergedDuration(group.stints),
      isActive: group.stints.some((s) => s.isPresent),
    };
  });

  rows.sort((a, b) => a.firstStartMs - b.firstStartMs || b.latestEndMs - a.latestEndMs);
  return { rows, ...mergeAxisBounds(rows) };
}

/**
 * Perspective 2: Team -> Players (Y axis = players, X axis = time).
 */
export function buildTeamTimeline(
  teamName: string,
  curatedPlayers: readonly PlayerPresetProfile[] = BUILTIN_PLAYER_PRESETS,
  wikiPlayers: readonly LiquipediaPlayerEntry[] = loadLiquipediaDb().players,
): CareerTimelineModel {
  const key = canonicalTeamKey(teamName);
  const profile = TEAM_ARCHIVE_PROFILES[key];
  const allowedKeys = new Set<string>([key, ...(profile?.lineageKeys ?? [])]);
  const byPlayer = new Map<string, { name: string; avatarUrl?: string; region?: string; stints: CareerStintBar[] }>();

  function collect(
    name: string,
    history: TeamHistoryItem[] | undefined,
    meta: { avatarUrl?: string; region?: string }
  ) {
    if (!history || history.length === 0) return;
    const matched = history.filter((h) => !isNonTeamStatus(h.team) && allowedKeys.has(canonicalTeamKey(h.team)));
    if (matched.length === 0) return;
    const norm = canonicalPlayerKey(name);
    const group = byPlayer.get(norm) ?? {
      name,
      avatarUrl: meta.avatarUrl,
      region: meta.region,
      stints: [],
    };
    if (!group.avatarUrl && meta.avatarUrl) group.avatarUrl = meta.avatarUrl;
    if (!group.region && meta.region) group.region = meta.region;

    for (const h of matched) {
      const cleanName = cleanTeamDisplayName(h.team);
      const parsed = parseCareerPeriod(h.period);
      if (!parsed) continue;
      const dup = group.stints.some(
        (s) =>
          Math.abs(s.startMs - parsed.startMs) < 5 * 86400_000 &&
          canonicalTeamKey(s.label) === canonicalTeamKey(cleanName) &&
          (s.note ?? '') === (h.note ?? '')
      );
      if (dup) continue;
      group.stints.push({
        label: cleanName,
        subLabel: h.note,
        period: h.period,
        startMs: parsed.startMs,
        endMs: parsed.endMs,
        isPresent: parsed.isPresent,
        fuzzy: parsed.fuzzy,
        note: h.note,
        roleTone: detectRoleTone(h.note, parsed.isPresent),
      });
    }
    if (group.stints.length > 0) byPlayer.set(norm, group);
  }

  for (const p of curatedPlayers) {
    collect(p.name, p.bio?.teamHistory, { avatarUrl: p.avatarUrl, region: p.region });
  }
  for (const entry of wikiPlayers) {
    collect(entry.name, entry.bio?.teamHistory, { avatarUrl: entry.photoUrl, region: entry.region });
  }

  const rows: CareerTimelineRow[] = Array.from(byPlayer.entries()).map(([id, group]) => {
    group.stints.sort((a, b) => a.startMs - b.startMs);
    return {
      id,
      label: group.name,
      targetName: group.name,
      avatarUrl: group.avatarUrl,
      region: group.region,
      stints: group.stints,
      firstStartMs: group.stints[0].startMs,
      latestEndMs: Math.max(...group.stints.map((s) => s.endMs)),
      totalDurationMs: sumMergedDuration(group.stints),
      isActive: group.stints.some((s) => s.isPresent),
    };
  });

  rows.sort((a, b) => a.firstStartMs - b.firstStartMs || b.latestEndMs - a.latestEndMs);
  return { rows, ...mergeAxisBounds(rows) };
}

/**
 * Aggregated Team Directory for the dedicated Teams tab in ProDatabasePage.
 */
export function buildTeamDirectory(
  curatedPlayers: readonly PlayerPresetProfile[] = BUILTIN_PLAYER_PRESETS,
  wikiPlayers: readonly LiquipediaPlayerEntry[] = loadLiquipediaDb().players,
): TeamDirectoryEntry[] {
  interface MutableTeam {
    key: string;
    displayName: string;
    region?: string;
    active: Map<string, string>;
    former: Map<string, string>;
    staff: Map<string, string>;
    timelinePlayers: Set<string>;
    minYear?: number;
    maxYear?: number;
    activeYears: Set<number>;
    hasPresent: boolean;
    aliases: Set<string>;
  }

  const teams = new Map<string, MutableTeam>();

  function resolveKey(rawName: string): string {
    const clean = cleanTeamDisplayName(rawName);
    const key = canonicalTeamKey(clean);
    if (!key) return '';
    // Fold known lineage renames into the primary archive team if defined
    if (TEAM_ARCHIVE_PROFILES[key]) return key;
    for (const [primaryKey, prof] of Object.entries(TEAM_ARCHIVE_PROFILES)) {
      if (prof.lineageKeys?.includes(key)) return primaryKey;
    }
    return key;
  }

  function ensureTeam(rawName: string, region?: string): MutableTeam | null {
    const clean = cleanTeamDisplayName(rawName);
    if (isNonTeamStatus(clean)) return null;
    const key = resolveKey(clean);
    if (!key) return null;
    let t = teams.get(key);
    if (!t) {
      const archive = TEAM_ARCHIVE_PROFILES[key];
      t = {
        key,
        displayName: archive?.displayName ?? clean,
        region: archive?.region ?? region,
        active: new Map(),
        former: new Map(),
        staff: new Map(),
        timelinePlayers: new Set(),
        activeYears: new Set(),
        hasPresent: false,
        aliases: new Set(),
      };
      teams.set(key, t);
    }
    if (!t.region && region) t.region = region;
    if (clean && normalizeTeamText(clean) !== normalizeTeamText(t.displayName)) {
      t.aliases.add(clean);
    }
    return t;
  }

  function addMember(bucket: Map<string, string>, displayName: string) {
    const pk = canonicalPlayerKey(displayName);
    if (!pk) return;
    if (!bucket.has(pk)) bucket.set(pk, displayName);
  }

  const currentYear = new Date().getUTCFullYear();
  function touchYears(t: MutableTeam, startMs: number, endMs: number, isPresent: boolean) {
    const sy = Math.max(2019, new Date(startMs).getUTCFullYear());
    const ey = Math.min(currentYear, isPresent ? currentYear : new Date(endMs).getUTCFullYear());
    t.minYear = t.minYear === undefined ? sy : Math.min(t.minYear, sy);
    t.maxYear = t.maxYear === undefined ? ey : Math.max(t.maxYear, ey);
    for (let y = sy; y <= ey; y += 1) {
      t.activeYears.add(y);
    }
    if (isPresent) t.hasPresent = true;
  }

  // 1. Seed all curated archive teams
  for (const prof of Object.values(TEAM_ARCHIVE_PROFILES)) {
    const t = ensureTeam(prof.displayName, prof.region);
    if (t && prof.renames) {
      for (const r of prof.renames) {
        const parsed = parseCareerPeriod(r.period);
        if (parsed) touchYears(t, parsed.startMs, parsed.endMs, parsed.isPresent);
      }
    }
    if (t && prof.honors) {
      for (const h of prof.honors) {
        h.roster?.forEach((m) => addMember(t.former, m));
      }
    }
  }

  const isoDate = (s?: string) => (s ? (s.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? '') : '');
  const fresherWikiTeamByPlayer = new Map<string, { team: string; key: string; date: string; former: boolean }>();
  for (const entry of wikiPlayers) {
    const rawTeam = entry.team ? cleanTeamDisplayName(entry.team) : '';
    if (!rawTeam || isNonTeamStatus(rawTeam)) continue;
    const pk = canonicalPlayerKey(entry.name);
    const key = resolveKey(rawTeam);
    const date = isoDate(entry.lastUpdated);
    if (!pk || !key) continue;
    const prev = fresherWikiTeamByPlayer.get(pk);
    if (!prev || (date && (!prev.date || date > prev.date))) {
      fresherWikiTeamByPlayer.set(pk, { team: rawTeam, key, date, former: Boolean(entry.former) });
    }
  }

  // 2. Curated players (current team + full teamHistory)
  const playerCurrentKey = new Map<string, string>();
  for (const p of curatedPlayers) {
    const pk = canonicalPlayerKey(p.name);
    const curTeam = p.bio?.team ? cleanTeamDisplayName(p.bio.team) : '';
    const curKey = curTeam && !isNonTeamStatus(curTeam) ? resolveKey(curTeam) : '';
    const wikiLatest = fresherWikiTeamByPlayer.get(pk);
    const curatedDate = isoDate(p.verifiedDate);
    const wikiSupersedesCurated = Boolean(
      wikiLatest &&
      !wikiLatest.former &&
      wikiLatest.date &&
      curatedDate &&
      wikiLatest.date > curatedDate &&
      wikiLatest.key !== curKey,
    );
    const effectiveCurKey = wikiSupersedesCurated ? wikiLatest!.key : curKey;
    const effectiveCurTeam = wikiSupersedesCurated ? wikiLatest!.team : curTeam;
    const isSubOrInactive = !wikiSupersedesCurated && (p.bio?.status?.toLowerCase() === 'substitute' ||
      (p.bio?.teamHistory ?? []).some(
        (h) => curKey && resolveKey(h.team) === curKey && /present/i.test(h.period) && detectRoleTone(h.note, true) === 'sub'
      ));
    if (effectiveCurKey) {
      playerCurrentKey.set(pk, effectiveCurKey);
      const t = ensureTeam(effectiveCurTeam, p.region);
      if (t) {
        if (isSubOrInactive) {
          addMember(t.staff, p.name);
        } else {
          addMember(t.active, p.name);
          t.hasPresent = true;
        }
      }
    }
    if (wikiSupersedesCurated && curKey) {
      const oldTeam = ensureTeam(curTeam, p.region);
      if (oldTeam) addMember(oldTeam.former, p.name);
    }
    for (const h of p.bio?.teamHistory ?? []) {
      const t = ensureTeam(h.team, p.region);
      if (!t) continue;
      const parsed = parseCareerPeriod(h.period);
      if (parsed) {
        t.timelinePlayers.add(pk);
        touchYears(t, parsed.startMs, parsed.endMs, parsed.isPresent);
      }
      const tone = detectRoleTone(h.note, parsed?.isPresent ?? false);
      if (wikiSupersedesCurated && t.key !== effectiveCurKey) {
        addMember(t.former, p.name);
      } else if (tone === 'staff' || (tone === 'sub' && parsed?.isPresent)) {
        addMember(t.staff, p.name);
      } else if (parsed?.isPresent || (effectiveCurKey === t.key && !isSubOrInactive)) {
        addMember(t.active, p.name);
      } else {
        addMember(t.former, p.name);
      }
    }
  }

  // 3. Liquipedia players (current team tags)
  for (const entry of wikiPlayers) {
    const rawTeam = entry.team ? cleanTeamDisplayName(entry.team) : '';
    if (!rawTeam || isNonTeamStatus(rawTeam)) continue;
    const t = ensureTeam(rawTeam, entry.region);
    if (!t) continue;
    const pk = canonicalPlayerKey(entry.name);
    const resolvedCur = playerCurrentKey.get(pk);
    if (entry.former || (resolvedCur && resolvedCur !== t.key)) {
      addMember(t.former, entry.name);
    } else {
      addMember(t.active, entry.name);
    }
  }

  // Reconcile overlapping active/former sets cleanly by canonical player key
  return Array.from(teams.values())
    .map((t) => {
      const archive = TEAM_ARCHIVE_PROFILES[t.key];
      const allowedKeys = new Set([t.key, ...(archive?.lineageKeys ?? [])]);
      // Move any member whose official ALGS transaction dropped/transferred them out of active
      for (const [pk, name] of Array.from(t.active.entries())) {
        const officialStatus = getOfficialPlayerMoveOnTeam([pk, name, ...name.split(/[·|/]/g)], allowedKeys, resolveKey);
        const onTeamStamp = officialStatus.latestOnTeam?.resolvedAt || officialStatus.latestOnTeam?.date || '';
        const addStamp = officialStatus.latestOverallAdd?.resolvedAt || officialStatus.latestOverallAdd?.date || '';
        const droppedFromTeam = officialStatus.latestOnTeam?.action === 'drop';
        const addedElsewhereAfter =
          officialStatus.latestOverallAdd &&
          !allowedKeys.has(resolveKey(officialStatus.latestOverallAdd.teamName)) &&
          addStamp > onTeamStamp &&
          Boolean(onTeamStamp);
        if (droppedFromTeam || addedElsewhereAfter) {
          t.active.delete(pk);
          t.former.set(pk, name);
        }
      }
      const activeArr = Array.from(t.active.values());
      const staffArr = Array.from(t.staff.entries())
        .filter(([pk]) => !t.active.has(pk))
        .map(([, name]) => name);
      const formerArr = Array.from(t.former.entries())
        .filter(([pk]) => !t.active.has(pk) && !t.staff.has(pk))
        .map(([, name]) => name);
      const allCount = activeArr.length + staffArr.length + formerArr.length;
      const official = getOfficialTeamActivity([
        t.displayName,
        t.key,
        ...(archive?.lineageKeys ?? []),
        ...t.aliases,
      ]);
      return {
        key: t.key,
        displayName: archive?.displayName ?? t.displayName,
        region: archive?.region ?? t.region,
        logoPath: getTeamLogoPath(archive?.displayName ?? t.displayName) || getTeamLogoPath(t.key),
        photoUrl: archive?.photoUrl,
        isChampion: Boolean(archive?.isChampion),
        hasRenames: Boolean((archive?.renames && archive.renames.length > 1) || official.renames.length > 0),
        honorsCount: archive?.honors?.length ?? 0,
        activeMembers: activeArr,
        formerMembers: formerArr,
        staffMembers: staffArr,
        totalMembers: allCount,
        timelineCount: t.timelinePlayers.size,
        firstYear: t.minYear,
        latestYear: t.maxYear,
        activeYears: Array.from(t.activeYears).sort((a, b) => a - b),
        hasPresent: t.hasPresent,
        aliases: Array.from(t.aliases),
      };
    })
    .filter((t) => t.totalMembers > 0 || t.isChampion)
    .sort(
      (a, b) =>
        Number(b.isChampion) - Number(a.isChampion) ||
        b.timelineCount - a.timelineCount ||
        b.totalMembers - a.totalMembers ||
        a.displayName.localeCompare(b.displayName)
    );
}
