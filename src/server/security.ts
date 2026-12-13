import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export type FormTokenFailureReason =
	| 'missing'
	| 'invalid_format'
	| 'bad_signature'
	| 'too_fast'
	| 'expired';

export type VerifyFormTokenResult =
	| { valid: true; elapsedMs: number }
	| { valid: false; reason: FormTokenFailureReason };

const DEFAULT_MIN_ELAPSED_MS = 2500;
const DEFAULT_MAX_AGE_MS = 7_200_000;
const FORM_TOKEN_RE = /^(\d{10,16})\.([a-f0-9]{64})$/;

interface DotEnvCache {
	path: string;
	mtimeMs: number;
	values: Record<string, string>;
}

let dotEnvCache: DotEnvCache | null = null;

function parseDotEnvContent(raw: string): Record<string, string> {
	const parsed: Record<string, string> = {};
	for (const originalLine of raw.split(/\r?\n/)) {
		let line = originalLine.trim();
		if (!line || line.startsWith('#')) {
			continue;
		}
		if (line.startsWith('export ')) {
			line = line.slice(7).trim();
		}
		const eqIndex = line.indexOf('=');
		if (eqIndex <= 0) {
			continue;
		}
		const key = line.slice(0, eqIndex).trim();
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
			continue;
		}
		let value = line.slice(eqIndex + 1).trim();
		if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
			value = value
				.slice(1, -1)
				.replace(/\\n/g, '\n')
				.replace(/\\r/g, '\r')
				.replace(/\\"/g, '"')
				.replace(/\\\\/g, '\\');
		} else if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
			value = value.slice(1, -1);
		} else {
			const commentIndex = value.indexOf(' #');
			if (commentIndex !== -1) {
				value = value.slice(0, commentIndex).trim();
			}
		}
		parsed[key] = value;
	}
	return parsed;
}

function readDotEnvCached(): Record<string, string> {
	const envPath = path.resolve('.env');
	try {
		const stat = fsSync.statSync(envPath);
		if (dotEnvCache && dotEnvCache.path === envPath && dotEnvCache.mtimeMs === stat.mtimeMs) {
			return dotEnvCache.values;
		}
		const content = fsSync.readFileSync(envPath, 'utf8');
		const values = parseDotEnvContent(content);
		dotEnvCache = { path: envPath, mtimeMs: stat.mtimeMs, values };
		return values;
	} catch {
		return {};
	}
}

// Lee variables desde process.env, import.meta.env y .env local (cacheado por mtimeMs).
export function getServerEnv(key: string): string | undefined {
	if (process.env.VITEST && Object.prototype.hasOwnProperty.call(process.env, key)) {
		return process.env[key];
	}

	const fromProcess = process.env[key];
	if (fromProcess !== undefined && fromProcess.trim().length > 0) {
		return fromProcess;
	}

	const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
	const fromMeta = metaEnv?.[key];
	if (fromMeta !== undefined && fromMeta.trim().length > 0) {
		return fromMeta;
	}

	const fromDotEnv = readDotEnvCached()[key];
	if (fromDotEnv !== undefined && fromDotEnv.trim().length > 0) {
		return fromDotEnv;
	}

	return fromProcess ?? fromMeta;
}

export function getStorageDir(): string {
	return path.resolve(getServerEnv('STORAGE_DIR') || './storage');
}

function getContactFormSecret(): string {
	const explicit = getServerEnv('CONTACT_FORM_SECRET') || getServerEnv('SESSION_SECRET');
	if (explicit && explicit.trim().length > 0) {
		return explicit;
	}
	if (process.env.NODE_ENV === 'production') {
		throw new Error('CONTACT_FORM_SECRET es obligatorio en producción.');
	}
	return 'dev-contact-form-secret-local';
}

function getIpHashSalt(): string {
	const explicit = getServerEnv('IP_HASH_SALT') || getServerEnv('SESSION_SECRET');
	if (explicit && explicit.trim().length > 0) {
		return explicit;
	}
	return 'dev-ip-hash-salt-local';
}

// Extrae la IP del visitante sin confiar en encabezados vacíos.
export function extractClientIp(request: Request, clientAddress?: string): string {
	if (clientAddress && clientAddress.trim()) {
		return clientAddress.trim();
	}
	const forwardedFor = request.headers.get('x-forwarded-for');
	if (forwardedFor) {
		const first = forwardedFor.split(',')[0]?.trim();
		if (first) {
			return first;
		}
	}
	const realIp = request.headers.get('x-real-ip')?.trim();
	if (realIp) {
		return realIp;
	}
	return '0.0.0.0';
}

// Genera un hash SHA-256 irreversible (64 chars hex) para almacenar rate-limit sin guardar IPs crudas.
export function hashClientIp(ip: string): string {
	const salt = getIpHashSalt();
	return crypto.createHash('sha256').update(`${salt}:${ip.trim()}`).digest('hex');
}

function signTimestamp(timestampMs: number): string {
	return crypto
		.createHmac('sha256', getContactFormSecret())
		.update(String(timestampMs))
		.digest('hex');
}

// Emite un token firmado con timestamp para validar tiempo humano mínimo en formularios públicos.
export function createSignedFormToken(nowMs = Date.now()): string {
	const ts = Math.trunc(nowMs);
	return `${ts}.${signTimestamp(ts)}`;
}

