"""Fill frequency-rank gaps from DeReWo (docs/CORPORA.md §3).

Writes two files (both committed, both reviewed later in Admin → Vocabulary):

  data/derived_ranks.tsv      ranks for words of data/words.json that have no DeReWo rank,
                              derived by the approved rules; imported with
                              rank_source = 'derived' and 'rank' in unverified_fields.
  data/missing_top15000.tsv   DeReWo lemmas with rank <= 15000 that are not in the base,
                              after excluding abbreviations, inflected forms and corpus
                              artifacts. Imported as status = 'proposed' (admin queue).
                              Translations are never invented: uk/en are taken only from
                              tools/candidates.tsv; everything else stays empty and is
                              flagged in unverified_fields.

A third file, tools/derewo/report.txt (git-ignored), lists every exclusion with its reason.

DeReWo: Korpusbasierte Wortgrundformenliste DeReWo, v-ww-bll-320000g-2012-12-31-1.0,
(c) Institut für Deutsche Sprache, Mannheim, 2013. Licence CC BY-NC 3.0. See docs/DATA_SOURCES.md.

Usage:
    python tools/derewo_gaps.py tools/derewo/derewo-v-ww-bll-320000g-2012-12-31-1.0.txt
"""
import csv
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOP = 15000

DEREWO_POS = {'ADJ': 'Adjektiv', 'ADV': 'Adverb', 'V': 'Verb', 'PREP': 'Präposition', 'NN': 'Substantiv',
              'CONJ': 'Konjunktion', 'PRON': 'Pronomen', 'NUM': 'Numerale', 'DET': 'Artikel'}

# Rule d (CORPORA.md §3): pronoun forms → the DeReWo lemma they belong to (grammar, not guesses).
PRONOUN_FORMS = {
    'deren': ('der,die,das', 'PRON'), 'dessen': ('der,die,das', 'PRON'), 'denen': ('der,die,das', 'PRON'),
    'wem': ('wer', ''), 'ein paar': ('paar', 'PRON'),
}

POS_DEREWO = {v: k for k, v in DEREWO_POS.items()}

# Preposition + article contractions are inflected forms, not lemmas.
CONTRACTIONS = {'am', 'ans', 'aufs', 'beim', 'durchs', 'fürs', 'hinterm', 'hinters', 'im', 'ins', 'übers',
                'überm', 'ums', 'unterm', 'unters', 'vom', 'vors', 'vorm', 'zum', 'zur'}

# Pages of the Wikipedia part of the corpus, not words of the language.
ARTIFACTS = {'Weblink', 'Einzelnachweis', 'Infobox', 'Navigationsleiste', 'Begriffsklärung',
             'Personendatum', 'Sortierung', 'link', 'Wikipedia', 'Diskussionsseite', 'Lemma'}


def read_derewo(path):
    raw = open(path, 'rb').read()
    try:
        text = raw.decode('utf-8')
    except UnicodeDecodeError:
        text = raw.decode('latin-1')
    entries, rank = [], 0
    for line in text.splitlines():
        if not line or line.startswith('#'):
            continue
        rank += 1
        parts = line.split(' ')
        entries.append({'rank': rank, 'lemma': parts[0], 'cls': int(parts[1]),
                        'pos': parts[2] if len(parts) > 2 else ''})
    return entries


def forms(lemma):
    """All spellings a DeReWo entry stands for: 'jede(r,s)' → jede, jeder, jedes;
    'kein(e,er,es)' → kein, keine, keiner, keines; 'der/die/dasselbe' → derselbe, dieselbe, dasselbe."""
    if '/' in lemma:
        parts = lemma.split('/')
        last = parts[-1]
        if all(p in ('der', 'die', 'das') for p in parts[:-1]) and last[:3] in ('der', 'die', 'das'):
            suffix = last[3:]
            return [p + suffix for p in parts[:-1]] + [last]
        return parts
    out = []
    for part in re.split(r',(?![^()]*\))', lemma):
        m = re.fullmatch(r'(.*?)\(([^)]*)\)(.*)', part)
        if m:
            a, b, c = m.groups()
            out.append(a + c)
            out.extend(a + s + c for s in b.split(','))
        else:
            out.append(part)
    return [f for f in out if f]


