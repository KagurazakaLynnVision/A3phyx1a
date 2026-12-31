export const APP_VERSION = '27.1.0';
export const DEFAULT_GITHUB_REPO = 'KagurazakaLynnVision/A3phyx1a';
export const DEFAULT_GITHUB_BRANCH = 'main';

// Shared ALS proxy is intentionally empty (disabled) by default until a real
// production domain is authorized and deployed.
export const DEFAULT_SHARED_ALS_PROXY_URL = '';
export const SHARED_ALS_CONFIRMED_ENDPOINTS = ['/maprotation', '/servers'] as const;
export const ALS_ATTRIBUTION_TEXT = 'Data provided by Apex Legends Status';
export const ALS_ATTRIBUTION_URL = 'https://apexlegendsstatus.com/';

export type UpdateChannel = 'github' | 'jsdelivr' | 'worker' | 'custom';

export interface ResolvedEndpoints {
  appManifestUrl: string;
  nonamePresetUrl: string;
  streamersPresetUrl: string;
  liquipediaDbUrl: string;
  changelogUrl: string;
  weaponMetaUrl: string;
  weaponTtkUrl: string;
  newsUrl: string;
  algsMajorsUrl: string;
  algsTransactionsUrl: string;
  algsMetaUrl: string;
  releasesPageUrl: string;
}

export function buildChannelEndpoints(
  channel: UpdateChannel,
  workerUrl: string,
  repo: string = DEFAULT_GITHUB_REPO,
  branch: string = DEFAULT_GITHUB_BRANCH,
): ResolvedEndpoints {
  const releasesPageUrl = `https://github.com/${repo}/releases/latest`;
  const jsdelivrBase = `https://cdn.jsdelivr.net/gh/${repo}@${branch}`;
  const githubRawBase = `https://raw.githubusercontent.com/${repo}/${branch}`;

  if (channel === 'worker') {
    const cleanWorker = workerUrl.trim().replace(/\/$/, '');
    if (cleanWorker) {
      return {
        appManifestUrl: `${cleanWorker}/update/latest.json`,
        nonamePresetUrl: `${cleanWorker}/presets/noname.json`,
        streamersPresetUrl: `${cleanWorker}/presets/players.json`,
        liquipediaDbUrl: `${cleanWorker}/presets/liquipedia_players.json`,
        changelogUrl: `${cleanWorker}/presets/changelog.json`,
        weaponMetaUrl: `${cleanWorker}/presets/weapon_meta.json`,
        weaponTtkUrl: `${cleanWorker}/presets/weapon_ttk.json`,
        newsUrl: `${cleanWorker}/presets/news.json`,
        algsMajorsUrl: `${cleanWorker}/presets/algs_majors.json`,
        algsTransactionsUrl: `${cleanWorker}/presets/algs_transactions.json`,
        algsMetaUrl: `${cleanWorker}/presets/algs_meta.json`,
        releasesPageUrl,
      };
    }
    return {
      appManifestUrl: `${jsdelivrBase}/presets/latest.json`,
      nonamePresetUrl: `${jsdelivrBase}/presets/noname.json`,
      streamersPresetUrl: `${jsdelivrBase}/presets/players.json`,
      liquipediaDbUrl: `${jsdelivrBase}/presets/liquipedia_players.json`,
      changelogUrl: `${jsdelivrBase}/presets/changelog.json`,
      weaponMetaUrl: `${jsdelivrBase}/presets/weapon_meta.json`,
      weaponTtkUrl: `${jsdelivrBase}/presets/weapon_ttk.json`,
      newsUrl: `${jsdelivrBase}/presets/news.json`,
      algsMajorsUrl: `${jsdelivrBase}/presets/algs_majors.json`,
      algsTransactionsUrl: `${jsdelivrBase}/presets/algs_transactions.json`,
      algsMetaUrl: `${jsdelivrBase}/presets/algs_meta.json`,
      releasesPageUrl,
    };
  }

  if (channel === 'jsdelivr') {
    return {
      appManifestUrl: `${jsdelivrBase}/presets/latest.json`,
      nonamePresetUrl: `${jsdelivrBase}/presets/noname.json`,
      streamersPresetUrl: `${jsdelivrBase}/presets/players.json`,
      liquipediaDbUrl: `${jsdelivrBase}/presets/liquipedia_players.json`,
      changelogUrl: `${jsdelivrBase}/presets/changelog.json`,
      weaponMetaUrl: `${jsdelivrBase}/presets/weapon_meta.json`,
      weaponTtkUrl: `${jsdelivrBase}/presets/weapon_ttk.json`,
      newsUrl: `${jsdelivrBase}/presets/news.json`,
      algsMajorsUrl: `${jsdelivrBase}/presets/algs_majors.json`,
      algsTransactionsUrl: `${jsdelivrBase}/presets/algs_transactions.json`,
      algsMetaUrl: `${jsdelivrBase}/presets/algs_meta.json`,
      releasesPageUrl,
    };
  }

  return {
    appManifestUrl: `${githubRawBase}/presets/latest.json`,
    nonamePresetUrl: `${githubRawBase}/presets/noname.json`,
    streamersPresetUrl: `${githubRawBase}/presets/players.json`,
    liquipediaDbUrl: `${githubRawBase}/presets/liquipedia_players.json`,
    changelogUrl: `${githubRawBase}/presets/changelog.json`,
    weaponMetaUrl: `${githubRawBase}/presets/weapon_meta.json`,
    weaponTtkUrl: `${githubRawBase}/presets/weapon_ttk.json`,
    newsUrl: `${githubRawBase}/presets/news.json`,
    algsMajorsUrl: `${githubRawBase}/presets/algs_majors.json`,
    algsTransactionsUrl: `${githubRawBase}/presets/algs_transactions.json`,
    algsMetaUrl: `${githubRawBase}/presets/algs_meta.json`,
    releasesPageUrl,
  };
}

function parseSemver(version: string): [number, number, number] {
  const cleaned = version.trim().replace(/^v/i, '').split('-')[0] ?? '0.0.0';
  const parts = cleaned.split('.').map((part) => {
    const n = Number.parseInt(part, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

/**
 * Returns 1 if remote > current, -1 if remote < current, 0 if equal.
 */
export function compareSemver(remote: string, current: string): number {
  const r = parseSemver(remote);
  const c = parseSemver(current);
  for (let i = 0; i < 3; i += 1) {
    if (r[i] > c[i]) return 1;
    if (r[i] < c[i]) return -1;
  }
  return 0;
}
