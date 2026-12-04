import {
  deleteContentSchema,
  taxonomyInputSchema,
  taxonomyListQuerySchema,
  taxonomyUpdateSchema,
  type TaxonomyRecord,
} from '@blog/contracts';
import { and, desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { categories, postTags, posts, tags } from '../db/schema.js';
import type { ApiDatabase, AppEnv } from '../env.js';
import { randomId } from '../lib/crypto.js';
import { HttpError, isUniqueConstraintError, parseOrThrow } from '../lib/errors.js';

export const taxonomyRoutes = new Hono<AppEnv>();

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

async function getCategoryCount(db: ApiDatabase, id: string): Promise<number> {
  const row = await db.select({ count: sql<number>`count(*)` }).from(posts).where(eq(posts.categoryId, id)).get();
  return Number(row?.count ?? 0);
}

async function getTagCount(db: ApiDatabase, id: string): Promise<number> {
  const row = await db.select({ count: sql<number>`count(*)` }).from(postTags).where(eq(postTags.tagId, id)).get();
  return Number(row?.count ?? 0);
}

async function listTaxonomy(kind: 'category' | 'tag', db: ApiDatabase, query: Record<string, string>) {
  const { page, pageSize, search } = parseOrThrow(taxonomyListQuerySchema, query);
  const table = kind === 'category' ? categories : tags;
  const trimmed = search.trim();
  const where = trimmed
    ? or(
        sql`${table.name} LIKE ${`%${escapeLike(trimmed)}%`} ESCAPE '\\'`,
        sql`${table.slug} LIKE ${`%${escapeLike(trimmed)}%`} ESCAPE '\\'`,
      )
    : undefined;

  const [rows, countRow] = await Promise.all([
    db
      .select()
      .from(table)
      .where(where)
      .orderBy(desc(table.createdAt), desc(table.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ count: sql<number>`count(*)` }).from(table).where(where).get(),
  ]);

  const ids = rows.map((r) => r.id);
  const counts = new Map<string, number>();
  if (ids.length > 0) {
    if (kind === 'category') {
      const grouped = await db
        .select({ id: posts.categoryId, count: sql<number>`count(*)` })
        .from(posts)
        .where(inArray(posts.categoryId, ids))
        .groupBy(posts.categoryId);
      for (const row of grouped) {
        if (row.id) counts.set(row.id, Number(row.count));
      }
    } else {
      const grouped = await db
        .select({ id: postTags.tagId, count: sql<number>`count(*)` })
        .from(postTags)
        .where(inArray(postTags.tagId, ids))
        .groupBy(postTags.tagId);
      for (const row of grouped) {
        counts.set(row.id, Number(row.count));
      }
    }
  }

  const items: TaxonomyRecord[] = rows.map((row) => ({
    ...row,
    _count: { posts: counts.get(row.id) ?? 0 },
  }));

  return { items, total: Number(countRow?.count ?? 0), page, pageSize };
}

async function createTaxonomy(kind: 'category' | 'tag', db: ApiDatabase, body: unknown) {
  const input = parseOrThrow(taxonomyInputSchema, body);
  const now = new Date().toISOString();
  const row = { id: randomId(), ...input, createdAt: now, updatedAt: now };
  try {
    await db.insert(kind === 'category' ? categories : tags).values(row);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new HttpError(409, '该标识已被使用，请更换');
    }
    throw error;
  }
  return { ...row, _count: { posts: 0 } };
}

