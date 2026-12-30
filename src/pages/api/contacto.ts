import type { APIRoute } from 'astro';
import {
	DEFAULT_LOCALE,
	detectLocaleFromPath,
	getDictionary,
	localizedPath,
	normalizeLocale,
	type Locale,
} from '../../i18n';
import {
	buildContactFlashCookieHeader,
	isSecureRequest,
	normalizeFlashTarget,
	type ContactFieldErrors,
	type ContactFlashState,
	type ContactFormValues,
	type ContactSemanticTarget,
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

function resolveRedirectLocation(target: ContactSemanticTarget, locale: Locale): string {
	if (target === 'thanks') {
		return localizedPath('thanks', locale);
	}
	if (target === 'quote') {
		return localizedPath('quote', locale);
	}
	return localizedPath('home', locale, { hash: 'contacto' });
}

function redirectWithFlash(
	target: ContactSemanticTarget,
	locale: Locale,
	state: Omit<ContactFlashState, 'target' | 'locale'>,
	isSecure: boolean,
): Response {
	return new Response(null, {
		status: 303,
		headers: {
			Location: resolveRedirectLocation(target, locale),
			'Cache-Control': 'no-store',
			'Set-Cookie': buildContactFlashCookieHeader(
				{
					...state,
					target,
					locale,
				},
				isSecure,
			),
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

function validateContactFields(
	values: ContactFormValues,
	rawChannel: string,
	locale: Locale,
): ContactFieldErrors {
	const msg = getDictionary(locale).contact.validation;
	const fieldErrors: ContactFieldErrors = {};

	if (values.name.length < 2) {
		fieldErrors.name = msg.nameMin;
	} else if (values.name.length > 120) {
		fieldErrors.name = msg.nameMax;
	}

	if (!ALLOWED_CHANNELS.has(rawChannel as ContactChannel)) {
		fieldErrors.contact_channel = msg.channelInvalid;
	}

	if (values.contact_info.length < 3) {
		fieldErrors.contact_info = msg.contactInfoMin;
	} else if (values.contact_info.length > 190) {
		fieldErrors.contact_info = msg.contactInfoMax;
	} else if (rawChannel === 'email' && !BASIC_EMAIL_RE.test(values.contact_info)) {
		fieldErrors.contact_info = msg.contactInfoEmail;
	} else if (
		(rawChannel === 'whatsapp' || rawChannel === 'phone') &&
		(values.contact_info.match(/\d/g) ?? []).length < 7
	) {
		fieldErrors.contact_info = msg.contactInfoPhone;
	}

	if (values.message.length < 5) {
		fieldErrors.message = msg.messageMin;
	} else if (values.message.length > 2500) {
		fieldErrors.message = msg.messageMax;
	}

	return fieldErrors;
}

// Procesa solicitudes de / /cotizar /en /en/quote con defensas anti-spam y PRG 303 localizado.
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
		return redirectWithFlash('home', DEFAULT_LOCALE, { errorCode: 'datos_invalidos' }, isSecure);
	}

	const rawReturnTo = formData.get('return_to')?.toString() ?? '';
	const rawFormSource = formData.get('form_source')?.toString() ?? '';
	const rawLocale = formData.get('locale')?.toString();
	const inferredLocale = rawReturnTo ? detectLocaleFromPath(rawReturnTo) : DEFAULT_LOCALE;
	const locale: Locale = rawLocale
		? normalizeLocale(rawLocale, inferredLocale)
		: inferredLocale;

	const sourceTarget = normalizeFlashTarget(rawFormSource);
	const sanitizedLegacy = sanitizeReturnPath(rawReturnTo);
	const returnTarget: ContactSemanticTarget =
		sourceTarget === 'quote' || sourceTarget === 'home'
			? sourceTarget
			: sanitizedLegacy === '/cotizar' || rawReturnTo === '/en/quote'
				? 'quote'
				: 'home';

	const honeypot = (formData.get('website_url')?.toString() ?? '').trim();
	if (honeypot.length > 0) {
		// Rechazo silencioso para bots que llenan el campo trampa accesible.
		return redirectWithFlash('thanks', locale, { sent: true }, isSecure);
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
			returnTarget,
			locale,
			{
				errorCode: 'tiempo_invalido',
				values: preservedValues,
			},
			isSecure,
		);
	}

	const fieldErrors = validateContactFields(preservedValues, rawChannel, locale);
	if (Object.keys(fieldErrors).length > 0) {
		return redirectWithFlash(
			returnTarget,
			locale,
			{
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
				returnTarget,
				locale,
				{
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
				locale,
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
				locale,
				projectTypes,
				message,
			},
			{
				timeoutMs: 3000,
				fetchImpl: deps.fetchImpl,
			},
		);

		return redirectWithFlash('thanks', locale, { sent: true, senderName: name }, isSecure);
	} catch (error) {
		const msg = error instanceof Error ? error.message : 'Error desconocido';
		console.error(`[api/contacto] Error procesando consulta: ${msg}`);
		return redirectWithFlash(
			returnTarget,
			locale,
			{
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
