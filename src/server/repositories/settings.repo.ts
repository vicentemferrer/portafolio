import type { RowDataPacket } from 'mysql2/promise';
import { Database, query, type DbPoolLike } from '../db';

export interface SiteSettings {
	contactName: string;
	contactTitle: string;
	contactPhone: string;
	contactWhatsapp: string;
	contactEmail: string;
	contactLocation: string;
	cvFilePath: string;
	cvDownloadName: string;
	cvSha256: string;
	cvUpdatedAt: string;
}

export interface SiteSettingRow extends RowDataPacket {
	setting_key: string;
	setting_value: string | null;
}

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
	contactName: 'Vicente Ferrer',
	contactTitle: 'Ingeniero en Desarrollo de Software · Full-Stack',
	contactPhone: '',
	contactWhatsapp: '',
	contactEmail: '',
	contactLocation: 'Ancud, Chile · Remoto y presencial',
	cvFilePath: '',
	cvDownloadName: 'CV-Vicente-Ferrer.pdf',
	cvSha256: '',
	cvUpdatedAt: '',
};

const KEY_MAP: Readonly<Record<string, keyof SiteSettings>> = {
	contact_name: 'contactName',
	contact_title: 'contactTitle',
	contact_phone: 'contactPhone',
	contact_whatsapp: 'contactWhatsapp',
	contact_email: 'contactEmail',
	contact_location: 'contactLocation',
	cv_file_path: 'cvFilePath',
	cv_download_name: 'cvDownloadName',
	cv_sha256: 'cvSha256',
	cv_updated_at: 'cvUpdatedAt',
};

// Mapea filas clave-valor de site_settings completando faltantes con valores por defecto seguros.
export function mapSettingsRows(
	rows: ReadonlyArray<{ setting_key: string; setting_value: string | null }>,
): SiteSettings {
	const mapped: SiteSettings = { ...DEFAULT_SITE_SETTINGS };

	for (const row of rows) {
		const prop = KEY_MAP[row.setting_key];
		if (prop && typeof row.setting_value === 'string' && row.setting_value.trim() !== '') {
			mapped[prop] = row.setting_value.trim();
		}
	}

	return mapped;
}

// Consulta site_settings en MySQL usando una sentencia parametrizada.
export async function getSiteSettings(poolOverride?: DbPoolLike): Promise<SiteSettings> {
	const rows = await query<SiteSettingRow[]>(
		'SELECT setting_key, setting_value FROM site_settings',
		[],
		poolOverride,
	);
	return mapSettingsRows(rows);
}

// Obtiene site_settings con degradación segura para no romper el render SSR si la BD no responde.
export async function getSiteSettingsSafe(poolOverride?: DbPoolLike): Promise<SiteSettings> {
	try {
		return await getSiteSettings(poolOverride);
	} catch (error) {
		const message = error instanceof Error ? error.message : 'Error desconocido';
		console.warn(`[settings.repo] Usando valores por defecto de site_settings: ${message}`);
		return { ...DEFAULT_SITE_SETTINGS };
	}
}

// Construye un enlace seguro https://wa.me/... usando solo dígitos configurados.
export function buildWhatsAppUrl(rawPhone: string, prefilledText?: string): string | null {
	const digits = rawPhone.replace(/\D+/g, '');
	if (digits.length < 8) {
		return null;
	}
	const base = `https://wa.me/${digits}`;
	if (!prefilledText) {
		return base;
	}
	return `${base}?text=${encodeURIComponent(prefilledText)}`;
}

// Guarda o actualiza claves de site_settings dentro de una transacción atómica.
export async function upsertSiteSettings(
	entries: ReadonlyArray<readonly [string, string]>,
	poolOverride?: DbPoolLike,
): Promise<void> {
	await Database.getInstance().withTransaction(async (conn) => {
		for (const [key, value] of entries) {
			await conn.query(
				`INSERT INTO site_settings (setting_key, setting_value)
				VALUES (?, ?)
				ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
				[key, value],
			);
		}
	}, poolOverride);
}
