import test from 'node:test';
import assert from 'node:assert/strict';
import { prepararImportacion, completarGestion } from '../public/js/importaciones.js';
const t = { id:'t1', nombre:'Proyecto', estado:'En pausa', version:3, proximaAccion:'Llamar', fechaCompromiso:'2026-12-10', avance:25 };
const doc = () => ({ formato:'pizarra-vdu-gestiones/v1', importacionId:'oficio-123', gestiones:[{id:'g1', tramiteId:'t1', texto:'Nueva gestión', fechaGestion:'2026-12-03'}] });
test('importación conserva campos omitidos, autor no se acepta del documento y opId es estable', async () => {
  const a = await prepararImportacion(doc(), [t]);
  const b = await prepararImportacion(doc(), [t]);
  assert.equal(a[0].opId,b[0].opId);
  assert.equal(a[0].after.proximaAccion,'Llamar');
  assert.equal(completarGestion(a[0],[],3).fechaCompromiso,'2026-12-10');
  assert.equal(a[0].data.origen,'importado_ia');
  assert.equal(a[0].data.autor,undefined);
});
test('rechaza proyecto ambiguo o inexistente, cerrado, fechas falsas, duplicados y anexo faltante', async () => {
  for (const modify of [d=>d.gestiones[0].tramiteId='otro', d=>d.gestiones[0].fechaGestion='2026-02-31', d=>d.gestiones.push({...d.gestiones[0]}), d=>d.gestiones[0].archivos=['oficio.pdf'], d=>d.gestiones[0].estado='inventado']) {
    const d=doc(); modify(d); await assert.rejects(prepararImportacion(d,[t]));
  }
  await assert.rejects(prepararImportacion(doc(),[{...t,estado:'Completado'}]));
});
test('varias gestiones del mismo proyecto preservan cambios anteriores en el lote', async () => {
  const d=doc(); d.gestiones[0].proximaAccion='Enviar'; d.gestiones.push({id:'g2',tramiteId:'t1',texto:'Seguimiento',fechaGestion:'2026-12-04'});
  const rows=await prepararImportacion(d,[t]);
  assert.equal(rows[1].before.proximaAccion,'Enviar');
  assert.notEqual(rows[0].opId,rows[1].opId);
});