def word_keys(word):
    """Spellings of a base word (same rules as the old tools/derewo.py)."""
    out = []
    for part in word.split(','):
        s = re.sub(r'\(sich\)\s*', '', part).strip()
        s = re.sub(r'^sich\s+', '', s)
        for x in (s, re.sub(r'\(.*?\)', '', s).strip(), s.replace('(', '').replace(')', '').strip()):
            if x and x not in out:
                out.append(x)
    return out


def load_words():
    data = json.load(open(os.path.join(ROOT, 'data', 'words.json'), encoding='utf-8'))
    f = data['fields']
    return [dict(zip(f, r)) for r in data['rows']]


def load_candidates():
    path = os.path.join(ROOT, 'tools', 'candidates.tsv')
    with open(path, encoding='utf-8') as fh:
        return {c['w']: c for c in csv.DictReader(fh, delimiter='\t')}


def derive_ranks(words, entries, by_form, by_lemma):
    """Rules a–d of CORPORA.md §3 for words without a rank. Returns (rows, left_unranked)."""
    base_keys = {k for w in words for k in word_keys(w['w'])}
    rows, left = [], []
    for w in words:
        if w['fr']:
            continue
        lemma, hit, rule = w['w'], None, ''
        if lemma in PRONOUN_FORMS:
            name, pos = PRONOUN_FORMS[lemma]
            cand = [e for e in by_lemma.get(name, []) if not pos or e['pos'] == pos]
            if cand:
                hit, rule = min(cand, key=lambda e: e['rank']), 'pronoun form'
        if not hit:
            keys = [k for k in word_keys(lemma) if ' ' not in k and not k.endswith('-') and not k.startswith('-')]
            cand = [e for k in keys for e in by_form.get(k, [])]
            if len(keys) > 1:
                # Base lemma of a multi-form entry: 'weiterer, weitere, weiteres' → 'weiter'
                # (only an untagged DeReWo entry or one with the same POS counts as unambiguous).
                stem = os.path.commonprefix(keys)
                want = POS_DEREWO.get(w['t'], '')
                for st in {stem, stem[:-1] if stem.endswith('e') else stem}:
                    if len(st) >= 3:
                        cand += [e for e in by_lemma.get(st, []) if e['pos'] in ('', want)]
            if cand:
                hit = min(cand, key=lambda e: e['rank'])
                rule = 'multi-form entry' if (',' in lemma or '/' in lemma) else 'listed form of a DeReWo lemma'
        if not hit and w['t'] == 'Numerale' and lemma.endswith('e') and ' ' not in lemma:
            stem = lemma[:-1]
            # Ordinal 'zweite' → DeReWo 'zweit'; skipped when the stem is itself a base word ('acht').
            cand = by_lemma.get(stem, [])
            if cand and stem not in base_keys:
                hit, rule = min(cand, key=lambda e: e['rank']), 'ordinal stem'
        if hit:
            rows.append({'id': w['n'], 'lemma': lemma, 'pos': w['t'], 'freq_rank': hit['rank'],
                         'freq_class': hit['cls'], 'derewo_lemma': hit['lemma'], 'derewo_pos': hit['pos'],
                         'rule': rule})
        else:
            left.append(w)
    return rows, left


