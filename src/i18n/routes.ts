import { DEFAULT_LOCALE, normalizeLocale, type Locale } from './config';

export type PublicRouteKey =
	| 'home'
	| 'projects'
	| 'projectDetail'
	| 'about'
	| 'quote'
	| 'thanks'
	| 'card'
	| 'cv'
	| 'vcard';

export interface RouteParams {
	slug?: string;
	hash?: string;
}

const ROUTE_PATHS: Readonly<Record<Exclude<PublicRouteKey, 'projectDetail' | 'card' | 'cv' | 'vcard'>, Record<Locale, string>>> = {
	home: {
		es: '/',
		en: '/en',
	},
	projects: {
		es: '/proyectos',
		en: '/en/projects',
	},
	about: {
		es: '/sobre-mi',
		en: '/en/about',
	},
	quote: {
		es: '/cotizar',
		en: '/en/quote',
	},
	thanks: {
		es: '/gracias',
		en: '/en/thanks',
	},
};

// Detección estricta de idioma por ruta para evitar falsos positivos como /energia.
export function detectLocaleFromPath(pathname: string): Locale {
	if (pathname === '/en' || pathname.startsWith('/en/')) {
		return 'en';
	}
	return DEFAULT_LOCALE;
}

// Resuelve ?lang=en en endpoints compartidos (/go/cv, /go/tarjeta, /go/contacto).
export function resolveQueryLocale(url: URL): Locale {
	return url.searchParams.get('lang')?.trim().toLowerCase() === 'en' ? 'en' : DEFAULT_LOCALE;
}

export function localizedPath(
	routeKey: PublicRouteKey,
	locale: Locale = DEFAULT_LOCALE,
	params: RouteParams = {},
): string {
	let result: string;

	switch (routeKey) {
		case 'projectDetail': {
			const encodedSlug = encodeURIComponent(params.slug ?? '');
			result = locale === 'en' ? `/en/projects/${encodedSlug}` : `/proyectos/${encodedSlug}`;
			break;
		}
		case 'card':
			result = locale === 'en' ? '/go/tarjeta?lang=en' : '/go/tarjeta';
			break;
		case 'cv':
			result = locale === 'en' ? '/go/cv?lang=en' : '/go/cv';
			break;
		case 'vcard':
			result = locale === 'en' ? '/go/contacto?lang=en' : '/go/contacto';
			break;
		default:
			result = ROUTE_PATHS[routeKey][locale];
			break;
	}

	if (params.hash) {
		const cleanHash = params.hash.startsWith('#') ? params.hash : `#${params.hash}`;
		return `${result}${cleanHash}`;
	}

	return result;
}

function normalizePathname(pathname: string): string {
	const cleaned = pathname.replace(/\/+$/, '');
	return cleaned || '/';
}

// Traduce una ruta pública entre idiomas conservando ?tech= en el catálogo y limpiando categoría.
export function switchLocalePath(urlOrPathname: URL | string, targetLocale: Locale): string {
	const isUrlObject = typeof urlOrPathname !== 'string';
	const rawPathname = isUrlObject ? urlOrPathname.pathname : urlOrPathname.split('?')[0] ?? '/';
	const search = isUrlObject
		? urlOrPathname.search
		: urlOrPathname.includes('?')
			? `?${urlOrPathname.split('?').slice(1).join('?')}`
			: '';

	const pathname = normalizePathname(rawPathname);
	const params = new URLSearchParams(search);

	if (pathname === '/' || pathname === '/en') {
		return localizedPath('home', targetLocale);
	}

	if (pathname === '/proyectos' || pathname === '/en/projects') {
		const base = localizedPath('projects', targetLocale);
		const tech = params.get('tech')?.trim().toLowerCase();
		return tech ? `${base}?tech=${encodeURIComponent(tech)}` : base;
	}

	const esProjectMatch = /^\/proyectos\/([^/]+)$/.exec(pathname);
	if (esProjectMatch) {
		let slug = esProjectMatch[1];
		try {
			slug = decodeURIComponent(slug);
		} catch {
			// Mantiene el valor crudo si no es URI válido.
		}
		return localizedPath('projectDetail', targetLocale, { slug });
	}

	const enProjectMatch = /^\/en\/projects\/([^/]+)$/.exec(pathname);
	if (enProjectMatch) {
		let slug = enProjectMatch[1];
		try {
			slug = decodeURIComponent(slug);
		} catch {
			// Mantiene el valor crudo si no es URI válido.
		}
		return localizedPath('projectDetail', targetLocale, { slug });
	}

	if (pathname === '/sobre-mi' || pathname === '/en/about') {
		return localizedPath('about', targetLocale);
	}

	if (pathname === '/cotizar' || pathname === '/en/quote') {
		return localizedPath('quote', targetLocale);
	}

	if (pathname === '/gracias' || pathname === '/en/thanks') {
		return localizedPath('thanks', targetLocale);
	}

	if (pathname === '/go/tarjeta') {
		return localizedPath('card', targetLocale);
	}

	if (pathname === '/go/cv') {
		return localizedPath('cv', targetLocale);
	}

	if (pathname === '/go/contacto') {
		return localizedPath('vcard', targetLocale);
	}

	return localizedPath('home', normalizeLocale(targetLocale));
}

export interface AlternatePaths {
	es: string;
	en: string;
	xDefault: string;
}

export function getAlternatePaths(canonicalPath: string): AlternatePaths {
	const es = switchLocalePath(canonicalPath, 'es');
	const en = switchLocalePath(canonicalPath, 'en');
	return { es, en, xDefault: es };
}

export function getCategoryParamName(locale: Locale): 'categoria' | 'category' {
	return locale === 'en' ? 'category' : 'categoria';
}
