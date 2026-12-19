"""Import the offline classification (batch_NNN.json) into Supabase.

Idempotent: the database function classification_import() compares every word with what is
already stored. Running the same batch twice changes nothing the second time. It never
overwrites or removes a tag with status 'verified' or one an admin set, never re-adds a tag an
admin rejected, and logs every change in classification_log (trigger). The protection lives in
the DB, not in this script.

Modes
  python -X utf8 tools/classification/import.py                 dry run: checks the files, no network
  python -X utf8 tools/classification/import.py --apply         sign in as admin (email + password typed
                                                                in this terminal, never stored) and import
  python -X utf8 tools/classification/import.py --apply --dry-run-db
                                                                same, but the DB only counts (writes nothing)
  python -X utf8 tools/classification/import.py --sql OUT.sql   write one SQL file for
                                                                supabase db query --remote --yes -f OUT.sql
Options
  --batches 1-16,20            only these batches (default: all batch_NNN.json present)
  --with-proposals             also send proposed new topics (+slug). Only slugs that already exist
                               as tags in the DB are imported (the rest are counted as unknown);
                               they always arrive as needs_review (confidence 0.6).

Uses the project URL and the publishable key from js/config.js (both public). No secret key.
A report is written to tools/classification/reports/import_<time>.txt.
"""
import argparse
import datetime
import getpass
import glob
import json
import os
import re
import sys
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
REPORT = []
COUNTS = ('words', 'skipped_words', 'added', 'updated', 'removed', 'unchanged', 'kept_verified',
          'kept_admin', 'skipped_rejected', 'unknown_tags', 'marked_classified')


def out(*a):
    line = ' '.join(str(x) for x in a)
    print(line)
    REPORT.append(line)


def config():
    src = open(os.path.join(ROOT, 'js', 'config.js'), encoding='utf-8').read()
    url = re.search(r"SUPABASE_URL\s*=\s*['\"]([^'\"]+)", src).group(1).rstrip('/')
    key = re.search(r"SUPABASE_PUBLISHABLE_KEY\s*=\s*['\"]([^'\"]+)", src).group(1)
    if key.startswith('sb_secret_') or 'service_role' in key:
        sys.exit('js/config.js must contain only the publishable key.')
    return url, key


def parse_ranges(spec):
    want = set()
    for part in spec.split(','):
        a, _, b = part.strip().partition('-')
        want.update(range(int(a), int(b or a) + 1))
    return want


def load(batches, with_proposals):
    files = sorted(glob.glob(os.path.join(HERE, 'batch_[0-9][0-9][0-9].json')))
    result = []
    for f in files:
        n = int(os.path.basename(f)[6:9])
        if batches and n not in batches:
            continue
        data = json.load(open(f, encoding='utf-8'))
        rows = []
        for it in data['items']:
            tags = list(it.get('tags') or [])
            tconf = dict(it.get('tag_confidence') or {})
            if with_proposals:
                for p in it.get('proposed_tags') or []:
                    if p not in tags:
                        tags.append(p)
                        tconf[p] = 0.6
            row = {'vocab_id': it['vocab_id'], 'tags': tags, 'confidence': it['confidence']}
            if tconf:
                row['tag_confidence'] = tconf
            rows.append(row)
        result.append((data['batch'], data.get('model'), rows))
    return result


def check(batches):
    problems, seen = 0, set()
    for name, _, rows in batches:
        for r in rows:
            if r['vocab_id'] in seen:
                out(f'  {name}: duplicate vocab_id {r["vocab_id"]}')
                problems += 1
            seen.add(r['vocab_id'])
            if len(r['tags']) > 4 or not 0 <= r['confidence'] <= 1:
                out(f'  {name}: bad row {r}')
                problems += 1
    return problems, len(seen)


