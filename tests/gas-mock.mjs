// Simulador mínimo de Apps Script para probar la LÓGICA de backend/apps-script/Code.gs en Node.
// NO sustituye una prueba contra Google real (eso queda PENDIENTE: ver DEPLOYMENT.md §Pruebas de aceptación).
import vm from 'node:vm'; import fs from 'node:fs'; import crypto from 'node:crypto'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const toSigned = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
const toBuf = (v) => (typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v.map((x) => x & 255)));
export function loadBackend(extraProps = {}) {
  const sheets = {}; const files = []; const fetches = [];
  const mkSheet = (name) => {
    const s = { name, data: [], maxRows: 1000, formats: [],
      getDataRange: () => ({ getValues: () => s.data.map((r) => r.slice()) }),
      getLastRow: () => s.data.length, getMaxRows: () => s.maxRows, setFrozenRows() {},
      getRange: (r, c, nr = 1, nc = 1) => ({
        setValues(vals) { for (let i = 0; i < vals.length; i++) { s.data[r - 1 + i] = s.data[r - 1 + i] || []; for (let j = 0; j < vals[i].length; j++) s.data[r - 1 + i][c - 1 + j] = vals[i][j]; } return this; },
        setNumberFormat(f) { s.formats.push(f); return this; }, setFontWeight() { return this; } }) };
    return s;
  };
  const props = { ...extraProps }; const cache = {};
  const ctx = {
    console, Date, JSON, Math, Number, String, Object, Array, Error, isNaN, RegExp,
    SpreadsheetApp: { openById: () => ({ getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => (sheets[n] = mkSheet(n)) }), flush() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache[k] ?? null, put: (k, v) => { cache[k] = v; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ t, setMimeType() { return this; } }) },
    UrlFetchApp: { fetch: (u, o) => { fetches.push({ u, o }); return {}; } },
    DriveApp: { getFolderById: () => ({ getFiles: () => { let i = 0; return { hasNext: () => i < files.length, next: () => files[i++] }; }, createFile: (blob) => { const f = { id: 'drv' + files.length, blob, trashed: false, getName() { return this.blob.name; }, getBlob() { return this.blob; }, getId() { return this.id; }, getUrl() { return 'https://drive.google.com/file/d/' + this.id; }, setTrashed(v) { this.trashed = v; } }; files.push(f); return f; } }),
      getFileById: (id) => { const f = files.find((x) => x.id === id); return { getBlob: () => f.blob }; } },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, v) => toSigned(crypto.createHash('sha256').update(toBuf(v)).digest()),
      computeHmacSha256Signature: (v, k) => toSigned(crypto.createHmac('sha256', k).update(toBuf(v)).digest()),
      base64EncodeWebSafe: (v) => (typeof v === 'string' ? Buffer.from(v) : Buffer.from(v.map((x) => x & 255))).toString('base64url') + '',
      base64DecodeWebSafe: (s) => toSigned(Buffer.from(s, 'base64url')), base64Encode: (b) => toBuf(b).toString('base64'), base64Decode: (s) => toSigned(Buffer.from(s, 'base64')),
      getUuid: () => crypto.randomUUID(), formatDate: (d, tz) => new Date(d.getTime() - 5 * 3600e3).toISOString().slice(0, 10),
      newBlob: (b, mime, name) => ({ mime, name, getBytes: () => toSigned(Buffer.from(Array.isArray(b) ? b.map((x) => x & 255) : b)), getDataAsString: () => Buffer.from(Array.isArray(b) ? b.map((x) => x & 255) : b).toString('utf8') }) },
  };
  // Utilities.base64EncodeWebSafe real devuelve con relleno '='; el código solo lo compara consigo mismo.
  vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(here, '../backend/apps-script/Code.gs'), 'utf8'), ctx);
  props.SPREADSHEET_ID = 'x'; props.DRIVE_FOLDER_ID = 'y';
  ctx.setup();
  const call = (body, method = 'POST') => { const r = method === 'POST' ? ctx.doPost({ postData: { contents: JSON.stringify(body) } }) : ctx.doGet({ parameter: body }); return JSON.parse(r.t); };
  return { ctx, sheets, files, props, call, fetches };
}
