// @ts-check

import cloudflare from '@astrojs/cloudflare';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import { defaultLocale, locales } from './src/i18n/locales.ts';

// https://astro.build/config
export default defineConfig({
	site: process.env.BLOG_SITE_URL || 'https://kvxin.top',
	base: '/',
	output: 'server',
	security: {
		// /api/* enforces strict Origin + X-CSRF-Token checks inside @blog/api middleware.
		checkOrigin: false,
	},
	adapter: cloudflare({
		configPath: '../../wrangler.jsonc',
		imageService: 'passthrough',
		sessionKVBindingName: 'KV',
		prerenderEnvironment: 'node',
	}),
	i18n: {
		locales,
		defaultLocale,
		routing: {
			prefixDefaultLocale: false,
		},
	},
	vite: {
		plugins: [tailwindcss()],
	},
});
