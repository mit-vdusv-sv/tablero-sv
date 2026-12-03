# Pruebas: ejecutadas vs. pendientes

## Ejecutadas en esta sesión (locales, simuladas) — todas pasaron
| Prueba | Cómo | Resultado |
|---|---|---|
| Migración: 69 trámites + 2 reconstruidos, 325 gestiones, 17 archivos/54 citas, 11 ocultos con 19 actualizaciones, textos/autores/fechas íntegros, sin celdas con `= + @`, repetible (hash idéntico) | `python3 -I tests/check_migration.py` | OK |
| API (simulador de Apps Script): sin sesión no lee/escribe; token manipulado; bloqueo; permisos por rol; idempotencia/doble clic; conflicto de versión; estado se conserva; cierre→reapertura; rectificación; validaciones; neutralización de fórmulas; anexos (tipo/tamaño/limpieza si falla); importación repetible sin duplicados (carga real de los CSV); `push_feed`; `CONSULTA_PUBLICA`; verificación SHA-256 de anexos | `node --test tests/backend.mock.test.mjs` | 13/13 |
| Cifrado Web Push (vector RFC 8291 + descifrado independiente), VAPID, avisos, silencio en hora de Ecuador, deduplicación, preferencias | `tests/push.test.mjs` | 8/8 |
| Lógica de interfaz: fechas sin desplazamiento, «No reportado», vencimientos, vistas, búsqueda sin tildes, filtros, avisos, escape HTML, validaciones | `tests/logic.test.mjs` | 8/8 |
| Interfaz en Chrome real (móvil 390 px) con los datos migrados y API simulada: login, vistas, filtros, «Limpiar», búsqueda sin perder foco, favoritos persistentes, detalle con historial completo, formulario con confirmación de cambios sin guardar, XSS escapado, sin errores de consola/CSP, controles táctiles ≥ 40 px | `python3 tests/browser_smoke.py` | 22/22 |

**Límite de estas pruebas:** el simulador reproduce la lógica de `Code.gs`, **no** el comportamiento real de Google (cuotas, redirecciones 302, CORS, latencia, permisos). Por eso nada de lo siguiente puede darse por probado.

## PENDIENTES (requieren servicios reales; ChatGPT/Codex o la usuaria)
| # | Prueba | Estado |
|---|---|---|
| 1 | Desplegar Apps Script, `setup()`, `crearAcceso`, `ping` desde el navegador (CORS/redirección con `text/plain`, sin `no-cors`) | PENDIENTE |
| 2 | Lectura de Sheets y escritura controlada de una gestión real; ver la fila en `PE_Gestiones` | PENDIENTE |
| 3 | Subir un anexo desde la app → aparece en Drive → abrirlo/descargarlo desde la app | PENDIENTE |
| 4 | Importación real (`import_to_api.mjs`), `validarIntegridad()`, repetir sin duplicados | PENDIENTE |
| 5 | `vincularAnexosPorNombre()` con los 17 originales (requiere que la usuaria los recupere) | PENDIENTE |
| 6 | GitHub Pages en subdirectorio: rutas, manifest, `service-worker` con alcance correcto, instalación PWA | PENDIENTE |
| 7 | Permisos efectivos: ventana privada sin sesión de Google/GitHub/Claude → pide código; con código de consulta no escribe; revocar acceso | PENDIENTE |
| 8 | Concurrencia real: dos editores guardando el mismo trámite → uno recibe «conflicto» | PENDIENTE |
| 9 | Cron de recordatorios sin duplicar; expiración 410 | PENDIENTE |
| 10 | **Notificación real con el teléfono bloqueado** (Android e iOS instalada) | PENDIENTE |
| 11 | Respaldo diario (activador) y restauración | PENDIENTE |
| 12 | Cuotas de Apps Script/Cloudflare con uso real | PENDIENTE |
