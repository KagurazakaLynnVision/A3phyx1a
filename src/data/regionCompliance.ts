export interface NormalizedRegion {
  code: string;
  labelEn: string;
  labelCn: string;
  displayLabel: string;
  flagKind: 'chinese-taipei-olympic' | 'svg' | 'emoji' | 'none';
  iso2?: string;
  emoji?: string;
}

const regions = new Map<string, NormalizedRegion>();

function register(info: NormalizedRegion, ...aliases: string[]) {
  for (const key of [info.code, info.labelEn, info.labelCn, info.displayLabel, ...aliases]) {
    regions.set(key.toLowerCase(), info);
  }
}

register({
  code: '', labelEn: '', labelCn: '未标注', displayLabel: '未标注', flagKind: 'none',
}, 'xx', 'non-representing');

register({
  code: 'TPE', labelEn: 'Chinese Taipei', labelCn: '中国台北',
  displayLabel: 'Chinese Taipei (中国台北)', flagKind: 'chinese-taipei-olympic',
}, 'taiwan', 'taiwan, province of china', 'roc', 'tw', '台湾', '台灣');

register({
  code: 'HKG', labelEn: 'Hong Kong, China', labelCn: '中国香港',
  displayLabel: 'Hong Kong, China (中国香港)', flagKind: 'svg', iso2: 'hk', emoji: '🇭🇰',
}, 'hong kong', 'hk', '香港');

register({
  code: 'MAC', labelEn: 'Macau, China', labelCn: '中国澳门',
  displayLabel: 'Macau, China (中国澳门)', flagKind: 'svg', iso2: 'mo', emoji: '🇲🇴',
}, 'macau', 'macao', 'macao, china', 'mo', '澳门');

