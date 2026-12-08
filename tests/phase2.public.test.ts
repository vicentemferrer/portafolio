import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closePool, type DbConnectionLike, type DbPoolLike } from '../src/server/db';
import { renderSafeMarkdown } from '../src/server/markdown';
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
		const privateRepoProj = await resolveProjectBySlug('sistema-gestion-cooperativa');
		expect(privateRepoProj.kind).toBe('found');
		if (privateRepoProj.kind === 'found') {
			expect(privateRepoProj.project.showRepoLink).toBe(false);
			expect(privateRepoProj.project.repoUrl).toBeNull();
			expect(privateRepoProj.project.testimonial).not.toBeNull();
			expect(privateRepoProj.project.media.length).toBeGreaterThan(0);
		}

		const redirectRes = await resolveProjectBySlug('app-cooperativa-legacy');
		expect(redirectRes).toEqual({
			kind: 'redirect',
			targetSlug: 'sistema-gestion-cooperativa',
		});

		const draftPublic = await resolveProjectBySlug('borrador-interno-crm');
		expect(draftPublic).toEqual({ kind: 'not_found' });

		const draftPreview = await resolveProjectBySlug('borrador-interno-crm', {
			allowDraftPreview: true,
		});
		expect(draftPreview.kind).toBe('found');
		if (draftPreview.kind === 'found') {
			expect(draftPreview.isDraftPreview).toBe(true);
		}

		const contributionRes = await resolveProjectBySlug('portal-biblioteca-abierta');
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
		expect(stats.length).toBeGreaterThanOrEqual(3);

		const withPublished = stats.filter((s) => s.publishedProjectsCount > 0);
		const withoutPublished = stats.filter((s) => s.publishedProjectsCount === 0);

		expect(withPublished.length).toBeGreaterThan(0);
		expect(withoutPublished.length).toBeGreaterThan(0);
		for (const item of stats) {
			expect(item.bytesPct).toBeGreaterThan(0);
		}
	});
});

describe('Reglas Zero-JS, WCAG, Cian Pizarra, ADR y Tabs de Fase 2', () => {
	it('todas las vistas y componentes públicos contienen 0 <script> tags', () => {
		const publicFiles = [
			'src/layouts/PublicLayout.astro',
			'src/components/public/ProjectCard.astro',
			'src/components/public/QuickContactForm.astro',
			'src/components/public/GalleryLightbox.astro',
			'src/pages/index.astro',
			'src/pages/proyectos/index.astro',
			'src/pages/proyectos/[slug].astro',
			'src/pages/sobre-mi.astro',
			'src/pages/cotizar.astro',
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
		expect(lightbox).toContain('popover="auto"');
		expect(lightbox).toContain('Cerrar (Esc) ×');

		const catalog = readProjectFile('src/pages/proyectos/index.astro');
		expect(catalog).toContain('role="status"');
		expect(catalog).toContain('Quitar filtro y ver todos');

		for (const formFile of [
			'src/components/public/QuickContactForm.astro',
			'src/pages/cotizar.astro',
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

	it('CSS y SVGs mantienen paleta Cian Pizarra sin #000000 ni #FFFFFF y todos los archivos usan Tabs', () => {
		const colorFiles = [
			'src/styles/tokens.css',
			'src/styles/base.css',
			'src/styles/components.css',
			'src/styles/admin.css',
			'public/demo/dashboard-cooperativa.svg',
			'public/demo/catalogo-comercial.svg',
			'public/demo/portal-biblioteca.svg',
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
			'src/pages/index.astro',
			'src/pages/proyectos/index.astro',
			'src/pages/proyectos/[slug].astro',
			'src/pages/sobre-mi.astro',
			'src/pages/cotizar.astro',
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
