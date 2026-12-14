import type { APIRoute } from 'astro';
import { GitHubConfigError } from '../../../server/github/client';
import { runGitHubSync } from '../../../server/github/sync-service';
import { jsonResponse, redirect303, wantsJsonResponse } from '../../../server/http';

export const POST: APIRoute = async ({ request, locals }) => {
	const wantsJson = wantsJsonResponse(request);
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
		if (wantsJson) {
			return jsonResponse(
				{ ok: false, errorCode: 'sync_failed', message: 'Solicitud de sincronización inválida.' },
				400,
			);
		}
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
			if (wantsJson) {
				return jsonResponse(
					{
						ok: false,
						errorCode: 'sync_busy',
						message: 'Ya hay una sincronización en curso. Espera unos segundos y vuelve a intentar.',
					},
					409,
				);
			}
			qs.set('error', 'sync_busy');
			return redirect303(`/dashboard/github?${qs.toString()}`);
		}
		if (result.status === 'failed') {
			if (wantsJson) {
				return jsonResponse(
					{
						ok: false,
						errorCode: 'sync_failed',
						message: 'La sincronización falló. Revisa el detalle en la auditoría inferior.',
					},
					500,
				);
			}
			qs.set('error', 'sync_failed');
			return redirect303(`/dashboard/github?${qs.toString()}`);
		}

		const okCode = result.status === 'partial' ? 'sync_partial' : 'sync_ok';
		const summaryMessage =
			scope === 'all'
				? result.status === 'partial'
					? `Lista de repositorios actualizada con advertencias (${result.reposScanned} repos activos).`
					: `Lista de repositorios actualizada (${result.reposScanned} repos activos). Sincroniza cada repo individualmente para importar su ficha y lenguajes.`
				: result.status === 'partial'
					? `Repositorio sincronizado con advertencias (${result.projectsUpdated} proyecto, ${result.imagesDownloaded} imágenes WebP).`
					: `Repositorio sincronizado (${result.projectsUpdated} proyecto actualizado, ${result.imagesDownloaded} imágenes WebP nuevas).`;

		if (wantsJson) {
			return jsonResponse(
				{
					ok: true,
					status: result.status,
					scope,
					reposScanned: result.reposScanned,
					projectsUpdated: result.projectsUpdated,
					imagesDownloaded: result.imagesDownloaded,
					rateLimitRemaining: result.rateLimitRemaining,
					message: summaryMessage,
				},
				200,
			);
		}

		qs.set('ok', okCode);
		qs.set('scope', scope);
		qs.set('repos', String(result.reposScanned));
		qs.set('projects', String(result.projectsUpdated));
		qs.set('images', String(result.imagesDownloaded));
		return redirect303(`/dashboard/github?${qs.toString()}`);
	} catch (error) {
		const qs = buildReturnParams();
		if (error instanceof GitHubConfigError) {
			if (wantsJson) {
				return jsonResponse(
					{
						ok: false,
						errorCode: 'sync_config',
						message:
							'Configuración de GitHub App incompleta. Define GITHUB_APP_ID y la llave privada en .env.',
					},
					400,
				);
			}
			qs.set('error', 'sync_config');
			return redirect303(`/dashboard/github?${qs.toString()}`);
		}
		const msg = error instanceof Error ? error.message : 'Error desconocido';
		console.error(`[github/sync] Error ejecutando sincronización: ${msg}`);
		if (wantsJson) {
			return jsonResponse(
				{
					ok: false,
					errorCode: 'sync_failed',
					message: 'La sincronización falló. Revisa el detalle en la auditoría inferior.',
				},
				500,
			);
		}
		qs.set('error', 'sync_failed');
		return redirect303(`/dashboard/github?${qs.toString()}`);
	}
};
