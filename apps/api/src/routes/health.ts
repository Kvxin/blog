import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { AppEnv } from '../env.js';

export const healthRoutes = new Hono<AppEnv>();

healthRoutes.get('/health', async (c) => {
  const db = c.get('db');
  await db.run(sql`SELECT 1`);
  return c.json({
    status: 'ok',
    database: 'up',
    kv: c.env.KV ? 'up' : 'down',
    r2: c.env.MEDIA ? 'up' : 'down',
    workersAi: !!c.env.AI,
    timestamp: new Date().toISOString(),
  });
});
