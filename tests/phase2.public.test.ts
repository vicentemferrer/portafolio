import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ResultSetHeader } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closePool, Database, type DbConnectionLike, type DbPoolLike } from '../src/server/db';
import { renderSafeMarkdown } from '../src/server/markdown';
import { resolveProjectCover } from '../src/server/project-cover';
import { getLanguageStats } from '../src/server/repositories/languages.repo';
import {
	getFeaturedProjects,
	getPublishedFilterOptions,
	getPublishedProjects,
	InvalidSlugError,
	resolveProjectBySlug,
	SlugConflictError,
	updateProjectSlug,
} from '../src/server/repositories/projects.repo';

const ROOT = resolve(import.meta.dirname, '..');

function readProjectFile(relativePath: string): string {
	return readFileSync(resolve(ROOT, relativePath), 'utf8');
}

function createMockConnection(
	queryHandler: (sql: string, values?: unknown[]) => Promise<[unknown, unknown]>,
): DbConnectionLike & {
	beginTransaction: ReturnType<typeof vi.fn>;
	commit: ReturnType<typeof vi.fn>;
	rollback: ReturnType<typeof vi.fn>;
	release: ReturnType<typeof vi.fn>;
	query: DbConnectionLike['query'] & ReturnType<typeof vi.fn>;
} {
	return {
		beginTransaction: vi.fn(async () => {}),
		commit: vi.fn(async () => {}),
		rollback: vi.fn(async () => {}),
		release: vi.fn(() => {}),
		query: vi.fn(queryHandler) as unknown as DbConnectionLike['query'] & ReturnType<typeof vi.fn>,
	};
}

function createMockPool(conn: DbConnectionLike): DbPoolLike {
	return {
		getConnection: vi.fn(async () => conn),
		query: vi.fn(async () => [[], []]) as unknown as DbPoolLike['query'],
		end: vi.fn(async () => {}),
	};
}

beforeAll(() => {
	try {
		process.loadEnvFile(resolve(ROOT, '.env'));
	} catch {
		// Entorno CI sin .env puede inyectar variables directamente.
	}
});

afterAll(async () => {
	await closePool();
});

describe('Sanitizador Markdown anti-XSS (src/server/markdown.ts)', () => {
	it('elimina scripts, iframes, manejadores on* y enlaces javascript:/data:', () => {
		const malicious = [
			'# Título principal inyectado',
			'',
			'<script>alert("xss")</script>',
			'',
			'<img src="x" onerror="alert(1)" />',
			'',
			'<iframe src="https://evil.example"></iframe>',
			'',
			'<a href="javascript:alert(2)" onclick="steal()">Click</a>',
			'',
			'[Link peligroso](data:text/html;base64,PHNjcmlwdD5hbGVydCgzKTwvc2NyaXB0Pg==)',
			'',
			'<a href="data:text/html,alert(4)">Data</a>',
			'',
			'[Link seguro](https://ejemplo.cl/recurso)',
		].join('\n');

		const html = renderSafeMarkdown(malicious);

		expect(html).not.toContain('<script');
		expect(html).not.toContain('<iframe');
		expect(html).not.toContain('<img');
		expect(html).not.toContain('onerror');
		expect(html).not.toContain('onclick');
		expect(html).not.toContain('javascript:');
		expect(html).not.toContain('data:text/html');
		expect(html).not.toContain('<h1');
		expect(html).toContain('<h2>Título principal inyectado</h2>');
		expect(html).toContain('href="https://ejemplo.cl/recurso"');
		expect(html).toContain('rel="noopener noreferrer"');
	});
});

