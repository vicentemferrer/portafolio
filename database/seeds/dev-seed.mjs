import mysql from 'mysql2/promise';

if (process.env.NODE_ENV === 'production') {
	console.error('Abortado: dev-seed.mjs no debe ejecutarse en producción.');
	process.exit(1);
}

try {
	process.loadEnvFile('.env');
} catch {
	// Permite variables inyectadas externamente si .env no está en el CWD.
}

const pool = mysql.createPool({
	host: process.env.DB_HOST || '127.0.0.1',
	port: Number.parseInt(process.env.DB_PORT || '3306', 10),
	database: process.env.DB_NAME || 'portafolio',
	user: process.env.DB_USER || 'root',
	password: process.env.DB_PASSWORD ?? '',
	charset: 'utf8mb4',
});

const SITE_SETTINGS = [
	['contact_name', 'Vicente Ferrer'],
	['contact_title', 'Desarrollador de Software Full-Stack'],
	['contact_phone', '+56 9 0000 0000'],
	['contact_whatsapp', '56900000000'],
	['contact_email', 'hola@vicenteferrer.example'],
	['contact_location', 'Chile · Trabajo remoto y presencial'],
	['cv_download_name', 'CV-Vicente-Ferrer.pdf'],
];

const SHORT_LINKS = [
	{
		slug: 'github',
		kind: 'redirect',
		targetUrl: 'https://github.com/vicentemferrer',
		filePath: null,
		label: 'Perfil de GitHub',
	},
	{
		slug: 'linkedin',
		kind: 'redirect',
		targetUrl: 'https://www.linkedin.com/in/vicente-ferrer-demo',
		filePath: null,
		label: 'Perfil profesional',
	},
	{
		slug: 'whatsapp',
		kind: 'redirect',
		targetUrl: 'https://wa.me/56900000000',
		filePath: null,
		label: 'Chat directo por WhatsApp',
	},
	{
		slug: 'cv',
		kind: 'file',
		targetUrl: null,
		filePath: null,
		label: 'Descarga de currículum PDF',
	},
	{
		slug: 'contacto',
		kind: 'vcard',
		targetUrl: null,
		filePath: null,
		label: 'Tarjeta vCard (.vcf)',
	},
	{
		slug: 'tarjeta',
		kind: 'contact_card',
		targetUrl: null,
		filePath: null,
		label: 'Tarjeta digital QR',
	},
];

const TECHNOLOGIES = [
	{ name: 'PHP', slug: 'php', kind: 'language', iconKey: 'php', colorHex: '#777BB4' },
	{
		name: 'TypeScript',
		slug: 'typescript',
		kind: 'language',
		iconKey: 'typescript',
		colorHex: '#3178C6',
	},
	{ name: 'Python', slug: 'python', kind: 'language', iconKey: 'python', colorHex: '#3776AB' },
	{ name: 'SQL', slug: 'sql', kind: 'database', iconKey: 'database', colorHex: '#E38C00' },
	{ name: 'Astro', slug: 'astro', kind: 'framework', iconKey: 'astro', colorHex: '#FF5D01' },
	{ name: 'Node.js', slug: 'nodejs', kind: 'platform', iconKey: 'nodejs', colorHex: '#339933' },
	{ name: 'MySQL', slug: 'mysql', kind: 'database', iconKey: 'mysql', colorHex: '#4479A1' },
];

