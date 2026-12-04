# Carpetas de anexos por trámite

Backend publicado en Apps Script, versión 9, manteniendo la URL existente. El proyecto debe incluir `Code.gs` y `DriveFolders.gs`.

- Cada trámite tiene una carpeta dentro de `DRIVE_FOLDER_ID`, identificada por nombre e ID. La correspondencia se guarda en propiedades del script.
- El alta de trámites crea su carpeta; las ediciones reutilizan y, si corresponde, renombran la misma carpeta.
- Al guardar la relación de un anexo con una gestión, el archivo se mueve a la carpeta de su trámite antes de insertar la relación. Las cargas todavía sin vincular permanecen temporalmente en la carpeta principal.
- Se conserva el ID y enlace del archivo, así como la descarga pública desde la aplicación. No se cambia la configuración de uso compartido.
- Si un archivo corresponde a varios trámites, se mantiene el original y se crean accesos directos en los adicionales.
- `organizarCarpetasAnexos` crea las carpetas existentes en lotes de 25; repetir hasta obtener `pendientes: 0`. Después organiza los archivos disponibles. Los registros antiguos sin archivo en Drive siguen pendientes de recuperar.

Pruebas automatizadas verifican reutilización, renombrado, creación al dar de alta y movimiento antes de registrar la relación.
