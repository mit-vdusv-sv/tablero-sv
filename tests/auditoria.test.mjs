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

test('eliminar última gestión restaura cierre, avance y compromisos, mantiene respaldo y es idempotente',()=>{
 const {b,call,id}=init();const c=b.ctx;const before=call({action:'detalle',id}).data.tramite;
 const g=call({action:'gestion_agregar',opId:'prueba-borrar',tramiteId:id,expectedVersion:1,texto:'Prueba',fechaGestion:'2026-12-03',estado:'Completado',avance:80,proximaAccion:'Acción prueba',fechaCompromiso:'2026-12-20'}).data;
 const preview=call({action:'gestion_eliminar_previa',gestionId:g.gestionId,expectedVersion:2});assert.equal(preview.data.restaura,true);
 const req={action:'gestion_eliminar',opId:'borrar-1',gestionId:g.gestionId,expectedVersion:2,motivo:'Prueba descartada'};
 assert.equal(call(req).ok,true);assert.equal(call(req).data.repetida,true);
 const d=call({action:'detalle',id}).data;assert.equal(d.gestiones.length,0);assert.equal(d.tramite.situacion,before.situacion);assert.equal(d.tramite.estado,before.estado);assert.equal(d.tramite.avance,before.avance);assert.equal(d.tramite.fechaCompromiso,before.fechaCompromiso);assert.equal(d.tramite.proximaAccion,before.proximaAccion);
 assert.equal(call({action:'snapshot'}).data.novedades.length,0);assert.equal(c.readAll_('PE_Gestiones').length,1);assert.equal(c.readAll_('PE_GestionesEliminadas').length,1);
 assert.equal(JSON.parse(c.readAll_('PE_GestionesEliminadas')[0].gestion_json).texto,'Prueba');assert.ok(c.readAll_('PE_Auditoria').some(a=>a.accion==='gestion_eliminar'));
});
test('eliminar gestión anterior conserva la situación actual y no recupera luego otra eliminada',()=>{
 const {call,id}=init();let a=call({action:'gestion_agregar',opId:'g-a',tramiteId:id,texto:'Anterior',fechaGestion:'2026-12-01'}).data;
 let z=call({action:'gestion_agregar',opId:'g-z',tramiteId:id,texto:'Actual',fechaGestion:'2026-12-03'}).data;
 assert.equal(call({action:'gestion_eliminar',opId:'d-a',gestionId:a.gestionId,motivo:'Duplicado',expectedVersion:3}).ok,true);
 assert.equal(call({action:'detalle',id}).data.tramite.situacion,'Actual');
 assert.equal(call({action:'gestion_eliminar',opId:'d-z',gestionId:z.gestionId,motivo:'Prueba',expectedVersion:4}).error.code,'conflicto');
});
test('eliminar rechaza consulta pública, motivo vacío, conflicto y alta; conserva anexos',()=>{
 const {b,call,id}=init();const g=call({action:'gestion_agregar',opId:'g-s',tramiteId:id,texto:'A',fechaGestion:'2026-12-03'}).data;
 assert.equal(b.call({action:'gestion_eliminar',opId:'x',gestionId:g.gestionId,motivo:'x'}).error.code,'auth');
 assert.equal(call({action:'gestion_eliminar',opId:'x',gestionId:g.gestionId,motivo:''}).error.code,'validacion');
 assert.equal(call({action:'gestion_eliminar',opId:'x',gestionId:g.gestionId,motivo:'x',expectedVersion:1}).error.code,'conflicto');
 const r=call({action:'gestion_rectificar',opId:'rect',gestionId:g.gestionId,texto:'corregido',motivo:'corrección'}).data;
 assert.equal(call({action:'gestion_eliminar_previa',gestionId:g.gestionId}).error.code,'validacion');
 assert.equal(call({action:'gestion_eliminar',opId:'del-r',gestionId:r.gestionId,motivo:'Prueba'}).ok,true);assert.equal(call({action:'detalle',id}).data.tramite.situacion,'A');
});

