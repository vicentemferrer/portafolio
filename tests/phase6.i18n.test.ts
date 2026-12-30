import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	detectLocaleFromPath,
	getAlternatePaths,
	getDictionary,
	localizedPath,
	resolveQueryLocale,
	switchLocalePath,
} from '../src/i18n';
import { processContactRequest } from '../src/pages/api/contacto';
import { serveCvFile } from '../src/pages/go/cv';
import {
	buildContactFlashCookieHeader,
	parseContactFlashFromCookieHeader,
} from '../src/server/contact-flash';
import { Database } from '../src/server/db';
import type { GitHubClientLike } from '../src/server/github/client';
import {
	parsePortfolioTranslationDoc,
	selectPortfolioTranslationDoc,
} from '../src/server/github/portfolio-doc';
import { runGitHubSync } from '../src/server/github/sync-service';
import { renderSafeMarkdown } from '../src/server/markdown';
import { MediaValidationError, saveCvPdfUpload } from '../src/server/media';
import {
	getPublishedFilterOptions,
	getPublishedProjects,
	resolveProjectBySlug,
	upsertAdminProjectTranslation,
} from '../src/server/repositories/projects.repo';
import {
	DEFAULT_SITE_SETTINGS,
	localizeSiteSettings,
	resolveCvForLocale,
} from '../src/server/repositories/settings.repo';
import { createSignedFormToken } from '../src/server/security';

const ROOT = path.resolve(import.meta.dirname, '..');

const FAKE_PDF_ES = Buffer.from('%PDF-1.4\n% Spanish CV\n%%EOF\n', 'utf8');
const FAKE_PDF_EN = Buffer.from('%PDF-1.4\n% English CV\n%%EOF\n', 'utf8');
const ONE_BY_ONE_PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
	'base64',
);

beforeAll(() => {
	try {
		process.loadEnvFile(path.resolve(ROOT, '.env'));
	} catch {
		// Entorno CI sin .env local.
	}
});

afterAll(async () => {
	await Database.getInstance().close();
});

describe('i18n routing y detección estricta (src/i18n/routes.ts)', () => {
	it('evita falsos positivos como /energia al detectar idioma por ruta', () => {
		expect(detectLocaleFromPath('/')).toBe('es');
		expect(detectLocaleFromPath('/energia')).toBe('es');
		expect(detectLocaleFromPath('/proyectos/energia-solar')).toBe('es');
		expect(detectLocaleFromPath('/en')).toBe('en');
		expect(detectLocaleFromPath('/en/')).toBe('en');
		expect(detectLocaleFromPath('/en/projects')).toBe('en');
		expect(detectLocaleFromPath('/en/projects/my-app')).toBe('en');
	});

	it('resuelve ?lang=en de forma segura para /go/*', () => {
		expect(resolveQueryLocale(new URL('https://example.com/go/cv'))).toBe('es');
		expect(resolveQueryLocale(new URL('https://example.com/go/cv?lang=es'))).toBe('es');
		expect(resolveQueryLocale(new URL('https://example.com/go/cv?lang=fr'))).toBe('es');
		expect(resolveQueryLocale(new URL('https://example.com/go/cv?lang=en'))).toBe('en');
		expect(resolveQueryLocale(new URL('https://example.com/go/cv?lang=EN'))).toBe('en');
	});

	it('traduce rutas bidireccionalmente, conserva ?tech= y limpia categoría', () => {
		expect(switchLocalePath('/proyectos?categoria=Sistemas&tech=typescript', 'en')).toBe(
			'/en/projects?tech=typescript',
		);
		expect(switchLocalePath('/en/projects?category=Web+Apps&tech=astro', 'es')).toBe(
			'/proyectos?tech=astro',
		);
		expect(switchLocalePath('/proyectos/mi-app', 'en')).toBe('/en/projects/mi-app');
		expect(switchLocalePath('/en/projects/mi-app', 'es')).toBe('/proyectos/mi-app');
		expect(switchLocalePath('/sobre-mi', 'en')).toBe('/en/about');
		expect(switchLocalePath('/en/quote', 'es')).toBe('/cotizar');
		expect(getAlternatePaths('/en/projects/mi-app')).toEqual({
			es: '/proyectos/mi-app',
			en: '/en/projects/mi-app',
			xDefault: '/proyectos/mi-app',
		});
		expect(localizedPath('card', 'en')).toBe('/go/tarjeta?lang=en');
		expect(localizedPath('cv', 'es')).toBe('/go/cv');
	});
});

