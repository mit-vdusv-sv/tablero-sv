import test from 'node:test'; import assert from 'node:assert/strict'; import crypto from 'node:crypto';
import { encryptPayload, vapidHeader, b64u } from '../push-service/src/webpush.js';
import { avisosParaSuscripcion, avisoNuevaGestion, enSilencio, normalizarPrefs, gyeDate } from '../push-service/src/reminders.js';

const hk = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
// Descifrado independiente (node:crypto) según RFC 8291, para verificar el formato del mensaje
function decrypt(body, uaPriv, uaPub, auth) {
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const ecdh = crypto.createECDH('prime256v1'); ecdh.setPrivateKey(uaPriv); const sec = ecdh.computeSecret(asPub);
  const ikm = hk(hk(auth, sec), Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub, Buffer.from([1])])).subarray(0, 32);
  const prk = hk(salt, ikm), cek = hk(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16), nonce = hk(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
  const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]); assert.equal(pt[pt.length - 1], 2); return pt.subarray(0, pt.length - 1);
}
test('cifrado Web Push: ida y vuelta con descifrador independiente', async () => {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const auth = crypto.randomBytes(16);
  const sub = { keys: { p256dh: b64u.enc(ua.getPublicKey()), auth: b64u.enc(auth) } };
  const msg = JSON.stringify({ title: 'Pizarra VDU', body: 'Tiene 2 compromisos vencidos', url: '#/avisos' });
  const body = await encryptPayload(sub, new TextEncoder().encode(msg));
  assert.equal(decrypt(Buffer.from(body), ua.getPrivateKey(), ua.getPublicKey(), auth).toString(), msg);
});
test('vector oficial RFC 8291 §5 (clave efímera y sal fijas)', async () => {
  const d = (s) => Buffer.from(s, 'base64url'), asPriv = d('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw');
  // El vector completo exige la clave pública efímera exacta; se deriva de la privada:
  const e = crypto.createECDH('prime256v1'); e.setPrivateKey(asPriv); const asPubDerived = e.getPublicKey();
  const jwk = { kty: 'EC', crv: 'P-256', d: asPriv.toString('base64url'), x: asPubDerived.subarray(1, 33).toString('base64url'), y: asPubDerived.subarray(33).toString('base64url') };
  const priv = await crypto.webcrypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = await crypto.webcrypto.subtle.importKey('raw', asPubDerived, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
  const sub = { keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } };
  const out = await encryptPayload(sub, new TextEncoder().encode('When I grow up, I want to be a watermelon'), { ephemeral: { privateKey: priv, publicKey: pub }, salt: d('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(Buffer.from(out).toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});
test('VAPID: JWT ES256 verificable con la clave pública', async () => {
  const k = await crypto.webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.webcrypto.subtle.exportKey('jwk', k.privateKey), pub = b64u.enc(await crypto.webcrypto.subtle.exportKey('raw', k.publicKey));
  const h = await vapidHeader('https://fcm.googleapis.com/fcm/send/abc', jwk, pub, 'mailto:a@b.ec', 1_800_000_000_000);
  const m = h.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/); assert.ok(m); assert.equal(m[4], pub);
  assert.equal(JSON.parse(Buffer.from(m[2], 'base64url')).aud, 'https://fcm.googleapis.com');
  assert.ok(await crypto.webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k.publicKey, Buffer.from(m[3], 'base64url'), Buffer.from(m[1] + '.' + m[2])));
});
const T = (d, h) => Date.parse(`${d}T00:00:00Z`) + (h + 5) * 3600e3; // hora local Guayaquil
const feed = { hoy: '2026-12-03', compromisos: [{ id: 'a', dias: -2 }, { id: 'b', dias: 1 }, { id: 'c', dias: 9 }], sinActualizar: [{ id: 'a', diasSinGestion: 20 }, { id: 'd', diasSinGestion: 3 }] };
test('avisos: vencidos, próximos y sin actualizar; cuerpo genérico; tap abre trámite o avisos', () => {
  const r = avisosParaSuscripcion(feed, {tramites:['a','b','c','d']}, T('2026-12-03', 10)); assert.deepEqual(r.map((x) => x.tipo), ['vencidos', 'proximos', 'sin_actualizar']);
  assert.equal(r[0].url, '#/tramite/a'); assert.ok(r.every((x) => x.title === 'Pizarra VDU' && !/[A-Z]{3}-\d/.test(x.body)));
  assert.equal(avisosParaSuscripcion({ ...feed, compromisos: [{ id: 'a', dias: -1 }, { id: 'b', dias: -3 }] }, { proximos: false,tramites:['a','b'] }, T('2026-12-03', 10))[0].url, '#/avisos');
});
test('preferencias por trámite, anticipación y desactivar tipos', () => {
  assert.deepEqual(avisosParaSuscripcion(feed, { tramites: ['b'] }, T('2026-12-03', 10)).map((x) => x.tipo), ['proximos']);
  assert.deepEqual(avisosParaSuscripcion(feed, { vencidos: false, proximos: false, sinActualizar: false }, T('2026-12-03', 10)), []);
  assert.ok(avisosParaSuscripcion(feed, { diasAnticipacion: 10,tramites:['a','b','c'] }, T('2026-12-03', 10)).some((x) => x.tipo === 'proximos' && x.ids.length === 2));
});
test('horario de silencio en America/Guayaquil y hora de envío', () => {
  assert.equal(enSilencio(normalizarPrefs({}), T('2026-12-03', 22)), true); assert.equal(enSilencio(normalizarPrefs({}), T('2026-12-03', 6)), true); assert.equal(enSilencio(normalizarPrefs({}), T('2026-12-03', 12)), false);
  assert.deepEqual(avisosParaSuscripcion(feed, {tramites:['a','b','c','d']}, T('2026-12-03', 23)), []);
  assert.equal(gyeDate(Date.parse('2026-12-04T03:00:00Z')), '2026-12-03', 'medianoche UTC aún es el día anterior en Ecuador');
});
test('deduplicación: la clave es estable en el mismo día y cambia al día siguiente', () => {
  const a = avisosParaSuscripcion(feed, {tramites:['a','b','c','d']}, T('2026-12-03', 9))[0].dedupKey, b = avisosParaSuscripcion(feed, {tramites:['a','b','c','d']}, T('2026-12-03', 15))[0].dedupKey, c = avisosParaSuscripcion(feed, {tramites:['a','b','c','d']}, T('2026-12-04', 9))[0].dedupKey;
  assert.equal(a, b); assert.notEqual(a, c);
});
test('nueva gestión respeta suscripción por trámite y silencio', () => {
  assert.equal(avisoNuevaGestion({ tramites: ['x'] }, 'y', T('2026-12-03', 10)), null); assert.equal(avisoNuevaGestion({}, 'y', T('2026-12-03', 22)), null);
  assert.equal(avisoNuevaGestion({tramites:['y']}, 'y', T('2026-12-03', 10)).url, '#/tramite/y'); assert.equal(avisoNuevaGestion({ nuevas: false }, 'y', T('2026-12-03', 10)), null);
});

test('sin favoritos no hay avisos, ni siquiera con la antigua selección de todos',()=>{
 for(const p of [{},{tramites:[]},{tramites:null}]){assert.deepEqual(avisosParaSuscripcion(feed,p,T('2026-12-03',10)),[]);assert.equal(avisoNuevaGestion(p,'a',T('2026-12-03',10)),null);}
 assert.equal(avisoNuevaGestion({tramites:['a']},'b',T('2026-12-03',10)),null);
 assert.ok(avisoNuevaGestion({tramites:['a']},'a',T('2026-12-03',10)));
});