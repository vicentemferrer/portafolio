-- ============================================================================
-- Migración 002 — Soporte bilingüe modular (i18n Overlay ES/EN)
-- Idempotente y aditiva; compatible con MySQL 8.0+ y MariaDB 10.4+
-- ============================================================================

CREATE TABLE IF NOT EXISTS project_translations (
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

CREATE TABLE IF NOT EXISTS project_media_translations (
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

CREATE TABLE IF NOT EXISTS repository_portfolio_docs (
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

-- Añade la columna locale a contact_inquiries (sin consultar information_schema).
ALTER TABLE contact_inquiries
	ADD COLUMN locale VARCHAR(10) NOT NULL DEFAULT 'es' AFTER contact_channel;

-- Pobla repository_portfolio_docs con documentos maestro 'es' ya existentes.
INSERT IGNORE INTO repository_portfolio_docs (repository_id, locale, doc_path, doc_sha)
SELECT id, 'es', portfolio_doc_path, portfolio_doc_sha
FROM github_repositories
WHERE has_portfolio_doc = TRUE
	AND portfolio_doc_path IS NOT NULL
	AND portfolio_doc_path <> '';
