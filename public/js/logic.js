// Lógica pura de la pizarra (sin DOM): testeable con `node --test`.
export const ESTADOS = ['En ejecución', 'En pausa', 'Bloqueado', 'No iniciado', 'Completado'];
export const DEPARTAMENTOS = ['Social', 'Planificación', 'Control', 'Otro'];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
export const safeUrl = (u) => (/^https?:\/\/[^\s]+$/i.test(u || '') ? u : '');

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** 'AAAA-MM-DD' (o ISO UTC) -> '3 dic 2026'. Las fechas simples NO pasan por Date: sin desplazamientos de día. */
export function fmtFecha(s) { if (!s) return '—'; const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return m ? `${Number(m[3])} ${MESES[Number(m[2]) - 1]} ${m[1]}` : '—'; }
/** Instante UTC (fecha de registro) -> fecha local Ecuador (UTC-5, sin horario de verano). */
export function isoUtcToGye(iso) { if (!iso) return ''; if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso; const t = Date.parse(iso); return Number.isNaN(t) ? '' : new Date(t - 5 * 3600e3).toISOString().slice(0, 10); }
export function fmtRegistro(iso) { if (!iso) return '—'; if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return fmtFecha(iso); const t = Date.parse(iso); if (Number.isNaN(t)) return '—'; const l = new Date(t - 5 * 3600e3).toISOString(); return `${fmtFecha(l.slice(0, 10))} ${l.slice(11, 16)}`; }
export const hoyGye = (now = Date.now()) => new Date(now - 5 * 3600e3).toISOString().slice(0, 10);
export const diasEntre = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);

export const esActivo = (t) => t.estado !== 'Completado';
export function vencimiento(t, hoy, antic = 2) {
  if (!t.fechaCompromiso || !esActivo(t)) return { nivel: 'ninguno', texto: t.fechaCompromiso ? 'Compromiso cumplido/cerrado' : 'Sin fecha compromiso', dias: null };
  const d = diasEntre(hoy, t.fechaCompromiso);
  if (d < 0) return { nivel: 'vencido', texto: `Vencido hace ${-d} ${-d === 1 ? 'día' : 'días'}`, dias: d };
  if (d === 0) return { nivel: 'hoy', texto: 'Vence hoy', dias: 0 };
  if (d <= antic) return { nivel: 'proximo', texto: `Vence en ${d} ${d === 1 ? 'día' : 'días'}`, dias: d };
  return { nivel: 'ok', texto: `Vence en ${d} días`, dias: d };
}
export const claseEstado = (e) => ({ 'En ejecución': 'ejec', 'En pausa': 'pausa', 'Bloqueado': 'bloq', 'No iniciado': 'noini', 'Completado': 'comp' }[e] || 'noini');
export const avanceTexto = (t) => (t.avance === null || t.avance === undefined ? 'No reportado' : `${t.avance} %`);

export function vistaFiltra(t, vista, favs, incluirOcultos) {
  if (t.oculto && !incluirOcultos) return false;
  if (vista === 'historico') return t.estado === 'Completado';
  if (t.estado === 'Completado') return false;
  return vista === 'favoritos' ? favs.has(t.id) : true;
}
export function filtrar(tramites, { vista, favs, incluirOcultos = false, q = '', tematica = '', area = '', responsable = '', estado = '' }) {
  const nq = norm(q);
  return tramites.filter((t) => vistaFiltra(t, vista, favs, incluirOcultos)
    && (!tematica || t.tematica === tematica) && (!area || t.area === area) && (!responsable || t.responsable === responsable) && (!estado || t.estado === estado)
    && (!nq || norm([t.nombre, t.situacion, t.responsable, t.tematica, t.proximaAccion, t.area].join(' ')).includes(nq)))
    .sort((a, b) => ordenVenc(a) - ordenVenc(b) || a.nombre.localeCompare(b.nombre, 'es'));
}
const ordenVenc = (t) => (t.fechaCompromiso && esActivo(t) ? Date.parse(t.fechaCompromiso) : 9e15);
export const filtrosActivos = (f) => ['q', 'tematica', 'area', 'responsable', 'estado'].some((k) => f[k]);
export const distintos = (tramites, k) => [...new Set(tramites.map((t) => t[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));

/** Avisos visibles en la app (misma regla que el servicio push, sobre los datos ya cargados). */
export function avisos(tramites, hoy, { antic = 2, diasSinGestion = 14, soloIds = null, incluirOcultos = false } = {}) {
  const out = [];
  for (const t of tramites) {
    if (!esActivo(t) || (t.oculto && !incluirOcultos) || (soloIds && !soloIds.includes(t.id))) continue;
    const v = vencimiento(t, hoy, antic);
    if (v.nivel === 'vencido') out.push({ tipo: 'vencido', t, texto: v.texto, orden: v.dias });
    else if (v.nivel === 'hoy' || v.nivel === 'proximo') out.push({ tipo: 'proximo', t, texto: v.texto, orden: v.dias });
    const sg = t.ultimaGestion ? diasEntre(t.ultimaGestion, hoy) : null;
    if (sg === null || sg >= diasSinGestion) out.push({ tipo: 'sin_actualizar', t, texto: sg === null ? 'Sin gestiones registradas' : `${sg} días sin gestión`, orden: 1000 - (sg ?? 999) });
  }
  const rank = { vencido: 0, proximo: 1, sin_actualizar: 2 };
  return out.sort((a, b) => rank[a.tipo] - rank[b.tipo] || a.orden - b.orden);
}
export function resumen(tramites, vistaLista, favs, incluirOcultos) {
  const base = tramites.filter((t) => vistaFiltra(t, vistaLista, favs, incluirOcultos));
  return base.length;
}

/** Validación de formulario de gestión (cliente). El servidor vuelve a validar. */
export function validarGestion(f) {
  const e = {};
  if (!String(f.texto || '').trim()) e.texto = 'Describa la gestión realizada.';
  else if (f.texto.length > 4000) e.texto = 'Máximo 4000 caracteres.';
  const okFecha = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v + 'T12:00:00Z').toISOString().slice(0, 10) === v;
  if (!okFecha(f.fechaGestion || '')) e.fechaGestion = 'Indique una fecha válida.';
  if (f.fechaEnvio && !okFecha(f.fechaEnvio)) e.fechaEnvio = 'Fecha no válida.';
  if (f.fechaCompromiso && !okFecha(f.fechaCompromiso)) e.fechaCompromiso = 'Fecha no válida.';
  if (f.enlace && !safeUrl(f.enlace)) e.enlace = 'Debe empezar por http:// o https://';
  if (f.avance !== '' && f.avance !== null && f.avance !== undefined && !(Number(f.avance) >= 0 && Number(f.avance) <= 100)) e.avance = 'Entre 0 y 100.';
  return e;
}
export const MIME_OK = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'];
export const MAX_BYTES = 10 * 1024 * 1024;
export function validarArchivo(f) { if (!MIME_OK.includes(f.type)) return `«${f.name}»: tipo no permitido (PDF, imagen, Word, Excel o PowerPoint).`; if (f.size > MAX_BYTES) return `«${f.name}»: supera 10 MB.`; return ''; }
export const nuevoOpId = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2));