describe('Contact Flash y POST /api/contacto bilingüe', () => {
	it('serializa y parsea claves semánticas + locale sin perder compatibilidad', () => {
		const header = buildContactFlashCookieHeader(
			{
				target: 'quote',
				locale: 'en',
				errorCode: 'datos_invalidos',
				fieldErrors: { name: 'Enter your full name.' },
				values: {
					name: 'A',
					contact_channel: 'email',
					contact_info: 'bad',
					message: 'Hello world',
					project_types: ['Website / Web application'],
				},
			},
			false,
		);
		const cookiePair = header.split(';')[0];

		expect(parseContactFlashFromCookieHeader(cookiePair, 'quote', 'es')).toBeNull();
		const parsed = parseContactFlashFromCookieHeader(cookiePair, 'quote', 'en');
		expect(parsed?.target).toBe('quote');
		expect(parsed?.locale).toBe('en');
		expect(parsed?.values?.contact_info).toBe('bad');
		expect(parsed?.fieldErrors?.name).toBe('Enter your full name.');
	});

	it('redirige errores de /en/quote a /en/quote con mensajes en inglés', async () => {
		const issuedAt = 1_700_000_000_000;
		const token = createSignedFormToken(issuedAt);
		const form = new FormData();
		form.set('form_source', 'quote');
		form.set('locale', 'en');
		form.set('form_token', token);
		form.set('name', 'A');
		form.set('contact_channel', 'email');
		form.set('contact_info', 'not-an-email');
		form.set('message', 'Need a new system');

		const req = new Request('http://127.0.0.1/api/contacto', {
			method: 'POST',
			body: form,
		});

		const res = await processContactRequest(req, '127.0.0.1', { nowMs: issuedAt + 5000 });
		expect(res.status).toBe(303);
		expect(res.headers.get('location')).toBe('/en/quote');

		const setCookie = res.headers.get('set-cookie') ?? '';
		const flash = parseContactFlashFromCookieHeader(setCookie.split(';')[0], 'quote', 'en');
		const enDict = getDictionary('en');
		expect(flash?.fieldErrors?.name).toBe(enDict.contact.validation.nameMin);
		expect(flash?.fieldErrors?.contact_info).toBe(enDict.contact.validation.contactInfoEmail);
	});
});

