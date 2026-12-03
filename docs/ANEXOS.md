# Anexos: inventario, recuperación y política

## Estado real
Los **17 archivos** (3 466 899 bytes) existen en el artefacto original de Claude (`/_blob/<id>`). **Esta sesión no pudo exportar los binarios** (pasarían por el contexto del asistente y no hay red hacia Drive), por lo que **no se incluye ningún documento en los paquetes** y **ningún anexo figura como migrado**. Cada archivo está en `INVENTARIO_ANEXOS.csv` (paquete privado) con su SHA-256 para verificar la copia.

Resumen: 54 citas (gestiones con adjunto) → 17 archivos distintos; cada archivo se registra **una vez** y se relaciona con sus gestiones (sin duplicar por cita).

## Procedimiento para recuperarlos (usted)
1. Abra el artefacto original → *Matriz madre* o el detalle de cada trámite → enlaces 📎. Descargue los 17 archivos (la lista con trámite y gestión está en el inventario). **Conserve el nombre original.**
2. Verifique cada uno: `sha256sum archivo` (Linux/Mac) o `Get-FileHash archivo -Algorithm SHA256` (Windows) y compare con la columna `sha256`.
3. Cópielos a la carpeta de Drive del proyecto (o entréguelos a ChatGPT/Codex en un paquete **privado**, nunca en el repositorio).
4. En Apps Script ejecute `vincularAnexosPorNombre()`: por cada archivo con el mismo nombre compara **tamaño + SHA-256**; si coinciden marca `verificado` y guarda `drive_file_id`/`drive_url`; si el nombre coincide pero el contenido no, marca `discrepancia`; informa los faltantes. Es repetible.
5. Solo entonces los adjuntos aparecen descargables en la app. Mientras tanto la app muestra «pendiente de migrar a Drive». El artefacto original **no se toca ni se elimina** hasta validar.

## Anexos nuevos (desde la app)
Editor → «Registrar gestión» → adjuntar. Flujo: se sube cada archivo (`anexo_subir`, con `opId` por archivo) → se registra en `PE_Anexos` → se guarda la gestión con su relación. Si falla el registro del archivo, se **borra el archivo de Drive**; si el archivo subió pero la gestión falla, queda `subido_sin_vincular` y al reintentar se **reutiliza** (no se vuelve a subir). `anexosSinVincular()` lista los que quedaron sin gestión.
- Validación en el servidor: tipo y tamaño (≤ 10 MB). Confirmación: el botón solo da «guardada» tras respuesta correcta del servidor.
- Descarga: solo editores (o todos si `ANEXOS_PUBLICOS=1`); la app pide el archivo al backend (no se publica el enlace de Drive).
- **Retención/borrado (propuesta, a aprobar):** los anexos no se borran desde la app; el historial es de solo agregado. Un administrador puede mover un archivo a la papelera de Drive y marcarlo en `PE_Anexos`; se recomienda conservar 5 años o según la norma de archivo institucional.
- **Permisos de la carpeta de Drive:** no se modificaron. La app sirve los archivos a través del backend (que corre con la cuenta propietaria), por lo que la carpeta puede permanecer **privada**; no es necesario publicarla.
