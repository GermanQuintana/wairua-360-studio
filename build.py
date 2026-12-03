#!/usr/bin/env python3
"""Ensambla web/index.html (un único archivo) y compila el .exe."""
import pathlib, subprocess, sys, os
R = pathlib.Path(__file__).parent
src = R / 'src'
html = (src / 'index.html').read_text(encoding='utf-8')
html = html.replace('/*__CSS__*/', (src / 'style.css').read_text(encoding='utf-8'))
html = html.replace('/*__CORE__*/', (src / 'core.js').read_text(encoding='utf-8'))
html = html.replace('/*__APP__*/', (src / 'app.js').read_text(encoding='utf-8'))
html = html.replace('/*__INTRO__*/', (src / 'intro.js').read_text(encoding='utf-8'))
import base64
def durl(f):
    mime = 'image/webp' if f.endswith('.webp') else 'image/png'
    return 'data:' + mime + ';base64,' + base64.b64encode((R / 'assets' / f).read_bytes()).decode()
for k, f in [('__LOGO_FULL__', 'logo_full.png'), ('__LOGO_DARK__', 'logo_full_dark.png'), ('__LOGO_MARK__', 'logo_mark.png'), ('__ICON__', 'icon256.png'), ('__PENG_SELFIE__', 'peng_selfie.webp'), ('__PENG_KNEEL__', 'peng_kneel.webp'), ('__LOGO_TEXT__', 'logo_text_white.png')]:
    html = html.replace(k, durl(f))
out = R / 'app' / 'web'
out.mkdir(parents=True, exist_ok=True)
(out / 'index.html').write_text(html, encoding='utf-8')
dist = R / 'dist'; dist.mkdir(exist_ok=True)
(dist / 'WAIRUA 360 Studio (navegador).html').write_text(html, encoding='utf-8')
print('index.html', len(html), 'bytes')
if '--exe' in sys.argv:
    env = dict(os.environ, GOOS='windows', GOARCH='amd64', CGO_ENABLED='0', GOFLAGS='-mod=mod')
    subprocess.check_call(['go', 'build', '-trimpath', '-ldflags', '-s -w -H=windowsgui', '-o', str(dist / 'WAIRUA 360 Studio.exe'), '.'], cwd=R / 'app', env=env)
    subprocess.check_call(['node', str(R / 'tools_icon.mjs'), str(dist / 'WAIRUA 360 Studio.exe'), str(R / 'assets' / 'icon.ico')])
    print('exe OK', (dist / 'WAIRUA 360 Studio.exe').stat().st_size)
if '--linux' in sys.argv:
    subprocess.check_call(['go', 'build', '-o', '/tmp/wairua360-linux', '.'], cwd=R / 'app')