test('eliminación conserva relaciones y archivos de anexos para recuperación',()=>{
 const {b,call,id}=init();b.ctx.appendRow_('PE_Anexos',{id:'a1',nombre:'informe.pdf',drive_file_id:'archivo-drive',size_bytes:100});
 const g=call({action:'gestion_agregar',opId:'con-anexo',tramiteId:id,texto:'Informe',fechaGestion:'2026-12-03',anexos:['a1']}).data;
 assert.equal(call({action:'gestion_eliminar',opId:'elim-anexo',gestionId:g.gestionId,motivo:'Prueba',expectedVersion:2}).ok,true);
 assert.equal(b.ctx.readAll_('PE_AnexoRelaciones').length,1);assert.equal(b.ctx.readAll_('PE_Anexos')[0].drive_file_id,'archivo-drive');
 assert.equal(call({action:'detalle',id}).data.gestiones.length,0);
});
test('no elimina la última entrada migrada sin instantánea ni los cambios estructurales',()=>{
 const {b,call,id}=init();b.ctx.appendRow_('PE_Gestiones',{id:'migrada',tramite_id:id,tipo:'gestion',texto:'Antigua',fecha_gestion:'2026-01-01',fecha_registro_utc:'2026-01-01T12:00:00Z',op_id:''});
 assert.equal(call({action:'gestion_eliminar_previa',gestionId:'migrada'}).error.code,'validacion');
 b.ctx.appendRow_('PE_Gestiones',{id:'alta',tramite_id:id,tipo:'creacion',texto:'Alta'});
 assert.equal(call({action:'gestion_eliminar',opId:'no-alta',gestionId:'alta',motivo:'x'}).error.code,'validacion');
});

test('administrador cambia clave y nombre, invalida sesiones previas y no registra claves ni tokens',()=>{
 const {b,call}=init();const old=call({action:'whoami'});assert.equal(old.ok,true);
 const res=call({action:'acceso_cambiar_clave',nuevaClave:'Ejemplo2026'});assert.equal(res.ok,true);assert.equal(res.data.nombre,'Administrador');
 assert.equal(call({action:'whoami'}).error.code,'auth');assert.equal(b.call({action:'login',code:'codigo'}).error.code,'auth');
 const login=b.call({action:'login',code:'Ejemplo2026'});assert.equal(login.ok,true);assert.equal(b.call({action:'whoami',token:login.data.token}).data.nombre,'Administrador');
 assert.ok(!JSON.stringify(b.ctx.readAll_('PE_Auditoria')).includes('Ejemplo2026'));assert.ok(!JSON.stringify(b.ctx.readAll_('PE_Operaciones')).includes(res.data.token));
 assert.equal(b.call({action:'acceso_cambiar_clave',nuevaClave:'Ejemplo2026'}).error.code,'auth');
});

test('descarga pública requiere permiso, vínculo con gestión activa y conserva restricciones de escritura',()=>{
 const {b,call,id}=init();b.props.CONSULTA_PUBLICA='1';
 const up=call({action:'anexo_subir',opId:'pub-up',nombre:'doc.pdf',mime:'application/pdf',base64:Buffer.from('documento').toString('base64')}).data;
 assert.equal(b.call({action:'anexo_get',id:up.anexoId}).error.code,'auth');
 b.props.ANEXOS_PUBLICOS='1';assert.equal(b.call({action:'anexo_get',id:up.anexoId}).error.code,'no_encontrado');
 const g=call({action:'gestion_agregar',opId:'pub-g',tramiteId:id,texto:'Documento',fechaGestion:'2026-12-03',anexos:[up.anexoId]}).data;
 const pub=b.call({action:'anexo_get',id:up.anexoId});assert.equal(pub.ok,true);assert.equal(Buffer.from(pub.data.base64,'base64').toString(),'documento');
 assert.equal(b.call({action:'detalle',id}).data.gestiones[0].anexos[0].disponible,true);
 assert.equal(b.call({action:'gestion_agregar',opId:'evil',tramiteId:id,texto:'x',fechaGestion:'2026-12-03'}).error.code,'auth');
 call({action:'gestion_eliminar',opId:'pub-del',gestionId:g.gestionId,motivo:'Prueba'});
 assert.equal(b.call({action:'anexo_get',id:up.anexoId}).error.code,'no_encontrado');
 assert.equal(call({action:'anexo_get',id:up.anexoId}).ok,true);
});