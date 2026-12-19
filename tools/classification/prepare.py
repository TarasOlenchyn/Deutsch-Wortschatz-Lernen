"""Split the active vocabulary into classification batches (session 8).

    python tools/classification/prepare.py EXPORT.json

EXPORT.json is the output of a READ-ONLY query (no secret key needed):

    supabase db query --remote --read-only "select id, lemma, article, pos, level, uk, en, example_de
        from public.vocabulary where status = 'active' order by id" > export.json

(or data/vocab-snapshot.json, which has the same columns in its `fields`/`rows` form).

Batch NNN always covers the ids (NNN-1)*300+1 … NNN*300, so batch numbers stay stable even
when words are added or archived later. One compact line per word is written to
tools/classification/input/batch_NNN.tsv (git-ignored, regenerated at any time):

    id <TAB> article lemma <TAB> pos <TAB> uk <TAB> en <TAB> example_de

Resume: the next batch to classify is the lowest NNN that has an input file but no
tools/classification/src/batch_NNN.txt (see README.md, `python build.py --status`).
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SIZE = 300


def rows_from(path):
    data = json.load(open(path, encoding='utf-8'))
    if 'fields' in data:  # data/vocab-snapshot.json
        return [dict(zip(data['fields'], r)) for r in data['rows']]
    return data['rows']  # supabase db query output


def clean(v):
    return ' '.join(str(v).split()) if v else ''


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    rows = sorted(rows_from(sys.argv[1]), key=lambda r: r['id'])
    out_dir = os.path.join(HERE, 'input')
    os.makedirs(out_dir, exist_ok=True)
    batches = {}
    for r in rows:
        batches.setdefault((r['id'] - 1) // SIZE + 1, []).append(r)
    for n, items in sorted(batches.items()):
        with open(os.path.join(out_dir, f'batch_{n:03d}.tsv'), 'w', encoding='utf-8', newline='\n') as fh:
            for r in items:
                head = (r['article'] + ' ' if r.get('article') else '') + r['lemma']
                fh.write('\t'.join([str(r['id']), clean(head), clean(r.get('pos')), clean(r.get('uk')),
                                    clean(r.get('en')), clean(r.get('example_de'))]) + '\n')
    print(f'{len(rows)} words → {len(batches)} batches in {out_dir}')


if __name__ == '__main__':
    main()
