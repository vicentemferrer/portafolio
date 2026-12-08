import { defineMiddleware } from 'astro:middleware';
import { applySecurityHeaders, handleAdminProtection } from './server/middleware-logic';

export const onRequest = defineMiddleware(async (context, next) => {
	const blockedResponse = await handleAdminProtection(
		context.request,
		context.url,
		context.locals,
	);
	if (blockedResponse) {
		return applySecurityHeaders(blockedResponse);
	}

	const response = await next();
	return applySecurityHeaders(response);
});
