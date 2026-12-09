export type ProjectCoverPreset = 'web' | 'mobile' | 'console';

export interface ProjectCoverInput {
	coverImagePath?: string | null;
	category?: string | null;
	technologies?: ReadonlyArray<{ name: string; slug?: string }>;
}

export interface ResolvedProjectCover {
	src: string;
	isFallback: boolean;
	preset: ProjectCoverPreset | null;
	presetLabel: string | null;
}

const PRESET_PATHS: Record<ProjectCoverPreset, string> = {
	web: '/demo/web.svg',
	mobile: '/demo/mobile.svg',
	console: '/demo/console.svg',
};

const PRESET_LABELS: Record<ProjectCoverPreset, string> = {
	web: 'Web',
	mobile: 'Móvil',
	console: 'Consola / CLI',
};

const MOBILE_CATEGORY_RE = /\b(movil|mobile|app\s+movil|android|ios|smartphone)\b/;
const MOBILE_TECH_RE = /\b(react-native|react\s+native|expo|flutter|dart|kotlin|swift|ionic|capacitor|android|ios)\b/;

const CONSOLE_CATEGORY_RE = /\b(cli|consola|terminal|script|scripts|automatizacion|automatizaciones|etl|bot|bots|backend|api|apis|herramienta|daemon)\b/;
const CONSOLE_TECH_RE = /\b(bash|shell|sh|zsh|powershell|cli|cobra|click|typer)\b/;
const WEB_HINT_RE = /\b(web|sitio|sitios|portal|tienda|ecommerce|e-commerce|saas|dashboard|panel|gestion|astro|next|nextjs|nuxt|react|vue|svelte|angular|html|css|laravel|django|rails|wordpress)\b/;

function normalizeText(value: string): string {
	return value
		.toLowerCase()
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.trim();
}

// Infiere el SVG estándar de respaldo (web, mobile o console) desde categoría y tecnologías.
export function inferProjectCoverPreset(
	input: Pick<ProjectCoverInput, 'category' | 'technologies'>,
): ProjectCoverPreset {
	const categoryNorm = normalizeText(input.category ?? '');
	const techTokens = (input.technologies ?? [])
		.map((item) => normalizeText(`${item.name} ${item.slug ?? ''}`))
		.join(' ');

	if (MOBILE_CATEGORY_RE.test(categoryNorm) || MOBILE_TECH_RE.test(techTokens)) {
		return 'mobile';
	}

	if (CONSOLE_CATEGORY_RE.test(categoryNorm)) {
		return 'console';
	}

	if (CONSOLE_TECH_RE.test(techTokens) && !WEB_HINT_RE.test(`${categoryNorm} ${techTokens}`)) {
		return 'console';
	}

	return 'web';
}

// Resuelve portada real si existe; de lo contrario retorna el SVG estándar en /demo/*.svg.
export function resolveProjectCover(input: ProjectCoverInput): ResolvedProjectCover {
	const realPath = input.coverImagePath?.trim() ?? '';
	if (realPath.length > 0) {
		return {
			src: realPath,
			isFallback: false,
			preset: null,
			presetLabel: null,
		};
	}

	const preset = inferProjectCoverPreset(input);
	return {
		src: PRESET_PATHS[preset],
		isFallback: true,
		preset,
		presetLabel: PRESET_LABELS[preset],
	};
}
