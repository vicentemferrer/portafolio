# Seguridad OWASP, Media y Motor GitHub Sync

[← Índice Docs](./README.md) · [Arquitectura](../ARCHITECTURE.md) · [Base de Datos](./DATABASE.md)

---

## Índice

- [1. Cabeceras HTTP y Middleware](#1-cabeceras-http-y-middleware)
- [2. Autenticación Persistente, CSRF y Fuerza Bruta](#2-autenticación-persistente-csrf-y-fuerza-bruta)
- [3. Anti-Spam y Notificaciones Sin SMTP](#3-anti-spam-y-notificaciones-sin-smtp)
- [4. Sanitización de Markdown y Media Seguro](#4-sanitización-de-markdown-y-media-seguro)
- [5. Motor de Sincronización GitHub App (Hito 2)](#5-motor-de-sincronización-github-app-hito-2)
- [6. Matriz de Pruebas Adversariales](#6-matriz-de-pruebas-adversariales)

---

## 1. Cabeceras HTTP y Middleware

`src/middleware.ts` intercepta las peticiones entrantes para proteger `/login`, `/logout` y `/dashboard/*` (además de validar origen en `POST /api/contacto`) e inyectar cabeceras de endurecimiento en todas las respuestas:

| Cabecera | Política |
| :--- | :--- |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | Restrictiva (deshabilita cámara, micrófono, geolocalización, etc.) |
| `Content-Security-Policy` | Estricta; sin `script-src 'unsafe-inline'` en el sitio público |

---

## 2. Autenticación Persistente, CSRF y Fuerza Bruta

> [!WARNING]
> **Sin estado en memoria de Node:** Ni las sesiones ni los bloqueos de fuerza bruta pueden guardarse en memoria RAM (en hosting cPanel/Passenger los procesos se reinician frecuentemente).

- **Alta de administradores:** Sin ruta pública de registro; creación exclusiva vía CLI (`database/seeds/create-admin.mjs`).
- **Hashing de contraseñas:** **`bcryptjs`** (coste `12`, JS puro sin dependencias nativas ni `node-gyp`, límite explícito de 72 bytes UTF-8).
- **Sesión `/dashboard/*`:** Cookie firmada **HMAC-SHA256** (`HttpOnly`, `Secure` en producción o proxy HTTPS, `SameSite=Lax`) que incluye `user_id`, fecha de expiración y una huella parcial de `password_hash` para invalidar automáticamente todas las sesiones activas al rotar la contraseña (alternativa documentada: tabla `admin_sessions`).
- **Bloqueo por fuerza bruta:** Registro persistente en tabla `login_attempts` (bloqueo temporal tras **5 intentos fallidos** por `ip_hash` o `email`). Mensajes de error genéricos sin enumeración de usuarios.
- **Protección CSRF (doble capa):** Todo formulario `POST` en `/dashboard/*` y `/logout` incluye y valida un token CSRF vinculado a la sesión activa, además de verificar dinámicamente `Origin` / `Host` / `x-forwarded-proto` / `Sec-Fetch-Site` (también aplicado a `POST /login` y `POST /api/contacto`).

---

## 3. Anti-Spam y Notificaciones Sin SMTP

### Defensa en `POST /api/contacto` (Sin CAPTCHA visual)
1. **Honeypot accesible:** Campo `website_url` oculto visualmente con `.sr-only` (no `display: none`), `tabindex="-1"`, `autocomplete="off"`.
2. **Tiempo mínimo humano:** Campo oculto con *timestamp* firmado en servidor (rechaza envíos menores a `2–3 s`).
3. **Rate-limit persistente:** Control de frecuencia por `ip_hash` (SHA-256 con `IP_HASH_SALT`) consultando `contact_inquiries`.
4. **Respuesta PRG:** Redirección `303 See Other` hacia la vista de origen con `?enviado=1` o `?error=...`.

### Alerta Privada Instantánea (Sin SMTP)
Tras persistir una consulta válida, se dispara opcionalmente una alerta HTTP **no bloqueante** hacia un canal privado del administrador (ntfy.sh, Telegram Bot o Discord) configurado en `.env`:

- Variables: `INQUIRY_ALERT_WEBHOOK_URL` e `INQUIRY_ALERT_WEBHOOK_TOKEN`.
- **Timeout máximo:** `3000 ms`.
- **Tolerancia a fallos:** Cualquier error de red o timeout se registra en log interno pero nunca interrumpe ni degrada la redirección PRG del visitante.

---

## 4. Sanitización de Markdown y Media Seguro

- **Markdown (`content_md`):** Pipeline de renderizado con lista blanca estricta de etiquetas y atributos seguros. Bloquea `<script>`, `<iframe>`, manejadores `on*` y esquemas `javascript:` / `data:`.
- **Imágenes (`src/server/media.ts`):**
	- Validación por *magic bytes* (nunca confiar solo en extensión o `Content-Type`).
	- Límite máximo: `5 MB`.
	- Re-codificación obligatoria a **WebP** con `sharp` (eliminando metadatos EXIF).
	- Almacenamiento en `storage/media/projects/` y limpieza de archivos huérfanos.
- **CV en PDF (`/dashboard/settings` → `/go/cv` y `/go/cv?lang=en`):** Validación de cabecera `%PDF-`, límite de tamaño acotado, aislamiento físico por idioma (`cv-es-<hash>.pdf` y `cv-en-<hash>.pdf`) y cálculo de `ETag` (`cv_sha256` / `cv_sha256_en`) + `Content-Language` en `storage/documents/`.
- **Servicio seguro (`/media/[...path]`):** Normalización canónica (`path.resolve`) y verificación estricta de prefijo dentro de `STORAGE_DIR` para bloquear *path traversal* (`../`, `%2e%2e%2f`, rutas absolutas).

---

## 5. Motor de Sincronización GitHub App (Hito 2)

```mermaid
flowchart TD
	Trigger["POST /dashboard/github/sync\n(Admin + CSRF)"] --> Stale["Marcar sync_logs 'running' > 5 min\ncomo 'failed' (timeout)"]
	Stale --> Lock{"MySQL GET_LOCK\n'portfolio_github_sync'"}
	Lock -- "Ocupado" --> Abort["Responder aviso:\nsync ya en curso"]
	Lock -- "Adquirido" --> Auth["@octokit/app\nJWT RS256 -> Installation Token"]
	Auth --> Scope{"Ámbito de sync"}
	Scope -- "Global (all)" --> Rest["REST /installation/repositories\nSolo repos activos (excluye archivados)\nActualiza espejo local preservando metadatos"]
	Scope -- "Individual (repository)" --> RepoRest["REST /repos/owner/repo\n+ GraphQL (lenguajes, topics y PORTFOLIO.md)"]
	RepoRest --> Diff["Sync incremental por SHA\nRespetar manual_override\nPORTFOLIO.md manda sobre topics"]
	Rest --> Log["Guardar métricas y rate_limit_remaining\nen sync_logs + RELEASE_LOCK"]
	Diff --> Log
```

### Reglas Operativas del Motor Sync
1. **Sin webhooks entrantes:** Disparo 100 % manual desde `/dashboard/github/sync`.
2. **Prioridad unificada del documento de portafolio (v2.1):**
	```graphql
	rootPortfolioDoc: object(expression: "HEAD:PORTFOLIO.md") {
		... on Blob { oid text }
	}
	githubPortfolioDoc: object(expression: "HEAD:.github/portfolio.md") {
		... on Blob { oid text }
	}
	```
	Precedencia estricta: `PORTFOLIO.md` → `.github/portfolio.md`.
3. **Incrementalidad obligatoria:** Compara `portfolio_doc_sha`, `cover_source_blob_sha` y `source_blob_sha` antes de parsear o descargar archivos.
4. **Protección editorial:** Si `projects.sync_mode = 'manual_override'`, la sincronización no sobrescribe campos editados por el administrador.
5. **Sync en dos pasos (bajo demanda y liviano):**
	- **Sync global (`scope = 'all'`):** Descubre y actualiza únicamente el espejo de repositorios activos (`!is_archived`) vía REST, preservando metadatos GraphQL y preferencias previas (`include_in_language_stats`).
	- **Sync individual (`scope = 'repository'`):** Consulta `GET /repos/{owner}/{repo}` + GraphQL solo para ese repositorio, sincroniza lenguajes (heredando `is_hidden`), importa/actualiza el proyecto desde `PORTFOLIO.md` (priorizando `technologies` del documento sobre `topics`, que solo sirven de respaldo contra el catálogo existente) y descarga la galería incremental por SHA.

---

## 6. Matriz de Pruebas Adversariales

Vectores obligatorios a validar durante la Fase 4 del flujo de trabajo en cada módulo correspondiente:

| Superficie | Vector de Ataque a Probar | Resultado Esperado |
| :--- | :--- | :--- |
| Filtros `/proyectos` y `/dashboard/*` | Inyección SQL en `?tech=`, `?categoria=` y formularios | Consultas parametrizadas; cero fuga o error SQL expuesto. |
| `content_md` | `<script>`, `<img onerror=...>`, enlaces `javascript:` | HTML sanitizado; cero ejecución en navegador. |
| `/media/[...path]` | `../../.env`, `%2e%2e%2f`, rutas absolutas Windows/POSIX | Rechazo inmediato `400`/`404`; nunca sale de `STORAGE_DIR`. |
| `/login` y `POST /dashboard/*` | 6 intentos fallidos; POST sin CSRF o con `Origin` externo | Bloqueo en `login_attempts`; rechazo `403`. |
| Renombrado de `slug` | `newSlug === oldSlug`; colisión con slug de otro proyecto | No-op seguro o error amigable con `ROLLBACK`; cero bucles `301`. |
| `POST /api/contacto` | Honeypot lleno, envío `< 2s`, ráfaga desde misma IP | Rechazo silencioso o rate-limit; PRG intacto. |
| Subida de imágenes / CV | Archivo `.php`/HTML renombrado a `.png` o `.pdf`; > 5 MB | Rechazo por *magic bytes* / límite de tamaño. |
| `POST /dashboard/github/sync` | Dos peticiones simultáneas; registro `running` > 5 min | `GET_LOCK` serializa; registro colgado se marca `failed`. |
