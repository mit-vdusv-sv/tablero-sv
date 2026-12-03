import * as L from './logic.js?v=6';
import { Api, ApiError, fileToBase64 } from './api.js';
import { prepararImportacion, completarGestion, hashTexto } from './importaciones.js';

const cfg = window.PIZARRA_CONFIG || {};
const api = new Api(cfg.API_URL);
const $ = (id) => document.getElementById(id);
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* almacenamiento no disponible */ } } };

const S = { tramites: [], novedades: [], tematicas: [], hoy: L.hoyGye(), rev: null, rol: null, usuario: null, anexosPublicos: false, vista: 'favoritos', loading: true, error: null,
  f: { q: '', tematica: '', area: '', responsable: '', estado: '' }, favs: new Set(store.get('pvdu.fav', [])), push: store.get('pvdu.push', null), dirty: false };
S.vista = 'activos';
const puedeEditar = () => S.rol === 'editor' || S.rol === 'admin';

/* ---------- utilidades UI ---------- */
function toast(msg, bad = false) { const t = $('toast'); t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), bad ? 7000 : 3500); }
const h = (strings, ...v) => strings.reduce((a, s, i) => a + s + (i < v.length ? (v[i] && v[i].__raw !== undefined ? v[i].__raw : L.esc(v[i])) : ''), '');
const raw = (s) => ({ __raw: s });
const errMsg = (e) => (e instanceof ApiError ? e.message : 'Ocurrió un error inesperado.');

/* ---------- datos ---------- */
async function cargar({ silencioso = false, abrirHash = false } = {}) {
  if (!silencioso) { S.loading = true; S.error = null; render(); }
  try {
    const d = await api.call('snapshot', { rev: S.rev });
    if (!d.unchanged) { S.tramites = d.tramites; S.novedades = d.novedades || []; S.tematicas = d.tematicas; S.rev = d.rev; S.anexosPublicos = d.anexosPublicos; }
    S.hoy = d.hoy || L.hoyGye(); if (d.rol) { S.rol = d.rol; S.usuario = d.usuario; }
    S.loading = false; S.error = null; pintarSesion(); opcionesFiltros(); render();
    if (abrirHash && location.hash.startsWith('#/tramite/')) abrirDetalle(decodeURIComponent(location.hash.slice(10)), { desdeHash: true });
  } catch (e) {
    S.loading = false;
    if (e.code === 'auth') { S.rol = null; pintarSesion(); return pedirCodigo(); }
    S.error = errMsg(e); render();
  }
}
function pintarSesion() {
  $('btnImportar').hidden = !puedeEditar();
  const chip = $('rolChip'); chip.hidden = !S.rol; chip.textContent = S.rol === 'admin' ? 'Administrador' : (S.usuario || ''); chip.disabled = S.rol !== 'admin'; chip.title = S.rol === 'admin' ? 'Cambiar clave' : ''; 
  const b = $('btnSalir'); b.hidden = !api.token && !cfg.CONSULTA_PUBLICA; b.innerHTML = `<svg class="nav-icon" aria-hidden="true"><use href="#${api.token ? "i-exit" : "i-key"}"/></svg>`; b.title = api.token ? "Cerrar sesión" : "Ingresar como editor"; b.setAttribute('aria-label', api.token ? 'Cerrar sesión' : 'Ingresar como editor'); $('fab').hidden = !puedeEditar();
}

/* ---------- listado ---------- */
function opcionesFiltros() {
  const fill = (id, label, vals, cur) => { const el = $(id); el.innerHTML = `<option value="">${label}</option>` + vals.map((v) => `<option${v === cur ? ' selected' : ''}>${L.esc(v)}</option>`).join(''); };
  fill('fTematica', 'Todas', [...new Set([...S.tematicas, ...L.distintos(S.tramites, 'tematica')])], S.f.tematica); fill('fArea', 'Todas', L.distintos(S.tramites, 'area'), S.f.area);
  fill('fResponsable', 'Todos', L.distintos(S.tramites, 'responsable'), S.f.responsable); fill('fEstado', 'Todos', L.ESTADOS, S.f.estado);
}
const prefsPush = () => S.push?.prefs || null;
const notificaTramite = (id) => !!S.push && (prefsPush().tramites === null || prefsPush().tramites?.includes(id));

