import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { normalizeLocale, type Locale } from '../../i18n/config';
import { Database, withTransaction, type DbPoolLike } from '../db';
import type { GitHubInstallationInfo, GitHubRestRepoInfo } from '../github/client';
import type {
	ParsedPortfolioDoc,
	ParsedPortfolioGalleryItem,
	ParsedPortfolioTranslationDoc,
} from '../github/portfolio-doc';
import {
	SlugConflictError,
	updateProjectSlug,
	type ProjectSourceType,
	type ProjectStatus,
	type ProjectSyncMode,
} from './projects.repo';

export interface SyncLogRecord {
	id: number;
	scope: 'all' | 'installation' | 'repository';
	installationId: number | null;
	repositoryId: number | null;
	repositoryFullName: string | null;
	triggeredByEmail: string | null;
	status: 'running' | 'success' | 'partial' | 'failed';
	reposScanned: number;
	projectsUpdated: number;
	rateLimitRemaining: number | null;
	errorMessage: string | null;
	startedAt: Date;
	finishedAt: Date | null;
}

export type GithubRepoFilter = 'all' | 'with_doc' | 'in_stats';

export interface GithubRepoSummaryCounts {
	totalRepos: number;
	withPortfolioDoc: number;
	inLanguageStats: number;
}

export interface GithubRepoPageResult {
	items: GithubRepoAdminRow[];
	total: number;
	page: number;
	pageSize: number;
	totalPages: number;
	summary: GithubRepoSummaryCounts;
}

export interface GithubRepoAdminRow {
	id: number;
	githubRepoId: number;
	githubNodeId: string | null;
	installationDbId: number;
	githubInstallationId: number;
	owner: string;
	name: string;
	fullName: string;
	defaultBranch: string;
	isPrivate: boolean;
	isArchived: boolean;
	isAccessible: boolean;
	primaryLanguage: string | null;
	latestVersion: string | null;
	hasPortfolioDoc: boolean;
	portfolioDocPath: string | null;
	portfolioDocSha: string | null;
	includeInLanguageStats: boolean;
	lastSyncedAt: Date | null;
	projectId: number | null;
	projectSlug: string | null;
	projectSyncMode: ProjectSyncMode | null;
}

export interface SyncedProjectMediaState {
	id: number;
	sourceRepoPath: string;
	sourceBlobSha: string | null;
	filePath: string;
}

export interface SyncProjectResult {
	projectId: number;
	slug: string;
	syncMode: ProjectSyncMode;
	updated: boolean;
	coverSourceBlobSha: string | null;
	coverImagePath: string | null;
}

interface IdRow extends RowDataPacket {
	id: number;
}

interface ExistingRepoShaRow extends RowDataPacket {
	id: number;
	portfolio_doc_sha: string | null;
}

interface ExistingProjectSyncRow extends RowDataPacket {
	id: number;
	slug: string;
	sync_mode: ProjectSyncMode;
	cover_source_blob_sha: string | null;
	cover_image_path: string | null;
}

interface RepoSummaryCountRow extends RowDataPacket {
	total_repos: number;
	with_portfolio_doc: number;
	in_language_stats: number;
}

interface CountRow extends RowDataPacket {
	total: number;
}

interface SyncLogRow extends RowDataPacket {
	id: number;
	scope: 'all' | 'installation' | 'repository';
	installation_id: number | null;
	repository_id: number | null;
	repository_full_name: string | null;
	triggered_by_email: string | null;
	status: 'running' | 'success' | 'partial' | 'failed';
	repos_scanned: number;
	projects_updated: number;
	rate_limit_remaining: number | null;
	error_message: string | null;
	started_at: Date;
	finished_at: Date | null;
}

interface RepoAdminQueryRow extends RowDataPacket {
	id: number;
	github_repo_id: number;
	github_node_id: string | null;
	installation_db_id: number;
	github_installation_id: number;
	owner: string;
	name: string;
	full_name: string;
	default_branch: string;
	is_private: number | boolean;
	is_archived: number | boolean;
	is_accessible: number | boolean;
	primary_language: string | null;
	latest_version: string | null;
	has_portfolio_doc: number | boolean;
	portfolio_doc_path: string | null;
	portfolio_doc_sha: string | null;
	include_in_language_stats: number | boolean;
	last_synced_at: Date | null;
	project_id: number | null;
	project_slug: string | null;
	project_sync_mode: ProjectSyncMode | null;
}

interface ProjectMediaSyncRow extends RowDataPacket {
	id: number;
	source_repo_path: string | null;
	source_blob_sha: string | null;
	file_path: string;
}

interface SlugExistsRow extends RowDataPacket {
	found: number;
}

function toSafeSlug(raw: string, fallbackId: number): string {
	const cleaned = raw
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, '-')
		.replace(/-{2,}/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 140);
	return cleaned || `repo-${fallbackId}`;
}

