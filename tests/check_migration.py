"""Verificaciones locales de la migración (cuentas, integridad, repetibilidad). Uso: python3 -I tests/check_migration.py RESPALDO.json CARPETA_SALIDA"""
import csv, json, sys, hashlib, subprocess, tempfile, os, collections
src, out = sys.argv[1], sys.argv[2]; d = json.load(open(src, encoding='utf8')); ok = True
def rd(n): return list(csv.DictReader(open(os.path.join(out, n), encoding='utf-8-sig')))
def chk(n, c, x=''):
    global ok; ok &= bool(c); print(('OK   ' if c else 'FALLA'), n, x)
T, G, A, R = rd('PE_Tramites.csv'), rd('PE_Gestiones.csv'), rd('PE_Anexos.csv'), rd('PE_AnexoRelaciones.csv')
chk('trámites: 69 de origen + 2 reconstruidos', len(T) == len(d['temas']) + 2, f'{len(T)}'); chk('gestiones = actualizaciones de origen (325)', len(G) == len(d['actualizaciones']) == 325)
ids = {t['id'] for t in T}; chk('ids de trámite únicos', len(ids) == len(T)); chk('ids de gestión únicos', len({g['id'] for g in G}) == len(G))
chk('toda gestión apunta a un trámite existente (sin huérfanas)', all(g['tramite_id'] in ids for g in G))
chk('11 trámites ocultos de origen conservados con su marca', sum(t['oculto_origen'] == '1' for t in T) == 11)
chk('actualizaciones de ocultos (19) conservadas', sum(g['tramite_id'] in {t['id'] for t in T if t['oculto_origen'] == '1'} for g in G) == 19)
chk('17 anexos distintos, 54 citas, sin duplicar por cita', len(A) == 17 and len(R) == 54 and len({(r['anexo_id'], r['gestion_id']) for r in R}) == 54)
chk('relaciones apuntan a anexo y gestión existentes', all(r['anexo_id'] in {a['id'] for a in A} and r['gestion_id'] in {g['id'] for g in G} for r in R))
chk('suma de tamaños de anexos = 3 466 899 bytes', sum(int(a['size_bytes']) for a in A) == 3466899)
chk('ningún anexo marcado como migrado sin verificar', all(a['estado_migracion'] == 'pendiente_recuperacion' and not a['drive_file_id'] for a in A))
chk('textos íntegros (comparación con el respaldo)', all(next(x for x in d['actualizaciones'] if x['id'] == g['id'])['texto'] == g['texto'] for g in G))
chk('autores y fechas de envío conservados', all(next(x for x in d['actualizaciones'] if x['id'] == g['id'])['autor'] == g['autor'] and next(x for x in d['actualizaciones'] if x['id'] == g['id']).get('fechaEnvio', '') == g['fecha_envio'] for g in G))
chk('avance vacío (no se inventa 0 %)', all(t['avance'] == '' for t in T))
chk('estados válidos', {t['estado'] for t in T} <= {'En ejecución', 'En pausa', 'Bloqueado', 'No iniciado', 'Completado'}, str(collections.Counter(t['estado'] for t in T)))
peligro = [(f, c[:30]) for f in os.listdir(out) if f.endswith('.csv') for r in rd(f) for c in r.values() if c and c[0] in '=+@\t\r']
chk('ninguna celda empieza por = + @ (riesgo de fórmula al importar a Sheets)', not peligro, str(peligro[:3]))
guion = sum(1 for f in os.listdir(out) if f.endswith('.csv') for r in rd(f) for c in r.values() if c.startswith('-'))
print(f'NOTA  {guion} celdas de texto empiezan por «-» (viñetas): la importación por API las neutraliza (safe_/unsafe_); no importe estos CSV a mano sin formato de texto.')
# repetibilidad: regenerar y comparar hashes
tmp = tempfile.mkdtemp(); subprocess.run([sys.executable, '-I', os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'migration', 'build_migration.py'), src, tmp], capture_output=True, check=True)
h = lambda p, f: hashlib.sha256(open(os.path.join(p, f), 'rb').read()).hexdigest()
chk('regenerar produce archivos idénticos (repetible)', all(h(out, f) == h(tmp, f) for f in os.listdir(tmp) if f.endswith('.csv')))
sys.exit(0 if ok else 1)
