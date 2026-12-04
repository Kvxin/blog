import { mediaAltSchema, mediaListQuerySchema, type MediaRecord } from '@blog/contracts';
import { and, desc, eq, like, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { media } from '../db/schema.js';
import type { ApiBindings, AppEnv } from '../env.js';
import { randomId } from '../lib/crypto.js';
import { HttpError, parseOrThrow } from '../lib/errors.js';
import { IMAGE_MIMES, MAX_IMAGE_SIZE, inspectImageBytes, safeFilename } from '../lib/image.js';
import { getMediaPrefix, getMediaPublicBaseUrl } from '../lib/snapshot.js';

export const mediaRoutes = new Hono<AppEnv>();
export const cdnRoutes = new Hono<AppEnv>();

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function buildMediaUrl(env: ApiBindings, storageKey: string): string {
  const base = getMediaPublicBaseUrl(env);
  const encodedKey = storageKey.split('/').map(encodeURIComponent).join('/');
  return `${base}/${encodedKey}`;
}

function toMediaRecord(env: ApiBindings, row: typeof media.$inferSelect): MediaRecord {
  return {
    id: row.id,
    storageKey: row.storageKey,
    originalName: row.originalName,
    mimeType: row.mimeType,
    size: row.size,
    width: row.width,
    height: row.height,
    alt: row.alt,
    createdAt: row.createdAt,
    url: buildMediaUrl(env, row.storageKey),
  };
}

mediaRoutes.get('/media/config', (c) => {
  return c.json({
    configured: !!c.env.MEDIA,
    provider: 'r2' as const,
    bucket: c.env.MEDIA_BUCKET_NAME?.trim() || 'blog-media',
    publicBaseUrl: getMediaPublicBaseUrl(c.env),
    prefix: getMediaPrefix(c.env),
    maxSize: MAX_IMAGE_SIZE,
    allowedTypes: IMAGE_MIMES,
  });
});

mediaRoutes.get('/media', async (c) => {
  const db = c.get('db');
  const prefix = getMediaPrefix(c.env);
  const { page, pageSize, search } = parseOrThrow(mediaListQuerySchema, c.req.query());
  const trimmed = search.trim();

  const prefixCond = like(media.storageKey, `${escapeLike(prefix)}%`);
  const searchCond = trimmed
    ? or(
        sql`${media.originalName} LIKE ${`%${escapeLike(trimmed)}%`} ESCAPE '\\'`,
        sql`${media.alt} LIKE ${`%${escapeLike(trimmed)}%`} ESCAPE '\\'`,
      )
    : undefined;
  const where = searchCond ? and(prefixCond, searchCond) : prefixCond;

  const [rows, countRow] = await Promise.all([
    db.select().from(media).where(where).orderBy(desc(media.createdAt), desc(media.id)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ count: sql<number>`count(*)` }).from(media).where(where).get(),
  ]);

  return c.json({
    items: rows.map((row) => toMediaRecord(c.env, row)),
    total: Number(countRow?.count ?? 0),
    page,
    pageSize,
  });
});

mediaRoutes.post('/media/upload', async (c) => {
  const db = c.get('db');
  const prefix = getMediaPrefix(c.env);

  let formData: FormData;
  try {
    formData = await c.req.formData();
  } catch {
    throw new HttpError(400, '请上传有效的图片文件表单');
  }

  const file = formData.get('file');
  if (!file || typeof file === 'string' || typeof (file as Blob).arrayBuffer !== 'function') {
    throw new HttpError(400, '请上传图片文件');
  }

  const uploadedFile = file as File;
  if (uploadedFile.size > MAX_IMAGE_SIZE) {
    throw new HttpError(400, '图片大小必须在 1 字节到 10 MB 之间');
  }

  const bytes = new Uint8Array(await uploadedFile.arrayBuffer());
  const { mime, extension, width, height } = inspectImageBytes(bytes);

  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const storageKey = `${prefix}images/${yyyy}/${mm}/${randomId()}.${extension}`;

  await c.env.MEDIA.put(storageKey, bytes, {
    httpMetadata: {
      contentType: mime,
      cacheControl: 'public, max-age=31536000, immutable',
    },
  });

  const record = {
    id: randomId(),
    storageKey,
    originalName: safeFilename(uploadedFile.name, extension),
    mimeType: mime,
    size: bytes.byteLength,
    width,
    height,
    alt: '',
    createdAt: now.toISOString(),
  };

  try {
    await db.insert(media).values(record);
  } catch {
    await c.env.MEDIA.delete(storageKey).catch(() => undefined);
    throw new HttpError(500, '保存素材记录失败，请重试');
  }

  return c.json(toMediaRecord(c.env, record), 201);
});

mediaRoutes.patch('/media/:id', async (c) => {
  const db = c.get('db');
  const prefix = getMediaPrefix(c.env);
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const input = parseOrThrow(mediaAltSchema, body);

  const existing = await db.select().from(media).where(eq(media.id, id)).get();
  if (!existing || !existing.storageKey.startsWith(prefix)) {
    throw new HttpError(404, '素材不存在');
  }

  const updated = await db.update(media).set({ alt: input.alt }).where(eq(media.id, id)).returning();
  return c.json(toMediaRecord(c.env, updated[0]!));
});

cdnRoutes.get('/*', async (c) => {
  const prefix = getMediaPrefix(c.env);
  const rawPath = c.req.path.replace(/^\/cdn\//, '');
  let key: string;
  try {
    key = rawPath.split('/').map(decodeURIComponent).join('/');
  } catch {
    return c.text('Not found', 404);
  }

  if (!key || !key.startsWith(prefix) || key.includes('..') || !/^[a-zA-Z0-9/_\-.]+$/.test(key)) {
    return c.text('Not found', 404);
  }

  const edgeCache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const cacheRequest = new Request(c.req.url, { method: 'GET' });
  if (edgeCache && !c.req.header('if-none-match')) {
    const cached = await edgeCache.match(cacheRequest);
    if (cached) return cached;
  }

  const object = await c.env.MEDIA.get(key);
  if (!object) {
    return c.text('Not found', 404);
  }

  const etag = object.httpEtag || (object.etag ? `"${object.etag}"` : `"${key}"`);
  if (c.req.header('if-none-match') === etag) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const headers = new Headers();
  headers.set('Content-Type', object.httpMetadata?.contentType || 'application/octet-stream');
  headers.set('ETag', etag);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('X-Content-Type-Options', 'nosniff');

  const response = new Response(object.body as BodyInit, { status: 200, headers });

  if (edgeCache) {
    const toCache = response.clone();
    try {
      c.executionCtx?.waitUntil(edgeCache.put(cacheRequest, toCache));
    } catch {
      // Ignore if executionCtx is absent in unit test environment.
    }
  }

  return response;
});