function tarjeta(t) {
  const v = L.vencimiento(t, S.hoy, prefsPush()?.diasAnticipacion ?? 2), fav = S.favs.has(t.id);
  return h`<article class="card v-${v.nivel}" data-id="${t.id}">
    <div class="row"><button class="open" data-open="${t.id}" aria-label="Abrir detalle de ${t.nombre}"><h2>${t.nombre}</h2>
      <div class="meta">${t.tematica} · ${t.area || 'Sin área'}${t.subseccion ? ' · ' + t.subseccion : ''}</div></button>
      <button class="star" data-fav="${t.id}" aria-pressed="${fav}" aria-label="${fav ? 'Quitar de favoritos' : 'Agregar a favoritos'}: ${t.nombre}">${fav ? '★' : '☆'}</button></div>
    <div><span class="est ${L.claseEstado(t.estado)}">${t.estado}</span> ${notificaTramite(t.id) ? raw('<span title="Recibe avisos en este dispositivo" aria-label="Recibe avisos en este dispositivo">🔔</span>') : ''}</div>
    <div class="meta">Responsable: ${t.responsable || '—'} · Avance: ${L.avanceTexto(t)}</div>
    <p class="sit">${t.situacion || 'Sin situación registrada'}</p>
    <div class="meta">Última gestión: ${L.fmtFecha(t.ultimaGestion)}</div>
    <div class="meta">Próxima acción: ${t.proximaAccion || '—'}${t.proximaResponsable ? ' (' + t.proximaResponsable + ')' : ''}</div>
    <div class="venc ${v.nivel}">Compromiso: ${t.fechaCompromiso ? L.fmtFecha(t.fechaCompromiso) + ' · ' : ''}${v.texto}</div>
  </article>`;
}
function render() {
  const titles = {activos:'Novedades',gestiones:'Gestiones',favoritos:'Favoritos',avisos:'Avisos',historico:'Histórico'};
  const title = titles[S.vista] || titles.activos;
  $('viewTitle').textContent = title;
  document.querySelectorAll('.tabs [role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.vista === S.vista)));
  const main = $('lista'), esAvisos = S.vista === 'avisos'; main.classList.toggle('operations-list',S.vista==='activos');
  $('filtros').hidden = esAvisos; const nFiltros = ['tematica','area','responsable','estado'].filter(k=>S.f[k]).length; $('filtrosActivos').hidden = !nFiltros; $('filtrosActivos').textContent = nFiltros || ''; $('btnFiltros').setAttribute('aria-label',($('btnFiltros').getAttribute('aria-expanded')==='true'?'Ocultar filtros':'Mostrar filtros')+(nFiltros?' ('+nFiltros+' activos)':'')); $('btnLimpiar').hidden = !L.filtrosActivos(S.f);
  const av = L.avisos(S.tramites, S.hoy, { antic: prefsPush()?.diasAnticipacion ?? 2, diasSinGestion: prefsPush()?.diasSinActualizar ?? 14 });
  $('nAvisos').hidden = !av.length; $('nAvisos').textContent = av.length;
  if (S.loading) { main.innerHTML = '<div class="estado"><span class="spin" aria-hidden="true"></span> Cargando información…</div>'; $('contador').textContent = ''; return; }
  if (S.error) { main.innerHTML = h`<div class="estado" role="alert"><p>${S.error}</p><button class="btn pri" id="btnReintentar">Reintentar</button></div>`; $('contador').textContent = ''; return; }
  if (esAvisos) {
    $('contador').textContent = '';
    main.innerHTML = av.length ? av.map((a) => h`<article class="card aviso ${a.tipo}"><button class="open" data-open="${a.t.id}"><h2>${a.t.nombre}</h2><div class="meta">${a.t.tematica} · ${a.t.responsable || '—'}</div><div class="venc ${a.tipo === 'vencido' ? 'vencido' : 'proximo'}">${a.tipo === 'vencido' ? 'Vencido' : a.tipo === 'proximo' ? 'Próximo' : 'Sin actualizar'}: ${a.texto}</div></button></article>`).join('') : '<div class="vacio">No hay avisos pendientes. Los trámites cerrados no generan avisos.</div>';
    return;
  }
  const base = { vista: S.vista, favs: S.favs }, list = L.filtrar(S.tramites, { ...base, ...S.f }), total = L.filtrar(S.tramites, base).length;
  $('contador').textContent = L.filtrosActivos(S.f) ? `Mostrando ${list.length} de ${total}` : `${total} ${total === 1 ? 'trámite' : 'trámites'}`;
  if(S.vista==='activos'){
    const nq=L.norm(S.f.q), rows=S.novedades.filter(x=>(!S.f.tematica||x.tematica===S.f.tematica)&&(!S.f.area||x.area===S.f.area)&&(!S.f.responsable||x.responsable===S.f.responsable)&&(!S.f.estado||x.estado===S.f.estado)&&(!nq||L.norm([x.nombre,x.tematica,x.texto,x.autor,x.proximaAccion].join(' ')).includes(nq)));
    $('contador').textContent=L.filtrosActivos(S.f)?`Mostrando ${rows.length} de las últimas ${S.novedades.length} actualizaciones`:`Últimas ${rows.length} actualizaciones`;
    main.innerHTML=rows.length?h`<ol class="bitacora news-feed">${raw(rows.map(x=>h`<li><div class="meta">${L.fmtRegistro(x.fechaRegistro)} · ${x.autor||'Sin autor'}${x.departamento?' · '+x.departamento:''}</div><button class="open" data-open="${x.tramiteId}"><h2>${x.nombre}</h2></button><div class="meta">${x.tematica} · ${{gestion:'Gestión registrada',creacion:'Alta del trámite',edicion:'Datos modificados',rectificacion:'Rectificación',reapertura:'Reapertura'}[x.tipo]||x.tipo||'Actualización'}</div><p class="bitacora-text">${x.texto}</p>${raw(x.proximaAccion?h`<p><strong>Próxima acción:</strong> ${x.proximaAccion}</p>`:'')}<div class="acciones"><span class="est ${L.claseEstado(x.estado)}">${x.estado||'Sin cambio de estado'}</span><button class="btn" data-open="${x.tramiteId}">Ver trámite e historial</button></div></li>`).join(''))}</ol>`:'<div class="vacio">No hay novedades que coincidan con los filtros.</div>';
    return;
  }
  if(S.vista==='gestiones'){
    if(!S.f.tematica){
      const temas=[...new Set([...S.tematicas,...L.distintos(S.tramites,'tematica')])];
      const cards=temas.map(tema=>({tema,items:list.filter(t=>t.tematica===tema)})).filter(x=>x.items.length||!L.filtrosActivos(S.f));
      $('contador').textContent=`${cards.length} temáticas · ${list.length} trámites`;
      main.innerHTML=cards.length?cards.map(({tema,items},i)=>h`<button class="theme-card" data-pick-theme="${tema}"><span class="theme-number">${String(i+1).padStart(2,'0')}</span><h2>${tema}</h2><span>${items.length} ${items.length===1?'trámite':'trámites'}</span><span class="theme-arrow" aria-hidden="true">→</span></button>`).join(''):'<div class="vacio">No hay trámites que coincidan con los filtros.</div>';
    }else{
      $('viewTitle').textContent=S.f.tematica;
      main.innerHTML=h`<div class="theme-breadcrumb"><button class="btn" data-all-themes>← Todas las temáticas</button><strong>${S.f.tematica}</strong></div>`+(list.length?list.map(tarjeta).join(''):'<div class="vacio">No hay trámites que coincidan con los filtros.</div>');
    }
    return;
  }
  main.innerHTML = list.length ? list.map(tarjeta).join('') : S.vista === 'favoritos' && !total ? '<div class="vacio">Aún no tiene favoritos. Toque ☆ en un trámite para fijarlo aquí. Los favoritos se guardan solo en este navegador.</div>' : `<div class="vacio">Ningún trámite coincide.${L.filtrosActivos(S.f) ? ' Pruebe «Limpiar filtros».' : ''}</div>`;
}


/* ---------- eventos del listado (la búsqueda no re-crea el input, así no pierde el foco) ---------- */
$('lista').addEventListener('click', (e) => {
  const theme=e.target.closest('[data-pick-theme]'); if(theme){S.f.tematica=theme.dataset.pickTheme;opcionesFiltros();render();return;}
  if(e.target.closest('[data-all-themes]')){S.f.tematica='';opcionesFiltros();render();return;}
  const register = e.target.closest('[data-register]'); if (register) return formGestion(S.tramites.find(t=>t.id===register.dataset.register));
  const f = e.target.closest('[data-fav]'), o = e.target.closest('[data-open]');
  if (e.target.closest('#btnReintentar')) return cargar();
  if (f) { const id = f.dataset.fav; S.favs.has(id) ? S.favs.delete(id) : S.favs.add(id); store.set('pvdu.fav', [...S.favs]); render(); }
  else if (o) { location.hash = '#/tramite/' + encodeURIComponent(o.dataset.open); }
});
let qT; $('q').addEventListener('input', (e) => { clearTimeout(qT); qT = setTimeout(() => { S.f.q = e.target.value; render(); }, 150); });
for (const [id, k] of [['fTematica', 'tematica'], ['fArea', 'area'], ['fResponsable', 'responsable'], ['fEstado', 'estado']]) $(id).addEventListener('change', (e) => { S.f[k] = e.target.value; render(); });
$('btnFiltros').addEventListener('click',()=>{const open=$('btnFiltros').getAttribute('aria-expanded')!=='true'; $('btnFiltros').setAttribute('aria-expanded',String(open)); $('filtros').classList.toggle('filters-open',open); render();});
$('btnLimpiar').addEventListener('click', () => { S.f = { q: '', tematica: '', area: '', responsable: '', estado: '' }; $('q').value = ''; opcionesFiltros(); render(); $('q').focus(); });
function volverAlInicioMovil() { if (window.matchMedia('(max-width:760px)').matches) requestAnimationFrame(() => window.scrollTo({top:0,left:0,behavior:'instant'})); }
document.querySelectorAll('.tabs [role=tab]').forEach((b) => b.addEventListener('click', () => { S.vista = b.dataset.vista; S.f.tematica=''; opcionesFiltros(); render(); location.hash = '#/' + S.vista; volverAlInicioMovil(); }));
$('btnRefrescar').addEventListener('click', () => cargar());
$('btnSalir').addEventListener('click', () => { if (!api.token) return pedirCodigo(); api.logout(); S.rol = null; S.tramites = []; S.rev = null; pintarSesion(); if(cfg.CONSULTA_PUBLICA)cargar();else pedirCodigo(); });
$('btnAvisosPush').addEventListener('click', () => panelPush());
$('fab').addEventListener('click', () => formCrearTramite());
$('btnImportar').addEventListener('click', () => formImportar());

function formImportar() {
  if (!puedeEditar()) return;
  let rows = null, guardando = false;
  const saved = new Set(), uploaded = new Map(), versions = new Map();
  abrirDlg(h`<form class="dlg form" id="fImportar"><div class="dlg-head"><h2 id="dlgTitulo">Importar gestiones</h2><button class="btn" type="button" data-cerrar>Cancelar</button></div>
    <p class="hint">Revise las gestiones antes de confirmar la importación.</p>
    <button class="btn" type="button" id="exportCatalog">Descargar catálogo para ChatGPT</button>
    <label>Archivo de gestiones (JSON, máximo 2 MB)<input name="json" type="file" accept=".json,application/json" required></label>
    <label>Documentos mencionados en el JSON<input name="archivos" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.pptx"></label>
    <button class="btn" type="button" id="preImport">Preparar vista previa</button>
    <div id="importPreview"></div><p class="err-glob" role="alert"></p><p id="importProgress" role="status"></p>
    <label class="chk"><input type="checkbox" name="confirmo" required> Revisé los trámites, los cambios y los anexos y autorizo su registro.</label>
    <div class="acciones"><button class="btn pri" type="submit" id="saveImport" disabled>Confirmar importación</button></div></form>`, { dirtyGuard: true });
  const fm = $('fImportar');
  $('exportCatalog').onclick = () => {
    const catalogo = { formato:'pizarra-vdu-catalogo/v1', exportadoEn:new Date().toISOString(), tramites:S.tramites.map(({id,nombre,estado,tematica}) => ({id,nombre,estado,tematica})) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(catalogo,null,2)], {type:'application/json'}));
    const a = document.createElement('a'); a.href = url; a.download = 'catalogo-tramites.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  const invalidate = () => { rows = null; $('saveImport').disabled = true; $('importPreview').textContent = ''; fm.confirmo.checked = false; };
  fm.json.onchange = invalidate; fm.archivos.onchange = invalidate;
  $('preImport').onclick = async () => {
    invalidate(); fm.querySelector('.err-glob').textContent = '';
    try {
      const file = fm.json.files[0]; if (!file || file.size > 2 * 1024 * 1024) throw new Error('Seleccione un JSON de hasta 2 MB.');
      const candidates = await prepararImportacion(JSON.parse(await file.text()), S.tramites, [...fm.archivos.files]);
      rows = candidates;
      $('importPreview').innerHTML = rows.map((r, i) => h`<section class="card"><h3>${i + 1}. ${r.nombre}</h3><p class="sit-full">${r.data.texto}</p><p>Fecha de gestión: ${r.data.fechaGestion}</p><dl class="kv">${raw(['estado','proximaAccion','proximaResponsable','fechaCompromiso','avance'].map(k => h`<dt>${({estado:'Estado',proximaAccion:'Próxima acción',proximaResponsable:'Responsable',fechaCompromiso:'Compromiso',avance:'Avance'})[k]}</dt><dd>${r.before[k] ?? 'No reportado'} → ${r.after[k] ?? 'No reportado'}</dd>`).join(''))}</dl><p>Departamento: ${r.data.departamento || '—'} · Envío: ${r.data.fechaEnvio || '—'}</p><p>Enlace: ${r.data.enlace || '—'}</p><p>Anexos: ${r.anexos.map(f => f.name).join(', ') || 'Ninguno'}</p></section>`).join('');
      $('saveImport').disabled = false; S.dirty = true;
    } catch (error) { fm.querySelector('.err-glob').textContent = error.message; }
  };
  fm.onsubmit = async ev => {
    ev.preventDefault(); if (!rows || guardando || !fm.confirmo.checked) return;
    guardando = true; fm.querySelector('.err-glob').textContent = '';
    const controls = [...fm.querySelectorAll('input,button')]; controls.forEach(c => c.disabled = true);
    const preventClose = e => e.preventDefault(); dlg.addEventListener('cancel', preventClose);
    let failed = false;
    try {
      for (const [i, row] of rows.entries()) {
        if (saved.has(row.opId)) continue;
        $('importProgress').textContent = `Registrando gestión ${i + 1} de ${rows.length}…`;
        const ids = [];
        for (const file of row.anexos) {
          const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(x => x.toString(16).padStart(2, '0')).join('');
          const fileOp = 'iaf-' + await hashTexto(row.importacionId + '/' + file.name + '/' + digest);
          if (!uploaded.has(fileOp)) {
            const result = await api.call('anexo_subir', { opId: fileOp, nombre: file.name, mime: file.type, base64: await fileToBase64(file) }, { timeoutMs: 120000 });
            uploaded.set(fileOp, result.anexoId);
          }
          ids.push(uploaded.get(fileOp));
        }
        const id = row.data.tramiteId;
        const result = await api.call('gestion_agregar', completarGestion(row, ids, versions.get(id) ?? row.before.version));
        versions.set(id, result.version); saved.add(row.opId);
      }
      S.dirty = false; cerrarDlg(true); toast('Gestiones registradas en la línea de tiempo.');
    } catch (error) {
      failed = true;
      fm.querySelector('.err-glob').textContent = `Se confirmaron ${saved.size} de ${rows.length} gestiones. ${errMsg(error)} Reintentar reutiliza los identificadores y no duplica las confirmadas. Si hay conflicto, cierre y revise una nueva vista previa con los datos actualizados.`;
    } finally {
      guardando = false; dlg.removeEventListener('cancel', preventClose);
      controls.forEach(c => c.disabled = false);
      if (failed) { fm.json.disabled = true; fm.archivos.disabled = true; $('preImport').disabled = true; }
      await cargar({ silencioso: true });
    }
  };
}