const DEMO_REPOS = [
	{
		githubRepoId: 9001001,
		githubNodeId: 'R_kgDOSeed001',
		owner: 'vicentemferrer-demo',
		name: 'coop-gestion-demo',
		fullName: 'vicentemferrer-demo/coop-gestion-demo',
		description: 'Plataforma ficticia de gestión administrativa para cooperativas locales.',
		htmlUrl: 'https://github.com/vicentemferrer-demo/coop-gestion-demo',
		isPrivate: true,
		primaryLanguage: 'PHP',
		langs: [
			{ language: 'PHP', slug: 'php', bytes: 245000 },
			{ language: 'SQL', slug: 'sql', bytes: 64000 },
		],
	},
	{
		githubRepoId: 9001002,
		githubNodeId: 'R_kgDOSeed002',
		owner: 'vicentemferrer-demo',
		name: 'catalogo-norte-demo',
		fullName: 'vicentemferrer-demo/catalogo-norte-demo',
		description: 'Catálogo web rápido en Astro SSR y TypeScript.',
		htmlUrl: 'https://github.com/vicentemferrer-demo/catalogo-norte-demo',
		isPrivate: false,
		primaryLanguage: 'TypeScript',
		langs: [
			{ language: 'TypeScript', slug: 'typescript', bytes: 185000 },
			{ language: 'SQL', slug: 'sql', bytes: 28000 },
		],
	},
	{
		githubRepoId: 9001003,
		githubNodeId: 'R_kgDOSeed003',
		owner: 'vicentemferrer-demo',
		name: 'despacho-regional-api',
		fullName: 'vicentemferrer-demo/despacho-regional-api',
		description: 'API de seguimiento logístico en TypeScript y MySQL.',
		htmlUrl: 'https://github.com/vicentemferrer-demo/despacho-regional-api',
		isPrivate: false,
		primaryLanguage: 'TypeScript',
		langs: [{ language: 'TypeScript', slug: 'typescript', bytes: 132000 }],
	},
	{
		githubRepoId: 9001004,
		githubNodeId: 'R_kgDOSeed004',
		owner: 'vicentemferrer-demo',
		name: 'etl-planillas-interno',
		fullName: 'vicentemferrer-demo/etl-planillas-interno',
		description: 'Scripts internos de normalización de datos en Python.',
		htmlUrl: 'https://github.com/vicentemferrer-demo/etl-planillas-interno',
		isPrivate: true,
		primaryLanguage: 'Python',
		langs: [
			{ language: 'Python', slug: 'python', bytes: 96000 },
			{ language: 'SQL', slug: 'sql', bytes: 22000 },
		],
	},
];

