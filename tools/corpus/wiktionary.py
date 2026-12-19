"""Step 1 of the corpus pipeline (docs/CORPORA.md §5): compact German lexicon from Wiktionary.

Reads two wiktextract dumps (kaikki.org, both git-ignored under tools/sources/):

  tools/sources/dewiktionary/de-extract.jsonl.gz      German Wiktionary (de.wiktionary.org)
      https://kaikki.org/dictionary/downloads/de/de-extract.jsonl.gz
  tools/sources/enwiktionary/kaikki-German.jsonl.gz   English Wiktionary, German entries
      https://kaikki.org/dictionary/German/kaikki.org-dictionary-German.jsonl.gz

Writes tools/sources/lexicon.json.gz: {word: [entry, ...]} where an entry is

  {"src": "de"|"en", "pos": our POS or "", "kind": "lemma"|"form"|"name"|"abbrev"|"other",
   "title": Wiktionary heading, "gender": "der"|"die"|"das"|"", "plural": str,
   "prt": Präteritum (3rd sg), "prf": Perfekt ("hat/ist" + Partizip II),
   "uk": [[sense_index, [words]]], "en": [[sense_index, [words]]]}

Nothing is translated or guessed here: every value is copied from the dump
(Ukrainian stress marks are removed, that is all). Wiktionary text is CC BY-SA 4.0.

Usage: python -X utf8 tools/corpus/wiktionary.py
"""
import collections
import gzip
import json
import os
import re
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, 'tools', 'sources')
DE = os.path.join(SRC, 'dewiktionary', 'de-extract.jsonl.gz')
EN = os.path.join(SRC, 'enwiktionary', 'kaikki-German.jsonl.gz')
OUT = os.path.join(SRC, 'lexicon.json.gz')

POS = {'noun': 'Substantiv', 'verb': 'Verb', 'adj': 'Adjektiv', 'adv': 'Adverb', 'prep': 'Präposition',
       'postp': 'Präposition', 'conj': 'Konjunktion', 'pron': 'Pronomen', 'num': 'Numerale',
       'intj': 'Interjektion', 'det': 'Artikel', 'article': 'Artikel', 'particle': 'Partikel',
       'phrase': 'Wendung', 'prep_phrase': 'Wendung'}
GENDER = {'masculine': 'der', 'feminine': 'die', 'neuter': 'das'}
FORM_TITLES = {'Deklinierte Form', 'Konjugierte Form', 'Dekliniertes Gerundivum', 'Partizip II', 'Partizip I',
               'Erweiterter Infinitiv', 'Komparativ', 'Superlativ', 'Alte Schreibweise'}


def clean(s):
    """Remove the combining acute accent used as a stress mark in Ukrainian entries."""
    s = unicodedata.normalize('NFD', s).replace('\u0301', '')
    return unicodedata.normalize('NFC', s).strip()


def trans(d, lang):
    by = collections.OrderedDict()
    for t in d.get('translations', []):
        if t.get('lang_code') != lang or not t.get('word'):
            continue
        w = clean(t['word'])
        if not w or len(w) > 80:
            continue
        si = t.get('sense_index') or ''
        lst = by.setdefault(si, [])
        if w not in lst:
            lst.append(w)
    return [[k, v] for k, v in by.items()]


def kind_de(d):
    title = d.get('pos_title') or ''
    if 'form-of' in d.get('tags', []) or title in FORM_TITLES:
        return 'form'
    if d.get('pos') == 'name':
        return 'name'
    if d.get('pos') == 'abbrev':
        return 'abbrev'
    if d.get('pos') in POS:
        return 'lemma'
    return 'other'


def forms_de(d):
    plural, prt, part2, aux = '', '', '', ''
    for f in d.get('forms', []):
        tags = f.get('tags') or []
        form = f.get('form') or ''
        if not form:
            continue
        if not plural and tags == ['nominative', 'plural']:
            plural = form
        elif not prt and tags == ['past'] and ' ' not in form:
            prt = form
        elif not part2 and 'participle-2' in tags:
            part2 = form
        elif not aux and 'auxiliary' in tags:
            aux = form
    prf = ''
    if part2 and aux in ('haben', 'sein'):
        prf = ('hat ' if aux == 'haben' else 'ist ') + part2
    return plural, prt, prf


def read_de(lex):
    with gzip.open(DE, 'rt', encoding='utf-8') as fh:
        for line in fh:
            if '"lang_code": "de"' not in line:
                continue
            d = json.loads(line)
            if d.get('lang_code') != 'de':
                continue
            k = kind_de(d)
            e = {'src': 'de', 'pos': POS.get(d.get('pos'), ''), 'kind': k, 'title': d.get('pos_title') or ''}
            if k == 'lemma':
                g = [GENDER[t] for t in d.get('tags', []) if t in GENDER]
                e['gender'] = g[0] if len(g) == 1 else ''
                e['plural'], e['prt'], e['prf'] = forms_de(d)
                e['uk'] = trans(d, 'uk')
                e['en'] = trans(d, 'en')
            lex.setdefault(d['word'], []).append(e)


def read_en(lex):
    with gzip.open(EN, 'rt', encoding='utf-8') as fh:
        for line in fh:
            d = json.loads(line)
            word, pos = d.get('word'), d.get('pos')
            if not word:
                continue
            senses = d.get('senses', [])
            lemma_senses = [s for s in senses if 'form-of' not in s.get('tags', [])
                            and 'alt-of' not in s.get('tags', []) and s.get('glosses')]
            if pos == 'name':
                kind = 'name'
            elif pos in ('abbrev', 'contraction'):
                kind = 'abbrev'
            elif not lemma_senses:
                kind = 'form'
            elif pos in POS:
                kind = 'lemma'
            else:
                kind = 'other'
            e = {'src': 'en', 'pos': POS.get(pos, ''), 'kind': kind, 'title': pos or ''}
            if kind == 'lemma':
                glosses = []
                for i, s in enumerate(lemma_senses[:6], 1):
                    g = clean(s['glosses'][-1])
                    g = re.sub(r'\s+', ' ', g)
                    if g and len(g) <= 120:
                        glosses.append([str(i), [g]])
                e['en'] = glosses
            lex.setdefault(word, []).append(e)


def main():
    lex = {}
    read_de(lex)
    n_de = len(lex)
    read_en(lex)
    with gzip.open(OUT, 'wt', encoding='utf-8') as fh:
        json.dump(lex, fh, ensure_ascii=False, separators=(',', ':'))
    kinds = collections.Counter((e['src'], e['kind']) for v in lex.values() for e in v)
    print(f'words: {len(lex)} (after de: {n_de}); entries by source/kind: {dict(kinds)}')
    print(f'written {OUT}')


if __name__ == '__main__':
    main()
