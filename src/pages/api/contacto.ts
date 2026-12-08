import type { APIRoute } from 'astro';
import type { DbPoolLike } from '../../server/db';
import {
	countRecentInquiriesByIpHash,
	createContactInquiry,
	sendInquiryWebhookAlert,
	type ContactChannel,
} from '../../server/repositories/inquiries.repo';
import {
	extractClientIp,
	hashClientIp,
	sanitizeReturnPath,
	verifySignedFormToken,
} from '../../server/security';

const ALLOWED_CHANNELS = new Set<ContactChannel>(['whatsapp', 'phone', 'email']);
const BASIC_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ContactHandlerDeps {
	poolOverride?: DbPoolLike;
	fetchImpl?: typeof fetch;
	nowMs?: number;
}

function redirect303(location: string): Response {
	return new Response(null, {
		status: 303,
		headers: {
			Location: location,
			'Cache-Control': 'no-store',
		},
	});
}

function sanitizeProjectTypes(values: FormDataEntryValue[]): string[] {
	const result: string[] = [];
	const seen = new Set<string>();

	for (const entry of values) {
		if (typeof entry !== 'string') {
			continue;
		}
		const cleaned = entry.trim().slice(0, 100);
		if (cleaned && !seen.has(cleaned)) {
			seen.add(cleaned);
			result.push(cleaned);
			if (result.length >= 10) {
				break;
			}
		}
	}

	return result;
}

// Procesa solicitudes de / y /cotizar con defensas anti-spam, rate-limit en MySQL y PRG 303.
export async function processContactRequest(
	request: Request,
	clientAddress?: string,
	deps: ContactHandlerDeps = {},
): Promise<Response> {
	let formData: FormData;
	try {
		formData = await request.formData();
	} catch {
		return redirect303('/?error=datos_invalidos');
	}

	const returnTo = sanitizeReturnPath(formData.get('return_to')?.toString());
	const honeypot = (formData.get('website_url')?.toString() ?? '').trim();
	if (honeypot.length > 0) {
		// Rechazo silencioso para bots que llenan el campo trampa accesible.
		return redirect303(`${returnTo}?enviado=1`);
	}

	const formToken = formData.get('form_token')?.toString() ?? '';
	const tokenCheck = verifySignedFormToken(formToken, {
		minElapsedMs: 2500,
		nowMs: deps.nowMs,
	});
	if (!tokenCheck.valid) {
		return redirect303(`${returnTo}?error=tiempo_invalido`);
	}

	const name = (formData.get('name')?.toString() ?? '').trim();
	const rawChannel = (formData.get('contact_channel')?.toString() ?? '').trim();
	const contactInfo = (formData.get('contact_info')?.toString() ?? '').trim();
	const message = (formData.get('message')?.toString() ?? '').trim();
	const projectTypes = sanitizeProjectTypes(formData.getAll('project_types'));

	if (
		name.length < 2 ||
		name.length > 120 ||
		!ALLOWED_CHANNELS.has(rawChannel as ContactChannel) ||
		contactInfo.length < 3 ||
		contactInfo.length > 190 ||
		message.length < 5 ||
		message.length > 2500
	) {
		return redirect303(`${returnTo}?error=datos_invalidos`);
	}

	const contactChannel = rawChannel as ContactChannel;
	if (contactChannel === 'email' && !BASIC_EMAIL_RE.test(contactInfo)) {
		return redirect303(`${returnTo}?error=datos_invalidos`);
	}

	const ipHash = hashClientIp(extractClientIp(request, clientAddress));

	try {
		const recentCount = await countRecentInquiriesByIpHash(ipHash, 15, deps.poolOverride);
		if (recentCount >= 5) {
			return redirect303(`${returnTo}?error=limite_envios`);
		}

		const inquiryId = await createContactInquiry(
			{
				name,
				contactInfo,
				contactChannel,
				projectTypes,
				message,
				ipHash,
			},
			deps.poolOverride,
		);

		await sendInquiryWebhookAlert(
			{
				id: inquiryId,
				name,
				contactChannel,
				contactInfo,
				projectTypes,
				message,
			},
			{
				timeoutMs: 3000,
				fetchImpl: deps.fetchImpl,
			},
		);

		return redirect303(`${returnTo}?enviado=1`);
	} catch (error) {
		const msg = error instanceof Error ? error.message : 'Error desconocido';
		console.error(`[api/contacto] Error procesando consulta: ${msg}`);
		return redirect303(`${returnTo}?error=error_servidor`);
	}
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
	return processContactRequest(request, clientAddress);
};