class Api:
    def __init__(self, url, key):
        self.url, self.key, self.token = url, key, None

    def call(self, method, path, body=None):
        h = {'apikey': self.key, 'Content-Type': 'application/json'}
        if self.token:
            h['Authorization'] = 'Bearer ' + self.token
        data = json.dumps(body, ensure_ascii=False).encode('utf-8') if body is not None else None
        req = urllib.request.Request(self.url + path, data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=180) as res:
                raw = res.read().decode('utf-8')
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            raise SystemExit(f'HTTP {e.code} {path}: {e.read().decode("utf-8", "replace")}')

    def login(self):
        email = os.environ.get('DWL_ADMIN_EMAIL') or input('Admin email (your login on the site): ').strip()
        password = getpass.getpass('Password (not shown, not stored): ')
        print(f'(received {len(password)} characters)')
        if not password:
            raise SystemExit('Empty password: run the command in a normal Windows PowerShell window.')
        self.token = self.call('POST', '/auth/v1/token?grant_type=password',
                               {'email': email, 'password': password})['access_token']
        if self.call('POST', '/rest/v1/rpc/is_admin', {}) is not True:
            raise SystemExit('This account is not an active admin (profiles.role = admin).')
        print('Signed in as admin.')


def sql_literal(s):
    return "'" + s.replace("'", "''") + "'"


def write_sql(path, batches):
    lines = ['-- Generated by tools/classification/import.py --sql. Run with:',
             '--   supabase db query --remote --yes -f ' + path.replace(chr(92), '/'),
             '-- Idempotent; never overwrites verified/admin tags (enforced in classification_import).',
             'select b.batch, public.classification_import(b.rows::jsonb, b.batch, b.model) as result from (values']
    vals = []
    for name, model, rows in batches:
        vals.append(f'  ({sql_literal(name)}, {sql_literal(json.dumps(rows, ensure_ascii=False))}, '
                    f'{sql_literal(model or "")})')
    lines.append(',\n'.join(vals))
    lines.append(') as b(batch, rows, model);')
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(lines) + '\n')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--apply', action='store_true')
    ap.add_argument('--dry-run-db', action='store_true')
    ap.add_argument('--sql')
    ap.add_argument('--batches')
    ap.add_argument('--with-proposals', action='store_true')
    a = ap.parse_args()

    batches = load(parse_ranges(a.batches) if a.batches else None, a.with_proposals)
    if not batches:
        sys.exit('No batch_NNN.json files found.')
    problems, words = check(batches)
    tagged = sum(1 for _, _, rows in batches for r in rows if r['tags'])
    out(f'{len(batches)} batches ({batches[0][0]} … {batches[-1][0]}), {words} words, {tagged} with tags, '
        f'{problems} problems')
    if problems:
        sys.exit('Fix the problems first.')

    if a.sql:
        write_sql(a.sql, batches)
        out(f'SQL written to {a.sql}')
        return
    if not a.apply:
        out('Dry run only (no network). Add --apply to import.')
        return

    api = Api(*config())
    api.login()
    total = dict.fromkeys(COUNTS, 0)
    unknown = set()
    for name, model, rows in batches:
        res = api.call('POST', '/rest/v1/rpc/admin_classification_import',
                       {'p_rows': rows, 'p_batch': name, 'p_model': model, 'p_dry_run': a.dry_run_db})
        for k in COUNTS:
            total[k] += res.get(k, 0)
        unknown.update(res.get('unknown_slugs') or [])
        out(f'{name}: ' + ', '.join(f'{k}={res.get(k, 0)}' for k in COUNTS))
    out('TOTAL: ' + ', '.join(f'{k}={v}' for k, v in total.items()))
    if unknown:
        out('Unknown slugs (not in the tags table, skipped): ' + ', '.join(sorted(unknown)))
    if a.dry_run_db:
        out('DB dry run: nothing was written.')
    stats = api.call('POST', '/rest/v1/rpc/admin_tag_stats', {})
    out('Stats after import: ' + json.dumps({k: v for k, v in stats.items() if k != 'tags'}, ensure_ascii=False))

    os.makedirs(os.path.join(HERE, 'reports'), exist_ok=True)
    rp = os.path.join(HERE, 'reports', 'import_' + datetime.datetime.now().strftime('%Y%m%d_%H%M%S') + '.txt')
    with open(rp, 'w', encoding='utf-8') as f:
        f.write('\n'.join(REPORT) + '\n')
    print('Report:', rp)


if __name__ == '__main__':
    main()
