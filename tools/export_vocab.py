"""Write data/vocab-snapshot.json, the static cache of the active vocabulary (ADR 0001).

    python tools/export_vocab.py            from Supabase (public read via vocab_delta, no login)
    python tools/export_vocab.py --local    from data/words.json + data/derived_ranks.tsv
                                            (bootstrap before the database is imported)

Format: {"snapshot_at", "cursor_id", "max_id", "count", "fields", "rows"}; rows are arrays in
"fields" order, active words only, sorted by id. The client loads the snapshot once, then asks
vocab_delta() for rows changed after (snapshot_at, cursor_id). A --local snapshot has
snapshot_at = null, so the first delta sync reads everything from the database once.

Regenerate and commit it after bulk imports or many admin edits (not after every edit), then
bump SNAPSHOT_VERSION in js/data/vocab.js and the sw.js cache name.
"""
import argparse
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
import import_vocab  # noqa: E402  (same row mapping as the import)

FIELDS = ['id', 'lemma', 'article', 'plural', 'pos', 'level', 'importance', 'uk', 'en', 'alt_uk', 'alt_en', 'ipa',
          'praeteritum', 'perfekt', 'steigerung', 'rektion', 'example_de', 'example_uk', 'notes',
          'freq_rank', 'freq_class', 'rank_source', 'unverified_fields']


def from_db():
    url, key = import_vocab.config()
    api = import_vocab.Api(url, key)
    since, after, rows, last = '-infinity', 0, {}, None
    while True:
        page = api.rpc('vocab_delta', {'p_since': since, 'p_after_id': after, 'p_limit': 1000})
        if not page:
            break
        for r in page:
            if r['status'] == 'active':
                rows[r['id']] = r['data']
            else:
                rows.pop(r['id'], None)
        last = page[-1]
        since, after = last['updated_at'], last['id']
        print(f'  {len(rows)} words…', end='\r')
    print()
    return [rows[i] for i in sorted(rows)], (last['updated_at'] if last else None), (last['id'] if last else 0)


def from_local():
    rows = import_vocab.build_base(import_vocab.load_words(), import_vocab.load_tsv('derived_ranks.tsv'))
    return rows, None, 0


def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except AttributeError:
        pass
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--local', action='store_true')
    args = ap.parse_args()
    rows, snapshot_at, cursor_id = from_local() if args.local else from_db()
    if not rows:
        sys.exit('No active words found: is the database imported?')
    snap = {
        'snapshot_at': snapshot_at,
        'cursor_id': cursor_id,
        'max_id': max(r['id'] for r in rows),
        'count': len(rows),
        'fields': FIELDS,
        'rows': [[r.get(f) if r.get(f) not in ('', []) or f == 'uk' else None for f in FIELDS] for r in rows],
    }
    path = os.path.join(ROOT, 'data', 'vocab-snapshot.json')
    with open(path, 'w', encoding='utf-8') as fh:
        json.dump(snap, fh, ensure_ascii=False, separators=(',', ':'))
    print(f'{len(rows)} active words → data/vocab-snapshot.json (snapshot_at {snapshot_at}, '
          f'{os.path.getsize(path) // 1024} KB)')


if __name__ == '__main__':
    main()
