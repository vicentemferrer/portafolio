const SAFE_HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export function wantsJsonResponse(request: Request): boolean {
	return (request.headers.get('accept') ?? '').includes('application/json');
}

export function jsonResponse(payload: unknown, status = 200): Response {
	return new Response(JSON.stringify(payload), {
		status,
		headers: {
			'Content-Type': 'application/json; charset=utf-8',
			'Cache-Control': 'no-store',
		},
	});
}

export function redirect303(location: string, extraHeaders?: Record<string, string>): Response {
	return new Response(null, {
		status: 303,
		headers: {
			Location: location,
			'Cache-Control': 'no-store',
			...extraHeaders,
		},
	});
}

export function toSafeHexColor(hex: string | null | undefined): string | null {
	return hex && SAFE_HEX_COLOR_RE.test(hex) ? hex : null;
}
