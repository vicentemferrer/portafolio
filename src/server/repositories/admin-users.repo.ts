import type { RowDataPacket } from 'mysql2/promise';
import { Database, type DbPoolLike } from '../db';

export interface AdminUserRecord {
	id: number;
	email: string;
	passwordHash: string;
	lastLoginAt: Date | null;
}

interface AdminUserRow extends RowDataPacket {
	id: number;
	email: string;
	password_hash: string;
	last_login_at: Date | null;
}

interface CountRow extends RowDataPacket {
	total: number;
}

function mapAdminRow(row: AdminUserRow): AdminUserRecord {
	return {
		id: Number(row.id),
		email: row.email,
		passwordHash: row.password_hash,
		lastLoginAt: row.last_login_at,
	};
}

// Busca un usuario administrador por correo electrónico normalizado.
export async function findAdminByEmail(
	rawEmail: string,
	poolOverride?: DbPoolLike,
): Promise<AdminUserRecord | null> {
	const email = rawEmail.trim().toLowerCase();
	if (!email) {
		return null;
	}

	const rows = await Database.getInstance().query<AdminUserRow[]>(
		`SELECT id, email, password_hash, last_login_at
		FROM admin_users
		WHERE email = ?
		LIMIT 1`,
		[email],
		poolOverride,
	);
	return rows[0] ? mapAdminRow(rows[0]) : null;
}

// Busca un usuario administrador por ID para validar sesiones activas contra password_hash.
export async function findAdminById(
	id: number,
	poolOverride?: DbPoolLike,
): Promise<AdminUserRecord | null> {
	const rows = await Database.getInstance().query<AdminUserRow[]>(
		`SELECT id, email, password_hash, last_login_at
		FROM admin_users
		WHERE id = ?
		LIMIT 1`,
		[id],
		poolOverride,
	);
	return rows[0] ? mapAdminRow(rows[0]) : null;
}

// Actualiza la fecha de último inicio de sesión del administrador.
export async function updateAdminLastLogin(
	id: number,
	poolOverride?: DbPoolLike,
): Promise<void> {
	await Database.getInstance().execute(
		'UPDATE admin_users SET last_login_at = NOW() WHERE id = ?',
		[id],
		poolOverride,
	);
}

// Registra un intento de login (éxito o fallo) en la tabla persistente login_attempts.
export async function recordLoginAttempt(
	rawEmail: string,
	ipHash: string,
	succeeded: boolean,
	poolOverride?: DbPoolLike,
): Promise<void> {
	const email = rawEmail.trim().toLowerCase().slice(0, 190);
	await Database.getInstance().execute(
		`INSERT INTO login_attempts (email, ip_hash, succeeded)
		VALUES (?, ?, ?)`,
		[email, ipHash, succeeded],
		poolOverride,
	);
}

// Cuenta fallos recientes de login por IP y por correo dentro de la ventana de bloqueo.
export async function countRecentFailedLoginAttempts(
	rawEmail: string,
	ipHash: string,
	windowMinutes = 15,
	poolOverride?: DbPoolLike,
): Promise<{ byIp: number; byEmail: number }> {
	const email = rawEmail.trim().toLowerCase().slice(0, 190);
	const safeWindow = Math.max(1, Math.min(1440, Math.trunc(windowMinutes)));
	const db = Database.getInstance();

	const [ipRows, emailRows] = await Promise.all([
		db.query<CountRow[]>(
			`SELECT COUNT(*) AS total
			FROM login_attempts
			WHERE ip_hash = ?
				AND succeeded = FALSE
				AND attempted_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE)`,
			[ipHash, safeWindow],
			poolOverride,
		),
		email
			? db.query<CountRow[]>(
					`SELECT COUNT(*) AS total
					FROM login_attempts
					WHERE email = ?
						AND succeeded = FALSE
						AND attempted_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE)`,
					[email, safeWindow],
					poolOverride,
				)
			: Promise.resolve([] as CountRow[]),
	]);

	return {
		byIp: Number(ipRows[0]?.total ?? 0),
		byEmail: Number(emailRows[0]?.total ?? 0),
	};
}
