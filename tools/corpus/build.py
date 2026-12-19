"""Step 2 of the corpus pipeline (docs/CORPORA.md §5): re-match, clean, grow to 20,000.

Inputs (all git-ignored, see docs/DATA_SOURCES.md for URLs, versions and SHA-256):
  tools/derewo/derewo-v-ww-bll-320000g-2012-12-31-1.0.txt     DeReWo (rank source)
  tools/sources/lexicon.json.gz                               from tools/corpus/wiktionary.py
  tools/sources/vocab_all.json                                from tools/corpus/dump_vocab.py
  tools/sources/leipzig/deu_news_2023_1M/deu_news_2023_1M-words.txt   (check signal only)
  tools/sources/opensubtitles/de_50k.txt                              (check signal only)

Outputs (committed):
  data/corpus/rematch.tsv      every existing word: old rank, new DeReWo match, rule, change
  data/corpus/candidates.tsv   new words and updates of the existing DeReWo proposals
  data/corpus/excluded.tsv     DeReWo entries inside the TOP range that are not words to learn
  data/corpus/report.md        match quality and what needs review

Rules (documented in docs/CORPORA.md §5):
  * DeReWo is the only rank source. A word's source_rank is the line number of its DeReWo entry.
  * Matching is case-sensitive on the lemma and its listed forms; the POS must agree with the
    DeReWo tag when the entry has one (DeReWo tags only entries it splits by POS).
  * Homographs that DeReWo does not split (gut ADJ/ADV, setzen / sich setzen) share one
    source_rank. The gap-free dictionary position freq_rank orders by (source_rank, id).
  * The 20,000 TOP = the first 20,000 entries of the cleaned DeReWo list (entries already
    in the dictionary always count; new entries only if they are words: Wiktionary has a lemma
    entry with a compatible POS; not only a name, an inflected form or an abbreviation).
  * Nothing is invented: uk/en/POS/article/plural/forms are copied from Wiktionary; level is
    B2+ by rule (every A1–B1 list word is already in the base) and flagged; translations are
    flagged 'uk'/'en' because the sense was picked automatically.

Usage: python -X utf8 tools/corpus/build.py
"""
import collections
import csv
import gzip
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
from derewo_gaps import forms as derewo_forms, CONTRACTIONS, ARTIFACTS, PRONOUN_FORMS  # noqa: E402

DEREWO = os.path.join(ROOT, 'tools', 'derewo', 'derewo-v-ww-bll-320000g-2012-12-31-1.0.txt')
LEX = os.path.join(ROOT, 'tools', 'sources', 'lexicon.json.gz')
VOCAB = os.path.join(ROOT, 'tools', 'sources', 'vocab_all.json')
LEIPZIG = os.path.join(ROOT, 'tools', 'sources', 'leipzig', 'deu_news_2023_1M', 'deu_news_2023_1M-words.txt')
SUBS = os.path.join(ROOT, 'tools', 'sources', 'opensubtitles', 'de_50k.txt')
OUT = os.path.join(ROOT, 'data', 'corpus')
TOP = 20000
LEVEL_RULE = 'B2+'

# Our POS → DeReWo tags it agrees with (DeReWo tags: ADJ ADV V PREP NN CONJ PRON NUM DET ITJ VRZ).
POS_TAGS = {'Substantiv': {'NN'}, 'Verb': {'V'}, 'Adjektiv': {'ADJ'}, 'Adverb': {'ADV'},
            'Präposition': {'PREP'}, 'Konjunktion': {'CONJ'}, 'Pronomen': {'PRON', 'DET'},
            'Numerale': {'NUM'}, 'Artikel': {'DET'}, 'Interjektion': {'ITJ'}, 'Partikel': {'ADV'},
            'Wendung': set()}
TAG_POS = {'NN': 'Substantiv', 'V': 'Verb', 'ADJ': 'Adjektiv', 'ADV': 'Adverb', 'PREP': 'Präposition',
           'CONJ': 'Konjunktion', 'PRON': 'Pronomen', 'NUM': 'Numerale', 'DET': 'Artikel', 'ITJ': 'Interjektion'}
