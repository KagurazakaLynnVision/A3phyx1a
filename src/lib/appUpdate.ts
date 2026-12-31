import {
  DEFAULT_GITHUB_REPO,
  type UpdateChannel,
  buildChannelEndpoints,
} from '../config/endpoints.ts';
import type { AppUpdateInfo } from './tauriBridge';

// Fail closed: cryptographic signature verification is not yet implemented.
// HTTPS transport + self-reported SHA-256 is NOT signature verification and must never unlock silent installation.
export const AUTO_INSTALL_SIGNATURE_VERIFIED = false as const;

export const AUTO_INSTALL_DISABLED_REASON =
  '当前候选版本尚未启用加密签名验证（仅 HTTPS 与自报 SHA-256 不等同于可信签名），已关闭应用内一键静默安装；请前往官方 GitHub Releases 页面手动下载并核对安装。';

export const OFFICIAL_RELEASES_PAGE_URL =
  `https://github.com/${DEFAULT_GITHUB_REPO}/releases/latest`;

function isHttpsUrl(url: string): boolean {
  try {
    return new URL(url.trim()).protocol === 'https:';
  } catch {
    return false;
  }
}

export function isDirectInstallerUrl(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && /\.(exe|msi)$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

function officialReleasePage(url: string): string | null {
  // Check the raw path before URL parsing can normalize dot segments or backslashes.
  const origin = /^https:\/\/github\.com(?::443)?\//i.exec(url);
  if (!origin) return null;
  const path = url.slice(origin[0].length);
  const releases = `${DEFAULT_GITHUB_REPO}/releases`;
  if (path === releases || path === `${releases}/latest`) return `https://github.com/${path}`;

  const prefix = `${releases}/tag/`;
  if (!path.startsWith(prefix)) return null;
  const tag = path.slice(prefix.length);
  if (!/^[A-Za-z0-9_+-][A-Za-z0-9._+-]*$/.test(tag) ||
      tag.includes('..') || tag.endsWith('.') || tag.endsWith('.lock')) {
    return null;
  }
  return `https://github.com/${path}`;
}

export function isTrustedOfficialReleasePage(url: string): boolean {
  return officialReleasePage(url) !== null;
}

export function isOfficialReleaseBinaryUrl(url: string): boolean {
  const raw = url.trim();
  const origin = /^https:\/\/github\.com(?::443)?\//i.exec(raw);
  if (!origin) return false;
  const path = raw.slice(origin[0].length);
  if (/[?#\\]/.test(path) || /%(?:2e|2f|5c)/i.test(path)) return false;
  const prefix = `${DEFAULT_GITHUB_REPO}/releases/download/`.toLowerCase();
  if (!path.toLowerCase().startsWith(prefix)) return false;
  const rest = path.slice(prefix.length);
  const slash = rest.indexOf('/');
  if (slash <= 0 || rest.indexOf('/', slash + 1) !== -1) return false;
  const tag = rest.slice(0, slash);
  const file = rest.slice(slash + 1);
  if (
    !/^[A-Za-z0-9_+-][A-Za-z0-9._+-]*$/.test(tag) ||
    tag.includes('..') || tag.endsWith('.') || tag.endsWith('.lock')
  ) {
    return false;
  }
  return /^[A-Za-z0-9._+-]+\.(exe|msi)$/i.test(file) && !file.includes('..');
}

export function canAutoInstall(_update: AppUpdateInfo): boolean {
  return AUTO_INSTALL_SIGNATURE_VERIFIED;
}

export function assertAutoInstallAllowed(): void {
  if (!AUTO_INSTALL_SIGNATURE_VERIFIED) {
    throw new Error(AUTO_INSTALL_DISABLED_REASON);
  }
}

export interface ManualDownloadTarget {
  url: string;
  blockedUntrustedBinary: boolean;
  reason: string;
}

/**
 * Always guides manual downloads to a trusted official GitHub Releases page.
 * Never returns a third-party/unknown executable or insecure HTTP URL for auto-opening.
 */
export function getManualDownloadTarget(update: AppUpdateInfo): ManualDownloadTarget {
  const raw = update.downloadUrl ?? '';
  const page = officialReleasePage(raw);
  if (page) {
    return {
      url: page,
      blockedUntrustedBinary: false,
      reason: AUTO_INSTALL_DISABLED_REASON,
    };
  }
  const blockedUntrustedBinary = Boolean(raw) && !isOfficialReleaseBinaryUrl(raw);
  return {
    url: OFFICIAL_RELEASES_PAGE_URL,
    blockedUntrustedBinary,
    reason: blockedUntrustedBinary
      ? '检测到非官方发布页或第三方安装链接，已阻止直接打开；已改导至官方 GitHub Releases 页面，请手动核对后下载。'
      : AUTO_INSTALL_DISABLED_REASON,
  };
}

/**
 * Builds the ordered list of HTTPS manifest URLs allowed for the explicitly selected channel.
 * Official channels use only the two built-in manifests, regardless of saved URLs.
 * `worker` and `custom` channels are only queried when explicitly selected and must use HTTPS.
 */
export function buildManifestCheckCandidates(
  channel: UpdateChannel,
  manifestUrl: string,
  workerUrl = '',
): string[] {
  const trimmedManifest = manifestUrl.trim();
  const cleanWorker = workerUrl.trim().replace(/\/+$/, '');
  const out: string[] = [];
  const addHttps = (url: string) => {
    const clean = url.trim();
    if (clean && isHttpsUrl(clean) && !out.includes(clean)) {
      out.push(clean);
    }
  };

  if (channel === 'github' || channel === 'jsdelivr') {
    const primaryOfficial = buildChannelEndpoints(channel, '').appManifestUrl;
    const secondaryOfficial = buildChannelEndpoints(
      channel === 'jsdelivr' ? 'github' : 'jsdelivr',
      '',
    ).appManifestUrl;
    addHttps(primaryOfficial);
    addHttps(secondaryOfficial);
    return out;
  }

  if (channel === 'worker') {
    if (trimmedManifest) {
      addHttps(trimmedManifest);
    } else if (cleanWorker && isHttpsUrl(cleanWorker)) {
      addHttps(buildChannelEndpoints('worker', cleanWorker).appManifestUrl);
    }
    return out;
  }

  // channel === 'custom'
  if (trimmedManifest) {
    addHttps(trimmedManifest);
  }
  return out;
}

export function buildInstallerCandidates(
  primaryUrl: string,
  workerUrl: string,
  mirrors: string[] = [],
  channel: UpdateChannel = 'jsdelivr',
) {
  const primary = primaryUrl.trim();
  const releasePath = primary.split(/[?#]/, 1)[0];
  const allowWorkerRewrite = channel === 'worker';
  const worker = allowWorkerRewrite ? workerUrl.trim().replace(/\/+$/, '') : '';
  const upstream = `https://github.com/${DEFAULT_GITHUB_REPO}`;
  const urls = new Set<string>();
  const add = (url: string) => {
    if (isDirectInstallerUrl(url)) urls.add(url.trim());
  };

  // Only rewrite via Worker when the user explicitly selected the worker channel.
  if (allowWorkerRewrite && /^https:\/\//i.test(worker) && primary.startsWith(upstream + '/releases/download/')) {
    add(worker + releasePath.slice(upstream.length));
  }
  add(primary);
  if (allowWorkerRewrite && worker && primary.startsWith(worker + '/releases/download/')) {
    add(upstream + releasePath.slice(worker.length));
  }
  mirrors.forEach(add);
  const [first, ...fallbacks] = urls;
  return { primary: first ?? primary, fallbacks };
}
