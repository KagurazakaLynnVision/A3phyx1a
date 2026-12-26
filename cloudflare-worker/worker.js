/**
 * Cloudflare Worker proxy strictly scoped to KagurazakaLynnVision/A3phyx1a.
 * Mount routes on your custom domain (alongside Cloudflare Pages serving `site/`):
 *   - https://your-domain.com/update/*
 *   - https://your-domain.com/presets/*
 *   - https://your-domain.com/releases/download/*
 *
 * Anti-abuse: only proxies this repository's JSON presets and release installers.
 * Free tier: 100,000 requests/day, zero VPS cost.
 */

const REPO = 'KagurazakaLynnVision/A3phyx1a';
const BRANCH = 'main';
const RAW_BASE = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/presets`;
const RELEASE_BASE = `https://github.com/${REPO}/releases/download`;

const PRESET_FILE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}\.json$/;
const TAG_RE = /^v\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?$/;
const ASSET_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(?:exe|msi|txt|zip|sig|json)$/i;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Range, If-None-Match',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag',
};

function withCors(headers, extra = {}) {
  const out = new Headers(headers);
  for (const [k, v] of Object.entries({ ...CORS_HEADERS, ...extra })) {
    out.set(k, v);
  }
  return out;
}

function rewriteReleaseUrl(rawUrl, origin) {
  if (typeof rawUrl !== 'string') return rawUrl;
  if (rawUrl.startsWith(`${RELEASE_BASE}/`)) {
    return `${origin}/releases/download/${rawUrl.slice(RELEASE_BASE.length + 1)}`;
  }
  return rawUrl;
}

async function handleManifest(origin, request) {
  const upstream = `${RAW_BASE}/latest.json`;
  const resp = await fetch(upstream, {
    cf: { cacheTtl: 180, cacheEverything: true },
    headers: { 'User-Agent': 'XiaoShuiGuaiLab-Worker/1.0' },
  });
  if (!resp.ok) {
    return new Response(JSON.stringify({ error: 'upstream_error', status: resp.status }), {
      status: resp.status,
      headers: withCors({}, { 'Content-Type': 'application/json; charset=utf-8' }),
    });
  }
  const data = await resp.json();
  if (data && typeof data === 'object') {
    if (data.download_url) data.download_url = rewriteReleaseUrl(data.download_url, origin);
    if (data.platforms && typeof data.platforms === 'object') {
      for (const entry of Object.values(data.platforms)) {
        if (entry && typeof entry === 'object' && entry.url) {
          entry.url = rewriteReleaseUrl(entry.url, origin);
        }
      }
    }
  }
  const body = request.method === 'HEAD' ? null : JSON.stringify(data, null, 2);
  return new Response(body, {
    status: 200,
    headers: withCors({}, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=180',
    }),
  });
}

async function handlePreset(file, request) {
  if (!PRESET_FILE_RE.test(file) || file.includes('..')) {
    return new Response('Forbidden', { status: 403, headers: withCors({}) });
  }
  const upstream = `${RAW_BASE}/${file}`;
  const resp = await fetch(upstream, {
    method: request.method,
    cf: { cacheTtl: 300, cacheEverything: true },
    headers: { 'User-Agent': 'XiaoShuiGuaiLab-Worker/1.0' },
  });
  return new Response(request.method === 'HEAD' ? null : resp.body, {
    status: resp.status,
    headers: withCors(resp.headers, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': resp.ok ? 'public, max-age=300' : 'no-store',
    }),
  });
}

async function handleReleaseAsset(tag, asset, request) {
  if (!TAG_RE.test(tag) || !ASSET_RE.test(asset) || asset.includes('..')) {
    return new Response('Forbidden', { status: 403, headers: withCors({}) });
  }
  const fwdHeaders = { 'User-Agent': 'XiaoShuiGuaiLab-Worker/1.0' };
  const range = request.headers.get('Range');
  if (range) fwdHeaders.Range = range;

  const upstream = `${RELEASE_BASE}/${tag}/${asset}`;
  const resp = await fetch(upstream, {
    method: request.method,
    redirect: 'follow',
    cf: { cacheTtl: 31536000, cacheEverything: true },
    headers: fwdHeaders,
  });

  const extra = {
    'Cache-Control': resp.ok ? 'public, max-age=31536000, immutable' : 'no-store',
  };
  if (resp.ok && /\.(exe|msi|zip)$/i.test(asset)) {
    extra['Content-Disposition'] = `attachment; filename="${asset}"`;
  }
  return new Response(request.method === 'HEAD' ? null : resp.body, {
    status: resp.status,
    headers: withCors(resp.headers, extra),
  });
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: withCors({}) });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: withCors({}) });
    }

    const url = new URL(request.url);
    const p = url.pathname;

    if (p === '/health' || p === '/api/health') {
      return new Response(JSON.stringify({ ok: true, repo: REPO }), {
        status: 200,
        headers: withCors({}, { 'Content-Type': 'application/json; charset=utf-8' }),
      });
    }

    if (p === '/update/latest.json') {
      return handleManifest(url.origin, request);
    }

    if (p.startsWith('/presets/')) {
      const file = p.slice('/presets/'.length);
      return handlePreset(file, request);
    }

    const dlMatch = p.match(/^\/releases\/download\/([^/]+)\/([^/]+)$/);
    if (dlMatch) {
      return handleReleaseAsset(decodeURIComponent(dlMatch[1]), decodeURIComponent(dlMatch[2]), request);
    }

    return new Response('Not Found', { status: 404, headers: withCors({}) });
  },
};