// Marca como failed cualquier sync_logs que haya quedado en running > maxAgeMinutes.
export async function expireStaleSyncLogs(
	maxAgeMinutes = 5,
	poolOverride?: DbPoolLike,
): Promise<number> {
	const safeMinutes = Math.max(1, Math.min(120, Math.trunc(maxAgeMinutes)));
	const res = await Database.getInstance().execute(
		`UPDATE sync_logs
		SET status = 'failed',
			finished_at = NOW(),
			error_message = COALESCE(error_message, 'Timeout: ejecución expirada (> 5 min).')
		WHERE status = 'running'
			AND started_at < DATE_SUB(NOW(), INTERVAL ? MINUTE)`,
		[safeMinutes],
		poolOverride,
	);
	return Number(res.affectedRows ?? 0);
}

export async function createSyncLog(
	input: {
		scope: 'all' | 'installation' | 'repository';
		installationId?: number | null;
		repositoryId?: number | null;
		triggeredByUserId?: number | null;
	},
	poolOverride?: DbPoolLike,
): Promise<number> {
	const res = await Database.getInstance().execute(
		`INSERT INTO sync_logs (scope, installation_id, repository_id, triggered_by_user_id, status)
		VALUES (?, ?, ?, ?, 'running')`,
		[
			input.scope,
			input.installationId ?? null,
			input.repositoryId ?? null,
			input.triggeredByUserId ?? null,
		],
		poolOverride,
	);
	return Number(res.insertId);
}

export async function finishSyncLog(
	id: number,
	input: {
		status: 'success' | 'partial' | 'failed';
		reposScanned: number;
		projectsUpdated: number;
		rateLimitRemaining: number | null;
		errorMessage: string | null;
	},
	poolOverride?: DbPoolLike,
): Promise<void> {
	await Database.getInstance().execute(
		`UPDATE sync_logs
		SET status = ?,
			repos_scanned = ?,
			projects_updated = ?,
			rate_limit_remaining = ?,
			error_message = ?,
			finished_at = NOW()
		WHERE id = ?`,
		[
			input.status,
			input.reposScanned,
			input.projectsUpdated,
			input.rateLimitRemaining,
			input.errorMessage ? input.errorMessage.slice(0, 4000) : null,
			id,
		],
		poolOverride,
	);
}

export async function listRecentSyncLogs(
	limit = 20,
	poolOverride?: DbPoolLike,
): Promise<SyncLogRecord[]> {
	const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
	const rows = await Database.getInstance().query<SyncLogRow[]>(
		`SELECT
			sl.id,
			sl.scope,
			sl.installation_id,
			sl.repository_id,
			gr.full_name AS repository_full_name,
			au.email AS triggered_by_email,
			sl.status,
			sl.repos_scanned,
			sl.projects_updated,
			sl.rate_limit_remaining,
			sl.error_message,
			sl.started_at,
			sl.finished_at
		FROM sync_logs sl
		LEFT JOIN github_repositories gr ON gr.id = sl.repository_id
		LEFT JOIN admin_users au ON au.id = sl.triggered_by_user_id
		ORDER BY sl.started_at DESC, sl.id DESC
		LIMIT ?`,
		[safeLimit],
		poolOverride,
	);

	return rows.map((row) => ({
		id: Number(row.id),
		scope: row.scope,
		installationId: row.installation_id ? Number(row.installation_id) : null,
		repositoryId: row.repository_id ? Number(row.repository_id) : null,
		repositoryFullName: row.repository_full_name,
		triggeredByEmail: row.triggered_by_email,
		status: row.status,
		reposScanned: Number(row.repos_scanned),
		projectsUpdated: Number(row.projects_updated),
		rateLimitRemaining:
			row.rate_limit_remaining !== null ? Number(row.rate_limit_remaining) : null,
		errorMessage: row.error_message,
		startedAt: row.started_at,
		finishedAt: row.finished_at,
	}));
}

export async function upsertGithubInstallation(
	info: GitHubInstallationInfo,
	poolOverride?: DbPoolLike,
): Promise<number> {
	const db = Database.getInstance();
	await db.execute(
		`INSERT INTO github_installations (
			github_installation_id, account_login, account_type, is_active, last_synced_at
		)
		VALUES (?, ?, ?, TRUE, NOW())
		ON DUPLICATE KEY UPDATE
			account_login = VALUES(account_login),
			account_type = VALUES(account_type),
			is_active = TRUE,
			last_synced_at = NOW()`,
		[info.githubInstallationId, info.accountLogin, info.accountType],
		poolOverride,
	);

	const rows = await db.query<IdRow[]>(
		'SELECT id FROM github_installations WHERE github_installation_id = ? LIMIT 1',
		[info.githubInstallationId],
		poolOverride,
	);
	return Number(rows[0].id);
}

function mapRepoAdminRow(row: RepoAdminQueryRow): GithubRepoAdminRow {
	return {
		id: Number(row.id),
		githubRepoId: Number(row.github_repo_id),
		githubNodeId: row.github_node_id,
		installationDbId: Number(row.installation_db_id),
		githubInstallationId: Number(row.github_installation_id),
		owner: row.owner,
		name: row.name,
		fullName: row.full_name,
		defaultBranch: row.default_branch,
		isPrivate: Boolean(row.is_private),
		isArchived: Boolean(row.is_archived),
		isAccessible: Boolean(row.is_accessible),
		primaryLanguage: row.primary_language,
		latestVersion: row.latest_version,
		hasPortfolioDoc: Boolean(row.has_portfolio_doc),
		portfolioDocPath: row.portfolio_doc_path,
		portfolioDocSha: row.portfolio_doc_sha,
		includeInLanguageStats: Boolean(row.include_in_language_stats),
		lastSyncedAt: row.last_synced_at,
		projectId: row.project_id ? Number(row.project_id) : null,
		projectSlug: row.project_slug,
		projectSyncMode: row.project_sync_mode,
	};
}

