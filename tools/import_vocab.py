"""Import data/words.json into public.vocabulary (ADR 0001, session 3).

    python tools/import_vocab.py                 validation report only (no network)
    python tools/import_vocab.py --apply         report, then import the 12,223 words with id = n
    python tools/import_vocab.py --apply --proposals
                                                 also add data/missing_top15000.tsv as status 'proposed'
    python tools/import_vocab.py --verify        compare the database with words.json (public read)

Safety:
- No secret key is needed or read. --apply signs in with YOUR admin account of the site
  (email + password typed into this terminal only; nothing is stored or printed) and calls the
  admin RPCs admin_vocab_import_base / admin_vocab_import, which check is_admin() in the database.
- Idempotent: existing ids are left untouched (admin edits are never undone). --overwrite
  replaces changed rows with the words.json version and must be asked for explicitly.
- Nothing is ever deleted or renumbered.

Uses the project URL and publishable key from js/config.js (both public).
The report is also written to tools/reports/import_vocab.txt (git-ignored).
"""
import argparse
import collections
import csv
import getpass
import json
import os
import re
import sys
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXPECTED = 12223
BATCH = 500
POS = {'Substantiv', 'Verb', 'Adjektiv', 'Adverb', 'Präposition', 'Pronomen', 'Konjunktion', 'Interjektion',
       'Numerale', 'Artikel', 'Partikel', 'Wendung'}
LEVELS = {'A1', 'A2', 'B1', 'B2', 'B2+', 'C1', 'C2'}
MAXLEN = {'lemma': 120, 'uk': 500, 'en': 500, 'plural': 200, 'ipa': 200, 'praeteritum': 200, 'perfekt': 200,
          'steigerung': 200, 'rektion': 500, 'example_de': 1000, 'example_uk': 1000, 'notes': 2000}
# words.json short field → vocabulary column
MAP = [('w', 'lemma'), ('a', 'article'), ('p', 'plural'), ('t', 'pos'), ('l', 'level'), ('uk', 'uk'), ('en', 'en'),
       ('ipa', 'ipa'), ('prt', 'praeteritum'), ('prf', 'perfekt'), ('stg', 'steigerung'), ('rek', 'rektion'),
       ('bde', 'example_de'), ('buk', 'example_uk'), ('no', 'notes')]


def out(*a):
    print(*a)
    REPORT.append(' '.join(str(x) for x in a))


REPORT = []


def config():
    src = open(os.path.join(ROOT, 'js', 'config.js'), encoding='utf-8').read()
    url = re.search(r"SUPABASE_URL\s*=\s*['\"]([^'\"]+)", src).group(1).rstrip('/')
    key = re.search(r"SUPABASE_PUBLISHABLE_KEY\s*=\s*['\"]([^'\"]+)", src).group(1)
    if key.startswith('sb_secret_') or 'service_role' in key:
        sys.exit('js/config.js must contain only the publishable key.')
    return url, key


def load_words():
    data = json.load(open(os.path.join(ROOT, 'data', 'words.json'), encoding='utf-8'))
    return [dict(zip(data['fields'], r)) for r in data['rows']]


def load_tsv(name):
    with open(os.path.join(ROOT, 'data', name), encoding='utf-8') as fh:
        return list(csv.DictReader(fh, delimiter='\t'))


def s(v):
    return v.strip() if isinstance(v, str) else v


def build_base(words, derived):
    dmap = {int(d['id']): d for d in derived}
    rows = []
    for w in words:
        r = {'id': w['n']}
        for k, col in MAP:
            v = s(w.get(k, ''))
            r[col] = v if v else None
        r['uk'] = r['uk'] or ''
        r['importance'] = w['h'] if isinstance(w['h'], int) and 1 <= w['h'] <= 5 else None
        r['alt_uk'], r['alt_en'] = [], []
        unverified = []
        if w['fr']:
            r['freq_rank'], r['freq_class'], r['rank_source'] = w['fr'], w['fk'], 'derewo'
        elif w['n'] in dmap:
            d = dmap[w['n']]
            r['freq_rank'], r['freq_class'], r['rank_source'] = int(d['freq_rank']), int(d['freq_class']), 'derived'
            unverified.append('rank')
        else:
            r['freq_rank'] = r['freq_class'] = r['rank_source'] = None
        r['unverified_fields'] = sorted(unverified)
        rows.append(r)
    return rows


