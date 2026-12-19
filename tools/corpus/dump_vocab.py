"""Step 0 of the corpus pipeline: read-only dump of public.vocabulary (all statuses).

Runs `supabase db query --remote --read-only` (Supabase CLI, linked project; no keys or
passwords pass through this script) and writes tools/sources/vocab_all.json.
The query is read-only: nothing in the database changes.

Usage (from the main checkout that is linked with `supabase link`):
    python -X utf8 tools/corpus/dump_vocab.py [--workdir PATH_WITH_LINKED_supabase_DIR]
"""
import argparse
import json
import os
import subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'tools', 'sources', 'vocab_all.json')

SQL = """select id, lemma, article, plural, pos, level::text, uk, en, praeteritum, perfekt,
       freq_rank, freq_class, rank_source::text, unverified_fields, status::text,
       created_by is not null as user_made,
       (select count(*) from public.user_word_progress p where p.vocab_id = v.id) as cards
from public.vocabulary v order by id"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--workdir', default=ROOT, help='folder that contains the linked supabase/ directory')
    a = ap.parse_args()
    res = subprocess.run(['supabase', 'db', 'query', '--remote', '--read-only', '--output-format', 'json',
                          '--workdir', a.workdir, SQL],
                         capture_output=True, text=True, encoding='utf-8', check=True)
    data = json.loads(res.stdout)
    rows = data['rows']
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as fh:
        json.dump({'rows': rows}, fh, ensure_ascii=False)
    print(f'{len(rows)} rows → {OUT}')


if __name__ == '__main__':
    main()