const GITHUB_REPO_FILTER_CLAUSES: Record<GithubRepoFilter, string> = {
	all: '1 = 1',
	with_doc: 'gr.has_portfolio_doc = TRUE',
	in_stats: 'gr.include_in_language_stats = TRUE AND gr.is_archived = FALSE AND gr.is_accessible = TRUE',
};

// Lista repositorios paginados con resumen agregado global para KPIs de /dashboard/github.
export async function listGithubRepositoriesAdminPaginated(
	options: { page?: number; pageSize?: number; filter?: GithubRepoFilter } = {},
	poolOverride?: DbPoolLike,
): Promise<GithubRepoPageResult> {
	const db = Database.getInstance();
	const filter: GithubRepoFilter =
		options.filter === 'with_doc' || options.filter === 'in_stats' ? options.filter : 'all';
	const pageSize = Math.max(5, Math.min(50, Math.trunc(options.pageSize ?? 15)));
	const requestedPage = Math.max(1, Math.trunc(options.page ?? 1));
	const whereClause = GITHUB_REPO_FILTER_CLAUSES[filter];

	const summaryRows = await db.query<RepoSummaryCountRow[]>(
		`SELECT
			COUNT(*) AS total_repos,
			COALESCE(SUM(CASE WHEN has_portfolio_doc = TRUE THEN 1 ELSE 0 END), 0) AS with_portfolio_doc,
			COALESCE(SUM(CASE WHEN include_in_language_stats = TRUE AND is_archived = FALSE AND is_accessible = TRUE THEN 1 ELSE 0 END), 0) AS in_language_stats
		FROM github_repositories`,
		[],
		poolOverride,
	);

	const summaryRow = summaryRows[0];
	const summary: GithubRepoSummaryCounts = {
		totalRepos: Number(summaryRow?.total_repos ?? 0),
		withPortfolioDoc: Number(summaryRow?.with_portfolio_doc ?? 0),
		inLanguageStats: Number(summaryRow?.in_language_stats ?? 0),
	};

	const countRows = await db.query<CountRow[]>(
		`SELECT COUNT(*) AS total
		FROM github_repositories gr
		WHERE ${whereClause}`,
		[],
		poolOverride,
	);
	const total = Number(countRows[0]?.total ?? 0);
	const totalPages = Math.max(1, Math.ceil(total / pageSize));
	const page = Math.min(requestedPage, totalPages);
	const offset = (page - 1) * pageSize;

	const rows = await db.query<RepoAdminQueryRow[]>(
		`SELECT
			gr.id,
			gr.github_repo_id,
			gr.github_node_id,
			gr.installation_id AS installation_db_id,
			gi.github_installation_id,
			gr.owner,
			gr.name,
			gr.full_name,
			gr.default_branch,
			gr.is_private,
			gr.is_archived,
			gr.is_accessible,
			gr.primary_language,
			gr.latest_version,
			gr.has_portfolio_doc,
			gr.portfolio_doc_path,
			gr.portfolio_doc_sha,
			gr.include_in_language_stats,
			gr.last_synced_at,
			p.id AS project_id,
			p.slug AS project_slug,
			p.sync_mode AS project_sync_mode
		FROM github_repositories gr
		JOIN github_installations gi ON gi.id = gr.installation_id
		LEFT JOIN projects p ON p.github_repository_id = gr.id
		WHERE ${whereClause}
		ORDER BY gr.has_portfolio_doc DESC, gr.repo_pushed_at DESC, gr.full_name ASC
		LIMIT ? OFFSET ?`,
		[pageSize, offset],
		poolOverride,
	);

	return {
		items: rows.map(mapRepoAdminRow),
		total,
		page,
		pageSize,
		totalPages,
		summary,
	};
}

export async function getGithubRepositoryById(
	id: number,
	poolOverride?: DbPoolLike,
): Promise<GithubRepoAdminRow | null> {
	const rows = await Database.getInstance().query<RepoAdminQueryRow[]>(
		`SELECT
			gr.id,
			gr.github_repo_id,
			gr.github_node_id,
			gr.installation_id AS installation_db_id,
			gi.github_installation_id,
			gr.owner,
			gr.name,
			gr.full_name,
			gr.default_branch,
			gr.is_private,
			gr.is_archived,
			gr.is_accessible,
			gr.primary_language,
			gr.latest_version,
			gr.has_portfolio_doc,
			gr.portfolio_doc_path,
			gr.portfolio_doc_sha,
			gr.include_in_language_stats,
			gr.last_synced_at,
			p.id AS project_id,
			p.slug AS project_slug,
			p.sync_mode AS project_sync_mode
		FROM github_repositories gr
		JOIN github_installations gi ON gi.id = gr.installation_id
		LEFT JOIN projects p ON p.github_repository_id = gr.id
		WHERE gr.id = ?
		LIMIT 1`,
		[id],
		poolOverride,
	);
	return rows[0] ? mapRepoAdminRow(rows[0]) : null;
}

