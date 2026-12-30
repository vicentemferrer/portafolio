import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
	Database,
	withAdvisoryLock,
	withTransaction,
	type DbConnectionLike,
	type DbPoolLike,
} from '../src/server/db';
import {
	DEFAULT_SITE_SETTINGS,
	getSiteSettings,
	getSiteSettingsSafe,
	mapSettingsRows,
} from '../src/server/repositories/settings.repo';

const ROOT = resolve(import.meta.dirname, '..');

function readProjectFile(relativePath: string): string {
	return readFileSync(resolve(ROOT, relativePath), 'utf8');
}

function createMockConnection(
	queryHandler?: (sql: string, values?: unknown[]) => Promise<[unknown, unknown]>,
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
		query: vi.fn(async (sql: string, values?: unknown[]) => {
			if (queryHandler) {
				return queryHandler(sql, values);
			}
			return [[], []];
		}) as unknown as DbConnectionLike['query'] & ReturnType<typeof vi.fn>,
	};
}

function createMockPool(conn: DbConnectionLike, queryRows: unknown[] = []): DbPoolLike {
	return {
		getConnection: vi.fn(async () => conn),
		query: vi.fn(async () => [queryRows, []]) as unknown as DbPoolLike['query'],
		end: vi.fn(async () => {}),
	};
}

describe('Capa MySQL (src/server/db.ts)', () => {
	it('withTransaction hace commit al éxito y siempre libera la conexión', async () => {
		const conn = createMockConnection();
		const pool = createMockPool(conn);

		const result = await withTransaction(async (tx) => {
			await tx.query('UPDATE projects SET slug = ? WHERE id = ?', ['nuevo', 1]);
			return 42;
		}, pool);

		expect(result).toBe(42);
		expect(conn.beginTransaction).toHaveBeenCalledTimes(1);
		expect(conn.commit).toHaveBeenCalledTimes(1);
		expect(conn.rollback).not.toHaveBeenCalled();
		expect(conn.release).toHaveBeenCalledTimes(1);
	});

	it('withTransaction ejecuta rollback y libera la conexión cuando falla el callback', async () => {
		const conn = createMockConnection();
		const pool = createMockPool(conn);

		await expect(
			withTransaction(async () => {
				throw new Error('Colisión de slug simulada');
			}, pool),
		).rejects.toThrow('Colisión de slug simulada');

		expect(conn.beginTransaction).toHaveBeenCalledTimes(1);
		expect(conn.commit).not.toHaveBeenCalled();
		expect(conn.rollback).toHaveBeenCalledTimes(1);
		expect(conn.release).toHaveBeenCalledTimes(1);
	});

	it('withAdvisoryLock adquiere lock, ejecuta callback, libera lock y cierra conexión', async () => {
		const conn = createMockConnection(async (sql) => {
			if (sql.includes('GET_LOCK')) {
				return [[{ lock_acquired: 1 }], []];
			}
			return [[{ released: 1 }], []];
		});
		const pool = createMockPool(conn);

		const outcome = await withAdvisoryLock('portfolio_github_sync', 0, async () => 'ok', pool);

		expect(outcome).toEqual({ acquired: true, result: 'ok' });
		expect(conn.query).toHaveBeenNthCalledWith(1, 'SELECT GET_LOCK(?, ?) AS lock_acquired', [
			'portfolio_github_sync',
			0,
		]);
		expect(conn.query).toHaveBeenNthCalledWith(2, 'SELECT RELEASE_LOCK(?)', [
			'portfolio_github_sync',
		]);
		expect(conn.release).toHaveBeenCalledTimes(1);
	});

	it('withAdvisoryLock libera lock y conexión aunque falle el callback', async () => {
		const conn = createMockConnection(async (sql) => {
			if (sql.includes('GET_LOCK')) {
				return [[{ lock_acquired: 1 }], []];
			}
			return [[{ released: 1 }], []];
		});
		const pool = createMockPool(conn);

		await expect(
			withAdvisoryLock(
				'portfolio_github_sync',
				5,
				async () => {
					throw new Error('Fallo en sincronización');
				},
				pool,
			),
		).rejects.toThrow('Fallo en sincronización');

		expect(conn.query).toHaveBeenCalledWith('SELECT RELEASE_LOCK(?)', ['portfolio_github_sync']);
		expect(conn.release).toHaveBeenCalledTimes(1);
	});

	it('withAdvisoryLock retorna acquired:false sin ejecutar callback ni RELEASE_LOCK si está ocupado', async () => {
		const conn = createMockConnection(async () => [[{ lock_acquired: 0 }], []]);
		const pool = createMockPool(conn);
		const work = vi.fn(async () => 'no-debe-correr');

		const outcome = await withAdvisoryLock('portfolio_github_sync', 0, work, pool);

		expect(outcome).toEqual({ acquired: false });
		expect(work).not.toHaveBeenCalled();
		expect(conn.query).toHaveBeenCalledTimes(1);
		expect(conn.release).toHaveBeenCalledTimes(1);
	});

	it('withAdvisoryLock rechaza nombres inválidos o timeouts negativos', async () => {
		const conn = createMockConnection();
		const pool = createMockPool(conn);

		await expect(withAdvisoryLock('', 0, async () => 'x', pool)).rejects.toThrow(RangeError);
		await expect(withAdvisoryLock('a'.repeat(65), 0, async () => 'x', pool)).rejects.toThrow(
			RangeError,
		);
		await expect(withAdvisoryLock('sync_lock', -1, async () => 'x', pool)).rejects.toThrow(
			RangeError,
		);
	});

	it('Database implementa patrón Singleton global compartiendo una única instancia y pool', async () => {
		const instanceA = Database.getInstance();
		const instanceB = Database.getInstance();

		expect(instanceA).toBe(instanceB);
		const poolA = instanceA.getPool();
		const poolB = instanceB.getPool();
		expect(poolA).toBe(poolB);

		await instanceA.close();
	});
});