# Order used when an untagged DeReWo entry has several Wiktionary POS and none has a translation.
POS_ORDER = ['Verb', 'Adjektiv', 'Adverb', 'Präposition', 'Konjunktion', 'Pronomen', 'Numerale',
             'Partikel', 'Interjektion', 'Artikel', 'Wendung']


# ---------------------------------------------------------------- sources

def read_derewo():
    raw = open(DEREWO, 'rb').read().decode('latin-1')
    out, rank = [], 0
    for line in raw.splitlines():
        if not line or line.startswith('#'):
            continue
        rank += 1
        t = line.split(' ')
        if t[-1].isdigit():
            lemma, cls, pos = ' '.join(t[:-1]), int(t[-1]), ''
        else:
            lemma, cls, pos = ' '.join(t[:-2]), int(t[-2]), t[-1]
        out.append({'rank': rank, 'lemma': lemma, 'cls': cls, 'pos': pos, 'forms': derewo_forms(lemma)})
    return out


def read_counts(path, sep, word_col, freq_col, lower=False):
    c = collections.Counter()
    if not os.path.exists(path):
        return c, 0
    with open(path, encoding='utf-8', errors='replace') as fh:
        for line in fh:
            p = line.rstrip('\n').split(sep)
            if len(p) <= max(word_col, freq_col):
                continue
            try:
                c[p[word_col].lower() if lower else p[word_col]] += int(p[freq_col])
            except ValueError:
                pass
    return c, sum(c.values())


def per_million(c, total, word, lower=False):
    if not total:
        return ''
    n = c.get(word.lower() if lower else word, 0)
    return f'{n * 1e6 / total:.2f}'


# ---------------------------------------------------------------- matching existing words

def vocab_keys(lemma):
    """Spellings of a base word, in tiers: [primary forms], [other variants]."""
    s = lemma.strip()
    s = re.sub(r'\(sich\)\s*', '', s)
    s = re.sub(r'^sich\s+', '', s)
    s = re.sub(r',?\s*pl\.$', '', s)
    s = re.sub(r'\s+\((gehen)\)$', '', s)
    # Nominalised adjectives "der, die, das Erste" → "Erste"
    m = re.fullmatch(r'(?:(?:der|die|das)[,/ ]+)+([A-ZÄÖÜ]\S*)', s)
    if m:
        s = m.group(1)
    parts = [p.strip() for p in re.split(r',(?![^()]*\))\s*', s) if p.strip()]
    tiers = []
    for i, p in enumerate(parts):
        vs = []
        if re.search(r'\([^)]*,', p):          # DeReWo style 'siebt(e,er,es)'
            vs += derewo_forms(p)
        elif '(' in p:
            vs += [re.sub(r'\(.*?\)', '', p).strip(), p.replace('(', '').replace(')', '').strip()]
        else:
            vs.append(p)
        vs = [v for v in vs if v and not v.endswith('.') and '...' not in v and '…' not in v]
        tiers.append(vs)
    # Lists of inflected forms (all, alle, alles / jeder, jede, jedes) are one tier.
    if len(parts) > 1 and len({p[:3].lower() for p in parts}) == 1:
        tiers = [[v for t in tiers for v in t]]
    return [t for t in tiers if t]


# Personal pronoun forms → the DeReWo lemma they inflect (grammar), used only when the form's
# own DeReWo entry is a tail entry ('ihnen' line 319,252).
PERSONAL = {'ihnen': 'sie', 'Ihnen': 'Sie', 'ihm': 'er', 'ihn': 'er', 'dich': 'du', 'dir': 'du',
            'mich': 'ich', 'mir': 'ich', 'uns': 'wir', 'euch': 'ihr'}

SECONDARY_TAGS = {'Pronomen': {'DET'}, 'Partikel': {'ADV'}, 'Interjektion': {'ADV'}}
POS_TAGS['Pronomen'] = {'PRON'}
POS_TAGS['Partikel'] = set()
RESIDUAL_CLASS = 20   # DeReWo frequency class >= 25: tail entries (a handful of hits), see report


