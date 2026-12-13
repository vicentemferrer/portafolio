import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { APIRoute } from 'astro';
import type { DbPoolLike } from '../../server/db';
import { getSiteSettingsSafe, type SiteSettings } from '../../server/repositories/settings.repo';
import {
	incrementShortLinkClicksBySlug,
	isSystemShortLinkDisabled,
} from '../../server/repositories/short-links.repo';
import {
	getStorageDir,
	hasPdfMagicBytes,
	resolveSafeStoragePath,
} from '../../server/security';

export interface CvRouteDeps {
	poolOverride?: DbPoolLike;
	storageRoot?: string;
	settingsOverride?: SiteSettings;
}

function sanitizePdfFilename(rawName: string): string {
	const cleaned = rawName
		.trim()
		.replace(/[^A-Za-z0-9._-]+/g, '-')
		.replace(/^-+|-+$/g, '');
	if (!cleaned) {
		return 'CV-Vicente-Ferrer.pdf';
	}
	return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

// Sirve el CV PDF activo desde STORAGE_DIR/documents con ETag y disposición inline/attachment.
export async function serveCvFile(
	request: Request,
	url: URL,
	deps: CvRouteDeps = {},
): Promise<Response> {
	try {
		if (await isSystemShortLinkDisabled('cv', deps.poolOverride)) {
			return new Response('Currículum desactivado temporalmente.', {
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
	if (!settings.cvFilePath) {
		return new Response('No hay un currículum PDF configurado todavía.', {
			status: 404,
			headers: {
				'Content-Type': 'text/plain; charset=utf-8',
				'Cache-Control': 'no-cache',
			},
		});
	}

	const storageRoot = deps.storageRoot ?? getStorageDir();
	const safePath = await resolveSafeStoragePath(storageRoot, 'documents', settings.cvFilePath);
	if (!safePath) {
		return new Response('Ruta de documento inválida.', {
			status: 400,
			headers: { 'Content-Type': 'text/plain; charset=utf-8' },
		});
	}

	let buffer: Buffer;
	try {
		const stats = await fs.stat(safePath);
		if (!stats.isFile()) {
			return new Response('Currículum no encontrado.', { status: 404 });
		}
		buffer = await fs.readFile(safePath);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException)?.code;
		if (code === 'ENOENT') {
			return new Response('Currículum no encontrado.', { status: 404 });
		}
		return new Response('Error al leer currículum.', { status: 500 });
	}

	if (!hasPdfMagicBytes(buffer)) {
		return new Response('El archivo configurado no es un PDF válido.', { status: 404 });
	}

	const sha256 =
		settings.cvSha256 || crypto.createHash('sha256').update(buffer).digest('hex');
	const etag = `"${sha256}"`;

	try {
		await incrementShortLinkClicksBySlug('cv', deps.poolOverride);
	} catch {
		// El conteo de clics nunca debe impedir entregar el currículum.
	}

	if (request.headers.get('if-none-match') === etag) {
		return new Response(null, {
			status: 304,
			headers: {
				'Cache-Control': 'no-cache',
				ETag: etag,
			},
		});
	}

	const disposition = url.searchParams.get('download') === '1' ? 'attachment' : 'inline';
	const fileName = sanitizePdfFilename(settings.cvDownloadName);

	return new Response(new Uint8Array(buffer), {
		status: 200,
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Length': String(buffer.byteLength),
			'Content-Disposition': `${disposition}; filename="${fileName}"`,
			'Cache-Control': 'no-cache',
			ETag: etag,
			'X-Content-Type-Options': 'nosniff',
		},
	});
}

export const GET: APIRoute = async ({ request, url }) => {
	return serveCvFile(request, url);
};
