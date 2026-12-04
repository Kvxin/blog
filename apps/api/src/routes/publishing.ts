import {
  publishInputSchema,
  publishQuerySchema,
  publishRollbackSchema,
  type PublishJobRecord,
  type PublishedSnapshot,
} from '@blog/contracts';
import { and, desc, eq, lte, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { moments, postTranslations, posts, publishJobs } from '../db/schema.js';
import type { AppEnv } from '../env.js';
import { randomId } from '../lib/crypto.js';
import { HttpError, parseOrThrow } from '../lib/errors.js';
import {
  SNAPSHOT_KV_KEY,
  buildPublishedSnapshot,
  getActiveSnapshotFromKv,
  pruneR2Releases,
} from '../lib/snapshot.js';

export const publishingRoutes = new Hono<AppEnv>();

function getKeepReleases(raw: string | undefined): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isInteger(parsed) && parsed >= 2 && parsed <= 100 ? parsed : 20;
}

async function hasR2Release(bucket: R2Bucket, releaseId: string | null): Promise<boolean> {
  if (!releaseId) return false;
  try {
    const head = await bucket.head(`releases/${releaseId}.json`);
    return !!head && head.size > 0;
  } catch {
    return false;
  }
}

function toJobRecord(row: typeof publishJobs.$inferSelect, releaseAvailable = false, includeLog = true): PublishJobRecord {
  return {
    id: row.id,
    status: row.status as PublishJobRecord['status'],
    log: includeLog ? row.log : '',
    remark: row.remark,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    createdAt: row.createdAt,
    releaseId: row.releaseId,
    releaseAvailable,
    postCount: row.postCount,
    momentCount: row.momentCount,
  };
}

publishingRoutes.get('/publishing/overview', async (c) => {
  const db = c.get('db');
  const cutoff = new Date().toISOString();

  const [postRow, translationRow, momentRow, activeSnapshot] = await Promise.all([
    db.select({ count: sql<number>`count(*)` }).from(posts).where(and(eq(posts.status, 'PUBLISHED'), lte(posts.publishedAt, cutoff))).get(),
    db
      .select({ count: sql<number>`count(*)` })
      .from(postTranslations)
      .where(sql`EXISTS (SELECT 1 FROM posts p WHERE p.id = ${postTranslations.postId} AND p.status = 'PUBLISHED' AND p.published_at <= ${cutoff})`)
      .get(),
    db.select({ count: sql<number>`count(*)` }).from(moments).where(and(eq(moments.status, 'PUBLISHED'), lte(moments.publishedAt, cutoff))).get(),
    getActiveSnapshotFromKv(c.env.KV),
  ]);

  const siteUrl = (c.env.BLOG_SITE_URL?.trim() || new URL(c.req.url).origin).replace(/\/$/, '') + '/';

  return c.json({
    activeJob: null,
    currentRelease: activeSnapshot.releaseId,
    posts: Number(postRow?.count ?? 0),
    translations: Number(translationRow?.count ?? 0),
    moments: Number(momentRow?.count ?? 0),
    siteUrl,
  });
});

publishingRoutes.get('/publishing/jobs', async (c) => {
  const db = c.get('db');
  const { page, pageSize } = parseOrThrow(publishQuerySchema, c.req.query());

  const [rows, countRow, snapshot] = await Promise.all([
    db.select().from(publishJobs).orderBy(desc(publishJobs.createdAt), desc(publishJobs.id)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ count: sql<number>`count(*)` }).from(publishJobs).get(),
    getActiveSnapshotFromKv(c.env.KV),
  ]);

  const cache = new Map<string, boolean>();
  const items = await Promise.all(
    rows.map(async (row) => {
      let available = false;
      if (row.releaseId) {
        if (row.releaseId === snapshot.releaseId) {
          available = true;
        } else if (cache.has(row.releaseId)) {
          available = cache.get(row.releaseId)!;
        } else {
          available = await hasR2Release(c.env.MEDIA, row.releaseId);
          cache.set(row.releaseId, available);
        }
      }
      return toJobRecord(row, available, false);
    }),
  );

  return c.json({ items, total: Number(countRow?.count ?? 0), page, pageSize });
});

publishingRoutes.get('/publishing/jobs/:id', async (c) => {
  const db = c.get('db');
  const row = await db.select().from(publishJobs).where(eq(publishJobs.id, c.req.param('id'))).get();
  if (!row) throw new HttpError(404, '发布任务不存在');
  const available = await hasR2Release(c.env.MEDIA, row.releaseId);
  return c.json(toJobRecord(row, available, true));
});

publishingRoutes.post('/publishing/jobs', async (c) => {
  const db = c.get('db');
  const body = await c.req.json().catch(() => ({}));
  const { remark } = parseOrThrow(publishInputSchema, body);

  const startedAt = new Date().toISOString();
  const jobId = randomId();
  const snapshot = await buildPublishedSnapshot(db, jobId, startedAt);
  const payload = JSON.stringify(snapshot);

  await c.env.MEDIA.put(`releases/${jobId}.json`, payload, {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
  });
  await c.env.KV.put(SNAPSHOT_KV_KEY, payload);

  const keepCount = getKeepReleases(c.env.PUBLISH_KEEP_RELEASES);
  const deleted = await pruneR2Releases(c.env.MEDIA, keepCount, new Set([jobId])).catch(() => [] as string[]);

  const finishedAt = new Date().toISOString();
  const log = [
    `快照：${snapshot.postCount} 篇文章、${snapshot.posts.length} 个语言版本、${snapshot.moments.length} 条碎碎念。草稿、归档及未来时间内容已排除。`,
    `已归档历史版本至 R2：releases/${jobId}.json`,
    '已原子更新 Cloudflare KV 线上快照，全球边缘节点即刻生效。',
    ...(deleted.length > 0 ? [`已自动清理 ${deleted.length} 个过期历史快照。`] : []),
  ].join('\n');

  const row = {
    id: jobId,
    status: 'SUCCEEDED',
    log,
    remark,
    startedAt,
    finishedAt,
    createdAt: startedAt,
    releaseId: jobId,
    postCount: snapshot.postCount,
    momentCount: snapshot.moments.length,
  };
  await db.insert(publishJobs).values(row);

  return c.json(toJobRecord(row, true, true), 201);
});

publishingRoutes.post('/publishing/rollback', async (c) => {
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const { releaseId, remark } = parseOrThrow(publishRollbackSchema, body);

  const current = await getActiveSnapshotFromKv(c.env.KV);
  if (current.releaseId === releaseId) {
    throw new HttpError(409, '该版本已是当前线上版本');
  }

  const archived = await c.env.MEDIA.get(`releases/${releaseId}.json`);
  if (!archived) {
    throw new HttpError(404, '目标历史版本不存在或已被自动清理，请重新构建发布');
  }

  const rawText = await archived.text();
  const parsed = JSON.parse(rawText) as PublishedSnapshot;
  await c.env.KV.put(SNAPSHOT_KV_KEY, rawText);

  const now = new Date().toISOString();
  const row = {
    id: randomId(),
    status: 'SUCCEEDED',
    log: `版本瞬时回滚成功：${current.releaseId ?? '初始状态'} -> ${releaseId}\n`,
    remark: remark || `回滚至版本 ${releaseId}`,
    startedAt: now,
    finishedAt: now,
    createdAt: now,
    releaseId,
    postCount: parsed.postCount ?? 0,
    momentCount: parsed.moments?.length ?? 0,
  };
  await db.insert(publishJobs).values(row);

  return c.json(toJobRecord(row, true, true), 201);
});
