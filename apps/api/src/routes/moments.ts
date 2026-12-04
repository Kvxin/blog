import {
  deleteContentSchema,
  listQuerySchema,
  momentInputSchema,
  momentUpdateSchema,
  type ContentStatus,
  type MomentRecord,
} from '@blog/contracts';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { moments } from '../db/schema.js';
import type { AppEnv } from '../env.js';
import { randomId } from '../lib/crypto.js';
import { HttpError, parseOrThrow } from '../lib/errors.js';
import { renderSafeMarkdown } from '../lib/markdown.js';

export const momentsRoutes = new Hono<AppEnv>();

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function toMomentRecord(row: typeof moments.$inferSelect): MomentRecord {
  let images: MomentRecord['images'] = [];
  try {
    images = JSON.parse(row.imagesJson) as MomentRecord['images'];
  } catch {}
  return {
    id: row.id,
    locale: row.locale,
    content: row.content,
    location: row.location,
    images,
    status: row.status as ContentStatus,
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

momentsRoutes.get('/moments', async (c) => {
  const db = c.get('db');
  const { page, pageSize, search, status, locale } = parseOrThrow(listQuerySchema, c.req.query());

  const conditions: SQL[] = [];
  if (status) conditions.push(eq(moments.status, status));
  if (locale) conditions.push(eq(moments.locale, locale));
  const trimmed = search.trim();
  if (trimmed) {
    conditions.push(sql`${moments.content} LIKE ${`%${escapeLike(trimmed)}%`} ESCAPE '\\'`);
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, countRow] = await Promise.all([
    db.select().from(moments).where(where).orderBy(desc(moments.updatedAt), desc(moments.id)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ count: sql<number>`count(*)` }).from(moments).where(where).get(),
  ]);

  return c.json({
    items: rows.map(toMomentRecord),
    total: Number(countRow?.count ?? 0),
    page,
    pageSize,
  });
});

momentsRoutes.get('/moments/:id', async (c) => {
  const db = c.get('db');
  const row = await db.select().from(moments).where(eq(moments.id, c.req.param('id'))).get();
  if (!row) throw new HttpError(404, '碎碎念不存在');
  return c.json(toMomentRecord(row));
});

momentsRoutes.post('/moments', async (c) => {
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const input = parseOrThrow(momentInputSchema, body);
  const now = new Date().toISOString();
  const rendered = renderSafeMarkdown(input.content);

  const row = {
    id: randomId(),
    locale: input.locale,
    content: input.content,
    renderedHtml: rendered.html,
    location: input.location,
    imagesJson: JSON.stringify(input.images),
    status: input.status,
    publishedAt: input.publishedAt,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(moments).values(row);
  return c.json(toMomentRecord(row), 201);
});

momentsRoutes.put('/moments/:id', async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const { expectedUpdatedAt, ...input } = parseOrThrow(momentUpdateSchema, body);
  const now = new Date().toISOString();
  const rendered = renderSafeMarkdown(input.content);

  const updated = await db
    .update(moments)
    .set({
      locale: input.locale,
      content: input.content,
      renderedHtml: rendered.html,
      location: input.location,
      imagesJson: JSON.stringify(input.images),
      status: input.status,
      publishedAt: input.publishedAt,
      updatedAt: now,
    })
    .where(and(eq(moments.id, id), eq(moments.updatedAt, expectedUpdatedAt)))
    .returning();

  if (updated.length === 0) {
    const existing = await db.select({ id: moments.id }).from(moments).where(eq(moments.id, id)).get();
    if (!existing) throw new HttpError(404, '碎碎念不存在');
    throw new HttpError(409, '内容已被其他操作修改，请重新加载后编辑');
  }

  return c.json(toMomentRecord(updated[0]!));
});

momentsRoutes.delete('/moments/:id', async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const { expectedUpdatedAt } = parseOrThrow(deleteContentSchema, body);

  const deleted = await db
    .delete(moments)
    .where(and(eq(moments.id, id), eq(moments.updatedAt, expectedUpdatedAt)))
    .returning({ id: moments.id });

  if (deleted.length === 0) {
    const existing = await db.select({ id: moments.id }).from(moments).where(eq(moments.id, id)).get();
    if (!existing) throw new HttpError(404, '碎碎念不存在');
    throw new HttpError(409, '内容已更新，请刷新列表再删除');
  }

  return c.json({ ok: true });
});