/* ---------- diálogo genérico con protección de cambios sin guardar ---------- */
const dlg = $('dlg');
function abrirDlg(html, { dirtyGuard = false } = {}) {
  $('dlgBody').innerHTML = html; S.dirty = false; if (!dlg.open) dlg.showModal();
  if (dirtyGuard) { const fm = dlg.querySelector('form'); fm?.addEventListener('input', () => (S.dirty = true)); }
  dlg.querySelectorAll('[data-cerrar]').forEach((b) => b.addEventListener('click', () => cerrarDlg()));
  (dlg.querySelector('[autofocus]') || dlg.querySelector('input,textarea,select,button'))?.focus();
}
function cerrarDlg(force = false) {
  if (S.dirty && !force && !confirm('Tiene cambios sin guardar. ¿Descartarlos?')) return false;
  S.dirty = false; if (dlg.open) dlg.close(); if (location.hash.startsWith('#/tramite/')) history.replaceState(null, '', '#/' + S.vista); return true;
}
dlg.addEventListener('cancel', (e) => { if (!S.rol && !cfg.CONSULTA_PUBLICA && dlg.querySelector('#fLogin')) return e.preventDefault(); if (!cerrarDlg()) e.preventDefault(); });
window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });

/* ---------- acceso ---------- */
function pedirCodigo(msg = '') {
  abrirDlg(h`<form class="dlg form" id="fLogin"><h2 id="dlgTitulo">Acceso</h2><p class="hint">Ingrese su código de editor.</p>
    <label>Código<input name="code" autocomplete="one-time-code" autocapitalize="characters" required autofocus></label><p class="err" role="alert">${msg}</p>
    <div class="acciones"><button class="btn pri" type="submit">Entrar</button></div></form>`);
  $('fLogin').addEventListener('submit', async (e) => { e.preventDefault(); const b = e.submitter; b.disabled = true;
    try { await api.login(e.target.code.value.trim()); cerrarDlg(true); await cargar({ abrirHash: true }); } catch (er) { pedirCodigo(errMsg(er)); } });
}

