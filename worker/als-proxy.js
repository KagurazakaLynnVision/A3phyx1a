/**
 * Minimal Cloudflare Worker caching proxy for Apex Legends Status (api.mozambiquehe.re).
 * Caches /maprotation and /servers for 60s at the edge so public open-source users
 * never exhaust a single free API key's rate limit.
 *
 * Environment secret required in Cloudflare Workers:
 *   ALS_API_KEY = your free key from https://api.mozambiquehe.re/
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

    let target = null;
    if (url.pathname === '/maprotation') {
      target = `https://api.mozambiquehe.re/maprotation?version=2&auth=${encodeURIComponent(env.ALS_API_KEY)}`;
    } else if (url.pathname === '/servers') {
      target = `https://api.mozambiquehe.re/servers?auth=${encodeURIComponent(env.ALS_API_KEY)}`;
    } else {
      return new Response(JSON.stringify({ error: 'Not found. Use /maprotation or /servers.' }), {
        status: 404,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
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
          'Cache-Control': 'public, max-age=60',
        },
      });
      if (upstream.ok) {
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
      }
    }
    return response;
  },
};
