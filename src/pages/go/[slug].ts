import type { APIRoute } from 'astro';
import type { DbPoolLike } from '../../server/db';
import {
	getActiveShortLinkBySlug,
	incrementShortLinkClicks,
} from '../../server/repositories/short-links.repo';
import { isSafeShortLinkTarget } from '../../server/security';

export async function serveShortRedirect(
	rawSlug: string,
	poolOverride?: DbPoolLike,
): Promise<Response> {
	const link = await getActiveShortLinkBySlug(rawSlug, poolOverride);
	if (!link || link.kind !== 'redirect' || !link.targetUrl || !isSafeShortLinkTarget(link.targetUrl)) {
		return new Response('Enlace corto no encontrado.', {
			status: 404,
			headers: {
				'Content-Type': 'text/plain; charset=utf-8',
				'Cache-Control': 'no-store',
			},
		});
	}

	await incrementShortLinkClicks(link.id, poolOverride);

	return new Response(null, {
		status: 302,
		headers: {
			Location: link.targetUrl,
			'Cache-Control': 'no-store',
		},
	});
}

export const GET: APIRoute = async ({ params }) => {
	return serveShortRedirect(params.slug ?? '');
};
