import type { APIRoute } from 'astro';
import { collectTaxonomy, localePath, locales } from '../i18n/ui';
import { getLocalePosts } from '../lib/edge-content';

function xmlEscape(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

export const GET: APIRoute = ({ locals, request, site }) => {
	const origin = site ? site.origin : new URL(request.url).origin;
	const snapshot = locals.snapshot;
	const urls = new Map<string, string | undefined>();

	const addUrl = (path: string, lastmod?: string) => {
		const loc = new URL(path, origin).toString();
		const prev = urls.get(loc);
		if (!prev || (lastmod && lastmod > prev)) {
			urls.set(loc, lastmod);
		}
	};

	const staticPaths = ['/', '/blog', '/moments', '/about'];
	for (const locale of locales) {
		for (const p of staticPaths) {
			addUrl(localePath(p, locale));
		}
		const posts = getLocalePosts(snapshot, locale);
		for (const post of posts) {
			const lastmod = (post.data.updatedDate ?? post.data.pubDate).toISOString();
			addUrl(localePath(`/blog/${post.data.translationKey}`, locale), lastmod);
		}
		const { categories, tags } = collectTaxonomy(posts);
		for (const cat of categories) {
			addUrl(localePath(`/blog/category/${cat.slug}`, locale));
		}
		for (const tag of tags) {
			addUrl(localePath(`/blog/tag/${tag.slug}`, locale));
		}
	}

	const entries = Array.from(urls.entries())
		.map(([loc, lastmod]) =>
			lastmod
				? `  <url><loc>${xmlEscape(loc)}</loc><lastmod>${xmlEscape(lastmod)}</lastmod></url>`
				: `  <url><loc>${xmlEscape(loc)}</loc></url>`,
		)
		.join('\n');

	const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;

	return new Response(xml, {
		status: 200,
		headers: {
			'Content-Type': 'application/xml; charset=utf-8',
		},
	});
};
