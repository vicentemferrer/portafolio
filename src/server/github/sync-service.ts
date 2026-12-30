import { Database, type DbPoolLike } from '../db';
import {
	deleteStorageFileIfExists,
	saveProjectImageUpload,
	type UploadableFileLike,
} from '../media';
import {
	createSyncLog,
	deleteRepositoryPortfolioDoc,
	expireStaleSyncLogs,
	finishSyncLog,
	getExistingProjectSyncState,
	getGithubRepositoryById,
	getProjectMediaShas,
	getRepositoryPortfolioDocSha,
	markMissingReposInaccessible,
	markReposArchived,
	markRepositoryUnavailable,
	syncProjectFromPortfolioDoc,
	syncProjectMediaTranslationsFromPortfolioDoc,
	syncProjectTranslationFromPortfolioDoc,
	syncRepositoryLanguages,
	updateProjectCoverFromSync,
	upsertGithubInstallation,
	upsertGithubRepository,
	upsertRepositoryPortfolioDoc,
	upsertSyncedProjectMedia,
} from '../repositories/github.repo';
import {
	createGitHubAppClient,
	type GitHubClientLike,
	type GitHubRestRepoInfo,
} from './client';
import {
	parsePortfolioDoc,
	parsePortfolioTranslationDoc,
	selectPortfolioDoc,
	selectPortfolioTranslationDoc,
} from './portfolio-doc';

export const SYNC_LOCK_NAME = 'portfolio_github_sync';
export const GLOBAL_IMAGE_DOWNLOAD_CAP = 5;
export const STALE_SYNC_TIMEOUT_MINUTES = 5;

export interface RunGitHubSyncOptions {
	scope: 'all' | 'repository';
	repositoryId?: number | null;
	triggeredByUserId?: number | null;
	client?: GitHubClientLike;
	poolOverride?: DbPoolLike;
	storageRoot?: string;
}

export interface RunGitHubSyncResult {
	status: 'busy' | 'success' | 'partial' | 'failed';
	syncLogId?: number;
	reposScanned: number;
	projectsUpdated: number;
	imagesDownloaded: number;
	rateLimitRemaining: number | null;
	errors: string[];
}

