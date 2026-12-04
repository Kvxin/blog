import { getCollection, type CollectionEntry } from 'astro:content';
import rss from '@astrojs/rss';
import { SITE_DESCRIPTION, SITE_TITLE } from '../consts';
import { defaultLocale, getEntryLocale, localePath, sitePath, type Locale } from '../i18n/ui';

export async function generateRssFeed(
	context: { site?: URL },
	locale: Locale,
	fallbackToOtherLocale = false,
) {
	const allPosts = await getCollection('blog');
	let selected: CollectionEntry<'blog'>[];

	if (!fallbackToOtherLocale) {
		selected = allPosts.filter((post) => getEntryLocale(post) === locale);
	} else {
		const byKey = new Map<string, CollectionEntry<'blog'>[]>();
		for (const post of allPosts) {
			const list = byKey.get(post.data.translationKey) ?? [];
			list.push(post);
			byKey.set(post.data.translationKey, list);
		}
		selected = [];
		for (const entries of byKey.values()) {
			const preferred =
				entries.find((entry) => getEntryLocale(entry) === locale) ??
				entries.find((entry) => getEntryLocale(entry) === defaultLocale) ??
				entries.find((entry) => getEntryLocale(entry) === 'zh-cn') ??
				entries[0];
			if (preferred) selected.push(preferred);
		}
	}

	selected.sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());

	return rss({
		title: locale === defaultLocale ? SITE_TITLE : `${SITE_TITLE} (${locale})`,
		description: SITE_DESCRIPTION,
		site: new URL(sitePath('/'), context.site),
		customData: `<language>${locale}</language>`,
		items: selected.map((post) => {
			const categories = [
				...(post.data.category ? [post.data.category.name] : []),
				...(post.data.tags?.map((tag) => tag.name) ?? []),
			];
			return {
				title: post.data.title,
				description: post.data.description,
				pubDate: post.data.pubDate,
				link: localePath(`/blog/${post.data.translationKey}`, getEntryLocale(post)),
				...(categories.length > 0 ? { categories } : {}),
			};
		}),
	});
}
