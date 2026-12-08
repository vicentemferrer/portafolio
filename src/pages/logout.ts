import type { APIRoute } from 'astro';
import { buildClearSessionCookieHeader } from '../server/auth';

export const POST: APIRoute = async ({ request, url }) => {
	const isSecure =
		url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';

	return new Response(null, {
		status: 303,
		headers: {
			Location: '/login',
			'Set-Cookie': buildClearSessionCookieHeader(isSecure),
			'Cache-Control': 'no-store',
		},
	});
};
