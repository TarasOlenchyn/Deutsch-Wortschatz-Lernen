"""Card audit of every active word (session 11): is each word card complete?

Checks, per active word, the fields the word card shows (Словник → word): level, POS,
article and plural (nouns), Präteritum/Perfekt (verbs), uk, en, IPA, example (de + uk),
importance stars, frequency rank, topic tags, and open review flags (unverified_fields).
It also lists level/frequency mismatches worth a human look (levels are never changed
automatically: there is no open CEFR list to check them against, ADR 0006 #8).

Read-only: `supabase db query --remote --read-only` (linked project), nothing is written to
the database. Output: data/corpus/audit.md (summary) and data/corpus/audit.tsv (one row
per word with its gaps).

Usage: python -X utf8 tools/corpus/audit.py --workdir PATH_WITH_LINKED_supabase_DIR
"""
import argparse
import collections
import csv
import json
import os
import subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'data', 'corpus')

SQL = """select v.id, v.lemma, v.pos, v.level::text as level, v.article, v.plural, v.praeteritum, v.perfekt,
       v.uk, v.en, v.ipa, v.example_de, v.example_uk, v.importance, v.freq_rank, v.rank_source::text as rank_source,
       v.unverified_fields,
       (select count(*) from public.tag_assignments a join public.tags t on t.id = a.tag_id
         where a.vocab_id = v.id and t.type in ('topic', 'subtopic') and a.status <> 'needs_review') as topics,
       (select count(*) from public.tag_assignments a join public.tags t on t.id = a.tag_id
         where a.vocab_id = v.id and t.type in ('topic', 'subtopic') and a.status = 'needs_review') as topics_review
from public.vocabulary v where v.status = 'active' order by v.id"""

LEVEL_EXPECT = {'A1': 3000, 'A2': 6000}   # an A1/A2 word outside DeReWo's top N is worth a look


def gaps(w):
    g = []
    if not w['level']:
        g.append('level')
    if w['pos'] == 'Substantiv':
        if not w['article'] and not (w['plural'] or '').startswith('nur'):
            g.append('article')
        if not w['plural']:
            g.append('plural')
    if w['pos'] == 'Verb' and not (w['praeteritum'] and w['perfekt']):
        g.append('verb forms')
    if not w['en']:
        g.append('en')
    if not w['ipa']:
        g.append('ipa')
    if not w['example_de']:
        g.append('example')
    elif not w['example_uk']:
        g.append('example uk')
    if not w['importance']:
        g.append('importance')
    if not w['freq_rank']:
        g.append('rank')
    if not w['topics']:
        g.append('topic' if not w['topics_review'] else 'topic (only for review)')
    return g


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--workdir', default=ROOT)
    a = ap.parse_args()
    res = subprocess.run(['supabase', 'db', 'query', '--remote', '--read-only', '--output-format', 'json',
                          '--workdir', a.workdir, SQL], capture_output=True, text=True, encoding='utf-8', check=True)
    rows = json.loads(res.stdout)['rows']
    n = len(rows)
    cnt = collections.Counter()
    out = []
    mism = []
    for w in rows:
        g = gaps(w)
        cnt.update(g)
        if not g:
            cnt['complete'] += 1
        flags = w['unverified_fields'] or []
        if flags:
            cnt['open review flags'] += 1
        rank = w['freq_rank']
        if w['level'] in LEVEL_EXPECT and rank and rank > LEVEL_EXPECT[w['level']] * 3:
            mism.append((w, f'{w["level"]} but rank {rank}'))
        if w['level'] == 'B2+' and rank and rank <= 500:
            mism.append((w, f'B2+ but rank {rank}'))
        out.append({'id': w['id'], 'lemma': w['lemma'], 'pos': w['pos'], 'level': w['level'],
                    'freq_rank': rank or '', 'gaps': ','.join(g), 'review_flags': ','.join(flags)})
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, 'audit.tsv'), 'w', encoding='utf-8', newline='') as fh:
        wr = csv.DictWriter(fh, fieldnames=list(out[0]), delimiter='\t', lineterminator='\n')
        wr.writeheader()
        wr.writerows(out)
    levels = collections.Counter(w['level'] for w in rows)
    pct = lambda k: f'{cnt[k]:,} ({cnt[k] * 100 / n:.0f}%)'
    lines = ['# Word card audit (tools/corpus/audit.py)', '',
             f'Active words: {n:,}. Complete cards (no gap below): {pct("complete")}.', '',
             '| Missing on the card | Words |', '|---|---|']
    for k in ('level', 'article', 'plural', 'verb forms', 'en', 'ipa', 'example', 'example uk', 'importance',
              'rank', 'topic', 'topic (only for review)', 'open review flags'):
        lines.append(f'| {k} | {pct(k)} |')
    lines += ['', 'Levels: ' + ', '.join(f'{k} {v:,}' for k, v in sorted(levels.items(), key=lambda x: str(x[0]))),
              '', f'## Level vs frequency, worth a look ({len(mism)} words)', '',
              'Levels are not changed automatically (no open CEFR list); these are only hints.', '']
    lines += [f'- id {w["id"]} *{w["lemma"]}* ({w["pos"]}): {why}' for w, why in mism[:60]]
    if len(mism) > 60:
        lines.append(f'- … {len(mism) - 60} more in audit.tsv (filter by level and freq_rank)')
    with open(os.path.join(OUT, 'audit.md'), 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines) + '\n')
    print('\n'.join(lines[:22]))


if __name__ == '__main__':
    main()
