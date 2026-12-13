import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { DbPoolLike } from './db';
import {
	countRecentFailedLoginAttempts,
	findAdminById,
} from './repositories/admin-users.repo';
import { getServerEnv } from './security';

export const SESSION_COOKIE_NAME = 'portfolio_admin_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 12;
export const MAX_LOGIN_FAILURES = 5;
export const LOGIN_WINDOW_MINUTES = 15;

export interface AuthenticatedAdminSession {
	user: {
		id: number;
		email: string;
	};
	csrfToken: string;
}

interface SessionPayload {
	uid: number;
	exp: number;
	fp: string;
}

const SESSION_TOKEN_RE = /^([A-Za-z0-9_-]+)\.([a-f0-9]{64})$/;

function getSessionSecret(): string {
	const secret = getServerEnv('SESSION_SECRET');
	if (secret && secret.trim().length > 0) {
		return secret;
	}
	if (process.env.NODE_ENV === 'production') {
		throw new Error('SESSION_SECRET es obligatorio en producción.');
	}
	return 'dev-session-secret-local';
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

const BCRYPT_ROUNDS = 12;
const BCRYPT_MAX_BYTES = 72;
const BCRYPT_HASH_RE = /^\$2[aby]\$(?:0[4-9]|[12]\d|3[01])\$[./A-Za-z0-9]{53}$/;

// Hashea una contraseña con bcryptjs (coste 12, límite de 72 bytes UTF-8).
export async function hashPassword(plain: string): Promise<string> {
	if (Buffer.byteLength(plain, 'utf8') > BCRYPT_MAX_BYTES) {
		throw new Error('La contraseña no puede superar los 72 bytes.');
	}
	return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

// Verifica contraseña contra hash bcrypt capturando hashes corruptos de forma segura.
export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
	if (
		!hash ||
		!plain ||
		!BCRYPT_HASH_RE.test(hash) ||
		Buffer.byteLength(plain, 'utf8') > BCRYPT_MAX_BYTES
	) {
		return false;
	}
	try {
		return await bcrypt.compare(plain, hash);
	} catch {
		return false;
	}
}

// Huella parcial de password_hash para invalidar cookies antiguas si se rota la contraseña.
export function computePasswordFingerprint(passwordHash: string): string {
	return crypto
		.createHmac('sha256', getSessionSecret())
		.update(`pwfp:${passwordHash}`)
		.digest('hex')
		.slice(0, 16);
}

function signPayload(payloadB64: string): string {
	return crypto
		.createHmac('sha256', getSessionSecret())
		.update(payloadB64)
		.digest('hex');
}

// Crea una cookie de sesión firmada con HMAC-SHA256 sin guardar estado en memoria de Node.
export function createSessionToken(
	user: { id: number; passwordHash: string },
	nowMs = Date.now(),
): { token: string; signature: string } {
	const payload: SessionPayload = {
		uid: user.id,
		exp: Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS,
		fp: computePasswordFingerprint(user.passwordHash),
	};
	const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
	const signature = signPayload(payloadB64);
	return {
		token: `${payloadB64}.${signature}`,
		signature,
	};
}

// Verifica firma HMAC-SHA256 y expiración de un token de sesión.
export function verifySessionToken(
	token: string,
	nowMs = Date.now(),
): { valid: true; uid: number; fp: string; signature: string } | { valid: false } {
	const match = SESSION_TOKEN_RE.exec((token ?? '').trim());
	if (!match) {
		return { valid: false };
	}

	const payloadB64 = match[1];
	const providedSig = match[2];
	const expectedSig = signPayload(payloadB64);

	if (!timingSafeEqualHex(providedSig, expectedSig)) {
		return { valid: false };
	}

	try {
		const rawJson = Buffer.from(payloadB64, 'base64url').toString('utf8');
		const parsed = JSON.parse(rawJson) as Partial<SessionPayload>;
		if (
			typeof parsed.uid !== 'number' ||
			!Number.isInteger(parsed.uid) ||
			parsed.uid <= 0 ||
			typeof parsed.exp !== 'number' ||
			typeof parsed.fp !== 'string' ||
			parsed.fp.length !== 16
		) {
			return { valid: false };
		}
		if (parsed.exp <= Math.floor(nowMs / 1000)) {
			return { valid: false };
		}
		return {
			valid: true,
			uid: parsed.uid,
			fp: parsed.fp,
			signature: providedSig,
		};
	} catch {
		return { valid: false };
	}
}

// Genera token CSRF vinculado criptográficamente a la sesión activa.
export function createCsrfToken(sessionSignature: string): string {
	return crypto
		.createHmac('sha256', getSessionSecret())
		.update(`csrf:${sessionSignature}`)
		.digest('hex');
}

// Valida token CSRF enviado en formulario o cabecera usando comparación constante.
export function verifyCsrfToken(expectedCsrfToken: string, providedToken: string): boolean {
	if (!expectedCsrfToken || !providedToken) {
		return false;
	}
	return timingSafeEqualHex(expectedCsrfToken, providedToken.trim());
}

// Resuelve la sesión administrativa desde cookie verificando que la huella de password_hash siga vigente.
export async function resolveAdminSessionFromCookie(
	cookieValue: string | undefined,
	poolOverride?: DbPoolLike,
	nowMs = Date.now(),
): Promise<AuthenticatedAdminSession | null> {
	if (!cookieValue) {
		return null;
	}

	const parsed = verifySessionToken(cookieValue, nowMs);
	if (!parsed.valid) {
		return null;
	}

	const admin = await findAdminById(parsed.uid, poolOverride);
	if (!admin) {
		return null;
	}

	const currentFp = computePasswordFingerprint(admin.passwordHash);
	if (!timingSafeEqualHex(parsed.fp, currentFp)) {
		return null;
	}

	return {
		user: {
			id: admin.id,
			email: admin.email,
		},
		csrfToken: createCsrfToken(parsed.signature),
	};
}

// Extrae el valor de una cookie específica desde la cabecera Cookie HTTP.
export function parseCookieHeader(
	cookieHeader: string | null,
	cookieName: string,
): string | undefined {
	if (!cookieHeader) {
		return undefined;
	}
	const pairs = cookieHeader.split(';');
	for (const pair of pairs) {
		const eqIdx = pair.indexOf('=');
		if (eqIdx === -1) {
			continue;
		}
		const name = pair.slice(0, eqIdx).trim();
		if (name === cookieName) {
			try {
				return decodeURIComponent(pair.slice(eqIdx + 1).trim());
			} catch {
				return pair.slice(eqIdx + 1).trim();
			}
		}
	}
	return undefined;
}

export function buildSessionCookieHeader(token: string, isSecure: boolean): string {
	const parts = [
		`${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
		'HttpOnly',
		'Path=/',
		'SameSite=Lax',
		`Max-Age=${SESSION_TTL_SECONDS}`,
	];
	if (isSecure) {
		parts.push('Secure');
	}
	return parts.join('; ');
}

export function buildClearSessionCookieHeader(isSecure: boolean): string {
	const parts = [
		`${SESSION_COOKIE_NAME}=`,
		'HttpOnly',
		'Path=/',
		'SameSite=Lax',
		'Max-Age=0',
	];
	if (isSecure) {
		parts.push('Secure');
	}
	return parts.join('; ');
}

// Verifica Origin, Referer y Sec-Fetch-Site contra el origen actual del servidor para mitigar CSRF cross-origin.
export function verifySameOrigin(request: Request, url: URL): boolean {
	const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
	if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
		return false;
	}

	const allowedOrigins = new Set<string>([url.origin]);
	const hostHeader = request.headers.get('host')?.trim();
	const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
	if (hostHeader) {
		allowedOrigins.add(`${url.protocol}//${hostHeader}`);
		if (forwardedProto === 'https' || forwardedProto === 'http') {
			allowedOrigins.add(`${forwardedProto}://${hostHeader}`);
		}
	}
	const configuredSiteUrl = getServerEnv('SITE_URL')?.trim();
	if (configuredSiteUrl) {
		try {
			allowedOrigins.add(new URL(configuredSiteUrl).origin);
		} catch {
			// Ignorar SITE_URL malformado.
		}
	}

	const originHeader = request.headers.get('origin')?.trim();
	if (originHeader) {
		return allowedOrigins.has(originHeader);
	}

	const refererHeader = request.headers.get('referer')?.trim();
	if (refererHeader) {
		try {
			return allowedOrigins.has(new URL(refererHeader).origin);
		} catch {
			return false;
		}
	}

	return false;
}

// Indica si la IP o el correo superaron el máximo de intentos fallidos en login_attempts.
export async function isLoginRateLimited(
	email: string,
	ipHash: string,
	poolOverride?: DbPoolLike,
): Promise<boolean> {
	const counts = await countRecentFailedLoginAttempts(
		email,
		ipHash,
		LOGIN_WINDOW_MINUTES,
		poolOverride,
	);
	return counts.byIp >= MAX_LOGIN_FAILURES || counts.byEmail >= MAX_LOGIN_FAILURES;
}
