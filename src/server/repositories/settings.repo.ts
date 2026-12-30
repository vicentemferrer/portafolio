import type { RowDataPacket } from 'mysql2/promise';
import type { Locale } from '../../i18n/config';
import { Database, query, type DbPoolLike } from '../db';

export interface SiteSettings {
	contactName: string;
	contactTitle: string;
	contactTitleEn: string;
	contactPhone: string;
	contactWhatsapp: string;
	contactEmail: string;
	contactLocation: string;
	contactLocationEn: string;
	cvFilePath: string;
	cvDownloadName: string;
	cvSha256: string;
	cvUpdatedAt: string;
	cvFilePathEn: string;
	cvDownloadNameEn: string;
	cvSha256En: string;
	cvUpdatedAtEn: string;
}

export interface SiteSettingRow extends RowDataPacket {
	setting_key: string;
	setting_value: string | null;
}

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
	contactName: 'Vicente Ferrer',
	contactTitle: 'Ingeniero en Desarrollo de Software · Full-Stack',
	contactTitleEn: '',
	contactPhone: '',
	contactWhatsapp: '',
	contactEmail: '',
	contactLocation: 'Ancud, Chile · Remoto y presencial',
	contactLocationEn: '',
	cvFilePath: '',
	cvDownloadName: 'CV-Vicente-Ferrer.pdf',
	cvSha256: '',
	cvUpdatedAt: '',
	cvFilePathEn: '',
	cvDownloadNameEn: 'CV-Vicente-Ferrer-EN.pdf',
	cvSha256En: '',
	cvUpdatedAtEn: '',
};

const KEY_MAP: Readonly<Record<string, keyof SiteSettings>> = {
	contact_name: 'contactName',
	contact_title: 'contactTitle',
	contact_title_en: 'contactTitleEn',
	contact_phone: 'contactPhone',
	contact_whatsapp: 'contactWhatsapp',
	contact_email: 'contactEmail',
	contact_location: 'contactLocation',
	contact_location_en: 'contactLocationEn',
	cv_file_path: 'cvFilePath',
	cv_download_name: 'cvDownloadName',
	cv_sha256: 'cvSha256',
	cv_updated_at: 'cvUpdatedAt',
	cv_file_path_en: 'cvFilePathEn',
	cv_download_name_en: 'cvDownloadNameEn',
	cv_sha256_en: 'cvSha256En',
	cv_updated_at_en: 'cvUpdatedAtEn',
};

export interface ResolvedCvSettings {
	filePath: string;
	downloadName: string;
	sha256: string;
	updatedAt: string;
	resolvedLocale: Locale;
}

// Aplica overlay de textos de contacto según idioma con fallback transparente a español.
export function localizeSiteSettings(settings: SiteSettings, locale: Locale): SiteSettings {
	if (locale !== 'en') {
		return settings;
	}
	return {
		...settings,
		contactTitle: settings.contactTitleEn.trim() || settings.contactTitle,
		contactLocation: settings.contactLocationEn.trim() || settings.contactLocation,
	};
}

// Resuelve el PDF de CV activo para el idioma solicitado con fallback automático al CV base.
export function resolveCvForLocale(
	settings: SiteSettings,
	locale: Locale,
): ResolvedCvSettings {
	if (locale === 'en' && settings.cvFilePathEn.trim() !== '') {
		return {
			filePath: settings.cvFilePathEn,
			downloadName: settings.cvDownloadNameEn || 'CV-Vicente-Ferrer-EN.pdf',
			sha256: settings.cvSha256En,
			updatedAt: settings.cvUpdatedAtEn,
			resolvedLocale: 'en',
		};
	}

	return {
		filePath: settings.cvFilePath,
		downloadName: settings.cvDownloadName || 'CV-Vicente-Ferrer.pdf',
		sha256: settings.cvSha256,
		updatedAt: settings.cvUpdatedAt,
		resolvedLocale: 'es',
	};
}

// Obtiene site_settings localizados con degradación segura.
export async function getSiteSettingsForLocale(
	locale: Locale,
	poolOverride?: DbPoolLike,
): Promise<SiteSettings> {
	const settings = await getSiteSettingsSafe(poolOverride);
	return localizeSiteSettings(settings, locale);
}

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

// Elimina claves específicas de site_settings dentro de una transacción atómica.
export async function deleteSiteSettings(
	keys: readonly string[],
	poolOverride?: DbPoolLike,
): Promise<void> {
	if (keys.length === 0) {
		return;
	}
	const placeholders = keys.map(() => '?').join(', ');
	await Database.getInstance().execute(
		`DELETE FROM site_settings WHERE setting_key IN (${placeholders})`,
		keys,
		poolOverride,
	);
}
