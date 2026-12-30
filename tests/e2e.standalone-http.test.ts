import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { resolve } from 'node:path';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword, SESSION_COOKIE_NAME } from '../src/server/auth';
import { closePool, Database } from '../src/server/db';
import { createSignedFormToken } from '../src/server/security';

const ROOT = resolve(import.meta.dirname, '..');
const ENTRY_FILE = resolve(ROOT, 'dist/server/entry.mjs');

const ONE_BY_ONE_PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
	'base64',
);

const MINIMAL_PDF = Buffer.from(
	'%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
	'utf8',
);

function getFreePort(): Promise<number> {
	return new Promise((resolvePort, reject) => {
		const srv = net.createServer();
		srv.unref();
		srv.on('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const addr = srv.address();
			if (!addr || typeof addr === 'string') {
				srv.close(() => reject(new Error('No se pudo obtener un puerto libre.')));
				return;
			}
			const { port } = addr;
			srv.close((err) => (err ? reject(err) : resolvePort(port)));
		});
	});
}

function extractCookieValue(res: Response, name: string): string | null {
	const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
	const rawList =
		typeof getSetCookie === 'function'
			? getSetCookie.call(res.headers)
			: res.headers.get('set-cookie')
				? [res.headers.get('set-cookie') as string]
				: [];

	for (const header of rawList) {
		const firstPart = header.split(';')[0] ?? '';
		const eqIdx = firstPart.indexOf('=');
		if (eqIdx === -1) continue;
		if (firstPart.slice(0, eqIdx).trim() === name) {
			return `${name}=${firstPart.slice(eqIdx + 1).trim()}`;
		}
	}
	return null;
}

function extractCsrfToken(html: string): string {
	const match = /name="csrf_token"\s+value="([^"]+)"/.exec(html);
	if (!match?.[1]) {
		throw new Error('No se encontró csrf_token en el HTML renderizado.');
	}
	return match[1];
}

async function waitForServer(baseUrl: string, proc: ChildProcess, timeoutMs = 15000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (proc.exitCode !== null) {
			throw new Error(`El servidor standalone terminó prematuramente (exit ${proc.exitCode}).`);
		}
		try {
			const res = await fetch(`${baseUrl}/404`);
			if (res.status > 0) {
				return;
			}
		} catch {
			// Servidor aún iniciando.
		}
		await new Promise((r) => setTimeout(r, 200));
	}
	throw new Error(`Timeout esperando respuesta HTTP de ${baseUrl}`);
}

