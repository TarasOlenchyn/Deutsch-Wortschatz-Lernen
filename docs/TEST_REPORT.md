# Test report — session 10 (2026-12-19)

Acceptance pass before release. Branch `claude/session-10-security-bcb75c`, based on `main` 85e46c5 (live on GitHub Pages). Release summary: [RELEASE.md](RELEASE.md).

## 1. SQL tests on production

Run by Claude with `supabase db query --remote=pmjyxoerszutonbfvzdf --yes -f supabase/tests/<file>.sql` (as `postgres`, Supabase CLI 3.7.0), 2026-12-19 10:18 UTC. Every file creates its own throw-away users and removes them (or rolls back) at the end.

| File | Checks | Result |
|---|---|---|
| `rls_profiles.sql` | own row only, protected columns, anon denied, deactivated read-only, admin reads all | **PASS** |
| `rls_vocabulary.sql` | anon active only, proposals private, admin-only writes, no deletes, audit log | **PASS** |
| `rls_progress.sql` | own cards/history only, no client writes, `apply_review` service-only, two users with different dues | **PASS** |
| `rls_my_stats.sql` | `get_my_stats` scoped to the caller, anon denied | **PASS** |
| `points_idempotency.sql` | 12 checks: award rules, replay = no new points, ledger append-only | **PASS** |
| `rls_leaderboard.sql` | 8 checks: hidden / deactivated / zero-point users, public columns only, periods | **PASS** |
| `admin_rpc.sql` | 11 groups: 42501 for anon and users, no secret columns, last admin kept, audit log | **PASS** |
| `tags.sql` | 12 checks: tag tree, assignments, queue filter, admin RPCs | **PASS** |
| `security.sql` (new) | 8 checks, see §3 | **FAIL 5 before the migration (expected)**; PASS with the migration (simulated, rolled back) |
| `two_users_live.sql` (new, read-only) | see §5 | **NOT READY** (only one account) |

Nothing left behind — row counts before and after the eight runs were identical: 1 user, 1 admin, 6 reviews, 3 cards, 1 ledger row, 0 admin audit rows, 18,766 vocabulary rows (12,223 active + 6,543 proposals), 9,211 tag assignments, 9,211 classification log rows, 18,768 vocabulary audit rows. (Sequences are not rolled back, so new ids skip a few numbers; existing ids are never touched.)

## 2. JS unit tests

`tests/index.html` in the built-in browser (`python -m http.server`, `.claude/launch.json` "static"): **PASS 26 / 26** (normalisation 13, queue order 7, ts-fsrs wrapper / Leitner mapping / local day 6). Node is not installed on this machine, so `node --test` was not run.

## 3. Supabase advisors and catalog checks

`supabase db advisors --remote=pmjyxoerszutonbfvzdf --type all --level info` (2026-12-19): **0 errors**, 33 warnings, 10 info.

| Finding | Count | Decision |
|---|---|---|
| SECURITY DEFINER function executable by `anon` (`is_admin`, `leaderboard`, `vocab_delta`) | 3 WARN | By design: public API. `is_admin` answers only about the caller; `leaderboard` returns 7 public columns of visible users; `vocab_delta` returns active words only. |
| SECURITY DEFINER function executable by `authenticated` | 29 WARN | 28 by design: every `admin_*` RPC checks `is_admin()` and raises 42501 (proven by `admin_rpc.sql`, `tags.sql`, `rls_vocabulary.sql` and by `security.sql` check 7, which scans every body). **1 fixed:** `vocab_require_admin()` is an internal guard and no longer an endpoint. |
| Leaked password protection disabled | 1 WARN | Auth setting (HaveIBeenPwned check). Needs Taras: available on the Pro plan only. |
| Unindexed foreign keys `classification_log.actor_id`, `classification_log.tag_id`, `tag_assignments.assigned_by` | 3 INFO | **Fixed:** covering indexes. |
| Unused index (7) | 7 INFO | Kept: one real user so far; they serve queue, stats and admin queries. |

Own read-only catalog checks (`supabase db query --read-only`), all OK:
- RLS enabled on all 13 tables in `public`; the only view `vocab_tags` has `security_invoker = true`.
- All 63 functions in `public` have a fixed `search_path` (none without).
- `anon` has no INSERT/UPDATE/DELETE/TRUNCATE on any table and SELECT only on `vocabulary`, `tags`, `tag_parents`, `tag_assignments`, `vocab_tags` (each further limited by RLS).
- `authenticated` writes only: `profiles` (UPDATE of 9 safe columns, own row while active), `vocabulary` (INSERT/UPDATE, admins only by policy), `tags` / `tag_parents` / `tag_assignments` (admins only by policy). No grants on other sequences except `vocabulary_id_seq` (admin inserts).
- Service-only functions (`apply_review`, `apply_migration`, `award_points`, `leaderboard_rows`, `classification_import`, `recompute_streak`, `handle_new_user`, …) are not executable by `anon`/`authenticated`.
- No storage buckets. Append-only logs allow only the `ON DELETE SET NULL` foreign-key updates (checked in the trigger code).

Fix: migration `supabase/migrations/20261219120000_security_hardening.sql` (3 indexes + revoke) with test `supabase/tests/security.sql`. **Applied to production 2026-12-19** after Taras's go-ahead; then `security: PASS` and all 8 earlier tests PASS again; advisors: 0 unindexed foreign keys, 28 "callable by authenticated" warnings. Proof without applying: migration + `security.sql` run in one transaction on production that was then rolled back → all 8 checks passed; afterwards the indexes did not exist and the grant was unchanged.

