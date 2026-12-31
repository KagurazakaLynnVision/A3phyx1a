export type PeripheralCategory = 'mouse' | 'mousepad' | 'keyboard' | 'monitor' | 'headset' | 'controller';

export const PERIPHERAL_CATEGORY_LABELS: Record<PeripheralCategory, string> = {
  mouse: '鼠标',
  mousepad: '鼠标垫',
  keyboard: '键盘',
  monitor: '显示器',
  headset: '耳机 / 入耳',
  controller: '手柄',
};

export interface PeripheralDriverInfo {
  name: string;
  url?: string;
  tip: string;
}

export interface PeripheralCatalogItem {
  id: string;
  name: string;
  brand: string;
  category: PeripheralCategory;
  /** Path relative to BASE_URL (transparent RGBA cutout WebP) */
  imagePath: string;
  /** Case-insensitive matchers against player peripheral text */
  matchers: RegExp[];
  summary: string;
  specs: Array<{ label: string; value: string }>;
  driver: PeripheralDriverInfo;
}

const base = (name: string) => `gear/${name}.webp`;

export const PERIPHERAL_CATALOG: PeripheralCatalogItem[] = [
  // ===== Mice =====
  {
    id: 'gpx_superlight',
    name: 'Logitech G PRO X SUPERLIGHT (1 / 2 / 2c)',
    brand: 'Logitech G',
    category: 'mouse',
    imagePath: base('gpx_superlight'),
    matchers: [/(?:g\s*)?pro(?:\s*x)?\s*superlight/i, /logitech\s*superlight/i, /\bgpx\s*(2|2c|superlight)?\b/i, /\bgpw\s*(2|3|4|2c|superlight|x)\b/i],
    summary: '职业赛场长青对称万金油模具，重心均衡、抓握趴握通吃，二代与 2c 升级至 HERO 2 传感器与更高无线轮询率。',
    specs: [
      { label: '重量', value: '约 60–63g（视代际）' },
      { label: '传感器', value: 'HERO 25K / HERO 2' },
      { label: '连接', value: 'LIGHTSPEED 无线' },
      { label: '轮询率', value: '1000Hz（二代最高 8K）' },
    ],
    driver: {
      name: 'Logitech G HUB',
      url: 'https://www.logitechg.com/innovation/g-hub.html',
      tip: '调整 DPI、轮询率与板载内存（配好可退出后台减占用）。',
    },
  },
  {
    id: 'razer_deathadder_v3_pro',
    name: 'Razer DeathAdder V3 Pro',
    brand: 'Razer',
    category: 'mouse',
    imagePath: base('razer_deathadder_v3_pro'),
    matchers: [/deathadder\s*v3\s*pro/i, /\bdav3\s*pro\b/i],
    summary: '轻量化右手人体工学旗舰，饱满左侧腰线适合中大手趴握/微抓握，兼顾长时排位稳定性与快速拉枪。',
    specs: [
      { label: '重量', value: '约 63g' },
      { label: '传感器', value: 'Focus Pro 30K 光学' },
      { label: '微动', value: 'Razer Gen-3 光学微动' },
      { label: '轮询率', value: '1000Hz（搭配接收器支持高回报率）' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '配置 DPI、LOD 静默高度与 HyperPolling 无线接收器回报率。',
    },
  },
  {
    id: 'razer_viper_ultimate',
    name: 'Razer Viper Ultimate',
    brand: 'Razer',
    category: 'mouse',
    imagePath: base('razer_viper_ultimate'),
    matchers: [/viper\s*ultimate/i],
    summary: '低背对称经典无线鼠，采用光学微动减少双击问题，适合抓握与指握玩家。',
    specs: [
      { label: '重量', value: '约 74g' },
      { label: '传感器', value: 'Focus+ 20K 光学' },
      { label: '微动', value: 'Razer 光学微动' },
      { label: '轮询率', value: '1000Hz' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '支持 DPI 档位、回报率与表面校准设置。',
    },
  },
  {
    id: 'finalmouse_ulx',
    name: 'Finalmouse UltralightX (ULX)',
    brand: 'Finalmouse',
    category: 'mouse',
    imagePath: base('finalmouse_ulx'),
    matchers: [/ultralight\s*x/i, /\bulx\b/i, /霜主|搬板/i],
    summary: '碳纤维复合镂空壳极轻无线鼠，提供 S/M/L 多尺寸，Apex 高敏身法与跟枪选手高频采用。',
    specs: [
      { label: '重量', value: '约 31–38g（视尺寸）' },
      { label: '材质', value: '碳纤维复合材料' },
      { label: '轮询率', value: '最高 8000Hz（视版本固件）' },
      { label: '连接', value: '低延迟无线' },
    ],
    driver: {
      name: 'Finalmouse XPanel（网页版）',
      url: 'https://xpanel.finalmouse.com/',
      tip: '免安装客户端，浏览器内直连调整 DPI、回报率、LOD 与升级固件。',
    },
  },
  {
    id: 'finalmouse_starlight',
    name: 'Finalmouse Starlight Pro',
    brand: 'Finalmouse',
    category: 'mouse',
    imagePath: base('finalmouse_starlight'),
    matchers: [/starlight\s*(pro|12|-12)?/i],
    summary: '镁合金镂空机身经典轻量鼠标，结构刚性强，小中手抓握/指握辨识度极高。',
    specs: [
      { label: '重量', value: '约 42–47g（视尺寸）' },
      { label: '材质', value: '镁合金' },
      { label: '轮询率', value: '1000Hz' },
      { label: '连接', value: '无线' },
    ],
    driver: {
      name: 'Finalmouse 官方支持',
      url: 'https://finalmouse.com/pages/support',
      tip: '原厂固件更新与硬件说明入口。',
    },
  },
  {
    id: 'endgame_op1_8k',
    name: 'Endgame Gear OP1 8k',
    brand: 'Endgame Gear',
    category: 'mouse',
    imagePath: base('endgame_op1_8k'),
    matchers: [/\bop1\s*(8k|w)/i, /endgame\s*gear\s*8k/i],
    summary: '窄腰低背小对称竞技鼠，原生有线 8000Hz 极低延迟且支持免焊更换微动，狙击跟枪与精细微调口碑极佳。',
    specs: [
      { label: '重量', value: '约 50.5g' },
      { label: '连接', value: '超柔线缆有线（部分无线 OP1w）' },
      { label: '轮询率', value: '最高 8000Hz' },
      { label: '特色', value: '支持更换主键微动' },
    ],
    driver: {
      name: 'Endgame Gear 官方下载',
      url: 'https://www.endgamegear.com/downloads',
      tip: '下载对应 OP1 8k / OP1w 配置工具设置回报率与按键防抖。',
    },
  },
  {
    id: 'hitscan_hyperlight',
    name: 'HITSCAN Hyperlight',
    brand: 'HITSCAN',
    category: 'mouse',
    imagePath: base('hitscan_hyperlight'),
    matchers: [/hitscan\s*hyperlight/i],
    summary: '无打孔超轻对称无线鼠，中偏小模具，抓握灵活性突出，欧美与亚洲高敏玩家新宠。',
    specs: [
      { label: '重量', value: '约 39g' },
      { label: '传感器', value: 'PAW3395' },
      { label: '连接', value: '无线（支持 8K 接收器）' },
      { label: '外观', value: '封闭无孔机身' },
    ],
    driver: {
      name: 'HITSCAN 官方下载',
      url: 'https://hitscan.com/pages/downloads',
      tip: '获取驱动、接收器配对工具与最新固件。',
    },
  },
  {
    id: 'razer_viper_v4_pro',
    name: 'Razer Viper V4 Pro',
    brand: 'Razer',
    category: 'mouse',
    imagePath: base('razer_viper_v4_pro'),
    matchers: [/viper\s*v4\s*pro/i],
    summary: '雷蛇新一代超轻对称旗舰无线鼠标，升级至 Focus Pro 50K 传感器与二代 HyperSpeed 8000Hz 无线连接，白色版约 50g。',
    specs: [
      { label: '重量', value: '约 49–50g' },
      { label: '传感器', value: 'Focus Pro 50K 光学（第 3 代）' },
      { label: '轮询率', value: '原生 8000Hz 无线' },
      { label: '配色', value: '白 / 黑' },
    ],
    driver: {
      name: 'Razer Synapse 4 / Web Beta',
      url: 'https://www.razer.com/synapse-4',
      tip: '调整 DPI、8K 回报率、非对称中止（LOD）与动态灵敏度曲线。',
    },
  },
  {
    id: 'razer_viper_v3_pro',
    name: 'Razer Viper V3 Pro',
    brand: 'Razer',
    category: 'mouse',
    imagePath: base('razer_viper_v3_pro'),
    matchers: [/viper\s*v3\s*pro/i],
    summary: '职业赛场超高普及率的对称轻量化无线鼠，中高背抓握友好，标配 HyperPolling 8K 接收器。',
    specs: [
      { label: '重量', value: '约 54–55g' },
      { label: '传感器', value: 'Focus Pro 35K 光学（第 2 代）' },
      { label: '微动', value: 'Razer Gen-3 光学微动' },
      { label: '轮询率', value: '最高 8000Hz 无线' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '配置 DPI、非对称中止高度与回报率（高回报率会略微增加 CPU 占用）。',
    },
  },
  {
    id: 'sony_inzone_mouse_a',
    name: 'Sony INZONE Mouse-A',
    brand: 'Sony',
    category: 'mouse',
    imagePath: base('sony_inzone_mouse_a'),
    matchers: [/inzone\s*mouse/i],
    summary: '索尼 INZONE 电竞外设首款超轻无线鼠标，与 Fnatic 联合调校，对称低重心模具配 8000Hz 接收器。',
    specs: [
      { label: '系列', value: 'Sony INZONE (MSE-G500)' },
      { label: '连接', value: '低延迟无线 / 有线' },
      { label: '定位', value: '超轻 FPS 竞技对称鼠' },
    ],
    driver: {
      name: 'Sony INZONE Hub',
      url: 'https://www.sony.com/electronics/support/software/00282192',
      tip: '调整 DPI、回报率、按键映射并检查固件更新。',
    },
  },
  {
    id: 'asus_rog_harpe_ace_extreme',
    name: 'ASUS ROG Harpe Ace Extreme',
    brand: 'ASUS ROG',
    category: 'mouse',
    imagePath: base('asus_rog_harpe_ace_extreme'),
    matchers: [/harpe\s*ace/i],
    summary: '碳纤维一体成型超轻旗舰对称无线鼠标，AimPoint Pro 传感器搭配 8K 无线回报率接收器。',
    specs: [
      { label: '材质', value: '碳纤维外壳' },
      { label: '重量', value: '约 47g' },
      { label: '连接', value: 'SpeedNova 无线（支持 8K）' },
    ],
    driver: {
      name: 'Armoury Crate',
      url: 'https://rog.asus.com/content/armoury-crate/',
      tip: '调节 DPI、回报率、LOD 与升级接收器固件。',
    },
  },
  {
    id: 'lamzu_atlantis_mini',
    name: 'LAMZU Atlantis Mini / Pro',
    brand: 'LAMZU',
    category: 'mouse',
    imagePath: base('lamzu_atlantis_mini'),
    matchers: [/atlantis\s*mini/i, /lamzu\s*atlantis/i],
    summary: '小手后高背宽臀抓握代表作，极轻无打孔机身，适合敏捷拉枪与精细压枪。',
    specs: [
      { label: '握持', value: '小手对称抓握' },
      { label: '重量', value: '约 49–51g' },
      { label: '连接', value: '无线（部分版本支持 4K）' },
    ],
    driver: {
      name: 'LAMZU 官方驱动',
      url: 'https://lamzu.com/pages/download',
      tip: '下载对应版本驱动或打开网页版配置 DPI、防抖与回报率。',
    },
  },
  {
    id: 'wlmouse_beast_x',
    name: 'WLMouse Beast X (Mini / Pro)',
    brand: 'WLMouse',
    category: 'mouse',
    imagePath: base('wlmouse_beast_x'),
    matchers: [/beast\s*(x|mini)/i],
    summary: '镁合金镂空极轻无线鼠，以高刚性、清脆微动和丰富配色在 Apex 与 Valorant 圈内极受欢迎。',
    specs: [
      { label: '材质', value: '镁合金镂空外壳' },
      { label: '重量', value: '约 34–42g（视尺寸）' },
      { label: '轮询率', value: '最高 8000Hz（视版本）' },
    ],
    driver: {
      name: 'WLMouse 官方驱动',
      url: 'https://www.wlmouse.com/pages/download',
      tip: '支持客户端或网页驱动调整 DPI、LOD、Motion Sync 与回报率。',
    },
  },
  {
    id: 'zowie_ec2_cw',
    name: 'BenQ ZOWIE EC2-CW',
    brand: 'ZOWIE',
    category: 'mouse',
    imagePath: base('zowie_ec2_cw'),
    matchers: [/ec2-?cw/i],
    summary: 'ZOWIE 经典 EC 右手人体工学模具无线版，配备独立增强接收器兼充电底座，主打稳健跟枪与免驱即插即用。',
    specs: [
      { label: '重量', value: '约 77g' },
      { label: '连接', value: '无线 + 增强接收器底座' },
      { label: '驱动', value: '免驱底部物理调节' },
    ],
    driver: { name: '免驱硬件', tip: '底部按钮直接切换 DPI（400/800/1600/3200）与轮询率。' },
  },
  {
    id: 'zowie_ec2_b',
    name: 'BenQ ZOWIE EC2-B',
    brand: 'ZOWIE',
    category: 'mouse',
    imagePath: base('zowie_ec2_b'),
    matchers: [/ec-?2-?b/i],
    summary: '卓威老牌经典右手有线人体工学鼠，搭载 PMW3360 传感器，早年职业选手高频使用。',
    specs: [
      { label: '传感器', value: 'PMW3360' },
      { label: '连接', value: '有线免驱' },
      { label: '模具', value: 'EC2 中号右手人体工学' },
    ],
    driver: { name: '免驱硬件', tip: '底部开关直接调节 DPI 与 125/500/1000Hz 回报率。' },
  },
  {
    id: 'logitech_g305',
    name: 'Logitech G305',
    brand: 'Logitech G',
    category: 'mouse',
    imagePath: base('logitech_g305'),
    matchers: [/\bg305\b/i, /\bg304\b/i],
    summary: '高性价比蛋形小对称无线鼠，AA 干电池供电，经典入门到职业都常见。',
    specs: [
      { label: '重量', value: '约 99g（含电池）' },
      { label: '传感器', value: 'HERO 12K' },
      { label: '连接', value: 'LIGHTSPEED 无线' },
      { label: '轮询率', value: '1000Hz' },
    ],
    driver: {
      name: 'Logitech G HUB',
      url: 'https://www.logitechg.com/innovation/g-hub.html',
      tip: '调整 DPI 与板载回报率（省电模式/性能模式切换）。',
    },
  },
  // ===== G-Wolves (游狼) Full Mouse Lineup =====
  {
    id: 'gwolves_warg_8k',
    name: 'G-Wolves Warg 8K (游狼)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_warg_8k'),
    matchers: [/g-?wolves.*warg/i, /\bwarg(\s*8k)?\b/i],
    summary: '游狼新一代无孔碳棒加强超轻对称旗舰无线鼠（Apex-JR 同款），沿袭 HTS Plus 经典中号模具，搭载 PAW3955 + Nordic 54L 与 SPDT 微动，兼顾抓握、趴握与指握。',
    specs: [
      { label: '重量 / 尺寸', value: '约 28.9g · 117×61×40mm' },
      { label: '传感器 / 主控', value: 'PixArt PAW3955 + Nordic 54L' },
      { label: '轮询率', value: '最高 8000Hz（有线/无线）' },
      { label: '微动 / 结构', value: 'SPDT 微动 · 无孔单壳 + 碳棒加强' },
    ],
    driver: {
      name: 'G-Wolves 网页驱动 (mouse.xyz)',
      url: 'https://mouse.xyz/',
      tip: '浏览器直连调整 DPI、8K 回报率、LOD 与固件（备用入口 mouse.fit；充电请接电脑 USB 口勿用手机快充）。',
    },
  },
  {
    id: 'gwolves_lycan_8k',
    name: 'G-Wolves LYCAN 8K (游狼)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_lycan_8k'),
    matchers: [/g-?wolves.*lycan/i, /\blycan\s*8k\b/i],
    summary: '游狼低按键高度中号全封闭超轻对称无线鼠，采用前置 PAW3955 传感器与虚拟传感器中心调节，主打极速触发与敏捷拉枪。',
    specs: [
      { label: '重量 / 尺寸', value: '约 28.8g · 119×63×37mm' },
      { label: '传感器 / 主控', value: 'PixArt PAW3955 + Nordic 54L' },
      { label: '轮询率', value: '最高 8000Hz（有线/无线）' },
      { label: '微动 / 特色', value: 'SPDT + SR-Latch · 可调虚拟光头中心' },
    ],
    driver: {
      name: 'G-Wolves 网页驱动 (mouse.xyz)',
      url: 'https://mouse.xyz/',
      tip: '支持在浏览器中调节虚拟传感器中心、DPI 与 8000Hz 回报率。',
    },
  },
  {
    id: 'gwolves_vuk_8k',
    name: 'G-Wolves VUK 8K / VUK Medium 8K (游狼)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_vuk_8k'),
    matchers: [/g-?wolves.*vuk/i, /\bvuk(\s*medium)?\s*8k\b/i],
    summary: '游狼大/中号对称旗舰无线鼠，VUK 8K 首创双 PAW3950 传感器架构，搭配 SPDT 微动与 8K 回报率，兼顾中大手抓握/趴握。',
    specs: [
      { label: '重量 / 尺寸', value: '约 35g（Medium 约 29.8g）· 124.8×64.6×38.1mm' },
      { label: '传感器', value: '双 PixArt PAW3950' },
      { label: '轮询率', value: '最高 8000Hz' },
      { label: '微动 / 握持', value: 'SPDT 微动 · 大/中手对称' },
    ],
    driver: {
      name: 'G-Wolves 网页驱动 (mouse.xyz)',
      url: 'https://mouse.xyz/',
      tip: '浏览器直连配置传感器模式、DPI 与 8K 回报率。',
    },
  },
  {
    id: 'gwolves_hts_plus_pro_8k',
    name: 'G-Wolves HTS Plus Pro 8K (游狼)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_hts_plus_pro_8k'),
    matchers: [/hts\s*(\+|plus)\s*pro/i],
    summary: '游狼经典 HTS Plus 模具的 28g 磁微动旗舰升级版，配备 TMR 磁微动（支持 Rapid Trigger）与 PAW3955 + Nordic 54L。',
    specs: [
      { label: '重量 / 尺寸', value: '约 28g · 117×61×40mm' },
      { label: '传感器 / 主控', value: 'PixArt PAW3955 + Nordic 54L' },
      { label: '微动', value: 'TMR 磁微动（支持 Rapid Trigger）' },
      { label: '轮询率', value: '最高 8000Hz' },
    ],
    driver: {
      name: 'G-Wolves 网页驱动 (mouse.xyz)',
      url: 'https://mouse.xyz/',
      tip: '可在网页驱动校准 TMR 磁微动触发行程并设置 8K 回报率。',
    },
  },
  {
    id: 'gwolves_hts_plus',
    name: 'G-Wolves HTS Plus (8K / 4K / ACE / Classic)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_hts_plus'),
    matchers: [/hts\s*(\+|plus)(?!\s*pro)/i],
    summary: '游狼最具代表性的经典中号中高背对称无线鼠系列，掌心支撑饱满且重量轻盈，覆盖 8K / 4K / ACE / Classic 多版本。',
    specs: [
      { label: '重量 / 尺寸', value: '约 46–48g · 117×61×40mm' },
      { label: '传感器', value: 'PixArt PAW3395 / 3399（视版本）' },
      { label: '轮询率', value: '1000Hz–8000Hz（视 8K/4K/ACE 版本）' },
      { label: '握持', value: '中手对称抓握 / 趴握' },
    ],
    driver: {
      name: 'G-Wolves 官方驱动 / mouse.xyz',
      url: 'https://mouse.xyz/',
      tip: '8K/新版支持网页驱动 mouse.xyz；早期 4K/ACE 版本可在官网下载对应固件与桌面驱动。',
    },
  },
  {
    id: 'gwolves_hts_ultra_8k',
    name: 'G-Wolves HTS Ultra 8K (游狼)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_hts_ultra_8k'),
    matchers: [/hts\s*ultra/i],
    summary: '基于经典 HTS 模具极限减重至 30g 级别的超轻 8K 无线鼠，搭载 PAW3950 传感器与环诺粉点微动。',
    specs: [
      { label: '重量 / 尺寸', value: '约 29.5–32.9g · 113×61×40mm' },
      { label: '传感器 / 主控', value: 'PixArt PAW3950 + nRF52840' },
      { label: '轮询率', value: '最高 8000Hz' },
      { label: '微动', value: 'Huano 粉点微动' },
    ],
    driver: {
      name: 'G-Wolves 网页驱动 (mouse.xyz)',
      url: 'https://mouse.xyz/',
      tip: '浏览器内直连调整 DPI、0.7/1/2mm LOD 与 8K 回报率。',
    },
  },
  {
    id: 'gwolves_hts2_8k',
    name: 'G-Wolves HT-S2 8K / HT-S2 Pro 8K (游狼)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_hts2_8k'),
    matchers: [/ht-?s2(\s*pro)?/i],
    summary: '游狼紧凑小中号对称 8K 无线鼠，短身中高背设计更利于手腕快速微调，Pro 版升级 PAW3950 并进一步减重至 28.4g。',
    specs: [
      { label: '重量 / 尺寸', value: '约 32.9g（Pro 约 28.4g）· 110–112×61×37mm' },
      { label: '传感器', value: 'PAW3395 / PAW3950 (Pro)' },
      { label: '轮询率', value: '最高 8000Hz' },
      { label: '握持', value: '小中手紧凑抓握 / 指握' },
    ],
    driver: {
      name: 'G-Wolves 网页驱动 (mouse.xyz)',
      url: 'https://mouse.xyz/',
      tip: '免安装网页驱动调节 DPI、回报率与竞技模式。',
    },
  },
  {
    id: 'gwolves_htx_ultra_8k',
    name: 'G-Wolves HTX Ultra 8K (游狼)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_htx_ultra_8k'),
    matchers: [/htx\s*ultra/i],
    summary: '游狼低背宽身对称旗舰 8K 无线鼠（Apex-JR 曾用同款），仅约 32.1g，低趴重心非常适合高速跟枪与精细压枪。',
    specs: [
      { label: '重量 / 尺寸', value: '约 32.1g · 119.7×64.1×37.1mm' },
      { label: '传感器', value: 'PixArt PAW3950' },
      { label: '轮询率', value: '最高 8000Hz' },
      { label: '握持', value: '中手低背抓握 / 指握' },
    ],
    driver: {
      name: 'G-Wolves 网页驱动 (mouse.xyz)',
      url: 'https://mouse.xyz/',
      tip: '通过 mouse.xyz 网页端设置 DPI、LOD 与 8000Hz 回报率。',
    },
  },
  {
    id: 'gwolves_htx_mini_8k',
    name: 'G-Wolves HTX Mini 8K / Mini Asym 8K (游狼)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_htx_mini_8k'),
    matchers: [/htx\s*mini/i],
    summary: '面向小手与指握/混合抓握的超轻缩体 8K 无线鼠，高尔夫球纹理无孔外壳配前置传感器，提供对称与非对称（Asym）双模具。',
    specs: [
      { label: '重量 / 尺寸', value: '约 26.9g（Asym 约 25.8g）· 109×60×35mm' },
      { label: '传感器', value: '前置 PAW3950 / PAW3395' },
      { label: '轮询率 / 电池', value: '最高 8000Hz · 250mAh（1K 约 80h）' },
      { label: '握持', value: '小手抓握 / 指握混合' },
    ],
    driver: {
      name: 'G-Wolves 网页驱动 (mouse.xyz)',
      url: 'https://mouse.xyz/',
      tip: '前置光头对手腕甩枪更灵敏，可在网页驱动细调 DPI 适配手感。',
    },
  },
  {
    id: 'gwolves_htx_4k_ace',
    name: 'G-Wolves HTX 4K / HTX ACE (游狼)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_htx_4k_ace'),
    matchers: [/\bhtx\s*(4k|ace)\b/i, /g-?wolves\s*htx(?!\s*(ultra|mini))/i],
    summary: '游狼经典低背对称无线鼠系列，36–43g 轻量化机身搭配 PAW3395 传感器，是早期 4K 超轻低背鼠代表作。',
    specs: [
      { label: '重量 / 尺寸', value: '约 36–43g · 119×63.5×36mm' },
      { label: '传感器', value: 'PixArt PAW3395' },
      { label: '轮询率', value: '最高 4000Hz（4K 版）/ 1000Hz（ACE）' },
      { label: '握持', value: '中手低背抓握 / 指握' },
    ],
    driver: {
      name: 'G-Wolves 官方驱动 / mouse.xyz',
      url: 'https://shop.g-wolves.com/pages/driver-software-for-g-wolves-wireless-mouse',
      tip: '可下载 G-Wolves 无线驱动升级固件与配置 4K 回报率。',
    },
  },
  {
    id: 'gwolves_htr_8k',
    name: 'G-Wolves HTR 8K / HTR Pro 8K (游狼)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_htr_8k'),
    matchers: [/g-?wolves\s*htr/i, /\bhtr(\s*pro)?\s*8k\b/i],
    summary: '游狼 91–92mm 极短全功能对称 8K 无线鼠，保留完整五键布局同时将重量压至 25.3–28g，专为灵活指握/小抓握打造。',
    specs: [
      { label: '重量 / 尺寸', value: '约 28g（Pro 约 25.3g）· 91–92×57×33–35mm' },
      { label: '传感器', value: 'PixArt PMW3395' },
      { label: '轮询率', value: '最高 8000Hz' },
      { label: '握持', value: '超小对称指握 / 小手抓握' },
    ],
    driver: {
      name: 'G-Wolves 网页驱动 (mouse.xyz)',
      url: 'https://mouse.xyz/',
      tip: '浏览器直连调节 DPI、防抖、LED 开关与 8K 回报率。',
    },
  },
  {
    id: 'gwolves_htm_plus_8k',
    name: 'G-Wolves HTM Plus 8K / HTM ACE (游狼)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_htm_plus_8k'),
    matchers: [/\bhtm\s*(plus|ace)/i, /hati-?m/i, /g-?wolves\s*hati\s*ace/i],
    summary: '游狼大号对称旗舰无线鼠（127mm 全尺寸），HTM Plus 8K 将大手模具压缩至约 33.5g，搭载 PAW3950 + Nordic 54 主控。',
    specs: [
      { label: '重量 / 尺寸', value: '约 33.5g（ACE 约 63g）· 127×63×37.3mm' },
      { label: '传感器 / 主控', value: 'PixArt PAW3950 + Nordic 54' },
      { label: '轮询率 / 电池', value: '最高 8000Hz · 220mAh' },
      { label: '握持', value: '中大手趴握 / 抓握' },
    ],
    driver: {
      name: 'G-Wolves 网页驱动 (mouse.xyz)',
      url: 'https://mouse.xyz/',
      tip: '支持网页驱动调节 DPI、LOD（0.7/1.0/2.0mm）与 8K 回报率。',
    },
  },
  {
    id: 'gwolves_hsk_pro',
    name: 'G-Wolves HSK Pro v2.0 8K / Pro 4K / ACE (游狼)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_hsk_pro'),
    matchers: [/hsk\s*pro/i],
    summary: '游狼标志性 73.7mm 纯指握短机身无线鼠，v2.0 8K 升级至 PAW3950 与 8000Hz 回报率，仅约 26.8g，指尖微调极限灵活。',
    specs: [
      { label: '重量 / 尺寸', value: '约 26.8g · 73.7×56×29mm' },
      { label: '传感器', value: 'PAW3950 (v2.0 8K) / PAW3395' },
      { label: '轮询率', value: '最高 8000Hz（v2.0）/ 4000Hz（4K）' },
      { label: '握持', value: '纯指握专用短机身' },
    ],
    driver: {
      name: 'G-Wolves 网页驱动 (mouse.xyz)',
      url: 'https://mouse.xyz/',
      tip: 'v2.0 8K 直接使用 mouse.xyz 网页驱动；老款 Pro 4K/ACE 可用官方客户端。',
    },
  },
  {
    id: 'gwolves_hsk_plus',
    name: 'G-Wolves HSK Plus (4K / ACE-2 / Lite / Wired)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_hsk_plus'),
    matchers: [/hsk\s*(\+|plus)/i, /g-?wolves\s*hsk(?!\s*pro)/i],
    summary: '89mm 经典短身指握无线/有线系列（含 4K / ACE-2 / Lite），比 HSK Pro 略长更易上手，兼顾指握灵活性与侧键实用性。',
    specs: [
      { label: '重量 / 尺寸', value: '约 38–41g · 89×58×38mm' },
      { label: '传感器', value: 'PixArt PAW3395 / PMW3389（有线）' },
      { label: '轮询率', value: '最高 4000Hz（4K 版）' },
      { label: '握持', value: '短身指握' },
    ],
    driver: {
      name: 'G-Wolves 官方驱动 / mouse.xyz',
      url: 'https://shop.g-wolves.com/pages/driver-software-for-g-wolves-wireless-mouse',
      tip: '按版本选用网页驱动或官网无线驱动包。',
    },
  },
  {
    id: 'gwolves_fenrir_8k',
    name: 'G-Wolves Fenrir Pro / Asym / Max / Max Asym 8K (游狼)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_fenrir_8k'),
    matchers: [/\bfenrir\b/i, /g-?wolves\s*fen\s*(pro|max)/i],
    summary: '游狼极限 20g 级纯指握 8K 无线家族（Fenrir Pro ~18.9g / Asym ~20.4g / Max ~22.4g / Max Asym ~20.8g），覆盖对称与非对称指握人体工学。',
    specs: [
      { label: '重量', value: '约 18.9–22.4g（极致超轻）' },
      { label: '尺寸', value: '约 70.4–81.7×57.4–63×27–31mm' },
      { label: '传感器', value: 'PixArt PAW3955 / PAW3950' },
      { label: '轮询率', value: '最高 8000Hz' },
    ],
    driver: {
      name: 'G-Wolves 网页驱动 (mouse.xyz)',
      url: 'https://mouse.xyz/',
      tip: '浏览器直连调节 DPI、8K 回报率与按键防抖。',
    },
  },
  {
    id: 'gwolves_hati_s',
    name: 'G-Wolves Hati-S (HTS Wireless / ACE / Wired)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_hati_s'),
    matchers: [/hati-?\s*s\b/i, /hati\s*hts/i],
    summary: '游狼成名经典小号对称抓握鼠（HTS 一代有线与无线版），高背收腰设计在早期 Apex 与 Aim Trainer 圈口碑极佳。',
    specs: [
      { label: '重量', value: '约 45–58g（视有线/无线版）' },
      { label: '传感器', value: 'PAW3370 / PMW3389 / 3335' },
      { label: '轮询率', value: '1000Hz' },
      { label: '握持', value: '小手对称抓握' },
    ],
    driver: {
      name: 'G-Wolves 官方驱动支持',
      url: 'https://shop.g-wolves.com/pages/driver-software-for-g-wolves-wireless-mouse',
      tip: '从 G-Wolves 官网支持页下载对应 Hati-S 有线/无线版驱动。',
    },
  },
  {
    id: 'gwolves_skoll',
    name: 'G-Wolves Skoll (SK-L / SK-S Mini)',
    brand: 'G-Wolves (游狼)',
    category: 'mouse',
    imagePath: base('gwolves_skoll'),
    matchers: [/\bskoll\b/i, /g-?wolves\s*sk-?[ls]\b/i],
    summary: '游狼经典蜂窝镂空右手人体工学有线鼠，提供大号 SK-L 与小号 SK-S Mini（~47g）双尺寸，侧裙贴合度高。',
    specs: [
      { label: '重量', value: '约 47g（Mini）/ 约 66g（SK-L）' },
      { label: '传感器', value: 'PMW3360 / PMW3389' },
      { label: '连接 / 轮询率', value: '超柔伞绳线有线 · 1000Hz' },
      { label: '握持', value: '右手人体工学趴握 / 抓握' },
    ],
    driver: {
      name: 'G-Wolves 官方支持',
      url: 'https://shop.g-wolves.com/pages/driver-software-for-g-wolves-wireless-mouse',
      tip: '官网可下载 Skoll / Skoll Mini 专属驱动调节 DPI 与灯效。',
    },
  },
  {
    id: 'logitech_g_pro_wireless',
    name: 'Logitech G PRO Wireless (GPW)',
    brand: 'Logitech G',
    category: 'mouse',
    imagePath: base('logitech_g_pro_wireless'),
    matchers: [/g\s*pro\s*wireless/i, /^logitech\s*g-?\s*pro$/i, /^g-?pro$/i, /\bgpw\b/i],
    summary: '罗技初代轻量无线对称旗舰，配备左右可拆卸磁吸侧键，奠定了近几年职业赛场万金油模具标准。',
    specs: [
      { label: '重量', value: '约 80g' },
      { label: '传感器', value: 'HERO 25K' },
      { label: '连接', value: 'LIGHTSPEED 无线' },
    ],
    driver: {
      name: 'Logitech G HUB',
      url: 'https://www.logitechg.com/innovation/g-hub.html',
      tip: '可配好 DPI 与板载配置后退出后台减少资源占用。',
    },
  },
  {
    id: 'finalmouse_ultralight_2',
    name: 'Finalmouse Ultralight 2 - Cape Town',
    brand: 'Finalmouse',
    category: 'mouse',
    imagePath: base('finalmouse_ultralight_2'),
    matchers: [/ultralight\s*2/i, /cape\s*town/i],
    summary: '超小手轻量化蜂窝有线鼠，附带 Infinityskin 增厚贴片，适合小手抓握与纯指握玩家。',
    specs: [
      { label: '重量', value: '约 47g' },
      { label: '连接', value: '有线免驱' },
    ],
    driver: { name: '免驱硬件', tip: '顶部 DPI 键直接切换 400 / 800 / 1600 / 3200。' },
  },
  {
    id: 'glorious_model_o',
    name: 'Glorious Model O / O-',
    brand: 'Glorious',
    category: 'mouse',
    imagePath: base('glorious_model_o'),
    matchers: [/glorious\s*model\s*o/i, /\bmodel\s*o-?(\s*wireless)?\b/i],
    summary: '低背对称蜂窝轻量化经典鼠，提供标准与 Minus 小号尺寸，适合指握与抓握。',
    specs: [
      { label: '重量', value: '约 58–69g（视尺寸与无线版）' },
      { label: '连接', value: '有线 / 无线' },
    ],
    driver: {
      name: 'Glorious CORE',
      url: 'https://www.gloriousgaming.com/pages/glorious-core',
      tip: '调整 DPI、防抖时间与回报率。',
    },
  },
  {
    id: 'razer_viper_v2_pro',
    name: 'Razer Viper V2 Pro',
    brand: 'Razer',
    category: 'mouse',
    imagePath: base('razer_viper_v2_pro'),
    matchers: [/viper\s*v2\s*pro/i],
    summary: '58g 超轻低背对称无线旗舰，配备 Focus Pro 30K 传感器与光学微动，兼容 4K/8K 无线接收器。',
    specs: [
      { label: '重量', value: '约 58g' },
      { label: '传感器', value: 'Focus Pro 30K' },
      { label: '连接', value: 'HyperSpeed 无线' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '配置 DPI、非对称中止高度与高回报率接收器。',
    },
  },
  {
    id: 'razer_viper_mini',
    name: 'Razer Viper Mini / Signature Edition',
    brand: 'Razer',
    category: 'mouse',
    imagePath: base('razer_viper_mini'),
    matchers: [/viper\s*mini/i],
    summary: '小手抓握/指握经典低背对称模具，涵盖高性价比有线版与镁合金旗舰 Signature Edition。',
    specs: [
      { label: '重量', value: '约 49g (SE) / 约 61g (有线)' },
      { label: '握持', value: '小手抓握 / 指握' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '调节 DPI、LOD 与回报率设置。',
    },
  },
  {
    id: 'razer_viper',
    name: 'Razer Viper / Viper 8KHz',
    brand: 'Razer',
    category: 'mouse',
    imagePath: base('razer_viper'),
    matchers: [/^razer\s*viper(\s*8k(hz)?)?$/i],
    summary: '雷蛇对称低背轻量化有线鼠标，8KHz 版原生支持 8000Hz 轮询率与光学微动。',
    specs: [
      { label: '重量', value: '约 69–71g' },
      { label: '连接', value: '有线' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '调整 DPI 与回报率档位。',
    },
  },
  {
    id: 'razer_deathadder_v2_pro',
    name: 'Razer DeathAdder V2 / V2 Pro',
    brand: 'Razer',
    category: 'mouse',
    imagePath: base('razer_deathadder_v2_pro'),
    matchers: [/deathadder\s*v2/i, /deathadder\s*elite/i],
    summary: '炼狱蝰蛇经典右手人体工学系列，饱满掌心支撑适合中大手趴握。',
    specs: [
      { label: '握持', value: '中大手右手人体工学' },
      { label: '微动', value: 'Razer 光学微动' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '配置 DPI、板载存储与灯光。',
    },
  },
  {
    id: 'logitech_g703',
    name: 'Logitech G703 LIGHTSPEED / HERO',
    brand: 'Logitech G',
    category: 'mouse',
    imagePath: base('logitech_g703'),
    matchers: [/\bg703\b/i],
    summary: '高背饱满右手人体工学无线鼠，后背撑手扎实，深受中大手抓趴混合握持选手喜爱。',
    specs: [
      { label: '重量', value: '约 95g' },
      { label: '传感器', value: 'HERO 25K' },
      { label: '连接', value: 'LIGHTSPEED 无线' },
    ],
    driver: {
      name: 'Logitech G HUB',
      url: 'https://www.logitechg.com/innovation/g-hub.html',
      tip: '配置 DPI 与板载内存后可关闭后台软件。',
    },
  },
  {
    id: 'logitech_g403',
    name: 'Logitech G403 HERO / Prodigy',
    brand: 'Logitech G',
    category: 'mouse',
    imagePath: base('logitech_g403'),
    matchers: [/\bg403\b/i],
    summary: '与 G703 同模具的有线右手人体工学经典鼠，橡胶侧裙防滑且握感饱满。',
    specs: [
      { label: '重量', value: '约 87g' },
      { label: '连接', value: '有线 1000Hz' },
    ],
    driver: {
      name: 'Logitech G HUB',
      url: 'https://www.logitechg.com/innovation/g-hub.html',
      tip: '支持板载 DPI 与按键配置。',
    },
  },
  {
    id: 'logitech_g903',
    name: 'Logitech G903 LIGHTSPEED',
    brand: 'Logitech G',
    category: 'mouse',
    imagePath: base('logitech_g903'),
    matchers: [/\bg903\b/i],
    summary: '左右手通用对称旗舰无线鼠，支持双模疾速滚轮与可拆卸磁吸侧键。',
    specs: [
      { label: '传感器', value: 'HERO 25K' },
      { label: '连接', value: 'LIGHTSPEED 无线' },
    ],
    driver: {
      name: 'Logitech G HUB',
      url: 'https://www.logitechg.com/innovation/g-hub.html',
      tip: '调节 DPI、回报率与侧键映射。',
    },
  },
  {
    id: 'xtrfy_m42',
    name: 'Xtrfy M42 / M42 Wireless',
    brand: 'CHERRY XTRFY',
    category: 'mouse',
    imagePath: base('xtrfy_m42'),
    matchers: [/xtrfy\s*m42/i, /\bm42\b/i],
    summary: '附带高低双可换背壳的小对称轻量化竞技鼠，免驱硬件按键即可调整 DPI 与防抖。',
    specs: [
      { label: '重量', value: '约 59g（有线）/ 67g（无线）' },
      { label: '特色', value: '双可换背壳 · 免驱硬件调节' },
    ],
    driver: { name: '免驱硬件', tip: '底部物理开关直接切换 DPI 与回报率。' },
  },
  {
    id: 'zowie_ec2_a',
    name: 'BenQ ZOWIE EC2-A / EC1-A / EC2',
    brand: 'ZOWIE',
    category: 'mouse',
    imagePath: base('zowie_ec2_a'),
    matchers: [/ec-?[12]-?a\b/i, /zowie\s*ec[12]\b(?!-?(b|cw))/i],
    summary: '卓威初代传奇右手人体工学有线鼠，免驱即插即用，是众多 FPS 老将的启蒙模具。',
    specs: [
      { label: '连接', value: '有线免驱' },
      { label: '模具', value: 'EC1 / EC2 右手人体工学' },
    ],
    driver: { name: '免驱硬件', tip: '底部按钮切换 400 / 800 / 1600 / 3200 DPI。' },
  },
  {
    id: 'pulsar_x2',
    name: 'Pulsar X2 / X2 Mini / X2V2',
    brand: 'Pulsar',
    category: 'mouse',
    imagePath: base('pulsar_x2'),
    matchers: [/pulsar\s*x2/i],
    summary: '平直侧腰后高背超轻对称无线鼠，抓握与指握极其利落，支持 4K 接收器。',
    specs: [
      { label: '重量', value: '约 51–56g' },
      { label: '连接', value: '低延迟无线' },
    ],
    driver: {
      name: 'Pulsar Fusion',
      url: 'https://www.pulsar.gg/pages/download',
      tip: '调整 DPI、LOD、Motion Sync 与 4K 回报率。',
    },
  },
  {
    id: 'coolermaster_mm710',
    name: 'Cooler Master MM710 / MM711',
    brand: 'Cooler Master',
    category: 'mouse',
    imagePath: base('coolermaster_mm710'),
    matchers: [/\bmm71[01]\b/i],
    summary: '53g 轻量化高背短身蜂窝有线鼠，适合中小手抓握。',
    specs: [
      { label: '重量', value: '约 53g' },
      { label: '连接', value: '超柔伞绳有线' },
    ],
    driver: {
      name: 'MasterPlus+',
      url: 'https://masterplus.coolermaster.com/',
      tip: '设置 DPI、回报率与表面校准。',
    },
  },
  {
    id: 'steelseries_rival_300',
    name: 'SteelSeries Rival 300 / 310 / 600',
    brand: 'SteelSeries',
    category: 'mouse',
    imagePath: base('steelseries_rival_300'),
    matchers: [/rival\s*(300|310|600|650)/i],
    summary: '赛睿经典中大手右手人体工学有线鼠系列，重心平稳适合低敏手臂流。',
    specs: [
      { label: '握持', value: '中大手右手人体工学' },
      { label: '连接', value: '有线' },
    ],
    driver: {
      name: 'SteelSeries GG',
      url: 'https://steelseries.com/gg',
      tip: '在 Engine 模块调节 CPI 与回报率。',
    },
  },

  // ===== Keyboards =====
  {
    id: 'wooting_60he_plus',
    name: 'Wooting 60HE / 60HE+',
    brand: 'Wooting',
    category: 'keyboard',
    imagePath: base('wooting_60he_plus'),
    matchers: [/wooting\s*60-?\s*he/i, /wooting\s*v2/i],
    summary: 'Apex 职业圈普及率最高的 60% 磁轴键盘，Rapid Trigger 快速触发对急停、Superglide 与高频变向身法极其友好。',
    specs: [
      { label: '配列', value: '60% 紧凑' },
      { label: '轴体', value: 'Lekker 磁轴（霍尔效应）' },
      { label: '核心技术', value: 'Rapid Trigger 可调触发' },
      { label: '接口', value: 'USB-C 有线' },
    ],
    driver: {
      name: 'Wootility Web（免安装）',
      url: 'https://wootility.io/',
      tip: '直接用 Chrome/Edge 打开网页即可调节触发点、Rapid Trigger 与改键，无需常驻后台。',
    },
  },
  {
    id: 'wooting_80he_frost',
    name: 'Wooting 80HE',
    brand: 'Wooting',
    category: 'keyboard',
    imagePath: base('wooting_80he_frost'),
    matchers: [/wooting\s*80\s*he/i],
    summary: '保留功能键与方向键的 80% 磁轴旗舰，原生支持 8000Hz 轮询率与 Rapid Trigger，兼顾竞技与日常输入。',
    specs: [
      { label: '配列', value: '80% 紧凑 TKL' },
      { label: '轮询率', value: '最高 8000Hz' },
      { label: '轴体', value: 'Lekker 磁轴' },
      { label: '核心技术', value: 'Rapid Trigger / Tachyon Mode' },
    ],
    driver: {
      name: 'Wootility Web（免安装）',
      url: 'https://wootility.io/',
      tip: '网页版一键同步 60HE 配置文件与灯效，支持开启 Tachyon 低延迟模式。',
    },
  },
  {
    id: 'ducky_one_2_mini',
    name: 'Ducky One 2 Mini',
    brand: 'Ducky',
    category: 'keyboard',
    imagePath: base('ducky_one_2_mini'),
    matchers: [/ducky\s*one\s*2\s*mini/i],
    summary: '经典 60% PBT 键帽机械键盘，免驱板载调节，留出充足右手鼠标拉枪空间。',
    specs: [
      { label: '配列', value: '60% 紧凑' },
      { label: '键帽', value: '双色 PBT' },
      { label: '接口', value: 'USB-C 有线' },
      { label: '驱动', value: '免驱板载快捷键' },
    ],
    driver: {
      name: 'Ducky 官方支持',
      url: 'https://www.duckychannel.com.tw/en/Support',
      tip: '一般免驱使用；仅需固件更新时下载官方升级包。',
    },
  },
  {
    id: 'steelseries_apex_pro_tkl',
    name: 'SteelSeries Apex Pro TKL',
    brand: 'SteelSeries',
    category: 'keyboard',
    imagePath: base('steelseries_apex_pro_tkl'),
    matchers: [/apex\s*pro\s*tkl/i],
    summary: '赛睿经典 TKL 磁轴键盘，OmniPoint 可调触发键程，配备 OLED 状态小屏。',
    specs: [
      { label: '配列', value: 'TKL (80%)' },
      { label: '轴体', value: 'OmniPoint 可调磁轴' },
      { label: '特色', value: 'Rapid Trigger / OLED 屏' },
      { label: '接口', value: '有线 / 无线版本' },
    ],
    driver: {
      name: 'SteelSeries GG',
      url: 'https://steelseries.com/gg',
      tip: '在 Engine 模块调节触发键程、Rapid Trigger 与板载配置。',
    },
  },
  {
    id: 'razer_blackwidow_v3_pro',
    name: 'Razer BlackWidow V3 Pro',
    brand: 'Razer',
    category: 'keyboard',
    imagePath: base('razer_blackwidow_v3_pro'),
    matchers: [/blackwidow\s*v3\s*pro/i],
    summary: '雷蛇全尺寸三模机械键盘，配备独立媒体滚轮与腕托。',
    specs: [
      { label: '配列', value: '全尺寸 100%' },
      { label: '连接', value: 'HyperSpeed 无线 / 蓝牙 / 有线' },
      { label: '键帽', value: '双色 ABS' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '配置游戏模式屏蔽 Win 键与按键重映射。',
    },
  },
  {
    id: 'sony_inzone_kbd_h75',
    name: 'Sony INZONE KBD-H75',
    brand: 'Sony',
    category: 'keyboard',
    imagePath: base('sony_inzone_kbd_h75'),
    matchers: [/inzone\s*kbd/i, /kbd-?h75/i],
    summary: '索尼 INZONE 系列 75% 紧凑磁轴电竞键盘，支持 Rapid Trigger 与低延迟有线连接，带右上角旋钮。',
    specs: [
      { label: '配列', value: '75% 紧凑' },
      { label: '轴体', value: '霍尔效应磁轴' },
      { label: '核心技术', value: 'Rapid Trigger 可调触发' },
    ],
    driver: {
      name: 'Sony INZONE Hub',
      url: 'https://www.sony.com/electronics/support/software/00282192',
      tip: '调整按键触发点、Rapid Trigger、灯光与固件更新。',
    },
  },
  {
    id: 'razer_huntsman_v3_pro_mini',
    name: 'Razer Huntsman V3 Pro Mini',
    brand: 'Razer',
    category: 'keyboard',
    imagePath: base('razer_huntsman_v3_pro_mini'),
    matchers: [/huntsman\s*v3\s*pro\s*mini/i],
    summary: '60% 紧凑光轴磁感竞技键盘，搭载雷蛇第 2 代模拟光轴与 Rapid Trigger，支持免软件快捷调触发键程。',
    specs: [
      { label: '配列', value: '60% 紧凑' },
      { label: '轴体', value: 'Razer 第 2 代模拟光轴' },
      { label: '特色', value: 'Rapid Trigger / Snap Tap' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '自定义触发行程、Rapid Trigger 与板载配置（赛事禁用 Snap Tap 时请保持关闭）。',
    },
  },
  {
    id: 'asus_rog_falchion_rx',
    name: 'ASUS ROG Falchion RX Low Profile',
    brand: 'ASUS ROG',
    category: 'keyboard',
    imagePath: base('asus_rog_falchion_rx'),
    matchers: [/falchion\s*rx/i],
    summary: '65% 超薄矮轴三模无线电竞键盘，机身紧凑便携，为右侧鼠标留足挥动空间。',
    specs: [
      { label: '配列', value: '65% 矮轴' },
      { label: '连接', value: 'SpeedNova 无线 / 蓝牙 / 有线' },
      { label: '轴体', value: 'ROG RX Low-Profile 光轴' },
    ],
    driver: {
      name: 'Armoury Crate',
      url: 'https://rog.asus.com/content/armoury-crate/',
      tip: '设置后置触控条功能、灯效与固件更新。',
    },
  },
  {
    id: 'drunkdeer_a75_pro',
    name: 'DrunkDeer A75 Pro',
    brand: 'DrunkDeer (醉鹿)',
    category: 'keyboard',
    imagePath: base('drunkdeer_a75_pro'),
    matchers: [/drunkdeer\s*a75/i],
    summary: '性价比热门 75% 磁轴键盘，配备音量旋钮与 Rapid Trigger，国内 FPS 玩家与主播常用。',
    specs: [
      { label: '配列', value: '75%（带旋钮）' },
      { label: '轴体', value: '霍尔磁轴' },
      { label: '核心技术', value: 'Rapid Trigger 可调触发' },
    ],
    driver: {
      name: 'DrunkDeer Antler 网页驱动',
      url: 'https://drunkdeer-antler.com/',
      tip: '免安装网页直连调节触发行程与 Rapid Trigger 灵敏度。',
    },
  },
  {
    id: 'meletrix_boog75',
    name: 'Meletrix BOOG75',
    brand: 'Meletrix',
    category: 'keyboard',
    imagePath: base('meletrix_boog75'),
    matchers: [/boog\s*75/i],
    summary: '客制化铝坨坨质感 75% 磁轴电竞键盘，兼顾打字闷响手感与 Rapid Trigger 竞技响应。',
    specs: [
      { label: '配列', value: '75% 铝合金外壳' },
      { label: '轴体', value: '磁轴（支持 Rapid Trigger）' },
      { label: '连接', value: 'USB-C 有线' },
    ],
    driver: {
      name: 'Meletrix 官方驱动',
      url: 'https://meletrix.com/pages/download',
      tip: '获取网页/客户端配置工具调节触发点与固件。',
    },
  },
  {
    id: 'zowie_celeritas_ii',
    name: 'BenQ ZOWIE CELERITAS II',
    brand: 'ZOWIE',
    category: 'keyboard',
    imagePath: base('zowie_celeritas_ii'),
    matchers: [/celeritas/i],
    summary: '卓威经典全尺寸光轴电竞键盘，免驱设计并支持 PS/2 与 USB 连接。',
    specs: [
      { label: '配列', value: '全尺寸 100%' },
      { label: '轴体', value: 'Flaretech 光轴' },
      { label: '驱动', value: '免驱' },
    ],
    driver: { name: '免驱硬件', tip: '即插即用，可通过快捷键调整重复输入速率。' },
  },
  {
    id: 'asus_rog_azoth',
    name: 'ASUS ROG Azoth',
    brand: 'ASUS ROG',
    category: 'keyboard',
    imagePath: base('asus_rog_azoth'),
    matchers: [/rog\s*azoth/i],
    summary: '75% 配列三模客制化结构电竞机械键盘，带 OLED 屏幕与 Gasket 手感调校。',
    specs: [
      { label: '配列', value: '75%' },
      { label: '连接', value: 'SpeedNova 无线 / 蓝牙 / 有线' },
      { label: '结构', value: 'Gasket 硅胶垫片 + 热插拔' },
    ],
    driver: {
      name: 'Armoury Crate',
      url: 'https://rog.asus.com/content/armoury-crate/',
      tip: '管理 OLED 显示、固件升级与板载灯光/按键配置。',
    },
  },
  {
    id: 'logitech_g_pro_keyboard',
    name: 'Logitech G PRO / G PRO X (TKL)',
    brand: 'Logitech G',
    category: 'keyboard',
    imagePath: base('logitech_g_pro_keyboard'),
    matchers: [/logitech\s*g\s*pro(\s*x)?/i, /\bg\s*pro\s*x\s*tkl\b/i, /k\/da\s*edition/i],
    summary: '罗技赛事高频 87 键 TKL 机械键盘，键线分离便携，X 版支持轴体热插拔。',
    specs: [
      { label: '配列', value: 'TKL (80%)' },
      { label: '连接', value: '有线键线分离 / LIGHTSPEED 无线版' },
    ],
    driver: {
      name: 'Logitech G HUB',
      url: 'https://www.logitechg.com/innovation/g-hub.html',
      tip: '设置游戏模式屏蔽 Win 键与板载灯效。',
    },
  },
  {
    id: 'hyperx_alloy_fps',
    name: 'HyperX Alloy FPS / FPS Pro / Origins',
    brand: 'HyperX',
    category: 'keyboard',
    imagePath: base('hyperx_alloy_fps'),
    matchers: [/alloy\s*fps/i, /alloy\s*origins/i],
    summary: '极窄边框钢板机身经典 FPS 机械键盘，坚固耐用且桌面占地小。',
    specs: [
      { label: '配列', value: 'TKL / 60% / 100%' },
      { label: '结构', value: '钢制/铝合金机身' },
    ],
    driver: {
      name: 'HyperX NGENUITY',
      url: 'https://hyperx.com/pages/ngenuity',
      tip: '调节游戏模式、灯光与按键映射。',
    },
  },
  {
    id: 'corsair_k70',
    name: 'CORSAIR K70 RGB / RAPIDFIRE / PRO',
    brand: 'CORSAIR',
    category: 'keyboard',
    imagePath: base('corsair_k70'),
    matchers: [/\bk70\b/i],
    summary: '海盗船标志性拉丝铝全尺寸/TKL 竞技机械键盘，搭载低触发银轴或 OPX 光轴。',
    specs: [
      { label: '配列', value: '全尺寸 / TKL' },
      { label: '材质', value: '航空级拉丝铝合金面板' },
    ],
    driver: {
      name: 'CORSAIR iCUE',
      url: 'https://www.corsair.com/icue',
      tip: '设置回报率、游戏模式与板载配置文件。',
    },
  },
  {
    id: 'corsair_k65',
    name: 'CORSAIR K65 RGB / MINI / RAPIDFIRE',
    brand: 'CORSAIR',
    category: 'keyboard',
    imagePath: base('corsair_k65'),
    matchers: [/\bk65\b/i],
    summary: '海盗船紧凑 TKL / 60% 电竞键盘，节省桌面空间给鼠标更大滑动区域。',
    specs: [
      { label: '配列', value: 'TKL / 60% Mini' },
      { label: '接口', value: 'USB 有线' },
    ],
    driver: {
      name: 'CORSAIR iCUE',
      url: 'https://www.corsair.com/icue',
      tip: '调整回报率与按键宏/游戏模式。',
    },
  },
  {
    id: 'corsair_strafe',
    name: 'CORSAIR Strafe RGB',
    brand: 'CORSAIR',
    category: 'keyboard',
    imagePath: base('corsair_strafe'),
    matchers: [/corsair\s*strafe/i, /\bstrafe\s*rgb\b/i],
    summary: '海盗船经典全尺寸机械键盘，提供 Cherry MX 静音红轴与防滑纹理键帽。',
    specs: [
      { label: '配列', value: '全尺寸 100%' },
      { label: '轴体', value: 'Cherry MX 机械轴' },
    ],
    driver: {
      name: 'CORSAIR iCUE',
      url: 'https://www.corsair.com/icue',
      tip: '管理背光与板载游戏模式。',
    },
  },
  {
    id: 'razer_huntsman_mini',
    name: 'Razer Huntsman Mini',
    brand: 'Razer',
    category: 'keyboard',
    imagePath: base('razer_huntsman_mini'),
    matchers: [/huntsman\s*mini/i],
    summary: '60% 紧凑光轴电竞键盘，触发轻快迅速，极受高空间需求 FPS 选手青睐。',
    specs: [
      { label: '配列', value: '60% 紧凑' },
      { label: '轴体', value: 'Razer 线性红光轴 / 段落紫光轴' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '支持板载配置存储与游戏模式。',
    },
  },
  {
    id: 'razer_huntsman_te',
    name: 'Razer Huntsman Tournament Edition (TE)',
    brand: 'Razer',
    category: 'keyboard',
    imagePath: base('razer_huntsman_te'),
    matchers: [/huntsman\s*(tournament|te\b)/i],
    summary: '1.0mm 极短触发键程 TKL 光轴电竞键盘，双色 PBT 键帽与键线分离设计。',
    specs: [
      { label: '配列', value: 'TKL (80%)' },
      { label: '触发键程', value: '1.0mm 线性光轴' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '配置游戏模式与板载预设。',
    },
  },
  {
    id: 'razer_huntsman_elite',
    name: 'Razer Huntsman Elite / V2',
    brand: 'Razer',
    category: 'keyboard',
    imagePath: base('razer_huntsman_elite'),
    matchers: [/huntsman\s*(elite|v2)/i],
    summary: '全尺寸光轴旗舰机械键盘，配磁吸腕托与多媒体旋钮。',
    specs: [
      { label: '配列', value: '全尺寸 100%' },
      { label: '轴体', value: 'Razer 光学轴体' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '调节灯效、回报率与游戏模式。',
    },
  },
  {
    id: 'razer_blackwidow_v2',
    name: 'Razer BlackWidow Chroma V2 / TE / Lite',
    brand: 'Razer',
    category: 'keyboard',
    imagePath: base('razer_blackwidow_v2'),
    matchers: [/blackwidow/i],
    summary: '雷蛇经典黑寡妇蜘蛛机械键盘家族，涵盖全尺寸、TE 竞技版与 Lite 静音版。',
    specs: [
      { label: '配列', value: '全尺寸 / TKL' },
      { label: '轴体', value: 'Razer 机械轴' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '开启游戏模式屏蔽误触并管理板载配置。',
    },
  },
  {
    id: 'ducky_one_2',
    name: 'Ducky One 2 (TKL / SF / Horizon / Full)',
    brand: 'Ducky',
    category: 'keyboard',
    imagePath: base('ducky_one_2'),
    matchers: [/ducky\s*one\s*2/i, /ducky\s*shine/i],
    summary: '以扎实 PBT 键帽与免驱硬件宏闻名的经典机械键盘系列。',
    specs: [
      { label: '配列', value: 'TKL / 65% SF / 100%' },
      { label: '键帽', value: '双色 PBT' },
    ],
    driver: { name: '免驱硬件', tip: '通过底部 DIP 开关与组合键直接调节功能。' },
  },
  {
    id: 'ducky_miya_pro',
    name: 'Ducky × Varmilo MIYA Pro',
    brand: 'Ducky / Varmilo',
    category: 'keyboard',
    imagePath: base('ducky_miya_pro'),
    matchers: [/miya\s*pro/i],
    summary: 'Ducky 与阿米洛联名 65% 紧凑机械键盘，兼顾方向键实用性与精致主题热升华键帽。',
    specs: [
      { label: '配列', value: '65%（带方向键）' },
      { label: '接口', value: 'USB-C 有线' },
    ],
    driver: { name: '免驱硬件', tip: '即插即用，无需后台驱动。' },
  },
  {
    id: 'anne_pro_2',
    name: 'Obinslab ANNE Pro 2',
    brand: 'Obinslab',
    category: 'keyboard',
    imagePath: base('anne_pro_2'),
    matchers: [/anne\s*pro\s*2/i],
    summary: '经典 60% 无线/有线双模机械键盘，支持 Tap 轻点模拟方向键，欧美主播早年高频使用。',
    specs: [
      { label: '配列', value: '60% 紧凑' },
      { label: '连接', value: 'USB-C 有线 / 蓝牙' },
    ],
    driver: { name: 'ObinsKit', tip: '配置改键、Tap 方向键与灯光后即可退出软件。' },
  },
  {
    id: 'logitech_g915',
    name: 'Logitech G915 / G913 (TKL)',
    brand: 'Logitech G',
    category: 'keyboard',
    imagePath: base('logitech_g915'),
    matchers: [/\bg91[35]\b/i],
    summary: '超薄铝合金矮轴无线旗舰键盘，低延迟 LIGHTSPEED 连接配合触发轻快的 GL 矮轴。',
    specs: [
      { label: '轴体', value: 'GL 机械矮轴' },
      { label: '连接', value: 'LIGHTSPEED 无线 / 蓝牙' },
    ],
    driver: {
      name: 'Logitech G HUB',
      url: 'https://www.logitechg.com/innovation/g-hub.html',
      tip: '设置板载配置文件与游戏模式。',
    },
  },
  {
    id: 'logitech_g512',
    name: 'Logitech G512 / G513 / G813 / G815',
    brand: 'Logitech G',
    category: 'keyboard',
    imagePath: base('logitech_g512'),
    matchers: [/\bg51[23]\b/i, /\bg81[35]\b/i],
    summary: '罗技铝合金面板有线机械键盘系列，内置 USB 扩展口且结构扎实。',
    specs: [
      { label: '配列', value: '全尺寸 100%' },
      { label: '面板', value: '铝镁合金上盖' },
    ],
    driver: {
      name: 'Logitech G HUB',
      url: 'https://www.logitechg.com/innovation/g-hub.html',
      tip: '调整灯光与游戏模式禁用键位。',
    },
  },
  {
    id: 'steelseries_apex_pro_mini',
    name: 'SteelSeries Apex Pro Mini / Apex Pro',
    brand: 'SteelSeries',
    category: 'keyboard',
    imagePath: base('steelseries_apex_pro_mini'),
    matchers: [/apex\s*pro\s*mini/i, /steelseries\s*apex\s*pro\b/i],
    summary: '赛睿 60% / 全尺寸 OmniPoint 可调磁轴旗舰键盘，支持 Rapid Trigger 与 0.1mm 极短触发。',
    specs: [
      { label: '配列', value: '60% Mini / 全尺寸' },
      { label: '轴体', value: 'OmniPoint 可调磁轴' },
    ],
    driver: {
      name: 'SteelSeries GG',
      url: 'https://steelseries.com/gg',
      tip: '在 Engine 中调节触发键程与 Rapid Trigger。',
    },
  },
  {
    id: 'steelseries_apex_7_tkl',
    name: 'SteelSeries Apex 7 / Apex 7 TKL',
    brand: 'SteelSeries',
    category: 'keyboard',
    imagePath: base('steelseries_apex_7_tkl'),
    matchers: [/apex\s*7/i],
    summary: '配备 OLED 智能显示屏的铝合金机械键盘，手感和结构沿袭 Apex Pro 系列。',
    specs: [
      { label: '配列', value: 'TKL / 全尺寸' },
      { label: '特色', value: 'OLED 小屏 + 金属滚轮' },
    ],
    driver: {
      name: 'SteelSeries GG',
      url: 'https://steelseries.com/gg',
      tip: '设置 OLED 显示与板载灯光。',
    },
  },
  {
    id: 'skyloong_gk61',
    name: 'Skyloong / Epomaker GK61',
    brand: 'Skyloong',
    category: 'keyboard',
    imagePath: base('skyloong_gk61'),
    matchers: [/\bgk61\b/i],
    summary: '高性价比 60% 热插拔光轴/机械轴紧凑键盘，常见于入门与轻量化桌面搭配。',
    specs: [
      { label: '配列', value: '60% 紧凑' },
      { label: '特色', value: '支持热插拔换轴' },
    ],
    driver: { name: 'GK6X 驱动', tip: '按需配置改键与灯效后可退出后台。' },
  },
  {
    id: 'drunkdeer_g60',
    name: 'DrunkDeer G60 / G65 / G75',
    brand: 'DrunkDeer (醉鹿)',
    category: 'keyboard',
    imagePath: base('drunkdeer_g60'),
    matchers: [/drunkdeer\s*g(60|65|75)/i],
    summary: '醉鹿紧凑配列霍尔磁轴电竞键盘，支持 Rapid Trigger 与免安装网页驱动调节。',
    specs: [
      { label: '配列', value: '60% / 65% / 75%' },
      { label: '轴体', value: '霍尔磁轴（Rapid Trigger）' },
    ],
    driver: {
      name: 'DrunkDeer Antler 网页驱动',
      url: 'https://drunkdeer-antler.com/',
      tip: '浏览器直连调节触发行程与 Rapid Trigger。',
    },
  },

  // ===== Monitors =====
  {
    id: 'sony_inzone_m10s',
    name: 'Sony INZONE M10S (480Hz OLED)',
    brand: 'Sony',
    category: 'monitor',
    imagePath: base('sony_inzone_m10s'),
    matchers: [/inzone\s*m10s/i, /索尼\s*m10s/i, /\bm10s\b/i],
    summary: 'ALGS 职业选手与主播霸榜 27 英寸 2K 480Hz WOLED 电竞屏，0.03ms 响应且支持一键切换 24.5 英寸竞技模式（FPS Pro+）。',
    specs: [
      { label: '尺寸 / 面板', value: '27″ WOLED（支持 24.5″ 模式）' },
      { label: '分辨率 / 刷新', value: '2560×1440 · 480Hz' },
      { label: '响应时间', value: '0.03ms GtG' },
      { label: '特色', value: 'FPS Pro+ / 暗部平衡' },
    ],
    driver: {
      name: 'Sony INZONE Hub',
      url: 'https://www.sony.com/electronics/support/software/00282192',
      tip: '可在 PC 内直接切换 FPS Pro+ / 暗度平衡、24.5″ 画面模式并升级显示器固件。',
    },
  },
  {
    id: 'zowie_xl2566k',
    name: 'BenQ ZOWIE XL2566K / XL2566X+',
    brand: 'ZOWIE',
    category: 'monitor',
    imagePath: base('zowie_xl2566k'),
    matchers: [/xl2566/i],
    summary: '360Hz（X+ 为 400Hz）Fast TN 电竞显示器代表作，搭载 DyAc+/DyAc2 消除拖影，是传统 FPS 高刷主力屏。',
    specs: [
      { label: '尺寸 / 面板', value: '24.5″ Fast TN' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 360Hz / 400Hz' },
      { label: '特色', value: 'DyAc+ / Black eQualizer / Color Vibrance' },
    ],
    driver: {
      name: 'XL Setting to Share',
      url: 'https://zowie.benq.com/en-us/xl-setting-to-share.html',
      tip: '一键导入/导出职业选手 ZOWIE 显示器色彩参数文件。',
    },
  },
  {
    id: 'zowie_xl2546k',
    name: 'BenQ ZOWIE XL2546K',
    brand: 'ZOWIE',
    category: 'monitor',
    imagePath: base('zowie_xl2546k'),
    matchers: [/xl2546k/i],
    summary: '经典 240Hz Fast TN 电竞屏，底座更小巧留给键盘斜放，搭载 DyAc+ 动态清晰度技术。',
    specs: [
      { label: '尺寸 / 面板', value: '24.5″ Fast TN' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 240Hz' },
      { label: '特色', value: 'DyAc+ / 暗部平衡 20 档' },
    ],
    driver: {
      name: 'XL Setting to Share',
      url: 'https://zowie.benq.com/en-us/xl-setting-to-share.html',
      tip: '导入导出卓威预设文件，无需手动按背部 OSD 摇杆。',
    },
  },
  {
    id: 'zowie_xl2546',
    name: 'BenQ ZOWIE XL2546',
    brand: 'ZOWIE',
    category: 'monitor',
    imagePath: base('zowie_xl2546'),
    matchers: [/\bxl2546\b(?!k)/i],
    summary: '初代 240Hz DyAc 经典赛事显示器，许多老派职业选手依然留作主力或备用。',
    specs: [
      { label: '尺寸 / 面板', value: '24.5″ TN' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 240Hz' },
      { label: '特色', value: 'DyAc 动态清晰度' },
    ],
    driver: {
      name: 'ZOWIE 官方支持',
      url: 'https://zowie.benq.com/en-us/support.html',
      tip: '下载显示器 ICC 与说明书；参数直接通过 OSD / S Switch 调整。',
    },
  },
  {
    id: 'asus_pg27aqn',
    name: 'ASUS ROG Swift PG27AQN',
    brand: 'ASUS ROG',
    category: 'monitor',
    imagePath: base('asus_pg27aqn'),
    matchers: [/pg27aqn/i],
    summary: '27 英寸 2K 360Hz Ultrafast IPS，支持 25 英寸双模切换与 NVIDIA Reflex Analyzer。',
    specs: [
      { label: '尺寸 / 面板', value: '27″ Ultrafast IPS' },
      { label: '分辨率 / 刷新', value: '2560×1440 · 360Hz' },
      { label: '特色', value: 'G-SYNC / 25″ 竞技模拟' },
    ],
    driver: {
      name: 'ASUS DisplayWidget Center',
      url: 'https://www.asus.com/supportonly/displaywidget%20center/helpdesk_download/',
      tip: '桌面软件调节亮度、暗部提亮与模式切换。',
    },
  },
  {
    id: 'asus_rog_pg27aqdp',
    name: 'ASUS ROG Swift OLED PG27AQDP (480Hz)',
    brand: 'ASUS ROG',
    category: 'monitor',
    imagePath: base('asus_rog_pg27aqdp'),
    matchers: [/pg27aqdp/i, /超梦\s*27/i],
    summary: '27 英寸 2K 480Hz WOLED 旗舰电竞屏（超梦 27），0.03ms 响应且配备防眩光涂层与 AI 暗部增强。',
    specs: [
      { label: '尺寸 / 面板', value: '27″ WOLED' },
      { label: '分辨率 / 刷新', value: '2560×1440 · 480Hz' },
      { label: '响应时间', value: '0.03ms GtG' },
    ],
    driver: {
      name: 'ASUS DisplayWidget Center',
      url: 'https://www.asus.com/supportonly/displaywidget%20center/helpdesk_download/',
      tip: '在桌面直接切换色彩模式、暗部增强与 OLED 养护设置。',
    },
  },
  {
    id: 'asus_rog_xg27aqm',
    name: 'ASUS ROG Strix XG27AQM (270Hz)',
    brand: 'ASUS ROG',
    category: 'monitor',
    imagePath: base('asus_rog_xg27aqm'),
    matchers: [/xg27aqm/i],
    summary: '27 英寸 2K 270Hz Fast IPS 电竞屏，色彩浓郁、响应迅速，兼顾高帧率竞技与观影。',
    specs: [
      { label: '尺寸 / 面板', value: '27″ Fast IPS' },
      { label: '分辨率 / 刷新', value: '2560×1440 · 270Hz (OC)' },
      { label: '特色', value: 'ELMB Sync / Shadow Boost' },
    ],
    driver: {
      name: 'ASUS DisplayWidget Center',
      url: 'https://www.asus.com/supportonly/displaywidget%20center/helpdesk_download/',
      tip: '快捷调节亮度、暗部提亮与游戏预设。',
    },
  },
  {
    id: 'zowie_xl2540',
    name: 'BenQ ZOWIE XL2540 / XL2540K',
    brand: 'ZOWIE',
    category: 'monitor',
    imagePath: base('zowie_xl2540'),
    matchers: [/\bxl2540k?\b/i],
    summary: '24.5 英寸 240Hz TN 赛事显示器（无 DyAc），XL2540K 换装小底座与 XL Setting to Share。',
    specs: [
      { label: '尺寸 / 面板', value: '24.5″ TN' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 240Hz' },
      { label: '特色', value: 'Black eQualizer / Color Vibrance' },
    ],
    driver: {
      name: 'ZOWIE 官方支持',
      url: 'https://zowie.benq.com/en-us/support.html',
      tip: '通过 OSD 或 XL Setting to Share 切换亮度与暗部平衡。',
    },
  },
  {
    id: 'asus_pg27aqdm',
    name: 'ASUS ROG Swift OLED PG27AQDM',
    brand: 'ASUS ROG',
    category: 'monitor',
    imagePath: base('asus_pg27aqdm'),
    matchers: [/pg27aqdm/i],
    summary: '27 英寸 2K 240Hz WOLED 电竞屏，极速灰阶响应配合防眩光涂层，通透度高。',
    specs: [
      { label: '尺寸 / 面板', value: '27″ OLED' },
      { label: '分辨率 / 刷新', value: '2560×1440 · 240Hz' },
      { label: '响应时间', value: '0.03ms GtG' },
    ],
    driver: {
      name: 'ASUS DisplayWidget Center',
      url: 'https://www.asus.com/supportonly/displaywidget%20center/helpdesk_download/',
      tip: '快捷切换游戏模式并管理 OLED 像素养护设置。',
    },
  },
  {
    id: 'zowie_xl2411',
    name: 'BenQ ZOWIE XL2411P / XL2411K',
    brand: 'ZOWIE',
    category: 'monitor',
    imagePath: base('zowie_xl2411'),
    matchers: [/\bxl2411[pkz]?\b/i],
    summary: '24 英寸 144Hz 经典入门赛事 TN 屏，XL2411K 加入 DyAc 与更小巧底座，职业早期普及率极高。',
    specs: [
      { label: '尺寸 / 面板', value: '24″ TN' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 144Hz' },
    ],
    driver: {
      name: 'ZOWIE 官方支持',
      url: 'https://zowie.benq.com/en-us/support.html',
      tip: 'OSD 内可开启 Black eQualizer 提亮暗部敌人。',
    },
  },
  {
    id: 'zowie_xl2430',
    name: 'BenQ ZOWIE XL2430 / XL2430T',
    brand: 'ZOWIE',
    category: 'monitor',
    imagePath: base('zowie_xl2430'),
    matchers: [/\bxl2430t?\b/i],
    summary: '24 英寸 144Hz 赛事 TN 屏，配备 S Switch 快捷切换器与暗部平衡调节。',
    specs: [
      { label: '尺寸 / 面板', value: '24″ TN' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 144Hz' },
    ],
    driver: { name: 'ZOWIE OSD / S Switch', tip: '通过 S Switch 一键切换游戏色彩预设。' },
  },
  {
    id: 'zowie_xl2740',
    name: 'BenQ ZOWIE XL2740 / XL2746S',
    brand: 'ZOWIE',
    category: 'monitor',
    imagePath: base('zowie_xl2740'),
    matchers: [/\bxl274[06][ks]?\b/i],
    summary: '27 英寸 240Hz 大屏赛事 TN 显示器，自带物理遮光罩与 S Switch。',
    specs: [
      { label: '尺寸 / 面板', value: '27″ TN' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 240Hz' },
    ],
    driver: { name: 'ZOWIE OSD / S Switch', tip: '通过 OSD 调节暗部平衡与色彩鲜艳度。' },
  },
  {
    id: 'asus_vg248qe',
    name: 'ASUS VG248QE / VG248QG',
    brand: 'ASUS',
    category: 'monitor',
    imagePath: base('asus_vg248qe'),
    matchers: [/\bvg248(?:qe|qg|qz)?\b/i],
    summary: '24 英寸 144Hz/165Hz 经典低延迟 TN 电竞屏，早期 FPS 玩家人手一台的常青型号。',
    specs: [
      { label: '尺寸 / 面板', value: '24″ TN' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 144Hz / 165Hz' },
    ],
    driver: { name: '免驱 OSD', tip: '确认在 Windows 高级显示设置中切到最高刷新率。' },
  },
  {
    id: 'asus_pg258q',
    name: 'ASUS ROG Swift PG258Q',
    brand: 'ASUS ROG',
    category: 'monitor',
    imagePath: base('asus_pg258q'),
    matchers: [/\bpg258q\b/i],
    summary: '24.5 英寸 240Hz 1ms 原生 G-SYNC 旗舰 TN 电竞屏，早年 ALGS 线下赛同级主力屏。',
    specs: [
      { label: '尺寸 / 面板', value: '24.5″ TN' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 240Hz' },
    ],
    driver: {
      name: 'ASUS DisplayWidget Center',
      url: 'https://www.asus.com/supportonly/displaywidget%20center/helpdesk_download/',
      tip: '可在桌面调节亮度、暗部提亮与刷新率模式。',
    },
  },
  {
    id: 'asus_pg259qn',
    name: 'ASUS ROG Swift PG259QN / PG259QNR',
    brand: 'ASUS ROG',
    category: 'monitor',
    imagePath: base('asus_pg259qn'),
    matchers: [/\bpg259qnr?\b/i],
    summary: '24.5 英寸 360Hz Fast IPS 电竞屏，内置 NVIDIA Reflex 延迟分析器与 G-SYNC。',
    specs: [
      { label: '尺寸 / 面板', value: '24.5″ Fast IPS' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 360Hz' },
    ],
    driver: {
      name: 'ASUS DisplayWidget Center',
      url: 'https://www.asus.com/supportonly/displaywidget%20center/helpdesk_download/',
      tip: '开启 Overdrive 正常档平衡响应速度与鬼影。',
    },
  },
  {
    id: 'asus_vg259qm',
    name: 'ASUS TUF Gaming VG259QM (280Hz)',
    brand: 'ASUS TUF',
    category: 'monitor',
    imagePath: base('asus_vg259qm'),
    matchers: [/\bvg259qm\b/i],
    summary: '24.5 英寸 280Hz Fast IPS 高性价比电竞屏，色彩与 1ms 灰阶响应兼顾。',
    specs: [
      { label: '尺寸 / 面板', value: '24.5″ Fast IPS' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 280Hz (OC)' },
    ],
    driver: { name: '免驱 OSD', tip: 'OSD 中将 Trace Free 设为 60–80 可获清晰跟枪观感。' },
  },
  {
    id: 'asus_xg258q',
    name: 'ASUS ROG Strix XG258Q',
    brand: 'ASUS ROG',
    category: 'monitor',
    imagePath: base('asus_xg258q'),
    matchers: [/\bxg258q\b/i],
    summary: '24.5 英寸 240Hz 1ms 电竞 TN 显示器，支持 FreeSync / G-SYNC 兼容与 ELMB。',
    specs: [
      { label: '尺寸 / 面板', value: '24.5″ TN' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 240Hz' },
    ],
    driver: { name: '免驱 OSD', tip: '可在 OSD 开启 Shadow Boost 改善室内暗处可视度。' },
  },
  {
    id: 'asus_xg248q',
    name: 'ASUS ROG Strix XG248Q',
    brand: 'ASUS ROG',
    category: 'monitor',
    imagePath: base('asus_xg248q'),
    matchers: [/\bxg248q\b/i],
    summary: '23.8 英寸 240Hz 1ms 紧凑高刷电竞屏，小桌面与近距离视角友好。',
    specs: [
      { label: '尺寸 / 面板', value: '23.8″ TN' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 240Hz' },
    ],
    driver: { name: '免驱 OSD', tip: '使用 DP 线以开启完整 240Hz。' },
  },
  {
    id: 'alienware_aw2518',
    name: 'Alienware AW2518HF / AW2518H (240Hz)',
    brand: 'Alienware',
    category: 'monitor',
    imagePath: base('alienware_aw2518'),
    matchers: [/\baw2518hf?\b/i],
    summary: '外星人 24.5 英寸 240Hz 1ms 电竞屏，欧美职业与主播早期高刷主力型号。',
    specs: [
      { label: '尺寸 / 面板', value: '24.5″ TN' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 240Hz' },
    ],
    driver: { name: 'Alienware Command Center', tip: '响应时间设为 Fast（避免 Super Fast 出现反相鬼影）。' },
  },
  {
    id: 'alienware_aw2521',
    name: 'Alienware AW2521H / AW2523HF (360Hz)',
    brand: 'Alienware',
    category: 'monitor',
    imagePath: base('alienware_aw2521'),
    matchers: [/\baw252[13]h[fl]?\b/i],
    summary: '外星人 24.5 英寸 240Hz–360Hz Fast IPS 电竞屏，配备六角小底座释放键盘斜放空间。',
    specs: [
      { label: '尺寸 / 面板', value: '24.5″ Fast IPS' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 360Hz / 240Hz' },
    ],
    driver: { name: 'Alienware Command Center', tip: '使用 DP 接口以支持最高刷新率。' },
  },
  {
    id: 'aoc_ag251fz',
    name: 'AOC AGON AG251FZ / AG251FG',
    brand: 'AOC',
    category: 'monitor',
    imagePath: base('aoc_ag251fz'),
    matchers: [/\bag251f[zg]\b/i, /aoc\s*agon/i],
    summary: 'AOC 爱攻 24.5 英寸 240Hz 1ms 赛事级高刷屏，自带外接 OSD 控制键。',
    specs: [
      { label: '尺寸 / 面板', value: '24.5″ TN' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 240Hz' },
    ],
    driver: { name: 'AOC G-Menu', tip: '桌面软件可调暗场控制与低输入延迟模式。' },
  },
  {
    id: 'viewsonic_xg2431',
    name: 'ViewSonic OMNI XG2431 (240Hz)',
    brand: 'ViewSonic',
    category: 'monitor',
    imagePath: base('viewsonic_xg2431'),
    matchers: [/\bxg2431\b/i],
    summary: '通过 Blur Busters 2.0 认证的 23.8 英寸 240Hz Fast IPS 电竞屏，PureXP 动态清晰度口碑极佳。',
    specs: [
      { label: '尺寸 / 面板', value: '23.8″ Fast IPS' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 240Hz' },
    ],
    driver: { name: 'Blur Busters Strobe Utility', tip: '支持自定义 PureXP 插黑强度与亮度平衡。' },
  },
  {
    id: 'iodata_gigacrysta',
    name: 'I-O DATA GigaCrysta (EX-LDGC / KH250)',
    brand: 'I-O DATA',
    category: 'monitor',
    imagePath: base('iodata_gigacrysta'),
    matchers: [/gigacrysta/i, /i-?o\s*data/i],
    summary: '日本 APAC-N 赛区高人气低延迟电竞显示器系列，主打低输入延迟与暗部增强。',
    specs: [
      { label: '常见刷新', value: '144Hz / 240Hz' },
      { label: '特色', value: 'Night Clear Vision 暗部提亮' },
    ],
    driver: { name: '免驱 OSD', tip: '在 OSD 开启低延迟模式（スルーモード）。' },
  },
  {
    id: 'acer_xb241h',
    name: 'Acer Predator XB241H / XB253Q',
    brand: 'Acer Predator',
    category: 'monitor',
    imagePath: base('acer_xb241h'),
    matchers: [/\bxb241h\b/i, /\bxb253q\b/i, /predator\s*xb/i],
    summary: '宏碁掠夺者 24–24.5 英寸 144Hz–240Hz G-SYNC 电竞屏。',
    specs: [
      { label: '尺寸', value: '24″ / 24.5″' },
      { label: '分辨率 / 刷新', value: '1920×1080 · 144Hz–240Hz' },
    ],
    driver: { name: '免驱 OSD', tip: '将 Overdrive 调至 Normal 档即可。' },
  },
  {
    id: 'acer_kg241q',
    name: 'Acer KG241Q / Nitro XV252Q',
    brand: 'Acer',
    category: 'monitor',
    imagePath: base('acer_kg241q'),
    matchers: [/\bkg241q\b/i, /\bxv252q\b/i],
    summary: '高性价比 144Hz–390Hz 高刷电竞屏系列，入门到进阶均常见。',
    specs: [
      { label: '分辨率', value: '1920×1080' },
      { label: '刷新率', value: '144Hz / 165Hz / 390Hz（视型号）' },
    ],
    driver: { name: '免驱 OSD', tip: '确认连接 DP 线并开启最高刷新率。' },
  },

  // ===== Mousepads =====
  {
    id: 'artisan_zero',
    name: 'Artisan Ninja FX Zero',
    brand: 'Artisan',
    category: 'mousepad',
    imagePath: base('artisan_zero'),
    matchers: [/artisan.*zero/i, /ninja\s*fx\s*zero/i],
    summary: '日本 Artisan 剑匠代表性均衡偏控布垫，底胶平整服帖，XSoft / Soft / Mid 三硬度按按压习惯选择。',
    specs: [
      { label: '类型', value: '均衡偏控制布垫' },
      { label: '常见硬度', value: 'Mid / Soft / XSoft' },
      { label: '底胶', value: 'Poron 吸盘级防滑' },
    ],
    driver: { name: '免驱硬件', tip: '无需软件；建议定期粘毛或温和清洗保持滑度一致。' },
  },
  {
    id: 'artisan_raiden',
    name: 'Artisan Ninja FX Raiden',
    brand: 'Artisan',
    category: 'mousepad',
    imagePath: base('artisan_raiden'),
    matchers: [/artisan.*raiden/i, /raiden\s*(fx)?\s*mid/i],
    summary: '剑匠高速细面布垫，启动与追踪阻力极低，非常契合 Apex 长时间跟枪与高频转向。',
    specs: [
      { label: '类型', value: '高速顺滑布垫' },
      { label: '常见硬度', value: 'Mid / XSoft' },
      { label: '适用风格', value: '跟枪 / 中高敏' },
    ],
    driver: { name: '免驱硬件', tip: '细密编织建议搭配干净圆润的 PTFE 脚贴。' },
  },
  {
    id: 'artisan_hayate_otsu',
    name: 'Artisan Hayate Otsu',
    brand: 'Artisan',
    category: 'mousepad',
    imagePath: base('artisan_hayate_otsu'),
    matchers: [/hayate\s*otsu/i],
    summary: '速度与急停兼具的全能垫（疾风乙），X/Y 轴滑度一致，受众极广。',
    specs: [
      { label: '类型', value: '均衡偏速度布垫' },
      { label: '常见硬度', value: 'Mid / Soft / XSoft' },
      { label: '底胶', value: 'Poron' },
    ],
    driver: { name: '免驱硬件', tip: '无需驱动。' },
  },
  {
    id: 'kirisame_rein_night',
    name: 'Kirisame Rein Night (雨夜 玻璃垫)',
    brand: 'Kirisame',
    category: 'mousepad',
    imagePath: base('kirisame_rein_night'),
    matchers: [/rein\s*night/i, /雨夜/i],
    summary: 'Kirisame 雾雨涂层均衡系钢化玻璃鼠标垫，兼具轻盈启动与稳定急停反馈，配 2.5D CNC 圆边与定制硅胶底胶。',
    specs: [
      { label: '尺寸', value: '490×420×2.6mm' },
      { label: '类型', value: '涂层均衡钢化玻璃垫' },
      { label: '搭配', value: '建议配冰袖与耐磨脚贴' },
    ],
    driver: { name: '免驱硬件', tip: '每次上机前用超细纤维布擦净表面颗粒。' },
  },
  {
    id: 'kirisame_hyori',
    name: 'Kirisame 雾雨 / Hyori (氷璃 玻璃垫)',
    brand: 'Kirisame',
    category: 'mousepad',
    imagePath: base('kirisame_hyori'),
    matchers: [/kirisame/i, /雾雨/i, /氷璃/i, /hyori/i],
    summary: 'Kirisame 雾雨系列微蚀刻钢化玻璃鼠标垫（无涂层速度向），滑动顺滑跟手，国内 Apex 职业与主播热门。',
    specs: [
      { label: '尺寸', value: '490×420×3mm' },
      { label: '类型', value: '微蚀刻无涂层玻璃垫' },
      { label: '底胶', value: '全铺硅胶防滑' },
    ],
    driver: { name: '免驱硬件', tip: '建议配合冰袖与 PTFE 圆点脚贴减少摩擦与杂音。' },
  },
  {
    id: 'abyssgaming_kongling',
    name: 'AbyssGaming 空翎 (玻璃垫)',
    brand: 'AbyssGaming',
    category: 'mousepad',
    imagePath: base('abyssgaming_kongling'),
    matchers: [/空翎/i, /有翼\s*[-–—]?\s*alatus/i],
    summary: 'AbyssGaming 二次元原画超薄钢化玻璃垫，表面顺滑度高，多位国内 Apex 选手/主播高频出镜。',
    specs: [
      { label: '尺寸', value: '490×420×2mm' },
      { label: '材质', value: '钢化玻璃' },
      { label: '特点', value: '低启动阻力 · 适合跟枪' },
    ],
    driver: { name: '免驱硬件', tip: '开局前轻拭灰尘颗粒，建议配冰袖使用。' },
  },
  {
    id: 'abyssgaming_scarlet',
    name: 'AbyssGaming 紅玉 / Scarlet (玻璃垫)',
    brand: 'AbyssGaming',
    category: 'mousepad',
    imagePath: base('abyssgaming_scarlet'),
    matchers: [/红玉/i, /紅玉/i, /scarlet/i],
    summary: 'AbyssGaming 2mm 玻璃厚涂层型二次元玻璃垫（画师 @washiya0），滑中带控、变向停枪稳定。',
    specs: [
      { label: '尺寸', value: '490×420×3mm（玻璃 2mm）' },
      { label: '类型', value: '涂层钢化玻璃垫' },
      { label: '特点', value: '兼顾顺滑与制动感' },
    ],
    driver: { name: '免驱硬件', tip: '避免尖锐硬物磕碰边缘，用微湿超细布擦拭即可。' },
  },
  {
    id: 'reject_orbit_glass',
    name: 'REJECT × Arbiter Studio ORBIT GLASS',
    brand: 'REJECT / Arbiter Studio',
    category: 'mousepad',
    imagePath: base('reject_orbit_glass'),
    matchers: [/orbit\s*glass/i],
    summary: '日本电竞俱乐部 REJECT 与 Arbiter Studio 联名限量钢化玻璃垫（图为 dtto. REAPER 版）。',
    specs: [
      { label: '材质', value: '微蚀刻钢化玻璃' },
      { label: '定位', value: '低摩擦高速电竞垫' },
    ],
    driver: { name: '免驱硬件', tip: '搭配耐磨脚贴与冰袖使用手感更稳定。' },
  },
  {
    id: 'talongames_s4_zero_day',
    name: 'TALONGAMES 雕鸦 S4 零日 (玻璃垫)',
    brand: 'TALONGAMES',
    category: 'mousepad',
    imagePath: base('talongames_s4_zero_day'),
    matchers: [/雕鸦\s*s4/i, /zero\s*day/i, /talongames\s*s4/i],
    summary: '1.0mm 超薄日本 AGC 钢化玻璃配 FeatherGlide 涂层，主打轻盈启动与均衡急停控制感。',
    specs: [
      { label: '尺寸', value: '490×420mm（玻璃 1mm / 总厚约 2mm）' },
      { label: '类型', value: '均衡涂层玻璃垫' },
      { label: '工艺', value: '2.5D CNC 圆弧倒角' },
    ],
    driver: { name: '免驱硬件', tip: '无需软件，用随附微纤布清洁即可。' },
  },
  {
    id: 'psyche_gear_blaze',
    name: 'PSYCHE GEAR SPD-01 BLAZE (玻璃垫)',
    brand: 'PSYCHE GEAR',
    category: 'mousepad',
    imagePath: base('psyche_gear_blaze'),
    matchers: [/psyche\s*gear.*(?:spd-?01|blaze)/i, /\bblaze\b/i],
    summary: '全球限量 1000 张的涂层速度型钢化玻璃垫，大颗粒纹理反馈配合稳定追踪手感。',
    specs: [
      { label: '类型', value: '限量涂层速度玻璃垫' },
      { label: '尺寸', value: '490×420mm' },
    ],
    driver: { name: '免驱硬件', tip: '免驱使用，建议配合干净圆点脚贴。' },
  },
  {
    id: 'xraypad_aqua_control_ii',
    name: 'X-raypad Aqua Control II',
    brand: 'X-raypad',
    category: 'mousepad',
    imagePath: base('xraypad_aqua_control_ii'),
    matchers: [/aqua\s*control/i],
    summary: '热门粗面混合编织布垫（AC2），汗手与潮湿环境下滑度依然稳定，定位清晰。',
    specs: [
      { label: '类型', value: '粗面速度偏控混合布垫' },
      { label: '厚度', value: '约 4mm' },
    ],
    driver: { name: '免驱硬件', tip: '免驱硬件，可定期手洗保持阻尼一致。' },
  },
  {
    id: 'odin_andromeda_pro',
    name: 'Odin Gaming Andromeda Pro',
    brand: 'Odin Gaming',
    category: 'mousepad',
    imagePath: base('odin_andromeda_pro'),
    matchers: [/andromeda/i],
    summary: 'Odin Gaming 顺滑高速布垫，大面积无缝包边，主打流畅长距离追踪。',
    specs: [
      { label: '类型', value: '高速顺滑布垫' },
      { label: '边缘', value: '低沉锁边' },
    ],
    driver: { name: '免驱硬件', tip: '免驱使用。' },
  },
  {
    id: 'wallhack_sp005',
    name: 'WALLHACK SP-005 / SP-004 (玻璃垫)',
    brand: 'WALLHACK',
    category: 'mousepad',
    imagePath: base('wallhack_sp005'),
    matchers: [/wallhack\s*sp-?00[45]/i, /skypad/i],
    summary: '钢化玻璃电竞垫，几乎零静摩擦且不受湿度影响，极度适合 Apex 连续追踪与长周期一致性训练。',
    specs: [
      { label: '材质', value: '微蚀刻钢化玻璃' },
      { label: '特点', value: '极低摩擦 · 不受潮' },
      { label: '搭配', value: '建议搭配冰袖 + 耐磨脚贴' },
    ],
    driver: { name: '免驱硬件', tip: '开局前用超细纤维布轻擦表面灰尘避免颗粒刮擦脚贴。' },
  },

  // ===== Headsets / Earbuds =====
  {
    id: 'logitech_g_pro_x_shroud',
    name: 'Logitech G PRO X Shroud Edition',
    brand: 'Logitech G',
    category: 'headset',
    imagePath: base('logitech_g_pro_x_shroud'),
    matchers: [/g\s*pro\s*x.*shroud/i],
    summary: '罗技与 Shroud 联名限定款 PRO X 头戴耳机，配 Blue VO!CE 麦克风与经典蓝黑配色。',
    specs: [
      { label: '单元', value: '50mm PRO-G' },
      { label: '麦克风', value: 'Blue VO!CE 降噪麦' },
    ],
    driver: {
      name: 'Logitech G HUB',
      url: 'https://www.logitechg.com/innovation/g-hub.html',
      tip: '调整耳机 EQ 与 Blue VO!CE 人声参数。',
    },
  },
  {
    id: 'moondrop_blessing_3',
    name: '水月雨 Moondrop Blessing 3',
    brand: 'Moondrop (水月雨)',
    category: 'headset',
    imagePath: base('moondrop_blessing_3'),
    matchers: [/blessing\s*3/i, /\bbl3\b/i, /水月雨/i],
    summary: '双动圈+四动铁圈铁入耳式 HiFi 耳机（BL3），解析与空间结像出色，Apex 职业选手与主播听脚步新宠。',
    specs: [
      { label: '结构', value: '2DD + 4BA 混合圈铁' },
      { label: '接口', value: '0.78mm 可换线 3.5mm' },
      { label: '特点', value: '轻便不压头 · 定位清晰' },
    ],
    driver: { name: '免驱 HiFi 入耳', tip: '直推即可出声；搭配独立声卡/小尾巴（如 DX5 II）底噪更低。' },
  },
  {
    id: 'sennheiser_hd_490_pro',
    name: 'Sennheiser HD 490 Pro',
    brand: 'Sennheiser',
    category: 'headset',
    imagePath: base('sennheiser_hd_490_pro'),
    matchers: [/hd\s*490\s*pro/i, /490\s*pro/i],
    summary: '森海塞尔新一代开放式监听耳机，附带两种可拆洗耳罩（监听/制作），长时间佩戴舒适且声场通透。',
    specs: [
      { label: '类型', value: '开放式头戴监听' },
      { label: '阻抗', value: '130Ω' },
      { label: '重量', value: '约 260g（不含线）' },
    ],
    driver: { name: '模拟免驱监听', tip: '建议搭配桌面解码耳放获得充足推力与清晰声场。' },
  },
  {
    id: 'sennheiser_game_zero',
    name: 'Sennheiser GAME ZERO',
    brand: 'Sennheiser / EPOS',
    category: 'headset',
    imagePath: base('sennheiser_game_zero'),
    matchers: [/game\s*zero/i],
    summary: '经典封闭式降噪头戴电竞耳机，可折叠设计与抬杆静音麦克风，隔音扎实。',
    specs: [
      { label: '类型', value: '封闭式头戴' },
      { label: '接口', value: '3.5mm 模拟' },
    ],
    driver: { name: '模拟免驱', tip: '即插即用，配合主板或独立声卡调节音量与增益。' },
  },
  {
    id: 'apple_earpods',
    name: 'Apple EarPods (3.5mm / 有线)',
    brand: 'Apple',
    category: 'headset',
    imagePath: base('apple_earpods'),
    matchers: [/earpods/i],
    summary: '轻量半入耳有线耳机，无数老派 FPS 职业选手居家训练或直播首选，零压迫且听感自然。',
    specs: [
      { label: '类型', value: '半入耳有线' },
      { label: '接口', value: '3.5mm（或 USB-C / Lightning 版本）' },
    ],
    driver: { name: '免驱即插即用', tip: '建议选择 3.5mm 版直插 PC 音频口降低延迟。' },
  },
  {
    id: 'hyperx_cloud_alpha_wireless',
    name: 'HyperX Cloud Alpha / 无线阿尔法',
    brand: 'HyperX',
    category: 'headset',
    imagePath: base('hyperx_cloud_alpha_wireless'),
    matchers: [/cloud\s*alpha/i, /无线阿尔法/i],
    summary: '经典双音腔头戴系列，无线版以超长续航（最高约 300 小时）与低延迟 2.4GHz 闻名。',
    specs: [
      { label: '单元', value: '50mm 双音腔' },
      { label: '连接', value: '2.4GHz 无线 / 有线版' },
      { label: '特点', value: '超长续航 · 舒适头梁' },
    ],
    driver: {
      name: 'HyperX NGENUITY',
      url: 'https://hyperx.com/pages/ngenuity',
      tip: '调整 EQ、查看剩余电量与升级无线固件。',
    },
  },
  {
    id: 'steelseries_arctis_nova_pro',
    name: 'SteelSeries Arctis Nova Pro',
    brand: 'SteelSeries',
    category: 'headset',
    imagePath: base('steelseries_arctis_nova_pro'),
    matchers: [/nova\s*pro/i],
    summary: '赛睿旗舰多平台头戴耳机，配备 GameDAC 基站与热插拔双电池（无线版），支持主动降噪。',
    specs: [
      { label: '单元', value: '40mm 高解析驱动' },
      { label: '特色', value: '双电池热插拔 / 基站 EQ' },
    ],
    driver: {
      name: 'SteelSeries GG (Sonar)',
      url: 'https://steelseries.com/gg',
      tip: 'Sonar 模块内提供游戏参数化 EQ 与麦克风降噪。',
    },
  },
  {
    id: 'turtle_beach_stealth_700_gen3',
    name: 'Turtle Beach Stealth 700 Gen 3',
    brand: 'Turtle Beach',
    category: 'headset',
    imagePath: base('turtle_beach_stealth_700_gen3'),
    matchers: [/stealth\s*700/i],
    summary: '60mm 双单元低延迟无线头戴耳机，支持双无线发射器一键切换 PC/主机。',
    specs: [
      { label: '单元', value: '60mm Eclipse 双驱动' },
      { label: '连接', value: '2.4GHz 双发射器 + 蓝牙' },
    ],
    driver: {
      name: 'Swarm II',
      url: 'https://www.turtlebeach.com/pages/audio-hub',
      tip: '配置 Superhuman Hearing 脚步模式、EQ 与固件更新。',
    },
  },
  {
    id: 'logitech_gpx2_headset',
    name: 'Logitech G PRO X 2 LIGHTSPEED',
    brand: 'Logitech G',
    category: 'headset',
    imagePath: base('logitech_gpx2_headset'),
    matchers: [/g\s*pro\s*x\s*2.*headset/i, /logitech\s*pro\s*x\s*wireless/i],
    summary: '50mm 石墨烯单元无线竞技耳机，支持低延迟 LIGHTSPEED 连接，适合脚步声与中高频定位。',
    specs: [
      { label: '单元', value: '50mm 石墨烯' },
      { label: '连接', value: 'LIGHTSPEED 无线 / 蓝牙 / 3.5mm' },
      { label: '麦克风', value: '可拆卸心形麦' },
    ],
    driver: {
      name: 'Logitech G HUB',
      url: 'https://www.logitechg.com/innovation/g-hub.html',
      tip: '可调 EQ 增强脚步频段与 Blue VO!CE 麦克风降噪。',
    },
  },
  {
    id: 'razer_blackshark_v2_pro',
    name: 'Razer BlackShark V2 Pro / V3 Pro',
    brand: 'Razer',
    category: 'headset',
    imagePath: base('razer_blackshark_v2_pro'),
    matchers: [/blackshark\s*v[23]\s*pro/i],
    summary: '轻量化赛事隔音头戴无线耳机，Apex 与射击赛场出镜率极高，麦克风收音清晰。',
    specs: [
      { label: '单元', value: '50mm TriForce 驱动' },
      { label: '连接', value: 'HyperSpeed 无线 / 蓝牙' },
      { label: '特点', value: '职业赛级被动隔音与轻量头梁' },
    ],
    driver: {
      name: 'Razer Synapse 4',
      url: 'https://www.razer.com/synapse-4',
      tip: '可调 EQ、游戏音效预设与麦克风电平。',
    },
  },
  {
    id: 'sony_inzone_h9',
    name: 'Sony INZONE H9',
    brand: 'Sony',
    category: 'headset',
    imagePath: base('sony_inzone_h9'),
    matchers: [/inzone\s*h9\b(?!\s*(?:ii\b|Ⅱ|2\b))/i],
    summary: '索尼主动降噪无线电竞头戴耳机，耳罩软舒适，支持环境声通透与低延迟 2.4GHz。',
    specs: [
      { label: '类型', value: '无线头戴 · 主动降噪' },
      { label: '连接', value: '2.4GHz 接收器 + 蓝牙双连' },
    ],
    driver: {
      name: 'Sony INZONE Hub',
      url: 'https://www.sony.com/electronics/support/software/00282192',
      tip: '设置均衡器、降噪档位与 360 空间音效个人化。',
    },
  },
  {
    id: 'hyperx_cloud_ii',
    name: 'HyperX Cloud II / III',
    brand: 'HyperX',
    category: 'headset',
    imagePath: base('hyperx_cloud_ii'),
    matchers: [/hyperx\s*cloud\s*(ii|2|iii|3|flight)/i],
    summary: '经久不衰的竞技舒适头戴系列，耳罩包裹感佳、低频扎实。',
    specs: [
      { label: '类型', value: '封闭式头戴' },
      { label: '单元', value: '53mm' },
      { label: '接口', value: 'USB 声卡 / 3.5mm / 无线' },
    ],
    driver: {
      name: 'HyperX NGENUITY',
      url: 'https://hyperx.com/pages/ngenuity',
      tip: '管理虚拟声效、EQ 与无线版电量固件。',
    },
  },
  {
    id: 'hyperx_cloud_earbuds',
    name: 'HyperX Cloud Earbuds',
    brand: 'HyperX',
    category: 'headset',
    imagePath: base('hyperx_cloud_earbuds'),
    matchers: [/cloud\s*earbuds/i],
    summary: '轻便不压头发的有线入耳式耳机，适合长时间直播或线下外接隔音耳罩。',
    specs: [
      { label: '类型', value: '有线入耳式' },
      { label: '接口', value: '3.5mm L 型插头' },
    ],
    driver: { name: '免驱即插即用', tip: '直接插主板声卡或外置解码耳放使用。' },
  },
  {
    id: 'beyerdynamic_dt990',
    name: 'beyerdynamic DT 990 Pro',
    brand: 'beyerdynamic',
    category: 'headset',
    imagePath: base('beyerdynamic_dt990'),
    matchers: [/dt\s*990\s*pro/i],
    summary: '德国拜雅开放式监听耳机，声场开阔自然，高阻抗版建议搭配外置声卡或耳放驱动。',
    specs: [
      { label: '类型', value: '开放式头戴监听' },
      { label: '阻抗', value: '80Ω / 250Ω 常见' },
      { label: '接口', value: '3.5mm / 6.35mm' },
    ],
    driver: { name: '模拟免驱', tip: '配合外置 DAC / 声卡控制增益与底噪。' },
  },
  {
    id: 'astro_a40',
    name: 'ASTRO A40 TR',
    brand: 'Logitech / ASTRO',
    category: 'headset',
    imagePath: base('astro_a40'),
    matchers: [/astro\s*a40/i],
    summary: '经典职业线下赛头戴耳机，常与 MixAmp 混音台搭配实现语音与游戏声比例即时旋钮调节。',
    specs: [
      { label: '类型', value: '有线头戴（可换隔音套件）' },
      { label: '接口', value: '3.5mm / MixAmp Pro TR' },
    ],
    driver: {
      name: 'ASTRO Command Center',
      url: 'https://www.astrogaming.com/software.html',
      tip: '搭配 MixAmp 自定义游戏 EQ、麦克风噪门与流输出。',
    },
  },

  // ===== Controllers =====
  {
    id: 'sony_dualshock_4',
    name: 'Sony DualShock 4',
    brand: 'Sony',
    category: 'controller',
    imagePath: base('sony_dualshock_4'),
    matchers: [/dualshock(?:\s*4)?\b/i, /\bds4\b/i, /\bps4\b/i],
    summary: 'Apex 手柄职业圈最经典的对称摇杆手柄，轻量紧凑，PC 玩家常配合有线低延迟使用。',
    specs: [
      { label: '布局', value: 'PS 对称双摇杆' },
      { label: '连接', value: 'Micro-USB 有线 / 蓝牙' },
      { label: '特点', value: '握持轻巧 · C 手友好' },
    ],
    driver: {
      name: 'Steam Input / 游戏原生支持',
      url: 'https://controller.dl.playstation.net/controller/lang/en/index.html',
      tip: 'Apex PC 原生直认 DualShock 4；尽量插线避免蓝牙延迟抖动。',
    },
  },
  {
    id: 'ps5_battle_beaver',
    name: 'Sony DualSense / Battle Beaver PS5',
    brand: 'Sony / Battle Beaver',
    category: 'controller',
    imagePath: base('ps5_battle_beaver'),
    matchers: [/battle\s*beaver/i, /du[ae]lsense/i, /\bps5\b/i],
    summary: '基于 PS5 DualSense 改装（或原厂），职业选手常加装背键与微动扳机，缩短蹲跳与开镜触发行程。',
    specs: [
      { label: '布局', value: 'PS 对称双摇杆' },
      { label: '接口', value: 'USB-C 有线（低延迟推荐）' },
      { label: '改装常见项', value: '背键 / 瞬发扳机 / 摇杆阻尼' },
    ],
    driver: {
      name: 'PlayStation Accessories',
      url: 'https://controller.dl.playstation.net/controller/lang/en/index.html',
      tip: '官方 PC 工具可用于更新 DualSense / DualSense Edge 固件与映射背键。',
    },
  },
  {
    id: 'gamesir_tarantula_8k',
    name: 'GameSir Tarantula 8K (小鸡九尾狐)',
    brand: 'GameSir (盖世小鸡)',
    category: 'controller',
    imagePath: base('gamesir_tarantula_8k'),
    matchers: [/tarantula/i, /九尾狐/i],
    summary: '对称布局高回报率有线竞技手柄（图为 MenaRD 限定绿配色），支持 8000Hz 轮询与高精度摇杆（职业选手 Lily 在用）。',
    specs: [
      { label: '布局', value: 'PS 对称双摇杆' },
      { label: '轮询率', value: '最高 8000Hz 有线' },
      { label: '特色', value: '高精度摇杆 / 多附加键' },
    ],
    driver: {
      name: 'GameSir Connect',
      url: 'https://gamesir.com/pages/software',
      tip: '在 PC 客户端调整摇杆死区、回报率与背键映射。',
    },
  },
  {
    id: 'gamesir_g7',
    name: 'GameSir G7 Pro / G7 SE / G7 HE',
    brand: 'GameSir (盖世小鸡)',
    category: 'controller',
    imagePath: base('gamesir_g7'),
    matchers: [/gamesir\s*g7/i, /\bg7\s*(pro|se|he)\b/i],
    summary: 'Xbox 授权高性价比霍尔/TMR 防漂移摇杆竞技手柄，支持 1000Hz 有线回报率与双背键，近两年 ALGS 手柄选手激增。',
    specs: [
      { label: '布局', value: 'Xbox 非对称双摇杆' },
      { label: '摇杆', value: '霍尔 / TMR 磁摇杆' },
      { label: '轮询率', value: '最高 1000Hz 有线' },
    ],
    driver: {
      name: 'GameSir Nexus',
      url: 'https://gamesir.com/pages/software',
      tip: '微软商店下载 GameSir Nexus 可调 0 死区、1000Hz 回报率与背键映射。',
    },
  },
  {
    id: 'razer_wolverine_v3_pro',
    name: 'Razer Wolverine V3 Pro',
    brand: 'Razer',
    category: 'controller',
    imagePath: base('razer_wolverine_v3_pro'),
    matchers: [/wolverine\s*v3/i],
    summary: 'Xbox 非对称布局旗舰无线竞技手柄，配备霍尔效应摇杆、6 颗可编程按键与鼠标级微动肩键。',
    specs: [
      { label: '布局', value: 'Xbox 非对称双摇杆' },
      { label: '摇杆', value: '霍尔效应防漂移' },
      { label: '附加按键', value: '4 背键 + 2 顶部爪键' },
    ],
    driver: {
      name: 'Razer Controller App',
      url: 'https://www.razer.com/gaming-controllers/razer-wolverine-v3-pro',
      tip: '支持设置背键映射、摇杆死区与扳机行程模式。',
    },
  },
  {
    id: 'razer_wolverine_v2',
    name: 'Razer Wolverine V2 / Ultimate / Tournament',
    brand: 'Razer',
    category: 'controller',
    imagePath: base('razer_wolverine_v2'),
    matchers: [/wolverine/i],
    summary: '雷蛇经典有线 Xbox 布局竞技手柄，机械微动按键手感清脆并带顶部额外肩键。',
    specs: [
      { label: '布局', value: 'Xbox 非对称双摇杆' },
      { label: '连接', value: 'USB 有线低延迟' },
    ],
    driver: {
      name: 'Razer Controller Setup',
      url: 'https://www.razer.com/synapse-4',
      tip: '配置自定义多功能按键映射与灵敏度离合器。',
    },
  },
  {
    id: 'xbox_elite_series_2',
    name: 'Microsoft Xbox Elite Series 2',
    brand: 'Microsoft Xbox',
    category: 'controller',
    imagePath: base('xbox_elite_series_2'),
    matchers: [/xbox\s*elite/i, /elite\s*series\s*2/i],
    summary: '微软官方精英二代手柄，支持摇杆张力调节、三段扳机锁与四枚可拆卸金属背键。',
    specs: [
      { label: '布局', value: 'Xbox 非对称双摇杆' },
      { label: '附加按键', value: '4 枚金属背键' },
    ],
    driver: { name: 'Xbox Accessories', tip: '在微软商店应用内可自定义摇杆响应曲线与背键映射。' },
  },
  {
    id: 'xbox_series_controller',
    name: 'Microsoft Xbox Series X / One Controller',
    brand: 'Microsoft Xbox',
    category: 'controller',
    imagePath: base('xbox_series_controller'),
    matchers: [/xbox\s*(series|one|wireless)?/i],
    summary: 'Windows PC 原生即插即用非对称手柄，建议有线直连减少蓝牙延迟抖动。',
    specs: [
      { label: '布局', value: 'Xbox 非对称双摇杆' },
      { label: '连接', value: 'USB-C 有线 / 2.4G 适配器 / 蓝牙' },
    ],
    driver: { name: 'Xbox Accessories', tip: '保持手柄固件为最新版本即可。' },
  },
  {
    id: 'scuf_impact',
    name: 'SCUF Impact',
    brand: 'SCUF',
    category: 'controller',
    imagePath: base('scuf_impact'),
    matchers: [/scuf\s*impact/i],
    summary: '基于 PS4 架构加宽握把的四背键定制竞技手柄，欧美手柄选手经典装备。',
    specs: [
      { label: '布局', value: 'PS 对称双摇杆' },
      { label: '附加按键', value: '4 枚可拆卸背键' },
    ],
    driver: { name: '免驱 / 磁力改键', tip: '支持 EMR 磁力钥匙快速重映射背键。' },
  },
  {
    id: 'scuf_infinity4ps',
    name: 'SCUF Infinity4PS PRO',
    brand: 'SCUF',
    category: 'controller',
    imagePath: base('scuf_infinity4ps'),
    matchers: [/infinity\s*4ps/i],
    summary: '沿用标准 DualShock 4 握持尺寸的双背键赛事定制手柄。',
    specs: [
      { label: '布局', value: 'PS 对称双摇杆' },
      { label: '附加按键', value: '2 枚背键' },
    ],
    driver: { name: '免驱 / 磁力改键', tip: '建议 USB 有线连接 PC 获得稳定回报率。' },
  },
  {
    id: 'scuf_reflex',
    name: 'SCUF Reflex / Reflex FPS',
    brand: 'SCUF',
    category: 'controller',
    imagePath: base('scuf_reflex'),
    matchers: [/scuf\s*reflex/i],
    summary: '基于 PS5 DualSense 的四背键定制手柄，FPS 版配备鼠标微动级瞬发扳机。',
    specs: [
      { label: '布局', value: 'PS 对称双摇杆' },
      { label: '附加按键', value: '4 枚背键 · 瞬发扳机' },
    ],
    driver: { name: '板载配置切换', tip: '背面模式键可循环切换 3 组背键映射。' },
  },
  {
    id: 'scuf_prestige',
    name: 'SCUF Prestige / Instinct Pro',
    brand: 'SCUF',
    category: 'controller',
    imagePath: base('scuf_prestige'),
    matchers: [/scuf\s*(prestige|instinct)/i],
    summary: 'SCUF Xbox 非对称布局四背键定制竞技手柄，配防滑握把与瞬发扳机切换。',
    specs: [
      { label: '布局', value: 'Xbox 非对称双摇杆' },
      { label: '附加按键', value: '4 枚背键' },
    ],
    driver: { name: '板载配置切换', tip: '建议有线连接 PC 使用。' },
  },
  {
    id: 'void_gaming_intuition',
    name: 'Void Gaming INTUITION / Custom',
    brand: 'Void Gaming',
    category: 'controller',
    imagePath: base('void_gaming_intuition'),
    matchers: [/void\s*gaming/i, /\bintuition\b/i],
    summary: '日本定制竞技手柄品牌，APAC-N 赛区职业选手常用微动扳机与背键改装方案。',
    specs: [
      { label: '布局', value: 'PS 对称双摇杆' },
      { label: '特色', value: '日系定制微动扳机与背键' },
    ],
    driver: { name: '免驱 / 原生直认', tip: '建议有线连接 PC 游玩 Apex。' },
  },
  {
    id: 'astro_c40_tr',
    name: 'ASTRO C40 TR',
    brand: 'ASTRO',
    category: 'controller',
    imagePath: base('astro_c40_tr'),
    matchers: [/astro\s*c40/i, /\bc40\s*tr\b/i],
    summary: '模块化可互换摇杆/十字键位置的无线竞技手柄，配双背键与可调死区软件。',
    specs: [
      { label: '特色', value: '对称/非对称模块化互换' },
      { label: '附加按键', value: '2 枚背键' },
    ],
    driver: { name: 'ASTRO C40 TR Configuration', tip: '可在 PC 软件中调整摇杆灵敏度曲线与扳机死区。' },
  },
  {
    id: 'nacon_revolution_5_pro',
    name: 'NACON Revolution 5 Pro',
    brand: 'NACON',
    category: 'controller',
    imagePath: base('nacon_revolution_5_pro'),
    matchers: [/nacon\s*revolution/i],
    summary: 'PS 官方授权霍尔效应防漂移摇杆非对称竞技手柄，配 4 背键与扳机锁。',
    specs: [
      { label: '摇杆', value: '霍尔效应磁摇杆' },
      { label: '附加按键', value: '4 枚背键' },
    ],
    driver: { name: 'NACON Revolution App', tip: '支持自定义摇杆响应曲线与背键映射。' },
  },
];

export function getPeripheralImageUrl(item: PeripheralCatalogItem): string {
  return `${import.meta.env.BASE_URL}${item.imagePath}`;
}

const MULTI_PERIPHERAL_SEP_RE = /\s*(?:(?<!\/)\/(?!\/)|[&＆、])\s*/;

function matchSinglePeripheralCatalog(rawText: string, category?: PeripheralCategory): PeripheralCatalogItem | null {
  const candidates = category
    ? PERIPHERAL_CATALOG.filter((item) => item.category === category)
    : PERIPHERAL_CATALOG;
  for (const item of candidates) {
    if (item.matchers.some((re) => re.test(rawText))) {
      return item;
    }
  }
  return null;
}

export function matchPeripheralCatalogItems(rawText?: string | null, category?: PeripheralCategory): PeripheralCatalogItem[] {
  if (!rawText) return [];
  const label = peripheralModelLabel(rawText);
  if (!MULTI_PERIPHERAL_SEP_RE.test(label)) {
    const single = matchSinglePeripheralCatalog(rawText, category);
    return single ? [single] : [];
  }
  const seen = new Set<string>();
  const matches: PeripheralCatalogItem[] = [];
  for (const segment of label.split(MULTI_PERIPHERAL_SEP_RE).map((s) => s.trim()).filter(Boolean)) {
    const matched = matchSinglePeripheralCatalog(segment, category);
    if (matched && !seen.has(matched.id)) {
      seen.add(matched.id);
      matches.push(matched);
    }
  }
  if (matches.length === 0) {
    const fallback = matchSinglePeripheralCatalog(rawText, category);
    if (fallback) matches.push(fallback);
  }
  return matches;
}

export function matchesPeripheralCatalogItem(rawText: string | null | undefined, item: PeripheralCatalogItem): boolean {
  return matchPeripheralCatalogItems(rawText, item.category).some((matched) => matched.id === item.id);
}

export function matchPeripheralCatalog(rawText?: string | null, category?: PeripheralCategory): PeripheralCatalogItem | null {
  return matchPeripheralCatalogItems(rawText, category)[0] ?? null;
}

export function getPeripheralById(id: string): PeripheralCatalogItem | undefined {
  return PERIPHERAL_CATALOG.find((item) => item.id === id);
}

export const RANKED_PERIPHERAL_CATEGORIES = ['mouse', 'keyboard', 'monitor', 'controller'] as const;
export type RankedPeripheralCategory = (typeof RANKED_PERIPHERAL_CATEGORIES)[number];

export interface PeripheralUsageSourcePlayer {
  id: string;
  wikiTitle?: string;
  verifiedDate?: string;
  lastUpdated?: string;
  hardwareUpdated?: string;
  links?: { liquipedia?: string };
  peripherals?: Partial<Record<PeripheralCategory, string | undefined>> & { updatedAt?: string; earphones?: string };
}

export interface PeripheralUsageEntry {
  rank: number;
  key: string;
  name: string;
  brand: string;
  count: number;
  sharePct: number;
  catalogItem: PeripheralCatalogItem | null;
}

export interface PeripheralUsageRanking {
  category: PeripheralCategory;
  totalPlayers: number;
  uniqueModels: number;
  entries: PeripheralUsageEntry[];
}

const PLACEHOLDER_PERIPHERAL_RE = /^(?:[-–—]+|n\/?a|none|null|unknown|tbd|\?|暂无|未知|无)$/i;
const BARE_BRAND_ONLY_RE = /^(?:asus|aoc|alienware|acer|benq|zowie|logitech(?:\s*g)?|razer|sony|scuf|corsair|steelseries|hyperx|microsoft|xbox|msi|lg|samsung|dell|hp|gigabyte|ducky|finalmouse|wooting|glorious|pulsar|lamzu|xtrfy|vaxee|artisan|gamesir|astro|nacon)$/i;

const KNOWN_BRAND_RULES: Array<[RegExp, string]> = [
  [/\blogitech\b|罗技/i, 'Logitech G'],
  [/\brazer\b|雷蛇/i, 'Razer'],
  [/\b(?:benq|zowie)\b|卓威/i, 'ZOWIE'],
  [/\b(?:asus|rog|tuf)\b|华硕/i, 'ASUS'],
  [/\bsony\b|\binzone\b|索尼/i, 'Sony'],
  [/\balienware\b|外星人/i, 'Alienware'],
  [/\bacer\b|宏碁/i, 'Acer'],
  [/\baoc\b/i, 'AOC'],
  [/\bmsi\b|微星/i, 'MSI'],
  [/\blg\b/i, 'LG'],
  [/\bsamsung\b|三星/i, 'Samsung'],
  [/\bdell\b|戴尔/i, 'Dell'],
  [/\bviewsonic\b|优派/i, 'ViewSonic'],
  [/\bi-?o\s*data\b|gigacrysta/i, 'I-O DATA'],
  [/\bgigabyte\b|\baorus\b|技嘉/i, 'Gigabyte'],
  [/\b(?:hp|omen)\b/i, 'HP OMEN'],
  [/\bcorsair\b|海盗船/i, 'CORSAIR'],
  [/\bsteelseries\b|赛睿/i, 'SteelSeries'],
  [/\bhyperx\b/i, 'HyperX'],
  [/\bwooting\b/i, 'Wooting'],
  [/\bducky\b/i, 'Ducky'],
  [/\bfinalmouse\b/i, 'Finalmouse'],
  [/\bendgame\s*gear\b/i, 'Endgame Gear'],
  [/\bglorious\b/i, 'Glorious'],
  [/\bpulsar\b/i, 'Pulsar'],
  [/\blamzu\b/i, 'LAMZU'],
  [/\bxtrfy\b/i, 'Xtrfy'],
  [/\bcooler\s*master\b/i, 'Cooler Master'],
  [/\bg-?wolves\b|游狼/i, 'G-Wolves'],
  [/\bvaxee\b/i, 'VAXEE'],
  [/\bninjutso\b/i, 'Ninjutso'],
  [/\broccat\b/i, 'ROCCAT'],
  [/\bscuf\b/i, 'SCUF'],
  [/\b(?:xbox|microsoft)\b/i, 'Microsoft Xbox'],
  [/\bgamesir\b|小鸡/i, 'GameSir'],
  [/\bbattle\s*beaver\b/i, 'Battle Beaver'],
  [/\bastro\b/i, 'ASTRO'],
  [/\bnacon\b/i, 'NACON'],
  [/\bvoid\s*gaming\b/i, 'Void Gaming'],
  [/\bdrunkdeer\b|醉鹿/i, 'DrunkDeer'],
  [/\bkeychron\b/i, 'Keychron'],
  [/\bvarmilo\b|阿米洛/i, 'Varmilo'],
  [/\bleopold\b/i, 'Leopold'],
  [/\bfilco\b/i, 'Filco'],
  [/\bakko\b/i, 'Akko'],
  [/\b(?:skyloong|epomaker)\b/i, 'Skyloong'],
  [/\banne\s*pro\b/i, 'Obinslab'],
  [/\b(?:artisan|剑匠)\b/i, 'Artisan'],
  [/\b(?:sennheiser|epos)\b|森海/i, 'Sennheiser'],
  [/\bbeyerdynamic\b|拜雅/i, 'beyerdynamic'],
  [/\bapple\b|earpods/i, 'Apple'],
  [/\bshure\b/i, 'Shure'],
  [/\bbose\b/i, 'Bose'],
  [/\b(?:iiyama|eizo|philips|lenovo|pixio|sceptre|koorui|hkc|ktc|titan\s*army)\b/i, '显示器品牌'],
];

export function inferPeripheralBrand(raw: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  for (const [re, label] of KNOWN_BRAND_RULES) {
    if (re.test(cleaned)) {
      if (label === '显示器品牌') {
        const first = cleaned.split(/\s+/)[0];
        return first ? `${first} · 百科收录` : '百科收录';
      }
      return `${label} · 百科收录`;
    }
  }
  const firstToken = cleaned.split(/\s+/)[0] || '';
  if (/^[A-Za-z][A-Za-z0-9-]{1,15}$/.test(firstToken)) {
    return `${firstToken} · 百科收录`;
  }
  return '百科收录';
}

export function getPeripheralUsagePlayerKey(player: PeripheralUsageSourcePlayer): string {
  const wikiUrl = player.links?.liquipedia;
  if (wikiUrl) {
    const match = wikiUrl.match(/\/apexlegends\/([^?#]+)/i);
    if (match?.[1]) {
      try {
        return `wiki:${decodeURIComponent(match[1]).replace(/\s+/g, '_')}`;
      } catch {
        return `wiki:${match[1].replace(/\s+/g, '_')}`;
      }
    }
  }
  if (player.wikiTitle) {
    return `wiki:${player.wikiTitle.trim().replace(/\s+/g, '_')}`;
  }
  return `id:${player.id.trim().toLowerCase()}`;
}

// Short labels only. Matching and search still use the original equipment record.
export function peripheralModelLabel(raw: string): string {
  return raw.replace(/\s*(?:（[^）]*）|\([^)]*\))/gu, '').trim() || raw;
}

export function normalizePeripheralRawText(raw?: string | null): string {
  if (!raw) return '';
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned || PLACEHOLDER_PERIPHERAL_RE.test(cleaned) || BARE_BRAND_ONLY_RE.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function extractIsoDate(value?: string): string {
  if (!value) return '';
  const m = value.match(/\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : '';
}

export interface ResolvedPeripheralUser<
  TCurated extends PeripheralUsageSourcePlayer = PeripheralUsageSourcePlayer,
  TWiki extends PeripheralUsageSourcePlayer = PeripheralUsageSourcePlayer,
> {
  playerKey: string;
  source: 'curated' | 'wiki';
  raw: string;
  curated?: TCurated;
  wiki?: TWiki;
}

export function resolveEffectivePeripheralUsers<
  TCurated extends PeripheralUsageSourcePlayer,
  TWiki extends PeripheralUsageSourcePlayer,
>(
  category: PeripheralCategory,
  curatedPlayers: TCurated[],
  wikiPlayers: TWiki[],
): Array<ResolvedPeripheralUser<TCurated, TWiki>> {
  const curatedByKey = new Map<string, { player: TCurated; raw: string; date: string }>();
  const wikiByKey = new Map<string, { player: TWiki; raw: string; date: string }>();
  const orderedKeys: string[] = [];
  const seen = new Set<string>();

  const registerKey = (k: string) => {
    if (!seen.has(k)) {
      seen.add(k);
      orderedKeys.push(k);
    }
  };

  for (const player of curatedPlayers) {
    const raw = normalizePeripheralRawText(player.peripherals?.[category]) ||
      (category === 'headset' ? normalizePeripheralRawText(player.peripherals?.earphones) : '');
    if (!raw) continue;
    const key = getPeripheralUsagePlayerKey(player);
    const date = extractIsoDate(player.peripherals?.updatedAt) || extractIsoDate(player.verifiedDate);
    const prev = curatedByKey.get(key);
    if (!prev || (date && (!prev.date || date > prev.date))) {
      curatedByKey.set(key, { player, raw, date });
    }
    registerKey(key);
  }

  for (const player of wikiPlayers) {
    const raw = normalizePeripheralRawText(player.peripherals?.[category]);
    if (!raw) continue;
    const key = getPeripheralUsagePlayerKey(player);
    const date = extractIsoDate(player.hardwareUpdated) || extractIsoDate(player.lastUpdated);
    const prev = wikiByKey.get(key);
    if (!prev || (date && (!prev.date || date > prev.date))) {
      wikiByKey.set(key, { player, raw, date });
    }
    registerKey(key);
  }

  const resolved: Array<ResolvedPeripheralUser<TCurated, TWiki>> = [];
  for (const key of orderedKeys) {
    const c = curatedByKey.get(key);
    const w = wikiByKey.get(key);
    if (c && w) {
      const wikiIsNewer = Boolean(w.date && c.date && w.date > c.date && w.raw.toLowerCase() !== c.raw.toLowerCase());
      if (wikiIsNewer) {
        resolved.push({ playerKey: key, source: 'wiki', raw: w.raw, curated: c.player, wiki: w.player });
      } else {
        resolved.push({ playerKey: key, source: 'curated', raw: c.raw, curated: c.player, wiki: w.player });
      }
    } else if (c) {
      resolved.push({ playerKey: key, source: 'curated', raw: c.raw, curated: c.player });
    } else if (w) {
      resolved.push({ playerKey: key, source: 'wiki', raw: w.raw, wiki: w.player });
    }
  }
  return resolved;
}

export interface MatchedPeripheralCatalogUsers<
  TCurated extends PeripheralUsageSourcePlayer = PeripheralUsageSourcePlayer,
  TWiki extends PeripheralUsageSourcePlayer = PeripheralUsageSourcePlayer,
> {
  curated: Array<{ player: TCurated; raw: string }>;
  wiki: Array<{ player: TWiki; raw: string }>;
  curatedIds: Set<string>;
  wikiIds: Set<string>;
}

export function findPeripheralCatalogUsers<
  TCurated extends PeripheralUsageSourcePlayer,
  TWiki extends PeripheralUsageSourcePlayer,
>(
  item: PeripheralCatalogItem,
  curatedPlayers: TCurated[],
  wikiPlayers: TWiki[],
): MatchedPeripheralCatalogUsers<TCurated, TWiki> {
  const resolved = resolveEffectivePeripheralUsers(item.category, curatedPlayers, wikiPlayers);
  const curated: Array<{ player: TCurated; raw: string }> = [];
  const wiki: Array<{ player: TWiki; raw: string }> = [];
  const curatedIds = new Set<string>();
  const wikiIds = new Set<string>();

  for (const entry of resolved) {
    const earphones = item.category === 'headset' ? entry.curated?.peripherals?.earphones : undefined;
    if (earphones && matchesPeripheralCatalogItem(earphones, item) && entry.curated) {
      curated.push({ player: entry.curated, raw: earphones });
      curatedIds.add(entry.curated.id);
      if (entry.wiki) wikiIds.add(entry.wiki.id);
      continue;
    }
    if (!matchesPeripheralCatalogItem(entry.raw, item)) continue;
    if (entry.source === 'curated' && entry.curated) {
      curated.push({ player: entry.curated, raw: entry.raw });
      curatedIds.add(entry.curated.id);
      if (entry.wiki) wikiIds.add(entry.wiki.id);
    } else if (entry.wiki) {
      wiki.push({ player: entry.wiki, raw: entry.raw });
      wikiIds.add(entry.wiki.id);
    }
  }

  return { curated, wiki, curatedIds, wikiIds };
}

export function buildPeripheralUsageRanking(
  category: PeripheralCategory,
  curatedPlayers: PeripheralUsageSourcePlayer[],
  wikiPlayers: PeripheralUsageSourcePlayer[],
): PeripheralUsageRanking {
  const effectiveUsers = resolveEffectivePeripheralUsers(category, curatedPlayers, wikiPlayers);
  const buckets = new Map<
    string,
    {
      key: string;
      name: string;
      brand: string;
      count: number;
      catalogItem: PeripheralCatalogItem | null;
    }
  >();

  for (const user of effectiveUsers) {
    const matchedItems = matchPeripheralCatalogItems(user.raw, category);
    if (matchedItems.length > 0) {
      for (const matched of matchedItems) {
        const existing = buckets.get(matched.id);
        if (existing) {
          existing.count += 1;
        } else {
          buckets.set(matched.id, {
            key: matched.id,
            name: matched.name,
            brand: matched.brand,
            count: 1,
            catalogItem: matched,
          });
        }
      }
      continue;
    }

    const normRawKey = user.raw.toLowerCase().replace(/[\s_-]+/g, ' ').trim();
    const bucketKey = `raw:${normRawKey}`;
    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.count += 1;
      continue;
    }

    buckets.set(bucketKey, {
      key: bucketKey,
      name: user.raw,
      brand: inferPeripheralBrand(user.raw),
      count: 1,
      catalogItem: null,
    });
  }

  const totalPlayers = effectiveUsers.length;
  const sorted = Array.from(buckets.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (Boolean(a.catalogItem) !== Boolean(b.catalogItem)) {
      return a.catalogItem ? -1 : 1;
    }
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  const entries: PeripheralUsageEntry[] = sorted.map((item, idx) => ({
    rank: idx + 1,
    key: item.key,
    name: item.name,
    brand: item.brand,
    count: item.count,
    sharePct: totalPlayers > 0 ? Math.round((item.count / totalPlayers) * 1000) / 10 : 0,
    catalogItem: item.catalogItem,
  }));

  return {
    category,
    totalPlayers,
    uniqueModels: entries.length,
    entries,
  };
}

