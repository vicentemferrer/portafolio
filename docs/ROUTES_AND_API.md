# Árbol de Rutas, Endpoints y Especificación de Vistas

[← Índice Docs](./README.md) · [Arquitectura](../ARCHITECTURE.md) · [Sistema de Diseño](./DESIGN_SYSTEM.md)

---

## Índice

- [1. Mapa Jerárquico de Rutas](#1-mapa-jerárquico-de-rutas)
- [2. Matriz HTTP y Fuentes de Datos](#2-matriz-http-y-fuentes-de-datos)
- [3. Comportamiento de la Navegación Principal](#3-comportamiento-de-la-navegación-principal)
- [4. Reglas Funcionales por Vista](#4-reglas-funcionales-por-vista)

---

## 1. Mapa Jerárquico de Rutas

```text
/                                   # Portada ejecutiva (Hero + 3 Destacados + Servicios + Bio breve + Contacto)
├── /proyectos                      # Catálogo con filtros nativos (?categoria=... & ?tech=...)
│   └── /proyectos/[slug]           # Caso de estudio (301 desde slugs antiguos + ?preview=1 para admin)
├── /sobre-mi                       # Biografía, proceso en 4 pasos, CV y lenguajes reales clicables
├── /cotizar                        # Formulario guiado + contacto directo + FAQ (<details>)
├── /gracias                        # Confirmación de envío (te contactaré a la brevedad + inicio/proyectos)
├── /en                             # Versión en inglés (wrappers hacia src/views/*.astro con locale="en")
│   ├── /en/projects                # Catálogo EN (?category=... & ?tech=...)
│   ├── /en/projects/[slug]         # Caso de estudio EN (301 conservando /en/projects/...)
│   ├── /en/about                   # Perfil EN + CV ?lang=en
│   ├── /en/quote                   # Formulario de cotización EN
│   └── /en/thanks                  # Confirmación post-envío EN
│
├── /go                             # Módulo de enlaces cortos, CV y tarjeta digital
│   ├── /go/cv                      # PDF activo (inline por defecto; attachment con ?download=1)
│   ├── /go/contacto                # vCard (.vcf) generada al vuelo desde site_settings
│   ├── /go/tarjeta                 # Tarjeta móvil minimalista (5 botones táctiles >= 52px)
│   └── /go/[slug]                  # Redirección HTTP 302 con conteo de clics
│
├── /media/[...path]                # Servicio seguro de imágenes WebP desde storage externo
├── /api/contacto                   # [POST] Recepción anti-spam -> PRG 303 + alerta webhook opcional
├── /robots.txt                     # Reglas SEO para rastreadores + enlace a /sitemap.xml
├── /sitemap.xml                    # Sitemap XML dinámico (vistas públicas + proyectos publicados)
├── /health                         # [GET] Healthcheck JSON (verificación servidor + MySQL)
│
├── /login                              # [GET, POST] Login con bloqueo persistente (login_attempts)
├── /logout                             # [POST] Cierre de sesión protegido (CSRF + Origin)
├── /dashboard                          # Panel privado (cookie HMAC-SHA256 + CSRF; sin registro público)
│   ├── /dashboard                      # Dashboard KPI (repos, proyectos, consultas nuevas, último sync)
│   ├── /dashboard/github               # Espejo de repos, toggles de estadísticas, sync global/unitario y logs
│   │   └── /dashboard/github/sync      # [POST] Sincronización protegida por MySQL GET_LOCK
│   ├── /dashboard/projects             # Listado unificado (github, contribution, manual) y orden
│   │   ├── /dashboard/projects/new     # [GET, POST] Alta manual o colaboración
│   │   └── /dashboard/projects/[id]    # [GET, POST] Edición editorial, slug 301, testimonio y galería WebP
│   ├── /dashboard/technologies         # Catálogo technologies + toggle is_hidden
│   ├── /dashboard/inquiries            # Bandeja on-site (estados, notas, 1-clic WhatsApp / mailto)
│   └── /dashboard/settings             # site_settings, carga de PDF del CV y CRUD de short_links
│
└── Errores Globales
    ├── /404                        # Página no encontrada amigable en español
    └── /500                        # Error temporal con acceso directo a WhatsApp y retorno a /
```

---

## 2. Matriz HTTP y Fuentes de Datos

| Ruta | Método | Layout | Acceso | Reglas HTTP y Datos |
| :--- | :--- | :--- | :--- | :--- |
| `/` | `GET` | `PublicLayout` | Público | Top 3 `projects` (`is_published=1`, `is_featured=1`, `display_order ASC`), `site_settings`, `?enviado=1`. |
| `/proyectos` | `GET` | `PublicLayout` | Público | `projects`, `project_technologies`, `technologies`. Filtros `?categoria=` y `?tech=`. |
| `/proyectos/[slug]` | `GET` | `PublicLayout` | Público / Admin | `projects`, `project_media`, `project_slug_redirects`. `old_slug` publicado → **`301`**. Borrador sin sesión → **`404`**; admin con `?preview=1` ve banner borrador. |
| `/sobre-mi` | `GET` | `PublicLayout` | Público | CTE normalizada v2.1 (`repository_languages` + `technologies` + conteo publicados) y `site_settings`. |
| `/cotizar` | `GET` | `PublicLayout` | Público | `site_settings`, errores por campo y valores preservados vía cookie flash `vf_contact_flash`. |
| `/gracias` | `GET` | `PublicLayout` | Público | Página de confirmación post-envío (`noindex`, saludo personalizado vía cookie flash + CTAs `/` y `/proyectos`). |
| `/go/cv` | `GET` | Binario | Público | `Cache-Control: no-cache`, `ETag` (`cv_sha256`), `inline` o `attachment` (`?download=1`). |
| `/go/contacto` | `GET` | Binario | Público | `Content-Type: text/vcard; charset=utf-8` generado desde `site_settings`. |
| `/go/tarjeta` | `GET` | `MinimalCardLayout` | Público | `site_settings` + `short_links`. |
| `/go/[slug]` | `GET` | Redirect | Público | Incrementa `short_links.clicks` y responde **`302`** (nunca `301`). |
| `/media/[...path]` | `GET` | Binario | Público | Storage externo validado contra *path traversal*. `Cache-Control: public, max-age=31536000, immutable`. |
| `/api/contacto` | `POST` | Redirect | Público | Honeypot + timestamp firmado + `ip_hash` rate-limit → `contact_inquiries` → webhook (`<= 3000 ms`) → **`303 See Other`** (`/gracias` o retorno con flash). |
| `/robots.txt` | `GET` | Texto | Público | Reglas de rastreo (bloquea `/dashboard/`, `/login`, `/logout`, `/go/tarjeta`, `/gracias`, `/api/`) y apunta a `/sitemap.xml`. |
| `/sitemap.xml` | `GET` | XML | Público | Sitemap dinámico con vistas públicas y `/proyectos/[slug]` publicados (`is_published = 1`). |
| `/health` | `GET` | JSON | Público | Sonda de disponibilidad (`200` `{"status":"ok","db":"up"}` o `503` si falla MySQL; `Cache-Control: no-store`). |
| `/login` | `GET`, `POST` | `MinimalCardLayout` | Público | `bcryptjs` (coste `12`) + `login_attempts` (5 fallos) + cookie HMAC-SHA256. |
| `/logout` | `POST` | Redirect | Sesión Admin | Protegido por `src/middleware.ts` (`CSRF` + `Origin`/`Host`) → `303 /login`. |
| `/dashboard/*` | `GET`, `POST` | `AdminLayout` | Sesión Admin | Protegido por `src/middleware.ts`, token CSRF por sesión y validación `Origin`/`Host`. |

---

## 3. Comportamiento de la Navegación Principal

| Etiqueta | Destino | Comportamiento |
| :--- | :--- | :--- |
| `VICENTE FERRER // SOFTWARE` | `/` | Vuelve a portada o sube al inicio. |
| `Proyectos` | `/proyectos` | Abre el catálogo completo filtrable por categoría y tecnología. |
| `Servicios` | `/#servicios` | Scroll suave o navegación al bloque de servicios. |
| `Sobre mí` | `/sobre-mi` | Trayectoria, metodología en 4 pasos, CV y lenguajes reales. |
| `Contacto` | `#contacto` | Desplaza al cierre de contacto (en `/cotizar` enlaza al formulario). |
| `[ Cotizar proyecto ]` | `/cotizar` | CTA principal hacia el formulario guiado. |

---

## 4. Reglas Funcionales por Vista

- **Portada (`/`):** Hero con `.title-3d` y 2 CTAs (`Ver Proyectos ↓` y `Hablar por WhatsApp`), 3 proyectos destacados, 3 tarjetas de servicios en lenguaje cotidiano, bloque de confianza breve y contacto rápido.
- **Catálogo (`/proyectos`):** Chips de categoría y tecnología (`min-height: 44px`), estado activo `aria-current="page"`, franja obligatoria `<p role="status">` con enlace `Quitar filtro y ver todos` y estado vacío seguro ante filtros manipulados.
- **Caso de Estudio (`/proyectos/[slug]`):** 2 columnas en desktop (`2fr 1fr`), narrativa orientada a negocio + técnica (`content_md` sanitizado), bloque condicional *"Mi aporte en este proyecto"* (`source_type = 'contribution'`), galería con Lightbox `popover="auto"`, Ficha Técnica lateral (colapsada en `<details>` arriba en móvil), testimonio condicional y ocultamiento estricto de `repo_url` cuando `show_repo_link = FALSE`.
- **Sobre Mí (`/sobre-mi`):** Foto, biografía directa, enlaces `/go/cv` y `/go/whatsapp`, proceso numerado `<ol>` en 4 pasos y tarjetas de lenguajes reales clicables **solo** si `published_projects_count > 0`.
- **Cotizar (`/cotizar`):** Checkboxes tipo tarjeta (`>= 48px`), descripción con `<label>` visible, campos alineados a `contact_inquiries` (`name`, `contact_channel`, `contact_info`), anti-spam invisible, caja de contacto directo y FAQ en `<details>`.
- **Tarjeta (`/go/tarjeta`):** 5 botones de ancho completo (`>= 52px`): Llamar (`tel:`), WhatsApp, Correo (`mailto:`), Guardar contacto (`/go/contacto`) y Ver portafolio (`/`).
- **Panel Admin (`/dashboard/*`):** Vistas de resumen, GitHub Sync, proyectos (con `sync_mode`, slugs `301` y galería WebP), tecnologías (`is_hidden`), consultas on-site (con botones 1-clic WhatsApp/`mailto:`) y configuración (CV PDF + `short_links`).
