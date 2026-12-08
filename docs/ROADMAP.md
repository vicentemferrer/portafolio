# Hoja de Ruta y Registro de Decisiones (v2.1)

[← Índice Docs](./README.md) · [Arquitectura](../ARCHITECTURE.md) · [Changelog](../CHANGELOG.md)

---

## Índice

- [1. Estrategia de Entrega en 2 Hitos](#1-estrategia-de-entrega-en-2-hitos)
- [2. Desglose por Fases](#2-desglose-por-fases)
- [3. Registro de Decisiones y Overrides v2.1](#3-registro-de-decisiones-y-overrides-v21)
- [4. Hallazgos Iniciales del Repositorio](#4-hallazgos-iniciales-del-repositorio)

---

## 1. Estrategia de Entrega en 2 Hitos

Para publicar en producción lo antes posible sin comprometer la arquitectura:

```mermaid
flowchart LR
	H0["Día 1\nDocumentación y Reglas"] --> H1["Hito 1 — Producción\nFases 1 a 4"]
	H1 --> H2["Hito 2 — Automatización\nFase 5: GitHub App Sync"]
```

- **Hito 1 (Lanzamiento a Producción — Fases 1 a 4):** Sitio público completo Zero-JS, paleta oscura unificada, `/go/*`, `/media/*`, `POST /api/contacto` con alerta privada y `/admin/*` funcional para cargar los 4–5 proyectos reales y gestionar consultas.
- **Hito 2 (Automatización GitHub — Fase 5):** Motor de sincronización con GitHub App (`@octokit/app` + GraphQL `nodes(ids:)` + `GET_LOCK` + descarga incremental WebP) y activación de estadísticas reales en `/sobre-mi`.

---

## 2. Desglose por Fases

| Hito | Fase | Alcance Principal | Criterio de Salida |
| :--- | :--- | :--- | :--- |
| **Base** | **Día 1** | Análisis del plan, reglas de diseño/dominio y documentación oficial (`README`, `AGENTS`, `ARCHITECTURE`, `CHANGELOG`, `docs/`). | ✅ Completado |
| **Hito 1** | **Fase 1** | `output: 'server'` en `astro.config.mjs`, `.env.example`, `storage/` en `.gitignore`, `database/schema.sql` (14 tablas), `src/server/db.ts`, Design System CSS y 3 layouts base. | BD `portafolio` migrada; `pnpm astro check` y `pnpm build` en verde. |
| **Hito 1** | **Fase 2** | Sitio público Zero-JS (`/`, `/proyectos`, `/proyectos/[slug]` con `301` y Lightbox `popover`, `/sobre-mi`, `/cotizar`, `/404`, `/500`) + `dev-seed.mjs` con datos ficticios limpios. | Todas las vistas operativas con JS desactivado y paleta Cian Pizarra. |
| **Hito 1** | **Fase 3** | `POST /api/contacto` (anti-spam + PRG `303` + webhook opcional), `/media/[...path]` (anti *path traversal*) y módulo `/go/*` (`/go/cv`, `/go/contacto`, `/go/tarjeta`, `/go/[slug]`). | Cabeceras HTTP y pruebas adversariales de contacto/media en verde. |
| **Hito 1** | **Fase 4** | CLI `create-admin.mjs`, middleware OWASP, auth HMAC-SHA256 + `login_attempts` + CSRF, `/admin`, `/admin/consultas`, `/admin/configuracion` (CV PDF + `short_links`), `/admin/tecnologias` y CRUD `/admin/proyectos` con WebP. | Panel completo, tablas responsivas en móvil y suite adversarial en verde. |
| **Hito 2** | **Fase 5** | `@octokit/app`, REST + GraphQL `nodes(ids:)`, `GET_LOCK`, `PORTFOLIO.md` → `.github/portfolio.md`, sync incremental WebP, `/admin/github` + `sync_logs` y estadísticas reales en `/sobre-mi`. | Sync idempotente validado bajo concurrencia y timeouts controlados. |

---

## 3. Registro de Decisiones y Overrides v2.1

Resoluciones definitivas ante contradicciones entre mockups visuales, especificación v2 y Anexo v2.1:

| ID | Tema | Discrepancia Detectada | Resolución Definitiva (v2.1) |
| :---: | :--- | :--- | :--- |
| **ADR-01** | Paleta global | Mockups de `/proyectos/[slug]` y `/sobre-mi` en fondo blanco | Paleta oscura **Opción 1: Cian Pizarra** en el 100 % de las vistas. |
| **ADR-02** | Menú móvil admin | Mockup móvil mostraba hamburguesa sin texto | Texto explícito `Menú ☰` y área táctil `>= 44×44px` igual que en público. |
| **ADR-03** | Menú móvil Zero-JS | Spec v2 proponía `popover="auto"` para el drawer | Usar `<details>/<summary>` (soporte iOS 15/16); reservar `popover="auto"` para Lightbox. |
| **ADR-04** | Campos `/cotizar` | Mockup separaba correo y teléfono | Alinear a `contact_inquiries`: `name`, `contact_channel` y `contact_info`. |
| **ADR-05** | Auth persistente | v2 no incluía tabla de fuerza bruta | Añadir `login_attempts` (#14), cookie HMAC-SHA256 con huella parcial de `password_hash` y CSRF + `Origin`/`Host`. |
| **ADR-06** | Cambio de `slug` | `DELETE` sin acotar a `project_id` ni check no-op | Validar `newSlug !== oldSlug`, colisiones, `DELETE ... AND project_id = :project_id` y `ROLLBACK`. |
| **ADR-07** | CTE lenguajes | Duplicados con `technology_id NULL` y riesgo división por 0 | Agrupar por `COALESCE(t.slug, LOWER(rl.language))`, filtrar `bytes > 0` y usar `NULLIF`. |
| **ADR-08** | Doc GitHub | Ambigüedad `PORTFOLIO.md` vs `.github/portfolio.md` | Consultar ambos aliases en GraphQL con prioridad `PORTFOLIO.md` → `.github/portfolio.md`. |
| **ADR-09** | Timeouts en sync | Riesgo de timeout en descargas masivas | Sync incremental por SHA, tope de 5 imágenes nuevas en sync global y timeout `running > 5 min`. |
| **ADR-10** | Alertas sin SMTP | Visibilidad rápida de nuevas consultas | Webhook opcional no bloqueante (`INQUIRY_ALERT_WEBHOOK_URL`, `<= 3000 ms`). |
| **ADR-11** | Seeds limpios | Datos ilustrativos/duplicados en mockups | Usar exclusivamente datos ficticios limpios en seeds de desarrollo. |

---

## 4. Hallazgos Iniciales del Repositorio

Checklist de ajustes base identificados durante la inspección inicial (a aplicar al comenzar **Fase 1**):

- [ ] Declarar `output: 'server'` en `astro.config.mjs` (actualmente solo tiene `adapter: node({ mode: 'standalone' })`, y Astro 7 usa modo estático por defecto si `output` no se especifica).
- [x] Agregar `storage/`, `secrets/`, `*.pem` y `*.key` a `.gitignore`.
- [x] Consolidar `database/schema.sql` con las 14 tablas definitivas (v2 + `login_attempts` v2.1).
- [ ] Normalizar la indentación de `astro.config.mjs` y `tsconfig.json` a Tabs (`\t`).
- [ ] Crear `.env.example` documentando las variables de conexión a MySQL (`portafolio`), seguridad, storage, webhook opcional y GitHub App.
