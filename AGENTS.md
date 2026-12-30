# AGENTS.md — Protocolo Operativo y Flujo Autónomo

[← README](./README.md) · [Arquitectura](./ARCHITECTURE.md) · [Índice Técnico (`docs/`)](./docs/README.md) · [Changelog](./CHANGELOG.md)

---

**Proyecto:** Portafolio Web de Vicente Ferrer (`vicentemferrer`)  
**Stack:** Astro `7.4.x` SSR (`@astrojs/node` standalone, `output: 'server'`), Node.js `>=22.23.4`, `pnpm`, TypeScript estricto (`astro/tsconfigs/strict`), MySQL `8.4.3` (local vía Laragon, BD `portafolio` / prod MySQL 8.0+ / MariaDB 10.4+), estrategia **Zero-JS** en el sitio público, consultas 100 % on-site sin SMTP y sincronización bajo demanda vía GitHub App.

> [!IMPORTANT]
> **Jerarquía documental:** Ante cualquier contradicción entre mockups visuales, especificación base v2 y correcciones v2.1, prevalecen las reglas consolidadas en este `AGENTS.md` y en [`docs/`](./docs/README.md).

## Índice

- [1. Matriz de Decisiones Innegociables](#1-matriz-de-decisiones-innegociables)
- [2. Reglas de Diseño Innegociables](#2-reglas-de-diseño-innegociables)
- [3. Reglas de Dominio Intocables](#3-reglas-de-dominio-intocables)
- [4. Seguridad OWASP Activa](#4-seguridad-owasp-activa)
- [5. Flujo de Trabajo Orquestado Autónomo (6 Fases)](#5-flujo-de-trabajo-orquestado-autónomo-6-fases)
- [6. Entorno de Desarrollo Astro y Validación Rápida](#6-entorno-de-desarrollo-astro-y-validación-rápida)
- [7. Zonas de Alto Impacto (Riesgo Sistémico)](#7-zonas-de-alto-impacto-riesgo-sistémico)
- [8. Documentación Oficial de Astro](#8-documentación-oficial-de-astro)

---

## 1. Matriz de Decisiones Innegociables

| Área | OBLIGATORIO | PROHIBIDO |
| :--- | :--- | :--- |
| **Stack y Runtime** | Astro SSR (`@astrojs/node` standalone, `output: 'server'`), TypeScript estricto, `pnpm`. | Añadir React, Vue, Svelte, jQuery, Tailwind o librerías JS innecesarias en el sitio público. |
| **Frontend Público** | **0 KB de JavaScript** por defecto; HTML5 semántico estricto + CSS nativo + `<details>/<summary>` + `popover="auto"` + enlaces `<a>` para filtros + formularios `POST` con PRG (`303`). | Sustituir botones o enlaces por `<div>`/`<span>` clicables, usar SPA/hydration en vistas públicas o depender de JS para navegar/filtrar. |
| **Diseño Visual** | Paleta oscura unificada **"Identidad VF"** (`#081B29`, `#0E2A3F`, `#F0F6FA`, `#18C0A2`, `#FF453E`) en el **100 %** de las vistas (públicas, `/go/tarjeta`, errores, `/login` y `/dashboard/*`). | Mezclar vistas en modo claro (los mockups claros de `/proyectos/[slug]` y `/sobre-mi` son solo referencia estructural) o usar `#000000` / `#FFFFFF` puros. |
| **Persistencia y SQL** | Consultas parametrizadas (`mysql2/promise`), capa `src/server/repositories/`, transacciones explícitas con `ROLLBACK` en operaciones compuestas y `GET_LOCK` para sync. | Concatenar/interpolar strings en SQL, ejecutar SQL directo desde componentes `.astro` o mutar `slug` sin transacción anti-bucles. |
| **Sesiones y Rate-Limit** | Cookie firmada **HMAC-SHA256** (`HttpOnly`, `Secure` en prod, `SameSite=Lax`) con huella parcial de `password_hash` (o tabla `admin_sessions`), CSRF por sesión y `login_attempts` en MySQL. | Almacenar sesiones o contadores de fuerza bruta en memoria de Node (se pierden al reiniciar procesos en Passenger/cPanel). |
| **Media y Storage** | Storage persistente externo (`storage/media/projects/`, `storage/documents/`), validación por *magic bytes*, conversión WebP (`sharp`, `<= 5 MB`) y control anti *path traversal* en `/media/[...path]`. | Servir archivos sin validar ruta canónica, confiar solo en extensión/MIME HTTP o versionar archivos binarios subidos en Git. |
| **Secretos y Seeds** | Leer credenciales y llaves privadas desde `.env`. Seeds de desarrollo con datos ficticios limpios. | Commitear `.env`, tokens, llaves `.pem`, contraseñas o copiar nombres de clientes reales / proyectos duplicados de los mockups. |
| **Convenciones** | Indentación estricta con **Tabs (`\t`)** en Astro, HTML, CSS, TS, JS y SQL. UI pública bilingüe (**Español** en `/` e **Inglés** en `/en/*` vía `src/i18n/`) y panel `/dashboard/*` en **Español**. | Mezclar espacios y tabs en código o concatenar textos/rutas bilingües fuera de `src/i18n/`. |

---

## 2. Reglas de Diseño Innegociables

*(Detalle completo de tokens y patrones en [docs/DESIGN_SYSTEM.md](./docs/DESIGN_SYSTEM.md).)*

1. **Paleta Oscura Única ("Identidad VF"):**
	- Todas las vistas consumen exclusivamente los tokens de `src/styles/tokens.css` (`#081B29`, `#0E2A3F`, `#143752`, `#1D4666`, `#2B5B80`, `#F0F6FA`, `#A9C2D4`, `#7898B0`, `#0F766E`, `#18C0A2`, `#24D6B5`, `#FF453E`, `#10B981`, `#F59E0B`, `#EF4444`).
2. **Uso Estricto de `.title-3d`:**
	- Sombra sólida sin desenfoque (`3px 3px 0px var(--accent-3d-shadow)` en desktop, `2px 2px 0px` en `<= 48rem`) aplicada **únicamente** a titulares `<h1>` principales (máximo 6–8 palabras en 2 líneas). Prohibida en párrafos, subtítulos, tarjetas o menús.
3. **Accesibilidad Prioritaria para Usuarios Mayores (WCAG AA/AAA):**
	- Botón de menú móvil con texto explícito `Menú ☰` tanto en el sitio público como en `/dashboard/*`.
	- Áreas táctiles mínimas `44px × 44px` (`>= 48px` en tarjetas checkbox de `/cotizar`; `>= 52px` en `/go/tarjeta`).
	- Cuerpo de texto `>= 16px` (`17–18px` ideal), `line-height: 1.6`, `max-width: 65ch`, `<label>` siempre visible, `.skip-link`, `:focus-visible` cian de `2px` y respeto a `prefers-reduced-motion`.
	- **Cero CAPTCHAs visuales** en formularios públicos.
4. **Interactividad Zero-JS y Compatibilidad Universal (Override v2.1):**
	- **Menú móvil (público y admin):** `<details>` y `<summary>` estilizado como drawer (compatibilidad iOS 15/16). **No** usar `popover="auto"` para navegación.
	- **Lightbox de capturas (`/proyectos/[slug]`):** `popover="auto"` con botón `Cerrar (Esc) ×` y `::backdrop`.
	- **FAQ y Ficha Técnica móvil:** `<details>` y `<summary>`.
	- **Filtros `/proyectos`:** Enlaces `<a>` con `aria-current="page"` y franja obligatoria `<p role="status">` con botón `Quitar filtro y ver todos`.
	- **Excepción JS en `/dashboard/*`:** Solo mejora progresiva mínima si no existe equivalente limpio en HTML/CSS.
5. **Layouts y Responsividad:**
	- 3 layouts base (`PublicLayout`, `MinimalCardLayout`, `AdminLayout`).
	- Todas las tablas de `/dashboard/*` deben transformarse en **tarjetas apiladas** en móvil (`< 48rem`).

---

## 3. Reglas de Dominio Intocables

*(Detalle SQL y rutas en [docs/DATABASE.md](./docs/DATABASE.md) y [docs/ROUTES_AND_API.md](./docs/ROUTES_AND_API.md).)*

1. **Modelo Relacional de 17 Tablas:** `admin_users`, `site_settings`, `login_attempts`, `github_installations`, `technologies`, `github_repositories`, `repository_languages`, `projects`, `project_slug_redirects`, `project_technologies`, `project_media`, `sync_logs`, `short_links`, `contact_inquiries`, `project_translations`, `project_media_translations`, `repository_portfolio_docs`.
2. **Alineación de Formularios (`contact_inquiries`):** Tanto `/` como `/cotizar` envían a `POST /api/contacto` usando `name`, `contact_channel` (`whatsapp`, `phone`, `email`) y un único campo `contact_info` (override v2.1), más `project_types_json` y `message`. Respuesta vía **PRG (`303`)** + webhook privado opcional no bloqueante (`<= 3000 ms`, sin SMTP).
3. **Cambio Seguro de `slug` y Redirecciones `301`:**
	- Retornar si `newSlug === oldSlug`; validar que `newSlug` no pertenezca a otro proyecto ni a otro `project_id` en `project_slug_redirects`.
	- Transacción con `ROLLBACK`: `DELETE` acotado a `project_id`, `INSERT ... ON DUPLICATE KEY UPDATE` del `old_slug`, y `UPDATE projects`.
	- En `GET /proyectos/[slug]`, si coincide `old_slug` de un proyecto publicado, responder **HTTP `301`**.
4. **Privacidad y Visibilidad de Proyectos:**
	- `is_published = FALSE` devuelve `404` al público (visible solo para admin autenticado con `?preview=1`).
	- Si `show_repo_link = FALSE`, `repo_url` no debe aparecer en ningún atributo del HTML público.
	- Si `source_type = 'contribution'` y existe `contribution_meta_json`, mostrar bloque *"Mi aporte en este proyecto"*.
	- Portada (`/`) muestra máximo **3** proyectos publicados y destacados ordenados por `display_order ASC`.
	- `sync_mode = 'manual_override'` protege campos editoriales contra sobrescritura del sync GitHub.
5. **Estadísticas Reales en `/sobre-mi` (Sin Enlaces Rotos):**
	- Usar la CTE normalizada v2.1 (`COALESCE(t.slug, LOWER(rl.language))`, `rl.bytes > 0`, `NULLIF(SUM(ls.total_bytes) OVER (), 0)`, orden `repos_count DESC, total_bytes DESC`).
	- Enlazar `<a href="/proyectos?tech={tech_slug}">` solo si `published_projects_count > 0`; en caso contrario renderizar bloque estático `<div>`.
6. **Semántica HTTP `/go/*` y `/media/*`:**
	- `/go/[slug]`: incrementa `clicks` y responde **`302`** (nunca `301`).
	- `/go/cv`: `Cache-Control: no-cache`, `ETag` (`cv_sha256`), `inline` por defecto y `attachment` con `?download=1`.
	- `/go/contacto`: vCard `.vcf` (`text/vcard; charset=utf-8`) al vuelo desde `site_settings`.
	- `/go/tarjeta`: 5 botones táctiles (`>= 52px`).
	- `/media/[...path]`: validación anti *path traversal* y `Cache-Control: public, max-age=31536000, immutable`.
7. **Motor GitHub Sync (Hito 2):**
	- Sin webhooks entrantes; ejecución protegida por `GET_LOCK`.
	- Expirar como `failed` (timeout) cualquier `sync_logs` en `running` > 5 min antes de iniciar.
	- Consultar ambos aliases en GraphQL con prioridad estricta `HEAD:PORTFOLIO.md` → `HEAD:.github/portfolio.md`.
	- Sync incremental por SHA (`portfolio_doc_sha`, `cover_source_blob_sha`, `source_blob_sha`); límite de 5 imágenes nuevas en sync global y galería completa en sync individual.

---

## 4. Seguridad OWASP Activa

*(Arquitectura y vectores de prueba en [docs/SECURITY_AND_SYNC.md](./docs/SECURITY_AND_SYNC.md).)*

- **Cabeceras HTTP (`src/middleware.ts`):** `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` restrictiva y `CSP` estricta sin `script-src 'unsafe-inline'` en el sitio público.
- **Auth Admin (`src/server/auth.ts`):** Alta solo vía CLI (`database/seeds/create-admin.mjs`), **`bcryptjs`** (coste `12`, JS puro sin compilación nativa), cookie firmada HMAC-SHA256 con huella parcial de `password_hash` (o tabla `admin_sessions`), y bloqueo persistente en `login_attempts` tras 5 fallos (sin enumeración de usuarios).
- **CSRF:** Token ligado a sesión en todo `POST` de `/dashboard/*` y `/logout` + validación dinámica `Origin` / `Host` / `x-forwarded-proto` / `Sec-Fetch-Site`.
- **Anti-Spam (`POST /api/contacto`):** Honeypot `.sr-only` (`website_url`), timestamp firmado (`2–3 s`) y rate-limit persistente por `ip_hash`.
- **Sanitización y Media:** Lista blanca estricta para `content_md`; validación por *magic bytes* para imágenes (`<= 5 MB` → WebP sin EXIF vía `sharp`) y CV PDF (`%PDF-`).

---

## 5. Flujo de Trabajo Orquestado Autónomo (6 Fases)

El agente ejecuta de forma autónoma este ciclo de 6 fases, limitando las pausas al usuario a los puntos de decisión explícitos (Fases 2, 3 y 5):

```mermaid
flowchart TD
	F1["Fase 1: Análisis Profundo (Docs + Graphify)"] --> F2["Fase 2: Requerimientos y Diseño"]
	F2 -- "Interacción Humana: Ambigüedades / Decisiones Críticas" --> F2_Check{"¿Alineado?"}
	F2_Check -- Sí --> F3["Fase 3: Plan de Acción Granular y XML"]
	F3 -- "Interacción Humana: Aprobación de Plan de Alto Impacto" --> F3_Check{"¿Aprobado?"}
	F3_Check -- Sí --> F4["Fase 4: Ejecución + Adversarial Testing"]
	F4 --> F5["Fase 5: Expansión Documental y Cierre"]
	F5 -- "Interacción Humana: Aceptación Final y Feedback" --> F5_Check{"¿Aceptado?"}
	F5_Check -- Sí --> F6["Fase 6: Limpieza y Reutilización de Subagentes"]
```

### Fase 1: Análisis Profundo del Estado Actual (Documentación + Graphify)
1. Consultar `ARCHITECTURE.md`, el documento específico de `docs/` y `CHANGELOG.md`.
2. Cuando el código crezca y exista `graphify-out/`, consultar `graphify-out/GRAPH_REPORT.md` o `graphify query "<pregunta>"` (y actualizar con `graphify update .` tras cambios estructurales).
3. Identificar zonas de alto impacto antes de proponer cambios.

### Fase 2: Análisis de Requerimientos, Diseño y Refinamiento
- Contrastar el requerimiento contra las reglas de diseño (Sección 2), dominio (Sección 3) y seguridad OWASP (Sección 4).
- **PUNTO DE INTERACCIÓN:** Consultar al usuario únicamente ante ambigüedades de negocio o disyuntivas arquitectónicas; si la especificación es unívoca, avanzar directo a Fase 3.

### Fase 3: Diseño de Planes de Acción Granulares y Testeables
1. Dividir el trabajo por capa/dominio (SQL, Repositorios, Seguridad, Estilos/Layouts, Rutas Públicas, `/go/*`, `/dashboard/*`, GitHub Sync).
2. Estructurar tareas complejas bajo el esquema XML estandarizado:
	```xml
	<task ticket="[ID_TICKET]" card="[ID_CARD]">
		<instruction>[Objetivo ejecutivo conciso]</instruction>
		<files>
			<source id="1" action="[edit|create|delete|read]">[ruta/al/archivo]</source>
		</files>
		<steps>
			<step id="1" file_ref="1" title="[Título]">
				<description>[Detalle técnico]</description>
				<checklist>- [Criterio 1] - [Criterio 2]</checklist>
			</step>
			<step id="N" file_refs="[1...]" title="Verificación">
				<description>[Validación de build, tipos y pruebas]</description>
				<checklist>- Ejecutar `pnpm astro check` y `pnpm build` - Verificar pruebas</checklist>
			</step>
		</steps>
	</task>
	```
3. **PUNTO DE INTERACCIÓN:** Presentar el plan antes de ejecutar cuando afecte esquema SQL, autenticación, seguridad o arquitectura transversal.

### Fase 4: Ejecución, Pruebas y Adversarial Testing
1. Implementar con Tabs (`\t`), TypeScript estricto y 0 KB JS en el sitio público.
2. Ejecutar pruebas adversariales obligatorias según la matriz de [docs/SECURITY_AND_SYNC.md](./docs/SECURITY_AND_SYNC.md#6-matriz-de-pruebas-adversariales) (SQLi, XSS en Markdown, *path traversal*, fuerza bruta, CSRF/`Origin`, bucles de `slug`, bypass anti-spam, *MIME spoofing* y concurrencia `GET_LOCK`).
3. Validar `pnpm astro check`, `pnpm build`, suite de pruebas y comportamiento sin JavaScript.

### Fase 5: Expansión y Refinamiento Documental al Cierre
1. Sincronizar `ARCHITECTURE.md` y el documento correspondiente en `docs/` si cambiaron tablas, rutas o reglas.
2. Registrar la entrega en `CHANGELOG.md` (*Keep a Changelog*) y actualizar el progreso en `docs/ROADMAP.md` / `README.md`.
3. **PUNTO DE INTERACCIÓN:** Presentar resumen conciso, resultados de verificación y documentación actualizada para validación del usuario.

### Fase 6: Gestión y Limpieza Eficiente de Subagentes
1. Reutilizar subagentes existentes vía `send_message` cuando se continúe la misma tarea.
2. Cerrar subagentes efímeros de código/investigación al concluir para preservar contexto limpio.

---

## 6. Entorno de Desarrollo Astro y Validación Rápida

### Servidor de Desarrollo en Segundo Plano

```bash
astro dev --background
```

Gestionar con `astro dev stop`, `astro dev status` y `astro dev logs`.

### Validación Antes de Entregar Cambios

```bash
pnpm astro check
pnpm build
```

*(A partir de Fase 1–2 se incorporará `pnpm test` con pruebas unitarias, de integración y adversariales.)*

**Criterios de Aprobación:**
- `pnpm astro check` y `pnpm build` en verde (0 errores).
- Suite de pruebas y vectores adversariales en verde.
- Sitio público funcional con **0 KB de JS** y paleta oscura **Identidad VF**.
- Indentación con Tabs (`\t`) y documentación actualizada.

---

## 7. Zonas de Alto Impacto (Riesgo Sistémico)

Modificar estos archivos exige revisión estricta y pruebas adversariales completas:

- `astro.config.mjs` (configuración SSR `@astrojs/node` y `output: 'server'`)
- `database/schema.sql` (14 tablas, FKs, índices y restricciones `UNIQUE`)
- `src/middleware.ts` (guardia `/dashboard/*`, `/logout`, sesión y cabeceras OWASP)
- `src/server/db.ts` (pool MySQL2, transacciones `ROLLBACK` y `GET_LOCK`)
- `src/server/auth.ts` (`bcryptjs` coste `12`, cookie HMAC-SHA256, CSRF y `login_attempts`)
- `src/server/security.ts` (sanitizador Markdown, honeypot, timestamp firmado e `ip_hash`)
- `src/server/media.ts` (*magic bytes*, WebP `sharp` y limpieza de huérfanos)
- `src/server/repositories/projects.repo.ts` (transacción anti-bucles `slug` y filtros)
- `src/server/repositories/languages.repo.ts` (CTE normalizada con `NULLIF`)
- `src/pages/media/[...path].ts` (protección contra *path traversal*)
- `src/pages/api/contacto.ts` (anti-spam, PRG `303` y webhook no bloqueante)
- `src/server/github/sync-service.ts` (orquestador idempotente, `GET_LOCK` y timeouts)

---

## 8. Documentación Oficial de Astro

Documentación completa: https://docs.astro.build

- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Using React, Vue, Svelte, or other framework components](https://docs.astro.build/en/guides/framework-components/)
- [Adding or managing content](https://docs.astro.build/en/guides/content-collections/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- [Supporting multiple languages](https://docs.astro.build/en/guides/internationalization/)
