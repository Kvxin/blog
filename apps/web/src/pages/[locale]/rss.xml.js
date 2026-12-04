import { isValidNonDefaultLocale } from '../../i18n/ui';
import { generateRssFeed } from '../../lib/rss-feed';

export async function GET(context) {
	const locale = context.params.locale;
	if (!isValidNonDefaultLocale(locale)) {
		return new Response('Not found', { status: 404 });
	}
	return generateRssFeed(context, locale, false);
}