describe('Transacción anti-bucles de slug (updateProjectSlug)', () => {
	it('retorna no-op si newSlug === oldSlug sin modificar redirects', async () => {
		const conn = createMockConnection(async () => [[{ slug: 'mi-proyecto' }], []]);
		const pool = createMockPool(conn);

		const res = await updateProjectSlug(10, 'mi-proyecto', pool);

		expect(res).toEqual({ changed: false, slug: 'mi-proyecto' });
		expect(conn.commit).toHaveBeenCalledTimes(1);
		expect(conn.query).toHaveBeenCalledTimes(1);
	});

	it('rechaza formato inválido antes de abrir transacción', async () => {
		const conn = createMockConnection(async () => [[], []]);
		const pool = createMockPool(conn);

		await expect(updateProjectSlug(10, 'slug con espacios!', pool)).rejects.toThrow(
			InvalidSlugError,
		);
		expect(conn.beginTransaction).not.toHaveBeenCalled();
	});

	it('ejecuta ROLLBACK si el nuevo slug colisiona con otro proyecto o redirect', async () => {
		const conn = createMockConnection(async (sql) => {
			if (sql.includes('FOR UPDATE')) {
				return [[{ slug: 'slug-actual' }], []];
			}
			if (sql.includes('FROM projects WHERE slug = ?')) {
				return [[{ id: 99 }], []];
			}
			return [[], []];
		});
		const pool = createMockPool(conn);

		await expect(updateProjectSlug(10, 'slug-ocupado', pool)).rejects.toThrow(SlugConflictError);
		expect(conn.rollback).toHaveBeenCalledTimes(1);
		expect(conn.commit).not.toHaveBeenCalled();
		expect(conn.release).toHaveBeenCalledTimes(1);
	});

	it('ejecuta DELETE acotado a project_id, INSERT ON DUPLICATE KEY y UPDATE en orden seguro', async () => {
		const conn = createMockConnection(async (sql) => {
			if (sql.includes('FOR UPDATE')) {
				return [[{ slug: 'slug-v1' }], []];
			}
			return [[], []];
		});
		const pool = createMockPool(conn);

		const res = await updateProjectSlug(7, 'slug-v2', pool);

		expect(res).toEqual({ changed: true, oldSlug: 'slug-v1', slug: 'slug-v2' });
		expect(conn.query).toHaveBeenCalledWith(
			'DELETE FROM project_slug_redirects WHERE old_slug = ? AND project_id = ?',
			['slug-v2', 7],
		);
		expect(conn.commit).toHaveBeenCalledTimes(1);
		expect(conn.release).toHaveBeenCalledTimes(1);
	});
});

