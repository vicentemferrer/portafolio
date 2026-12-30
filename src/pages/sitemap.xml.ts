import type { APIRoute } from 'astro';
import type { RowDataPacket } from 'mysql2/promise';
import { localizedPath } from '../i18n';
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

interface SitemapPair {
	esPath: string;
	enPath: string;
	lastmod: string | null;
}

function renderUrlEntry(siteBaseUrl: string, locPath: string, pair: SitemapPair): string {
	const loc = escapeXml(`${siteBaseUrl}${locPath}`);
	const esHref = escapeXml(`${siteBaseUrl}${pair.esPath}`);
	const enHref = escapeXml(`${siteBaseUrl}${pair.enPath}`);
	const lastmodTag = pair.lastmod ? `\n\t\t<lastmod>${escapeXml(pair.lastmod)}</lastmod>` : '';
	return [
		'\t<url>',
		`\t\t<loc>${loc}</loc>${lastmodTag}`,
		`\t\t<xhtml:link rel="alternate" hreflang="es" href="${esHref}" />`,
		`\t\t<xhtml:link rel="alternate" hreflang="en" href="${enHref}" />`,
		`\t\t<xhtml:link rel="alternate" hreflang="x-default" href="${esHref}" />`,
		'\t</url>',
	].join('\n');
}

export const GET: APIRoute = async ({ url }) => {
	const siteBaseUrl = (getServerEnv('SITE_URL') || url.origin).replace(/\/+$/, '');

	const staticPairs: SitemapPair[] = [
		{ esPath: localizedPath('home', 'es'), enPath: localizedPath('home', 'en'), lastmod: null },
		{
			esPath: localizedPath('projects', 'es'),
			enPath: localizedPath('projects', 'en'),
			lastmod: null,
		},
		{ esPath: localizedPath('about', 'es'), enPath: localizedPath('about', 'en'), lastmod: null },
		{ esPath: localizedPath('quote', 'es'), enPath: localizedPath('quote', 'en'), lastmod: null },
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

	const pairs: SitemapPair[] = [
		...staticPairs,
		...projectRows.map((row) => ({
			esPath: localizedPath('projectDetail', 'es', { slug: row.slug }),
			enPath: localizedPath('projectDetail', 'en', { slug: row.slug }),
			lastmod: formatIsoDate(row.lastmod),
		})),
	];

	const urlsXml = pairs
		.flatMap((pair) => [
			renderUrlEntry(siteBaseUrl, pair.esPath, pair),
			renderUrlEntry(siteBaseUrl, pair.enPath, pair),
		])
		.join('\n');

	const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urlsXml}\n</urlset>\n`;

	return new Response(xml, {
		status: 200,
		headers: {
			'Content-Type': 'application/xml; charset=utf-8',
			'Cache-Control': 'public, max-age=3600',
		},
	});
};
