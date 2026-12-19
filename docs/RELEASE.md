# Release report — Deutsch Wortschatz lernen (session 10, 2026-12-19)

Live: https://tarasolenchyn.github.io/Deutsch-Wortschatz-Lernen/ (GitHub Pages from `main`). Backend: Supabase project `pmjyxoerszutonbfvzdf` (EU). Test details: [TEST_REPORT.md](TEST_REPORT.md). History per session: [PROGRESS.md](PROGRESS.md).

## Features

- **Learning (FSRS, Active Recall)** `#learn`: German word → type or say the translation (uk-UA / en-US voice input) → correct / close / wrong → rating 1–4 with interval previews. Server-side scheduling (Edge Function `submit-review`, ts-fsrs 5.4.2), offline queue with idempotent `client_review_id`. Without an account: local ts-fsrs in IndexedDB.
- **Corpora** Top 5k / 7k / 10k / 15k / all (by DeReWo rank); switching never touches existing cards. Daily new-word limit 5–50 (default 10) and daily goal.
- **Topics**: 28 topics + 15 subtopics, 9,211 tag assignments over 12,223 words; "Learn this topic" (`#learn/tags/…`).
- **Vocabulary** `#vocab`: 12,223 words, search de/uk/en, filters, topic tree, word dialog with forms (nouns, verbs, adjectives), TTS, dictionary links; cached in IndexedDB with delta sync.
- **My progress** `#progress`: tiles, charts (inline SVG), word lists, word drawer with full rating history.
- **Leaderboard** `#leaderboard`: week / month / all time, points computed only in the database (SCORING.md), opt-out visibility.
- **Practice** cards / test / quiz without effect on the schedule.
- **Accounts**: register, e-mail confirmation, login, logout (this device), forgot/reset password, account settings, one-time import of old local progress.
- **Admin** (`is_admin()` only): users (status/role, detail, audit), analytics, vocabulary editor (CRUD, CSV/TSV import, proposals), classification manager, admin audit log.
- **UI**: Ukrainian / English interface (independent of the translation language), mobile bottom navigation, light/dark theme, PWA (service worker, offline), Lighthouse mobile 100/100/100/100 (session 9).

## Files

