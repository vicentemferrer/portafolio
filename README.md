# Portafolio Web — Vicente Ferrer (`vicentemferrer`)

> Portafolio profesional y plataforma de cotizaciones construida con **Astro SSR (`@astrojs/node`)**, **TypeScript estricto** y **MySQL**. Estrategia **Zero-JS** en el sitio público, accesibilidad **WCAG AA/AAA**, consultas 100 % on-site sin SMTP y sincronización bajo demanda vía GitHub App.

![Astro 7.4](https://img.shields.io/badge/Astro-7.4_SSR-BC52EE?style=flat-square)
![Node.js >=22.23](https://img.shields.io/badge/Node.js-%3E%3D22.23.4-339933?style=flat-square)
![TypeScript Strict](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square)
![MySQL 8.4](https://img.shields.io/badge/MySQL-8.4.3_Laragon-4479A1?style=flat-square)
![Zero-JS](https://img.shields.io/badge/Public_UI-Zero--JS-18C0A2?style=flat-square)

---

## Índice

- [Documentación del Repositorio](#documentación-del-repositorio)
- [Características Principales](#características-principales)
- [Requisitos Previos](#requisitos-previos)
- [Puesta en Marcha y Comandos](#puesta-en-marcha-y-comandos)
- [Variables de Entorno Previstas](#variables-de-entorno-previstas)
- [Hoja de Ruta](#hoja-de-ruta)

---

## Documentación del Repositorio

La documentación está organizada desde el día 1 en dos niveles: **documentos raíz** (entrada, arquitectura, protocolo y versiones) y **especificaciones modulares** en `docs/`:

| Documento | Descripción |
| :--- | :--- |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Visión sistémica, diagrama global, stack y estructura objetivo. |
| [AGENTS.md](./AGENTS.md) | Protocolo operativo de 6 fases, reglas de diseño/dominio innegociables y seguridad OWASP. |
| [CHANGELOG.md](./CHANGELOG.md) | Registro histórico de cambios bajo *Keep a Changelog*. |
| [docs/README.md](./docs/README.md) | Hub de especificaciones detalladas: [Diseño](./docs/DESIGN_SYSTEM.md) · [Base de Datos](./docs/DATABASE.md) · [Rutas](./docs/ROUTES_AND_API.md) · [Seguridad y Sync](./docs/SECURITY_AND_SYNC.md) · [Roadmap](./docs/ROADMAP.md). |

---

## Características Principales

- **Zero-JS y Accesibilidad Prioritaria:** Navegación móvil universal (`<details>/<summary>` con `Menú ☰`), Lightbox nativo (`popover="auto"`), áreas táctiles `>= 44×44px`, texto `>= 16px` y paleta oscura unificada **"Identidad VF"**.
- **Gestión de Proyectos y Slugs Seguros:** Soporte para proyectos propios, colaboraciones y manuales, redirecciones permanentes `301` sin bucles y galería WebP optimizada.
- **Contacto On-Site sin SMTP:** Formularios nativos `POST` con anti-spam invisible (sin CAPTCHAs), patrón PRG `303`, bandeja administrativa en `/dashboard/inquiries` y alerta opcional vía webhook privado.
- **Módulo `/go/*`:** Descarga/visualización de CV (`/go/cv`), vCard al vuelo (`/go/contacto`), tarjeta digital QR (`/go/tarjeta`) y enlaces cortos con conteo de clics (`/go/[slug]`).
- **Sincronización GitHub App (Hito 2):** Motor incremental bajo demanda protegido por MySQL `GET_LOCK` para repositorios, `PORTFOLIO.md` y estadísticas reales en `/sobre-mi`.

---

## Requisitos Previos

1. **Node.js `>= 22.23.4`** y **`pnpm`**.
2. **Laragon** ejecutando **MySQL `8.4.3`** con la base de datos local `portafolio` creada.

---

## Puesta en Marcha y Comandos

```bash
pnpm install
```

| Comando | Acción |
| :--- | :--- |
| `pnpm dev` | Inicia el servidor de desarrollo local en `http://localhost:4321` |
| `astro dev --background` | Inicia el servidor en segundo plano (`astro dev status`, `astro dev logs`, `astro dev stop`) |
| `pnpm check` / `pnpm astro check` | Verifica tipos TypeScript y plantillas `.astro` |
| `pnpm test` | Ejecuta la suite de pruebas unitarias y arquitectónicas (`vitest`) |
| `pnpm run seed:dev` | Puebla la BD local `portafolio` con datos ficticios limpios |
| `pnpm run admin:create` | Crea o actualiza una cuenta administrativa vía CLI (Argon2id) |
| `pnpm build` | Compila el servidor SSR standalone en `./dist/` |
| `pnpm start` | Ejecuta el servidor standalone compilado (`node ./dist/server/entry.mjs`) |
| `pnpm preview` | Previsualiza la compilación localmente |

---

## Variables de Entorno Previstas

> [!NOTE]
> Copia `.env.example` a `.env` para configurar tu entorno local (`portafolio`). Nunca commitear `.env`, contraseñas ni llaves privadas.

```env
# Base de datos MySQL (Laragon local)
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=portafolio
DB_USER=root
DB_PASSWORD=

# URL pública del sitio (canonicals, Open Graph y Origin)
SITE_URL=http://localhost:4321

# Seguridad y sesiones (/login, /dashboard/* y anti-spam)
SESSION_SECRET=
CONTACT_FORM_SECRET=
IP_HASH_SALT=

# Storage persistente externo (imágenes WebP y CV PDF)
STORAGE_DIR=./storage

# Alerta privada opcional para nuevas consultas on-site (sin SMTP, timeout <= 3000ms)
INQUIRY_ALERT_WEBHOOK_URL=
INQUIRY_ALERT_WEBHOOK_TOKEN=

# GitHub App (Hito 2 — Fase 5)
GITHUB_APP_ID=
GITHUB_APP_PRIVATE_KEY_PATH=
```

---

## Hoja de Ruta

| Hito | Fases | Estado | Alcance |
| :--- | :--- | :---: | :--- |
| **Base** | Día 1 | ✅ Completado | Configuración Astro SSR, análisis v2.1 y documentación oficial organizada. |
| **Hito 1** | Fase 1 | ✅ Completado | `output: 'server'`, `.env.example`, `src/server/db.ts`, `settings.repo.ts`, Design System **Identidad VF** y 3 layouts base. |
| **Hito 1** | Fase 2 | ✅ Completado | Sitio público Zero-JS (`/`, `/proyectos`, `/proyectos/[slug]`, `/sobre-mi`, `/cotizar`, `/404`, `/500`), Lucide SSR, Markdown seguro y `dev-seed.mjs`. |
| **Hito 1** | Fase 3 | ✅ Completado | Singleton `Database`, `POST /api/contacto` (anti-spam + PRG `303` + webhook), `/media/[...path]` y `/go/*`. |
| **Hito 1** | Fase 4 | ✅ Completado | CLI `create-admin.mjs`, middleware OWASP, auth HMAC-SHA256 + `login_attempts` + CSRF, media WebP, `/login`, `/logout` y panel `/dashboard/*` completo. |
| **Hito 2** | Fase 5 | ✅ Completado | Motor de sincronización GitHub App (`@octokit/app`, `GET_LOCK`, `PORTFOLIO.md`, WebP incremental) y estadísticas reales en `/sobre-mi`. |

Ver plan detallado, criterios de salida y decisiones técnicas en [docs/ROADMAP.md](./docs/ROADMAP.md).
