// @ts-check

import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import { defaultLocale, locales } from './src/i18n/locales.ts';

// https://astro.build/config
export default defineConfig({
	site: process.env.BLOG_SITE_URL || 'https://kvxin.github.io',
	base: process.env.BLOG_BASE_PATH || '/blog',
	output: 'static',
  ...(process.env.BLOG_CONTENT_SNAPSHOT ? { cacheDir: './.cache' } : {}),
	i18n: {
		locales,
		defaultLocale,
		routing: {
			prefixDefaultLocale: false,
		},
	},
	integrations: [mdx(), sitemap()],
	vite: { plugins: [tailwindcss()], ...(process.env.BLOG_CONTENT_SNAPSHOT ? { cacheDir: './.vite-cache' } : {}) },
});
