/**
 * Pizarra ejecutiva VDU – Backend (Google Apps Script, Web App)
 * Estado: IMPLEMENTADO, NO DESPLEGADO, NO PROBADO contra Google real (ver tests/ y DEPLOYMENT.md).
 *
 * Seguridad (resumen):
 *  - El Web App corre como el dueño ("USER_DEPLOYING") y es accesible ANYONE_ANONYMOUS porque GitHub Pages
 *    no puede llevar sesión de Google. Por eso TODA operación (lectura incluida, salvo CONSULTA_PUBLICA=1)
 *    exige un token firmado emitido por login(código). Los códigos se guardan salados+hash en PE_Editores.
 *  - Secretos solo en Propiedades del script: TOKEN_SECRET, SERVICE_KEY, SPREADSHEET_ID, DRIVE_FOLDER_ID, PUSH_URL.
 *  - Escrituras: LockService + idempotencia por opId + versión optimista.
 */

var TZ = 'America/Guayaquil';
var ESTADOS = ['En ejecución', 'En pausa', 'Bloqueado', 'No iniciado', 'Completado'];
var ROLES = { consulta: 1, editor: 2, admin: 3 };
var MIME_OK = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'];
var MAX_BYTES = 10 * 1024 * 1024;
var HEADERS = {
  PE_Tramites: ['id','nombre','tematica','area','subseccion_origen','estado','estado_origen','responsable','avance','situacion_actual','proxima_accion','proxima_responsable','fecha_compromiso','ultima_gestion_fecha','oculto_origen','revision','creado_en','creado_por','actualizado_en','actualizado_por','cerrado_en','version'],
  PE_Gestiones: ['id','tramite_id','tipo','texto','fecha_gestion','fecha_registro_utc','fecha_envio','autor','departamento','estado_resultante','proxima_accion','proxima_responsable','fecha_compromiso','enlace','es_creacion','origen','op_id','rectifica_id'],
  PE_Anexos: ['id','nombre','mime','size_bytes','sha256','claude_id_origen','url_origen','estado_migracion','drive_file_id','drive_url','verificado_en'],
  PE_AnexoRelaciones: ['anexo_id','gestion_id','tramite_id'],
  PE_Tematicas: ['nombre','orden','activa'],
  PE_Editores: ['id','nombre','rol','salt','hash','activo','creado_en'],
  PE_Operaciones: ['op_id','accion','resultado_json','fecha_utc','editor'],
  PE_Config: ['clave','valor'],
  PE_Auditoria: ['id','fecha_utc','autor','accion','op_id','tabla','registro_id','campos','antes_json','despues_json','origen'],
  PE_Instantanea: ['clave','tabla','registro_id','datos_json']
};

/* ---------- utilidades ---------- */
function props_() { return PropertiesService.getScriptProperties(); }
function prop_(k, req) { var v = props_().getProperty(k); if (req && !v) throw err_('config', 'Falta la propiedad ' + k); return v; }
function err_(code, msg, extra) { var e = new Error(msg); e.code = code; e.extra = extra; return e; }
function ss_() { return SpreadsheetApp.openById(prop_('SPREADSHEET_ID', true)); }
function nowUtc_() { return new Date().toISOString(); }
function todayGye_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function sha256hex_(s) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
function hmac_(s) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(s, prop_('TOKEN_SECRET', true))); }
function safeEq_(a, b) { if (a.length !== b.length) return false; var r = 0; for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
function uid_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 20); }

