# Despliegue (orden recomendado) — todo está **PENDIENTE** de ejecutar

Placeholders a reemplazar: `USUARIO`, `REPOSITORIO`, `ID_DE_DESPLIEGUE`, `REEMPLAZAR…`. Nada de esto se inventó: son datos que solo existen cuando se crean los servicios.

## 0. Antes de empezar
- Haga una **copia** del Google Sheet actual (Archivo → Hacer una copia). Esta guía solo agrega pestañas `PE_*`; no modifica las existentes.
- No cambie permisos de Sheet ni de la carpeta de Drive sin aprobación de la usuaria (ver `HANDOFF-CHATGPT.md` → *Permisos pendientes*).

## 1. Backend (Apps Script)
1. En el Sheet: Extensiones → Apps Script. Pegue `backend/apps-script/Code.gs`; en *Configuración del proyecto* active «Mostrar archivo appsscript.json» y pegue `appsscript.json` (zona `America/Guayaquil`, V8).
2. *Propiedades del script* → agregue `SPREADSHEET_ID` (ID del Sheet, de su URL) y `DRIVE_FOLDER_ID` (ID de la carpeta de Drive, de su URL).
3. Ejecute `setup()` (autorice los permisos: Sheets, Drive, solicitudes externas). Crea las pestañas `PE_*`, las temáticas iniciales y genera `TOKEN_SECRET` y `SERVICE_KEY` (no los copie a ningún archivo; solo `SERVICE_KEY` se pegará como secreto del Worker, paso 3).
4. Cree accesos: `crearAcceso('Nombre Apellido','admin')`, `crearAcceso('…','editor')`, `crearAcceso('…','consulta')`. Lea los códigos en *Ejecuciones/Registro*; entréguelos por canal privado.
5. Implementar → Nueva implementación → *Aplicación web* → Ejecutar como **Yo** · Acceso **Cualquier persona**. Copie la URL `/exec`. Para actualizar luego: Implementar → Administrar → **Nueva versión** (mantiene la URL; permite *rollback* a una versión anterior).
6. Prueba: abra `URL/exec?action=ping` → `{"ok":true,…}`.
7. Active el respaldo: Activadores → `respaldoDiario` → diario (copia el libro a Drive).

## 2. Datos (migración)
1. En el equipo de confianza, con el paquete **privado** descomprimido en `RUTA_PRIVADA/`:
   `API_URL=https://script.google.com/macros/s/ID_DE_DESPLIEGUE/exec ADMIN_CODE=<código admin> node migration/import_to_api.mjs RUTA_PRIVADA/salida-migracion --dry-run` y luego sin `--dry-run`.
2. Ejecute `validarIntegridad()` en Apps Script. Compare con `REPORTE_MIGRACION.txt` (71 trámites, 325 gestiones, 17 anexos, 54 relaciones). Repetir la importación debe dar `importados: 0`.
3. **No** importe los CSV a mano en el Sheet (viñetas «- …» podrían interpretarse como fórmulas). Use el script.
4. Revise los 10 trámites con `revision` y las equivalencias de estado (`docs/MODELO-DATOS.md`).

## 3. Servicio push (Cloudflare)
```bash
cd push-service && npm install
npx wrangler kv namespace create SUBS          # copie el id en wrangler.toml
node scripts/generate-vapid.mjs                # imprime VAPID_PUBLIC_KEY y VAPID_PRIVATE_JWK
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_JWK
npx wrangler secret put SERVICE_KEY            # mismo valor que la propiedad SERVICE_KEY de Apps Script
# edite wrangler.toml: ALLOWED_ORIGIN (solo https://USUARIO.github.io), APPS_SCRIPT_URL, VAPID_SUBJECT
npx wrangler deploy
```
Luego, en Apps Script → Propiedades: `PUSH_URL` = URL del Worker (habilita avisos de «nueva gestión»).
Si usa dominio propio para el Worker, agréguelo a `connect-src` en `public/index.html`.

## 4. Frontend (GitHub Pages) — lo publica ChatGPT/Codex
1. Copie `public/config.example.js` sobre `public/config.js` y complete `API_URL`, `PUSH_URL` (valores públicos; nunca secretos).
2. Suba **este repositorio sin** `private/` ni datos (ya cubierto por `.gitignore`). Settings → Pages → Source: **GitHub Actions**. El workflow `pages.yml` ejecuta `npm test` y publica `public/`.
3. URL final: `https://USUARIO.github.io/REPOSITORIO/`. Las rutas son relativas; `manifest.webmanifest` usa `start_url: ./#/favoritos` y `scope: ./`; el *service worker* se registra como `./service-worker.js` (alcance = subdirectorio).
4. Actualice `ALLOWED_ORIGIN` del Worker con el origen real y vuelva a desplegar.

## 5. Anexos
Siga `docs/ANEXOS.md` (recuperar los 17 → Drive → `vincularAnexosPorNombre()`).

## 6. Aceptación
Ejecute la tabla «PENDIENTES» de `docs/PRUEBAS.md`, incluida la **notificación con teléfono bloqueado**. No dé el corte hasta que pasen.

## 7. Corte, actualización y reversa
- El artefacto original de Claude **sigue activo y sin cambios** hasta validar la nueva app y acordar el corte con la usuaria.
- **Actualizar front**: *commit* a `main` (Pages redepliega). **Reversa**: `git revert` + push.
- **Actualizar backend**: nueva versión de la implementación. **Reversa**: Administrar implementaciones → versión anterior.
- **Worker**: `npx wrangler deploy`; reversa `npx wrangler rollback`.
- **Restaurar datos**: copiar `Respaldo pizarra AAAA-MM-DD` (Drive) sobre el libro, o reimportar desde el respaldo privado con `import_to_api.mjs` (omite lo existente).
- **Cambio de dominio de Pages**: volver a activar notificaciones en cada dispositivo.

## Cuotas y límites a vigilar
Apps Script: tiempo de ejecución y llamadas diarias (`UrlFetch`, lecturas de Sheets); la app evita descargar todo el historial en cada interacción (carga el detalle bajo demanda y usa `rev` para no reenviar el listado sin cambios), pero cada lectura abre el libro: con mucho uso conviene cachear. Anexos ≤ 10 MB (límite práctico de POST). Cloudflare Workers/KV: plan gratuito.
