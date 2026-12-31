import snapshot from '../../presets/algs_eligibility.json' with { type: 'json' };
import type { PlayerPresetProfile } from './playerPresets';

type Entry = {
  tier: string;
  source: string;
  team?: string;
  note?: string;
  ccTeam?: string;
};

const sources: Record<string, string> = snapshot.sources;
const curated = new Map<string, Entry>(Object.entries(snapshot.curated));
const wiki = new Map<string, Entry>(Object.entries(snapshot.wiki));
for (const [title, id] of Object.entries(snapshot.wikiProfiles)) {
  const entry = curated.get(id);
  if (entry) wiki.set(title, entry);
}

export const eligibilitySeason = snapshot.season;
export const eligibilityDate = snapshot.checkedAt;

// Neither an org, an "Active" bio nor a past qualifier proves a current league slot.
function flags(entry?: Entry) {
  const isPro = entry?.tier === 'pro';
  const isFormer = entry?.tier === 'retired' || entry?.tier === 'inactive';
  const isCC = entry?.tier === 'cc' || Boolean(entry?.ccTeam);
  const label = isPro ? '常规赛在册' : entry?.tier === 'retired' ? '已退役'
    : isFormer ? '暂无常规赛席位' : isCC ? '挑战者巡回赛' : '资格未核实';
  const note = entry?.note || (isFormer && entry?.team ? `上次登记于 ${entry.team}` : entry?.team);
  return {
    isPro, isFormer, isCC, label,
    description: [eligibilitySeason, label, note, entry?.ccTeam && `CC · ${entry.ccTeam}`].filter(Boolean).join(' · '),
    url: entry ? sources[entry.source] : undefined,
    ccUrl: entry?.ccTeam ? sources['8'] : undefined,
    rank: isPro ? 0 : isCC ? 1 : isFormer ? 2 : 3,
  };
}

export function getPlayerRoleFlags(p: Pick<PlayerPresetProfile, 'id' | 'tag' | 'isCreator' | 'isCustom'>) {
  const role = flags(p.isCustom ? undefined : curated.get(p.id));
  return { ...role, isCreator: Boolean(p.isCreator || /主播|身法参考/.test(p.tag)) };
}

export function getWikiRoleFlags(title: string) {
  return flags(wiki.get(title));
}
