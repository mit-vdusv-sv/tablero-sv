"""Prueba de humo en navegador real (Chrome headless + Playwright) con API SIMULADA con los datos migrados.
Uso: python3 tests/browser_smoke.py   (requiere Playwright y Chrome; no usa red externa ni Google)."""
import csv, json, sys, threading, http.server, functools, os, re
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, '..', 'private', 'salida-migracion')
def rd(n): return list(csv.DictReader(open(os.path.join(DATA, n), encoding='utf8')))
TR, GE = rd('PE_Tramites.csv'), rd('PE_Gestiones.csv')
def pub(t): return dict(id=t['id'], nombre=t['nombre'], tematica=t['tematica'], area=t['area'], subseccion=t['subseccion_origen'], estado=t['estado'], responsable=t['responsable'],
    avance=None, situacion=t['situacion_actual'], proximaAccion=t['proxima_accion'], proximaResponsable='', fechaCompromiso='', ultimaGestion=t['ultima_gestion_fecha'],
    oculto=t['oculto_origen']=='1', revision=t['revision'], actualizadoEn=t['actualizado_en'], actualizadoPor=t['actualizado_por'], cerradoEn=t['cerrado_en'], version=1)
TRS = [pub(t) for t in TR]
# trámite con texto malicioso para probar escape
TRS.append(dict(TRS[0], id='xss', nombre='<img src=x onerror=window.__pwn=1>Prueba', situacion='<script>window.__pwn=1</script>', estado='En ejecución', fechaCompromiso='2026-11-30', favorito=False))
def api(body):
    a = body['action']
    if a == 'login': return {'ok': True, 'data': {'token': 'T', 'nombre': 'Kimberly', 'rol': 'editor'}} if body['code'] == 'BUENO' else {'ok': False, 'error': {'code': 'auth', 'message': 'Código incorrecto'}}
    if body.get('token') != 'T': return {'ok': False, 'error': {'code': 'auth', 'message': 'Sesión requerida'}}
    if a == 'snapshot': return {'ok': True, 'data': dict(rev='r1', hoy='2026-12-03', tramites=TRS, tematicas=['TUPE','Otros'], estados=[], anexosPublicos=False, rol='editor', usuario='Kimberly')}
    if a == 'detalle':
        t = next(x for x in TRS if x['id'] == body['id']); g = [x for x in GE if x['tramite_id'] == t['id']]
        return {'ok': True, 'data': dict(tramite=t, gestiones=[dict(id=x['id'], tipo=x['tipo'], texto=x['texto'], fechaGestion=x['fecha_gestion'], fechaRegistro=x['fecha_registro_utc'], fechaEnvio=x['fecha_envio'], autor=x['autor'], departamento=x['departamento'], estado=x['estado_resultante'], proximaAccion='', proximaResponsable='', fechaCompromiso='', enlace=x['enlace'], origen=x['origen'], anexos=[]) for x in g])}
    return {'ok': False, 'error': {'code': 'validacion', 'message': 'no simulado'}}
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8765), functools.partial(Q, directory=os.path.join(ROOT, 'public'))); threading.Thread(target=srv.serve_forever, daemon=True).start()
res = []
def check(n, ok, extra=''): res.append((n, ok)); print(('OK  ' if ok else 'FALLA'), n, extra)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox']); ctx = b.new_context(viewport={'width': 390, 'height': 800}, locale='es-EC', timezone_id='America/Guayaquil'); pg = ctx.new_page()
    errs = []; pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.route('**/config.js', lambda r: r.fulfill(content_type='application/javascript', body="window.PIZARRA_CONFIG={API_URL:'https://script.google.com/macros/s/TEST/exec',PUSH_URL:'',CONSULTA_PUBLICA:false};"))
    pg.route('https://script.google.com/**', lambda r: r.fulfill(content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body=json.dumps(api(json.loads(r.request.post_data or '{}')))))
    pg.goto('http://127.0.0.1:8765/index.html'); pg.wait_for_selector('#fLogin')
    check('sin sesión se pide código', True)
    pg.fill('#fLogin [name=code]', 'MALO'); pg.click('#fLogin button'); pg.wait_for_selector('#fLogin .err:not(:empty)'); check('código incorrecto muestra error', 'incorrecto' in pg.inner_text('#fLogin'))
    pg.fill('#fLogin [name=code]', 'BUENO'); pg.click('#fLogin button'); pg.wait_for_selector('.vacio, .card', timeout=8000)
    check('login correcto y tarjetas visibles (vista Favoritos vacía)', 'no tiene favoritos' in pg.inner_text('#lista') or pg.locator('.card').count() > 0)
    pg.click('#tab-activos'); pg.wait_for_selector('.card')
    n_act = sum(1 for t in TRS if t['estado'] != 'Completado' and not t['oculto']); check('Activos = no cerrados y no ocultos', pg.locator('.card').count() == n_act, f"{pg.locator('.card').count()}/{n_act}")
    check('contador muestra total', str(n_act) in pg.inner_text('#contador'))
    pg.click('#fOcultos'); check('incluir ocultos suma los 11 de Plan masa', pg.locator('.card').count() == n_act + sum(1 for t in TRS if t['oculto'] and t['estado'] != 'Completado'))
    pg.click('#fOcultos')
    pg.focus('#q'); pg.keyboard.type('casa u', delay=40); pg.wait_for_timeout(400)
    check('búsqueda conserva el foco', pg.evaluate("document.activeElement.id") == 'q'); check('búsqueda filtra y cuenta «Mostrando X de Y»', 'Mostrando' in pg.inner_text('#contador'))
    pg.click('#btnLimpiar'); check('Limpiar filtros restablece', pg.input_value('#q') == '' and 'Mostrando' not in pg.inner_text('#contador'))
    pg.select_option('#fEstado', 'En pausa'); check('filtro por estado', all('En pausa' in c for c in pg.locator('.card .est').all_inner_texts()))
    pg.click('#btnLimpiar')
    check('«No reportado» en avance, sin 0 % inventado', 'No reportado' in pg.inner_text('main') and 'Avance: 0 %' not in pg.inner_text('main'))
    pg.locator('[data-fav]').first.click(); check('favorito marcado', pg.locator('[data-fav][aria-pressed=true]').count() == 1)
    pg.click('#tab-favoritos'); pg.wait_for_timeout(300); check('Favoritos muestra el marcado', pg.locator('.card').count() == 1, str(pg.locator('.card').count())+' '+pg.evaluate('location.hash')+' '+pg.inner_text('#contador'))
    check('favoritos persisten en localStorage', pg.evaluate("JSON.parse(localStorage.getItem('pvdu.fav')).length") == 1)
    pg.click('#tab-avisos'); pg.wait_for_selector('.aviso'); check('Avisos lista vencido/sin actualizar', pg.locator('.aviso').count() > 0)
    pg.click('#tab-activos'); pg.click('[data-open="viceministro-casa-u-espoch-40"]'); pg.wait_for_selector('.hist li'); check('detalle con historial completo', pg.locator('.hist li').count() == sum(1 for g in GE if g['tramite_id'] == 'viceministro-casa-u-espoch-40'))
    check('botones de editor presentes (rol editor)', pg.locator('#btnGest').count() == 1); pg.keyboard.press('Escape')
    pg.click('#fab'); pg.wait_for_selector('form [name=texto]'); pg.click('form button[type=submit]'); check('validación cliente: falta texto/trámite', pg.locator('.err[data-v]').count() >= 1)
    pg.fill('form [name=texto]', 'algo'); pg.on('dialog', lambda d: d.dismiss()); pg.keyboard.press('Escape'); check('formulario sucio pide confirmación y no se cierra al descartar', pg.locator('dialog[open]').count() == 1)
    pg.on('dialog', lambda d: d.accept())
    pg.screenshot(path='/home/claude/pkg/smoke-movil.png')
    pg.evaluate("document.querySelector('#dlg').close()"); pg.goto('http://127.0.0.1:8765/index.html#/activos'); pg.wait_for_selector('.card')
    pg.click('[data-open="xss"]'); pg.wait_for_selector('.hist, #detCuerpo .kv'); check('XSS escapado: no se ejecutó script ni onerror', pg.evaluate('window.__pwn') is None)
    check('sin errores de consola/CSP', not [e for e in errs if 'favicon' not in e], str(errs[:3]))
    css = pg.evaluate("[...document.querySelectorAll('button,select,input')].filter(e=>e.offsetParent&&e.getBoundingClientRect().height<40&&e.type!='checkbox'&&e.type!='hidden').length"); check('controles táctiles ≥ 40 px', css == 0, str(css))
    b.close()
srv.shutdown(); bad = [n for n, ok in res if not ok]; print(f'\n{len(res)-len(bad)}/{len(res)} comprobaciones OK'); sys.exit(1 if bad else 0)
