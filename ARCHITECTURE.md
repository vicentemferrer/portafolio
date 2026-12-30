# ARCHITECTURE.md — Arquitectura del Portafolio Vicente Ferrer

[← README](./README.md) · [Índice Técnico (`docs/`)](./docs/README.md) · [Protocolo de Agentes](./AGENTS.md) · [Changelog](./CHANGELOG.md)

---

> [!IMPORTANT]
> Este documento ofrece la **visión sistémica y mapa de arquitectura** del proyecto (consolidado bajo el **Anexo Técnico v2.1**). Las especificaciones detalladas de diseño, SQL, rutas, seguridad y hoja de ruta viven organizadas por dominio en [`docs/`](./docs/README.md).

## Índice

- [1. Visión General y Principios](#1-visión-general-y-principios)
- [2. Stack Tecnológico](#2-stack-tecnológico)
- [3. Diagrama de Arquitectura del Sistema](#3-diagrama-de-arquitectura-del-sistema)
- [4. Estructura de Carpetas Objetivo](#4-estructura-de-carpetas-objetivo)
- [5. Pilares Técnicos y Documentación Detallada](#5-pilares-técnicos-y-documentación-detallada)
- [6. Entrega en 2 Hitos](#6-entrega-en-2-hitos)

---

## 1. Visión General y Principios

Portafolio profesional y plataforma de cotizaciones de **Vicente Ferrer (`vicentemferrer`)**, diseñada para atender simultáneamente a **clientes freelance locales** (incluyendo personas mayores y perfiles no técnicos) y a **reclutadores / pares técnicos**.

| Principio | Decisión Arquitectónica |
| :--- | :--- |
| **SSR Puro** | Renderizado en servidor con Astro + `@astrojs/node` (`output: 'server'`) consultando MySQL directamente. |
| **Zero-JS Público** | **0 KB de JavaScript** en el sitio público; interactividad nativa con `<details>/<summary>`, `popover="auto"` (solo Lightbox), enlaces `<a>` y formularios `POST` con PRG (`303`). |
| **Identidad Oscura Única** | Paleta **"Identidad VF"** (`#081B29`, `#0E2A3F`, `#F0F6FA`, `#18C0A2`, `#FF453E`) aplicada al **100 %** de las vistas. |
| **100 % On-Site sin SMTP** | Consultas guardadas en MySQL, gestionadas desde `/dashboard/inquiries` y con alerta privada opcional vía webhook no bloqueante (`<= 3000 ms`). |
| **GitHub Sync Bajo Demanda** | Sin webhooks entrantes ni dependencia de la API de GitHub en visitas públicas; sincronización manual incremental protegida por MySQL `GET_LOCK`. |
| **Storage Desacoplado** | Imágenes WebP y PDF del CV almacenados fuera del código desplegable (`storage/`) y servidos con validación anti *path traversal*. |

---

## 2. Stack Tecnológico

| Capa | Tecnología | Versión / Detalle |
| :--- | :--- | :--- |
| **Framework SSR** | Astro | `7.4.14` (`output: 'server'`) |
| **Runtime Adapter** | `@astrojs/node` | `^11.1.15` (`mode: 'standalone'`) |
| **Entorno** | Node.js + `pnpm` | `node >= 22.23.4` |
| **Tipado** | TypeScript | `astro/tsconfigs/strict` |
| **Base de Datos** | MySQL | `8.4.3` local vía Laragon (BD `portafolio`) · prod MySQL `8.0+` / MariaDB `10.4+` |
| **Persistencia (Fase 1)** | `mysql2/promise` | Consultas parametrizadas, transacciones `ROLLBACK` y `GET_LOCK` |
| **Media y Seguridad (Fases 3–4)** | `sharp`, `bcryptjs`, Markdown sanitizer | Validación *magic bytes*, WebP `<= 5 MB`, cookies HMAC-SHA256 |
| **GitHub Sync (Hito 2)** | `@octokit/app` | JWT RS256, REST + GraphQL `nodes(ids:)` |

---

## 3. Diagrama de Arquitectura del Sistema

```mermaid
flowchart LR
	Visitor["Visitante\n(Desktop / Móvil Zero-JS)"] --> MW["src/middleware.ts\nCabeceras OWASP +\nGuardia /dashboard/*"]
	Admin["Administrador"] --> MW

	MW --> Public["Vistas Públicas SSR\n/ · /proyectos · /sobre-mi · /cotizar"]
	MW --> GoMedia["Endpoints Especiales\n/go/* · /media/[...path]\n/robots.txt · /sitemap.xml · /health"]
	MW --> Contact["POST /api/contacto\nHoneypot + Timestamp + ip_hash -> PRG 303"]
	MW --> Auth["Auth Persistente & CSRF\nHMAC-SHA256 + login_attempts"]

	Auth --> AdminUI["Panel /dashboard/*\nProyectos · Consultas · Config · GitHub"]
	AdminUI --> MediaSvc["src/server/media.ts\nMagic Bytes + Sharp WebP / PDF"]
	AdminUI --> SyncSvc["Hito 2: GitHub Sync\n@octokit/app + GET_LOCK"]

	Public --> Repos["src/server/repositories/\nConsultas parametrizadas"]
	GoMedia --> Repos
	Contact --> Repos
	AdminUI --> Repos
	SyncSvc --> Repos

	Repos --> DB[("MySQL 8.4.3\nportafolio (17 tablas)")]
	GoMedia --> Storage[("storage/\nWebP + CV PDF")]
	MediaSvc --> Storage
	Contact -. "Async <= 3000ms\n(no bloqueante)" .-> Webhook["Webhook Privado\nntfy / Telegram / Discord"]
	SyncSvc -. "REST + GraphQL\nPORTFOLIO.md" .-> GitHub["GitHub App API"]
```

---

## 4. Estructura de Carpetas Objetivo

```text
portfolio/
├── docs/                               # Especificaciones técnicas modulares (v2.1)
│   ├── README.md                       # Índice de documentación
│   ├── DESIGN_SYSTEM.md                # Paleta Identidad VF, tokens, WCAG AA/AAA y Zero-JS
│   ├── DATABASE.md                     # ERD de 17 tablas, diccionario y parches SQL v2.1/v2.2
│   ├── ROUTES_AND_API.md               # Árbol de rutas, matriz HTTP y reglas por vista
│   ├── SECURITY_AND_SYNC.md            # OWASP, auth, media seguro y GitHub App Sync
│   └── ROADMAP.md                      # Plan en 2 Hitos, ADRs v2.1 y hallazgos iniciales
├── database/
│   ├── schema.sql                      # Esquema SQL definitivo (17 tablas)
│   └── seeds/                          # create-admin.mjs (bcryptjs) y dev-seed.mjs (limpio)
├── storage/                            # Persistente externo (ignorado en Git)
│   ├── media/projects/                 # Imágenes WebP
│   └── documents/                      # PDF activo del CV
├── src/
│   ├── styles/                         # tokens.css · base.css · components.css · admin.css
│   ├── i18n/                           # config.ts · routes.ts · dictionaries/es.ts · dictionaries/en.ts
│   ├── views/                          # Vistas públicas reutilizables parametrizadas por locale
│   ├── layouts/                        # PublicLayout · MinimalCardLayout · AdminLayout
│   ├── components/                     # public/ · admin/ · ui/
│   ├── server/                         # db.ts · auth.ts · security.ts · media.ts · repositories/ · github/
│   ├── middleware.ts                   # Cabeceras OWASP y guardia /dashboard/* · /logout
│   └── pages/                          # Rutas SSR públicas, /go/*, /media/*, /api/contacto, /login, /logout, /dashboard/*
├── AGENTS.md                           # Protocolo operativo y reglas innegociables
├── ARCHITECTURE.md                     # Este documento
├── CHANGELOG.md                        # Historial de versiones
└── README.md                           # Guía de onboarding y operación local
```

---

## 5. Pilares Técnicos y Documentación Detallada

| Pilar | Resumen Clave | Especificación Completa |
| :--- | :--- | :--- |
| **Diseño y Frontend** | Paleta oscura **Identidad VF**, `.title-3d` solo en `<h1>`, menú móvil `<details>` (`Menú ☰`), Lightbox `popover="auto"`, WCAG AA/AAA (`>= 44×44px`, `>= 16px`, sin CAPTCHA). | [docs/DESIGN_SYSTEM.md](./docs/DESIGN_SYSTEM.md) |
| **Base de Datos** | 17 tablas normalizadas (`login_attempts` y tablas overlay i18n incluidas), transacción anti-bucles para cambio de `slug` con `ROLLBACK` y CTE normalizada con `NULLIF` para `/sobre-mi`. | [docs/DATABASE.md](./docs/DATABASE.md) |
| **Rutas y Endpoints** | Sitio público, `/go/*` (`302`, `inline`/`attachment`, vCard `.vcf`, tarjeta QR), `/media/[...path]` inmutable, `/robots.txt`, `/sitemap.xml`, `/health`, `POST /api/contacto` (`303`), `/login`, `/logout` y panel `/dashboard/*`. | [docs/ROUTES_AND_API.md](./docs/ROUTES_AND_API.md) |
| **Seguridad y Sync** | Cabeceras OWASP, cookie HMAC-SHA256 con huella parcial de `password_hash`, CSRF + `Origin`/`Host`, sanitización Markdown, *magic bytes* WebP/PDF y motor GitHub App (`GET_LOCK`, `PORTFOLIO.md` → `.github/portfolio.md`). | [docs/SECURITY_AND_SYNC.md](./docs/SECURITY_AND_SYNC.md) |
| **Hoja de Ruta y ADRs** | Entrega en 2 Hitos (5 fases), los 11 overrides consolidados del Anexo v2.1 y hallazgos iniciales del repositorio. | [docs/ROADMAP.md](./docs/ROADMAP.md) |

---

## 6. Entrega en 2 Hitos

- **Hito 1 — Lanzamiento a Producción (Fases 1 a 4):** Configuración SSR + esquema de 14 tablas + Design System, sitio público Zero-JS con seeds limpios, contacto on-site + `/go/*` + `/media/*`, y panel `/dashboard/*` completo con seguridad OWASP y galería WebP.
- **Hito 2 — Automatización GitHub App (Fase 5):** Motor de sincronización con `@octokit/app`, GraphQL `nodes(ids:)`, `GET_LOCK`, descarga incremental WebP y estadísticas reales de lenguajes en `/sobre-mi`.

> [!TIP]
> Consulta el desglose fase por fase, los criterios de salida y los ajustes pendientes de Fase 1 en [docs/ROADMAP.md](./docs/ROADMAP.md).
