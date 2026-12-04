export type Locale = string;

export const defaultLocale: Locale = 'en';

export const locales: Locale[] = ['en', 'zh-cn'];

export const languages: Record<Locale, string> = {
	en: 'English',
	'zh-cn': '简体中文',
};
