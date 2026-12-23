import { loadLiquipediaDb } from './liquipediaPlayers';
import { BUILTIN_PLAYER_PRESETS } from './playerPresets';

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
  isChampion?: boolean;
  honors?: TeamHonorEntry[];
  renames?: TeamRenameStep[];
  /** Additional normalized keys treated as the same lineage for timeline aggregation */
  lineageKeys?: string[];
}

export interface TimelineStint {
  team: string;
  period: string;
  startMs: number;
  endMs: number;
  isPresent: boolean;
  note?: string;
  roleTone: 'active' | 'former' | 'staff' | 'sub';
}

export interface PlayerTimelineRow {
  playerName: string;
  avatarUrl?: string;
  photoUrl?: string;
  region?: string;
  stints: TimelineStint[];
  firstStartMs: number;
  latestEndMs: number;
  isActive: boolean;
}

export interface TeamTimelineModel {
  rows: PlayerTimelineRow[];
  minMs: number;
  maxMs: number;
  years: number[];
}

export const TEAM_ALIASES: Record<string, string> = {
  wol: 'wolvesesports',
  vkg: 'vkgaming',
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
};

export function normalizeTeamText(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

export function canonicalTeamKey(team = '') {
  const key = normalizeTeamText(team.normalize('NFKC').replace(/\([^()]*\)/g, ''));
  return TEAM_ALIASES[key] ?? key;
}

export const TEAM_ARCHIVE_PROFILES: Record<string, TeamArchiveProfile> = {
  vkgaming: {
    key: 'vkgaming',
    displayName: 'VK Gaming',
    region: 'APAC-S / CN',
    photoUrl: 'team_photos/vkgaming.webp',
    photoCaption: 'VK Gaming 夺得 ALGS 2025 Midseason Playoffs (EWC 利雅得) 世界冠军现场',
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
      { name: 'MDY White', period: '2023 – 2024', note: '前身班底' },
      { name: 'VK Gaming', period: '2024 – Present', note: '现用队名' },
    ],
    lineageKeys: ['vkgaming', 'mdywhite'],
  },
  dreamfire: {
    key: 'dreamfire',
    displayName: 'DreamFire',
    region: 'APAC-S / CN',
    photoUrl: 'team_photos/dreamfire.webp',
    photoCaption: 'DreamFire 出征 ALGS 伯明翰锦标赛全队现场合照',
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

function parseDatePart(raw: string, isEnd: boolean): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/present|now|至今/i.test(s)) return Date.now();
  const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (ymd) return Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
  const ym = s.match(/^(\d{4})-(\d{1,2})$/);
  if (ym) return Date.UTC(Number(ym[1]), Number(ym[2]) - 1, isEnd ? 28 : 1);
  const y = s.match(/^(\d{4})$/);
  if (y) return Date.UTC(Number(y[1]), isEnd ? 11 : 0, isEnd ? 31 : 1);
  return null;
}

function parsePeriod(period: string): { startMs: number; endMs: number; isPresent: boolean } | null {
  const parts = period.split(/\s*[–—-]{1,2}\s*(?=\d{4}|Present|Now|至今)/i);
  if (parts.length < 2) {
    const single = parseDatePart(period, false);
    if (!single) return null;
    return { startMs: single, endMs: single + 30 * 86400_000, isPresent: false };
  }
  const startMs = parseDatePart(parts[0], false);
  const endRaw = parts[parts.length - 1];
  const isPresent = /present|now|至今/i.test(endRaw);
  const endMs = parseDatePart(endRaw, true);
  if (!startMs || !endMs) return null;
  return { startMs, endMs: Math.max(endMs, startMs + 14 * 86400_000), isPresent };
}

function detectRoleTone(note: string | undefined, isPresent: boolean): TimelineStint['roleTone'] {
  if (note && /coach|analyst|manager|streamer|content/i.test(note)) return 'staff';
  if (note && /sub|trial|tryout|loan|stand-in|inactive|bench/i.test(note)) return 'sub';
  return isPresent ? 'active' : 'former';
}

export function buildTeamTimeline(teamName: string): TeamTimelineModel {
  const key = canonicalTeamKey(teamName);
  const profile = TEAM_ARCHIVE_PROFILES[key];
  const allowedKeys = new Set<string>([key, ...(profile?.lineageKeys ?? [])]);

  const byPlayer = new Map<string, PlayerTimelineRow>();

  function collect(
    name: string,
    history: Array<{ period: string; team: string; note?: string }> | undefined,
    meta: { avatarUrl?: string; photoUrl?: string; region?: string }
  ) {
    if (!history || history.length === 0) return;
    const matched = history.filter(h => allowedKeys.has(canonicalTeamKey(h.team)));
    if (matched.length === 0) return;
    const norm = normalizeTeamText(name);
    const existing = byPlayer.get(norm);
    const stints: TimelineStint[] = existing ? [...existing.stints] : [];

    for (const h of matched) {
      const parsed = parsePeriod(h.period);
      if (!parsed) continue;
      if (stints.some(s => Math.abs(s.startMs - parsed.startMs) < 7 * 86400_000 && canonicalTeamKey(s.team) === canonicalTeamKey(h.team))) {
        continue;
      }
      stints.push({
        team: h.team,
        period: h.period,
        startMs: parsed.startMs,
        endMs: parsed.endMs,
        isPresent: parsed.isPresent,
        note: h.note,
        roleTone: detectRoleTone(h.note, parsed.isPresent),
      });
    }
    if (stints.length === 0) return;
    stints.sort((a, b) => a.startMs - b.startMs);
    byPlayer.set(norm, {
      playerName: existing?.playerName ?? name,
      avatarUrl: existing?.avatarUrl ?? meta.avatarUrl,
      photoUrl: existing?.photoUrl ?? meta.photoUrl,
      region: existing?.region ?? meta.region,
      stints,
      firstStartMs: stints[0].startMs,
      latestEndMs: Math.max(...stints.map(s => s.endMs)),
      isActive: stints.some(s => s.isPresent),
    });
  }

  for (const p of BUILTIN_PLAYER_PRESETS) {
    collect(p.name, p.bio?.teamHistory, {
      avatarUrl: p.avatarUrl,
      photoUrl: p.photoUrl,
      region: p.region,
    });
  }
  for (const entry of loadLiquipediaDb().players) {
    collect(entry.name, entry.bio?.teamHistory, {
      avatarUrl: entry.photoUrl,
      region: entry.region,
    });
  }

  const rows = Array.from(byPlayer.values()).sort(
    (a, b) => a.firstStartMs - b.firstStartMs || b.latestEndMs - a.latestEndMs
  );

  if (rows.length === 0) {
    const now = Date.now();
    return { rows: [], minMs: now, maxMs: now, years: [] };
  }

  const rawMin = Math.min(...rows.map(r => r.firstStartMs));
  const rawMax = Math.max(...rows.map(r => r.latestEndMs));
  const minYear = new Date(rawMin).getUTCFullYear();
  const maxYear = new Date(rawMax).getUTCFullYear();
  const minMs = Date.UTC(minYear, 0, 1);
  const maxMs = Math.max(rawMax, Date.UTC(maxYear, 11, 31));
  const years: number[] = [];
  for (let y = minYear; y <= maxYear; y++) years.push(y);

  return { rows, minMs, maxMs, years };
}
