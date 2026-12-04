// Cloudflare Worker: suscripciones Web Push, preferencias, eventos y recordatorios programados.
// Guardados confirmados por Google activan el envío; el cron sirve de respaldo.
import { sendPush, b64u } from './webpush.js';
import { avisosParaSuscripcion, avisoNuevaGestion, normalizarPrefs, gyeDate, enSilencio } from './reminders.js';

const WRITE_ACTIONS = new Set(['tramite_crear','gestion_agregar','gestion_rectificar','tramite_actualizar','reabrir','tematica_guardar','importar_lote']);
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/, /^push\.services\.mozilla\.com$/];
const json = (o, s, env, req) => new Response(JSON.stringify(o), { status: s || 200, headers: { 'Content-Type': 'application/json', ...cors(env, req) } });
function cors(env, req) { const o = req?.headers.get('Origin'); return o && o === env.ALLOWED_ORIGIN ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', Vary: 'Origin' } : { Vary: 'Origin' }; }
const sha = async (s) => b64u.enc(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
function safeEq(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

async function rateLimit(env, req, bucket, max, ttl) {
  const ip = req.headers.get('CF-Connecting-IP') || 'x', k = `rl:${bucket}:${await sha(ip)}`, n = Number(await env.SUBS.get(k) || 0);
  if (n >= max) return false; await env.SUBS.put(k, String(n + 1), { expirationTtl: ttl }); return true;
}
function favoritosDesde(ids,prev,now){return Object.fromEntries(ids.map(id=>[id,prev?.[id]||now]));}
function validarSub(s) {
  if (!s || typeof s.endpoint !== 'string' || s.endpoint.length > 600) return 'Suscripción inválida';
  let u; try { u = new URL(s.endpoint); } catch { return 'Endpoint inválido'; }
  if (u.protocol !== 'https:' || !PUSH_HOSTS.some((re) => re.test(u.hostname))) return 'Servicio push no permitido';
  try { if (b64u.dec(s.keys.p256dh).length !== 65 || b64u.dec(s.keys.auth).length !== 16) return 'Claves inválidas'; } catch { return 'Claves inválidas'; }
  return null;
}

async function listSubs(env) { const out = []; let cursor; do { const l = await env.SUBS.list({ prefix: 'sub:', cursor }); for (const k of l.keys) { const v = await env.SUBS.get(k.name, 'json'); if (v) out.push([k.name, v]); } cursor = l.list_complete ? undefined : l.cursor; } while (cursor); return out; }
async function entregar(env, key, sub, aviso, now) {
  const dk = `dd:${key}:${aviso.dedupKey}`; if (await env.SUBS.get(dk)) return 'dup';
  const r = await sendPush(sub, { title: aviso.title, body: aviso.body, url: aviso.url, tag: aviso.tipo }, env, { urgency: 'normal' });
  if (r.gone) { await env.SUBS.delete(key); return 'gone'; }
  if (r.ok) await env.SUBS.put(dk, '1', { expirationTtl: 3 * 86400 });
  return r.ok ? 'ok' : 'err:' + r.status;
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), path = url.pathname.replace(/\/+$/, '') || '/';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env, req) });
    try {
      if (path === '/publica' && req.method === 'GET') return json({ vapidPublicKey: env.VAPID_PUBLIC_KEY, favoritesOnly:true, cadenceMinutes:2, immediateUpdates:true }, 200, env, req);
      const origin = req.headers.get('Origin');
      // A partir de aquí: solo desde la app publicada (Origin exacto) y con límite de tasa
      if (origin !== env.ALLOWED_ORIGIN) return json({ ok: false, error: 'Origen no permitido' }, 403, env, req);
      if(path==='/guardar' && req.method==='POST'){
        if(!(await rateLimit(env,req,path,120,3600)))return json({ok:false,error:{code:'limite',message:'Demasiadas solicitudes. Reintente más tarde.'}},429,env,req);
        const raw=await req.text();if(raw.length>1024*1024)return json({ok:false,error:{code:'validacion',message:'Solicitud demasiado grande.'}},413,env,req);
        const body=JSON.parse(raw||'{}');
        if(!WRITE_ACTIONS.has(body.action)||typeof body.token!=='string'||!body.token)return json({ok:false,error:{code:'auth',message:'Operación de edición no autorizada.'}},403,env,req);
        // Google valida sesión, rol, versión e idempotencia. Nunca se notifica una escritura rechazada.
        const upstream=await fetch(env.APPS_SCRIPT_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:raw,signal:AbortSignal.timeout(45000)});
        const result=await upstream.json();
        if(result.ok)ctx.waitUntil(revisarFavoritos(env).catch(()=>console.error('Revisión tras guardado falló; cron reintentará.')));
        return json(result,200,env,req);
      }
      if (!(await rateLimit(env, req, path, 30, 3600))) return json({ ok: false, error: 'Demasiadas solicitudes' }, 429, env, req);
      const raw = await req.text(); if (raw.length > 4096) return json({ ok: false, error: 'Solicitud demasiado grande' }, 413, env, req);
      const b = JSON.parse(raw || '{}');
      if (path === '/suscribir' && req.method === 'POST') {
        const bad = validarSub(b.subscription); if (bad) return json({ ok: false, error: bad }, 400, env, req);
        // Suscripción de consulta pública: solo favoritos explícitos; no permite editar la pizarra.
        const id = await sha(b.subscription.endpoint), key = 'sub:' + id, prev = await env.SUBS.get(key, 'json');
        if (prev && (!b.secret || !safeEq(await sha(String(b.secret)), prev.secretHash))) return json({ok:false,error:'Suscripción no autorizada'},403,env,req);
        if (!prev) { const tot = (await env.SUBS.list({ prefix: 'sub:', limit: 1000 })).keys.length; if (tot >= Number(env.MAX_SUBS || 300)) return json({ ok: false, error: 'Límite de dispositivos alcanzado' }, 409, env, req); }
        const secret = prev ? null : b64u.enc(crypto.getRandomValues(new Uint8Array(24)));
        await env.SUBS.put(key, JSON.stringify({ endpoint: b.subscription.endpoint, keys: b.subscription.keys, prefs: normalizarPrefs(b.prefs), follows: favoritosDesde(normalizarPrefs(b.prefs).tramites,prev?.follows,new Date().toISOString()), pending:prev?.pending||[], secretHash: prev ? prev.secretHash : await sha(secret), creado: prev?.creado || new Date().toISOString() }));
        return json({ ok: true, id, secret, prefs: normalizarPrefs(b.prefs) }, 200, env, req);
      }
      if ((path === '/preferencias' || path === '/baja' || path === '/prueba') && req.method === 'POST') {
        const key = 'sub:' + String(b.id || ''), s = await env.SUBS.get(key, 'json');
        if (!s || !safeEq(await sha(String(b.secret || '')), s.secretHash)) return json({ ok: false, error: 'No autorizado' }, 403, env, req);
        if(path==='/prueba'){if(!normalizarPrefs(s.prefs).tramites.length)return json({ok:false,error:'Marque al menos un favorito.'},400,env,req);const r=await entregar(env,key,s,{tipo:'prueba',title:'Pizarra VDU',body:'Las notificaciones de sus favoritos están activas.',url:'#/favoritos',dedupKey:'prueba:'+Math.floor(Date.now()/60000)},Date.now());return json({ok:r==='ok'||r==='dup',error:r==='ok'||r==='dup'?undefined:'No se pudo entregar la notificación de prueba.'},r==='ok'||r==='dup'?200:502,env,req);}
        if (path === '/baja') { await env.SUBS.delete(key); return json({ ok: true }, 200, env, req); }
        s.prefs = normalizarPrefs(b.prefs); s.follows=favoritosDesde(s.prefs.tramites,s.follows,new Date().toISOString()); s.pending=(s.pending||[]).filter(x=>s.prefs.tramites.includes(x.id)); await env.SUBS.put(key, JSON.stringify(s)); return json({ ok: true, prefs: s.prefs }, 200, env, req);
      }
      return json({ ok: false, error: 'No encontrado' }, 404, env, req);
    } catch (e) { return json({ ok: false, error: 'Error interno' }, 500, env, req); }
  },

  // Cron (ver wrangler.toml): corre aunque nadie tenga la página abierta.
  async scheduled(_ev, env, ctx) {
    ctx.waitUntil(revisarFavoritos(env));
  },
};

