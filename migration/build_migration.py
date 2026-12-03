#!/usr/bin/env python3
"""Genera, de forma no destructiva y repetible, los archivos de migración al modelo v2.
Uso: python3 -I build_migration.py RESPALDO.json SALIDA_DIR [--usuario-backup respaldo-usuario.json]
- No modifica el respaldo de origen. Conserva ids, relaciones, textos, autores y fechas.
- Los CSV resultantes contienen datos internos: NO se publican (carpeta private/)."""
import json, sys, csv, os, collections, datetime, hashlib

ESTADO = {'En curso': 'En ejecución', 'Pendiente': 'No iniciado', 'En pausa': 'En pausa', 'Cerrado': 'Completado'}
ESTADO_NOTA = {'Pendiente': 'Equivalencia asumida (Pendiente→No iniciado); revisar con la usuaria'}
TEMATICAS = ['TUPE', 'Prefabricados', 'Casa U', 'Convenios', 'Financiamiento', 'Normativa', 'Compromisos presidenciales', 'Otros']

def tematica(t):
    s, n = (t.get('subseccion') or ''), t['nombre'].lower()
    if s.startswith('Viviendas (Proyecto TUPE'): return 'TUPE'
    if s.startswith('Prefabricados'): return 'Prefabricados'
    if s.startswith('Universidades'): return 'Casa U'
    if s.startswith('Proyectos Macro'): return 'Convenios'
    if s.startswith('Compromisos Presidenciales'): return 'Compromisos presidenciales'
    if 'casa u' in n: return 'Casa U'
    if 'tupe' in n: return 'TUPE'
    if any(k in n for k in ('banco mundial', 'bid')) and len(n) < 20: return 'Financiamiento'
    if any(k in n for k in ('lorti', 'lootugs', 'ley ', 'comité de lorti', 'inquilinato', 'lovis')): return 'Normativa'
    if 'prefabricad' in n or 'viviendas pichincha' in n: return 'Prefabricados'
    return 'Otros'

def gye_date(iso):
    """ISO UTC o fecha simple -> YYYY-MM-DD en America/Guayaquil (UTC-5 fijo, sin DST)."""
    if len(iso) == 10: return iso
    d = datetime.datetime.strptime(iso[:19], '%Y-%m-%dT%H:%M:%S') - datetime.timedelta(hours=5)
    return d.strftime('%Y-%m-%d')

