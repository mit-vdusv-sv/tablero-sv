import test from 'node:test'; import assert from 'node:assert/strict';
import * as L from '../public/js/logic.js';
const T = (o) => ({ id: 'x', nombre: 'X', tematica: 'Otros', area: 'Ale', responsable: 'Ale', estado: 'En ejecución', avance: null, situacion: '', proximaAccion: '', fechaCompromiso: '', ultimaGestion: '2026-12-01', oculto: false, ...o });
test('fechas sin desplazamiento de día y zona Ecuador', () => {
  assert.equal(L.fmtFecha('2026-12-03'), '3 dic 2026'); assert.equal(L.fmtFecha('2026-01-01'), '1 ene 2026');
  assert.equal(L.isoUtcToGye('2026-09-24T01:58:33.499Z'), '2026-09-23'); assert.equal(L.fmtRegistro('2026-09-24T01:58:33.499Z'), '23 sep 2026 20:58');
  assert.equal(L.hoyGye(Date.parse('2026-12-04T04:59:00Z')), '2026-12-03'); assert.equal(L.hoyGye(Date.parse('2026-12-04T05:00:00Z')), '2026-12-04');
});
test('avance: «No reportado» y nunca 0 inventado', () => { assert.equal(L.avanceTexto(T({})), 'No reportado'); assert.equal(L.avanceTexto(T({ avance: 0 })), '0 %'); assert.equal(L.avanceTexto(T({ avance: 45 })), '45 %'); });
test('indicador de vencimiento', () => {
  const h = '2026-12-03';
  assert.equal(L.vencimiento(T({ fechaCompromiso: '2026-12-01' }), h).nivel, 'vencido'); assert.equal(L.vencimiento(T({ fechaCompromiso: '2026-12-03' }), h).nivel, 'hoy');
  assert.equal(L.vencimiento(T({ fechaCompromiso: '2026-12-05' }), h).nivel, 'proximo'); assert.equal(L.vencimiento(T({ fechaCompromiso: '2026-12-20' }), h).nivel, 'ok');
  assert.equal(L.vencimiento(T({ fechaCompromiso: '2026-12-01', estado: 'Completado' }), h).nivel, 'ninguno', 'cerrados no vencen');
  assert.equal(L.vencimiento(T({}), h).nivel, 'ninguno');
});
const data = [T({ id: 'a', nombre: 'Árbol Zamora', tematica: 'TUPE', estado: 'En ejecución' }), T({ id: 'b', nombre: 'Banco', tematica: 'Financiamiento', estado: 'En pausa' }), T({ id: 'c', nombre: 'Cerrado', estado: 'Completado' }), T({ id: 'd', nombre: 'Oculto plan', oculto: true })];
test('vistas: activos incluye los antiguos ocultos y excluye cerrados; histórico solo cerrados; favoritos', () => {
  const f = (o) => L.filtrar(data, { favs: new Set(['b', 'c']), ...o }).map((x) => x.id);
  assert.deepEqual(f({ vista: 'activos' }), ['a', 'b', 'd']); assert.deepEqual(f({ vista: 'activos', incluirOcultos: true }), ['a', 'b', 'd']);
  assert.deepEqual(f({ vista: 'historico' }), ['c']); assert.deepEqual(f({ vista: 'favoritos' }), ['b'], 'un favorito cerrado pasa al histórico');
});
test('búsqueda sin tildes/mayúsculas, filtros combinados y limpiar', () => {
  const f = (o) => L.filtrar(data, { vista: 'activos', favs: new Set(), ...o }).map((x) => x.id);
  assert.deepEqual(f({ q: 'arbol' }), ['a']); assert.deepEqual(f({ tematica: 'Financiamiento' }), ['b']); assert.deepEqual(f({ estado: 'En pausa', q: 'banco' }), ['b']); assert.deepEqual(f({ q: 'zzz' }), []);
  assert.equal(L.filtrosActivos({ q: '', tematica: '', area: '', responsable: '', estado: '' }), false); assert.equal(L.filtrosActivos({ q: 'a' }), true);
});
test('avisos: vencidos, próximos y sin actualizar; incluye antiguos ocultos y excluye cerrados', () => {
  const d = [T({ id: 'v', fechaCompromiso: '2026-12-01' }), T({ id: 'p', fechaCompromiso: '2026-12-04' }), T({ id: 's', ultimaGestion: '2026-11-01' }), T({ id: 'c', estado: 'Completado', fechaCompromiso: '2026-11-01', ultimaGestion: '2026-01-01' }), T({ id: 'o', oculto: true, fechaCompromiso: '2026-11-01' })];
  const a = L.avisos(d, '2026-12-03'); assert.deepEqual(a.map((x) => x.tipo + ':' + x.t.id), ['vencido:o', 'vencido:v', 'proximo:p', 'sin_actualizar:s']);
});
test('escape HTML y enlaces seguros', () => { assert.equal(L.esc('<img src=x onerror=alert(1)>"\''), '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;'); assert.equal(L.safeUrl('javascript:alert(1)'), ''); assert.equal(L.safeUrl('https://a.ec/x'), 'https://a.ec/x'); });
test('validación de gestión y archivos', () => {
  assert.deepEqual(Object.keys(L.validarGestion({ texto: '', fechaGestion: '2026-02-31', enlace: 'ftp://x', avance: 101 })).sort(), ['avance', 'enlace', 'fechaGestion', 'texto']);
  assert.deepEqual(L.validarGestion({ texto: 'ok', fechaGestion: '2026-12-03', avance: '' }), {});
  assert.ok(L.validarArchivo({ name: 'a.exe', type: 'application/x-msdownload', size: 1 })); assert.ok(L.validarArchivo({ name: 'a.pdf', type: 'application/pdf', size: 11e6 })); assert.equal(L.validarArchivo({ name: 'a.pdf', type: 'application/pdf', size: 1e6 }), '');
});