/* ---------- detalle ---------- */
async function abrirDetalle(id, { desdeHash = false } = {}) {
  const t = S.tramites.find((x) => x.id === id); if (!t) { toast('No se encontró el trámite.', true); history.replaceState(null, '', '#/' + S.vista); return; }
  abrirDlg(h`<div class="dlg"><div class="dlg-head"><h2 id="dlgTitulo">${t.nombre}</h2><button class="btn" data-cerrar>Cerrar</button></div><div id="detCuerpo"><span class="spin"></span> Cargando historial…</div></div>`);
  try { const d = await api.call('detalle', { id }); pintarDetalle(d); }
  catch (e) { $('detCuerpo').innerHTML = h`<p role="alert">${errMsg(e)}</p><button class="btn pri" id="reDet">Reintentar</button>`; $('reDet').onclick = () => abrirDetalle(id); }
}
function pintarDetalle(d) {
  const t = d.tramite, v = L.vencimiento(t, S.hoy), cierre = t.estado === 'Completado';
  const g = d.gestiones.map((x) => h`<li><div class="h">${raw(x.tipo !== 'gestion' ? h`<span class="tag">${{ creacion: 'Alta', rectificacion: 'Rectificación', reapertura: 'Reapertura' }[x.tipo] || x.tipo}</span>` : '')}Gestión: ${L.fmtFecha(x.fechaGestion)}${x.fechaEnvio ? ' · Envío: ' + L.fmtFecha(x.fechaEnvio) : ''} · Registro: ${L.fmtRegistro(x.fechaRegistro)} · ${x.autor}${x.departamento ? ' (' + x.departamento + ')' : ''}</div>
    <p>${x.texto}</p><div class="h">Estado: <span class="est ${L.claseEstado(x.estado)}">${x.estado || '—'}</span> ${raw(puedeEditar() && (x.tipo === 'gestion' || x.tipo === 'creacion') ? h`<button class="link" data-rect="${x.id}">Rectificar</button>` : '')}</div>
    ${raw(puedeEditar() && x.tipo === 'gestion' && !x.esCreacion || puedeEditar() && x.tipo === 'rectificacion' ? h`<div class="hist-actions"><button class="link danger" data-delete="${x.id}">Eliminar actualización</button></div>` : '')}
    ${raw(x.proximaAccion || x.fechaCompromiso ? h`<div class="h">Compromiso: ${x.proximaAccion || '—'}${x.proximaResponsable ? ' → ' + x.proximaResponsable : ''}${x.fechaCompromiso ? ' · para el ' + L.fmtFecha(x.fechaCompromiso) : ''}</div>` : '')}
    ${raw(L.safeUrl(x.enlace) ? h`<div class="h">Enlace: <a href="${L.safeUrl(x.enlace)}" target="_blank" rel="noopener noreferrer">${x.enlace}</a></div>` : '')}
    ${raw(x.anexos.map((a) => a.disponible ? h`<div class="h">📎 <button class="link" data-anexo="${a.id}" data-nombre="${a.nombre}">${a.nombre}</button> (${Math.round(a.size / 1024)} KB)</div>` : h`<div class="h">📎 ${a.nombre} — ${a.estado === 'pendiente_recuperacion' ? 'Archivo no disponible' : 'disponible solo para editores'}</div>`).join(''))}</li>`).join('');
  $('detCuerpo').innerHTML = h`<div class="dlg">
    <div><span class="est ${L.claseEstado(t.estado)}">${t.estado}</span> <button class="star" id="stDet" aria-pressed="${S.favs.has(t.id)}" aria-label="Favorito">${S.favs.has(t.id) ? '★' : '☆'}</button></div>
    <dl class="kv"><dt>Temática</dt><dd>${t.tematica}</dd><dt>Área</dt><dd>${t.area || '—'}${t.subseccion ? ' · ' + t.subseccion : ''}</dd><dt>Responsable</dt><dd>${t.responsable || '—'}</dd><dt>Avance</dt><dd>${L.avanceTexto(t)}</dd>
      <dt>Próxima acción</dt><dd>${t.proximaAccion || '—'}${t.proximaResponsable ? ' (' + t.proximaResponsable + ')' : ''}</dd><dt>Compromiso</dt><dd>${t.fechaCompromiso ? L.fmtFecha(t.fechaCompromiso) : '—'} ${raw(t.fechaCompromiso ? `· ${L.esc(v.texto)}` : '')}</dd>
      <dt>Actualizado</dt><dd>${L.fmtRegistro(t.actualizadoEn)} · ${t.actualizadoPor || '—'}</dd>${cierre ? h`<dt>Cerrado</dt><dd>${L.fmtFecha(t.cerradoEn)}</dd>` : ''}</dl>
    <h3>Situación actual</h3><p class="sit-full">${t.situacion || '—'}</p>
    <div class="acciones"><button class="btn" id="btnNotif">${notificaTramite(t.id) ? '🔔 Dejar de avisarme' : '🔕 Avisarme de este trámite'}</button>
      ${puedeEditar() ? raw((cierre ? '<button class="btn pri" id="btnReabrir">Reabrir</button>' : '<button class="btn pri" id="btnGest">Registrar gestión</button>') + '<button class="btn" id="btnEditar">Editar datos</button>') : ''}</div>
    <h3>Historial (${d.gestiones.length})</h3><ul class="hist">${raw(g)}</ul></div>`;
  $('detCuerpo').querySelectorAll('[data-delete]').forEach(b=>b.addEventListener('click',()=>confirmarEliminarGestion(d.gestiones.find(x=>x.id===b.dataset.delete),t)));
  $('stDet').onclick = () => { S.favs.has(t.id) ? S.favs.delete(t.id) : S.favs.add(t.id); store.set('pvdu.fav', [...S.favs]); pintarDetalle(d); render(); };
  $('btnNotif').onclick = () => alternarAvisoTramite(t.id).then(() => { pintarDetalle(d); render(); });
  if ($('btnGest')) $('btnGest').onclick = () => formGestion(t);
  if ($('btnReabrir')) $('btnReabrir').onclick = () => formReabrir(t);
  if ($('btnEditar')) $('btnEditar').onclick = () => formEditar(t);
  $('detCuerpo').querySelectorAll('[data-anexo]').forEach((b) => b.addEventListener('click', () => descargarAnexo(b.dataset.anexo, b.dataset.nombre, b)));
  $('detCuerpo').querySelectorAll('[data-rect]').forEach((b) => b.addEventListener('click', () => formRectificar(d.gestiones.find((x) => x.id === b.dataset.rect), t)));
}
async function descargarAnexo(id, nombre, btn) {
  btn.disabled = true;
  try { const f = await api.call('anexo_get', { id }); const bytes = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0)), url = URL.createObjectURL(new Blob([bytes], { type: f.mime }));
    const a = document.createElement('a'); a.href = url; a.download = nombre; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000); }
  catch (e) { toast(errMsg(e), true); } finally { btn.disabled = false; }
}
window.addEventListener('hashchange', () => { const m = /^#\/([a-z]+)(?:\/(.+))?$/.exec(location.hash); if (!m) return;
  if (m[1] === 'tramite' && m[2]) abrirDetalle(decodeURIComponent(m[2]), { desdeHash: true });
  else { if (dlg.open && !cerrarDlg()) return; if (['favoritos', 'activos', 'gestiones', 'avisos', 'historico'].includes(m[1])) { S.vista = m[1]; render(); volverAlInicioMovil(); } } });