def compatible(e, pos, secondary=False):
    tags = POS_TAGS.get(pos, set()) | (SECONDARY_TAGS.get(pos, set()) if secondary else set())
    return not e['pos'] or e['pos'] in tags


def pick(cand, pos):
    """Compatible entry with the best rank (secondary tags only when no primary or untagged entry fits)."""
    for secondary in (False, True):
        good = [e for e in cand if compatible(e, pos, secondary)]
        if good:
            return min(good, key=lambda e: e['rank'])
    return None


def stems(keys):
    """Base lemmas of inflected adjective/pronoun keys: 'hintere' → 'hinter', 'weiterer' → 'weiter'."""
    out = []
    for k in keys:
        for suf in ('es', 'er', 'en', 'e'):
            if k.endswith(suf) and len(k) - len(suf) >= 3:
                out.append(k[:-len(suf)])
    return list(dict.fromkeys(out))


def match_word(w, by_form, by_lemma, base_pos, lex):
    """Best DeReWo entry for an existing word → (entry, rule, flags)."""
    lemma, pos = w['lemma'], w['pos'] or ''
    if lemma in PRONOUN_FORMS:
        name, tag = PRONOUN_FORMS[lemma]
        cand = [e for e in by_lemma.get(name, []) if not tag or e['pos'] == tag]
        if cand:
            return min(cand, key=lambda e: e['rank']), 'derived: pronoun form', set()
    tiers = vocab_keys(lemma)
    primary = tiers[0] if tiers else []
    # Spelling variants count unless the variant is a separate word of the base with the same POS
    # ('herein, rein' may use 'rein' ADV; 'Lastkraftwagen, Lastwagen, …' the best-ranked variant).
    variants = [k for t in tiers[1:] for k in t
                if not any(p == pos and i != w['id'] for p, i in base_pos.get(k, ()))]
    keys = [k for k in primary + variants if ' ' not in k]
    cand = [e for k in keys for e in by_form.get(k, [])]
    best = pick(cand, pos)
    rule, flags = '', set()
    if best:
        rule = ('lemma' if best['lemma'] == (primary or [''])[0] else
                'listed form' if any(f in primary for f in best['forms']) else 'variant spelling')
    elif cand:
        best, rule, flags = min(cand, key=lambda e: e['rank']), 'pos differs from DeReWo tag', {'rank'}
    # Inflected adjective/pronoun keys whose only entry is a DeReWo tail entry ('hinter(e,er,es)' at
    # line 326,405) or none: use the base lemma with a compatible POS ('hinter' ADJ, line 3,003).
    if pos == 'Pronomen' and lemma in PERSONAL and (best is None or best['cls'] >= RESIDUAL_CLASS):
        cand = [e for e in by_lemma.get(PERSONAL[lemma], []) if e['pos'] in ('', 'PRON')]
        if cand:
            return min(cand, key=lambda e: e['rank']), 'derived: pronoun form', {'rank'}
    if pos in ('Adjektiv', 'Numerale') and (best is None or best['cls'] >= RESIDUAL_CLASS):
        sc = [e for st in stems([k for k in keys if k[:1].islower()])
              if not (pos == 'Numerale' and st in base_pos)   # 'achte': 'acht' is the cardinal
              for e in by_lemma.get(st, [])
              if e['pos'] and compatible(e, pos) or (not e['pos'] and st[:1].islower())]
        alt = pick(sc, pos)
        if alt and (best is None or alt['rank'] < best['rank']):
            return alt, 'derived: base lemma of an inflected form', {'rank'}
    if best is None and pos == 'Substantiv' and ' ' not in lemma and lemma.endswith('n'):
        # Plural-only entries ('Nudeln', 'Zinsen') → singular lemma, unless Wiktionary knows the
        # word itself as a lemma or a name ('Polen' is the country, not the plural of 'Pole').
        if not any(e['kind'] in ('lemma', 'name') for e in lex.get(lemma, [])):
            for sing in (lemma[:-2], lemma[:-1]):
                cand = [e for e in by_lemma.get(sing, []) if e['pos'] in ('', 'NN')]
                if cand:
                    return min(cand, key=lambda e: e['rank']), 'derived: singular of a plural form', {'rank'}
    if best is None and pos == 'Numerale' and lemma.endswith('e') and ' ' not in lemma \
            and lemma[:-1] not in base_pos:   # 'achte': 'acht' is the cardinal, left unranked
        cand = by_lemma.get(lemma[:-1], [])
        if cand:
            return min(cand, key=lambda e: e['rank']), 'derived: ordinal stem', {'rank'}
    if best is not None:
        # A tail entry is a real rare word when it is the lemma itself; it is suspicious when it is
        # a listed form or an inflected/plural form that DeReWo normally counts under another lemma.
        if best['cls'] >= RESIDUAL_CLASS and (rule != 'lemma' or any(
                e['kind'] == 'form' for e in lex.get(lemma, []))):
            flags.add('rank')
        return best, rule, flags
    return None, 'no DeReWo entry', set()


