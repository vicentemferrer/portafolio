import type { RowDataPacket } from 'mysql2/promise';
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from '../../i18n/config';
import { Database, type DbPoolLike } from '../db';
import { getServerEnv, isSafeHttpUrl } from '../security';

export type ContactChannel = 'whatsapp' | 'phone' | 'email' | 'other';

export interface CreateInquiryInput {
	name: string;
	contactInfo: string;
	contactChannel: ContactChannel;
	locale?: Locale;
	projectTypes: string[];
	message: string;
	ipHash: string;
}

export interface WebhookAlertPayload {
	id: number;
	name: string;
	contactChannel: ContactChannel;
	contactInfo: string;
	locale?: Locale;
	projectTypes: string[];
	message: string;
}

interface CountRow extends RowDataPacket {
	total: number;
}

// Cuenta consultas recientes por ip_hash para rate-limit persistente en MySQL.
export async function countRecentInquiriesByIpHash(
	ipHash: string,
	windowMinutes = 15,
	poolOverride?: DbPoolLike,
): Promise<number> {
	const safeWindow = Math.max(1, Math.min(1440, Math.trunc(windowMinutes)));
	const rows = await Database.getInstance().query<CountRow[]>(
		`SELECT COUNT(*) AS total
		FROM contact_inquiries
		WHERE ip_hash = ?
			AND created_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE)`,
		[ipHash, safeWindow],
		poolOverride,
	);
	return Number(rows[0]?.total ?? 0);
}