def build_proposals(missing):
    rows = []
    for m in missing:
        flags = ['uk', 'en', 'level'] if m['confidence'] != 'none' else ['uk', 'en', 'pos', 'level']
        rows.append({
            'lemma': m['lemma'], 'pos': m['pos'] or None, 'article': m['article'] or None,
            'plural': m['plural'] or None, 'level': m['level'] or None, 'uk': m['uk'] or '',
            'en': m['en'] or None, 'praeteritum': m['praeteritum'] or None, 'perfekt': m['perfekt'] or None,
            'freq_rank': int(m['freq_rank']), 'freq_class': int(m['freq_class']), 'rank_source': 'derewo',
            'unverified_fields': sorted(flags),
        })
    return rows


def validate(rows, proposals):
    out(f'words.json rows: {len(rows)} (expected {EXPECTED})')
    ids = [r['id'] for r in rows]
    out(f'ids: {min(ids)}–{max(ids)}, unique {len(set(ids))}, gaps {max(ids) - min(ids) + 1 - len(set(ids))}')
    problems = 0
    if len(rows) != EXPECTED or len(set(ids)) != len(ids):
        out('ERROR: row count or duplicate ids'); problems += 1
    if max(ids) >= 12241:
        out('ERROR: an id >= 12241 collides with the new-id sequence'); problems += 1

    key = collections.Counter((r['lemma'].lower(), r['pos'] or '', r['article'] or '') for r in rows)
    dups = [k for k, c in key.items() if c > 1]
    out(f'duplicates (lemma + POS + article): {len(dups)}')
    for k in dups:
        out('  dup', k)
    problems += len(dups)

    same_lemma = collections.Counter(r['lemma'].lower() for r in rows)
    out(f'same lemma with different POS/article (shown in Admin → duplicates, not an error): '
        f'{sum(1 for c in same_lemma.values() if c > 1)}')

    bad = [r for r in rows if r['pos'] not in POS or r['level'] not in LEVELS
           or (r['article'] and r['article'] not in ('der', 'die', 'das'))]
    out(f'invalid POS / level / article: {len(bad)}')
    for r in bad[:50]:
        out('  invalid', r['id'], r['lemma'], r['pos'], r['level'], r['article'])
    problems += len(bad)

    too_long = [(r['id'], c) for r in rows for c, n in MAXLEN.items() if r.get(c) and len(r[c]) > n]
    out(f'too long for the column limits: {len(too_long)}')
    for x in too_long[:50]:
        out('  long', *x)
    problems += len(too_long)

    no_uk = [r for r in rows if not r['uk']]
    no_en = [r for r in rows if not r['en']]
    out(f'missing uk: {len(no_uk)}')
    for r in no_uk:
        out('  no uk', r['id'], r['lemma'])
    problems += len(no_uk)
    out(f'missing en: {len(no_en)} (allowed; listed in Admin → incomplete)')
    for r in no_en:
        out('  no en', r['id'], r['lemma'])

    src = collections.Counter(r['rank_source'] or 'none' for r in rows)
    out(f"rank: derewo {src['derewo']}, derived {src['derived']} (flagged 'rank'), missing {src['none']}")
    for r in rows:
        if not r['freq_rank']:
            out('  no rank', r['id'], r['lemma'], r['pos'])

    out(f'proposals from data/missing_top15000.tsv: {len(proposals)}, '
        f"with a translation: {sum(1 for p in proposals if p['uk'])}")
    pk = collections.Counter((p['lemma'].lower(), p['pos'] or '', p['article'] or '') for p in proposals)
    clash = [k for k in pk if k in key]
    out(f'proposals that clash with base words: {len(clash)}')
    problems += len(clash)
    return problems


class Api:
    def __init__(self, url, key):
        self.url, self.key, self.token = url, key, None

    def call(self, method, path, body=None, headers=None):
        h = {'apikey': self.key, 'Content-Type': 'application/json'}
        if self.token:
            h['Authorization'] = 'Bearer ' + self.token
        h.update(headers or {})
        data = json.dumps(body, ensure_ascii=False).encode('utf-8') if body is not None else None
        req = urllib.request.Request(self.url + path, data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=120) as res:
                raw = res.read().decode('utf-8')
                return res.status, (json.loads(raw) if raw else None), dict(res.headers)
        except urllib.error.HTTPError as e:
            raw = e.read().decode('utf-8', 'replace')
            try:
                detail = json.loads(raw)
            except ValueError:
                detail = raw
            raise SystemExit(f'HTTP {e.code} {path}: {detail}')

    def login(self):
        email = os.environ.get('DWL_ADMIN_EMAIL') or input('Admin email (your login on the site): ').strip()
        password = getpass.getpass('Password (not shown, not stored): ')
        print(f'(received {len(password)} characters)')
        if not password:
            raise SystemExit('Empty password: this terminal did not pass the typed characters. '
                             'Run the command in a normal Windows PowerShell window.')
        _, data, _ = self.call('POST', '/auth/v1/token?grant_type=password', {'email': email, 'password': password})
        self.token = data['access_token']
        _, is_admin, _ = self.call('POST', '/rest/v1/rpc/is_admin', {})
        if is_admin is not True:
            raise SystemExit('This account is not an active admin (profiles.role = admin).')
        print('Signed in as admin.')

    def rpc(self, name, args):
        return self.call('POST', '/rest/v1/rpc/' + name, args)[1]

    def count(self, query):
        _, _, h = self.call('GET', '/rest/v1/vocabulary?select=id&' + query,
                            headers={'Prefer': 'count=exact', 'Range': '0-0'})
        return int(h.get('Content-Range', '*/0').split('/')[-1])


