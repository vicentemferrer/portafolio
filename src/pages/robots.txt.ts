import type { APIRoute } from 'astro';
import { getServerEnv } from '../server/security';

export const GET: APIRoute = async ({ url }) => {
	const siteBaseUrl = (getServerEnv('SITE_URL') || url.origin).replace(/\/+$/, '');
	const body = [
		'User-agent: *',
		'Allow: /',
		'Disallow: /dashboard/',
		'Disallow: /dashboard',
		'Disallow: /login',
		'Disallow: /logout',
		'Disallow: /go/tarjeta',
		'Disallow: /gracias',
		'Disallow: /api/',
		'',
		`Sitemap: ${siteBaseUrl}/sitemap.xml`,
		'',
	].join('\n');

	return new Response(body, {
		status: 200,
		headers: {
			'Content-Type': 'text/plain; charset=utf-8',
			'Cache-Control': 'public, max-age=3600',
		},
	});
};
