import rawDb from '../../presets/liquipedia_players.json';
import { ManualSettingItem, PlayerPresetProfile } from './playerPresets';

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

export interface LiquipediaPlayerEntry {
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

export const LIQUIPEDIA_DB: LiquipediaDatabase = rawDb as LiquipediaDatabase;

const LS_VISIT_COUNTS = 'apex-studio-player-visits';
const LS_LIQUIPEDIA_CACHE = 'apex-studio-liquipedia-cache';

export function loadLiquipediaDb(): LiquipediaDatabase {
  try {
    const raw = localStorage.getItem(LS_LIQUIPEDIA_CACHE);
    if (!raw) return LIQUIPEDIA_DB;
    const parsed = JSON.parse(raw) as Partial<LiquipediaDatabase>;
    if (parsed && Array.isArray(parsed.players) && parsed.players.length > 0) {
      return {
        ...LIQUIPEDIA_DB,
        ...parsed,
        total: parsed.total ?? parsed.players.length,
        players: parsed.players,
      };
    }
  } catch {
    // Fallback to bundled database
  }
  return LIQUIPEDIA_DB;
}

export function saveCachedLiquipediaDb(db: LiquipediaDatabase): void {
  localStorage.setItem(LS_LIQUIPEDIA_CACHE, JSON.stringify(db));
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