export async function setRepositoryStatsInclusion(
	repoId: number,
	includeInStats: boolean,
	poolOverride?: DbPoolLike,
): Promise<void> {
	await Database.getInstance().execute(
		'UPDATE github_repositories SET include_in_language_stats = ? WHERE id = ?',
		[includeInStats, repoId],
		poolOverride,
	);
}

export async function upsertGithubRepository(
	installationDbId: number,
	repo: GitHubRestRepoInfo,
	meta?: {
		latestVersion: string | null;
		hasPortfolioDoc: boolean;
		portfolioDocPath: string | null;
		portfolioDocSha: string | null;
	},
	poolOverride?: DbPoolLike,
): Promise<{ id: number; previousDocSha: string | null }> {
	const db = Database.getInstance();
	const prevRows = await db.query<ExistingRepoShaRow[]>(
		'SELECT id, portfolio_doc_sha FROM github_repositories WHERE github_repo_id = ? LIMIT 1',
		[repo.githubRepoId],
		poolOverride,
	);
	const previousDocSha = prevRows[0]?.portfolio_doc_sha ?? null;

	if (meta) {
		await db.execute(
			`INSERT INTO github_repositories (
				github_repo_id, github_node_id, installation_id, owner, name, full_name,
				description, homepage_url, html_url, default_branch, is_private, is_archived,
				is_accessible, include_in_language_stats, primary_language, latest_version, has_portfolio_doc,
				portfolio_doc_path, portfolio_doc_sha, repo_created_at, repo_pushed_at, last_synced_at
			)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, FALSE, ?, ?, ?, ?, ?, ?, ?, NOW())
			ON DUPLICATE KEY UPDATE
				github_node_id = VALUES(github_node_id),
				installation_id = VALUES(installation_id),
				owner = VALUES(owner),
				name = VALUES(name),
				full_name = VALUES(full_name),
				description = VALUES(description),
				homepage_url = VALUES(homepage_url),
				html_url = VALUES(html_url),
				default_branch = VALUES(default_branch),
				is_private = VALUES(is_private),
				is_archived = VALUES(is_archived),
				is_accessible = TRUE,
				primary_language = VALUES(primary_language),
				latest_version = VALUES(latest_version),
				has_portfolio_doc = VALUES(has_portfolio_doc),
				portfolio_doc_path = VALUES(portfolio_doc_path),
				portfolio_doc_sha = VALUES(portfolio_doc_sha),
				repo_created_at = VALUES(repo_created_at),
				repo_pushed_at = VALUES(repo_pushed_at),
				last_synced_at = NOW()`,
			[
				repo.githubRepoId,
				repo.githubNodeId,
				installationDbId,
				repo.owner,
				repo.name,
				repo.fullName,
				repo.description,
				repo.homepageUrl,
				repo.htmlUrl,
				repo.defaultBranch,
				repo.isPrivate,
				repo.isArchived,
				repo.primaryLanguage,
				meta.latestVersion,
				meta.hasPortfolioDoc,
				meta.portfolioDocPath,
				meta.portfolioDocSha,
				repo.repoCreatedAt,
				repo.repoPushedAt,
			],
			poolOverride,
		);
	} else {
		// Sync de catálogo liviano: preserva metadatos GraphQL previos de repos ya sincronizados.
		await db.execute(
			`INSERT INTO github_repositories (
				github_repo_id, github_node_id, installation_id, owner, name, full_name,
				description, homepage_url, html_url, default_branch, is_private, is_archived,
				is_accessible, include_in_language_stats, primary_language, repo_created_at,
				repo_pushed_at, last_synced_at
			)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, FALSE, ?, ?, ?, NOW())
			ON DUPLICATE KEY UPDATE
				github_node_id = VALUES(github_node_id),
				installation_id = VALUES(installation_id),
				owner = VALUES(owner),
				name = VALUES(name),
				full_name = VALUES(full_name),
				description = VALUES(description),
				homepage_url = VALUES(homepage_url),
				html_url = VALUES(html_url),
				default_branch = VALUES(default_branch),
				is_private = VALUES(is_private),
				is_archived = VALUES(is_archived),
				is_accessible = TRUE,
				primary_language = VALUES(primary_language),
				repo_created_at = VALUES(repo_created_at),
				repo_pushed_at = VALUES(repo_pushed_at),
				last_synced_at = NOW()`,
			[
				repo.githubRepoId,
				repo.githubNodeId,
				installationDbId,
				repo.owner,
				repo.name,
				repo.fullName,
				repo.description,
				repo.homepageUrl,
				repo.htmlUrl,
				repo.defaultBranch,
				repo.isPrivate,
				repo.isArchived,
				repo.primaryLanguage,
				repo.repoCreatedAt,
				repo.repoPushedAt,
			],
			poolOverride,
		);
	}

	const idRows = await db.query<IdRow[]>(
		'SELECT id FROM github_repositories WHERE github_repo_id = ? LIMIT 1',
		[repo.githubRepoId],
		poolOverride,
	);
	return {
		id: Number(idRows[0].id),
		previousDocSha,
	};
}

