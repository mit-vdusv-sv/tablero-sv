# Notificaciones push

**Implementación propia, sin dependencias** (`push-service/src/webpush.js`): VAPID (RFC 8292, JWT ES256) + cifrado `aes128gcm` (RFC 8291) con WebCrypto. Verificada con el **vector de prueba oficial del RFC 8291** y con un descifrador independiente (`tests/push.test.mjs`). La pizarra de referencia no expone su implementación (no se pudo inspeccionar si usa push, ni cuál), así que no se reutiliza nada de ella.

## Flujo
Usuario toca «Activar» (gesto explícito) → permiso del navegador → `PushManager.subscribe` → `POST /suscribir` (con sesión) → KV guarda la suscripción **por dispositivo** + preferencias + secreto propio. Desactivar: `/baja` + `unsubscribe()`.
- **Preferencias**: vencidos, próximos (con anticipación en días), trámites sin actualización (umbral en días), nuevas gestiones, alcance (todos los activos / solo trámites elegidos / solo favoritos), silencio (por defecto 20:00–07:00) y hora mínima de envío (08:00), todo en **America/Guayaquil**. La app muestra qué trámites notifican en ese dispositivo (🔔 en la tarjeta y lista en el panel).
- **Favoritos ≠ notificaciones**: los favoritos son locales del navegador (`localStorage`, no se sincronizan entre dispositivos); las notificaciones son una suscripción distinta, con su propia lista.
- **Programadas**: cron cada 30 min en el Worker (no depende de la página abierta): pide `push_feed` a Apps Script con `SERVICE_KEY`, calcula avisos por suscripción y envía como máximo un aviso por tipo por día (digest). **Cerrados y ocultos excluidos.**
- **Eventos**: al guardar una gestión, Apps Script avisa a `/evento` → se notifica a quienes sigan ese trámite (si `PUSH_URL` está configurada).
- **Deduplicación**: clave `tipo:fecha` por suscripción con TTL 3 días (nuevas gestiones: por trámite y minuto).
- **Expiradas**: respuestas 404/410 del servicio push borran la suscripción.
- **Privacidad en pantalla bloqueada**: título «Pizarra VDU» y texto genérico («Tiene 2 compromisos vencidos»); sin nombres de trámite ni contenido. Al tocar: abre `#/tramite/ID` (si es uno) o `#/avisos`.

## Requisitos y límites (documentar a los usuarios)
- **Android (Chrome/Edge/Firefox)**: funciona desde el navegador o instalada. **iPhone/iPad (iOS/iPadOS ≥ 16.4)**: solo si la pizarra se **agrega a la pantalla de inicio** y se abre desde ese ícono. Navegadores sin Push API: no hay avisos.
- Un **cambio de dominio** (p. ej. otro usuario/repositorio de GitHub) invalida las suscripciones: hay que **volver a activar** en cada dispositivo y actualizar `ALLOWED_ORIGIN`.
- La entrega **no es a hora exacta** (cron de 30 min + estrategias de ahorro de batería del sistema).
- El correo electrónico podría añadirse como canal adicional; no está implementado y no sustituye al push.
- Límites: ~300 dispositivos (`MAX_SUBS`), plan gratuito de Cloudflare Workers/KV (revisar cuotas vigentes).

## Prueba de pantalla bloqueada — **PENDIENTE** (no ejecutada)
Procedimiento: (1) activar en el teléfono; (2) bloquear la pantalla; (3) desde Apps Script, registrar una gestión de prueba en un trámite seguido (o ejecutar el cron con `wrangler dev --test-scheduled`); (4) verificar que llega la notificación con el teléfono bloqueado y la pestaña cerrada; (5) tocar y comprobar que abre el trámite; (6) repetir sin duplicados el mismo día; (7) desactivar y verificar que no llegan más. Repetir en Android e iOS (instalada).
