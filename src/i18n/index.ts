import {
	DEFAULT_LOCALE,
	getOtherLocale,
	isLocale,
	LOCALE_META,
	normalizeLocale,
	SUPPORTED_LOCALES,
	type Locale,
	type LocaleMetadata,
} from './config';
import { en } from './dictionaries/en';
import { es } from './dictionaries/es';
import type { Dictionary } from './dictionaries/types';
import {
	detectLocaleFromPath,
	getAlternatePaths,
	getCategoryParamName,
	localizedPath,
	resolveQueryLocale,
	switchLocalePath,
	type AlternatePaths,
	type PublicRouteKey,
	type RouteParams,
} from './routes';

const DICTIONARIES: Readonly<Record<Locale, Dictionary>> = {
	es,
	en,
};

export function getDictionary(locale: Locale = DEFAULT_LOCALE): Dictionary {
	return DICTIONARIES[locale] ?? DICTIONARIES[DEFAULT_LOCALE];
}

export function getLocaleContext(locale: Locale = DEFAULT_LOCALE): {
	locale: Locale;
	otherLocale: Locale;
	meta: LocaleMetadata;
	t: Dictionary;
} {
	const resolved = isLocale(locale) ? locale : DEFAULT_LOCALE;
	return {
		locale: resolved,
		otherLocale: getOtherLocale(resolved),
		meta: LOCALE_META[resolved],
		t: DICTIONARIES[resolved],
	};
}

export {
	DEFAULT_LOCALE,
	detectLocaleFromPath,
	getAlternatePaths,
	getCategoryParamName,
	getOtherLocale,
	isLocale,
	LOCALE_META,
	localizedPath,
	normalizeLocale,
	resolveQueryLocale,
	SUPPORTED_LOCALES,
	switchLocalePath,
};

export type { AlternatePaths, Dictionary, Locale, LocaleMetadata, PublicRouteKey, RouteParams };