/* ---------- formularios de escritura ---------- */
function mostrarErrores(fm, e) {
  fm.querySelectorAll('.err[data-v]').forEach((n) => n.remove());
  let primero = null;
  for (const [k, msg] of Object.entries(e)) { const el = fm.elements[k]; const lab = el?.closest('label'); if (!lab) { fm.querySelector('.err-glob').textContent = msg; continue; }
    const p = document.createElement('p'); p.className = 'err'; p.dataset.v = k; p.setAttribute('role', 'alert'); p.textContent = msg; lab.after(p); primero = primero || el; }
  primero?.focus();
}
async function enviar(form, btn, fn) { // evita doble envío; no declara éxito sin confirmación del servidor
  btn.disabled = true; const prev = btn.textContent; btn.textContent = 'Guardando…'; form.querySelector('.err-glob').textContent = '';
  try { await fn(); return true; }
  catch (e) { toast(errMsg(e) + (e.code === 'red' ? ' Sus datos siguen en el formulario; reintente (no se duplicará).' : ''), true);
    if (e.code === 'conflicto') { form.querySelector('.err-glob').innerHTML = '<button class="btn" type="button" id="btnRecargar">Descartar y recargar datos</button>'; $('btnRecargar').onclick = async () => { cerrarDlg(true); await cargar({ silencioso: true }); }; } return false; }
  finally { btn.disabled = false; btn.textContent = prev; }
}
function formGestion(t) {
  if (!puedeEditar()) return;
  const abierto = S.tramites.filter(L.esActivo).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')), op = L.nuevoOpId(), subidos = new Map();
  abrirDlg(h`<form class="dlg form" novalidate><div class="dlg-head"><h2 id="dlgTitulo">Registrar gestión</h2><button type="button" class="btn" data-cerrar>Cancelar</button></div>
    ${raw(t ? h`<p><strong>${t.nombre}</strong><br><span class="hint">Estado: ${t.estado}</span></p><input type="hidden" name="tramite" value="${t.id}">`
      : h`<label>Trámite<select name="tramite" required><option value="">Seleccione…</option>${raw(abierto.map((x) => h`<option value="${x.id}">${x.nombre}</option>`).join(''))}</select></label>`)}
    <label>Gestión realizada<textarea name="texto" rows="4" required maxlength="4000"></textarea></label>
    <label>Fecha de la gestión<input type="date" name="fechaGestion" value="${S.hoy}" required></label>
    <label>Fecha de envío (si aplica)<input type="date" name="fechaEnvio"></label>
    <label>Departamento<select name="departamento"><option value="">—</option>${raw(L.DEPARTAMENTOS.map((d) => `<option>${L.esc(d)}</option>`).join(''))}</select></label>
    <label>Estado<select name="estado">${raw(L.ESTADOS.map((x) => `<option${t?.estado === x ? ' selected' : ''}>${L.esc(x)}</option>`).join(''))}</select></label>
    <label>Próxima acción<input name="proximaAccion" maxlength="1000" value="${t?.proximaAccion ?? ''}"></label>
    <label>Responsable de la próxima acción<input name="proximaResponsable" maxlength="120" value="${t?.proximaResponsable ?? ''}"></label>
    <label>Fecha compromiso<input type="date" name="fechaCompromiso" value="${t?.fechaCompromiso ?? ''}"></label>
    <label>Avance % (opcional; vacío = no reportado)<input type="number" name="avance" min="0" max="100" step="1" inputmode="numeric" value="${t?.avance ?? ''}"></label>
    <label>Enlace (https://…)<input type="url" name="enlace"></label>
    <label>Anexos (PDF, imagen, Word, Excel; máx. 10 MB c/u)<input type="file" name="archivos" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.pptx"></label>
    <div class="err-glob" role="alert"></div><div class="acciones"><button class="btn pri" type="submit">Guardar gestión</button></div></form>`, { dirtyGuard: true });
  const fm = dlg.querySelector('form');
  fm.addEventListener('submit', async (ev) => {
    ev.preventDefault(); const d = Object.fromEntries(new FormData(fm).entries()), files = [...fm.archivos.files];
    const tr = S.tramites.find((x) => x.id === d.tramite), e = L.validarGestion(d); if (!tr) e.tramite = 'Seleccione un trámite.';
    for (const f of files) { const m = L.validarArchivo(f); if (m) e.archivos = m; }
    if (Object.keys(e).length) return mostrarErrores(fm, e);
    mostrarErrores(fm, {});
    const ok = await enviar(fm, ev.submitter, async () => {
      const ids = [];
      for (const [i, f] of files.entries()) { const k = f.name + f.size + f.lastModified; // si la gestión falla, los archivos ya subidos se reutilizan al reintentar
        if (!subidos.has(k)) { const r = await api.call('anexo_subir', { opId: `${op}-f${i}`, nombre: f.name, mime: f.type, base64: await fileToBase64(f) }, { timeoutMs: 120000 }); subidos.set(k, r.anexoId); } ids.push(subidos.get(k)); }
      await api.call('gestion_agregar', { opId: op, tramiteId: tr.id, expectedVersion: tr.version, texto: d.texto, fechaGestion: d.fechaGestion, fechaEnvio: d.fechaEnvio, departamento: d.departamento, estado: d.estado, proximaAccion: d.proximaAccion, proximaResponsable: d.proximaResponsable, fechaCompromiso: d.fechaCompromiso, avance: d.avance, enlace: d.enlace, anexos: ids });
    });
    if (ok) { const eraDetalle = location.hash.startsWith('#/tramite/'); cerrarDlg(true); toast('Gestión guardada.'); await cargar({ silencioso: true }); if (eraDetalle) location.hash = '#/tramite/' + encodeURIComponent(tr.id); }
  });
}
function formReabrir(t) {
  const op = L.nuevoOpId();
  abrirDlg(h`<form class="dlg form"><div class="dlg-head"><h2 id="dlgTitulo">Reabrir trámite</h2><button type="button" class="btn" data-cerrar>Cancelar</button></div><p>${t.nombre}</p>
    <label>Estado al reabrir<select name="estado"><option>En ejecución</option><option>En pausa</option><option>Bloqueado</option><option>No iniciado</option></select></label>
    <label>Motivo de la reapertura<textarea name="motivo" rows="3" required maxlength="500"></textarea></label><div class="err-glob" role="alert"></div>
    <div class="acciones"><button class="btn pri" type="submit">Reabrir</button></div></form>`, { dirtyGuard: true });
  const fm = dlg.querySelector('form'); fm.addEventListener('submit', async (ev) => { ev.preventDefault(); if (!fm.motivo.value.trim()) return toast('Indique el motivo.', true);
    if (await enviar(fm, ev.submitter, () => api.call('reabrir', { opId: op, id: t.id, expectedVersion: t.version, estado: fm.estado.value, motivo: fm.motivo.value }))) { cerrarDlg(true); toast('Trámite reabierto. Quedó registrado en el historial.'); await cargar({ silencioso: true }); } });
}
function formEditar(t) {
  const op = L.nuevoOpId();
  abrirDlg(h`<form class="dlg form"><div class="dlg-head"><h2 id="dlgTitulo">Editar datos</h2><button type="button" class="btn" data-cerrar>Cancelar</button></div>
    <label>Nombre<input name="nombre" required maxlength="200" value="${t.nombre}"></label>
    <label>Temática<select name="tematica">${raw([...new Set([...S.tematicas, t.tematica])].map((x) => `<option${x === t.tematica ? ' selected' : ''}>${L.esc(x)}</option>`).join(''))}</select></label>
    <label>Responsable<input name="responsable" maxlength="120" value="${t.responsable || ''}"></label>
    <label>Avance % (vacío = no reportado)<input type="number" name="avance" min="0" max="100" value="${t.avance ?? ''}"></label>
    ${S.rol === 'admin' ? '<button type="button" class="btn" id="btnTem">Administrar temáticas…</button>' : ''}<div class="err-glob" role="alert"></div>
    <div class="acciones"><button class="btn pri" type="submit">Guardar</button></div></form>`, { dirtyGuard: true });
  const fm = dlg.querySelector('form'); if ($('btnTem')) $('btnTem').onclick = () => formTematicas();
  fm.addEventListener('submit', async (ev) => { ev.preventDefault(); const e = {}; if (fm.avance.value !== '' && !(Number(fm.avance.value) >= 0 && Number(fm.avance.value) <= 100)) return toast('El avance debe estar entre 0 y 100.', true);
    if (await enviar(fm, ev.submitter, () => api.call('tramite_actualizar', { opId: op, id: t.id, expectedVersion: t.version, nombre: fm.nombre.value, tematica: fm.tematica.value, responsable: fm.responsable.value, avance: fm.avance.value }))) { cerrarDlg(true); toast('Datos actualizados.'); await cargar({ silencioso: true }); } });
}
function formTematicas() {
  abrirDlg(h`<form class="dlg form"><div class="dlg-head"><h2 id="dlgTitulo">Temáticas</h2><button type="button" class="btn" data-cerrar>Cerrar</button></div>
    <ul>${raw(S.tematicas.map((x) => h`<li>${x} <button type="button" class="link" data-ren="${x}">Renombrar</button></li>`).join(''))}</ul>
    <label>Nueva temática<input name="nueva" maxlength="80"></label><div class="acciones"><button class="btn pri" type="submit">Crear</button></div></form>`);
  const fm = dlg.querySelector('form');
  fm.addEventListener('submit', async (ev) => { ev.preventDefault(); if (!fm.nueva.value.trim()) return; if (await enviar(fm, ev.submitter, () => api.call('tematica_guardar', { opId: L.nuevoOpId(), nombre: fm.nueva.value }))) { toast('Temática creada.'); await cargar({ silencioso: true }); formTematicas(); } });
  fm.querySelectorAll('[data-ren]').forEach((b) => b.addEventListener('click', async () => { const n = prompt('Nuevo nombre para «' + b.dataset.ren + '»'); if (n && n.trim()) { try { await api.call('tematica_guardar', { opId: L.nuevoOpId(), nombre: n.trim(), renombrarDe: b.dataset.ren }); toast('Temática renombrada.'); await cargar({ silencioso: true }); formTematicas(); } catch (e) { toast(errMsg(e), true); } } }));
}
function formRectificar(g, t) {
  const op = L.nuevoOpId();
  abrirDlg(h`<form class="dlg form"><div class="dlg-head"><h2 id="dlgTitulo">Rectificar gestión</h2><button type="button" class="btn" data-cerrar>Cancelar</button></div>
    <p class="hint">La gestión original no se borra: se agrega una rectificación al historial.</p><blockquote>${g.texto}</blockquote>
    <label>Texto corregido<textarea name="texto" rows="4" required maxlength="3500"></textarea></label><label>Motivo<input name="motivo" required maxlength="500"></label><div class="err-glob" role="alert"></div>
    <div class="acciones"><button class="btn pri" type="submit">Registrar rectificación</button></div></form>`, { dirtyGuard: true });
  const fm = dlg.querySelector('form'); fm.addEventListener('submit', async (ev) => { ev.preventDefault(); if (!fm.texto.value.trim() || !fm.motivo.value.trim()) return toast('Complete el texto y el motivo.', true);
    if (await enviar(fm, ev.submitter, () => api.call('gestion_rectificar', { opId: op, gestionId: g.id, texto: fm.texto.value, motivo: fm.motivo.value }))) { cerrarDlg(true); toast('Rectificación registrada.'); await cargar({ silencioso: true }); location.hash = '#/tramite/' + encodeURIComponent(t.id); } });
}

