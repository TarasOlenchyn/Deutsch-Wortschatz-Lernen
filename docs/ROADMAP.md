# Roadmap

Maps PROMPTS.md sessions 2–10 to concrete tasks after the session-1 decisions ([ADRs](adr/), [SCHEMA.md](SCHEMA.md)). One session = one goal = one commit series. Status is tracked in [PROGRESS.md](PROGRESS.md).

| Session | Goal | Status |
|---|---|---|
| 1 | Audit and architecture | done |
| 2 | Supabase foundation, auth, profiles, i18n core | done (SMTP + email templates open) |
| 3 | Vocabulary in Supabase, admin vocabulary | done (RLS PASS, live admin edit audited) |
| 4 | FSRS engine, Active Recall, voice, migration | done (live; RLS PASS; import dialog and voice not checked on real data/device) |
| 5 | My Progress | done (live; RLS PASS; second real device not tested, simulated by clearing local data) |
| 6 | Leaderboard | done (live; points + RLS tests PASS; formula in SCORING.md) |
| 7 | Admin users | done (live; migration applied; anon → 42501 checked; `admin_rpc.sql` PASS) |
| 8 | Tags and classification | done, live (merged 2026-12-19; migrations applied, tags.sql PASS, 12,223 words classified and imported) |
| 8b | Data enrichment (IPA, examples) | — |
| 9 | Full i18n, navigation, branding, performance | done, live (merged 2026-12-19; Lighthouse mobile 100/100/100/100) |
| 10 | Security pass and release | done, live (merged 2026-12-19; all SQL tests PASS, migration applied; two-user check waits for a second account) |
| 11 | Corpus pipeline by Claude Code, 20,000 words (Taras, 2026-12-18; after session 10) | done, live (merged 2026-12-19; migrations applied, corpus_positions + security + RLS tests PASS) |
| 12 | UX simplification: one word list, one word card, «Як це працює», «Мої добірки» (Taras, 2026-12-19) | done, live (merged 2026-12-19; migrations applied, user_lists.sql + security.sql PASS) |
| 13 | Platform philosophy: public lists «Добірки», «Усі слова» as default corpus (Taras, 2026-12-19) | built on its own branch; migration not applied yet (waits for Taras's go-ahead; rebased on session 11) |

## Platform principles (Taras, 2026-12-19)

Every session is checked against these:
1. **Continuous growth of the vocabulary** is the focus: every feature must help learn more words or keep them.
2. **Simplicity and function**: a clear, simple UI; duplicate functions are removed, not added.
3. **Easy progress tracking**: simple, clear reports — what is learned, what remains.

Philosophy (Taras, 2026-12-19):
- **Stage 1: know and recognise all German words by default.** The word base aims at the whole language; the default learning path is the whole dictionary in frequency order, not a TOP-N subset.
- **Lists are made by users.** Sets by topic, level, frequency etc. come from users (today: private «Мої добірки», session 12).
- **Lists are a public section.** Everyone can browse the lists of others and learn a list from there.

Consequences (session 13 builds the first two, see below): default corpus = «Усі слова» instead of TOP 5000 for new users; public, browsable lists (publish own list, browse, learn, copy) with RLS for owner-only edits and moderation; the dictionary keeps growing past 20,000 by the session-11 pipeline.

## Session 2 — Supabase foundation

- Migrations: types; `profiles` + `handle_new_user` trigger; `is_admin()`, `is_active()`; column grants on `profiles`; RLS per matrix.
- `js/config.example.js` (committed) and `js/config.js` (public URL + publishable key only); importmap with pinned `@supabase/supabase-js` exact version (latest 2.x at the time, verified as `+esm` without a bundler).
- **i18n core** (moved from session 9): `js/core/i18n.js`, `i18n/uk.json`, `i18n/en.json`; all new auth/account strings through `t()`.
- Module skeleton: `js/main.js`, `js/core/router.js` with guards; the legacy `app.js` keeps running inside the new shell until session 4 splits it.
- Auth UI: register (+ leaderboard visibility checkbox), confirmation notice, login, logout, forgot password, reset page via `?token_hash=&type=recovery` + `verifyOtp()`, session restore, uk/en error messages.
- Account page: display name, leaderboard visibility, UI language, translation language, daily new limit (5–50, default 10), daily goal, time zone.
- `supabase/tests/rls_profiles.sql`.
- Needs Taras: create the project (EU region), Site URL + redirect URLs, email templates with `token_hash` links, SMTP, SQL to make the first admin.

## Session 3 — Vocabulary

- Migrations: `vocabulary` (+ sequence from 12241, `search_text` trigger, `pg_trgm`), `vocabulary_audit_log` + trigger, delete-blocking trigger, `propose_word()`, `admin_vocab_*` RPCs.
- `tools/import_vocab.py`: `words.json` → table, `id = n`, upsert, report (duplicates, missing uk/en, missing rank). Counts must equal 12,223.
- DeReWo: download from IDS Mannheim into git-ignored `tools/derewo/`, `docs/DATA_SOURCES.md`; derived ranks for the 240 unranked words (CORPORA.md §3); `data/missing_top15000.tsv` → `status = 'proposed'`.
- ADR 0001 delivery: `tools/export_vocab.py` → `data/vocab-snapshot.json`; `js/data/vocab.js` with IndexedDB + delta sync (moved from session 9).
- Vocabulary page: search de/uk/en, filters POS/level/rank range, sort by rank, windowed list.
- Admin → Vocabulary: CRUD, alternatives, CSV/TSV import with preview + duplicate check, export CSV/JSON, views duplicates / incomplete / proposed (approve/reject).
- Retire `tools/convert.py`; update README numbers and `index.html` meta ("6000+").
- `supabase/tests/rls_vocabulary.sql`.
- Implemented 2026-12-18 with these decisions: the vocabulary page is a new shell route `#vocab` next to the legacy `#words` list (which keeps progress filters until session 4 splits `app.js`); proposals may have empty uk/pos/level while not active (SCHEMA.md §2.2); delta sync uses an RPC `vocab_delta()` with keyset paging so archived words reach clients; the base import runs with the admin's own login, never a service-role key; local custom-word ids move to 1,000,001+ so they never collide with shared ids.
- Carried to session 4: merge `#words` into `#vocab`; remove `data/words.json` (snapshot already regenerated from the database).

## Session 4 — Learning engine

- Migrations: `user_word_progress`, `review_history`, `daily_activity`, `user_stats`, `apply_review()`, `apply_migration()`, `get_daily_queue()`, `get_corpus_counts()`. (`points_ledger` insert is added in session 6; until then `apply_review()` awards nothing.)
- Edge Functions `submit-review` (ts-fsrs 5.4.2, batch, clamp, optimistic lock) and `import-local-progress`.
- Client: `js/learn/fsrs.js`, IndexedDB review queue with `client_review_id`, Active Recall view, keys 1–4 with interval previews (≈), `normalize.js` (trim, spaces, case, punctuation, apostrophes ’ ' ʼ, alternatives split on `; , /`, "close" without auto-accept), voice input uk-UA.
- Anonymous mode on local ts-fsrs + local review log; legacy Leitner data converted once.
- Migration dialog (ARCHITECTURE §2.6); custom words → proposals.
- Home: «Продовжити вивчення слів», counts new/learning/due/overdue/today, button «Продовжити навчання».
- Split `app.js` into modules; Cards/Test/Quiz move to `#practice/*` without FSRS effects.
- Tests: `node --test` for normalization and queue ordering; two-user different-due check.
- Implemented 2026-12-18 with these decisions: one shared module for FSRS parameters and the Leitner mapping (`supabase/functions/_shared/*.js`, imported by browser and Edge Functions); the browser shows ratings immediately (local ts-fsrs overlay) while the server recomputes the card from the stored one; the queue falls back to local ordering while ratings are pending or offline; custom words are practice-only (not in the FSRS queue); `#words` kept next to `#vocab`; `#stats` and `#settings` ported to FSRS; tests are plain ES modules that run under `node --test` and in `tests/index.html` (no Node on the dev machine).
- Carried on: merge `#words` into `#vocab`; i18n of the ported legacy views (session 9); import of custom-word progress after approval; `data/words.json` stays while the tools need it.

## Session 5 — My Progress

- `get_my_stats()` and views; definitions: learned = Review & stability ≥ 21.
- Dashboard tiles, charts (inline SVG, no library), lists Learned/Learning/Unlearned/Due with search/sort/filter, word drawer with FSRS state and history.
- Streak in user tz (from `user_stats`). Cross-device check with two browsers.

## Session 6 — Leaderboard

- `points_ledger` migration; awards inside `apply_review()` per ADR 0004; `leaderboard()`, `my_leaderboard_position()`.
- Leaderboard page (all-time / month / ISO week Europe/Berlin), own position always shown, formula shown; `docs/SCORING.md`.
- Tests: idempotency, hidden user not visible, deactivated user excluded.

## Session 7 — Admin users

- `admin_list_users`, `admin_user_detail`, `admin_set_status`, `admin_set_role`, `admin_audit_log`; server-side pagination/filters; corpus analytics.
- Admin pages lazy-loaded. Test: every admin RPC → 42501 for a regular user.

## Session 8 — Tags and classification

- Migrations: `tags`, `tag_parents`, `tag_assignments`, `classification_log`, view `vocab_tags` (POS/gender derived), seed taxonomy (de/uk/en).
- Offline classification by Claude in batches of ~300 → `tools/classification/batch_NNN.json`, resumable; `proposed_tags.tsv`; idempotent import, never overwrites verified.
- `needs_classification` trigger; optional Edge Function `classify-words` (only if Taras adds an API key).
- Admin Classification Manager; user tag chips, tag-tree filter, "Learn this topic" → `get_daily_queue(p_tag_ids)`.

## Session 8b — Data enrichment (new, from ADR 0006)

- IPA from a Wiktionary dump (licence CC BY-SA, attribution in DATA_SOURCES.md), only exact lemma+POS matches.
- Example sentences generated in batches with `'example'` in `unverified_fields`, shown with a "не перевірено" marker; admin review queue.
- Optional: B2/C1 split if Taras provides a source list.

## Session 9 — i18n completion, navigation, branding, performance

- Move all remaining legacy strings to `i18n/*.json` (core already exists from session 2); tag names via their uk/en fields.
- Navigation (bottom on mobile, top on desktop), a11y (focus, ARIA, AA contrast).
- Branding banner + footer.
- Lighthouse mobile ≥ 90 performance and accessibility.

## Session 10 — Security and release

As in PROMPTS.md: all tests → `docs/TEST_REPORT.md`, secret grep, Supabase advisors, live browser check, two-user scenario, final report.

## Session 11 — Corpus pipeline by Claude Code (Taras, 2026-12-18; after the main plan)

Taras's architecture remark, to be done after sessions 7–10:
- **The word base is the platform's content, not admin work.** Admins do not add words in the app. Taras gives the task to Claude Code; Claude Code builds the corpus (scripts in `tools/`, sources documented) and deploys it to the platform (idempotent import / migration). The platform is a machine for learning words: it takes the loaded corpus and runs scheduling, statistics, points on it.
- **Quality of the current vocabulary must be audited.** Example from Taras: the numbering of words is wrong (the `#N` in «Словник»).
  Diagnosis (2026-12-18, live DB): `#N` is `freq_rank` = the position in the full DeReWo list of ~327,000 lemmas, not a position in our dictionary. So the numbers have gaps (word 100 of ours is #107, word 5,000 is #6,430, word 10,000 is #36,322, word 12,000 is #318,345), "Топ 5000" holds only 4,193 words, 54 ranks are shared (#9 = *der/die/das* + *deren*, *dessen*, *denen*; #14 = two *auf*; #58 = two *gut*), 26 ranks are derived (`≈`), 214 words have no rank. Some matches are wrong, e.g. *der, die, das Erste* (id 77) has rank 1, the rank of the article. To do: re-match every word against the frequency source(s), fix wrong matches, decide how homographs share a rank, and show a gap-free dictionary position 1…N (derived from the ranks, ties broken by a documented rule) next to or instead of the raw source rank. The corpus sizes then mean "the N most frequent words of our dictionary".
- **Grow the corpus to 20,000 words** using frequency dictionaries published online (sources and licences in `docs/DATA_SOURCES.md` / `docs/CORPORA.md`).

Constraints that stay (CLAUDE.md): vocabulary IDs are never deleted or renumbered and learning progress is never dropped. A wrong "numbering" is therefore fixed in `freq_rank` (and the display order), never by changing `id`. Translations, ranks and grammar are not invented: uncertain data is marked for review. Destructive data operations need a backup first.

To decide in this session (they touch earlier work): what happens to the admin vocabulary editor and CSV import (session 3), user word proposals (`propose_word`, custom words → proposals), the corpus choices 5k/7k/10k/15k/all (add 20k?), and the classification manager (session 8). Until then sessions 7–10 should not add new admin word-entry features.

Decided with Taras (2026-12-19) and implemented on branch `claude/eloquent-davinci-1aee29` ([ADR 0007](adr/0007-dictionary-position.md), [CORPORA.md §5](CORPORA.md)):
- `source_rank` (DeReWo line) + derived gap-free `freq_rank` (dictionary position); corpora mean "the N most frequent words of our dictionary".
- Corpus choice TOP 20,000 added. New words with a Wiktionary Ukrainian translation go live flagged «не перевірено»; without one they wait as proposals.
- Admin vocabulary editor: corrections only; CSV import and JSON export removed (`admin_vocab_import` revoked). `propose_word` and the classification of new words (session-8 process) stay.
- Next: translations for the ~9,300 proposals without uk, classification of the new words, session 8b (IPA, examples).

## Session 12 — UX simplification (Taras, 2026-12-19)

Goal: a learner understands without help how learning works, where the word list is, where the learned words are, how to open a word card, how to build own lists by topic and where the words come from. Audit, decisions and the "where is what" table: [UX.md](UX.md).
- One list «Слова» (`#vocab`) with status tabs; `#words` redirects; one word card everywhere; «Прогрес» = numbers and charts only; practice inside «Вчити».
- Help page `#help` («Як це працює») + first-visit card on Home.
- «Мої добірки»: migration `20261219150000_user_lists.sql`, `get_list_queue`, test `user_lists.sql`.
- Removed duplicates and low-value functions (UX.md §4.2). No new admin word-entry features (session 11).

## Session 13 — Public lists and «Усі слова» by default (Taras, 2026-12-19)

Implements the platform philosophy (ROADMAP "Philosophy" above): stage 1 = the whole language; word sets are made by users; lists are a public section.
Decisions (Taras, AskUserQuestion 2026-12-19): anonymous visitors browse public lists; a public list shows the author's display name; moderation = admin hides a list (reversible, logged), no delete.

- Migration `20261219170000_public_lists.sql` (after session 11's `20261219160000/160050/160100`): `user_lists.is_public/published_at/hidden_at/hidden_reason`; RPCs `set_list_public`, `public_lists`, `public_list`, `copy_list`, `admin_hide_list`; `get_list_queue` serves visible public lists; `profiles.corpus_size` default NULL for new accounts.
- UI: one new navigation entry «Добірки» (`#lists`, `#lists/<id>`): browse + search, open, learn (`#learn/list/<id>`, anonymous learns locally), copy to own lists; publish in «Слова» → 📁 → «Керувати добіркою»; admin: «Показати приховані», hide/unhide; audit log shows the list actions. Anonymous default corpus «Усі слова».
- Tests: `supabase/tests/public_lists.sql`; `security.sql` check 9 (list RPC grants, no direct writes of `is_public`/`hidden_at`).

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Edge Function latency / cold start | slow ratings | client queue; UI never waits |
| Edge Function quota | blocked reviews on free tier | batch up to 100 reviews per call |
| ts-fsrs version drift between browser and server | wrong previews | one shared parameter module; bump both pins in one commit |
| Re-running `tools/convert.py` | loses 5,886 words | retired in session 3; DB is the source |
| Corpora smaller than their name (4,168 for TOP 5000) | confusing | real counts shown; gap filling in session 3 |
| Thin data (273 examples, 5,320 IPA) | weaker recall screen | session 8b; UI hides empty blocks |
| DeReWo CC BY-NC | blocks any commercial use | attribution kept; revisit before monetising |
| Unofficial Google TTS endpoint | may break any time | browser `speechSynthesis` fallback exists |
| Import maps on old Safari (< 16.4) | app won't start | out of scope; documented |
| Supabase email limits without custom SMTP | signups fail | SMTP is a "Needs Taras" item in session 2 |

## Contradictions resolved

1. i18n is required from the start (CLAUDE.md) but created in session 9 → core moved to session 2.
2. `daily_new_limit` default 20 (session 4) → 10 (ADR 0006).
3. "One RPC `submit_review()`" (session 4) vs. server-side trust → Edge Function + `apply_review()` RPC, still one transaction (ADR 0005).
4. "Everyone incl. anon can SELECT vocabulary" (session 3) → only `status = 'active'`; proposals stay private.
5. Admin "delete" of words (session 3) vs. "never delete vocabulary IDs" (CLAUDE.md) → archive.
6. Vocabulary cache "in session 9" vs. ADR 0001 needing it in session 3 → moved to session 3.
7. "Daily goal" and "streak" undefined (sessions 5–6) → defined in ADR 0004/0006.
8. Session 4 normalisation mentions "ё/е-type" variants, which do not occur in Ukrainian → apostrophe variants and case only; ґ/г and і/ї are **not** folded (they distinguish words).
9. Session 4 "audio if present": there are no audio files → TTS button.
10. `corpus_size ∈ {…, all}` → `NULL` means All words.
