import { defaultLocale } from '../i18n/ui';
import { generateRssFeed } from '../lib/rss-feed';

export async function GET(context) {
	return generateRssFeed(context, defaultLocale, true);
}
