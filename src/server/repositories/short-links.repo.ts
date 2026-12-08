import type { RowDataPacket } from 'mysql2/promise';
import { Database, type DbPoolLike } from '../db';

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
