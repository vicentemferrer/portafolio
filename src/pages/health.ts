import type { APIRoute } from 'astro';
import { pingDatabase } from '../server/db';
import { jsonResponse } from '../server/http';

export const GET: APIRoute = async () => {
	const dbUp = await pingDatabase();
	if (dbUp) {
		return jsonResponse({ status: 'ok', db: 'up' }, 200);
	}
	return jsonResponse({ status: 'degraded', db: 'down' }, 503);
};