def main():
    src, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    d = json.load(open(src, encoding='utf8'))
    T, A = d['temas'], d['actualizaciones']
    rep = []; warn = []
    ids = {t['id'] for t in T}
    if len(ids) != len(T): warn.append('ids de trámite duplicados')
    aids = [a['id'] for a in A]
    if len(set(aids)) != len(aids): warn.append('ids de actualización duplicados')
    by = collections.defaultdict(list)
    for a in A: by[a['temaId']].append(a)
    huerfanas = sorted({a['temaId'] for a in A} - ids)

    # Trámites huérfanos: se crean como trámites "reconstruidos" para no perder historial (marcados para revisión).
    extra = []
    for h in huerfanas:
        a0 = by[h][0]
        extra.append(dict(id=h, area=a0['area'], subseccion=a0.get('subseccion'), nombre=a0['nombreTema'], encargado=a0['area'],
            etapa=sorted(by[h], key=lambda x: x['fecha'])[-1]['etapa'], situacionActual='', accion='',
            fechaUltimaActualizacion=sorted(by[h], key=lambda x: x['fecha'])[-1]['fecha'], encargadoUltimaEdicion=a0['autor'],
            creadoEn=gye_date(by[h][0]['fecha']), creadoPor='Reconstruido en migración', _reconstruido=True))
        warn.append(f'Trámite huérfano reconstruido para conservar su historial: {h} ({a0["nombreTema"]})')

    # --- PE_Tramites
    th = ['id','nombre','tematica','area','subseccion_origen','estado','estado_origen','responsable','avance','situacion_actual','proxima_accion','proxima_responsable','fecha_compromiso','ultima_gestion_fecha','oculto_origen','revision','creado_en','creado_por','actualizado_en','actualizado_por','cerrado_en','version']
    rows = []
    for t in T + extra:
        acts = sorted(by.get(t['id'], []), key=lambda x: x['fecha'])
        ult = acts[-1] if acts else None
        est = ESTADO[t['etapa']]
        rev = []
        if t['etapa'] in ESTADO_NOTA: rev.append(ESTADO_NOTA[t['etapa']])
        if t.get('_reconstruido'): rev.append('Trámite reconstruido: sin ficha original')
        if ult and ult['etapa'] != t['etapa']: rev.append(f'Estado de la ficha ({t["etapa"]}) difiere de la última gestión ({ult["etapa"]})')
        rows.append([t['id'], t['nombre'], tematica(t), t['area'], t.get('subseccion') or '', est, t['etapa'], t['encargado'], '',
            t['situacionActual'], t.get('accion', ''), '', '', gye_date(ult['fecha']) if ult else '', 1 if t.get('oculto') else 0,
            ' | '.join(rev), t['creadoEn'], t['creadoPor'], t['fechaUltimaActualizacion'], t['encargadoUltimaEdicion'],
            gye_date(t['fechaUltimaActualizacion']) if est == 'Completado' else '', 1])
    # --- PE_Gestiones
    gh = ['id','tramite_id','tipo','texto','fecha_gestion','fecha_registro_utc','fecha_envio','autor','departamento','estado_resultante','proxima_accion','proxima_responsable','fecha_compromiso','enlace','es_creacion','origen','op_id','rectifica_id']
    grows = []
    for a in sorted(A, key=lambda x: x['fecha']):
        grows.append([a['id'], a['temaId'], 'creacion' if a['esCreacion'] else 'gestion', a['texto'], a.get('fechaEnvio') or gye_date(a['fecha']), a['fecha'],
            a.get('fechaEnvio', ''), a['autor'], a.get('departamento', ''), ESTADO[a['etapa']], a.get('accion', ''), '', '', a.get('link', ''),
            1 if a['esCreacion'] else 0, 'Migración desde artefacto original', 'mig-' + a['id'], ''])
    # --- PE_Anexos (un registro por archivo único; relación N:M en PE_AnexoRelaciones para no duplicar)
    anexos = {}; rel = []
    meta = {m['id']: m for m in json.load(open(os.path.join(os.path.dirname(os.path.abspath(src)), 'anexos-claude-meta.json')))} if os.path.exists(os.path.join(os.path.dirname(os.path.abspath(src)), 'anexos-claude-meta.json')) else {}
    for a in A:
        if a.get('archivoId'):
            x = anexos.setdefault(a['archivoId'], dict(nombre=a['archivoNombre'], size=a.get('archivoSize'), refs=[]))
            x['refs'].append(a)
            rel.append([a['archivoId'], a['id'], a['temaId']])
    ah = ['id','nombre','mime','size_bytes','sha256','claude_id_origen','url_origen','estado_migracion','drive_file_id','drive_url','verificado_en']
    arows, inv = [], []
    for fid, x in anexos.items():
        m = meta.get(fid, {})
        arows.append([fid, x['nombre'], m.get('content_type', ''), m.get('size_bytes', x['size'] or ''), m.get('sha256', ''), fid, '/_blob/' + fid, 'pendiente_recuperacion', '', '', ''])
        inv.append([fid, x['nombre'], m.get('content_type', ''), m.get('size_bytes', ''), m.get('sha256', ''), '/_blob/' + fid,
            '; '.join(sorted({r['nombreTema'] + ' [' + r['temaId'] + ']' for r in x['refs']})), '; '.join(r['id'] for r in x['refs']), len(x['refs']), 'pendiente de recuperación (no recuperable desde esta sesión)', '', ''])
    th_tem = ['nombre','orden','activa']
    tem_rows = [[n, i + 1, 1] for i, n in enumerate(TEMATICAS)]
    def w(name, head, rws, bom=False):
        with open(os.path.join(out, name), 'w', newline='', encoding='utf-8-sig' if bom else 'utf-8') as f:
            c = csv.writer(f, quoting=csv.QUOTE_ALL); c.writerow(head); c.writerows(rws)
    w('PE_Tramites.csv', th, rows); w('PE_Gestiones.csv', gh, grows); w('PE_Anexos.csv', ah, arows)
    w('PE_AnexoRelaciones.csv', ['anexo_id','gestion_id','tramite_id'], rel); w('PE_Tematicas.csv', th_tem, tem_rows)
    w('INVENTARIO_ANEXOS.csv', ['id_origen','nombre','mime','size_bytes','sha256','url_origen','tramites_que_lo_citan','gestiones_que_lo_citan','n_citas','estado_recuperacion','drive_file_id_destino','ubicacion_drive_destino'], inv, bom=True)
    # --- verificaciones
    tot_est = collections.Counter(r[5] for r in rows); tot_tem = collections.Counter(r[2] for r in rows)
    rep.append(f'Trámites en respaldo: {len(T)} (ocultos en origen: {sum(1 for t in T if t.get("oculto"))}); reconstruidos por huérfanos: {len(extra)}; total PE_Tramites: {len(rows)}')
    rep.append(f'Actualizaciones: {len(A)}; PE_Gestiones: {len(grows)}')
    rep.append(f'Gestiones con archivo adjunto: {sum(1 for a in A if a.get("archivoId"))}; archivos distintos: {len(anexos)}; citas totales: {len(rel)}')
    rep.append('Por estado nuevo: ' + json.dumps(tot_est, ensure_ascii=False)); rep.append('Por temática: ' + json.dumps(tot_tem, ensure_ascii=False))
    rep.append(f'Trámites con revisión humana pendiente: {sum(1 for r in rows if r[15])}')
    rep.append('Huérfanos: ' + (', '.join(huerfanas) or 'ninguno'))
    rep.append('Advertencias: ' + (' / '.join(warn) or 'ninguna'))
    # contraste con respaldo de la usuaria (si se entrega)
    if '--usuario-backup' in sys.argv:
        u = json.load(open(sys.argv[sys.argv.index('--usuario-backup') + 1], encoding='utf8'))
        ut = u.get('temas') or u.get('tramites') or []; ua = u.get('actualizaciones') or []
        rep.append(f'Respaldo de la usuaria: {len(ut)} trámites, {len(ua)} actualizaciones; faltan en él: {len(ids - {t["id"] for t in ut})} trámites, {len(set(aids) - {a["id"] for a in ua})} actualizaciones')
    else:
        rep.append('Respaldo de la usuaria (58/306) NO fue recibido en esta sesión: la diferencia 69-58=11 trámites y 325-306=19 actualizaciones coincide con los 11 trámites ocultos y sus 19 actualizaciones, pero queda sin comprobar contra el archivo.')
    hid = {t['id'] for t in T if t.get('oculto')}
    rep.append(f'Actualizaciones de trámites ocultos: {sum(1 for a in A if a["temaId"] in hid)}')
    open(os.path.join(out, 'REPORTE_MIGRACION.txt'), 'w', encoding='utf8').write('\n'.join(rep) + '\n')
    h = hashlib.sha256(open(src, 'rb').read()).hexdigest()
    open(os.path.join(out, 'REPORTE_MIGRACION.txt'), 'a', encoding='utf8').write(f'SHA-256 del respaldo de origen: {h}\n(El respaldo no fue modificado.)\n')
    print('\n'.join(rep))
main()