// Orquesta sincronización incremental e idempotente protegida por GET_LOCK y timeout > 5 min.
export async function runGitHubSync(
	options: RunGitHubSyncOptions,
): Promise<RunGitHubSyncResult> {
	await expireStaleSyncLogs(STALE_SYNC_TIMEOUT_MINUTES, options.poolOverride);

	const client = options.client ?? (await createGitHubAppClient());

	const lockResult = await Database.getInstance().withAdvisoryLock<RunGitHubSyncResult>(
		SYNC_LOCK_NAME,
		0,
		async () => {
			const scope = options.scope === 'repository' ? 'repository' : 'all';
			const syncLogId = await createSyncLog(
				{
					scope,
					repositoryId: scope === 'repository' ? (options.repositoryId ?? null) : null,
					triggeredByUserId: options.triggeredByUserId ?? null,
				},
				options.poolOverride,
			);

			let reposScanned = 0;
			let projectsUpdated = 0;
			let imagesDownloaded = 0;
			let rateLimitRemaining: number | null = null;
			const errors: string[] = [];

			try {
				if (scope === 'repository') {
					const targetRepo = options.repositoryId
						? await getGithubRepositoryById(options.repositoryId, options.poolOverride)
						: null;

					if (!targetRepo) {
						throw new Error('Repositorio no encontrado para sincronización individual.');
					}

					let matchedRest: GitHubRestRepoInfo | null = null;
					if (client.getInstallationRepository) {
						matchedRest = await client.getInstallationRepository(
							targetRepo.githubInstallationId,
							targetRepo.owner,
							targetRepo.name,
						);
					} else {
						const allInstRepos = await client.listInstallationRepositories(
							targetRepo.githubInstallationId,
						);
						matchedRest =
							allInstRepos.find(
								(item) =>
									item.githubRepoId === targetRepo.githubRepoId ||
									item.fullName === targetRepo.fullName,
							) ?? null;
					}

					if (!matchedRest || matchedRest.isArchived) {
						await markRepositoryUnavailable(
							targetRepo.id,
							Boolean(matchedRest?.isArchived),
							options.poolOverride,
						);
						throw new Error(
							`El repositorio ${targetRepo.fullName} está archivado o ya no es accesible en la instalación GitHub.`,
						);
					}

					const batch = await client.fetchRepositoriesGraphQL(
						targetRepo.githubInstallationId,
						[matchedRest.githubNodeId],
					);
					rateLimitRemaining = batch.rateLimitRemaining;

					const res = await syncSingleRepository({
						client,
						githubInstallationId: targetRepo.githubInstallationId,
						installationDbId: targetRepo.installationDbId,
						restRepo: matchedRest,
						graphqlData: batch.reposByNodeId.get(matchedRest.githubNodeId),
						scope,
						remainingImageBudget: Number.POSITIVE_INFINITY,
						poolOverride: options.poolOverride,
						storageRoot: options.storageRoot,
					});

					reposScanned = 1;
					if (res.projectUpdated) {
						projectsUpdated += 1;
					}
					imagesDownloaded += res.imagesDownloaded;
					errors.push(...res.errors);
				} else {
					const installations = await client.listInstallations();

					for (const inst of installations) {
						const installationDbId = await upsertGithubInstallation(
							inst,
							options.poolOverride,
						);
						const restRepos = await client.listInstallationRepositories(
							inst.githubInstallationId,
						);
						const activeRepos = restRepos.filter((repo) => !repo.isArchived);
						const archivedRepos = restRepos.filter((repo) => repo.isArchived);

						await markMissingReposInaccessible(
							installationDbId,
							activeRepos.map((r) => r.githubRepoId),
							options.poolOverride,
						);
						await markReposArchived(
							installationDbId,
							archivedRepos.map((r) => r.githubRepoId),
							options.poolOverride,
						);

						// Sincronización global liviana: solo actualiza el espejo de repositorios activos.
						// Los lenguajes, PORTFOLIO.md, proyectos e imágenes se sincronizan por repositorio.
						for (const restRepo of activeRepos) {
							reposScanned += 1;
							await upsertGithubRepository(
								installationDbId,
								restRepo,
								undefined,
								options.poolOverride,
							);
						}
					}
				}

				const finalStatus: 'success' | 'partial' = errors.length > 0 ? 'partial' : 'success';
				await finishSyncLog(
					syncLogId,
					{
						status: finalStatus,
						reposScanned,
						projectsUpdated,
						rateLimitRemaining,
						errorMessage: errors.length > 0 ? errors.join('\n') : null,
					},
					options.poolOverride,
				);

				return {
					status: finalStatus,
					syncLogId,
					reposScanned,
					projectsUpdated,
					imagesDownloaded,
					rateLimitRemaining,
					errors,
				};
			} catch (error) {
				const msg = error instanceof Error ? error.message : 'Error inesperado en sync.';
				errors.push(msg);
				await finishSyncLog(
					syncLogId,
					{
						status: 'failed',
						reposScanned,
						projectsUpdated,
						rateLimitRemaining,
						errorMessage: errors.join('\n'),
					},
					options.poolOverride,
				);

				return {
					status: 'failed',
					syncLogId,
					reposScanned,
					projectsUpdated,
					imagesDownloaded,
					rateLimitRemaining,
					errors,
				};
			}
		},
		options.poolOverride,
	);

	if (!lockResult.acquired) {
		return {
			status: 'busy',
			reposScanned: 0,
			projectsUpdated: 0,
			imagesDownloaded: 0,
			rateLimitRemaining: null,
			errors: ['Ya existe una sincronización con GitHub en curso.'],
		};
	}

	return lockResult.result;
}

function bufferToUploadFile(buffer: Buffer): UploadableFileLike {
	return {
		size: buffer.byteLength,
		arrayBuffer: async () => Uint8Array.from(buffer).buffer,
	};
}

