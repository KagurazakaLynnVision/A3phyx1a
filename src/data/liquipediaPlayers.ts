import { LS_LIQUIPEDIA_CACHE, saveCachedLiquipediaDb } from './liquipediaCache';
import catalogText from '../../presets/wiki_catalog.json?raw';
import rawDb from '../../presets/liquipedia_players.json';
import { ManualSettingItem, PlayerBioInfo, PlayerPresetProfile } from './playerPresets';

export type AlgsRegion = 'NA' | 'EMEA' | 'APAC-N' | 'APAC-S' | 'SA' | '其他';

export const REGION_ORDER: AlgsRegion[] = ['NA', 'EMEA', 'APAC-N', 'APAC-S', 'SA', '其他'];

export const REGION_LABELS: Record<AlgsRegion, string> = {
  NA: '北美 (NA)',
  EMEA: '欧洲 (EMEA)',
  'APAC-N': '亚太北 (APAC-N)',
  'APAC-S': '亚太南 (APAC-S)',
  SA: '南美 (SA)',
  其他: '其他',
};

export interface GearChangeEntry {
  date: string;
  field: string;
  from: string;
  to: string;
}

export interface LiquipediaPlayerEntry {
  bio?: PlayerBioInfo;
  gearHistory?: GearChangeEntry[];
  photoUrl?: string;
  former?: boolean;
  id: string;
  name: string;
  wikiTitle: string;
  team: string;
  country: string;
  region: AlgsRegion;
  edpi: string;
  dpi: string;
  sensitivity: string;
  ads: string;
  pollingRate: string;
  rawInput: string;
  peripherals: {
    mouse: string;
    mousepad: string;
    keyboard: string;
    monitor: string;
    headset: string;
    controller: string;
    resolution: string;
  };
  hasFullHardware: boolean;
  lastUpdated: string;
  hardwareUpdated: string;
  sourceUrl: string;
}

export interface LiquipediaDatabase {
  source: string;
  license: string;
  sourceUrl: string;
  fetchedAt: string;
  total: number;
  enrichedHardwareCount: number;
  players: LiquipediaPlayerEntry[];
}

type CatalogRow = Pick<LiquipediaPlayerEntry, 'id'|'name'|'wikiTitle'|'region'|'bio'|'photoUrl'|'former'>
  & Partial<Pick<LiquipediaPlayerEntry,'team'|'country'|'hardwareUpdated'|'peripherals'|'dpi'|'sensitivity'|'ads'|'edpi'|'pollingRate'|'lastUpdated'>>;
const catalog = JSON.parse(catalogText) as CatalogRow[];
const keyOf = (title: string) => title.replace(/_/g, ' ').trim();

// Merge settings by page title, retaining the old reference IDs and visit counters.
function withCatalog(settings: LiquipediaDatabase): LiquipediaDatabase {
  const byTitle = new Map<string,LiquipediaPlayerEntry>();
  for (const p of [...rawDb.players as LiquipediaPlayerEntry[], ...settings.players]) {
    if (p.wikiTitle && p.peripherals) byTitle.set(keyOf(p.wikiTitle), p);
  }
  for (const row of catalog) {
    const key = keyOf(row.wikiTitle);
    const old = byTitle.get(key);
    const peripherals = {mouse:'',mousepad:'',keyboard:'',monitor:'',headset:'',controller:'',resolution:'',
      ...row.peripherals };
    for (const [k,v] of Object.entries(old?.peripherals ?? {})) {
      if (v && (!peripherals[k as keyof typeof peripherals] || (old?.hardwareUpdated || '') >= (row.hardwareUpdated || '')))
        peripherals[k as keyof typeof peripherals] = v;
    }
    byTitle.set(key, {
      edpi:'',dpi:'',sensitivity:'',ads:'',pollingRate:'',rawInput:'',
      sourceUrl:'https://liquipedia.net/apexlegends/'+encodeURIComponent(row.wikiTitle.replace(/ /g,'_')),
      ...old, ...row,
      ...(old?.dpi && old.sensitivity ? { dpi:old.dpi, sensitivity:old.sensitivity, edpi:old.edpi,
        ads:old.ads, pollingRate:old.pollingRate } : {}),
      id: old?.id ?? row.id, country:row.country || old?.country || '',
      team: row.bio?.teamHistory?.length ? row.team || '' : old?.team || '',
      peripherals, hasFullHardware: !!(peripherals.keyboard || peripherals.controller || peripherals.monitor || peripherals.headset),
      hardwareUpdated:[row.hardwareUpdated || '',old?.hardwareUpdated || ''].sort().pop()!,
      lastUpdated:old?.lastUpdated || row.lastUpdated || row.hardwareUpdated || '',
      bio: (row.bio || old?.bio) ? { ...row.bio, ...old?.bio } : undefined,
      gearHistory: old?.gearHistory?.length ? old.gearHistory : undefined,
    });
  }
  const players = [...byTitle.values()];
  return {...settings, players, total:players.length, enrichedHardwareCount:players.filter(p => p.hasFullHardware).length};
}
export const LIQUIPEDIA_DB = withCatalog(rawDb as LiquipediaDatabase);


