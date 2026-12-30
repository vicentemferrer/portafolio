# Modelo de Datos y Reglas SQL

[← Índice Docs](./README.md) · [Arquitectura](../ARCHITECTURE.md) · [Seguridad y Sync](./SECURITY_AND_SYNC.md)

---

## Índice

- [1. Entorno de Base de Datos](#1-entorno-de-base-de-datos)
- [2. Diagrama Entidad-Relación (14 Tablas)](#2-diagrama-entidad-relación-14-tablas)
- [3. Diccionario por Dominio Funcional](#3-diccionario-por-dominio-funcional)
- [4. Parches y Reglas SQL Obligatorias (v2.1)](#4-parches-y-reglas-sql-obligatorias-v21)
- [5. Convenciones de Repositorios y Seeds](#5-convenciones-de-repositorios-y-seeds)

---

## 1. Entorno de Base de Datos

| Entorno | Motor | Base de Datos | Notas |
| :--- | :--- | :--- | :--- |
| **Desarrollo local** | MySQL `8.4.3` (Laragon) | `portafolio` | Montada localmente; conexión vía `mysql2/promise` desde `.env`. |
| **Producción** | MySQL `8.0+` / MariaDB `10.4+` | Configurable vía `.env` | Requiere soporte CTE (`WITH`), funciones ventana (`OVER ()`) y `GET_LOCK`. |

---

## 2. Diagrama Entidad-Relación (17 Tablas)

> **Extensión v2.2 (`database/migrations/002_i18n.sql`):** Se añaden 3 tablas overlay aditivas (`project_translations`, `project_media_translations`, `repository_portfolio_docs`) y la columna `contact_inquiries.locale VARCHAR(10) NOT NULL DEFAULT 'es'`, preservando intactas las columnas base en español.

```mermaid
erDiagram
	admin_users ||--o{ sync_logs : "triggers"
	github_installations ||--o{ github_repositories : "owns"
	github_installations ||--o{ sync_logs : "scoped_to"
	github_repositories ||--o{ repository_languages : "has"
	github_repositories ||--o| projects : "maps_to"
	github_repositories ||--o{ sync_logs : "scoped_to"
	technologies ||--o{ repository_languages : "categorizes"
	technologies ||--o{ project_technologies : "tagged_in"
	projects ||--o{ project_technologies : "uses"
	projects ||--o{ project_slug_redirects : "redirects_from"
	projects ||--o{ project_media : "has_gallery"

	admin_users {
		bigint id PK
		varchar email UK
		varchar password_hash
		datetime last_login_at
	}
	login_attempts {
		bigint id PK
		varchar email
		char ip_hash
		boolean succeeded
		datetime attempted_at
	}
	site_settings {
		varchar setting_key PK
		text setting_value
		datetime updated_at
	}
	github_installations {
		bigint id PK
		bigint github_installation_id UK
		varchar account_login UK
		enum account_type
		boolean is_active
	}
	technologies {
		bigint id PK
		varchar name UK
		varchar slug UK
		enum kind
		varchar color_hex
	}
	github_repositories {
		bigint id PK
		bigint github_repo_id UK
		bigint installation_id FK
		varchar full_name UK
		boolean has_portfolio_doc
		varchar portfolio_doc_sha
		boolean include_in_language_stats
	}
	repository_languages {
		bigint id PK
		bigint repository_id FK
		bigint technology_id FK
		varchar language
		bigint bytes
		boolean is_hidden
	}
	projects {
		bigint id PK
		bigint github_repository_id FK
		enum source_type
		enum sync_mode
		varchar slug UK
		varchar title
		varchar category
		enum status
		boolean show_repo_link
		boolean is_published
		boolean is_featured
		int display_order
	}
	project_slug_redirects {
		bigint id PK
		varchar old_slug UK
		bigint project_id FK
	}
	project_technologies {
		bigint project_id PK
		bigint technology_id PK
		enum source
	}
	project_media {
		bigint id PK
		bigint project_id FK
		varchar file_path
		varchar alt_text
		varchar source_blob_sha
		int display_order
	}
	sync_logs {
		bigint id PK
		enum scope
		enum status
		int repos_scanned
		int projects_updated
		int rate_limit_remaining
	}
	short_links {
		bigint id PK
		varchar slug UK
		enum kind
		varchar target_url
		varchar file_path
		int clicks
		boolean is_active
	}
	contact_inquiries {
		bigint id PK
		varchar name
		varchar contact_info
		enum contact_channel
		json project_types_json
		enum status
		char ip_hash
	}
```

---

## 3. Diccionario por Dominio Funcional

### A. Administración, Seguridad y Configuración
1. **`admin_users`**: Cuentas administrativas (creadas únicamente vía CLI `create-admin.mjs`, hash `bcryptjs` coste `12`).
2. **`login_attempts`** *(Patch v2.1)*: Registro persistente de intentos de login por `ip_hash` y `email` para bloqueo tras 5 fallos.
3. **`site_settings`**: Clave-valor para identidad y CV (`contact_name`, `contact_title`, `contact_phone`, `contact_whatsapp`, `contact_email`, `contact_location`, `cv_file_path`, `cv_download_name`, `cv_sha256`, `cv_updated_at`).

### B. Espejo Local de GitHub y Catálogo Tecnológico
4. **`github_installations`**: Instalaciones de la GitHub App (`User` u `Organization`).
5. **`technologies`**: Catálogo normalizado (`language`, `framework`, `database`, `tool`, `platform`) con `slug`, `icon_key` y `color_hex`.
6. **`github_repositories`**: Espejo de repositorios con `github_node_id`, `portfolio_doc_sha`, `is_accessible`, `is_archived` e `include_in_language_stats`.
7. **`repository_languages`**: Bytes por lenguaje y repositorio con bandera `is_hidden` para excluir ruido de estadísticas públicas.

### C. Proyectos Públicos, Redirecciones y Galería
8. **`projects`**: Proyectos unificados (`github`, `contribution`, `manual`), `sync_mode` (`auto` vs `manual_override`), `show_repo_link`, `is_published`, `is_featured`, `display_order`, `content_md` y bloques JSON (`highlights_json`, `contribution_meta_json`, `testimonial_json`).
9. **`project_slug_redirects`**: Mapa `old_slug -> project_id` para responder `301` al renombrar slugs sin romper enlaces compartidos.
10. **`project_technologies`**: Relación N:M indicando procedencia (`portfolio_doc`, `github_topic`, `manual`).
11. **`project_media`**: Galería WebP ordenada con `source_blob_sha` para descarga incremental.

### D. Auditoría, Rutas Cortas y Consultas On-Site
12. **`sync_logs`**: Trazabilidad de ejecuciones (`all`, `installation`, `repository`), estado (`running`, `success`, `partial`, `failed`), métricas y `rate_limit_remaining`.
13. **`short_links`**: Enlaces cortos `/go/*` (`redirect`, `file`, `vcard`, `contact_card`) con contador `clicks`.
14. **`contact_inquiries`**: Consultas recibidas desde `/` y `/cotizar` con `name`, `contact_channel`, `contact_info`, `project_types_json`, `status`, `admin_notes` e `ip_hash`.

---

## 4. Parches y Reglas SQL Obligatorias (v2.1)

### 4.1 Tabla `login_attempts` (Bloqueo de Fuerza Bruta Persistente)

```sql
CREATE TABLE login_attempts (
	id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
	email VARCHAR(190) NOT NULL,
	ip_hash CHAR(64) NOT NULL,
	succeeded BOOLEAN NOT NULL DEFAULT FALSE,
	attempted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	INDEX idx_login_attempts_lookup (ip_hash, attempted_at),
	INDEX idx_login_attempts_email (email, attempted_at)
);
```

### 4.2 Transacción Anti-Bucles para Cambio de `slug`

Antes de iniciar la transacción en `src/server/repositories/projects.repo.ts`:
1. Si `newSlug === oldSlug`, retornar inmediatamente (no-op).
2. Validar que `newSlug` no exista en `projects` ni en `project_slug_redirects` perteneciente a **otro** `project_id`.
3. Ejecutar en transacción con `ROLLBACK` explícito ante error:

```sql
START TRANSACTION;

DELETE FROM project_slug_redirects
WHERE old_slug = :new_slug
	AND project_id = :project_id;

INSERT INTO project_slug_redirects (old_slug, project_id)
VALUES (:old_slug, :project_id)
ON DUPLICATE KEY UPDATE project_id = VALUES(project_id);

UPDATE projects
SET slug = :new_slug
WHERE id = :project_id;

COMMIT;
```

### 4.3 CTE Normalizada de Estadísticas de Lenguajes (`/sobre-mi`)

Previene filas duplicadas cuando `technology_id IS NULL`, evita división por cero con `NULLIF` y entrega `published_projects_count` para condicionar enlaces:

```sql
WITH normalized_langs AS (
	SELECT
		COALESCE(t.slug, LOWER(rl.language)) AS group_key,
		COALESCE(t.name, rl.language) AS display_name,
		t.id AS technology_id,
		t.slug AS tech_slug,
		t.color_hex,
		rl.repository_id,
		rl.bytes,
		r.repo_pushed_at
	FROM repository_languages rl
	JOIN github_repositories r ON r.id = rl.repository_id
	LEFT JOIN technologies t ON t.id = rl.technology_id
	WHERE r.include_in_language_stats = TRUE
		AND r.is_archived = FALSE
		AND r.is_accessible = TRUE
		AND rl.is_hidden = FALSE
		AND rl.bytes > 0
),
lang_stats AS (
	SELECT
		group_key,
		MAX(display_name) AS language,
		MAX(technology_id) AS technology_id,
		MAX(tech_slug) AS tech_slug,
		MAX(color_hex) AS color_hex,
		COUNT(DISTINCT repository_id) AS repos_count,
		SUM(bytes) AS total_bytes,
		MAX(repo_pushed_at) AS last_used_at
	FROM normalized_langs
	GROUP BY group_key
),
published_counts AS (
	SELECT
		pt.technology_id,
		COUNT(DISTINCT p.id) AS published_projects_count
	FROM project_technologies pt
	JOIN projects p ON p.id = pt.project_id
	WHERE p.is_published = TRUE
	GROUP BY pt.technology_id
)
SELECT
	ls.language,
	ls.tech_slug,
	ls.color_hex,
	ls.repos_count,
	ls.total_bytes,
	COALESCE(
		ROUND(ls.total_bytes * 100.0 / NULLIF(SUM(ls.total_bytes) OVER (), 0), 1),
		0.0
	) AS bytes_pct,
	ls.last_used_at,
	COALESCE(pc.published_projects_count, 0) AS published_projects_count
FROM lang_stats ls
LEFT JOIN published_counts pc ON pc.technology_id = ls.technology_id
ORDER BY ls.repos_count DESC, ls.total_bytes DESC;
```

---

## 5. Convenciones de Repositorios y Seeds

- **Acceso encapsulado:** Toda consulta SQL vive en `src/server/repositories/*.repo.ts` utilizando consultas parametrizadas (`mysql2/promise`). Prohibido ejecutar SQL directo desde componentes `.astro`.
- **Seeds limpios (Override v2.1):** Los scripts de seed (`database/seeds/dev-seed.mjs`) usan datos ficticios limpios; nunca copiar nombres reales de clientes ni proyectos duplicados ilustrativos de los mockups.
