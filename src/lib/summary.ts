// The eight hexadecimal digits can appear first or last. Reject partial footers.
export const matchCodePattern = '[a-fA-F0-9]{8}:[0-9]+:[0-9]+:[0-9]+|[0-9]+:[0-9]+:[0-9]+:[a-fA-F0-9]{8}';
const fullCode = new RegExp('^(?:' + matchCodePattern + ')$');

export function detectMatchMode(lines: string[]): string {
  const raw = lines.join('\n');
  const compact = raw.replace(/\s+/g, '').toUpperCase();
  if (/RANKED|排位|積分賽|积分赛|ランク|랭크|РЕЙТИНГ/.test(compact)) return '排位赛';
  if (/MIXTAPE|混战|混戰|团队死斗|團隊死鬥|控制模式|枪王|槍王|TEAMDEATHMATCH|CONTROL|GUNRUN|ミックステープ/.test(compact)) return '混战';
  if (/WILDCARD|外卡|限时模式|限時模式|LTM/.test(compact)) return '限时模式';
  if (/SOLOS|单排|單排|ソロ|솔로/.test(compact)) return '单排';
  if (/DUOS|双排|雙排|デュオ|듀오/.test(compact)) return '双排';
  if (/TRIOS|三排|トリオ|트리오/.test(compact)) return '三排';
  if (/PUBS|匹配|カジュアル/.test(compact)) return '匹配';
  return '';
}

