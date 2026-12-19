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

## Session 4 — Learning engine: FSRS, Active Recall, voice, migration (2026-12-18)

**Done** (code; the database part and the Edge Functions wait for Taras, see below)
- Migrations: `user_word_progress` (ts-fsrs 5.4.2 card per user and word, `reps` as optimistic lock, `learned_at`, `source review|migration`), `review_history` (append-only: an UPDATE trigger blocks changes even for postgres; unique `(user_id, client_review_id)`), `daily_activity`, `user_stats`. RLS on all four: users read only their own rows (admins all); `anon`/`authenticated` have no INSERT/UPDATE/DELETE grants at all.
- RPCs: `apply_review()` and `apply_migration()` (SECURITY DEFINER, `search_path = ''`, executable by `service_role` only, reject deactivated accounts with 42501). `apply_review` = one transaction: duplicate `client_review_id` → no-op, stale `reps` → `conflict`, card `reps` must be expected + 1, review time no more than 1 minute in the future, then progress + history + `daily_activity` (reviews/correct/again/new cards/goal) + `user_stats` (reviews, learned, active days, streak via `recompute_streak()` in the user's time zone). No points yet (session 6). `apply_migration` = once per account (`profiles.local_migrated_at`), at most 20,000 cards, never overwrites an existing card. `get_daily_queue()` (SECURITY INVOKER, signed-in only): reviews due before the end of the local day (overdue first), learning cards due within 20 minutes, then new words by frequency rank up to `daily_new_limit` minus new cards introduced today, inside the corpus `freq_rank <= corpus_size`. `get_corpus_counts()` for 5k/7k/10k/15k/all.
- Edge Functions (Deno, `npm:ts-fsrs@5.4.2`): `submit-review` (batch 1–100, verifies the user's JWT itself, clamps `reviewed_at` to [last review or now − 7 days, now], computes the card on the server, retries once on conflict, idempotent) and `import-local-progress` (Leitner → FSRS per ARCHITECTURE §2.6, replays the anonymous review log through ts-fsrs instead of trusting local cards, no points). Shared code in `supabase/functions/_shared/` — `fsrs-params.js` and `cards.js` are also imported by the browser, so client and server use the same parameters and mapping. `config.jsonc`: `verify_jwt = false` for both (they check the token themselves).
- Client: `js/learn/fsrs.js` (the only ts-fsrs import; pinned in the import map), `normalize.js` (trim, spaces, case, punctuation, apostrophes ’ ' ʼ ` ‘, alternatives on `; , /` outside brackets, optional bracket text, near miss = "close" and never auto-accepted, ґ/г and і/ї not folded), `queue.js`, `voice.js` (Web Speech API, uk-UA / en-US, interim text, clear errors), `js/core/db.js` (IndexedDB `dwl-learn` with in-memory fallback), `js/data/progress.js` (signed in: server cards + IndexedDB queue of ratings with `client_review_id`, sent in batches, retried with backoff when offline; anonymous: local ts-fsrs cards + local review log).
- `#learn` Active Recall: German word → type or say the translation → check (correct / close / wrong) → answer with alternatives, example and "not checked" markers → rating buttons 1–4 with "≈" intervals from ts-fsrs, suggested button, keys 1–4, word details. Failed and learning cards come back in the same session.
- `#home` «Продовжити вивчення слів»: new / learning / due / overdue / today tiles, daily goal, corpus, sync status line, «Продовжити навчання».
- `js/app.js` removed and split into modules: `#words` + `#word/:id` (filters by FSRS status), `#practice/cards|test|quiz` (no effect on the FSRS schedule), `#stats` (FSRS buckets, 14-day activity), `#add`, `#settings`. Old routes `#today`, `#cards`, `#test`, `#quiz` redirect; unknown routes go to `#home`. The router now gives each render its own container (a late async render can no longer write into the next page).
- Legacy Leitner data (`dwl.progress`) is converted once into local FSRS cards for anonymous learning; a copy is stored first in `dwl.backup.leitner`, `dwl.progress` itself is never deleted. Backups (v2) now include `fsrs_cards` and `fsrs_log`.
- Migration dialog after sign-in (ARCHITECTURE §2.6): lists what will be imported, backup download, «Пізніше», import once; local custom words are sent as proposals (`propose_word`, daily limit respected).
- Account page: corpus select (5k/7k/10k/15k/all) with a table total / started / learning / learned / not started per corpus.
- 192 new i18n keys (uk + en, 456 each); nav and footer translated via `data-i18n`. `css/style.css?v=5`, `main.js?v=6`, i18n `?v=3`, `CACHE = 'wortschatz-v9'` (pre-caches all modules and, best effort, the pinned ts-fsrs and supabase-js CDN modules).

**Files changed**
- New: `supabase/migrations/20261218180000_progress.sql`, `supabase/migrations/20261218180100_progress_rpc.sql`, `supabase/functions/_shared/{fsrs-params.js,cards.js,edge.ts}`, `supabase/functions/submit-review/index.ts`, `supabase/functions/import-local-progress/index.ts`, `supabase/tests/rls_progress.sql`, `js/core/{db,settings,speech}.js`, `js/data/{progress,migrate,words}.js`, `js/learn/{fsrs,normalize,queue,voice,recall}.js`, `js/views/{home,words,word-detail,stats,add,settings,ui,migrate-dialog}.js`, `js/views/practice/{common,cards,test,quiz}.js`, `tests/{harness.js,normalize.test.js,queue.test.js,fsrs.test.js,index.html}`.
- Changed: `index.html`, `sw.js`, `css/style.css`, `i18n/uk.json`, `i18n/en.json`, `js/main.js`, `js/core/router.js`, `js/core/auth.js`, `js/core/i18n.js`, `js/data/vocab.js` (legacy bridge removed), `js/views/account.js`, `supabase/config.jsonc`, `docs/SCHEMA.md` (`was_due` rule, `get_corpus_counts` columns), `docs/ARCHITECTURE.md` (Leitner stability `max(I, 1)`, intervals), `docs/ROADMAP.md`.
- Removed: `js/app.js`.

**Migrations**: `20261218180000_progress.sql`, `20261218180100_progress_rpc.sql` — applied on the linked project 2026-12-18 (`supabase migration list` shows both local = remote).

**Tests run**
- Node is not installed here, so `node --test` was not run. The same test files run in the browser: `tests/index.html` on `python -m http.server` → **PASS 26/26** (normalisation 13, queue order incl. two users with different cards 7, ts-fsrs wrapper / Leitner mapping / local day 6).
- Local browser, anonymous: `#home` counts; `#learn` answer "артикль" for *der, die, das* → "close" with the expected text, intervals ≈1 min / ≈6 min / ≈10 min / ≈7 d, key 3 → next word; empty Enter → answer, key 1; reload → progress kept (learning 2, ratings 2); leaving `#learn` while a rating is saved keeps the rating (race fixed). Redirects `#today/#cards/#test/#quiz`, `#nonsense → #home`, `#account → #login/account`; `#words`, `#word/1` (dialog), `#practice/*`, `#stats`, `#add`, `#settings`, `#vocab` render. Legacy conversion: `dwl.progress` with stages 3/1 and a custom id → cards state 2 (stability 7, difficulty 5.5) and state 1, custom id skipped, backup written, original kept. No console errors after the fixes. Test data removed from the test browser afterwards.
- **Not run:** the SQL (no Postgres here), `supabase/tests/rls_progress.sql`, the Edge Functions (no Deno/CLI deploy from here), signed-in learning, the import dialog against the server, two-browser sync, offline mode with the service worker (the test browser cannot register service workers).

**Deployment and live checks (2026-12-18, Taras: «зроби все сам»)**
- Edge Functions deployed by Claude with the CLI (`supabase functions deploy … --no-verify-jwt --yes`, no Docker needed): `submit-review` and `import-local-progress` ACTIVE, version 1, `verify_jwt false`. Without a session both answer `401 {"error":"not_signed_in"}`; CORS preflight from the Pages origin → `Access-Control-Allow-Origin: https://tarasolenchyn.github.io`.
- RLS tests run on the live database with `supabase db query --remote -f …`: `rls_progress: PASS`, and again `rls_profiles: PASS`, `rls_vocabulary: PASS`. Afterwards 0 leftover test users, 0 progress rows.
- Pushed `cfba656`. The live site then stayed on «Завантаження…»: GitHub Pages runs Jekyll, which does not publish folders starting with `_`, so `supabase/functions/_shared/cards.js` was 404. Fixed with an empty `.nojekyll` (`e367b27`, ~1 min outage).
- Then the test browser showed raw i18n keys: it still had the old `js/core/i18n.js` from the 10-minute HTTP cache (modules are imported without `?v=`). Fix `fbe1a7f`: the service worker revalidates every same-origin request (`cache: 'no-cache'`, cheap 304s), `CACHE = 'wortschatz-v10'`. Same commit: the auth bar is redrawn after the session is restored (it showed «Увійти» while signed in — older bug), `main.js?v=7`.
- Live, signed in as Taras (built-in browser): `#home` shows the server counts (limit 15, goal 30, corpus top 5,000 = 4,193 words); `#learn` 3 words rated Good / Again / Good → `review_history` 3 rows, `user_word_progress` 3 cards (state 1; Good due +10 min, Again +1 min). Local IndexedDB deleted + reload (= a fresh device with the same account) → home shows learning 3, ratings 3/30, «Знову» 1, new left 12 — from the server. These 3 ratings stay in Taras's account (real learning data).
- Two users with different dues: proven on the live database by `rls_progress.sql` (check 1c), not with a second real account.
- **Not verified live:** the import dialog with real old local progress (running it would set `local_migrated_at` on Taras's account for good, so it was not faked), offline mode on a phone, voice input on a real microphone.

**Open issues**
- Modules are imported without `?v=`: a browser without the service worker can mix old and new files for up to 10 minutes after a deploy. Versioned module URLs (import map entries generated at release) are a session-9 task.
- The views ported from `app.js` (cards, test, quiz, words list, add, stats, word dialog) still contain their old Ukrainian texts; only new texts go through `t()`. Full i18n is session 9.
- `#words` (progress filters) and `#vocab` (server search) still coexist; merge in session 5/9. `data/words.json` stays because `tools/import_vocab.py`, `export_vocab.py --local` and `derewo_gaps.py` read it.
- Progress of local custom words is not imported after an admin approves the proposal (ARCHITECTURE §2.6 last step); they stay practice-only.
- Quiz records and practice settings are still per device (profile `prefs` sync later).
- Supabase CLI may warn about the `functions` block in `config.jsonc`; deploying with `--no-verify-jwt` gives the same result.

**Needs Taras**
1. (done 2026-12-18) Migrations applied.
2. (done 2026-12-18, PASS, run by Claude via CLI) RLS test.
3. (done 2026-12-18, by Claude) Edge Functions deployed.
4. (done 2026-12-18, partly) Acceptance check — see "Deployment and live checks". Still worth doing yourself once: on a phone, `#learn` with the microphone button; and, in a browser where you used the old app without an account, sign in and check that the import dialog appears once.
5. (done 2026-12-18) Pushed (`cfba656`, `e367b27`, `fbe1a7f`).

## Session 5 — My Progress (2026-12-18)

**Done**
- Migration `get_my_stats(p_days)` (SECURITY INVOKER, `search_path = ''`, signed-in only, scoped by `auth.uid()`): corpus counts (total / studied / learning / review / learned / not studied), overall counts, due today / overdue / learning now, today vs daily goal, totals (reviews, learned, active days, live streak and best), accuracy (all, period, typed) and a daily series in the user's time zone. Definitions documented in `docs/SCHEMA.md` §6 (learned = review state and stability ≥ 21 days).
- Fix migration: typed accuracy counts only reviews with an actual typed/spoken answer.
- New page `#progress` «Мій прогрес» (sign-in required; `#stats` sends signed-in users there, anonymous users keep the local statistics page; nav tab now «Прогрес», Home links to it):
  - 11 tiles: in corpus, started, learned, learning, not started, due today, overdue, accuracy (+ typed), total ratings (+ active days), streak (+ best), today X / goal.
  - Charts as inline SVG, no library (`js/views/charts.js`): ratings per day 30/90 days (stacked "not Again" / "Again", dashed goal line), activity by week/month, accuracy trend by week/month, corpus words by state (stacked bar), year calendar (levels relative to the daily goal). Every chart has hover tooltips and a «Показати таблицею» table view; colours from the validated reference palette, separate light/dark steps.
  - Word lists: До повторення / Вивчаються / Вивчені / Не розпочаті with counts, search (German/Ukrainian/English, umlaut-insensitive), sort (frequency, due date, alphabet, lapses, recent), level and part-of-speech filters, 100 rows + «Показати ще».
  - Word drawer: FSRS state, stability, difficulty, reps/lapses, due, last review, first studied, learned date, and the full rating history from `review_history` (date, rating, typed answer with ✓/✗, next interval, state change, "early" flag).
- Router: a redirect may return `null` (render normally); a nav item can match several routes (`data-shell-view="stats progress"`).
- 108 new i18n keys (uk + en, 564 each), i18n `VERSION = '4'`; `css/style.css?v=6`, `main.js?v=8`, `CACHE = 'wortschatz-v12'`, new modules in the SW pre-cache.

**Files changed**
- New: `supabase/migrations/20261218190000_my_stats.sql`, `supabase/migrations/20261218190100_my_stats_typed.sql`, `supabase/tests/rls_my_stats.sql`, `js/views/progress.js`, `js/views/charts.js`.
- Changed: `js/main.js`, `js/core/router.js`, `js/core/i18n.js`, `js/views/home.js`, `js/views/stats.js`, `index.html`, `sw.js`, `css/style.css`, `i18n/uk.json`, `i18n/en.json`, `docs/SCHEMA.md`, `docs/ROADMAP.md`, `docs/PROGRESS.md`.

**Migrations**: `20261218190000_my_stats.sql`, `20261218190100_my_stats_typed.sql` — applied on the linked project 2026-12-18 by Claude (`supabase db push --linked`).

**Tests run**
- `supabase/tests/rls_my_stats.sql` on the live database: **PASS** (after both migrations). User A sees own counts, history and a 30-day series; user B sees zeros and none of A's history; `p_days` 5000 → 400 and 0 → 1; anon → insufficient_privilege; test users removed.
- Browser unit tests `tests/index.html`: **PASS 26/26**.
- Local, anonymous: `#stats` still shows local statistics; `#progress` → `#login/progress`.
- Live, signed in as Taras: page loads with server numbers (corpus 4,193; started 3; learning 3; ratings 5; today 5/30; accuracy 80%); tabs and counts (due 1, learning 3, learned 0, not started 4,190); drawer for *der, die, das* shows 2 ratings with intervals and state changes. Checked in dark and light themes and at phone width (375 px).
- Cross-device: local IndexedDB (`dwl-learn`, `dwl-vocab`) deleted + reload → same numbers and lists from the server. A second real device/browser profile was not used.

**Open issues**
- No real second device tested (simulated by clearing local data; settings and language come from the profile, as in session 2/4).
- Taras's account has only 5 ratings, so the charts were checked with little data; long histories (365 days, thousands of words in "Not started") were not load-tested beyond the 100-row paging.
- `#words` (old local list with progress filters) and the new lists in `#progress` overlap; merge in session 9.
- Week/month buckets are aggregated in the browser from the server's daily series (display only; nothing is written back).

**Needs Taras**
- Nothing required. Optional: open «Прогрес» on your phone (same account) to see it on a real second device.

## Session 6 — Leaderboard (2026-12-18)

**Done**
- Migration `points_ledger` (append-only, `UNIQUE (user_id, event_key)`, points > 0, `occurred_at` = rating time; UPDATE trigger refuses even for `postgres`; RLS: users read only their own rows, admins all; no INSERT/UPDATE/DELETE grants for `anon`/`authenticated`).
- `award_points()` (internal, SECURITY DEFINER, not executable by clients): `INSERT … ON CONFLICT DO NOTHING`, raises `user_stats.points_total` only when a row was really inserted.
- `apply_review()` replaced (same code as session 4 + awards in the same transaction, returns `points`): +2 due review rated Hard/Good/Easy (not a new card, once per card per local day), +10 first time a word becomes learned (once per word ever), +20 daily goal reached (once per day), +50 every 7th consecutive goal day (key per streak start and multiple). Nothing for Again, not-due reviews, practice modes, imported progress, deactivated accounts. Rules in `docs/SCORING.md` and on the page.
- `leaderboard(p_period, p_limit)` (anon + authenticated) and `my_leaderboard_position(p_period)` (authenticated): periods week / month (Europe/Berlin) / all; columns position, display_name, points, learned words, streak, active days, `is_me`; never id or e-mail; only `leaderboard_visible` + active + points > 0; ties share a position. Own row always, also when hidden (`visible = false`), with position among the ranked players; NULL position with 0 points or a deactivated account. Shared internal `leaderboard_rows()` is not executable by clients.
- New page `#leaderboard` «Рейтинг» (nav 🏆, also for anonymous visitors with a sign-in prompt): period switch, "Your position" tiles with notes for hidden / deactivated / no points, board table with own row highlighted, scoring rules (with the user's own daily goal). 42 new i18n keys (uk + en, 606 each).
- No back-fill: points start with this migration; earlier ratings stay without points (ADR 0004: awards happen only inside `apply_review`).
- Speed measured on the live DB: `leaderboard('all')` 11 ms, `('week')` 7 ms → no summary table yet (SCORING.md says when to add it).

**Files changed**
- New: `supabase/migrations/20261218200000_points_leaderboard.sql`, `supabase/tests/points_idempotency.sql`, `supabase/tests/rls_leaderboard.sql`, `js/views/leaderboard.js`, `docs/SCORING.md`.
- Changed: `js/main.js` (route), `index.html` (nav, `css/style.css?v=7`, `main.js?v=9`), `sw.js` (`CACHE = 'wortschatz-v13'`, new module, i18n `?v=5`), `js/core/i18n.js` (`VERSION = '5'`), `css/style.css`, `i18n/uk.json`, `i18n/en.json`, `docs/SCHEMA.md`, `docs/ROADMAP.md`, `docs/PROGRESS.md`.

**Migrations**: `20261218200000_points_leaderboard.sql` — applied on the linked project 2026-12-18 by Claude (`supabase db push --linked`). Edge Functions unchanged (no redeploy needed: `submit-review` calls the same `apply_review` signature).

**Tests run**
- `supabase/tests/points_idempotency.sql` on the live DB: **PASS** (12 checks: due Good + learned = 12; replay of the same `client_review_id` = duplicate, no new rows; second review of the same card the same day = 0; Again = 0; not due = 0; new word = 0 but the 5th rating gives goal +20 and, after six earlier goal days, streak +50; already learned word = +2 only; ledger 5 rows = 84 = `points_total`; same event key again = 0; ledger UPDATE refused; user cannot read others', insert, call `award_points` or `apply_review`; deactivated account refused).
- `supabase/tests/rls_leaderboard.sql` on the live DB: **PASS** (8 checks: hidden, deactivated and zero-point users not on the board for anon or anyone, also not for the hidden user themself; only the 7 public columns; week/month exclude points from 40 days ago; anon has no own position, no `leaderboard_rows`, no ledger; bad period → 22023; own row marked `is_me` and matches `my_leaderboard_position`; hidden user gets own row and the right position; deactivated → no position; zero points → no position).
- Re-run after the `apply_review` change: `rls_progress`, `rls_my_stats`, `rls_profiles`, `rls_vocabulary` — all **PASS**. 0 test users left.
- Browser unit tests `tests/index.html`: **PASS 26/26**.
- Local (anonymous, live DB): `#leaderboard` shows the board and the sign-in prompt, period switch, uk ↔ en, no console errors.
- Live, signed in as Taras (after `wortschatz-v13` was served and all 57 pre-cached files were reloaded): «Ваше місце» #1 of 1, 2 points, own row highlighted, rule text shows his goal (30); checked at 375 px. The 2 points are real: Taras reviewed a due card right after the migration (`review:7:2026-12-18`, +2) — the award path works end to end through `submit-review`.

**Open issues**
- Visibility off/on was verified by the SQL test, not by toggling Taras's real account setting.
- With «Адмін» and the name in the top bar the desktop nav gets crowded (the active «Рейтинг» pill touches the language button); the navigation redesign is session 9.
- Learned words of imported cards count in the "all"/period columns by their `learned_at` (no points, by design).
- Joining two streak runs by a late offline rating can give the joined run its own 7-day bonus (documented in SCORING.md; rare).

**Needs Taras**
- Nothing required. Optional: in «Акаунт», untick «Показувати мене в таблиці лідерів» and open «Рейтинг» — you should see your position with the note that others don't see you.

## Session 7 — Admin users (2026-12-18 / 2026-12-19)

Started in one session (stopped on a usage limit after commit `e98f601`), finished in a second one.

**Done**
- Migration `20261218210000_admin_users.sql`:
  - `admin_audit_log` (append-only: UPDATE/DELETE refused by trigger; RLS: admins select only; no write grants; rows only from the RPCs; kept when an account is deleted).
  - Trigger `profiles_keep_admin`: the last active admin can never be demoted or deactivated, whatever the path (RPC, SQL editor, two admins at once) → `DW002`.
  - `admin_list_users` (server-side search by e-mail/name/id, filters role/status/corpus/registration date/activity, sort by date/last login/learned/points, paging; columns per PROMPTS.md incl. week/month/all-time positions), `admin_user_detail` (account, stats, daily series, word lists, review history, ranking, audit rows), `admin_set_status`, `admin_set_role` (self-action → `DW001`, last admin → `DW002`, admin rows locked against races, audit row only when something changed), `admin_audit_list`, `admin_corpus_stats` (users and average progress per corpus).
  - Every `admin_*` function: SECURITY DEFINER, `search_path = ''`, EXECUTE for `authenticated` only, `is_admin()` check → 42501. E-mail / last sign-in are read from `auth.users` inside them only; no hash or token leaves them.
- Admin UI, lazy-loaded (`import()` per page): Users list with filters and paging, user detail (stats, chart, words, history, audit, confirm dialogs for status/role), Audit log page, Corpus analytics page. i18n uk + en; `js/core/errors.js` maps DW001/DW002.
- Deactivated accounts: already blocked from writing progress and hidden from the leaderboard by session 4/6 (`is_active()`, `apply_review`, `leaderboard()`); the test checks it again through the admin action.
- Second session: `isAdmin()` in the router now retries once after 400 ms and, if the check itself fails twice, shows «Не вдалося відкрити сторінку» instead of «Немає доступу». Cause of the transient «no access» seen on the audit page: any failed `is_admin` request (network blip, expired token being refreshed) used to be shown as "not an admin". Not reproduced on demand (it is a race); the change only affects the error path, the database still decides access.
- `docs/SCHEMA.md` §2.8/§3 brought in line with the migration (nullable `actor_id`, keep-admin trigger, `admin_audit_list`, `admin_corpus_stats`, error codes).

**Files changed**
- New: `supabase/migrations/20261218210000_admin_users.sql`, `supabase/tests/admin_rpc.sql`, `js/admin/common.js`, `js/admin/user.js`, `js/admin/audit.js`, `js/admin/analytics.js`.
- Changed: `js/admin/users.js`, `js/admin/nav.js`, `js/core/errors.js`, `js/core/i18n.js` (`VERSION = '6'`), `js/core/router.js`, `js/main.js`, `css/style.css` (`?v=8`), `i18n/uk.json`, `i18n/en.json`, `index.html` (`main.js?v=11`), `sw.js` (`CACHE = 'wortschatz-v15'`), `docs/SCHEMA.md`, `docs/ROADMAP.md`, `docs/PROGRESS.md`.

**Migrations**: `20261218210000_admin_users.sql` — applied on the linked project (checked 2026-12-19 with `supabase migration list --linked`: local = remote for all 10 migrations).

**Tests run**
- Public API with the publishable key (anon): `admin_list_users`, `admin_corpus_stats`, `admin_audit_list` → **42501** permission denied.
- Read-only query on the live DB: 0 leftover test users (`admtest-%`), 0 audit rows, 1 active admin.
- `supabase/tests/admin_rpc.sql` (11 groups: anon and regular user get 42501 on every admin RPC and cannot touch the audit log; list filters/sort/paging/no secret columns; detail; self-action refused; status change + audit + deactivated user cannot review and leaves the board; grant/revoke admin; last admin cannot be demoted or deactivated; audit log append-only and kept on deletion; corpus stats; all rolled back): **PASS** on the live DB (2026-12-19, run by Claude via `supabase db query --remote --yes` after Taras's go-ahead). Afterwards: 0 test users, 0 audit rows, 1 active admin, so the rollback left nothing behind.
- Local (python http.server, anonymous): `#admin/audit` → `#login/admin/audit`, no console errors.
- Live, signed in as Taras (2026-12-19, built-in browser of the Claude app): «Користувачі» (1 user, all columns, positions #1·#1·#1), user detail (account, stats, ranking, daily chart, word lists, rating history; «Деактивувати» / «Забрати права адміністратора» disabled on own account with the explanation), «Журнал дій» (0 rows, append-only note), «Аналітика» (tiles, per-corpus table, 30-day chart, hardest words). No «Немає доступу» on any page, also on direct hash navigation.

**Open issues**
- No status/role change was clicked live: there is only one account, and actions on oneself are refused (covered by `admin_rpc.sql`).
- Vocabulary id 77 has `article = 'der'` while its `lemma` is already `der, die, das Erste`, so lists show «der der, die, das Erste». Data, not code: for review in Admin → Словник (not changed here).
- In the Claude app's built-in browser the service worker does not register («An unknown error occurred when fetching the script», although `sw.js` itself loads with 200). Most likely a limit of that embedded browser; worth one look in Chrome DevTools → Application → Service workers (should show `wortschatz-v15`, activated).
- Desktop nav crowding with «Адмін» (from session 6) — session 9.

**Needs Taras**
1. (done 2026-12-19, PASS, run by Claude) SQL-тест адмін-функцій.
2. (done 2026-12-19, by Claude) Push.
3. (done 2026-12-19, by Claude, signed in as Taras) Live check of the admin pages.
4. Optional: у Chrome відкрийте сайт → F12 → вкладка **Application** → **Service workers**: має бути `sw.js` зі статусом «activated and is running»; у **Cache storage** — `wortschatz-v15`.


## Session 8 — Tags and classification (2026-12-19)

Worked in branch `claude/session-8-tags-b20a32`. On Taras's go-ahead (2026-12-19, «роби сам»): fast-forwarded into `main` and pushed, migrations applied, test run and classification imported on the live database (see Go-live below).

**Done**
- Migration `20261219090000_tags.sql`:
  - tables `tags` (+ `rule_value` for pos/gender), `tag_parents`, `tag_assignments`, `classification_log` (append-only);
  - tree triggers (no cycles, subtopic needs a parent, pos/gender slug/type/rule immutable);
  - `tag_assignments` triggers: pos/gender assignments refused; AI + confidence < 0.7 → `needs_review`; every change logged with accept/reject/add/update/remove;
  - `vocabulary_before_write` redefined: `needs_classification = true` on insert and when lemma/uk/pos change, no `updated_at` bump for a classification-only update;
  - view `vocab_tags` (security_invoker; assignments ∪ derived POS ∪ derived gender);
  - RLS: tags/tag_parents readable by all, written by admins; assignments readable for active words; log admin-only;
  - seed: 12 POS, 3 gender, 28 topics, 15 subtopics (de/uk/en); Software etc. also under IT via `tag_parents`.
- Migration `20261219090100_tags_rpc.sql`:
  - `tag_descendants`, `vocab_tag_map` (learners' tag cache: auto/verified only), `tag_filter_groups`;
  - `get_daily_queue(p_tag_ids, p_limit)` now filters by tags: AND across groups, OR within a group, a topic includes its subtopics, unknown id → 22023; the corpus and the daily new-word limit still apply;
  - `classification_import` (internal, no client grant) and the admin RPCs `admin_classification_import`, `admin_tag_stats`, `admin_tag_save`, `admin_tag_delete` (DW003 used / DW004 has subtopics / reassignment), `admin_tag_assign` (bulk tag = verified, bulk untag = logged reject), `admin_tag_review`, `admin_tag_words`, `admin_tag_mark_pending`, `admin_classification_log_list`. All `is_admin()` → 42501.
- Offline classification by Claude (this session, no API): `tools/classification/` (`prepare.py`, `view.py`, `src/batch_NNN.txt`, `build.py`, `batch_NNN.json`, `proposals_meta.tsv`, `proposed_tags.tsv`, `import.py`, `README.md`). Rules: 0–3 topics, only when clearly justified; doubtful tags with confidence < 0.7 (→ `needs_review`); function words usually no topic; new topic ideas only as proposals.
- Import `tools/classification/import.py`: dry run by default; `--apply` signs in as admin (e-mail + password typed in the terminal, never stored) and calls `admin_classification_import` per batch; `--sql` writes one SQL file for `supabase db query`; `--with-proposals` once proposed tags exist. Idempotent; "never overwrite verified/admin, never re-add a rejected tag" is enforced in the DB function.
- Frontend:
  - `js/data/tags.js` (taxonomy + `vocab_tag_map` cached in localStorage, POS/gender derived like the view, filter matcher with the same AND/OR rules as the server);
  - Vocabulary: «Теми ▾» panel with the gender group and the topic tree (search, counts), active-filter chips with ✕, «Скинути теми», «Вчити цю тему» → `#learn/tags/<ids>`; topic names in the row subline; tag chips in the word dialog (#Іменник #Середній рід #Їжа; a click filters by that tag);
  - Active Recall: `#learn/tags/…` → `get_daily_queue(p_tag_ids)`, local fallback filters the words the same way; a banner shows the topic;
  - Admin → «Класифікація» (lazy-loaded `js/admin/tags.js`): totals; Review (✓/✕ per tag, per word, whole page; keys J/K/↓/↑, A, R); Words (untagged / pending / by tag / all, bulk tag/untag, «Перекласифікувати» = mark pending, CSV export); Tag tree (create/edit/delete with reassignment, extra parents, pos/gender rename only); Log;
  - i18n uk + en (122 keys), DW003/DW004 in `errors.js`.
- No Edge Function `classify-words`: `supabase secrets list` shows only the built-in `SUPABASE_*` secrets, no LLM key. No button pretends to call an AI; «Перекласифікувати» only marks words for the next offline run.

**Files changed**
- New: `supabase/migrations/20261219090000_tags.sql`, `supabase/migrations/20261219090100_tags_rpc.sql`, `supabase/tests/tags.sql`, `js/data/tags.js`, `js/admin/tags.js`, `tools/classification/*` (see above).
- Changed: `js/views/vocab.js`, `js/learn/recall.js`, `js/data/progress.js`, `js/main.js`, `js/admin/nav.js`, `js/core/errors.js`, `js/core/i18n.js` (`VERSION = '7'`), `i18n/uk.json`, `i18n/en.json`, `css/style.css` (`?v=9`), `index.html` (`main.js?v=12`), `sw.js` (`CACHE = 'wortschatz-v16'`, new files precached), `.gitignore` (`tools/classification/input/`), `docs/SCHEMA.md`, `docs/ROADMAP.md`, `docs/PROGRESS.md`.

**Migrations**: `20261219090000_tags.sql`, `20261219090100_tags_rpc.sql` — applied to production with `supabase db push --linked` (2026-12-19).

**Tests run**
- All SQL files (both migrations, `tags.sql`, a generated import SQL) parse with the Postgres parser (`pglast`: SQL + every PL/pgSQL body), 0 errors. `supabase/tests/tags.sql` itself has not run against a database yet (needs the migrations).
- `import.py` dry run: all batch files consistent (no duplicate ids, ≤ 3 tags, confidence 0–1).
- Local browser (python http.server, live publishable key, a mock tag cache in localStorage only for the test, removed afterwards): Vocabulary topic panel, counts incl. subtopics, AND/OR filter, chips, word dialog chips, «Вчити цю тему» → banner and queue (10 food words; subtopic words count for the parent; daily new limit still caps the queue); Admin «Класифікація»: all four tabs render with stubbed RPC answers, ✓ sends `admin_tag_review` with the right item; no console errors. With the real (not yet migrated) database the page degrades: «Теги ще не завантажені».
- **Go-live (2026-12-19, live DB and site):**
  - `supabase/tests/tags.sql` on production → `tags: PASS`.
  - Import via `import.py --sql` + `supabase db query --linked -f` (as postgres, no password needed): 41 batches, 12,223 words, 9,211 tags added (5,676 `auto`, 3,535 `needs_review`), 0 unknown tags, 0 words left with `needs_classification`, 9,211 rows in `classification_log`.
  - Live site (GitHub Pages, `main.js?v=12`): «Словник» → «Теми ▾» shows real counts (e.g. Їжа 375 — learners see only auto/verified tags), the filter and the «#Їжа» chip work, «Вчити цю тему» is shown; Admin → «Класифікація» shows 12 223 / 12 223 classified / 7 009 with topic / 3 212 to review / 9 211 tags / 41 batches and the review list.
  - The in-app test browser cannot register service workers ("unknown error when fetching the script"); `sw.js` is served (200, valid syntax) and every precached file returns 200, so this is the test browser, not the site. Not checked in real Chrome.

**Classification result** (end of this session; `python -X utf8 tools/classification/build.py --report` recomputes it)
- All 41 batches done (`batch_001` … `batch_041`, ids 1–12240): **12,223 active words** classified, nothing left (`build.py --status` → `next: none`).
- 7,009 words got at least one topic; 5,214 got none (mostly function words, abstract adjectives/verbs, words whose only fitting topic is a proposal). 9,211 topic assignments.
- 3,212 words have at least one tag with confidence < 0.7 → they import as `needs_review`.
- Top tags: kommunikation 633, bildung 616, gesundheit 567, essen 492, freizeit 490, beruf 489, verkehr 416, finanzen 390, haus 389, wirtschaft 379, emotionen 370, politik 352, reisen 313, zeit 304, sport 283, familie 258, natur 232, wohnung 224, verwaltung 214, technologie 172.
- Proposed new topics (`proposed_tags.tsv`, words each): kultur 334, recht 276, medien 252, charakter 242, einkaufen 211, geografie 173, wissenschaft 170, koerper 147, gesellschaft 141, stadt 108, religion 83, militaer 78, mengen 65, pflanzen 53, materialien 38, farben 29, werkzeuge 18.
- `import.py` dry run: 41 batches, 12,223 words, 7,009 with tags, 0 problems.

**Open issues**
- Words with only a proposed topic (e.g. countries → `geografie`, law → `recht`) have no topic until the proposal is approved and re-imported with `--with-proposals`.
- Many concrete household objects carry `haus` (a broad topic); a finer split (Möbel, Küche, Bad) would be a later taxonomy change.
- Confidence values are Claude's judgement per word, not a calibrated score.

**Needs Taras** (покроково, українською)
Кроки «злиття, міграції, SQL-тест, імпорт» Claude виконав сам 2026-12-19 (див. Go-live вище). Залишилось:
1. **Перевірка у вашому Chrome** (Ctrl+F5): «Словник» → «Теми ▾» → тема → «Вчити цю тему»; Адмін → «Класифікація» → вкладка «Перевірка» (3 212 слів із тегами нижче 70 %).
2. **Нові теми (рішення).** `tools/classification/proposed_tags.tsv` — пропозиції з кількістю слів. Щоб прийняти: Адмін → Класифікація → Дерево тегів → «Новий тег» з тим самим slug і назвами з файлу, потім `python -X utf8 tools/classification/import.py --apply --with-proposals` (ці теги прийдуть як «На перевірку»).
3. **Нові слова пізніше.** Усі 41 пакет (12 223 слова) уже класифіковані. Слова, додані після цього, отримують `needs_classification = true`; щоб їх класифікувати, скажіть Claude «класифікуй нові слова (needs_classification)» — далі Claude сам імпортує їх так само, як 2026-12-19.
4. **Edge Function `classify-words` (необов'язково).** Не створена: у Supabase secrets немає ключа LLM. Якщо колись захочете автоматичну класифікацію нових слів — потрібен ключ API (Dashboard → Edge Functions → Secrets); тоді це окреме завдання.

## Session 9 — English UI, navigation, branding, performance (2026-12-19)

Worked in branch `claude/session-9-i18n-nav-0dbcbe`. On Taras's go-ahead (2026-12-19, «роби це все … сам») fast-forwarded into `main` and pushed (`c5a6a2c`, then the Lighthouse fixes `85f8693`); live on GitHub Pages.

**Done**
- i18n: every remaining hard-coded string of the views ported from the old app moved to `i18n/uk.json` + `i18n/en.json` (word list `#words`, word dialog, add word + DeReWo suggestions, cards, test, quiz, local statistics, practice hints, word-form tables incl. the adjective table names and "also with sein" note from `js/forms.js`, part-of-speech names via `pos.*`). Admin pages, auth errors (`js/core/errors.js`) and the e-mail redirect pages (`#confirm`, `#reset`, `#forgot`) already used `t()`; a script check finds no literal `t('…')` / `data-i18n` key missing in either dictionary (1,152 keys each, 261 new). The browser check in English found Ukrainian text only in word translations (translation language ≠ interface language).
- Language: header toggle (UK/EN) and a new selector in «Налаштування»; stored in `profiles.ui_language` when signed in (no schema change needed), else in localStorage (`dwl.uiLang`); restored on load and now also right after sign-in (the profile language wins). The fallback dictionary is no longer loaded before the first render. Tag names already used their uk/en fields (`js/data/tags.js`).
- Navigation (`index.html`, `js/main.js`, `css/style.css`): Home, Continue learning, Vocabulary, My progress, Leaderboard, My account, and Administration only after `is_admin()` returns true (the profile role is only a pre-check). Desktop: top nav (site name hidden ≤ 1180 px, short labels ≤ 960 px); phone (≤ 760 px): fixed bottom bar with icon + short label. `aria-current="page"`, `aria-label` on the nav and icon buttons, skip link («Перейти до змісту»), visible 3 px focus ring (`--focus`, light/dark). Pages that left the top nav are linked: Vocabulary → «Мої слова й прогрес» (`#words`) and «Додати нове слово»; My account → «Налаштування пристрою»; anonymous «Мій акаунт» → `#settings` with a sign-in/register card; cards/test/quiz from Home.
- Branding: thin bordeaux `#7b1e2e` banner at the top, in English: "Created by Taras Olenchyn · LinkedIn" (URL `https://www.linkedin.com/in/tarasolenchyn/`, taken from the existing footer). Footer: storage note, DeReWo attribution, «© 2026 Тарас Оленчин · Реалізація — Claude Code» (translated).
- Performance: admin pages and the leaderboard were already lazy-loaded via `import()`; now they are also removed from the service-worker pre-cache (cached on first use). Vocabulary cache in IndexedDB with snapshot version + field signature + delta cursor exists since session 3 (`js/data/vocab.js`), unchanged.
- Versions: `css/style.css?v=11`, `js/main.js?v=14`, `js/forms.js?v=5`, i18n `VERSION = '8'`, `CACHE = 'wortschatz-v18'`.

**Files changed**
- `index.html`, `sw.js`, `css/style.css`, `js/main.js`, `js/data/vocab.js`, `js/views/home.js`, `js/core/i18n.js`, `js/core/router.js`, `js/forms.js`, `js/views/{ui,words,stats,word-detail,add,settings,account,vocab}.js`, `js/views/practice/{common,cards,test,quiz}.js`, `i18n/uk.json`, `i18n/en.json`, `docs/ROADMAP.md`, `docs/PROGRESS.md`.

**Migrations**: none (`profiles.ui_language` exists since session 2).

**Tests run**
- `tests/index.html` in the browser: 26 / 26 PASS.
- Local browser (python http.server, port 8000, anonymous): all routes in EN and UK, no missing-key warnings, no console errors; desktop (1211 px) and mobile (375 px) layouts; Tab/Enter keyboard navigation with visible focus; admin link hidden for anonymous visitors; language toggle stored in localStorage.
- Contrast (computed in the page, WCAG formula): nav links 4.97 (light) / 6.51 (dark), active nav 10.16 / 7.29, muted text 4.59 / 7.18, banner 10.16 — all ≥ 4.5.
- Load (local, warm cache, no throttling): FCP = LCP ≈ 0.45 s, 35 requests, 358 KB; no admin/leaderboard module requested on Home.
- **Lighthouse (PageSpeed Insights, Lighthouse 13.8.0, mobile, Moto G Power, slow 4G, live site):**
  - first run after the merge: Performance 84, Accessibility 98, Best practices 100, SEO 100 (CLS 0.136 — the footer moved when the page replaced «Завантаження…»; TBT 360 ms — one 411 ms task on the cold start; heading order h1 → h3 on Home);
  - fixes (`85f8693`): `main` min-height 100vh; `js/data/vocab.js` builds the search text lazily, processes the snapshot in chunks of 2,000 rows and fills IndexedDB in chunks after the first render (delta writes wait for the fill; meta written last); Home practice cards use h2; `forms.js` deferred; preconnect to jsDelivr and Supabase;
  - second run: **Performance 100, Accessibility 100, Best practices 100, SEO 100** (FCP 0.9 s, LCP 0.9 s, TBT 0 ms, CLS 0, SI 0.9 s).
- Cold/warm cache check on a fresh origin (`127.0.0.1:8000`): cold load CLS 0, one 50 ms task, 12,223 rows + meta in IndexedDB afterwards; warm reload loads no snapshot; search works with the lazy search text.
- IndexedDB hardening found while testing: a pending `deleteDatabase` (from another tab) kept the app on «Завантаження…». Now the vocabulary DB closes itself on `versionchange`, and if IndexedDB does not answer within 3 s the app falls back to the snapshot.

**Open issues**
- Signed-in and admin views (account, My progress, admin pages, admin link visible) not checked in the browser this session (no test login); their strings were already in i18n since sessions 2–8.
- First visit still downloads the 2.2 MB vocabulary snapshot once (then IndexedDB); it no longer blocks the page (Lighthouse 100).
- The LinkedIn URL could not be verified: LinkedIn shows only a sign-in wall to scripts and anonymous browsers.
- `#words` and `#vocab` still overlap (merge carried over since session 4).
- `manifest.webmanifest` description stays Ukrainian (a manifest has one language).

**Needs Taras** (покроково, українською)
Злиття, деплой і Lighthouse Claude зробив сам 2026-12-19 (див. вище: 100 / 100 / 100 / 100 на мобільному). Залишилось те, що потребує вашого входу:
1. **Ваш адмін-акаунт** (Claude не вводить паролі, а Chrome-розширення не було підключене): у Chrome Ctrl+F5 → увійдіть → у меню має з'явитися «Адміністрування» (🛠️). Перемкніть мову EN/UK, перезавантажте сторінку й відкрийте сайт на телефоні — мова має бути та сама (зберігається в профілі).
2. **LinkedIn:** клацніть «LinkedIn» у бордовому банері вгорі — має відкритися ваш профіль. Якщо ні — надішліть Claude правильну адресу.

## Session 10 — Security pass and release (2026-12-19)

Worked in branch `claude/session-10-security-bcb75c`. On Taras's go-ahead (2026-12-19, «Merge and apply») fast-forwarded into `main` and pushed (`e028269`); migration applied (see Go-live). Full results: [TEST_REPORT.md](TEST_REPORT.md); release report: [RELEASE.md](RELEASE.md).

**Done**
- All 8 SQL tests run on production: **PASS** (rls_profiles, rls_vocabulary, rls_progress, rls_my_stats, points_idempotency, rls_leaderboard, admin_rpc, tags); row counts identical before and after. JS unit tests **26/26 PASS**.
- Secret scan of tracked files, full git history (50 commits) and 67 files served by the live site: only the publishable key, in `js/config.js`. `.env`/`.git`/`supabase/.temp` not served. `.gitignore` now ignores `.env`, `.env.*`.
- Supabase advisors (CLI `db advisors`): 0 errors; 33 warnings (32 "SECURITY DEFINER callable" — by design, each admin RPC checks `is_admin()`; 1 leaked-password protection), 10 info (3 unindexed FKs, 7 unused indexes). Own catalog checks: RLS on all 13 tables, fixed `search_path` on all 63 functions, no unexpected client grants.
- Migration `20261219120000_security_hardening.sql`: covering indexes for the 3 FKs, `vocab_require_admin()` no longer a REST endpoint. New regression test `supabase/tests/security.sql` (8 checks for the whole schema). Proven by running migration + test in a rolled-back transaction on production (PASS); **not applied**.
- Live check (built-in browser; Claude in Chrome not connected): anonymous learning, corpus switch 5k→10k→5k keeps the FSRS cards byte-identical, topic session, leaderboard, admin/progress routes redirect to login, anonymous API probes all 42501; signed-in pages and all admin pages read-only (no rating, no setting change). One bug: at 375 px Admin → Users was 505 px wide (admin tab row) → fixed in CSS.
- `supabase/tests/two_users_live.sql`: read-only proof of independent progress and no leakage between two real accounts (currently NOT READY: one account; PASS in a rolled-back simulation).
- `docs/RELEASE.md`: features, files, migrations, pinned dependencies, Supabase and admin setup, security model, results, known limitations.

**Files changed**
- New: `supabase/migrations/20261219120000_security_hardening.sql`, `supabase/tests/security.sql`, `supabase/tests/two_users_live.sql`, `docs/TEST_REPORT.md`, `docs/RELEASE.md`.
- Changed: `css/style.css` (admin tab row on phones), `index.html` (`style.css?v=12`), `sw.js` (`CACHE = 'wortschatz-v19'`, `style.css?v=12`), `.gitignore`, `docs/ROADMAP.md`, `docs/PROGRESS.md`.

**Migrations**: `20261219120000_security_hardening.sql` — applied to production 2026-12-19 by Claude (`supabase db push`, dry run first: only this file).

**Go-live (2026-12-19)**
- `main` = `e028269`, live: `sw.js` `wortschatz-v19`, `style.css?v=12`; at 375 px every admin page and Home are 375 px wide (Admin → Users was 505 px).
- After the migration on production: `security: PASS` and again all 8 earlier SQL tests PASS. Advisors: unindexed foreign keys 0 (was 3), "callable by authenticated" 28 (was 29), 0 errors. Afterwards still 1 user, 6 reviews, 3 cards, 0 admin audit rows.

**Tests run**: see above and TEST_REPORT.md (8 SQL tests PASS, `security.sql` FAIL 5 before / PASS with the migration, 26/26 JS, advisors, secret scan, live browser desktop + 375 px, API probes with the publishable key).

**Open issues**
- Not checked by Claude (need a password, a microphone or a second account): register, e-mail confirmation, login, logout, reset, voice input, a regular user opening admin pages in the UI, two real accounts.
- No custom SMTP yet: new people on other e-mail addresses get no confirmation e-mail.
- `README.md` feature list still describes the old Leitner/localStorage app in parts.
- Unused-index advisor notes kept on purpose (one real user so far).

**Needs Taras** (покроково, українською)
1. (зроблено 2026-12-19, Claude) Злиття в `main`, push, міграція, тест `security.sql` — PASS.
2. **Другий акаунт (зараз, коли зручно).** Без власного SMTP лист-підтвердження на іншу адресу не прийде, тому створіть користувача в панелі: Supabase Dashboard → Authentication → Users → **Add user → Create new user** → e-mail (наприклад, ваша друга адреса) і пароль → увімкніть **Auto Confirm User** → Create. Пароль Claude не надсилайте.
   - Відкрийте сайт у вікні інкогніто (Ctrl+Shift+N), увійдіть другим акаунтом, «Вчити далі» → оцініть 5–10 слів (різними оцінками).
   - У звичайному вікні (ваш адмін-акаунт) оцініть кілька слів теж (перші слова Топ 5000 однакові для обох — так буде спільне слово з різним розкладом).
   - Напишіть Claude «другий акаунт готовий» — Claude запустить `supabase/tests/two_users_live.sql` (лише читання) і запише результат.
3. **Перевірки з паролем (тим самим другим акаунтом, в інкогніто):** вийти → увійти знову → «Забули пароль?» (лист прийде лише якщо e-mail — член вашої команди Supabase або після SMTP) → відкрийте `#admin/users`: має з'явитися «Немає доступу» (не адмін). На телефоні: «Вчити далі» → кнопка 🎤 → скажіть переклад українською.
4. **Налаштування Auth у Dashboard:** Authentication → Providers → Email → мінімальна довжина пароля **8**; Authentication → Emails → SMTP Settings → власний SMTP (Brevo, Resend, Gmail app password…), потім шаблони з `docs/EMAIL_TEMPLATES.md`. «Leaked password protection» доступний лише на платному плані Pro — на безкоштовному залишається вимкненим.
5. Необов'язково: у Chrome F12 → Application → Service workers — має бути `sw.js` «activated», у Cache storage `wortschatz-v19` .

## Session 12 — UX simplification (2026-12-19)

Worked in branch `claude/magical-satoshi-dc9a74`. On Taras's go-ahead (2026-12-19, «Merge and apply») migrations applied and the branch fast-forwarded into `main` and pushed (see Go-live). Audit, decisions and the "where is what" table: [UX.md](UX.md).

**Done**
- Audit of the six learner questions (UX.md §1): three word lists, three word cards, statistics split, no explanation of learning or of where words come from.
- Taras's decisions (AskUserQuestion): IA approved; new feature «Мої добірки»; `#add` kept as «Своє слово» with an honest explanation; later: remove duplicate and low-value functions.
- Navigation: «Головна · Вчити · Слова · Прогрес · Рейтинг · Акаунт» + «?» (`#help`) in the top bar and «Як це працює» in the footer.
- «Слова» (`#vocab`) is the one list: status tabs Усі / Вивчаю / Вивчені / Нові / На сьогодні with counts, search, «Теми», «Мої добірки», «Фільтри»; «Вчити цю тему», «Вчити цю добірку», «Зберегти як добірку», «Картки з цих слів»; deep links `#vocab/learned`, `#vocab/list/<id>`, `#vocab/tag/<id>`, `#vocab/<id>`. `#words` redirects here, `#word/<id>` opens the card on it.
- One word card (`word-detail.js`) everywhere: topic chips (→ filtered list), «Мої добірки» (add/remove), forms, dictionaries, progress with "what does the status mean", review history on demand (moved from the `#progress` drawer).
- «Як це працює» page: where is what, learning and the four ratings, daily limit, goal, corpus, statuses, word list, word card, topics and lists, where words come from (project-built corpus from DeReWo, admins curate, own words stay local and become proposals on the first sign-in import), free practice. First-visit card with 4 steps on Home.
- Home: «План на сьогодні» + goal in one card, «Мої слова» links; practice moved to «Вчити»; «Прогрес»: numbers and charts only, state legend links into «Слова».
- Removed (UX.md §4.2): `#words` page, progress word lists and drawer, short vocab dialog, Home stat tiles and practice tiles, DeReWo candidates on `#add`, local editing of shared words (revert of earlier edits stays), data-completeness table on `#stats`, custom rank range, three sort options, frequency-stars field.
- «Мої добірки»: `js/data/lists.js`, migration with tables, RLS, limits and `get_list_queue`, SQL test, learn a list via `#learn/list/<id>`. The client hides the feature while the tables are missing.

**Files changed**
- New: `docs/UX.md`, `js/data/lists.js`, `js/views/help.js`, `supabase/migrations/20261219150000_user_lists.sql`, `supabase/migrations/20261219150100_user_lists_grants.sql`, `supabase/tests/user_lists.sql`; `supabase/tests/security.sql` allow-list extended.
- Changed: `js/views/vocab.js` (rewritten), `js/views/word-detail.js`, `js/views/home.js`, `js/views/progress.js`, `js/views/add.js`, `js/views/stats.js`, `js/learn/recall.js`, `js/data/progress.js`, `js/main.js`, `js/core/i18n.js` (VERSION 9), `index.html` (`style.css?v=13`, `main.js?v=15`, help link), `sw.js` (`CACHE = 'wortschatz-v20'`), `css/style.css`, `i18n/uk.json`, `i18n/en.json` (128 keys added or changed), `docs/SCHEMA.md` (§2.12, functions, RLS), `docs/ROADMAP.md` (row 12).
- Deleted: `js/views/words.js`.

**Migrations**: `20261219150000_user_lists.sql` and the fix `20261219150100_user_lists_grants.sql` — applied to production 2026-12-19 by Claude (`supabase db push`, dry run first each time, only these files).

**Go-live (2026-12-19)**
- After `20261219150000`: `user_lists.sql` PASS, but `security.sql` FAIL 4b — Supabase's default privileges had left `authenticated` with TRUNCATE (bypasses RLS), REFERENCES, TRIGGER and table-wide UPDATE on the two new tables. Both tables were empty (0 lists, 0 items). Fixed at once by `20261219150100_user_lists_grants.sql` (revoke all, then exact grants, like every other table); `security.sql` allow-list extended with the five intended writes.
- After the fix on production: `security` PASS, `user_lists` PASS, `rls_progress` PASS, `rls_vocabulary` PASS. Remote migration list = local (15). Production still 1 user, 14 cards, 12,223 active words.
- `main` = `f99674f` (with the article fix), live: `sw.js` `wortschatz-v21`. Live check in Taras's session, read only: new navigation, word card of id 77 shows «der, die, das Erste», «Мої добірки» loads from the database (0 lists). All 54 pre-cached files answer 200 (`index.html` once 503, 200 on retry). The built-in browser refuses to register the service worker ("unknown error when fetching the script") although `sw.js` is served with 200 — not checked in Chrome (Claude in Chrome not connected).

**Tests run**
- JS unit tests `tests/index.html`: **26/26 PASS**.
- Browser (built-in, `localhost:8002`, anonymous, fresh origin): Home, Слова (all tabs, topic filter, `#vocab/learned`, `#vocab/tag/1`), word card from the list and from `#word/5`, `#words` → `#vocab`, Вчити (explanation + practice block), Своє слово, Прогрес (anonymous), Як це працює (`#help/lists`) at 375 px and desktop, uk and en: no console errors, no horizontal overflow (375 px measured).
- `supabase/tests/user_lists.sql`: **PASS** on production (after the migration); `security.sql`, `rls_progress.sql`, `rls_vocabulary.sql`: PASS.
- Not checked: signed-in pages (lists, history in the card, `#progress`) — no session on the test origin; Taras's account was not used. Lighthouse not re-run.

**Fix after go-live (Taras, 2026-12-19)**: «der der, die, das Erste» — word id 77 has article `der` and the articles in its lemma. Display rule `shownArticle()` (`js/data/vocab.js`): no article in front of a lemma that already starts with der/die/das; used by the word list, the word card, Learn, practice and pronunciation (`speakText`). Only active word affected: id 77 (checked in the database). The data itself (article field, gender tag «Чоловічий рід», rank 1) is left for session 11. `main.js?v=16`, `CACHE = 'wortschatz-v21'`.

**Open issues**
- Unused i18n keys of the removed parts (`words.*`, `add.cand.*`, `progress.list.*`) and old CSS (`.drawer`, `.prow`, `.vocab-toolbar`) are still in the files; harmless, to clean up later.
- `data/candidates.json` is no longer used by the app (kept for session 11).
- Own words of a signed-in user stay local (they become proposals only through the first-sign-in import); session 11 decides about `propose_word`.

**Needs Taras** (покроково, українською)
1. (зроблено 2026-12-19, Claude) Міграції застосовано, тести PASS, гілку злито в `main` і відправлено.
2. Після злиття: увійдіть у свій акаунт → «Слова» → «Теми» → позначте тему → «Зберегти як добірку» → «Вчити цю добірку». Відкрийте будь-яке слово → «Додати до добірки» і «Історія повторень».
3. Необов'язково: Lighthouse (Chrome F12 → Lighthouse → Mobile) на живому сайті після злиття — має лишитися ≥ 90.

## Session 11 — Corpus pipeline, 20,000 words (2026-12-19)

Branch `claude/eloquent-davinci-1aee29` (based on `main` f5ca11e). Migrations **applied to production 2026-12-19** after Taras's go-ahead; merged into `main` (`0283459`, fast-forward) and pushed the same day.

**Done**
- Decisions with Taras (2026-12-19): new words with a Wiktionary Ukrainian translation → active + «не перевірено»; without → proposals; corpus choice TOP 20,000 added; admin vocabulary editor = corrections only (CSV import, JSON export removed); `propose_word` and the classification of new words stay. Platform principles recorded in ROADMAP.md.
- Numbering fixed ([ADR 0007](adr/0007-dictionary-position.md)): `source_rank` = DeReWo line (evidence), `freq_rank` = gap-free dictionary position 1…N among active words, recomputed by triggers. The `#N` in «Слова» and «Частотність №» in the card now count our dictionary.
- Reproducible pipeline `tools/corpus/` (wiktionary → dump → build → make_sql → audit), rules and results in [CORPORA.md §5](CORPORA.md); sources, versions, SHA-256 and licences in DATA_SOURCES.md (German + English Wiktionary CC BY-SA 4.0, Leipzig and OpenSubtitles as check signals only).
- Re-match of all 12,223 active words: 22 corrected, 13 newly ranked, 9 kept + flagged `rank`. Fixed id 77 *der, die, das Erste*: rank 1 → 2850, `article` removed (its lemma lists the articles; the derived gender tag «Чоловічий рід» disappears with it). Scan: no other lemma with its own article, no article on a non-noun.
- Growth: TOP 20,000 of the cleaned DeReWo list; 592 new active words + 998 old proposals approved (all flagged «не перевірено»: level B2+, uk, en), 9,717 TOP-20k words wait as proposals (9,334 without a Ukrainian translation in Wiktionary), 482 old non-word proposals rejected with reason, 54 manual demotions (`tools/corpus/review.tsv`: slurs, wrong senses, inflected forms). Nothing deleted, no id changed, progress untouched.
- Card audit (`data/corpus/audit.md`): of 12,223 active words 30 have a complete card; missing IPA 56 %, examples 98 %, topic 43 %, plural 7 %. 611 level-vs-frequency hints.
- UI: corpus selector TOP 20 000 (settings, account, «Слова», admin users), Wiktionary credit in the footer, admin vocabulary editor edits `source_rank`; import/JSON export removed (−22 i18n keys).

**Files changed**
- New: `tools/corpus/{wiktionary,dump_vocab,build,make_sql,audit}.py`, `tools/corpus/review.tsv`, `data/corpus/{rematch,candidates,excluded,audit}.tsv`, `data/corpus/{report,audit}.md`, `docs/adr/0007-dictionary-position.md`, `supabase/migrations/20261219160000_corpus_pipeline.sql`, `supabase/migrations/20261219160100_corpus_20k_data.sql` (generated), `supabase/tests/corpus_positions.sql`.
- Tests changed: `supabase/tests/rls_vocabulary.sql` (check 19), `supabase/tests/rls_progress.sql` (12d).
- Changed: `js/admin/vocab.js`, `js/admin/users.js`, `js/views/{account,settings,vocab}.js`, `js/data/progress.js`, `js/core/i18n.js` (VERSION 10), `i18n/uk.json`, `i18n/en.json`, `index.html` (footer, `main.js?v=17`), `sw.js` (`CACHE = 'wortschatz-v22'`), `.gitignore` (`tools/sources/`), `docs/{CORPORA,DATA_SOURCES,ROADMAP,PROGRESS}.md`.

**Migrations** (applied 2026-12-19 by Claude, `supabase db push`, dry run first)
- `20261219160000_corpus_pipeline.sql`: backup `backup.vocabulary_20261219` first; `source_rank` column (copied from `freq_rank` on first run), `vocab_recompute_positions()` + triggers, audit ignores `freq_rank`, `admin_vocab_save` writes `source_rank`, `corpus_size` 20000 in checks / `get_corpus_counts` / admin stats, `admin_vocab_import` revoked.
- `20261219160050_positions_trigger_fix.sql`: fix found on go-live (see below).
- `20261219160100_corpus_20k_data.sql`: article fixes, re-matched ranks, proposals filled / approved / rejected, new words inserted, positions recomputed. Every change guarded by id + lemma (an admin edit wins), idempotent.

**Tests run**
- Production read-only queries (status counts, full dump, id 77 tags). Syntax of both migrations and the test file parsed with pglast (31 + 40 statements, all PL/pgSQL bodies). **Not executed against any database** (no local Postgres/Docker).
- Browser (built-in, local static server): «Слова» shows TOP 20 000, footer credit, no console errors. Admin pages not checked (need a sign-in).

**Go-live (2026-12-19)**
- Before: production unchanged since the dump (12,223 active, 14 cards). Dry run listed exactly `160000` and `160100`.
- `160000` applied; `160100` failed and was rolled back: `vocabulary_positions_trigger()` read `new_rows` in the same expression as the `tg_op` test, and PL/pgSQL plans the whole expression, so the UPDATE trigger (no transition table) raised 42P01. Every status/source_rank update failed in that window (minutes, no user writes). Fixed at once by `20261219160050_positions_trigger_fix.sql` (nested IF), then `160050` + `160100` applied.
- Result: active 13,790 (+1,567), ranked 13,589, proposed 9,740, rejected 482, backup 18,766 rows, cards 14 (unchanged). TOP 5,000 / 7,000 / 10,000 exact; TOP 15,000 / 20,000 = 13,589. id 77: no article, source rank 2850, position 2680.
- 23 fewer than predicted (1,590): old proposals that already had a translation from session 3 (`tools/candidates.tsv`, e.g. *scheiden*, *Kapelle*, *Akzent*). The guard `v.uk = ''` kept their data, so they were not approved; they are complete and wait in the admin proposals queue.
- Tests on production: `corpus_positions.sql` 8/8 PASS, `security.sql` PASS, `user_lists.sql` PASS, `rls_vocabulary.sql` PASS, `rls_progress.sql` PASS (after updating two checks to the session-11 decisions: admin CSV import now refused with 42501; `get_corpus_counts()` returns 6 corpora incl. 20,000).
- The live frontend (`main`) keeps working: `admin_vocab_save` still accepts the old `freq_rank` field and writes `source_rank`.

**Merge and live check (2026-12-19)**
- `data/vocab-snapshot.json` regenerated from the database (13,790 active words, `snapshot_at` 2026-12-19T14:42Z), `SNAPSHOT_VERSION = 3`, `CACHE = 'wortschatz-v23'`, meta description 13 000+, README counts.
- Bug found while testing: «Слова» used the memoised result of `vocab.load()`, so words added by a later delta sync (the 1,567 new words, for every browser with an older cache) were missing until a reload. Fixed in `js/views/vocab.js` (reads `vocab.list()`; the count line also follows sync).
- Local check on a fresh origin: «Слова» 13,790, word card id 77 «der, die, das Erste» without an extra article, «Частотність № 2680», no gender tag; settings show «Топ 20 000 — 13 589 слів»; unit tests 26/26 PASS; no console errors.
- Live (GitHub Pages, `sw.js` `wortschatz-v23`, Taras's session, read only): «Слова» 13,790, progress intact (11 learned, 3 learning), Wiktionary credit in the footer. The built-in browser still refuses the service worker ("unknown error when fetching the script"), as in session 12.

**Open issues**
- TOP 15,000 / 20,000 hold 13,612 words until the ~9,300 proposals get Ukrainian translations.
- New words have level B2+ (rule, flagged); a B2/C1/C2 split needs an open list. Topics for the new words: session-8 classification run.
- Leipzig licence page could not be read (bot check).
- The corpus choice exists in both «Налаштування» and «Акаунт» — a duplicate to remove (principle 2).

**Needs Taras** (покроково, українською)
1. (зроблено 2026-12-19, Claude) Міграції застосовано, усі тести PASS.
2. (зроблено 2026-12-19, Claude) Гілку злито в `main` і відправлено; сайт показує 13 790 слів.
3. Вирішіть щодо ~9 300 слів без українського перекладу: (а) Claude готує переклади з позначкою «не перевірено», (б) чекати іншого відкритого джерела, (в) лишити як пропозиції.
4. Підтвердьте ліцензію Leipzig Corpora (https://wortschatz.uni-leipzig.de/en/download) або залиште її лише як сигнал перевірки (так зараз).
5. Перегляньте `tools/corpus/review.tsv` (54 слова, які я не додав автоматично) і 611 підказок рівня в `data/corpus/audit.md`.

## Session 13 — Public lists «Добірки», «Усі слова» by default (2026-12-19)

Worked in branch `claude/determined-mendel-225318`, rebased on `main` `28a3d03` (session 11 merged and live). Implements the platform philosophy (Taras, 2026-12-19; ROADMAP "Philosophy"). On Taras's go-ahead («роби», 2026-12-19) the migration was applied and the branch fast-forwarded into `main` and pushed (see Go-live).

**Decisions (Taras, AskUserQuestion 2026-12-19)**: anonymous visitors may browse public lists; a public list shows its author's display name; moderation = an admin hides a list (reversible, logged with a reason the owner sees), no delete. Learning a public list also works without an account (local progress, like all anonymous learning) — the account is needed to copy and publish.

**Done**
- Migration `20261219170000_public_lists.sql` (idempotent, after session 11's `20261219160000/160050/160100`, all applied on production): `user_lists.is_public / published_at / hidden_at / hidden_reason`; SECURITY DEFINER RPCs with `search_path = ''` and exact grants: `set_list_public` (owner, refused while hidden or empty), `public_lists` and `public_list` (anon + authenticated; never return the author's user id), `copy_list` (signed in), `admin_hide_list` (checks `is_admin()`, logs `hide_list` / `unhide_list` in `admin_audit_log`), internal `user_list_visible`; `get_list_queue` now also serves visible public lists (runs as definer, all progress reads scoped to `auth.uid()`). Lists of deactivated authors leave the public section. Tables stay owner-only under RLS; clients still update only `name`.
- `profiles.corpus_size` default NULL («Усі слова») for new accounts; existing profiles keep their value. Anonymous device default `corpus: 'all'` too (only devices that never chose a corpus change).
- UI: one new navigation entry «Добірки» / «Lists» (`#lists`): search, list cards (name, author, words, date, «моя»), `#lists/<id>` with the words, «Вчити цю добірку», «Копіювати до моїх добірок», «Керувати добіркою» for the owner. Publishing: «Слова» → 📁 → «Керувати добіркою» → «Опублікувати в «Добірках»» (with a note that the profile name is shown). Admin: «Показати приховані», «Приховати (модерація)» / «Знову показати»; audit log filter and text for the list actions. «Як це працює» → «Теми і добірки» (2 new paragraphs) and «Де що знаходиться». While the migration is missing the page says «Публічні добірки ще не ввімкнено» and the publish checkbox is hidden.

**Files changed**
- New: `supabase/migrations/20261219170000_public_lists.sql`, `supabase/tests/public_lists.sql`, `js/views/lists.js`.
- Changed: `js/data/lists.js`, `js/views/vocab.js`, `js/learn/recall.js`, `js/main.js`, `js/views/help.js`, `js/admin/audit.js`, `js/admin/common.js`, `js/core/settings.js`, `js/data/progress.js`, `js/core/i18n.js` (VERSION 11), `index.html` (nav entry, `style.css?v=14`, `main.js?v=18`), `sw.js` (`wortschatz-v24`, `lists.js` pre-cached), `css/style.css`, `i18n/uk.json`, `i18n/en.json` (39 keys added, 3 changed), `supabase/tests/security.sql` (check 9), `docs/SCHEMA.md`, `docs/ROADMAP.md`.
- Rebase on session 11 (rechecked in the browser after the rebase: «Слова» 13,790, corpus select incl. TOP 20 000 with «Усі слова» default, `#lists` fallback, unit tests 26/26): conflicts in `index.html`, `sw.js`, `js/core/i18n.js`, `js/data/progress.js`, PROGRESS resolved (versions above main's `main.js?v=17`, i18n 10, `wortschatz-v23`; snapshot `?v=3` kept; anonymous corpus list keeps 20000 with fallback «Усі слова»).

**Migrations**: `20261219170000_public_lists.sql` — applied to production 2026-12-19 by Claude (`supabase db push --remote`, dry run first: only this file).

**Go-live (2026-12-19)**
- Dry run listed exactly `20261219170000`; applied without errors. Remote migration list = local (19).
- Tests on production right after: `public_lists.sql` **PASS** (6 checks, first run), `security.sql` **PASS** (incl. new check 9), `user_lists.sql` PASS, `rls_progress.sql` PASS, `corpus_positions.sql` PASS.
- Read-only check after the tests: `profiles.corpus_size` default NULL, 0 lists, 0 public lists, 0 list audit rows (tests rolled back), 1 user, 14 cards (unchanged).
- `main` = `54f00e4`, live `sw.js` `wortschatz-v24`. Live check (built-in browser, Taras's session, read only): `#lists` shows «Ще ніхто не опублікував добірку» and the admin «Показати приховані»; no console errors except the known service-worker refusal of the built-in browser.
- Found on go-live: right after the deploy the same page showed raw keys (`pl.title`) and «lists.browse is not a function» for ~10 minutes. Only `main.js` carries `?v=`; its imports (`js/data/lists.js`, `js/core/i18n.js`, …) came from the browser's HTTP cache (GitHub Pages `max-age=600`). Fixed itself after the cache expired; affects every deploy (open issue below).

**Tests run**
- No local Postgres/Docker: the SQL tests ran on production after the migration (see Go-live), all PASS.
- JS unit tests `tests/index.html`: 26/26 PASS.
- Browser (built-in, localhost, anonymous): against the real database (no migration) `#lists` shows the "not enabled" message, no other errors; with the two read RPCs mocked in the page (local-only fetch stub, not in the repo): list page, search, `#lists/7` with words, «Вчити цю добірку» → `#learn/list/7` learns the list locally, unknown list → «Добірку не знайдено», English UI, 375 px (nav fits), help page; anonymous corpus select shows «Усі слова». Not checked in the browser: signed-in flows (publish checkbox, copy, admin hide) — no test account was used.

**Open issues**
- After each deploy, visitors may get the new `main.js` with up to 10-minute-old module files (only `main.js` is versioned). Fix: version every module import (or import map with `?v=`) in one place.
- `public_lists` counts words per list on every page (fine at the current size; add a counter column if lists grow to thousands).
- Nothing stops a user from publishing a list with an offensive *name*; moderation is after the fact (admin hide). A "report" button was not wanted for now.
- The ROADMAP "Philosophy" section lives on the session-11 branch; this branch only references it.

**Needs Taras** (покроково, українською)
1. (зроблено 2026-12-19, Claude) Міграцію застосовано, тести PASS, гілку злито в `main` і відправлено.
2. Після цього: «Слова» → 📁 виберіть добірку → «Керувати добіркою» → «Опублікувати в «Добірках»» → перевірте розділ «Добірки» (також у вікні без входу). Як адмін: відкрийте добірку → «Приховати (модерація)» → «Показати приховані» → «Знову показати».
3. Ваш власний корпус лишається, як був (Топ 5000). Якщо хочете вчити весь словник — «Мій акаунт» → «Корпус слів» → «Усі слова».

### Module versioning (session 13 follow-up, 2026-12-19, Taras: «роби сам»)

- Cause: only `js/main.js` had `?v=`; its imports were plain URLs, cached 10 minutes by browsers without an active service worker (first visit, the built-in browser). Seen on the session-13 go-live.
- Fix: `tools/version_assets.py` writes one import-map entry per module into `index.html` (`"./js/x.js": "./js/x.js?v=N"`, 55 modules), so relative imports resolve to the versioned URL without changing any import statement; it also sets `main.js?v=N`, bumps `CACHE` and rewrites the `sw.js` pre-cache list with the same URLs. `--check` reports modules missing from the map. Now `?v=19`, `wortschatz-v25`.
- Rule for later sessions: after any JS change run `python tools/version_assets.py` (docs/RELEASE.md). New module files are picked up automatically.
- Tested locally (built-in browser, anonymous): `#lists` (real database: «Ще ніхто не опублікував добірку»), `#learn`, `#leaderboard` — 28 modules loaded, all with `?v=19`, none twice; unit tests 26/26 PASS.

### SMTP postponed (Taras, 2026-12-19)

- In the dashboard: minimum password length already 8. Custom SMTP was prepared (Gmail, `smtp.gmail.com:465`), then Taras decided «відкладаємо, не робимо»: the form was left unsaved, custom SMTP stays **off** (checked after reload). Consequence unchanged: new people on other addresses get no confirmation e-mail; auth templates in `docs/EMAIL_TEMPLATES.md` wait for SMTP.

## Session 11b — Translations, varied learning, simpler interface (2026-12-19, in progress)

Branch `claude/eloquent-davinci-1aee29`, rebased on `main` `63349f6`. Taras: «Так, застосувати й злити» → migrations 180100/180200/180300 applied and the branch merged into `main` (see Go-live). Translations (180000) not finished, not applied.

**Done**
- Translations (Taras: «додай переклади сам»): Claude translates the 9,334 TOP-20k proposals without a Ukrainian translation, in 24 batches (`tools/corpus/translate/in_NNN.tsv` → `out_NNN.tsv`, `?` = unsure → stays a proposal). `tools/corpus/translate.py` validates them and generates `data/corpus/translations.tsv` + `supabase/migrations/20261219180000_corpus_uk_translations.sql` (both left untracked until all batches are done). Batches 1–8 done: 3,171 translated, 29 left as proposals. Every translated word gets «не перевірено» (`uk`).
- Learning order (Taras: «Вчити» must not always start with der/die/das): new words come from a window of the next max(3×limit, 30) unseen words by rank, picked in a daily per-user order (`md5(seed‖id)` on the server, FNV-1a in the browser); the session mixes them between reviews (`mixQueue`). Migration `20261219180200_queue_variety.sql` (`get_daily_queue`, `get_list_queue`, same grants and checks).
- Card «der, die, das Erste» (id 77) split into «der Erste» (same id, progress kept), «die Erste», «das Erste»; backup `backup.vocabulary_77_20261219` first. Migration `20261219180100_split_erste.sql`.
- «Слова»: rank filter (ТОП 1 000 … 20 000) removed (Taras: «Прибрати»).
- Interface simplification (Taras: «ПЛАТФОРМУ МАЄ РОЗУМІТИ НАВІТЬ ДИТИНА», «Так, усе»):
  - Menu: Вчити · Слова · Добірки · Я. «Головна» → «Вчити» (#home redirects). «Я» = tabs Прогрес · Рейтинг · Акаунт/Налаштування. One help link (header).
  - Вчити: «Вивчено X з N», first-visit help card; free practice (cards/test/quiz) removed, old links open «Вчити». Local test history in localStorage is left as is.
  - Слова: search, Теми, Мої добірки, tabs Усі/Вивчаю/Вивчені; no pos/level/sort filters, no «Картки з цих слів», no rank number.
  - Прогрес: one page for both modes — 3 numbers, bar per level, 14-day activity (`views/progress.js` removed; `charts.js` stays for admin).
  - Рейтинг: 4 short rules, the rest under «Детальніше».
  - Акаунт: name, new words per day, translation language, leaderboard visibility, log out. Removed from the UI: corpus, daily goal (stays 20 in the DB, drives points/streaks), time zone, UI language and theme (header buttons), voice, speed, JSON backup.
  - Help rewritten for the 4 menu items; per-page «Як це працює?» links removed.
  - Migration `20261219180300_corpus_all_words.sql`: `profiles.corpus_size` → NULL for everyone, backup `backup.profiles_corpus_20261219` first. The browser already ignores the corpus.
- Versions: `tools/version_assets.py` → modules `?v=20`, `CACHE = 'wortschatz-v26'`; i18n VERSION 12; `style.css?v=15`.

**Files changed**: `index.html`, `sw.js`, `css/style.css`, `i18n/{uk,en}.json`, `js/main.js`, `js/core/{router,i18n}.js`, `js/data/progress.js`, `js/learn/{queue,recall}.js`, `js/views/{account,add,help,home,leaderboard,lists,settings,stats,ui,vocab,word-detail}.js`; removed `js/views/progress.js`, `js/views/practice/*`; `tests/queue.test.js`; `tools/corpus/translate.py`, `tools/corpus/translate/*`; migrations `20261219180100`, `180200`, `180300`.

**Migrations**: `20261219180100_split_erste.sql`, `20261219180200_queue_variety.sql`, `20261219180300_corpus_all_words.sql` — **applied 2026-12-19** by Claude (`supabase db push`, dry run first: exactly these three; the unfinished generated `20261219180000_corpus_uk_translations.sql` was moved out of the folder for the push and stays untracked). Not applied: 180000 (translations). 180100 + 180200 dry-run on production inside `begin … rollback` (split cards and shuffled queue as expected). All parse with pglast.

**Tests run**: unit tests `tests/index.html` 28/28 PASS. Browser (built-in, localhost, anonymous, after the rebase): Вчити, Слова (+ Вивчені tab), Добірки, Я → Прогрес / Рейтинг / Налаштування, Як це працює, Своє слово, `#practice/test` → `#learn`; no console errors. Not checked in the browser: signed-in pages (Акаунт, Прогрес from the server) — no test account.

**Open issues**
- Translation batches 9–24 (k 3201–9334) still to do.
- Cards #1 «der, die, das» (article) and #2 (pronoun): split into der/die/das too? Asked, no answer yet.
- Unused i18n keys (old filters, practice, corpus texts) are still in the dictionaries; harmless, to prune later.

**Go-live (2026-12-19)**
- Dry run: exactly 180100, 180200, 180300; all applied without errors.
- Production after: active 13,792 (+2: «die Erste» id 24116, «das Erste» id 24115; id 77 = «der Erste»), `profiles.corpus_size` NULL for all (1 old value in `backup.profiles_corpus_20261219`), backup `backup.vocabulary_77_20261219` 1 row, `user_word_progress` 14, `review_history` 6 (unchanged).
- SQL tests on production: `corpus_positions`, `security`, `public_lists`, `rls_progress`, `tags`, `rls_my_stats`, `points_idempotency` PASS; `user_lists` failed 4c (expected strict rank order) → check updated to the shuffled order, then PASS; `rls_vocabulary` failed 7 right after the push (the recompute had just touched ~11,000 rows, so the test words fell outside the first 1,000 rows of a 1-minute `vocab_delta` window) → PASS a minute later, no change.
- `data/vocab-snapshot.json` regenerated (13,792 words), `SNAPSHOT_VERSION = 4`, modules `?v=21`, `CACHE = 'wortschatz-v27'`. Local check on a fresh origin: «Слова» 13,792, «der/die/das Erste» as three cards, no console errors.

**Follow-up (2026-12-19, Taras)**
- «ВЧИТИ ЗАВЖДИ ГОТОВИЙ ДО ВИВЧЕННЯ НОВИХ СЛІВ»: the daily new-word limit is now the portion size. Migration `20261219180400_learn_always_ready.sql` adds `p_more` to `get_daily_queue` / `get_list_queue` (old 2-argument versions dropped; grants: authenticated only); `buildQueue({ more })`; «Вчити» loads the next portion when one ends («Денну норму виконано — продовжуємо з новими словами»). Setting renamed «Нових слів за раз». Points/goal/streak unchanged (grading was never limited).
- «має бути змога повторювати вже вивчені слова»: `#learn/review` — learned words, soonest due first, 20 at a time; normal FSRS grade, stored with `was_due = false`, so no points. Links in «Вчити» and «Слова → Вивчені». No migration.
- Applied 180400 after Taras's «Так, застосувати» (dry run: only this file). Production tests PASS: `rls_progress` (new 10d/10e), `user_lists`, `tags`, `security`, `public_lists`, `rls_my_stats`, `points_idempotency`. Unit tests 29/29. Browser (localhost, anonymous): next portion after 5 words, also after a reload; review mode through 3 learned words. `?v=23`, `wortschatz-v29`, i18n 14.

- Sign-up closed temporarily (Taras: «додай змогу для нових відвідувачів вчити слова без реєстрації … тимчасово поки не налаштуємо розсилку мейлів»): without SMTP new addresses get no confirmation e-mail. `SIGNUP_OPEN = false` in `js/views/auth/register.js`: #register shows «Реєстрація тимчасово недоступна» + ▶ Вчити, the sign-up links in «Вхід» and «Я → Налаштування» are hidden. Learning without an account already worked (local progress, can be moved to an account later). Sign-in unchanged. UI only — Supabase sign-ups are not disabled. **Set `SIGNUP_OPEN = true` once SMTP works.**
- Translations: batches 9–10 done (3,960 translated, 40 left as proposals).
- Translations: batches 11–18 done (7,145 translated, 55 left as proposals).
- Card #1 «der, die, das» (article) split (Taras: «перше слово потрібно розділи на окремі картки»): id 1 → «der» (progress and history kept), new Artikel cards «die» (id 24135) and «das» (id 24136), source_rank 1 like the old card, translations marked «не перевірено», `article` NULL (the card is the article). Backup `backup.vocabulary_1_20261219`. Migration `20261219180500_split_articles.sql` — dry run inside `begin … rollback` (twice: idempotent), then **applied 2026-12-19** after «Так, застосувати й злити». Card #2 (pronoun) not split. Production: active 13,794, ranks der 1 / die 2 / das 3, pronoun 11; id 1 still has its progress (1) and history (2). `corpus_positions` test updated (id 77 is «der Erste» since 180100 — the old check was stale; new check for the article split) → 9/9 PASS; `rls_progress`, `tags`, `security`, `user_lists` PASS; `rls_vocabulary` 7 failed right after the run (same 1-minute `vocab_delta` window as before) → PASS a minute later. Snapshot regenerated (13,794 words), `SNAPSHOT_VERSION = 5`.
- Learn screen (Taras: «кнопка повторити вивчені має кидатись в очі», «на карті слова … має бути також його номер в системі», another UI pass for simplicity):
  - «🔁 Повторити вивчені» is a bright amber button with the number of learned words.
  - The word card shows its frequency number (#N, the same number as in «Слова»).
  - Help card, sync line and the sign-in notice are below the word card, so on a phone the word comes first.
  - Phone: the answer field takes the whole row; key hints (Enter, 1–4) are hidden on touch screens.
  - The «Денну норму виконано» line is gone (`learn.morePortion` removed): the next portion just starts.
  - Versions: modules `?v=28`, `CACHE = 'wortschatz-v34'`, `style.css?v=16`, i18n 16 (the `sw.js` pre-cache list now has `i18n/*.json?v=16`, `vocab-snapshot.json?v=5`). Unit tests 29/29. Browser (localhost, desktop + 375 px phone, light + dark): ask, answer and review screens, no console errors.

- Translations finished (batches 19–24, k 7201–9334, branch `claude/zealous-curie-0536ab`): all 24 batches done, 9,271 translated, 63 `?` (stay proposals: fragments, names, unknown lemmas). Scan for Latin/`ј`/Russian letters outside brackets: clean.
  - Migration `20261219180000_corpus_uk_translations.sql` (generated by `tools/corpus/translate.py`, 25 statements, parses with pglast). Dry run on production inside `begin … rollback`: proposals without uk 9,199 → 63, active 13,794 → 22,930, all 9,136 flagged `uk`. The other 135 translated rows are no longer untouched proposals in the database, so the WHERE clause skips them. `db push --dry-run` needed `--include-all` (the remote already has 180200–180500) and listed only 180000.
  - **Applied 2026-12-19** after Taras's «так» (`supabase db push --include-all`).
  - SQL tests on production after the push: `corpus_positions`, `points_idempotency`, `public_lists`, `rls_leaderboard`, `rls_my_stats`, `rls_progress`, `security`, `tags`, `user_lists` PASS. `rls_vocabulary` failed check 7 right after the bulk update (same 1-minute `vocab_delta` window as before), then PASS on the re-run. `two_users_live` NOT READY (needs a second account).
  - Two stale tests, not caused by this migration:
    - `admin_rpc` check 11 expects 5 corpora, but `admin_corpus_stats` returns 6 since session 11 (TOP 20000 added).
    - `rls_profiles` check 1 expects the new-profile default `corpus_size = 5000`.
  - Snapshot regenerated (22,930 words, 4.7 MB), `SNAPSHOT_VERSION = 6`, `vocab-snapshot.json?v=6` in `sw.js`. `tools/version_assets.py`: modules `?v=29`, `CACHE = 'wortschatz-v35'`.

**Open issues (translations)**
- (done 2026-12-19, Taras: «Так, онови») Stale checks updated: `admin_rpc` 11 now expects 6 corpora with «all» last; `rls_profiles` 1 expects `corpus_size` NULL (default since 20261219170000). Both PASS on production. Tests only, no migration.
- 63 words stay proposals with no translation (`?`); 9,136 new translations are marked «не перевірено» for review.

- Learn screen, UI pass 2 (Taras approved 7 suggestions with «роби»; branch `claude/happy-dubinsky-627ca5`, merged into `main` 2026-12-19 after Taras's «Так, зливай»):
  1. One counter over the bar: «Сьогодні: 51 / 66» (old «Зроблено · залишилось» kept as its tooltip). «Вивчено X з N» moved under the card as a small quiet link (it links to «Прогрес»/«Я»).
  2. «Не знаю» is a grey secondary button under «Перевірити», with the Esc key (shown like Enter; hidden on touch screens).
  3. «🔁 Повторити вивчені» is calmer: yellow outline + soft fill, the count stays in a solid yellow badge; it sits in the title row.
  4. Card number shown as «№59» («No. 59» in English) with the tooltip «Номер слова за частотою»; card chips have a border and brighter text.
  5. Microphone: lighter background and border, tooltip + aria-label «Сказати вголос».
  6. The sign-in notice has space above it and a ✕; hiding it is remembered (`localStorage dwl.anonHidden`).
  7. «💡 Підказка» (only when the word has a translation) shows the first letter of the main translation. Grading: the rating stays the learner's 1–4 choice and FSRS/points are still computed on the server; with a hint a right answer suggests «Важко» instead of «Добре» and is stored with `was_correct = null` (not a clean correct in the typed-answer stats). No migration.
  - Files: `js/learn/recall.js`, `js/core/i18n.js`, `css/style.css`, `i18n/uk.json`, `i18n/en.json` (9 new keys each), `index.html`, `sw.js`, `docs/PROGRESS.md`. Versions (after merging the translations): modules `?v=30`, `wortschatz-v36`, `style.css?v=17`, i18n 17. Unit tests 29/29 (browser runner; no Node on this machine). Browser (localhost, anonymous): desktop + 375 px, dark + light, uk + en; hint, Esc, ✕ remembered, review button; no console errors.

**Needs Taras** (покроково, українською)
0. (зроблено 2026-12-19, Claude) Переклади застосовано: +9 136 слів у «Слова», усі з позначкою «не перевірено». Перегляньте кілька — якщо бачите помилку, виправте в адмінці або скажіть мені.
1. (зроблено 2026-12-19, Claude) Міграції 180100/180200/180300 застосовано, гілку злито в `main`.
1b. (зроблено 2026-12-19, Claude) Міграцію 180400 («Вчити» без зупинки) застосовано, злито в `main`.
2. Відкрийте сайт і подивіться нове меню (Вчити · Слова · Добірки · Я). Якщо щось незрозуміло — скажіть.
3. (зроблено 2026-12-19) Картку №1 «der, die, das» розділено на der / die / das. Займенник (№2) не чіпав — скажіть, якщо треба і його.
4. (зроблено 2026-12-19) Усі 24 пакети перекладів застосовано.
