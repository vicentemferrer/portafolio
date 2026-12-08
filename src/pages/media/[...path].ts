import fs from 'node:fs/promises';
import path from 'node:path';
import type { APIRoute } from 'astro';
import { getStorageDir, resolveSafeStoragePath } from '../../server/security';

const ALLOWED_IMAGE_MIME: Readonly<Record<string, string>> = {
	'.webp': 'image/webp',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.avif': 'image/avif',
};

// Sirve imágenes persistentes validando ruta canónica dentro de STORAGE_DIR/media.
export async function serveMediaFile(
	rawRelativePath: string,
	storageRoot = getStorageDir(),
): Promise<Response> {
	const resolvedPath = await resolveSafeStoragePath(storageRoot, 'media', rawRelativePath);
	if (!resolvedPath) {
		return new Response('Ruta inválida.', {
			status: 400,
			headers: {
				'Content-Type': 'text/plain; charset=utf-8',
				'Cache-Control': 'no-store',
				'X-Content-Type-Options': 'nosniff',
			},
		});
	}

	const ext = path.extname(resolvedPath).toLowerCase();
	const contentType = ALLOWED_IMAGE_MIME[ext];
	if (!contentType) {
		return new Response('Tipo de archivo no permitido.', {
			status: 400,
			headers: {
				'Content-Type': 'text/plain; charset=utf-8',
				'Cache-Control': 'no-store',
				'X-Content-Type-Options': 'nosniff',
			},
		});
	}

	try {
		const stats = await fs.stat(resolvedPath);
		if (!stats.isFile()) {
			return new Response('Archivo no encontrado.', { status: 404 });
		}
		const buffer = await fs.readFile(resolvedPath);
		return new Response(new Uint8Array(buffer), {
			status: 200,
			headers: {
				'Content-Type': contentType,
				'Content-Length': String(buffer.byteLength),
				'Cache-Control': 'public, max-age=31536000, immutable',
				'X-Content-Type-Options': 'nosniff',
			},
		});
	} catch (error) {
		const code = (error as NodeJS.ErrnoException)?.code;
		if (code === 'ENOENT') {
			return new Response('Archivo no encontrado.', { status: 404 });
		}
		return new Response('Error al leer recurso multimedia.', { status: 500 });
	}
}

export const GET: APIRoute = async ({ params }) => {
	return serveMediaFile(params.path ?? '');
};
