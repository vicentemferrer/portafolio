import type {
	AdminProjectWriteInput,
	ContributionMeta,
	ProjectSourceType,
	ProjectStatus,
	ProjectSyncMode,
	ProjectTestimonial,
} from './repositories/projects.repo';
import { isSafeHttpUrl } from './security';

const SOURCE_TYPES = new Set<ProjectSourceType>(['github', 'contribution', 'manual']);
const SYNC_MODES = new Set<ProjectSyncMode>(['auto', 'manual_override']);
const STATUSES = new Set<ProjectStatus>([
	'production',
	'in_development',
	'completed',
	'archived',
]);

function normalizeOptionalSafeUrl(raw: string | undefined): string | null {
	const trimmed = (raw ?? '').trim();
	if (!trimmed) {
		return null;
	}
	return isSafeHttpUrl(trimmed) ? trimmed.slice(0, 500) : null;
}

// Parsea el formulario de creación/edición de proyectos manteniendo validación estricta de URLs y JSON.
export function parseAdminProjectFormData(formData: FormData): AdminProjectWriteInput {
	const rawSource = (formData.get('source_type')?.toString() ?? 'manual').trim();
	const rawSyncMode = (formData.get('sync_mode')?.toString() ?? 'manual_override').trim();
	const rawStatus = (formData.get('status')?.toString() ?? 'production').trim();

	const title = (formData.get('title')?.toString() ?? '').trim().slice(0, 180);
	const slug = (formData.get('slug')?.toString() ?? '').trim().toLowerCase().slice(0, 160);
	const tagline = (formData.get('tagline')?.toString() ?? '').trim().slice(0, 300);
	const category = (formData.get('category')?.toString() ?? '').trim().slice(0, 80);
	const role = (formData.get('role')?.toString() ?? '').trim().slice(0, 120);
	const clientNameRaw = (formData.get('client_name')?.toString() ?? '').trim().slice(0, 150);
	const contentMd = (formData.get('content_md')?.toString() ?? '').trim();

	if (!title || !slug || !tagline || !category || !role || !contentMd) {
		throw new Error(
			'Completa título, slug, bajada, categoría, rol y descripción técnica del proyecto.',
		);
	}

	const highlights = (formData.get('highlights_text')?.toString() ?? '')
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0)
		.slice(0, 12);

	const quote = (formData.get('testimonial_quote')?.toString() ?? '').trim();
	const author = (formData.get('testimonial_author')?.toString() ?? '').trim();
	const authorRole = (formData.get('testimonial_role')?.toString() ?? '').trim();
	const testimonial: ProjectTestimonial | null =
		quote && author
			? { quote, author, ...(authorRole ? { role: authorRole } : {}) }
			: null;

	const contribSummary = (formData.get('contribution_summary')?.toString() ?? '').trim();
	const contribRoleDetail = (formData.get('contribution_role_detail')?.toString() ?? '').trim();
	const contribTeam = (formData.get('contribution_team')?.toString() ?? '').trim();
	const contribBullets = (formData.get('contribution_bullets')?.toString() ?? '')
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0)
		.slice(0, 12);

	const sourceType: ProjectSourceType = SOURCE_TYPES.has(rawSource as ProjectSourceType)
		? (rawSource as ProjectSourceType)
		: 'manual';

	let contributionMeta: ContributionMeta | null = null;
	if (
		sourceType === 'contribution' &&
		(contribSummary || contribRoleDetail || contribTeam || contribBullets.length > 0)
	) {
		contributionMeta = {
			...(contribSummary ? { summary: contribSummary } : {}),
			...(contribRoleDetail ? { roleDetail: contribRoleDetail } : {}),
			...(contribTeam ? { teamContext: contribTeam } : {}),
			...(contribBullets.length > 0 ? { contributions: contribBullets } : {}),
		};
	}

	const parsedOrder = Number.parseInt(
		formData.get('display_order')?.toString() ?? '100',
		10,
	);
	const displayOrder = Number.isInteger(parsedOrder) ? parsedOrder : 100;

	const technologyIds = formData
		.getAll('technology_ids')
		.map((entry) => Number.parseInt(entry.toString(), 10))
		.filter((id) => Number.isInteger(id) && id > 0);

	return {
		sourceType,
		syncMode: SYNC_MODES.has(rawSyncMode as ProjectSyncMode)
			? (rawSyncMode as ProjectSyncMode)
			: 'manual_override',
		slug,
		title,
		tagline,
		category,
		status: STATUSES.has(rawStatus as ProjectStatus)
			? (rawStatus as ProjectStatus)
			: 'production',
		role,
		clientName: clientNameRaw || null,
		contentMd,
		highlights,
		contributionMeta,
		testimonial,
		liveUrl: normalizeOptionalSafeUrl(formData.get('live_url')?.toString()),
		repoUrl: normalizeOptionalSafeUrl(formData.get('repo_url')?.toString()),
		showRepoLink: formData.get('show_repo_link') === '1',
		isPublished: formData.get('is_published') === '1',
		isFeatured: formData.get('is_featured') === '1',
		displayOrder,
		technologyIds,
	};
}
