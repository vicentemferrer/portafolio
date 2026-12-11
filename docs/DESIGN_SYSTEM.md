# Sistema de Diseño y Frontend Zero-JS

[← Índice Docs](./README.md) · [Arquitectura](../ARCHITECTURE.md) · [Rutas y Vistas](./ROUTES_AND_API.md)

---

## Índice

- [1. Principios de Diseño y Audiencia Dual](#1-principios-de-diseño-y-audiencia-dual)
- [2. Paleta Oficial: "Identidad VF"](#2-paleta-oficial-identidad-vf)
- [3. Tokens CSS (`src/styles/tokens.css`)](#3-tokens-css-srcstylestokenscss)
- [4. Reglas del Efecto 3D Plano (`.title-3d`)](#4-reglas-del-efecto-3d-plano-title-3d)
- [5. Accesibilidad Prioritaria (WCAG AA/AAA)](#5-accesibilidad-prioritaria-wcag-aaaaa)
- [6. Patrones Interactivos Zero-JS](#6-patrones-interactivos-zero-js)
- [7. Layouts Base y Responsividad](#7-layouts-base-y-responsividad)
- [8. Checklist de Validación Frontend](#8-checklist-de-validación-frontend)

---

## 1. Principios de Diseño y Audiencia Dual

La interfaz atiende simultáneamente a **clientes freelance locales** (frecuentemente personas mayores o personal administrativo no técnico) y a **reclutadores / pares técnicos**.

- **Zero-JS por defecto:** El sitio público entrega **0 KB de JavaScript**. Toda la interactividad se resuelve con HTML5 semántico, CSS nativo y capacidades estándar del navegador.
- **Idioma único:** 100 % de las etiquetas públicas y administrativas en **Español**.
- **Indentación estricta:** Todos los archivos `.astro`, `.html`, `.css`, `.ts` y `.sql` usan **Tabs (`\t`)**.

> [!IMPORTANT]
> **Regla de Consistencia Oscura (Override v2.1):** El **100 %** de las vistas (`/`, `/proyectos`, `/proyectos/[slug]`, `/sobre-mi`, `/cotizar`, `/go/tarjeta`, `/404`, `/500`, `/login` y `/dashboard/*`) se renderizan exclusivamente con la paleta oscura **Identidad VF**. Los mockups en fondo blanco de `/proyectos/[slug]` y `/sobre-mi` son únicamente referencia de estructura y jerarquía visual.

---

## 2. Paleta Oficial: "Identidad VF"

Calibrada desde el isotipo bicolor de marca (`#18C0A2` + `#FF453E` sobre azul petróleo profundo `#0E2A3F`), evitando `#000000` y `#FFFFFF` puros (previniendo fatiga visual / *halation*):

| Grupo | Token CSS | Valor | Uso Principal |
| :--- | :--- | :--- | :--- |
| **Superficies** | `--bg-base` | `#081B29` | Fondo general del documento |
| | `--bg-surface` | `#0E2A3F` | Tarjetas, cajas laterales, formularios y header |
| | `--bg-surface-elevated` | `#143752` | Hover de tarjetas, elementos destacados y modales |
| | `--border-subtle` | `#1D4666` | Divisores suaves y bordes de tarjeta |
| | `--border-strong` | `#2B5B80` | Inputs, bordes activos y separadores de tabla |
| **Tipografía** | `--text-primary` | `#F0F6FA` | Titulares y cuerpo de lectura principal |
| | `--text-secondary` | `#A9C2D4` | Subtítulos, descripciones y metadatos |
| | `--text-muted` | `#7898B0` | Notas auxiliares y timestamps |
| **Identidad VF** | `--accent-3d-shadow` | `#0F766E` | Sombra sólida 3D exclusiva de `.title-3d` |
| | `--accent-neon` | `#18C0A2` | CTA primario, bordes activos y anillo `:focus-visible` |
| | `--accent-neon-hover` | `#24D6B5` | Hover de botón primario |
| | `--accent-neon-soft` | `rgba(24, 192, 162, 0.13)` | Fondos suaves de badges y filtros activos |
| | `--accent-coral` | `#FF453E` | Acento secundario del isotipo y botón CTA del header |
| | `--accent-coral-soft` | `rgba(255, 69, 62, 0.14)` | Fondo suave del CTA `[ Cotizar proyecto ]` |
| | `--text-on-accent` | `#081B29` | Texto sobre botones de acento (contraste > 7.5:1) |
| **Estados** | `--status-success` | `#10B981` | Confirmaciones, estados publicados y sync OK |
| | `--status-warning` | `#F59E0B` | Alertas, vista previa borrador y sync parcial |
| | `--status-danger` | `#EF4444` | Errores de validación, borrados y sync fallido |
| | `--status-danger-hover` | `#B91C1C` | Hover accesible AA en `.btn-danger` |
| | `--status-danger-text` | `#FCA5A5` | Texto en `.btn-danger-ghost` (ej. `Cerrar sesión`) |

---

## 3. Tokens CSS (`src/styles/tokens.css`)

```css
:root {
	/* Superficies — Identidad VF (Azul Petróleo + Menta + Coral) */
	--bg-base: #081B29;
	--bg-surface: #0E2A3F;
	--bg-surface-elevated: #143752;
	--border-subtle: #1D4666;
	--border-strong: #2B5B80;

	/* Tipografía */
	--text-primary: #F0F6FA;
	--text-secondary: #A9C2D4;
	--text-muted: #7898B0;

	/* Identidad de Marca VF y Efecto 3D Plano */
	--accent-3d-shadow: #0F766E;
	--accent-neon: #18C0A2;
	--accent-neon-hover: #24D6B5;
	--accent-neon-soft: rgba(24, 192, 162, 0.13);
	--accent-coral: #FF453E;
	--accent-coral-soft: rgba(255, 69, 62, 0.14);
	--text-on-accent: #081B29;

	/* Estados semánticos */
	--status-success: #10B981;
	--status-warning: #F59E0B;
	--status-danger: #EF4444;
	--status-danger-hover: #B91C1C;
	--status-danger-text: #FCA5A5;

	/* Layout y Espaciado */
	--container-max: 72rem;
	--header-height: 4.5rem;
	--radius-sm: 0.375rem;
	--radius-md: 0.625rem;

	/* Familias tipográficas del sistema (0 KB webfont overhead) */
	--font-display: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
	--font-body: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
	--font-mono: ui-monospace, "Cascadia Code", "Source Code Pro", monospace;
}
```

---

## 4. Reglas del Efecto 3D Plano (`.title-3d`)

- **Dónde SÍ:** Exclusivamente en titulares `<h1>` principales (máximo 6–8 palabras en 2 líneas).
- **Dónde NO:** Prohibido en párrafos, subtítulos, etiquetas de menú, botones o títulos de tarjeta.

```css
.title-3d {
	color: var(--text-primary);
	font-family: var(--font-display);
	font-size: clamp(2rem, 5vw, 3.75rem);
	font-weight: 800;
	line-height: 1.08;
	letter-spacing: -0.02em;
	text-transform: uppercase;
	text-shadow: 3px 3px 0px var(--accent-3d-shadow);
}

@media (max-width: 48rem) {
	.title-3d {
		text-shadow: 2px 2px 0px var(--accent-3d-shadow);
	}
}
```

---

## 5. Accesibilidad Prioritaria (WCAG AA/AAA)

| Regla | Especificación Obligatoria |
| :--- | :--- |
| **Sin íconos huérfanos** | El botón móvil en sitio público **y** en `/dashboard/*` siempre muestra texto explícito: `Menú ☰`. |
| **Áreas táctiles mínimas** | `>= 44px × 44px` en todos los controles; `>= 48px` en tarjetas checkbox de `/cotizar`; `>= 52px` en botones de `/go/tarjeta`. |
| **Tipografía legible** | Base `>= 16px` (`17–18px` en lectura), `line-height: 1.6`, ancho máximo de párrafo `65ch`. |
| **Formularios claros** | `<label>` siempre visible (nunca depender solo del `placeholder`). Cero CAPTCHAs visuales. |
| **Navegación por teclado** | `.skip-link` (*"Saltar al contenido principal"*) y `:focus-visible` con `outline: 2px solid var(--accent-neon); outline-offset: 3px;`. |
| **Movimiento reducido** | Respetar siempre `@media (prefers-reduced-motion: reduce)`. |
| **HTML5 semántico** | Uso estricto de `<header>`, `<nav>`, `<main>`, `<section>`, `<article>`, `<aside>`, `<footer>`, `<figure>`, `<figcaption>`, `<dl>`, `<time>`. Prohibido usar `<div>`/`<span>` clicables. |

---

## 6. Patrones Interactivos Zero-JS

| Interacción | Mecanismo Nativo Obligatorio | Nota Técnica (v2.1) |
| :--- | :--- | :--- |
| **Menú móvil (público y `/dashboard`)** | `<details>` + `<summary>` estilizado como drawer/panel | Garantiza compatibilidad en teléfonos antiguos (iOS 15/16). **No** usar `popover="auto"` para navegación. |
| **Lightbox de capturas (`/proyectos/[slug]`)** | `popover="auto"` + `popovertarget` + `::backdrop` | Botón explícito `Cerrar (Esc) ×`; degradación elegante porque la imagen ya existe en el DOM. |
| **FAQ y Ficha Técnica móvil** | `<details>` + `<summary>` | Colapsable sin scripts. |
| **Filtros de `/proyectos`** | Enlaces `<a href="/proyectos?...">` con `aria-current="page"` | Franja `<p role="status">` + botón `Quitar filtro y ver todos` obligatorios cuando hay filtro activo. |
| **Envío de formularios** | `<form method="POST">` + patrón **PRG (`303 See Other`)** | Evita envíos duplicados al recargar; validación HTML nativa + servidor. |
| **Excepción en `/dashboard/*`** | Mejora progresiva mínima opcional | Permitida solo si no existe equivalente limpio en HTML/CSS (ej. indicador durante sync o preview local de archivo). |

---

## 7. Layouts Base y Responsividad

1. **`PublicLayout.astro`:** `.skip-link`, `<header>` sticky (`backdrop-filter: blur(8px)`), menú móvil `<details>`, `<main id="contenido-principal">`, `<footer>` alimentado por `site_settings` y meta tags Open Graph (`/og-default.png`) + Twitter Card dinámicos.
2. **`MinimalCardLayout.astro`:** Contenedor centrado (`max-width: 30rem`) sin header ni footer extenso. Exclusivo para `/go/tarjeta` y `/login`.
3. **`AdminLayout.astro`:** Navegación fija de 6 secciones, badge numérico de consultas nuevas (`status = 'new'`), botón móvil `Menú ☰` (`<details>`), alertas flotantes (`.toast-pill`), enlace de retorno al sitio y formulario `POST /logout`.

> [!NOTE]
> **Tablas responsivas en `/dashboard/*`:** Todas las tablas (`/dashboard/github`, `/dashboard/projects`, `/dashboard/inquiries`, `/dashboard/technologies`) tienen scroll horizontal controlado en tablet y se **transforman en tarjetas apiladas** en móvil (`< 48rem`).

---

## 8. Checklist de Validación Frontend

- [x] **0 KB JS** verificado en el sitio público (navegación móvil, lightbox, FAQ, filtros y formularios operativos con JS desactivado; `dist/client` sin archivos `.js`).
- [x] **Paleta oscura Identidad VF** uniforme en todas las vistas (públicas, errores, `/go/tarjeta`, `/login` y `/dashboard/*`).
- [x] **Accesibilidad:** texto `>= 16px`, áreas táctiles `>= 44×44px`, sin `.title-3d` fuera de `<h1>`, `:focus-visible` evidente.
- [x] **Sin enlaces rotos en `/sobre-mi`:** lenguajes con `published_projects_count = 0` se renderizan como bloque estático `<div>`.
- [x] **Filtro transparente en `/proyectos`:** franja `role="status"` y retorno claro a `/proyectos`.
- [x] **Privacidad de repositorios:** si `show_repo_link = FALSE`, `repo_url` no existe en el HTML renderizado.
- [x] **Markdown sanitizado:** ningún script o atributo `on*` de `content_md` se renderiza ni ejecuta.
- [x] **Indentación con Tabs (`\t`)** en plantillas, hojas de estilo y scripts.
