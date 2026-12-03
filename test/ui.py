import subprocess, os, time, sys, json
from playwright.sync_api import sync_playwright

env = dict(os.environ, WAIRUA_NO_BROWSER='1', WAIRUA_TEST_OPEN='/tmp/t/' + (sys.argv[1] if len(sys.argv) > 1 else 'demo360.mp4'), WAIRUA_TEST_SAVEDIR='/tmp/t/out')
os.makedirs('/tmp/t/out', exist_ok=True)
for f in os.listdir('/tmp/t/out'): os.remove('/tmp/t/out/' + f)
p = subprocess.Popen(['/tmp/wairua360-linux'], env=env, stdout=subprocess.PIPE, text=True)
url = p.stdout.readline().strip().split('?')[0]
print('URL', url)
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1600, 'height': 960})
    logs = []
    pg.on('console', lambda m: logs.append(m.type + ': ' + m.text))
    pg.on('pageerror', lambda e: logs.append('PAGEERROR: ' + str(e)))
    pg.goto(url)
    pg.wait_for_timeout(1500)
    pg.screenshot(path='/tmp/t/s0.png')
    pg.click('#bOpen')
    pg.wait_for_timeout(3500)
    pg.screenshot(path='/tmp/t/s1.png')
    print('DIAG:', pg.inner_text('#diag')[:900])
    print('KV:', pg.inner_text('#kv').replace('\n', ' | ')[:600])
    # inyectar
    pg.click('#bInject')
    pg.wait_for_timeout(3000)
    print('TOASTS:', pg.inner_text('#toasts'))
    print('LOG:', pg.inner_text('#log'))
    # vista plana + rejilla
    pg.click('#segMode button[data-m="2"]'); pg.click('#tGrid'); pg.wait_for_timeout(400)
    pg.screenshot(path='/tmp/t/s2.png')
    # taller: parche nadir + escala + ejecutar
    pg.click('#tabs button[data-t="shop"]')
    pg.check('#nOn', force=True)
    pg.select_option('#sRes', '3840x1920')
    pg.wait_for_timeout(300)
    pg.click('#bLookDown'); pg.wait_for_timeout(400)
    pg.screenshot(path='/tmp/t/s3.png')
    print('CMD:', pg.inner_text('#cmd'))
    pg.click('#bRun')
    for i in range(120):
        pg.wait_for_timeout(1000)
        t = pg.inner_text('#toasts')
        if 'Taller terminado' in t or 'falló' in t: break
    print('TOASTS2:', pg.inner_text('#toasts'))
    pg.screenshot(path='/tmp/t/s4.png')
    print('\n'.join(l for l in logs if 'error' in l.lower() or 'PAGEERROR' in l)[:2000])
    b.close()
p.kill()
print('OUT FILES', os.listdir('/tmp/t/out'))