describe('CV PDF aislado por idioma y fallback (/go/cv)', () => {
	it('aísla archivos cv-es-*.pdf vs cv-en-*.pdf y sirve Content-Language correcto', async () => {
		const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-i18n-cv-'));
		try {
			const esUpload = await saveCvPdfUpload(
				{
					size: FAKE_PDF_ES.byteLength,
					name: 'CV-ES.pdf',
					arrayBuffer: async () => Uint8Array.from(FAKE_PDF_ES).buffer,
				},
				{ storageRoot: tmpRoot, locale: 'es' },
			);
			const enUpload = await saveCvPdfUpload(
				{
					size: FAKE_PDF_EN.byteLength,
					name: 'CV-EN.pdf',
					arrayBuffer: async () => Uint8Array.from(FAKE_PDF_EN).buffer,
				},
				{ storageRoot: tmpRoot, locale: 'en' },
			);

			expect(esUpload.filePath).toMatch(/^cv-es-[a-f0-9]{12}\.pdf$/);
			expect(enUpload.filePath).toMatch(/^cv-en-[a-f0-9]{12}\.pdf$/);

			// Reemplazar el PDF ES no debe borrar el PDF EN.
			const esReplaced = await saveCvPdfUpload(
				{
					size: FAKE_PDF_ES.byteLength,
					name: 'CV-ES-v2.pdf',
					arrayBuffer: async () => Uint8Array.from(FAKE_PDF_ES).buffer,
				},
				{ storageRoot: tmpRoot, locale: 'es', previousFilePath: esUpload.filePath },
			);
			expect(esReplaced.filePath).toBe(esUpload.filePath);

			const settingsBoth = {
				...DEFAULT_SITE_SETTINGS,
				contactTitleEn: 'Software Engineer',
				cvFilePath: esUpload.filePath,
				cvSha256: esUpload.sha256,
				cvDownloadName: 'CV-ES.pdf',
				cvFilePathEn: enUpload.filePath,
				cvSha256En: enUpload.sha256,
				cvDownloadNameEn: 'CV-EN.pdf',
			};

			expect(localizeSiteSettings(settingsBoth, 'en').contactTitle).toBe('Software Engineer');
			expect(resolveCvForLocale(settingsBoth, 'en').resolvedLocale).toBe('en');

			const resEn = await serveCvFile(
				new Request('http://127.0.0.1/go/cv?lang=en'),
				new URL('http://127.0.0.1/go/cv?lang=en'),
				{ storageRoot: tmpRoot, settingsOverride: settingsBoth },
			);
			expect(resEn.status).toBe(200);
			expect(resEn.headers.get('content-language')).toBe('en-US');
			expect(resEn.headers.get('content-disposition')).toContain('CV-EN.pdf');
			expect(resEn.headers.get('etag')).toBe(`"${enUpload.sha256}"`);

			// Fallback automático al CV ES cuando no hay PDF EN.
			const settingsOnlyEs = {
				...settingsBoth,
				cvFilePathEn: '',
				cvSha256En: '',
			};
			const resFallback = await serveCvFile(
				new Request('http://127.0.0.1/go/cv?lang=en'),
				new URL('http://127.0.0.1/go/cv?lang=en'),
				{ storageRoot: tmpRoot, settingsOverride: settingsOnlyEs },
			);
			expect(resFallback.status).toBe(200);
			expect(resFallback.headers.get('content-language')).toBe('es-CL');
			expect(resFallback.headers.get('content-disposition')).toContain('CV-ES.pdf');
		} finally {
			await fs.rm(tmpRoot, { recursive: true, force: true });
		}
	});
});

describe('Parser PORTFOLIO.en.md', () => {
	it('prioriza PORTFOLIO.en.md sobre .github/portfolio.en.md y normaliza rutas de galería', () => {
		const picked = selectPortfolioTranslationDoc(
			{ oid: 'en-root', text: '# EN' },
			{ oid: 'en-gh', text: '# EN GH' },
		);
		expect(picked?.path).toBe('PORTFOLIO.en.md');

		const parsed = parsePortfolioTranslationDoc(`---
title: Inventory System
tagline: Fast inventory management
category: Internal Systems
role: Lead Developer
highlights:
  - Reduced processing time by 40%
gallery:
  - path: ./docs/portfolio/01-home.png
    alt: Dashboard view
    caption: Main metrics
---
## The problem
Manual spreadsheets slowed operations.`);

		expect(parsed.title).toBe('Inventory System');
		expect(parsed.category).toBe('Internal Systems');
		expect(parsed.gallery).toEqual([
			{
				path: 'docs/portfolio/01-home.png',
				alt: 'Dashboard view',
				caption: 'Main metrics',
			},
		]);
		expect(parsed.contentMd).toContain('## The problem');
	});
});

