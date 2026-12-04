import type { DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from './db/schema.js';

export type ApiDatabase = DrizzleD1Database<typeof schema>;

export type ApiBindings = {
  DB: D1Database;
  KV: KVNamespace;
  MEDIA: R2Bucket;
  AI?: Ai;
  ADMIN_ORIGIN?: string;
  BLOG_SITE_URL?: string;
  SESSION_SECURE?: string;
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
  ADMIN_NAME?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  AI_ENCRYPTION_KEY?: string;
  MEDIA_PREFIX?: string;
  MEDIA_BUCKET_NAME?: string;
  PUBLIC_MEDIA_BASE_URL?: string;
  PUBLISH_KEEP_RELEASES?: string;
};

export type SessionRecord = {
  tokenHash: string;
  csrfToken: string;
  user: {
    id: string;
    email: string;
    displayName: string;
  };
  expiresAt: number;
};

export type AppEnv = {
  Bindings: ApiBindings;
  Variables: {
    db: ApiDatabase;
    session?: SessionRecord;
  };
};
