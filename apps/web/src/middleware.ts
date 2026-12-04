import { apiApp, getActiveSnapshotFromKv, type ApiBindings } from '@blog/api';
import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';

export const onRequest = defineMiddleware(async (context, next) => {
  const url = new URL(context.request.url);
  const pathname = url.pathname;
  const workerEnv = env as unknown as ApiBindings & { ASSETS?: Fetcher };

  if (pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/cdn/')) {
    return apiApp.fetch(context.request, workerEnv, context.locals.cfContext);
  }

  if (pathname === '/admin') {
    return Response.redirect(new URL('/admin/', url), 302);
  }

  if (pathname.startsWith('/admin/')) {
    const response = await next();
    const headers = new Headers(response.headers);
    headers.set('X-Robots-Tag', 'noindex, nofollow');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  const snapshot = await getActiveSnapshotFromKv(workerEnv.KV);
  context.locals.snapshot = snapshot;

  const isCacheableGet = context.request.method === 'GET';
  const edgeCache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const versionKey = encodeURIComponent(`${snapshot.releaseId ?? 'init'}:${snapshot.snapshotAt}`);
  const cacheRequest =
    isCacheableGet && edgeCache
      ? new Request(`https://edge-cache.internal/${versionKey}${pathname}${url.search}`, { method: 'GET' })
      : null;

  if (cacheRequest && edgeCache) {
    const cached = await edgeCache.match(cacheRequest);
    if (cached) {
      const hitHeaders = new Headers(cached.headers);
      hitHeaders.set('X-Edge-Cache', 'HIT');
      return new Response(cached.body, {
        status: cached.status,
        statusText: cached.statusText,
        headers: hitHeaders,
      });
    }
  }

  const response = await next();

  if (cacheRequest && edgeCache && response.status === 200) {
    const cacheHeaders = new Headers(response.headers);
    cacheHeaders.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=600');
    cacheHeaders.set('X-Edge-Cache', 'MISS');
    const finalResponse = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: cacheHeaders,
    });
    const toStore = finalResponse.clone();
    try {
      context.locals.cfContext?.waitUntil(edgeCache.put(cacheRequest, toStore));
    } catch {}
    return finalResponse;
  }

  return response;
});
