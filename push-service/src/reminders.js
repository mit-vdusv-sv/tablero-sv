// Lógica pura de avisos (testeable). Zona horaria America/Guayaquil = UTC-5 fijo, sin horario de verano.
export const DEFAULT_PREFS = { vencidos: true, proximos: true, diasAnticipacion: 2, sinActualizar: true, diasSinActualizar: 14, nuevas: true, tramites: null, silencioDesde: 20, silencioHasta: 7, horaEnvio: 8 };
export const gyeHour = (nowMs) => new Date(nowMs - 5 * 3600e3).getUTCHours();
export const gyeDate = (nowMs) => new Date(nowMs - 5 * 3600e3).toISOString().slice(0, 10);
export function enSilencio(prefs, nowMs) { const h = gyeHour(nowMs), d = prefs.silencioDesde, a = prefs.silencioHasta; if (d === a) return false; return d > a ? (h >= d || h < a) : (h >= d && h < a); }
export function normalizarPrefs(p = {}) {
  const n = { ...DEFAULT_PREFS }, int = (v, lo, hi, def) => (Number.isInteger(v) && v >= lo && v <= hi ? v : def);
  for (const k of ['vencidos', 'proximos', 'sinActualizar', 'nuevas']) if (typeof p[k] === 'boolean') n[k] = p[k];
  n.diasAnticipacion = int(p.diasAnticipacion, 0, 30, n.diasAnticipacion); n.diasSinActualizar = int(p.diasSinActualizar, 1, 365, n.diasSinActualizar);
  n.silencioDesde = int(p.silencioDesde, 0, 23, n.silencioDesde); n.silencioHasta = int(p.silencioHasta, 0, 23, n.silencioHasta); n.horaEnvio = int(p.horaEnvio, 0, 23, n.horaEnvio);
  if (Array.isArray(p.tramites)) n.tramites = p.tramites.filter((x) => typeof x === 'string' && x.length < 120).slice(0, 200); else if (p.tramites === null) n.tramites = null;
  return n;
}
/** Devuelve avisos a enviar a UNA suscripción: [{tipo, ids, dedupKey, title, body, url}]. Cuerpo genérico: sin datos sensibles en pantalla bloqueada. */
export function avisosParaSuscripcion(feed, prefsIn, nowMs) {
  const prefs = normalizarPrefs(prefsIn), out = [];
  if (enSilencio(prefs, nowMs) || gyeHour(nowMs) < prefs.horaEnvio && prefs.horaEnvio > prefs.silencioHasta) return out;
  const hoy = gyeDate(nowMs), sel = (id) => !prefs.tramites || prefs.tramites.includes(id);
  const mk = (tipo, ids, texto, extra = '') => { if (!ids.length) return; out.push({ tipo, ids, dedupKey: `${tipo}:${hoy}:${extra}`, title: 'Pizarra VDU', body: texto, url: ids.length === 1 ? `#/tramite/${encodeURIComponent(ids[0])}` : '#/avisos' }); };
  if (prefs.vencidos) { const v = feed.compromisos.filter((c) => c.dias < 0 && sel(c.id)).map((c) => c.id); mk('vencidos', v, v.length === 1 ? 'Tiene 1 compromiso vencido' : `Tiene ${v.length} compromisos vencidos`); }
  if (prefs.proximos) { const p = feed.compromisos.filter((c) => c.dias >= 0 && c.dias <= prefs.diasAnticipacion && sel(c.id)).map((c) => c.id); mk('proximos', p, p.length === 1 ? 'Tiene 1 compromiso próximo' : `Tiene ${p.length} compromisos próximos`); }
  if (prefs.sinActualizar) { const s = feed.sinActualizar.filter((c) => (c.diasSinGestion ?? 9999) >= prefs.diasSinActualizar && sel(c.id)).map((c) => c.id); mk('sin_actualizar', s, s.length === 1 ? '1 trámite sin actualización reciente' : `${s.length} trámites sin actualización reciente`); }
  return out;
}
export function avisoNuevaGestion(prefsIn, tramiteId, nowMs) {
  const prefs = normalizarPrefs(prefsIn); if (!prefs.nuevas || enSilencio(prefs, nowMs)) return null;
  if (prefs.tramites && !prefs.tramites.includes(tramiteId)) return null;
  return { tipo: 'nueva_gestion', title: 'Pizarra VDU', body: 'Hay una nueva gestión en un trámite que sigue', url: `#/tramite/${encodeURIComponent(tramiteId)}`, dedupKey: `nueva:${tramiteId}:${Math.floor(nowMs / 60000)}` };
}
