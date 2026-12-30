import crypto from 'node:crypto';
import { DEFAULT_LOCALE, isLocale, type Locale } from '../i18n/config';
import { parseCookieHeader } from './auth';
import type { ContactChannel } from './repositories/inquiries.repo';
import { getServerEnv } from './security';

export const CONTACT_FLASH_COOKIE_NAME = 'vf_contact_flash';

export type ContactErrorCode =
	| 'datos_invalidos'
	| 'tiempo_invalido'
	| 'limite_envios'
	| 'error_servidor';

export interface ContactFieldErrors {
	name?: string;
	contact_channel?: string;
	contact_info?: string;
	message?: string;
}

export interface ContactFormValues {
	name: string;
	contact_channel: ContactChannel;
	contact_info: string;
	message: string;
	project_types: string[];
}

export type ContactSemanticTarget = 'home' | 'quote' | 'thanks';
export type LegacyContactFlashTarget = '/' | '/cotizar' | '/gracias';
export type ContactFlashTarget = ContactSemanticTarget | LegacyContactFlashTarget;

export interface ContactFlashState {
	target: ContactSemanticTarget | LegacyContactFlashTarget;
	locale?: Locale;
	sent?: boolean;
	senderName?: string;
	errorCode?: ContactErrorCode;
	fieldErrors?: ContactFieldErrors;
	values?: ContactFormValues;
}

export function normalizeFlashTarget(raw: unknown): ContactSemanticTarget | null {
	if (raw === 'home' || raw === '/') {
		return 'home';
	}
	if (raw === 'quote' || raw === '/cotizar' || raw === '/en/quote') {
		return 'quote';
	}
	if (raw === 'thanks' || raw === '/gracias' || raw === '/en/thanks') {
		return 'thanks';
	}
	return null;
}

const FLASH_TOKEN_RE = /^([A-Za-z0-9_-]+)\.([a-f0-9]{64})$/;
const ALLOWED_CHANNELS = new Set<ContactChannel>(['whatsapp', 'phone', 'email']);
const ALLOWED_ERROR_CODES = new Set<ContactErrorCode>([
	'datos_invalidos',
	'tiempo_invalido',
	'limite_envios',
	'error_servidor',
]);

function getFlashSecret(): string {
	const explicit = getServerEnv('CONTACT_FORM_SECRET') || getServerEnv('SESSION_SECRET');
	if (explicit && explicit.trim().length > 0) {
		return explicit;
	}
	if (process.env.NODE_ENV === 'production') {
		throw new Error('CONTACT_FORM_SECRET es obligatorio en producción.');
	}
	return 'dev-contact-secret-change-in-production';
}

function timingSafeEqualHex(aHex: string, bHex: string): boolean {
	if (aHex.length !== bHex.length || aHex.length === 0) {
		return false;
	}
	const bufA = Buffer.from(aHex, 'utf8');
	const bufB = Buffer.from(bHex, 'utf8');
	if (bufA.length !== bufB.length) {
		return false;
	}
	return crypto.timingSafeEqual(bufA, bufB);
}

export function isSecureRequest(request: Request): boolean {
	const forwardedProto = request.headers
		.get('x-forwarded-proto')
		?.split(',')[0]
		?.trim()
		.toLowerCase();
	return request.url.startsWith('https://') || forwardedProto === 'https';
}

function normalizeValuesForCookie(values?: ContactFormValues): ContactFormValues | undefined {
	if (!values) {
		return undefined;
	}
	const safeChannel: ContactChannel = ALLOWED_CHANNELS.has(values.contact_channel)
		? values.contact_channel
		: 'whatsapp';

	return {
		name: values.name.slice(0, 120),
		contact_channel: safeChannel,
		contact_info: values.contact_info.slice(0, 190),
		message: values.message.slice(0, 1800),
		project_types: values.project_types.slice(0, 10).map((item) => item.slice(0, 100)),
	};
}

// Serializa y firma estado flash efímero (claves semánticas + locale, sin query params en URL).
export function buildContactFlashCookieHeader(state: ContactFlashState, isSecure: boolean): string {
	const safeTarget: ContactSemanticTarget = normalizeFlashTarget(state.target) ?? 'home';
	const safeLocale: Locale = isLocale(state.locale) ? state.locale : DEFAULT_LOCALE;
	const cleanSenderName = state.senderName?.trim().slice(0, 120);

	const payload: ContactFlashState = {
		target: safeTarget,
		locale: safeLocale,
		sent: Boolean(state.sent) || undefined,
		senderName: cleanSenderName ? cleanSenderName : undefined,
		errorCode: state.errorCode,
		fieldErrors:
			state.fieldErrors && Object.keys(state.fieldErrors).length > 0
				? state.fieldErrors
				: undefined,
		values: normalizeValuesForCookie(state.values),
	};

	const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
	const sig = crypto.createHmac('sha256', getFlashSecret()).update(encoded).digest('hex');

	const parts = [
		`${CONTACT_FLASH_COOKIE_NAME}=${encoded}.${sig}`,
		'Path=/',
		'HttpOnly',
		'SameSite=Lax',
		'Max-Age=60',
	];
	if (isSecure) {
		parts.push('Secure');
	}
	return parts.join('; ');
}

