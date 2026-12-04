import test from 'node:test';import assert from 'node:assert/strict';import {Api} from '../public/js/api.js';
test('escrituras activan envío inmediato conservando sesión e idempotencia; lecturas y anexos siguen en Google',async()=>{
 const original=globalThis.fetch,seen=[];globalThis.fetch=async(url,opts)=>{seen.push({url,body:JSON.parse(opts.body)});return Response.json({ok:true,data:{}});};
 try{const api=new Api('https://google.example',{getItem:()=> 'session-test'},'https://push.example/');
 for(const action of ['gestion_agregar','gestion_rectificar','tramite_actualizar','reabrir','importar_lote'])await api.call(action,{opId:'same-id'});
 for(const action of ['snapshot','detalle','anexo_subir'])await api.call(action);
 assert.ok(seen.slice(0,5).every(x=>x.url==='https://push.example/guardar'&&x.body.token==='session-test'&&x.body.opId==='same-id'));
 assert.ok(seen.slice(5).every(x=>x.url==='https://google.example'));
 }finally{globalThis.fetch=original;}
});
