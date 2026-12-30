import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from '../../i18n/config';
import { Database, query, withTransaction, type DbPoolLike } from '../db';

export type ProjectSourceType = 'github' | 'contribution' | 'manual';
export type ProjectSyncMode = 'auto' | 'manual_override';
export type ProjectStatus = 'production' | 'in_development' | 'completed' | 'archived';
export type TechnologyKind = 'language' | 'framework' | 'database' | 'tool' | 'platform';

export interface ProjectTechnologyItem {
	id: number;
	name: string;
	slug: string;
	kind: TechnologyKind;
	colorHex: string | null;
}

export interface ProjectMediaItem {
	id: number;
	filePath: string;
	altText: string;
	caption: string | null;
	displayOrder: number;
}

export interface ContributionMeta {
	summary?: string;
	roleDetail?: string;
	contributions?: string[];
	teamContext?: string;
	prLinks?: Array<{ label: string; url: string }>;
}

export interface ProjectTestimonial {
	quote: string;
	author: string;
	role?: string;
}

export interface ProjectSummary {
	id: number;
	slug: string;
	title: string;
	tagline: string;
	category: string;
	status: ProjectStatus;
	sourceType: ProjectSourceType;
	role: string;
	coverImagePath: string | null;
	displayOrder: number;
	isTranslated: boolean;
	technologies: ProjectTechnologyItem[];
}

export interface ProjectDetail extends ProjectSummary {
	clientName: string | null;
	contentMd: string;
	highlights: string[];
	contributionMeta: ContributionMeta | null;
	testimonial: ProjectTestimonial | null;
	liveUrl: string | null;
	repoUrl: string | null;
	showRepoLink: boolean;
	isPublished: boolean;
	isFeatured: boolean;
	lastActivityAt: Date | null;
	media: ProjectMediaItem[];
}

export interface ProjectFilterOptions {
	totalPublished: number;
	categories: Array<{ name: string; count: number }>;
	technologies: Array<{
		name: string;
		slug: string;
		colorHex: string | null;
		count: number;
	}>;
}

export type SlugResolutionResult =
	| { kind: 'found'; project: ProjectDetail; isDraftPreview: boolean }
	| { kind: 'redirect'; targetSlug: string }
	| { kind: 'not_found' };

export type UpdateSlugResult =
	| { changed: false; slug: string }
	| { changed: true; oldSlug: string; slug: string };

export class InvalidSlugError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'InvalidSlugError';
	}
}

export class SlugConflictError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SlugConflictError';
	}
}

export class ProjectNotFoundError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ProjectNotFoundError';
	}
}

interface ProjectRow extends RowDataPacket {
	id: number;
	source_type: ProjectSourceType;
	slug: string;
	title: string;
	tagline: string;
	category: string;
	status: ProjectStatus;
	role: string;
	client_name: string | null;
	content_md: string;
	highlights_json: unknown;
	contribution_meta_json: unknown;
	testimonial_json: unknown;
	translated_highlights_json?: unknown;
	translated_contribution_meta_json?: unknown;
	translated_testimonial_json?: unknown;
	is_translated?: number | boolean;
	live_url: string | null;
	repo_url: string | null;
	show_repo_link: number | boolean;
	cover_image_path: string | null;
	is_published: number | boolean;
	is_featured: number | boolean;
	display_order: number;
	last_activity_at: Date | null;
}

interface ProjectTechRow extends RowDataPacket {
	project_id: number;
	id: number;
	name: string;
	slug: string;
	kind: TechnologyKind;
	color_hex: string | null;
}

interface ProjectMediaRow extends RowDataPacket {
	id: number;
	file_path: string;
	alt_text: string;
	caption: string | null;
	display_order: number;
}

interface CategoryCountRow extends RowDataPacket {
	name: string;
	count: number;
}

interface TechCountRow extends RowDataPacket {
	name: string;
	slug: string;
	color_hex: string | null;
	count: number;
}

interface TotalCountRow extends RowDataPacket {
	total: number;
}

interface RedirectTargetRow extends RowDataPacket {
	target_slug: string;
}

interface SlugCheckRow extends RowDataPacket {
	id?: number;
	project_id?: number;
	slug?: string;
}

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function parseJsonValue(raw: unknown): unknown {
	if (raw === null || raw === undefined) {
		return null;
	}
	if (typeof raw === 'string') {
		const trimmed = raw.trim();
		if (!trimmed) {
			return null;
		}
		try {
			return JSON.parse(trimmed);
		} catch {
			return null;
		}
	}
	return raw;
}

function parseStringArray(raw: unknown): string[] {
	const parsed = parseJsonValue(raw);
	if (!Array.isArray(parsed)) {
		return [];
	}
	return parsed
		.filter((item): item is string => typeof item === 'string')
		.map((item) => item.trim())
		.filter((item) => item.length > 0);
}

