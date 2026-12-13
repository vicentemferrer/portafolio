import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { applySecurityHeaders, handleAdminProtection } from '../src/server/middleware-logic';
import {
	buildSessionCookieHeader,
	createSessionToken,
	hashPassword,
	isLoginRateLimited,
	resolveAdminSessionFromCookie,
	SESSION_COOKIE_NAME,
	verifyPassword,
	verifySameOrigin,
} from '../src/server/auth';
import { Database, type DbConnectionLike, type DbPoolLike } from '../src/server/db';
import {
	deleteStorageFileIfExists,
	MediaValidationError,
	saveCvPdfUpload,
	saveProjectImageUpload,
} from '../src/server/media';
import { recordLoginAttempt } from '../src/server/repositories/admin-users.repo';
import { hashClientIp } from '../src/server/security';

const ROOT = resolve(import.meta.dirname, '..');

function readProjectFile(relativePath: string): string {
	return readFileSync(resolve(ROOT, relativePath), 'utf8');
}

// PNG válido mínimo de 1x1 píxel transparente para probar compresión real a WebP con sharp.
const ONE_BY_ONE_PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
	'base64',
);

beforeAll(() => {
	try {
		process.loadEnvFile(resolve(ROOT, '.env'));
	} catch {
		// CI sin .env local.
	}
});

afterAll(async () => {
	await Database.getInstance().close();
});

describe('bcrypt (bcryptjs), Cookies HMAC-SHA256 e invalidación por rotación (src/server/auth.ts)', () => {
	it('hashea con bcrypt (coste 12) y valida contraseñas y bordes de 72 bytes correctamente', async () => {
		const hash = await hashPassword('ClaveSeguraPrueba#2026');
		expect(hash).toMatch(/^\$2[aby]\$12\$/);
		expect(await verifyPassword(hash, 'ClaveSeguraPrueba#2026')).toBe(true);
		expect(await verifyPassword(hash, 'ClaveIncorrecta')).toBe(false);
		expect(await verifyPassword('hash-corrupto', 'ClaveSeguraPrueba#2026')).toBe(false);
		await expect(hashPassword('a'.repeat(73))).rejects.toThrow(/72 bytes/);
	});

	it('invalida inmediatamente sesiones previas al rotar password_hash', async () => {
		const currentHash = 'bcrypt-hash-v1';
		let activeDbHash = currentHash;

		const mockPool: DbPoolLike = {
			query: vi.fn(async () => [
				[{ id: 1, email: 'admin@ejemplo.cl', password_hash: activeDbHash, last_login_at: null }],
				[],
			]) as unknown as DbPoolLike['query'],
			getConnection: vi.fn(async () => ({}) as DbConnectionLike),
			end: vi.fn(async () => {}),
		};

		const { token } = createSessionToken({ id: 1, passwordHash: currentHash });
		const validSession = await resolveAdminSessionFromCookie(token, mockPool);
		expect(validSession).not.toBeNull();
		expect(validSession?.user.email).toBe('admin@ejemplo.cl');
		expect(validSession?.csrfToken).toMatch(/^[a-f0-9]{64}$/);

		activeDbHash = 'bcrypt-hash-v2-rotado';
		const invalidatedSession = await resolveAdminSessionFromCookie(token, mockPool);
		expect(invalidatedSession).toBeNull();

		const expiredSession = await resolveAdminSessionFromCookie(
			token,
			mockPool,
			Date.now() + 1000 * 60 * 60 * 24,
		);
		expect(expiredSession).toBeNull();
	});
});

describe('Fuerza bruta persistente en MySQL (login_attempts)', () => {
	it('bloquea tras 5+ intentos fallidos en login_attempts y limpia registros de prueba', async () => {
		const db = Database.getInstance();
		const testEmail = 'ataque-fuerza-bruta@ejemplo.invalid';
		const ipHash = hashClientIp('198.51.100.250');

		try {
			await db.execute('DELETE FROM login_attempts WHERE ip_hash = ?', [ipHash]);
			expect(await isLoginRateLimited(testEmail, ipHash)).toBe(false);

			for (let i = 0; i < 6; i += 1) {
				await recordLoginAttempt(testEmail, ipHash, false);
			}

			expect(await isLoginRateLimited(testEmail, ipHash)).toBe(true);
		} finally {
			await db.execute('DELETE FROM login_attempts WHERE ip_hash = ?', [ipHash]);
		}
	});
});

