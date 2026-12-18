# Progress

## Session 1 — Audit and architecture (2026-12-18)

**Done**
- Audited `js/app.js`, `js/forms.js`, `sw.js`, `index.html`, `tools/`, `data/words.json` (field fill rates, rank distribution, localStorage keys).
- Verified `ts-fsrs@5.4.2` and `6.0.1` load from jsDelivr `+esm` in a browser without a bundler and produce identical schedules.
- Decisions approved by Taras: Edge Function scheduling, ts-fsrs 5.4.2, rank-based corpora, defaults (corpus 5000, 10 new/day), practice modes kept, custom words → proposals, IPA/examples via session 8b with review marker, B2+ kept, DeReWo downloaded by Claude in session 3, streak bonus every 7 goal days.

**Files changed**
- `docs/ARCHITECTURE.md`, `docs/CORPORA.md`, `docs/SCHEMA.md`, `docs/ROADMAP.md`, `docs/PROGRESS.md`
- `docs/adr/0001`–`0006`

**Migrations**: none.

**Tests run**: data statistics script over `data/words.json`; ts-fsrs ESM smoke test in a local browser page.

**Open issues**
- `index.html` meta ("6000+") and README counts are stale (fixed in session 3).
- `PROMPTS.md` is untracked in git.

**Needs Taras**
- Before session 2: create a Supabase project (EU region, e.g. Frankfurt) and keep the project URL and publishable key ready. Never paste the service-role key into the chat or the repo.

## Session 2 — Supabase foundation, auth, profiles, i18n core (2026-12-18)

**Done**
- Migrations: all enum types from SCHEMA.md §1; `profiles` (SCHEMA.md §2.1 columns and checks, defaults corpus 5000 / 10 new / goal 20 / `Europe/Berlin` / leaderboard visible), `updated_at` trigger, time-zone validation trigger (`pg_timezone_names`), `handle_new_user` trigger on `auth.users` (takes only `display_name`, `ui_language`, `leaderboard_visible` from signup metadata; never role/status), backfill for users who signed up earlier, `is_admin()` / `is_active()` (SECURITY DEFINER, stable, `search_path = ''`), column-level `UPDATE` grants, RLS per SCHEMA.md §4 (select own or admin; update own only while active; no insert/delete).
- Frontend shell (no bundler): importmap with `@supabase/supabase-js@2.120.1` from jsDelivr `+esm` (latest 2.x on 2026-12-18; verified loading in the browser), `js/main.js`, `js/core/{router,auth,supabase,i18n,dom,errors}.js`. Hash routes `#login`, `#register`, `#confirm`, `#forgot`, `#reset`, `#account` (session guard), `#admin/users` (session + `is_admin()` RPC guard). Legacy `js/app.js` keeps its routes; it skips routes owned by the shell (`window.DWLRouter.owns`).
- Auth: register (display name, password ≥ 8 + repeat, leaderboard checkbox), confirmation notice with 60 s resend cooldown, login (resend button on "email not confirmed"), logout on this device only (`scope: 'local'`, other browsers stay logged in), forgot password (same answer for unknown emails), reset page. Email links `?token_hash=…&type=…` are consumed by `verifyOtp()` before the router starts and removed from the URL; default Supabase `#access_token` links and `#error=…` links are handled as a fallback until the templates are pasted. Session restore from localStorage (`dwl.auth`).
- Account page: display name, leaderboard visibility, UI language, translation language (uk/en/both), new words per day (5–50), daily goal (5–500), time zone. Saving also updates the legacy `trLang` / `newPerDay` settings so the old views follow.
- Admin → Users: read-only profile list (RLS lets only admins read other rows). Role/status actions stay in session 7.
- i18n core: `t(key, vars)`, `setLang`, `[data-i18n]`; `i18n/uk.json`, `i18n/en.json` (106 keys each). Header language switch (UK/EN) for everyone; stored in `profiles.ui_language` when logged in. Legacy views are still Ukrainian-only until session 9.
- Service worker: `CACHE = 'wortschatz-v5'`, new modules and dictionaries pre-cached, pinned jsDelivr modules cache-first, Supabase calls never cached. Assets bumped to `?v=3`.
- `docs/EMAIL_TEMPLATES.md`: uk/en templates with `token_hash` links.