| Path | What |
|---|---|
| `index.html`, `sw.js`, `manifest.webmanifest`, `css/style.css`, `icons/` | shell, service worker (`CACHE` versioned), styles. Every JS module is versioned through the import map in `index.html`: after a JS change run `python tools/version_assets.py` (bumps all modules' `?v=`, `main.js?v=` and `CACHE`, rewrites the pre-cache list) |
| `js/main.js`, `js/core/` | router, auth, Supabase client, i18n, IndexedDB, settings, speech, errors |
| `js/config.js` | public project URL + publishable key only (`config.example.js` = template) |
| `js/data/` | vocabulary cache, progress (server + local), tags, migration |
| `js/learn/` | ts-fsrs wrapper, answer normalisation, queue, voice, Active Recall view |
| `js/views/`, `js/admin/` | pages; admin pages lazy-loaded |
| `i18n/uk.json`, `i18n/en.json` | 1,152 keys each |
| `data/vocab-snapshot.json` | first-load vocabulary snapshot (2.2 MB) |
| `supabase/migrations/` | 13 migrations (below) |
| `supabase/functions/` | Edge Functions `submit-review`, `import-local-progress`, `_shared/` (also imported by the browser) |
| `supabase/tests/` | 10 SQL test files |
| `tests/` | JS unit tests (browser runner `tests/index.html`, also `node --test`) |
| `tools/` | Python (stdlib only): vocabulary import/export, DeReWo gaps, offline classification |
| `docs/` | architecture, schema, scoring, corpora, data sources, ADRs 0001–0006, roadmap, progress, this report |

## Migrations

| File | Content | Production |
|---|---|---|
| `20261218160000_types.sql` | enum types | applied |
| `20261218160100_profiles.sql` | profiles, `handle_new_user`, `is_admin`, `is_active`, RLS | applied |
| `20261218170000_vocabulary.sql` | vocabulary, audit log, delete block | applied |
| `20261218170100_vocabulary_rpc.sql` | `vocab_delta`, `propose_word`, `admin_vocab_*` | applied |
| `20261218180000_progress.sql` | cards, review history, daily activity, user stats | applied |
| `20261218180100_progress_rpc.sql` | `apply_review`, `apply_migration`, queue, corpus counts | applied |
| `20261218190000_my_stats.sql`, `…190100_my_stats_typed.sql` | `get_my_stats` | applied |
| `20261218200000_points_leaderboard.sql` | points ledger, awards, leaderboard | applied |
| `20261218210000_admin_users.sql` | admin users, audit log, analytics | applied |
| `20261219090000_tags.sql`, `…090100_tags_rpc.sql` | tags, classification, tag queue | applied |
| `20261219120000_security_hardening.sql` | 3 FK indexes, `vocab_require_admin` not an endpoint | applied 2026-12-19 (`security.sql` PASS) |

## Dependencies (pinned)

| Dependency | Version | Where |
|---|---|---|
| `@supabase/supabase-js` | 2.120.1 | browser import map (jsDelivr `+esm`), Edge Functions (`npm:`) |
| `ts-fsrs` | 5.4.2 | browser import map (jsDelivr `+esm`), Edge Functions (`npm:`) |
| Supabase CLI | 3.7.0 (used for deploy/tests; not a runtime dependency) | Taras's machine (scoop) |
| Python | 3.x, standard library only | `tools/` |
| DeReWo word-frequency list | IDS Mannheim, CC BY-NC (see DATA_SOURCES.md) | ranks |

No bundler, no npm install, no other runtime libraries. The service worker pre-caches both CDN modules.

## Supabase setup (from zero)

1. Create a project (EU region). Keep the project URL and the **publishable** key; never put the secret/service-role key in the repo or the chat.
2. `js/config.js` ← URL + publishable key (template `js/config.example.js`).
3. CLI: `supabase login`, `supabase link --project-ref <ref>`, `supabase db push --linked` (all migrations in order).
4. Edge Functions: `supabase functions deploy submit-review --no-verify-jwt` and `… import-local-progress --no-verify-jwt` (they verify the JWT themselves; `SUPABASE_*` secrets are provided by the platform).
5. Auth → URL configuration: Site URL = the Pages URL; redirect URLs = `<Pages URL>/**` and `http://localhost:8000/**`.
6. Auth → Providers → Email: confirm e-mail on, minimum password length 8. Auth → custom SMTP, then the templates from `docs/EMAIL_TEMPLATES.md`, then raise the e-mail rate limit.
7. Vocabulary: `python tools/import_vocab.py --apply --proposals` (admin login typed in the terminal), classification `python -X utf8 tools/classification/import.py --sql …` + `supabase db query`.
8. Run every file in `supabase/tests/` (`supabase db query --linked -f …`): each must print `…: PASS`.

## Admin setup

Register normally, confirm the e-mail, then once in the SQL editor:
```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'YOUR-EMAIL');
```
Further admins: Admin → Users → user → «Зробити адміністратором» (audited). The last active admin can never be demoted or deactivated (trigger, error DW002); an admin cannot change their own role/status (DW001).

## Security model

- The browser holds only the publishable key; every rule is in the database.
- RLS on all 13 tables. Users read only their own progress, history, stats, points and profile; admins read all. Clients have **no** write grants on progress, history, stats or points; only the Edge Functions (service role) call `apply_review` / `apply_migration`, which recompute the card server-side, clamp review times and award points in the same transaction (ADR 0004/0005).
- Profile updates: own row, 9 safe columns, only while active; role/status only through audited admin RPCs.
- Vocabulary: anon/users read active words (+ own proposals); only admins write; rows can never be deleted (archive); every change is audited.
- Every `admin_*` RPC is SECURITY DEFINER with `search_path = ''` and an explicit `is_admin()` check (42501); internal functions are not executable by clients.
- Append-only logs: review history, points ledger, vocabulary audit, admin audit, classification log.
- Leaderboard exposes display name and 5 numbers of visible, active users only — never id or e-mail.
- Edge Functions: CORS limited to the Pages origin and localhost; JWT verified in code; batches of ≤ 100.
- No storage buckets; no LLM or other API keys anywhere.

## Test results (2026-12-19)

All 8 existing SQL tests **PASS** on production, JS unit tests **26/26 PASS**, no secrets in repo, history or served files, advisors 0 errors (all warnings explained or fixed), live check passed except one layout bug (admin tabs at 375 px), fixed in this branch. Details: [TEST_REPORT.md](TEST_REPORT.md).

## Known limitations

- Custom SMTP is not set: Supabase's built-in mailer sends only a few e-mails per hour and only to members of the Supabase team, so strangers cannot complete sign-up yet.
- Leaked-password protection (HaveIBeenPwned) requires the Supabase Pro plan.
- The embedded Claude test browser cannot register service workers; offline mode was checked in sessions 2–9 only indirectly (files 200, cache versions). Voice input and the old-progress import dialog were never tested on a real device/microphone by Claude.
- Only one real account exists: the two-user scenario is proven by SQL tests and a rolled-back simulation, not yet by two real accounts.
- `README.md` still describes the old Leitner/localStorage app in parts (feature list); docs in `docs/` are current.
- Vocabulary quality issues (ranks with gaps and shared ranks, id 77 "der der, die, das Erste") are planned for session 11.
- DeReWo licence is non-commercial.
- Free Supabase plan: Edge Function quota and pausing after inactivity.

## Needs Taras

See the session 10 entry in [PROGRESS.md](PROGRESS.md) (Ukrainian, step by step).