def missing_lemmas(words, entries, cands):
    base_keys = {k for w in words for k in word_keys(w['w'])}
    base_lower = {k.lower() for k in base_keys}
    participles = set()
    verbs = set()
    for w in words:
        if w['t'] == 'Verb':
            verbs.update(word_keys(w['w']))
            if w['prf']:
                participles.add(w['prf'].split()[-1].strip(' ,;'))
    seen, keep, excluded = set(), [], []
    for e in entries:
        if e['rank'] > TOP:
            break
        fs = forms(e['lemma'])
        if any(f in base_keys for f in fs) or any(f + 'e' in base_keys for f in fs):
            continue  # present (also stem forms: 'dritt' ~ 'dritte')
        lemma = e['lemma']
        reason = ''
        if re.search(r'[A-ZÄÖÜ]{2}|\d|\.', lemma):
            reason = 'abbreviation'
        elif lemma in CONTRACTIONS:
            reason = 'contraction (preposition + article)'
        elif lemma in ARTIFACTS:
            reason = 'corpus artifact'
        elif e['pos'] == 'VRZ':
            reason = 'verb particle (VRZ)'
        elif lemma[:1].isupper() and lemma.lower() in base_lower:
            reason = 'capitalised form of a base word'
        elif lemma in participles:
            reason = 'Partizip II of a base verb'
        elif lemma.endswith('end') and lemma[:-1] in verbs:
            reason = 'Partizip I of a base verb'
        elif lemma in seen:
            reason = 'second DeReWo entry of the same lemma'
        if reason:
            excluded.append((e, reason))
            continue
        seen.add(lemma)
        c = cands.get(lemma)
        if c:
            row = {'freq_rank': e['rank'], 'freq_class': e['cls'], 'lemma': lemma, 'pos': c['t'],
                   'article': c['a'], 'plural': c['p'], 'level': c['l'], 'uk': c['uk'], 'en': c['en'],
                   'praeteritum': c.get('prt', ''), 'perfekt': c.get('prf', ''),
                   'confidence': 'medium', 'source': 'tools/candidates.tsv', 'derewo_pos': e['pos']}
        else:
            pos = DEREWO_POS.get(e['pos'], '')
            if not pos and lemma[:1].isupper():
                pos = 'Substantiv'  # capitalised lemma: common or proper noun, to be checked
            row = {'freq_rank': e['rank'], 'freq_class': e['cls'], 'lemma': lemma, 'pos': pos,
                   'article': '', 'plural': '', 'level': '', 'uk': '', 'en': '',
                   'praeteritum': '', 'perfekt': '',
                   'confidence': 'none', 'source': 'derewo', 'derewo_pos': e['pos']}
        keep.append(row)
    return keep, excluded


def write_tsv(path, rows, cols):
    with open(path, 'w', encoding='utf-8', newline='') as fh:
        wr = csv.DictWriter(fh, fieldnames=cols, delimiter='\t', lineterminator='\n', extrasaction='ignore')
        wr.writeheader()
        wr.writerows(rows)


def main(path):
    entries = read_derewo(path)
    by_form, by_lemma = {}, {}
    for e in entries:
        by_lemma.setdefault(e['lemma'], []).append(e)
        for f in forms(e['lemma']):
            by_form.setdefault(f, []).append(e)
    words = load_words()
    cands = load_candidates()

    derived, left = derive_ranks(words, entries, by_form, by_lemma)
    write_tsv(os.path.join(ROOT, 'data', 'derived_ranks.tsv'), derived,
              ['id', 'lemma', 'pos', 'freq_rank', 'freq_class', 'derewo_lemma', 'derewo_pos', 'rule'])

    missing, excluded = missing_lemmas(words, entries, cands)
    write_tsv(os.path.join(ROOT, 'data', 'missing_top15000.tsv'), missing,
              ['freq_rank', 'freq_class', 'lemma', 'pos', 'article', 'plural', 'level', 'uk', 'en',
               'praeteritum', 'perfekt', 'confidence', 'source', 'derewo_pos'])

    rep = os.path.join(ROOT, 'tools', 'derewo', 'report.txt')
    os.makedirs(os.path.dirname(rep), exist_ok=True)
    with open(rep, 'w', encoding='utf-8') as fh:
        fh.write(f'DeReWo entries: {len(entries)}\n')
        fh.write(f'Derived ranks: {len(derived)}; still unranked: {len(left)}\n')
        for w in left:
            fh.write(f'  unranked\t{w["n"]}\t{w["w"]}\t{w["t"]}\n')
        fh.write(f'Missing lemmas (rank <= {TOP}): kept {len(missing)}, excluded {len(excluded)}\n')
        for e, reason in excluded:
            fh.write(f'  excluded\t{e["rank"]}\t{e["lemma"]}\t{e["pos"]}\t{reason}\n')

    print(f'DeReWo entries: {len(entries)}')
    print(f'Derived ranks: {len(derived)} (data/derived_ranks.tsv); still unranked: {len(left)}')
    print(f'Missing TOP {TOP}: {len(missing)} kept (data/missing_top15000.tsv), '
          f'{sum(1 for m in missing if m["uk"])} with a translation from tools/candidates.tsv; '
          f'{len(excluded)} excluded (tools/derewo/report.txt)')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