`security.sql` checks (permanent regression test): 1 RLS on every table; 2 views security_invoker; 3 fixed search_path everywhere; 4 no unexpected write grants for anon/authenticated, no client sequence usage; 5 every foreign key has a covering index; 6 internal functions not callable by clients, no `admin_*` RPC callable by anon; 7 every `admin_*` SECURITY DEFINER RPC contains an `is_admin()` check; 8 behaviour after the revoke (user → 42501, admin can still run `admin_vocab_stats` / `admin_vocab_search`).

## 4. Secrets

- Tracked files (`git grep`) for `service_role`, `sb_secret_`, `sk-…`, JWTs (`eyJ…`), AWS/Google/GitHub key patterns, private keys, `password =`: only names and `env(...)` references (migrations, `config.jsonc`, Edge code reading `SUPABASE_SERVICE_ROLE_KEY` from the Supabase runtime, tools refusing secret keys). No values.
- Full git history (50 commits, `git log --all -p`): the only keys ever committed are the publishable key `sb_publishable_R1AE…` and the placeholder in `js/config.example.js`. No `.env` or secret file was ever added.
- Served assets: 67 files from the live site (`index.html`, `sw.js`, every precached file, all modules, i18n, manifest, `_shared/*.js`) downloaded and grepped: the publishable key appears only in `js/config.js`. `.env`, `.git/HEAD`, `.git/config`, `supabase/.temp/project-ref`, `supabase/.env` → 404.
- `.gitignore` now also ignores `.env` and `.env.*` (except `.env.example`) as a guard.
- Edge Function secrets (`supabase secrets list`, session 8): only the built-in `SUPABASE_*` values.

## 5. Live browser check

Live site https://tarasolenchyn.github.io/Deutsch-Wortschatz-Lernen/ (`CACHE wortschatz-v18`, `main.js?v=14`). Claude in Chrome was not connected; the built-in browser was used. That browser still held Taras's session from an earlier check, so signed-in pages were checked **read-only** (no rating, no setting changed, no sign-out). Anonymous tests ran on a separate origin `http://127.0.0.1:8001` serving the same commit (all 67 live files compared byte for byte, ignoring line endings: identical) against the live database, so Taras's session and data were not touched; the anonymous test data was deleted afterwards.

| Area | Result |
|---|---|
| Anonymous home | counts from local data, "learning without an account" note, corpus Top 5,000 = 4,193 words |
| Anonymous learning session | *der, die, das*: "артикль" → "close" with the expected answer, intervals ≈1 min / ≈6 min / ≈10 min / ≈10 d, key 3; next words with empty Enter + key 1 and key 3 → 3 cards + 3 log rows in IndexedDB, nothing queued for the server |
| Corpus switch 5k → 10k → 5k (anonymous) | home shows 6,474 then 4,193 words; the 3 FSRS cards stay byte-identical, log 3 rows, "already 3 new today" kept → **PASS** |
| Topic session `#learn/tags/21` (Їжа) | banner «Вивчення теми: Їжа», 7 words = daily limit 10 minus 3 introduced today, first word *das Gericht* |
| Leaderboard (anonymous) | board with public columns only, sign-in prompt |
| Admin route blocked | `#admin/users`, `#admin/tags` → `#login/admin/…`; `#progress` → `#login/progress` |
| Public API as attacker (publishable key, no session) | all per-user and log tables → 42501; proposals → `[]`; every `admin_*` RPC, `vocab_require_admin`, `get_my_stats`, `get_daily_queue`, `my_leaderboard_position` → 42501; `apply_review` / `award_points` → not found (no grant); INSERT `vocabulary`, PATCH `tags` → 42501; `submit-review` → 401 `not_signed_in` |
| Signed in (Taras, read-only) | Home (limit 15, goal 30), My progress (server numbers, charts, lists), Leaderboard (#1, 2 points), Account, `#learn` (first card shown, not rated) |
| Admin pages (Taras) | Users (1), Analytics, Audit log (0 rows), Vocabulary admin (12,223 active / 6,543 proposals), Classification (12,223 classified, 9,211 tags) |
| 375 px | all pages without horizontal scroll **except Admin → Users** (505 px wide: the 5-tab admin sub-navigation did not fit). **Fixed** in `css/style.css` (tab row scrolls inside itself, no wrapping), checked by injecting the rule into the live page: every admin page and all main pages 375 px; desktop tab row unchanged. Bottom navigation fixed. |
| Console | no errors on the local origin; on the live origin only "An unknown error occurred when fetching the script" — the built-in test browser cannot register any service worker (known since session 2; `sw.js` returns 200). |

Not checked here (need a password, a microphone or a second account; steps for Taras in RELEASE.md): register, e-mail confirmation, login, logout, password reset, voice input, a non-admin account opening admin pages in the UI (the database side is proven by `admin_rpc.sql` and the API probes above), two real accounts.

## 6. Two-user scenario

`supabase/tests/two_users_live.sql` (read-only; it switches the transaction to read-only before doing anything). It picks U2 = newest active non-admin account with ratings and U1 = the active admin with most ratings, and checks as U2 through RLS: no profile, card, review, daily, stats or ledger row of anyone else; U2's own card count matches; `get_my_stats` counts U2's cards only; `admin_list_users` → 42501; and as U1 `get_my_stats` counts U1's cards. It then prints both accounts' cards/reviews, words studied by both, how many of those have a different schedule, and the first 10 queue ids of each.

- Now: `NOT READY` (one account).
- Simulated (temporary second user with 2 ratings, one on a word Taras also studies, whole transaction rolled back): `two_users_live: PASS (4 checks)`, U1 3 cards / 6 reviews, U2 2 / 2, 1 shared word with a different schedule, queues differ (U1 `77,3,6,4,…`, U2 `1,12,77,7,…`). Afterwards: 1 user, 6 reviews, 3 cards.