// Verifica firma HMAC-SHA256 y ventana temporal (min 2.5 s, máx 2 h) usando timingSafeEqual.
export function verifySignedFormToken(
	token: string,
	options: { minElapsedMs?: number; maxAgeMs?: number; nowMs?: number } = {},
): VerifyFormTokenResult {
	const trimmed = (token ?? '').trim();
	if (!trimmed) {
		return { valid: false, reason: 'missing' };
	}

	const match = FORM_TOKEN_RE.exec(trimmed);
	if (!match) {
		return { valid: false, reason: 'invalid_format' };
	}

	const issuedAt = Number.parseInt(match[1], 10);
	const providedHex = match[2];
	const expectedHex = signTimestamp(issuedAt);

	const providedBuf = Buffer.from(providedHex, 'hex');
	const expectedBuf = Buffer.from(expectedHex, 'hex');
	if (
		providedBuf.length !== expectedBuf.length ||
		!crypto.timingSafeEqual(providedBuf, expectedBuf)
	) {
		return { valid: false, reason: 'bad_signature' };
	}

	const nowMs = options.nowMs ?? Date.now();
	const minElapsedMs = options.minElapsedMs ?? DEFAULT_MIN_ELAPSED_MS;
	const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
	const elapsedMs = nowMs - issuedAt;

	if (elapsedMs < minElapsedMs) {
		return { valid: false, reason: 'too_fast' };
	}
	if (elapsedMs > maxAgeMs) {
		return { valid: false, reason: 'expired' };
	}

	return { valid: true, elapsedMs };
}

// Lista blanca estricta para redirección PRG 303 previniendo Open Redirect.
export function sanitizeReturnPath(rawReturnTo: string | null | undefined): '/' | '/cotizar' {
	return rawReturnTo?.trim() === '/cotizar' ? '/cotizar' : '/';
}

function hasUnsafePathSegments(value: string): boolean {
	if (!value || value.includes('\0') || /[\x00-\x1f]/.test(value)) {
		return true;
	}
	if (value.includes('\\') || value.startsWith('/') || /^[a-zA-Z]:/.test(value)) {
		return true;
	}
	return /(^|\/)\.\.(\/|$)/.test(value);
}

// Resuelve una ruta relativa dentro de STORAGE_DIR/subDir bloqueando path traversal, doble codificación y symlinks.
export async function resolveSafeStoragePath(
	storageRoot: string,
	subDir: string,
	rawRelativePath: string,
): Promise<string | null> {
	let current = rawRelativePath.trim();
	if (hasUnsafePathSegments(current)) {
		return null;
	}

	for (let pass = 0; pass < 3; pass += 1) {
		let decoded: string;
		try {
			decoded = decodeURIComponent(current);
		} catch {
			return null;
		}
		if (hasUnsafePathSegments(decoded)) {
			return null;
		}
		if (decoded === current) {
			break;
		}
		current = decoded;
	}

	if (/%2e|%2f|%5c/i.test(current)) {
		return null;
	}

	const baseDir = path.resolve(storageRoot, subDir);
	const candidate = path.resolve(baseDir, current);
	const relative = path.relative(baseDir, candidate);

	if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
		return null;
	}

	try {
		const [realBase, realCandidate] = await Promise.all([
			fs.realpath(baseDir),
			fs.realpath(candidate),
		]);
		const realRelative = path.relative(realBase, realCandidate);
		if (!realRelative || realRelative.startsWith('..') || path.isAbsolute(realRelative)) {
			return null;
		}
		return realCandidate;
	} catch (error) {
		const code = (error as NodeJS.ErrnoException)?.code;
		if (code === 'ENOENT') {
			return candidate;
		}
		return null;
	}
}

// Valida que una URL de redirección o webhook sea estrictamente HTTP o HTTPS.
export function isSafeHttpUrl(rawUrl: string): boolean {
	try {
		const parsed = new URL(rawUrl);
		return parsed.protocol === 'http:' || parsed.protocol === 'https:';
	} catch {
		return false;
	}
}

// Valida destino seguro de short link: HTTP/HTTPS o ruta relativa interna sin protocol-relative ni control chars.
export function isSafeShortLinkTarget(rawUrl: string): boolean {
	const trimmed = rawUrl.trim();
	if (!trimmed || trimmed.length > 500) {
		return false;
	}
	if (isSafeHttpUrl(trimmed)) {
		return true;
	}
	if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
		return false;
	}
	return /^\/(?!\/)[^\s\\<>"]*$/.test(trimmed);
}

// Escapa valores para vCard 3.0 conforme a RFC 6350.
export function escapeVCardValue(value: string): string {
	return value
		.replace(/\\/g, '\\\\')
		.replace(/\r\n|\r|\n/g, '\\n')
		.replace(/;/g, '\\;')
		.replace(/,/g, '\\,');
}

// Comprueba los magic bytes '%PDF-' al inicio de un buffer.
export function hasPdfMagicBytes(buffer: Uint8Array): boolean {
	return (
		buffer.length >= 5 &&
		buffer[0] === 0x25 &&
		buffer[1] === 0x50 &&
		buffer[2] === 0x44 &&
		buffer[3] === 0x46 &&
		buffer[4] === 0x2d
	);
}