# ---------------------------------------------------------------- new words from Wiktionary

def first_words(senses, n_main=3, n_senses=2):
    """uk/en from Wiktionary translation tables: words of the first senses, rest as alternatives."""
    main, alt = [], []
    groups = []
    seen = set()
    for _, words in senses:
        ws = []
        for w in words:
            if w.lower() not in seen:
                seen.add(w.lower())
                ws.append(w)
        if ws:
            groups.append(ws)
    for gi, ws in enumerate(groups):
        for w in ws:
            if gi < n_senses and len(main) < n_main and sum(len(x) for x in main) < 60:
                main.append(w)
            elif len(alt) < 20 and w not in main:
                alt.append(w)
    return main, alt


def lexicon_choice(lex, lemma, tag):
    """Pick the Wiktionary lemma entries for a DeReWo entry; returns (status, entries, reason)."""
    ents = lex.get(lemma, [])
    if not ents:
        return 'none', [], 'not in Wiktionary'
    want = {TAG_POS[tag]} if tag in TAG_POS else None
    if tag == 'PRON':
        want = {'Pronomen', 'Artikel'}
    lem = [e for e in ents if e['kind'] == 'lemma' and e['pos'] and (want is None or e['pos'] in want)]
    if lemma[:1].isupper():
        lem = [e for e in lem if e['pos'] == 'Substantiv'] or lem
    else:
        lem = [e for e in lem if e['pos'] != 'Substantiv']
    if lem:
        return 'word', lem, ''
    kinds = {e['kind'] for e in ents}
    if 'name' in kinds:
        return 'name', [], 'proper noun (Wiktionary has only a name entry)'
    if 'abbrev' in kinds:
        return 'abbrev', [], 'abbreviation (Wiktionary)'
    if 'form' in kinds:
        return 'form', [], 'inflected form (Wiktionary has only a form entry)'
    return 'none', [], 'no usable Wiktionary entry'


def build_row(lemma, tag, ents):
    """One candidate row from Wiktionary entries of the same lemma."""
    de = [e for e in ents if e['src'] == 'de']
    en = [e for e in ents if e['src'] == 'en']
    with_uk = [e for e in de if e.get('uk')]
    if with_uk:
        pos = with_uk[0]['pos']
    else:
        pos_set = [e['pos'] for e in de + en]
        pos = 'Substantiv' if 'Substantiv' in pos_set else next((p for p in POS_ORDER if p in pos_set), pos_set[0])
    same = [e for e in de if e['pos'] == pos]
    flags = {'level'}
    uk_main, uk_alt = first_words([s for e in same for s in e.get('uk', [])])
    en_main, en_alt = first_words([s for e in same for s in e.get('en', [])])
    en_src = 'dewiktionary'
    if not en_main:
        en_main, en_alt = first_words([s for e in en if e['pos'] == pos for s in e.get('en', [])], 2, 2)
        en_src = 'enwiktionary' if en_main else ''
    if uk_main:
        flags.add('uk')
    if en_main:
        flags.add('en')
    article = plural = prt = prf = ''
    if pos == 'Substantiv':
        genders = {e.get('gender') for e in same if e.get('gender')}
        article = genders.pop() if len(genders) == 1 else ''
        if not article:
            flags.add('article')
        plurals = [e.get('plural') for e in same if e.get('plural')]
        plural = plurals[0] if plurals and plurals[0] not in ('—', '-', '–') else ''
    if pos == 'Verb':
        prt = next((e['prt'] for e in same if e.get('prt')), '')
        prf = next((e['prf'] for e in same if e.get('prf')), '')
    if tag and tag in TAG_POS and TAG_POS[tag] != pos:
        flags.add('pos')
    if len({e['pos'] for e in de + en if e['pos']}) > 1 and not tag:
        flags.add('pos')  # several POS in Wiktionary, DeReWo does not say which
    return {'lemma': lemma, 'pos': pos, 'article': article, 'plural': plural, 'level': LEVEL_RULE,
            'uk': ', '.join(uk_main), 'alt_uk': '; '.join(uk_alt), 'en': ', '.join(en_main),
            'alt_en': '; '.join(en_alt), 'praeteritum': prt, 'perfekt': prf,
            'unverified_fields': ','.join(sorted(flags)),
            'source': 'dewiktionary' + (f'+{en_src}' if en_src == 'enwiktionary' else '')}