const DEMO_PROJECTS = [
	{
		repoFullName: 'vicentemferrer-demo/coop-gestion-demo',
		sourceType: 'github',
		syncMode: 'manual_override',
		slug: 'sistema-gestion-cooperativa',
		title: 'Sistema de Gestión Cooperativa',
		tagline: 'Plataforma administrativa para socios, cobros mensuales y emisión de comprobantes.',
		category: 'Sistemas de Gestión',
		status: 'production',
		role: 'Arquitecto y Desarrollador Full-Stack',
		clientName: 'Cooperativa Vecinal El Roble (Demo)',
		contentMd: [
			'## El Problema',
			'La directiva llevaba registros mensuales en planillas separadas, generando diferencias de caja y demoras en atención presencial.',
			'',
			'## La Solución',
			'Se implementó un panel web claro con búsqueda instantánea por socio, registro de lecturas con un botón y resumen diario automático.',
			'',
			'## Decisiones Técnicas',
			'- Arquitectura **PHP + MySQL** con aislamiento estricto por periodo.',
			'- Interfaz de alto contraste pensada para uso diario por personal administrativo no técnico.',
			'- Exportación limpia de respaldos mensuales.',
		].join('\n'),
		highlights: [
			'Reducción del 80 % en errores de digitación mensual',
			'Cierre diario de caja en menos de 3 minutos',
			'Capacitación completa en una sesión práctica',
		],
		contributionMeta: null,
		testimonial: {
			quote: 'Ahora cualquier persona de la oficina puede registrar los pagos sin miedo a equivocarse.',
			author: 'Directiva Cooperativa (Demo)',
			role: 'Administración',
		},
		liveUrl: 'https://demo-cooperativa.example',
		repoUrl: 'https://github.com/ejemplo-privado/coop-gestion',
		showRepoLink: false,
		coverImagePath: '/demo/dashboard-cooperativa.svg',
		isPublished: true,
		isFeatured: true,
		displayOrder: 1,
		techSlugs: ['php', 'mysql'],
		oldSlugs: ['app-cooperativa-legacy'],
		media: [
			{
				filePath: '/demo/dashboard-cooperativa.svg',
				altText: 'Panel principal de métricas mensuales y recaudación',
				caption: 'Resumen operativo diario y evolución mensual',
				displayOrder: 1,
			},
			{
				filePath: '/demo/catalogo-comercial.svg',
				altText: 'Vista secundaria de reportes y listado de socios',
				caption: 'Listado de socios y filtros rápidos',
				displayOrder: 2,
			},
		],
	},
	{
		repoFullName: 'vicentemferrer-demo/catalogo-norte-demo',
		sourceType: 'github',
		syncMode: 'auto',
		slug: 'catalogo-comercial-norte',
		title: 'Catálogo Comercial Norte',
		tagline: 'Sitio web institucional y catálogo rápido con solicitud de cotizaciones en línea.',
		category: 'Sitios Web',
		status: 'production',
		role: 'Desarrollador Web Full-Stack',
		clientName: 'Distribuidora Valle Norte (Demo)',
		contentMd: [
			'## Contexto',
			'El negocio necesitaba mostrar su línea de productos desde el teléfono sin tiempos de carga lentos.',
			'',
			'## Resultado',
			'Catálogo renderizado en servidor con **Astro SSR + TypeScript**, filtros por enlace y formulario directo sin fricción.',
		].join('\n'),
		highlights: [
			'Carga instantánea en redes móviles',
			'Cero JavaScript en navegación pública',
		],
		contributionMeta: null,
		testimonial: null,
		liveUrl: 'https://demo-catalogo.example',
		repoUrl: 'https://github.com/vicentemferrer-demo/catalogo-norte-demo',
		showRepoLink: true,
		coverImagePath: '/demo/catalogo-comercial.svg',
		isPublished: true,
		isFeatured: true,
		displayOrder: 2,
		techSlugs: ['astro', 'typescript'],
		oldSlugs: [],
		media: [
			{
				filePath: '/demo/catalogo-comercial.svg',
				altText: 'Portada y grilla de productos del catálogo comercial',
				caption: 'Catálogo principal optimizado para móvil y escritorio',
				displayOrder: 1,
			},
		],
	},
	{
		repoFullName: null,
		sourceType: 'manual',
		syncMode: 'manual_override',
		slug: 'automatizador-boletas-pyme',
		title: 'Automatizador de Comprobantes Pyme',
		tagline: 'Flujo automatizado para consolidar planillas de ventas y emitir resúmenes listos para contabilidad.',
		category: 'Automatizaciones',
		status: 'completed',
		role: 'Consultor y Desarrollador',
		clientName: 'Comercializadora Sur (Demo)',
		contentMd: [
			'## Problema',
			'El equipo dedicaba cada viernes cuatro horas a cruzar archivos CSV de distintos puntos de venta.',
			'',
			'## Solución',
			'Servicio en **Node.js + MySQL** que valida formatos, detecta duplicados y genera un consolidado confiable en segundos.',
		].join('\n'),
		highlights: [
			'Ahorro de 16 horas administrativas al mes',
			'Validación automática de folios repetidos',
		],
		contributionMeta: null,
		testimonial: null,
		liveUrl: null,
		repoUrl: null,
		showRepoLink: false,
		coverImagePath: '/demo/dashboard-cooperativa.svg',
		isPublished: true,
		isFeatured: true,
		displayOrder: 3,
		techSlugs: ['nodejs', 'mysql'],
		oldSlugs: [],
		media: [],
	},
	{
		repoFullName: null,
		sourceType: 'contribution',
		syncMode: 'manual_override',
		slug: 'portal-biblioteca-abierta',
		title: 'Portal Biblioteca Abierta',
		tagline: 'Mejoras de accesibilidad, buscador y flujo de reservas en plataforma comunitaria de lectura.',
		category: 'Sitios Web',
		status: 'production',
		role: 'Colaborador Frontend y Accesibilidad',
		clientName: 'Red Comunitaria de Bibliotecas (Demo)',
		contentMd: [
			'## Contexto de Colaboración',
			'Proyecto de código abierto orientado a facilitar el préstamo vecinal de libros desde teléfonos básicos.',
			'',
			'## Impacto',
			'Se simplificó la navegación por teclado, se aumentó el contraste tipográfico y se redujo el peso de las páginas públicas.',
		].join('\n'),
		highlights: [
			'Cumplimiento WCAG AA en formularios y filtros',
			'Reducción del 45 % en pasos para reservar un ejemplar',
		],
		contributionMeta: {
			roleDetail: 'Rediseño accesible del catálogo y componente de ficha de préstamo',
			teamContext: 'Equipo multidisciplinario de 4 desarrolladores voluntarios.',
			summary: 'Lideré la refactorización de semántica HTML5, contraste y navegación móvil sin scripts.',
			contributions: [
				'Reemplazo de modales pesados por detalles nativos y foco visible claro',
				'Optimización de consultas de búsqueda por disponibilidad',
				'Documentación de guías de estilo para nuevos colaboradores',
			],
		},
		testimonial: null,
		liveUrl: 'https://demo-biblioteca.example',
		repoUrl: 'https://github.com/comunidad-ejemplo/biblioteca-abierta',
		showRepoLink: true,
		coverImagePath: '/demo/portal-biblioteca.svg',
		isPublished: true,
		isFeatured: false,
		displayOrder: 4,
		techSlugs: ['typescript', 'astro'],
		oldSlugs: [],
		media: [
			{
				filePath: '/demo/portal-biblioteca.svg',
				altText: 'Vista del buscador y reservas de Biblioteca Abierta',
				caption: 'Listado accesible de ejemplares disponibles',
				displayOrder: 1,
			},
		],
	},
	{
		repoFullName: 'vicentemferrer-demo/despacho-regional-api',
		sourceType: 'github',
		syncMode: 'auto',
		slug: 'api-despacho-regional',
		title: 'API de Despacho Regional',
		tagline: 'Servicio backend para trazabilidad de entregas y confirmación de rutas en tiempo real.',
		category: 'Automatizaciones',
		status: 'production',
		role: 'Desarrollador Backend',
		clientName: 'Transportes Cordillera (Demo)',
		contentMd: [
			'## Arquitectura',
			'API REST tipada con **TypeScript + Node.js + MySQL** con control estricto de estados de entrega y registro de auditoría.',
		].join('\n'),
		highlights: [
			'Trazabilidad completa de estados por envío',
			'Consultas parametrizadas con tiempo de respuesta bajo 40 ms',
		],
		contributionMeta: null,
		testimonial: null,
		liveUrl: null,
		repoUrl: 'https://github.com/vicentemferrer-demo/despacho-regional-api',
		showRepoLink: true,
		coverImagePath: null,
		isPublished: true,
		isFeatured: false,
		displayOrder: 5,
		techSlugs: ['typescript', 'nodejs', 'mysql'],
		oldSlugs: [],
		media: [],
	},
	{
		repoFullName: null,
		sourceType: 'manual',
		syncMode: 'manual_override',
		slug: 'borrador-interno-crm',
		title: 'Borrador Interno CRM (No publicado)',
		tagline: 'Proyecto en preparación para probar privacidad de borradores y ?preview=1.',
		category: 'Sistemas de Gestión',
		status: 'in_development',
		role: 'Desarrollador Full-Stack',
		clientName: 'Uso interno',
		contentMd: '## Borrador\nEste registro permanece oculto al público hasta su publicación.',
		highlights: ['Solo visible en vista previa administrativa'],
		contributionMeta: null,
		testimonial: null,
		liveUrl: null,
		repoUrl: null,
		showRepoLink: false,
		coverImagePath: null,
		isPublished: false,
		isFeatured: false,
		displayOrder: 99,
		techSlugs: ['typescript'],
		oldSlugs: [],
		media: [],
	},
];