def apply(api, rows, proposals, overwrite, with_proposals):
    api.login()
    tot = collections.Counter()
    for i in range(0, len(rows), BATCH):
        res = api.rpc('admin_vocab_import_base', {'p_rows': rows[i:i + BATCH], 'p_overwrite': overwrite})
        tot.update(res)
        print(f'  base {i + len(rows[i:i + BATCH])}/{len(rows)}: {res}')
    out(f"base import: inserted {tot['inserted']}, updated {tot['updated']}, unchanged {tot['unchanged']}")
    if with_proposals:
        res_tot = collections.Counter()
        for i in range(0, len(proposals), BATCH):
            res = api.rpc('admin_vocab_import', {'p_rows': proposals[i:i + BATCH], 'p_status': 'proposed',
                                                 'p_dry_run': False})
            c = collections.Counter(r['result'] for r in res)
            res_tot.update(c)
            for r in res:
                if r['result'] == 'invalid':
                    out('  invalid proposal', proposals[i + r['i'] - 1]['lemma'], r.get('reason'))
            print(f'  proposals {i + len(proposals[i:i + BATCH])}/{len(proposals)}: {dict(c)}')
        out(f"proposals: new {res_tot['new']}, already present {res_tot['duplicate']}, invalid {res_tot['invalid']}")


def verify(api, rows):
    """Public read check: every words.json id is active in the database with the same lemma."""
    db, after = {}, 0
    while True:
        _, page, _ = api.call('GET', f'/rest/v1/vocabulary?select=id,lemma,uk&order=id&id=gt.{after}&limit=1000')
        if not page:
            break
        for r in page:
            db[r['id']] = r
        after = page[-1]['id']
    missing = [r['id'] for r in rows if r['id'] not in db]
    differ = [r['id'] for r in rows if r['id'] in db and db[r['id']]['lemma'] != r['lemma']]
    base_ids = {r['id'] for r in rows}
    extra = [i for i in db if i not in base_ids]
    out(f'database active words: {len(db)}; words.json: {len(rows)}; missing ids: {len(missing)}; '
        f'lemma differs: {len(differ)}; active words added after the import: {len(extra)}')
    if missing:
        out('  missing ids (first 50):', missing[:50])
    if differ:
        out('  lemma differs (first 50, may be admin edits):', differ[:50])
    return not missing


def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except AttributeError:
        pass
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--apply', action='store_true', help='import into Supabase (asks for your admin login)')
    ap.add_argument('--proposals', action='store_true', help='with --apply: also import missing_top15000.tsv')
    ap.add_argument('--overwrite', action='store_true', help='with --apply: replace changed rows by words.json')
    ap.add_argument('--verify', action='store_true', help='compare the database with words.json (no login)')
    args = ap.parse_args()

    rows = build_base(load_words(), load_tsv('derived_ranks.tsv'))
    proposals = build_proposals(load_tsv('missing_top15000.tsv'))
    problems = validate(rows, proposals)
    url, key = config()
    api = Api(url, key)
    code = 0
    if args.apply:
        if problems:
            out(f'{problems} blocking problem(s): fix them first, nothing was imported.')
            code = 1
        else:
            apply(api, rows, proposals, args.overwrite, args.proposals)
            args.verify = True
    if args.verify and code == 0:
        api.token = None
        code = 0 if verify(api, rows) else 1
    os.makedirs(os.path.join(ROOT, 'tools', 'reports'), exist_ok=True)
    with open(os.path.join(ROOT, 'tools', 'reports', 'import_vocab.txt'), 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(REPORT) + '\n')
    sys.exit(code)


if __name__ == '__main__':
    main()
