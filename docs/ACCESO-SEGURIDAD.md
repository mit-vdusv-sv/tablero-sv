# Modelo de acceso y seguridad

## Niveles
| Nivel | Qué puede hacer | Cómo se obtiene |
|---|---|---|
| **Consulta** | Ver tablero, historial, avisos. Anexos solo si `ANEXOS_PUBLICOS=1` | Código de consulta (o lectura abierta si `CONSULTA_PUBLICA=1`) |
| **Editor** | Lo anterior + registrar gestiones, crear trámites, subir/descargar anexos, rectificar, reabrir, editar datos | Código personal de editor |
| **Admin** | Lo anterior + temáticas e importación | Código de admin |
Ninguno requiere cuenta de Claude, GitHub ni Google.

## Cómo funciona
1. `crearAcceso('Nombre','editor')` (se ejecuta una vez desde el editor de Apps Script) genera un código de 12 caracteres hex, guarda **solo sal + hash** y lo muestra una vez en el registro. Se entrega por un canal privado. `revocarAcceso(id)` lo anula al instante (el token se revalida en cada llamada).
2. `login(código)` devuelve un token firmado con HMAC (14 días) guardado en `localStorage` del dispositivo. Los secretos (`TOKEN_SECRET`, `SERVICE_KEY`) viven en *Propiedades del script*; **ningún secreto está en el JavaScript público**.
3. Fuerza bruta: tras 10 intentos fallidos el login se bloquea 10 minutos (contador global).
4. El Web App corre «como el propietario» y es accesible por «cualquiera» (necesario porque GitHub Pages no puede llevar sesión de Google). La **protección real es el token**: sin él no hay lectura ni escritura (salvo `CONSULTA_PUBLICA=1`, que solo abre `snapshot`/`detalle`).
5. Servicio push: `/evento` exige `SERVICE_KEY`; `/suscribir`, `/preferencias`, `/baja` aceptan solo el `Origin` exacto de la app, limitan tasa por IP, tamaño, hosts push permitidos, tope de dispositivos y exigen sesión válida (consulta a `whoami`) para suscribir. Cada suscripción tiene un secreto propio para cambiar/borrar preferencias.

## Valores por defecto seguros (cámbielos solo con su aprobación)
- `CONSULTA_PUBLICA=0`: se necesita código de consulta. **Decisión a confirmar**: si quiere consulta sin código, active `1`; entonces cualquiera con la URL del API puede leer el tablero.
- `ANEXOS_PUBLICOS=0`: los documentos solo los descargan editores.
- La app **no cambia permisos** de Sheet ni Drive. Antes de compartirlos, ver «Permisos pendientes» en `HANDOFF-CHATGPT.md`.

## Limitaciones conocidas
- El bloqueo de login es global: un tercero podría provocar bloqueos de 10 min repetidos (denegación de servicio menor). Mitigación: ver logs, o mover el login a un Worker con límite por IP.
- Códigos de 12 hex (48 bits) + bloqueo → adecuados para uso interno; para mayor exigencia, generar más largos.
- Apps Script requiere el alcance amplio de Drive (`DriveApp`); la cuenta propietaria debe ser institucional/controlada.
- `PE_Editores` guarda hashes: **no comparta ese Sheet de forma amplia**; mejor, compártalo solo con administradores.
- Sin 2FA ni registro de lecturas; `PE_Operaciones` registra cada escritura (acción, editor, fecha).

## Validaciones de entrada (servidor)
Tipos MIME permitidos (PDF, JPG, PNG, WEBP, DOCX, XLSX, PPTX), máx. 10 MB, nombre saneado, enlaces `http(s)`, fechas reales, avance 0–100, longitudes, estados/temáticas existentes, tamaño máximo de solicitud 20 MB, escape de HTML en la interfaz (`esc()`), CSP restrictiva en `index.html`.