describe('Repositorio site_settings (src/server/repositories/settings.repo.ts)', () => {
	it('mapSettingsRows mapea claves existentes y preserva defaults ante nulos o faltantes', () => {
		const settings = mapSettingsRows([
			{ setting_key: 'contact_name', setting_value: 'Vicente Ferrer' },
			{ setting_key: 'contact_email', setting_value: 'contacto@ejemplo.cl' },
			{ setting_key: 'contact_phone', setting_value: null },
			{ setting_key: 'cv_download_name', setting_value: '   ' },
		]);

		expect(settings.contactName).toBe('Vicente Ferrer');
		expect(settings.contactEmail).toBe('contacto@ejemplo.cl');
		expect(settings.contactPhone).toBe(DEFAULT_SITE_SETTINGS.contactPhone);
		expect(settings.cvDownloadName).toBe(DEFAULT_SITE_SETTINGS.cvDownloadName);
	});

	it('getSiteSettings usa consulta SQL parametrizada y getSiteSettingsSafe degrada sin romper', async () => {
		const conn = createMockConnection();
		const okPool = createMockPool(conn, [
			{ setting_key: 'contact_location', setting_value: 'Santiago, Chile' },
		]);
		const loaded = await getSiteSettings(okPool);
		expect(loaded.contactLocation).toBe('Santiago, Chile');

		const brokenPool: DbPoolLike = {
			getConnection: vi.fn(async () => {
				throw new Error('ECONNREFUSED');
			}),
			query: vi.fn(async () => {
				throw new Error('ECONNREFUSED');
			}) as unknown as DbPoolLike['query'],
			end: vi.fn(async () => {}),
		};
		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const fallback = await getSiteSettingsSafe(brokenPool);
		warnSpy.mockRestore();

		expect(fallback).toEqual(DEFAULT_SITE_SETTINGS);
	});
});

describe('Reglas arquitectónicas Fase 1 (Zero-JS, Identidad VF, WCAG y Tabs)', () => {
	it('astro.config.mjs habilita output: server y adapter standalone', () => {
		const config = readProjectFile('astro.config.mjs');
		expect(config).toMatch(/output:\s*['"]server['"]/);
		expect(config).toMatch(/mode:\s*['"]standalone['"]/);
	});

	it('la hoja de estilos usa paleta oscura de marca sin #000000 ni #FFFFFF puros', () => {
		const tokens = readProjectFile('src/styles/tokens.css');
		expect(tokens).toContain('--bg-base: #081B29');
		expect(tokens).toContain('--bg-surface: #0E2A3F');
		expect(tokens).toContain('--accent-3d-shadow: #0F766E');
		expect(tokens).toContain('--accent-neon: #18C0A2');
		expect(tokens).toContain('--accent-coral: #FF453E');

		const cssFiles = [
			'src/styles/tokens.css',
			'src/styles/base.css',
			'src/styles/components.css',
			'src/styles/admin.css',
		];
		for (const file of cssFiles) {
			const content = readProjectFile(file);
			expect(content.toLowerCase()).not.toContain('#000000');
			expect(content.toLowerCase()).not.toContain('#ffffff');
		}
	});

	it('los 3 layouts y la portada tienen 0 JS, lang="es", skip-link y menú móvil <details>', () => {
		const templates = [
			'src/components/ui/BrandLogo.astro',
			'src/layouts/PublicLayout.astro',
			'src/layouts/MinimalCardLayout.astro',
			'src/layouts/AdminLayout.astro',
			'src/pages/index.astro',
		];
		for (const file of templates) {
			const content = readProjectFile(file);
			expect(content.toLowerCase()).not.toContain('<script');
		}

		for (const layout of [
			'src/layouts/PublicLayout.astro',
			'src/layouts/MinimalCardLayout.astro',
			'src/layouts/AdminLayout.astro',
		]) {
			const content = readProjectFile(layout);
			expect(content).toMatch(/<html lang=("es"|\{meta\.htmlLang\})>/);
			expect(content).toContain('class="skip-link"');
		}

		for (const navLayout of [
			'src/layouts/PublicLayout.astro',
			'src/layouts/AdminLayout.astro',
		]) {
			const content = readProjectFile(navLayout);
			expect(content).toContain('<details');
			expect(content).toContain('<summary');
			expect(content).toMatch(/Menú ☰|t\.layout\.mobileMenuLabel/);
			expect(content).not.toContain('popover="auto"');
		}
	});

	it('todos los archivos de código de Fase 1 usan indentación estricta con Tabs', () => {
		const files = [
			'package.json',
			'astro.config.mjs',
			'tsconfig.json',
			'src/server/db.ts',
			'src/server/repositories/settings.repo.ts',
			'src/styles/tokens.css',
			'src/styles/base.css',
			'src/styles/components.css',
			'src/styles/admin.css',
			'src/components/ui/BrandLogo.astro',
			'src/layouts/PublicLayout.astro',
			'src/layouts/MinimalCardLayout.astro',
			'src/layouts/AdminLayout.astro',
			'src/pages/index.astro',
			'tests/phase1.foundation.test.ts',
		];

		for (const file of files) {
			const lines = readProjectFile(file).split(/\r?\n/);
			const badLines = lines.filter((line) => /^ +/.test(line));
			expect(badLines, `Espacios al inicio detectados en ${file}`).toEqual([]);
		}
	});
});