describe('Middleware OWASP, Guardia /dashboard/* y Doble Capa CSRF + Origin (src/middleware.ts)', () => {
	it('aplica cabeceras OWASP y CSP estricta sin script-src unsafe-inline', () => {
		const secured = applySecurityHeaders(new Response('ok'));
		expect(secured.headers.get('X-Frame-Options')).toBe('DENY');
		expect(secured.headers.get('X-Content-Type-Options')).toBe('nosniff');
		expect(secured.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
		expect(secured.headers.get('Permissions-Policy')).toContain('camera=()');

		const csp = secured.headers.get('Content-Security-Policy') ?? '';
		expect(csp).toContain("script-src 'self'");
		expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
		expect(csp).toContain("frame-ancestors 'none'");
	});

	it('verifySameOrigin acepta peticiones tras proxy TLS con x-forwarded-proto https', () => {
		const proxiedReq = new Request('http://127.0.0.1:4321/dashboard/projects', {
			method: 'POST',
			headers: {
				Host: 'portafolio.ejemplo.cl',
				'X-Forwarded-Proto': 'https',
				Origin: 'https://portafolio.ejemplo.cl',
			},
		});
		expect(verifySameOrigin(proxiedReq, new URL('http://127.0.0.1:4321/dashboard/projects'))).toBe(
			true,
		);

		const evilReq = new Request('http://127.0.0.1:4321/dashboard/projects', {
			method: 'POST',
			headers: {
				Host: 'portafolio.ejemplo.cl',
				'X-Forwarded-Proto': 'https',
				Origin: 'https://evil.example',
			},
		});
		expect(verifySameOrigin(evilReq, new URL('http://127.0.0.1:4321/dashboard/projects'))).toBe(
			false,
		);

		const crossSiteFetchReq = new Request('http://127.0.0.1:4321/dashboard/projects', {
			method: 'POST',
			headers: {
				Host: 'portafolio.ejemplo.cl',
				'X-Forwarded-Proto': 'https',
				Origin: 'https://portafolio.ejemplo.cl',
				'Sec-Fetch-Site': 'cross-site',
			},
		});
		expect(
			verifySameOrigin(crossSiteFetchReq, new URL('http://127.0.0.1:4321/dashboard/projects')),
		).toBe(false);
	});

	it('redirige 302 sin sesión, bloquea 403 CSRF/Origin y preserva body cuando es válido', async () => {
		const adminHash = 'bcrypt-hash-admin-test';
		const mockPool: DbPoolLike = {
			query: vi.fn(async (sql: string) => {
				if (sql.includes('FROM admin_users')) {
					return [
						[{ id: 1, email: 'admin@ejemplo.cl', password_hash: adminHash, last_login_at: null }],
						[],
					];
				}
				return [[{ total: 2 }], []];
			}) as unknown as DbPoolLike['query'],
			getConnection: vi.fn(async () => ({}) as DbConnectionLike),
			end: vi.fn(async () => {}),
		};

		const unauthLocals: App.Locals = {};
		const unauthRes = await handleAdminProtection(
			new Request('http://localhost:4321/dashboard'),
			new URL('http://localhost:4321/dashboard'),
			unauthLocals,
			mockPool,
		);
		expect(unauthRes?.status).toBe(302);
		expect(unauthRes?.headers.get('Location')).toBe('/login');

		const badLoginOriginRes = await handleAdminProtection(
			new Request('http://localhost:4321/login', {
				method: 'POST',
				headers: { Origin: 'https://atacante.example' },
			}),
			new URL('http://localhost:4321/login'),
			{},
			mockPool,
		);
		expect(badLoginOriginRes?.status).toBe(403);

		const { token } = createSessionToken({ id: 1, passwordHash: adminHash });
		const session = await resolveAdminSessionFromCookie(token, mockPool);
		expect(session).not.toBeNull();
		const cookieHeader = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
		expect(buildSessionCookieHeader(token, true)).toContain('HttpOnly');
		expect(buildSessionCookieHeader(token, true)).toContain('Secure');

		const badOriginForm = new FormData();
		badOriginForm.set('csrf_token', session!.csrfToken);
		const badOriginRes = await handleAdminProtection(
			new Request('http://localhost:4321/dashboard/projects', {
				method: 'POST',
				headers: {
					Cookie: cookieHeader,
					Origin: 'https://atacante.example',
				},
				body: badOriginForm,
			}),
			new URL('http://localhost:4321/dashboard/projects'),
			{},
			mockPool,
		);
		expect(badOriginRes?.status).toBe(403);

		const badCsrfForm = new FormData();
		badCsrfForm.set('csrf_token', 'token-falso');
		const badCsrfRes = await handleAdminProtection(
			new Request('http://localhost:4321/dashboard/projects', {
				method: 'POST',
				headers: {
					Cookie: cookieHeader,
					Origin: 'http://localhost:4321',
				},
				body: badCsrfForm,
			}),
			new URL('http://localhost:4321/dashboard/projects'),
			{},
			mockPool,
		);
		expect(badCsrfRes?.status).toBe(403);

		const validForm = new FormData();
		validForm.set('csrf_token', session!.csrfToken);
		validForm.set('title', 'Proyecto Prueba');
		const validReq = new Request('http://localhost:4321/dashboard/projects', {
			method: 'POST',
			headers: {
				Cookie: cookieHeader,
				Origin: 'http://localhost:4321',
			},
			body: validForm,
		});
		const validLocals: App.Locals = {};
		const validRes = await handleAdminProtection(
			validReq,
			new URL('http://localhost:4321/dashboard/projects'),
			validLocals,
			mockPool,
		);
		expect(validRes).toBeNull();
		expect(validLocals.adminUser?.email).toBe('admin@ejemplo.cl');
		expect(validLocals.newInquiriesCount).toBe(2);

		const downstreamForm = await validReq.formData();
		expect(downstreamForm.get('title')).toBe('Proyecto Prueba');

		// Pruebas adversariales dedicadas para POST /logout fuera de /dashboard
		const unauthLogout = await handleAdminProtection(
			new Request('http://localhost:4321/logout', { method: 'POST' }),
			new URL('http://localhost:4321/logout'),
			{},
			mockPool,
		);
		expect(unauthLogout?.status).toBe(302);
		expect(unauthLogout?.headers.get('Location')).toBe('/login');

		const badOriginLogout = await handleAdminProtection(
			new Request('http://localhost:4321/logout', {
				method: 'POST',
				headers: {
					Cookie: cookieHeader,
					Origin: 'https://atacante.example',
				},
				body: badOriginForm,
			}),
			new URL('http://localhost:4321/logout'),
			{},
			mockPool,
		);
		expect(badOriginLogout?.status).toBe(403);

		const noCsrfLogout = await handleAdminProtection(
			new Request('http://localhost:4321/logout', {
				method: 'POST',
				headers: {
					Cookie: cookieHeader,
					Origin: 'http://localhost:4321',
				},
				body: badCsrfForm,
			}),
			new URL('http://localhost:4321/logout'),
			{},
			mockPool,
		);
		expect(noCsrfLogout?.status).toBe(403);

		const validLogoutForm = new FormData();
		validLogoutForm.set('csrf_token', session!.csrfToken);
		const validLogout = await handleAdminProtection(
			new Request('http://localhost:4321/logout', {
				method: 'POST',
				headers: {
					Cookie: cookieHeader,
					Origin: 'http://localhost:4321',
				},
				body: validLogoutForm,
			}),
			new URL('http://localhost:4321/logout'),
			{},
			mockPool,
		);
		expect(validLogout).toBeNull();
	});

	it('bloquea bypass con barra final, verbos HTTP indebidos (405) y Content-Type inválido (415)', async () => {
		const adminHash = 'bcrypt-hash-admin-test';
		const mockPool: DbPoolLike = {
			query: vi.fn(async (sql: string) => {
				if (sql.includes('FROM admin_users')) {
					return [
						[{ id: 1, email: 'admin@ejemplo.cl', password_hash: adminHash, last_login_at: null }],
						[],
					];
				}
				return [[{ total: 0 }], []];
			}) as unknown as DbPoolLike['query'],
			getConnection: vi.fn(async () => ({}) as DbConnectionLike),
			end: vi.fn(async () => {}),
		};

		for (const path of ['/api/contacto/', '/login/']) {
			const res = await handleAdminProtection(
				new Request(`http://localhost:4321${path}`, {
					method: 'POST',
					headers: {
						Origin: 'https://evil.example',
						'Content-Type': 'application/x-www-form-urlencoded',
					},
					body: 'name=Evil',
				}),
				new URL(`http://localhost:4321${path}`),
				{},
				mockPool,
			);
			expect(res?.status, `Origin cross-site permitido en ${path}`).toBe(403);
		}

		const getContacto = await handleAdminProtection(
			new Request('http://localhost:4321/api/contacto', { method: 'GET' }),
			new URL('http://localhost:4321/api/contacto'),
			{},
			mockPool,
		);
		expect(getContacto?.status).toBe(405);

		const badLoginType = await handleAdminProtection(
			new Request('http://localhost:4321/login', {
				method: 'POST',
				headers: {
					Origin: 'http://localhost:4321',
					'Content-Type': 'application/json',
				},
				body: '{"email":"admin@ejemplo.cl"}',
			}),
			new URL('http://localhost:4321/login'),
			{},
			mockPool,
		);
		expect(badLoginType?.status).toBe(415);

		const { token } = createSessionToken({ id: 1, passwordHash: adminHash });
		const cookieHeader = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;

		const putDash = await handleAdminProtection(
			new Request('http://localhost:4321/dashboard/projects', {
				method: 'PUT',
				headers: { Cookie: cookieHeader, Origin: 'http://localhost:4321' },
			}),
			new URL('http://localhost:4321/dashboard/projects'),
			{},
			mockPool,
		);
		expect(putDash?.status).toBe(405);

		const jsonDashPost = await handleAdminProtection(
			new Request('http://localhost:4321/dashboard/github', {
				method: 'POST',
				headers: {
					Cookie: cookieHeader,
					Origin: 'http://localhost:4321',
					Accept: 'application/json',
					'Content-Type': 'application/json',
				},
				body: '{"action":"toggle_stats"}',
			}),
			new URL('http://localhost:4321/dashboard/github'),
			{},
			mockPool,
		);
		expect(jsonDashPost?.status).toBe(415);
	});
});

describe('Media seguro (magic bytes, > 5 MB, WebP sharp y huérfanos)', () => {
	it('rechaza MIME spoofing y > 5 MB, convierte PNG real a WebP y limpia archivos', async () => {
		const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'portfolio-media-sec-'));
		try {
			const fakePhpPng = {
				size: 32,
				arrayBuffer: async () => Buffer.from('<?php echo "evil"; ?>').buffer,
			};
			await expect(
				saveProjectImageUpload(fakePhpPng, { storageRoot: tempRoot }),
			).rejects.toThrow(MediaValidationError);

			const oversized = {
				size: 5 * 1024 * 1024 + 1,
				arrayBuffer: async () => new ArrayBuffer(8),
			};
			await expect(
				saveProjectImageUpload(oversized, { storageRoot: tempRoot }),
			).rejects.toThrow(MediaValidationError);

			const fakePdf = {
				size: 24,
				name: 'malo.pdf',
				arrayBuffer: async () => Buffer.from('<html>not pdf</html>').buffer,
			};
			await expect(
				saveCvPdfUpload(fakePdf, { storageRoot: tempRoot }),
			).rejects.toThrow(MediaValidationError);

			const realPngUpload = {
				size: ONE_BY_ONE_PNG.byteLength,
				arrayBuffer: async () =>
					ONE_BY_ONE_PNG.buffer.slice(
						ONE_BY_ONE_PNG.byteOffset,
						ONE_BY_ONE_PNG.byteOffset + ONE_BY_ONE_PNG.byteLength,
					),
			};
			const saved = await saveProjectImageUpload(realPngUpload, {
				storageRoot: tempRoot,
				prefix: 'captura',
			});
			expect(saved.publicUrl.startsWith('/media/projects/')).toBe(true);
			expect(saved.publicUrl.endsWith('.webp')).toBe(true);

			const storedBytes = await fs.readFile(path.join(tempRoot, 'media', saved.relativePath));
			expect(storedBytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
			expect(storedBytes.subarray(8, 12).toString('ascii')).toBe('WEBP');

			expect(await deleteStorageFileIfExists('media', '../../.env', tempRoot)).toBe(false);
			expect(await deleteStorageFileIfExists('media', saved.publicUrl, tempRoot)).toBe(true);
		} finally {
			await fs.rm(tempRoot, { recursive: true, force: true });
		}
	});
});