// Persiste una nueva consulta on-site usando parámetros vinculados.
export async function createContactInquiry(
	input: CreateInquiryInput,
	poolOverride?: DbPoolLike,
): Promise<number> {
	const safeLocale = normalizeLocale(input.locale, DEFAULT_LOCALE);
	const result = await Database.getInstance().execute(
		`INSERT INTO contact_inquiries (
			name, contact_info, contact_channel, locale, project_types_json, message, ip_hash
		)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		[
			input.name,
			input.contactInfo,
			input.contactChannel,
			safeLocale,
			input.projectTypes.length > 0 ? JSON.stringify(input.projectTypes) : null,
			input.message,
			input.ipHash,
		],
		poolOverride,
	);
	return Number(result.insertId);
}

// Envía alerta privada opcional por webhook con timeout <= 3000 ms sin bloquear ni romper el PRG 303.
export async function sendInquiryWebhookAlert(
	payload: WebhookAlertPayload,
	options: {
		webhookUrl?: string;
		webhookToken?: string;
		timeoutMs?: number;
		fetchImpl?: typeof fetch;
	} = {},
): Promise<{ sent: boolean; skipped?: boolean; error?: string }> {
	const webhookUrl = (options.webhookUrl ?? getServerEnv('INQUIRY_ALERT_WEBHOOK_URL') ?? '').trim();
	if (!webhookUrl || !isSafeHttpUrl(webhookUrl)) {
		return { sent: false, skipped: true };
	}

	const webhookToken = (
		options.webhookToken ??
		getServerEnv('INQUIRY_ALERT_WEBHOOK_TOKEN') ??
		''
	).trim();
	const timeoutMs = Math.max(250, Math.min(3000, Math.trunc(options.timeoutMs ?? 3000)));
	const fetchFn = options.fetchImpl ?? fetch;

	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
	};
	if (webhookToken) {
		headers.Authorization = `Bearer ${webhookToken}`;
	}

	try {
		const response = await fetchFn(webhookUrl, {
			method: 'POST',
			headers,
			body: JSON.stringify({
				event: 'new_contact_inquiry',
				inquiryId: payload.id,
				name: payload.name,
				contactChannel: payload.contactChannel,
				contactInfo: payload.contactInfo,
				locale: normalizeLocale(payload.locale, DEFAULT_LOCALE),
				projectTypes: payload.projectTypes,
				messagePreview: payload.message.slice(0, 240),
				receivedAt: new Date().toISOString(),
			}),
			signal: AbortSignal.timeout(timeoutMs),
		});

		if (!response.ok) {
			const msg = `HTTP ${response.status}`;
			console.warn(`[inquiries.repo] Webhook de alerta respondió ${msg}`);
			return { sent: false, error: msg };
		}

		return { sent: true };
	} catch (error) {
		const msg = error instanceof Error ? error.message : 'Error desconocido';
		console.warn(`[inquiries.repo] Error no bloqueante en webhook de alerta: ${msg}`);
		return { sent: false, error: msg };
	}
}

export type InquiryStatus = 'new' | 'replied' | 'quoted' | 'archived';

export interface ContactInquiryRecord {
	id: number;
	name: string;
	contactInfo: string;
	contactChannel: ContactChannel;
	locale: Locale;
	projectTypes: string[];
	message: string;
	status: InquiryStatus;
	adminNotes: string | null;
	createdAt: Date;
	updatedAt: Date;
}

interface InquiryRow extends RowDataPacket {
	id: number;
	name: string;
	contact_info: string;
	contact_channel: ContactChannel;
	locale?: string | null;
	project_types_json: unknown;
	message: string;
	status: InquiryStatus;
	admin_notes: string | null;
	created_at: Date;
	updated_at: Date;
}

const VALID_INQUIRY_STATUSES = new Set<InquiryStatus>([
	'new',
	'replied',
	'quoted',
	'archived',
]);

function parseProjectTypes(raw: unknown): string[] {
	let parsed = raw;
	if (typeof raw === 'string') {
		try {
			parsed = JSON.parse(raw);
		} catch {
			parsed = null;
		}
	}
	if (!Array.isArray(parsed)) {
		return [];
	}
	return parsed.filter((item): item is string => typeof item === 'string');
}

// Cuenta consultas nuevas (status = 'new') para el badge del menú administrativo.
export async function countNewInquiries(poolOverride?: DbPoolLike): Promise<number> {
	const rows = await Database.getInstance().query<CountRow[]>(
		"SELECT COUNT(*) AS total FROM contact_inquiries WHERE status = 'new'",
		[],
		poolOverride,
	);
	return Number(rows[0]?.total ?? 0);
}

// Lista consultas on-site ordenadas por prioridad de estado y fecha descendente.
export async function listContactInquiries(
	statusFilter: InquiryStatus | 'all' = 'all',
	poolOverride?: DbPoolLike,
): Promise<ContactInquiryRecord[]> {
	const hasFilter =
		statusFilter !== 'all' && VALID_INQUIRY_STATUSES.has(statusFilter as InquiryStatus);
	const sql = hasFilter
		? `SELECT id, name, contact_info, contact_channel, locale, project_types_json, message,
				status, admin_notes, created_at, updated_at
			FROM contact_inquiries
			WHERE status = ?
			ORDER BY created_at DESC`
		: `SELECT id, name, contact_info, contact_channel, locale, project_types_json, message,
				status, admin_notes, created_at, updated_at
			FROM contact_inquiries
			ORDER BY FIELD(status, 'new', 'replied', 'quoted', 'archived'), created_at DESC`;

	const rows = await Database.getInstance().query<InquiryRow[]>(
		sql,
		hasFilter ? [statusFilter] : [],
		poolOverride,
	);

	return rows.map((row) => ({
		id: Number(row.id),
		name: row.name,
		contactInfo: row.contact_info,
		contactChannel: row.contact_channel,
		locale: normalizeLocale(row.locale, DEFAULT_LOCALE),
		projectTypes: parseProjectTypes(row.project_types_json),
		message: row.message,
		status: row.status,
		adminNotes: row.admin_notes,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	}));
}

// Actualiza estado y notas internas de una consulta en /dashboard/inquiries.
export async function updateInquiryAdminFields(
	id: number,
	status: InquiryStatus,
	adminNotes: string | null,
	poolOverride?: DbPoolLike,
): Promise<void> {
	const safeStatus: InquiryStatus = VALID_INQUIRY_STATUSES.has(status) ? status : 'new';
	const cleanedNotes = adminNotes?.trim() ? adminNotes.trim().slice(0, 4000) : null;
	await Database.getInstance().execute(
		'UPDATE contact_inquiries SET status = ?, admin_notes = ? WHERE id = ?',
		[safeStatus, cleanedNotes, id],
		poolOverride,
	);
}