describe('Integración MySQL overlay i18n y GitHub Sync', () => {
	it('resuelve fallback/traducción, filtros por categoría EN y sync independiente de manual_override', async () => {
		const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-i18n-sync-'));
		const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
		const slugTranslated = `i18n-sync-proj-${suffix}`;
		const ghRepoId = 900_000_000 + Math.floor(Math.random() * 99_999);
		const ghInstId = 800_000_000 + Math.floor(Math.random() * 99_999);
		const nodeId = `R_i18n_${suffix}`;
		const fullName = `test-owner/i18n-${suffix}`;

		const db = Database.getInstance();

		try {
			const restRepo = {
				githubRepoId: ghRepoId,
				githubNodeId: nodeId,
				owner: 'test-owner',
				name: `i18n-${suffix}`,
				fullName,
				description: 'Repo de prueba i18n',
				homepageUrl: null,
				htmlUrl: `https://github.com/${fullName}`,
				defaultBranch: 'main',
				isPrivate: true,
				isArchived: false,
				primaryLanguage: 'TypeScript',
				repoCreatedAt: new Date(),
				repoPushedAt: new Date(),
			};

			const clientV1: GitHubClientLike = {
				async listInstallations() {
					return [
						{
							githubInstallationId: ghInstId,
							accountLogin: `i18n-acc-${suffix}`,
							accountType: 'User',
						},
					];
				},
				async listInstallationRepositories() {
					return [restRepo];
				},
				async getInstallationRepository() {
					return restRepo;
				},
				async fetchRepositoriesGraphQL() {
					return {
						rateLimitRemaining: 4999,
						reposByNodeId: new Map([
							[
								nodeId,
								{
									nodeId,
									latestVersion: null,
									topics: [],
									languages: [{ name: 'TypeScript', bytes: 1000, color: '#3178C6' }],
									rootPortfolioDoc: {
										oid: 'sha-es-1',
										text: `---
title: Proyecto Base ES
slug: ${slugTranslated}
tagline: Resumen en español
category: Sistemas ES
role: Desarrollador Full-Stack
published: true
highlights:
  - Logro ES 1
gallery:
  - path: docs/portfolio/01.png
    alt: Vista ES
    caption: Leyenda ES
---
## Problema
Texto base en español.`,
									},
									githubPortfolioDoc: null,
									rootPortfolioEnDoc: {
										oid: 'sha-en-1',
										text: `---
title: Base Project EN
tagline: Summary in English
category: Systems EN
role: Full-Stack Developer
highlights:
  - EN Outcome 1
gallery:
  - path: ./docs/portfolio/01.png
    alt: EN View
    caption: EN Caption
---
## Problem
English body content.`,
									},
									githubPortfolioEnDoc: null,
								},
							],
						]),
					};
				},
				async fetchRepoFileBlob() {
					return { oid: 'blob-img-1', buffer: ONE_BY_ONE_PNG };
				},
			};

			// 1) Alta inicial de espejo vía sync global (reintenta si phase5 sostiene el lock GET_LOCK)
			const runSyncWithRetry = async (opts: Parameters<typeof runGitHubSync>[0]) => {
				for (let attempt = 0; attempt < 25; attempt += 1) {
					const result = await runGitHubSync(opts);
					if (result.status !== 'busy') {
						return result;
					}
					await new Promise((r) => setTimeout(r, 150));
				}
				return runGitHubSync(opts);
			};

			const syncGlobal = await runSyncWithRetry({ scope: 'all', client: clientV1, storageRoot: tmpRoot });
			expect(syncGlobal.status).toBe('success');

			const repoRows = await db.query<Array<{ id: number } & import('mysql2/promise').RowDataPacket>>(
				'SELECT id FROM github_repositories WHERE github_repo_id = ? LIMIT 1',
				[ghRepoId],
			);
			const repoDbId = Number(repoRows[0]?.id);
			expect(repoDbId).toBeGreaterThan(0);

			// 2) Sync individual importa ES + imagen + EN + project_media_translations
			const sync1 = await runSyncWithRetry({
				scope: 'repository',
				repositoryId: repoDbId,
				client: clientV1,
				storageRoot: tmpRoot,
			});
			expect(sync1.status).toBe('success');
			expect(sync1.projectsUpdated).toBe(1);

			// Verificar lectura en EN + filtro por categoría EN
			const resolvedEn = await resolveProjectBySlug(slugTranslated, { locale: 'en' });
			expect(resolvedEn.kind).toBe('found');
			if (resolvedEn.kind === 'found') {
				expect(resolvedEn.project.isTranslated).toBe(true);
				expect(resolvedEn.project.title).toBe('Base Project EN');
				expect(resolvedEn.project.category).toBe('Systems EN');
				expect(resolvedEn.project.highlights).toEqual(['EN Outcome 1']);
				expect(resolvedEn.project.media[0]?.altText).toBe('EN View');
				expect(resolvedEn.project.media[0]?.caption).toBe('EN Caption');
			}

			const enFilterOpts = await getPublishedFilterOptions(undefined, 'en');
			expect(enFilterOpts.categories.some((c) => c.name === 'Systems EN')).toBe(true);

			const enFiltered = await getPublishedProjects({ categoria: 'Systems EN', locale: 'en' });
			expect(enFiltered.some((p) => p.slug === slugTranslated)).toBe(true);

			// 3) Poner ES en manual_override NO debe bloquear actualización de PORTFOLIO.en.md
			const projRows = await db.query<Array<{ id: number } & import('mysql2/promise').RowDataPacket>>(
				'SELECT id FROM projects WHERE slug = ? LIMIT 1',
				[slugTranslated],
			);
			const projectId = Number(projRows[0]?.id);
			await db.execute("UPDATE projects SET sync_mode = 'manual_override' WHERE id = ?", [
				projectId,
			]);

			const clientV2: GitHubClientLike = {
				...clientV1,
				async fetchRepositoriesGraphQL() {
					const base = await clientV1.fetchRepositoriesGraphQL(ghInstId, [nodeId]);
					const data = base.reposByNodeId.get(nodeId)!;
					data.rootPortfolioEnDoc = {
						oid: 'sha-en-2',
						text: `---
title: Updated Project EN
tagline: Updated English summary
category: Systems EN
role: Lead Engineer
---
## Problem
Updated EN text.`,
					};
					return base;
				},
			};

			const sync2 = await runSyncWithRetry({
				scope: 'repository',
				repositoryId: repoDbId,
				client: clientV2,
				storageRoot: tmpRoot,
			});
			expect(sync2.status).toBe('success');

			const afterOverride = await resolveProjectBySlug(slugTranslated, { locale: 'en' });
			expect(afterOverride.kind).toBe('found');
			if (afterOverride.kind === 'found') {
				expect(afterOverride.project.title).toBe('Updated Project EN');
				expect(afterOverride.project.highlights).toEqual(['Logro ES 1']); // fallback de campo vacío
			}

			// 4) Verificar que .en.md sin cambios no pisa una traducción manual_override
			await upsertAdminProjectTranslation(projectId, 'en', {
				syncMode: 'manual_override',
				title: 'Custom Admin EN',
				tagline: 'Custom tagline',
				category: 'Systems EN',
				role: 'Architect',
				contentMd: '## Overview\nManually edited.',
				highlights: ['Manual highlight'],
				contributionMeta: null,
				testimonial: null,
			});

			await runSyncWithRetry({
				scope: 'repository',
				repositoryId: repoDbId,
				client: clientV2,
				storageRoot: tmpRoot,
			});

			const afterEnOverride = await resolveProjectBySlug(slugTranslated, { locale: 'en' });
			expect(afterEnOverride.kind).toBe('found');
			if (afterEnOverride.kind === 'found') {
				expect(afterEnOverride.project.title).toBe('Custom Admin EN');
			}
		} finally {
			await db.execute('DELETE FROM projects WHERE slug = ?', [slugTranslated]);
			await db.execute('DELETE FROM github_repositories WHERE github_repo_id = ?', [ghRepoId]);
			await db.execute('DELETE FROM github_installations WHERE github_installation_id = ?', [
				ghInstId,
			]);
			await fs.rm(tmpRoot, { recursive: true, force: true });
		}
	});
});

