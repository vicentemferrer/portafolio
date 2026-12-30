import yaml from 'yaml';
import type {
	ContributionMeta,
	ProjectSourceType,
	ProjectStatus,
	ProjectTestimonial,
} from '../repositories/projects.repo';
import { isSafeHttpUrl } from '../security';

export interface RawPortfolioBlob {
	oid: string;
	text: string;
}

export interface SelectedPortfolioDoc {
	path: 'PORTFOLIO.md' | '.github/portfolio.md';
	oid: string;
	text: string;
}

export interface SelectedPortfolioTranslationDoc {
	path: 'PORTFOLIO.en.md' | '.github/portfolio.en.md';
	oid: string;
	text: string;
}

export interface ParsedPortfolioTranslationDoc {
	title?: string;
	tagline?: string;
	category?: string;
	role?: string;
	contentMd: string;
	highlights: string[];
	contributionMeta: ContributionMeta | null;
	testimonial: ProjectTestimonial | null;
	gallery: ParsedPortfolioGalleryItem[];
}

export interface ParsedPortfolioGalleryItem {
	path: string;
	alt: string;
	caption: string | null;
}

export interface ParsedPortfolioDoc {
	slug?: string;
	title?: string;
	tagline?: string;
	category?: string;
	status?: ProjectStatus;
	role?: string;
	clientName?: string | null;
	contentMd: string;
	highlights: string[];
	contributionMeta: ContributionMeta | null;
	testimonial: ProjectTestimonial | null;
	liveUrl: string | null;
	showRepoLink?: boolean;
	isPublished?: boolean;
	isFeatured?: boolean;
	displayOrder?: number;
	sourceType?: ProjectSourceType;
	technologies: string[];
	coverPath: string | null;
	gallery: ParsedPortfolioGalleryItem[];
}

const VALID_STATUSES = new Set<ProjectStatus>([
	'production',
	'in_development',
	'completed',
	'archived',
]);
const VALID_SOURCE_TYPES = new Set<ProjectSourceType>(['github', 'contribution', 'manual']);
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

// Prioridad estricta v2.1: PORTFOLIO.md en raíz primero, luego .github/portfolio.md.
export function selectPortfolioDoc(
	rootDoc?: RawPortfolioBlob | null,
	githubDoc?: RawPortfolioBlob | null,
): SelectedPortfolioDoc | null {
	if (rootDoc && typeof rootDoc.oid === 'string' && typeof rootDoc.text === 'string') {
		return { path: 'PORTFOLIO.md', oid: rootDoc.oid, text: rootDoc.text };
	}
	if (githubDoc && typeof githubDoc.oid === 'string' && typeof githubDoc.text === 'string') {
		return { path: '.github/portfolio.md', oid: githubDoc.oid, text: githubDoc.text };
	}
	return null;
}

// Prioridad estricta para traducciones EN: PORTFOLIO.en.md primero, luego .github/portfolio.en.md.
export function selectPortfolioTranslationDoc(
	rootDoc?: RawPortfolioBlob | null,
	githubDoc?: RawPortfolioBlob | null,
): SelectedPortfolioTranslationDoc | null {
	if (rootDoc && typeof rootDoc.oid === 'string' && typeof rootDoc.text === 'string') {
		return { path: 'PORTFOLIO.en.md', oid: rootDoc.oid, text: rootDoc.text };
	}
	if (githubDoc && typeof githubDoc.oid === 'string' && typeof githubDoc.text === 'string') {
		return { path: '.github/portfolio.en.md', oid: githubDoc.oid, text: githubDoc.text };
	}
	return null;
}

// Bloquea rutas con .., absolutas, URLs o caracteres de control en rutas declaradas en PORTFOLIO.md.
export function isSafeRepoRelativePath(rawPath: string): boolean {
	const trimmed = rawPath.trim();
	if (!trimmed || trimmed.length > 255) {
		return false;
	}
	if (
		trimmed.includes('\0') ||
		/[\x00-\x1f]/.test(trimmed) ||
		trimmed.includes('\\') ||
		trimmed.startsWith('/') ||
		/^[a-zA-Z]:/.test(trimmed) ||
		/^https?:\/\//i.test(trimmed)
	) {
		return false;
	}
	const clean = trimmed.replace(/^\.\//, '');
	return !/(^|\/)\.\.(\/|$)/.test(clean) && clean.length > 0;
}

function asTrimmedString(value: unknown, maxLen: number): string | undefined {
	if (typeof value !== 'string') {
		return undefined;
	}
	const trimmed = value.trim();
	return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

function asStringList(value: unknown, maxItems = 15, maxLen = 180): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	return value
		.filter((item): item is string => typeof item === 'string')
		.map((item) => item.trim().slice(0, maxLen))
		.filter((item) => item.length > 0)
		.slice(0, maxItems);
}

function parseTestimonialField(raw: unknown): ProjectTestimonial | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return null;
	}
	const obj = raw as Record<string, unknown>;
	const quote = asTrimmedString(obj.quote, 800);
	const author = asTrimmedString(obj.author, 150);
	const role = asTrimmedString(obj.role, 120);
	if (!quote || !author) {
		return null;
	}
	return { quote, author, ...(role ? { role } : {}) };
}