# Ukrainian writes demonyms and common nouns in lower case; Wiktionary often capitalises them
# ('Баварець', 'Японець'). Words that Ukrainian does capitalise are kept.
UK_KEEP_CAPS = {'Голокост', 'Коран', 'Будда', 'Сатурн', 'Венера', 'Басконія', 'Інка', 'Фенікс',
                'Попільна середа', "Об'явлення Івана Богослова",
                'Всесвітня організація охорони здоровя'}


def uk_case(text):
    out = []
    for w in [x.strip() for x in text.split(',') if x.strip()]:
        if w not in UK_KEEP_CAPS and len(w) > 1 and w[0].isupper() and w[1].islower():
            w = w[0].lower() + w[1:]
        out.append(w)
    return ', '.join(out)


def apply_review(rows):
    """tools/corpus/review.tsv: manual review of the words that would go live (session 11).
    'demote' → status proposed with the reason; 'uk' → main translation set to one of the
    words Wiktionary itself gives (checked here, so nothing new can be typed in)."""
    path = os.path.join(ROOT, 'tools', 'corpus', 'review.tsv')
    with open(path, encoding='utf-8') as fh:
        rules = {(r['lemma'], r['pos']): r for r in csv.DictReader(fh, delimiter='\t')}
    used = set()
    for row in rows:
        if row.get('status') == 'active' and row.get('uk'):
            row['uk'] = uk_case(row['uk'])
        r = rules.get((row['lemma'], row.get('pos')))
        if not r or row.get('status') not in ('active', 'proposed') or row.get('action') not in ('insert', 'update'):
            continue
        used.add((row['lemma'], row['pos']))
        if r['action'] == 'demote':
            row['status'] = 'proposed'
            row['note'] = 'review: ' + r['reason']
        elif r['action'] == 'uk':
            words = {w.strip().rstrip('/').strip() for w in (row['uk'] + ',' + row['alt_uk'].replace(';', ','))
                     .split(',')}
            if r['value'] not in words:
                sys.exit(f'review.tsv: {r["value"]!r} is not a Wiktionary word of {row["lemma"]}')
            row['uk'] = r['value']
            row['note'] = 'review: ' + r['reason']
    missing = set(rules) - used
    if missing:
        print(f'review.tsv: {len(missing)} rules did not match a row: {sorted(missing)[:10]}')


def static_exclusion(e):
    lemma = e['lemma']
    if re.search(r'[A-ZÄÖÜ]{2}|\d|\.', lemma):
        return 'abbreviation or number'
    if lemma in CONTRACTIONS:
        return 'contraction (preposition + article)'
    if lemma in ARTIFACTS:
        return 'corpus artifact'
    if e['pos'] == 'VRZ':
        return 'verb particle (VRZ)'
    if len(e['forms']) > 1:
        return 'multi-form DeReWo entry not in the base (review by hand)'
    if len(lemma) < 2:
        return 'single letter'
    return ''


# ---------------------------------------------------------------- main