describe('Reglas Zero-JS e indentación Tabs en archivos i18n nuevos', () => {
	it('mantiene 0 <script> tags en vistas y páginas /en/* y usa Tabs', async () => {
		const publicFiles = [
			'src/views/HomeView.astro',
			'src/views/ProjectsCatalogView.astro',
			'src/views/ProjectDetailView.astro',
			'src/views/AboutView.astro',
			'src/views/QuoteView.astro',
			'src/views/ThanksView.astro',
			'src/pages/en/index.astro',
			'src/pages/en/projects/index.astro',
			'src/pages/en/projects/[slug].astro',
			'src/pages/en/about.astro',
			'src/pages/en/quote.astro',
			'src/pages/en/thanks.astro',
			'src/i18n/config.ts',
			'src/i18n/routes.ts',
			'src/i18n/dictionaries/types.ts',
			'src/i18n/dictionaries/es.ts',
			'src/i18n/dictionaries/en.ts',
			'src/i18n/index.ts',
		];

		for (const relPath of publicFiles) {
			const content = await fs.readFile(path.resolve(ROOT, relPath), 'utf8');
			if (relPath.endsWith('.astro')) {
				expect(content.toLowerCase(), `Script detectado en ${relPath}`).not.toContain('<script');
			}
			for (const line of content.split(/\r?\n/)) {
				if (/^( {2,}|\t+ )/.test(line) && !line.trimStart().startsWith('*')) {
					throw new Error(`Indentación con espacios detectada en ${relPath}: "${line.slice(0, 40)}"`);
				}
			}
		}
	});
});