function parseContributionMeta(raw: unknown): ContributionMeta | null {
	const parsed = parseJsonValue(raw);
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		return null;
	}
	const obj = parsed as Record<string, unknown>;
	const summary = typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary.trim() : undefined;
	const roleDetail =
		typeof obj.roleDetail === 'string' && obj.roleDetail.trim()
			? obj.roleDetail.trim()
			: undefined;
	const teamContext =
		typeof obj.teamContext === 'string' && obj.teamContext.trim()
			? obj.teamContext.trim()
			: undefined;
	const contributions = Array.isArray(obj.contributions)
		? obj.contributions
				.filter((item): item is string => typeof item === 'string')
				.map((item) => item.trim())
				.filter((item) => item.length > 0)
		: undefined;
	const prLinks = Array.isArray(obj.prLinks)
		? obj.prLinks
				.filter(
					(item): item is { label: string; url: string } =>
						Boolean(item) &&
						typeof item === 'object' &&
						typeof (item as { label?: unknown }).label === 'string' &&
						typeof (item as { url?: unknown }).url === 'string' &&
						/^https?:\/\//i.test((item as { url: string }).url),
				)
				.map((item) => ({ label: item.label.trim(), url: item.url.trim() }))
		: undefined;

	if (!summary && !roleDetail && !teamContext && (!contributions || contributions.length === 0)) {
		return null;
	}

	return {
		summary,
		roleDetail,
		contributions,
		teamContext,
		prLinks,
	};
}

function parseTestimonial(raw: unknown): ProjectTestimonial | null {
	const parsed = parseJsonValue(raw);
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		return null;
	}
	const obj = parsed as Record<string, unknown>;
	const quote = typeof obj.quote === 'string' ? obj.quote.trim() : '';
	const author = typeof obj.author === 'string' ? obj.author.trim() : '';
	const role = typeof obj.role === 'string' && obj.role.trim() ? obj.role.trim() : undefined;
	if (!quote || !author) {
		return null;
	}
	return { quote, author, role };
}

function mapSummaryRow(
	row: ProjectRow,
	technologies: ProjectTechnologyItem[],
	locale: Locale = DEFAULT_LOCALE,
): ProjectSummary {
	return {
		id: Number(row.id),
		slug: row.slug,
		title: row.title,
		tagline: row.tagline,
		category: row.category,
		status: row.status,
		sourceType: row.source_type,
		role: row.role,
		coverImagePath: row.cover_image_path,
		displayOrder: Number(row.display_order),
		isTranslated: locale === 'es' ? true : Boolean(row.is_translated),
		technologies,
	};
}

function mergeContributionMeta(
	baseRaw: unknown,
	translatedRaw: unknown,
): ContributionMeta | null {
	const base = parseContributionMeta(baseRaw);
	const translated = parseContributionMeta(translatedRaw);
	if (!translated) {
		return base;
	}
	if (!base) {
		return translated;
	}
	return {
		summary: translated.summary ?? base.summary,
		roleDetail: translated.roleDetail ?? base.roleDetail,
		teamContext: translated.teamContext ?? base.teamContext,
		contributions:
			translated.contributions && translated.contributions.length > 0
				? translated.contributions
				: base.contributions,
		prLinks:
			translated.prLinks && translated.prLinks.length > 0
				? translated.prLinks
				: base.prLinks,
	};
}

function mapDetailRow(
	row: ProjectRow,
	technologies: ProjectTechnologyItem[],
	media: ProjectMediaItem[],
	locale: Locale = DEFAULT_LOCALE,
): ProjectDetail {
	// Regla de privacidad estricta: si show_repo_link es falso, repoUrl nunca sale al HTML público.
	const showRepoLink = Boolean(row.show_repo_link);
	const baseHighlights = parseStringArray(row.highlights_json);
	const translatedHighlights = parseStringArray(row.translated_highlights_json);
	const highlights =
		locale !== 'es' && translatedHighlights.length > 0
			? translatedHighlights
			: baseHighlights;

	const contributionMeta =
		locale !== 'es'
			? mergeContributionMeta(row.contribution_meta_json, row.translated_contribution_meta_json)
			: parseContributionMeta(row.contribution_meta_json);

	const translatedTestimonial =
		locale !== 'es' ? parseTestimonial(row.translated_testimonial_json) : null;
	const testimonial = translatedTestimonial ?? parseTestimonial(row.testimonial_json);

	return {
		...mapSummaryRow(row, technologies, locale),
		clientName: row.client_name,
		contentMd: row.content_md,
		highlights,
		contributionMeta,
		testimonial,
		liveUrl: row.live_url,
		repoUrl: showRepoLink ? row.repo_url : null,
		showRepoLink,
		isPublished: Boolean(row.is_published),
		isFeatured: Boolean(row.is_featured),
		lastActivityAt: row.last_activity_at,
		media,
	};
}

async function fetchTechnologiesByProjectIds(
	projectIds: readonly number[],
	poolOverride?: DbPoolLike,
): Promise<Map<number, ProjectTechnologyItem[]>> {
	const map = new Map<number, ProjectTechnologyItem[]>();
	if (projectIds.length === 0) {
		return map;
	}

	const placeholders = projectIds.map(() => '?').join(', ');
	const rows = await query<ProjectTechRow[]>(
		`SELECT pt.project_id, t.id, t.name, t.slug, t.kind, t.color_hex
		FROM project_technologies pt
		JOIN technologies t ON t.id = pt.technology_id
		WHERE pt.project_id IN (${placeholders})
		ORDER BY t.name ASC`,
		projectIds,
		poolOverride,
	);

	for (const row of rows) {
		const projectId = Number(row.project_id);
		const list = map.get(projectId) ?? [];
		list.push({
			id: Number(row.id),
			name: row.name,
			slug: row.slug,
			kind: row.kind,
			colorHex: row.color_hex,
		});
		map.set(projectId, list);
	}

	return map;
}

