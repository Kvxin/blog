import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.url().refine((value) => value.startsWith('postgresql://') || value.startsWith('postgres://'), {
    message: 'DATABASE_URL must be a PostgreSQL connection URL',
  }),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  UPLOAD_DIR: z.string().default('/www/blog-data/uploads'),
  ADMIN_ORIGIN: z.url(),
  SESSION_SECURE: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
  QI_NIU_AK: z.string().min(1).optional(),
  QI_NIU_SK: z.string().min(1).optional(),
  QI_NIU_BUCKET: z.string().min(1).max(63).regex(/^[a-z0-9-]+$/).default('ai-dramas'),
  QI_NIU_REGION: z.string().min(1).max(32).regex(/^[a-z0-9-]+$/).default('z2'),
  QI_NIU_DOMAIN: z.url().refine((value) => value.startsWith('https://'), {
    message: 'QI_NIU_DOMAIN must use HTTPS',
  }).default('https://cdn.kvxin.top'),
  QI_NIU_PREFIX: z.string().min(2).max(100).regex(/^[a-zA-Z0-9_-]+\/$/, {
    message: 'QI_NIU_PREFIX must end with /',
  }).default('blog/'),
  QI_NIU_PROXY: z.url().optional(),
  PUBLISH_ROOT: z.string().default('/www/blog-data'),
  PUBLISH_KEEP_RELEASES: z.coerce.number().int().min(2).max(100).default(10),
  BLOG_SITE_URL: z.url().default('https://kvxin.top'),
  BLOG_BASE_PATH: z.string().regex(/^\/(?:[a-zA-Z0-9_-]+)?$/).default('/'),
  AI_ENCRYPTION_KEY: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

export function validateEnvironment(config: Record<string, unknown>) {
  const result = schema.safeParse(config);
  if (!result.success) {
    // Do not include the original values: they may contain credentials.
    throw new Error(`Invalid environment: ${result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
  return result.data;
}