const LS_VISIT_COUNTS = 'apex-studio-player-visits';

let cachedMerge: { raw: string; db: LiquipediaDatabase } | undefined;
export function loadLiquipediaDb(): LiquipediaDatabase {
  try {
    const raw = localStorage.getItem(LS_LIQUIPEDIA_CACHE);
    if (!raw) return LIQUIPEDIA_DB;
    if (cachedMerge?.raw === raw) return cachedMerge.db;
    const parsed = JSON.parse(raw) as Partial<LiquipediaDatabase>;
    if (parsed && Array.isArray(parsed.players) && parsed.players.length > 0) {
      const db = withCatalog({ ...LIQUIPEDIA_DB, ...parsed, players: parsed.players });
      cachedMerge = { raw, db };
      return db;
    }
  } catch {
    // Fallback to bundled database
  }
  return LIQUIPEDIA_DB;
}

export function updateSingleCachedLiquipediaPlayer(updated: LiquipediaPlayerEntry): LiquipediaDatabase {
  const db = loadLiquipediaDb();
  let found = false;
  const players = db.players.map((p) => {
    if (p.id === updated.id || p.wikiTitle === updated.wikiTitle) {
      found = true;
      return updated;
    }
    return p;
  });
  if (!found) {
    players.unshift(updated);
  }
  const next: LiquipediaDatabase = {
    ...db,
    fetchedAt: new Date().toISOString(),
    total: players.length,
    enrichedHardwareCount: players.filter((p) => p.hasFullHardware).length,
    players,
  };
  saveCachedLiquipediaDb(next);
  return next;
}

function extractTemplateBlock(wikitext: string, templateName: string): string {
  const re = new RegExp(`\\{\\{\\s*${templateName}\\b`, 'i');
  const match = re.exec(wikitext);
  if (!match) return '';
  let depth = 0;
  for (let i = match.index; i < wikitext.length - 1; i += 1) {
    const pair = wikitext.slice(i, i + 2);
    if (pair === '{{') {
      depth += 1;
      i += 1;
    } else if (pair === '}}') {
      depth -= 1;
      i += 1;
      if (depth === 0) {
        return wikitext.slice(match.index, i + 1);
      }
    }
  }
  return '';
}

function parseTemplateFields(block: string): Record<string, string> {
  const fields: Record<string, string> = {};
  if (!block) return fields;
  const lines = block.split(/\r?\n/);
  for (const line of lines) {
    const m = /^\s*\|\s*([a-zA-Z0-9_-]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const cleaned = m[2]
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
      .replace(/<ref[^/]*\/>/gi, '')
      .replace(/\}\}\s*$/, '')
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
      .replace(/\[\[([^\]]+)\]\]/g, '$1')
      .trim();
    if (cleaned) fields[key] = cleaned;
  }
  return fields;
}

