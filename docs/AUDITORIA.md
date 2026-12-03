# Registro de modificaciones en Google Sheets

La fuente de datos sigue siendo el mismo libro de Google y la API conserva su URL y contrato. No hay cambios de diseño en la interfaz.

## Pestañas adicionales

- **PE_Auditoria**: fecha UTC, autor identificado, acción, operación, tabla y registro afectados, campos modificados y copia de los valores anteriores y posteriores. Solo datos de negocio; no tokens, códigos ni hashes de acceso.
- **PE_Instantanea**: última versión conocida por registro para detectar modificaciones directas en Sheets. Es soporte de auditoría; no se debe editar.

Las escrituras de la aplicación quedan registradas en PE_Auditoria: altas, gestiones, cambios de proyecto, rectificaciones, reaperturas, categorías, archivos y sus relaciones e importaciones. Reintentar una operación confirmada no genera entradas nuevas.

Las ediciones de nombre, temática, responsable y avance añaden además una entrada **edicion** en PE_Gestiones, que aparece en la línea de tiempo sin cambiar el texto de la última gestión ni inventar una nueva fecha de gestión.

## Instalación en el proyecto existente

1. Guardar el código revisado en el proyecto existente.
2. Ejecutar `instalarAuditoriaSV`. Crea las dos pestañas sin reemplazar las actuales, guarda la línea base e instala los activadores de edición y cambios estructurales sobre este libro. Si Google pide nuevos permisos para administrar activadores, el propietario debe revisarlos y autorizarlos.
3. Actualizar la implementación existente a una nueva versión. No crear otra URL ni modificar config.js.
4. Verificar consulta pública, permisos de escritura y conexión del tablero.

## Ediciones directas

Los activadores comparan las tablas PE_* de negocio con su instantánea, incluyendo pegados de varias celdas y eliminaciones de filas. Si Google no proporciona la identidad del editor, se registra **Usuario no identificado por Google**. No se atribuye falsamente el cambio a otra persona.

La detección no reconstruye versiones que ya se perdieron antes de activar la auditoría. La línea base documenta el punto de partida; las 325 gestiones originales se conservan con sus fechas y autores.

Los activadores de Google no se ejecutan con escrituras de otros scripts/API. Las escrituras de ESTA aplicación se auditan desde el propio backend. Para cambios de otros sistemas externos se requiere integrar este mecanismo o ejecutar una conciliación posterior; no se garantiza capturar cada estado intermedio de ediciones simultáneas antes de que se ejecute un activador. Google mantiene además su historial de versiones nativo.

No se sincronizan las pestañas de plantilla antiguas Temas/Actualizaciones con PE_Tramites/PE_Gestiones: son estructuras distintas. La pizarra usa PE_* y debe seguir siendo el punto de registro de gestiones para conservar las reglas de negocio. Editar historial directamente en Sheets no vuelve a calcular automáticamente la situación actual.

## Alcance y límites

Favoritos locales del navegador y suscripciones push por dispositivo conservan su funcionamiento actual. No son modificaciones del expediente. Los archivos permanecen en Drive; Sheets conserva sus referencias y auditoría. El nuevo registro no se ofrece en la API pública. Un propietario de la hoja puede modificar sus tablas: esta solución no constituye un registro inmutable.

Sheets no ofrece transacciones atómicas entre todas estas escrituras. Ante un fallo de infraestructura durante una escritura se debe revisar historial, auditoría y registro de operaciones antes de reintentar o reparar; no se garantiza recuperación automática de cualquier fallo parcial.
