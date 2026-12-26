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
  ['BRA', 'br', 'Brazil', '巴西', '🇧🇷'],
  ['CAN', 'ca', 'Canada', '加拿大', '🇨🇦'],
  ['CHI', 'cl', 'Chile', '智利', '🇨🇱'],
  ['CHN', 'cn', 'China', '中国', '🇨🇳'],
  ['COL', 'co', 'Colombia', '哥伦比亚', '🇨🇴'],
  ['COK', 'ck', 'Cook Islands', '库克群岛', '🇨🇰'],
  ['CRO', 'hr', 'Croatia', '克罗地亚', '🇭🇷'],
  ['DEN', 'dk', 'Denmark', '丹麦', '🇩🇰'],
  ['EGY', 'eg', 'Egypt', '埃及', '🇪🇬'],
  ['FIN', 'fi', 'Finland', '芬兰', '🇫🇮'],
  ['FRA', 'fr', 'France', '法国', '🇫🇷'],
  ['GER', 'de', 'Germany', '德国', '🇩🇪'],
  ['INA', 'id', 'Indonesia', '印度尼西亚', '🇮🇩'],
  ['IRL', 'ie', 'Ireland', '爱尔兰', '🇮🇪'],
  ['ITA', 'it', 'Italy', '意大利', '🇮🇹'],
  ['JPN', 'jp', 'Japan', '日本', '🇯🇵'],
  ['LAT', 'lv', 'Latvia', '拉脱维亚', '🇱🇻'],
  ['LTU', 'lt', 'Lithuania', '立陶宛', '🇱🇹'],
  ['MAS', 'my', 'Malaysia', '马来西亚', '🇲🇾'],
  ['MEX', 'mx', 'Mexico', '墨西哥', '🇲🇽'],
  ['NED', 'nl', 'Netherlands', '荷兰', '🇳🇱'],
  ['NOR', 'no', 'Norway', '挪威', '🇳🇴'],
  ['POL', 'pl', 'Poland', '波兰', '🇵🇱'],
  ['POR', 'pt', 'Portugal', '葡萄牙', '🇵🇹'],
  ['ROU', 'ro', 'Romania', '罗马尼亚', '🇷🇴'],
  ['RUS', 'ru', 'Russia', '俄罗斯', '🇷🇺'],
  ['SRB', 'rs', 'Serbia', '塞尔维亚', '🇷🇸'],
  ['SGP', 'sg', 'Singapore', '新加坡', '🇸🇬'],
  ['SVK', 'sk', 'Slovakia', '斯洛伐克', '🇸🇰'],
  ['SLO', 'si', 'Slovenia', '斯洛文尼亚', '🇸🇮'],
  ['RSA', 'za', 'South Africa', '南非', '🇿🇦'],
  ['KOR', 'kr', 'South Korea', '韩国', '🇰🇷'],
  ['ESP', 'es', 'Spain', '西班牙', '🇪🇸'],
  ['SWE', 'se', 'Sweden', '瑞典', '🇸🇪'],
  ['THA', 'th', 'Thailand', '泰国', '🇹🇭'],
  ['TUR', 'tr', 'Turkey', '土耳其', '🇹🇷'],
  ['UKR', 'ua', 'Ukraine', '乌克兰', '🇺🇦'],
  ['GBR', 'gb', 'United Kingdom', '英国', '🇬🇧'],
  ['USA', 'us', 'United States', '美国', '🇺🇸'],
  ['UZB', 'uz', 'Uzbekistan', '乌兹别克斯坦', '🇺🇿'],
] as const;

const extraAliases: Record<string, string[]> = {
  CHN: ['CN'],
  GBR: ['UK'],
  USA: ['US'],
  ITA: ['IT'],
  MEX: ['México'],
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
