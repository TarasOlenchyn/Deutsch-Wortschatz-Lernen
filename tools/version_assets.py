"""Version every JS module of the app with one number (run after any asset change).

Why: only js/main.js used to carry ?v=N. Its imports (js/core/i18n.js, js/data/lists.js, ...)
were plain URLs, so right after a deploy a browser without an active service worker could
run the new main.js with module files up to 10 minutes old from its HTTP cache (GitHub
Pages sends max-age=600): raw i18n keys and "x is not a function" (session 13 go-live).

What it does, from one number N:
* index.html: the import map gets one entry per module, "./js/a/b.js": "./js/a/b.js?v=N".
  Relative imports resolve to the plain URL first and the import map then sends them to the
  versioned one, so every module is fetched once, under the same URL, with the same N, and
  no import statement has to change. The entry script becomes js/main.js?v=N.
* sw.js: CACHE = 'wortschatz-v<old + 1>' and the pre-cached module list uses the same URLs
  (admin pages stay out of the pre-cache, as before).

Usage:  python tools/version_assets.py          (N = current js/main.js?v= + 1)
        python tools/version_assets.py 25       (N = 25)
        python tools/version_assets.py --check  (exit 1 if a module is missing from the map)
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INDEX = ROOT / 'index.html'
SW = ROOT / 'sw.js'
MODULE_DIRS = ['js', 'supabase/functions/_shared']
CLASSIC = {'js/forms.js', 'js/config.example.js'}      # not ES modules of the app
NOT_PRECACHED = ('js/admin/', 'js/views/leaderboard.js')  # need the network anyway


def modules():
    out = []
    for d in MODULE_DIRS:
        for p in sorted((ROOT / d).rglob('*.js')):
            rel = p.relative_to(ROOT).as_posix()
            if rel not in CLASSIC:
                out.append(rel)
    return out


def read(p):
    return p.read_text(encoding='utf-8')


def write(p, s):
    p.write_bytes(s.encode('utf-8'))


def main():
    args = sys.argv[1:]
    html = read(INDEX)
    m = re.search(r'<script type="importmap">\s*(\{.*?\})\s*</script>', html, re.S)
    if not m:
        sys.exit('index.html: import map not found')
    imap = json.loads(m.group(1))
    mods = modules()

    if args[:1] == ['--check']:
        missing = [f for f in mods if './' + f not in imap['imports'] and f != 'js/main.js']
        if missing:
            print('not in the import map:', ', '.join(missing))
            sys.exit(1)
        print('import map: all', len(mods), 'modules versioned')
        return

    cur = int(re.search(r'js/main\.js\?v=(\d+)', html).group(1))
    n = int(args[0]) if args else cur + 1
    bare = {k: v for k, v in imap['imports'].items() if not k.startswith('./')}
    imports = dict(bare)
    for f in mods:
        if f != 'js/main.js':
            imports['./' + f] = f'./{f}?v={n}'
    block = json.dumps({'imports': imports}, indent=2, ensure_ascii=False)
    block = '\n'.join('  ' + line for line in block.split('\n'))
    html = html[:m.start()] + '<script type="importmap">\n' + block + '\n  </script>' + html[m.end():]
    html = re.sub(r'js/main\.js\?v=\d+', f'js/main.js?v={n}', html)
    write(INDEX, html)

    sw = read(SW)
    cm = re.search(r"const CACHE = 'wortschatz-v(\d+)';", sw)
    sw = sw.replace(cm.group(0), f"const CACHE = 'wortschatz-v{int(cm.group(1)) + 1}';")
    sm = re.search(r'const SHELL = \[\n(.*?)\n\];', sw, re.S)
    entries = re.findall(r"'([^']+)'", sm.group(1))
    keep = [e for e in entries if not re.match(r'(js|supabase)/.*\.js(\?v=\d+)?$', e) or e.startswith('js/forms.js')]
    pre = [f'{f}?v={n}' for f in mods if not f.startswith(NOT_PRECACHED)]
    items = keep[:3] + pre + keep[3:]  # './', 'index.html', css first; data, i18n, icons last
    lines, line = [], ' '
    for it in items:
        piece = f" '{it}',"
        if len(line) + len(piece) > 110:
            lines.append(line)
            line = ' '
        line += piece
    lines.append(line)
    sw = sw[:sm.start()] + 'const SHELL = [\n' + '\n'.join(lines) + '\n];' + sw[sm.end():]
    write(SW, sw)
    print(f'modules: {len(mods)} at ?v={n}; sw.js CACHE wortschatz-v{int(cm.group(1)) + 1}; pre-cached {len(pre)} modules')


if __name__ == '__main__':
    main()
