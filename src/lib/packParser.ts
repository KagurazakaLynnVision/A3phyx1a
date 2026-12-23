export type PackRarity = 'common' | 'rare' | 'epic' | 'legendary' | 'heirloom';

export interface ParsedPackResult {
  isPackScreen: boolean;
  rarity: PackRarity;
  items: string[];
}

const PACK_TRIGGER_RE =
  /打开下一个组合包|开启下一个组合包|打開下一個組合包|OPEN\s*NEXT\s*PACK|EQUIP\s*ALL|全部装备|全部裝備|传家宝碎片|傳家寶碎片|HEIRLOOM\s*SHARDS/i;

const CHROME_RE =
  /^(打开下一个组合包|开启下一个组合包|打開下一個組合包|返回大厅|返回大廳|全部装备|全部裝備|继续|繼續|关闭|關閉|esc|space|open\s*next\s*pack|return\s*to\s*lobby|equip\s*all|back|close|apex\s*pack|组合包)$/i;

export function isPackScreenLines(lines: string[]): boolean {
  const joined = lines.join(' ');
  return PACK_TRIGGER_RE.test(joined);
}

export function parsePackOpening(lines: string[]): ParsedPackResult {
  const joined = lines.join(' ');
  const isPackScreen = PACK_TRIGGER_RE.test(joined);

  let rarity: PackRarity = 'common';
  if (/传家宝|傳家寶|heirloom|神话|神話|mythic/i.test(joined)) {
    rarity = 'heirloom';
  } else if (/传说|傳說|legendary/i.test(joined)) {
    rarity = 'legendary';
  } else if (/史诗|史詩|epic/i.test(joined)) {
    rarity = 'epic';
  } else if (/稀有|rare/i.test(joined)) {
    rarity = 'rare';
  }

  const seen = new Set<string>();
  const items: string[] = [];
  for (const raw of lines) {
    const clean = raw.trim().replace(/\s+/g, ' ');
    if (clean.length < 2 || clean.length > 48) continue;
    if (CHROME_RE.test(clean)) continue;
    if (/^\d+$/.test(clean)) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(clean);
    if (items.length >= 6) break;
  }

  return { isPackScreen, rarity, items };
}
