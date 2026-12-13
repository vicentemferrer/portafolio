import type { APIRoute } from 'astro';
import {
	buildContactFlashCookieHeader,
	isSecureRequest,
	type ContactFieldErrors,
	type ContactFlashState,
	type ContactFlashTarget,
	type ContactFormValues,
} from '../../server/contact-flash';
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

function cleanRedirectPath(target: ContactFlashTarget): string {
	if (target === '/gracias') {
		return '/gracias';
	}
	return target === '/' ? '/#contacto' : '/cotizar';
}

function redirectWithFlash(
	target: ContactFlashTarget,
	state: ContactFlashState,
	isSecure: boolean,
): Response {
	return new Response(null, {
		status: 303,
		headers: {
			Location: cleanRedirectPath(target),
			'Cache-Control': 'no-store',
			'Set-Cookie': buildContactFlashCookieHeader(state, isSecure),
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

function validateContactFields(values: ContactFormValues, rawChannel: string): ContactFieldErrors {
	const fieldErrors: ContactFieldErrors = {};

	if (values.name.length < 2) {
		fieldErrors.name = 'Ingresa tu nombre completo (al menos 2 caracteres).';
	} else if (values.name.length > 120) {
		fieldErrors.name = 'El nombre no puede superar los 120 caracteres.';
	}

	if (!ALLOWED_CHANNELS.has(rawChannel as ContactChannel)) {
		fieldErrors.contact_channel = 'Selecciona un canal de contacto válido.';
	}

	if (values.contact_info.length < 3) {
		fieldErrors.contact_info =
			'Ingresa tu teléfono, WhatsApp o correo (al menos 3 caracteres).';
	} else if (values.contact_info.length > 190) {
		fieldErrors.contact_info = 'El dato de contacto no puede superar los 190 caracteres.';
	} else if (rawChannel === 'email' && !BASIC_EMAIL_RE.test(values.contact_info)) {
		fieldErrors.contact_info =
			'Elegiste correo electrónico: ingresa una dirección válida (ej: nombre@correo.cl).';
	} else if (
		(rawChannel === 'whatsapp' || rawChannel === 'phone') &&
		(values.contact_info.match(/\d/g) ?? []).length < 7
	) {
		fieldErrors.contact_info =
			'Ingresa un número válido de teléfono o WhatsApp (al menos 7 dígitos).';
	}

	if (values.message.length < 5) {
		fieldErrors.message = 'Cuéntame brevemente qué necesitas (mínimo 5 caracteres).';
	} else if (values.message.length > 2500) {
		fieldErrors.message = 'El mensaje no puede superar los 2.500 caracteres.';
	}

	return fieldErrors;
}

// Procesa solicitudes de / y /cotizar con defensas anti-spam, validación por campo y PRG limpio sin querystring.
export async function processContactRequest(
	request: Request,
	clientAddress?: string,
	deps: ContactHandlerDeps = {},
): Promise<Response> {
	const isSecure = isSecureRequest(request);

	let formData: FormData;
	try {
		formData = await request.formData();
	} catch {
		return redirectWithFlash('/', { target: '/', errorCode: 'datos_invalidos' }, isSecure);
	}

	const sanitizedReturn = sanitizeReturnPath(formData.get('return_to')?.toString());
	const returnTo: '/' | '/cotizar' = sanitizedReturn === '/cotizar' ? '/cotizar' : '/';

	const honeypot = (formData.get('website_url')?.toString() ?? '').trim();
	if (honeypot.length > 0) {
		// Rechazo silencioso para bots que llenan el campo trampa accesible.
		return redirectWithFlash('/gracias', { target: '/gracias', sent: true }, isSecure);
	}

	const name = (formData.get('name')?.toString() ?? '').trim();
	const rawChannel = (formData.get('contact_channel')?.toString() ?? '').trim();
	const contactInfo = (formData.get('contact_info')?.toString() ?? '').trim();
	const message = (formData.get('message')?.toString() ?? '').trim();
	const projectTypes = sanitizeProjectTypes(formData.getAll('project_types'));

	const safeChannel: ContactChannel = ALLOWED_CHANNELS.has(rawChannel as ContactChannel)
		? (rawChannel as ContactChannel)
		: 'whatsapp';

	const preservedValues: ContactFormValues = {
		name,
		contact_channel: safeChannel,
		contact_info: contactInfo,
		message,
		project_types: projectTypes,
	};

	const formToken = formData.get('form_token')?.toString() ?? '';
	const tokenCheck = verifySignedFormToken(formToken, {
		minElapsedMs: 2500,
		nowMs: deps.nowMs,
	});
	if (!tokenCheck.valid) {
		return redirectWithFlash(
			returnTo,
			{
				target: returnTo,
				errorCode: 'tiempo_invalido',
				values: preservedValues,
			},
			isSecure,
		);
	}

	const fieldErrors = validateContactFields(preservedValues, rawChannel);
	if (Object.keys(fieldErrors).length > 0) {
		return redirectWithFlash(
			returnTo,
			{
				target: returnTo,
				errorCode: 'datos_invalidos',
				fieldErrors,
				values: preservedValues,
			},
			isSecure,
		);
	}

	const contactChannel = rawChannel as ContactChannel;
	const ipHash = hashClientIp(extractClientIp(request, clientAddress));

	try {
		const recentCount = await countRecentInquiriesByIpHash(ipHash, 15, deps.poolOverride);
		if (recentCount >= 5) {
			return redirectWithFlash(
				returnTo,
				{
					target: returnTo,
					errorCode: 'limite_envios',
					values: preservedValues,
				},
				isSecure,
			);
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

		return redirectWithFlash(
			'/gracias',
			{ target: '/gracias', sent: true, senderName: name },
			isSecure,
		);
	} catch (error) {
		const msg = error instanceof Error ? error.message : 'Error desconocido';
		console.error(`[api/contacto] Error procesando consulta: ${msg}`);
		return redirectWithFlash(
			returnTo,
			{
				target: returnTo,
				errorCode: 'error_servidor',
				values: preservedValues,
			},
			isSecure,
		);
	}
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
	return processContactRequest(request, clientAddress);
};
