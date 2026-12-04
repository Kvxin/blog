import rss from '@astrojs/rss';
import { DEFAULT_SITE_SETTINGS, type PublishedSnapshot } from '@blog/contracts';
import { defaultLocale, localePath, sitePath, type Locale } from '../i18n/ui';
import { getAllEdgePosts, type EdgePost } from './edge-content';

export async function generateRssFeed(
	context: { site?: URL; request: Request; locals: { snapshot?: PublishedSnapshot } },
	locale: Locale,
	fallbackToOtherLocale = false,
) {
	const snapshot = context.locals?.snapshot;
	const settings = snapshot?.settings ?? DEFAULT_SITE_SETTINGS;
	const allPosts = getAllEdgePosts(snapshot);
	let selected: EdgePost[];

	if (!fallbackToOtherLocale) {
		selected = allPosts.filter((post) => post.locale === locale);
	} else {
		const byKey = new Map<string, EdgePost[]>();
		for (const post of allPosts) {
			const list = byKey.get(post.data.translationKey) ?? [];
			list.push(post);
			byKey.set(post.data.translationKey, list);
		}
		selected = [];
		for (const entries of byKey.values()) {
			const preferred =
				entries.find((entry) => entry.locale === locale) ??
				entries.find((entry) => entry.locale === defaultLocale) ??
				entries.find((entry) => entry.locale === 'zh-cn') ??
				entries[0];
			if (preferred) selected.push(preferred);
		}
	}

	selected.sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());

	const siteOrigin = context.site ?? new URL(context.request.url);
	const description = locale === 'zh-cn' ? settings.siteDescriptionZh : settings.siteDescriptionEn;

	return rss({
		title: locale === defaultLocale ? settings.siteTitle : `${settings.siteTitle} (${locale})`,
		description,
		site: new URL(sitePath('/'), siteOrigin),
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
				link: localePath(`/blog/${post.data.translationKey}`, post.locale),
				...(categories.length > 0 ? { categories } : {}),
			};
		}),
	});
}