export async function markMissingReposInaccessible(
	installationDbId: number,
	activeGithubRepoIds: readonly number[],
	poolOverride?: DbPoolLike,
): Promise<void> {
	const db = Database.getInstance();
	if (activeGithubRepoIds.length === 0) {
		await db.execute(
			'UPDATE github_repositories SET is_accessible = FALSE WHERE installation_id = ?',
			[installationDbId],
			poolOverride,
		);
		return;
	}

	const placeholders = activeGithubRepoIds.map(() => '?').join(', ');
	await db.execute(
		`UPDATE github_repositories
		SET is_accessible = FALSE
		WHERE installation_id = ?
			AND github_repo_id NOT IN (${placeholders})`,
		[installationDbId, ...activeGithubRepoIds],
		poolOverride,
	);
}

// Marca como archivados e inaccesibles solo los repositorios ya registrados que pasaron a archived en GitHub.
export async function markReposArchived(
	installationDbId: number,
	archivedGithubRepoIds: readonly number[],
	poolOverride?: DbPoolLike,
): Promise<void> {
	if (archivedGithubRepoIds.length === 0) {
		return;
	}
	const placeholders = archivedGithubRepoIds.map(() => '?').join(', ');
	await Database.getInstance().execute(
		`UPDATE github_repositories
		SET is_archived = TRUE,
			is_accessible = FALSE
		WHERE installation_id = ?
			AND github_repo_id IN (${placeholders})`,
		[installationDbId, ...archivedGithubRepoIds],
		poolOverride,
	);
}

// Actualiza estado de disponibilidad/archivado al detectar un repo no sincronizable en sync individual.
export async function markRepositoryUnavailable(
	repoId: number,
	isArchived: boolean,
	poolOverride?: DbPoolLike,
): Promise<void> {
	await Database.getInstance().execute(
		`UPDATE github_repositories
		SET is_archived = ?,
			is_accessible = FALSE
		WHERE id = ?`,
		[isArchived, repoId],
		poolOverride,
	);
}

// Sincroniza lenguajes del repo preservando y heredando is_hidden configurado en /dashboard/technologies.
export async function syncRepositoryLanguages(
	repositoryId: number,
	languages: ReadonlyArray<{ name: string; bytes: number; color: string | null }>,
	poolOverride?: DbPoolLike,
): Promise<void> {
	await withTransaction(async (conn) => {
		const [hiddenRows] = await conn.query<(RowDataPacket & { language: string })[]>(
			'SELECT DISTINCT language FROM repository_languages WHERE is_hidden = TRUE',
		);
		const hiddenLanguages = new Set(hiddenRows.map((row) => row.language.toLowerCase()));
		const activeNames: string[] = [];

		for (const lang of languages) {
			const cleanName = lang.name.trim().slice(0, 80);
			if (!cleanName || lang.bytes <= 0) {
				continue;
			}
			activeNames.push(cleanName);

			const slugCandidate = cleanName
				.toLowerCase()
				.replace(/[^a-z0-9-]+/g, '-')
				.replace(/^-+|-+$/g, '');
			const [techRows] = await conn.query<IdRow[]>(
				'SELECT id FROM technologies WHERE LOWER(name) = LOWER(?) OR slug = ? LIMIT 1',
				[cleanName, slugCandidate],
			);
			const technologyId = techRows[0]?.id ? Number(techRows[0].id) : null;
			const inheritedHidden = hiddenLanguages.has(cleanName.toLowerCase());

			await conn.query(
				`INSERT INTO repository_languages (repository_id, technology_id, language, bytes, is_hidden)
				VALUES (?, ?, ?, ?, ?)
				ON DUPLICATE KEY UPDATE
					technology_id = VALUES(technology_id),
					bytes = VALUES(bytes)`,
				[repositoryId, technologyId, cleanName, lang.bytes, inheritedHidden],
			);
		}

		if (activeNames.length === 0) {
			await conn.query('DELETE FROM repository_languages WHERE repository_id = ?', [
				repositoryId,
			]);
		} else {
			const placeholders = activeNames.map(() => '?').join(', ');
			await conn.query(
				`DELETE FROM repository_languages
				WHERE repository_id = ?
					AND language NOT IN (${placeholders})`,
				[repositoryId, ...activeNames],
			);
		}
	}, poolOverride);
}

export async function getExistingProjectSyncState(
	repositoryId: number,
	poolOverride?: DbPoolLike,
): Promise<SyncProjectResult | null> {
	const rows = await Database.getInstance().query<ExistingProjectSyncRow[]>(
		`SELECT id, slug, sync_mode, cover_source_blob_sha, cover_image_path
		FROM projects
		WHERE github_repository_id = ?
		LIMIT 1`,
		[repositoryId],
		poolOverride,
	);
	const row = rows[0];
	if (!row) {
		return null;
	}
	return {
		projectId: Number(row.id),
		slug: row.slug,
		syncMode: row.sync_mode,
		updated: false,
		coverSourceBlobSha: row.cover_source_blob_sha,
		coverImagePath: row.cover_image_path,
	};
}

