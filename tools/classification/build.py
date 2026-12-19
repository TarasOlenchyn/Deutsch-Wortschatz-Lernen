"""Turn the compact classification notes into batch_NNN.json (session 8).

    python tools/classification/build.py            build every batch that has a src file
    python tools/classification/build.py --status   show which batches are done / next

Inputs
  input/batch_NNN.tsv   the words of the batch (prepare.py; git-ignored)
  src/batch_NNN.txt     Claude's decisions for the batch, one line per word that gets a topic
                        or a remark; words without a line get no topic tag
  proposals_meta.tsv    names and reasons of proposed NEW topics (not in the taxonomy)

src line format  (blank lines and lines starting with # are ignored)
  <id> <slug> [<slug>~0.6] [+proposed-slug] [@0.8] [! note]
    slug        a topic/subtopic slug from supabase/migrations/20261219090000_tags.sql
    slug~0.6    that tag with its own confidence (< 0.7 → needs_review on import)
    +slug       a proposed new topic (proposals_meta.tsv); NOT imported until Taras approves it
                and the tag exists in the database
    @0.8        confidence of the line (default 0.9 with tags, 0.85 without)
    ! note      free text
  "<id> - @0.5 ! unclear" = no topic, but low confidence (marked for review in the report)

Outputs
  batch_NNN.json        {batch, model, id_range, items: [{vocab_id, lemma, pos, tags, confidence,
                        tag_confidence?, proposed_tags?, note}]} — every word of the batch
  proposed_tags.tsv     proposals with the number of words and example ids
"""
import csv
import datetime
import glob
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
MIGRATION = os.path.join(ROOT, 'supabase', 'migrations', '20261219090000_tags.sql')
MODEL = 'claude-opus-5-5 (offline, Claude Code session 8)'
FUNCTION_POS = {'Artikel', 'Pronomen', 'Konjunktion', 'Präposition', 'Partikel', 'Interjektion'}
DEFAULT_TAGGED = 0.9
DEFAULT_UNTAGGED = 0.85


def taxonomy():
    sql = open(MIGRATION, encoding='utf-8').read()
    topics = set(re.findall(r"\('([a-z0-9-]+)',\s*'topic'", sql))
    subs = set(re.findall(r"\('([a-z0-9-]+)',\s*'(?:" + '|'.join(sorted(topics)) + r")',", sql))
    if len(topics) < 20 or len(subs) < 10:
        sys.exit('could not read the taxonomy from the migration')
    return topics | subs


def proposals_meta():
    path = os.path.join(HERE, 'proposals_meta.tsv')
    if not os.path.exists(path):
        return {}
    with open(path, encoding='utf-8') as fh:
        return {r['slug']: r for r in csv.DictReader(fh, delimiter='\t')}


def read_input(n):
    path = os.path.join(HERE, 'input', f'batch_{n:03d}.tsv')
    words = {}
    with open(path, encoding='utf-8') as fh:
        for line in fh:
            p = line.rstrip('\n').split('\t')
            words[int(p[0])] = {'lemma': p[1], 'pos': p[2], 'uk': p[3], 'en': p[4]}
    return words


def parse_src(n, slugs, props):
    path = os.path.join(HERE, 'src', f'batch_{n:03d}.txt')
    out = {}
    errors = []
    for i, raw in enumerate(open(path, encoding='utf-8'), 1):
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        note = ''
        if '!' in line:
            line, note = line.split('!', 1)
            note = note.strip()
        parts = line.split()
        try:
            vid = int(parts[0])
        except ValueError:
            errors.append(f'{path}:{i}: no id')
            continue
        tags, tconf, prop, conf = [], {}, [], None
        for tok in parts[1:]:
            if tok == '-':
                continue
            if tok.startswith('@'):
                conf = float(tok[1:])
            elif tok.startswith('+'):
                ps = tok[1:].partition('~')[0]   # a proposal carries no confidence
                if ps not in props:
                    errors.append(f'{path}:{i}: unknown proposal {tok}')
                prop.append(ps)
            else:
                slug, _, c = tok.partition('~')
                if slug not in slugs:
                    errors.append(f'{path}:{i}: unknown tag {slug}')
                    continue
                if slug not in tags:
                    tags.append(slug)
                if c:
                    tconf[slug] = float(c)
        if len(tags) > 3:
            errors.append(f'{path}:{i}: more than 3 topic tags')
        if vid in out:
            errors.append(f'{path}:{i}: id {vid} twice')
        out[vid] = (tags, tconf, prop, conf, note)
    return out, errors


