import { loadLiquipediaDb, type LiquipediaPlayerEntry } from './liquipediaPlayers';
import { BUILTIN_PLAYER_PRESETS, type PlayerPresetProfile, type TeamHistoryItem } from './playerPresets';
import { getTeamLogoPath } from './teamLogos';
import { getOfficialPlayerMoveOnTeam, hasOfficialTeamRename } from './algsTransactions';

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

export type TeamLineageKind = 'same_roster_rename' | 'collab_tag' | 'tag_swap';

export interface TeamLineageRule {
  /** Normalized canonical key of the related org tag */
  key: string;
  kind: TeamLineageKind;
  /** Exact period window where this relationship applies, e.g. '2025-05-01 – 2025-09-05' */
  period: string;
  note?: string;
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
  /** Additional normalized keys treated as the same lineage unconditionally (pure same-roster renames only) */
  lineageKeys?: string[];
  /** Date-scoped cross-org collab / rename / tag-swap rules (never leak Pro/CC across unrelated rosters) */
  lineageRules?: TeamLineageRule[];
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
  gzwol: 'wolvesesports',
  guangzhouwolves: 'wolvesesports',
  vkg: 'vkgaming',
  mdyw: 'mdywhite',
  mdyb: 'mdyblack',
  tec: 'titanesportsclub',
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
  gengcitadel: 'gengesports',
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
  ct: 'crazythieves',
  fnc: 'fnatic',
  lg: 'luminositygaming',
  c9: 'cloud9',
  mst: 'moist',
  fur: 'furiaesports',
  furia: 'furiaesports',
  '100t': '100thieves',
  stal: 'stallions',
  nrg: 'nrg',
  pv: 'parivision',
  pvs: 'parivision',
  vp: 'virtuspro',
  gk: 'geekayesports',
  gonext: 'gonextesports',
  navi: 'natusvincere',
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
      { name: 'MDY White', period: '2021 – 2024-07', note: '独立战队（与 VK Gaming 非同一战队）' },
      { name: 'LGD Gaming', period: '2024-07 – 2024-09', note: '2024 EWC 期间 LGD 冠名 MDY White（2024-09-04 Battlefy 恢复 MDYW）' },
      { name: 'MDY White', period: '2024-09 – Present', note: '恢复 MDY White' },
    ],
    lineageKeys: ['mdywhite'],
    lineageRules: [
      { key: 'lgdgaming', kind: 'collab_tag', period: '2024-07-01 – 2024-09-04', note: '2024 EWC 期间 LGD 冠名 MDY White 班底' },
    ],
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
      { event: 'ALGS 2023 Championship (伯明翰)', result: '第 7 名 (#7) · CN 历史突破', prize: '$80,000', roster: ['Roieee', '3Mz', 'Pite'] },
    ],
    renames: [
      { name: 'DreamFire', period: '2019-05 – 2023-01', note: '建队' },
      { name: 'Mountain Sea Gaming', period: '2023-01', note: '短暂更名' },
      { name: 'DreamFire', period: '2023-01 – 2025-05', note: '恢复队名' },
      { name: 'EDward Gaming', period: '2025-05 – 2025-08', note: '2025-05-16 EDG 官宣冠名打 EWC，2025-08-20 恢复 DreamFire（同一支班底）' },
      { name: 'DreamFire', period: '2025-08 – 2026-04', note: '恢复 DreamFire' },
      { name: 'Weibo Gaming', period: '2026-04 – 2026-07', note: '2026-04-06 WBG 冠名期（7 月底 Split 2 PLQ 保级失败；独立于 2024 wonton dumpling 与 2025 KillDevil）' },
      { name: 'DreamFire', period: '2026-08 – Present', note: '2026-08 与 GoaT 仅发生队标切换（8/31 改回 GoaT），不转移 Pro/CC 资格；2026-11 重组出战亚太南 LCQ（3Mz / Caigou / Sid0o，教练 XinHai）' },
    ],
    lineageKeys: ['dreamfire', 'mountainseagaming'],
    lineageRules: [
      { key: 'mountainseagaming', kind: 'same_roster_rename', period: '2023-01-01 – 2023-01-31', note: '原班底短暂更名' },
      { key: 'edwardgaming', kind: 'collab_tag', period: '2025-05-10 – 2025-08-25', note: '2025 EDG 冠名期（同一支 DreamFire 班底，独立于 2026 MeiDuiYaoBYD）' },
      { key: 'weibogaming', kind: 'collab_tag', period: '2026-04-01 – 2026-08-05', note: '2026 WBG 冠名期（同一支 DreamFire 班底，独立于 2024 wonton dumpling 与 2025 KillDevil）' },
      { key: 'goat', kind: 'tag_swap', period: '2026-08-07 – 2026-11-30', note: '仅队标互换，Pro/CC 资格跟着选手班底走，不合并血脉' },
    ],
  },
  edwardgaming: {
    key: 'edwardgaming',
    displayName: 'EDward Gaming',
    region: 'APAC-S / CN',
    photoUrl: 'team_photos/dreamfire.webp',
    photoCaption: '2025 EWC 冠名 DreamFire 班底；2026 年改冠名 MDY Black / MeiDuiYaoBYD 班底（后更名 SaWeiQi）',
    photoPosition: '50% 26%',
    renames: [
      { name: 'EDward Gaming (冠名 DreamFire)', period: '2025-05 – 2025-08', note: '2025-05-16 官宣冠名，2025-08-20 恢复 DreamFire（班底归属 DreamFire）' },
      { name: 'EDward Gaming (冠名 MDY Black / MeiDuiYaoBYD)', period: '2026-03 – 2026-07', note: '2026-03-26 签约 / 04-02 官宣，冠名另一支独立阵容（2026-08-14 更名 SaWeiQi）' },
    ],
    lineageKeys: ['edwardgaming'],
    lineageRules: [
      { key: 'meiduiyaobyd', kind: 'collab_tag', period: '2026-03-20 – 2026-08-05', note: '2026 冠名 MeiDuiYaoBYD 班底（2026-08-14 更名 SaWeiQi）' },
      { key: 'mdyblack', kind: 'collab_tag', period: '2026-03-20 – 2026-08-05', note: '2026-04-02 官宣冠名 MDY Black / MeiDuiYaoBYD 班底（2026-08-14 更名 SaWeiQi）' },
    ],
  },
  wolvesesports: {
    key: 'wolvesesports',
    displayName: 'Wolves Esports',
    region: 'APAC-S / CN',
    honors: [
      { event: 'ALGS 2025 Midseason Playoffs (EWC 利雅得)', result: '第 5 名 (#5)', prize: '$125,000' },
      { event: 'ALGS 2026 Split 1 & Split 2 Playoffs (巴黎 / 拉斯维加斯)', result: '连续两届世界赛第 7 名 (#7)', prize: '$80,000 × 2' },
    ],
    renames: [
      { name: 'SaWeiQi E-sport', period: '2023-02 – 2024-09', note: '老 SWQ 原班底' },
      { name: 'DaBing SaWeiQi', period: '2025-02 – 2025-05', note: '2025-02-08 复出征战 Year 5 Pro League（狼队签约前）' },
      { name: 'Wolves / Wolves Esports', period: '2025-05 – 2026-11', note: '2025-05-20 狼队正式签下原 SWQ 班底（同一支队伍）' },
      { name: 'GuangZhou Wolves', period: '2026-11 – Present', note: '2026-11-27 落地广州市白云区，以广州狼队身份出征 ALGS' },
    ],
    lineageKeys: ['wolvesesports', 'wolves', 'guangzhouwolves', 'dabingsaweiqi'],
    lineageRules: [
      { key: 'saweiqiesport', kind: 'collab_tag', period: '2023-02-01 – 2024-09-30', note: '老 SWQ 原班底（狼队冠名前）' },
      { key: 'saweiqi', kind: 'collab_tag', period: '2023-02-01 – 2025-05-25', note: '老 SWQ 原班底（独立于 2026-08-14 MeiDuiYaoBYD 更名的 SaWeiQi）' },
      { key: 'swq', kind: 'collab_tag', period: '2023-02-01 – 2025-05-25', note: '老 SWQ 简称（仅限 2025-05 狼队签约前，绝不合并 2026-08 新 SWQ）' },
      { key: 'dabingsaweiqi', kind: 'collab_tag', period: '2025-02-01 – 2025-05-25', note: '狼队冠名前身' },
      { key: 'swqesports', kind: 'collab_tag', period: '2023-02-01 – 2025-05-25', note: '老 SWQ 原班底' },
    ],
  },
  titanesportsclub: {
    key: 'titanesportsclub',
    displayName: 'Titan Esports Club (TEC)',
    region: 'APAC-S / CN',
    renames: [
      { name: 'Remarkable Team (RT)', period: '2025 – 2026-04', note: '体坛签约前班底' },
      { name: 'Titan Esports Club (TEC)', period: '2026-04 – Present', note: '2026-04-04 签约 RT；2026-08-18 成立青训队 TEC Academy' },
    ],
    lineageKeys: ['titanesportsclub', 'tec'],
    lineageRules: [
      { key: 'remarkableteam', kind: 'collab_tag', period: '2025-01-01 – 2026-04-10', note: 'TEC 签约前原班底' },
      { key: 'rt', kind: 'collab_tag', period: '2025-01-01 – 2026-04-10', note: 'TEC 签约前简称' },
    ],
  },
  pxx: {
    key: 'pxx',
    displayName: 'PXX',
    region: 'APAC-S / CN',
    renames: [
      { name: 'XNY', period: '2024 – 2026-03', note: '更名前队名' },
      { name: 'PXX', period: '2026-03 – Present', note: '2026-03-21 更名 PXX（第二批名额申请新队，晋级 ALGS 2027 札幌冠军赛）' },
    ],
    lineageKeys: ['pxx'],
    lineageRules: [
      { key: 'xny', kind: 'same_roster_rename', period: '2026-01-01 – 2026-03-25', note: '2026-03-21 更名 PXX' },
    ],
  },
  gengesports: {
    key: 'gengesports',
    displayName: 'Gen.G Esports',
    region: 'APAC-S',
    renames: [
      { name: 'Green Stego', period: '2024 – 2025-05', note: 'Gen.G 签约前班底' },
      { name: 'Gen.G Esports', period: '2025-05 – 2026-10', note: '2025-05-31 签下 Green Stego，并续约至 2028 年' },
      { name: 'Gen.G Citadel', period: '2026-10 – Present', note: '2026-10-22 联合冠名 Gen.G Citadel' },
    ],
    lineageKeys: ['gengesports', 'gengcitadel'],
    lineageRules: [
      { key: 'greenstego', kind: 'collab_tag', period: '2024-01-01 – 2025-06-05', note: 'Gen.G 签约前班底' },
    ],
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
      { name: 'DarkZero Esports', period: '2022-06 – 2025-12', note: '收购并转战 NA（2025-12-20 收购 NRG 后俱乐部品牌更名为 NRG）' },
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
      { event: 'ALGS 2026 Split 2 Playoffs (拉斯维加斯)', result: '世界冠军', prize: '$600,000', roster: ['Zer0', 'Sikezz', 'Panic'] },
    ],
    renames: [
      { name: 'Team Liquid', period: '2019 – 2022', note: '初代分部' },
      { name: 'Team Liquid Alienware', period: '2024 – Present', note: '回归并联合冠名（2025-11-06 签下 ZZ 班底；2026-02-20 Panic 加入夺拉斯维加斯冠军）' },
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
      { event: 'ALGS 2026 Split 1 Playoffs (EWC 巴黎)', result: '世界冠军', prize: '$600,000', roster: ['Peace', 'Yulariman', 'Xtsuvi'] },
    ],
    renames: [
      { name: 'GHS Professional', period: '2024 – 2025-01', note: '前身阵容' },
      { name: 'GHS BOOM', period: '2025-01 – 2025-06', note: '改名前班底' },
      { name: 'UNLIMIT', period: '2025-06 – Present', note: '2025-06-13 正式更名 UNLIMIT' },
    ],
    lineageKeys: ['unlimit', 'ghsprofessional', 'ghsboom'],
  },
  sentinels: {
    key: 'sentinels',
    displayName: 'Sentinels',
    region: 'Americas',
    isChampion: true,
    honors: [
      { event: 'ALGS Year 5 Championship (2026 札幌)', result: '世界冠军（Oblivion 时期）', prize: '$600,000', roster: ['Monsoon', 'FunFPS', 'Blinkzr'] },
    ],
    renames: [
      { name: 'Oblivion', period: '2025-08 – 2026-04', note: '无赞助 LCQ 黑马夺得 ALGS Year 5 札幌世界冠军' },
      { name: 'Sentinels', period: '2026-04 – Present', note: '2026-04-22 签下 Oblivion 冠军班底' },
    ],
    lineageKeys: ['sentinels'],
    lineageRules: [
      { key: 'oblivion', kind: 'collab_tag', period: '2025-08-01 – 2026-04-25', note: 'Year 5 札幌冠军班底于 2026-04-22 签约 Sentinels' },
    ],
  },
  gonextesports: {
    key: 'gonextesports',
    displayName: 'GoNext Esports',
    region: 'EMEA',
    isChampion: true,
    honors: [
      { event: 'ALGS Year 4 Championship (2025 札幌)', result: '世界冠军（EMEA 首个 ALGS 线下冠军）', prize: '$600,000', roster: ['Uxako', 'Hiarka', 'zhidan'] },
    ],
    renames: [
      { name: '2R1C', period: '2024 – 2024-10', note: '签约前无赞助班底' },
      { name: 'GoNext Esports', period: '2024-10 – 2025-04', note: '2024-10-05 签下 2R1C 夺札幌冠军；2025-04-06 合约到期后原班底转签 NAVI' },
    ],
    lineageKeys: ['gonextesports'],
  },
  crazythieves: {
    key: 'crazythieves',
    displayName: 'Crazy Thieves',
    region: 'Americas / JP',
    renames: [
      { name: '100 Thieves', period: '2024-12 – 2026-01', note: '100T 原班底' },
      { name: 'Crazy Thieves', period: '2026-01 – Present', note: '2026-01-07 由 100 Thieves 与 Crazy Raccoon 联合冠名' },
    ],
    lineageKeys: ['crazythieves'],
  },
  parivision: {
    key: 'parivision',
    displayName: 'PARIVISION',
    region: 'EMEA',
    renames: [
      { name: 'BANDITS', period: '2026 – 2026-10', note: 'ALGS 2026 Split 2 EMEA 常规赛第 4 名' },
      { name: 'PARIVISION', period: '2026-10 – Present', note: '2026-10-17 签下 BANDITS 班底' },
    ],
    lineageKeys: ['parivision'],
    lineageRules: [
      { key: 'bandits', kind: 'collab_tag', period: '2026-01-01 – 2026-10-20', note: '2026-10-17 签约 PARIVISION' },
    ],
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

interface IndexedLineageRule {
  primaryKey: string;
  period: string;
  parsed: { startMs: number; endMs: number; isPresent: boolean } | null;
}

let cachedLineageIndexes:
  | {
      lineageKeyToPrimary: Map<string, string>;
      rulesByKey: Map<string, IndexedLineageRule[]>;
    }
  | undefined;

function getLineageIndexes() {
  if (cachedLineageIndexes) return cachedLineageIndexes;
  const lineageKeyToPrimary = new Map<string, string>();
  const rulesByKey = new Map<string, IndexedLineageRule[]>();
  for (const [primaryKey, prof] of Object.entries(TEAM_ARCHIVE_PROFILES)) {
    for (const lk of prof.lineageKeys ?? []) {
      if (!lineageKeyToPrimary.has(lk)) lineageKeyToPrimary.set(lk, primaryKey);
    }
    for (const rule of prof.lineageRules ?? []) {
      if (rule.kind === 'tag_swap') continue;
      const item: IndexedLineageRule = {
        primaryKey,
        period: rule.period,
        parsed: parseCareerPeriod(rule.period),
      };
      const list = rulesByKey.get(rule.key);
      if (list) list.push(item);
      else rulesByKey.set(rule.key, [item]);
    }
  }
  cachedLineageIndexes = { lineageKeyToPrimary, rulesByKey };
  return cachedLineageIndexes;
}

/**
 * Resolves a team tag to its roster-continuous primary key within an optional date window.
 * Cross-org collabs only merge inside their exact verified date window; pure tag swaps NEVER merge.
 */
export function resolveScopedTeamKey(rawName: string, period?: string): string {
  const clean = cleanTeamDisplayName(rawName);
  const key = canonicalTeamKey(clean);
  if (!key) return '';

  const { lineageKeyToPrimary, rulesByKey } = getLineageIndexes();
  if (period) {
    const rules = rulesByKey.get(key);
    if (rules) {
      const parsed = parseCareerPeriod(period);
      if (parsed) {
        for (const rule of rules) {
          const ruleRange = rule.parsed && !rule.parsed.isPresent ? rule.parsed : parseCareerPeriod(rule.period);
          if (ruleRange && Math.min(parsed.endMs, ruleRange.endMs) >= Math.max(parsed.startMs, ruleRange.startMs)) {
            return rule.primaryKey;
          }
        }
      }
    }
  }

  if (TEAM_ARCHIVE_PROFILES[key]) return key;
  return lineageKeyToPrimary.get(key) ?? key;
}

export function matchesTeamLineage(stintTeam: string, stintPeriod: string, targetTeamKey: string): boolean {
  const rawKey = canonicalTeamKey(stintTeam);
  if (!rawKey) return false;
  const resolved = resolveScopedTeamKey(stintTeam, stintPeriod);
  if (resolved === targetTeamKey) return true;
  if (rawKey === targetTeamKey) return true;
  const prof = TEAM_ARCHIVE_PROFILES[targetTeamKey];
  if (prof?.lineageKeys?.includes(rawKey)) return true;
  return false;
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
  if (s === 'substitute' || s === 'sub') return '替补';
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

const normPlayerText = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function canonicalPlayerKey(name: string): string {
  const map = getPlayerAliasMap();
  const full = normPlayerText(name);
  if (map.has(full)) return map.get(full)!;
  if (/[·|/]/.test(name)) {
    const head = normPlayerText(name.split(/[·|/]/)[0] || '');
    if (head && map.has(head)) return map.get(head)!;
    return head || full;
  }
  return full;
}

// Index immutable bundled presets once. Custom presets keep their original precedence.
const normalizeAlias = (value: string) =>
  value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function presetKeys(p: PlayerPresetProfile) {
  return [
    p.id, canonicalPlayerKey(p.name), normalizeAlias(p.id), normalizeAlias(extractLpSlug(p.links?.liquipedia)),
    ...(p.algsAliases ?? []).map(normalizeAlias),
    ...(p.bio?.alternateIds ?? []).filter((name) => name.length >= 2).map(normalizeAlias),
  ];
}

let presetIndex: Map<string, number> | undefined;

export function findCuratedPresetForWiki(
  entry: { id?: string; name: string; wikiTitle?: string; sourceUrl?: string },
  extraPresets?: typeof BUILTIN_PLAYER_PRESETS,
) {
  const keys = new Set([
    canonicalPlayerKey(entry.name), canonicalPlayerKey(entry.wikiTitle || ''),
    normalizeAlias(entry.name), normalizeAlias(entry.id || ''), normalizeAlias(entry.wikiTitle || ''),
    normalizeAlias(extractLpSlug(entry.sourceUrl)),
  ].filter(Boolean));
  const custom = extraPresets?.find((p) => presetKeys(p).some((key) => keys.has(key)));
  if (custom) return custom;

  if (!presetIndex) {
    const index = new Map<string, number>();
    BUILTIN_PLAYER_PRESETS.forEach((p, i) => {
      for (const key of presetKeys(p)) {
        if (key && !index.has(key)) index.set(key, i);
      }
    });
    presetIndex = index;
  }
  // Match Array.find even if the name and slug identify different records.
  let first = BUILTIN_PLAYER_PRESETS.length;
  for (const key of keys) first = Math.min(first, presetIndex.get(key) ?? first);
  return first < BUILTIN_PLAYER_PRESETS.length ? BUILTIN_PLAYER_PRESETS[first] : undefined;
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
    const key = resolveScopedTeamKey(cleanName, h.period);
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
  const byPlayer = new Map<string, { name: string; avatarUrl?: string; region?: string; stints: CareerStintBar[] }>();

  function collect(
    name: string,
    history: TeamHistoryItem[] | undefined,
    meta: { avatarUrl?: string; region?: string }
  ) {
    if (!history || history.length === 0) return;
    const matched = history.filter((h) => !isNonTeamStatus(h.team) && matchesTeamLineage(h.team, h.period, key));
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
    normalizedDisplayName: string;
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

  function resolveKey(rawName: string, period?: string): string {
    return resolveScopedTeamKey(rawName, period);
  }

  function ensureTeam(rawName: string, region?: string, period?: string, preResolvedKey?: string): MutableTeam | null {
    const clean = cleanTeamDisplayName(rawName);
    if (isNonTeamStatus(clean)) return null;
    const key = preResolvedKey ?? resolveKey(clean, period);
    if (!key) return null;
    let t = teams.get(key);
    if (!t) {
      const archive = TEAM_ARCHIVE_PROFILES[key];
      const displayName = archive?.displayName ?? clean;
      t = {
        key,
        displayName,
        normalizedDisplayName: normalizeTeamText(displayName),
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
    if (clean && normalizeTeamText(clean) !== t.normalizedDisplayName) {
      t.aliases.add(clean);
    }
    return t;
  }

  function addMember(bucket: Map<string, string>, displayName: string, preResolvedPk?: string) {
    const pk = preResolvedPk ?? canonicalPlayerKey(displayName);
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
  const parsedWikiEntries: Array<{ entry: LiquipediaPlayerEntry; rawTeam: string; key: string; pk: string }> = [];
  for (const entry of wikiPlayers) {
    const rawTeam = entry.team ? cleanTeamDisplayName(entry.team) : '';
    if (!rawTeam || isNonTeamStatus(rawTeam)) continue;
    const key = resolveKey(rawTeam);
    if (!key) continue;
    const pk = canonicalPlayerKey(entry.name);
    parsedWikiEntries.push({ entry, rawTeam, key, pk });
    if (!pk) continue;
    const date = isoDate(entry.lastUpdated);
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
      const t = ensureTeam(effectiveCurTeam, p.region, undefined, effectiveCurKey);
      if (t) {
        if (isSubOrInactive) {
          addMember(t.staff, p.name, pk);
        } else {
          addMember(t.active, p.name, pk);
          t.hasPresent = true;
        }
      }
    }
    if (wikiSupersedesCurated && curKey) {
      const oldTeam = ensureTeam(curTeam, p.region, undefined, curKey);
      if (oldTeam) addMember(oldTeam.former, p.name, pk);
    }
    for (const h of p.bio?.teamHistory ?? []) {
      const t = ensureTeam(h.team, p.region, h.period);
      if (!t) continue;
      const parsed = parseCareerPeriod(h.period);
      if (parsed) {
        t.timelinePlayers.add(pk);
        touchYears(t, parsed.startMs, parsed.endMs, parsed.isPresent);
      }
      const tone = detectRoleTone(h.note, parsed?.isPresent ?? false);
      if (wikiSupersedesCurated && t.key !== effectiveCurKey) {
        addMember(t.former, p.name, pk);
      } else if (tone === 'staff' || (tone === 'sub' && parsed?.isPresent)) {
        addMember(t.staff, p.name, pk);
      } else if (parsed?.isPresent || (effectiveCurKey === t.key && !isSubOrInactive)) {
        addMember(t.active, p.name, pk);
      } else {
        addMember(t.former, p.name, pk);
      }
    }
  }

  // 3. Liquipedia players (current team tags)
  for (const { entry, rawTeam, key, pk } of parsedWikiEntries) {
    const t = ensureTeam(rawTeam, entry.region, undefined, key);
    if (!t) continue;
    const resolvedCur = playerCurrentKey.get(pk);
    if (entry.former || (resolvedCur && resolvedCur !== t.key)) {
      addMember(t.former, entry.name, pk);
    } else {
      addMember(t.active, entry.name, pk);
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
      const hasArchiveRenames = Boolean(archive?.renames && archive.renames.length > 1);
      const hasRenames =
        hasArchiveRenames ||
        hasOfficialTeamRename([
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
        hasRenames,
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
