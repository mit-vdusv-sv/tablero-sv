import crypto from 'node:crypto'; import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { loadBackend } from './gas-mock.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
function setupWith() {
  const b = loadBackend();
  b.ctx.crearAcceso('Admin', 'admin'); b.ctx.crearAcceso('Kimberly', 'editor'); b.ctx.crearAcceso('Lector', 'consulta');
  const codes = {}; // el código solo está en el log; en el test lo reconstruimos creando accesos con sal conocida
  const mk = (nombre, rol, code) => { const salt = 's' + nombre; b.ctx.appendRow_('PE_Editores', { id: 'id-' + nombre, nombre, rol, salt, hash: b.ctx.sha256hex_(salt + code), activo: 1, creado_en: '' }); };
  mk('Ed', 'editor', 'CODEED'); mk('Con', 'consulta', 'CODECON'); mk('Adm', 'admin', 'CODEADM');
  const login = (c) => b.call({ action: 'login', code: c }).data.token;
  return { b, ed: login('CODEED'), con: login('CODECON'), adm: login('CODEADM') };
}
test('sin sesión no se lee ni escribe; ping sí', () => {
  const { b } = setupWith();
  assert.equal(b.call({ action: 'snapshot' }).ok, false);
  assert.equal(b.call({ action: 'gestion_agregar', opId: '1' }).error.code, 'auth');
  assert.equal(b.call({ action: 'ping' }, 'GET').ok, true);
  assert.equal(b.call({ action: 'snapshot' }, 'GET').ok, false);
});
test('token manipulado o código incorrecto se rechazan; bloqueo tras 10 fallos', () => {
  const { b, ed } = setupWith();
  assert.equal(b.call({ action: 'snapshot', token: ed.slice(0, -2) + 'xx' }).ok, false);
  for (let i = 0; i < 10; i++) assert.equal(b.call({ action: 'login', code: 'MAL' + i }).error.code, 'auth');
  assert.equal(b.call({ action: 'login', code: 'CODEED' }).error.code, 'bloqueado');
});
test('consulta no puede escribir ni abrir anexos (por defecto); editor sí escribe', () => {
  const { b, ed, con } = setupWith();
  const nuevo = { action: 'tramite_crear', opId: 'op-1', nombre: '=HYPERLINK("x")', tematica: 'TUPE', area: 'Ale', responsable: 'Ale' };
  assert.equal(b.call({ ...nuevo, token: con }).error.code, 'permiso');
  const r = b.call({ ...nuevo, token: ed }); assert.equal(r.ok, true);
  const s = b.call({ action: 'snapshot', token: con }).data; assert.equal(s.tramites.length, 1);
  assert.equal(s.tramites[0].nombre, '=HYPERLINK("x")', 'se devuelve el texto original');
  const raw = b.sheets.PE_Tramites.data[1][1]; assert.ok(raw.startsWith("'"), 'en la hoja queda neutralizado: ' + raw);
  assert.equal(s.tramites[0].avance, null, 'sin avance reportado = null, nunca 0');
});
test('idempotencia: el mismo opId no duplica; doble clic seguro', () => {
  const { b, ed } = setupWith();
  const c = { action: 'tramite_crear', opId: 'dup', nombre: 'A', tematica: 'Otros', token: ed };
  const a1 = b.call(c), a2 = b.call(c); assert.equal(a1.data.id, a2.data.id); assert.equal(a2.data.repetida, true);
  assert.equal(b.sheets.PE_Tramites.data.length, 2);
});
test('gestión: conserva estado actual, actualiza situación, versiona y detecta conflicto', () => {
  const { b, ed } = setupWith();
  const id = b.call({ action: 'tramite_crear', opId: 'c1', nombre: 'T', tematica: 'Otros', token: ed }).data.id;
  const g = (extra) => b.call({ action: 'gestion_agregar', tramiteId: id, texto: 'Reunión', fechaGestion: '2026-12-03', token: ed, ...extra });
  const r1 = g({ opId: 'g1', estado: 'En pausa', expectedVersion: 1, fechaCompromiso: '2026-12-10' }); assert.equal(r1.ok, true);
  const r2 = g({ opId: 'g2', expectedVersion: 2 }); assert.equal(r2.ok, true);
  const t = b.call({ action: 'detalle', id, token: ed }).data.tramite; assert.equal(t.estado, 'En pausa', 'no se reinicia a En trámite'); assert.equal(t.version, 3);
  const r3 = g({ opId: 'g3', expectedVersion: 1 }); assert.equal(r3.error.code, 'conflicto'); assert.equal(r3.error.extra.versionActual, 3);
  assert.equal(g({ opId: 'g4', fechaGestion: '2026-02-31' }).error.code, 'validacion');
  assert.equal(g({ opId: 'g5', enlace: 'javascript:alert(1)' }).error.code, 'validacion');
  assert.equal(g({ opId: 'g6', avance: 150 }).error.code, 'validacion');
});
test('importación registra autor de sesión y no escribe historial con campos o anexos inválidos', () => {
  const { b, ed } = setupWith();
  const id = b.call({ action:'tramite_crear', opId:'import-create', nombre:'Importado', tematica:'Otros', token:ed }).data.id;
  const base = { action:'gestion_agregar', tramiteId:id, texto:'Desde PDF', fechaGestion:'2026-12-03', token:ed, origen:'importado_ia', autor:'Autor falso' };
  for (const [i, invalid] of [{avance:150}, {anexos:['inexistente']}, {departamento:'x'.repeat(61)}, {enlace:'javascript:alert(1)'}].entries()) {
    const n=b.ctx.readAll_('PE_Gestiones').length;
    assert.equal(b.call({...base,...invalid,opId:'invalid-'+i}).ok,false);
    assert.equal(b.ctx.readAll_('PE_Gestiones').length,n);
    assert.equal(b.ctx.findTramite_(id).version,1);
  }
  const r=b.call({...base,opId:'import-valid',expectedVersion:1}); assert.equal(r.ok,true);
  assert.equal(b.call({...base,opId:'import-valid',expectedVersion:1}).data.repetida,true);
  const d=b.call({action:'detalle',id,token:ed}).data;
  assert.equal(d.gestiones.length,1);
  assert.equal(d.gestiones[0].autor,'Ed');
  assert.equal(d.gestiones[0].origen,'Importado con asistencia de IA');
});