function parseContributionField(raw: unknown): ContributionMeta | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return null;
	}
	const obj = raw as Record<string, unknown>;
	const summary = asTrimmedString(obj.summary, 600);
	const roleDetail = asTrimmedString(obj.roleDetail ?? obj.role_detail, 200);
	const teamContext = asTrimmedString(obj.teamContext ?? obj.team_context, 250);
	const contributions = asStringList(obj.contributions, 12, 240);

	if (!summary && !roleDetail && !teamContext && contributions.length === 0) {
		return null;
	}
	return {
		...(summary ? { summary } : {}),
		...(roleDetail ? { roleDetail } : {}),
		...(teamContext ? { teamContext } : {}),
		...(contributions.length > 0 ? { contributions } : {}),
	};
}

function parseGalleryField(raw: unknown): ParsedPortfolioGalleryItem[] {
	if (!Array.isArray(raw)) {
		return [];
	}
	const items: ParsedPortfolioGalleryItem[] = [];

	for (const entry of raw) {
		if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
			continue;
		}
		const obj = entry as Record<string, unknown>;
		const rawPath = asTrimmedString(obj.path ?? obj.src ?? obj.file, 255);
		if (!rawPath || !isSafeRepoRelativePath(rawPath)) {
			continue;
		}
		const normalizedPath = rawPath.replace(/^\.\//, '');
		const alt = asTrimmedString(obj.alt, 255) || 'Captura del proyecto';
		const caption = asTrimmedString(obj.caption, 255) ?? null;
		items.push({ path: normalizedPath, alt, caption });
		if (items.length >= 20) {
			break;
		}
	}

	return items;
}

// Parsea frontmatter YAML + cuerpo Markdown de PORTFOLIO.md sin abortar si el YAML es inválido.
export function parsePortfolioDoc(rawText: string): ParsedPortfolioDoc {
	const normalizedText = (rawText ?? '').replace(/^\uFEFF/, '');
	const match = FRONTMATTER_RE.exec(normalizedText);

	let meta: Record<string, unknown> = {};
	let contentMd = normalizedText.trim();

	if (match) {
		try {
			const parsed = yaml.parse(match[1]);
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
				meta = parsed as Record<string, unknown>;
			}
		} catch {
			meta = {};
		}
		contentMd = match[2].trim();
	}

	const rawLiveUrl = asTrimmedString(meta.live_url ?? meta.liveUrl ?? meta.demo_url, 500);
	const liveUrl = rawLiveUrl && isSafeHttpUrl(rawLiveUrl) ? rawLiveUrl : null;

	const rawCover = asTrimmedString(meta.cover ?? meta.cover_image ?? meta.coverPath, 255);
	const coverPath =
		rawCover && isSafeRepoRelativePath(rawCover) ? rawCover.replace(/^\.\//, '') : null;

	const rawStatus = asTrimmedString(meta.status, 40);
	const status =
		rawStatus && VALID_STATUSES.has(rawStatus as ProjectStatus)
			? (rawStatus as ProjectStatus)
			: undefined;

	const rawSource = asTrimmedString(meta.source_type ?? meta.sourceType, 40);
	const sourceType =
		rawSource && VALID_SOURCE_TYPES.has(rawSource as ProjectSourceType)
			? (rawSource as ProjectSourceType)
			: undefined;

	const rawSlug = asTrimmedString(meta.slug, 160)?.toLowerCase();
	const rawOrder = meta.display_order ?? meta.displayOrder;
	const displayOrder =
		typeof rawOrder === 'number' && Number.isInteger(rawOrder) ? rawOrder : undefined;

	return {
		slug: rawSlug,
		title: asTrimmedString(meta.title, 180),
		tagline: asTrimmedString(meta.tagline, 300),
		category: asTrimmedString(meta.category, 80),
		status,
		role: asTrimmedString(meta.role, 120),
		clientName: asTrimmedString(meta.client_name ?? meta.clientName, 150) ?? null,
		contentMd,
		highlights: asStringList(meta.highlights),
		contributionMeta: parseContributionField(meta.contribution ?? meta.contribution_meta),
		testimonial: parseTestimonialField(meta.testimonial),
		liveUrl,
		showRepoLink:
			typeof meta.show_repo_link === 'boolean'
				? meta.show_repo_link
				: typeof meta.showRepoLink === 'boolean'
					? meta.showRepoLink
					: undefined,
		isPublished:
			typeof meta.published === 'boolean'
				? meta.published
				: typeof meta.is_published === 'boolean'
					? meta.is_published
					: undefined,
		isFeatured:
			typeof meta.featured === 'boolean'
				? meta.featured
				: typeof meta.is_featured === 'boolean'
					? meta.is_featured
					: undefined,
		displayOrder,
		sourceType,
		technologies: asStringList(meta.technologies ?? meta.stack, 20, 80),
		coverPath,
		gallery: parseGalleryField(meta.gallery),
	};
}

// Parsea frontmatter YAML + Markdown de un documento hermano de traducción (ej. PORTFOLIO.en.md).
export function parsePortfolioTranslationDoc(rawText: string): ParsedPortfolioTranslationDoc {
	const parsed = parsePortfolioDoc(rawText);
	return {
		title: parsed.title,
		tagline: parsed.tagline,
		category: parsed.category,
		role: parsed.role,
		contentMd: parsed.contentMd,
		highlights: parsed.highlights,
		contributionMeta: parsed.contributionMeta,
		testimonial: parsed.testimonial,
		gallery: parsed.gallery,
	};
}