const countries = [
  ['ARG', 'ar', 'Argentina', '阿根廷', '🇦🇷'],
  ['AUS', 'au', 'Australia', '澳大利亚', '🇦🇺'],
  ['AUT', 'at', 'Austria', '奥地利', '🇦🇹'],
  ['BLR', 'by', 'Belarus', '白俄罗斯', '🇧🇾'],
  ['BEL', 'be', 'Belgium', '比利时', '🇧🇪'],
  ['BIH', 'ba', 'Bosnia and Herzegovina', '波黑', '🇧🇦'],
  ['BRA', 'br', 'Brazil', '巴西', '🇧🇷'],
  ['CAN', 'ca', 'Canada', '加拿大', '🇨🇦'],
  ['CHI', 'cl', 'Chile', '智利', '🇨🇱'],
  ['CHN', 'cn', 'China', '中国', '🇨🇳'],
  ['COL', 'co', 'Colombia', '哥伦比亚', '🇨🇴'],
  ['COK', 'ck', 'Cook Islands', '库克群岛', '🇨🇰'],
  ['CRO', 'hr', 'Croatia', '克罗地亚', '🇭🇷'],
  ['CZE', 'cz', 'Czech Republic', '捷克', '🇨🇿'],
  ['DEN', 'dk', 'Denmark', '丹麦', '🇩🇰'],
  ['DOM', 'do', 'Dominican Republic', '多米尼加', '🇩🇴'],
  ['ECU', 'ec', 'Ecuador', '厄瓜多尔', '🇪🇨'],
  ['EGY', 'eg', 'Egypt', '埃及', '🇪🇬'],
  ['EST', 'ee', 'Estonia', '爱沙尼亚', '🇪🇪'],
  ['FIN', 'fi', 'Finland', '芬兰', '🇫🇮'],
  ['FRA', 'fr', 'France', '法国', '🇫🇷'],
  ['GER', 'de', 'Germany', '德国', '🇩🇪'],
  ['GUA', 'gt', 'Guatemala', '危地马拉', '🇬🇹'],
  ['HON', 'hn', 'Honduras', '洪都拉斯', '🇭🇳'],
  ['HUN', 'hu', 'Hungary', '匈牙利', '🇭🇺'],
  ['IND', 'in', 'India', '印度', '🇮🇳'],
  ['INA', 'id', 'Indonesia', '印度尼西亚', '🇮🇩'],
  ['IRQ', 'iq', 'Iraq', '伊拉克', '🇮🇶'],
  ['IRL', 'ie', 'Ireland', '爱尔兰', '🇮🇪'],
  ['ITA', 'it', 'Italy', '意大利', '🇮🇹'],
  ['JPN', 'jp', 'Japan', '日本', '🇯🇵'],
  ['KAZ', 'kz', 'Kazakhstan', '哈萨克斯坦', '🇰🇿'],
  ['LAT', 'lv', 'Latvia', '拉脱维亚', '🇱🇻'],
  ['LTU', 'lt', 'Lithuania', '立陶宛', '🇱🇹'],
  ['MAS', 'my', 'Malaysia', '马来西亚', '🇲🇾'],
  ['MDV', 'mv', 'Maldives', '马尔代夫', '🇲🇻'],
  ['MEX', 'mx', 'Mexico', '墨西哥', '🇲🇽'],
  ['MAR', 'ma', 'Morocco', '摩洛哥', '🇲🇦'],
  ['NED', 'nl', 'Netherlands', '荷兰', '🇳🇱'],
  ['NZL', 'nz', 'New Zealand', '新西兰', '🇳🇿'],
  ['NOR', 'no', 'Norway', '挪威', '🇳🇴'],
  ['PLE', 'ps', 'Palestine', '巴勒斯坦', '🇵🇸'],
  ['PER', 'pe', 'Peru', '秘鲁', '🇵🇪'],
  ['PHI', 'ph', 'Philippines', '菲律宾', '🇵🇭'],
  ['POL', 'pl', 'Poland', '波兰', '🇵🇱'],
  ['POR', 'pt', 'Portugal', '葡萄牙', '🇵🇹'],
  ['PUR', 'pr', 'Puerto Rico', '波多黎各', '🇵🇷'],
  ['ROU', 'ro', 'Romania', '罗马尼亚', '🇷🇴'],
  ['RUS', 'ru', 'Russia', '俄罗斯', '🇷🇺'],
  ['KSA', 'sa', 'Saudi Arabia', '沙特阿拉伯', '🇸🇦'],
  ['SRB', 'rs', 'Serbia', '塞尔维亚', '🇷🇸'],
  ['SGP', 'sg', 'Singapore', '新加坡', '🇸🇬'],
  ['SVK', 'sk', 'Slovakia', '斯洛伐克', '🇸🇰'],
  ['SLO', 'si', 'Slovenia', '斯洛文尼亚', '🇸🇮'],
  ['RSA', 'za', 'South Africa', '南非', '🇿🇦'],
  ['KOR', 'kr', 'South Korea', '韩国', '🇰🇷'],
  ['ESP', 'es', 'Spain', '西班牙', '🇪🇸'],
  ['SWE', 'se', 'Sweden', '瑞典', '🇸🇪'],
  ['SUI', 'ch', 'Switzerland', '瑞士', '🇨🇭'],
  ['SYR', 'sy', 'Syria', '叙利亚', '🇸🇾'],
  ['THA', 'th', 'Thailand', '泰国', '🇹🇭'],
  ['TUN', 'tn', 'Tunisia', '突尼斯', '🇹🇳'],
  ['TUR', 'tr', 'Turkey', '土耳其', '🇹🇷'],
  ['UKR', 'ua', 'Ukraine', '乌克兰', '🇺🇦'],
  ['UAE', 'ae', 'United Arab Emirates', '阿联酋', '🇦🇪'],
  ['GBR', 'gb', 'United Kingdom', '英国', '🇬🇧'],
  ['USA', 'us', 'United States', '美国', '🇺🇸'],
  ['URU', 'uy', 'Uruguay', '乌拉圭', '🇺🇾'],
  ['UZB', 'uz', 'Uzbekistan', '乌兹别克斯坦', '🇺🇿'],
  ['VEN', 've', 'Venezuela', '委内瑞拉', '🇻🇪'],
  ['VIE', 'vn', 'Vietnam', '越南', '🇻🇳'],
  ['YEM', 'ye', 'Yemen', '也门', '🇾🇪'],
] as const;

const extraAliases: Record<string, string[]> = {
  CHN: ['CN'],
  CZE: ['Czechia'],
  KAZ: ['KZ'],
  GBR: ['UK', 'Scotland', 'Northern Ireland', 'England', 'Wales'],
  USA: ['US'],
  ITA: ['IT'],
  MEX: ['México'],
  UAE: ['United arab emirates'],
};

for (const [code, iso2, name, labelCn, emoji] of countries) {
  const labelEn = code === 'USA' ? code : name;
  register({
    code, labelEn, labelCn, emoji, iso2, flagKind: 'svg',
    displayLabel: `${labelCn} (${labelEn})`,
  }, name, ...(extraAliases[code] ?? []));
}

export function normalizeRegion(raw = ''): NormalizedRegion {
  const key = raw.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ');
  return regions.get(key) ?? {
    code: '', labelEn: raw, labelCn: '', displayLabel: raw, flagKind: 'none',
  };
}
