import {
	parseCookieHeader,
	resolveAdminSessionFromCookie,
	SESSION_COOKIE_NAME,
	verifyCsrfToken,
	verifySameOrigin,
} from './auth';
import type { DbPoolLike } from './db';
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

// Evalúa sesión admin, doble capa CSRF + Origin/Host y contador de consultas nuevas.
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

	const pathname = url.pathname;
	if (pathname === '/api/contacto') {
		if (request.method === 'POST' && !verifySameOrigin(request, url)) {
			return forbiddenResponse('Origen de petición no permitido.');
		}
		return null;
	}

	if (pathname === '/login') {
		if (request.method === 'POST' && !verifySameOrigin(request, url)) {
			return forbiddenResponse('Origen de petición no permitido.');
		}
		return null;
	}

	const isProtectedRoute =
		pathname === '/logout' ||
		pathname === '/dashboard' ||
		pathname.startsWith('/dashboard/');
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

	if (request.method === 'POST') {
		if (!verifySameOrigin(request, url)) {
			return forbiddenResponse('Origen de petición no permitido.');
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