test('cerrar, exigir reapertura explícita y registrar el evento; historial no se borra', () => {
  const { b, ed } = setupWith();
  const id = b.call({ action: 'tramite_crear', opId: 'c', nombre: 'T', tematica: 'Otros', token: ed }).data.id;
  b.call({ action: 'gestion_agregar', opId: 'x1', tramiteId: id, texto: 'Fin', fechaGestion: '2026-12-03', estado: 'Completado', token: ed });
  assert.equal(b.call({ action: 'gestion_agregar', opId: 'x2', tramiteId: id, texto: 'Más', fechaGestion: '2026-12-04', token: ed }).error.code, 'validacion');
  assert.equal(b.call({ action: 'reabrir', opId: 'x3', id, motivo: 'Nuevo oficio', token: ed }).ok, true);
  const d = b.call({ action: 'detalle', id, token: ed }).data; assert.equal(d.tramite.estado, 'En ejecución'); assert.ok(d.gestiones.some((x) => x.tipo === 'reapertura'));
  assert.equal(b.call({ action: 'gestion_rectificar', opId: 'r1', gestionId: d.gestiones.find((x) => x.tipo === 'gestion').id, texto: 'Corrección', motivo: 'Error de fecha', token: ed }).ok, true);
  assert.ok(b.call({ action: 'detalle', id, token: ed }).data.gestiones.length === 3);
});
test('anexos: validación de tipo y tamaño; descarga solo editores; archivo huérfano se elimina si falla el registro', () => {
  const { b, ed, con } = setupWith();
  const up = (o) => b.call({ action: 'anexo_subir', opId: o.opId, nombre: o.nombre || 'a.pdf', mime: o.mime || 'application/pdf', base64: o.b64 ?? Buffer.from('%PDF-1.4 hola').toString('base64'), token: ed });
  assert.equal(up({ opId: 'u1', mime: 'application/x-msdownload' }).error.code, 'validacion');
  assert.equal(up({ opId: 'u2', b64: Buffer.alloc(11 * 1024 * 1024, 1).toString('base64') }).error.code, 'validacion');
  const ok = up({ opId: 'u3', nombre: '../../a:b.pdf' }); assert.equal(ok.ok, true); assert.ok(!/[\/:]/.test(ok.data.nombre));
  assert.equal(b.call({ action: 'anexo_get', id: ok.data.anexoId, token: con }).error.code, 'permiso');
  const f = b.call({ action: 'anexo_get', id: ok.data.anexoId, token: ed }).data; assert.equal(Buffer.from(f.base64, 'base64').toString(), '%PDF-1.4 hola');
  const orig = b.ctx.appendRow_; b.ctx.appendRow_ = (n, o) => { if (n === 'PE_Anexos') throw new Error('falla simulada'); return orig(n, o); };
  assert.equal(up({ opId: 'u4' }).ok, false); assert.equal(b.files[b.files.length - 1].trashed, true);
});
test('importar_lote es repetible sin duplicados y solo admin', () => {
  const { b, ed, adm } = setupWith();
  const filas = [{ id: 'a', nombre: 'A' }, { id: 'b', nombre: 'B' }];
  assert.equal(b.call({ action: 'importar_lote', tabla: 'tramites', filas, token: ed }).error.code, 'permiso');
  assert.deepEqual(b.call({ action: 'importar_lote', tabla: 'tramites', filas, token: adm }).data, { importados: 2, omitidos: 0, fallidos: [] });
  assert.deepEqual(b.call({ action: 'importar_lote', tabla: 'tramites', filas, token: adm }).data, { importados: 0, omitidos: 2, fallidos: [] });
});
test('push_feed exige SERVICE_KEY; excluye cerrados y ocultos', () => {
  const { b, ed } = setupWith();
  const mk = (n, e) => { const id = b.call({ action: 'tramite_crear', opId: 'p' + n, nombre: n, tematica: 'Otros', token: ed }).data.id; if (e) b.call({ action: 'gestion_agregar', opId: 'q' + n, tramiteId: id, texto: 't', fechaGestion: '2026-12-01', estado: e, fechaCompromiso: '2026-12-05', token: ed }); return id; };
  mk('Activo', 'En ejecución'); mk('Cerrado', 'Completado');
  assert.equal(b.call({ action: 'push_feed', serviceKey: 'mala' }).ok, false);
  const f = b.call({ action: 'push_feed', serviceKey: b.props.SERVICE_KEY }).data;
  assert.deepEqual(f.compromisos.map((x) => x.nombre), ['Activo']); assert.ok(f.sinActualizar.every((x) => x.nombre !== 'Cerrado'));
});
test('importación real del respaldo (CSV generados) sin duplicados y con integridad', () => {
  const dir = path.join(here, '../../private/salida-migracion'); if (!fs.existsSync(dir)) return;
  const { b, adm } = setupWith();
  const parse = (txt) => { const rows = []; let r = [], f = '', q = false; for (let i = 0; i < txt.length; i++) { const c = txt[i]; if (q) { if (c === '"') { if (txt[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ',') { r.push(f); f = ''; } else if (c === '\n') { r.push(f); rows.push(r); r = []; f = ''; } else if (c !== '\r') f += c; } return rows; };
  const load = (file) => { const [h, ...rs] = parse(fs.readFileSync(path.join(dir, file), 'utf8')); return rs.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]]))); };
  const run = () => ['tramites:PE_Tramites', 'gestiones:PE_Gestiones', 'anexos:PE_Anexos', 'relaciones:PE_AnexoRelaciones'].map((x) => { const [t, f] = x.split(':'); const rows = load(f + '.csv'), out = { importados: 0, omitidos: 0, fallidos: [] };
    for (let i = 0; i < rows.length; i += 200) { const r = b.call({ action: 'importar_lote', tabla: t, filas: rows.slice(i, i + 200), token: adm }).data; out.importados += r.importados; out.omitidos += r.omitidos; out.fallidos.push(...r.fallidos); } return out; });
  const a = run(); assert.deepEqual(a.map((x) => x.importados), [71, 325, 17, 54]); assert.ok(a.every((x) => x.fallidos.length === 0));
  const a2 = run(); assert.ok(a2.every((x) => x.importados === 0)); assert.deepEqual(a2.map((x) => x.omitidos), [71, 325, 17, 54]);
  b.ctx.validarIntegridad();
  const s = b.call({ action: 'snapshot', token: adm }).data; assert.equal(s.tramites.length, 71); assert.equal(s.tramites.filter((t) => t.avance !== null).length, 0);
  const o = b.call({ action: 'detalle', id: 'ale-techo-tech-17', token: adm }).data; assert.ok(o.gestiones.length > 0);
});
test('CONSULTA_PUBLICA=1 permite leer sin sesión, pero nunca escribir ni bajar anexos', () => {
  const { b, ed } = setupWith(); const id = b.call({ action: 'tramite_crear', opId: 'pc', nombre: 'P', tematica: 'Otros', token: ed }).data.id;
  assert.equal(b.call({ action: 'snapshot' }).ok, false); b.props.CONSULTA_PUBLICA = '1';
  assert.equal(b.call({ action: 'snapshot' }).ok, true); assert.equal(b.call({ action: 'snapshot' }, 'GET').ok, true); assert.equal(b.call({ action: 'detalle', id }).ok, true);
  assert.equal(b.call({ action: 'tramite_crear', opId: 'zz', nombre: 'Q', tematica: 'Otros' }).error.code, 'auth'); assert.equal(b.call({ action: 'anexo_get', id: 'x' }).error.code, 'auth');
});
test('whoami valida la sesión (lo usa el servicio push al suscribir)', () => { const { b, con } = setupWith(); assert.deepEqual(b.call({ action: 'whoami', token: con }).data, { nombre: 'Con', rol: 'consulta' }); assert.equal(b.call({ action: 'whoami' }).ok, false); });
test('vincularAnexosPorNombre verifica tamaño y SHA-256; no marca migrado si difiere', () => {
  const { b, ed, adm } = setupWith(); const bytes = Buffer.from('contenido original'), sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
  b.call({ action: 'importar_lote', tabla: 'anexos', token: adm, filas: [{ id: 'A', nombre: 'ok.pdf', size_bytes: bytes.length, sha256: sha(bytes), estado_migracion: 'pendiente_recuperacion' }, { id: 'B', nombre: 'malo.pdf', size_bytes: bytes.length, sha256: sha(bytes), estado_migracion: 'pendiente_recuperacion' }, { id: 'C', nombre: 'falta.pdf', size_bytes: 1, sha256: 'x', estado_migracion: 'pendiente_recuperacion' }] });
  const up = (n, c) => b.call({ action: 'anexo_subir', opId: 'u' + n, nombre: n, mime: 'application/pdf', base64: Buffer.from(c).toString('base64'), token: ed });
  up('ok.pdf', 'contenido original'); up('malo.pdf', 'contenido ALTERADO');
  const r = JSON.parse(JSON.stringify(b.ctx.vincularAnexosPorNombre())); assert.equal(r.verificados, 1); assert.deepEqual(r.discrepancias, ['malo.pdf']); assert.deepEqual(r.faltantes, ['falta.pdf']);
  const est = Object.fromEntries(b.ctx.readAll_('PE_Anexos').map((a) => [a.id, a.estado_migracion])); assert.equal(est.A, 'verificado'); assert.equal(est.B, 'discrepancia'); assert.equal(est.C, 'pendiente_recuperacion');
});
