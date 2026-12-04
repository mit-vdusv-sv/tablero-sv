# Notificaciones solo de favoritos

Servicio publicado: https://pizarra-vdu-push.pizarra-vdu-push.workers.dev

## Funcionamiento

- Cada dispositivo activa voluntariamente las notificaciones desde la campana. No se necesita clave de editor.
- El alcance siempre es la lista de favoritos de ese navegador. Marcar o quitar estrellas sincroniza la suscripción. Una lista vacía no genera avisos.
- Los guardados de la aplicación pasan por `/guardar`: Google confirma primero la escritura y valida los permisos; después Cloudflare inicia el envío en segundo plano, sin esperar al cron. Una escritura rechazada no activa avisos. Los anexos se suben directamente a Google.
- Como respaldo, un cron de Cloudflare revisa la lectura pública de Google Sheets cada dos minutos. No necesita credenciales de Google ni la clave de servicio de Apps Script.
- Los cambios de situación, datos, rectificaciones y reaperturas se detectan por la fecha de actualización del trámite. Si hay varios cambios entre revisiones, se avisa de la última actualización de cada trámite.
- Los avisos programados de vencimiento y falta de actualización también se limitan a favoritos. Se excluyen los cerrados de estos recordatorios.
- Los horarios se calculan en America/Guayaquil. Las actualizaciones recibidas durante el silencio quedan pendientes para después.
- No se reenvía dos veces la misma actualización al mismo dispositivo. Las claves de deduplicación caducan después de tres días.
- La pantalla bloqueada recibe un mensaje genérico. No se incluyen nombres de trámites ni documentos.
- El botón Enviar prueba permite comprobar la entrega sin modificar ningún trámite.

## Configuración y coste

El Worker usa el plan gratuito, un espacio KV y un límite configurado de 100 suscripciones. El cron hace hasta 720 revisiones al día; sin suscripciones no lee Google Sheets ni escribe el cursor. El cursor se actualiza solo al cambiar la revisión de la pizarra. Suscripciones, preferencias, pendientes y entregas consumen escrituras KV. El plan gratuito tiene cuotas; no equivale a un servicio ilimitado.

Las claves VAPID privadas están en los secretos del Worker y en un respaldo local privado fuera del repositorio. La configuración pública contiene solo la URL del servicio. Cada suscripción tiene un secreto propio para modificarla o desactivarla.

## Activación y verificación

Marque favoritos, abra la campana, pulse Activar para mis favoritos y acepte el permiso del navegador. Después pulse Enviar prueba.

En iPhone/iPad, abra la pizarra desde su instalación en la pantalla de inicio. La prueba manual y la recepción de una actualización mediante cron se comprobaron en el teléfono del usuario. El envío inmediato requiere una nueva comprobación en el teléfono.
