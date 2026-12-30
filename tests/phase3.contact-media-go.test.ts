import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { processContactRequest } from '../src/pages/api/contacto';
import { serveShortRedirect } from '../src/pages/go/[slug]';
import { serveContactVCard } from '../src/pages/go/contacto';
import { serveCvFile } from '../src/pages/go/cv';
import { serveMediaFile } from '../src/pages/media/[...path]';
import {
	CONTACT_FLASH_COOKIE_NAME,
	parseContactFlashFromCookieHeader,
} from '../src/server/contact-flash';
import { Database, type DbConnectionLike, type DbPoolLike } from '../src/server/db';
import { sendInquiryWebhookAlert } from '../src/server/repositories/inquiries.repo';
import { DEFAULT_SITE_SETTINGS, type SiteSettings } from '../src/server/repositories/settings.repo';
import {
	listAllShortLinks,
	upsertRedirectShortLink,
} from '../src/server/repositories/short-links.repo';
import {
	createSignedFormToken,
	hashClientIp,
	isSafeShortLinkTarget,
	resolveSafeStoragePath,
} from '../src/server/security';

const ROOT = resolve(import.meta.dirname, '..');

function readProjectFile(relativePath: string): string {
	return readFileSync(resolve(ROOT, relativePath), 'utf8');
}

function buildContactRequest(fields: Record<string, string | string[]>): Request {
	const formData = new FormData();
	for (const [key, value] of Object.entries(fields)) {
		if (Array.isArray(value)) {
			for (const item of value) {
				formData.append(key, item);
			}
		} else {
			formData.append(key, value);
		}
	}

	return new Request('http://localhost:4321/api/contacto', {
		method: 'POST',
		body: formData,
	});
}

beforeAll(() => {
	try {
		process.loadEnvFile(resolve(ROOT, '.env'));
	} catch {
		// CI sin archivo .env local.
	}
});

afterAll(async () => {
	await Database.getInstance().close();
});

describe('Seguridad anti path-traversal (/media/[...path])', () => {
	it('rechaza cualquier intento de traversal, doble codificación, byte nulo o extensión peligrosa', async () => {
		const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'portfolio-media-test-'));
		try {
			await fs.mkdir(path.join(tempRoot, 'media', 'projects'), { recursive: true });
			await fs.writeFile(path.join(tempRoot, 'media', 'projects', 'demo.webp'), Buffer.from('RIFFdemoWEBP'));

			const vectors = [
				'../../.env',
				'%2e%2e%2f.env',
				'%252e%252e%252f.env',
				'projects/../../../.env',
				'C:\\Windows\\win.ini',
				'/etc/passwd',
				'projects/demo.webp%00.png',
				'projects/shell.php',
			];

			for (const vector of vectors) {
				if (!vector.endsWith('.php')) {
					const resolved = await resolveSafeStoragePath(tempRoot, 'media', vector);
					expect(resolved, `Vector no bloqueado por resolveSafeStoragePath: ${vector}`).toBeNull();
				}
				const res = await serveMediaFile(vector, tempRoot);
				expect(res.status, `Status inesperado para ${vector}`).toBe(400);
			}

			const okRes = await serveMediaFile('projects/demo.webp', tempRoot);
			expect(okRes.status).toBe(200);
			expect(okRes.headers.get('Content-Type')).toBe('image/webp');
			expect(okRes.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
			expect(okRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
		} finally {
			await fs.rm(tempRoot, { recursive: true, force: true });
		}
	});
});

