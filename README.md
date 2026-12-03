# Pizarra ejecutiva · Subsecretaría de Vivienda (v1.0 — paquete para revisión y despliegue)

Aplicación de seguimiento ejecutivo de trámites, gestiones y compromisos, pensada para el teléfono, que **no depende de Claude**.

| Capa | Tecnología | Carpeta |
|---|---|---|
| Interfaz (PWA, estática) | HTML/CSS/JS sin dependencias, GitHub Pages | `public/` |
| API + datos | Google Apps Script (Web App) sobre Google Sheets; anexos en Google Drive | `backend/apps-script/` |
| Notificaciones push + recordatorios programados | Cloudflare Worker (+KV, cron) con Web Push/VAPID propio | `push-service/` |
| Migración desde el artefacto original | Scripts Python/Node | `migration/` |
| Pruebas | `node:test`, Python + Chrome (Playwright) | `tests/` |
| Documentación | | `README.md`, `DEPLOYMENT.md`, `HANDOFF-CHATGPT.md`, `docs/` |

## Qué es público y qué es privado
- **Este ZIP/repositorio es PÚBLICO-seguro**: no contiene datos de trámites, respaldos, documentos, claves ni códigos de acceso. `.gitignore` excluye `*.csv`, `respaldo*.json`, `private/`, `.env*`, `.dev.vars`.
- `HANDOFF-CHATGPT.md` es de trabajo interno y está en `.gitignore` (no se publica).
- Los datos migrados y el inventario de anexos viajan en un **ZIP privado aparte** (`Pizarra VDU PRIVADO datos.zip`). **No suba ese ZIP a GitHub.**

## Estado (resumen honesto; detalle en `docs/PRUEBAS.md`)
- **Implementado y verificado localmente** (simuladores y navegador): lógica de datos, API (contra un simulador de Apps Script), cifrado Web Push (incluye vector oficial RFC 8291), recordatorios, interfaz en Chrome con datos migrados, migración (conteos e integridad).
- **NO desplegado / NO configurado / NO probado contra servicios reales**: Apps Script, Sheets, Drive, Cloudflare, GitHub Pages, notificación en teléfono bloqueado. Todo eso está en `DEPLOYMENT.md` y marcado **PENDIENTE**.

## Actualización de Codex — 3 de diciembre de 2026

Se añadió **Importar gestiones** con vista previa, catálogo para ChatGPT, confirmación del editor y registro en la línea de tiempo. Formato y uso en docs/IMPORTAR-GESTIONES.md. Se adelantaron validaciones del servidor para rechazar datos inválidos antes de escribir historial y se exige reapertura explícita.

Pruebas actuales: 33 pruebas de Node aprobadas contra lógica y backend simulado; no equivalen a validar Google, Cloudflare ni el teléfono real. La nueva pantalla aún requiere prueba de navegador y servicios reales.

Destino autorizado: mit-vdusv-sv/tablero-sv. API_URL y PUSH_URL siguen pendientes de despliegue. El repositorio no contiene datos ni anexos privados.

## Comandos
```bash
npm test                          # 29 pruebas de lógica, API simulada, push y migración (Node ≥ 22, sin dependencias)
python3 tests/browser_smoke.py    # prueba de interfaz en Chrome con API simulada (requiere playwright + chrome)
npm run serve                     # sirve public/ en http://localhost:8080 (requiere config.js con API_URL)
cd push-service && npm install && npx wrangler dev   # servicio push en local
```
No hay paso de *build*: `public/` se publica tal cual (rutas relativas, compatible con `https://USUARIO.github.io/REPOSITORIO/`).

## Estructura
```
public/                 index.html, assets/, js/{logic,api,app}.js, service-worker.js, manifest.webmanifest, config.example.js, config.js (plantilla vacía)
backend/apps-script/    Code.gs, appsscript.json
push-service/           src/{worker,webpush,reminders}.js, wrangler.toml, scripts/generate-vapid.mjs
migration/              build_migration.py (respaldo → CSV modelo v2), import_to_api.mjs (importación repetible)
tests/                  *.test.mjs, browser_smoke.py, check_migration.py, gas-mock.mjs
docs/                   MODELO-DATOS, ACCESO-SEGURIDAD, ANEXOS, PUSH, PRUEBAS
.github/workflows/      pages.yml (despliegue a GitHub Pages tras pasar pruebas)
```