export async function revisarFavoritos(env,now=Date.now(),obtenerSnapshot=null){
 const subs=await listSubs(env);if(!subs.length)return;
 const snapshot=obtenerSnapshot?await obtenerSnapshot():await(async()=>{const u=new URL(env.APPS_SCRIPT_URL);u.searchParams.set('action','snapshot');const r=await fetch(u,{signal:AbortSignal.timeout(25000)});const j=await r.json();if(!j.ok)throw Error('No se pudo leer la pizarra');return j.data;})();
 const cursor=await env.SUBS.get('feed:cursor','json');const changed=cursor?.rev!==snapshot.rev;
 const all=snapshot.tramites||[];const updates=changed?all.filter(t=>t.actualizadoEn&&Date.parse(t.actualizadoEn)>=(cursor?.ms||0)):[];
 const hoy=gyeDate(now),days=(a,b)=>Math.round((Date.parse(b+'T12:00:00Z')-Date.parse(a+'T12:00:00Z'))/86400000);
 const active=all.filter(t=>t.estado!=='Completado');
 const feed={compromisos:active.filter(t=>t.fechaCompromiso).map(t=>({id:t.id,dias:days(hoy,t.fechaCompromiso)})),sinActualizar:active.map(t=>({id:t.id,diasSinGestion:t.ultimaGestion?days(t.ultimaGestion,hoy):null}))};
 for(const[key,sub]of subs){
  const prefs=normalizarPrefs(sub.prefs);const pending=new Map((sub.pending||[]).filter(x=>prefs.tramites.includes(x.id)).map(x=>[x.id+':'+x.at,x]));
  if(prefs.nuevas)for(const t of updates){if(prefs.tramites.includes(t.id)&&Date.parse(t.actualizadoEn)>=Date.parse(sub.follows?.[t.id]||sub.creado))pending.set(t.id+':'+t.actualizadoEn,{id:t.id,at:t.actualizadoEn});}
  const before=JSON.stringify(sub.pending||[]);let gone=false;
  if(!enSilencio(prefs,now)){
   for(const[k,x]of pending){const aviso=avisoNuevaGestion(prefs,x.id,now);if(!aviso){pending.delete(k);continue;}aviso.dedupKey='actualizacion:'+x.id+':'+x.at;const result=await entregar(env,key,sub,aviso,now);if(result==='gone'){gone=true;break;}if(result==='ok'||result==='dup')pending.delete(k);}
   if(!gone)for(const aviso of avisosParaSuscripcion(feed,prefs,now)){const r=await entregar(env,key,sub,aviso,now);if(r==='gone'){gone=true;break;}}
  }
  const next=[...pending.values()].slice(-200);if(!gone&&JSON.stringify(next)!==before){sub.pending=next;await env.SUBS.put(key,JSON.stringify(sub));}
 }
 if(changed)await env.SUBS.put('feed:cursor',JSON.stringify({rev:snapshot.rev,ms:Math.max(cursor?.ms||0,...all.map(t=>Date.parse(t.actualizadoEn)||0))}));
}