describe('POST /api/contacto (Anti-spam, PRG 303, rate-limit y webhook)', () => {
	it('rechaza silenciosamente honeypot lleno sin escribir en base de datos', async () => {
		const querySpy = vi.fn();
		const mockPool: DbPoolLike = {
			query: querySpy as unknown as DbPoolLike['query'],
			getConnection: vi.fn(async () => ({}) as DbConnectionLike),
			end: vi.fn(async () => {}),
		};

		const nowMs = 1_700_000_010_000;
		const req = buildContactRequest({
			return_to: '/cotizar',
			form_token: createSignedFormToken(nowMs - 5000),
			website_url: 'https://spam-bot.example',
			name: 'Bot Prueba',
			contact_channel: 'email',
			contact_info: 'bot@example.com',
			message: 'Mensaje automático de spam.',
		});

		const res = await processContactRequest(req, '198.51.100.10', {
			poolOverride: mockPool,
			nowMs,
		});

		expect(res.status).toBe(303);
		expect(res.headers.get('Location')).toBe('/gracias');
		const flash = parseContactFlashFromCookieHeader(res.headers.get('Set-Cookie'), '/gracias');
		expect(flash?.sent).toBe(true);
		expect(querySpy).not.toHaveBeenCalled();
	});

	it('bloquea envíos < 2.5s, firmas adulteradas, Open Redirect y ráfagas >= 5 en rate-limit', async () => {
		const nowMs = 1_700_000_020_000;
		const mockPoolRateLimited: DbPoolLike = {
			query: vi.fn(async () => [[{ total: 5 }], []]) as unknown as DbPoolLike['query'],
			getConnection: vi.fn(async () => ({}) as DbConnectionLike),
			end: vi.fn(async () => {}),
		};

		const tooFastReq = buildContactRequest({
			return_to: 'https://evil-redirect.example',
			form_token: createSignedFormToken(nowMs - 1000),
			website_url: '',
			name: 'Persona Apurada',
			contact_channel: 'whatsapp',
			contact_info: '+56912345678',
			message: 'Consulta enviada muy rápido.',
		});
		const tooFastRes = await processContactRequest(tooFastReq, '198.51.100.11', {
			poolOverride: mockPoolRateLimited,
			nowMs,
		});
		expect(tooFastRes.status).toBe(303);
		expect(tooFastRes.headers.get('Location')).toBe('/#contacto');
		expect(
			parseContactFlashFromCookieHeader(tooFastRes.headers.get('Set-Cookie'), '/')?.errorCode,
		).toBe('tiempo_invalido');

		const tamperedReq = buildContactRequest({
			return_to: '/cotizar',
			form_token: `${nowMs - 5000}.${'a'.repeat(64)}`,
			website_url: '',
			name: 'Firma Adulterada',
			contact_channel: 'whatsapp',
			contact_info: '+56912345678',
			message: 'Prueba de firma inválida.',
		});
		const tamperedRes = await processContactRequest(tamperedReq, '198.51.100.11', {
			poolOverride: mockPoolRateLimited,
			nowMs,
		});
		expect(tamperedRes.status).toBe(303);
		expect(tamperedRes.headers.get('Location')).toBe('/cotizar');
		const tamperedFlash = parseContactFlashFromCookieHeader(
			tamperedRes.headers.get('Set-Cookie'),
			'/cotizar',
		);
		expect(tamperedFlash?.errorCode).toBe('tiempo_invalido');
		expect(tamperedFlash?.values?.name).toBe('Firma Adulterada');

		const rateLimitedReq = buildContactRequest({
			return_to: '/cotizar',
			form_token: createSignedFormToken(nowMs - 5000),
			website_url: '',
			name: 'Usuario Frecuente',
			contact_channel: 'email',
			contact_info: 'usuario@ejemplo.cl',
			message: 'Mensaje válido que excede límite de envíos.',
		});
		const rateLimitedRes = await processContactRequest(rateLimitedReq, '198.51.100.12', {
			poolOverride: mockPoolRateLimited,
			nowMs,
		});
		expect(rateLimitedRes.status).toBe(303);
		expect(rateLimitedRes.headers.get('Location')).toBe('/cotizar');
		expect(
			parseContactFlashFromCookieHeader(rateLimitedRes.headers.get('Set-Cookie'), '/cotizar')
				?.errorCode,
		).toBe('limite_envios');
	});

	it('devuelve errores detallados por campo en cookie flash firmada preservando valores y rechazando manipulación', async () => {
		const nowMs = 1_700_000_030_000;
		const badEmailReq = buildContactRequest({
			return_to: '/cotizar',
			form_token: createSignedFormToken(nowMs - 5000),
			website_url: '',
			project_types: ['Sitio web / Aplicación web'],
			name: 'A',
			contact_channel: 'email',
			contact_info: 'no-es-correo',
			message: 'Hola',
		});
		const badEmailRes = await processContactRequest(badEmailReq, '198.51.100.15', { nowMs });
		expect(badEmailRes.status).toBe(303);
		expect(badEmailRes.headers.get('Location')).toBe('/cotizar');
		const setCookie = badEmailRes.headers.get('Set-Cookie') ?? '';
		expect(setCookie).toContain(`${CONTACT_FLASH_COOKIE_NAME}=`);
		const flash = parseContactFlashFromCookieHeader(setCookie, '/cotizar');
		expect(flash?.errorCode).toBe('datos_invalidos');
		expect(flash?.fieldErrors?.name).toContain('al menos 2 caracteres');
		expect(flash?.fieldErrors?.contact_info).toContain('correo electrónico');
		expect(flash?.fieldErrors?.message).toContain('mínimo 5 caracteres');
		expect(flash?.values?.contact_info).toBe('no-es-correo');
		expect(flash?.values?.project_types).toEqual(['Sitio web / Aplicación web']);

		// Cookie manipulada debe descartarse
		expect(
			parseContactFlashFromCookieHeader(`${CONTACT_FLASH_COOKIE_NAME}=tampered.${'f'.repeat(64)}`),
		).toBeNull();

		// Teléfono sin suficientes dígitos también marca contact_info
		const badPhoneReq = buildContactRequest({
			return_to: '/',
			form_token: createSignedFormToken(nowMs - 5000),
			website_url: '',
			name: 'Carlos Rojas',
			contact_channel: 'whatsapp',
			contact_info: 'hola',
			message: 'Necesito ayuda con un sistema web.',
		});
		const badPhoneRes = await processContactRequest(badPhoneReq, '198.51.100.16', { nowMs });
		expect(badPhoneRes.headers.get('Location')).toBe('/#contacto');
		const phoneFlash = parseContactFlashFromCookieHeader(
			badPhoneRes.headers.get('Set-Cookie'),
			'/',
		);
		expect(phoneFlash?.fieldErrors?.contact_info).toContain('7 dígitos');
	});

	it('persiste consulta válida en MySQL 8.4.3, responde PRG 303 y tolera fallo de webhook', async () => {
		const db = Database.getInstance();
		const testIp = '198.51.100.77';
		const ipHash = hashClientIp(testIp);
		const nowMs = Date.now();
		const failingFetch = vi.fn(async () => {
			throw new Error('Webhook timeout simulado');
		}) as unknown as typeof fetch;

		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const req = buildContactRequest({
				return_to: '/cotizar',
				form_token: createSignedFormToken(nowMs - 5000),
				website_url: '',
				project_types: ['Sistema de Gestión / Inventario', 'Automatización / Reportes'],
				name: 'Lucía Prueba Fase 3',
				contact_channel: 'whatsapp',
				contact_info: '+56 9 8765 4321',
				message: 'Necesito ordenar el inventario semanal del almacén.',
			});

			const res = await processContactRequest(req, testIp, {
				fetchImpl: failingFetch,
				nowMs,
			});

			expect(res.status).toBe(303);
			expect(res.headers.get('Location')).toBe('/gracias');
			const sentFlash = parseContactFlashFromCookieHeader(
				res.headers.get('Set-Cookie'),
				'/gracias',
			);
			expect(sentFlash?.sent).toBe(true);
			expect(sentFlash?.senderName).toBe('Lucía Prueba Fase 3');

			const rows = await db.query<RowDataPacket[]>(
				'SELECT id, name, contact_channel, contact_info FROM contact_inquiries WHERE ip_hash = ?',
				[ipHash],
			);
			expect(rows.length).toBeGreaterThanOrEqual(1);
			expect(rows[0].name).toBe('Lucía Prueba Fase 3');
			expect(rows[0].contact_channel).toBe('whatsapp');

			const webhookResult = await sendInquiryWebhookAlert(
				{
					id: Number(rows[0].id),
					name: 'Lucía Prueba Fase 3',
					contactChannel: 'whatsapp',
					contactInfo: '+56 9 8765 4321',
					projectTypes: ['Sistema de Gestión / Inventario'],
					message: 'Prueba',
				},
				{
					webhookUrl: 'https://ntfy.example/topic-privado',
					timeoutMs: 1000,
					fetchImpl: failingFetch,
				},
			);
			expect(webhookResult.sent).toBe(false);
		} finally {
			warnSpy.mockRestore();
			await db.execute('DELETE FROM contact_inquiries WHERE ip_hash = ?', [ipHash]);
		}
	});
});

