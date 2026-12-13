import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Database } from '../src/server/db';
import { isGitHubAppConfigured, type GitHubClientLike } from '../src/server/github/client';
import { parsePortfolioDoc, selectPortfolioDoc } from '../src/server/github/portfolio-doc';
import { runGitHubSync, SYNC_LOCK_NAME } from '../src/server/github/sync-service';
import {
	expireStaleSyncLogs,
	listGithubRepositoriesAdminPaginated,
} from '../src/server/repositories/github.repo';

const ROOT = resolve(import.meta.dirname, '..');

function readProjectFile(relativePath: string): string {
	return readFileSync(resolve(ROOT, relativePath), 'utf8');
}

const ONE_BY_ONE_PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
	'base64',
);

beforeAll(() => {
	try {
		process.loadEnvFile(resolve(ROOT, '.env'));
	} catch {
		// Entorno CI sin .env local.
	}
});

afterAll(async () => {
	await Database.getInstance().close();
});

describe('Parser y precedencia PORTFOLIO.md (src/server/github/portfolio-doc.ts)', () => {
	it('prioriza PORTFOLIO.md sobre .github/portfolio.md y hace fallback si falta el raíz', () => {
		const both = selectPortfolioDoc(
			{ oid: 'sha-root', text: '# Root' },
			{ oid: 'sha-dotgithub', text: '# DotGithub' },
		);
		expect(both?.path).toBe('PORTFOLIO.md');
		expect(both?.oid).toBe('sha-root');

		const fallback = selectPortfolioDoc(null, { oid: 'sha-dotgithub', text: '# DotGithub' });
		expect(fallback?.path).toBe('.github/portfolio.md');
		expect(fallback?.oid).toBe('sha-dotgithub');

		expect(selectPortfolioDoc(null, null)).toBeNull();
	});

	it('bloquea rutas maliciosas de imágenes y URLs no HTTP/HTTPS en frontmatter', () => {
		const raw = [
			'---',
			'title: Proyecto Demo Sync',
			'slug: proyecto-demo-sync',
			'live_url: javascript:alert(1)',
			'cover: ../../.env',
			'gallery:',
			'  - path: /etc/passwd',
			'    alt: Malo absoluto',
			'  - path: C:\\Windows\\win.ini',
			'    alt: Malo windows',
			'  - path: docs/img/pantalla-1.png',
			'    alt: Pantalla válida',
			'---',
			'## Descripción',
			'Contenido limpio.',
		].join('\n');

		const parsed = parsePortfolioDoc(raw);
		expect(parsed.title).toBe('Proyecto Demo Sync');
		expect(parsed.liveUrl).toBeNull();
		expect(parsed.coverPath).toBeNull();
		expect(parsed.gallery).toEqual([
			{ path: 'docs/img/pantalla-1.png', alt: 'Pantalla válida', caption: null },
		]);
	});
});

