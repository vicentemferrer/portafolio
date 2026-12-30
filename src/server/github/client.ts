import fs from 'node:fs/promises';
import path from 'node:path';
import { App } from '@octokit/app';
import { getServerEnv } from '../security';
import { isSafeRepoRelativePath, type RawPortfolioBlob } from './portfolio-doc';

export class GitHubConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'GitHubConfigError';
	}
}

export interface GitHubInstallationInfo {
	githubInstallationId: number;
	accountLogin: string;
	accountType: 'User' | 'Organization';
}

export interface GitHubRestRepoInfo {
	githubRepoId: number;
	githubNodeId: string;
	owner: string;
	name: string;
	fullName: string;
	description: string | null;
	homepageUrl: string | null;
	htmlUrl: string;
	defaultBranch: string;
	isPrivate: boolean;
	isArchived: boolean;
	primaryLanguage: string | null;
	repoCreatedAt: Date | null;
	repoPushedAt: Date | null;
}

export interface GitHubGraphQLRepoData {
	nodeId: string;
	latestVersion: string | null;
	topics: string[];
	languages: Array<{ name: string; bytes: number; color: string | null }>;
	rootPortfolioDoc: RawPortfolioBlob | null;
	githubPortfolioDoc: RawPortfolioBlob | null;
	rootPortfolioEnDoc?: RawPortfolioBlob | null;
	githubPortfolioEnDoc?: RawPortfolioBlob | null;
}

export interface GitHubGraphQLBatchResult {
	reposByNodeId: Map<string, GitHubGraphQLRepoData>;
	rateLimitRemaining: number | null;
}

export interface GitHubBlobFile {
	oid: string;
	buffer: Buffer;
}

export interface GitHubClientLike {
	listInstallations(): Promise<GitHubInstallationInfo[]>;
	listInstallationRepositories(githubInstallationId: number): Promise<GitHubRestRepoInfo[]>;
	getInstallationRepository?(
		githubInstallationId: number,
		owner: string,
		repo: string,
	): Promise<GitHubRestRepoInfo | null>;
	fetchRepositoriesGraphQL(
		githubInstallationId: number,
		nodeIds: string[],
	): Promise<GitHubGraphQLBatchResult>;
	fetchRepoFileBlob(
		githubInstallationId: number,
		owner: string,
		repo: string,
		branch: string,
		filePath: string,
	): Promise<GitHubBlobFile | null>;
}

const REPO_GRAPHQL_QUERY = `
query PortfolioSyncBatch($nodeIds: [ID!]!) {
	rateLimit {
		remaining
	}
	nodes(ids: $nodeIds) {
		... on Repository {
			id
			latestRelease {
				tagName
			}
			repositoryTopics(first: 10) {
				nodes {
					topic {
						name
					}
				}
			}
			languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
				edges {
					size
					node {
						name
						color
					}
				}
			}
			rootPortfolioDoc: object(expression: "HEAD:PORTFOLIO.md") {
				... on Blob {
					oid
					text
				}
			}
			githubPortfolioDoc: object(expression: "HEAD:.github/portfolio.md") {
				... on Blob {
					oid
					text
				}
			}
			rootPortfolioEnDoc: object(expression: "HEAD:PORTFOLIO.en.md") {
				... on Blob {
					oid
					text
				}
			}
			githubPortfolioEnDoc: object(expression: "HEAD:.github/portfolio.en.md") {
				... on Blob {
					oid
					text
				}
			}
		}
	}
}
`;

interface GraphQLQueryResponse {
	rateLimit?: { remaining?: number | null } | null;
	nodes?: Array<{
		id?: string;
		latestRelease?: { tagName?: string | null } | null;
		repositoryTopics?: {
			nodes?: Array<{ topic?: { name?: string | null } | null } | null> | null;
		} | null;
		languages?: {
			edges?: Array<{
				size?: number | null;
				node?: { name?: string | null; color?: string | null } | null;
			} | null> | null;
		} | null;
		rootPortfolioDoc?: { oid?: string | null; text?: string | null } | null;
		githubPortfolioDoc?: { oid?: string | null; text?: string | null } | null;
		rootPortfolioEnDoc?: { oid?: string | null; text?: string | null } | null;
		githubPortfolioEnDoc?: { oid?: string | null; text?: string | null } | null;
	} | null> | null;
}

