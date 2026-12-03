# Modelo de datos v2 (pestañas nuevas `PE_*`; las pestañas existentes NO se tocan)

El Sheet actual (LEEME, Temas, Actualizaciones, Anexos, Catálogos, Tablero) queda intacto como respaldo/consulta. `setup()` crea solo pestañas nuevas, con formato **texto** en todas las celdas (evita fórmulas y cambios de fecha).

| Pestaña | Contenido / clave |
|---|---|
| `PE_Tramites` | Un trámite por fila. `id` estable (el original se conserva), `tematica`, `area`, `subseccion_origen`, `estado`, `estado_origen`, `responsable`, `avance` (vacío = «No reportado»), `situacion_actual`, `proxima_accion`, `proxima_responsable`, `fecha_compromiso`, `ultima_gestion_fecha`, `oculto_origen`, `revision`, auditoría y `version` (control de concurrencia) |
| `PE_Gestiones` | Historial **solo de agregado** (no se borra). `tipo`: creacion / gestion / rectificacion / reapertura. Tres fechas distintas: `fecha_gestion` (AAAA-MM-DD), `fecha_envio`, `fecha_registro_utc` (instante). `op_id` único por operación |
| `PE_Anexos` | Un registro por **archivo único** (no por cita): `sha256`, `size_bytes`, `claude_id_origen`, `estado_migracion`, `drive_file_id`, `drive_url` |
| `PE_AnexoRelaciones` | N:M archivo ↔ gestión ↔ trámite (un archivo citado dos veces no se duplica) |
| `PE_Tematicas` | Temáticas editables (crear/renombrar; al renombrar se actualizan los trámites) |
| `PE_Editores` | Accesos: rol (`consulta`/`editor`/`admin`), sal + hash SHA-256 del código. **Nunca el código** |
| `PE_Operaciones` | Idempotencia: resultado guardado por `opId` (doble clic/reintento no duplica) |
| `PE_Config` | Reservada |

## Fechas y zona horaria
- `fecha_gestion`, `fecha_envio`, `fecha_compromiso`: texto `AAAA-MM-DD` (sin hora → no hay desplazamientos de un día).
- `fecha_registro_utc`: instante ISO UTC; la interfaz lo muestra en **America/Guayaquil (UTC−5, sin horario de verano)**.
- En la migración, `fecha_gestion` = `fechaEnvio` de origen si existe; si no, la fecha de registro convertida a Ecuador (p. ej. `2026-09-24T01:58Z` → 23 sep).

## Equivalencia de estados (origen → nuevo) — **requiere su confirmación**
| Origen | Nuevo | Nota |
|---|---|---|
| En curso (53 trámites) | En ejecución | directa |
| En pausa (3) | En pausa | directa |
| Cerrado (5) | Completado | sale de la vista operativa → Histórico |
| Pendiente (8 + 2 reconstruidos = 10) | No iniciado | **supuesto**; quedan marcados en `revision` |
| — | Bloqueado | no existía; disponible para uso futuro |
Ningún estado se cambia automáticamente por el texto de una gestión. Si el estado de la ficha difiere del de la última gestión, se marca en `revision` para revisión humana.

## Temáticas iniciales (ajustables en la app, rol admin)
TUPE, Prefabricados, Casa U, Convenios, Financiamiento, Normativa, Compromisos presidenciales, Otros. Regla usada (ver `migration/build_migration.py::tematica`): primero la «sección» original (Viviendas TUPE→TUPE, Universidades→Casa U, Prefabricados→Prefabricados, Proyectos Macro→Convenios, Compromisos Presidenciales→Compromisos presidenciales) y, para trámites sin sección, por palabras del nombre (Casa U, LORTI/LOOTUGS/Ley…→Normativa, Banco Mundial/BID→Financiamiento). Resultado: Otros 39 (incluye los 11 de Plan masa), Casa U 6, Compromisos presidenciales 6, TUPE 6, Prefabricados 5, Normativa 5, Financiamiento 2, Convenios 2. **Es una clasificación inicial; la sección original (`subseccion_origen`) y el área se conservan.**

## Trámites reconstruidos (decisión a confirmar)
Dos actualizaciones del origen apuntaban a trámites que ya no existen en la base: `ale-contratacion-de-casa-22` («Contratación de Casa») y `ale-cp-fiscalizaciones-19` («CP. Fiscalizaciones»). Para no perder historial se crearon como trámites «reconstruidos» (estado de su última gestión) y quedan marcados en `revision`. Si fueron eliminados a propósito, ciérrelos o márquelos.

## Trámites ocultos del origen
11 trámites «Plan masa» (19 actualizaciones) estaban ocultos en el tablero original. Se conservan con `oculto_origen=1`; la app los excluye por defecto y se muestran marcando «Incluir ocultos de origen». Los cerrados y los ocultos no generan avisos.

## Reglas de escritura (backend)
Versión optimista (`expectedVersion` → error `conflicto` si otra persona editó) · `LockService` · `opId` idempotente · el estado **se conserva** si el formulario no lo cambia · trámite `Completado` exige «Reabrir» (con motivo, registrado) antes de nuevas gestiones · «rectificar» agrega una gestión de tipo rectificación (no edita ni borra la original) · validación de fechas reales, enlaces `http(s)`, avance 0–100, longitudes, estados y temáticas · neutralización de fórmulas (`'` si empieza por `= + - @`; se retira al leer).