async function fetchMediaByProjectId(
	projectId: number,
	locale: Locale = DEFAULT_LOCALE,
	poolOverride?: DbPoolLike,
): Promise<ProjectMediaItem[]> {
	const safeLocale = normalizeLocale(locale, DEFAULT_LOCALE);
	const rows =
		safeLocale === 'es'
			? await query<ProjectMediaRow[]>(
					`SELECT id, file_path, alt_text, caption, display_order
					FROM project_media
					WHERE project_id = ?
					ORDER BY display_order ASC, id ASC`,
					[projectId],
					poolOverride,
				)
			: await query<ProjectMediaRow[]>(
					`SELECT pm.id, pm.file_path,
						COALESCE(NULLIF(pmt.alt_text, ''), pm.alt_text) AS alt_text,
						COALESCE(NULLIF(pmt.caption, ''), pm.caption) AS caption,
						pm.display_order
					FROM project_media pm
					LEFT JOIN project_media_translations pmt
						ON pmt.media_id = pm.id AND pmt.locale = ?
					WHERE pm.project_id = ?
					ORDER BY pm.display_order ASC, pm.id ASC`,
					[safeLocale, projectId],
					poolOverride,
				);

	return rows.map((row) => ({
		id: Number(row.id),
		filePath: row.file_path,
		altText: row.alt_text,
		caption: row.caption,
		displayOrder: Number(row.display_order),
	}));
}

// Obtiene hasta `limit` proyectos publicados y destacados ordenados por display_order ASC.
export async function getFeaturedProjects(
	limit = 3,
	poolOverride?: DbPoolLike,
	locale: Locale = DEFAULT_LOCALE,
): Promise<ProjectSummary[]> {
	const safeLimit = Math.max(1, Math.min(12, Math.trunc(limit)));
	const safeLocale = normalizeLocale(locale, DEFAULT_LOCALE);
	const rows =
		safeLocale === 'es'
			? await query<ProjectRow[]>(
					`SELECT id, source_type, slug, title, tagline, category, status, role,
						cover_image_path, display_order
					FROM projects
					WHERE is_published = TRUE AND is_featured = TRUE
					ORDER BY display_order ASC, id ASC
					LIMIT ?`,
					[safeLimit],
					poolOverride,
				)
			: await query<ProjectRow[]>(
					`SELECT p.id, p.source_type, p.slug,
						COALESCE(NULLIF(pt.title, ''), p.title) AS title,
						COALESCE(NULLIF(pt.tagline, ''), p.tagline) AS tagline,
						COALESCE(NULLIF(pt.category, ''), p.category) AS category,
						p.status,
						COALESCE(NULLIF(pt.role, ''), p.role) AS role,
						p.cover_image_path, p.display_order,
						CASE WHEN pt.title IS NOT NULL AND pt.title <> '' AND pt.content_md IS NOT NULL AND pt.content_md <> '' THEN 1 ELSE 0 END AS is_translated
					FROM projects p
					LEFT JOIN project_translations pt
						ON pt.project_id = p.id AND pt.locale = ?
					WHERE p.is_published = TRUE AND p.is_featured = TRUE
					ORDER BY p.display_order ASC, p.id ASC
					LIMIT ?`,
					[safeLocale, safeLimit],
					poolOverride,
				);

	const techMap = await fetchTechnologiesByProjectIds(
		rows.map((r) => Number(r.id)),
		poolOverride,
	);
	return rows.map((row) => mapSummaryRow(row, techMap.get(Number(row.id)) ?? [], safeLocale));
}

// Lista proyectos publicados aplicando filtros seguros por categoría y/o tecnología.
export async function getPublishedProjects(
	filters: { categoria?: string; tech?: string; locale?: Locale } = {},
	poolOverride?: DbPoolLike,
): Promise<ProjectSummary[]> {
	const safeLocale = normalizeLocale(filters.locale, DEFAULT_LOCALE);
	const isOverlay = safeLocale !== 'es';
	const conditions: string[] = ['p.is_published = TRUE'];
	const params: unknown[] = [];

	if (isOverlay) {
		params.push(safeLocale);
	}

	const categoria = filters.categoria?.trim();
	if (categoria) {
		if (isOverlay) {
			conditions.push("COALESCE(NULLIF(pt.category, ''), p.category) = ?");
		} else {
			conditions.push('p.category = ?');
		}
		params.push(categoria);
	}

	const tech = filters.tech?.trim().toLowerCase();
	if (tech) {
		conditions.push(
			`EXISTS (
				SELECT 1
				FROM project_technologies pt2
				JOIN technologies t ON t.id = pt2.technology_id
				WHERE pt2.project_id = p.id AND t.slug = ?
			)`,
		);
		params.push(tech);
	}

	const sql = isOverlay
		? `SELECT p.id, p.source_type, p.slug,
				COALESCE(NULLIF(pt.title, ''), p.title) AS title,
				COALESCE(NULLIF(pt.tagline, ''), p.tagline) AS tagline,
				COALESCE(NULLIF(pt.category, ''), p.category) AS category,
				p.status,
				COALESCE(NULLIF(pt.role, ''), p.role) AS role,
				p.cover_image_path, p.display_order,
				CASE WHEN pt.title IS NOT NULL AND pt.title <> '' AND pt.content_md IS NOT NULL AND pt.content_md <> '' THEN 1 ELSE 0 END AS is_translated
			FROM projects p
			LEFT JOIN project_translations pt
				ON pt.project_id = p.id AND pt.locale = ?
			WHERE ${conditions.join(' AND ')}
			ORDER BY p.display_order ASC, p.id ASC`
		: `SELECT p.id, p.source_type, p.slug, p.title, p.tagline, p.category, p.status,
				p.role, p.cover_image_path, p.display_order
			FROM projects p
			WHERE ${conditions.join(' AND ')}
			ORDER BY p.display_order ASC, p.id ASC`;

	const rows = await query<ProjectRow[]>(sql, params, poolOverride);

	const techMap = await fetchTechnologiesByProjectIds(
		rows.map((r) => Number(r.id)),
		poolOverride,
	);
	return rows.map((row) => mapSummaryRow(row, techMap.get(Number(row.id)) ?? [], safeLocale));
}

