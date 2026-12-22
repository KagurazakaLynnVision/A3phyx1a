/**
 * Minimal Cloudflare Worker caching proxy for Apex Legends Status (api.mozambiquehe.re).
 * Caches /maprotation and /servers for 60s at the edge so public open-source users
 * never exhaust a single free API key's rate limit.
 *
 * Environment variables in Cloudflare Workers:
 *   ALS_API_KEY   = (secret) your free key from https://api.mozambiquehe.re/
 *   GITHUB_REPO   = (optional) e.g. "KagurazakaLynnVision/A3phyx1a"
 *   GITHUB_BRANCH = (optional) defaults to "main"
 */
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const repo = env.GITHUB_REPO || 'KagurazakaLynnVision/A3phyx1a';
    const branch = env.GITHUB_BRANCH || 'main';
    const rawBase = `https://raw.githubusercontent.com/${repo}/${branch}`;

    let target = null;
    let ttl = 60;
    if (url.pathname === '/maprotation') {
      target = `https://api.mozambiquehe.re/maprotation?version=2&auth=${encodeURIComponent(env.ALS_API_KEY)}`;
      ttl = 60;
    } else if (url.pathname === '/servers') {
      target = `https://api.mozambiquehe.re/servers?auth=${encodeURIComponent(env.ALS_API_KEY)}`;
      ttl = 60;
    } else if (url.pathname === '/update/latest.json') {
      target = `${rawBase}/presets/latest.json`;
      ttl = 300;
    } else if (url.pathname === '/presets/noname.json') {
      target = `${rawBase}/presets/noname.json`;
      ttl = 600;
    } else if (url.pathname === '/presets/players.json') {
      target = `${rawBase}/presets/players.json`;
      ttl = 600;
    } else if (url.pathname === '/presets/liquipedia_players.json') {
      target = `${rawBase}/presets/liquipedia_players.json`;
      ttl = 1800;
    } else if (url.pathname === '/presets/changelog.json') {
      target = `${rawBase}/presets/changelog.json`;
      ttl = 300;
    } else if (url.pathname === '/presets/weapon_meta.json') {
      target = `${rawBase}/presets/weapon_meta.json`;
      ttl = 600;
    } else if (url.pathname === '/presets/news.json') {
      target = `${rawBase}/presets/news.json`;
      ttl = 300;
    } else if (url.pathname === '/news') {
      target = `https://api.mozambiquehe.re/news?auth=${encodeURIComponent(env.ALS_API_KEY)}`;
      ttl = 600;
    } else if (url.pathname === '/live/bilibili') {
      const uidsParam = (url.searchParams.get('uids') || '').trim();
      const uids = uidsParam
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n > 0)
        .slice(0, 50);
      if (uids.length === 0) {
        return new Response(JSON.stringify({ data: {} }), {
          headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
      const biliResp = await fetch(
        'https://api.live.bilibili.com/room/v1/Room/get_status_info_by_uids',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'ApexStudio/0.1.0',
          },
          body: JSON.stringify({ uids }),
        },
      );
      const body = await biliResp.text();
      return new Response(body, {
        status: biliResp.status,
        headers: {
          ...cors,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=30',
        },
      });
    } else {
      return new Response(
        JSON.stringify({
          error:
            'Not found. Use /maprotation, /servers, /update/latest.json, /presets/noname.json, /presets/players.json, /presets/liquipedia_players.json, /presets/changelog.json, /presets/weapon_meta.json, /presets/news.json, /news, or /live/bilibili?uids=...',
        }),
        {
          status: 404,
          headers: { ...cors, 'Content-Type': 'application/json' },
        },
      );
    }

    const cache = caches.default;
    const cacheKey = new Request(url.toString(), request);
    let response = await cache.match(cacheKey);
    if (!response) {
      const upstream = await fetch(target);
      const body = await upstream.text();
      response = new Response(body, {
        status: upstream.status,
        headers: {
          ...cors,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': `public, max-age=${ttl}`,
        },
      });
      if (upstream.ok) {
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
      }
    }
    return response;
  },
};
