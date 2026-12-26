import { DEFAULT_GITHUB_REPO } from '../config/endpoints.ts';
import type { AppUpdateInfo } from './tauriBridge';

export function isDirectInstallerUrl(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && /\.(exe|msi)$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function canAutoInstall(update: AppUpdateInfo) {
  return /^https:\/\//i.test(update.sourceUrl) && /^[\da-f]{64}$/i.test(update.sha256?.trim() ?? '') &&
    [update.downloadUrl, ...(update.fallbackUrls ?? [])].some(isDirectInstallerUrl);
}

export function buildInstallerCandidates(primaryUrl: string, workerUrl: string, mirrors: string[] = []) {
  const primary = primaryUrl.trim();
  const releasePath = primary.split(/[?#]/, 1)[0];
  const worker = workerUrl.trim().replace(/\/+$/, '');
  const upstream = `https://github.com/${DEFAULT_GITHUB_REPO}`;
  const urls = new Set<string>();
  const add = (url: string) => {
    if (isDirectInstallerUrl(url)) urls.add(url.trim());
  };

  // The bundled Worker rewrites the upstream URL in its manifest.
  if (/^https:\/\//i.test(worker) && primary.startsWith(upstream + '/releases/download/')) {
    add(worker + releasePath.slice(upstream.length));
  }
  add(primary);
  if (worker && primary.startsWith(worker + '/releases/download/')) {
    add(upstream + releasePath.slice(worker.length));
  }
  mirrors.forEach(add);
  const [first, ...fallbacks] = urls;
  return { primary: first ?? primary, fallbacks };
}