// Obtiene categorías y tecnologías activas con su conteo real de proyectos publicados.
export async function getPublishedFilterOptions(
	poolOverride?: DbPoolLike,
	locale: Locale = DEFAULT_LOCALE,
): Promise<ProjectFilterOptions> {
	const safeLocale = normalizeLocale(locale, DEFAULT_LOCALE);
	const [totalRows, categoryRows, techRows] = await Promise.all([
		query<TotalCountRow[]>(
			'SELECT COUNT(*) AS total FROM projects WHERE is_published = TRUE',
			[],
			poolOverride,
		),
		safeLocale === 'es'
			? query<CategoryCountRow[]>(
					`SELECT category AS name, COUNT(*) AS count
					FROM projects
					WHERE is_published = TRUE
					GROUP BY category
					ORDER BY count DESC, category ASC`,
					[],
					poolOverride,
				)
			: query<CategoryCountRow[]>(
					`SELECT COALESCE(NULLIF(pt.category, ''), p.category) AS name, COUNT(*) AS count
					FROM projects p
					LEFT JOIN project_translations pt
						ON pt.project_id = p.id AND pt.locale = ?
					WHERE p.is_published = TRUE
					GROUP BY COALESCE(NULLIF(pt.category, ''), p.category)
					ORDER BY count DESC, name ASC`,
					[safeLocale],
					poolOverride,
				),
		query<TechCountRow[]>(
			`SELECT t.name, t.slug, t.color_hex, COUNT(DISTINCT p.id) AS count
			FROM project_technologies pt
			JOIN projects p ON p.id = pt.project_id
			JOIN technologies t ON t.id = pt.technology_id
			WHERE p.is_published = TRUE
			GROUP BY t.id, t.name, t.slug, t.color_hex
			ORDER BY count DESC, t.name ASC`,
			[],
			poolOverride,
		),
	]);

	return {
		totalPublished: Number(totalRows[0]?.total ?? 0),
		categories: categoryRows.map((row) => ({
			name: row.name,
			count: Number(row.count),
		})),
		technologies: techRows.map((row) => ({
			name: row.name,
			slug: row.slug,
			colorHex: row.color_hex,
			count: Number(row.count),
		})),
	};
}

// Resuelve un caso de estudio por slug, manejando borradores (?preview=1) y redirecciones 301.
export async function resolveProjectBySlug(
	rawSlug: string,
	options: { allowDraftPreview?: boolean; locale?: Locale } = {},
	poolOverride?: DbPoolLike,
): Promise<SlugResolutionResult> {
	const slug = rawSlug.trim();
	if (!slug || slug.length > 160) {
		return { kind: 'not_found' };
	}

	const safeLocale = normalizeLocale(options.locale, DEFAULT_LOCALE);
	const rows =
		safeLocale === 'es'
			? await query<ProjectRow[]>(
					`SELECT id, source_type, slug, title, tagline, category, status, role,
						client_name, content_md, highlights_json, contribution_meta_json,
						testimonial_json, live_url, repo_url, show_repo_link, cover_image_path,
						is_published, is_featured, display_order, last_activity_at
					FROM projects
					WHERE slug = ?
					LIMIT 1`,
					[slug],
					poolOverride,
				)
			: await query<ProjectRow[]>(
					`SELECT p.id, p.source_type, p.slug,
						COALESCE(NULLIF(pt.title, ''), p.title) AS title,
						COALESCE(NULLIF(pt.tagline, ''), p.tagline) AS tagline,
						COALESCE(NULLIF(pt.category, ''), p.category) AS category,
						p.status,
						COALESCE(NULLIF(pt.role, ''), p.role) AS role,
						p.client_name,
						COALESCE(NULLIF(pt.content_md, ''), p.content_md) AS content_md,
						p.highlights_json,
						p.contribution_meta_json,
						p.testimonial_json,
						pt.highlights_json AS translated_highlights_json,
						pt.contribution_meta_json AS translated_contribution_meta_json,
						pt.testimonial_json AS translated_testimonial_json,
						CASE WHEN pt.title IS NOT NULL AND pt.title <> '' AND pt.content_md IS NOT NULL AND pt.content_md <> '' THEN 1 ELSE 0 END AS is_translated,
						p.live_url, p.repo_url, p.show_repo_link, p.cover_image_path,
						p.is_published, p.is_featured, p.display_order, p.last_activity_at
					FROM projects p
					LEFT JOIN project_translations pt
						ON pt.project_id = p.id AND pt.locale = ?
					WHERE p.slug = ?
					LIMIT 1`,
					[safeLocale, slug],
					poolOverride,
				);

	const projectRow = rows[0];
	if (projectRow) {
		const isPublished = Boolean(projectRow.is_published);
		if (!isPublished && !options.allowDraftPreview) {
			return { kind: 'not_found' };
		}

		const projectId = Number(projectRow.id);
		const [techMap, media] = await Promise.all([
			fetchTechnologiesByProjectIds([projectId], poolOverride),
			fetchMediaByProjectId(projectId, safeLocale, poolOverride),
		]);

		return {
			kind: 'found',
			project: mapDetailRow(projectRow, techMap.get(projectId) ?? [], media, safeLocale),
			isDraftPreview: !isPublished,
		};
	}

	const redirectRows = await query<RedirectTargetRow[]>(
		`SELECT p.slug AS target_slug
		FROM project_slug_redirects r
		JOIN projects p ON p.id = r.project_id
		WHERE r.old_slug = ? AND p.is_published = TRUE
		LIMIT 1`,
		[slug],
		poolOverride,
	);

	const targetSlug = redirectRows[0]?.target_slug;
	if (targetSlug) {
		return { kind: 'redirect', targetSlug };
	}

	return { kind: 'not_found' };
}