function joinBrandModel(brand?: string, model?: string): string {
  return [brand?.trim(), model?.trim()].filter(Boolean).join(' ').trim();
}

export function parseLiquipediaWikitext(
  wikitext: string,
  base: LiquipediaPlayerEntry,
): { entry: LiquipediaPlayerEntry; changedFields: string[] } {
  const mouseFields = parseTemplateFields(extractTemplateBlock(wikitext, 'Mouse settings table'));
  const hwFields = parseTemplateFields(extractTemplateBlock(wikitext, 'Hardware table'));

  const next: LiquipediaPlayerEntry = {
    ...base,
    peripherals: { ...base.peripherals },
  };
  const changed: string[] = [];

  const maybeUpdate = (
    label: string,
    prevVal: string,
    newVal: string | undefined,
    apply: (v: string) => void,
  ) => {
    const trimmed = (newVal ?? '').trim();
    if (!trimmed) return;
    if (trimmed !== (prevVal ?? '').trim()) {
      changed.push(label);
    }
    apply(trimmed);
  };

  maybeUpdate('DPI', next.dpi, mouseFields.dpi, (v) => {
    next.dpi = v;
  });
  maybeUpdate('灵敏度', next.sensitivity, mouseFields.sensitivity, (v) => {
    next.sensitivity = v;
  });
  maybeUpdate(
    '开镜灵敏度 (ADS)',
    next.ads,
    mouseFields.sensitivityads || mouseFields.ads || mouseFields.zoom,
    (v) => {
      next.ads = v;
    },
  );
  maybeUpdate('轮询率', next.pollingRate, mouseFields.hz || mouseFields.pollingrate, (v) => {
    next.pollingRate = v;
  });
  maybeUpdate('Raw Input', next.rawInput, mouseFields.rawinput, (v) => {
    next.rawInput = v;
  });

  const dpiNum = Number(next.dpi);
  const sensNum = Number(next.sensitivity);
  if (Number.isFinite(dpiNum) && dpiNum > 0 && Number.isFinite(sensNum) && sensNum > 0) {
    next.edpi = String(Math.round(dpiNum * sensNum));
  }

  maybeUpdate(
    '鼠标',
    next.peripherals.mouse,
    joinBrandModel(hwFields['mouse-brand'], hwFields['mouse-model']),
    (v) => {
      next.peripherals.mouse = v;
    },
  );
  maybeUpdate(
    '鼠标垫',
    next.peripherals.mousepad,
    joinBrandModel(hwFields['mousepad-brand'], hwFields['mousepad-model']),
    (v) => {
      next.peripherals.mousepad = v;
    },
  );
  maybeUpdate(
    '键盘',
    next.peripherals.keyboard,
    joinBrandModel(hwFields['keyboard-brand'], hwFields['keyboard-model']),
    (v) => {
      next.peripherals.keyboard = v;
    },
  );
  maybeUpdate(
    '显示器',
    next.peripherals.monitor,
    joinBrandModel(hwFields['monitor-brand'], hwFields['monitor-model']),
    (v) => {
      next.peripherals.monitor = v;
    },
  );
  maybeUpdate(
    '耳机',
    next.peripherals.headset,
    joinBrandModel(hwFields['headset-brand'], hwFields['headset-model']),
    (v) => {
      next.peripherals.headset = v;
    },
  );
  maybeUpdate(
    '手柄',
    next.peripherals.controller,
    joinBrandModel(hwFields['controller-brand'], hwFields['controller-model']),
    (v) => {
      next.peripherals.controller = v;
    },
  );
  maybeUpdate('分辨率', next.peripherals.resolution, hwFields.resolution || mouseFields.resolution, (v) => {
    next.peripherals.resolution = v;
  });

  if (hwFields.date) {
    next.hardwareUpdated = hwFields.date;
  }
  const latestDate = [mouseFields.date, hwFields.date, next.lastUpdated]
    .filter(Boolean)
    .sort()
    .pop();
  if (latestDate) {
    next.lastUpdated = latestDate;
  }

  next.hasFullHardware = Boolean(
    next.peripherals.mouse ||
      next.peripherals.keyboard ||
      next.peripherals.monitor ||
      next.peripherals.headset,
  );

  return { entry: next, changedFields: changed };
}

