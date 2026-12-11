import type { APIRoute } from 'astro';
import type { RowDataPacket } from 'mysql2/promise';
import { query } from '../server/db';

interface HealthCheckRow extends RowDataPacket {
	ok: number;
}

export const GET: APIRoute = async () => {
	try {
		await query<HealthCheckRow[]>('SELECT 1 AS ok');
		return new Response(JSON.stringify({ status: 'ok', db: 'up' }), {
			status: 200,
			headers: {
				'Content-Type': 'application/json; charset=utf-8',
				'Cache-Control': 'no-store',
			},
		});
	} catch {
		return new Response(JSON.stringify({ status: 'degraded', db: 'down' }), {
			status: 503,
			headers: {
				'Content-Type': 'application/json; charset=utf-8',
				'Cache-Control': 'no-store',
			},
		});
	}
};