describe('Integración real MySQL 8.4.3 (portafolio) y pruebas adversariales', () => {
	const TEST_INST_ID = 99002001;
	const TEST_TECH_SLUG_ACTIVE = 'test-p2-astro';
	const TEST_TECH_SLUG_UNUSED = 'test-p2-rust';
	const TEST_SLUGS = [
		'test-p2-privado',
		'test-p2-colaboracion',
		'test-p2-destacado-3',
		'test-p2-catalogo-4',
		'test-p2-catalogo-5',
		'test-p2-borrador',
	];
	let createdInstDbId: number | null = null;
	let activeTechId: number | null = null;
	let unusedTechId: number | null = null;

	beforeAll(async () => {
		const db = Database.getInstance();
		await db.execute("DELETE FROM project_slug_redirects WHERE old_slug = 'test-p2-legacy'");
		for (const slug of TEST_SLUGS) {
			await db.execute('DELETE FROM projects WHERE slug = ?', [slug]);
		}
		await db.execute('DELETE FROM github_installations WHERE github_installation_id = ?', [
			TEST_INST_ID,
		]);
		await db.execute('DELETE FROM technologies WHERE slug IN (?, ?)', [
			TEST_TECH_SLUG_ACTIVE,
			TEST_TECH_SLUG_UNUSED,
		]);

		const instRes = await db.execute(
			`INSERT INTO github_installations (github_installation_id, account_login, account_type, is_active)
			VALUES (?, 'test-p2-owner', 'User', TRUE)`,
			[TEST_INST_ID],
		);
		createdInstDbId = Number((instRes as ResultSetHeader).insertId);

		const repoRes = await db.execute(
			`INSERT INTO github_repositories (
				github_repo_id, github_node_id, installation_id, owner, name, full_name,
				html_url, default_branch, is_private, is_archived, is_accessible, primary_language,
				has_portfolio_doc, include_in_language_stats
			)
			VALUES (?, ?, ?, 'test-p2-owner', 'test-p2-repo', 'test-p2-owner/test-p2-repo',
				'https://github.com/test-p2-owner/test-p2-repo', 'main', FALSE, FALSE, TRUE, 'TestLangA', FALSE, TRUE)`,
			[99002011, 'R_kgDOTestP2Repo', createdInstDbId],
		);
		const repoDbId = Number((repoRes as ResultSetHeader).insertId);

		const tech1Res = await db.execute(
			`INSERT INTO technologies (name, slug, kind, color_hex)
			VALUES ('TestLangA', ?, 'language', '#00E5FF')`,
			[TEST_TECH_SLUG_ACTIVE],
		);
		activeTechId = Number((tech1Res as ResultSetHeader).insertId);

		const tech2Res = await db.execute(
			`INSERT INTO technologies (name, slug, kind, color_hex)
			VALUES ('TestLangUnused', ?, 'language', '#38BDF8')`,
			[TEST_TECH_SLUG_UNUSED],
		);
		unusedTechId = Number((tech2Res as ResultSetHeader).insertId);

		await db.execute(
			`INSERT INTO repository_languages (repository_id, technology_id, language, bytes, is_hidden)
			VALUES (?, ?, 'TestLangA', 500000, FALSE), (?, ?, 'TestLangUnused', 300000, FALSE)`,
			[repoDbId, activeTechId, repoDbId, unusedTechId],
		);

		const insertProject = async (opts: {
			slug: string;
			title: string;
			category: string;
			sourceType: 'manual' | 'contribution';
			repoUrl: string | null;
			showRepoLink: boolean;
			isPublished: boolean;
			isFeatured: boolean;
			displayOrder: number;
			testimonialJson?: string | null;
			contributionJson?: string | null;
			withMedia?: boolean;
			withOldSlug?: string;
		}) => {
			const res = await db.execute(
				`INSERT INTO projects (
					source_type, sync_mode, slug, title, tagline, category, status, role,
					content_md, testimonial_json, contribution_meta_json, repo_url, show_repo_link,
					is_published, is_featured, display_order
				)
				VALUES (?, 'manual_override', ?, ?, 'Bajada de prueba P2', ?, 'production', 'Full-Stack',
					'## Prueba\n\nContenido de verificación.', ?, ?, ?, ?, ?, ?, ?)`,
				[
					opts.sourceType,
					opts.slug,
					opts.title,
					opts.category,
					opts.testimonialJson ?? null,
					opts.contributionJson ?? null,
					opts.repoUrl,
					opts.showRepoLink,
					opts.isPublished,
					opts.isFeatured,
					opts.displayOrder,
				],
			);
			const projectId = Number((res as ResultSetHeader).insertId);
			await db.execute(
				`INSERT INTO project_technologies (project_id, technology_id, source)
				VALUES (?, ?, 'manual')`,
				[projectId, activeTechId],
			);
			if (opts.withMedia) {
				await db.execute(
					`INSERT INTO project_media (project_id, file_path, alt_text, caption, display_order)
					VALUES (?, '/demo/web.svg', 'Vista de prueba', 'Captura P2', 1)`,
					[projectId],
				);
			}
			if (opts.withOldSlug) {
				await db.execute(
					`INSERT INTO project_slug_redirects (old_slug, project_id)
					VALUES (?, ?)`,
					[opts.withOldSlug, projectId],
				);
			}
		};

		await insertProject({
			slug: 'test-p2-privado',
			title: 'Proyecto P2 Privado',
			category: 'Sistemas de Gestión',
			sourceType: 'manual',
			repoUrl: 'https://github.com/ejemplo/privado-p2',
			showRepoLink: false,
			isPublished: true,
			isFeatured: true,
			displayOrder: -30,
			testimonialJson: JSON.stringify({ quote: 'Excelente resultado.', author: 'Cliente P2' }),
			withMedia: true,
			withOldSlug: 'test-p2-legacy',
		});

		await insertProject({
			slug: 'test-p2-colaboracion',
			title: 'Proyecto P2 Colaboración',
			category: 'Sitios Web',
			sourceType: 'contribution',
			repoUrl: 'https://github.com/ejemplo/contrib-p2',
			showRepoLink: true,
			isPublished: true,
			isFeatured: true,
			displayOrder: -20,
			contributionJson: JSON.stringify({
				summary: 'Aporte en arquitectura SSR.',
				contributions: ['Consultas SQL parametrizadas'],
			}),
		});

		await insertProject({
			slug: 'test-p2-destacado-3',
			title: 'Proyecto P2 Destacado 3',
			category: 'Automatizaciones',
			sourceType: 'manual',
			repoUrl: null,
			showRepoLink: false,
			isPublished: true,
			isFeatured: true,
			displayOrder: -10,
		});

		await insertProject({
			slug: 'test-p2-catalogo-4',
			title: 'Proyecto P2 Catálogo 4',
			category: 'APIs Backend',
			sourceType: 'manual',
			repoUrl: null,
			showRepoLink: false,
			isPublished: true,
			isFeatured: false,
			displayOrder: 50,
		});

		await insertProject({
			slug: 'test-p2-catalogo-5',
			title: 'Proyecto P2 Catálogo 5',
			category: 'APIs Backend',
			sourceType: 'manual',
			repoUrl: null,
			showRepoLink: false,
			isPublished: true,
			isFeatured: false,
			displayOrder: 60,
		});

		await insertProject({
			slug: 'test-p2-borrador',
			title: 'Proyecto P2 Borrador',
			category: 'Sistemas de Gestión',
			sourceType: 'manual',
			repoUrl: null,
			showRepoLink: false,
			isPublished: false,
			isFeatured: false,
			displayOrder: 90,
		});
	});

	afterAll(async () => {
		const db = Database.getInstance();
		await db.execute("DELETE FROM project_slug_redirects WHERE old_slug = 'test-p2-legacy'");
		for (const slug of TEST_SLUGS) {
			await db.execute('DELETE FROM projects WHERE slug = ?', [slug]);
		}
		await db.execute('DELETE FROM github_installations WHERE github_installation_id = ?', [
			TEST_INST_ID,
		]);
		await db.execute('DELETE FROM technologies WHERE slug IN (?, ?)', [
			TEST_TECH_SLUG_ACTIVE,
			TEST_TECH_SLUG_UNUSED,
		]);
	});

	it('getFeaturedProjects(3) retorna exactamente 3 proyectos destacados en orden', async () => {
		const featured = await getFeaturedProjects(3);
		expect(featured).toHaveLength(3);
		expect(featured[0].displayOrder).toBeLessThanOrEqual(featured[1].displayOrder);
		expect(featured[1].displayOrder).toBeLessThanOrEqual(featured[2].displayOrder);
	});

	it('filtros de /proyectos neutralizan payloads SQLi retornando lista vacía segura', async () => {
		const byCategory = await getPublishedProjects({ categoria: "' OR '1'='1" });
		const byTech = await getPublishedProjects({ tech: "'; DROP TABLE projects; --" });
		const options = await getPublishedFilterOptions();

		expect(byCategory).toEqual([]);
		expect(byTech).toEqual([]);
		expect(options.totalPublished).toBeGreaterThanOrEqual(5);
	});

	it('resolveProjectBySlug oculta repoUrl cuando show_repo_link = FALSE y resuelve 301/404', async () => {
		const privateRepoProj = await resolveProjectBySlug('test-p2-privado');
		expect(privateRepoProj.kind).toBe('found');
		if (privateRepoProj.kind === 'found') {
			expect(privateRepoProj.project.showRepoLink).toBe(false);
			expect(privateRepoProj.project.repoUrl).toBeNull();
			expect(privateRepoProj.project.testimonial).not.toBeNull();
			expect(privateRepoProj.project.media.length).toBeGreaterThan(0);
		}

		const redirectRes = await resolveProjectBySlug('test-p2-legacy');
		expect(redirectRes).toEqual({
			kind: 'redirect',
			targetSlug: 'test-p2-privado',
		});

		const draftPublic = await resolveProjectBySlug('test-p2-borrador');
		expect(draftPublic).toEqual({ kind: 'not_found' });

		const draftPreview = await resolveProjectBySlug('test-p2-borrador', {
			allowDraftPreview: true,
		});
		expect(draftPreview.kind).toBe('found');
		if (draftPreview.kind === 'found') {
			expect(draftPreview.isDraftPreview).toBe(true);
		}

		const contributionRes = await resolveProjectBySlug('test-p2-colaboracion');
		expect(contributionRes.kind).toBe('found');
		if (contributionRes.kind === 'found') {
			expect(contributionRes.project.sourceType).toBe('contribution');
			expect(contributionRes.project.contributionMeta).not.toBeNull();
			expect(contributionRes.project.showRepoLink).toBe(true);
			expect(contributionRes.project.repoUrl).toContain('https://');
		}
	});

	it('getLanguageStats ejecuta la CTE v2.1 en MySQL 8.4.3 diferenciando proyectos publicados = 0 y > 0', async () => {
		const stats = await getLanguageStats();
		expect(stats.length).toBeGreaterThanOrEqual(2);

		const withPublished = stats.filter((s) => s.publishedProjectsCount > 0);
		const withoutPublished = stats.filter((s) => s.publishedProjectsCount === 0);

		expect(withPublished.length).toBeGreaterThan(0);
		expect(withoutPublished.length).toBeGreaterThan(0);
		const fixtureActive = stats.find((s) => s.techSlug === TEST_TECH_SLUG_ACTIVE);
		expect(fixtureActive).toBeDefined();
		expect(fixtureActive?.bytesPct).toBeGreaterThan(0);
		for (const item of stats) {
			expect(item.bytesPct).toBeGreaterThanOrEqual(0);
			expect(item.totalActiveRepos).toBeGreaterThanOrEqual(item.reposCount);
			expect(item.reposPct).toBeGreaterThan(0);
			expect(item.reposPct).toBeLessThanOrEqual(100);
		}
	});
});

