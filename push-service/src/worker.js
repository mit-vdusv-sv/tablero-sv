// Cloudflare Worker: suscripciones Web Push, preferencias, eventos y recordatorios programados.
// Estado: IMPLEMENTADO; NO desplegado; NO probado con push real (prueba de pantalla bloqueada: PENDIENTE).
import { sendPush, b64u } from './webpush.js';
import { avisosParaSuscripcion, avisoNuevaGestion, normalizarPrefs, gyeDate } from './reminders.js';

const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/, /^push\.services\.mozilla\.com$/];
const json = (o, s, env, req) => new Response(JSON.stringify(o), { status: s || 200, headers: { 'Content-Type': 'application/json', ...cors(env, req) } });
function cors(env, req) { const o = req?.headers.get('Origin'); return o && o === env.ALLOWED_ORIGIN ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', Vary: 'Origin' } : { Vary: 'Origin' }; }
const sha = async (s) => b64u.enc(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
function safeEq(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

async function gas(env, body) {
  const r = await fetch(env.APPS_SCRIPT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body), redirect: 'follow' });
  const j = await r.json(); if (!j.ok) throw new Error('Apps Script: ' + (j.error?.message || 'error')); return j.data;
}
async function rateLimit(env, req, bucket, max, ttl) {
  const ip = req.headers.get('CF-Connecting-IP') || 'x', k = `rl:${bucket}:${await sha(ip)}`, n = Number(await env.SUBS.get(k) || 0);
  if (n >= max) return false; await env.SUBS.put(k, String(n + 1), { expirationTtl: ttl }); return true;
}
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
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname.replace(/\/+$/, '') || '/';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env, req) });
    try {
      if (path === '/publica' && req.method === 'GET') return json({ vapidPublicKey: env.VAPID_PUBLIC_KEY }, 200, env, req);
      const origin = req.headers.get('Origin');
      if (path === '/evento' && req.method === 'POST') {
        const key = req.headers.get('X-Service-Key') || ''; if (!safeEq(key, env.SERVICE_KEY || '\u0000')) return json({ ok: false }, 401, env, req);
        const ev = await req.json(); if (ev.tipo !== 'nueva_gestion' || typeof ev.tramiteId !== 'string') return json({ ok: false }, 400, env, req);
        const now = Date.now(); let n = 0; for (const [k, s] of await listSubs(env)) { const a = avisoNuevaGestion(s.prefs, ev.tramiteId, now); if (a && (await entregar(env, k, s, a, now)) === 'ok') n++; }
        return json({ ok: true, enviados: n }, 200, env, req);
      }
      // A partir de aquí: solo desde la app publicada (Origin exacto) y con límite de tasa
      if (origin !== env.ALLOWED_ORIGIN) return json({ ok: false, error: 'Origen no permitido' }, 403, env, req);
      if (!(await rateLimit(env, req, path, 30, 3600))) return json({ ok: false, error: 'Demasiadas solicitudes' }, 429, env, req);
      const raw = await req.text(); if (raw.length > 4096) return json({ ok: false, error: 'Solicitud demasiado grande' }, 413, env, req);
      const b = JSON.parse(raw || '{}');
      if (path === '/suscribir' && req.method === 'POST') {
        const bad = validarSub(b.subscription); if (bad) return json({ ok: false, error: bad }, 400, env, req);
        await gas(env, { action: 'whoami', token: b.token }); // exige sesión válida de la pizarra
        const id = await sha(b.subscription.endpoint), key = 'sub:' + id, prev = await env.SUBS.get(key, 'json');
        if (!prev) { const tot = (await env.SUBS.list({ prefix: 'sub:', limit: 1000 })).keys.length; if (tot >= Number(env.MAX_SUBS || 300)) return json({ ok: false, error: 'Límite de dispositivos alcanzado' }, 409, env, req); }
        const secret = prev ? null : b64u.enc(crypto.getRandomValues(new Uint8Array(24)));
        await env.SUBS.put(key, JSON.stringify({ endpoint: b.subscription.endpoint, keys: b.subscription.keys, prefs: normalizarPrefs(b.prefs), secretHash: prev ? prev.secretHash : await sha(secret), creado: prev?.creado || new Date().toISOString() }));
        return json({ ok: true, id, secret, prefs: normalizarPrefs(b.prefs) }, 200, env, req);
      }
      if ((path === '/preferencias' || path === '/baja') && req.method === 'POST') {
        const key = 'sub:' + String(b.id || ''), s = await env.SUBS.get(key, 'json');
        if (!s || !safeEq(await sha(String(b.secret || '')), s.secretHash)) return json({ ok: false, error: 'No autorizado' }, 403, env, req);
        if (path === '/baja') { await env.SUBS.delete(key); return json({ ok: true }, 200, env, req); }
        s.prefs = normalizarPrefs(b.prefs); await env.SUBS.put(key, JSON.stringify(s)); return json({ ok: true, prefs: s.prefs }, 200, env, req);
      }
      return json({ ok: false, error: 'No encontrado' }, 404, env, req);
    } catch (e) { return json({ ok: false, error: 'Error interno' }, 500, env, req); }
  },

  // Cron (ver wrangler.toml): corre aunque nadie tenga la página abierta.
  async scheduled(_ev, env, ctx) {
    ctx.waitUntil((async () => {
      const now = Date.now(), feed = await gas(env, { action: 'push_feed', serviceKey: env.SERVICE_KEY, desde: new Date(now - 3600e3).toISOString() });
      for (const [k, s] of await listSubs(env)) for (const a of avisosParaSuscripcion(feed, s.prefs, now)) await entregar(env, k, s, a, now);
    })());
  },
};
