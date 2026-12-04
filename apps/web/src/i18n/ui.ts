import { defaultLocale, locales, type Locale } from './locales';

export { defaultLocale, languages, locales, type Locale } from './locales';

const translations = {
	en: {
		home: 'Home', blog: 'Blog', about: 'About', language: 'Language',
		welcome: 'Welcome to my blog', intro: 'Notes on building, learning, and the web.',
		latestPosts: 'Latest posts', readMore: 'Read more', lastUpdated: 'Last updated on',
		aboutTitle: 'About Me', momentsTitle: 'Moments', momentsEyebrow: 'A little corner of everyday life', momentsDescription: 'Short notes, small observations, and things I want to remember.', footer: 'All rights reserved.',
		allArticles: 'All articles', categories: 'Categories', tags: 'Tags', rss: 'RSS Feed',
	},
	'zh-cn': {
		home: '首页', blog: '博客', about: '关于', language: '语言',
		welcome: '欢迎来到我的博客', intro: '记录构建、学习与 Web 开发的点滴。',
		latestPosts: '最新文章', readMore: '阅读更多', lastUpdated: '最后更新于',
		aboutTitle: '关于我', momentsTitle: '碎碎念', momentsEyebrow: '日常记录', momentsDescription: '一些短句、小发现，以及想记录下来的生活片段。', footer: '版权所有。',
		allArticles: '全部文章', categories: '分类', tags: '标签', rss: 'RSS 订阅',
	},
} as const;

type UiTranslations = { [Key in keyof typeof translations.en]: string };

export const ui: Record<Locale, UiTranslations> = Object.fromEntries(
	locales.map((locale) => [
		locale,
		translations[locale as keyof typeof translations] ?? translations.en,
	]),
);

export function getLocale(pathname: string): Locale {
	const segment = stripBase(pathname).split('/').filter(Boolean)[0];
	return locales.includes(segment) ? segment : defaultLocale;
}

export function getEntryLocale(entry: { id: string }): Locale {
	return entry.id.split('/')[0];
}

export function stripLocale(pathname: string) {
	const path = stripBase(pathname);
	const segment = path.split('/').filter(Boolean)[0];
	return locales.includes(segment) ? path.slice(segment.length + 1) || '/' : path;
}

// Keep paths supplied by callers relative to the site; add the deployment base once.
export function sitePath(path: string) {
	const base = import.meta.env.BASE_URL.replace(/\/$/, '');
	return `${base}/${path.replace(/^\/+/, '')}`;
}

export function stripBase(pathname: string) {
	const base = import.meta.env.BASE_URL.replace(/\/$/, '');
	return base && (pathname === base || pathname.startsWith(`${base}/`))
		? pathname.slice(base.length) || '/'
		: pathname;
}

export function isValidNonDefaultLocale(locale: string | undefined): locale is Locale {
	return Boolean(locale && locale !== defaultLocale && locales.includes(locale));
}

export function getLocaleStaticPaths() {
	return locales.filter((locale) => locale !== defaultLocale).map((locale) => ({ params: { locale } }));
}

export function localePath(path: string, locale: Locale) {
	const clean = `/${path.replace(/^\/+|\/+$/g, '')}`;
	const localized = locale === defaultLocale ? (clean === '/' ? '/' : `${clean}/`) : `/${locale}${clean === '/' ? '/' : `${clean}/`}`;
	return sitePath(localized);
}

export function rssPath(locale: Locale) {
	return sitePath(locale === defaultLocale ? '/rss.xml' : `/${locale}/rss.xml`);
}

export type TaxonomySummary = { name: string; slug: string; count: number };

export function collectTaxonomy(
	posts: { data: { category?: { name: string; slug: string } | null; tags?: { name: string; slug: string }[] } }[],
): { categories: TaxonomySummary[]; tags: TaxonomySummary[] } {
	const categoryMap = new Map<string, TaxonomySummary>();
	const tagMap = new Map<string, TaxonomySummary>();

	for (const post of posts) {
		const category = post.data.category;
		if (category) {
			const existing = categoryMap.get(category.slug);
			if (existing) existing.count += 1;
			else categoryMap.set(category.slug, { name: category.name, slug: category.slug, count: 1 });
		}
		for (const tag of post.data.tags ?? []) {
			const existing = tagMap.get(tag.slug);
			if (existing) existing.count += 1;
			else tagMap.set(tag.slug, { name: tag.name, slug: tag.slug, count: 1 });
		}
	}

	const sortTerms = (a: TaxonomySummary, b: TaxonomySummary) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN');
	return {
		categories: Array.from(categoryMap.values()).sort(sortTerms),
		tags: Array.from(tagMap.values()).sort(sortTerms),
	};
}

