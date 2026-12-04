import test from 'node:test';import assert from 'node:assert/strict';import worker from '../push-service/src/worker.js';
function env(){const data=new Map();return {ALLOWED_ORIGIN:'https://mit-vdusv-sv.github.io',MAX_SUBS:'300',SUBS:{get:async(k,type)=>{const v=data.get(k)||null;return v&&type==='json'?JSON.parse(v):v;},put:async(k,v)=>data.set(k,v),delete:async k=>data.delete(k),list:async({prefix})=>({keys:[...data.keys()].filter(k=>k.startsWith(prefix)).map(name=>({name})),list_complete:true})}};}
const sub={endpoint:'https://fcm.googleapis.com/fcm/send/test',keys:{p256dh:Buffer.alloc(65,1).toString('base64url'),auth:Buffer.alloc(16,2).toString('base64url')}};
const req=(path,b,origin='https://mit-vdusv-sv.github.io')=>new Request('https://push.example'+path,{method:'POST',headers:{Origin:origin},body:JSON.stringify(b)});
test('un consultante puede suscribirse solo a sus favoritos sin contraseña de editor',async()=>{const e=env();let r=await worker.fetch(req('/suscribir',{subscription:sub,prefs:{tramites:['a']}}),e);assert.equal(r.status,200);const j=await r.json();assert.deepEqual(j.prefs.tramites,['a']);assert.ok(j.secret);r=await worker.fetch(req('/preferencias',{id:j.id,secret:j.secret,prefs:{tramites:[]}}),e);assert.deepEqual((await r.json()).prefs.tramites,[]);r=await worker.fetch(req('/preferencias',{id:j.id,secret:'incorrecto',prefs:{tramites:['b']}}),e);assert.equal(r.status,403);r=await worker.fetch(req('/suscribir',{subscription:sub,prefs:{tramites:['b']}}),e);assert.equal(r.status,403);});
test('no se acepta todos como alcance ni origen ajeno',async()=>{const e=env();let r=await worker.fetch(req('/suscribir',{subscription:sub,prefs:{tramites:null}}),e);assert.deepEqual((await r.json()).prefs.tramites,[]);r=await worker.fetch(req('/suscribir',{subscription:sub},'https://otro.example'),e);assert.equal(r.status,403);});

test('revisión pública encola solo cambios de favoritos, conserva silencio y no repite pendientes',async()=>{
 const {revisarFavoritos}=await import('../push-service/src/worker.js');const e=env();const now=Date.parse('2026-12-04T03:00:00Z');
 await e.SUBS.put('sub:persona',JSON.stringify({...sub,prefs:{tramites:['a']},creado:'2026-12-03T18:00:00Z',follows:{a:'2026-12-03T18:00:00Z'},pending:[]}));
 const snapshot={rev:'rev1',tramites:[{id:'a',actualizadoEn:'2026-12-04T02:00:00Z',estado:'En ejecución'},{id:'b',actualizadoEn:'2026-12-04T02:01:00Z',estado:'En ejecución'}]};
 await revisarFavoritos(e,now,async()=>snapshot);let saved=await e.SUBS.get('sub:persona','json');assert.deepEqual(saved.pending,[{id:'a',at:'2026-12-04T02:00:00Z'}]);
 await revisarFavoritos(e,now,async()=>snapshot);saved=await e.SUBS.get('sub:persona','json');assert.equal(saved.pending.length,1);assert.equal((await e.SUBS.get('feed:cursor','json')).rev,'rev1');
});
test('marcar favorito no avisa cambios anteriores al seguimiento',async()=>{
 const {revisarFavoritos}=await import('../push-service/src/worker.js');const e=env();const now=Date.parse('2026-12-04T03:00:00Z');
 await e.SUBS.put('sub:persona',JSON.stringify({...sub,prefs:{tramites:['a']},creado:'2026-12-03T18:00:00Z',follows:{a:'2026-12-04T02:30:00Z'},pending:[]}));
 await revisarFavoritos(e,now,async()=>({rev:'rev1',tramites:[{id:'a',actualizadoEn:'2026-12-04T02:00:00Z',estado:'En ejecución'}]}));assert.deepEqual((await e.SUBS.get('sub:persona','json')).pending,[]);
});

