import { getLocaleStaticPaths } from '../../i18n/ui';
import { generateRssFeed } from '../../lib/rss-feed';

export function getStaticPaths() {
	return getLocaleStaticPaths();
}

export async function GET(context) {
	return generateRssFeed(context, context.params.locale, false);
}