// Cambia el slug de un proyecto en transacción segura anti-bucles (Patch v2.1 / ADR-06).
export async function updateProjectSlug(
	projectId: number,
	rawNewSlug: string,
	poolOverride?: DbPoolLike,
): Promise<UpdateSlugResult> {
	const newSlug = rawNewSlug.trim().toLowerCase();
	if (!newSlug || newSlug.length > 160 || !SLUG_REGEX.test(newSlug)) {
		throw new InvalidSlugError(
			'El slug debe contener solo letras minúsculas, números y guiones simples (máx. 160 caracteres).',
		);
	}

	return withTransaction(async (conn) => {
		const [currentRows] = await conn.query<SlugCheckRow[]>(
			'SELECT slug FROM projects WHERE id = ? FOR UPDATE',
			[projectId],
		);
		const oldSlug = currentRows[0]?.slug;
		if (!oldSlug) {
			throw new ProjectNotFoundError('El proyecto indicado no existe.');
		}

		if (oldSlug === newSlug) {
			return { changed: false, slug: oldSlug };
		}

		const [projectCollisions] = await conn.query<SlugCheckRow[]>(
			'SELECT id FROM projects WHERE slug = ? AND id <> ? LIMIT 1',
			[newSlug, projectId],
		);
		if (projectCollisions.length > 0) {
			throw new SlugConflictError('El nuevo slug ya está asignado a otro proyecto.');
		}

		const [redirectCollisions] = await conn.query<SlugCheckRow[]>(
			'SELECT project_id FROM project_slug_redirects WHERE old_slug = ? AND project_id <> ? LIMIT 1',
			[newSlug, projectId],
		);
		if (redirectCollisions.length > 0) {
			throw new SlugConflictError(
				'El nuevo slug corresponde a una redirección histórica de otro proyecto.',
			);
		}

		await conn.query(
			'DELETE FROM project_slug_redirects WHERE old_slug = ? AND project_id = ?',
			[newSlug, projectId],
		);

		await conn.query(
			`INSERT INTO project_slug_redirects (old_slug, project_id)
			VALUES (?, ?)
			ON DUPLICATE KEY UPDATE project_id = VALUES(project_id)`,
			[oldSlug, projectId],
		);

		await conn.query('UPDATE projects SET slug = ? WHERE id = ?', [newSlug, projectId]);

		return { changed: true, oldSlug, slug: newSlug };
	}, poolOverride);
}

export interface AdminDashboardStats {
	totalRepos: number;
	totalProjects: number;
	publishedProjects: number;
	featuredProjects: number;
	newInquiries: number;
	lastSync: {
		status: string;
		startedAt: Date;
		projectsUpdated: number;
	} | null;
}

export interface AdminProjectListItem {
	id: number;
	slug: string;
	title: string;
	category: string;
	sourceType: ProjectSourceType;
	syncMode: ProjectSyncMode;
	status: ProjectStatus;
	isPublished: boolean;
	isFeatured: boolean;
	displayOrder: number;
	showRepoLink: boolean;
}

export interface AdminProjectDetail extends ProjectDetail {
	syncMode: ProjectSyncMode;
	rawRepoUrl: string | null;
}

interface AdminProjectRow extends ProjectRow {
	sync_mode: ProjectSyncMode;
}

interface AdminDashboardCountRow extends RowDataPacket {
	total_projects: number;
	published_projects: number;
	featured_projects: number;
}

interface AdminSyncLogRow extends RowDataPacket {
	status: string;
	started_at: Date;
	projects_updated: number;
}

// Obtiene métricas KPI agregadas para /dashboard.
export async function getAdminDashboardStats(
	poolOverride?: DbPoolLike,
): Promise<AdminDashboardStats> {
	const db = Database.getInstance();
	const [repoRows, projRows, inqRows, syncRows] = await Promise.all([
		db.query<TotalCountRow[]>(
			'SELECT COUNT(*) AS total FROM github_repositories',
			[],
			poolOverride,
		),
		db.query<AdminDashboardCountRow[]>(
			`SELECT
				COUNT(*) AS total_projects,
				COALESCE(SUM(CASE WHEN is_published = TRUE THEN 1 ELSE 0 END), 0) AS published_projects,
				COALESCE(SUM(CASE WHEN is_featured = TRUE AND is_published = TRUE THEN 1 ELSE 0 END), 0) AS featured_projects
			FROM projects`,
			[],
			poolOverride,
		),
		db.query<TotalCountRow[]>(
			"SELECT COUNT(*) AS total FROM contact_inquiries WHERE status = 'new'",
			[],
			poolOverride,
		),
		db.query<AdminSyncLogRow[]>(
			`SELECT status, started_at, projects_updated
			FROM sync_logs
			ORDER BY started_at DESC
			LIMIT 1`,
			[],
			poolOverride,
		),
	]);

	const syncRow = syncRows[0];
	return {
		totalRepos: Number(repoRows[0]?.total ?? 0),
		totalProjects: Number(projRows[0]?.total_projects ?? 0),
		publishedProjects: Number(projRows[0]?.published_projects ?? 0),
		featuredProjects: Number(projRows[0]?.featured_projects ?? 0),
		newInquiries: Number(inqRows[0]?.total ?? 0),
		lastSync: syncRow
			? {
					status: syncRow.status,
					startedAt: syncRow.started_at,
					projectsUpdated: Number(syncRow.projects_updated),
				}
			: null,
	};
}

