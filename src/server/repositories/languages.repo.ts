import type { RowDataPacket } from 'mysql2/promise';
import { query, type DbPoolLike } from '../db';

export interface LanguageStat {
	language: string;
	techSlug: string | null;
	colorHex: string | null;
	reposCount: number;
	totalActiveRepos: number;
	reposPct: number;
	totalBytes: number;
	bytesPct: number;
	lastUsedAt: Date | null;
	publishedProjectsCount: number;
}

interface LanguageStatRow extends RowDataPacket {
	language: string;
	tech_slug: string | null;
	color_hex: string | null;
	repos_count: number;
	total_active_repos: number;
	repos_pct: number;
	total_bytes: number;
	bytes_pct: number;
	last_used_at: Date | null;
	published_projects_count: number;
}

const LANGUAGE_STATS_CTE = `
WITH normalized_langs AS (
	SELECT
		COALESCE(t.slug, LOWER(rl.language)) AS group_key,
		COALESCE(t.name, rl.language) AS display_name,
		t.id AS technology_id,
		t.slug AS tech_slug,
		t.color_hex,
		rl.repository_id,
		rl.bytes,
		r.repo_pushed_at
	FROM repository_languages rl
	JOIN github_repositories r ON r.id = rl.repository_id
	LEFT JOIN technologies t ON t.id = rl.technology_id
	WHERE r.include_in_language_stats = TRUE
		AND r.is_archived = FALSE
		AND r.is_accessible = TRUE
		AND rl.is_hidden = FALSE
		AND rl.bytes > 0
),
lang_stats AS (
	SELECT
		group_key,
		MAX(display_name) AS language,
		MAX(technology_id) AS technology_id,
		MAX(tech_slug) AS tech_slug,
		MAX(color_hex) AS color_hex,
		COUNT(DISTINCT repository_id) AS repos_count,
		SUM(bytes) AS total_bytes,
		MAX(repo_pushed_at) AS last_used_at
	FROM normalized_langs
	GROUP BY group_key
),
repo_totals AS (
	SELECT COUNT(DISTINCT repository_id) AS total_active_repos
	FROM normalized_langs
),
published_counts AS (
	SELECT
		pt.technology_id,
		COUNT(DISTINCT p.id) AS published_projects_count
	FROM project_technologies pt
	JOIN projects p ON p.id = pt.project_id
	WHERE p.is_published = TRUE
	GROUP BY pt.technology_id
)
SELECT
	ls.language,
	ls.tech_slug,
	ls.color_hex,
	ls.repos_count,
	rt.total_active_repos,
	COALESCE(
		ROUND(ls.repos_count * 100.0 / NULLIF(rt.total_active_repos, 0), 1),
		0.0
	) AS repos_pct,
	ls.total_bytes,
	COALESCE(
		ROUND(ls.total_bytes * 100.0 / NULLIF(SUM(ls.total_bytes) OVER (), 0), 1),
		0.0
	) AS bytes_pct,
	ls.last_used_at,
	COALESCE(pc.published_projects_count, 0) AS published_projects_count
FROM lang_stats ls
CROSS JOIN repo_totals rt
LEFT JOIN published_counts pc ON pc.technology_id = ls.technology_id
ORDER BY ls.repos_count DESC, ls.total_bytes DESC
`;

// Calcula estadísticas reales de lenguajes usando la CTE normalizada v2.1 sin división por cero.
export async function getLanguageStats(poolOverride?: DbPoolLike): Promise<LanguageStat[]> {
	const rows = await query<LanguageStatRow[]>(LANGUAGE_STATS_CTE, [], poolOverride);

	return rows.map((row) => ({
		language: row.language,
		techSlug: row.tech_slug,
		colorHex: row.color_hex,
		reposCount: Number(row.repos_count),
		totalActiveRepos: Number(row.total_active_repos),
		reposPct: Number(row.repos_pct),
		totalBytes: Number(row.total_bytes),
		bytesPct: Number(row.bytes_pct),
		lastUsedAt: row.last_used_at,
		publishedProjectsCount: Number(row.published_projects_count),
	}));
}

// Degrada de forma segura ante fallos de conexión devolviendo una lista vacía.
export async function getLanguageStatsSafe(poolOverride?: DbPoolLike): Promise<LanguageStat[]> {
	try {
		return await getLanguageStats(poolOverride);
	} catch (error) {
		const message = error instanceof Error ? error.message : 'Error desconocido';
		console.warn(`[languages.repo] No se pudieron cargar estadísticas de lenguajes: ${message}`);
		return [];
	}
}
