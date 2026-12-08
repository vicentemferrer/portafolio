import mysql, {
	type Pool,
	type PoolOptions,
	type ResultSetHeader,
	type RowDataPacket,
} from 'mysql2/promise';

export interface DbConnectionLike {
	query<T = RowDataPacket[]>(sql: string, values?: unknown[]): Promise<[T, unknown]>;
	beginTransaction(): Promise<void>;
	commit(): Promise<void>;
	rollback(): Promise<void>;
	release(): void;
}

export interface DbPoolLike {
	query<T = RowDataPacket[]>(sql: string, values?: unknown[]): Promise<[T, unknown]>;
	getConnection(): Promise<DbConnectionLike>;
	end(): Promise<void>;
}

export type AdvisoryLockResult<T> =
	| { acquired: true; result: T }
	| { acquired: false };

const SINGLETON_KEY = Symbol.for('portfolio.database.singleton');

// Lee variables desde process.env con respaldo en import.meta.env para runtime Astro SSR.
function getEnv(key: string): string | undefined {
	const fromProcess = process.env[key];
	if (fromProcess !== undefined) {
		return fromProcess;
	}
	const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
	return metaEnv?.[key];
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
	if (!raw) {
		return fallback;
	}
	const parsed = Number.parseInt(raw, 10);
	return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

// Construye la configuración del pool MySQL leyendo variables de entorno sin exponer secretos.
export function getDbConfig(): PoolOptions {
	return {
		host: getEnv('DB_HOST') || '127.0.0.1',
		port: parsePositiveInt(getEnv('DB_PORT'), 3306),
		database: getEnv('DB_NAME') || 'portafolio',
		user: getEnv('DB_USER') || 'root',
		password: getEnv('DB_PASSWORD') ?? '',
		connectionLimit: parsePositiveInt(getEnv('DB_CONNECTION_LIMIT'), 10),
		waitForConnections: true,
		queueLimit: 0,
		charset: 'utf8mb4',
		decimalNumbers: true,
	};
}

// Singleton global para gestionar un único pool de conexiones MySQL entre recargas HMR y SSR.
export class Database {
	private pool: Pool | null = null;

	private constructor() {}

	public static getInstance(): Database {
		const globalScope = globalThis as Record<symbol, Database | undefined>;
		if (!globalScope[SINGLETON_KEY]) {
			globalScope[SINGLETON_KEY] = new Database();
		}
		return globalScope[SINGLETON_KEY];
	}

	public getPool(): Pool {
		if (!this.pool) {
			this.pool = mysql.createPool(getDbConfig());
		}
		return this.pool;
	}

	public async close(): Promise<void> {
		if (this.pool) {
			const activePool = this.pool;
			this.pool = null;
			await activePool.end();
		}
	}

	public async query<T extends RowDataPacket[]>(
		sql: string,
		params: readonly unknown[] = [],
		poolOverride?: DbPoolLike,
	): Promise<T> {
		const targetPool: DbPoolLike = poolOverride ?? this.getPool();
		const [rows] = await targetPool.query<T>(sql, [...params]);
		return rows;
	}

	public async execute(
		sql: string,
		params: readonly unknown[] = [],
		poolOverride?: DbPoolLike,
	): Promise<ResultSetHeader> {
		const targetPool: DbPoolLike = poolOverride ?? this.getPool();
		const [result] = await targetPool.query<ResultSetHeader>(sql, [...params]);
		return result;
	}

	public async withTransaction<T>(
		fn: (conn: DbConnectionLike) => Promise<T>,
		poolOverride?: DbPoolLike,
	): Promise<T> {
		const targetPool: DbPoolLike = poolOverride ?? this.getPool();
		const conn = await targetPool.getConnection();
		try {
			await conn.beginTransaction();
			const result = await fn(conn);
			await conn.commit();
			return result;
		} catch (error) {
			try {
				await conn.rollback();
			} catch {
				// Se preserva el error original de la transacción si rollback también falla.
			}
			throw error;
		} finally {
			conn.release();
		}
	}

	public async withAdvisoryLock<T>(
		lockName: string,
		timeoutSeconds: number,
		fn: (conn: DbConnectionLike) => Promise<T>,
		poolOverride?: DbPoolLike,
	): Promise<AdvisoryLockResult<T>> {
		const trimmedLockName = lockName.trim();
		if (trimmedLockName.length === 0 || trimmedLockName.length > 64) {
			throw new RangeError('El nombre del lock debe tener entre 1 y 64 caracteres.');
		}
		if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 0) {
			throw new RangeError('El timeout del lock debe ser un entero mayor o igual a 0.');
		}

		const targetPool: DbPoolLike = poolOverride ?? this.getPool();
		const conn = await targetPool.getConnection();
		let acquired = false;

		try {
			const [rows] = await conn.query<RowDataPacket[]>(
				'SELECT GET_LOCK(?, ?) AS lock_acquired',
				[trimmedLockName, timeoutSeconds],
			);
			acquired = Number(rows[0]?.lock_acquired) === 1;
			if (!acquired) {
				return { acquired: false };
			}

			const result = await fn(conn);
			return { acquired: true, result };
		} finally {
			if (acquired) {
				try {
					await conn.query('SELECT RELEASE_LOCK(?)', [trimmedLockName]);
				} catch {
					// Evita ocultar excepciones del bloque principal al liberar el lock.
				}
			}
			conn.release();
		}
	}

	public async ping(poolOverride?: DbPoolLike): Promise<boolean> {
		try {
			const rows = await this.query<RowDataPacket[]>('SELECT 1 AS ok', [], poolOverride);
			return Number(rows[0]?.ok) === 1;
		} catch {
			return false;
		}
	}
}

export function getPool(): Pool {
	return Database.getInstance().getPool();
}

export async function closePool(): Promise<void> {
	return Database.getInstance().close();
}

export async function query<T extends RowDataPacket[]>(
	sql: string,
	params: readonly unknown[] = [],
	poolOverride?: DbPoolLike,
): Promise<T> {
	return Database.getInstance().query<T>(sql, params, poolOverride);
}

export async function execute(
	sql: string,
	params: readonly unknown[] = [],
	poolOverride?: DbPoolLike,
): Promise<ResultSetHeader> {
	return Database.getInstance().execute(sql, params, poolOverride);
}

export async function withTransaction<T>(
	fn: (conn: DbConnectionLike) => Promise<T>,
	poolOverride?: DbPoolLike,
): Promise<T> {
	return Database.getInstance().withTransaction(fn, poolOverride);
}

export async function withAdvisoryLock<T>(
	lockName: string,
	timeoutSeconds: number,
	fn: (conn: DbConnectionLike) => Promise<T>,
	poolOverride?: DbPoolLike,
): Promise<AdvisoryLockResult<T>> {
	return Database.getInstance().withAdvisoryLock(lockName, timeoutSeconds, fn, poolOverride);
}

export async function pingDatabase(poolOverride?: DbPoolLike): Promise<boolean> {
	return Database.getInstance().ping(poolOverride);
}