// Lista todos los proyectos (publicados y borradores) para /dashboard/projects.
export async function listAdminProjects(
	poolOverride?: DbPoolLike,
): Promise<AdminProjectListItem[]> {
	const rows = await Database.getInstance().query<AdminProjectRow[]>(
		`SELECT id, slug, title, category, source_type, sync_mode, status,
			is_published, is_featured, display_order, show_repo_link
		FROM projects
		ORDER BY display_order ASC, id ASC`,
		[],
		poolOverride,
	);

	return rows.map((row) => ({
		id: Number(row.id),
		slug: row.slug,
		title: row.title,
		category: row.category,
		sourceType: row.source_type,
		syncMode: row.sync_mode,
		status: row.status,
		isPublished: Boolean(row.is_published),
		isFeatured: Boolean(row.is_featured),
		displayOrder: Number(row.display_order),
		showRepoLink: Boolean(row.show_repo_link),
	}));
}

// Carga un proyecto completo por ID para edición administrativa (incluyendo rawRepoUrl).
export async function getAdminProjectById(
	id: number,
	poolOverride?: DbPoolLike,
): Promise<AdminProjectDetail | null> {
	const rows = await Database.getInstance().query<AdminProjectRow[]>(
		`SELECT id, source_type, sync_mode, slug, title, tagline, category, status, role,
			client_name, content_md, highlights_json, contribution_meta_json,
			testimonial_json, live_url, repo_url, show_repo_link, cover_image_path,
			is_published, is_featured, display_order, last_activity_at
		FROM projects
		WHERE id = ?
		LIMIT 1`,
		[id],
		poolOverride,
	);

	const row = rows[0];
	if (!row) {
		return null;
	}

	const [techMap, media] = await Promise.all([
		fetchTechnologiesByProjectIds([id], poolOverride),
		fetchMediaByProjectId(id, 'es', poolOverride),
	]);

	return {
		...mapDetailRow(row, techMap.get(id) ?? [], media),
		syncMode: row.sync_mode,
		rawRepoUrl: row.repo_url,
	};
}

export interface AdminProjectWriteInput {
	sourceType: ProjectSourceType;
	syncMode: ProjectSyncMode;
	slug: string;
	title: string;
	tagline: string;
	category: string;
	status: ProjectStatus;
	role: string;
	clientName: string | null;
	contentMd: string;
	highlights: string[];
	contributionMeta: ContributionMeta | null;
	testimonial: ProjectTestimonial | null;
	liveUrl: string | null;
	repoUrl: string | null;
	showRepoLink: boolean;
	isPublished: boolean;
	isFeatured: boolean;
	displayOrder: number;
	technologyIds: number[];
}

