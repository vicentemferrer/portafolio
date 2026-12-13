import type { APIRoute } from 'astro';
import type { DbPoolLike } from '../../server/db';
import { getSiteSettingsSafe, type SiteSettings } from '../../server/repositories/settings.repo';
import {
	incrementShortLinkClicksBySlug,
	isSystemShortLinkDisabled,
} from '../../server/repositories/short-links.repo';
import { escapeVCardValue, getServerEnv } from '../../server/security';

export interface ContactVCardDeps {
	poolOverride?: DbPoolLike;
	settingsOverride?: SiteSettings;
	siteUrl?: string;
}

// Genera vCard 3.0 al vuelo desde site_settings para guardar contacto con un toque.
export async function serveContactVCard(deps: ContactVCardDeps = {}): Promise<Response> {
	try {
		if (await isSystemShortLinkDisabled('contacto', deps.poolOverride)) {
			return new Response('Tarjeta de contacto desactivada temporalmente.', {
				status: 404,
				headers: {
					'Content-Type': 'text/plain; charset=utf-8',
					'Cache-Control': 'no-store',
				},
			});
		}
	} catch {
		// No degradar si la consulta de estado opcional falla.
	}

	const settings = deps.settingsOverride ?? (await getSiteSettingsSafe(deps.poolOverride));
	const siteUrl = (deps.siteUrl ?? getServerEnv('SITE_URL') ?? '').trim();

	const nameParts = settings.contactName.trim().split(/\s+/).filter(Boolean);
	const firstName = nameParts[0] ?? 'Vicente';
	const lastName = nameParts.slice(1).join(' ');

	const lines = [
		'BEGIN:VCARD',
		'VERSION:3.0',
		`FN:${escapeVCardValue(settings.contactName)}`,
		`N:${escapeVCardValue(lastName)};${escapeVCardValue(firstName)};;;`,
		`TITLE:${escapeVCardValue(settings.contactTitle)}`,
	];

	if (settings.contactPhone) {
		lines.push(`TEL;TYPE=CELL,VOICE:${escapeVCardValue(settings.contactPhone)}`);
	}
	if (settings.contactEmail) {
		lines.push(`EMAIL;TYPE=INTERNET:${escapeVCardValue(settings.contactEmail)}`);
	}
	if (settings.contactLocation) {
		lines.push(`ADR;TYPE=WORK:;;${escapeVCardValue(settings.contactLocation)};;;;`);
	}
	if (siteUrl) {
		lines.push(`URL:${escapeVCardValue(siteUrl)}`);
	}
	lines.push('END:VCARD');

	try {
		await incrementShortLinkClicksBySlug('contacto', deps.poolOverride);
	} catch {
		// No interrumpir entrega de vCard si el contador opcional falla.
	}

	return new Response(`${lines.join('\r\n')}\r\n`, {
		status: 200,
		headers: {
			'Content-Type': 'text/vcard; charset=utf-8',
			'Content-Disposition': 'attachment; filename="vicente-ferrer.vcf"',
			'Cache-Control': 'no-cache',
			'X-Content-Type-Options': 'nosniff',
		},
	});
}

export const GET: APIRoute = async () => {
	return serveContactVCard();
};
