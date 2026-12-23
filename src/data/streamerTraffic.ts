export interface TrafficCurveSeries {
  id: string;
  name: string;
  color: string;
  playerId?: string;
  values: number[];
}

export const TRAFFIC_CURVE_DATES = Array.from(
  { length: 22 }, (_, i) => `12-${String(i + 1).padStart(2, '0')}`
);

export const TRAFFIC_CURVE_SERIES: TrafficCurveSeries[] = [
  {
    id: 'qq', name: 'QQ', color: '#00b86b', playerId: 'apex_qq',
    values: [14382,22242,15211,13568,11726,10487,14433,13919,14959,15312,15316,12667,13940,10869,13612,13871,16312,16323,13978,12368,15265,15647],
  },
  {
    id: 'kasha', name: '卡哥', color: '#ef4444', playerId: 'kasssa_kasha',
    values: [8417,8038,8115,8005,6371,0,0,7508,5803,5372,4554,5934,0,3367,14878,6205,11382,12733,9325,9489,8117,11871],
  },
  {
    id: 'feitianju', name: '飞天狙', color: '#f59e0b',
    values: [7054,9655,9109,7806,6797,0,0,4969,10451,7898,11966,6483,7463,9280,8250,8917,9369,6194,6036,6320,8004,7071],
  },
  {
    id: 'pite174', name: '脾肾 / 皮特', color: '#3b82f6', playerId: 'pite174',
    values: [6825,5028,3987,4525,3533,4000,5145,3276,4129,4662,4151,4504,4898,5351,6114,9113,7290,6280,7322,4814,3091,4671],
  },
  {
    id: 'dandanshu', name: '蛋蛋鼠', color: '#8b5cf6', playerId: 'dandanshu',
    values: [1496,1050,0,0,0,0,0,0,3261,1766,1524,1836,2278,2403,1733,2829,1462,1075,2510,2715,2240,2199],
  },
  {
    id: 'tianshu', name: '田鼠', color: '#14b8a6',
    values: [2193,1841,1496,1641,0,0,0,0,2337,1169,1044,1800,4532,3867,3003,2493,3001,2347,2983,3397,0,1094],
  },
  {
    id: 'lqdud', name: '老q嘟嘟', color: '#ec4899', playerId: 'lqdud_laodiao',
    values: [0,0,681,499,581,9024,691,339,315,1500,276,333,0,0,0,474,593,4003,389,320,355,192],
  },
  {
    id: '3mz', name: '虎圣帝君', color: '#64748b', playerId: '3mz',
    values: [1090,1293,1132,988,1049,674,962,774,942,930,972,902,941,0,0,0,723,698,749,826,726,0],
  },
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
    name: '无名 iHateTheWorld',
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
    name: 'GuGu / peekgoood',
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
