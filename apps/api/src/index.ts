import { Hono } from 'hono';
import type { AppEnv } from './env.js';
import { HttpError } from './lib/errors.js';
import { apiSecurityMiddleware, attachDbMiddleware } from './middleware/security.js';
import { aiRoutes } from './routes/ai.js';
import { authRoutes } from './routes/auth.js';
import { healthRoutes } from './routes/health.js';
import { cdnRoutes, mediaRoutes } from './routes/media.js';
import { momentsRoutes } from './routes/moments.js';
import { postsRoutes } from './routes/posts.js';
import { publishingRoutes } from './routes/publishing.js';
import { settingsRoutes } from './routes/settings.js';
import { taxonomyRoutes } from './routes/taxonomy.js';

export function createApiApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.onError((error, c) => {
    if (error instanceof HttpError) {
      return c.json({ statusCode: error.status, message: error.message }, error.status);
    }
    console.error('Unhandled API error', error instanceof Error ? error.message : 'unknown');
    return c.json({ statusCode: 500, message: '服务器内部错误' }, 500);
  });

  app.use('/api/*', attachDbMiddleware, apiSecurityMiddleware);

  app.route('/api', healthRoutes);
  app.route('/api', authRoutes);
  app.route('/api', taxonomyRoutes);
  app.route('/api', postsRoutes);
  app.route('/api', momentsRoutes);
  app.route('/api', mediaRoutes);
  app.route('/api', settingsRoutes);
  app.route('/api', publishingRoutes);
  app.route('/api', aiRoutes);
  app.route('/cdn', cdnRoutes);

  app.all('/api/*', (c) => c.json({ statusCode: 404, message: '接口不存在' }, 404));

  return app;
}

export const apiApp = createApiApp();

export type { ApiBindings, ApiDatabase, AppEnv, SessionRecord } from './env.js';
export { renderSafeMarkdown, protectMarkdown } from './lib/markdown.js';
export { inspectImageBytes, decodeMultipartFilename, safeFilename } from './lib/image.js';
export { emptySnapshot, getActiveSnapshotFromKv, buildPublishedSnapshot, getSiteSettings } from './lib/snapshot.js';
export { hashPassword, verifyPassword, encryptSecret, decryptSecret } from './lib/crypto.js';