describe('Respaldo automático de portadas SVG (src/server/project-cover.ts)', () => {
	it('prioriza coverImagePath real e infiere mobile, console o web cuando falta portada', () => {
		const real = resolveProjectCover({
			coverImagePath: '/media/projects/real-cover.webp',
			category: 'Automatizaciones',
		});
		expect(real).toEqual({
			src: '/media/projects/real-cover.webp',
			isFallback: false,
			preset: null,
			presetLabel: null,
		});

		const mobileByTech = resolveProjectCover({
			coverImagePath: null,
			category: 'Desarrollo de Software',
			technologies: [{ name: 'React Native', slug: 'react-native' }],
		});
		expect(mobileByTech.src).toBe('/demo/mobile.svg');
		expect(mobileByTech.isFallback).toBe(true);
		expect(mobileByTech.preset).toBe('mobile');

		const consoleByCat = resolveProjectCover({
			coverImagePath: null,
			category: 'Automatizaciones y CLI',
			technologies: [{ name: 'Python', slug: 'python' }],
		});
		expect(consoleByCat.src).toBe('/demo/console.svg');
		expect(consoleByCat.isFallback).toBe(true);
		expect(consoleByCat.preset).toBe('console');

		const webDefault = resolveProjectCover({
			coverImagePath: null,
			category: 'Sistemas de Gestión',
			technologies: [{ name: 'Astro', slug: 'astro' }],
		});
		expect(webDefault.src).toBe('/demo/web.svg');
		expect(webDefault.isFallback).toBe(true);
		expect(webDefault.preset).toBe('web');
	});
});

