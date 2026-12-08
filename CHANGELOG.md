# Changelog

[← README](./README.md) · [Arquitectura](./ARCHITECTURE.md) · [Hoja de Ruta](./docs/ROADMAP.md)

---

Todos los cambios relevantes de este proyecto se documentan en este archivo.  
El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el versionado adhiere a [Semantic Versioning](https://semver.org/lang/es/).

---

## [Unreleased]

### Planificado — Hito 1 (Lanzamiento a Producción: Fases 1 a 4)
- **Fase 1 — Base, SQL y Design System:** Activar `output: 'server'` en `astro.config.mjs`, añadir `.env.example` y `storage/` en `.gitignore`, crear `database/schema.sql` (14 tablas), `src/server/db.ts`, estilos **Opción 1: Cian Pizarra** y los 3 layouts base.
- **Fase 2 — Sitio Público Zero-JS:** Implementar `/`, `/proyectos`, `/proyectos/[slug]` (`301`, `?preview=1`, Lightbox `popover="auto"`), `/sobre-mi`, `/cotizar`, `/404` y `/500` con seeds ficticios limpios.
- **Fase 3 — Contacto On-Site, Media y `/go/*`:** Implementar `POST /api/contacto` (anti-spam + PRG `303` + alerta webhook `<= 3000 ms`), `/media/[...path]` y `/go/cv`, `/go/contacto`, `/go/tarjeta`, `/go/[slug]`.
- **Fase 4 — Seguridad y Panel `/admin/*`:** CLI `create-admin.mjs`, middleware OWASP, sesiones HMAC-SHA256, CSRF + `Origin`/`Host`, `login_attempts` y panel administrativo completo con galería WebP.

### Planificado — Hito 2 (Automatización GitHub App: Fase 5)
- **Fase 5 — Motor GitHub Sync:** Implementar `@octokit/app`, REST + GraphQL `nodes(ids:)`, prioridad `PORTFOLIO.md` → `.github/portfolio.md`, `GET_LOCK`, control de timeouts (`> 5 min`), descarga incremental WebP y estadísticas reales en `/sobre-mi`.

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