// Crea un proyecto manual o de colaboración con asignación de tecnologías en transacción.
export async function createAdminProject(
	input: AdminProjectWriteInput,
	poolOverride?: DbPoolLike,
): Promise<number> {
	const slug = input.slug.trim().toLowerCase();
	if (!slug || slug.length > 160 || !SLUG_REGEX.test(slug)) {
		throw new InvalidSlugError(
			'El slug debe contener solo minúsculas, números y guiones simples.',
		);
	}

	return withTransaction(async (conn) => {
		const [projDup] = await conn.query<SlugCheckRow[]>(
			'SELECT id FROM projects WHERE slug = ? LIMIT 1',
			[slug],
		);
		if (projDup.length > 0) {
			throw new SlugConflictError('Ya existe un proyecto con ese slug.');
		}

		const [redirDup] = await conn.query<SlugCheckRow[]>(
			'SELECT project_id FROM project_slug_redirects WHERE old_slug = ? LIMIT 1',
			[slug],
		);
		if (redirDup.length > 0) {
			throw new SlugConflictError('Ese slug corresponde a una redirección histórica.');
		}

		const [res] = await conn.query<ResultSetHeader>(
			`INSERT INTO projects (
				source_type, sync_mode, slug, title, tagline, category, status, role,
				client_name, content_md, highlights_json, contribution_meta_json,
				testimonial_json, live_url, repo_url, show_repo_link,
				is_published, is_featured, display_order, last_activity_at
			)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
			[
				input.sourceType,
				input.syncMode,
				slug,
				input.title,
				input.tagline,
				input.category,
				input.status,
				input.role,
				input.clientName,
				input.contentMd,
				input.highlights.length > 0 ? JSON.stringify(input.highlights) : null,
				input.contributionMeta ? JSON.stringify(input.contributionMeta) : null,
				input.testimonial ? JSON.stringify(input.testimonial) : null,
				input.liveUrl,
				input.repoUrl,
				input.showRepoLink,
				input.isPublished,
				input.isFeatured,
				input.displayOrder,
			],
		);

		const projectId = Number(res.insertId);
		for (const techId of input.technologyIds) {
			await conn.query(
				`INSERT IGNORE INTO project_technologies (project_id, technology_id, source)
				VALUES (?, ?, 'manual')`,
				[projectId, techId],
			);
		}

		return projectId;
	}, poolOverride);
}

// Actualiza campos editoriales y tecnologías; si el slug cambia, aplica updateProjectSlug con 301.
export async function updateAdminProject(
	projectId: number,
	input: AdminProjectWriteInput,
	poolOverride?: DbPoolLike,
): Promise<void> {
	await updateProjectSlug(projectId, input.slug, poolOverride);

	await withTransaction(async (conn) => {
		await conn.query(
			`UPDATE projects
			SET source_type = ?,
				sync_mode = ?,
				title = ?,
				tagline = ?,
				category = ?,
				status = ?,
				role = ?,
				client_name = ?,
				content_md = ?,
				highlights_json = ?,
				contribution_meta_json = ?,
				testimonial_json = ?,
				live_url = ?,
				repo_url = ?,
				show_repo_link = ?,
				is_published = ?,
				is_featured = ?,
				display_order = ?
			WHERE id = ?`,
			[
				input.sourceType,
				input.syncMode,
				input.title,
				input.tagline,
				input.category,
				input.status,
				input.role,
				input.clientName,
				input.contentMd,
				input.highlights.length > 0 ? JSON.stringify(input.highlights) : null,
				input.contributionMeta ? JSON.stringify(input.contributionMeta) : null,
				input.testimonial ? JSON.stringify(input.testimonial) : null,
				input.liveUrl,
				input.repoUrl,
				input.showRepoLink,
				input.isPublished,
				input.isFeatured,
				input.displayOrder,
				projectId,
			],
		);

		await conn.query('DELETE FROM project_technologies WHERE project_id = ?', [projectId]);
		for (const techId of input.technologyIds) {
			await conn.query(
				`INSERT IGNORE INTO project_technologies (project_id, technology_id, source)
				VALUES (?, ?, 'manual')`,
				[projectId, techId],
			);
		}
	}, poolOverride);
}

export async function updateProjectQuickFlags(
	projectId: number,
	flags: { isPublished?: boolean; isFeatured?: boolean; displayOrder?: number },
	poolOverride?: DbPoolLike,
): Promise<void> {
	const sets: string[] = [];
	const params: unknown[] = [];

	if (flags.isPublished !== undefined) {
		sets.push('is_published = ?');
		params.push(flags.isPublished);
	}
	if (flags.isFeatured !== undefined) {
		sets.push('is_featured = ?');
		params.push(flags.isFeatured);
	}
	if (flags.displayOrder !== undefined && Number.isInteger(flags.displayOrder)) {
		sets.push('display_order = ?');
		params.push(flags.displayOrder);
	}

	if (sets.length === 0) {
		return;
	}
	params.push(projectId);
	await Database.getInstance().execute(
		`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`,
		params,
		poolOverride,
	);
}

export async function updateProjectCoverImage(
	projectId: number,
	coverImagePath: string | null,
	poolOverride?: DbPoolLike,
): Promise<void> {
	await Database.getInstance().execute(
		'UPDATE projects SET cover_image_path = ? WHERE id = ?',
		[coverImagePath, projectId],
		poolOverride,
	);
}

export async function addProjectMediaItem(
	projectId: number,
	item: { filePath: string; altText: string; caption: string | null; displayOrder: number },
	poolOverride?: DbPoolLike,
): Promise<number> {
	const res = await Database.getInstance().execute(
		`INSERT INTO project_media (project_id, file_path, alt_text, caption, display_order)
		VALUES (?, ?, ?, ?, ?)`,
		[projectId, item.filePath, item.altText, item.caption, item.displayOrder],
		poolOverride,
	);
	return Number(res.insertId);
}

export async function deleteProjectMediaItem(
	projectId: number,
	mediaId: number,
	poolOverride?: DbPoolLike,
): Promise<string | null> {
	return withTransaction(async (conn) => {
		const [rows] = await conn.query<ProjectMediaRow[]>(
			`SELECT id, file_path
			FROM project_media
			WHERE id = ? AND project_id = ?
			LIMIT 1`,
			[mediaId, projectId],
		);
		const filePath = rows[0]?.file_path ?? null;
		if (!filePath) {
			return null;
		}
		await conn.query('DELETE FROM project_media WHERE id = ? AND project_id = ?', [
			mediaId,
			projectId,
		]);
		return filePath;
	}, poolOverride);
}

// ============================================================================
// TRADUCCIONES DE PROYECTO Y GALERÍA (OVERLAY i18n)
// ============================================================================

export interface AdminProjectTranslationRecord {
	projectId: number;
	locale: Locale;
	syncMode: ProjectSyncMode;
	title: string;
	tagline: string;
	category: string;
	role: string;
	contentMd: string;
	highlights: string[];
	contributionMeta: ContributionMeta | null;
	testimonial: ProjectTestimonial | null;
}

export interface UpsertProjectTranslationInput {
	syncMode: ProjectSyncMode;
	title: string | null;
	tagline: string | null;
	category: string | null;
	role: string | null;
	contentMd: string | null;
	highlights: string[];
	contributionMeta: ContributionMeta | null;
	testimonial: ProjectTestimonial | null;
}

export interface ProjectMediaTranslationItem {
	mediaId: number;
	locale: Locale;
	altText: string;
	caption: string | null;
}

interface ProjectTranslationRow extends RowDataPacket {
	project_id: number;
	locale: string;
	sync_mode: ProjectSyncMode;
	title: string | null;
	tagline: string | null;
	category: string | null;
	role: string | null;
	content_md: string | null;
	highlights_json: unknown;
	contribution_meta_json: unknown;
	testimonial_json: unknown;
}

interface ProjectMediaTranslationRow extends RowDataPacket {
	media_id: number;
	locale: string;
	alt_text: string;
	caption: string | null;
}

export async function getAdminProjectTranslation(
	projectId: number,
	locale: Locale,
	poolOverride?: DbPoolLike,
): Promise<AdminProjectTranslationRecord | null> {
	const safeLocale = normalizeLocale(locale, 'en');
	const rows = await query<ProjectTranslationRow[]>(
		`SELECT project_id, locale, sync_mode, title, tagline, category, role,
			content_md, highlights_json, contribution_meta_json, testimonial_json
		FROM project_translations
		WHERE project_id = ? AND locale = ?
		LIMIT 1`,
		[projectId, safeLocale],
		poolOverride,
	);
	const row = rows[0];
	if (!row) {
		return null;
	}
	return {
		projectId: Number(row.project_id),
		locale: normalizeLocale(row.locale, safeLocale),
		syncMode: row.sync_mode,
		title: row.title ?? '',
		tagline: row.tagline ?? '',
		category: row.category ?? '',
		role: row.role ?? '',
		contentMd: row.content_md ?? '',
		highlights: parseStringArray(row.highlights_json),
		contributionMeta: parseContributionMeta(row.contribution_meta_json),
		testimonial: parseTestimonial(row.testimonial_json),
	};
}

export async function upsertAdminProjectTranslation(
	projectId: number,
	locale: Locale,
	input: UpsertProjectTranslationInput,
	poolOverride?: DbPoolLike,
): Promise<void> {
	const safeLocale = normalizeLocale(locale, 'en');
	const safeSyncMode: ProjectSyncMode =
		input.syncMode === 'manual_override' ? 'manual_override' : 'auto';

	await Database.getInstance().execute(
		`INSERT INTO project_translations (
			project_id, locale, sync_mode, title, tagline, category, role,
			content_md, highlights_json, contribution_meta_json, testimonial_json
		)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE
			sync_mode = VALUES(sync_mode),
			title = VALUES(title),
			tagline = VALUES(tagline),
			category = VALUES(category),
			role = VALUES(role),
			content_md = VALUES(content_md),
			highlights_json = VALUES(highlights_json),
			contribution_meta_json = VALUES(contribution_meta_json),
			testimonial_json = VALUES(testimonial_json)`,
		[
			projectId,
			safeLocale,
			safeSyncMode,
			input.title?.trim() || null,
			input.tagline?.trim() || null,
			input.category?.trim() || null,
			input.role?.trim() || null,
			input.contentMd?.trim() || null,
			input.highlights.length > 0 ? JSON.stringify(input.highlights) : null,
			input.contributionMeta ? JSON.stringify(input.contributionMeta) : null,
			input.testimonial ? JSON.stringify(input.testimonial) : null,
		],
		poolOverride,
	);
}

export async function deleteAdminProjectTranslation(
	projectId: number,
	locale: Locale,
	poolOverride?: DbPoolLike,
): Promise<void> {
	const safeLocale = normalizeLocale(locale, 'en');
	await Database.getInstance().execute(
		'DELETE FROM project_translations WHERE project_id = ? AND locale = ?',
		[projectId, safeLocale],
		poolOverride,
	);
}

export async function getProjectMediaTranslations(
	projectId: number,
	locale: Locale,
	poolOverride?: DbPoolLike,
): Promise<Map<number, ProjectMediaTranslationItem>> {
	const safeLocale = normalizeLocale(locale, 'en');
	const rows = await query<ProjectMediaTranslationRow[]>(
		`SELECT pmt.media_id, pmt.locale, pmt.alt_text, pmt.caption
		FROM project_media_translations pmt
		JOIN project_media pm ON pm.id = pmt.media_id
		WHERE pm.project_id = ? AND pmt.locale = ?`,
		[projectId, safeLocale],
		poolOverride,
	);

	const map = new Map<number, ProjectMediaTranslationItem>();
	for (const row of rows) {
		const mediaId = Number(row.media_id);
		map.set(mediaId, {
			mediaId,
			locale: normalizeLocale(row.locale, safeLocale),
			altText: row.alt_text,
			caption: row.caption,
		});
	}
	return map;
}

export async function upsertProjectMediaTranslations(
	projectId: number,
	locale: Locale,
	entries: ReadonlyArray<{ mediaId: number; altText: string; caption: string | null }>,
	poolOverride?: DbPoolLike,
): Promise<void> {
	const safeLocale = normalizeLocale(locale, 'en');
	await withTransaction(async (conn) => {
		const [validMediaRows] = await conn.query<RowDataPacket[]>(
			'SELECT id FROM project_media WHERE project_id = ?',
			[projectId],
		);
		const validIds = new Set(validMediaRows.map((row) => Number(row.id)));

		for (const entry of entries) {
			if (!validIds.has(entry.mediaId)) {
				continue;
			}
			const cleanAlt = entry.altText.trim().slice(0, 255);
			const cleanCaption = entry.caption?.trim() ? entry.caption.trim().slice(0, 255) : null;
			if (!cleanAlt) {
				await conn.query(
					'DELETE FROM project_media_translations WHERE media_id = ? AND locale = ?',
					[entry.mediaId, safeLocale],
				);
				continue;
			}
			await conn.query(
				`INSERT INTO project_media_translations (media_id, locale, alt_text, caption)
				VALUES (?, ?, ?, ?)
				ON DUPLICATE KEY UPDATE
					alt_text = VALUES(alt_text),
					caption = VALUES(caption)`,
				[entry.mediaId, safeLocale, cleanAlt, cleanCaption],
			);
		}
	}, poolOverride);
}