**Files changed**
- New: `supabase/migrations/20261218160000_types.sql`, `supabase/migrations/20261218160100_profiles.sql`, `supabase/tests/rls_profiles.sql`, `js/config.js`, `js/config.example.js`, `js/main.js`, `js/core/*.js`, `js/views/account.js`, `js/views/auth/*.js`, `js/admin/users.js`, `i18n/uk.json`, `i18n/en.json`, `docs/EMAIL_TEMPLATES.md`, `.claude/launch.json` (local static server on port 8000).
- Changed: `index.html` (importmap, module script, header auth bar, `?v=3`), `js/app.js` (skips shell routes; `window.LegacyApp.setSetting`), `css/style.css` (auth/account styles), `sw.js`, `docs/ROADMAP.md`, `docs/PROGRESS.md`.

**Migrations**: `20261218160000_types.sql`, `20261218160100_profiles.sql`, applied by Taras with the Supabase CLI on 2026-12-18.

**Tests run**
- Local browser (`python -m http.server 8000`, against the real project): shell boots without errors; register/login/forgot/reset/confirm render in uk and en, also at 375 px width; `#account` and `#admin/users` redirect to `#login/…` without a session; wrong login → "Неправильна пошта або пароль." from the real Auth API; a fake `?token_hash=…&type=recovery` is removed from the URL and ends on `#forgot` with "link expired"; `#reset` without a session shows "request a new link"; legacy `#today` still renders.
- `supabase/tests/rls_profiles.sql` run by Taras in the SQL Editor on 2026-12-18: **PASS** (A cannot read/update B, cannot set own role/status/local_migrated_at, cannot insert/delete; anon denied; deactivated user read-only; admin reads all).
- Pushed to GitHub Pages on 2026-12-18 (Taras delegated the choice): live site serves the new shell; `#login` renders; all `sw.js` pre-cache files return 200. (The built-in test browser cannot register any service worker, also not Google's sample, so SW install was not checked live.)
- Taras on the live site: registration + email confirmation, admin role via SQL, `#admin/users` list, account save (15 / Europe/Kyiv), client range check (60 rejected), EN switch.
- Fixed after Taras's check: the header language switch re-rendered the account page before saving `ui_language`, so the select showed the old language (a later Save would have reverted it). Now saves first; `main.js?v=4`, `CACHE = 'wortschatz-v6'`.
- Acceptance by Taras on the live site, 2026-12-18, all passed: signup → email confirmation (default Supabase email, `#access_token` fallback) → login; account changes visible in a second browser (incognito) after reload; logout in one browser keeps the other logged in; forgot password → default reset email → `#reset` → new password works, old one rejected; language switch fix confirmed.

**Open issues**
- Module files under `js/core`, `js/views` are imported without `?v=`; after a deploy a browser may use a cached copy for up to 10 minutes (GitHub Pages cache). The SW cache bump covers installed PWAs.
- Header on phones: the legacy tab row scrolls sideways; the new account icon sits at the right end. Navigation redesign is session 9.
- `index.html` meta "6000+" and README counts still stale (session 3).

**Needs Taras**
1. **Apply the migrations with the Supabase CLI** (PowerShell, in the project folder). The database password is typed only into your own terminal; never send it or the secret key to Claude.
   - Install (once): `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, `irm get.scoop.sh | iex`, `scoop bucket add supabase https://github.com/supabase/scoop-bucket.git`, `scoop install supabase`
   - `supabase login`
   - `supabase init` (creates `supabase/config.jsonc`; answer "N" to the editor-settings questions)
   - `supabase link --project-ref pmjyxoerszutonbfvzdf`
   - `supabase db push --linked --dry-run`, then `supabase db push --linked` (CLI 3.x defaults to a local database without `--linked`)
   - Done 2026-12-18: both migrations applied; checked via the public API (`is_admin()` → false for anon, `is_active()` and `profiles` → 42501 for anon).
2. **Run the RLS test**: Dashboard → SQL Editor → paste `supabase/tests/rls_profiles.sql` → Run. Expected last row: `rls_profiles: PASS`. Any `FAIL n: …` error names the failed check; the test users are rolled back automatically. Done 2026-12-18: PASS. (The editor shows a "destructive operations" warning because the test deletes its own two temporary users; confirm with Run query.)
3. **Email templates** (only after step 4: the dashboard locks template editing until custom SMTP is set up): paste the three templates from `docs/EMAIL_TEMPLATES.md` (Confirm signup, Reset password, Change email address) into Authentication → Emails. Until then the default English emails are sent; the app handles their `#access_token=…` links (confirmation → `#account`, recovery → `#reset`).
4. **SMTP** (still open; needed before the templates in step 3 and before other people can sign up): Authentication → Emails → SMTP Settings → enable custom SMTP (e.g. Brevo, Resend, Postmark, or a Gmail app password), sender e.g. `noreply@…`. Without it Supabase sends only a few emails per hour and only to members of your Supabase team, so a second test user on another address gets no confirmation email. After SMTP, raise the email rate limit (Authentication → Rate Limits).
5. **Password length** (Taras, 2026-12-18): Authentication → Providers → Email → minimum password length 8 (the app already asks for 8; the server default is 6).
6. **Make your account admin** (done 2026-12-18), SQL Editor:
   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'YOUR-EMAIL');
   select display_name, role, status from public.profiles where role = 'admin';
   ```
   Then reload the site: an "Адмін" link appears in the header (`#admin/users`).