def write_tsv(path, rows, cols):
    with open(path, 'w', encoding='utf-8', newline='') as fh:
        wr = csv.DictWriter(fh, fieldnames=cols, delimiter='\t', lineterminator='\n', extrasaction='ignore')
        wr.writeheader()
        for r in rows:
            wr.writerow({k: ('' if r.get(k) is None else r.get(k)) for k in cols})


def main():
    entries = read_derewo()
    by_form, by_lemma = collections.defaultdict(list), collections.defaultdict(list)
    for e in entries:
        by_lemma[e['lemma']].append(e)
        for f in e['forms']:
            by_form[f].append(e)
    with gzip.open(LEX, 'rt', encoding='utf-8') as fh:
        lex = json.load(fh)
    vocab = json.load(open(VOCAB, encoding='utf-8'))['rows']
    lz, lz_total = read_counts(LEIPZIG, '\t', 1, 2)
    sb, sb_total = read_counts(SUBS, ' ', 0, 1, lower=True)

    # 1. Re-match every existing word ------------------------------------------------
    covered = collections.defaultdict(list)   # DeReWo rank → ids of direct matches (any status)
    rematch = []
    base_pos = collections.defaultdict(set)
    for w in vocab:
        if w['status'] == 'active':
            for t in vocab_keys(w['lemma']):
                for k in t:
                    base_pos[k].add((w['pos'], w['id']))
    for w in vocab:
        e, rule, flags = match_word(w, by_form, by_lemma, base_pos, lex)
        old = w['freq_rank']
        new = e['rank'] if e else None
        if e and not rule.startswith('derived'):
            covered[e['rank']].append(w['id'])
        if (e and old is not None and old < new and w['rank_source'] != 'manual'
                and (e['cls'] >= RESIDUAL_CLASS or rule.startswith('derived'))):
            # Only a tail entry (a handful of hits, often a residual like innere(r,s)) or a derived
            # rank matches, and the old rank is better: keep the old rank and flag it rather than
            # push the word out of the corpora on weak evidence (innere, nächste).
            e, rule, flags = None, 'weak match only (old rank kept, flagged)', ['rank']
            new = None
        if old is None and new is None:
            change = 'unranked'
        elif old is None:
            change = 'newly ranked'
        elif new is None:
            change = 'no match now (old rank kept, flagged)'
        elif old == new:
            change = 'same'
        else:
            change = 'changed'
        rematch.append({
            'id': w['id'], 'status': w['status'], 'lemma': w['lemma'], 'pos': w['pos'] or '',
            'old_rank': old, 'old_source': w['rank_source'] or '',
            'source_rank': new if new is not None else old,
            'freq_class': e['cls'] if e else w['freq_class'],
            'rank_source': ('derived' if rule.startswith('derived') else 'derewo') if e else (w['rank_source'] or ''),
            'derewo_lemma': e['lemma'] if e else '', 'derewo_pos': e['pos'] if e else '',
            'rule': rule, 'change': change,
            'flag_rank': 'yes' if (flags or (old is not None and new is None)) else '',
            'leipzig_pm': per_million(lz, lz_total, (vocab_keys(w['lemma']) or [['']])[0][0]),
            'cards': w['cards']})

    # 2. Clean DeReWo up to the 20,000th entry and collect what is missing ------------
    vocab_by_id = {w['id']: w for w in vocab}
    existing_keys = {(w['lemma'].lower(), w['pos'] or '', w['article'] or '') for w in vocab}
    proposals = {}   # DeReWo rank → existing proposal row (old DeReWo proposals, matched by lemma)
    for w in vocab:
        if w['status'] == 'proposed' and w['user_made'] and w['freq_rank']:
            proposals.setdefault(w['freq_rank'], w)
    count, cand_rows, excluded, top_end = 0, [], [], None
    taken = set()
    for e in entries:
        if count >= TOP:
            break
        active_cover = [i for i in covered.get(e['rank'], []) if vocab_by_id[i]['status'] == 'active']
        if active_cover:
            count += 1
            top_end = e['rank']
            continue
        prop = proposals.get(e['rank'])
        reason = static_exclusion(e)
        status, ents = 'none', []
        if not reason:
            status, ents, reason = lexicon_choice(lex, e['lemma'], e['pos'])
        if status != 'word':
            excluded.append({'derewo_rank': e['rank'], 'derewo_lemma': e['lemma'], 'derewo_pos': e['pos'],
                             'freq_class': e['cls'], 'reason': reason,
                             'proposal_id': prop['id'] if prop else ''})
            continue
        count += 1
        top_end = e['rank']
        row = build_row(e['lemma'], e['pos'], ents)
        key = (row['lemma'].lower(), row['pos'], row['article'])
        row.update({'source_rank': e['rank'], 'freq_class': e['cls'], 'derewo_lemma': e['lemma'],
                    'derewo_pos': e['pos'], 'top_position': count,
                    'leipzig_pm': per_million(lz, lz_total, e['lemma']),
                    'subtitles_pm': per_million(sb, sb_total, e['lemma'], lower=True)})
        modern = (lz.get(e['lemma'], 0) > 0) or (sb.get(e['lemma'].lower(), 0) > 0)
        if prop:
            row['id'] = prop['id']
            row['action'] = 'update'
        else:
            if key in existing_keys or key in taken:
                excluded.append({'derewo_rank': e['rank'], 'derewo_lemma': e['lemma'], 'derewo_pos': e['pos'],
                                 'freq_class': e['cls'], 'reason': 'same lemma+POS+article already in the base '
                                 '(other status or other match)', 'proposal_id': ''})
                count -= 1
                continue
            row['id'] = ''
            row['action'] = 'insert'
        taken.add(key)
        homograph = [w for w in vocab if w['status'] == 'active' and w['lemma'].lower() == row['lemma'].lower()]
        if homograph:
            # DeReWo splits some lemmas by POS (aber ADV, wollen ADJ); a second entry next to an
            # existing word needs a human decision, and Wiktionary's first sense is often a rare one.
            row['status'] = 'proposed'
            row['note'] = f'homograph of active id {homograph[0]["id"]} ({homograph[0]["pos"]}): separate entry needed?'
        elif row['uk'] and row['pos'] and modern:
            row['status'] = 'active'
            row['note'] = ''
        else:
            row['status'] = 'proposed'
            row['note'] = 'no Ukrainian translation in Wiktionary' if not row['uk'] else (
                'not found in Leipzig news 2023 nor OpenSubtitles 2018')
        cand_rows.append(row)

    apply_review(cand_rows)

    # 3. Old DeReWo proposals that are not words, or duplicates of an active word -------
    used_props = {r['id'] for r in cand_rows if r['action'] == 'update'}
    excl_by_rank = {x['derewo_rank']: x for x in excluded}
    for rank, w in sorted(proposals.items()):
        if w['id'] in used_props:
            continue
        active_cover = [i for i in covered.get(rank, []) if vocab_by_id[i]['status'] == 'active']
        if active_cover:
            reason = f'already in the dictionary as id {active_cover[0]}'
        elif rank in excl_by_rank:
            reason = excl_by_rank[rank]['reason']
        else:
            reason = 'outside the TOP 20000 after cleaning'
        cand_rows.append({'id': w['id'], 'action': 'reject' if not reason.startswith('outside') else 'keep',
                          'status': 'rejected' if not reason.startswith('outside') else 'proposed',
                          'lemma': w['lemma'], 'pos': w['pos'] or '', 'source_rank': rank,
                          'freq_class': w['freq_class'], 'derewo_lemma': '', 'derewo_pos': '',
                          'note': reason, 'unverified_fields': ','.join(w['unverified_fields'] or [])})

    os.makedirs(OUT, exist_ok=True)
    write_tsv(os.path.join(OUT, 'rematch.tsv'), rematch,
              ['id', 'status', 'lemma', 'pos', 'old_rank', 'old_source', 'source_rank', 'freq_class', 'rank_source',
               'derewo_lemma', 'derewo_pos', 'rule', 'change', 'flag_rank', 'leipzig_pm', 'cards'])
    cols = ['action', 'id', 'status', 'source_rank', 'freq_class', 'top_position', 'lemma', 'pos', 'article',
            'plural', 'level', 'uk', 'alt_uk', 'en', 'alt_en', 'praeteritum', 'perfekt', 'unverified_fields',
            'source', 'derewo_lemma', 'derewo_pos', 'leipzig_pm', 'subtitles_pm', 'note']
    cand_rows.sort(key=lambda r: (r['source_rank'] or 10**9, str(r['id'])))
    write_tsv(os.path.join(OUT, 'candidates.tsv'), cand_rows, cols)
    write_tsv(os.path.join(OUT, 'excluded.tsv'), excluded,
              ['derewo_rank', 'derewo_lemma', 'derewo_pos', 'freq_class', 'reason', 'proposal_id'])

    write_report(rematch, cand_rows, excluded, top_end, count, vocab)


