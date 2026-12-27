import { ALGS_AVATAR_INDEX, ALGS_PHOTO_BASE } from '../data/algsAvatarIndex';
import { BUILTIN_PLAYER_PRESETS } from '../data/playerPresets';

/** Normalize a player/streamer handle by stripping platform prefixes and punctuation. */
export function normalizeAvatarKey(raw: string): string {
  const lowered = (raw || '').trim().toLowerCase();
  if (!lowered) return '';
  const stripped = lowered
    .replace(/^(?:https?:\/\/)?(?:www\.)?(?:twitch\.tv|youtube\.com|bilibili\.com)\//, '')
    .replace(/^(?:twitch\.tv\/|ttv[_\s.-]?|twitch\s+|yt[_\s.-]?|bilibili[_\s.-]?)/, '');
  return stripped.replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
}

/** Explicit real-person alias links so rank/stream handles resolve to their pro portrait. */
const PLAYER_ALIAS_LINKS: Record<string, string> = {
  noname: 'noname',
  ihatetheworld: 'noname',
  无名: 'noname',
  xlilys: 'lily',
  lily: 'lily',
  bjjs012: 'dandanshu',
  dandanshu: 'dandanshu',
  蛋蛋鼠的bj: 'dandanshu',
  pite: 'pite174',
  pite174: 'pite174',
  皮特174: 'pite174',
  sweet: 'sweetdreams',
  sweetdreams: 'sweetdreams',
  hal: 'imperialhal',
  tsmimperialhal: 'imperialhal',
  flcnsimperialhal: 'imperialhal',
  timmy: 'iitztimmy',
  wattson: 'hiswattson',
  shaojie: 'ssssshaoooo',
  波風水雞: 'ssssshaoooo',
  波风水鸡: 'ssssshaoooo',
  xiaore: 'xiaore',
  小惹: 'xiaore',
  wenxx: 'wenxx',
  文轩: 'wenxx',
  xiaokai: 'xiaokai',
  卡师傅: 'xiaokai',
  roieee: 'roieee',
  百弟: 'roieee',
  '3mz': '3mz',
  三明治: '3mz',
  qianqian: 'apex_qq',
  gzwolqianqian: 'apex_qq',
  jonnyr: 'apex_jr',
  gusenpai: 'gugu_gusenpai',
  咕咕: 'gugu_gusenpai',
  laodiao: 'lqdud_laodiao',
  老吊quq: 'lqdud_laodiao',
  kasha: 'kasssa_kasha',
  卡莎: 'kasssa_kasha',
  hinson: 'hinson_xizhuang',
  西装: 'hinson_xizhuang',
  eastyy: 'eastyy_dengyuandong',
  邓远东: 'eastyy_dengyuandong',
  ckkongbai: 'ckkongbai',
  ck空白: 'ckkongbai',
  lizhi: 'lizhi',
  荔枝kouun: 'lizhi',
  playapex: 'playapex',
  apexlegends: 'playapex',
};

let builtinIndexCache: Map<string, string> | null = null;

function getBuiltinIndex(): Map<string, string> {
  if (builtinIndexCache) return builtinIndexCache;
  const map = new Map<string, string>();
  const register = (key: string, url: string) => {
    const k = normalizeAvatarKey(key);
    if (k && !map.has(k)) map.set(k, url);
  };

  for (const preset of BUILTIN_PLAYER_PRESETS) {
    if (!preset.avatarUrl) continue;
    register(preset.id, preset.avatarUrl);
    register(preset.name, preset.avatarUrl);
    for (const part of preset.name.split(/[·()（）/|]/)) {
      const trimmed = part.trim();
      if (trimmed.length >= 2) register(trimmed, preset.avatarUrl);
    }
  }

  for (const [alias, targetId] of Object.entries(PLAYER_ALIAS_LINKS)) {
    const preset = BUILTIN_PLAYER_PRESETS.find((p) => p.id === targetId);
    if (preset?.avatarUrl) {
      map.set(normalizeAvatarKey(alias), preset.avatarUrl);
    }
  }
  builtinIndexCache = map;
  return map;
}

export function normalizeAssetUrl(url?: string): string | undefined {
  const trimmed = url?.trim();
  if (!trimmed) return undefined;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return `${base}${trimmed.replace(/^\//, '')}`;
}

/**
 * Resolve ordered, deduplicated real portrait URL candidates for a player/streamer/predator.
 * Priority: explicit avatarUrl -> builtin pro presets -> ALGS 579-player photo index.
 * If an explicit external URL 404s, callers can fall through to the next verified portrait before showing the Apex logo.
 */
export function resolveRealAvatarCandidates(
  name: string,
  explicitUrl?: string,
  aliases?: readonly string[],
): string[] {
  const out: string[] = [];
  const push = (raw?: string) => {
    const normalized = normalizeAssetUrl(raw);
    if (normalized && !out.includes(normalized)) out.push(normalized);
  };

  push(explicitUrl);

  const builtinIndex = getBuiltinIndex();
  const candidates: string[] = [name, ...(aliases ?? [])];

  // Also split compound display names like "无名 · iHateTheWorld" or "FLCN ImperialHal"
  for (const raw of [name, ...(aliases ?? [])]) {
    if (!raw) continue;
    for (const part of raw.split(/[·()（）/|]/)) {
      const trimmed = part.trim();
      if (trimmed.length >= 2) candidates.push(trimmed);
    }
    const tokens = raw.trim().split(/\s+/);
    if (tokens.length >= 2) {
      candidates.push(tokens[tokens.length - 1]);
    }
  }

  for (const cand of candidates) {
    const key = normalizeAvatarKey(cand);
    if (!key) continue;
    const hitBuiltin = builtinIndex.get(key);
    if (hitBuiltin) push(hitBuiltin);
    const linked = PLAYER_ALIAS_LINKS[key];
    if (linked) {
      const hitLinked = builtinIndex.get(normalizeAvatarKey(linked));
      if (hitLinked) push(hitLinked);
    }
    const hitAlgs = ALGS_AVATAR_INDEX[key];
    if (hitAlgs) push(`${ALGS_PHOTO_BASE}${hitAlgs}`);
  }

  return out;
}

/**
 * Resolve a player/streamer/predator name (and optional aliases) to the highest-priority real portrait URL.
 */
export function resolveRealAvatarUrl(
  name: string,
  explicitUrl?: string,
  aliases?: readonly string[],
): string | undefined {
  return resolveRealAvatarCandidates(name, explicitUrl, aliases)[0];
}
