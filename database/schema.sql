-- ============================================================================
-- Portafolio Vicente Ferrer — Esquema Relacional Definitivo (v2.2 · 17 Tablas)
-- Compatible con MySQL 8.0+ (local Laragon MySQL 8.4.3, BD: portafolio)
-- y MariaDB 10.4+
-- ============================================================================

-- ============================================================================
-- 1. ADMINISTRACIÓN, SEGURIDAD Y CONFIGURACIÓN GLOBAL
-- ============================================================================

CREATE TABLE admin_users (
	id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
	email VARCHAR(190) NOT NULL UNIQUE,
	password_hash VARCHAR(255) NOT NULL,
	last_login_at DATETIME NULL,
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- Claves esperadas: contact_name, contact_title, contact_title_en,
-- contact_phone, contact_whatsapp, contact_email, contact_location,
-- contact_location_en, cv_file_path, cv_download_name, cv_sha256,
-- cv_updated_at, cv_file_path_en, cv_download_name_en, cv_sha256_en,
-- cv_updated_at_en
CREATE TABLE site_settings (
	setting_key VARCHAR(80) PRIMARY KEY,
	setting_value TEXT NULL,
	updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- Bloqueo persistente contra fuerza bruta en /login (Patch v2.1)
CREATE TABLE login_attempts (
	id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
	email VARCHAR(190) NOT NULL,
	ip_hash CHAR(64) NOT NULL,
	succeeded BOOLEAN NOT NULL DEFAULT FALSE,
	attempted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	INDEX idx_login_attempts_lookup (ip_hash, attempted_at),
	INDEX idx_login_attempts_email (email, attempted_at)
);

-- ============================================================================
-- 2. ESPEJO LOCAL DE GITHUB APP Y CATÁLOGO DE TECNOLOGÍAS
-- ============================================================================

CREATE TABLE github_installations (
	id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
	github_installation_id BIGINT UNSIGNED NOT NULL UNIQUE,
	account_login VARCHAR(100) NOT NULL UNIQUE,
	account_type ENUM('User', 'Organization') NOT NULL,
	is_active BOOLEAN NOT NULL DEFAULT TRUE,
	last_synced_at DATETIME NULL,
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE technologies (
	id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
	name VARCHAR(80) NOT NULL UNIQUE,
	slug VARCHAR(80) NOT NULL UNIQUE,
	kind ENUM('language', 'framework', 'database', 'tool', 'platform') NOT NULL DEFAULT 'tool',
	icon_key VARCHAR(80) NULL,
	color_hex VARCHAR(7) NULL
);

CREATE TABLE github_repositories (
	id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
	github_repo_id BIGINT UNSIGNED NOT NULL UNIQUE,
	github_node_id VARCHAR(120) NULL,
	installation_id BIGINT UNSIGNED NOT NULL,
	owner VARCHAR(100) NOT NULL,
	name VARCHAR(150) NOT NULL,
	full_name VARCHAR(255) NOT NULL UNIQUE,
	description TEXT NULL,
	homepage_url VARCHAR(500) NULL,
	html_url VARCHAR(500) NOT NULL,
	default_branch VARCHAR(100) NOT NULL DEFAULT 'main',
	is_private BOOLEAN NOT NULL DEFAULT TRUE,
	is_archived BOOLEAN NOT NULL DEFAULT FALSE,
	is_accessible BOOLEAN NOT NULL DEFAULT TRUE,
	primary_language VARCHAR(80) NULL,
	latest_version VARCHAR(50) NULL,
	has_portfolio_doc BOOLEAN NOT NULL DEFAULT FALSE,
	portfolio_doc_path VARCHAR(255) NULL,
	portfolio_doc_sha VARCHAR(40) NULL,
	include_in_language_stats BOOLEAN NOT NULL DEFAULT FALSE,
	repo_created_at DATETIME NULL,
	repo_pushed_at DATETIME NULL,
	last_synced_at DATETIME NULL,
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT fk_gh_repos_installation
		FOREIGN KEY (installation_id) REFERENCES github_installations(id)
		ON DELETE CASCADE,
	INDEX idx_gh_repos_stats (include_in_language_stats, is_archived, is_accessible),
	INDEX idx_gh_repos_pushed (repo_pushed_at)
);

CREATE TABLE repository_languages (
	id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
	repository_id BIGINT UNSIGNED NOT NULL,
	technology_id BIGINT UNSIGNED NULL,
	language VARCHAR(80) NOT NULL,
	bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
	is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
	UNIQUE KEY uq_repo_language (repository_id, language),
	CONSTRAINT fk_repo_langs_repo
		FOREIGN KEY (repository_id) REFERENCES github_repositories(id)
		ON DELETE CASCADE,
	CONSTRAINT fk_repo_langs_technology
		FOREIGN KEY (technology_id) REFERENCES technologies(id)
		ON DELETE SET NULL,
	INDEX idx_repo_langs_language (language),
	INDEX idx_repo_langs_tech (technology_id)
);

-- ============================================================================
-- 3. PROYECTOS PÚBLICOS, REDIRECCIONES DE SLUG Y GALERÍA
-- ============================================================================

CREATE TABLE projects (
	id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
	github_repository_id BIGINT UNSIGNED NULL UNIQUE,
	source_type ENUM('github', 'contribution', 'manual') NOT NULL DEFAULT 'github',
	sync_mode ENUM('auto', 'manual_override') NOT NULL DEFAULT 'auto',
	slug VARCHAR(160) NOT NULL UNIQUE,
	title VARCHAR(180) NOT NULL,
	tagline VARCHAR(300) NOT NULL,
	category VARCHAR(80) NOT NULL,
	status ENUM('production', 'in_development', 'completed', 'archived') NOT NULL DEFAULT 'production',
	role VARCHAR(120) NOT NULL,
	client_name VARCHAR(150) NULL,
	content_md MEDIUMTEXT NOT NULL,
	highlights_json JSON NULL,
	contribution_meta_json JSON NULL,
	testimonial_json JSON NULL,
	live_url VARCHAR(500) NULL,
	repo_url VARCHAR(500) NULL,
	show_repo_link BOOLEAN NOT NULL DEFAULT FALSE,
	cover_image_path VARCHAR(500) NULL,
	cover_source_repo_path VARCHAR(255) NULL,
	cover_source_blob_sha VARCHAR(40) NULL,
	is_published BOOLEAN NOT NULL DEFAULT FALSE,
	is_featured BOOLEAN NOT NULL DEFAULT FALSE,
	display_order INT NOT NULL DEFAULT 100,
	last_activity_at DATETIME NULL,
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT fk_projects_gh_repo
		FOREIGN KEY (github_repository_id) REFERENCES github_repositories(id)
		ON DELETE SET NULL,
	INDEX idx_projects_public (is_published, is_featured, display_order),
	INDEX idx_projects_category (is_published, category)
);

CREATE TABLE project_slug_redirects (
	id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
	old_slug VARCHAR(160) NOT NULL UNIQUE,
	project_id BIGINT UNSIGNED NOT NULL,
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT fk_slug_redirects_project
		FOREIGN KEY (project_id) REFERENCES projects(id)
		ON DELETE CASCADE,
	INDEX idx_slug_redirects_project (project_id)
);

CREATE TABLE project_technologies (
	project_id BIGINT UNSIGNED NOT NULL,
	technology_id BIGINT UNSIGNED NOT NULL,
	source ENUM('portfolio_doc', 'github_topic', 'manual') NOT NULL DEFAULT 'portfolio_doc',
	PRIMARY KEY (project_id, technology_id),
	CONSTRAINT fk_proj_tech_project
		FOREIGN KEY (project_id) REFERENCES projects(id)
		ON DELETE CASCADE,
	CONSTRAINT fk_proj_tech_technology
		FOREIGN KEY (technology_id) REFERENCES technologies(id)
		ON DELETE CASCADE
);

CREATE TABLE project_media (
	id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
	project_id BIGINT UNSIGNED NOT NULL,
	file_path VARCHAR(500) NOT NULL,
	alt_text VARCHAR(255) NOT NULL,
	caption VARCHAR(255) NULL,
	source_repo_path VARCHAR(255) NULL,
	source_blob_sha VARCHAR(40) NULL,
	display_order INT NOT NULL DEFAULT 0,
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT fk_proj_media_project
		FOREIGN KEY (project_id) REFERENCES projects(id)
		ON DELETE CASCADE,
	INDEX idx_proj_media_order (project_id, display_order)
);

-- ============================================================================
-- 4. AUDITORÍA DE SINCRONIZACIONES, RUTAS CORTAS Y CONSULTAS ON-SITE
-- ============================================================================

CREATE TABLE sync_logs (
	id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
	scope ENUM('all', 'installation', 'repository') NOT NULL DEFAULT 'all',
	installation_id BIGINT UNSIGNED NULL,
	repository_id BIGINT UNSIGNED NULL,
	triggered_by_user_id BIGINT UNSIGNED NULL,
	status ENUM('running', 'success', 'partial', 'failed') NOT NULL DEFAULT 'running',
	repos_scanned INT UNSIGNED NOT NULL DEFAULT 0,
	projects_updated INT UNSIGNED NOT NULL DEFAULT 0,
	rate_limit_remaining INT UNSIGNED NULL,
	error_message TEXT NULL,
	started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	finished_at DATETIME NULL,
	CONSTRAINT fk_sync_logs_installation
		FOREIGN KEY (installation_id) REFERENCES github_installations(id)
		ON DELETE SET NULL,
	CONSTRAINT fk_sync_logs_repository
		FOREIGN KEY (repository_id) REFERENCES github_repositories(id)
		ON DELETE SET NULL,
	CONSTRAINT fk_sync_logs_user
		FOREIGN KEY (triggered_by_user_id) REFERENCES admin_users(id)
		ON DELETE SET NULL,
	INDEX idx_sync_logs_status_date (status, started_at)
);

CREATE TABLE short_links (
	id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
	slug VARCHAR(100) NOT NULL UNIQUE,
	kind ENUM('redirect', 'file', 'vcard', 'contact_card') NOT NULL DEFAULT 'redirect',
	target_url VARCHAR(500) NULL,
	file_path VARCHAR(500) NULL,
	label VARCHAR(120) NOT NULL,
	clicks INT UNSIGNED NOT NULL DEFAULT 0,
	is_active BOOLEAN NOT NULL DEFAULT TRUE,
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE contact_inquiries (
	id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
	name VARCHAR(120) NOT NULL,
	contact_info VARCHAR(190) NOT NULL,
	contact_channel ENUM('whatsapp', 'phone', 'email', 'other') NOT NULL DEFAULT 'whatsapp',
	locale VARCHAR(10) NOT NULL DEFAULT 'es',
	project_types_json JSON NULL,
	message TEXT NOT NULL,
	status ENUM('new', 'replied', 'quoted', 'archived') NOT NULL DEFAULT 'new',
	admin_notes TEXT NULL,
	ip_hash CHAR(64) NULL,
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	INDEX idx_inquiries_status_date (status, created_at)
);

-- ============================================================================
-- 5. INTERNACIONALIZACIÓN (OVERLAY ADITIVO ES/EN · v2.2)
-- ============================================================================

CREATE TABLE project_translations (
	project_id BIGINT UNSIGNED NOT NULL,
	locale VARCHAR(10) NOT NULL,
	sync_mode ENUM('auto', 'manual_override') NOT NULL DEFAULT 'auto',
	title VARCHAR(180) NULL,
	tagline VARCHAR(300) NULL,
	category VARCHAR(80) NULL,
	role VARCHAR(120) NULL,
	content_md MEDIUMTEXT NULL,
	highlights_json JSON NULL,
	contribution_meta_json JSON NULL,
	testimonial_json JSON NULL,
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	PRIMARY KEY (project_id, locale),
	CONSTRAINT fk_proj_translations_project
		FOREIGN KEY (project_id) REFERENCES projects(id)
		ON DELETE CASCADE,
	INDEX idx_proj_translations_locale_category (locale, category)
);

CREATE TABLE project_media_translations (
	media_id BIGINT UNSIGNED NOT NULL,
	locale VARCHAR(10) NOT NULL,
	alt_text VARCHAR(255) NOT NULL,
	caption VARCHAR(255) NULL,
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	PRIMARY KEY (media_id, locale),
	CONSTRAINT fk_proj_media_translations_media
		FOREIGN KEY (media_id) REFERENCES project_media(id)
		ON DELETE CASCADE
);

CREATE TABLE repository_portfolio_docs (
	repository_id BIGINT UNSIGNED NOT NULL,
	locale VARCHAR(10) NOT NULL,
	doc_path VARCHAR(255) NOT NULL,
	doc_sha VARCHAR(40) NULL,
	updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	PRIMARY KEY (repository_id, locale),
	CONSTRAINT fk_repo_portfolio_docs_repo
		FOREIGN KEY (repository_id) REFERENCES github_repositories(id)
		ON DELETE CASCADE
);
