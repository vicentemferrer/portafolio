# Changelog

[← README](./README.md) · [Arquitectura](./ARCHITECTURE.md) · [Hoja de Ruta](./docs/ROADMAP.md)

---

Todos los cambios relevantes de este proyecto se documentan en este archivo.  
El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el versionado adhiere a [Semantic Versioning](https://semver.org/lang/es/).

---

## [Unreleased]

### Mejorado — Identidad Visual VF, SEO y Cierre de Producción
- **Rutas del sistema `/go/*` y alias internos (`src/server/security.ts`, `src/server/repositories/short-links.repo.ts`, `src/pages/go/*`, `src/pages/dashboard/settings.astro`, `tests/phase3.contact-media-go.test.ts`):** Auto-aprovisionamiento idempotente de `/go/cv`, `/go/contacto` y `/go/tarjeta` en `short_links` (visible en `/dashboard/settings` incluso en bases limpias de producción), aplicación real del estado `Activo`/`Inactivo` al servir esas rutas, enlaces clicables en la tabla y soporte de alias personalizados hacia rutas internas seguras (por ejemplo `/go/mi-cv` → `/go/cv`).
- **Parches de seguridad en dependencias (`package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`):** Actualizado `mysql2` a `3.26.6` (resolviendo 5 avisos de seguridad, 2 de severidad alta) y forzado `css-what >= 8.1.0` vía `pnpm-workspace.yaml` (resolviendo 3 CVE moderados en la cadena de `svgo`/`astro-icon`), dejando `pnpm audit` en 0 vulnerabilidades.
- **Hashing portable sin `node-gyp` (`package.json`, `src/server/auth.ts`, `database/seeds/create-admin.mjs`, `tests/phase4.admin-security.test.ts`):** Reemplazada la dependencia nativa `argon2` por `bcryptjs` (coste `12`, JS puro con validación explícita de límite de 72 bytes UTF-8), eliminando `node-gyp-build` y fallos de compilación en entornos con Python 3.6 (como CloudLinux 8 / Hostinger hPanel) y manteniendo `engines.node` en `>=22.23.4`.
- **Endurecimiento adversarial (`src/server/middleware-logic.ts`, `src/pages/login.astro`, `tests/phase4.admin-security.test.ts`, `tests/e2e.standalone-http.test.ts`):** Normalización de barras finales y mayúsculas en guardias de `/api/contacto`, `/login`, `/logout` y `/dashboard/*`, rechazo `405` para verbos HTTP no permitidos, rechazo `415`/`400` ante `Content-Type` distinto a formularios (evitando errores `500`), y nuevas pruebas unitarias y E2E de regresión.
- **Consistencia `/dashboard/*` en frontend y toasts 4–5 s (`public/admin-actions.js`, `components.css`, `admin.css`, `/dashboard/projects`, `/dashboard/technologies`, `/dashboard/inquiries`, `/dashboard/settings`, `/dashboard/github`):** Unificada la mejora progresiva en el panel administrativo (CSP `script-src 'self'`, 0 KB JS en sitio público) vía `Accept: application/json` para ejecutar toggles, orden, notas, enlaces `/go/*`, tecnologías, subida de CV y GitHub Sync sin cambiar la URL ni perder el contexto; calibrada la animación de `.toast-pill` a `4s` (`5s` para errores).
- **Opt-in de métricas GitHub (`database/schema.sql`, `src/server/repositories/github.repo.ts`, `tests/phase5.github-sync.test.ts`):** `include_in_language_stats` pasa a `DEFAULT FALSE` al sincronizar repositorios nuevos desde GitHub, preservando intactas las inclusiones elegidas manualmente.
- **Refinamientos UX públicos (`PublicLayout.astro`, `src/pages/proyectos/[slug].astro`, `QuickContactForm.astro`, `cotizar.astro`):** Enlace `Proyectos` del menú directo al catálogo `/proyectos`, banner horizontal de conversión al pie de cada caso de estudio (desktop y móvil) y guía clara de formato en el campo de contacto.
- **Página `/gracias`, validación Zero-JS y PRG sin query strings (`src/pages/gracias.astro`, `src/server/contact-flash.ts`, `src/pages/api/contacto.ts`, `cotizar.astro`, `QuickContactForm.astro`, `components.css`, `robots.txt.ts`):** Añadida la vista de confirmación `/gracias` (`te contactaré a la brevedad` + enlaces a `/` y `/proyectos`) como destino tras envíos exitosos; incorporada validación HTML5/CSS (`:user-invalid`, `.is-invalid`, mensajes inline por campo) y cookie flash `HttpOnly` firmada HMAC-SHA256 para preservar datos y errores sin ensuciar la URL.
- **Identidad visual VF (`src/styles/tokens.css`, `base.css`, `components.css`, `admin.css`, `public/favicon.*`, `BrandLogo.astro`, `public/demo/*.svg`):** Migrada la paleta oscura global a los colores exactos del isotipo de marca (`#081B29`, `#0E2A3F`, `#143752`, `#18C0A2`, `#FF453E`) validados con contraste WCAG AA/AAA; reemplazado `favicon.svg` + `favicon.ico` por versión transparente del logo VF; integrado `<BrandLogo />` en navbar, footer, `/sobre-mi` y `/go/tarjeta`; actualizados los 3 SVG fallback en `public/demo/`.
- **Simetría `/go/tarjeta`, cabecera de `/proyectos` y acoplamiento público (`src/pages/go/tarjeta.astro`, `src/pages/proyectos/index.astro`, `components.css`, `index.astro`, `sobre-mi.astro`, `cotizar.astro`):** Centrado `.eyebrow` y estandarizada la jerarquía visual de `/go/tarjeta` (`.tarjeta-header`), alineada la cabecera de `/proyectos` al estilo editorial izquierdo del resto de vistas públicas (`.section-block`), igualadas alturas en `.bio-grid` y `.process-steps` (4 → 2 → 1) y equilibrada la grilla de opciones en `/cotizar`.
- **Salida a producción y SEO (`package.json`, `src/pages/robots.txt.ts`, `sitemap.xml.ts`, `health.ts`, `public/og-default.png`, `PublicLayout.astro`, `tests/e2e.standalone-http.test.ts`):** Añadido script `"start"`, endpoints `/robots.txt`, `/sitemap.xml` dinámico y `/health` (`200`/`503`), imagen social por defecto `1200×630` + meta etiquetas `twitter:card`, y verificaciones E2E correspondientes.
- **Sincronización documental (`README.md`, `ARCHITECTURE.md`, `AGENTS.md`, `docs/*`):** Actualizadas todas las referencias de rutas administrativas a `/login`, `/logout` y `/dashboard/*` y documentada la nueva paleta Identidad VF.

### Mejorado — Refinamiento Post-Hitos (Componentes Clave, `astro-icon`, Paginación y Limpieza)
- **Endurecimiento Reverse Proxy TLS, Origin Dinámico y Suite E2E HTTP (`astro.config.mjs`, `src/server/auth.ts`, `middleware-logic.ts`, `tests/phase4.admin-security.test.ts`, `tests/e2e.standalone-http.test.ts`):** Delegado `security.checkOrigin` de Astro 7 a validación dinámica en runtime (`verifySameOrigin()` con `SITE_URL`, `Host`, `x-forwarded-proto` y `sec-fetch-site`, cubriendo también `POST /api/contacto`); añadida suite E2E HTTP real contra `dist/server/entry.mjs` cubriendo vistas públicas Zero-JS, cabeceras OWASP, `/login` → `/dashboard/*` → `/logout`, CRUD de proyectos + redirección `301`, subida/entrega WebP `/media/*` + `og:image`, `/api/contacto` → `/dashboard/inquiries`, `/go/*` (`302`, `/go/cv` con `ETag`/`304`, `.vcf`), tecnologías y paginación `/dashboard/github`.
- **Iconografía social con `astro-icon` (`src/components/ui/SocialIcon.astro`, `astro.config.mjs`):** Integrado `astro-icon` + `@iconify-json/simple-icons` (SVG inline SSR sin JS en cliente) para WhatsApp, GitHub y LinkedIn en vistas públicas, `/go/tarjeta`, `/dashboard/inquiries` y footer.
- **Componetización y badge pills flotantes (`StatusMessages.astro`, `Pagination.astro`, `AdminPageHeader.astro`, `AdminKpiGrid.astro`):** Mensajes de estado/advertencia/error flotantes sin JS (`.toast-stack`), cabeceras y grillas KPI semánticas reutilizables (`<dl>` + `<time>`).
- **Redistribución `/dashboard/*` y paginación GitHub (`github.repo.ts`, `/dashboard/github`):** Ancho equilibrado `.admin-grid-2` (2×2 y 2 columnas en configuración/tecnologías), paginación Zero-JS de 15 repos por página con filtros (`Todos`, `Con documento`, `En métricas`), métricas agregadas globales y pulido completo de microcopy en español.
- **Alineación editorial del perfil profesional (`src/pages/sobre-mi.astro`, `src/pages/index.astro`, `src/layouts/PublicLayout.astro`, `src/server/repositories/settings.repo.ts`, `database/seeds/dev-seed.mjs`):** Actualizado el copy de `/`, `/sobre-mi` y metadatos globales con perfil verídico (Ingeniero en Desarrollo de Software BYU-Idaho, enfoque full-stack, modernización y automatización sin *retelling* cronológico), añadidos 3 pilares de trabajo accesibles (`sr-only` `<h2>` + `.services-grid`), corregido el enlace `/go/linkedin` al perfil real y ampliado el catálogo semilla de tecnologías.
- **Footer público compacto y limpieza de mocks (`PublicLayout.astro`, `components.css`, `dev-seed.mjs`, `phase2.public.test.ts`):** Footer reducido y horizontalizado manteniendo áreas táctiles `44px`; datos ficticios eliminados de la BD local y `dev-seed.mjs` depurado a bootstrap mínimo limpio; suite `phase2` autocontenida.

### Añadido — Fase 5 (Motor GitHub App Sync — Hito 2 Completo)
- **Cliente oficial `@octokit/app` y parser `PORTFOLIO.md` (`src/server/github/client.ts`, `portfolio-doc.ts`):** Autenticación JWT RS256 + Installation Tokens, descubrimiento REST (`/app/installations`, `/installation/repositories`), lotes GraphQL `nodes(ids:)` con precedencia estricta `PORTFOLIO.md` → `.github/portfolio.md`, validación de URLs HTTP/HTTPS y bloqueo de rutas de imagen inseguras.
- **Orquestador idempotente y repositorio (`src/server/github/sync-service.ts`, `github.repo.ts`):** Serialización con MySQL `GET_LOCK('portfolio_github_sync', 0)`, expiración de `sync_logs` en `running > 5 min` como `failed`, preservación de `is_hidden` en lenguajes, protección editorial de `sync_mode = 'manual_override'`, incrementalidad por SHA (`portfolio_doc_sha`, `cover_source_blob_sha`, `source_blob_sha`) y límite máximo de 5 imágenes WebP nuevas en sync global (galería completa en sync individual).
- **Interfaz administrativa (`/dashboard/github` y `POST /dashboard/github/sync`):** Botón manual de sincronización global e individual, KPIs, toggle `include_in_language_stats` para `/sobre-mi` y tabla de auditoría `sync_logs`.
- **Pruebas de concurrencia y timeouts (`tests/phase5.github-sync.test.ts`):** Validación real de `GET_LOCK`, expiración `> 5 min`, tope de 5 imágenes, idempotencia por SHA, `manual_override` y Zero-JS/Tabs (`\t`).

### Añadido — Fase 4 (Seguridad OWASP, Media WebP, `/login`, `/logout` y Panel `/dashboard/*` — Hito 1 Completo)
- **Autenticación persistente y CLI (`database/seeds/create-admin.mjs`, `src/server/auth.ts`, `admin-users.repo.ts`):** Alta exclusiva por CLI con **Argon2id**, cookies HMAC-SHA256 con huella parcial de `password_hash` (invalidación inmediata al rotar contraseña), bloqueo persistente en `login_attempts` tras 5 fallos, CSRF vinculado a sesión y validación `Origin`/`Host`.
- **Middleware OWASP (`src/middleware.ts`, `src/server/middleware-logic.ts`):** Cabeceras `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy` estricta sin `script-src 'unsafe-inline'` y guardia `/login`, `POST /logout` y `/dashboard/*`.
- **Media seguro (`src/server/media.ts`):** Validación por *magic bytes* (`<= 5 MB`), conversión obligatoria a WebP sin EXIF vía `sharp`, validación `%PDF-` para CV y eliminación segura de archivos huérfanos en `STORAGE_DIR`.
- **Panel administrativo (`/login`, `/logout` y `/dashboard/*`):** `/login`, `/logout`, `/dashboard` (KPIs), `/dashboard/inquiries` (filtros, notas y 1-clic WhatsApp/`mailto:`), `/dashboard/settings` (`site_settings`, CV PDF y `short_links`), `/dashboard/technologies` (`is_hidden`), `/dashboard/projects` (`new`, `[id]`, `sync_mode`, slugs `301` y galería WebP) y `/dashboard/github` (vista previa espejo).
- **Pruebas adversariales:** Suite `tests/phase4.admin-security.test.ts` verificando Argon2id, rotación de contraseña, `login_attempts` en MySQL, `403` CSRF/`Origin` en `/login`, `/logout` y `/dashboard/projects`, *MIME spoofing*, límite de 5 MB, compresión real WebP y 0 `<script>` / Tabs (`\t`).

### Añadido — Fase 3 (Contacto On-Site, Media Seguro, `/go/*` y Singleton DB)
- **Patrón Singleton en persistencia (`src/server/db.ts`):** Refactorizado a clase `Database` (`Database.getInstance()`) respaldada por `Symbol.for` en `globalThis` para compartir un único pool MySQL2 entre recargas HMR y peticiones SSR.
- **Seguridad y repositorios (`src/server/security.ts`, `inquiries.repo.ts`, `short-links.repo.ts`):** Hash `ip_hash` con sal, tokens HMAC-SHA256 con ventana temporal (`>= 2.5 s` y `timingSafeEqual`), sanitización PRG anti *Open Redirect*, resolución canónica anti *path traversal* y symlinks, y escape vCard RFC 6350.
- **Contacto On-Site (`POST /api/contacto`):** Honeypot `.sr-only`, timestamp firmado en `/` y `/cotizar`, rate-limit persistente en `contact_inquiries`, respuesta PRG `303` y webhook privado opcional no bloqueante (`<= 3000 ms`).
- **Media y `/go/*`:** `/media/[...path]` inmutable; `/go/cv` (`no-cache`, `ETag`, `304`, `inline`/`attachment`, magic bytes `%PDF-`); `/go/contacto` (`.vcf`); `/go/tarjeta` (`MinimalCardLayout`, 0 KB JS, 5 botones `>= 52px`); `/go/[slug]` (`302` con conteo de clics).
- **Seeds y pruebas adversariales:** `short_links` añadidos a `dev-seed.mjs` y suite completa `tests/phase3.contact-media-go.test.ts`.

### Añadido — Fase 2 (Sitio Público Zero-JS, Seeds Limpios e Iconografía Lucide)
- **Iconografía y Markdown seguro:** Integración de `@lucide/astro` (SVG inline SSR sin JS en cliente) y `src/server/markdown.ts` (`marked` + `sanitize-html` con lista blanca estricta anti-XSS).
- **Repositorios de dominio:** `src/server/repositories/projects.repo.ts` (destacados, catálogo con filtros parametrizados, resolución de slugs `301`/`404`/`?preview=1`, privacidad estricta de `repo_url` y transacción `updateProjectSlug` anti-bucles) y `src/server/repositories/languages.repo.ts` (CTE normalizada v2.1 con `NULLIF`).
- **Vistas y componentes públicos Zero-JS:** `ProjectCard.astro`, `QuickContactForm.astro`, `GalleryLightbox.astro` (`popover="auto"`), `/`, `/proyectos`, `/proyectos/[slug]`, `/sobre-mi`, `/cotizar`, `/404` y `/500` con paleta oscura Cian Pizarra y estilos alineados a los mockups.
- **Seeds y pruebas:** `database/seeds/dev-seed.mjs` con datos ficticios limpios e ilustraciones SVG en `public/demo/`, y `tests/phase2.public.test.ts` (XSS, slugs, SQLi, CTE real en MySQL 8.4.3 y auditoría Zero-JS/Tabs).

### Añadido — Fase 1 (Base, SQL y Design System)
- **Configuración SSR y entorno:** `output: 'server'` en `astro.config.mjs`, `.env.example` documentado, `mysql2`, `vitest`, `@astrojs/check` y TypeScript `6.0.x`, e indentación normalizada a Tabs (`\t`).
- **Persistencia MySQL (`src/server/db.ts` y `src/server/repositories/settings.repo.ts`):** Pool `mysql2/promise`, `query`/`execute` parametrizados, `withTransaction` con `ROLLBACK` garantizado, `withAdvisoryLock` con `GET_LOCK`/`RELEASE_LOCK` en conexión dedicada y lectura resiliente de `site_settings`.
- **Design System Cian Pizarra (Zero-JS / WCAG AA-AAA):** `src/styles/tokens.css`, `base.css`, `components.css` y `admin.css` con `.title-3d` exclusivo en `<h1>`, `<details>/<summary>` (`Menú ☰`) y tablas admin responsivas en tarjetas móviles.
- **Layouts base y verificación:** `PublicLayout.astro`, `MinimalCardLayout.astro`, `AdminLayout.astro`, portada inicial en `src/pages/index.astro` y suite automatizada `tests/phase1.foundation.test.ts`.

---

## [0.1.0] - 2026-12-08

### Añadido
- Base inicial del repositorio Astro `7.4.14` con adaptador `@astrojs/node` (`mode: 'standalone'`), TypeScript estricto y `pnpm`.
- Esquema SQL consolidado de 14 tablas en `database/schema.sql` (v2 + tabla `login_attempts` del Anexo v2.1).
- Endurecimiento de `.gitignore` para proteger llaves privadas y directorios locales (`secrets/`, `*.pem`, `*.key`, `storage/`, `.env.*` excluyendo `.env.example`).
- Arquitectura documental modular desde el día 1:
	- **Documentos raíz:** `README.md`, `ARCHITECTURE.md`, `AGENTS.md` y `CHANGELOG.md`.
	- **Especificaciones en `docs/`:**
		- `docs/README.md` (índice y mapa de lectura).
		- `docs/DESIGN_SYSTEM.md` (paleta Cian Pizarra, tokens CSS, `.title-3d`, WCAG AA/AAA y patrones Zero-JS).
		- `docs/DATABASE.md` (ERD Mermaid de 14 tablas, diccionario y parches SQL v2.1).
		- `docs/ROUTES_AND_API.md` (árbol de rutas, matriz HTTP y reglas por vista).
		- `docs/SECURITY_AND_SYNC.md` (OWASP, auth persistente, media seguro, GitHub App Sync y matriz adversarial).
		- `docs/ROADMAP.md` (plan en 2 Hitos, registro de decisiones ADR v2.1 y hallazgos iniciales).
