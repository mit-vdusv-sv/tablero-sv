import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBackend } from './gas-mock.mjs';
function init(){
  const b=loadBackend(); b.ctx.appendRow_('PE_Editores',{id:'test-ed',nombre:'Editor prueba',rol:'admin',salt:'s',hash:b.ctx.sha256hex_('scodigo'),activo:1});
  const token=b.call({action:'login',code:'codigo'}).data.token;
  const call=body=>b.call({...body,token});
  const id=call({action:'tramite_crear',opId:'alta',nombre:'Proyecto prueba',tematica:'Otros'}).data.id;
  return {b,call,id};
}
test('editar deja antes/después en Sheets, una entrada de historial y reintentar no duplica',()=>{
  const {b,call,id}=init();
  const req={action:'tramite_actualizar',opId:'edit-1',id,expectedVersion:1,responsable:'Nueva persona',avance:30};
  assert.equal(call(req).ok,true); assert.equal(call(req).data.repetida,true);
  const d=call({action:'detalle',id}).data;
  assert.equal(d.gestiones.length,1); assert.equal(d.gestiones[0].tipo,'edicion');
  assert.equal(d.gestiones[0].autor,'Editor prueba'); assert.match(d.gestiones[0].texto,/Nueva persona/);
  const rows=b.ctx.readAll_('PE_Auditoria').filter(r=>r.tabla==='PE_Tramites' && r.accion==='tramite_actualizar');
  assert.equal(rows.length,1); assert.equal(JSON.parse(rows[0].antes_json).responsable,'');
  assert.equal(JSON.parse(rows[0].despues_json).responsable,'Nueva persona');
  assert.equal(rows[0].autor,'Editor prueba');
  assert.ok(!b.ctx.readAll_('PE_Auditoria').some(r=>r.tabla==='PE_Editores' || r.tabla==='PE_Operaciones'));
});
test('catálogo renombrado invalida snapshot y registra cambios por proyecto',()=>{
  const {b,call,id}=init(), first=call({action:'snapshot'}).data;
  assert.equal(call({action:'tematica_guardar',opId:'rename',nombre:'General',renombrarDe:'Otros'}).ok,true);
  const next=call({action:'snapshot',rev:first.rev}).data;
  assert.notEqual(next.rev,first.rev); assert.equal(next.tramites[0].tematica,'General');
  assert.equal(call({action:'detalle',id}).data.gestiones[0].tipo,'edicion');
  assert.ok(b.ctx.readAll_('PE_Auditoria').some(r=>r.tabla==='PE_Tematicas' && r.accion==='tematica_guardar'));
});
test('pegado directo y eliminación de fila conservan evidencia; conciliación repetida no duplica',()=>{
  const {b,id}=init(), c=b.ctx;
  const t=c.findTramite_(id); b.sheets.PE_Tramites.data[t._row-1][c.HEADERS.PE_Tramites.indexOf('responsable')]='Cambio directo';
  const count=c.conciliarCambiosHoja_('Usuario de hoja','edicion_directa'); assert.ok(count>=1);
  assert.equal(c.findTramite_(id).version,2);
  const a=c.readAll_('PE_Auditoria').filter(r=>r.tabla==='PE_Tramites' && r.accion==='edicion_directa');
  assert.equal(a.length,1); assert.equal(JSON.parse(a[0].antes_json).responsable,'');
  assert.equal(JSON.parse(a[0].despues_json).responsable,'Cambio directo');
  assert.equal(c.conciliarCambiosHoja_('Usuario de hoja','edicion_directa'),0);
  b.sheets.PE_Tramites.data.splice(t._row-1,1);
  assert.equal(c.conciliarCambiosHoja_('Usuario de hoja','eliminacion_directa'),1);
  const last=c.readAll_('PE_Auditoria').at(-1); assert.equal(last.despues_json,''); assert.match(last.antes_json,/Cambio directo/);
});
test('edición sin cambios o inválida no inventa gestiones y consulta pública no expone auditoría',()=>{
  const {b,call,id}=init();
  assert.equal(call({action:'tramite_actualizar',opId:'noop',id,nombre:'Proyecto prueba'}).data.sinCambios,true);
  assert.equal(call({action:'detalle',id}).data.gestiones.length,0);
  const n=b.ctx.readAll_('PE_Auditoria').length;
  assert.equal(call({action:'tramite_actualizar',opId:'invalid',id,avance:200}).ok,false);
  assert.equal(b.ctx.readAll_('PE_Auditoria').length,n);
  b.props.CONSULTA_PUBLICA='1';
  assert.equal(b.call({action:'snapshot'}).data.auditoria,undefined);
});

test('novedades devuelve las diez últimas entradas reales, repetidas por trámite y también cerrados, sin huérfanos e incluyendo los antes ocultos',()=>{
  const {b,call,id}=init(), c=b.ctx;
  const closed=call({action:'tramite_crear',opId:'closed',nombre:'Cerrado',tematica:'Otros'}).data.id;
  const hidden=call({action:'tramite_crear',opId:'hidden',nombre:'Oculto',tematica:'Otros'}).data.id;
  const t=c.findTramite_(closed), h=c.findTramite_(hidden);
  b.sheets.PE_Tramites.data[t._row-1][c.HEADERS.PE_Tramites.indexOf('estado')]='Completado';
  b.sheets.PE_Tramites.data[h._row-1][c.HEADERS.PE_Tramites.indexOf('oculto_origen')]=1;
  for(let i=1;i<=12;i++)c.appendRow_('PE_Gestiones',{id:'g'+i,tramite_id:i===12?closed:id,fecha_registro_utc:`2026-12-${String(i).padStart(2,'0')}T12:00:00Z`,texto:'Cambio '+i,autor:'Equipo',tipo:'gestion'});
  for(const tid of ['inexistente'])c.appendRow_('PE_Gestiones',{id:tid,tramite_id:tid,fecha_registro_utc:'2027-01-01T00:00:00Z',texto:'No publicar'});
  const rows=call({action:'snapshot'}).data.novedades;
  assert.equal(rows.length,10); assert.equal(rows[0].id,'g12'); assert.equal(rows.at(-1).id,'g3');
  assert.equal(rows[0].nombre,'Cerrado'); assert.equal(rows[1].tramiteId,id); assert.equal(rows[2].tramiteId,id);
  c.appendRow_('PE_Gestiones',{id:'nueva-antes-oculta',tramite_id:hidden,fecha_registro_utc:'2027-01-02T00:00:00Z',texto:'Ahora visible'});
  assert.equal(call({action:'snapshot'}).data.novedades[0].tramiteId,hidden);
  assert.equal(call({action:'snapshot'}).data.tramites.find(t=>t.id===hidden).oculto,false);
  assert.ok(rows.every(r=>!('token' in r)&&!('drive_file_id' in r)));
});