describe('Concurrencia GET_LOCK, expiración de timeouts, idempotencia y manual_override', () => {
	it('expira registros sync_logs en running > 5 min marcándolos como failed', async () => {
		const db = Database.getInstance();
		const insertRes = await db.execute(
			`INSERT INTO sync_logs (scope, status, started_at)
			VALUES ('all', 'running', DATE_SUB(NOW(), INTERVAL 10 MINUTE))`,
		);
		const logId = Number((insertRes as ResultSetHeader).insertId);

		try {
			const expired = await expireStaleSyncLogs(5);
			expect(expired).toBeGreaterThanOrEqual(1);

			const rows = await db.query<RowDataPacket[]>(
				'SELECT status, finished_at, error_message FROM sync_logs WHERE id = ?',
				[logId],
			);
			expect(rows[0].status).toBe('failed');
			expect(rows[0].finished_at).not.toBeNull();
			expect(String(rows[0].error_message)).toContain('Timeout');
		} finally {
			await db.execute('DELETE FROM sync_logs WHERE id = ?', [logId]);
		}
	});

	it('serializa concurrencia con MySQL GET_LOCK devolviendo status busy si está ocupado', async () => {
		const db = Database.getInstance();
		const conn = await db.getPool().getConnection();
		const listInstSpy = vi.fn(async () => []);
		const mockClient: GitHubClientLike = {
			listInstallations: listInstSpy,
			listInstallationRepositories: vi.fn(async () => []),
			fetchRepositoriesGraphQL: vi.fn(async () => ({
				reposByNodeId: new Map(),
				rateLimitRemaining: 4999,
			})),
			fetchRepoFileBlob: vi.fn(async () => null),
		};

		try {
			const [lockRows] = await conn.query<RowDataPacket[]>(
				'SELECT GET_LOCK(?, 0) AS acquired',
				[SYNC_LOCK_NAME],
			);
			expect(Number(lockRows[0].acquired)).toBe(1);

			const res = await runGitHubSync({ scope: 'all', client: mockClient });
			expect(res.status).toBe('busy');
			expect(listInstSpy).not.toHaveBeenCalled();
		} finally {
			await conn.query('SELECT RELEASE_LOCK(?)', [SYNC_LOCK_NAME]);
			conn.release();
		}
	});

	it('aplica tope de 5 imágenes en sync global, incrementalidad por SHA y respeta manual_override', async () => {
		const db = Database.getInstance();
		const tempStorage = await fs.mkdtemp(path.join(os.tmpdir(), 'portfolio-sync-test-'));

		const TEST_INST_ID = 99009901;
		const TEST_REPO_ID = 99009902;
		const TEST_NODE_ID = 'R_kgDOTestPhase5';
		const TEST_FULL_NAME = 'vicentemferrer-test/sync-phase5-demo';

		let docOid = 'sha-doc-v1';
		let docTitle = 'Proyecto Sync Automático';
		const galleryLines = Array.from({ length: 7 }, (_, i) => [
			`  - path: docs/img/cap-${i + 1}.png`,
			`    alt: Captura ${i + 1}`,
		]).flat();

		const buildDocText = () =>
			[
				'---',
				`title: ${docTitle}`,
				'slug: proyecto-sync-phase5-demo',
				'tagline: Demo de sincronización incremental GitHub App.',
				'category: Automatizaciones',
				'published: true',
				'gallery:',
				...galleryLines,
				'---',
				'## Caso de prueba',
				'Sincronizado desde repositorio.',
			].join('\n');

		const fetchBlobSpy = vi.fn(async (_instId, _owner, _repo, _branch, filePath: string) => ({
			oid: `blob-sha-${filePath}`,
			buffer: ONE_BY_ONE_PNG,
		}));

		const mockClient: GitHubClientLike = {
			listInstallations: vi.fn(async () => [
				{
					githubInstallationId: TEST_INST_ID,
					accountLogin: 'vicentemferrer-test',
					accountType: 'User' as const,
				},
			]),
			listInstallationRepositories: vi.fn(async () => [
				{
					githubRepoId: TEST_REPO_ID,
					githubNodeId: TEST_NODE_ID,
					owner: 'vicentemferrer-test',
					name: 'sync-phase5-demo',
					fullName: TEST_FULL_NAME,
					description: 'Repo de prueba Fase 5',
					homepageUrl: 'https://demo-phase5.example',
					htmlUrl: 'https://github.com/vicentemferrer-test/sync-phase5-demo',
					defaultBranch: 'main',
					isPrivate: false,
					isArchived: false,
					primaryLanguage: 'TypeScript',
					repoCreatedAt: new Date('2026-01-01T00:00:00Z'),
					repoPushedAt: new Date('2026-12-01T00:00:00Z'),
				},
			]),
			fetchRepositoriesGraphQL: vi.fn(async () => ({
				rateLimitRemaining: 4950,
				reposByNodeId: new Map([
					[
						TEST_NODE_ID,
						{
							nodeId: TEST_NODE_ID,
							latestVersion: 'v1.2.0',
							topics: ['typescript', 'astro'],
							languages: [{ name: 'TypeScript', bytes: 12000, color: '#3178C6' }],
							rootPortfolioDoc: { oid: docOid, text: buildDocText() },
							githubPortfolioDoc: { oid: 'sha-ignored', text: '---\ntitle: Ignorado\n---' },
						},
					],
				]),
			})),
			fetchRepoFileBlob: fetchBlobSpy,
		};

		const createdSyncLogIds: number[] = [];

		try {
			// Corrida 1: 7 imágenes en galería -> tope estricto de 5 en sync global
			const run1 = await runGitHubSync({
				scope: 'all',
				client: mockClient,
				storageRoot: tempStorage,
			});
			if (run1.syncLogId) createdSyncLogIds.push(run1.syncLogId);

			expect(run1.status).toBe('success');
			expect(run1.reposScanned).toBe(1);
			expect(run1.projectsUpdated).toBe(1);
			expect(run1.imagesDownloaded).toBe(5);
			expect(run1.rateLimitRemaining).toBe(4950);

			// Corrida 2: descarga solo las 2 faltantes (incremental por SHA)
			const run2 = await runGitHubSync({
				scope: 'all',
				client: mockClient,
				storageRoot: tempStorage,
			});
			if (run2.syncLogId) createdSyncLogIds.push(run2.syncLogId);
			expect(run2.imagesDownloaded).toBe(2);

			// Corrida 3: 0 descargas (100% idempotente)
			fetchBlobSpy.mockClear();
			const run3 = await runGitHubSync({
				scope: 'all',
				client: mockClient,
				storageRoot: tempStorage,
			});
			if (run3.syncLogId) createdSyncLogIds.push(run3.syncLogId);
			expect(run3.imagesDownloaded).toBe(0);
			expect(fetchBlobSpy).not.toHaveBeenCalled();

			// Repos nuevos sincronizados entran excluidos de métricas por defecto (opt-in manual)
			const repoStatsBefore = await db.query<RowDataPacket[]>(
				'SELECT include_in_language_stats FROM github_repositories WHERE github_repo_id = ?',
				[TEST_REPO_ID],
			);
			expect(Boolean(repoStatsBefore[0]?.include_in_language_stats)).toBe(false);

			// Si el admin incluye manualmente el repo en métricas, futuras sincronizaciones lo respetan
			await db.execute(
				'UPDATE github_repositories SET include_in_language_stats = TRUE WHERE github_repo_id = ?',
				[TEST_REPO_ID],
			);

			// Protección editorial: cambiar a manual_override y editar título manualmente
			await db.execute(
				`UPDATE projects
				SET sync_mode = 'manual_override',
					title = 'Título Editado Manualmente'
				WHERE slug = 'proyecto-sync-phase5-demo'`,
			);

			docOid = 'sha-doc-v2';
			docTitle = 'Intento de Sobrescritura desde GitHub';
			const run4 = await runGitHubSync({
				scope: 'all',
				client: mockClient,
				storageRoot: tempStorage,
			});
			if (run4.syncLogId) createdSyncLogIds.push(run4.syncLogId);

			const repoStatsAfter = await db.query<RowDataPacket[]>(
				'SELECT include_in_language_stats FROM github_repositories WHERE github_repo_id = ?',
				[TEST_REPO_ID],
			);
			expect(Boolean(repoStatsAfter[0]?.include_in_language_stats)).toBe(true);

			const projRows = await db.query<RowDataPacket[]>(
				"SELECT title, sync_mode FROM projects WHERE slug = 'proyecto-sync-phase5-demo'",
			);
			expect(projRows[0].title).toBe('Título Editado Manualmente');
			expect(projRows[0].sync_mode).toBe('manual_override');
		} finally {
			for (const logId of createdSyncLogIds) {
				await db.execute('DELETE FROM sync_logs WHERE id = ?', [logId]);
			}
			await db.execute("DELETE FROM projects WHERE slug = 'proyecto-sync-phase5-demo'");
			await db.execute('DELETE FROM github_repositories WHERE github_repo_id = ?', [
				TEST_REPO_ID,
			]);
			await db.execute('DELETE FROM github_installations WHERE github_installation_id = ?', [
				TEST_INST_ID,
			]);
			await fs.rm(tempStorage, { recursive: true, force: true });
		}
	});
});

