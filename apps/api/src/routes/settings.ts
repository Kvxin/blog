import { siteSettingsInputSchema, type PublicSiteSettings, type PublishedSnapshot } from '@blog/contracts';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { settings } from '../db/schema.js';
import type { AppEnv } from '../env.js';
import { HttpError, parseOrThrow } from '../lib/errors.js';
import { SITE_SETTINGS_KEY, SNAPSHOT_KV_KEY, emptySnapshot, getSiteSettings } from '../lib/snapshot.js';

export const settingsRoutes = new Hono<AppEnv>();

settingsRoutes.get('/settings', async (c) => {
  const db = c.get('db');
  return c.json(await getSiteSettings(db));
});

settingsRoutes.put('/settings', async (c) => {
  const db = c.get('db');
  const body = await c.req.json().catch(() => null);
  const { expectedUpdatedAt, ...fields } = parseOrThrow(siteSettingsInputSchema, body);
  const now = new Date().toISOString();
  const valueJson = JSON.stringify(fields);

  const current = await db.select().from(settings).where(eq(settings.key, SITE_SETTINGS_KEY)).get();
  if (expectedUpdatedAt === null) {
    if (current) throw new HttpError(409, '站点设置已创建，请重新加载');
    await db.insert(settings).values({ key: SITE_SETTINGS_KEY, valueJson, updatedAt: now });
  } else {
    const updated = await db
      .update(settings)
      .set({ valueJson, updatedAt: now })
      .where(and(eq(settings.key, SITE_SETTINGS_KEY), eq(settings.updatedAt, expectedUpdatedAt)))
      .returning({ key: settings.key });
    if (updated.length === 0) {
      throw new HttpError(409, '站点设置已被修改，请重新加载');
    }
  }

  // Keep live KV snapshot settings synchronized (and bust edge cache via snapshotAt).
  const activeRaw = await c.env.KV.get(SNAPSHOT_KV_KEY, 'json');
  const nextSnapshot: PublishedSnapshot =
    activeRaw && typeof activeRaw === 'object'
      ? {
          ...(activeRaw as PublishedSnapshot),
          snapshotAt: now,
          settings: fields as PublicSiteSettings,
        }
      : {
          ...emptySnapshot(fields as PublicSiteSettings),
          snapshotAt: now,
        };
  await c.env.KV.put(SNAPSHOT_KV_KEY, JSON.stringify(nextSnapshot));

  return c.json(await getSiteSettings(db));
});
