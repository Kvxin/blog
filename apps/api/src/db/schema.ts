import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const tags = sqliteTable('tags', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const posts = sqliteTable('posts', {
  id: text('id').primaryKey(),
  translationKey: text('translation_key').notNull().unique(),
  status: text('status').notNull().default('DRAFT'),
  publishedAt: text('published_at'),
  categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (table) => [
  index('posts_status_published_idx').on(table.status, table.publishedAt),
]);

export const postTranslations = sqliteTable('post_translations', {
  id: text('id').primaryKey(),
  postId: text('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  locale: text('locale').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  content: text('content').notNull(),
  renderedHtml: text('rendered_html').notNull().default(''),
  headingsJson: text('headings_json').notNull().default('[]'),
  coverUrl: text('cover_url'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (table) => [
  uniqueIndex('post_translations_post_locale_uidx').on(table.postId, table.locale),
]);

export const postTags = sqliteTable('post_tags', {
  postId: text('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  tagId: text('tag_id').notNull().references(() => tags.id, { onDelete: 'cascade' }),
}, (table) => [
  primaryKey({ columns: [table.postId, table.tagId] }),
  index('post_tags_tag_idx').on(table.tagId),
]);

export const moments = sqliteTable('moments', {
  id: text('id').primaryKey(),
  locale: text('locale').notNull(),
  content: text('content').notNull(),
  renderedHtml: text('rendered_html').notNull().default(''),
  location: text('location'),
  imagesJson: text('images_json').notNull().default('[]'),
  status: text('status').notNull().default('DRAFT'),
  publishedAt: text('published_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (table) => [
  index('moments_locale_status_published_idx').on(table.locale, table.status, table.publishedAt),
]);

export const media = sqliteTable('media', {
  id: text('id').primaryKey(),
  storageKey: text('storage_key').notNull().unique(),
  originalName: text('original_name').notNull(),
  mimeType: text('mime_type').notNull(),
  size: integer('size').notNull(),
  width: integer('width'),
  height: integer('height'),
  alt: text('alt').notNull().default(''),
  createdAt: text('created_at').notNull(),
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const publishJobs = sqliteTable('publish_jobs', {
  id: text('id').primaryKey(),
  status: text('status').notNull().default('QUEUED'),
  log: text('log').notNull().default(''),
  remark: text('remark').notNull().default(''),
  startedAt: text('started_at'),
  finishedAt: text('finished_at'),
  createdAt: text('created_at').notNull(),
  releaseId: text('release_id'),
  postCount: integer('post_count').notNull().default(0),
  momentCount: integer('moment_count').notNull().default(0),
});