describe('Reglas Zero-JS, data-label y Tabs estrictos en Fase 5', () => {
	it('isGitHubAppConfigured detecta GITHUB_APP_ID y la llave privada desde .env sin exponer secretos', async () => {
		const check = await isGitHubAppConfigured();
		expect(check.configured).toBe(true);
		expect(check.reason).toBeUndefined();

		const savedAppId = process.env.GITHUB_APP_ID;
		const savedKeyPath = process.env.GITHUB_APP_PRIVATE_KEY_PATH;
		delete process.env.GITHUB_APP_ID;
		delete process.env.GITHUB_APP_PRIVATE_KEY_PATH;
		try {
			const fallbackCheck = await isGitHubAppConfigured();
			expect(fallbackCheck.configured).toBe(true);
			expect(fallbackCheck.reason).toBeUndefined();
		} finally {
			if (savedAppId !== undefined) process.env.GITHUB_APP_ID = savedAppId;
			if (savedKeyPath !== undefined) process.env.GITHUB_APP_PRIVATE_KEY_PATH = savedKeyPath;
		}
	});

	it('listGithubRepositoriesAdminPaginated pagina resultados con límites y resumen global', async () => {
		const page1 = await listGithubRepositoriesAdminPaginated({ page: 1, pageSize: 15 });
		expect(page1.page).toBe(1);
		expect(page1.pageSize).toBe(15);
		expect(page1.items.length).toBeLessThanOrEqual(15);
		expect(page1.summary.totalRepos).toBe(page1.total);
		expect(page1.totalPages).toBe(Math.max(1, Math.ceil(page1.total / 15)));

		const filteredDoc = await listGithubRepositoriesAdminPaginated({
			page: 1,
			pageSize: 15,
			filter: 'with_doc',
		});
		expect(filteredDoc.total).toBe(page1.summary.withPortfolioDoc);
	});

	it('dashboard/github usa solo mejora progresiva externa CSP-safe, data-label en tablas y Tabs', () => {
		const githubPage = readProjectFile('src/pages/dashboard/github/index.astro');
		expect(githubPage).toContain('<script src="/admin-actions.js" defer></script>');
		expect(
			githubPage.replace('<script src="/admin-actions.js" defer></script>', '').toLowerCase(),
		).not.toContain('<script');
		expect(githubPage).toContain('data-label=');

		const phase5Files = [
			'src/server/github/portfolio-doc.ts',
			'src/server/github/client.ts',
			'src/server/repositories/github.repo.ts',
			'src/server/github/sync-service.ts',
			'src/pages/dashboard/github/sync.ts',
			'src/pages/dashboard/github/index.astro',
			'public/admin-actions.js',
			'tests/phase5.github-sync.test.ts',
		];

		for (const file of phase5Files) {
			const lines = readProjectFile(file).split(/\r?\n/);
			const badLines = lines.filter((line) => /^ +/.test(line));
			expect(badLines, `Espacios al inicio detectados en ${file}`).toEqual([]);
		}
	});
});