7. **Acceptance check** (done 2026-12-18, all passed): register at the site → confirm from the email → log in in two browsers → change something on `#account` and see it in the other browser after reload → log out in one (the other stays logged in) → "Забули пароль?" → set a new password from the email.

## Session 3 — Vocabulary in Supabase, admin vocabulary (2026-12-18)

**Done** (code; the database part waits for Taras, see below)
- Migrations: `vocabulary` (id = words.json `n`, sequence from 12241, `vocab_fold()` = lower + ß→ss + `unaccent`, `search_text` / `updated_at` / `needs_classification` trigger, `pg_trgm` GIN index, unique `(lower(lemma), pos, article)` for active/proposed, all SCHEMA.md indexes, length checks), BEFORE DELETE and BEFORE TRUNCATE triggers that block deletes (archive instead), `vocabulary_audit_log` + SECURITY DEFINER audit trigger (actor, action insert/update/approve/reject/archive/restore, changed fields, old/new row, source admin_ui/import/proposal), column grants (users can never touch `status`, `created_by`), RLS: anon active only; users active + own proposed/rejected; only admins insert/update; nobody deletes.
- RPCs: `vocab_delta()` (client sync, keyset on `(updated_at, id)`, archived rows as ids only, proposals never), `propose_word()` (active users, 50/day), `admin_vocab_search/stats/history/save/set_status/import/import_base`, all with an explicit `is_admin()` check raising 42501.
- `tools/derewo_gaps.py` (replaces `tools/derewo.py`, whose parser missed entries like `jede(r,s)`): DeReWo downloaded to git-ignored `tools/derewo/`; 26 derived ranks (`data/derived_ranks.tsv`), 214 words stay unranked, 6,543 missing TOP-15000 lemmas (`data/missing_top15000.tsv`, 181 with translations from `tools/candidates.tsv`, the rest without — never guessed). Source, SHA-256 and licence in `docs/DATA_SOURCES.md`; results in CORPORA.md §4.
- `tools/import_vocab.py`: validation report (12,223 rows, ids 1–12240 with 17 gaps, 0 duplicates lemma+POS+article, 0 invalid POS/level/article, 0 missing uk, 6 missing en, 214 missing rank, 0 proposal clashes); `--apply` signs in with the admin's own account (password typed only in the terminal; no service-role key anywhere) and calls `admin_vocab_import_base` in batches of 500 (insert-only, `--overwrite` must be asked for); `--proposals` adds the TSV as `status = 'proposed'`; `--verify` compares the public table with words.json.
- ADR 0001 delivery: `tools/export_vocab.py` → `data/vocab-snapshot.json` (12,223 rows, 2.2 MB; built with `--local` for now, so `snapshot_at = null`); `js/data/vocab.js`: IndexedDB → snapshot → `vocab_delta` pages of 1,000, 2-minute overlap, archived rows removed, `dwl:vocab-change` event. The legacy `js/app.js` now gets its words from this module instead of `data/words.json`.
- Local custom words: ids move once to 1,000,001+ (with their progress) so they never collide with shared ids 12241+; a backup is stored first in `localStorage['dwl.backup.customRemap']`.
- New route `#vocab` (tab "Словник"/"Vocabulary"): search de/uk/en (folded like the server), filters POS / level / TOP-N or custom rank range, sort by rank / A–Z / number / newest, windowed list (fixed 60 px rows, ~40 rows in the DOM), word dialog with "not checked" markers (e.g. derived ranks).
- New route `#admin/vocab` (+ sub-navigation with `#admin/users`): views all / proposed / incomplete / duplicates, filters, server paging with counts, edit/create dialog (all fields, alternatives, unverified flags, status buttons, change history), bulk approve/reject/archive/restore, CSV/TSV import with dry-run preview (DB and in-file duplicates, ignored columns) and status proposed/active, CSV/JSON export of the current filter.
- 158 new i18n keys (uk + en, 264 each). `tools/convert.py` and `tools/derewo.py` removed. README numbers and `index.html` meta ("12 000+") updated. `css/style.css?v=4`, `app.js?v=4`, `main.js?v=5`, i18n `?v=2`, `CACHE = 'wortschatz-v7'` (pre-caches the snapshot instead of words.json).

