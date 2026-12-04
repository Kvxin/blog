import {
  DEFAULT_SITE_SETTINGS,
  siteSettingsInputSchema,
  type PublicSiteSettings,
  type PublishedMomentEntry,
  type PublishedPostEntry,
  type PublishedSnapshot,
  type SiteSettings,
} from '@blog/contracts';
import { and, desc, eq, lte } from 'drizzle-orm';
import { categories, moments, postTags, postTranslations, posts, settings, tags } from '../db/schema.js';
import type { ApiBindings, ApiDatabase } from '../env.js';

export const SNAPSHOT_KV_KEY = 'blog:snapshot:current';
export const SITE_SETTINGS_KEY = 'site.settings';

export function emptySnapshot(siteSettings: PublicSiteSettings = { ...DEFAULT_SITE_SETTINGS }): PublishedSnapshot {
  return {
    releaseId: null,
    snapshotAt: new Date(0).toISOString(),
    locales: ['en', 'zh-cn'],
    postCount: 0,
    posts: [],
    moments: [],
    settings: siteSettings,
  };
}

export async function getActiveSnapshotFromKv(kv: KVNamespace | undefined): Promise<PublishedSnapshot> {
  if (!kv) return emptySnapshot();
  try {
    const raw = await kv.get(SNAPSHOT_KV_KEY, 'json');
    if (raw && typeof raw === 'object' && Array.isArray((raw as PublishedSnapshot).posts)) {
      const snap = raw as PublishedSnapshot;
      return {
        ...emptySnapshot(),
        ...snap,
        settings: { ...DEFAULT_SITE_SETTINGS, ...(snap.settings ?? {}) },
      };
    }
  } catch {}
  return emptySnapshot();
}

export async function getSiteSettings(db: ApiDatabase): Promise<SiteSettings> {
  const row = await db.select().from(settings).where(eq(settings.key, SITE_SETTINGS_KEY)).get();
  if (!row) {
    return { ...DEFAULT_SITE_SETTINGS, updatedAt: null };
  }
  try {
    const parsed = JSON.parse(row.valueJson) as Partial<PublicSiteSettings>;
    const normalized = siteSettingsInputSchema.omit({ expectedUpdatedAt: true }).parse(parsed);
    return { ...normalized, updatedAt: row.updatedAt };
  } catch {
    return { ...DEFAULT_SITE_SETTINGS, updatedAt: row.updatedAt };
  }
}

export async function buildPublishedSnapshot(db: ApiDatabase, releaseId: string, cutoffIso: string): Promise<PublishedSnapshot> {
  const [publishedPosts, allCategories, allTags, allPostTags, allTranslations, publishedMoments, siteSettings] = await Promise.all([
    db.select().from(posts).where(and(eq(posts.status, 'PUBLISHED'), lte(posts.publishedAt, cutoffIso))).orderBy(desc(posts.publishedAt)),
    db.select().from(categories),
    db.select().from(tags),
    db.select().from(postTags),
    db.select().from(postTranslations),
    db.select().from(moments).where(and(eq(moments.status, 'PUBLISHED'), lte(moments.publishedAt, cutoffIso))).orderBy(desc(moments.publishedAt)),
    getSiteSettings(db),
  ]);

  const categoryById = new Map(allCategories.map((c) => [c.id, { name: c.name, slug: c.slug }]));
  const tagById = new Map(allTags.map((t) => [t.id, { name: t.name, slug: t.slug }]));

  const translationsByPostId = new Map<string, (typeof allTranslations)[number][]>();
  for (const tr of allTranslations) {
    const list = translationsByPostId.get(tr.postId) ?? [];
    list.push(tr);
    translationsByPostId.set(tr.postId, list);
  }

  const tagsByPostId = new Map<string, { name: string; slug: string }[]>();
  for (const link of allPostTags) {
    const tag = tagById.get(link.tagId);
    if (!tag) continue;
    const list = tagsByPostId.get(link.postId) ?? [];
    list.push(tag);
    tagsByPostId.set(link.postId, list);
  }

  const postEntries: PublishedPostEntry[] = [];
  for (const post of publishedPosts) {
    if (!post.publishedAt) continue;
    const postCategory = post.categoryId ? categoryById.get(post.categoryId) ?? null : null;
    const postTagList = (tagsByPostId.get(post.id) ?? []).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const tr of translationsByPostId.get(post.id) ?? []) {
      let headings: PublishedPostEntry['headings'] = [];
      try {
        headings = JSON.parse(tr.headingsJson) as PublishedPostEntry['headings'];
      } catch {}
      postEntries.push({
        id: `${tr.locale}/blog/${post.translationKey}`,
        locale: tr.locale,
        translationKey: post.translationKey,
        title: tr.title,
        description: tr.description,
        body: tr.content,
        renderedHtml: tr.renderedHtml,
        headings,
        coverUrl: tr.coverUrl ?? null,
        pubDate: post.publishedAt,
        updatedDate: post.updatedAt,
        category: postCategory,
        tags: postTagList,
      });
    }
  }

  const momentEntries: PublishedMomentEntry[] = publishedMoments
    .filter((m) => !!m.publishedAt)
    .map((m) => {
      let images: { src: string; alt: string }[] = [];
      try {
        images = JSON.parse(m.imagesJson) as { src: string; alt: string }[];
      } catch {}
      return {
        id: `${m.locale}/moments/${m.id}`,
        locale: m.locale,
        body: m.content,
        renderedHtml: m.renderedHtml,
        location: m.location ?? null,
        images,
        date: m.publishedAt!,
      };
    });

  const locales = Array.from(
    new Set([
      'en',
      'zh-cn',
      ...postEntries.map((entry) => entry.locale),
      ...momentEntries.map((entry) => entry.locale),
    ]),
  ).sort((left, right) => {
    if (left === 'en') return -1;
    if (right === 'en') return 1;
    return left.localeCompare(right);
  });

  const { updatedAt: _u, ...publicSettings } = siteSettings;
  return {
    releaseId,
    snapshotAt: cutoffIso,
    locales,
    postCount: publishedPosts.length,
    posts: postEntries,
    moments: momentEntries,
    settings: publicSettings,
  };
}

export async function pruneR2Releases(bucket: R2Bucket, keepCount: number, protectedIds: Set<string>): Promise<string[]> {
  const listed = await bucket.list({ prefix: 'releases/' });
  const objects = listed.objects
    .filter((obj) => obj.key.endsWith('.json'))
    .sort((a, b) => b.uploaded.getTime() - a.uploaded.getTime() || b.key.localeCompare(a.key));

  const keptKeys = new Set<string>();
  for (const id of protectedIds) {
    if (id) keptKeys.add(`releases/${id}.json`);
  }
  for (const obj of objects.slice(0, Math.max(1, keepCount))) {
    keptKeys.add(obj.key);
  }

  const toDelete = objects.map((obj) => obj.key).filter((key) => !keptKeys.has(key));
  if (toDelete.length > 0) {
    await bucket.delete(toDelete);
  }
  return toDelete;
}

export function getMediaPrefix(env: ApiBindings): string {
  return env.MEDIA_PREFIX?.trim() || 'blog/';
}

export function getMediaPublicBaseUrl(env: ApiBindings): string {
  return (env.PUBLIC_MEDIA_BASE_URL?.trim() || '/cdn').replace(/\/+$/, '');
}