describe('Reglas Zero-JS, tablas responsivas y Tabs estrictos en /login, /logout y /dashboard/*', () => {
	it('todas las rutas /login, /logout y /dashboard/* tienen 0 <script>, data-label en tablas y Tabs (\\t)', () => {
		const adminPages = [
			'src/pages/login.astro',
			'src/pages/dashboard/index.astro',
			'src/pages/dashboard/inquiries.astro',
			'src/pages/dashboard/settings.astro',
			'src/pages/dashboard/technologies.astro',
			'src/pages/dashboard/projects/index.astro',
			'src/pages/dashboard/projects/new.astro',
			'src/pages/dashboard/projects/[id].astro',
			'src/pages/dashboard/github/index.astro',
		];

		const interactiveDashboardPages = new Set([
			'src/pages/dashboard/inquiries.astro',
			'src/pages/dashboard/settings.astro',
			'src/pages/dashboard/technologies.astro',
			'src/pages/dashboard/projects/index.astro',
			'src/pages/dashboard/github/index.astro',
		]);

		for (const file of adminPages) {
			const content = readProjectFile(file);
			if (interactiveDashboardPages.has(file)) {
				// Excepción documentada en AGENTS.md: solo script externo CSP 'self' para mejora progresiva.
				expect(content).toContain('<script src="/admin-actions.js" defer></script>');
				expect(content.replace('<script src="/admin-actions.js" defer></script>', '').toLowerCase()).not.toContain(
					'<script',
				);
			} else {
				expect(content.toLowerCase(), `Script encontrado en ${file}`).not.toContain('<script');
			}
			if (content.includes('class="admin-table"')) {
				expect(content, `Falta data-label en ${file}`).toContain('data-label=');
			}
		}

		const phase4Files = [
			...adminPages,
			'src/pages/logout.ts',
			'src/env.d.ts',
			'src/middleware.ts',
			'src/server/middleware-logic.ts',
			'src/server/auth.ts',
			'src/server/http.ts',
			'src/server/media.ts',
			'src/server/admin-project-form.ts',
			'src/server/repositories/admin-users.repo.ts',
			'src/server/repositories/technologies.repo.ts',
			'src/server/repositories/inquiries.repo.ts',
			'src/server/repositories/settings.repo.ts',
			'src/server/repositories/short-links.repo.ts',
			'src/server/repositories/projects.repo.ts',
			'src/styles/admin.css',
			'public/admin-actions.js',
			'database/seeds/create-admin.mjs',
			'tests/phase4.admin-security.test.ts',
		];

		for (const file of phase4Files) {
			const lines = readProjectFile(file).split(/\r?\n/);
			const badLines = lines.filter((line) => /^ +/.test(line));
			expect(badLines, `Espacios al inicio detectados en ${file}`).toEqual([]);
		}
	});
});
