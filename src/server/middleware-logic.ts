import { detectLocaleFromPath } from '../i18n/routes';
import {
	parseCookieHeader,
	resolveAdminSessionFromCookie,
	SESSION_COOKIE_NAME,
	verifyCsrfToken,
	verifySameOrigin,
} from './auth';
import type { DbPoolLike } from './db';
import { jsonResponse, wantsJsonResponse } from './http';
import { countNewInquiries } from './repositories/inquiries.repo';

const STRICT_CSP = [
	"default-src 'self'",
	"script-src 'self'",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data:",
	"font-src 'self'",
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'",
	"frame-ancestors 'none'",
].join('; ');

// Inyecta cabeceras de endurecimiento OWASP en todas las respuestas HTTP.
export function applySecurityHeaders(response: Response): Response {
	const headers = new Headers(response.headers);
	headers.set('X-Frame-Options', 'DENY');
	headers.set('X-Content-Type-Options', 'nosniff');
	headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	headers.set(
		'Permissions-Policy',
		'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
	);
	headers.set('Content-Security-Policy', STRICT_CSP);

	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

function forbiddenResponse(message: string): Response {
	return new Response(message, {
		status: 403,
		headers: {
			'Content-Type': 'text/plain; charset=utf-8',
			'Cache-Control': 'no-store',
		},
	});
}

function methodNotAllowedResponse(allow: string): Response {
	return new Response('Método HTTP no permitido.', {
		status: 405,
		headers: {
			Allow: allow,
			'Content-Type': 'text/plain; charset=utf-8',
			'Cache-Control': 'no-store',
		},
	});
}

function isFormContentType(request: Request): boolean {
	const contentType = request.headers.get('content-type')?.trim().toLowerCase() ?? '';
	return (
		contentType.startsWith('application/x-www-form-urlencoded') ||
		contentType.startsWith('multipart/form-data')
	);
}

function unsupportedMediaTypeResponse(request: Request): Response {
	if (wantsJsonResponse(request)) {
		return jsonResponse({ ok: false, message: 'Formato de solicitud no soportado.' }, 415);
	}
	return new Response('Formato de solicitud no soportado.', {
		status: 415,
		headers: {
			'Content-Type': 'text/plain; charset=utf-8',
			'Cache-Control': 'no-store',
		},
	});
}

// Evalúa sesión admin, normalización de ruta, verbos HTTP, Content-Type y doble capa CSRF + Origin/Host.
export async function handleAdminProtection(
	request: Request,
	url: URL,
	locals: App.Locals,
	poolOverride?: DbPoolLike,
): Promise<Response | null> {
	const cookieVal = parseCookieHeader(request.headers.get('cookie'), SESSION_COOKIE_NAME);
	let session: Awaited<ReturnType<typeof resolveAdminSessionFromCookie>> = null;
	try {
		session = await resolveAdminSessionFromCookie(cookieVal, poolOverride);
	} catch {
		session = null;
	}

	locals.adminUser = session ? session.user : null;
	locals.csrfToken = session ? session.csrfToken : '';
	locals.newInquiriesCount = 0;
	locals.locale = detectLocaleFromPath(url.pathname);

	const normalizedPath = (url.pathname.replace(/\/+$/, '') || '/').toLowerCase();

	if (normalizedPath === '/api/contacto') {
		if (request.method !== 'POST') {
			return methodNotAllowedResponse('POST');
		}
		if (!verifySameOrigin(request, url)) {
			return forbiddenResponse('Origen de petición no permitido.');
		}
		return null;
	}

	if (normalizedPath === '/login') {
		if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'POST') {
			return methodNotAllowedResponse('GET, HEAD, POST');
		}
		if (request.method === 'POST') {
			if (!verifySameOrigin(request, url)) {
				return forbiddenResponse('Origen de petición no permitido.');
			}
			if (!isFormContentType(request)) {
				return unsupportedMediaTypeResponse(request);
			}
		}
		return null;
	}

	const isProtectedRoute =
		normalizedPath === '/logout' ||
		normalizedPath === '/dashboard' ||
		normalizedPath.startsWith('/dashboard/');
	if (!isProtectedRoute) {
		return null;
	}

	if (!session) {
		return new Response(null, {
			status: 302,
			headers: {
				Location: '/login',
				'Cache-Control': 'no-store',
			},
		});
	}

	if (normalizedPath === '/logout') {
		if (request.method !== 'POST') {
			return methodNotAllowedResponse('POST');
		}
	} else if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'POST') {
		return methodNotAllowedResponse('GET, HEAD, POST');
	}

	if (request.method === 'POST') {
		if (!verifySameOrigin(request, url)) {
			return forbiddenResponse('Origen de petición no permitido.');
		}

		if (normalizedPath !== '/logout' && !isFormContentType(request)) {
			return unsupportedMediaTypeResponse(request);
		}

		let providedCsrf = request.headers.get('x-csrf-token')?.trim() ?? '';
		if (!providedCsrf) {
			try {
				// Clonar siempre el request para que el endpoint downstream pueda leer formData().
				const clonedForm = await request.clone().formData();
				providedCsrf = clonedForm.get('csrf_token')?.toString().trim() ?? '';
			} catch {
				providedCsrf = '';
			}
		}

		if (!verifyCsrfToken(session.csrfToken, providedCsrf)) {
			return forbiddenResponse('Token CSRF inválido o ausente.');
		}
	}

	try {
		locals.newInquiriesCount = await countNewInquiries(poolOverride);
	} catch {
		locals.newInquiriesCount = 0;
	}

	return null;
}
