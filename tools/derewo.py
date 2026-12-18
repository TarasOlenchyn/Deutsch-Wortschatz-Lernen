"""Додає до data/words.json частотний ранг за списком DeReWo (IDS Mannheim)
і формує data/candidates.json — частотні слова, яких немає в словнику.

DeReWo: Korpusbasierte Wortgrundformenliste DeReWo, v-ww-bll-320000g-2012-12-31-1.0,
© Institut für Deutsche Sprache, Mannheim, 2013. Ліцензія CC BY-NC 3.0.
https://www.ids-mannheim.de/digspra/kl/projekte/methoden/derewo/

Використання (після tools/convert.py):
    python tools/derewo.py derewo-v-ww-bll-320000g-2012-12-31-1.0.txt
Файл .txt — з архіву derewo-v-ww-bll-320000g-2012-12-31-1.0.zip (кодування latin-1).
"""
import csv
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
POS = {'Artikel': 'DET', 'Pronomen': 'PRON', 'Verb': 'V', 'Präposition': 'PREP', 'Konjunktion': 'CONJ',
       'Adverb': 'ADV', 'Numerale': 'NUM', 'Adjektiv': 'ADJ', 'Substantiv': 'NN'}


def load_derewo(path):
    raw = open(path, 'rb').read()
    try:
        text = raw.decode('utf-8')
    except UnicodeDecodeError:
        text = raw.decode('latin-1')
    entries = {}
    rank = 0
    for line in text.splitlines():
        if not line or line.startswith('#'):
            continue
        rank += 1
        parts = line.split(' ')
        lemma, cls = parts[0], int(parts[1])
        pos = parts[2] if len(parts) > 2 else ''
        for k in lemma.split(','):
            k = re.sub(r'\(.*?\)', '', k).strip()
            if k:
                entries.setdefault(k, []).append((rank, cls, pos))
    return entries


def keys(word):
    out = []
    for part in word.split(','):
        s = re.sub(r'\(sich\)\s*', '', part).strip()
        s = re.sub(r'^sich\s+', '', s)
        for x in (s, re.sub(r'\(.*?\)', '', s).strip(), s.replace('(', '').replace(')', '').strip()):
            if x and x not in out:
                out.append(x)
    return out


def lookup(entries, word, wtype):
    best = None
    for k in keys(word):
        cand = entries.get(k) or entries.get(k.lower()) or entries.get(k[:1].upper() + k[1:])
        if not cand:
            continue
        p = POS.get(wtype, '')
        pick = [e for e in cand if e[2] == p] or [e for e in cand if not e[2]] or cand
        e = min(pick)
        if best is None or e[0] < best[0]:
            best = e
    return best


def freq_from_class(cls):
    # так само, як «Häufigkeit (1–5)» у Google-таблиці
    if cls <= 8: return 5
    if cls <= 11: return 4
    if cls <= 14: return 3
    if cls <= 17: return 2
    return 1


def main(derewo_path):
    entries = load_derewo(derewo_path)
    wpath = os.path.join(ROOT, 'data', 'words.json')
    data = json.load(open(wpath, encoding='utf-8'))
    fields = [f for f in data['fields'] if f not in ('fr', 'fk')]
    idx = {f: i for i, f in enumerate(data['fields'])}
    rows, hit = [], 0
    for r in data['rows']:
        base = [r[idx[f]] for f in fields]
        e = lookup(entries, r[idx['w']], r[idx['t']])
        if e:
            hit += 1
        rows.append(base + ([e[0], e[1]] if e else [0, 0]))
    data = {'fields': fields + ['fr', 'fk'], 'rows': rows}
    json.dump(data, open(wpath, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(f'Ранг DeReWo знайдено для {hit} з {len(rows)} слів')

    cpath = os.path.join(ROOT, 'tools', 'candidates.tsv')
    cands = []
    with open(cpath, encoding='utf-8') as f:
        for c in csv.DictReader(f, delimiter='\t'):
            e = lookup(entries, c['w'], c['t'])
            if not e:
                print('немає в DeReWo:', c['w'])
                continue
            cands.append({
                'w': c['w'], 'a': c['a'] or '', 'p': c['p'] or '', 't': c['t'], 'l': c['l'],
                'h': freq_from_class(e[1]), 'uk': c['uk'], 'en': c['en'],
                'prt': c.get('prt') or '', 'prf': c.get('prf') or '', 'fr': e[0], 'fk': e[1],
            })
    cands.sort(key=lambda x: x['fr'])
    json.dump(cands, open(os.path.join(ROOT, 'data', 'candidates.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, separators=(',', ':'))
    print(f'Кандидатів: {len(cands)}')


if __name__ == '__main__':
    main(sys.argv[1])