export function clearContactFlashCookieHeader(isSecure: boolean): string {
	const parts = [
		`${CONTACT_FLASH_COOKIE_NAME}=`,
		'Path=/',
		'HttpOnly',
		'SameSite=Lax',
		'Max-Age=0',
	];
	if (isSecure) {
		parts.push('Secure');
	}
	return parts.join('; ');
}

function sanitizeParsedFieldErrors(raw: unknown): ContactFieldErrors | undefined {
	if (!raw || typeof raw !== 'object') {
		return undefined;
	}
	const obj = raw as Record<string, unknown>;
	const cleaned: ContactFieldErrors = {};
	for (const key of ['name', 'contact_channel', 'contact_info', 'message'] as const) {
		if (typeof obj[key] === 'string' && obj[key].trim().length > 0) {
			cleaned[key] = obj[key].slice(0, 220);
		}
	}
	return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

function sanitizeParsedValues(raw: unknown): ContactFormValues | undefined {
	if (!raw || typeof raw !== 'object') {
		return undefined;
	}
	const obj = raw as Record<string, unknown>;
	const rawChannel = typeof obj.contact_channel === 'string' ? obj.contact_channel : 'whatsapp';
	const contact_channel: ContactChannel = ALLOWED_CHANNELS.has(rawChannel as ContactChannel)
		? (rawChannel as ContactChannel)
		: 'whatsapp';

	const project_types = Array.isArray(obj.project_types)
		? obj.project_types
				.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
				.slice(0, 10)
		: [];

	return {
		name: typeof obj.name === 'string' ? obj.name.slice(0, 120) : '',
		contact_channel,
		contact_info: typeof obj.contact_info === 'string' ? obj.contact_info.slice(0, 190) : '',
		message: typeof obj.message === 'string' ? obj.message.slice(0, 1800) : '',
		project_types,
	};
}

// Verifica firma HMAC-SHA256 de la cookie flash y retorna estado tipado para la vista y locale destino.
export function parseContactFlashFromCookieHeader(
	cookieHeader: string | null,
	expectedTarget?: ContactFlashTarget,
	expectedLocale?: Locale,
): ContactFlashState | null {
	const rawToken = parseCookieHeader(cookieHeader, CONTACT_FLASH_COOKIE_NAME);
	if (!rawToken) {
		return null;
	}
	const match = FLASH_TOKEN_RE.exec(rawToken.trim());
	if (!match) {
		return null;
	}

	const [, encoded, providedSig] = match;
	const expectedSig = crypto
		.createHmac('sha256', getFlashSecret())
		.update(encoded)
		.digest('hex');

	if (!timingSafeEqualHex(expectedSig, providedSig)) {
		return null;
	}

	try {
		const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Record<
			string,
			unknown
		>;
		const parsedTarget = normalizeFlashTarget(parsed.target);
		if (!parsedTarget) {
			return null;
		}
		const normalizedExpected = expectedTarget ? normalizeFlashTarget(expectedTarget) : null;
		if (normalizedExpected && parsedTarget !== normalizedExpected) {
			return null;
		}

		const parsedLocale: Locale = isLocale(parsed.locale) ? parsed.locale : DEFAULT_LOCALE;
		if (expectedLocale && parsedLocale !== expectedLocale) {
			return null;
		}

		const errorCode =
			typeof parsed.errorCode === 'string' &&
			ALLOWED_ERROR_CODES.has(parsed.errorCode as ContactErrorCode)
				? (parsed.errorCode as ContactErrorCode)
				: undefined;

		const senderName =
			typeof parsed.senderName === 'string' && parsed.senderName.trim().length > 0
				? parsed.senderName.trim().slice(0, 120)
				: undefined;

		return {
			target: parsedTarget,
			locale: parsedLocale,
			sent: parsed.sent === true,
			senderName,
			errorCode,
			fieldErrors: sanitizeParsedFieldErrors(parsed.fieldErrors),
			values: sanitizeParsedValues(parsed.values),
		};
	} catch {
		return null;
	}
}

// Lee y limpia la cookie flash en la cabecera de respuesta del endpoint/página SSR.
export function consumeContactFlash(
	request: Request,
	responseHeaders: Headers,
	expectedTarget: ContactFlashTarget,
	expectedLocale?: Locale,
): ContactFlashState | null {
	const flash = parseContactFlashFromCookieHeader(
		request.headers.get('cookie'),
		expectedTarget,
		expectedLocale,
	);
	if (flash) {
		responseHeaders.append('Set-Cookie', clearContactFlashCookieHeader(isSecureRequest(request)));
		responseHeaders.set('Cache-Control', 'no-store');
	}
	return flash;
}
