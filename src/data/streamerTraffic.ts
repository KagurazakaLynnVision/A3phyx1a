export interface StreamerTrafficEntry {
  id: string;
  name: string;
  playerId?: string;
  region: 'domestic' | 'overseas';
  platform: 'Bilibili' | 'Twitch';
  peakViewers: number;
  peakDate: string;
  latestDailyPeak?: number;
  latestDailyDate?: string;
  note: string;
  liveUrl?: string;
  bilibiliUid?: string;
  twitchLogin?: string;
}

export const STREAMER_TRAFFIC_LIST: StreamerTrafficEntry[] = [
  {
    id: 'qq',
    name: 'QQ（Apex-QQ）',
    playerId: 'apex_qq',
    region: 'domestic',
    platform: 'Bilibili',
    peakViewers: 107159,
    peakDate: '2026-11-02',
    latestDailyPeak: 15647,
    latestDailyDate: '2026-12-22',
    note: '12/15–22 日常峰值 1.36w–1.63w；11/01 曾达 52,417',
    liveUrl: 'https://live.bilibili.com/26161543',
    bilibiliUid: '3461575992150130'
  },
  {
    id: 'pite174',
    name: '脾肾 / 皮特174',
    playerId: 'pite174',
    region: 'domestic',
    platform: 'Bilibili',
    peakViewers: 27227,
    peakDate: '2026-09-12',
    latestDailyPeak: 4671,
    latestDailyDate: '2026-12-22',
    note: '常规 4k–1w，赛事日飙升（9/04 26,629 · 11/02 26,036）',
    liveUrl: 'https://live.bilibili.com/3990387',
    bilibiliUid: '13470007'
  },
  {
    id: 'lqdud',
    name: '老q嘟嘟 / 老吊',
    playerId: 'lqdud_laodiao',
    region: 'domestic',
    platform: 'Bilibili',
    peakViewers: 24785,
    peakDate: '2026-11-02',
    latestDailyPeak: 192,
    latestDailyDate: '2026-12-22',
    note: '日常基线较低，大赛/热点日显著冲高',
    liveUrl: 'https://live.bilibili.com/23097212',
    bilibiliUid: '404145981'
  },
  {
    id: 'kasha',
    name: '卡哥 / 卡莎',
    playerId: 'kasssa_kasha',
    region: 'domestic',
    platform: 'Bilibili',
    peakViewers: 22697,
    peakDate: '2026-08-06',
    latestDailyPeak: 11871,
    latestDailyDate: '2026-12-22',
    note: '开播波动大（12/15 达 14,878；9/12 达 21,711）',
    liveUrl: 'https://live.bilibili.com/1733394496',
    bilibiliUid: '3493269266762688'
  },
  {
    id: 'feitianju',
    name: '飞天狙（绯鞠 / 狙神）',
    region: 'domestic',
    platform: 'Bilibili',
    peakViewers: 22020,
    peakDate: '2026-09-17',
    latestDailyPeak: 7071,
    latestDailyDate: '2026-12-22',
    note: '核心盘最稳（12/15–22 约 6k–9.4k；9/19 达 21,827）'
  },
  {
    id: '3mz',
    name: '虎圣帝君 / 三明治',
    playerId: '3mz',
    region: 'domestic',
    platform: 'Bilibili',
    peakViewers: 14000,
    peakDate: '2026-09-12',
    latestDailyPeak: 0,
    latestDailyDate: '2026-12-22',
    note: '非赛事日基线偏低，赛事日冲高',
    liveUrl: 'https://live.bilibili.com/30771932',
    bilibiliUid: '38979291'
  },
  {
    id: 'dandanshu',
    name: '蛋蛋鼠（BJJS_012）',
    playerId: 'dandanshu',
    region: 'domestic',
    platform: 'Bilibili',
    peakViewers: 10663,
    peakDate: '2026-11-21',
    latestDailyPeak: 2199,
    latestDailyDate: '2026-12-22',
    note: '日常约 1k–5k',
    liveUrl: 'https://live.bilibili.com/1882958350',
    bilibiliUid: '1230315976'
  },
  {
    id: 'tianshu',
    name: '田鼠（甜药）',
    region: 'domestic',
    platform: 'Bilibili',
    peakViewers: 8151,
    peakDate: '2026-08-30',
    latestDailyPeak: 1094,
    latestDailyDate: '2026-12-22',
    note: '日常约 1k–5k，观赛日冲高'
  },
  {
    id: 'imperialhal',
    name: 'ImperialHal',
    playerId: 'imperialhal',
    region: 'overseas',
    platform: 'Twitch',
    peakViewers: 324352,
    peakDate: '2021-06-13',
    note: 'ALGS 冠军赛总决赛历史纪录；日常大赛常达 3.5w–10w+',
    liveUrl: 'https://www.twitch.tv/imperialhal__',
    twitchLogin: 'imperialhal__'
  },
  {
    id: 'iitztimmy',
    name: 'iiTzTimmy',
    playerId: 'iitztimmy',
    region: 'overseas',
    platform: 'Twitch',
    peakViewers: 140635,
    peakDate: '历史纪录',
    note: 'Streams Charts / TwitchTracker 记录 ~138k–140k',
    liveUrl: 'https://www.twitch.tv/iiTzTimmy',
    twitchLogin: 'iitztimmy'
  },
  {
    id: 'faide',
    name: 'Faide',
    playerId: 'faide',
    region: 'overseas',
    platform: 'Twitch',
    peakViewers: 44107,
    peakDate: '2023-08-25',
    note: '常规日常峰值约 3k–6k',
    liveUrl: 'https://www.twitch.tv/Faide',
    twitchLogin: 'faide'
  },
  {
    id: 'sweetdreams',
    name: 'Sweetdreams',
    playerId: 'sweetdreams',
    region: 'overseas',
    platform: 'Twitch',
    peakViewers: 36903,
    peakDate: '历史纪录',
    note: 'Streams Charts / TwitchTracker 记录 ~35.7k–36.9k',
    liveUrl: 'https://www.twitch.tv/sweetdreams',
    twitchLogin: 'sweetdreams'
  },
  {
    id: 'hiswattson',
    name: 'HisWattson',
    playerId: 'hiswattson',
    region: 'overseas',
    platform: 'Twitch',
    peakViewers: 26930,
    peakDate: '历史纪录',
    note: 'Streams Charts / TwitchTracker 记录 ~21.4k–26.9k',
    liveUrl: 'https://www.twitch.tv/hiswattson',
    twitchLogin: 'hiswattson'
  },
  {
    id: 'mande',
    name: 'Mande',
    playerId: 'mande',
    region: 'overseas',
    platform: 'Twitch',
    peakViewers: 26206,
    peakDate: '历史纪录',
    note: '个人直播峰值 ~26k，常规日常约 2k–4k',
    liveUrl: 'https://www.twitch.tv/mande',
    twitchLogin: 'mande'
  }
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
