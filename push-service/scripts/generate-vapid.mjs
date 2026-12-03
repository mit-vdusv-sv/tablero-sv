// Genera el par VAPID. Imprime los valores para cargarlos como SECRETOS; no los guarde en el repositorio.
import { webcrypto as c } from 'node:crypto';
const k = await c.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await c.subtle.exportKey('jwk', k.privateKey), raw = new Uint8Array(await c.subtle.exportKey('raw', k.publicKey));
const b = (u) => Buffer.from(u).toString('base64url');
console.log('VAPID_PUBLIC_KEY=' + b(raw)); console.log('VAPID_PRIVATE_JWK=' + JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }));
console.log('\nwrangler secret put VAPID_PUBLIC_KEY   (pegue la clave pública)\nwrangler secret put VAPID_PRIVATE_JWK  (pegue el JSON)\nwrangler secret put SERVICE_KEY        (el mismo valor de la propiedad SERVICE_KEY de Apps Script)');
