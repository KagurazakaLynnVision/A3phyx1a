export type PackRarity = 'common' | 'rare' | 'epic' | 'legendary' | 'heirloom';

export interface ParsedPackResult {
  isPackScreen: boolean;
  rarity: PackRarity;
  items: string[];
}

const PACK_TRIGGER_RE =
  /打开下一个组合包|开启下一个组合包|打開下一個組合包|再开一个|OPEN\s*NEXT\s*PACK|EQUIP\s*ALL|全部装备|全部裝備|传家宝碎片|傳家寶碎片|HEIRLOOM\s*SHARDS|次のパックを開く|すべて装備|スーパーレジェンドシャード|다음\s*팩\s*열기|모두\s*장착|가보\s*파편|ОТКРЫТЬ\s*СЛЕДУЮЩИЙ\s*НАБОР|ЭКИПИРОВАТЬ\s*ВС[ЁЕ]|ОСКОЛКИ\s*РЕЛИКВИИ|OUVRIR\s*UN\s*AUTRE\s*PACK|TOUT\s*ÉQUIPER|NÄCHSTES\s*PAKET\s*ÖFFNEN|ALLES\s*AUSRÜSTEN|ABRIR\s*SIGUIENTE\s*PACK|EQUIPAR\s*TODO|ABRIR\s*PRÓXIMO\s*PACOTE|EQUIPAR\s*TUDO|APRI\s*PROSSIMO\s*PACCHETTO|EQUIPAGGIA\s*TUTTO/i;

const CHROME_RE =
  /^(打开下一个组合包|开启下一个组合包|打開下一個組合包|返回大厅|返回大廳|全部装备|全部裝備|继续|繼續|关闭|關閉|esc|space|open\s*next\s*pack|return\s*to\s*lobby|equip\s*all|back|close|apex\s*pack|组合包|次のパックを開く|すべて装備|ロビーに戻る|다음\s*팩\s*열기|모두\s*장착|로비로\s*돌아가기|ОТКРЫТЬ\s*СЛЕДУЮЩИЙ\s*НАБОР|ЭКИПИРОВАТЬ\s*ВС[ЁЕ]|В\s*ЛОББИ)$/i;

export function isPackScreenLines(lines: string[]): boolean {
  const joined = lines.join(' ');
  return PACK_TRIGGER_RE.test(joined);
}

export function parsePackOpening(lines: string[]): ParsedPackResult {
  const joined = lines.join(' ');
  const isPackScreen = PACK_TRIGGER_RE.test(joined);

  let rarity: PackRarity = 'common';
  if (/传家宝|傳家寶|heirloom|神话|神話|mythic|スーパーレジェンド|ミシック|가보|신화|реликв|мифическ/i.test(joined)) {
    rarity = 'heirloom';
  } else if (/传说|傳說|legendary|レジェンダリー|전설|легендарн/i.test(joined)) {
    rarity = 'legendary';
  } else if (/史诗|史詩|epic|エピック|에픽|эпическ/i.test(joined)) {
    rarity = 'epic';
  } else if (/稀有|rare|レア|희귀|редк/i.test(joined)) {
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

export function formatPackTime(ms = Date.now()) {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function appendPackToHeirloomStorage(
  account: string | undefined,
  detail: { lines: string[]; path?: string; manual?: boolean; time?: number }
) {
  const key = `apex-studio-heirloom-v1:${account || 'default'}`;
  const parsed = parsePackOpening(detail.lines ?? []);
  const timestamp = formatPackTime(detail.time ?? Date.now());
  try {
    const raw = localStorage.getItem(key);
    const prev = raw ? JSON.parse(raw) : {};
    const prevCount = Math.max(0, Math.min(500, Number(prev?.count) || 0));
    const nextCount = Math.min(500, prevCount + 1);
    const delta = nextCount - prevCount;
    const b = prev?.breakdown ?? {};
    const entry = {
      id: `auto-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp,
      source: 'level',
      rarity: parsed.rarity,
      items: parsed.items.length > 0 ? parsed.items : ['已检测到开箱结果'],
      auto: true,
      screenshotPath: detail.path,
    };
    const logs = Array.isArray(prev?.logs) ? [entry, ...prev.logs].slice(0, 120) : [entry];
    localStorage.setItem(
      key,
      JSON.stringify({
        count: nextCount,
        breakdown: {
          level: Math.max(0, Number(b.level) || 0) + delta,
          battlePass: Math.max(0, Number(b.battlePass) || 0),
          event: Math.max(0, Number(b.event) || 0),
          purchased: Math.max(0, Number(b.purchased) || 0),
        },
        hits: Array.isArray(prev?.hits) ? prev.hits : [],
        logs,
      })
    );
  } catch {
    // Ignore storage quota errors
  }
  return { parsed, timestamp };
}
