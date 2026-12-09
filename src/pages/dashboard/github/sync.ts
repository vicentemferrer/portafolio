import type { APIRoute } from 'astro';
import { GitHubConfigError } from '../../../server/github/client';
import { runGitHubSync } from '../../../server/github/sync-service';

function redirect303(location: string): Response {
	return new Response(null, {
		status: 303,
		headers: {
			Location: location,
			'Cache-Control': 'no-store',
		},
	});
}

export const POST: APIRoute = async ({ request, locals }) => {
	let scope: 'all' | 'repository' = 'all';
	let repositoryId: number | null = null;
	let returnPage = 1;
	let returnFilter = '';

	const buildReturnParams = () => {
		const params = new URLSearchParams();
		if (returnFilter === 'with_doc' || returnFilter === 'in_stats') {
			params.set('filtro', returnFilter);
		}
		if (returnPage > 1) {
			params.set('page', String(returnPage));
		}
		return params;
	};

	try {
		const formData = await request.formData();
		const rawScope = formData.get('scope')?.toString().trim();
		const parsedPage = Number.parseInt(formData.get('return_page')?.toString() ?? '1', 10);
		if (Number.isInteger(parsedPage) && parsedPage > 1) {
			returnPage = parsedPage;
		}
		returnFilter = (formData.get('return_filter')?.toString() ?? '').trim();

		if (rawScope === 'repository') {
			scope = 'repository';
			const parsedRepoId = Number.parseInt(
				formData.get('repository_id')?.toString() ?? '0',
				10,
			);
			repositoryId = Number.isInteger(parsedRepoId) && parsedRepoId > 0 ? parsedRepoId : null;
		}
	} catch {
		return redirect303('/dashboard/github?error=sync_failed');
	}

	try {
		const result = await runGitHubSync({
			scope,
			repositoryId,
			triggeredByUserId: locals.adminUser?.id ?? null,
		});

		const qs = buildReturnParams();

		if (result.status === 'busy') {
			qs.set('error', 'sync_busy');
			return redirect303(`/dashboard/github?${qs.toString()}`);
		}
		if (result.status === 'failed') {
			qs.set('error', 'sync_failed');
			return redirect303(`/dashboard/github?${qs.toString()}`);
		}

		const okCode = result.status === 'partial' ? 'sync_partial' : 'sync_ok';
		qs.set('ok', okCode);
		qs.set('repos', String(result.reposScanned));
		qs.set('projects', String(result.projectsUpdated));
		qs.set('images', String(result.imagesDownloaded));
		return redirect303(`/dashboard/github?${qs.toString()}`);
	} catch (error) {
		const qs = buildReturnParams();
		if (error instanceof GitHubConfigError) {
			qs.set('error', 'sync_config');
			return redirect303(`/dashboard/github?${qs.toString()}`);
		}
		const msg = error instanceof Error ? error.message : 'Error desconocido';
		console.error(`[github/sync] Error ejecutando sincronización: ${msg}`);
		qs.set('error', 'sync_failed');
		return redirect303(`/dashboard/github?${qs.toString()}`);
	}
};