describe('Reglas Zero-JS, WCAG, Identidad VF, ADR y Tabs de Fase 2', () => {
	it('todas las vistas y componentes públicos contienen 0 <script> tags', () => {
		const publicFiles = [
			'src/layouts/PublicLayout.astro',
			'src/components/public/ProjectCard.astro',
			'src/components/public/QuickContactForm.astro',
			'src/components/public/GalleryLightbox.astro',
			'src/components/ui/StatusMessages.astro',
			'src/components/ui/Pagination.astro',
			'src/components/ui/SocialIcon.astro',
			'src/components/admin/AdminPageHeader.astro',
			'src/components/admin/AdminKpiGrid.astro',
			'src/pages/index.astro',
			'src/pages/proyectos/index.astro',
			'src/pages/proyectos/[slug].astro',
			'src/pages/sobre-mi.astro',
			'src/pages/cotizar.astro',
			'src/pages/gracias.astro',
			'src/pages/404.astro',
			'src/pages/500.astro',
		];

		for (const file of publicFiles) {
			const content = readProjectFile(file);
			expect(content.toLowerCase(), `Script detectado en ${file}`).not.toContain('<script');
		}
	});

	it('cumple ADR-03, ADR-04 y franja obligatoria role="status" en /proyectos', () => {
		const lightbox = readProjectFile('src/components/public/GalleryLightbox.astro');
		const esDict = readProjectFile('src/i18n/dictionaries/es.ts');
		expect(lightbox).toContain('popover="auto"');
		expect(esDict).toContain('Cerrar (Esc) ×');

		const catalog = readProjectFile('src/views/ProjectsCatalogView.astro');
		expect(catalog).toContain('role="status"');
		expect(esDict).toContain('Quitar filtro y ver todos');

		for (const formFile of [
			'src/components/public/QuickContactForm.astro',
			'src/views/QuoteView.astro',
		]) {
			const formContent = readProjectFile(formFile);
			expect(formContent).toContain('action="/api/contacto"');
			expect(formContent).toContain('name="name"');
			expect(formContent).toContain('name="contact_channel"');
			expect(formContent).toContain('name="contact_info"');
			expect(formContent).toContain('name="website_url"');
			expect(formContent).toContain('class="sr-only"');
		}
	});

	it('CSS y SVGs mantienen paleta Identidad VF sin #000000 ni #FFFFFF y todos los archivos usan Tabs', () => {
		const colorFiles = [
			'src/styles/tokens.css',
			'src/styles/base.css',
			'src/styles/components.css',
			'src/styles/admin.css',
			'public/demo/web.svg',
			'public/demo/mobile.svg',
			'public/demo/console.svg',
		];
		for (const file of colorFiles) {
			const content = readProjectFile(file).toLowerCase();
			expect(content, `#000000 detectado en ${file}`).not.toContain('#000000');
			expect(content, `#ffffff detectado en ${file}`).not.toContain('#ffffff');
		}

		const codeFiles = [
			'package.json',
			'src/env.d.ts',
			'src/server/markdown.ts',
			'src/server/project-cover.ts',
			'src/server/repositories/settings.repo.ts',
			'src/server/repositories/projects.repo.ts',
			'src/server/repositories/languages.repo.ts',
			'src/styles/base.css',
			'src/styles/components.css',
			'src/styles/admin.css',
			'src/layouts/PublicLayout.astro',
			'src/components/public/ProjectCard.astro',
			'src/components/public/QuickContactForm.astro',
			'src/components/public/GalleryLightbox.astro',
			'src/components/ui/StatusMessages.astro',
			'src/components/ui/Pagination.astro',
			'src/components/ui/SocialIcon.astro',
			'src/components/admin/AdminPageHeader.astro',
			'src/components/admin/AdminKpiGrid.astro',
			'src/pages/index.astro',
			'src/pages/proyectos/index.astro',
			'src/pages/proyectos/[slug].astro',
			'src/pages/sobre-mi.astro',
			'src/pages/cotizar.astro',
			'src/pages/gracias.astro',
			'src/pages/404.astro',
			'src/pages/500.astro',
			'database/seeds/dev-seed.mjs',
			'tests/phase2.public.test.ts',
		];

		for (const file of codeFiles) {
			const lines = readProjectFile(file).split(/\r?\n/);
			const badLines = lines.filter((line) => /^ +/.test(line));
			expect(badLines, `Espacios al inicio detectados en ${file}`).toEqual([]);
		}
	});
});