/* ---------- notificaciones push ---------- */
const pushSoportado = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const b64uToBytes = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
async function pushPost(path, body) {
  const r = await fetch(cfg.PUSH_URL.replace(/\/$/, '') + path, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok || j.ok === false) throw new ApiError('push', j.error || 'No se pudo completar la operación de notificaciones'); return j;
}
async function activarPush(prefs) {
  if (!cfg.PUSH_URL) throw new ApiError('config', 'El servicio de notificaciones no está configurado.');
  if (await Notification.requestPermission() !== 'granted') throw new ApiError('permiso', 'Permiso de notificaciones denegado. Actívelo en los ajustes del navegador.');
  const reg = await navigator.serviceWorker.ready, key = (await (await fetch(cfg.PUSH_URL.replace(/\/$/, '') + '/publica')).json()).vapidPublicKey;
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key) });
  const r = await pushPost('/suscribir', { token: api.token, subscription: sub.toJSON(), prefs });
  S.push = { id: r.id, secret: r.secret || S.push?.secret, prefs: r.prefs }; store.set('pvdu.push', S.push);
}
async function desactivarPush() {
  try { if (S.push) await pushPost('/baja', { id: S.push.id, secret: S.push.secret }); } finally { try { const reg = await navigator.serviceWorker.ready; (await reg.pushManager.getSubscription())?.unsubscribe(); } catch { /* sin suscripción */ } S.push = null; store.set('pvdu.push', null); }
}
async function guardarPrefs(prefs) { const r = await pushPost('/preferencias', { id: S.push.id, secret: S.push.secret, prefs }); S.push.prefs = r.prefs; store.set('pvdu.push', S.push); }
async function alternarAvisoTramite(id) {
  try {
    if (!S.push) { await activarPush({ tramites: [id] }); toast('Avisos activados para este trámite en este dispositivo.'); return; }
    const p = { ...S.push.prefs }, lista = p.tramites === null ? S.tramites.filter(L.esActivo).map((t) => t.id) : [...p.tramites], i = lista.indexOf(id);
    i >= 0 ? lista.splice(i, 1) : lista.push(id); p.tramites = lista; await guardarPrefs(p); toast(i >= 0 ? 'Ya no recibirá avisos de este trámite.' : 'Recibirá avisos de este trámite.');
  } catch (e) { toast(errMsg(e), true); }
}
function panelPush() {
  const p = S.push?.prefs, sup = pushSoportado();
  const nombres = p ? (p.tramites === null ? ['Todos los trámites activos'] : p.tramites.map((id) => S.tramites.find((t) => t.id === id)?.nombre || id)) : [];
  abrirDlg(h`<form class="dlg form" id="fPush"><div class="dlg-head"><h2 id="dlgTitulo">Notificaciones en este dispositivo</h2><button type="button" class="btn" data-cerrar>Cerrar</button></div>
    ${raw(!sup ? '<p class="hint">Este navegador no admite notificaciones push. En iPhone/iPad debe agregar la pizarra a la pantalla de inicio (Compartir → «Agregar a inicio») y abrirla desde allí.</p>' : '')}
    ${raw(sup && /iPad|iPhone/.test(navigator.userAgent) && !standalone() ? '<p class="hint">En iPhone/iPad las notificaciones solo funcionan si abre la pizarra desde el ícono de la pantalla de inicio.</p>' : '')}
    <p>Estado: <strong>${S.push ? 'activadas' : 'desactivadas'}</strong>. Las notificaciones son <em>por dispositivo</em> y distintas de los favoritos (★), que solo ordenan su vista en este navegador.</p>
    ${raw(S.push ? h`<fieldset><legend>Avisarme de</legend>
      <label class="chk"><input type="checkbox" name="vencidos" ${p.vencidos ? 'checked' : ''}> Compromisos vencidos</label><label class="chk"><input type="checkbox" name="proximos" ${p.proximos ? 'checked' : ''}> Compromisos próximos</label>
      <label class="chk"><input type="checkbox" name="sinActualizar" ${p.sinActualizar ? 'checked' : ''}> Trámites sin actualización</label><label class="chk"><input type="checkbox" name="nuevas" ${p.nuevas ? 'checked' : ''}> Nuevas gestiones</label></fieldset>
      <label>Anticipación (días)<input type="number" name="diasAnticipacion" min="0" max="30" value="${p.diasAnticipacion}"></label><label>Sin actualización desde (días)<input type="number" name="diasSinActualizar" min="1" max="365" value="${p.diasSinActualizar}"></label>
      <label>Silencio desde (hora Ecuador)<input type="number" name="silencioDesde" min="0" max="23" value="${p.silencioDesde}"></label><label>Silencio hasta<input type="number" name="silencioHasta" min="0" max="23" value="${p.silencioHasta}"></label>
      <label>No enviar antes de las (hora)<input type="number" name="horaEnvio" min="0" max="23" value="${p.horaEnvio}"></label>
      <p><strong>Trámites que notifican en este dispositivo:</strong></p><ul>${raw(nombres.map((n) => `<li>${L.esc(n)}</li>`).join('') || '<li>Ninguno</li>')}</ul>
      <div class="acciones"><button type="button" class="btn" id="pFav">Avisar solo de mis favoritos</button><button type="button" class="btn" id="pTodos">Avisar de todos los activos</button></div>` : '')}
    <div class="err-glob" role="alert"></div>
    <div class="acciones">${raw(S.push ? '<button class="btn bad" type="button" id="pOff">Desactivar</button><button class="btn pri" type="submit">Guardar preferencias</button>' : sup ? '<button class="btn pri" type="button" id="pOn">Activar en este dispositivo</button>' : '')}</div>
    </form>`);
  const fm = $('fPush');
  const leer = () => ({ ...S.push.prefs, vencidos: fm.vencidos.checked, proximos: fm.proximos.checked, sinActualizar: fm.sinActualizar.checked, nuevas: fm.nuevas.checked, ...Object.fromEntries(['diasAnticipacion', 'diasSinActualizar', 'silencioDesde', 'silencioHasta', 'horaEnvio'].map((k) => [k, Number(fm[k].value)])) });
  const run = (fn, ok) => async (e) => { e.target.disabled = true; try { await fn(); toast(ok); panelPush(); render(); } catch (er) { toast(errMsg(er), true); e.target.disabled = false; } };
  if ($('pOn')) $('pOn').onclick = run(() => activarPush({}), 'Notificaciones activadas en este dispositivo.');
  if ($('pOff')) $('pOff').onclick = run(desactivarPush, 'Notificaciones desactivadas.');
  if ($('pFav')) $('pFav').onclick = run(() => guardarPrefs({ ...leer(), tramites: [...S.favs] }), 'Recibirá avisos solo de sus favoritos.');
  if ($('pTodos')) $('pTodos').onclick = run(() => guardarPrefs({ ...leer(), tramites: null }), 'Recibirá avisos de todos los trámites activos.');
  fm.addEventListener('submit', async (e) => { e.preventDefault(); if (!S.push) return; await run(() => guardarPrefs(leer()), 'Preferencias guardadas.')({ target: e.submitter }); });
}

