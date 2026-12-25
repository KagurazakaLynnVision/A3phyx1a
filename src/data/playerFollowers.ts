export interface PlayerFollowerInfo {
  count: number;
  platform: 'B站' | 'Twitch';
  date: string;
}

/**
 * Snapshot of verified public follower counts (2026-12-23).
 * - B站: queried directly from api.bilibili.com/x/relation/stat?vmid=<uid>
 * - Twitch: referenced from public StreamsCharts / TwitchTracker snapshots
 * Players without a verified public count are intentionally omitted (sorted last).
 */
export const PLAYER_FOLLOWERS: Record<string, PlayerFollowerInfo> = {
  // B站 (exact snapshot, 2026-12-23)
  pite174: { count: 977_515, platform: 'B站', date: '2026-12-23' },
  lqdud_laodiao: { count: 347_156, platform: 'B站', date: '2026-12-23' },
  '3mz': { count: 341_848, platform: 'B站', date: '2026-12-23' },
  kasssa_kasha: { count: 295_954, platform: 'B站', date: '2026-12-23' },
  noname: { count: 292_231, platform: 'B站', date: '2026-12-23' },
  dandanshu: { count: 262_430, platform: 'B站', date: '2026-12-23' },
  apex_qq: { count: 248_731, platform: 'B站', date: '2026-12-23' },
  roieee: { count: 157_107, platform: 'B站', date: '2026-12-23' },
  apex_jr: { count: 107_014, platform: 'B站', date: '2026-12-23' },
  gugu_gusenpai: { count: 38_913, platform: 'B站', date: '2026-12-23' },
  xiaokai: { count: 21_876, platform: 'B站', date: '2026-12-23' },
  hinson_xizhuang: { count: 5_856, platform: 'B站', date: '2026-12-23' },

  // Twitch (public tracker snapshot, 2026-12-23)
  iitztimmy: { count: 2_950_000, platform: 'Twitch', date: '2026-12-23' },
  imperialhal: { count: 2_110_000, platform: 'Twitch', date: '2026-12-23' },
  faide: { count: 1_280_000, platform: 'Twitch', date: '2026-12-23' },
  sweetdreams: { count: 823_000, platform: 'Twitch', date: '2026-12-23' },
  hiswattson: { count: 763_000, platform: 'Twitch', date: '2026-12-23' },
  mande: { count: 713_000, platform: 'Twitch', date: '2026-12-23' },
  albralelie: { count: 601_000, platform: 'Twitch', date: '2026-12-23' },
  genburten: { count: 537_000, platform: 'Twitch', date: '2026-12-23' },
  verhulst: { count: 373_000, platform: 'Twitch', date: '2026-12-23' },
  selly: { count: 346_000, platform: 'Twitch', date: '2026-12-23' },
  yukaf: { count: 275_000, platform: 'Twitch', date: '2026-12-23' },
  ras: { count: 253_599, platform: 'Twitch', date: '2026-12-23' },
  zer0: { count: 120_085, platform: 'Twitch', date: '2026-12-23' },
};

export function formatFollowers(count: number): string {
  if (count >= 10_000) {
    return `${(count / 10_000).toFixed(1)}万`;
  }
  return count.toLocaleString('en-US');
}

const NAME_ALIAS_KEYS: Record<string, string> = {
  '3mz': '3mz',
  pite: 'pite174',
  pite174: 'pite174',
  roieee: 'roieee',
  lqdud: 'lqdud_laodiao',
  xiaokai: 'xiaokai',
  kasssa: 'kasssa_kasha',
  gugu: 'gugu_gusenpai',
  bjjs_012: 'dandanshu',
  hinson: 'hinson_xizhuang',
  iitztimmy: 'iitztimmy',
  imperialhal: 'imperialhal',
  faide: 'faide',
  sweetdreams: 'sweetdreams',
  hiswattson: 'hiswattson',
  mande: 'mande',
  albralelie: 'albralelie',
  genburten: 'genburten',
  verhulst: 'verhulst',
  selly: 'selly',
  yukaf: 'yukaf',
  ras: 'ras',
  zer0: 'zer0',
};

export function getPlayerFollowerInfo(id: string, name?: string): PlayerFollowerInfo | undefined {
  if (PLAYER_FOLLOWERS[id]) return PLAYER_FOLLOWERS[id];
  const lowerId = id.toLowerCase();
  if (PLAYER_FOLLOWERS[lowerId]) return PLAYER_FOLLOWERS[lowerId];
  const aliasFromId = NAME_ALIAS_KEYS[lowerId];
  if (aliasFromId && PLAYER_FOLLOWERS[aliasFromId]) return PLAYER_FOLLOWERS[aliasFromId];
  if (name) {
    const clean = name.split('·')[0].trim().toLowerCase();
    const aliasFromName = NAME_ALIAS_KEYS[clean];
    if (aliasFromName && PLAYER_FOLLOWERS[aliasFromName]) return PLAYER_FOLLOWERS[aliasFromName];
    if (PLAYER_FOLLOWERS[clean]) return PLAYER_FOLLOWERS[clean];
  }
  return undefined;
}

/**
 * Compare two follower records:
 * - 'cn': Domestic (Bilibili) first sorted high->low, then global (Twitch) high->low, then unknown.
 * - 'global': Combined raw count high->low across platforms, then unknown.
 */
export function compareByFollowers(
  a: PlayerFollowerInfo | undefined,
  b: PlayerFollowerInfo | undefined,
  scope: 'cn' | 'global',
): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  if (scope === 'cn') {
    const aCn = a.platform === 'B站' ? 1 : 0;
    const bCn = b.platform === 'B站' ? 1 : 0;
    if (aCn !== bCn) return bCn - aCn;
  }
  return b.count - a.count;
}
