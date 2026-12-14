import type { RowDataPacket } from 'mysql2/promise';
import { Database, type DbPoolLike } from '../db';
import type { ProjectTechnologyItem, TechnologyKind } from './projects.repo';

export interface RepositoryLanguageSummary {
	language: string;
	technologyId: number | null;
	technologyName: string | null;
	reposCount: number;
	totalBytes: number;
	isHidden: boolean;
}

interface TechnologyRow extends RowDataPacket {
	id: number;
	name: string;
	slug: string;
	kind: TechnologyKind;
	color_hex: string | null;
}

interface RepoLanguageSummaryRow extends RowDataPacket {
	language: string;
	technology_id: number | null;
	technology_name: string | null;
	repos_count: number;
	total_bytes: number;
	is_hidden: number | boolean;
}

const VALID_KINDS = new Set<TechnologyKind>([
	'language',
	'framework',
	'database',
	'tool',
	'platform',
]);

// Lista todas las tecnologías normalizadas para formularios de proyectos y catálogo admin.
export async function listAllTechnologies(
	poolOverride?: DbPoolLike,
): Promise<ProjectTechnologyItem[]> {
	const rows = await Database.getInstance().query<TechnologyRow[]>(
		`SELECT id, name, slug, kind, color_hex
		FROM technologies
		ORDER BY kind ASC, name ASC`,
		[],
		poolOverride,
	);

	return rows.map((row) => ({
		id: Number(row.id),
		name: row.name,
		slug: row.slug,
		kind: row.kind,
		colorHex: row.color_hex,
	}));
}

// Crea o actualiza una tecnología normalizando su slug y color hexagonal opcional.
export async function upsertTechnology(
	input: {
		id?: number;
		name: string;
		slug: string;
		kind: TechnologyKind;
		colorHex?: string | null;
	},
	poolOverride?: DbPoolLike,
): Promise<void> {
	const name = input.name.trim().slice(0, 80);
	const slug = input.slug
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 80);
	const kind: TechnologyKind = VALID_KINDS.has(input.kind) ? input.kind : 'tool';
	const rawColor = (input.colorHex ?? '').trim();
	const colorHex = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor.toUpperCase() : null;

	if (!name || !slug) {
		throw new Error('El nombre y slug de la tecnología son obligatorios.');
	}

	const db = Database.getInstance();
	let techId = input.id && input.id > 0 ? input.id : 0;

	if (techId > 0) {
		await db.execute(
			`UPDATE technologies
			SET name = ?, slug = ?, kind = ?, color_hex = ?
			WHERE id = ?`,
			[name, slug, kind, colorHex, techId],
			poolOverride,
		);
	} else {
		await db.execute(
			`INSERT INTO technologies (name, slug, kind, color_hex)
			VALUES (?, ?, ?, ?)
			ON DUPLICATE KEY UPDATE
				name = VALUES(name),
				kind = VALUES(kind),
				color_hex = VALUES(color_hex)`,
			[name, slug, kind, colorHex],
			poolOverride,
		);

		const idRows = await db.query<(RowDataPacket & { id: number })[]>(
			'SELECT id FROM technologies WHERE slug = ? OR LOWER(name) = LOWER(?) LIMIT 1',
			[slug, name],
			poolOverride,
		);
		techId = idRows[0]?.id ? Number(idRows[0].id) : 0;
	}

	if (techId > 0) {
		// Vincula retroactivamente lenguajes ya detectados sin obligar a re-sincronizar.
		await db.execute(
			`UPDATE repository_languages
			SET technology_id = ?
			WHERE technology_id IS NULL
				AND (LOWER(language) = LOWER(?) OR LOWER(language) = LOWER(?))`,
			[techId, name, slug],
			poolOverride,
		);
	}
}

// Elimina una tecnología del catálogo (CASCADE en project_technologies, SET NULL en repository_languages).
export async function deleteTechnology(
	id: number,
	poolOverride?: DbPoolLike,
): Promise<boolean> {
	if (!Number.isInteger(id) || id <= 0) {
		return false;
	}
	const res = await Database.getInstance().execute(
		'DELETE FROM technologies WHERE id = ?',
		[id],
		poolOverride,
	);
	return Number(res.affectedRows ?? 0) > 0;
}

// Resume lenguajes detectados solo en repositorios activos e incluidos en métricas (/sobre-mi).
export async function listRepositoryLanguagesSummary(
	poolOverride?: DbPoolLike,
): Promise<RepositoryLanguageSummary[]> {
	const rows = await Database.getInstance().query<RepoLanguageSummaryRow[]>(
		`SELECT
			rl.language,
			MAX(rl.technology_id) AS technology_id,
			MAX(t.name) AS technology_name,
			COUNT(DISTINCT rl.repository_id) AS repos_count,
			SUM(rl.bytes) AS total_bytes,
			MAX(rl.is_hidden) AS is_hidden
		FROM repository_languages rl
		JOIN github_repositories r ON r.id = rl.repository_id
		LEFT JOIN technologies t ON t.id = rl.technology_id
		WHERE r.include_in_language_stats = TRUE
			AND r.is_archived = FALSE
			AND r.is_accessible = TRUE
			AND rl.bytes > 0
		GROUP BY rl.language
		ORDER BY total_bytes DESC, rl.language ASC`,
		[],
		poolOverride,
	);

	return rows.map((row) => ({
		language: row.language,
		technologyId: row.technology_id ? Number(row.technology_id) : null,
		technologyName: row.technology_name,
		reposCount: Number(row.repos_count),
		totalBytes: Number(row.total_bytes),
		isHidden: Boolean(row.is_hidden),
	}));
}

// Activa o desactiva la ocultación pública de un lenguaje en /sobre-mi.
export async function setLanguageHidden(
	languageName: string,
	isHidden: boolean,
	poolOverride?: DbPoolLike,
): Promise<void> {
	const language = languageName.trim();
	if (!language) {
		return;
	}
	await Database.getInstance().execute(
		'UPDATE repository_languages SET is_hidden = ? WHERE language = ?',
		[isHidden, language],
		poolOverride,
	);
}