def write_report(rematch, cand, excluded, top_end, count, vocab):
    act = [r for r in rematch if r['status'] == 'active']
    ch = collections.Counter(r['change'] for r in act)
    rules = collections.Counter(r['rule'] for r in act)
    acts = collections.Counter((r['action'], r['status']) for r in cand)
    reasons = collections.Counter(re.sub(r'id \d+', 'id N', x['reason']) for x in excluded)
    new_active = [r for r in cand if r['status'] == 'active']
    # predicted dictionary after import: active words ordered by (source_rank, id)
    ranked = sorted([(r['source_rank'], r['id']) for r in act if r['source_rank']] +
                    [(r['source_rank'], 10**6 + i) for i, r in enumerate(new_active)])
    tops = {n: sum(1 for sr, _ in ranked[:n] if sr) for n in (5000, 7000, 10000, 15000, 20000)}
    srank = collections.Counter(sr for sr, _ in ranked)
    shared = sum(1 for v in srank.values() if v > 1)
    big = sorted([r for r in act if r['change'] == 'changed'],
                 key=lambda r: -abs((r['old_rank'] or 0) - (r['source_rank'] or 0)))
    lines = [
        '# Corpus pipeline report (tools/corpus/build.py)', '',
        f'Generated from the live vocabulary dump ({len(vocab)} rows) and DeReWo '
        'v-ww-bll-320000g-2012-12-31-1.0. Rerun: see docs/CORPORA.md §5.', '',
        '## 1. Re-match of the active words', '',
        '| Result | Words |', '|---|---|']
    lines += [f'| {k} | {v:,} |' for k, v in ch.most_common()]
    lines += ['', '| Rule | Words |', '|---|---|'] + [f'| {k} | {v:,} |' for k, v in rules.most_common()]
    lines += ['', '20 largest rank changes (old → new; DeReWo entry):', '']
    lines += [f'- id {r["id"]} *{r["lemma"]}* ({r["pos"]}): {r["old_rank"]} → {r["source_rank"]} '
              f'(`{r["derewo_lemma"]}` {r["derewo_pos"]})' for r in big[:20]]
    lines += ['', '## 2. TOP 20000 (cleaned DeReWo list)', '',
              f'- The 20,000th word is DeReWo line {top_end:,}; {count:,} entries counted.',
              f'- Excluded DeReWo entries up to that line: {len(excluded):,}.', '',
              '| Exclusion reason | Entries |', '|---|---|']
    lines += [f'| {k} | {v:,} |' for k, v in reasons.most_common()]
    lines += ['', '| Action | Status | Rows |', '|---|---|---|']
    lines += [f'| {a} | {s} | {v:,} |' for (a, s), v in sorted(acts.items())]
    flags = collections.Counter(f for r in cand if r['status'] == 'active'
                                for f in (r.get('unverified_fields') or '').split(',') if f)
    lines += ['', 'Flags on the new active words: ' + ', '.join(f'{k} {v:,}' for k, v in flags.most_common()), '',
              '## 3. Dictionary after the import (predicted)', '',
              f'- Active words with a rank: {len(ranked):,}; source ranks shared by homographs: {shared:,}.',
              '- Corpus sizes are then exact: ' + ', '.join(f'TOP {n:,} = {v:,}' for n, v in tops.items()) + '.']
    with open(os.path.join(OUT, 'report.md'), 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines) + '\n')
    print('\n'.join(lines))


if __name__ == '__main__':
    main()
