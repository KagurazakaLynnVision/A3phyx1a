export interface NormalizedRegion {
  code: string;
  labelEn: string;
  labelCn: string;
  displayLabel: string;
  flagKind: 'chinese-taipei-olympic' | 'emoji' | 'none';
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
  displayLabel: 'Hong Kong, China (中国香港)', flagKind: 'emoji', emoji: '🇭🇰',
}, 'hong kong', 'hk', '香港');

register({
  code: 'MAC', labelEn: 'Macau, China', labelCn: '中国澳门',
  displayLabel: 'Macau, China (中国澳门)', flagKind: 'emoji', emoji: '🇲🇴',
}, 'macau', 'macao', 'macao, china', 'mo', '澳门');

const countries = [
  ['ARG', 'Argentina', '阿根廷', '🇦🇷'],
  ['AUS', 'Australia', '澳大利亚', '🇦🇺'],
  ['AUT', 'Austria', '奥地利', '🇦🇹'],
  ['BLR', 'Belarus', '白俄罗斯', '🇧🇾'],
  ['BEL', 'Belgium', '比利时', '🇧🇪'],
  ['BRA', 'Brazil', '巴西', '🇧🇷'],
  ['CAN', 'Canada', '加拿大', '🇨🇦'],
  ['CHI', 'Chile', '智利', '🇨🇱'],
  ['CHN', 'China', '中国', '🇨🇳'],
  ['COL', 'Colombia', '哥伦比亚', '🇨🇴'],
  ['COK', 'Cook Islands', '库克群岛', '🇨🇰'],
  ['CRO', 'Croatia', '克罗地亚', '🇭🇷'],
  ['DEN', 'Denmark', '丹麦', '🇩🇰'],
  ['EGY', 'Egypt', '埃及', '🇪🇬'],
  ['FIN', 'Finland', '芬兰', '🇫🇮'],
  ['FRA', 'France', '法国', '🇫🇷'],
  ['GER', 'Germany', '德国', '🇩🇪'],
  ['INA', 'Indonesia', '印度尼西亚', '🇮🇩'],
  ['IRL', 'Ireland', '爱尔兰', '🇮🇪'],
  ['ITA', 'Italy', '意大利', '🇮🇹'],
  ['JPN', 'Japan', '日本', '🇯🇵'],
  ['LAT', 'Latvia', '拉脱维亚', '🇱🇻'],
  ['LTU', 'Lithuania', '立陶宛', '🇱🇹'],
  ['MAS', 'Malaysia', '马来西亚', '🇲🇾'],
  ['MEX', 'Mexico', '墨西哥', '🇲🇽'],
  ['NED', 'Netherlands', '荷兰', '🇳🇱'],
  ['NOR', 'Norway', '挪威', '🇳🇴'],
  ['POL', 'Poland', '波兰', '🇵🇱'],
  ['POR', 'Portugal', '葡萄牙', '🇵🇹'],
  ['ROU', 'Romania', '罗马尼亚', '🇷🇴'],
  ['RUS', 'Russia', '俄罗斯', '🇷🇺'],
  ['SRB', 'Serbia', '塞尔维亚', '🇷🇸'],
  ['SGP', 'Singapore', '新加坡', '🇸🇬'],
  ['SVK', 'Slovakia', '斯洛伐克', '🇸🇰'],
  ['SLO', 'Slovenia', '斯洛文尼亚', '🇸🇮'],
  ['RSA', 'South Africa', '南非', '🇿🇦'],
  ['KOR', 'South Korea', '韩国', '🇰🇷'],
  ['ESP', 'Spain', '西班牙', '🇪🇸'],
  ['SWE', 'Sweden', '瑞典', '🇸🇪'],
  ['THA', 'Thailand', '泰国', '🇹🇭'],
  ['TUR', 'Turkey', '土耳其', '🇹🇷'],
  ['UKR', 'Ukraine', '乌克兰', '🇺🇦'],
  ['GBR', 'United Kingdom', '英国', '🇬🇧'],
  ['USA', 'United States', '美国', '🇺🇸'],
  ['UZB', 'Uzbekistan', '乌兹别克斯坦', '🇺🇿'],
] as const;

for (const [code, name, labelCn, emoji] of countries) {
  const labelEn = code === 'USA' ? code : name;
  register({
    code, labelEn, labelCn, emoji, flagKind: 'emoji',
    displayLabel: `${labelCn} (${labelEn})`,
  }, name, ...(code === 'CHN' ? ['CN'] : []));
}

export function normalizeRegion(raw = ''): NormalizedRegion {
  const key = raw.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ');
  return regions.get(key) ?? {
    code: '', labelEn: raw, labelCn: '', displayLabel: raw, flagKind: 'none',
  };
}
