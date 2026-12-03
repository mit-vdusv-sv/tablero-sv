// Cliente del backend (Apps Script). POST con Content-Type text/plain para evitar preflight CORS; nunca 'no-cors'.
export class ApiError extends Error { constructor(code, message, extra) { super(message); this.code = code; this.extra = extra; } }
export class Api {
  constructor(url, storage = globalThis.localStorage) { this.url = url; this.storage = storage; this.token = storage?.getItem('pvdu.token') || null; }
  setToken(t) { this.token = t; t ? this.storage.setItem('pvdu.token', t) : this.storage.removeItem('pvdu.token'); }
  async call(action, body = {}, { timeoutMs = 45000 } = {}) {
    if (!this.url) throw new ApiError('config', 'Falta API_URL en config.js');
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res;
    try { res = await fetch(this.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, token: this.token, ...body }), redirect: 'follow', signal: ctl.signal }); }
    catch (e) { throw new ApiError('red', e.name === 'AbortError' ? 'La solicitud tardó demasiado. Reintente.' : 'Sin conexión con el servidor.'); }
    finally { clearTimeout(timer); }
    let j; try { j = await res.json(); } catch { throw new ApiError('respuesta', 'Respuesta no válida del servidor.'); }
    if (!j.ok) { if (j.error?.code === 'auth') this.setToken(null); throw new ApiError(j.error?.code || 'interno', j.error?.message || 'Error', j.error?.extra); }
    return j.data;
  }
  async login(code) { const d = await this.call('login', { code }); this.setToken(d.token); return d; }
  logout() { this.setToken(null); }
}
export const fileToBase64 = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onerror = () => no(new Error('No se pudo leer el archivo')); r.onload = () => ok(String(r.result).split(',')[1]); r.readAsDataURL(file); });
