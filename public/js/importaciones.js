import { validarGestion, validarArchivo, ESTADOS } from './logic.js';

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const optional = ['fechaEnvio', 'departamento', 'estado', 'proximaAccion', 'proximaResponsable', 'fechaCompromiso', 'avance', 'enlace'];
const limits = { texto: 4000, departamento: 60, proximaAccion: 1000, proximaResponsable: 120, enlace: 2000 };
export async function hashTexto(text) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(x => x.toString(16).padStart(2, '0')).join('');
}

/** Solo convierte datos explícitos; jamás resuelve un proyecto por similitud de nombre. */
export async function prepararImportacion(doc, tramites, files = []) {
  if (!doc || doc.formato !== 'pizarra-vdu-gestiones/v1' || !Array.isArray(doc.gestiones) || !doc.gestiones.length || doc.gestiones.length > 50) throw new Error('Use el formato pizarra-vdu-gestiones/v1, con 1 a 50 gestiones.');
  if (typeof doc.importacionId !== 'string' || !/^[a-zA-Z0-9_-]{1,60}$/.test(doc.importacionId)) throw new Error('importacionId debe ser un identificador estable de 1 a 60 caracteres.');
  const names = new Map(), seen = new Set(), rows = [], simulated = new Map(tramites.map(t => [t.id, { ...t }]));
  for (const f of files) {
    if (names.has(f.name)) throw new Error('Hay dos archivos con el mismo nombre: ' + f.name);
    const error = validarArchivo(f); if (error) throw new Error(error);
    names.set(f.name, f);
  }
  for (const [i, item] of doc.gestiones.entries()) {
    if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,60}$/.test(item.id) || seen.has(item.id)) throw new Error('Cada gestión debe tener un id estable y único. Fila ' + (i + 1));
    seen.add(item.id);
    const t = simulated.get(item.tramiteId);
    if (!t) throw new Error('Trámite no encontrado por ID en fila ' + (i + 1));
    if (t.estado === 'Completado') throw new Error('Reabra explícitamente el trámite antes de importar: ' + t.nombre);
    const data = { tramiteId: t.id, texto: item.texto, fechaGestion: item.fechaGestion, origen: 'importado_ia' };
    for (const k of ['texto', 'fechaGestion', ...optional]) {
      if (!own(item, k)) continue;
      if (k === 'avance') { if (item[k] !== '' && item[k] !== null && (typeof item[k] !== 'number' || !Number.isFinite(item[k]))) throw new Error('Avance debe ser un número.'); }
      else if (typeof item[k] !== 'string') throw new Error(k + ' debe ser texto.');
      if (limits[k] && item[k].length > limits[k]) throw new Error(k + ' excede su longitud máxima.');
      data[k] = item[k];
    }
    const errors = validarGestion(data);
    if (Object.keys(errors).length) throw new Error('Fila ' + (i + 1) + ': ' + Object.values(errors).join(' '));
    if (own(data, 'estado') && !ESTADOS.includes(data.estado)) throw new Error('Estado no válido.');
    const refs = item.archivos ?? [];
    if (!Array.isArray(refs) || refs.length > 10 || refs.some(x => typeof x !== 'string') || new Set(refs).size !== refs.length) throw new Error('archivos debe contener hasta 10 nombres únicos.');
    const anexos = refs.map(name => { if (!names.has(name)) throw new Error('Falta adjuntar: ' + name); return names.get(name); });
    // La misma identidad reutiliza la operación aun si se reabre o reordena el archivo.
    const opId = 'ia-' + await hashTexto(doc.importacionId + '/' + item.id);
    const after = { ...t, situacion: data.texto };
    for (const k of ['estado', 'proximaAccion', 'proximaResponsable', 'fechaCompromiso', 'avance']) if (own(data, k)) after[k] = data[k];
    rows.push({ opId, importacionId: doc.importacionId, data, anexos, before: { ...t }, after, nombre: t.nombre });
    simulated.set(t.id, after);
  }
  return rows;
}

export function completarGestion(row, anexos, version) {
  const b = row.before, d = row.data;
  return { estado: b.estado, proximaAccion: b.proximaAccion ?? '', proximaResponsable: b.proximaResponsable ?? '', fechaCompromiso: b.fechaCompromiso ?? '', ...d, opId: row.opId, anexos, expectedVersion: version };
}