/* ---------- arranque ---------- */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./service-worker.js').catch(() => { /* sin SW: la app sigue funcionando */ });
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.tipo === 'abrir') location.hash = e.data.hash; });
}
const m0 = /^#\/(favoritos|activos|gestiones|avisos|historico)/.exec(location.hash); if (m0) S.vista = m0[1];
if (!cfg.API_URL) { S.loading = false; S.error = 'La aplicación aún no está configurada (falta API_URL en config.js). Consulte DEPLOYMENT.md.'; render(); }
else if (!api.token && !cfg.CONSULTA_PUBLICA) { S.loading = false; render(); pedirCodigo(); }
else cargar({ abrirHash: true });

async function confirmarEliminarGestion(g,t) {
  let preview;
  try{preview=await api.call('gestion_eliminar_previa',{gestionId:g.id,expectedVersion:t.version});}catch(e){toast(errMsg(e),true);return;}
  const op=L.nuevoOpId();
  abrirDlg(h`<form class="dlg form" id="fEliminarGestion"><div class="dlg-head"><h2 id="dlgTitulo">Eliminar actualización</h2><button class="btn" type="button" data-cerrar>Cancelar</button></div><strong>${t.nombre}</strong><blockquote>${g.texto}</blockquote><p>${preview.restaura?'Se recuperarán la situación, fecha y demás valores anteriores a esta actualización.':'Se retirará del historial. La situación actual del trámite se conserva.'}</p>${raw(preview.restaura?h`<details><summary>Ver situación anterior</summary><p>${preview.situacionAnterior||'Sin situación registrada'}</p></details>`:'')}<label>Motivo<textarea name="motivo" maxlength="500" required></textarea></label><div class="err-glob" role="alert"></div><div class="acciones"><button class="btn" type="button" data-cerrar>Cancelar</button><button class="btn bad" type="submit">Eliminar actualización</button></div></form>`,{dirtyGuard:true});
  const fm=$('fEliminarGestion');
  fm.addEventListener('submit',async ev=>{ev.preventDefault();if(await enviar(fm,ev.submitter,()=>api.call('gestion_eliminar',{opId:op,gestionId:g.id,expectedVersion:t.version,motivo:fm.motivo.value}))){cerrarDlg(true);toast('Actualización eliminada.');await cargar({silencioso:true});await abrirDetalle(t.id);}});
}