**Files changed**
- New: `supabase/migrations/20261218170000_vocabulary.sql`, `supabase/migrations/20261218170100_vocabulary_rpc.sql`, `supabase/tests/rls_vocabulary.sql`, `tools/derewo_gaps.py`, `tools/import_vocab.py`, `tools/export_vocab.py`, `data/derived_ranks.tsv`, `data/missing_top15000.tsv`, `data/vocab-snapshot.json`, `js/data/vocab.js`, `js/views/vocab.js`, `js/admin/vocab.js`, `js/admin/nav.js`, `docs/DATA_SOURCES.md`.
- Changed: `index.html`, `sw.js`, `css/style.css`, `js/app.js`, `js/main.js`, `js/core/router.js` (route loader gets the argument), `js/core/dom.js` (`openDialog`, `download`), `js/core/i18n.js`, `js/admin/users.js`, `i18n/uk.json`, `i18n/en.json`, `.gitignore`, `README.md`, `docs/SCHEMA.md`, `docs/CORPORA.md`, `docs/ROADMAP.md`.
- Removed: `tools/convert.py`, `tools/derewo.py`.

**Migrations**: `20261218170000_vocabulary.sql`, `20261218170100_vocabulary_rpc.sql`, applied by Taras with the Supabase CLI on 2026-12-18.

**Tests run**
- `python tools/import_vocab.py`: report as above, exit 0. `python tools/export_vocab.py --local`: 12,223 rows.
- Local browser (`python -m http.server`, real project without the new tables): legacy app boots from the snapshot via `js/data/vocab.js` ("Знайдено слів: 12223"), `#word/116` works; delta sync fails softly (`vocab_delta` not found yet) and the local copy is kept; `#vocab` search "strasse" → Straße/Hauptstraße…, "вулиця" → 5 hits, windowing keeps ~38 rows in the DOM at row 8,000, word dialog shows "≈98 … not checked" for the derived rank of *jeder*; 375 px layout; `#admin/vocab` without a session → `#login/admin/vocab`. Admin page rendered with stubbed RPC responses: stats, 50-row page + pager, edit dialog payload, history, import preview (new / DB duplicate / in-file duplicate / ignored column).
- **Not run:** the SQL itself (no Postgres on this machine) and `supabase/tests/rls_vocabulary.sql`; the import and the live admin page need the migrations first.

