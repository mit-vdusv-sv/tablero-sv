#!/usr/bin/env node
// Importa los CSV de migración (carpeta PRIVADA) al backend, por lotes. Repetible: lo ya existente se omite por id.
// Uso:  API_URL=... ADMIN_CODE=... node migration/import_to_api.mjs RUTA_CSV [--dry-run]
// ESTADO: escrito y probado contra el simulador local (tests/backend.mock.test.mjs); NO ejecutado contra Google real.
import fs from 'node:fs'; import path from 'node:path';
const [dir, flag] = process.argv.slice(2), dry = flag === '--dry-run', API = process.env.API_URL, CODE = process.env.ADMIN_CODE;
if (!dir || (!dry && (!API || !CODE))) { console.error('Uso: API_URL=... ADMIN_CODE=... node migration/import_to_api.mjs RUTA_CSV [--dry-run]'); process.exit(2); }
function parse(txt) { const rows = []; let r = [], f = '', q = false; txt = txt.replace(/^﻿/, ''); for (let i = 0; i < txt.length; i++) { const c = txt[i]; if (q) { if (c === '"') { if (txt[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ',') { r.push(f); f = ''; } else if (c === '\n') { r.push(f); rows.push(r); r = []; f = ''; } else if (c !== '\r') f += c; } return rows; }
const load = (n) => { const [h, ...rs] = parse(fs.readFileSync(path.join(dir, n), 'utf8')); return rs.filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]]))); };
const call = async (b) => { const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(b), redirect: 'follow' }); const j = await r.json(); if (!j.ok) throw new Error(j.error?.message); return j.data; };
const plan = [['tematicas', 'PE_Tematicas.csv'], ['tramites', 'PE_Tramites.csv'], ['gestiones', 'PE_Gestiones.csv'], ['anexos', 'PE_Anexos.csv'], ['relaciones', 'PE_AnexoRelaciones.csv']];
const token = dry ? null : (await call({ action: 'login', code: CODE })).token; const informe = [];
for (const [tabla, file] of plan) { const filas = load(file), tot = { tabla, leidas: filas.length, importados: 0, omitidos: 0, fallidos: [] };
  if (!dry) for (let i = 0; i < filas.length; i += 200) { const r = await call({ action: 'importar_lote', token, tabla, filas: filas.slice(i, i + 200) }); tot.importados += r.importados; tot.omitidos += r.omitidos; tot.fallidos.push(...r.fallidos); }
  informe.push(tot); console.log(JSON.stringify(tot)); }
fs.writeFileSync(path.join(dir, `INFORME_IMPORTACION_${dry ? 'SIMULACRO' : new Date().toISOString().slice(0, 19).replace(/:/g, '')}.json`), JSON.stringify(informe, null, 1));
console.log(dry ? 'Simulacro: no se escribió nada.' : 'Listo. Ejecute validarIntegridad() en Apps Script y compare los totales con REPORTE_MIGRACION.txt.');
