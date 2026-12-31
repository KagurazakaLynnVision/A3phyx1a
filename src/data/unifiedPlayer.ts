import rawMajors from '../../presets/algs_majors.json';
import type { LiquipediaPlayerEntry } from './liquipediaPlayers';
import type {
  PlayerBioInfo,
  PlayerHonorTitle,
  PlayerHonors,
  PlayerPeripherals,
  PlayerPresetProfile,
  PlayerProfileLinks,
} from './playerPresets';
import { canonicalPlayerKey, findCuratedPresetForWiki } from './teamHistoryData';

interface MajorStanding {
  rank: number;
  team: string;
  detail: string;
  roster?: string[];
}

interface MajorEvent {
  id: string;
  year: number;
  tier: string;
  title: string;
  date: string;
  sortDate: string;
  url: string;
  standings: MajorStanding[];
  mvp?: { player: string; team: string };
}

const MAJORS_EVENTS: MajorEvent[] = ((rawMajors as { events?: MajorEvent[] }).events ?? []);

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function extractLiquipediaSlug(url?: string): string {
  if (!url || !url.includes('/apexlegends/')) return '';
  const tail = url.split('/apexlegends/')[1].split('#')[0].split('?')[0];
  try {
    return decodeURIComponent(tail);
  } catch {
    return tail;
  }
}

function eventDedupKey(title: string): string {
  const t = title.toLowerCase();
  const yearMatch = t.match(/20\d{2}/);
  const year = yearMatch ? yearMatch[0] : '';
  if (t.includes('midseason') || t.includes('ewc')) {
    if (t.includes('2026')) return '2026_split1_playoffs';
    return `${year}_midseason`;
  }
  if (t.includes('championship')) return `${year}_championship`;
  if (t.includes('split 2') && t.includes('playoff')) return `${year}_split2_playoffs`;
  if (t.includes('split 1') && t.includes('playoff')) return `${year}_split1_playoffs`;
  if (t.includes('open')) return `${year}_open`;
  return norm(t);
}

let cachedMajorIndex: Map<string, { champs: PlayerHonorTitle[]; mvps: PlayerHonorTitle[] }> | null = null;

function getMajorIndex() {
  if (cachedMajorIndex) return cachedMajorIndex;
  const idx = new Map<string, { champs: PlayerHonorTitle[]; mvps: PlayerHonorTitle[] }>();
  const ensure = (key: string) => {
    let bucket = idx.get(key);
    if (!bucket) {
      bucket = { champs: [], mvps: [] };
      idx.set(key, bucket);
    }
    return bucket;
  };
  for (const ev of MAJORS_EVENTS) {
    const champ = ev.standings?.find((s) => s.rank === 1);
    if (champ?.roster) {
      for (const player of champ.roster) {
        const k = norm(player);
        if (!k) continue;
        const isMvp = Boolean(ev.mvp?.player && norm(ev.mvp.player) === k);
        ensure(k).champs.push({
          event: ev.title,
          result: isMvp ? '冠军 + MVP' : '冠军',
          team: champ.team,
          date: ev.date,
          isMvp,
          sourceUrl: ev.url,
        });
      }
    }
    if (ev.mvp?.player) {
      const k = norm(ev.mvp.player);
      if (k) {
        ensure(k).mvps.push({
          event: ev.title,
          result: '赛事 MVP',
          team: ev.mvp.team,
          date: ev.date,
          isMvp: true,
          sourceUrl: ev.url,
        });
      }
    }
  }
  cachedMajorIndex = idx;
  return idx;
}

export function collectPlayerAliases(
  profile?: PlayerPresetProfile,
  wiki?: LiquipediaPlayerEntry,
): string[] {
  const set = new Set<string>();
  const add = (raw?: string) => {
    const trimmed = raw?.trim();
    if (!trimmed) return;
    set.add(trimmed);
  };
  if (profile) {
    add(profile.name);
    for (const part of profile.name.split(/[·|/]/)) add(part);
    for (const a of profile.algsAliases ?? []) add(a);
    for (const a of profile.bio?.alternateIds ?? []) add(a);
    add(extractLiquipediaSlug(profile.links?.liquipedia));
  }
  if (wiki) {
    add(wiki.name);
    add(wiki.wikiTitle);
    for (const a of wiki.bio?.alternateIds ?? []) add(a);
    add(extractLiquipediaSlug(wiki.sourceUrl));
  }
  return Array.from(set);
}