export function getFreshnessInfo(dateStr: string): {
  label: string;
  tone: 'fresh' | 'normal' | 'stale';
} {
  if (!dateStr) {
    return { label: '日期未知 · 建议刷新', tone: 'stale' };
  }
  const parsed = Date.parse(dateStr.replace(/\//g, '-'));
  if (Number.isNaN(parsed)) {
    return { label: dateStr, tone: 'normal' };
  }
  const ageDays = Math.floor((Date.now() - parsed) / (1000 * 60 * 60 * 24));
  if (ageDays <= 30) {
    return { label: '近期更新', tone: 'fresh' };
  }
  if (ageDays <= 120) {
    return { label: `${ageDays} 天前`, tone: 'normal' };
  }
  return { label: '较久未更 · 建议刷新', tone: 'stale' };
}

export function loadPlayerVisitCounts(): Record<string, number> {
  try {
    const raw = localStorage.getItem(LS_VISIT_COUNTS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function incrementPlayerVisitCount(playerId: string): Record<string, number> {
  const current = loadPlayerVisitCounts();
  const next = {
    ...current,
    [playerId]: (current[playerId] || 0) + 1,
  };
  localStorage.setItem(LS_VISIT_COUNTS, JSON.stringify(next));
  return next;
}

export function liquipediaToPlayerProfile(entry: LiquipediaPlayerEntry): PlayerPresetProfile {
  const manual: ManualSettingItem[] = [];
  if (entry.dpi) {
    manual.push({
      category: '鼠标驱动',
      label: '鼠标 DPI',
      value: entry.pollingRate ? `${entry.dpi} DPI / ${entry.pollingRate}` : `${entry.dpi} DPI`,
      pathHint: '鼠标官方驱动',
    });
  }
  if (entry.sensitivity) {
    manual.push({
      category: '游戏内设置',
      label: '鼠标灵敏度',
      value: entry.edpi ? `${entry.sensitivity} (eDPI ${entry.edpi})` : entry.sensitivity,
      pathHint: '设置 → 鼠标/键盘 → 鼠标灵敏度',
      note: '软件不自动覆盖灵敏度，请进游戏手动输入',
    });
  }
  if (entry.ads) {
    manual.push({
      category: '游戏内设置',
      label: '开镜灵敏度 (ADS)',
      value: entry.ads,
      pathHint: '设置 → 鼠标/键盘 → ADS 灵敏度',
    });
  }
  manual.push({
    category: '游戏内设置',
    label: 'NVIDIA Reflex 低延迟',
    value: '已开启 + 增强',
    pathHint: '设置 → 视频 → NVIDIA Reflex',
  });

  return {
    id: `lp_${entry.id}`,
    bio: entry.bio,
    name: entry.team ? `${entry.name} (${entry.team})` : entry.name,
    tag: `${REGION_LABELS[entry.region] || entry.region} · 百科`,
    region: entry.region,
    sourceLabel: `Liquipedia (${entry.lastUpdated || '未知日期'})`,
    sourceUrl: entry.sourceUrl,
    verifiedDate: entry.lastUpdated || LIQUIPEDIA_DB.fetchedAt.slice(0, 10),
    isCustom: true,
    peripherals: {
      ...entry.peripherals,
      updatedAt: entry.hardwareUpdated || entry.lastUpdated,
    },
    autoApply: {
      videoPresetId: 'ultra_low_skin',
      resolutionLabel: entry.peripherals.resolution || '1920×1080 (16:9)',
      fov: 110,
      launchOptions: '-novid +fps_max 0 +cl_showpos 1',
      hasCustomKeybinds: false,
      hasNvidiaPreset: false,
    },
    manualInGame: manual,
  };
}