describe('E2E HTTP real sobre build standalone (dist/server/entry.mjs)', () => {
	const TEST_ADMIN_EMAIL = `e2e-admin-${Date.now()}@test.local`;
	const TEST_ADMIN_PASS = 'E2e-Clave-Segura-2026!';
	const TEST_SLUG_1 = 'e2e-mobile-app';
	const TEST_SLUG_2 = 'e2e-mobile-app-v2';
	const TEST_LINK_SLUG = 'e2e-link-test';
	const TEST_TECH_SLUG = 'e2e-tech-zig';
	const TEST_INQUIRY_NAME = 'Solicitante E2E HTTP';

	let baseUrl = '';
	let tempStorage = '';
	let serverProc: ChildProcess | null = null;
	let adminUserId: number | null = null;
	let createdProjectId: number | null = null;
	let savedCvSettings: Map<string, string | null> = new Map();

	beforeAll(async () => {
		try {
			process.loadEnvFile(resolve(ROOT, '.env'));
		} catch {
			// Variables de entorno ya inyectadas.
		}

		if (!existsSync(ENTRY_FILE)) {
			throw new Error('Falta dist/server/entry.mjs. Ejecuta `pnpm build` antes de correr E2E.');
		}

		const db = Database.getInstance();
		const cvKeys = ['cv_file_path', 'cv_sha256', 'cv_updated_at'];
		const [existingSettings] = await Promise.all([
			db.query<RowDataPacket[]>(
				`SELECT setting_key, setting_value
				FROM site_settings
				WHERE setting_key IN ('cv_file_path', 'cv_sha256', 'cv_updated_at')`,
			),
		]);
		for (const k of cvKeys) {
			const found = existingSettings.find((r) => r.setting_key === k);
			savedCvSettings.set(k, found ? String(found.setting_value ?? '') : null);
		}

		const passwordHash = await hashPassword(TEST_ADMIN_PASS);
		const adminRes = await db.execute(
			`INSERT INTO admin_users (email, password_hash)
			VALUES (?, ?)`,
			[TEST_ADMIN_EMAIL, passwordHash],
		);
		adminUserId = Number((adminRes as ResultSetHeader).insertId);

		tempStorage = await fs.mkdtemp(path.join(os.tmpdir(), 'portfolio-e2e-storage-'));
		const port = await getFreePort();
		baseUrl = `http://127.0.0.1:${port}`;

		serverProc = spawn(process.execPath, [ENTRY_FILE], {
			cwd: ROOT,
			env: {
				...process.env,
				NODE_ENV: 'production',
				HOST: '127.0.0.1',
				PORT: String(port),
				SITE_URL: baseUrl,
				STORAGE_DIR: tempStorage,
			},
			stdio: ['ignore', 'pipe', 'pipe'],
		});

		await waitForServer(baseUrl, serverProc);
	}, 25000);

	afterAll(async () => {
		const db = Database.getInstance();
		try {
			if (serverProc && serverProc.exitCode === null) {
				serverProc.kill('SIGTERM');
				await new Promise((r) => setTimeout(r, 300));
			}

			await db.execute('DELETE FROM project_slug_redirects WHERE old_slug IN (?, ?)', [
				TEST_SLUG_1,
				TEST_SLUG_2,
			]);
			await db.execute('DELETE FROM projects WHERE slug IN (?, ?)', [TEST_SLUG_1, TEST_SLUG_2]);
			if (createdProjectId) {
				await db.execute('DELETE FROM projects WHERE id = ?', [createdProjectId]);
			}
			await db.execute('DELETE FROM contact_inquiries WHERE name = ?', [TEST_INQUIRY_NAME]);
			await db.execute('DELETE FROM short_links WHERE slug = ?', [TEST_LINK_SLUG]);
			await db.execute('DELETE FROM technologies WHERE slug = ?', [TEST_TECH_SLUG]);
			await db.execute('DELETE FROM login_attempts WHERE email = ?', [TEST_ADMIN_EMAIL]);
			if (adminUserId) {
				await db.execute('DELETE FROM admin_users WHERE id = ?', [adminUserId]);
			}

			for (const [k, prevVal] of savedCvSettings.entries()) {
				if (prevVal === null) {
					await db.execute('DELETE FROM site_settings WHERE setting_key = ?', [k]);
				} else {
					await db.execute(
						`INSERT INTO site_settings (setting_key, setting_value)
						VALUES (?, ?)
						ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
						[k, prevVal],
					);
				}
			}

			if (tempStorage) {
				await fs.rm(tempStorage, { recursive: true, force: true });
			}
		} finally {
			await closePool();
		}
	});

	it('sirve vistas públicas con 0 <script>, cabeceras OWASP estrictas y /go/contacto válido', async () => {
		const checks: Array<{ path: string; expectedStatus: number }> = [
			{ path: '/', expectedStatus: 200 },
			{ path: '/proyectos', expectedStatus: 200 },
			{ path: '/sobre-mi', expectedStatus: 200 },
			{ path: '/cotizar', expectedStatus: 200 },
			{ path: '/gracias', expectedStatus: 200 },
			{ path: '/go/tarjeta', expectedStatus: 200 },
			{ path: '/login', expectedStatus: 200 },
			{ path: '/ruta-inexistente-e2e', expectedStatus: 404 },
			{ path: '/500', expectedStatus: 500 },
		];

		for (const item of checks) {
			const res = await fetch(`${baseUrl}${item.path}`, { redirect: 'manual' });
			expect(res.status, `Estado inesperado en ${item.path}`).toBe(item.expectedStatus);
			expect(res.headers.get('x-frame-options')).toBe('DENY');
			expect(res.headers.get('x-content-type-options')).toBe('nosniff');

			const csp = res.headers.get('content-security-policy') ?? '';
			expect(csp).toContain("script-src 'self'");
			expect(csp).not.toContain("'unsafe-inline' 'self'");

			const html = await res.text();
			expect(html.toLowerCase(), `Etiqueta <script> encontrada en ${item.path}`).not.toContain(
				'<script',
			);
		}

		const vcardRes = await fetch(`${baseUrl}/go/contacto`);
		expect(vcardRes.status).toBe(200);
		expect(vcardRes.headers.get('content-type')).toContain('text/vcard');
		const vcardText = await vcardRes.text();
		expect(vcardText).toContain('BEGIN:VCARD');
		expect(vcardText).toContain('END:VCARD');

		const robotsRes = await fetch(`${baseUrl}/robots.txt`);
		expect(robotsRes.status).toBe(200);
		expect(robotsRes.headers.get('content-type')).toContain('text/plain');
		const robotsText = await robotsRes.text();
		expect(robotsText).toContain('Disallow: /dashboard/');
		expect(robotsText).toContain('Sitemap:');

		const sitemapRes = await fetch(`${baseUrl}/sitemap.xml`);
		expect(sitemapRes.status).toBe(200);
		expect(sitemapRes.headers.get('content-type')).toContain('application/xml');
		const sitemapXml = await sitemapRes.text();
		expect(sitemapXml).toContain('<urlset');
		expect(sitemapXml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
		expect(sitemapXml).toContain('/proyectos');
		expect(sitemapXml).toContain('/en/projects');

		// Vistas públicas EN Zero-JS + cabeceras OWASP + hreflang recíproco
		for (const enRoute of ['/en', '/en/projects', '/en/about', '/en/quote']) {
			const res = await fetch(`${baseUrl}${enRoute}`);
			expect(res.status, `GET ${enRoute}`).toBe(200);
			expect(res.headers.get('x-frame-options')).toBe('DENY');
			expect(res.headers.get('x-content-type-options')).toBe('nosniff');
			expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
			const html = await res.text();
			expect(html).toContain('<html lang="en">');
			expect(html).toContain('hreflang="es"');
			expect(html).toContain('hreflang="x-default"');
			expect(html.toLowerCase(), `Script inesperado en ${enRoute}`).not.toContain('<script');
		}

		// 404 localizado sin falso positivo para /energia*
		const en404Res = await fetch(`${baseUrl}/en/ruta-inexistente-e2e`);
		expect(en404Res.status).toBe(404);
		const en404Html = await en404Res.text();
		expect(en404Html).toContain('<html lang="en">');
		expect(en404Html.toLowerCase()).not.toContain('<script');

		const esEnergy404Res = await fetch(`${baseUrl}/energia-inexistente-e2e`);
		expect(esEnergy404Res.status).toBe(404);
		const esEnergy404Html = await esEnergy404Res.text();
		expect(esEnergy404Html).toContain('<html lang="es">');

		// /go/tarjeta?lang=en y ?lang= traversal en /go/cv
		const cardEnRes = await fetch(`${baseUrl}/go/tarjeta?lang=en`);
		expect(cardEnRes.status).toBe(200);
		const cardEnHtml = await cardEnRes.text();
		expect(cardEnHtml).toContain('<html lang="en">');
		expect(cardEnHtml).toContain('/go/contacto?lang=en');
		expect(cardEnHtml.toLowerCase()).not.toContain('<script');

		const cvTraversalRes = await fetch(`${baseUrl}/go/cv?lang=../../.env`);
		expect([200, 404]).toContain(cvTraversalRes.status);

		const healthRes = await fetch(`${baseUrl}/health`);
		expect(healthRes.status).toBe(200);
		const healthJson = (await healthRes.json()) as { status: string; db: string };
		expect(healthJson).toEqual({ status: 'ok', db: 'up' });

		const ogDefaultRes = await fetch(`${baseUrl}/og-default.png`);
		expect(ogDefaultRes.status).toBe(200);
		expect(ogDefaultRes.headers.get('content-type')).toContain('image/png');
	});

	it('ejecuta flujo HTTP completo autenticado (/login -> CRUD proyectos + 301 + WebP -> /api/contacto -> /dashboard/* -> /logout)', async () => {
		// 1. Guardia sin sesión -> 302 a /login
		const guardRes = await fetch(`${baseUrl}/dashboard`, { redirect: 'manual' });
		expect(guardRes.status).toBe(302);
		expect(guardRes.headers.get('location')).toBe('/login');

		// 2. Login real
		const loginBody = new URLSearchParams({
			email: TEST_ADMIN_EMAIL,
			password: TEST_ADMIN_PASS,
		});
		const loginRes = await fetch(`${baseUrl}/login`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				Origin: baseUrl,
			},
			body: loginBody,
			redirect: 'manual',
		});
		expect(loginRes.status).toBe(303);
		expect(loginRes.headers.get('location')).toBe('/dashboard');

		const sessionCookie = extractCookieValue(loginRes, SESSION_COOKIE_NAME);
		expect(sessionCookie).toBeTruthy();
		const cookie = sessionCookie as string;

		const dashRes = await fetch(`${baseUrl}/dashboard`, {
			headers: { Cookie: cookie },
			redirect: 'manual',
		});
		expect(dashRes.status).toBe(200);
		const dashHtml = await dashRes.text();
		expect(dashHtml.toLowerCase()).not.toContain('<script');
		const csrfToken = extractCsrfToken(dashHtml);

		// 3. Origen malicioso, trailing-slash, verbo indebido y Content-Type inválido bloqueados
		const evilRes = await fetch(`${baseUrl}/dashboard/projects`, {
			method: 'POST',
			headers: {
				Cookie: cookie,
				Origin: 'https://evil.example',
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({ csrf_token: csrfToken }),
			redirect: 'manual',
		});
		expect(evilRes.status).toBe(403);

		for (const trailingEp of ['/api/contacto/', '/login/', '/logout/']) {
			const trailRes = await fetch(`${baseUrl}${trailingEp}`, {
				method: 'POST',
				headers: {
					Cookie: cookie,
					Origin: 'https://evil.example',
					'Content-Type': 'application/x-www-form-urlencoded',
				},
				body: new URLSearchParams({ csrf_token: csrfToken }),
				redirect: 'manual',
			});
			expect(trailRes.status, `Bypass cross-origin en ${trailingEp}`).toBe(403);
		}

		const putVerbRes = await fetch(`${baseUrl}/dashboard/projects`, {
			method: 'PUT',
			headers: { Cookie: cookie, Origin: baseUrl },
			redirect: 'manual',
		});
		expect(putVerbRes.status).toBe(405);

		const jsonBodyRes = await fetch(`${baseUrl}/dashboard/github`, {
			method: 'POST',
			headers: {
				Cookie: cookie,
				Origin: baseUrl,
				Accept: 'application/json',
				'Content-Type': 'application/json',
			},
			body: '{"action":"toggle_stats"}',
			redirect: 'manual',
		});
		expect(jsonBodyRes.status).toBe(415);

		// 4. Crear proyecto desde /dashboard/projects/new
		const newProjRes = await fetch(`${baseUrl}/dashboard/projects/new`, {
			method: 'POST',
			headers: {
				Cookie: cookie,
				Origin: baseUrl,
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({
				csrf_token: csrfToken,
				sync_mode: 'manual_override',
				title: 'App Móvil E2E',
				slug: TEST_SLUG_1,
				source_type: 'manual',
				category: 'App Móvil',
				status: 'production',
				role: 'Full-Stack',
				display_order: '99',
				tagline: 'Aplicación de prueba E2E sobre build standalone.',
				content_md: '## Caso E2E\n\nContenido validado por HTTP real.',
				highlights_text: 'Rendimiento estable\nCero JS en vistas públicas',
				is_published: '1',
			}),
			redirect: 'manual',
		});
		expect(newProjRes.status).toBe(303);
		const createdLoc = newProjRes.headers.get('location') ?? '';
		const idMatch = /\/dashboard\/projects\/(\d+)\?ok=creado/.exec(createdLoc);
		expect(idMatch?.[1]).toBeTruthy();
		createdProjectId = Number(idMatch?.[1]);

		// 5. Fallback /demo/mobile.svg y ausencia de og:image .svg antes de subir portada real
		const catalogHtml = await (await fetch(`${baseUrl}/proyectos`)).text();
		expect(catalogHtml).toContain('App Móvil E2E');
		expect(catalogHtml).toContain('/demo/mobile.svg');

		const detailBeforeCover = await (await fetch(`${baseUrl}/proyectos/${TEST_SLUG_1}`)).text();
		expect(detailBeforeCover).toContain('App Móvil E2E');
		expect(detailBeforeCover).not.toMatch(/property="og:image"[^>]*\.svg/i);
		expect(detailBeforeCover).toContain('/og-default.png');

		// 6. Renombrar slug -> debe responder HTTP 301 desde el slug antiguo
		const renameRes = await fetch(`${baseUrl}/dashboard/projects/${createdProjectId}`, {
			method: 'POST',
			headers: {
				Cookie: cookie,
				Origin: baseUrl,
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({
				csrf_token: csrfToken,
				action: 'update_project',
				title: 'App Móvil E2E',
				slug: TEST_SLUG_2,
				source_type: 'manual',
				sync_mode: 'manual_override',
				category: 'App Móvil',
				status: 'production',
				role: 'Full-Stack',
				display_order: '99',
				tagline: 'Aplicación de prueba E2E sobre build standalone.',
				content_md: '## Caso E2E\n\nSlug renombrado con redirección 301.',
				is_published: '1',
			}),
			redirect: 'manual',
		});
		expect(renameRes.status).toBe(303);
		expect(renameRes.headers.get('location')).toBe(
			`/dashboard/projects/${createdProjectId}?ok=guardado`,
		);

		const redirectRes = await fetch(`${baseUrl}/proyectos/${TEST_SLUG_1}`, {
			redirect: 'manual',
		});
		expect(redirectRes.status).toBe(301);
		expect(redirectRes.headers.get('location')).toBe(`/proyectos/${TEST_SLUG_2}`);

		const redirectEnRes = await fetch(`${baseUrl}/en/projects/${TEST_SLUG_1}`, {
			redirect: 'manual',
		});
		expect(redirectEnRes.status).toBe(301);
		expect(redirectEnRes.headers.get('location')).toBe(`/en/projects/${TEST_SLUG_2}`);

		// CSRF y Origin malicioso en edición de traducción EN -> 403
		const noCsrfEnRes = await fetch(`${baseUrl}/dashboard/projects/${createdProjectId}?lang=en`, {
			method: 'POST',
			headers: {
				Cookie: cookie,
				Origin: baseUrl,
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({
				action: 'save_translation',
				tr_title: 'Hijacked EN',
			}),
			redirect: 'manual',
		});
		expect(noCsrfEnRes.status).toBe(403);

		const evilOriginEnRes = await fetch(
			`${baseUrl}/dashboard/projects/${createdProjectId}?lang=en`,
			{
				method: 'POST',
				headers: {
					Cookie: cookie,
					Origin: 'https://evil.example',
					'Content-Type': 'application/x-www-form-urlencoded',
				},
				body: new URLSearchParams({
					csrf_token: csrfToken,
					action: 'save_translation',
					tr_title: 'Hijacked EN',
				}),
				redirect: 'manual',
			},
		);
		expect(evilOriginEnRes.status).toBe(403);

		// 7. Subida real de portada WebP y verificación /media/* + og:image
		const coverForm = new FormData();
		coverForm.set('csrf_token', csrfToken);
		coverForm.set('action', 'upload_cover');
		coverForm.set('cover_file', new File([ONE_BY_ONE_PNG], 'cover.png', { type: 'image/png' }));
		const coverRes = await fetch(`${baseUrl}/dashboard/projects/${createdProjectId}`, {
			method: 'POST',
			headers: { Cookie: cookie, Origin: baseUrl },
			body: coverForm,
			redirect: 'manual',
		});
		expect(coverRes.status).toBe(303);
		expect(coverRes.headers.get('location')).toBe(
			`/dashboard/projects/${createdProjectId}?ok=cover`,
		);

		const detailAfterCover = await (await fetch(`${baseUrl}/proyectos/${TEST_SLUG_2}`)).text();
		const ogMatch = /property="og:image"\s+content="([^"]+\.webp)"/.exec(detailAfterCover);
		expect(ogMatch?.[1]).toBeTruthy();

		const mediaPath = new URL(ogMatch?.[1] as string).pathname;
		const mediaRes = await fetch(`${baseUrl}${mediaPath}`);
		expect(mediaRes.status).toBe(200);
		expect(mediaRes.headers.get('content-type')).toBe('image/webp');
		expect(mediaRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');

		// 8. Subida y borrado de captura de galería WebP
		const galForm = new FormData();
		galForm.set('csrf_token', csrfToken);
		galForm.set('action', 'upload_media');
		galForm.set('media_file', new File([ONE_BY_ONE_PNG], 'gal.png', { type: 'image/png' }));
		galForm.set('media_order', '1');
		galForm.set('alt_text', 'Captura E2E');
		galForm.set('caption', 'Leyenda E2E');
		const galRes = await fetch(`${baseUrl}/dashboard/projects/${createdProjectId}`, {
			method: 'POST',
			headers: { Cookie: cookie, Origin: baseUrl },
			body: galForm,
			redirect: 'manual',
		});
		expect(galRes.status).toBe(303);
		expect(galRes.headers.get('location')).toBe(
			`/dashboard/projects/${createdProjectId}?ok=media`,
		);

		const editHtml = await (
			await fetch(`${baseUrl}/dashboard/projects/${createdProjectId}`, {
				headers: { Cookie: cookie },
			})
		).text();
		const mediaIdMatch = /name="media_id"\s+value="(\d+)"/.exec(editHtml);
		expect(mediaIdMatch?.[1]).toBeTruthy();

		const delMediaRes = await fetch(`${baseUrl}/dashboard/projects/${createdProjectId}`, {
			method: 'POST',
			headers: {
				Cookie: cookie,
				Origin: baseUrl,
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({
				csrf_token: csrfToken,
				action: 'delete_media',
				media_id: mediaIdMatch?.[1] as string,
			}),
			redirect: 'manual',
		});
		expect(delMediaRes.status).toBe(303);
		expect(delMediaRes.headers.get('location')).toBe(
			`/dashboard/projects/${createdProjectId}?ok=media_del`,
		);

		// 9. Flujo completo contacto on-site (error por campo sin querystring -> envío válido -> bandeja /dashboard/inquiries)
		const badContactRes = await fetch(`${baseUrl}/api/contacto`, {
			method: 'POST',
			headers: {
				Origin: baseUrl,
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({
				return_to: '/cotizar',
				form_token: createSignedFormToken(Date.now() - 5000),
				website_url: '',
				project_types: 'App Móvil',
				name: TEST_INQUIRY_NAME,
				contact_channel: 'email',
				contact_info: 'no-es-correo',
				message: 'abc',
			}),
			redirect: 'manual',
		});
		expect(badContactRes.status).toBe(303);
		expect(badContactRes.headers.get('location')).toBe('/cotizar');
		const badFlashCookie = (badContactRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
		expect(badFlashCookie).toContain('vf_contact_flash=');

		const cotizarWithErrorRes = await fetch(`${baseUrl}/cotizar`, {
			headers: { Cookie: badFlashCookie },
		});
		expect(cotizarWithErrorRes.status).toBe(200);
		expect(cotizarWithErrorRes.headers.get('set-cookie') ?? '').toContain('Max-Age=0');
		const cotizarWithErrorHtml = await cotizarWithErrorRes.text();
		expect(cotizarWithErrorHtml).toContain('aria-invalid="true"');
		expect(cotizarWithErrorHtml).toContain('is-invalid');
		expect(cotizarWithErrorHtml).toContain('Elegiste correo electrónico');
		expect(cotizarWithErrorHtml).toContain('Cuéntame brevemente qué necesitas');
		expect(cotizarWithErrorHtml).toContain(`value="${TEST_INQUIRY_NAME}"`);

		const contactRes = await fetch(`${baseUrl}/api/contacto`, {
			method: 'POST',
			headers: {
				Origin: baseUrl,
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({
				return_to: '/cotizar',
				form_token: createSignedFormToken(Date.now() - 5000),
				website_url: '',
				project_types: 'App Móvil',
				name: TEST_INQUIRY_NAME,
				contact_channel: 'whatsapp',
				contact_info: '+56 9 8888 7777',
				message: 'Solicitud E2E verificando persistencia y bandeja admin.',
			}),
			redirect: 'manual',
		});
		expect(contactRes.status).toBe(303);
		expect(contactRes.headers.get('location')).toBe('/gracias');
		const sentFlashCookie = (contactRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
		expect(sentFlashCookie).toContain('vf_contact_flash=');

		const graciasRes = await fetch(`${baseUrl}/gracias`, {
			headers: { Cookie: sentFlashCookie },
		});
		expect(graciasRes.status).toBe(200);
		expect(graciasRes.headers.get('set-cookie') ?? '').toContain('Max-Age=0');
		const graciasHtml = await graciasRes.text();
		expect(graciasHtml).toContain('¡Gracias por escribirme');
		expect(graciasHtml).toContain('te contactaré a la brevedad');
		expect(graciasHtml).toContain('href="/"');
		expect(graciasHtml).toContain('href="/proyectos"');

		const inqHtml = await (
			await fetch(`${baseUrl}/dashboard/inquiries`, { headers: { Cookie: cookie } })
		).text();
		expect(inqHtml).toContain(TEST_INQUIRY_NAME);
		const inqRowRegex = new RegExp(
			`value="(\\d+)"[\\s\\S]{0,600}Notas internas de ${TEST_INQUIRY_NAME}`,
		);
		const inqIdMatch = inqRowRegex.exec(inqHtml) ?? /name="id"\s+value="(\d+)"/.exec(inqHtml);
		expect(inqIdMatch?.[1]).toBeTruthy();

		const inqUpdateRes = await fetch(`${baseUrl}/dashboard/inquiries`, {
			method: 'POST',
			headers: {
				Cookie: cookie,
				Origin: baseUrl,
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({
				csrf_token: csrfToken,
				id: inqIdMatch?.[1] as string,
				filter: 'all',
				status: 'replied',
				admin_notes: 'Respondida en E2E',
			}),
			redirect: 'manual',
		});
		expect(inqUpdateRes.status).toBe(303);
		expect(inqUpdateRes.headers.get('location')).toBe('/dashboard/inquiries?ok=actualizado');

		// 10. Short links /go/* (302) y CV PDF (/go/cv + 304 + attachment)
		const addLinkRes = await fetch(`${baseUrl}/dashboard/settings`, {
			method: 'POST',
			headers: {
				Cookie: cookie,
				Origin: baseUrl,
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({
				csrf_token: csrfToken,
				action: 'upsert_link',
				slug: TEST_LINK_SLUG,
				label: 'Enlace temporal E2E',
				target_url: 'https://example.com/e2e-dest',
			}),
			redirect: 'manual',
		});
		expect(addLinkRes.status).toBe(303);

		const goRes = await fetch(`${baseUrl}/go/${TEST_LINK_SLUG}`, { redirect: 'manual' });
		expect(goRes.status).toBe(302);
		expect(goRes.headers.get('location')).toBe('https://example.com/e2e-dest');

		const cvForm = new FormData();
		cvForm.set('csrf_token', csrfToken);
		cvForm.set('action', 'upload_cv');
		cvForm.set('cv_file', new File([MINIMAL_PDF], 'cv-e2e.pdf', { type: 'application/pdf' }));
		const cvUploadRes = await fetch(`${baseUrl}/dashboard/settings`, {
			method: 'POST',
			headers: { Cookie: cookie, Origin: baseUrl },
			body: cvForm,
			redirect: 'manual',
		});
		expect(cvUploadRes.status).toBe(303);
		expect(cvUploadRes.headers.get('location')).toBe('/dashboard/settings?ok=cv');

		const cvRes = await fetch(`${baseUrl}/go/cv`, { redirect: 'manual' });
		expect(cvRes.status).toBe(200);
		expect(cvRes.headers.get('content-type')).toBe('application/pdf');
		expect(cvRes.headers.get('cache-control')).toBe('no-cache');
		const etag = cvRes.headers.get('etag');
		expect(etag).toBeTruthy();

		const cv304Res = await fetch(`${baseUrl}/go/cv`, {
			headers: { 'If-None-Match': etag as string },
			redirect: 'manual',
		});
		expect(cv304Res.status).toBe(304);

		const cvDlRes = await fetch(`${baseUrl}/go/cv?download=1`, { redirect: 'manual' });
		expect(cvDlRes.status).toBe(200);
		expect(cvDlRes.headers.get('content-disposition')).toContain('attachment;');

		// 11. Tecnologías y paginación /dashboard/github
		const techRes = await fetch(`${baseUrl}/dashboard/technologies`, {
			method: 'POST',
			headers: {
				Cookie: cookie,
				Origin: baseUrl,
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({
				csrf_token: csrfToken,
				action: 'upsert_tech',
				name: 'Zig E2E',
				slug: TEST_TECH_SLUG,
				kind: 'language',
				color_hex: '#F7A41D',
			}),
			redirect: 'manual',
		});
		expect(techRes.status).toBe(303);
		expect(techRes.headers.get('location')).toBe('/dashboard/technologies?ok=tech');

		const projectQuickJsonRes = await fetch(`${baseUrl}/dashboard/projects`, {
			method: 'POST',
			headers: {
				Cookie: cookie,
				Origin: baseUrl,
				Accept: 'application/json',
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({
				csrf_token: csrfToken,
				action: 'set_order',
				id: String(createdProjectId),
				display_order: '95',
			}),
			redirect: 'manual',
		});
		expect(projectQuickJsonRes.status).toBe(200);
		const projectQuickJson = (await projectQuickJsonRes.json()) as {
			ok: boolean;
			message: string;
		};
		expect(projectQuickJson.ok).toBe(true);
		expect(projectQuickJson.message).toContain('Orden');

		const githubPage2 = await fetch(`${baseUrl}/dashboard/github?page=2&filtro=all`, {
			headers: { Cookie: cookie },
		});
		expect(githubPage2.status).toBe(200);
		const githubPage2Html = await githubPage2.text();
		expect(githubPage2Html).toContain('Repositorios GitHub');
		expect(githubPage2Html).toContain('src="/admin-actions.js"');

		// 11b. Toggle métricas por fetch JSON sin redirección 303 ni querystring
		const repoToggleMatch =
			/name="action"\s+value="toggle_stats"[\s\S]{0,400}?name="repository_id"\s+value="(\d+)"[\s\S]{0,400}?name="next_val"\s+value="([01])"/.exec(
				githubPage2Html,
			);
		if (repoToggleMatch?.[1] && repoToggleMatch?.[2]) {
			const repoId = repoToggleMatch[1];
			const nextVal = repoToggleMatch[2];
			const toggleRes = await fetch(`${baseUrl}/dashboard/github`, {
				method: 'POST',
				headers: {
					Cookie: cookie,
					Origin: baseUrl,
					Accept: 'application/json',
					'Content-Type': 'application/x-www-form-urlencoded',
				},
				body: new URLSearchParams({
					csrf_token: csrfToken,
					action: 'toggle_stats',
					repository_id: repoId,
					next_val: nextVal,
				}),
				redirect: 'manual',
			});
			expect(toggleRes.status).toBe(200);
			const toggleJson = (await toggleRes.json()) as {
				ok: boolean;
				includeInLanguageStats: boolean;
			};
			expect(toggleJson.ok).toBe(true);
			expect(toggleJson.includeInLanguageStats).toBe(nextVal === '1');

			// Restaurar valor original
			await fetch(`${baseUrl}/dashboard/github`, {
				method: 'POST',
				headers: {
					Cookie: cookie,
					Origin: baseUrl,
					Accept: 'application/json',
					'Content-Type': 'application/x-www-form-urlencoded',
				},
				body: new URLSearchParams({
					csrf_token: csrfToken,
					action: 'toggle_stats',
					repository_id: repoId,
					next_val: nextVal === '1' ? '0' : '1',
				}),
				redirect: 'manual',
			});
		}

		// 12. Logout real e invalidación de acceso
		const logoutRes = await fetch(`${baseUrl}/logout`, {
			method: 'POST',
			headers: {
				Cookie: cookie,
				Origin: baseUrl,
				'Content-Type': 'application/x-www-form-urlencoded',
			},
			body: new URLSearchParams({ csrf_token: csrfToken }),
			redirect: 'manual',
		});
		expect(logoutRes.status).toBe(303);
		expect(logoutRes.headers.get('location')).toBe('/login');
		const clearedCookie = logoutRes.headers.get('set-cookie') ?? '';
		expect(clearedCookie).toContain('Max-Age=0');

		const afterLogoutDash = await fetch(`${baseUrl}/dashboard`, { redirect: 'manual' });
		expect(afterLogoutDash.status).toBe(302);
		expect(afterLogoutDash.headers.get('location')).toBe('/login');

		// Confirmar Tabs estrictos en este archivo de prueba también.
		const selfLines = readFileSync(resolve(ROOT, 'tests/e2e.standalone-http.test.ts'), 'utf8').split(
			/\r?\n/,
		);
		expect(selfLines.filter((line) => /^ +/.test(line))).toEqual([]);
	}, 25000);
});
