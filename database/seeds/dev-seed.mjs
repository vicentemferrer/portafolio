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

// Bootstrap mínimo limpio (solo configuración base, enlaces estructurales y catálogo de tecnologías).
const SITE_SETTINGS = [
	['contact_name', 'Vicente Ferrer'],
	['contact_title', 'Ingeniero en Desarrollo de Software · Full-Stack'],
	['contact_title_en', 'Software Engineer · Full-Stack Developer'],
	['contact_phone', '+56 9 0000 0000'],
	['contact_whatsapp', '56900000000'],
	['contact_email', 'hola@vicenteferrer.example'],
	['contact_location', 'Ancud, Chile · Remoto y presencial'],
	['contact_location_en', 'Ancud, Chile · Remote & On-site'],
	['cv_download_name', 'CV-Vicente-Ferrer.pdf'],
	['cv_download_name_en', 'CV-Vicente-Ferrer-EN.pdf'],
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
		targetUrl: 'https://www.linkedin.com/in/vicentemferrer/',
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
	{ name: 'TypeScript', slug: 'typescript', kind: 'language', iconKey: 'typescript', colorHex: '#3178C6' },
	{ name: 'JavaScript', slug: 'javascript', kind: 'language', iconKey: 'javascript', colorHex: '#F7DF1E' },
	{ name: 'PHP', slug: 'php', kind: 'language', iconKey: 'php', colorHex: '#777BB4' },
	{ name: 'C#', slug: 'csharp', kind: 'language', iconKey: 'csharp', colorHex: '#512BD4' },
	{ name: 'Python', slug: 'python', kind: 'language', iconKey: 'python', colorHex: '#3776AB' },
	{ name: 'Astro', slug: 'astro', kind: 'framework', iconKey: 'astro', colorHex: '#FF5D01' },
	{ name: 'React', slug: 'react', kind: 'framework', iconKey: 'react', colorHex: '#61DAFB' },
	{ name: 'Next.js', slug: 'nextjs', kind: 'framework', iconKey: 'nextjs', colorHex: '#F1F5F9' },
	{ name: 'Node.js', slug: 'nodejs', kind: 'platform', iconKey: 'nodejs', colorHex: '#339933' },
	{ name: 'SQL', slug: 'sql', kind: 'database', iconKey: 'database', colorHex: '#E38C00' },
	{ name: 'MySQL', slug: 'mysql', kind: 'database', iconKey: 'mysql', colorHex: '#4479A1' },
	{ name: 'PostgreSQL', slug: 'postgresql', kind: 'database', iconKey: 'postgresql', colorHex: '#4169E1' },
	{ name: 'MongoDB', slug: 'mongodb', kind: 'database', iconKey: 'mongodb', colorHex: '#47A248' },
];

async function runSeed() {
	const conn = await pool.getConnection();

	try {
		await conn.beginTransaction();

		for (const [key, value] of SITE_SETTINGS) {
			await conn.query(
				`INSERT INTO site_settings (setting_key, setting_value)
				VALUES (?, ?)
				ON DUPLICATE KEY UPDATE setting_value = COALESCE(NULLIF(setting_value, ''), VALUES(setting_value))`,
				[key, value],
			);
		}

		for (const tech of TECHNOLOGIES) {
			await conn.query(
				`INSERT INTO technologies (name, slug, kind, icon_key, color_hex)
				VALUES (?, ?, ?, ?, ?)
				ON DUPLICATE KEY UPDATE
					kind = VALUES(kind),
					icon_key = VALUES(icon_key),
					color_hex = VALUES(color_hex)`,
				[tech.name, tech.slug, tech.kind, tech.iconKey, tech.colorHex],
			);
		}

		for (const link of SHORT_LINKS) {
			await conn.query(
				`INSERT IGNORE INTO short_links (slug, kind, target_url, file_path, label, is_active)
				VALUES (?, ?, ?, ?, ?, TRUE)`,
				[link.slug, link.kind, link.targetUrl, link.filePath, link.label],
			);
		}

		await conn.commit();
		console.log('Bootstrap limpio completado (sin proyectos ni repositorios ficticios).');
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
