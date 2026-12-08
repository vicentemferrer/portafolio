import type { RowDataPacket } from 'mysql2/promise';
import { Database, type DbPoolLike } from '../db';
import { getServerEnv, isSafeHttpUrl } from '../security';

export type ContactChannel = 'whatsapp' | 'phone' | 'email' | 'other';

export interface CreateInquiryInput {
	name: string;
	contactInfo: string;
	contactChannel: ContactChannel;
	projectTypes: string[];
	message: string;
	ipHash: string;
}

export interface WebhookAlertPayload {
	id: number;
	name: string;
	contactChannel: ContactChannel;
	contactInfo: string;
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
	const result = await Database.getInstance().execute(
		`INSERT INTO contact_inquiries (
			name, contact_info, contact_channel, project_types_json, message, ip_hash
		)
		VALUES (?, ?, ?, ?, ?, ?)`,
		[
			input.name,
			input.contactInfo,
			input.contactChannel,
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