function formCrearTramite() {
  if(!puedeEditar())return;
  const op=L.nuevoOpId();
  abrirDlg(h`<form class="dlg form" id="fCrearTramite"><div class="dlg-head"><h2 id="dlgTitulo">Crear trámite nuevo</h2><button class="btn" type="button" data-cerrar>Cancelar</button></div>
    <label>Nombre del trámite<input name="nombre" maxlength="200" required autofocus autocomplete="off"></label>
    <label>Temática<select name="tematica" required><option value="">Seleccione…</option>${raw(S.tematicas.map(x=>h`<option ${raw(x===S.f.tematica?'selected':'')}>${x}</option>`).join(''))}</select></label>
    <label>Área<input name="area" maxlength="80" list="areasNuevoTramite"></label><datalist id="areasNuevoTramite">${raw(L.distintos(S.tramites,'area').map(x=>h`<option value="${x}"></option>`).join(''))}</datalist>
    <label>Responsable<input name="responsable" maxlength="120" list="responsablesNuevoTramite"></label><datalist id="responsablesNuevoTramite">${raw(L.distintos(S.tramites,'responsable').map(x=>h`<option value="${x}"></option>`).join(''))}</datalist>
    <label>Descripción inicial (opcional)<textarea name="situacion" rows="4" maxlength="4000"></textarea></label>
    <div class="err-glob" role="alert"></div><div class="acciones"><button class="btn pri" type="submit">Crear trámite</button></div></form>`,{dirtyGuard:true});
  const fm=$('fCrearTramite');
  fm.addEventListener('submit',async ev=>{
    ev.preventDefault();if(!fm.nombre.value.trim()){fm.nombre.focus();return;}
    let creado;const tematica=fm.tematica.value;
    if(await enviar(fm,ev.submitter,async()=>{creado=await api.call('tramite_crear',{opId:op,nombre:fm.nombre.value.trim(),tematica,area:fm.area.value.trim(),responsable:fm.responsable.value.trim(),situacion:fm.situacion.value.trim()});})){
      cerrarDlg(true);S.vista='gestiones';S.f={q:'',tematica,area:'',responsable:'',estado:''};$('q').value='';await cargar({silencioso:true});toast('Trámite creado.');location.hash='#/tramite/'+encodeURIComponent(creado.id);
    }
  });
}

$('rolChip').addEventListener('click',()=>{
  if(S.rol!=='admin')return;
  abrirDlg(h`<form class="dlg form" id="fCambiarClave"><div class="dlg-head"><h2 id="dlgTitulo">Cambiar clave</h2><button class="btn" type="button" data-cerrar>Cancelar</button></div><label>Nueva clave<input name="nueva" type="password" minlength="6" maxlength="100" autocomplete="new-password" required autofocus></label><label>Confirmar nueva clave<input name="confirmacion" type="password" minlength="6" maxlength="100" autocomplete="new-password" required></label><p class="hint">La clave anterior dejará de funcionar y se cerrarán las otras sesiones de esta cuenta.</p><div class="err-glob" role="alert"></div><div class="acciones"><button class="btn pri" type="submit">Guardar nueva clave</button></div></form>`,{dirtyGuard:true});
  const fm=$('fCambiarClave');fm.addEventListener('submit',async ev=>{ev.preventDefault();if(fm.nueva.value!==fm.confirmacion.value){fm.querySelector('.err-glob').textContent='Las claves no coinciden.';return;}let d;if(await enviar(fm,ev.submitter,async()=>{d=await api.call('acceso_cambiar_clave',{nuevaClave:fm.nueva.value});})){api.setToken(d.token);S.usuario=d.nombre;S.rol=d.rol;cerrarDlg(true);pintarSesion();toast('Clave actualizada.');}});
});