export interface TrafficCurveSeries {
  id: string;
  name: string;
  color: string;
  playerId?: string;
  values: (number | null)[];
  /** ISO date of each entry in `values`. */
  dates: string[];
  login?: string;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

function parseIsoDateUtc(date: string): number | null {
  const m = ISO_DATE_RE.exec(date);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

function formatIsoDateUtc(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function expandContinuousDailyDates(uniqueSortedDates: string[]): string[] {
  if (uniqueSortedDates.length <= 1) return uniqueSortedDates;
  const parsed = uniqueSortedDates.map(parseIsoDateUtc);
  if (parsed.some(ms => ms === null)) return uniqueSortedDates;
  const start = parsed[0] as number;
  const end = parsed[parsed.length - 1] as number;
  const expanded: string[] = [];
  for (let ms = start; ms <= end; ms += DAY_MS) {
    expanded.push(formatIsoDateUtc(ms));
  }
  return expanded;
}

function toValidPeak(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function mergeDailyPeak(prev: number | null | undefined, next: number | null | undefined): number | null {
  const a = toValidPeak(prev);
  const b = toValidPeak(next);
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

/** Put series on a continuous daily YYYY-MM-DD timeline; missing days stay null and same-day records merge by peak. */
export function alignByDate(rows: TrafficCurveSeries[]) {
  const uniqueSortedDates = Array.from(new Set(rows.flatMap(row => row.dates))).sort();
  const dates = expandContinuousDailyDates(uniqueSortedDates);
  return {
    dates,
    rows: rows.map(row => {
      const byDate = new Map<string, number | null>();
      for (let i = 0; i < row.dates.length; i++) {
        const date = row.dates[i];
        byDate.set(date, mergeDailyPeak(byDate.get(date), row.values[i]));
      }
      return { ...row, dates, values: dates.map(date => byDate.get(date) ?? null) };
    }),
  };
}

export const TRAFFIC_CURVE_DATES = Array.from(
  { length: 27 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`
);

const domestic = [
  {
    id: 'qq', name: 'Apex-QQ', color: '#00b86b', playerId: 'apex_qq',
    values: [14382,22242,15211,13568,11726,10487,14433,13919,14959,15312,15316,12667,13940,10869,13612,13871,16312,16323,13978,12368,15265,15647],
  },
  {
    id: 'kasha', name: '天才美少女卡莎', color: '#ef4444', playerId: 'kasssa_kasha',
    values: [8417,8038,8115,8005,6371,0,0,7508,5803,5372,4554,5934,0,3367,14878,6205,11382,12733,9325,9489,8117,11871],
  },
  {
    id: 'feitianju', name: '飞天狙想要努力变胖', color: '#f59e0b',
    values: [7054,9655,9109,7806,6797,0,0,4969,10451,7898,11966,6483,7463,9280,8250,8917,9369,6194,6036,6320,8004,7071],
  },
  {
    id: 'pite174', name: '皮特174', color: '#3b82f6', playerId: 'pite174',
    values: [6825,5028,3987,4525,3533,4000,5145,3276,4129,4662,4151,4504,4898,5351,6114,9113,7290,6280,7322,4814,3091,4671],
  },
  {
    id: 'dandanshu', name: '蛋蛋鼠的BJ', color: '#8b5cf6', playerId: 'dandanshu',
    values: [1496,1050,0,0,0,0,0,0,3261,1766,1524,1836,2278,2403,1733,2829,1462,1075,2510,2715,2240,2199],
  },
  {
    id: 'tianshu', name: '甜药Jamren', color: '#14b8a6',
    values: [2193,1841,1496,1641,0,0,0,0,2337,1169,1044,1800,4532,3867,3003,2493,3001,2347,2983,3397,0,1094],
  },
  {
    id: 'lqdud', name: '老吊QuQ', color: '#ec4899', playerId: 'lqdud_laodiao',
    values: [0,0,681,499,581,9024,691,339,315,1500,276,333,0,0,0,474,593,4003,389,320,355,192],
  },
  {
    id: '3mz', name: '三明治3Mz', color: '#64748b', playerId: '3mz',
    values: [1090,1293,1132,988,1049,674,962,774,942,930,972,902,941,0,0,0,723,698,749,826,726,0],
  },
];

// Community dataset stops at Dec 22. A zero means no reliable observation.
export const TRAFFIC_CURVE_SERIES: TrafficCurveSeries[] = domestic.map(row => ({
  ...row,
  dates: TRAFFIC_CURVE_DATES.slice(0, row.values.length),
  values: row.values.map(n => n || null),
}));

// SullyGnome /channel/<login>/30/streams, read 2026-12-28. Peak viewers
// grouped by UTC+8 start day (max for multiple streams), through Dec 27.
// These are channel peaks, not the rolling 30-day figures in player_traffic.json.
function twitch(name: string, login: string, color: string, peaks: Record<number, number>): TrafficCurveSeries {
  return { id: 'tw-' + login, name, login, color, dates: TRAFFIC_CURVE_DATES, values: TRAFFIC_CURVE_DATES.map((_, i) => peaks[i+1] ?? null) };
}
export const TWITCH_CURVES = [
  twitch('ImperialHal__', 'imperialhal__', '#8954ea', {
    1:4784,2:5489,5:3607,7:5614,8:25189,9:6490,10:5625,11:5580,14:5706,15:5637,16:5581,17:6521,18:6129,22:4060,
  }),
  twitch('iiTzTimmy', 'iitztimmy', '#ed6723', {
    1:3821,5:2025,10:815,11:2382,13:2339,14:1845,16:2517,17:3361,18:952,19:10061,20:2586,23:3071,24:4884,25:5261,26:5494,
  }),
  twitch('Mande', 'mande', '#1897c4', {
    1:2363,3:2736,4:2396,5:2568,6:2704,7:2497,8:2543,9:2625,11:2482,12:1812,13:1158,14:2583,15:2547,16:2438,17:2636,18:2566,19:2688,20:2715,21:2228,23:2960,25:3493,26:2989,27:2808,
  }),
  twitch('Faide', 'faide', '#ca407c', {
    1:2590,3:3244,4:1968,5:1936,6:2580,7:2143,8:2520,10:2442,11:2442,12:1997,13:2621,14:2972,15:2514,16:3177,17:2898,19:2667,20:2136,22:2878,23:2965,24:3097,26:3307,
  }),
  twitch('HisWattson', 'hiswattson', '#23865b', {20:2267,24:3769,25:4087}),
  twitch('sweetdreams', 'sweetdreams', '#946433', {1:1443,5:1145,7:1038,9:1255,13:457,19:999,21:533,22:583}),
];

export const FEATURED_LIVE_CHANNELS = [
  {
    id: 'apex_qq',
    name: 'Apex-QQ',
    platform: 'Bilibili',
    bilibiliUid: '3461575992150130',
    url: 'https://live.bilibili.com/26161543',
    playerId: 'apex_qq'
  },
  {
    id: 'kasssa_kasha',
    name: '天才美少女卡莎',
    platform: 'Bilibili',
    bilibiliUid: '3493269266762688',
    url: 'https://live.bilibili.com/1733394496',
    playerId: 'kasssa_kasha'
  },
  {
    id: 'pite174',
    name: '皮特174',
    platform: 'Bilibili',
    bilibiliUid: '13470007',
    url: 'https://live.bilibili.com/3990387',
    playerId: 'pite174'
  },
  {
    id: 'dandanshu',
    name: '蛋蛋鼠的BJ',
    platform: 'Bilibili',
    bilibiliUid: '1230315976',
    url: 'https://live.bilibili.com/1882958350',
    playerId: 'dandanshu'
  },
  {
    id: 'noname',
    name: 'iHateTheWorld',
    platform: 'Bilibili',
    bilibiliUid: '2059735707',
    url: 'https://live.bilibili.com/1773507572',
    playerId: 'noname'
  },
  {
    id: 'roieee',
    name: 'Roieee百弟',
    platform: 'Bilibili',
    bilibiliUid: '1949623008',
    url: 'https://live.bilibili.com/26679301',
    playerId: 'roieee'
  },
  {
    id: 'apex_jr',
    name: 'Apex-JR',
    platform: 'Bilibili',
    bilibiliUid: '174322669',
    url: 'https://live.bilibili.com/5760379',
    playerId: 'apex_jr'
  },
  {
    id: 'lqdud_laodiao',
    name: '老吊QuQ',
    platform: 'Bilibili',
    bilibiliUid: '404145981',
    url: 'https://live.bilibili.com/23097212',
    playerId: 'lqdud_laodiao'
  },
  {
    id: 'gugu_gusenpai',
    name: 'peekgoood',
    platform: 'Bilibili',
    bilibiliUid: '1696269234',
    url: 'https://live.bilibili.com/23159437',
    playerId: 'gugu_gusenpai'
  },
  {
    id: '3mz',
    name: '三明治3Mz',
    platform: 'Bilibili',
    bilibiliUid: '38979291',
    url: 'https://live.bilibili.com/30771932',
    playerId: '3mz'
  },
  {
    id: 'imperialhal',
    name: 'ImperialHal',
    platform: 'Twitch',
    twitchLogin: 'imperialhal__',
    url: 'https://www.twitch.tv/imperialhal__',
    playerId: 'imperialhal'
  },
  {
    id: 'iitztimmy',
    name: 'iiTzTimmy',
    platform: 'Twitch',
    twitchLogin: 'iitztimmy',
    url: 'https://www.twitch.tv/iiTzTimmy',
    playerId: 'iitztimmy'
  },
  {
    id: 'faide',
    name: 'Faide',
    platform: 'Twitch',
    twitchLogin: 'faide',
    url: 'https://www.twitch.tv/Faide',
    playerId: 'faide'
  },
  {
    id: 'sweetdreams',
    name: 'Sweetdreams',
    platform: 'Twitch',
    twitchLogin: 'sweetdreams',
    url: 'https://www.twitch.tv/sweetdreams',
    playerId: 'sweetdreams'
  },
  {
    id: 'hiswattson',
    name: 'HisWattson',
    platform: 'Twitch',
    twitchLogin: 'hiswattson',
    url: 'https://www.twitch.tv/hiswattson',
    playerId: 'hiswattson'
  },
  {
    id: 'mande',
    name: 'Mande',
    platform: 'Twitch',
    twitchLogin: 'mande',
    url: 'https://www.twitch.tv/mande',
    playerId: 'mande'
  }
] as const;