/** Neutraliza inyección de fórmulas. Las columnas se fijan como texto ('@') en setup(); además se antepone ' */
function safe_(v) { if (v === null || v === undefined) return ''; if (typeof v !== 'string') return v; return /^[=+\-@\t\r]/.test(v) ? "'" + v : v; }
function unsafe_(v) { return (typeof v === 'string' && /^'[=+\-@\t\r]/.test(v)) ? v.slice(1) : v; }

function sheet_(name) { var s = ss_().getSheetByName(name); if (!s) throw err_('config', 'Falta la pestaña ' + name + ' (ejecute setup)'); return s; }
function readAll_(name) {
  var s = sheet_(name), vals = s.getDataRange().getValues(), h = vals[0], out = [];
  for (var i = 1; i < vals.length; i++) { var o = { _row: i + 1 }; for (var j = 0; j < h.length; j++) o[h[j]] = unsafe_(vals[i][j]); if (o[h[0]] !== '' ) out.push(o); }
  return out;
}
function appendRow_(name, obj) {
  var s = sheet_(name), h = HEADERS[name];
  s.getRange(s.getLastRow() + 1, 1, 1, h.length).setValues([h.map(function (k) { var v = obj[k]; return safe_(v === undefined ? '' : v); })]);
  if (esTablaAuditada_(name)) auditarFila_(name, null, obj);
}
function updateRow_(name, row, obj) {
  var s = sheet_(name), h = HEADERS[name];
  var anterior = esTablaAuditada_(name) ? readAll_(name).filter(function(r){ return r._row === row; })[0] : null;
  s.getRange(row, 1, 1, h.length).setValues([h.map(function (k) { var v = obj[k]; return safe_(v === undefined ? '' : v); })]);
  if (esTablaAuditada_(name)) auditarFila_(name, anterior, obj);
}

/* Auditoría de datos de negocio. Nunca registra tokens, hashes o códigos de acceso. */
var AUDIT_CONTEXT_ = null, AUDIT_SHADOW_ = null;
var AUDIT_TABLES_ = ['PE_Tramites','PE_Gestiones','PE_Anexos','PE_AnexoRelaciones','PE_Tematicas','PE_Config'];
function esTablaAuditada_(name) { return AUDIT_TABLES_.indexOf(name) >= 0; }
function datosAuditables_(name, row) {
  if (!row) return null;
  var out = {}; HEADERS[name].forEach(function(k){out[k] = row[k] === undefined || row[k] === null ? '' : row[k];}); return out;
}
function claveRegistro_(name, row) { return name === 'PE_AnexoRelaciones' ? row.anexo_id + '|' + row.gestion_id : name === 'PE_Tematicas' ? row.nombre : name === 'PE_Config' ? row.clave : row.id; }
function identidadHoja_(e) { try { return (e && e.user && e.user.getEmail()) || Session.getActiveUser().getEmail() || 'Usuario no identificado por Google'; } catch (_) { return 'Usuario no identificado por Google'; } }
function shadow_() {
  if (!AUDIT_SHADOW_) { AUDIT_SHADOW_ = {}; readAll_('PE_Instantanea').forEach(function(r){AUDIT_SHADOW_[r.clave] = r;}); }
  return AUDIT_SHADOW_;
}
function guardarInstantanea_(tabla, id, after) {
  var key = tabla + ':' + id, cache = shadow_(), old = cache[key];
  var row = {clave:key, tabla:tabla, registro_id:id, datos_json: after ? JSON.stringify(after) : ''};
  if (old) { updateRow_('PE_Instantanea', old._row, row); row._row = old._row; }
  else { appendRow_('PE_Instantanea', row); row._row = sheet_('PE_Instantanea').getLastRow(); }
  cache[key] = row;
}
function auditarFila_(tabla, before, after) {
  // setup previo a la actualización conserva compatibilidad con instalaciones antiguas.
  if (!ss_().getSheetByName('PE_Auditoria') || !ss_().getSheetByName('PE_Instantanea')) return;
  before = datosAuditables_(tabla, before); after = datosAuditables_(tabla, after);
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  var ctx = AUDIT_CONTEXT_ || {autor:identidadHoja_(), accion:'administracion', origen:'Apps Script'};
  var campos = HEADERS[tabla].filter(function(k){return JSON.stringify(before && before[k]) !== JSON.stringify(after && after[k]);});
  var id = claveRegistro_(tabla, after || before);
  appendRow_('PE_Auditoria', {id:uid_(), fecha_utc:nowUtc_(), autor:ctx.autor, accion:ctx.accion, op_id:ctx.opId || '', tabla:tabla, registro_id:id, campos:campos.join(', '), antes_json:before ? JSON.stringify(before) : '', despues_json:after ? JSON.stringify(after) : '', origen:ctx.origen || 'Pizarra'});
  if (before && after && claveRegistro_(tabla,before) !== id) guardarInstantanea_(tabla, claveRegistro_(tabla,before), null);
  guardarInstantanea_(tabla,id,after);
  props_().setProperty('DATA_REV', Utilities.getUuid());
}
function registrarEdicionEnHistorial_(t, cambios, ed, opId) {
  if (!cambios.length) return;
  appendRow_('PE_Gestiones', {id:uid_(), tramite_id:t.id, tipo:'edicion', texto:'Edición de datos del trámite:\n' + cambios.join('\n'), fecha_gestion:todayGye_(), fecha_registro_utc:nowUtc_(), fecha_envio:'', autor:ed.nombre, departamento:'', estado_resultante:t.estado, proxima_accion:t.proxima_accion, proxima_responsable:t.proxima_responsable, fecha_compromiso:t.fecha_compromiso, enlace:'', es_creacion:0, origen:'Edición de datos', op_id:opId, rectifica_id:''});
}

/** Compara con la última instantánea: también detecta pegados de varias celdas y filas eliminadas. */
function conciliarCambiosHoja_(autor, accion) {
  var previous = AUDIT_CONTEXT_; AUDIT_CONTEXT_ = {autor:autor, accion:accion, origen:'Google Sheets'};
  var cambios = 0;
  try {
    var cache = shadow_();
    AUDIT_TABLES_.forEach(function(tabla){
      var seen = {}, current = readAll_(tabla);
      current.forEach(function(r){
        var id = claveRegistro_(tabla,r); if (!id) return;
        var key = tabla + ':' + id, old = cache[key], before = old && old.datos_json ? JSON.parse(old.datos_json) : null;
        seen[key] = true;
        if (JSON.stringify(before) !== JSON.stringify(datosAuditables_(tabla,r))) {
          if (tabla === 'PE_Tramites') {
            r.version = Math.max(Number(r.version) || 0, Number(before && before.version) || 0) + 1;
            r.actualizado_en = nowUtc_(); r.actualizado_por = autor;
            var s=sheet_(tabla); s.getRange(r._row,1,1,HEADERS[tabla].length).setValues([HEADERS[tabla].map(function(k){return safe_(r[k] === undefined ? '' : r[k]);})]);
            if (before) registrarEdicionEnHistorial_(r, HEADERS[tabla].filter(function(k){return ['version','actualizado_en','actualizado_por'].indexOf(k)<0 && JSON.stringify(before[k])!==JSON.stringify(r[k]);}).map(function(k){return k + ': ' + String(before[k] || '—') + ' → ' + String(r[k] || '—');}), {nombre:autor}, 'hoja-' + uid_());
          }
          auditarFila_(tabla,before,r); cambios++;
        }
      });
      Object.keys(cache).forEach(function(key){var old=cache[key]; if(old.tabla===tabla && old.datos_json && !seen[key]){auditarFila_(tabla,JSON.parse(old.datos_json),null); cambios++;}});
    });
  } finally { AUDIT_CONTEXT_ = previous; }
  return cambios;
}
function auditarEdicionManual(e) {
  if (!e || !e.source) return;
  if (e.range && !esTablaAuditada_(e.range.getSheet().getName())) return;
  var lock=LockService.getScriptLock(); lock.waitLock(30000);
  try { AUDIT_SHADOW_=null; conciliarCambiosHoja_(identidadHoja_(e),'edicion_directa'); } finally { lock.releaseLock(); }
}
function auditarCambioEstructural(e) {
  if (!e || !e.source || e.changeType === 'EDIT' || e.changeType === 'FORMAT') return;
  auditarEdicionManual(e);
}
/** Ejecutar una vez; guarda línea base, no inventa autores o fechas de cambios anteriores. */
function instalarAuditoriaSV() {
  setup();
  var lock=LockService.getScriptLock(); lock.waitLock(30000);
  try {
    AUDIT_SHADOW_=null; var cache=shadow_(), inicial=Object.keys(cache).length===0;
    if (inicial) {
      var baseline=[];
      AUDIT_TABLES_.forEach(function(tabla){readAll_(tabla).forEach(function(r){var id=claveRegistro_(tabla,r);baseline.push([tabla+':'+id,tabla,id,JSON.stringify(datosAuditables_(tabla,r))]);});});
      if(baseline.length) sheet_('PE_Instantanea').getRange(2,1,baseline.length,4).setValues(baseline.map(function(row){return row.map(safe_);}));
      AUDIT_SHADOW_=null;
      appendRow_('PE_Auditoria',{id:uid_(),fecha_utc:nowUtc_(),autor:identidadHoja_(),accion:'linea_base',tabla:'sistema',registro_id:'auditoria-v1',campos:'',antes_json:'',despues_json:JSON.stringify({tramites:readAll_('PE_Tramites').length,gestiones:gestionesActivas_().length}),origen:'Instalación de auditoría'});
    } else conciliarCambiosHoja_(identidadHoja_(),'conciliacion');
  } finally {lock.releaseLock();}
  var handlers=ScriptApp.getProjectTriggers().map(function(t){return t.getHandlerFunction();});
  if(handlers.indexOf('auditarEdicionManual')<0) ScriptApp.newTrigger('auditarEdicionManual').forSpreadsheet(ss_()).onEdit().create();
  if(handlers.indexOf('auditarCambioEstructural')<0) ScriptApp.newTrigger('auditarCambioEstructural').forSpreadsheet(ss_()).onChange().create();
  console.log('Auditoría instalada. Se conserva la hoja, el historial existente y la URL de la API.');
}
function str_(v, max, req, label) {
  v = (v === undefined || v === null) ? '' : String(v).trim();
  if (req && !v) throw err_('validacion', 'Falta ' + label);
  if (v.length > max) throw err_('validacion', label + ' excede ' + max + ' caracteres');
  return v;
}
function date_(v, label, req) {
  v = (v || '').toString().trim();
  if (!v) { if (req) throw err_('validacion', 'Falta ' + label); return ''; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw err_('validacion', label + ' debe ser AAAA-MM-DD');
  var d = new Date(v + 'T12:00:00Z'); if (isNaN(d) || d.toISOString().slice(0, 10) !== v) throw err_('validacion', label + ' no es una fecha válida');
  return v;
}
function link_(v) {
  v = (v || '').toString().trim(); if (!v) return '';
  if (v.length > 1000 || !/^https?:\/\/[^\s]+$/i.test(v)) throw err_('validacion', 'El enlace debe empezar por http:// o https://');
  return v;
}

/* ---------- autenticación ---------- */
function issueToken_(ed) {
  var p = ed.id + '.' + ed.rol + '.' + (Date.now() + 14 * 24 * 3600 * 1000);
  return Utilities.base64EncodeWebSafe(p) + '.' + hmac_(p);
}
function auth_(token, minRole) {
  if (!token || token.indexOf('.') < 0) throw err_('auth', 'Sesión requerida');
  var parts = token.split('.'), p;
  try { p = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString(); } catch (e) { throw err_('auth', 'Token inválido'); }
  if (!safeEq_(hmac_(p), parts[1] || '')) throw err_('auth', 'Token inválido');
  var f = p.split('.'); if (Number(f[2]) < Date.now()) throw err_('auth', 'Sesión vencida');
  var ed = readAll_('PE_Editores').filter(function (e) { return e.id === f[0] && String(e.activo) === '1'; })[0];
  if (!ed) throw err_('auth', 'Acceso revocado');
  if (ROLES[ed.rol] < (ROLES[minRole] || 1)) throw err_('permiso', 'No tiene permiso para esta operación');
  return { id: ed.id, nombre: ed.nombre, rol: ed.rol };
}
function login_(code) {
  var cache = CacheService.getScriptCache();
  var fails = Number(cache.get('fails') || 0);
  if (fails >= 10) throw err_('bloqueado', 'Demasiados intentos. Espere 10 minutos.');
  code = str_(code, 100, true, 'código');
  var hit = readAll_('PE_Editores').filter(function (e) { return String(e.activo) === '1' && safeEq_(sha256hex_(e.salt + code), String(e.hash)); })[0];
  if (!hit) { cache.put('fails', String(fails + 1), 600); throw err_('auth', 'Código incorrecto'); }
  return { token: issueToken_(hit), nombre: hit.nombre, rol: hit.rol };
}
function serviceAuth_(key) { var k = prop_('SERVICE_KEY', true); if (!key || !safeEq_(String(key), k)) throw err_('auth', 'Clave de servicio inválida'); }

/* ---------- lectura ---------- */
function publicTramite_(t) {
  return { id: t.id, nombre: t.nombre, tematica: t.tematica, area: t.area, subseccion: t.subseccion_origen, estado: t.estado, responsable: t.responsable,
    avance: t.avance === '' ? null : Number(t.avance), situacion: t.situacion_actual, proximaAccion: t.proxima_accion, proximaResponsable: t.proxima_responsable,
    fechaCompromiso: t.fecha_compromiso, ultimaGestion: t.ultima_gestion_fecha, oculto: false, revision: t.revision,
    actualizadoEn: t.actualizado_en, actualizadoPor: t.actualizado_por, cerradoEn: t.cerrado_en, version: Number(t.version) };
}
function snapshot_(rev) {
  var tr = readAll_('PE_Tramites'), stamp = (prop_('DATA_REV') || '') + '|' + tr.length + '|' + tr.reduce(function (m, t) { return Math.max(m, Number(t.version) || 0) + 0; }, 0) + '|' + tr.map(function (t) { return t.actualizado_en; }).sort().pop();
  if (rev && rev === stamp) return { unchanged: true, rev: stamp };
  return { rev: stamp, hoy: todayGye_(), tramites: tr.map(publicTramite_), tematicas: readAll_('PE_Tematicas').filter(function (t) { return String(t.activa) === '1'; }).map(function (t) { return t.nombre; }),
    novedades: novedades_(tr), estados: ESTADOS, anexosPublicos: prop_('ANEXOS_PUBLICOS') === '1' };
}
function novedades_(tr) {
  var byId = {}; tr.forEach(function(t){ byId[t.id] = t; });
  return gestionesActivas_().filter(function(g){return byId[g.tramite_id];})
    .sort(function(a,b){return String(b.fecha_registro_utc).localeCompare(String(a.fecha_registro_utc)) || String(b.id).localeCompare(String(a.id));}).slice(0,10)
    .map(function(g){var t=byId[g.tramite_id]; return {id:g.id,tramiteId:t.id,nombre:t.nombre,tematica:t.tematica,area:t.area,responsable:t.responsable,tipo:g.tipo,texto:g.texto,fechaRegistro:g.fecha_registro_utc,fechaGestion:g.fecha_gestion,autor:g.autor,departamento:g.departamento,estado:g.estado_resultante,proximaAccion:g.proxima_accion};});
}
function detail_(id, role) {
  var t = readAll_('PE_Tramites').filter(function (x) { return x.id === id; })[0]; if (!t) throw err_('no_encontrado', 'Trámite no existe');
  var g = gestionesActivas_().filter(function (x) { return x.tramite_id === id; }).sort(function (a, b) { return a.fecha_registro_utc < b.fecha_registro_utc ? 1 : -1; });
  var rel = readAll_('PE_AnexoRelaciones'), an = readAll_('PE_Anexos'), canFiles = role !== 'consulta' || prop_('ANEXOS_PUBLICOS') === '1';
  return { tramite: publicTramite_(t), gestiones: g.map(function (x) {
    return { id: x.id, tipo: x.tipo, texto: x.texto, fechaGestion: x.fecha_gestion, fechaRegistro: x.fecha_registro_utc, fechaEnvio: x.fecha_envio, autor: x.autor, departamento: x.departamento,
      estado: x.estado_resultante, proximaAccion: x.proxima_accion, proximaResponsable: x.proxima_responsable, fechaCompromiso: x.fecha_compromiso, enlace: x.enlace, origen: x.origen, rectificaId: x.rectifica_id,
      anexos: rel.filter(function (r) { return r.gestion_id === x.id; }).map(function (r) { var a = an.filter(function (q) { return q.id === r.anexo_id; })[0]; return a ? { id: a.id, nombre: a.nombre, mime: a.mime, size: Number(a.size_bytes) || 0, disponible: canFiles && !!a.drive_file_id, estado: a.estado_migracion } : null; }).filter(Boolean) };
  }) };
}

/* ---------- escritura (bajo lock + idempotencia) ---------- */
function withOp_(opId, accion, ed, fn) {
  opId = str_(opId, 80, true, 'opId');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw err_('ocupado', 'El sistema está ocupado; reintente en unos segundos');
  try {
    var previousContext = AUDIT_CONTEXT_;
    AUDIT_CONTEXT_ = {autor:ed ? ed.nombre : 'migración', accion:accion, opId:opId, origen:'Pizarra'};
    var prev = readAll_('PE_Operaciones').filter(function (o) { return o.op_id === opId; })[0];
    if (prev) { var r = JSON.parse(prev.resultado_json); r.repetida = true; return r; }
    var res = fn();
    appendRow_('PE_Operaciones', { op_id: opId, accion: accion, resultado_json: JSON.stringify(res), fecha_utc: nowUtc_(), editor: ed ? ed.nombre : 'migración' });
    SpreadsheetApp.flush();
    return res;
  } finally { AUDIT_CONTEXT_ = previousContext; lock.releaseLock(); }
}
function findTramite_(id) { var t = readAll_('PE_Tramites').filter(function (x) { return x.id === id; })[0]; if (!t) throw err_('no_encontrado', 'Trámite no existe'); return t; }
function checkVersion_(t, expected) { if (expected !== undefined && Number(expected) !== Number(t.version)) throw err_('conflicto', 'Otra persona modificó este trámite. Recargue y revise antes de guardar.', { versionActual: Number(t.version) }); }
function slug_(s) { return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40); }

function crearTramite_(b, ed) {
  return withOp_(b.opId, 'tramite_crear', ed, function () {
    var nombre = str_(b.nombre, 200, true, 'nombre'), tem = str_(b.tematica, 80, true, 'temática');
    if (!readAll_('PE_Tematicas').some(function (x) { return x.nombre === tem; })) throw err_('validacion', 'Temática no existe');
    var id = (slug_(nombre) || 'tramite') + '-' + uid_().slice(0, 8), now = nowUtc_();
    var t = { id: id, nombre: nombre, tematica: tem, area: str_(b.area, 80, false, 'área'), subseccion_origen: '', estado: 'No iniciado', estado_origen: '', responsable: str_(b.responsable, 120, false, 'responsable'), avance: '',
      situacion_actual: str_(b.situacion, 4000, false, 'situación'), proxima_accion: '', proxima_responsable: '', fecha_compromiso: '', ultima_gestion_fecha: '', oculto_origen: 0, revision: '', creado_en: todayGye_(), creado_por: ed.nombre, actualizado_en: now, actualizado_por: ed.nombre, cerrado_en: '', version: 1 };
    appendRow_('PE_Tramites', t); return { ok: true, id: id, version: 1 };
  });
}

function agregarGestion_(b, ed) {
  return withOp_(b.opId, 'gestion_agregar', ed, function () {
    var t = findTramite_(str_(b.tramiteId, 100, true, 'trámite')); checkVersion_(t, b.expectedVersion);
    var estado = b.estado ? str_(b.estado, 30, true, 'estado') : t.estado; // por omisión CONSERVA el estado actual
    if (ESTADOS.indexOf(estado) < 0) throw err_('validacion', 'Estado no válido');
    if (t.estado === 'Completado') throw err_('validacion', 'El trámite está cerrado: use «Reabrir» para registrar nuevas gestiones');
    var texto = str_(b.texto, 4000, true, 'gestión'), fg = date_(b.fechaGestion, 'fecha de gestión', true), fe = date_(b.fechaEnvio, 'fecha de envío', false), fc = date_(b.fechaCompromiso, 'fecha compromiso', false);
    if (b.anexos !== undefined && (!Array.isArray(b.anexos) || b.anexos.length > 10)) throw err_('validacion', 'Hasta 10 anexos por gestión');
    var gid = uid_(), now = nowUtc_(), anexos = b.anexos || [];
    var departamento = str_(b.departamento, 60, false, 'departamento');
    var pa = str_(b.proximaAccion === undefined ? t.proxima_accion : b.proximaAccion, 1000, false, 'próxima acción');
    var pr = str_(b.proximaResponsable === undefined ? t.proxima_responsable : b.proximaResponsable, 120, false, 'responsable');
    if (b.fechaCompromiso === undefined) fc = t.fecha_compromiso || '';
    var enlace = link_(b.enlace), av;
    if (b.avance !== undefined && b.avance !== null && b.avance !== '') { av = Number(b.avance); if (!(av >= 0 && av <= 100)) throw err_('validacion', 'El avance debe estar entre 0 y 100'); }
    var disponibles = readAll_('PE_Anexos');
    anexos.forEach(function (aid, i) { if (anexos.indexOf(aid) !== i || !disponibles.some(function (a) { return a.id === aid && a.drive_file_id; })) throw err_('validacion', 'Anexo inválido o duplicado'); });
    appendRow_('PE_Gestiones', { id: gid, tramite_id: t.id, tipo: 'gestion', texto: texto, fecha_gestion: fg, fecha_registro_utc: now, fecha_envio: fe, autor: ed.nombre, departamento: departamento,
      estado_resultante: estado, proxima_accion: pa, proxima_responsable: pr, fecha_compromiso: fc,
      enlace: enlace, es_creacion: 0, origen: b.origen === 'importado_ia' ? 'Importado con asistencia de IA' : 'Registro manual', op_id: b.opId, rectifica_id: '' });
    anexos.forEach(function (aid) { var a = readAll_('PE_Anexos').filter(function (x) { return x.id === aid; })[0]; if (!a) throw err_('validacion', 'Anexo desconocido ' + aid); appendRow_('PE_AnexoRelaciones', { anexo_id: aid, gestion_id: gid, tramite_id: t.id }); if (a.estado_migracion === 'subido_sin_vincular') { a.estado_migracion = 'vinculado'; updateRow_('PE_Anexos', a._row, a); } });
    var nv = Number(t.version) + 1;
    t.estado = estado; t.situacion_actual = texto; t.proxima_accion = pa; t.proxima_responsable = pr; t.fecha_compromiso = fc;
    t.ultima_gestion_fecha = fg; t.actualizado_en = now; t.actualizado_por = ed.nombre; t.version = nv; t.cerrado_en = estado === 'Completado' ? todayGye_() : '';
    if (av !== undefined) t.avance = av;
    updateRow_('PE_Tramites', t._row, t); notifyPush_({ tipo: 'nueva_gestion', tramiteId: t.id });
    return { ok: true, gestionId: gid, version: nv };
  });
}

function rectificarGestion_(b, ed) {
  return withOp_(b.opId, 'gestion_rectificar', ed, function () {
    var g = gestionesActivas_().filter(function (x) { return x.id === b.gestionId; })[0]; if (!g) throw err_('no_encontrado', 'Gestión no existe');
    var t = findTramite_(g.tramite_id), gid = uid_(), now = nowUtc_();
    appendRow_('PE_Gestiones', { id: gid, tramite_id: t.id, tipo: 'rectificacion', texto: str_(b.texto, 4000, true, 'texto rectificado') + '\n[Motivo: ' + str_(b.motivo, 500, true, 'motivo') + ']', fecha_gestion: todayGye_(), fecha_registro_utc: now, fecha_envio: '', autor: ed.nombre,
      departamento: g.departamento, estado_resultante: t.estado, proxima_accion: '', proxima_responsable: '', fecha_compromiso: '', enlace: '', es_creacion: 0, origen: 'Rectificación', op_id: b.opId, rectifica_id: g.id });
    t.version = Number(t.version) + 1; t.actualizado_en = now; t.actualizado_por = ed.nombre; updateRow_('PE_Tramites', t._row, t);
    return { ok: true, gestionId: gid, version: t.version };
  });
}

function actualizarTramite_(b, ed) { // temática, nombre, responsable, avance (sin tocar estado: eso va por gestión/reabrir)
  return withOp_(b.opId, 'tramite_actualizar', ed, function () {
    var t = findTramite_(b.id); checkVersion_(t, b.expectedVersion);
    var antes = datosAuditables_('PE_Tramites', t);
    if (b.tematica !== undefined) { var tm = str_(b.tematica, 80, true, 'temática'); if (!readAll_('PE_Tematicas').some(function (x) { return x.nombre === tm; })) throw err_('validacion', 'Temática no existe'); t.tematica = tm; }
    if (b.nombre !== undefined) t.nombre = str_(b.nombre, 200, true, 'nombre');
    if (b.responsable !== undefined) t.responsable = str_(b.responsable, 120, false, 'responsable');
    if (b.avance !== undefined) { if (b.avance === null || b.avance === '') t.avance = ''; else { var av = Number(b.avance); if (!(av >= 0 && av <= 100)) throw err_('validacion', 'Avance 0–100'); t.avance = av; } }
    var labels={nombre:'Nombre',tematica:'Temática',responsable:'Responsable',avance:'Avance'};
    var cambios=Object.keys(labels).filter(function(k){return String(antes[k])!==String(t[k]);}).map(function(k){return labels[k]+': '+(antes[k] === '' ? 'No reportado' : antes[k])+' → '+(t[k] === '' ? 'No reportado' : t[k]);});
    if (!cambios.length) return {ok:true,version:Number(t.version),sinCambios:true};
    t.version = Number(t.version) + 1; t.actualizado_en = nowUtc_(); t.actualizado_por = ed.nombre; updateRow_('PE_Tramites', t._row, t);
    registrarEdicionEnHistorial_(t,cambios,ed,b.opId);
    return { ok: true, version: t.version };
  });
}

function reabrir_(b, ed) {
  return withOp_(b.opId, 'reabrir', ed, function () {
    var t = findTramite_(b.id); checkVersion_(t, b.expectedVersion); if (t.estado !== 'Completado') throw err_('validacion', 'El trámite no está cerrado');
    var nuevo = str_(b.estado || 'En ejecución', 30, true, 'estado'); if (ESTADOS.indexOf(nuevo) < 0 || nuevo === 'Completado') throw err_('validacion', 'Estado de reapertura no válido');
    var now = nowUtc_();
    appendRow_('PE_Gestiones', { id: uid_(), tramite_id: t.id, tipo: 'reapertura', texto: 'Reapertura. Motivo: ' + str_(b.motivo, 500, true, 'motivo'), fecha_gestion: todayGye_(), fecha_registro_utc: now, fecha_envio: '', autor: ed.nombre, departamento: '', estado_resultante: nuevo,
      proxima_accion: '', proxima_responsable: '', fecha_compromiso: '', enlace: '', es_creacion: 0, origen: 'Reapertura', op_id: b.opId, rectifica_id: '' });
    t.estado = nuevo; t.cerrado_en = ''; t.version = Number(t.version) + 1; t.actualizado_en = now; t.actualizado_por = ed.nombre; updateRow_('PE_Tramites', t._row, t);
    return { ok: true, version: t.version };
  });
}

function guardarTematica_(b, ed) {
  return withOp_(b.opId, 'tematica_guardar', ed, function () {
    var nombre = str_(b.nombre, 80, true, 'nombre'), all = readAll_('PE_Tematicas');
    if (b.renombrarDe) { var o = all.filter(function (x) { return x.nombre === b.renombrarDe; })[0]; if (!o) throw err_('no_encontrado', 'Temática no existe');
      if (all.some(function (x) { return x.nombre === nombre; })) throw err_('validacion', 'Ya existe esa temática');
      updateRow_('PE_Tematicas', o._row, { nombre: nombre, orden: o.orden, activa: o.activa });
      readAll_('PE_Tramites').filter(function (t) { return t.tematica === b.renombrarDe; }).forEach(function (t) { t.tematica = nombre; t.version=Number(t.version)+1; t.actualizado_en=nowUtc_(); t.actualizado_por=ed.nombre; updateRow_('PE_Tramites', t._row, t); registrarEdicionEnHistorial_(t,['Temática: '+b.renombrarDe+' → '+nombre],ed,b.opId); });
    } else if (!all.some(function (x) { return x.nombre === nombre; })) appendRow_('PE_Tematicas', { nombre: nombre, orden: all.length + 1, activa: 1 });
    return { ok: true };
  });
}

/* ---------- anexos (Drive) ---------- */
function subirAnexo_(b, ed) {
  return withOp_(b.opId, 'anexo_subir', ed, function () {
    var nombre = str_(b.nombre, 200, true, 'nombre').replace(/[\\\/:*?"<>|\u0000-\u001f]/g, '_'), mime = str_(b.mime, 120, true, 'tipo');
    if (MIME_OK.indexOf(mime) < 0) throw err_('validacion', 'Tipo de archivo no permitido');
    var bytes = Utilities.base64Decode(str_(b.base64, 16 * 1024 * 1024, true, 'archivo'));
    if (bytes.length > MAX_BYTES) throw err_('validacion', 'El archivo supera 10 MB');
    var blob = Utilities.newBlob(bytes, mime, nombre), file = DriveApp.getFolderById(prop_('DRIVE_FOLDER_ID', true)).createFile(blob);
    var id = uid_();
    try {
      appendRow_('PE_Anexos', { id: id, nombre: nombre, mime: mime, size_bytes: bytes.length, sha256: Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes).map(function (x) { return ('0' + (x & 255).toString(16)).slice(-2); }).join(''), claude_id_origen: '', url_origen: '', estado_migracion: 'subido_sin_vincular', drive_file_id: file.getId(), drive_url: file.getUrl(), verificado_en: nowUtc_() });
    } catch (e) { file.setTrashed(true); throw e; } // si el registro falla no queda archivo huérfano
    return { ok: true, anexoId: id, nombre: nombre, size: bytes.length };
  });
}
function obtenerAnexo_(id, ed) {
  var a = readAll_('PE_Anexos').filter(function (x) { return x.id === id; })[0]; if (!a || !a.drive_file_id) throw err_('no_encontrado', 'Anexo no disponible');
  var f = DriveApp.getFileById(a.drive_file_id);
  return { nombre: a.nombre, mime: a.mime, base64: Utilities.base64Encode(f.getBlob().getBytes()) };
}

/* ---------- importación (admin; repetible sin duplicados) ---------- */
function importarLote_(b, ed) {
  var lock = LockService.getScriptLock(); if (!lock.tryLock(30000)) throw err_('ocupado', 'Ocupado');
  try {
    var res = { importados: 0, omitidos: 0, fallidos: [] }, tabla = { tramites: 'PE_Tramites', gestiones: 'PE_Gestiones', anexos: 'PE_Anexos', relaciones: 'PE_AnexoRelaciones', tematicas: 'PE_Tematicas' }[b.tabla];
    if (!tabla) throw err_('validacion', 'Tabla desconocida');
    var key = tabla === 'PE_AnexoRelaciones' ? function (r) { return r.anexo_id + '|' + r.gestion_id; } : tabla === 'PE_Tematicas' ? function (r) { return r.nombre; } : function (r) { return r.id; };
    var existing = {}; readAll_(tabla).forEach(function (r) { existing[key(r)] = 1; });
    var buf = [];
    (b.filas || []).slice(0, 200).forEach(function (r, i) {
      try { var k = key(r); if (!k) throw new Error('sin clave'); if (existing[k]) { res.omitidos++; return; } existing[k] = 1; buf.push(HEADERS[tabla].map(function (h) { return safe_(r[h] === undefined ? '' : r[h]); })); res.importados++; }
      catch (e) { res.fallidos.push({ fila: i, error: String(e.message) }); }
    });
    if (buf.length) {
      var previousContext=AUDIT_CONTEXT_; AUDIT_CONTEXT_={autor:ed.nombre,accion:'importar_lote',origen:'Importación'};
      try { buf.forEach(function(vals){var row={}; HEADERS[tabla].forEach(function(k,i){row[k]=unsafe_(vals[i]);}); appendRow_(tabla,row);}); }
      finally {AUDIT_CONTEXT_=previousContext;}
    }
    return res;
  } finally { lock.releaseLock(); }
}

/* ---------- alimentación del servicio push (solo con SERVICE_KEY) ---------- */
function pushFeed_(desdeIso) {
  var hoy = todayGye_(), tr = readAll_('PE_Tramites').filter(function (t) { return t.estado !== 'Completado'; });
  function dias(a, b) { return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000); }
  return { hoy: hoy,
    compromisos: tr.filter(function (t) { return t.fecha_compromiso; }).map(function (t) { return { id: t.id, nombre: t.nombre, fecha: t.fecha_compromiso, dias: dias(hoy, t.fecha_compromiso) }; }),
    sinActualizar: tr.map(function (t) { return { id: t.id, nombre: t.nombre, diasSinGestion: t.ultima_gestion_fecha ? dias(t.ultima_gestion_fecha, hoy) : null }; }),
    nuevas: gestionesActivas_().filter(function (g) { return g.tipo === 'gestion' && desdeIso && g.fecha_registro_utc > desdeIso; }).map(function (g) { return { tramiteId: g.tramite_id, registro: g.fecha_registro_utc }; }) };
}
function notifyPush_(evento) {
  var url = prop_('PUSH_URL'); if (!url) return;
  try { UrlFetchApp.fetch(url.replace(/\/$/, '') + '/evento', { method: 'post', contentType: 'application/json', payload: JSON.stringify(evento), headers: { 'X-Service-Key': prop_('SERVICE_KEY') }, muteHttpExceptions: true }); } catch (e) { console.error('push', e); }
}

/* ---------- HTTP ---------- */
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function fail_(e) { var known = !!e.code; if (!known) console.error(e && e.stack || e); return { ok: false, error: { code: e.code || 'interno', message: known ? e.message : 'Error interno', extra: e.extra || null } }; }

function doGet(e) {
  try {
    var a = (e.parameter || {}).action || 'ping';
    if (a === 'ping') return out_({ ok: true, servicio: 'pizarra-vdu', hora: nowUtc_() });
    if (a === 'snapshot' && prop_('CONSULTA_PUBLICA') === '1') return out_({ ok: true, data: snapshot_(e.parameter.rev) });
    throw err_('auth', 'Use POST con sesión');
  } catch (x) { return out_(fail_(x)); }
}

function doPost(e) {
  try {
    if (!e.postData || e.postData.contents.length > 20 * 1024 * 1024) throw err_('validacion', 'Solicitud inválida');
    var b = JSON.parse(e.postData.contents), a = b.action;
    if (a === 'anexo_get' && !b.token && prop_('CONSULTA_PUBLICA') === '1' && prop_('ANEXOS_PUBLICOS') === '1') return out_({ok:true,data:obtenerAnexoPublico_(b.id)});
    if (a === 'login') return out_({ ok: true, data: login_(b.code) });
    if (a === 'push_feed') { serviceAuth_(b.serviceKey); return out_({ ok: true, data: pushFeed_(b.desde) }); }
    if (a === 'snapshot' && prop_('CONSULTA_PUBLICA') === '1' && !b.token) return out_({ ok: true, data: snapshot_(b.rev) });
    if (prop_('CONSULTA_PUBLICA') === '1' && !b.token && a === 'detalle') return out_({ ok: true, data: detail_(str_(b.id, 100, true, 'id'), 'consulta') });
    var minRole = { acceso_cambiar_clave: 'admin', whoami: 'consulta', snapshot: 'consulta', detalle: 'consulta', anexo_get: 'consulta', tematica_guardar: 'admin', importar_lote: 'admin' }[a] || 'editor';
    var ed = auth_(b.token, minRole), data;
    switch (a) {
      case 'acceso_cambiar_clave': data = cambiarClaveAdministrador_(b, ed); break;
      case 'whoami': data = { nombre: ed.nombre, rol: ed.rol }; break;
      case 'snapshot': data = snapshot_(b.rev); data.rol = ed.rol; data.usuario = ed.nombre; break;
      case 'detalle': data = detail_(b.id, ed.rol); break;
      case 'anexo_get': if (ed.rol === 'consulta' && prop_('ANEXOS_PUBLICOS') !== '1') throw err_('permiso', 'Los anexos solo están disponibles para editores'); data = ed.rol === 'consulta' ? obtenerAnexoPublico_(b.id) : obtenerAnexo_(b.id, ed); break;
      case 'tramite_crear': data = crearTramite_(b, ed); break;
      case 'gestion_agregar': data = agregarGestion_(b, ed); break;
      case 'gestion_eliminar_previa': data = previaEliminarGestion_(b); break;
      case 'gestion_eliminar': data = eliminarGestion_(b, ed); break;
      case 'gestion_rectificar': data = rectificarGestion_(b, ed); break;
      case 'tramite_actualizar': data = actualizarTramite_(b, ed); break;
      case 'reabrir': data = reabrir_(b, ed); break;
      case 'tematica_guardar': data = guardarTematica_(b, ed); break;
      case 'anexo_subir': data = subirAnexo_(b, ed); break;
      case 'importar_lote': data = importarLote_(b, ed); break;
      default: throw err_('validacion', 'Acción desconocida');
    }
    return out_({ ok: true, data: data });
  } catch (x) { return out_(fail_(x)); }
}

/* ---------- administración (se ejecuta desde el editor de Apps Script) ---------- */
/** 1) Crea pestañas PE_* sin tocar las existentes. Idempotente. */
function setup() {
  var ss = ss_();
  Object.keys(HEADERS).forEach(function (n) {
    var s = ss.getSheetByName(n) || ss.insertSheet(n), h = HEADERS[n];
    if (s.getLastRow() === 0) s.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
    s.getRange(1, 1, s.getMaxRows(), h.length).setNumberFormat('@'); // texto: evita fórmulas y desplazamientos de fecha
    s.setFrozenRows(1);
  });
  var t = ss.getSheetByName('PE_Tematicas'); if (t.getLastRow() < 2) ['TUPE','Prefabricados','Casa U','Convenios','Financiamiento','Normativa','Compromisos presidenciales','Otros'].forEach(function (n, i) { appendRow_('PE_Tematicas', { nombre: n, orden: i + 1, activa: 1 }); });
  if (!props_().getProperty('TOKEN_SECRET')) props_().setProperty('TOKEN_SECRET', Utilities.getUuid() + Utilities.getUuid());
  if (!props_().getProperty('SERVICE_KEY')) props_().setProperty('SERVICE_KEY', Utilities.getUuid() + Utilities.getUuid());
  if (!props_().getProperty('ANEXOS_PUBLICOS')) props_().setProperty('ANEXOS_PUBLICOS', '0');
  if (!props_().getProperty('CONSULTA_PUBLICA')) props_().setProperty('CONSULTA_PUBLICA', '0');
  console.log('Setup completo. Defina SPREADSHEET_ID y DRIVE_FOLDER_ID en Propiedades del script.');
}
/** 2) Crea un acceso. El código se muestra UNA vez en el registro de ejecución. rol: consulta | editor | admin */
function crearAcceso(nombre, rol) {
  if (!ROLES[rol]) throw new Error('rol inválido');
  var code = (Utilities.getUuid().replace(/-/g, '').slice(0, 12)).toUpperCase(), salt = uid_();
  appendRow_('PE_Editores', { id: uid_(), nombre: nombre, rol: rol, salt: salt, hash: sha256hex_(salt + code), activo: 1, creado_en: nowUtc_() });
  console.log('Acceso creado para ' + nombre + ' (' + rol + '). Código: ' + code + ' — entréguelo por un canal privado; no se puede recuperar.');
}
function revocarAcceso(id) { var r = readAll_('PE_Editores').filter(function (x) { return x.id === id; })[0]; if (r) { r.activo = 0; updateRow_('PE_Editores', r._row, r); } }
/** Verifica integridad referencial; útil tras importar. */
function validarIntegridad() {
  var t = {}, rep = []; readAll_('PE_Tramites').forEach(function (x) { t[x.id] = 1; });
  var g = gestionesActivas_(); g.forEach(function (x) { if (!t[x.tramite_id]) rep.push('Gestión huérfana ' + x.id); });
  var an = {}; readAll_('PE_Anexos').forEach(function (x) { an[x.id] = 1; });
  readAll_('PE_AnexoRelaciones').forEach(function (r) { if (!an[r.anexo_id]) rep.push('Relación a anexo inexistente ' + r.anexo_id); });
  console.log(rep.length ? rep.join('\n') : 'Integridad OK: ' + Object.keys(t).length + ' trámites, ' + g.length + ' gestiones');
}

/** Tras copiar a mano los 17 archivos originales a la carpeta de Drive (con su nombre original), vincula y VERIFICA tamaño + SHA-256.
 *  Solo marca «verificado» si coinciden; si el nombre coincide pero el contenido no, marca «discrepancia». Repetible. */
function vincularAnexosPorNombre() {
  var byName = {}, it = DriveApp.getFolderById(prop_('DRIVE_FOLDER_ID', true)).getFiles(), rep = { verificados: 0, discrepancias: [], faltantes: [] };
  while (it.hasNext()) { var f = it.next(); (byName[f.getName()] = byName[f.getName()] || []).push(f); }
  readAll_('PE_Anexos').filter(function (a) { return a.estado_migracion === 'pendiente_recuperacion' || a.estado_migracion === 'discrepancia'; }).forEach(function (a) {
    var cands = byName[a.nombre] || []; if (!cands.length) { rep.faltantes.push(a.nombre); return; }
    var good = cands.filter(function (f) { var by = f.getBlob().getBytes(); return by.length === Number(a.size_bytes) && Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, by).map(function (x) { return ('0' + (x & 255).toString(16)).slice(-2); }).join('') === a.sha256; })[0];
    if (good) { a.drive_file_id = good.getId(); a.drive_url = good.getUrl(); a.estado_migracion = 'verificado'; a.verificado_en = nowUtc_(); updateRow_('PE_Anexos', a._row, a); rep.verificados++; }
    else { a.estado_migracion = 'discrepancia'; updateRow_('PE_Anexos', a._row, a); rep.discrepancias.push(a.nombre); }
  });
  console.log(JSON.stringify(rep)); return rep;
}
/** Archivos subidos desde la app cuya gestión no se registró (p. ej. falló el guardado). Revíselos y bórrelos a mano o vincúlelos. */
function anexosSinVincular() {
  var rel = {}; readAll_('PE_AnexoRelaciones').forEach(function (r) { rel[r.anexo_id] = 1; });
  var l = readAll_('PE_Anexos').filter(function (a) { return a.estado_migracion === 'subido_sin_vincular' && !rel[a.id]; }).map(function (a) { return a.nombre + ' · ' + a.drive_url; });
  console.log(l.length ? l.join('\n') : 'Ninguno'); return l;
}
function respaldoDiario() { // programar con un activador de tiempo; copia el libro en la carpeta de Drive
  var f = DriveApp.getFileById(prop_('SPREADSHEET_ID', true)); f.makeCopy('Respaldo pizarra ' + todayGye_(), DriveApp.getFolderById(prop_('DRIVE_FOLDER_ID', true)));
}

/* Eliminación reversible de actualizaciones desde el historial. */
HEADERS.PE_GestionesEliminadas = ['id','gestion_id','tramite_id','fecha_utc','autor','motivo','gestion_json','tramite_antes_json','tramite_despues_json','op_id'];
if(AUDIT_TABLES_.indexOf('PE_GestionesEliminadas')<0) AUDIT_TABLES_.push('PE_GestionesEliminadas');
function gestionesActivas_() {
  var bajas = ss_().getSheetByName('PE_GestionesEliminadas') ? readAll_('PE_GestionesEliminadas') : [];
  var ids = {}; bajas.forEach(function(r){ids[r.gestion_id]=true;});
  return readAll_('PE_Gestiones').filter(function(g){return !ids[g.id];});
}
function planEliminarGestion_(b) {
  var all=gestionesActivas_(), g=all.filter(function(x){return x.id===b.gestionId;})[0];
  if(!g) throw err_('no_encontrado','La actualización ya no está disponible.');
  if(['gestion','rectificacion'].indexOf(g.tipo)<0 || String(g.es_creacion)==='1') throw err_('validacion','Las altas y los cambios estructurales no se eliminan desde aquí.');
  var t=findTramite_(g.tramite_id); checkVersion_(t,b.expectedVersion);
  if(all.some(function(x){return x.rectifica_id===g.id;})) throw err_('validacion','Elimine primero las rectificaciones de esta actualización.');
  var ult=all.filter(function(x){return x.tramite_id===t.id && (x.tipo==='gestion'||x.tipo==='creacion');}).sort(function(a,b){return String(b.fecha_registro_utc).localeCompare(String(a.fecha_registro_utc)) || b._row-a._row;})[0];
  var before=null, fields=['estado','avance','situacion_actual','proxima_accion','proxima_responsable','fecha_compromiso','ultima_gestion_fecha','cerrado_en'];
  if(g.tipo==='gestion' && ult && ult.id===g.id) {
    var logs=readAll_('PE_Auditoria').filter(function(a){return a.tabla==='PE_Tramites'&&a.registro_id===t.id&&a.op_id===g.op_id&&a.antes_json&&a.despues_json;});
    if(!g.op_id || logs.length!==1) throw err_('validacion','Esta actualización antigua no tiene una copia anterior suficiente para deshacerla automáticamente. Use Rectificar.');
    before=JSON.parse(logs[0].antes_json);
    var removed=ss_().getSheetByName('PE_GestionesEliminadas')?readAll_('PE_GestionesEliminadas'):[];
    if(removed.some(function(r){var old=JSON.parse(r.gestion_json);return old.tramite_id===t.id && old.texto===before.situacion_actual && old.fecha_gestion===before.ultima_gestion_fecha;})) throw err_('conflicto','La situación anterior pertenece a otra actualización eliminada. Use Rectificar para no recuperarla por error.');
    var after=JSON.parse(logs[0].despues_json);
    if(!fields.every(function(k){return String(t[k]==null?'':t[k])===String(after[k]==null?'':after[k]);})) throw err_('conflicto','Hay cambios posteriores en este trámite. Revise o rectifique la actualización para conservarlos.');
  }
  return {g:g,t:t,before:before,fields:fields};
}
function previaEliminarGestion_(b) {
  var p=planEliminarGestion_(b);
  return {gestionId:p.g.id,restaura:!!p.before,situacionAnterior:p.before?p.before.situacion_actual:null,fechaAnterior:p.before?p.before.ultima_gestion_fecha:null};
}
function eliminarGestion_(b,ed) {
  return withOp_(b.opId,'gestion_eliminar',ed,function(){
    var motivo=str_(b.motivo,500,true,'motivo');
    var previous=ss_().getSheetByName('PE_GestionesEliminadas')?readAll_('PE_GestionesEliminadas').filter(function(r){return r.gestion_id===b.gestionId&&r.op_id===b.opId;})[0]:null;
    if(previous)return {ok:true,restaurada:JSON.parse(previous.tramite_antes_json).situacion_actual!==JSON.parse(previous.tramite_despues_json).situacion_actual,version:JSON.parse(previous.tramite_despues_json).version};
    var p=planEliminarGestion_(b), t=p.t;
    if(!ss_().getSheetByName('PE_GestionesEliminadas')) ss_().insertSheet('PE_GestionesEliminadas').getRange(1,1,1,HEADERS.PE_GestionesEliminadas.length).setValues([HEADERS.PE_GestionesEliminadas]);
    var next=datosAuditables_('PE_Tramites',t);
    if(p.before)p.fields.forEach(function(k){next[k]=p.before[k]==null?'':p.before[k];});
    next.version=Number(t.version)+1;next.actualizado_en=nowUtc_();next.actualizado_por=ed.nombre;
    var baja={op_id:b.opId,id:uid_(),gestion_id:p.g.id,tramite_id:t.id,fecha_utc:nowUtc_(),autor:ed.nombre,motivo:motivo,gestion_json:JSON.stringify(datosAuditables_('PE_Gestiones',p.g)),tramite_antes_json:JSON.stringify(datosAuditables_('PE_Tramites',t)),tramite_despues_json:JSON.stringify(next)};
    updateRow_('PE_Tramites',t._row,next);
    try { appendRow_('PE_GestionesEliminadas',baja); } catch(e) { updateRow_('PE_Tramites',t._row,t); throw e; }
    props_().setProperty('DATA_REV',uid_());
    return {ok:true,restaurada:!!p.before,version:next.version};
  });
}

function cambiarClaveAdministrador_(b,ed) {
  if(ed.rol!=='admin')throw err_('permiso','Solo el administrador puede cambiar esta clave.');
  var nueva=str_(b.nuevaClave,100,true,'nueva clave');
  if(nueva.length<6)throw err_('validacion','La clave debe tener al menos 6 caracteres.');
  var lock=LockService.getScriptLock();if(!lock.tryLock(20000))throw err_('ocupado','Sistema ocupado; reintente.');
  try {
    var row=readAll_('PE_Editores').filter(function(r){return r.id===ed.id&&String(r.activo)==='1';})[0];
    if(!row)throw err_('auth','Acceso revocado. Ingrese de nuevo.');
    row.id=uid_();row.salt=Utilities.getUuid();row.hash=sha256hex_(row.salt+nueva);row.nombre='Administrador';
    updateRow_('PE_Editores',row._row,row);
    return {token:issueToken_(row),nombre:row.nombre,rol:row.rol};
  }finally{lock.releaseLock();}
}

function obtenerAnexoPublico_(id) {
  id=str_(id,100,true,'anexo');
  if(prop_('ANEXOS_PUBLICOS')!=='1')throw err_('permiso','La descarga pública de anexos no está habilitada.');
  var valid={},tramites={};gestionesActivas_().forEach(function(g){valid[g.id]=g.tramite_id;});readAll_('PE_Tramites').forEach(function(t){tramites[t.id]=true;});
  if(!readAll_('PE_AnexoRelaciones').some(function(r){return r.anexo_id===id&&valid[r.gestion_id]===r.tramite_id&&tramites[r.tramite_id];}))throw err_('no_encontrado','Anexo no disponible.');
  return obtenerAnexo_(id,{rol:'consulta'});
}