- Taras ran `python tools/import_vocab.py --apply --proposals` on 2026-12-18 (in a normal Windows PowerShell window; the terminal inside the Claude app did not pass the hidden password, so the script now prints how many characters it received): proposals new 6543, invalid 0; `database active words: 12223; words.json: 12223; missing ids: 0; lemma differs: 0`.
- Read-only checks via the public API afterwards: anon sees 12,223 active words and 0 proposals; 4,193 active words with rank ≤ 5000; 26 derived ranks. (Anonymous write attempts against the live database were not run from here; they are covered by the RLS test.)
- `data/vocab-snapshot.json` regenerated from the database (`snapshot_at 2026-12-18T16:37:58.850824Z`), `SNAPSHOT_VERSION = 2`, `CACHE = 'wortschatz-v8'`; local browser: cold start from the new snapshot, `vocab_delta` sync returns 0 changes.

- Pushed to GitHub Pages on 2026-12-18 (Taras: «Так, пуш»): live `sw.js` = `wortschatz-v8`, all new files return 200; live `#vocab` shows «12 223 з 12 223 слів … оновлено 18.12.2026» (delta sync against the real table works). The built-in test browser cannot register service workers (same as session 2).

- 2026-12-18, Supabase Dashboard (Taras signed in, Claude ran it in the built-in browser): `supabase/tests/rls_vocabulary.sql` → `rls_vocabulary: PASS`.
- Read-only settings check: migrations applied = 20261218160000 types, 20261218160100 profiles, 20261218170000 vocabulary, 20261218170100 vocabulary_rpc; RLS on for profiles (2 policies), vocabulary (4), vocabulary_audit_log (1); every SECURITY DEFINER function in public has a fixed search_path; anon cannot execute any `admin_*` function; 1 admin, 1 user; vocabulary active 12,223, proposed 6,543; audit log 18,766 rows (source import); extensions pg_trgm/unaccent in `extensions`. Auth: Site URL = the Pages URL, redirect URLs = Pages URL/** and http://localhost:8000/**; custom SMTP still off.
- Security Advisor: 0 errors, 15 warnings. 14 are "SECURITY DEFINER function executable by anon/signed-in users" for `is_admin`, `is_active`, `vocab_delta`, `propose_word`, `vocab_require_admin` and the `admin_vocab_*` RPCs: by design (each admin RPC checks `is_admin()` and raises 42501, proven by the RLS test). 1 is "Leaked password protection disabled" (paid-plan Auth setting).
- Live admin check (Taras signed in, Claude drove the built-in browser): Admin → Словник, word #181 Haus, en changed to "house; home; building (test)" and saved → «Історія змін» showed "Змінено … · Taras · адмінка  en: house; home; building → … (test)"; then en restored to "house; home; building" (both edits stay in the audit log). Search by Enter and by button works.

**Open issues**
- `#words` (legacy, with Leitner status filters) and `#vocab` coexist until session 4.
- 6,362 proposals have no translation and many are proper nouns or regional/sports terms (DeReWo is a newspaper/Wikipedia corpus): they need admin triage (bulk reject works on a page of 50 at a time).
- Admin bulk actions work per page (50); a "select all results" option may be needed for the 6,543 proposals.

**Needs Taras**
1. (done 2026-12-18) Apply the migrations: `supabase db push --linked --dry-run`, then `supabase db push --linked` (the list must show the two `20261218170…` files).
2. (done 2026-12-18, PASS) Run the RLS test: SQL Editor → paste `supabase/tests/rls_vocabulary.sql` → Run → confirm "Run query". Expected last row `rls_vocabulary: PASS`; a `FAIL n: …` error names the check (nothing is kept either way).
3. (done 2026-12-18) Import the words: `python tools/import_vocab.py --apply --proposals` in the project folder; enter your admin email and password **in the terminal only**. Expected: base import inserted 12223, proposals new 6543, then "database active words: 12223; … missing ids: 0". Re-running is safe (nothing is inserted twice, nothing is overwritten).
4. (done 2026-12-18) Check on the site: `#vocab` shows 12,223 words; `#admin/vocab` → edit a word → the "Change history" of that word shows your edit.
5. Push when ready (commit is local only).
