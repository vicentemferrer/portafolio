export const SUPPORTED_LOCALES = ['es', 'en'] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'es';

export interface LocaleMetadata {
	htmlLang: string;
	ogLocale: string;
	alternateOgLocale: string;
	label: string;
	nativeName: string;
	prefix: string;
	contentLanguage: string;
}

export const LOCALE_META: Readonly<Record<Locale, LocaleMetadata>> = {
	es: {
		htmlLang: 'es',
		ogLocale: 'es_CL',
		alternateOgLocale: 'en_US',
		label: 'ES',
		nativeName: 'Español',
		prefix: '',
		contentLanguage: 'es-CL',
	},
	en: {
		htmlLang: 'en',
		ogLocale: 'en_US',
		alternateOgLocale: 'es_CL',
		label: 'EN',
		nativeName: 'English',
		prefix: '/en',
		contentLanguage: 'en-US',
	},
};

export function isLocale(value: unknown): value is Locale {
	return typeof value === 'string' && (value === 'es' || value === 'en');
}

export function normalizeLocale(value: unknown, fallback: Locale = DEFAULT_LOCALE): Locale {
	if (typeof value !== 'string') {
		return fallback;
	}
	const lowered = value.trim().toLowerCase();
	if (lowered === 'en' || lowered.startsWith('en-')) {
		return 'en';
	}
	if (lowered === 'es' || lowered.startsWith('es-')) {
		return 'es';
	}
	return fallback;
}

export function getOtherLocale(locale: Locale): Locale {
	return locale === 'es' ? 'en' : 'es';
}
