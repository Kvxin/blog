import {
  deleteContentSchema,
  postInputSchema,
  postListQuerySchema,
  postUpdateSchema,
  type ContentStatus,
  type PostRecord,
} from '@blog/contracts';
import { and, asc, desc, eq, inArray, notInArray, sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { categories, postTags, postTranslations, posts, tags } from '../db/schema.js';
import type { ApiDatabase, AppEnv } from '../env.js';
import { randomId } from '../lib/crypto.js';
import { HttpError, isUniqueConstraintError, parseOrThrow } from '../lib/errors.js';
import { renderSafeMarkdown } from '../lib/markdown.js';

export const postsRoutes = new Hono<AppEnv>();

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

async function hydratePosts(db: ApiDatabase, rows: (typeof posts.$inferSelect)[]): Promise<PostRecord[]> {
  if (rows.length === 0) return [];
  const postIds = rows.map((r) => r.id);
  const categoryIds = Array.from(new Set(rows.map((r) => r.categoryId).filter((v): v is string => !!v)));

  const [translationRows, linkRows, categoryRows] = await Promise.all([
    db.select().from(postTranslations).where(inArray(postTranslations.postId, postIds)),
    db.select().from(postTags).where(inArray(postTags.postId, postIds)),
    categoryIds.length > 0 ? db.select().from(categories).where(inArray(categories.id, categoryIds)) : Promise.resolve([]),
  ]);

  const tagIds = Array.from(new Set(linkRows.map((l) => l.tagId)));
  const tagRows = tagIds.length > 0 ? await db.select().from(tags).where(inArray(tags.id, tagIds)).orderBy(asc(tags.name)) : [];

  const categoryById = new Map(categoryRows.map((c) => [c.id, { id: c.id, name: c.name, slug: c.slug }]));
  const tagById = new Map(tagRows.map((t) => [t.id, { id: t.id, name: t.name, slug: t.slug }]));

  const translationsByPost = new Map<string, (typeof translationRows)[number][]>();
  for (const tr of translationRows) {
    const list = translationsByPost.get(tr.postId) ?? [];
    list.push(tr);
    translationsByPost.set(tr.postId, list);
  }

  const tagsByPost = new Map<string, { id: string; name: string; slug: string }[]>();
  for (const link of linkRows) {
    const tag = tagById.get(link.tagId);
    if (!tag) continue;
    const list = tagsByPost.get(link.postId) ?? [];
    list.push(tag);
    tagsByPost.set(link.postId, list);
  }

  return rows.map((row) => {
    const postTagList = (tagsByPost.get(row.id) ?? []).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    const trList = (translationsByPost.get(row.id) ?? []).map((tr) => ({
      locale: tr.locale,
      title: tr.title,
      description: tr.description,
      content: tr.content,
      coverUrl: tr.coverUrl,
    }));
    return {
      id: row.id,
      translationKey: row.translationKey,
      status: row.status as ContentStatus,
      publishedAt: row.publishedAt,
      categoryId: row.categoryId,
      tagIds: postTagList.map((t) => t.id),
      category: row.categoryId ? categoryById.get(row.categoryId) ?? null : null,
      tags: postTagList,
      translations: trList,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}

async function validateRelations(db: ApiDatabase, categoryId?: string | null, tagIds?: string[]) {
  if (categoryId) {
    const cat = await db.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId)).get();
    if (!cat) throw new HttpError(400, '所选分类不存在，请刷新后选择');
  }
  if (tagIds?.length) {
    const found = await db.select({ id: tags.id }).from(tags).where(inArray(tags.id, tagIds));
    if (found.length !== tagIds.length) {
      throw new HttpError(400, '所选标签不存在，请刷新后选择');
    }
  }
}

postsRoutes.get('/posts', async (c) => {
  const db = c.get('db');
  const { page, pageSize, search, status, locale, categoryId, tagId } = parseOrThrow(postListQuerySchema, c.req.query());

  const conditions: SQL[] = [];
  if (status) conditions.push(eq(posts.status, status));
  if (categoryId) conditions.push(eq(posts.categoryId, categoryId));
  if (tagId) {
    conditions.push(sql`EXISTS (SELECT 1 FROM post_tags pt WHERE pt.post_id = ${posts.id} AND pt.tag_id = ${tagId})`);
  }

  const trimmed = search.trim();
  if (trimmed || locale) {
    const trConditions: SQL[] = [sql`tr.post_id = ${posts.id}`];
    if (locale) trConditions.push(sql`tr.locale = ${locale}`);
    if (trimmed) {
      const pattern = `%${escapeLike(trimmed)}%`;
      trConditions.push(sql`(tr.title LIKE ${pattern} ESCAPE '\\' OR tr.content LIKE ${pattern} ESCAPE '\\')`);
    }
    const joined = sql.join(trConditions, sql` AND `);
    if (trimmed && !locale) {
      const pattern = `%${escapeLike(trimmed)}%`;
      conditions.push(sql`(${posts.translationKey} LIKE ${pattern} ESCAPE '\\' OR EXISTS (SELECT 1 FROM post_translations tr WHERE ${joined}))`);
    } else {
      conditions.push(sql`EXISTS (SELECT 1 FROM post_translations tr WHERE ${joined})`);
    }
  }

  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, countRow] = await Promise.all([
    db.select().from(posts).where(where).orderBy(desc(posts.updatedAt), desc(posts.id)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ count: sql<number>`count(*)` }).from(posts).where(where).get(),
  ]);

  return c.json({
    items: await hydratePosts(db, rows),
    total: Number(countRow?.count ?? 0),
    page,
    pageSize,
  });
});