async function resolvePrivateKeyPem(): Promise<string> {
	const inlineKey = getServerEnv('GITHUB_APP_PRIVATE_KEY')?.trim();
	if (inlineKey) {
		return inlineKey.replace(/\\n/g, '\n');
	}

	const keyPath = getServerEnv('GITHUB_APP_PRIVATE_KEY_PATH')?.trim();
	if (!keyPath) {
		throw new GitHubConfigError(
			'Falta GITHUB_APP_PRIVATE_KEY_PATH o GITHUB_APP_PRIVATE_KEY en .env.',
		);
	}

	try {
		const resolved = path.resolve(keyPath);
		const content = await fs.readFile(resolved, 'utf8');
		if (!content.includes('PRIVATE KEY')) {
			throw new GitHubConfigError('El archivo de llave privada de GitHub App no parece válido.');
		}
		return content;
	} catch (error) {
		if (error instanceof GitHubConfigError) {
			throw error;
		}
		throw new GitHubConfigError(
			`No se pudo leer la llave privada de GitHub App en ${keyPath}.`,
		);
	}
}

// Verifica si GITHUB_APP_ID y la llave privada están disponibles para sincronización en vivo.
export async function isGitHubAppConfigured(): Promise<{
	configured: boolean;
	reason?: string;
}> {
	const appId = getServerEnv('GITHUB_APP_ID')?.trim() ?? '';
	if (!appId) {
		return {
			configured: false,
			reason: 'Falta definir GITHUB_APP_ID en .env para conectar con GitHub.',
		};
	}

	try {
		await resolvePrivateKeyPem();
		return { configured: true };
	} catch (error) {
		return {
			configured: false,
			reason:
				error instanceof Error
					? error.message
					: 'Llave privada de GitHub App no disponible.',
		};
	}
}

function toBlob(raw: { oid?: string | null; text?: string | null } | null | undefined): RawPortfolioBlob | null {
	if (!raw || typeof raw.oid !== 'string' || typeof raw.text !== 'string') {
		return null;
	}
	return { oid: raw.oid, text: raw.text };
}

