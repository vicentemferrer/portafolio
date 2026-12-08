# Índice de Documentación Técnica

[← Volver al README](../README.md) · [Arquitectura General](../ARCHITECTURE.md) · [Protocolo de Agentes](../AGENTS.md) · [Changelog](../CHANGELOG.md)

---

Esta carpeta centraliza las especificaciones detalladas del **Portafolio Web de Vicente Ferrer (`vicentemferrer`)**. Todos los documentos incorporan las correcciones del **Anexo Técnico v2.1** como fuente única de verdad.

## Mapa de Lectura Recomendado

| Orden | Documento | Contenido Principal | Cuándo consultarlo |
| :---: | :--- | :--- | :--- |
| **1** | [README.md](../README.md) | Resumen ejecutivo, stack, puesta en marcha local (Laragon + MySQL `8.4.3`) y comandos. | Primer contacto con el repositorio. |
| **2** | [ARCHITECTURE.md](../ARCHITECTURE.md) | Visión sistémica, principios SSR/Zero-JS, arquitectura en capas y diagrama global. | Antes de diseñar o modificar cualquier módulo. |
| **3** | [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) | Paleta **"Opción 1: Cian Pizarra"**, tokens CSS, `.title-3d`, accesibilidad WCAG AA/AAA, patrones Zero-JS y criterios de UI. | Al construir vistas, estilos o componentes `.astro`. |
| **4** | [DATABASE.md](./DATABASE.md) | Modelo relacional de 14 tablas, diagrama ER Mermaid, diccionarios, transacción segura de `slug` y CTE normalizada de lenguajes. | Al crear `schema.sql`, repositorios o seeds. |
| **5** | [ROUTES_AND_API.md](./ROUTES_AND_API.md) | Árbol completo de rutas, matriz HTTP (`301`, `302`, `303`, `404`), comportamiento de navegación y especificación por vista. | Al implementar páginas SSR y endpoints. |
| **6** | [SECURITY_AND_SYNC.md](./SECURITY_AND_SYNC.md) | Seguridad OWASP, sesiones HMAC-SHA256, CSRF, anti-spam sin SMTP, media WebP/PDF y motor GitHub App Sync (Hito 2). | Al trabajar en middleware, auth, storage o sync. |
| **7** | [ROADMAP.md](./ROADMAP.md) | Plan de entrega en **2 Hitos / 5 Fases**, registro de decisiones v2.1 (ADR), hallazgos iniciales del repo y criterios de aceptación. | Para planificar sprints y verificar avances. |
| **8** | [AGENTS.md](../AGENTS.md) | Reglas innegociables, flujo autónomo de 6 fases, *Adversarial Testing* y zonas de alto impacto. | Referencia operativa para desarrollo asistido por IA. |

---

> [!IMPORTANT]
> **Jerarquía de Verdad:** Ante cualquier diferencia entre mockups visuales previos y esta documentación, prevalecen las reglas consolidadas en [AGENTS.md](../AGENTS.md) y en los documentos de esta carpeta (versión consolidada **v2.1**).