async function syncSingleRepository(params: {
	client: GitHubClientLike;
	githubInstallationId: number;
	installationDbId: number;
	restRepo: GitHubRestRepoInfo;
	graphqlData: Awaited<ReturnType<GitHubClientLike['fetchRepositoriesGraphQL']>>['reposByNodeId'] extends Map<string, infer V>
		? V | undefined
		: never;
	scope: 'all' | 'repository';
	remainingImageBudget: number;
	poolOverride?: DbPoolLike;
	storageRoot?: string;
}): Promise<{ projectUpdated: boolean; imagesDownloaded: number; errors: string[] }> {
	const errors: string[] = [];
	let projectUpdated = false;
	let imagesDownloaded = 0;

	const selectedDoc = selectPortfolioDoc(
		params.graphqlData?.rootPortfolioDoc ?? null,
		params.graphqlData?.githubPortfolioDoc ?? null,
	);
	const selectedEnDoc = selectPortfolioTranslationDoc(
		params.graphqlData?.rootPortfolioEnDoc ?? null,
		params.graphqlData?.githubPortfolioEnDoc ?? null,
	);

	const { id: repoDbId, previousDocSha } = await upsertGithubRepository(
		params.installationDbId,
		params.restRepo,
		{
			latestVersion: params.graphqlData?.latestVersion ?? null,
			hasPortfolioDoc: Boolean(selectedDoc),
			portfolioDocPath: selectedDoc?.path ?? null,
			portfolioDocSha: selectedDoc?.oid ?? null,
		},
		params.poolOverride,
	);

	if (selectedDoc) {
		await upsertRepositoryPortfolioDoc(
			repoDbId,
			'es',
			selectedDoc.path,
			selectedDoc.oid,
			params.poolOverride,
		);
	} else {
		await deleteRepositoryPortfolioDoc(repoDbId, 'es', params.poolOverride);
	}

	const previousEnDocSha = await getRepositoryPortfolioDocSha(
		repoDbId,
		'en',
		params.poolOverride,
	);
	if (selectedEnDoc) {
		await upsertRepositoryPortfolioDoc(
			repoDbId,
			'en',
			selectedEnDoc.path,
			selectedEnDoc.oid,
			params.poolOverride,
		);
	} else {
		await deleteRepositoryPortfolioDoc(repoDbId, 'en', params.poolOverride);
	}

	if (params.graphqlData) {
		await syncRepositoryLanguages(
			repoDbId,
			params.graphqlData.languages,
			params.poolOverride,
		);
	}

	if (!selectedDoc) {
		if (selectedEnDoc) {
			errors.push(
				`${params.restRepo.fullName}: existe ${selectedEnDoc.path} pero falta el documento maestro PORTFOLIO.md.`,
			);
		}
		return { projectUpdated: false, imagesDownloaded: 0, errors };
	}

	const parsedDoc = parsePortfolioDoc(selectedDoc.text);
	const existingState = await getExistingProjectSyncState(repoDbId, params.poolOverride);
	const docUnchanged = Boolean(existingState && previousDocSha === selectedDoc.oid);

	let projectState = existingState;
	if (!docUnchanged || params.scope === 'repository' || !existingState) {
		projectState = await syncProjectFromPortfolioDoc(
			repoDbId,
			params.restRepo,
			parsedDoc,
			params.graphqlData?.topics ?? [],
			params.poolOverride,
		);
		projectUpdated = projectState.updated;
	}

	if (!projectState) {
		return { projectUpdated, imagesDownloaded, errors };
	}

	// Fase base (portada y galería): se omite si el proyecto base está en manual_override.
	// NO hacemos return temprano para permitir que PORTFOLIO.en.md se sincronice independientemente.
	if (projectState.syncMode !== 'manual_override') {
		// 1) Portada incremental (respetando tope global en sync='all')
		if (parsedDoc.coverPath && imagesDownloaded < params.remainingImageBudget) {
			const skipCoverFetch = docUnchanged && Boolean(projectState.coverSourceBlobSha);
			if (!skipCoverFetch) {
				try {
					const blob = await params.client.fetchRepoFileBlob(
						params.githubInstallationId,
						params.restRepo.owner,
						params.restRepo.name,
						params.restRepo.defaultBranch,
						parsedDoc.coverPath,
					);
					if (blob && blob.oid !== projectState.coverSourceBlobSha) {
						const saved = await saveProjectImageUpload(bufferToUploadFile(blob.buffer), {
							storageRoot: params.storageRoot,
							prefix: `${projectState.slug}-cover`,
						});
						const prevCover = projectState.coverImagePath;
						await updateProjectCoverFromSync(
							projectState.projectId,
							saved.publicUrl,
							parsedDoc.coverPath,
							blob.oid,
							params.poolOverride,
						);
						if (prevCover && prevCover.startsWith('/media/')) {
							await deleteStorageFileIfExists('media', prevCover, params.storageRoot);
						}
						imagesDownloaded += 1;
					}
				} catch (error) {
					const msg = error instanceof Error ? error.message : 'Error procesando portada';
					errors.push(`${params.restRepo.fullName} (portada): ${msg}`);
				}
			}
		}

		// 2) Galería incremental por source_blob_sha
		if (parsedDoc.gallery.length > 0 && imagesDownloaded < params.remainingImageBudget) {
			const existingMedia = await getProjectMediaShas(projectState.projectId, params.poolOverride);

			for (let idx = 0; idx < parsedDoc.gallery.length; idx += 1) {
				if (imagesDownloaded >= params.remainingImageBudget) {
					break;
				}
				const item = parsedDoc.gallery[idx];
				const current = existingMedia.get(item.path);
				if (docUnchanged && current?.sourceBlobSha) {
					continue;
				}

				try {
					const blob = await params.client.fetchRepoFileBlob(
						params.githubInstallationId,
						params.restRepo.owner,
						params.restRepo.name,
						params.restRepo.defaultBranch,
						item.path,
					);
					if (!blob) {
						continue;
					}
					if (current && current.sourceBlobSha === blob.oid) {
						continue;
					}

					const saved = await saveProjectImageUpload(bufferToUploadFile(blob.buffer), {
						storageRoot: params.storageRoot,
						prefix: `${projectState.slug}-gal`,
					});

					await upsertSyncedProjectMedia(
						projectState.projectId,
						current?.id ?? null,
						{
							filePath: saved.publicUrl,
							altText: item.alt,
							caption: item.caption,
							sourceRepoPath: item.path,
							sourceBlobSha: blob.oid,
							displayOrder: idx + 1,
						},
						params.poolOverride,
					);

					if (current?.filePath && current.filePath.startsWith('/media/')) {
						await deleteStorageFileIfExists('media', current.filePath, params.storageRoot);
					}
					imagesDownloaded += 1;
				} catch (error) {
					const msg = error instanceof Error ? error.message : 'Error procesando captura';
					errors.push(`${params.restRepo.fullName} (${item.path}): ${msg}`);
				}
			}
		}
	}

	// Fase de traducción EN: siempre después de las imágenes base, independiente de projects.sync_mode.
	if (selectedEnDoc) {
		const enDocUnchanged = previousEnDocSha === selectedEnDoc.oid;
		if (!enDocUnchanged || params.scope === 'repository') {
			try {
				const parsedEn = parsePortfolioTranslationDoc(selectedEnDoc.text);
				const trResult = await syncProjectTranslationFromPortfolioDoc(
					projectState.projectId,
					'en',
					parsedEn,
					params.poolOverride,
				);
				if (trResult.updated) {
					projectUpdated = true;
				}
				if (trResult.syncMode !== 'manual_override' && parsedEn.gallery.length > 0) {
					const mediaTrCount = await syncProjectMediaTranslationsFromPortfolioDoc(
						projectState.projectId,
						'en',
						parsedEn.gallery,
						params.poolOverride,
					);
					if (mediaTrCount > 0) {
						projectUpdated = true;
					}
				}
			} catch (error) {
				const msg = error instanceof Error ? error.message : 'Error procesando traducción EN';
				errors.push(`${params.restRepo.fullName} (${selectedEnDoc.path}): ${msg}`);
			}
		}
	}

	return { projectUpdated, imagesDownloaded, errors };
}