async function runSeed() {
	const conn = await pool.getConnection();
	try {
		await conn.beginTransaction();

		for (const [key, value] of SITE_SETTINGS) {
			await conn.query(
				`INSERT INTO site_settings (setting_key, setting_value)
				VALUES (?, ?)
				ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
				[key, value],
			);
		}

		const techIdBySlug = new Map();
		for (const tech of TECHNOLOGIES) {
			await conn.query(
				`INSERT INTO technologies (name, slug, kind, icon_key, color_hex)
				VALUES (?, ?, ?, ?, ?)
				ON DUPLICATE KEY UPDATE
					name = VALUES(name),
					kind = VALUES(kind),
					icon_key = VALUES(icon_key),
					color_hex = VALUES(color_hex)`,
				[tech.name, tech.slug, tech.kind, tech.iconKey, tech.colorHex],
			);
			const [[techRow]] = await conn.query('SELECT id FROM technologies WHERE slug = ?', [
				tech.slug,
			]);
			techIdBySlug.set(tech.slug, Number(techRow.id));
		}

		await conn.query(
			`INSERT INTO github_installations (github_installation_id, account_login, account_type, is_active)
			VALUES (?, ?, 'User', TRUE)
			ON DUPLICATE KEY UPDATE
				account_login = VALUES(account_login),
				is_active = TRUE`,
			[88001001, 'vicentemferrer-demo'],
		);
		const [[instRow]] = await conn.query(
			'SELECT id FROM github_installations WHERE github_installation_id = ?',
			[88001001],
		);
		const installationId = Number(instRow.id);

		const repoIdByFullName = new Map();
		for (const repo of DEMO_REPOS) {
			await conn.query(
				`INSERT INTO github_repositories (
					github_repo_id, github_node_id, installation_id, owner, name, full_name,
					description, html_url, default_branch, is_private, is_archived, is_accessible,
					primary_language, include_in_language_stats, repo_pushed_at, last_synced_at
				)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'main', ?, FALSE, TRUE, ?, TRUE, NOW(), NOW())
				ON DUPLICATE KEY UPDATE
					description = VALUES(description),
					primary_language = VALUES(primary_language),
					is_archived = FALSE,
					is_accessible = TRUE,
					include_in_language_stats = TRUE,
					repo_pushed_at = NOW(),
					last_synced_at = NOW()`,
				[
					repo.githubRepoId,
					repo.githubNodeId,
					installationId,
					repo.owner,
					repo.name,
					repo.fullName,
					repo.description,
					repo.htmlUrl,
					repo.isPrivate,
					repo.primaryLanguage,
				],
			);

			const [[repoRow]] = await conn.query(
				'SELECT id FROM github_repositories WHERE full_name = ?',
				[repo.fullName],
			);
			const repositoryId = Number(repoRow.id);
			repoIdByFullName.set(repo.fullName, repositoryId);

			for (const lang of repo.langs) {
				const technologyId = techIdBySlug.get(lang.slug) ?? null;
				await conn.query(
					`INSERT INTO repository_languages (repository_id, technology_id, language, bytes, is_hidden)
					VALUES (?, ?, ?, ?, FALSE)
					ON DUPLICATE KEY UPDATE
						technology_id = VALUES(technology_id),
						bytes = VALUES(bytes),
						is_hidden = FALSE`,
					[repositoryId, technologyId, lang.language, lang.bytes],
				);
			}
		}

		for (const project of DEMO_PROJECTS) {
			const githubRepoId = project.repoFullName
				? (repoIdByFullName.get(project.repoFullName) ?? null)
				: null;

			await conn.query(
				`INSERT INTO projects (
					github_repository_id, source_type, sync_mode, slug, title, tagline,
					category, status, role, client_name, content_md, highlights_json,
					contribution_meta_json, testimonial_json, live_url, repo_url, show_repo_link,
					cover_image_path, is_published, is_featured, display_order, last_activity_at
				)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
				ON DUPLICATE KEY UPDATE
					github_repository_id = VALUES(github_repository_id),
					source_type = VALUES(source_type),
					sync_mode = VALUES(sync_mode),
					title = VALUES(title),
					tagline = VALUES(tagline),
					category = VALUES(category),
					status = VALUES(status),
					role = VALUES(role),
					client_name = VALUES(client_name),
					content_md = VALUES(content_md),
					highlights_json = VALUES(highlights_json),
					contribution_meta_json = VALUES(contribution_meta_json),
					testimonial_json = VALUES(testimonial_json),
					live_url = VALUES(live_url),
					repo_url = VALUES(repo_url),
					show_repo_link = VALUES(show_repo_link),
					cover_image_path = VALUES(cover_image_path),
					is_published = VALUES(is_published),
					is_featured = VALUES(is_featured),
					display_order = VALUES(display_order),
					last_activity_at = NOW()`,
				[
					githubRepoId,
					project.sourceType,
					project.syncMode,
					project.slug,
					project.title,
					project.tagline,
					project.category,
					project.status,
					project.role,
					project.clientName,
					project.contentMd,
					JSON.stringify(project.highlights),
					project.contributionMeta ? JSON.stringify(project.contributionMeta) : null,
					project.testimonial ? JSON.stringify(project.testimonial) : null,
					project.liveUrl,
					project.repoUrl,
					project.showRepoLink,
					project.coverImagePath,
					project.isPublished,
					project.isFeatured,
					project.displayOrder,
				],
			);

			const [[projRow]] = await conn.query('SELECT id FROM projects WHERE slug = ?', [
				project.slug,
			]);
			const projectId = Number(projRow.id);

			await conn.query('DELETE FROM project_technologies WHERE project_id = ?', [projectId]);
			for (const techSlug of project.techSlugs) {
				const technologyId = techIdBySlug.get(techSlug);
				if (technologyId) {
					await conn.query(
						`INSERT INTO project_technologies (project_id, technology_id, source)
						VALUES (?, ?, 'manual')`,
						[projectId, technologyId],
					);
				}
			}

			for (const oldSlug of project.oldSlugs) {
				await conn.query(
					`INSERT INTO project_slug_redirects (old_slug, project_id)
					VALUES (?, ?)
					ON DUPLICATE KEY UPDATE project_id = VALUES(project_id)`,
					[oldSlug, projectId],
				);
			}

			await conn.query('DELETE FROM project_media WHERE project_id = ?', [projectId]);
			for (const item of project.media) {
				await conn.query(
					`INSERT INTO project_media (project_id, file_path, alt_text, caption, display_order)
					VALUES (?, ?, ?, ?, ?)`,
					[projectId, item.filePath, item.altText, item.caption, item.displayOrder],
				);
			}
		}

		for (const link of SHORT_LINKS) {
			await conn.query(
				`INSERT INTO short_links (slug, kind, target_url, file_path, label, is_active)
				VALUES (?, ?, ?, ?, ?, TRUE)
				ON DUPLICATE KEY UPDATE
					kind = VALUES(kind),
					target_url = VALUES(target_url),
					label = VALUES(label),
					is_active = TRUE`,
				[link.slug, link.kind, link.targetUrl, link.filePath, link.label],
			);
		}

		await conn.commit();
		console.log('Seed de desarrollo completado con datos ficticios limpios.');
	} catch (error) {
		await conn.rollback();
		throw error;
	} finally {
		conn.release();
		await pool.end();
	}
}

runSeed().catch((error) => {
	console.error('Error ejecutando dev-seed.mjs:', error);
	process.exit(1);
});