def build(n, slugs, props):
    words = read_input(n)
    dec, errors = parse_src(n, slugs, props)
    for vid in dec:
        if vid not in words:
            errors.append(f'batch {n:03d}: id {vid} is not in this batch')
    items = []
    for vid, w in sorted(words.items()):
        tags, tconf, prop, conf, note = dec.get(vid, ([], {}, [], None, ''))
        if conf is None:
            conf = DEFAULT_TAGGED if tags else DEFAULT_UNTAGGED
        if not note and not tags:
            note = 'function word' if w['pos'] in FUNCTION_POS else 'no clear topic'
        it = {'vocab_id': vid, 'lemma': w['lemma'], 'pos': w['pos'], 'tags': tags, 'confidence': conf}
        if tconf:
            it['tag_confidence'] = tconf
        if prop:
            it['proposed_tags'] = prop
        it['note'] = note
        items.append(it)
    lo, hi = (n - 1) * 300 + 1, n * 300
    doc = {'batch': f'batch_{n:03d}', 'model': MODEL, 'id_range': [lo, hi], 'words': len(items),
           'created': datetime.date.today().isoformat(), 'items': items}
    return doc, errors


def done_batches():
    return sorted(int(re.search(r'(\d+)', os.path.basename(p)).group(1))
                  for p in glob.glob(os.path.join(HERE, 'src', 'batch_*.txt')))


def all_inputs():
    return sorted(int(re.search(r'(\d+)', os.path.basename(p)).group(1))
                  for p in glob.glob(os.path.join(HERE, 'input', 'batch_*.tsv')))


def report():
    """Totals over all batch_NNN.json: words, tagged, needs_review, top tags, proposals."""
    import collections, glob as _g
    words = tagged = review = 0
    tags, props = collections.Counter(), collections.Counter()
    files = sorted(_g.glob(os.path.join(HERE, 'batch_[0-9][0-9][0-9].json')))
    for f in files:
        for it in json.load(open(f, encoding='utf-8'))['items']:
            words += 1
            if it['tags']:
                tagged += 1
            tc = it.get('tag_confidence') or {}
            if any(tc.get(t, it['confidence']) < 0.7 for t in it['tags']):
                review += 1
            tags.update(it['tags'])
            props.update(it.get('proposed_tags') or [])
    print(f'batches {len(files)}, words {words}, with topic {tagged}, without topic {words - tagged}, '
          f'words with a needs_review tag {review}, assignments {sum(tags.values())}')
    print('top tags: ' + ', '.join(f'{t} {n}' for t, n in tags.most_common(20)))
    print('proposals: ' + ', '.join(f'{t} {n}' for t, n in props.most_common()))


def main():
    if '--report' in sys.argv:
        return report()
    if '--status' in sys.argv:
        done, inputs = done_batches(), all_inputs()
        todo = [n for n in inputs if n not in done]
        print(f'done {len(done)}: {done}')
        print(f'todo {len(todo)}: {todo}')
        print('next:', f'batch_{todo[0]:03d}' if todo else 'none (all batches classified)')
        return
    slugs, props = taxonomy(), proposals_meta()
    all_err = []
    prop_use = {}
    for n in done_batches():
        doc, errors = build(n, slugs, props)
        all_err += errors
        if errors:
            continue
        # Keep the original creation date when the content did not change.
        path = os.path.join(HERE, f'batch_{n:03d}.json')
        if os.path.exists(path):
            old = json.load(open(path, encoding='utf-8'))
            if old.get('items') == doc['items']:
                doc['created'] = old.get('created', doc['created'])
        with open(path, 'w', encoding='utf-8', newline='\n') as fh:
            json.dump(doc, fh, ensure_ascii=False, indent=0)
            fh.write('\n')
        for it in doc['items']:
            for p in it.get('proposed_tags', []):
                prop_use.setdefault(p, []).append(it['vocab_id'])
    with open(os.path.join(HERE, 'proposed_tags.tsv'), 'w', encoding='utf-8', newline='\n') as fh:
        w = csv.writer(fh, delimiter='\t', lineterminator='\n')
        w.writerow(['slug', 'type', 'parent', 'name_de', 'name_uk', 'name_en', 'reason', 'words', 'example_ids'])
        for slug, meta in sorted(props.items()):
            ids = prop_use.get(slug, [])
            w.writerow([slug, meta['type'], meta['parent'], meta['name_de'], meta['name_uk'], meta['name_en'],
                        meta['reason'], len(ids), ' '.join(map(str, ids[:30]))])
    for e in all_err:
        print('ERROR', e)
    print(f'{len(done_batches())} batches, {len(all_err)} errors')
    sys.exit(1 if all_err else 0)


if __name__ == '__main__':
    main()
