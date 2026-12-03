import subprocess, os, sys
from playwright.sync_api import sync_playwright
env = dict(os.environ, WAIRUA_NO_BROWSER='1', WAIRUA_TEST_OPEN='/tmp/t/demo360.mp4', WAIRUA_TEST_SAVEDIR='/tmp/t/out')
os.makedirs('/tmp/t/out', exist_ok=True)
for f in os.listdir('/tmp/t/out'): os.remove('/tmp/t/out/' + f)
p = subprocess.Popen(['/tmp/wairua360-linux'], env=env, stdout=subprocess.PIPE, text=True)
url = p.stdout.readline().strip().split('?')[0]
def wait_toast(pg, n=180):
    for i in range(n):
        pg.wait_for_timeout(1000); t = pg.inner_text('#toasts')
        if 'Taller terminado' in t or 'falló' in t: return t
    return pg.inner_text('#toasts')
with sync_playwright() as pw:
    b = pw.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    pg = b.new_page(viewport={'width': 1600, 'height': 960})
    logs = []; pg.on('console', lambda m: logs.append(m.type + ': ' + m.text)); pg.on('pageerror', lambda e: logs.append('PAGEERROR ' + str(e)))
    pg.goto(url); pg.wait_for_timeout(1500)
    pg.screenshot(path='/tmp/t/n0.png')
    pg.click('#bOpen'); pg.wait_for_timeout(3000)
    pg.click('#tabs button[data-t="shop"]')
    pg.click('#tabShop .chip[data-h="270"]'); pg.wait_for_timeout(500)
    pg.check('#nOn', force=True); pg.wait_for_timeout(300)
    # mirar hacia atrás
    pg.evaluate("()=>{}")
    pg.click('#segMode button[data-m="2"]'); pg.wait_for_timeout(600)
    pg.screenshot(path='/tmp/t/n1.png')
    print('CMD1', pg.inner_text('#cmd'))
    pg.click('#bRun'); print('T1', wait_toast(pg)[:200])
    pg.click('#mBgs .chip[data-b="logos"]'); pg.click('#mModes .chip[data-m="crop"]'); pg.fill('#tIn','0'); pg.wait_for_timeout(400)
    pg.click('#segMode button[data-m="0"]'); pg.mouse.move(800,450); pg.mouse.down(); pg.mouse.move(400,450, steps=8); pg.mouse.up(); pg.wait_for_timeout(500)
    pg.screenshot(path='/tmp/t/n2.png')
    print('CMD2', pg.inner_text('#cmd'))
    pg.evaluate("document.querySelectorAll('.toast').forEach(t=>t.remove())")
    pg.click('#bRun'); print('T2', wait_toast(pg)[:200])
    pg.click('#mModes .chip[data-m="fill"]'); pg.click('#mBgs .chip[data-b="logos"]'); pg.wait_for_timeout(500)
    pg.screenshot(path='/tmp/t/n3.png')
    print('\n'.join(l for l in logs if 'rror' in l)[:1500])
    b.close()
p.kill(); print(os.listdir('/tmp/t/out'))