/**
 * Computes ALGS Major Championship & MVP totals directly from presets/algs_majors.json,
 * merged cleanly with curated preset.honors without double-counting.
 */
export function resolveUnifiedHonors(
  aliases: string[],
  presetHonors?: PlayerHonors,
  fallbackSourceUrl?: string,
): PlayerHonors | undefined {
  const idx = getMajorIndex();
  const seenChampEvents = new Set<string>();
  const seenMvpEvents = new Set<string>();
  const mergedTitles: PlayerHonorTitle[] = [];
  const seenTitleKeys = new Set<string>();

  const pushTitle = (t: PlayerHonorTitle) => {
    const ek = eventDedupKey(t.event);
    const key = `${ek}|${t.isMvp ? 'mvp' : 'c'}`;
    if (seenTitleKeys.has(key)) return;
    // Upgrade existing champion row if we also know it's MVP
    const existingChamp = mergedTitles.find(
      (x) => eventDedupKey(x.event) === ek && x.result.includes('冠军'),
    );
    if (existingChamp && t.isMvp) {
      existingChamp.isMvp = true;
      if (!existingChamp.result.includes('MVP')) existingChamp.result = '冠军 + MVP';
      seenTitleKeys.add(key);
      return;
    }
    if (existingChamp && t.result.includes('冠军')) {
      return;
    }
    seenTitleKeys.add(key);
    mergedTitles.push(t);
  };

  for (const t of presetHonors?.titles ?? []) {
    const ek = eventDedupKey(t.event);
    if (t.result.includes('冠军')) seenChampEvents.add(ek);
    if (t.isMvp || /mvp/i.test(t.result)) seenMvpEvents.add(ek);
    pushTitle(t);
  }

  for (const alias of aliases) {
    const k = norm(alias);
    if (!k) continue;
    const bucket = idx.get(k);
    if (!bucket) continue;
    for (const c of bucket.champs) {
      const ek = eventDedupKey(c.event);
      seenChampEvents.add(ek);
      if (c.isMvp) seenMvpEvents.add(ek);
      pushTitle(c);
    }
    for (const m of bucket.mvps) {
      const ek = eventDedupKey(m.event);
      seenMvpEvents.add(ek);
      pushTitle(m);
    }
  }

  const championCount = Math.max(presetHonors?.championCount ?? 0, seenChampEvents.size);
  const mvpCount = Math.max(presetHonors?.mvpCount ?? 0, seenMvpEvents.size);

  if (
    !presetHonors &&
    championCount === 0 &&
    mvpCount === 0 &&
    mergedTitles.length === 0
  ) {
    return undefined;
  }

  return {
    ...presetHonors,
    isChampion: Boolean(presetHonors?.isChampion || championCount > 0),
    championCount,
    mvpCount,
    titles: mergedTitles,
    sourceUrl: presetHonors?.sourceUrl || fallbackSourceUrl,
  };
}

export function findWikiForPreset(
  profile: PlayerPresetProfile,
  wikiPlayers: LiquipediaPlayerEntry[],
): LiquipediaPlayerEntry | undefined {
  if (!wikiPlayers.length) return undefined;
  const slug = norm(extractLiquipediaSlug(profile.links?.liquipedia));
  if (slug) {
    const bySlug = wikiPlayers.find(
      (w) => norm(w.wikiTitle) === slug || norm(extractLiquipediaSlug(w.sourceUrl)) === slug,
    );
    if (bySlug) return bySlug;
  }
  const keys = new Set<string>();
  const addKey = (s?: string) => {
    const k = norm(s || '');
    if (k.length >= 2) keys.add(k);
  };
  for (const a of profile.algsAliases ?? []) addKey(a);
  for (const part of profile.name.split(/[·|/]/)) addKey(part);
  for (const a of profile.bio?.alternateIds ?? []) addKey(a);
  const exactCanon = canonicalPlayerKey(profile.name);
  if (exactCanon) addKey(exactCanon);

  return wikiPlayers.find(
    (w) => keys.has(norm(w.name)) || keys.has(norm(w.wikiTitle)),
  );
}

