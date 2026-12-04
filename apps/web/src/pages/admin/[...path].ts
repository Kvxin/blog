import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

export const GET: APIRoute = async ({ url }) => {
  const assets = (env as { ASSETS?: Fetcher }).ASSETS;
  if (!assets) {
    return new Response('Admin assets unavailable', { status: 404 });
  }

  let res = await assets.fetch(new URL('/admin/', url));
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('location');
    if (location) {
      res = await assets.fetch(new URL(location, url));
    }
  }

  if (!res.ok) {
    res = await assets.fetch(new URL('/admin/index.html', url));
  }

  const headers = new Headers(res.headers);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-cache');
  headers.set('X-Robots-Tag', 'noindex, nofollow');

  return new Response(res.body, {
    status: res.ok ? 200 : res.status,
    headers,
  });
};