export function parseDeathRecap(
  lines: string[],
  keyword = '',
): { rank: string; deathKeyword: string; deathSummary: string; mode: string } {
  const raw = lines.join('\n');
  const rank =
    raw.match(/(?:SQUAD\s*PLACED|PLACED|小[队隊]排名|部隊\s*順位|스쿼드\s*순위|МЕСТО\s*ОТРЯДА)\s*#?\s*(20|1\d|[1-9])\b/i)?.[1]
    ?? raw.match(/#\s*(20|1\d|[1-9])\b/)?.[1]
    ?? '';
  const mode = detectMatchMode(lines);
  const meaningful = lines
    .map((l) => l.trim())
    .filter((l) => l.length >= 2 && l.length <= 48)
    .filter((l) => !/^(?:RANKED|LIVE|SUMMARY|NEXT\s*TEAMMATE|SPECTAT|REQUEUE|HOLD|PRESS|ESC|TAB|SPACE)/i.test(l));
  const recapHit = meaningful.find((l) =>
    /KILL\s*RECAP|DAMAGE\s*(?:TAKEN|DONE)|击杀回放|擊殺回放|受到伤害|造成伤害|伤害明细|被.*淘汰|ELIMINATED\s*BY|KILLED\s*BY/i.test(l),
  );
  const summaryParts = [
    rank ? `第 ${rank} 名淘汰` : '',
    recapHit ?? '',
  ].filter(Boolean);
  const deathKeyword = keyword || (recapHit ? '击杀回放' : '阵亡画面');
  const deathSummary = summaryParts.join(' · ') || meaningful.slice(0, 2).join(' · ').slice(0, 80);
  return { rank, deathKeyword, deathSummary, mode };
}

export function parseSummary(lines: string[]) {
  // IDs are opaque strings. Even 64-bit IDs lose precision as JS numbers.
  // Non-English Windows OCR packs (e.g. zh-Hans-CN) often read English capital 'I' as CJK '丨' or 'l'/'1'.
  const ids = new Set<string>();
  const normalized = lines
    .join('\n')
    .replace(/[丨｜∣l1]\s*(?=D\s*[:：])/gi, 'I')
    .replace(/\bIO\s*[:：;](?=\s*\d{15,22})/gi, 'ID:')
    .replace(/(\bID[ \t]*[:：])[ \t]*\n(?=\d)/gi, '$1');
  for (const line of normalized.split('\n')) {
    for (const match of line.matchAll(/\bID\s*[:：]\s*((?:\d[ \t]*){15,22})(?!\d)/gi)) {
      ids.add(match[1].replace(/\s/g, ''));
    }
  }
  // Fallback: if the "ID:" prefix itself was mangled by a non-Latin OCR pack, capture standalone 17-22 digit EA UIDs
  // while still rejecting explicit debug prefixes like "UID:".
  if (ids.size === 0) {
    for (const line of normalized.split('\n')) {
      if (/\bUID\s*[:：]/i.test(line)) continue;
      const m = line.match(/^\s*(?:[^A-Za-z0-9\s]{0,4}\s*[:：]?\s*)?(\d{17,22})\s*$/);
      if (m) ids.add(m[1]);
    }
  }
  const raw = lines.join('\n');
  const champions = lines.some(line =>
    /^(?:champions|冠军|冠軍|チャンピオン|챔피언|чемпионы|campeones|campeões|campioni)$/i.test(line.replace(/\s/g, '')),
  ) && /damage\s*dealt|survival\s*time|造成伤害|造成傷害|生存时间|生存時間|与ダメージ|ダメージ|生存時間|가한\s*피해량|피해량|생존\s*시간|нанес[её]нный\s*урон|время\s*выживания|урон|dégâts|degats|schaden|daño|dano|danni|\d{1,2}\s*\/\s*\d{1,2}\s*\/\s*\d{1,2}/i.test(raw);
  const rank = champions ? '1' : raw.match(
    /(?:SQUAD\s*PLACED|小[队隊]排名|部隊\s*順位|스쿼드\s*순위|МЕСТО\s*ОТРЯДА|ЗАНЯТОЕ\s*МЕСТО|CLASSEMENT|PLATZIERUNG|PUESTO|POSIÇÃO|POSIZIONE)\s*#?\s*(20|1\d|[1-9])\b/i,
  )?.[1]
    ?? raw.match(/#\s*(20|1\d|[1-9])\b/)?.[1] ?? '';
  const stats = Array.from(raw.matchAll(/\b(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{1,2})\b/g), m => m.slice(1).join('/'));
  // A clipped footer or a card ID must never identify an entire match.
  const matchCode = raw.replace(/[ \t]*[:：][ \t]*/g, ':').split(/\s+/).find(s => fullCode.test(s))?.toLowerCase() ?? '';
  const mode = detectMatchMode(lines);
  return { matchCode, ids: [...ids].slice(0,2), rank, stats: stats.slice(0,3), ...(mode ? { mode } : {}) };
}

export type CaptureKind = 'summary' | 'death' | 'manual';
export type CaptureSource = 'audio-anchor' | 'death-burst' | 'auto-summary' | 'death-ocr' | 'manual-f9';

export type SummaryRecord = ReturnType<typeof parseSummary> & {
  cards?: Card[];
  slot?: number;
  summary?: boolean;
  captureKind?: CaptureKind;
  captureSource?: CaptureSource;
  qualityScore?: number;
  stabilized?: boolean;
  mode?: string;
  deathKeyword?: string;
  deathSummary?: string;
  path: string;
  time: number;
  confirmed: boolean;
  manual: boolean;
};

export function encounters(records: SummaryRecord[], resolveUid = (uid: string) => uid) {
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  for (const r of records) {
    if (!r.confirmed) continue;
    for (const id of new Set(r.ids.filter(Boolean).map(resolveUid))) {
      const key = r.matchCode?.toLowerCase() + '/' + id;
      if (r.matchCode && seen.has(key)) continue;
      if (r.matchCode) seen.add(key);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return [...counts].sort((a,b) => b[1] - a[1]);
}

export type TextBox = {text:string; x:number; y:number};
export type Card = {combat:string; damage:string; survival:string; name?:string; col?:number};

function columnOfX(x: number): 0 | 1 | 2 {
  if (x < 0.36) return 0;
  if (x > 0.64) return 2;
  return 1;
}

export function detectSelfCardIndex(cards: Card[], selfName?: string | null): number | null {
  const target = (selfName ?? '').trim().toLowerCase();
  if (!target || cards.length === 0) return null;
  const exact = cards
    .map((c, idx) => ({ idx, name: (c.name ?? '').trim().toLowerCase() }))
    .filter((x) => x.name && x.name === target);
  if (exact.length === 1) return exact[0].idx;
  return null;
}

function findAlignedAnchors(lines: TextBox[], minCards = 3): TextBox[] {
  const candidates = lines
    .filter(b => /^\d{1,2}\/\d{1,2}\/\d{1,2}\/?$/.test(b.text) && b.y > 0.18 && b.y < 0.78)
    .sort((a, b) => a.x - b.x);
  if (candidates.length < minCards) return [];
  let bestRow: TextBox[] = [];
  for (const seed of candidates) {
    const row: TextBox[] = [];
    for (const c of candidates) {
      if (Math.abs(c.y - seed.y) > 0.065) continue;
      if (row.length === 0 || c.x - row[row.length - 1].x >= 0.13) {
        row.push(c);
      }
    }
    if (row.length > bestRow.length && row.length <= 3) bestRow = row;
  }
  return bestRow.length >= minCards ? bestRow : [];
}

function normalizeSurvivalText(text: string): string {
  const colon = text.match(/^(\d{1,2})[:;.](\d{2})$/);
  if (colon && Number(colon[2]) <= 59) return `${colon[1]}:${colon[2]}`;
  const zh = text.match(/^(\d{1,2})[m分](\d{1,2})[s秒]?$/i);
  if (zh && Number(zh[2]) <= 59) return `${zh[1]}:${zh[2].padStart(2, '0')}`;
  return '';
}

function normalizeDamageText(text: string): string {
  const cleaned = text.replace(/[,，\s]/g, '');
  if (!/^\d{1,5}$/.test(cleaned)) return '';
  const val = Number(cleaned);
  return Number.isFinite(val) && val >= 0 && val <= 15000 ? String(val) : '';
}

function cardStats(boxes: TextBox[], minCards = 3): Card[] {
  // Language-agnostic geometry-first extraction:
  // Works across ALL Apex client languages even on a zh-Hans-CN-only Windows PC whose OCR pack
  // mangles English/JP/KR/RU "DAMAGE DEALT" headings into arbitrary non-numeric text.
  const lines = boxes.map(b => ({...b, text:b.text.replace(/\s/g,'').replace(/：/g,':')}));
  const rawLines = boxes.map(b => ({...b, text:b.text.trim()}));
  const anchors = findAlignedAnchors(lines, minCards);
  if (anchors.length < minCards) return [];
  return anchors.map(a => {
    const column = lines
      .filter(b => Math.abs(a.x - b.x) < 0.06 && b.y > a.y && b.y - a.y < 0.21)
      .sort((l, r) => l.y - r.y);
    const survivalBox = column.find(b => Boolean(normalizeSurvivalText(b.text)));
    const survival = survivalBox ? normalizeSurvivalText(survivalBox.text) : '';
    // Match either a recognized localized label OR any non-numeric OCR-mangled heading sitting directly below K/A/K.
    const exactLabel = column.find(
      b =>
        /^(damagedealt|造成伤害|造成傷害|伤害|傷害|与ダメージ|ダメージ|가한피해량|피해량|нанес[её]нныйурон|урон|dégâtsinfligés|dégâts|degats|schaden|dañoinfligido|daño|danocausado|dano|dannoinflitti|danni)$/i.test(
          b.text,
        ) && b.y - a.y < 0.075,
    );
    const geoLabel = exactLabel ?? column.find(
      b =>
        b.y - a.y > 0.01 &&
        b.y - a.y < 0.075 &&
        !/^[\d,，.:/]+$/.test(b.text) &&
        b.text.length >= 2,
    );
    const damageBox =
      geoLabel &&
      column.find(b => {
        if (b.y <= geoLabel.y || b.y - geoLabel.y >= 0.055) return false;
        if (survivalBox && b.y >= survivalBox.y) return false;
        return Boolean(normalizeDamageText(b.text));
      });
    // Extract player name sitting directly above the K/A/D anchor (skipping pure numeric levels/tags).
    const nameCand = rawLines
      .filter(b => Math.abs(b.x - a.x) < 0.085 && b.y < a.y && a.y - b.y > 0.015 && a.y - b.y < 0.25)
      .filter(b => b.text.length >= 2 && b.text.length <= 28 && !/^\d+$/.test(b.text))
      .filter(b => !/^(kills|assists|knockdowns|击杀|助攻|击倒|champion|champions|冠军|match summary|squad placed)/i.test(b.text))
      .sort((l, r) => r.y - l.y)[0];
    return {
      combat: a.text.replace(/\/$/, ''),
      damage: damageBox ? normalizeDamageText(damageBox.text) : '',
      survival,
      col: columnOfX(a.x),
      ...(nameCand ? { name: nameCand.text } : {}),
    };
  });
}

export function recognizeCards(
  boxes: TextBox[],
  retry: TextBox[] = [],
  opts?: { allowPartial?: boolean },
): Card[] {
  const first3 = cardStats(boxes, 3);
  const second3 = cardStats(retry, 3);
  if (first3.length === 3) {
    return first3.map((card, i) => {
      const alt = second3[i];
      if (!alt || alt.combat !== card.combat) return card;
      return {
        ...card,
        damage: card.damage || alt.damage,
        survival: card.survival || alt.survival,
        name: card.name || alt.name,
      };
    });
  }
  if (second3.length === 3) return second3;
  if (!opts?.allowPartial) return [];

  // Fallback for Duos (2 players), Solos (1 player), or disconnected squadmates.
  const firstAny = cardStats(boxes, 1);
  const secondAny = cardStats(retry, 1);
  const primary = secondAny.length > firstAny.length ? secondAny : firstAny;
  const backup = primary === firstAny ? secondAny : firstAny;
  return primary.map((card, i) => {
    const alt = backup[i];
    if (!alt || alt.combat !== card.combat) return card;
    return {
      ...card,
      damage: card.damage || alt.damage,
      survival: card.survival || alt.survival,
      name: card.name || alt.name,
    };
  });
}

export function summarize(records:SummaryRecord[]) {
  const seen=new Set<string>();
  let ranked=0, wins=0, kills=0, damage=0, combatSamples=0, damageSamples=0, games=0;
  // Prefer the reviewed copy when the same match was captured more than once.
  const sorted=[...records].sort((a,b)=>Number(!!b.confirmed)-Number(!!a.confirmed));
  for (const r of sorted) {
    if (r.captureKind === 'death') continue;
    if (!r.confirmed && !r.summary) continue;
    const code=r.matchCode?.toLowerCase();
    if (code && seen.has(code)) continue;
    if (code) seen.add(code);
    games++;
    if (/^(?:[1-9]|1\d|20)$/.test(r.rank)) {
      ranked++;
      if (r.rank==='1') wins++;
    }
    const card=r.cards?.[r.slot ?? 1] ?? r.cards?.[0];
    if (!card) continue;
    if (/^\d{1,2}\/\d{1,2}\/\d{1,2}$/.test(card.combat)) {
      kills+=Number(card.combat.split('/')[0]);
      combatSamples++;
    }
    if (/^\d{1,5}$/.test(card.damage)) {
      damage+=Number(card.damage);
      damageSamples++;
    }
  }
  return {games, wins, ranked, kills, damage, combatSamples, damageSamples};
}