// Construye el cliente oficial @octokit/app (JWT RS256 -> tokens de instalación).
export async function createGitHubAppClient(): Promise<GitHubClientLike> {
	const appId = getServerEnv('GITHUB_APP_ID')?.trim() ?? '';
	if (!appId) {
		throw new GitHubConfigError('GITHUB_APP_ID es obligatorio para sincronizar con GitHub.');
	}
	const privateKey = await resolvePrivateKeyPem();
	const app = new App({ appId, privateKey });

	return {
		async listInstallations(): Promise<GitHubInstallationInfo[]> {
			const response = await app.octokit.request('GET /app/installations', {
				per_page: 100,
			});

			const items: GitHubInstallationInfo[] = [];
			for (const inst of response.data) {
				const account = inst.account as { login?: string; type?: string } | null;
				if (!account?.login) {
					continue;
				}
				items.push({
					githubInstallationId: Number(inst.id),
					accountLogin: account.login,
					accountType: account.type === 'Organization' ? 'Organization' : 'User',
				});
			}
			return items;
		},

		async listInstallationRepositories(
			githubInstallationId: number,
		): Promise<GitHubRestRepoInfo[]> {
			const octokit = await app.getInstallationOctokit(githubInstallationId);
			const repos: GitHubRestRepoInfo[] = [];

			for (let page = 1; page <= 20; page += 1) {
				const res = await octokit.request('GET /installation/repositories', {
					per_page: 100,
					page,
				});
				const batch = res.data.repositories ?? [];
				for (const repo of batch) {
					if (!repo.node_id || !repo.owner?.login) {
						continue;
					}
					repos.push({
						githubRepoId: Number(repo.id),
						githubNodeId: repo.node_id,
						owner: repo.owner.login,
						name: repo.name,
						fullName: repo.full_name,
						description: repo.description ?? null,
						homepageUrl: repo.homepage ?? null,
						htmlUrl: repo.html_url,
						defaultBranch: repo.default_branch || 'main',
						isPrivate: Boolean(repo.private),
						isArchived: Boolean(repo.archived),
						primaryLanguage: repo.language ?? null,
						repoCreatedAt: repo.created_at ? new Date(repo.created_at) : null,
						repoPushedAt: repo.pushed_at ? new Date(repo.pushed_at) : null,
					});
				}
				if (batch.length < 100) {
					break;
				}
			}

			return repos;
		},

		async getInstallationRepository(
			githubInstallationId: number,
			owner: string,
			repo: string,
		): Promise<GitHubRestRepoInfo | null> {
			const octokit = await app.getInstallationOctokit(githubInstallationId);
			try {
				const res = await octokit.request('GET /repos/{owner}/{repo}', {
					owner,
					repo,
				});
				const data = res.data;
				if (!data.node_id || !data.owner?.login) {
					return null;
				}
				return {
					githubRepoId: Number(data.id),
					githubNodeId: data.node_id,
					owner: data.owner.login,
					name: data.name,
					fullName: data.full_name,
					description: data.description ?? null,
					homepageUrl: data.homepage ?? null,
					htmlUrl: data.html_url,
					defaultBranch: data.default_branch || 'main',
					isPrivate: Boolean(data.private),
					isArchived: Boolean(data.archived),
					primaryLanguage: data.language ?? null,
					repoCreatedAt: data.created_at ? new Date(data.created_at) : null,
					repoPushedAt: data.pushed_at ? new Date(data.pushed_at) : null,
				};
			} catch (error) {
				const status = (error as { status?: number })?.status;
				if (status === 404 || status === 403) {
					return null;
				}
				throw error;
			}
		},

		async fetchRepositoriesGraphQL(
			githubInstallationId: number,
			nodeIds: string[],
		): Promise<GitHubGraphQLBatchResult> {
			const reposByNodeId = new Map<string, GitHubGraphQLRepoData>();
			let rateLimitRemaining: number | null = null;
			if (nodeIds.length === 0) {
				return { reposByNodeId, rateLimitRemaining };
			}

			const octokit = await app.getInstallationOctokit(githubInstallationId);
			const CHUNK_SIZE = 40;

			for (let i = 0; i < nodeIds.length; i += CHUNK_SIZE) {
				const chunk = nodeIds.slice(i, i + CHUNK_SIZE);
				const data = await octokit.graphql<GraphQLQueryResponse>(REPO_GRAPHQL_QUERY, {
					nodeIds: chunk,
				});

				if (typeof data.rateLimit?.remaining === 'number') {
					rateLimitRemaining = data.rateLimit.remaining;
				}

				for (const node of data.nodes ?? []) {
					if (!node?.id) {
						continue;
					}
					const topics = (node.repositoryTopics?.nodes ?? [])
						.map((t) => t?.topic?.name?.trim())
						.filter((name): name is string => Boolean(name));

					const languages = (node.languages?.edges ?? [])
						.map((edge) => ({
							name: edge?.node?.name?.trim() ?? '',
							bytes: Number(edge?.size ?? 0),
							color: edge?.node?.color ?? null,
						}))
						.filter((lang) => lang.name.length > 0 && lang.bytes > 0);

					reposByNodeId.set(node.id, {
						nodeId: node.id,
						latestVersion: node.latestRelease?.tagName ?? null,
						topics,
						languages,
						rootPortfolioDoc: toBlob(node.rootPortfolioDoc),
						githubPortfolioDoc: toBlob(node.githubPortfolioDoc),
						rootPortfolioEnDoc: toBlob(node.rootPortfolioEnDoc),
						githubPortfolioEnDoc: toBlob(node.githubPortfolioEnDoc),
					});
				}
			}

			return { reposByNodeId, rateLimitRemaining };
		},

		async fetchRepoFileBlob(
			githubInstallationId: number,
			owner: string,
			repo: string,
			branch: string,
			filePath: string,
		): Promise<GitHubBlobFile | null> {
			if (!isSafeRepoRelativePath(filePath)) {
				return null;
			}
			const octokit = await app.getInstallationOctokit(githubInstallationId);
			try {
				const res = await octokit.request('GET /repos/{owner}/{repo}/contents/{path}', {
					owner,
					repo,
					path: filePath.replace(/^\.\//, ''),
					ref: branch,
				});

				if (Array.isArray(res.data) || res.data.type !== 'file') {
					return null;
				}

				const sha = res.data.sha;
				if (typeof res.data.content === 'string' && res.data.encoding === 'base64') {
					return {
						oid: sha,
						buffer: Buffer.from(res.data.content, 'base64'),
					};
				}

				if (res.data.git_url) {
					const blobRes = await octokit.request('GET /repos/{owner}/{repo}/git/blobs/{file_sha}', {
						owner,
						repo,
						file_sha: sha,
					});
					return {
						oid: sha,
						buffer: Buffer.from(blobRes.data.content, 'base64'),
					};
				}

				return null;
			} catch (error) {
				const status = (error as { status?: number })?.status;
				if (status === 404) {
					return null;
				}
				throw error;
			}
		},
	};
}