describe('Pruebas adversariales i18n (SQLi, XSS, Traversal, Open Redirect, CSRF/Flash, Privacidad, Sync)', () => {
	it('neutraliza SQLi en filtros de categoría/tecnología EN y resolución de slug EN', async () => {
		const filtered = await getPublishedProjects({
			categoria: "' OR 1=1 -- ",
			tech: "'; DROP TABLE project_translations; --",
			locale: 'en',
		});
		expect(filtered).toEqual([]);

		const bySlug = await resolveProjectBySlug("' UNION SELECT 1,2,3 -- ", { locale: 'en' });
		expect(bySlug.kind).toBe('not_found');
	});

	it('elimina payloads XSS en cuerpo Markdown traducido (PORTFOLIO.en.md)', () => {
		const parsed = parsePortfolioTranslationDoc(`---
title: XSS Test EN
---
## Overview

<script>alert('xss')</script>

<img src="x" onerror="alert(1)" />

<iframe src="https://evil.example"></iframe>

[Click me](javascript:alert(2))

[Data link](data:text/html,<script>alert(3)</script>)

[Safe](https://example.com)`);

		const safeHtml = renderSafeMarkdown(parsed.contentMd);
		expect(safeHtml.toLowerCase()).not.toContain('<script');
		expect(safeHtml.toLowerCase()).not.toContain('<iframe');
		expect(safeHtml.toLowerCase()).not.toContain('<img');
		expect(safeHtml.toLowerCase()).not.toContain('onerror');
		expect(safeHtml.toLowerCase()).not.toContain('href="javascript:');
		expect(safeHtml.toLowerCase()).not.toContain('href="data:');
		expect(safeHtml).toContain('href="https://example.com"');
	});

	it('bloquea path traversal y parameter tampering en ?lang=, CV EN y MIME spoofing', async () => {
		expect(resolveQueryLocale(new URL('https://example.com/go/cv?lang=../../.env'))).toBe('es');
		expect(resolveQueryLocale(new URL('https://example.com/go/cv?lang=<script>'))).toBe('es');
		expect(resolveQueryLocale(new URL('https://example.com/go/cv?lang=en/../../etc/passwd'))).toBe(
			'es',
		);

		const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-i18n-adv-cv-'));
		try {
			const uploaded = await saveCvPdfUpload(
				{
					size: FAKE_PDF_EN.byteLength,
					name: '../../evil.pdf',
					arrayBuffer: async () => Uint8Array.from(FAKE_PDF_EN).buffer,
				},
				{ storageRoot: tmpRoot, locale: '../evil' as 'en' },
			);
			expect(uploaded.filePath).toMatch(/^cv-es-[a-f0-9]{12}\.pdf$/);
			expect(uploaded.filePath).not.toContain('..');

			const fakePhp = Buffer.from('<?php echo "pwned"; ?>', 'utf8');
			await expect(
				saveCvPdfUpload(
					{
						size: fakePhp.byteLength,
						name: 'cv-en.pdf',
						arrayBuffer: async () => Uint8Array.from(fakePhp).buffer,
					},
					{ storageRoot: tmpRoot, locale: 'en' },
				),
			).rejects.toBeInstanceOf(MediaValidationError);
		} finally {
			await fs.rm(tmpRoot, { recursive: true, force: true });
		}
	});

	it('bloquea Open Redirect, tampering de cookie flash, honeypot y envío rápido en /en/quote', async () => {
		const issuedAt = 1_700_000_100_000;
		const validToken = createSignedFormToken(issuedAt);

		// 1) Open redirect en return_to / form_source / locale
		const openRedirForm = new FormData();
		openRedirForm.set('return_to', 'https://evil.example/phish');
		openRedirForm.set('form_source', '//evil.example');
		openRedirForm.set('locale', 'https://evil.example');
		openRedirForm.set('form_token', validToken);
		openRedirForm.set('name', 'A');
		openRedirForm.set('contact_channel', 'email');
		openRedirForm.set('contact_info', 'bad');
		openRedirForm.set('message', 'test message');
		const redirRes = await processContactRequest(
			new Request('http://127.0.0.1/api/contacto', { method: 'POST', body: openRedirForm }),
			'127.0.0.1',
			{ nowMs: issuedAt + 5000 },
		);
		expect(redirRes.status).toBe(303);
		expect(redirRes.headers.get('location')).toBe('/#contacto');

		// 2) Honeypot lleno en /en/quote -> 303 silencioso a /en/thanks sin BD
		const botForm = new FormData();
		botForm.set('form_source', 'quote');
		botForm.set('locale', 'en');
		botForm.set('website_url', 'https://spam-bot.example');
		botForm.set('form_token', validToken);
		botForm.set('name', 'Spam Bot');
		botForm.set('contact_channel', 'email');
		botForm.set('contact_info', 'bot@spam.example');
		botForm.set('message', 'Buy cheap links');
		const botRes = await processContactRequest(
			new Request('http://127.0.0.1/api/contacto', { method: 'POST', body: botForm }),
			'127.0.0.1',
			{ nowMs: issuedAt + 5000 },
		);
		expect(botRes.status).toBe(303);
		expect(botRes.headers.get('location')).toBe('/en/thanks');

		// 3) Envío humano demasiado rápido (< 2.5s) -> tiempo_invalido en /en/quote
		const fastForm = new FormData();
		fastForm.set('form_source', 'quote');
		fastForm.set('locale', 'en');
		fastForm.set('form_token', validToken);
		fastForm.set('name', 'Fast User');
		fastForm.set('contact_channel', 'email');
		fastForm.set('contact_info', 'fast@example.com');
		fastForm.set('message', 'Too quick submission');
		const fastRes = await processContactRequest(
			new Request('http://127.0.0.1/api/contacto', { method: 'POST', body: fastForm }),
			'127.0.0.1',
			{ nowMs: issuedAt + 500 },
		);
		expect(fastRes.status).toBe(303);
		expect(fastRes.headers.get('location')).toBe('/en/quote');
		const flashHeader = (fastRes.headers.get('set-cookie') ?? '').split(';')[0];
		const parsedFlash = parseContactFlashFromCookieHeader(flashHeader, 'quote', 'en');
		expect(parsedFlash?.errorCode).toBe('tiempo_invalido');

		// 4) Manipulación de firma HMAC en cookie flash
		const tampered = `${flashHeader.slice(0, -1)}${flashHeader.endsWith('0') ? '1' : '0'}`;
		expect(parseContactFlashFromCookieHeader(tampered, 'quote', 'en')).toBeNull();
	});

	it('descarta rutas inseguras en PORTFOLIO.en.md y rechaza .en.md huérfano sin maestro', async () => {
		const parsed = parsePortfolioTranslationDoc(`---
title: Traversal Test
gallery:
  - path: ../../.env
    alt: evil1
  - path: /etc/passwd
    alt: evil2
  - path: C:\\Windows\\win.ini
    alt: evil3
  - path: https://evil.example/img.png
    alt: evil4
  - path: docs\\back.png
    alt: evil5
  - path: "docs/null\0.png"
    alt: evil6
  - path: ./docs/portfolio/ok.png
    alt: Safe screenshot
---
Body`);
		expect(parsed.gallery).toEqual([
			{ path: 'docs/portfolio/ok.png', alt: 'Safe screenshot', caption: null },
		]);

		const suffix = `orphan-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
		const ghRepoId = 700_000_000 + Math.floor(Math.random() * 99_999);
		const ghInstId = 600_000_000 + Math.floor(Math.random() * 99_999);
		const nodeId = `R_${suffix}`;
		const db = Database.getInstance();
		const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-i18n-orphan-'));

		try {
			const restRepo = {
				githubRepoId: ghRepoId,
				githubNodeId: nodeId,
				owner: 'test-owner',
				name: suffix,
				fullName: `test-owner/${suffix}`,
				description: 'Orphan EN doc test',
				homepageUrl: null,
				htmlUrl: `https://github.com/test-owner/${suffix}`,
				defaultBranch: 'main',
				isPrivate: true,
				isArchived: false,
				primaryLanguage: 'TypeScript',
				repoCreatedAt: new Date(),
				repoPushedAt: new Date(),
			};
			const client: GitHubClientLike = {
				async listInstallations() {
					return [
						{
							githubInstallationId: ghInstId,
							accountLogin: `acc-${suffix}`,
							accountType: 'User',
						},
					];
				},
				async listInstallationRepositories() {
					return [restRepo];
				},
				async getInstallationRepository() {
					return restRepo;
				},
				async fetchRepositoriesGraphQL() {
					return {
						rateLimitRemaining: 4999,
						reposByNodeId: new Map([
							[
								nodeId,
								{
									nodeId,
									latestVersion: null,
									topics: [],
									languages: [],
									rootPortfolioDoc: null,
									githubPortfolioDoc: null,
									rootPortfolioEnDoc: {
										oid: 'sha-orphan-en',
										text: '---\ntitle: Orphan EN\n---\n## Missing master doc',
									},
									githubPortfolioEnDoc: null,
								},
							],
						]),
					};
				},
				async fetchRepoFileBlob() {
					return null;
				},
			};

			const runWithRetry = async (opts: Parameters<typeof runGitHubSync>[0]) => {
				for (let attempt = 0; attempt < 25; attempt += 1) {
					const r = await runGitHubSync(opts);
					if (r.status !== 'busy') {
						return r;
					}
					await new Promise((res) => setTimeout(res, 150));
				}
				return runGitHubSync(opts);
			};

			await runWithRetry({ scope: 'all', client, storageRoot: tmpRoot });
			const [repoRow] = await db.query<
				Array<{ id: number } & import('mysql2/promise').RowDataPacket>
			>('SELECT id FROM github_repositories WHERE github_repo_id = ? LIMIT 1', [ghRepoId]);
			const repoDbId = Number(repoRow?.id);
			const orphanSync = await runWithRetry({
				scope: 'repository',
				repositoryId: repoDbId,
				client,
				storageRoot: tmpRoot,
			});

			expect(orphanSync.status).toBe('partial');
			expect(orphanSync.projectsUpdated).toBe(0);
			expect(orphanSync.errors.some((e) => e.includes('PORTFOLIO.md'))).toBe(true);

			const [projCheck] = await db.query<
				Array<{ id: number } & import('mysql2/promise').RowDataPacket>
			>('SELECT id FROM projects WHERE github_repository_id = ? LIMIT 1', [repoDbId]);
			expect(projCheck).toBeUndefined();
		} finally {
			await db.execute('DELETE FROM github_repositories WHERE github_repo_id = ?', [ghRepoId]);
			await db.execute('DELETE FROM github_installations WHERE github_installation_id = ?', [
				ghInstId,
			]);
			await fs.rm(tmpRoot, { recursive: true, force: true });
		}
	});

	it('oculta repoUrl si show_repo_link = FALSE y oculta borradores en locale=en', async () => {
		const suffix = `priv-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
		const slug = `i18n-priv-${suffix}`;
		const db = Database.getInstance();
		try {
			const res = await db.execute(
				`INSERT INTO projects (
					source_type, sync_mode, slug, title, tagline, category, status, role,
					content_md, repo_url, show_repo_link, is_published, is_featured, display_order
				) VALUES ('manual', 'manual_override', ?, 'Privado ES', 'Tag ES', 'Cat ES', 'production', 'Dev',
					'## Privado', 'https://github.com/secret/private-repo', FALSE, FALSE, FALSE, 999)`,
				[slug],
			);
			const projectId = Number(res.insertId);
			await upsertAdminProjectTranslation(projectId, 'en', {
				syncMode: 'manual_override',
				title: 'Private EN',
				tagline: 'Tag EN',
				category: 'Cat EN',
				role: 'Engineer',
				contentMd: '## Secret content',
				highlights: [],
				contributionMeta: null,
				testimonial: null,
			});

			const anon = await resolveProjectBySlug(slug, { locale: 'en' });
			expect(anon.kind).toBe('not_found');

			const preview = await resolveProjectBySlug(slug, {
				locale: 'en',
				allowDraftPreview: true,
			});
			expect(preview.kind).toBe('found');
			if (preview.kind === 'found') {
				expect(preview.project.title).toBe('Private EN');
				expect(preview.project.repoUrl).toBeNull();
			}
		} finally {
			await db.execute('DELETE FROM projects WHERE slug = ?', [slug]);
		}
	});
});