// Crea o actualiza el proyecto enlazado respetando estrictamente sync_mode = 'manual_override'.
export async function syncProjectFromPortfolioDoc(
	repositoryId: number,
	repo: GitHubRestRepoInfo,
	doc: ParsedPortfolioDoc,
	topics: readonly string[],
	poolOverride?: DbPoolLike,
): Promise<SyncProjectResult> {
	const existing = await getExistingProjectSyncState(repositoryId, poolOverride);

	if (existing && existing.syncMode === 'manual_override') {
		return {
			...existing,
			updated: false,
		};
	}

	const title = doc.title || repo.name;
	const tagline =
		doc.tagline || repo.description || `Proyecto sincronizado desde ${repo.fullName}.`;
	const category = doc.category || 'Desarrollo de Software';
	const status: ProjectStatus = doc.status || (repo.isArchived ? 'archived' : 'production');
	const sourceType: ProjectSourceType = doc.sourceType || 'github';
	const role = doc.role || 'Desarrollador Full-Stack';
	const liveUrl = doc.liveUrl || (repo.homepageUrl?.startsWith('http') ? repo.homepageUrl : null);
	const showRepoLink = doc.showRepoLink ?? !repo.isPrivate;
	const isPublished = doc.isPublished ?? false;
	const isFeatured = doc.isFeatured ?? false;
	const displayOrder = doc.displayOrder ?? 100;
	const contentMd = doc.contentMd || `## ${title}\n\n${tagline}`;
	const desiredSlug = toSafeSlug(doc.slug || repo.name, repo.githubRepoId);

	let projectId: number;
	let finalSlug = desiredSlug;

	if (!existing) {
		projectId = await withTransaction(async (conn) => {
			const [projDup] = await conn.query<SlugExistsRow[]>(
				'SELECT 1 AS found FROM projects WHERE slug = ? LIMIT 1',
				[desiredSlug],
			);
			const [redirDup] = await conn.query<SlugExistsRow[]>(
				'SELECT 1 AS found FROM project_slug_redirects WHERE old_slug = ? LIMIT 1',
				[desiredSlug],
			);
			if (projDup.length > 0 || redirDup.length > 0) {
				finalSlug = `${desiredSlug.slice(0, 130)}-gh-${repo.githubRepoId}`;
			}

			const [res] = await conn.query<ResultSetHeader>(
				`INSERT INTO projects (
					github_repository_id, source_type, sync_mode, slug, title, tagline,
					category, status, role, client_name, content_md, highlights_json,
					contribution_meta_json, testimonial_json, live_url, repo_url, show_repo_link,
					is_published, is_featured, display_order, last_activity_at
				)
				VALUES (?, ?, 'auto', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				[
					repositoryId,
					sourceType,
					finalSlug,
					title,
					tagline,
					category,
					status,
					role,
					doc.clientName ?? null,
					contentMd,
					doc.highlights.length > 0 ? JSON.stringify(doc.highlights) : null,
					doc.contributionMeta ? JSON.stringify(doc.contributionMeta) : null,
					doc.testimonial ? JSON.stringify(doc.testimonial) : null,
					liveUrl,
					repo.htmlUrl,
					showRepoLink,
					isPublished,
					isFeatured,
					displayOrder,
					repo.repoPushedAt ?? new Date(),
				],
			);
			return Number(res.insertId);
		}, poolOverride);
	} else {
		projectId = existing.projectId;
		finalSlug = existing.slug;

		if (desiredSlug !== existing.slug) {
			try {
				const slugRes = await updateProjectSlug(projectId, desiredSlug, poolOverride);
				finalSlug = slugRes.slug;
			} catch (error) {
				if (!(error instanceof SlugConflictError)) {
					throw error;
				}
			}
		}

		await Database.getInstance().execute(
			`UPDATE projects
			SET source_type = ?,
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
				display_order = ?,
				last_activity_at = ?
			WHERE id = ? AND sync_mode = 'auto'`,
			[
				sourceType,
				title,
				tagline,
				category,
				status,
				role,
				doc.clientName ?? null,
				contentMd,
				doc.highlights.length > 0 ? JSON.stringify(doc.highlights) : null,
				doc.contributionMeta ? JSON.stringify(doc.contributionMeta) : null,
				doc.testimonial ? JSON.stringify(doc.testimonial) : null,
				liveUrl,
				repo.htmlUrl,
				showRepoLink,
				isPublished,
				isFeatured,
				displayOrder,
				repo.repoPushedAt ?? new Date(),
				projectId,
			],
			poolOverride,
		);
	}

	await syncProjectTechnologies(projectId, doc.technologies, topics, poolOverride);

	return {
		projectId,
		slug: finalSlug,
		syncMode: 'auto',
		updated: true,
		coverSourceBlobSha: existing?.coverSourceBlobSha ?? null,
		coverImagePath: existing?.coverImagePath ?? null,
	};
}

async function syncProjectTechnologies(
	projectId: number,
	docTechs: readonly string[],
	topics: readonly string[],
	poolOverride?: DbPoolLike,
): Promise<void> {
	const entries: Array<{ name: string; slug: string; source: 'portfolio_doc' | 'github_topic' }> =
		[];
	const seenSlugs = new Set<string>();

	for (const item of docTechs) {
		const slug = item
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9-]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 80);
		if (slug && !seenSlugs.has(slug)) {
			seenSlugs.add(slug);
			entries.push({ name: item.trim().slice(0, 80), slug, source: 'portfolio_doc' });
		}
	}

	// Si PORTFOLIO.md no declara technologies, usamos topics solo como respaldo contra el catálogo existente.
	if (entries.length === 0) {
		for (const topic of topics) {
			const slug = topic
				.trim()
				.toLowerCase()
				.replace(/[^a-z0-9-]+/g, '-')
				.replace(/^-+|-+$/g, '')
				.slice(0, 80);
			if (slug && !seenSlugs.has(slug)) {
				seenSlugs.add(slug);
				entries.push({ name: topic.trim().slice(0, 80), slug, source: 'github_topic' });
			}
		}
	}

	await withTransaction(async (conn) => {
		await conn.query(
			"DELETE FROM project_technologies WHERE project_id = ? AND source <> 'manual'",
			[projectId],
		);

		for (const entry of entries) {
			if (entry.source === 'portfolio_doc') {
				await conn.query(
					`INSERT IGNORE INTO technologies (name, slug, kind)
					VALUES (?, ?, 'tool')`,
					[entry.name, entry.slug],
				);
			}

			const [techRows] = await conn.query<IdRow[]>(
				'SELECT id FROM technologies WHERE slug = ? OR LOWER(name) = LOWER(?) LIMIT 1',
				[entry.slug, entry.name],
			);
			const techId = techRows[0]?.id ? Number(techRows[0].id) : null;
			if (techId) {
				await conn.query(
					`INSERT IGNORE INTO project_technologies (project_id, technology_id, source)
					VALUES (?, ?, ?)`,
					[projectId, techId, entry.source],
				);
			}
		}
	}, poolOverride);
}

export async function getProjectMediaShas(
	projectId: number,
	poolOverride?: DbPoolLike,
): Promise<Map<string, SyncedProjectMediaState>> {
	const rows = await Database.getInstance().query<ProjectMediaSyncRow[]>(
		`SELECT id, source_repo_path, source_blob_sha, file_path
		FROM project_media
		WHERE project_id = ? AND source_repo_path IS NOT NULL`,
		[projectId],
		poolOverride,
	);

	const map = new Map<string, SyncedProjectMediaState>();
	for (const row of rows) {
		if (!row.source_repo_path) {
			continue;
		}
		map.set(row.source_repo_path, {
			id: Number(row.id),
			sourceRepoPath: row.source_repo_path,
			sourceBlobSha: row.source_blob_sha,
			filePath: row.file_path,
		});
	}
	return map;
}

export async function updateProjectCoverFromSync(
	projectId: number,
	publicUrl: string,
	sourceRepoPath: string,
	sourceBlobSha: string,
	poolOverride?: DbPoolLike,
): Promise<void> {
	await Database.getInstance().execute(
		`UPDATE projects
		SET cover_image_path = ?,
			cover_source_repo_path = ?,
			cover_source_blob_sha = ?
		WHERE id = ?`,
		[publicUrl, sourceRepoPath, sourceBlobSha, projectId],
		poolOverride,
	);
}

export async function upsertSyncedProjectMedia(
	projectId: number,
	existingMediaId: number | null,
	item: {
		filePath: string;
		altText: string;
		caption: string | null;
		sourceRepoPath: string;
		sourceBlobSha: string;
		displayOrder: number;
	},
	poolOverride?: DbPoolLike,
): Promise<void> {
	const db = Database.getInstance();
	if (existingMediaId) {
		await db.execute(
			`UPDATE project_media
			SET file_path = ?,
				alt_text = ?,
				caption = ?,
				source_blob_sha = ?,
				display_order = ?
			WHERE id = ? AND project_id = ?`,
			[
				item.filePath,
				item.altText,
				item.caption,
				item.sourceBlobSha,
				item.displayOrder,
				existingMediaId,
				projectId,
			],
			poolOverride,
		);
		return;
	}

	await db.execute(
		`INSERT INTO project_media (
			project_id, file_path, alt_text, caption, source_repo_path, source_blob_sha, display_order
		)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		[
			projectId,
			item.filePath,
			item.altText,
			item.caption,
			item.sourceRepoPath,
			item.sourceBlobSha,
			item.displayOrder,
		],
		poolOverride,
	);
}

// ============================================================================
// TRACKING DE DOCUMENTOS MULTILINGÜE (repository_portfolio_docs) Y TRADUCCIONES
// ============================================================================

interface PortfolioDocShaRow extends RowDataPacket {
	doc_sha: string | null;
}

interface TranslationSyncModeRow extends RowDataPacket {
	sync_mode: ProjectSyncMode;
}

interface RepoMediaPathRow extends RowDataPacket {
	id: number;
	source_repo_path: string;
}

export async function getRepositoryPortfolioDocSha(
	repositoryId: number,
	locale: Locale,
	poolOverride?: DbPoolLike,
): Promise<string | null> {
	const safeLocale = normalizeLocale(locale, 'es');
	const rows = await Database.getInstance().query<PortfolioDocShaRow[]>(
		`SELECT doc_sha
		FROM repository_portfolio_docs
		WHERE repository_id = ? AND locale = ?
		LIMIT 1`,
		[repositoryId, safeLocale],
		poolOverride,
	);
	return rows[0]?.doc_sha ?? null;
}

export async function upsertRepositoryPortfolioDoc(
	repositoryId: number,
	locale: Locale,
	docPath: string,
	docSha: string,
	poolOverride?: DbPoolLike,
): Promise<void> {
	const safeLocale = normalizeLocale(locale, 'es');
	await Database.getInstance().execute(
		`INSERT INTO repository_portfolio_docs (repository_id, locale, doc_path, doc_sha)
		VALUES (?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE
			doc_path = VALUES(doc_path),
			doc_sha = VALUES(doc_sha)`,
		[repositoryId, safeLocale, docPath, docSha],
		poolOverride,
	);
}

export async function deleteRepositoryPortfolioDoc(
	repositoryId: number,
	locale: Locale,
	poolOverride?: DbPoolLike,
): Promise<void> {
	const safeLocale = normalizeLocale(locale, 'es');
	await Database.getInstance().execute(
		'DELETE FROM repository_portfolio_docs WHERE repository_id = ? AND locale = ?',
		[repositoryId, safeLocale],
		poolOverride,
	);
}

// Sincroniza textos traducidos en project_translations respetando manual_override por idioma.
export async function syncProjectTranslationFromPortfolioDoc(
	projectId: number,
	locale: Locale,
	doc: ParsedPortfolioTranslationDoc,
	poolOverride?: DbPoolLike,
): Promise<{ updated: boolean; syncMode: ProjectSyncMode }> {
	const safeLocale = normalizeLocale(locale, 'en');
	return withTransaction(async (conn) => {
		const [existingRows] = await conn.query<TranslationSyncModeRow[]>(
			`SELECT sync_mode
			FROM project_translations
			WHERE project_id = ? AND locale = ?
			LIMIT 1`,
			[projectId, safeLocale],
		);
		const existing = existingRows[0];
		if (existing && existing.sync_mode === 'manual_override') {
			return { updated: false, syncMode: 'manual_override' };
		}

		await conn.query(
			`INSERT INTO project_translations (
				project_id, locale, sync_mode, title, tagline, category, role,
				content_md, highlights_json, contribution_meta_json, testimonial_json
			)
			VALUES (?, ?, 'auto', ?, ?, ?, ?, ?, ?, ?, ?)
			ON DUPLICATE KEY UPDATE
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
				doc.title ?? null,
				doc.tagline ?? null,
				doc.category ?? null,
				doc.role ?? null,
				doc.contentMd || null,
				doc.highlights.length > 0 ? JSON.stringify(doc.highlights) : null,
				doc.contributionMeta ? JSON.stringify(doc.contributionMeta) : null,
				doc.testimonial ? JSON.stringify(doc.testimonial) : null,
			],
		);

		return { updated: true, syncMode: 'auto' };
	}, poolOverride);
}

// Sincroniza alt/caption traducidos de la galería haciendo match por source_repo_path normalizado.
export async function syncProjectMediaTranslationsFromPortfolioDoc(
	projectId: number,
	locale: Locale,
	galleryItems: readonly ParsedPortfolioGalleryItem[],
	poolOverride?: DbPoolLike,
): Promise<number> {
	if (galleryItems.length === 0) {
		return 0;
	}
	const safeLocale = normalizeLocale(locale, 'en');
	return withTransaction(async (conn) => {
		const [mediaRows] = await conn.query<RepoMediaPathRow[]>(
			`SELECT id, source_repo_path
			FROM project_media
			WHERE project_id = ? AND source_repo_path IS NOT NULL`,
			[projectId],
		);

		const mediaIdByPath = new Map<string, number>();
		for (const row of mediaRows) {
			const normalized = row.source_repo_path.trim().replace(/^\.\//, '');
			if (normalized) {
				mediaIdByPath.set(normalized, Number(row.id));
			}
		}

		let updatedCount = 0;
		for (const item of galleryItems) {
			const normalizedItemPath = item.path.trim().replace(/^\.\//, '');
			const mediaId = mediaIdByPath.get(normalizedItemPath);
			if (!mediaId) {
				continue;
			}
			await conn.query(
				`INSERT INTO project_media_translations (media_id, locale, alt_text, caption)
				VALUES (?, ?, ?, ?)
				ON DUPLICATE KEY UPDATE
					alt_text = VALUES(alt_text),
					caption = VALUES(caption)`,
				[mediaId, safeLocale, item.alt, item.caption],
			);
			updatedCount += 1;
		}
		return updatedCount;
	}, poolOverride);
}