describe('Módulo /go/* (302, CV PDF, vCard .vcf y tarjeta digital)', () => {
	it('/go/[slug] responde 302 e incrementa short_links.clicks en MySQL', async () => {
		const db = Database.getInstance();
		const [beforeRows] = [
			await db.query<RowDataPacket[]>('SELECT clicks FROM short_links WHERE slug = ?', ['github']),
		];
		const initialClicks = Number(beforeRows[0].clicks);

		try {
			const res = await serveShortRedirect('github');
			expect(res.status).toBe(302);
			expect(res.headers.get('Location')).toContain('https://github.com/');
			expect(res.headers.get('Cache-Control')).toBe('no-store');

			const afterRows = await db.query<RowDataPacket[]>(
				'SELECT clicks FROM short_links WHERE slug = ?',
				['github'],
			);
			expect(Number(afterRows[0].clicks)).toBe(initialClicks + 1);
		} finally {
			await db.execute('UPDATE short_links SET clicks = ? WHERE slug = ?', [
				initialClicks,
				'github',
			]);
		}
	});

	it('auto-provisiona rutas del sistema, rechaza sobrescribirlas y permite alias hacia rutas internas seguras', async () => {
		expect(isSafeShortLinkTarget('https://example.com')).toBe(true);
		expect(isSafeShortLinkTarget('/go/cv')).toBe(true);
		expect(isSafeShortLinkTarget('/go/tarjeta')).toBe(true);
		expect(isSafeShortLinkTarget('/cotizar')).toBe(true);
		expect(isSafeShortLinkTarget('//evil.com')).toBe(false);
		expect(isSafeShortLinkTarget('/\\evil.com')).toBe(false);
		expect(isSafeShortLinkTarget('javascript:alert(1)')).toBe(false);
		expect(isSafeShortLinkTarget('data:text/html,x')).toBe(false);
		expect(isSafeShortLinkTarget('relative-without-slash')).toBe(false);

		const links = await listAllShortLinks();
		const slugs = links.map((l) => l.slug);
		expect(slugs).toEqual(expect.arrayContaining(['cv', 'contacto', 'tarjeta']));

		await expect(
			upsertRedirectShortLink({
				slug: 'cv',
				targetUrl: 'https://example.com/cv',
				label: 'Intento reservado',
			}),
		).rejects.toThrow(/reservado/);

		const db = Database.getInstance();
		const aliasSlug = 'alias-tarjeta-test';
		try {
			await upsertRedirectShortLink({
				slug: aliasSlug,
				targetUrl: '/go/tarjeta',
				label: 'Alias Tarjeta Test',
			});
			const res = await serveShortRedirect(aliasSlug);
			expect(res.status).toBe(302);
			expect(res.headers.get('Location')).toBe('/go/tarjeta');
		} finally {
			await db.execute('DELETE FROM short_links WHERE slug = ?', [aliasSlug]);
		}
	});

	it('/go/cv valida magic bytes %PDF-, ETag, 304 e inline vs ?download=1', async () => {
		const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'portfolio-cv-test-'));
		const docsDir = path.join(tempRoot, 'documents');
		await fs.mkdir(docsDir, { recursive: true });

		const validPdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
		const validSha = crypto.createHash('sha256').update(validPdfBytes).digest('hex');
		await fs.writeFile(path.join(docsDir, 'cv-actual.pdf'), validPdfBytes);
		await fs.writeFile(path.join(docsDir, 'falso.pdf'), Buffer.from('<html>No es PDF</html>'));

		const mockPool: DbPoolLike = {
			query: vi.fn(async () => [[], []]) as unknown as DbPoolLike['query'],
			getConnection: vi.fn(async () => ({}) as DbConnectionLike),
			end: vi.fn(async () => {}),
		};

		const settings: SiteSettings = {
			...DEFAULT_SITE_SETTINGS,
			cvFilePath: 'cv-actual.pdf',
			cvDownloadName: 'CV-Vicente-Ferrer.pdf',
			cvSha256: validSha,
		};

		try {
			const inlineRes = await serveCvFile(
				new Request('http://localhost:4321/go/cv'),
				new URL('http://localhost:4321/go/cv'),
				{ poolOverride: mockPool, storageRoot: tempRoot, settingsOverride: settings },
			);
			expect(inlineRes.status).toBe(200);
			expect(inlineRes.headers.get('Content-Type')).toBe('application/pdf');
			expect(inlineRes.headers.get('Cache-Control')).toBe('no-cache');
			expect(inlineRes.headers.get('ETag')).toBe(`"${validSha}"`);
			expect(inlineRes.headers.get('Content-Disposition')).toBe(
				'inline; filename="CV-Vicente-Ferrer.pdf"',
			);

			const downloadRes = await serveCvFile(
				new Request('http://localhost:4321/go/cv?download=1'),
				new URL('http://localhost:4321/go/cv?download=1'),
				{ poolOverride: mockPool, storageRoot: tempRoot, settingsOverride: settings },
			);
			expect(downloadRes.headers.get('Content-Disposition')).toBe(
				'attachment; filename="CV-Vicente-Ferrer.pdf"',
			);

			const notModifiedRes = await serveCvFile(
				new Request('http://localhost:4321/go/cv', {
					headers: { 'if-none-match': `"${validSha}"` },
				}),
				new URL('http://localhost:4321/go/cv'),
				{ poolOverride: mockPool, storageRoot: tempRoot, settingsOverride: settings },
			);
			expect(notModifiedRes.status).toBe(304);

			const fakeRes = await serveCvFile(
				new Request('http://localhost:4321/go/cv'),
				new URL('http://localhost:4321/go/cv'),
				{
					poolOverride: mockPool,
					storageRoot: tempRoot,
					settingsOverride: { ...settings, cvFilePath: 'falso.pdf', cvSha256: '' },
				},
			);
			expect(fakeRes.status).toBe(404);
		} finally {
			await fs.rm(tempRoot, { recursive: true, force: true });
		}
	});

	it('/go/contacto genera vCard .vcf válida con escape RFC 6350', async () => {
		const mockPool: DbPoolLike = {
			query: vi.fn(async () => [[], []]) as unknown as DbPoolLike['query'],
			getConnection: vi.fn(async () => ({}) as DbConnectionLike),
			end: vi.fn(async () => {}),
		};

		const res = await serveContactVCard({
			poolOverride: mockPool,
			siteUrl: 'https://vicenteferrer.example',
			settingsOverride: {
				...DEFAULT_SITE_SETTINGS,
				contactName: 'Vicente Ferrer',
				contactTitle: 'Software; Sistemas, Web',
				contactPhone: '+56 9 0000 0000',
				contactEmail: 'hola@vicenteferrer.example',
				contactLocation: 'Santiago, Chile',
			},
		});

		const body = await res.text();
		expect(res.status).toBe(200);
		expect(res.headers.get('Content-Type')).toBe('text/vcard; charset=utf-8');
		expect(body).toContain('BEGIN:VCARD');
		expect(body).toContain('TITLE:Software\\; Sistemas\\, Web');
		expect(body).toContain('END:VCARD');
	});

	it('/go/tarjeta usa MinimalCardLayout, 0 JS y 5 botones táctiles >= 52px; todo usa Tabs', () => {
		const tarjeta = readProjectFile('src/pages/go/tarjeta.astro');
		expect(tarjeta.toLowerCase()).not.toContain('<script');
		expect(tarjeta).toContain('MinimalCardLayout');
		expect(tarjeta.match(/btn-card-lg/g)?.length).toBe(5);
		expect(tarjeta).toContain("localizedPath('vcard', locale)");

		const phase3Files = [
			'src/server/db.ts',
			'src/server/security.ts',
			'src/server/contact-flash.ts',
			'src/server/repositories/inquiries.repo.ts',
			'src/server/repositories/short-links.repo.ts',
			'src/pages/api/contacto.ts',
			'src/pages/media/[...path].ts',
			'src/pages/go/cv.ts',
			'src/pages/go/contacto.ts',
			'src/pages/go/tarjeta.astro',
			'src/pages/go/[slug].ts',
			'src/components/public/QuickContactForm.astro',
			'src/pages/cotizar.astro',
			'src/pages/gracias.astro',
			'database/seeds/dev-seed.mjs',
			'tests/phase3.contact-media-go.test.ts',
		];

		for (const file of phase3Files) {
			const lines = readProjectFile(file).split(/\r?\n/);
			const badLines = lines.filter((line) => /^ +/.test(line));
			expect(badLines, `Espacios al inicio detectados en ${file}`).toEqual([]);
		}
	});
});
