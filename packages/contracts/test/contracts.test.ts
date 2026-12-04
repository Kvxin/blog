import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  aiConfigInputSchema,
  aiSummaryInputSchema,
  authConfigSchema,
  contentStatusSchema,
  healthResponseSchema,
  listQuerySchema,
  loginSchema,
  momentInputSchema,
  postInputSchema,
  publishInputSchema,
  publishRollbackSchema,
  siteSettingsInputSchema,
  taxonomyInputSchema,
  taxonomyUpdateSchema,
} from '../src/index.js';

test('publication remarks are optional, trimmed, bounded and strictly validated', () => {
  assert.deepEqual(publishInputSchema.parse({}), { remark: '' });
  assert.deepEqual(publishInputSchema.parse({ remark: '  更新文章\n修复图片  ' }), { remark: '更新文章\n修复图片' });
  assert.equal(publishInputSchema.safeParse({ remark: 'a'.repeat(500) }).success, true);
  assert.equal(publishInputSchema.safeParse({ remark: 'a'.repeat(501) }).success, false);
  assert.equal(publishInputSchema.safeParse({ remark: 1 }).success, false);
  assert.equal(publishInputSchema.safeParse({ remark: null }).success, false);
  assert.equal(publishInputSchema.safeParse({ command: 'bad' }).success, false);
});

test('rollback input validates release IDs strictly and trims optional remark', () => {
  assert.deepEqual(publishRollbackSchema.parse({ releaseId: 'rel_2026-10', remark: '  回滚  ' }), { releaseId: 'rel_2026-10', remark: '回滚' });
  assert.deepEqual(publishRollbackSchema.parse({ releaseId: 'cm123456' }), { releaseId: 'cm123456', remark: '' });
  for (const releaseId of ['', '../other', '.hidden', 'a/b', '-leading-dash']) {
    assert.equal(publishRollbackSchema.safeParse({ releaseId }).success, false);
  }
  assert.equal(publishRollbackSchema.safeParse({ releaseId: 'valid-id', extra: true }).success, false);
});

test('only supported content statuses are accepted', () => {
  assert.equal(contentStatusSchema.parse('DRAFT'), 'DRAFT');
  assert.equal(contentStatusSchema.safeParse('UNKNOWN').success, false);
});

const post = {
  translationKey: 'valid-post',
  status: 'DRAFT',
  publishedAt: null,
  translations: [{ locale: 'zh-cn', title: '标题', description: '', content: '# 正文', coverUrl: null }],
};

test('taxonomy names, slugs, duplicate tags and conflict versions are validated', () => {
  assert.deepEqual(taxonomyInputSchema.parse({ name: ' 技术 ', slug: 'web-dev' }), { name: '技术', slug: 'web-dev' });
  for (const input of [{ name: ' ', slug: 'valid' }, { name: '名称', slug: '../bad' }, { name: '名称', slug: '中文' }]) {
    assert.equal(taxonomyInputSchema.safeParse(input).success, false);
  }
  assert.equal(taxonomyUpdateSchema.safeParse({ name: '名称', slug: 'valid' }).success, false);
  assert.equal(postInputSchema.safeParse({ ...post, tagIds: ['a', 'a'] }).success, false);
  assert.equal(postInputSchema.safeParse({ ...post, tagIds: Array.from({ length: 51 }, (_, i) => String(i)) }).success, false);
  assert.equal(postInputSchema.safeParse({ ...post, categoryId: null, tagIds: [] }).success, true);
});

test('post validates duplicate locales, slugs and safe R2 / HTTPS image URLs', () => {
  assert.equal(postInputSchema.safeParse(post).success, true);
  assert.equal(postInputSchema.safeParse({ ...post, translations: [{ ...post.translations[0], coverUrl: '/cdn/blog/images/test.png' }] }).success, true);
  assert.equal(postInputSchema.safeParse({ ...post, translations: [{ ...post.translations[0], coverUrl: '/cdn/../secret.png' }] }).success, false);
  assert.equal(postInputSchema.safeParse({ ...post, translationKey: '../escape' }).success, false);
  assert.equal(postInputSchema.safeParse({ ...post, translations: [...post.translations, ...post.translations] }).success, false);
  assert.equal(postInputSchema.safeParse({ ...post, translations: [{ ...post.translations[0], coverUrl: 'javascript:alert(1)' }] }).success, false);
  assert.equal(postInputSchema.safeParse({ ...post, status: 'PUBLISHED' }).success, false);
});

test('moments and pagination are bounded', () => {
  assert.equal(momentInputSchema.safeParse({ locale: 'en', content: 'hello', location: null, images: [{ src: '/cdn/blog/a.jpg', alt: 'a' }], status: 'DRAFT', publishedAt: null }).success, true);
  assert.equal(listQuerySchema.safeParse({ pageSize: 101 }).success, false);
  assert.equal(listQuerySchema.safeParse({ page: -1 }).success, false);
  assert.equal(listQuerySchema.parse({}).pageSize, 10);
});

test('health, auth, Workers AI, and site settings schemas validate cleanly', () => {
  assert.equal(healthResponseSchema.safeParse({
    status: 'ok', database: 'up', kv: 'up', r2: 'up', workersAi: true, timestamp: new Date().toISOString(),
  }).success, true);
  assert.equal(authConfigSchema.safeParse({ turnstileSiteKey: '1x000', turnstileEnabled: true, needsInitialSetup: false }).success, true);
  assert.equal(loginSchema.parse({ email: 'Admin@Example.com', password: 'secret', turnstileToken: 'tok' }).email, 'admin@example.com');
  assert.equal(aiConfigInputSchema.parse({ expectedUpdatedAt: null }).provider, 'workers-ai');
  assert.equal(aiSummaryInputSchema.safeParse({ locale: 'zh-cn', content: '文章正文' }).success, true);
  assert.equal(siteSettingsInputSchema.safeParse({ cfWebAnalyticsToken: '0123456789abcdef0123456789abcdef', expectedUpdatedAt: null }).success, true);
  assert.equal(siteSettingsInputSchema.safeParse({ cfWebAnalyticsToken: 'invalid-token', expectedUpdatedAt: null }).success, false);
});