function mergeBio(
  primary?: PlayerBioInfo,
  secondary?: PlayerBioInfo,
  fallbackCountry?: string,
  fallbackTeam?: string,
): PlayerBioInfo | undefined {
  const realName = primary?.realName || secondary?.realName;
  const romanizedName = primary?.romanizedName || secondary?.romanizedName;
  const nationality = primary?.nationality || secondary?.nationality || fallbackCountry;
  const born = primary?.born || secondary?.born;
  const status = primary?.status || secondary?.status;
  const yearsActive = primary?.yearsActive || secondary?.yearsActive;
  const team = primary?.team || secondary?.team || fallbackTeam;
  const teamHistory =
    primary?.teamHistory && primary.teamHistory.length >= (secondary?.teamHistory?.length ?? 0)
      ? primary.teamHistory
      : secondary?.teamHistory || primary?.teamHistory;
  const altSet = new Set([
    ...(primary?.alternateIds ?? []),
    ...(secondary?.alternateIds ?? []),
  ]);
  const alternateIds = altSet.size ? Array.from(altSet) : undefined;
  const approxTotalWinnings = primary?.approxTotalWinnings || secondary?.approxTotalWinnings;
  const input = primary?.input || secondary?.input;

  if (
    !realName && !romanizedName && !nationality && !born && !status &&
    !yearsActive && !team && !teamHistory?.length && !alternateIds?.length &&
    !approxTotalWinnings && !input
  ) {
    return undefined;
  }
  return {
    realName,
    romanizedName,
    nationality,
    born,
    status,
    yearsActive,
    team,
    teamHistory,
    alternateIds,
    approxTotalWinnings,
    input,
  };
}

function mergePeripherals(
  curated?: PlayerPeripherals,
  wiki?: LiquipediaPlayerEntry['peripherals'],
): PlayerPeripherals | undefined {
  if (!curated && !wiki) return undefined;
  return {
    mouse: curated?.mouse || wiki?.mouse || undefined,
    skates: curated?.skates,
    mousepad: curated?.mousepad || wiki?.mousepad || undefined,
    keyboard: curated?.keyboard || wiki?.keyboard || undefined,
    monitor: curated?.monitor || wiki?.monitor || undefined,
    headset: curated?.headset || wiki?.headset || undefined,
    earphones: curated?.earphones,
    controller: curated?.controller || wiki?.controller || undefined,
    resolution: curated?.resolution || wiki?.resolution || undefined,
    updatedAt: curated?.updatedAt || undefined,
  };
}

export interface UnifiedPlayerRecord {
  unified: PlayerPresetProfile;
  preset?: PlayerPresetProfile;
  wiki?: LiquipediaPlayerEntry;
  honors?: PlayerHonors;
  rawInput?: string;
  hasCuratedSettings: boolean;
  isFormer: boolean;
}

