import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';

try {
	process.loadEnvFile('.env');
} catch {
	// Permite variables de entorno ya cargadas fuera de .env.
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseArgValue(flagName) {
	const prefix = `${flagName}=`;
	for (let i = 2; i < process.argv.length; i += 1) {
		const arg = process.argv[i];
		if (arg.startsWith(prefix)) {
			return arg.slice(prefix.length).trim();
		}
		if (arg === flagName && process.argv[i + 1]) {
			return process.argv[i + 1].trim();
		}
	}
	return '';
}

async function resolveCredentials() {
	let email = parseArgValue('--email').toLowerCase();
	let password = parseArgValue('--password');

	if (!email || !password) {
		const rl = readline.createInterface({ input, output });
		try {
			if (!email) {
				email = (await rl.question('Correo del administrador: ')).trim().toLowerCase();
			}
			if (!password) {
				password = (await rl.question('Contraseña (mínimo 12 caracteres): ')).trim();
			}
		} finally {
			rl.close();
		}
	}

	if (!EMAIL_RE.test(email) || email.length > 190) {
		throw new Error('El correo electrónico no es válido.');
	}
	if (password.length < 12) {
		throw new Error('La contraseña debe tener al menos 12 caracteres.');
	}
	if (Buffer.byteLength(password, 'utf8') > 72) {
		throw new Error('La contraseña no puede superar los 72 bytes.');
	}

	return { email, password };
}

async function main() {
	const { email, password } = await resolveCredentials();

	const passwordHash = await bcrypt.hash(password, 12);

	const conn = await mysql.createConnection({
		host: process.env.DB_HOST || '127.0.0.1',
		port: Number.parseInt(process.env.DB_PORT || '3306', 10),
		database: process.env.DB_NAME || 'portafolio',
		user: process.env.DB_USER || 'root',
		password: process.env.DB_PASSWORD ?? '',
		charset: 'utf8mb4',
	});

	try {
		await conn.query(
			`INSERT INTO admin_users (email, password_hash)
			VALUES (?, ?)
			ON DUPLICATE KEY UPDATE
				password_hash = VALUES(password_hash),
				updated_at = NOW()`,
			[email, passwordHash],
		);
		console.log(`Administrador registrado/actualizado correctamente: ${email}`);
	} finally {
		await conn.end();
	}
}

main().catch((error) => {
	const message = error instanceof Error ? error.message : 'Error desconocido';
	console.error(`Error en create-admin.mjs: ${message}`);
	process.exit(1);
});
