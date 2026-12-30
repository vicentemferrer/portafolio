import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from '../i18n/config';
import { getStorageDir, hasPdfMagicBytes, resolveSafeStoragePath } from './security';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_PDF_BYTES = 10 * 1024 * 1024;

export type DetectedImageFormat = 'jpeg' | 'png' | 'webp' | 'avif';

export interface UploadableFileLike {
	size: number;
	name?: string;
	arrayBuffer(): Promise<ArrayBuffer>;
}

export class MediaValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'MediaValidationError';
	}
}

// Inspecciona magic bytes reales para evitar MIME spoofing (.php o HTML renombrado).
export function detectImageMagicBytes(buffer: Uint8Array): DetectedImageFormat | null {
	if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
		return 'jpeg';
	}

	if (
		buffer.length >= 8 &&
		buffer[0] === 0x89 &&
		buffer[1] === 0x50 &&
		buffer[2] === 0x4e &&
		buffer[3] === 0x47 &&
		buffer[4] === 0x0d &&
		buffer[5] === 0x0a &&
		buffer[6] === 0x1a &&
		buffer[7] === 0x0a
	) {
		return 'png';
	}

	if (
		buffer.length >= 12 &&
		buffer[0] === 0x52 &&
		buffer[1] === 0x49 &&
		buffer[2] === 0x46 &&
		buffer[3] === 0x46 &&
		buffer[8] === 0x57 &&
		buffer[9] === 0x45 &&
		buffer[10] === 0x42 &&
		buffer[11] === 0x50
	) {
		return 'webp';
	}

	if (
		buffer.length >= 12 &&
		buffer[4] === 0x66 &&
		buffer[5] === 0x74 &&
		buffer[6] === 0x79 &&
		buffer[7] === 0x70
	) {
		const brand = String.fromCharCode(buffer[8], buffer[9], buffer[10], buffer[11]);
		if (brand === 'avif' || brand === 'avis') {
			return 'avif';
		}
	}

	return null;
}

function sanitizePrefix(raw: string | undefined): string {
	const cleaned = (raw ?? 'img')
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 48);
	return cleaned || 'img';
}

// Elimina un archivo huérfano dentro de STORAGE_DIR validando que nunca salga de la raíz permitida.
export async function deleteStorageFileIfExists(
	subDir: 'media' | 'documents',
	relativeOrPublicPath: string | null | undefined,
	storageRoot = getStorageDir(),
): Promise<boolean> {
	const raw = (relativeOrPublicPath ?? '').trim();
	if (!raw) {
		return false;
	}

	const normalized =
		subDir === 'media' && raw.startsWith('/media/') ? raw.slice('/media/'.length) : raw;

	const safePath = await resolveSafeStoragePath(storageRoot, subDir, normalized);
	if (!safePath) {
		return false;
	}

	try {
		await fs.unlink(safePath);
		return true;
	} catch (error) {
		const code = (error as NodeJS.ErrnoException)?.code;
		if (code === 'ENOENT') {
			return false;
		}
		throw error;
	}
}

// Valida magic bytes + <= 5 MB y re-codifica a WebP sin metadatos EXIF en STORAGE_DIR/media/projects.
export async function saveProjectImageUpload(
	file: UploadableFileLike,
	options: { storageRoot?: string; prefix?: string } = {},
): Promise<{ relativePath: string; publicUrl: string; sizeBytes: number }> {
	if (!file || typeof file.size !== 'number' || file.size <= 0) {
		throw new MediaValidationError('Debes seleccionar una imagen válida.');
	}
	if (file.size > MAX_IMAGE_BYTES) {
		throw new MediaValidationError('La imagen supera el límite máximo permitido de 5 MB.');
	}

	const rawBuffer = Buffer.from(await file.arrayBuffer());
	if (rawBuffer.byteLength === 0 || rawBuffer.byteLength > MAX_IMAGE_BYTES) {
		throw new MediaValidationError('La imagen supera el límite máximo permitido de 5 MB.');
	}

	const detected = detectImageMagicBytes(rawBuffer);
	if (!detected) {
		throw new MediaValidationError(
			'Formato de imagen no válido (solo JPEG, PNG, WebP o AVIF verificados).',
		);
	}

	let webpBuffer: Buffer;
	try {
		webpBuffer = await sharp(rawBuffer)
			.rotate()
			.resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
			.webp({ quality: 82 })
			.toBuffer();
	} catch {
		throw new MediaValidationError('No se pudo procesar la imagen como WebP válido.');
	}

	const storageRoot = options.storageRoot ?? getStorageDir();
	const prefix = sanitizePrefix(options.prefix);
	const fileName = `${prefix}-${crypto.randomBytes(8).toString('hex')}.webp`;
	const relativePath = `projects/${fileName}`;
	const targetDir = path.resolve(storageRoot, 'media', 'projects');
	const targetFile = path.resolve(targetDir, fileName);

	await fs.mkdir(targetDir, { recursive: true });
	await fs.writeFile(targetFile, webpBuffer);

	return {
		relativePath,
		publicUrl: `/media/${relativePath}`,
		sizeBytes: webpBuffer.byteLength,
	};
}

// Valida cabecera %PDF- y <= 10 MB, calcula SHA-256 y reemplaza el CV anterior sin dejar huérfanos.
export async function saveCvPdfUpload(
	file: UploadableFileLike,
	options: { storageRoot?: string; previousFilePath?: string | null; locale?: Locale } = {},
): Promise<{ filePath: string; sha256: string; downloadName: string }> {
	if (!file || typeof file.size !== 'number' || file.size <= 0) {
		throw new MediaValidationError('Debes seleccionar un archivo PDF válido.');
	}
	if (file.size > MAX_PDF_BYTES) {
		throw new MediaValidationError('El archivo PDF supera el límite máximo de 10 MB.');
	}

	const buffer = Buffer.from(await file.arrayBuffer());
	if (buffer.byteLength === 0 || buffer.byteLength > MAX_PDF_BYTES || !hasPdfMagicBytes(buffer)) {
		throw new MediaValidationError('El archivo subido no tiene una cabecera %PDF- válida.');
	}

	const locale = normalizeLocale(options.locale, DEFAULT_LOCALE);
	const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
	const fileName = `cv-${locale}-${sha256.slice(0, 12)}.pdf`;
	const storageRoot = options.storageRoot ?? getStorageDir();
	const docsDir = path.resolve(storageRoot, 'documents');
	const targetFile = path.resolve(docsDir, fileName);

	await fs.mkdir(docsDir, { recursive: true });
	await fs.writeFile(targetFile, buffer);

	if (options.previousFilePath && options.previousFilePath !== fileName) {
		await deleteStorageFileIfExists('documents', options.previousFilePath, storageRoot);
	}

	const defaultDownloadName = locale === 'en' ? 'CV-Vicente-Ferrer-EN.pdf' : 'CV-Vicente-Ferrer.pdf';
	const rawName = (file.name ?? defaultDownloadName).trim();
	const safeDownloadName =
		rawName
			.replace(/[^A-Za-z0-9._-]+/g, '-')
			.replace(/^-+|-+$/g, '') || defaultDownloadName;

	return {
		filePath: fileName,
		sha256,
		downloadName: safeDownloadName.toLowerCase().endsWith('.pdf')
			? safeDownloadName
			: `${safeDownloadName}.pdf`,
	};
}
