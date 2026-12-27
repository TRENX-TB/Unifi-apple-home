#!/usr/bin/env python3
"""Build the web page from the iOS 27 kit's template and this app's own parts.

    python3 web-src/build.py                      writes public/index.html
    python3 web-src/build.py --demo preview.html  the same page on demo data, for opening straight from a file

The kit (template.html) is used as it is: its <head>, its styles, its engine down to YOUR APP, its tab bar and its Appearance
card. Only the storage prefix, the names, the tabs and the Theme row are this app's, and haptics are left out. Nothing to install."""
import json, pathlib, re, sys

here = pathlib.Path(__file__).resolve().parent
src = here / 'src'
kit = (here / 'template.html').read_text()


def swap(text, old, new):
    assert text.count(old) == 1, f'the kit has changed: expected once, found {text.count(old)} times: {old[:90]!r}'
    return text.replace(old, new)


head, rest = kit.split('<style>\n', 1)
css, rest = rest.split('\n</style>', 1)
engine = rest[rest.rindex("<script>\n'use strict';") + 9:]
engine = engine[:engine.index('/* ============================== YOUR APP')]

# no haptics in this app: the kit's row, its hidden switch and everything that made a tick are left out
css = swap(css, re.search(r'/\* Hidden haptic switch.*?\n#haptic \{.*?\}\n', css, re.S).group(0), '')
engine = swap(engine, re.search(r"let hapticsOn = .*?hapticInput\.addEventListener\('click'.*?\n", engine, re.S).group(0), '')
engine = swap(engine, re.search(r'function toggleHaptics\(\) \{.*?\n\}\n', engine, re.S).group(0), '')
for old in ("  haptic: () => haptic(),\n", "    setSwitchId('sw-haptics', hapticsOn);\n", " hapticsOn = true; setSwitchId('sw-haptics', true);"):
    engine = swap(engine, old, '')
engine = re.sub(r'if \((?:[^()]|\([^()]*\))*\) haptic\(\);', '', engine)
engine = re.sub(r' ?\bhaptic\(\);', '', engine).replace('HAPTICS & TOAST', 'TOAST')

head = swap(head, "var LG_KEY = 'lg_';", "var LG_KEY = 'dbh_';")
head = swap(head, '<meta name="apple-mobile-web-app-title" content="My App">', '<meta name="apple-mobile-web-app-title" content="Doorbell HK">')
demo = '--demo' in sys.argv
links = '' if demo else '\n<link rel="manifest" href="/manifest.webmanifest">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">\n<link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png">'
head = swap(head, '<title>My App</title>', '<title>Doorbell HomeKit</title>' + links)

# the kit's tab bar with this app's tabs
tabs = [('home', 'doorbell', 'Doorbell'), ('cams', 'camera', 'Cameras'), ('debug', 'bug', 'Debug'), ('settings', 'gear', 'Settings')]
badge = lambda t: f'<span class="badge hidden" id="badge-{t}"></span>' if t == 'cams' else ''          # the kit's orange dot, for cameras that aren't in Apple Home yet
nav = re.search(r'<nav id="tabbar-wrap">.*?</nav>', kit, re.S).group(0)
row = '<div id="tab-row" role="tablist">\n' + '\n'.join(f'      <button id="tab-btn-{t}" role="tab" class="tab" data-tab="{t}"><span data-icon="{i}"></span><span class="tab-label">{n}</span>{badge(t)}</button>' for t, i, n in tabs) + '\n    </div>'
nav = re.sub(r'<div id="tab-row" role="tablist">.*?</div>', lambda m: row, nav, flags=re.S)

# the kit's Appearance card; Dark Mode becomes Theme, with Colourful as the third
a = kit.index('<!-- APPEARANCE'); a = kit.index('<div>', a)
z = kit.index('<span id="reset-label"', a); z = kit.index('</div>\n        </div>', z) + len('</div>\n        </div>')
look = kit[a:z]
dark = re.search(r'            <button class="row" onclick="toggleTheme\(\)".*?</button>\n', look, re.S).group(0)
theme = '''            <div class="row block" data-kw="dark light mode colour color colourful colorful">
              <span class="row-lead"><span class="tile" style="--t:#545458"><span data-icon="moon"></span></span><span class="row-label">Theme</span></span>
              <div id="seg-theme" class="seg" style="--n:3"><span class="seg-thumb"></span><button data-v="light">Light</button><button data-v="dark">Dark</button><button data-v="colourful">Colourful</button></div>
            </div>
            <div id="row-ctone" class="row block hidden" data-kw="dark light mode color theme">
              <span class="row-lead"><span class="tile" style="--t:#2f7cf6"><span data-icon="palette"></span></span><span class="row-label">Colourful Style</span></span>
              <div id="seg-ctone" class="seg" style="--n:2"><span class="seg-thumb"></span><button data-v="light">Light</button><button data-v="dark">Dark</button></div>
            </div>
'''
look = swap(look, dark, theme)

look = swap(look, re.search(r'            <button class="row" onclick="toggleHaptics\(\)".*?</button>\n', look, re.S).group(0), '')

body = swap(swap((src / 'body.html').read_text(), '/*__TABBAR__*/', nav), '/*__APPEARANCE__*/', look)
read = lambda name: (src / name).read_text()
css += '\n\n' + read('app.css') + '\n' + read('setup.css')
package = json.loads((here.parent / 'package.json').read_text())
repo = re.search(r'github\.com/([\w.-]+/[\w.-]+?)(\.git)?$', package['repository']['url']).group(1)
script = engine + read('demo.js') + '\n' + read('app.js') + '\n' + ''.join(read(f) + '\n' for f in (['preview.js'] if demo else []) + ['settings-extras.js', 'wizard.js', 'setup-steps.js'])
script = script.replace('__VERSION__', package['version'])
body = body.replace('__REPO__', repo)
html = f'{head}<style>\n{css}</style>\n</head>\n<body>\n{body}<script>\n{script}</script>\n</body>\n</html>\n'
assert not re.search(r'haptic(?!s\', \'blur2)|navigator\.vibrate', html, re.I), 'something still wants to tick'            # only the key that Reset Appearance clears may be left
out = pathlib.Path(sys.argv[sys.argv.index('--demo') + 1]) if demo else here.parent / 'public' / 'index.html'
out.write_text(html); print('wrote', out, len(html), 'bytes')