async function updateTaxonomy(kind: 'category' | 'tag', db: ApiDatabase, id: string, body: unknown) {
  const { expectedUpdatedAt, ...data } = parseOrThrow(taxonomyUpdateSchema, body);
  const table = kind === 'category' ? categories : tags;
  const now = new Date().toISOString();

  let updated: { id: string }[];
  try {
    updated = await db
      .update(table)
      .set({ ...data, updatedAt: now })
      .where(and(eq(table.id, id), eq(table.updatedAt, expectedUpdatedAt)))
      .returning({ id: table.id });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new HttpError(409, '该标识已被使用，请更换');
    }
    throw error;
  }

  if (updated.length === 0) {
    const existing = await db.select({ id: table.id }).from(table).where(eq(table.id, id)).get();
    if (!existing) throw new HttpError(404, '分类或标签不存在');
    throw new HttpError(409, '分类或标签已变更，请刷新后重试');
  }

  if (kind === 'category') {
    await db.update(posts).set({ updatedAt: now }).where(eq(posts.categoryId, id));
  } else {
    const linked = await db.select({ postId: postTags.postId }).from(postTags).where(eq(postTags.tagId, id));
    if (linked.length > 0) {
      await db.update(posts).set({ updatedAt: now }).where(inArray(posts.id, linked.map((r) => r.postId)));
    }
  }

  const fresh = await db.select().from(table).where(eq(table.id, id)).get();
  if (!fresh) throw new HttpError(404, '分类或标签不存在');
  const postCount = kind === 'category' ? await getCategoryCount(db, id) : await getTagCount(db, id);
  return { ...fresh, _count: { posts: postCount } };
}

async function deleteTaxonomy(kind: 'category' | 'tag', db: ApiDatabase, id: string, body: unknown) {
  const { expectedUpdatedAt } = parseOrThrow(deleteContentSchema, body);
  const table = kind === 'category' ? categories : tags;
  const now = new Date().toISOString();

  // Claim version first so stale editors cannot delete after concurrent edits.
  const claimed = await db
    .update(table)
    .set({ updatedAt: now })
    .where(and(eq(table.id, id), eq(table.updatedAt, expectedUpdatedAt)))
    .returning({ id: table.id });

  if (claimed.length === 0) {
    const existing = await db.select({ id: table.id }).from(table).where(eq(table.id, id)).get();
    if (!existing) throw new HttpError(404, '分类或标签不存在');
    throw new HttpError(409, '分类或标签已变更，请刷新后重试');
  }

  let affectedPosts = 0;
  if (kind === 'category') {
    const touched = await db
      .update(posts)
      .set({ categoryId: null, updatedAt: now })
      .where(eq(posts.categoryId, id))
      .returning({ id: posts.id });
    affectedPosts = touched.length;
    await db.delete(categories).where(eq(categories.id, id));
  } else {
    const linked = await db.select({ postId: postTags.postId }).from(postTags).where(eq(postTags.tagId, id));
    if (linked.length > 0) {
      const postIds = linked.map((r) => r.postId);
      const touched = await db
        .update(posts)
        .set({ updatedAt: now })
        .where(inArray(posts.id, postIds))
        .returning({ id: posts.id });
      affectedPosts = touched.length;
    }
    await db.delete(postTags).where(eq(postTags.tagId, id));
    await db.delete(tags).where(eq(tags.id, id));
  }

  return { ok: true, affectedPosts };
}

taxonomyRoutes.get('/categories', async (c) => c.json(await listTaxonomy('category', c.get('db'), c.req.query())));
taxonomyRoutes.post('/categories', async (c) => {
  const body = await c.req.json().catch(() => null);
  return c.json(await createTaxonomy('category', c.get('db'), body), 201);
});
taxonomyRoutes.put('/categories/:id', async (c) => {
  const body = await c.req.json().catch(() => null);
  return c.json(await updateTaxonomy('category', c.get('db'), c.req.param('id'), body));
});
taxonomyRoutes.delete('/categories/:id', async (c) => {
  const body = await c.req.json().catch(() => null);
  return c.json(await deleteTaxonomy('category', c.get('db'), c.req.param('id'), body));
});

taxonomyRoutes.get('/tags', async (c) => c.json(await listTaxonomy('tag', c.get('db'), c.req.query())));
taxonomyRoutes.post('/tags', async (c) => {
  const body = await c.req.json().catch(() => null);
  return c.json(await createTaxonomy('tag', c.get('db'), body), 201);
});
taxonomyRoutes.put('/tags/:id', async (c) => {
  const body = await c.req.json().catch(() => null);
  return c.json(await updateTaxonomy('tag', c.get('db'), c.req.param('id'), body));
});
taxonomyRoutes.delete('/tags/:id', async (c) => {
  const body = await c.req.json().catch(() => null);
  return c.json(await deleteTaxonomy('tag', c.get('db'), c.req.param('id'), body));
});
