import type { APIRoute } from 'astro';
import type { RowDataPacket } from 'mysql2/promise';
import { query } from '../server/db';
import { getServerEnv } from '../server/security';

interface SitemapProjectRow extends RowDataPacket {
	slug: string;
	lastmod: Date | string | null;
}

function escapeXml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function formatIsoDate(value: Date | string | null): string | null {
	if (!value) {
		return null;
	}
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) {
		return null;
	}
	return date.toISOString().slice(0, 10);
}

export const GET: APIRoute = async ({ url }) => {
	const siteBaseUrl = (getServerEnv('SITE_URL') || url.origin).replace(/\/+$/, '');

	const staticEntries: Array<{ path: string; lastmod: string | null }> = [
		{ path: '/', lastmod: null },
		{ path: '/proyectos', lastmod: null },
		{ path: '/sobre-mi', lastmod: null },
		{ path: '/cotizar', lastmod: null },
	];

	let projectRows: SitemapProjectRow[] = [];
	try {
		projectRows = await query<SitemapProjectRow[]>(
			`SELECT slug, COALESCE(updated_at, created_at) AS lastmod
			FROM projects
			WHERE is_published = 1
			ORDER BY display_order ASC, id DESC`,
		);
	} catch {
		projectRows = [];
	}

	const entries = [
		...staticEntries,
		...projectRows.map((row) => ({
			path: `/proyectos/${encodeURIComponent(row.slug)}`,
			lastmod: formatIsoDate(row.lastmod),
		})),
	];

	const urlsXml = entries
		.map((entry) => {
			const loc = escapeXml(`${siteBaseUrl}${entry.path}`);
			const lastmodTag = entry.lastmod ? `\n\t\t<lastmod>${escapeXml(entry.lastmod)}</lastmod>` : '';
			return `\t<url>\n\t\t<loc>${loc}</loc>${lastmodTag}\n\t</url>`;
		})
		.join('\n');

	const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlsXml}\n</urlset>\n`;

	return new Response(xml, {
		status: 200,
		headers: {
			'Content-Type': 'application/xml; charset=utf-8',
			'Cache-Control': 'public, max-age=3600',
		},
	});
};