export function resolveUnifiedPlayer(
  target: { kind: 'dynamic'; profile: PlayerPresetProfile } | { kind: 'wiki'; entry: LiquipediaPlayerEntry },
  allPresets: PlayerPresetProfile[] = [],
  wikiPlayers: LiquipediaPlayerEntry[] = [],
): UnifiedPlayerRecord {
  const preset =
    target.kind === 'dynamic'
      ? target.profile
      : findCuratedPresetForWiki(target.entry, allPresets);
  const wiki =
    target.kind === 'wiki'
      ? target.entry
      : preset
        ? findWikiForPreset(preset, wikiPlayers)
        : undefined;

  const aliases = collectPlayerAliases(preset, wiki);
  const honors = resolveUnifiedHonors(
    aliases,
    preset?.honors,
    preset?.links?.liquipedia || wiki?.sourceUrl,
  );

  if (preset) {
    const wikiDpi = Number(wiki?.dpi || 0);
    const wikiSens = Number(wiki?.sensitivity || 0);
    const dpi = preset.sensitivityMeta?.dpi ?? (wikiDpi > 0 ? wikiDpi : undefined);
    const sens = preset.sensitivityMeta?.sens ?? (wikiSens > 0 ? wikiSens : undefined);
    const edpi =
      preset.sensitivityMeta?.edpi ??
      (dpi && sens ? Math.round(dpi * sens) : wiki?.edpi ? Number(wiki.edpi) || undefined : undefined);
    const links: PlayerProfileLinks = {
      ...preset.links,
      liquipedia: preset.links?.liquipedia || wiki?.sourceUrl,
    };
    const merged: PlayerPresetProfile = {
      ...preset,
      photoUrl: preset.photoUrl || wiki?.photoUrl,
      bio: mergeBio(preset.bio, wiki?.bio, wiki?.country, wiki?.team),
      links,
      sensitivityMeta:
        dpi || sens || edpi || preset.sensitivityMeta?.ads || wiki?.ads || preset.sensitivityMeta?.pollingRate || wiki?.pollingRate
          ? {
              dpi,
              sens,
              edpi,
              ads: preset.sensitivityMeta?.ads || wiki?.ads || undefined,
              pollingRate: preset.sensitivityMeta?.pollingRate || wiki?.pollingRate || undefined,
            }
          : undefined,
      peripherals: mergePeripherals(preset.peripherals, wiki?.peripherals),
      autoApply: {
        ...preset.autoApply,
        resolutionLabel:
          preset.autoApply.resolutionLabel || preset.peripherals?.resolution || wiki?.peripherals?.resolution || '',
      },
      honors,
    };
    return {
      unified: merged,
      preset,
      wiki,
      honors,
      rawInput: wiki?.rawInput || undefined,
      hasCuratedSettings: true,
      isFormer: Boolean(wiki?.former && (merged.bio?.status || '').toLowerCase() === 'retired'),
    };
  }

  // Pure Liquipedia player (still unified into the exact same PlayerPresetProfile view!)
  const w = wiki!;
  const wikiDpi = Number(w.dpi || 0);
  const wikiSens = Number(w.sensitivity || 0);
  const synthesized: PlayerPresetProfile = {
    id: `lp_${w.id}`,
    name: w.name,
    tag: w.team && !/retired|inactive|free agent/i.test(w.team) ? w.team : w.former ? '退役 / 历史选手' : 'ALGS / 百科',
    region: w.region,
    sourceLabel: `Liquipedia (${w.hardwareUpdated || w.lastUpdated || '未知日期'})`,
    sourceUrl: w.sourceUrl,
    verifiedDate: w.lastUpdated || '',
    photoUrl: w.photoUrl,
    bio: mergeBio(w.bio, undefined, w.country, w.team),
    links: {
      liquipedia: w.sourceUrl,
      algs: 'https://apexlegendsstatus.com/algs/',
    },
    sensitivityMeta:
      wikiDpi > 0 || wikiSens > 0 || w.edpi || w.ads || w.pollingRate
        ? {
            dpi: wikiDpi > 0 ? wikiDpi : undefined,
            sens: wikiSens > 0 ? wikiSens : undefined,
            edpi: w.edpi ? Number(w.edpi) || undefined : wikiDpi && wikiSens ? Math.round(wikiDpi * wikiSens) : undefined,
            ads: w.ads || undefined,
            pollingRate: w.pollingRate || undefined,
          }
        : undefined,
    peripherals: {
      ...mergePeripherals(undefined, w.peripherals),
      updatedAt: w.hardwareUpdated || undefined,
    },
    honors,
    autoApply: {
      videoPresetId: '',
      resolutionLabel: w.peripherals.resolution || '',
      fov: 0,
      launchOptions: '',
      launchOptionsVerified: false,
      hasCustomKeybinds: false,
      hasNvidiaPreset: false,
    },
    manualInGame: [],
  };
  return {
    unified: synthesized,
    wiki: w,
    honors,
    rawInput: w.rawInput || undefined,
    hasCuratedSettings: false,
    isFormer: Boolean(w.former),
  };
}