test('revisión entrega push cifrado solo al favorito y deduplica la misma actualización',async()=>{
 const {revisarFavoritos}=await import('../push-service/src/worker.js');const e=env();const c=crypto.subtle;
 const vapid=await c.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);e.VAPID_PRIVATE_JWK=JSON.stringify(await c.exportKey('jwk',vapid.privateKey));e.VAPID_PUBLIC_KEY=Buffer.from(await c.exportKey('raw',vapid.publicKey)).toString('base64url');e.VAPID_SUBJECT='mailto:prueba@example.com';
 const ua=await c.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);const s={...sub,keys:{p256dh:Buffer.from(await c.exportKey('raw',ua.publicKey)).toString('base64url'),auth:Buffer.alloc(16,4).toString('base64url')},prefs:{tramites:['a']},creado:'2026-12-04T14:00:00Z',follows:{a:'2026-12-04T14:00:00Z'},pending:[]};await e.SUBS.put('sub:persona',JSON.stringify(s));
 const original=globalThis.fetch, requests=[];globalThis.fetch=async(u,o)=>{requests.push({url:String(u),body:o.body});return new Response(null,{status:201});};
 try{const snap={rev:'1',tramites:[{id:'a',actualizadoEn:'2026-12-04T15:00:00Z',ultimaGestion:'2026-12-04',estado:'En ejecución'},{id:'b',actualizadoEn:'2026-12-04T15:01:00Z',ultimaGestion:'2026-12-04',estado:'En ejecución'}]};await revisarFavoritos(e,Date.parse('2026-12-04T15:02:00Z'),async()=>snap);assert.equal(requests.length,1);assert.ok(requests[0].body.byteLength>0);await revisarFavoritos(e,Date.parse('2026-12-04T15:04:00Z'),async()=>snap);assert.equal(requests.length,1);const saved=await e.SUBS.get('sub:persona','json');saved.prefs.tramites=[];await e.SUBS.put('sub:persona',JSON.stringify(saved));snap.rev='2';snap.tramites[0].actualizadoEn='2026-12-04T15:05:00Z';await revisarFavoritos(e,Date.parse('2026-12-04T15:06:00Z'),async()=>snap);assert.equal(requests.length,1);}finally{globalThis.fetch=original;}
});

test('solo un guardado confirmado activa la revisión inmediata',async()=>{
 const e=env();e.APPS_SCRIPT_URL='https://google.example/exec';const original=globalThis.fetch,tasks=[];let ok=true,calls=0;
 globalThis.fetch=async(url,opts)=>{calls++;assert.equal(String(url),e.APPS_SCRIPT_URL);assert.equal(JSON.parse(opts.body).token,'session-test');return Response.json(ok?{ok:true,data:{gestionId:'g'}}:{ok:false,error:{code:'conflicto'}});};
 try{const ctx={waitUntil:p=>tasks.push(p)};
 let r=await worker.fetch(req('/guardar',{action:'gestion_agregar',token:'session-test'}),e,ctx);assert.equal((await r.json()).data.gestionId,'g');assert.equal(tasks.length,1);await Promise.all(tasks);
 ok=false;r=await worker.fetch(req('/guardar',{action:'gestion_rectificar',token:'session-test'}),e,ctx);assert.equal((await r.json()).error.code,'conflicto');assert.equal(tasks.length,1);
 for(const b of [{action:'login',token:'x'},{action:'gestion_agregar'}])assert.equal((await worker.fetch(req('/guardar',b),e,ctx)).status,403);
 assert.equal(calls,2);
 }finally{globalThis.fetch=original;}
});
