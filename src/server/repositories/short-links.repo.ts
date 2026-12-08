import type { RowDataPacket } from 'mysql2/promise';
import { Database, type DbPoolLike } from '../db';
import { isSafeHttpUrl } from '../security';

export type ShortLinkKind = 'redirect' | 'file' | 'vcard' | 'contact_card';

export interface ShortLinkRecord {
	id: number;
	slug: string;
	kind: ShortLinkKind;
	targetUrl: string | null;
	filePath: string | null;
	label: string;
	clicks: number;
	isActive: boolean;
}

interface ShortLinkRow extends RowDataPacket {
	id: number;
	slug: string;
	kind: ShortLinkKind;
	target_url: string | null;
	file_path: string | null;
	label: string;
	clicks: number;
	is_active: number | boolean;
}

// Busca un enlace corto activo por su slug normalizado.
export async function getActiveShortLinkBySlug(
	rawSlug: string,
	poolOverride?: DbPoolLike,
): Promise<ShortLinkRecord | null> {
	const slug = rawSlug.trim().toLowerCase();
	if (!slug || slug.length > 100) {
		return null;
	}

	const rows = await Database.getInstance().query<ShortLinkRow[]>(
		`SELECT id, slug, kind, target_url, file_path, label, clicks, is_active
		FROM short_links
		WHERE slug = ? AND is_active = TRUE
		LIMIT 1`,
		[slug],
		poolOverride,
	);

	const row = rows[0];
	if (!row) {
		return null;
	}

	return {
		id: Number(row.id),
		slug: row.slug,
		kind: row.kind,
		targetUrl: row.target_url,
		filePath: row.file_path,
		label: row.label,
		clicks: Number(row.clicks),
		isActive: Boolean(row.is_active),
	};
}

// Incrementa el contador de clics por ID de enlace corto.
export async function incrementShortLinkClicks(
	id: number,
	poolOverride?: DbPoolLike,
): Promise<void> {
	await Database.getInstance().execute(
		'UPDATE short_links SET clicks = clicks + 1 WHERE id = ?',
		[id],
		poolOverride,
	);
}

// Incrementa de forma segura el contador de clics por slug activo (/go/cv, /go/contacto, /go/tarjeta).
export async function incrementShortLinkClicksBySlug(
	rawSlug: string,
	poolOverride?: DbPoolLike,
): Promise<void> {
	const slug = rawSlug.trim().toLowerCase();
	if (!slug) {
		return;
	}
	await Database.getInstance().execute(
		'UPDATE short_links SET clicks = clicks + 1 WHERE slug = ? AND is_active = TRUE',
		[slug],
		poolOverride,
	);
}

// Lista todos los short_links ordenados para gestión en /admin/configuracion.
export async function listAllShortLinks(poolOverride?: DbPoolLike): Promise<ShortLinkRecord[]> {
	const rows = await Database.getInstance().query<ShortLinkRow[]>(
		`SELECT id, slug, kind, target_url, file_path, label, clicks, is_active
		FROM short_links
		ORDER BY kind ASC, slug ASC`,
		[],
		poolOverride,
	);

	return rows.map((row) => ({
		id: Number(row.id),
		slug: row.slug,
		kind: row.kind,
		targetUrl: row.target_url,
		filePath: row.file_path,
		label: row.label,
		clicks: Number(row.clicks),
		isActive: Boolean(row.is_active),
	}));
}

// Crea o actualiza un enlace corto de redirección validando URL HTTP/HTTPS segura.
export async function upsertRedirectShortLink(
	input: { slug: string; targetUrl: string; label: string },
	poolOverride?: DbPoolLike,
): Promise<void> {
	const slug = input.slug
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 100);
	const targetUrl = input.targetUrl.trim().slice(0, 500);
	const label = input.label.trim().slice(0, 120);

	const RESERVED_SLUGS = new Set(['cv', 'contacto', 'tarjeta']);
	if (!slug || RESERVED_SLUGS.has(slug)) {
		throw new Error('Slug inválido o reservado del sistema.');
	}
	if (!label) {
		throw new Error('La etiqueta del enlace es obligatoria.');
	}
	if (!isSafeHttpUrl(targetUrl)) {
		throw new Error('La URL destino debe comenzar con http:// o https://.');
	}

	await Database.getInstance().execute(
		`INSERT INTO short_links (slug, kind, target_url, label, is_active)
		VALUES (?, 'redirect', ?, ?, TRUE)
		ON DUPLICATE KEY UPDATE
			kind = 'redirect',
			target_url = VALUES(target_url),
			label = VALUES(label),
			is_active = TRUE`,
		[slug, targetUrl, label],
		poolOverride,
	);
}

export async function toggleShortLinkActive(
	id: number,
	isActive: boolean,
	poolOverride?: DbPoolLike,
): Promise<void> {
	await Database.getInstance().execute(
		'UPDATE short_links SET is_active = ? WHERE id = ?',
		[isActive, id],
		poolOverride,
	);
}

export async function deleteShortLink(
	id: number,
	poolOverride?: DbPoolLike,
): Promise<void> {
	await Database.getInstance().execute(
		"DELETE FROM short_links WHERE id = ? AND kind = 'redirect'",
		[id],
		poolOverride,
	);
}