postsRoutes.get('/posts/:id', async (c) => {
  const db = c.get('db');
  const row = await db.select().from(posts).where(eq(posts.id, c.req.param('id'))).get();
  if (!row) throw new HttpError(404, '文章不存在');
  const [hydrated] = await hydratePosts(db, [row]);
  return c.json(hydrated);
});

postsRoutes.post('/posts', async (c) => {
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const { translations, categoryId, tagIds, ...input } = parseOrThrow(postInputSchema, body);
  await validateRelations(db, categoryId, tagIds);

  const now = new Date().toISOString();
  const postId = randomId();

  const translationRows = translations.map((tr) => {
    const rendered = renderSafeMarkdown(tr.content);
    return {
      id: randomId(),
      postId,
      locale: tr.locale,
      title: tr.title,
      description: tr.description,
      content: tr.content,
      renderedHtml: rendered.html,
      headingsJson: JSON.stringify(rendered.headings),
      coverUrl: tr.coverUrl,
      createdAt: now,
      updatedAt: now,
    };
  });

  const statements: [ReturnType<typeof db.insert>, ...ReturnType<typeof db.insert>[]] = [
    db.insert(posts).values({
      id: postId,
      translationKey: input.translationKey,
      status: input.status,
      publishedAt: input.publishedAt,
      categoryId: categoryId ?? null,
      createdAt: now,
      updatedAt: now,
    }) as unknown as ReturnType<typeof db.insert>,
  ];

  for (const tr of translationRows) {
    statements.push(db.insert(postTranslations).values(tr) as unknown as ReturnType<typeof db.insert>);
  }
  for (const tId of tagIds ?? []) {
    statements.push(db.insert(postTags).values({ postId, tagId: tId }) as unknown as ReturnType<typeof db.insert>);
  }

  try {
    await db.batch(statements as unknown as Parameters<typeof db.batch>[0]);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new HttpError(409, '文章标识已存在，请更换');
    }
    throw error;
  }

  const created = await db.select().from(posts).where(eq(posts.id, postId)).get();
  if (!created) throw new HttpError(500, '创建文章失败');
  const [hydrated] = await hydratePosts(db, [created]);
  return c.json(hydrated, 201);
});

postsRoutes.put('/posts/:id', async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const { expectedUpdatedAt, translations, categoryId, tagIds, ...input } = parseOrThrow(postUpdateSchema, body);
  await validateRelations(db, categoryId, tagIds);

  const now = new Date().toISOString();
  const updateData: Partial<typeof posts.$inferInsert> = {
    translationKey: input.translationKey,
    status: input.status,
    publishedAt: input.publishedAt,
    updatedAt: now,
    ...(categoryId !== undefined ? { categoryId } : {}),
  };

  let updated: { id: string }[];
  try {
    updated = await db
      .update(posts)
      .set(updateData)
      .where(and(eq(posts.id, id), eq(posts.updatedAt, expectedUpdatedAt)))
      .returning({ id: posts.id });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new HttpError(409, '文章标识已存在，请更换');
    }
    throw error;
  }

  if (updated.length === 0) {
    const existing = await db.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).get();
    if (!existing) throw new HttpError(404, '文章不存在');
    throw new HttpError(409, '文章已被其他操作修改，请重新加载后编辑');
  }

  const locales = translations.map((tr) => tr.locale);
  type BatchStatement = Parameters<typeof db.batch>[0][number];
  const batchOps: [BatchStatement, ...BatchStatement[]] = [
    db.delete(postTranslations).where(and(eq(postTranslations.postId, id), notInArray(postTranslations.locale, locales))),
  ];

  for (const tr of translations) {
    const rendered = renderSafeMarkdown(tr.content);
    batchOps.push(
      db
        .insert(postTranslations)
        .values({
          id: randomId(),
          postId: id,
          locale: tr.locale,
          title: tr.title,
          description: tr.description,
          content: tr.content,
          renderedHtml: rendered.html,
          headingsJson: JSON.stringify(rendered.headings),
          coverUrl: tr.coverUrl,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [postTranslations.postId, postTranslations.locale],
          set: {
            title: tr.title,
            description: tr.description,
            content: tr.content,
            renderedHtml: rendered.html,
            headingsJson: JSON.stringify(rendered.headings),
            coverUrl: tr.coverUrl,
            updatedAt: now,
          },
        }),
    );
  }

  if (tagIds !== undefined) {
    batchOps.push(db.delete(postTags).where(eq(postTags.postId, id)));
    for (const tId of tagIds) {
      batchOps.push(db.insert(postTags).values({ postId: id, tagId: tId }));
    }
  }

  await db.batch(batchOps);

  const fresh = await db.select().from(posts).where(eq(posts.id, id)).get();
  if (!fresh) throw new HttpError(404, '文章不存在');
  const [hydrated] = await hydratePosts(db, [fresh]);
  return c.json(hydrated);
});

postsRoutes.delete('/posts/:id', async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const { expectedUpdatedAt } = parseOrThrow(deleteContentSchema, body);

  const deleted = await db
    .delete(posts)
    .where(and(eq(posts.id, id), eq(posts.updatedAt, expectedUpdatedAt)))
    .returning({ id: posts.id });

  if (deleted.length === 0) {
    const existing = await db.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).get();
    if (!existing) throw new HttpError(404, '文章不存在');
    throw new HttpError(409, '文章已更新，请刷新列表再删除');
  }

  return c.json({ ok: true });
});
