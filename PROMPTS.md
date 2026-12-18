# Промпти для Claude Code — Deutsch Wortschatz Lernen

Оптимізована версія трьох великих ТЗ (платформа, корпуси, тематична класифікація).

## Що змінено і чому

1. **Один мегапромпт → 10 послідовних сесій.** ТЗ на ~19 розділів не вміщується в одну сесію: контекст закінчується, і останні фази виходять поверхневими. Кожна сесія тут має одну мету, перевірювані критерії «Готово, коли» і окремий коміт.
2. **Постійні правила → `CLAUDE.md`.** «Не видаляй прогрес», «без секретів у frontend», «сумісність з GitHub Pages» тощо були в усіх трьох ТЗ. Тепер їх записано один раз, і Claude Code читає їх автоматично в кожній сесії.
3. **Промпти прив'язано до реального стану проєкту.** У базі вже **12 223 слова** з `uk`, `en`, прикладами, IPA, рівнем A1–C1 і рангом DeReWo (`fr`). Тому завдання «знайти й імпортувати 10 000 слів» перетворюється на «перенести базу в Supabase і закрити прогалини в частотному списку».
4. **Суперечності, які я усунув:**
   - «TOP 10 000» у першому ТЗ і «TOP 15 000» у наступних. Залишено корпуси 5k / 7k / 10k / 15k.
   - «Лише один адміністратор» і система ролей USER/ADMIN. Залишено ролі; першого адміна призначаєш ти через SQL.
   - **Корпус за рангом не збігається з кількістю слів.** Рангів `fr ≤ 5000` у базі лише **4 168**, а `fr ≤ 15000` — **7 699**. Ще ~4 500 слів (B2–C1 з підручників, ранг > 15 000 або без рангу) не потрапили б у жоден корпус. Тому додано варіант «Усі слова».
   - «AI-класифікація з API-ключем». Ретроспективну класифікацію 12 тис. слів може зробити сам Claude Code як дані (пакетами, з `confidence` і `needs_review`), без зовнішнього API. Edge Function з ключем потрібна лише для автокласифікації майбутніх слів, і вона опційна.
5. **Позначено, що можеш зробити тільки ти:** створити Supabase-проєкт, вставити ключі, налаштувати SMTP і шаблони листів, створити тестові акаунти з реальними поштовими скриньками, призначити першого адміна. Claude Code не може пройти email-верифікацію сам.
6. **Безпеку зроблено перевірюваною.** Очки рейтингу й статистику рахує тільки база (тригери/RPC), а не клієнт, інакше рейтинг легко накрутити. RLS перевіряється SQL-тестами від імені двох користувачів.
7. **Прибрано «води».** Повтори на кшталт «реально працює, не заглушка» замінено одним рядком у `CLAUDE.md` і конкретними критеріями приймання.

## Як користуватися

- Сесія 1 — у **Plan mode**: Claude Code робить аудит і пропонує архітектуру, ти затверджуєш. Сесії 2–10 — у звичайному режимі, по одній, у новій сесії (або після `/clear`).
- Після кожної сесії: відкрий сайт, перевір критерії, закоміть. Лише потім переходь до наступної.
- Якщо сесія не вклалась — напиши: «Продовж сесію N з `docs/PROGRESS.md`».

---

## Сесія 0 — створити `CLAUDE.md` (один раз)

```
Create CLAUDE.md in the repo root with exactly these project rules (keep it short, no extra prose):

# Deutsch Wortschatz Lernen — rules for Claude
- Static frontend on GitHub Pages (classic Pages from main, no Actions). Vanilla JS, no bundler unless an ADR in docs/adr/ justifies it. ESM from CDN allowed (pin versions).
- Backend: Supabase (Auth + Postgres + RLS + Edge Functions). Only the anon/publishable key in frontend. Never commit service-role keys, API keys or .env.
- All schema changes = SQL migrations in supabase/migrations/ (timestamped, idempotent where possible). RLS on every table.
- Never delete or renumber vocabulary IDs, never drop user progress/review history. Destructive data ops need a backup step first.
- Authorization is enforced in the DB (RLS, SECURITY DEFINER RPCs with explicit role checks), never only in UI.
- Points, statistics and streaks are computed server-side (triggers/RPC), never trusted from the client.
- i18n: all UI strings via the i18n module (uk, en). Interface language ≠ translation language.
- After asset changes bump ?v=N in index.html and CACHE in sw.js.
- No placeholders, fake data or "coming soon" buttons. If something needs my action (keys, dashboard settings), list it under "Needs Taras" in docs/PROGRESS.md.
- At the end of every session update docs/PROGRESS.md: done / files changed / migrations / tests run / open issues / Needs Taras.
- Do not invent translations, frequency ranks or grammar. Uncertain data → mark for review.
```

---

## Сесія 1 — аудит і архітектура (Plan mode, без коду)

```
Audit this repo and design the target architecture. Do NOT write app code in this session.

Context: the static app (js/app.js, js/forms.js, data/words.json with 12,223 words; fields incl. uk, en, ipa, examples bde/buk, level l, POS t, DeReWo rank fr; progress only in localStorage) must become a multi-user platform on Supabase while staying on GitHub Pages.

Deliver in docs/:
1. ARCHITECTURE.md — current state (modules, data flow, localStorage keys and their format) and target state.
2. adr/ — short ADRs for: (a) source of truth for vocabulary (Supabase table vs static JSON + DB mirror; consider 12k rows load time, admin edits, offline/SW cache); (b) FSRS library (prefer ts-fsrs via pinned ESM CDN; confirm it runs without a bundler); (c) routing/structure for new pages (account, progress, leaderboard, admin) without a framework, or justify one; (d) how leaderboard points are computed idempotently in the DB.
3. SCHEMA.md — full Postgres schema covering: profiles (role, status, display_name, leaderboard_visible, corpus_size, ui_language, daily_new_limit), vocabulary (+ stable id = current n), user_word_progress (FSRS card fields per ts-fsrs), review_history, points_ledger (unique key per awarded event), vocabulary_audit_log, tags, tag_assignments, classification_log. Include FKs, unique constraints, indexes, and an RLS policy matrix (table × USER/ADMIN/anon × select/insert/update/delete).
4. Data facts: count words by fr ≤ 5000/7000/10000/15000 and words with no/high rank. Propose how "TOP N" corpora work (rank-based per spec) plus an "All words" option, and how to fill rank gaps.
5. ROADMAP.md mapping sessions 2–10 (in PROMPTS.md) to concrete tasks; flag risks and anything contradictory.
6. List questions for me. Stop and wait for approval.

Workflow: first present the findings, the proposed decisions and your questions in the plan. After I answer and approve, write the docs/ files above and commit them.
```

---

## Сесія 2 — Supabase, авторизація, профілі, ролі

```
Implement the Supabase foundation per docs/SCHEMA.md and the approved ADRs.

Scope:
- Migrations: profiles (auto-created by trigger on auth.users insert, default role 'user', corpus_size 5000), role enum, helper is_admin() (SECURITY DEFINER, stable), RLS: user reads/updates own profile but cannot change role/status (enforce with column-level check or trigger); admin reads all.
- Frontend js/supabase.js: client init from js/config.js (URL + anon key; commit config.example.js, config.js holds only public values).
- Auth UI: register (email, password, confirm, validation), email-confirmation notice, login, logout, forgot password, reset-password page (handles recovery redirect on GitHub Pages path), session persistence/restore, auth error messages (uk/en).
- Account page: display name, leaderboard visibility, UI language, daily new-word limit.
- Guarded routes: account/progress pages require session; admin route requires is_admin() from DB.
- supabase/tests/rls_profiles.sql: proves user A cannot read/update user B and cannot set own role to admin.

Done when: I can register, confirm email, log in on two browsers, reset password, and the RLS test passes. Write "Needs Taras": creating the project, Auth URL config (Site URL + redirect URLs for tarasolenchyn.github.io/Deutsch-Wortschatz-Lernen/), SMTP, and the SQL to make my account admin.
```

---

## Сесія 3 — словник у Supabase і адміністрування словника

```
Move vocabulary to Supabase as the shared, read-only-for-users source of truth (per ADR a).

1. Import script tools/import_vocab.(py|js): data/words.json → vocabulary table, keeping id = n, all existing fields mapped, upsert (idempotent), validation report (duplicates by lemma+POS+article, missing uk, missing rank).
2. Frequency gaps: using DeReWo (already in tools/derewo.py; record source + license in docs/DATA_SOURCES.md), list lemmas with rank ≤ 15000 missing from the base. Exclude proper nouns and inflected forms. Write them to data/missing_top15000.tsv with rank, POS, article, plural, proposed uk translation and confidence. Do NOT import automatically: these go to the admin review queue (status 'proposed').
3. RLS: everyone (incl. anon) can SELECT vocabulary; only is_admin() can insert/update/delete. Trigger writes vocabulary_audit_log (admin_id, vocab_id, action, old jsonb, new jsonb, at).
4. Vocabulary page: search de+uk, filter by POS / level / rank range, sort by rank, show rank. Paginate or virtualize: 12k rows must stay fast on mobile.
5. Admin → Vocabulary Management: CRUD, alternative translations, bulk import (CSV/TSV with preview + duplicate check), export (CSV/JSON), views "duplicates", "incomplete", "proposed" (approve/reject).
6. Test: supabase/tests/rls_vocabulary.sql shows a regular user's direct REST insert/update/delete is rejected.

Done when: the site reads vocabulary from Supabase, the counts match words.json, admin edits appear in the audit log, and user writes fail via direct API.
```

---

## Сесія 4 — FSRS, Active Recall, голос, корпус, міграція localStorage

```
Implement the learning engine.

- FSRS via the library from ADR b (no hand-written "FSRS"). Store the full card state per (user_id, vocabulary_id) in user_word_progress (unique constraint). Every rating inserts review_history (rating, state before/after, due before/after, elapsed, typed answer, was_correct) in ONE RPC submit_review() so progress and history can't diverge.
- Daily queue RPC get_daily_queue(): 1) overdue reviews (most overdue first), 2) learning/relearning, 3) new cards by frequency rank up to the daily_new_limit (default 20; count new cards introduced today, not sessions). Filter by the user's corpus and optional tag filter (param, used in session 8).
- Corpus: profile.corpus_size ∈ {5000, 7000, 10000, 15000, all}. Rank-based (fr ≤ N). Changing it never touches progress; out-of-corpus cards are hidden from queues/lists but kept. Account shows: corpus, total, studied, learning, unstudied (live counts).
- Active Recall flow: German word (+article, audio if present) → type the Ukrainian answer → check → show the correct answer + alternatives + example → Again/Hard/Good/Easy (keys 1–4) with each interval preview. Normalization: trim, collapse spaces, case, punctuation, ё/е-type and apostrophe variants (’ ' ʼ), split alternatives on ; , /. No fuzzy auto-accept: a near match shows "close" and the user decides.
- Voice: Web Speech API uk-UA, mic button, interim preview, editable result before checking, permission/unsupported/error states; recognition errors never count as answers.
- Migration: detect the old localStorage progress, show "Import your offline progress into this account?" with counts. On confirm, map to FSRS initial states (document the mapping), upsert once, mark migrated (server flag + local flag) so it can't run twice. The anonymous mode keeps working offline.
- Home: rename the test section to «Продовжити вивчення слів»; show counts new/learning/due/overdue/today's progress and one primary button «Продовжити навчання» → starts the queue immediately.

Tests: unit tests for normalization and queue ordering (node --test, no framework needed); a scripted check that two users rating the same word differently get different due dates.
```

---

## Сесія 5 — особистий кабінет і статистика

```
Build "My Progress" from real DB data only.

- Dashboard: total in corpus, studied, learned (define: state=Review and stability ≥ 21 days, document it), learning, not studied, due today, overdue, accuracy, total reviews, streak, today vs daily goal.
- Charts (lightweight, no heavy libs): daily reviews (30d), weekly/monthly activity, accuracy trend, cards by state. Heatmap calendar optional.
- Lists: Learned / Unlearned / Learning / Due, each with search, sort by rank/due, filter; word detail drawer with FSRS state and full review history (typed answers, ratings, dates).
- Stats via SQL views/RPCs scoped by auth.uid() (streak computed in the user's timezone, store tz on profile).
- Cross-device: everything (progress, history, settings, corpus, language) loads after login on a new device; verify with two browsers.
```

---

## Сесія 6 — рейтинг

```
Implement the leaderboard with server-side, idempotent scoring.

- points_ledger(user_id, event_type, event_key UNIQUE per user, points, created_at). Events awarded by triggers/RPC only: word reaches "learned" for the first time (+10, once per word ever), completed scheduled review with rating ≥ Hard that was actually due (+2, max once per card per day), daily goal reached (+20, once per day), 7-day streak (+50, once per streak week). No points for Again, for not-due reviews, or for re-learning an already-awarded word.
- Document the formula in docs/SCORING.md and show it on the leaderboard page.
- Views/RPCs: all-time, monthly, weekly (ISO week, Europe/Berlin), showing position, display_name, points, learned words, streak, active days. Only leaderboard_visible users; never email or ID. Always show the current user's own position even if hidden from others.
- Index/materialize for speed (e.g. a refreshed summary table if needed).
- Tests: double-submitting the same event does not double the points; a hidden user doesn't appear for others.
```

---

## Сесія 7 — адмін-панель користувачів

```
Build Admin → Users with DB-enforced access (is_admin() in every RPC; route hidden and blocked for non-admins).

- Users table (RPC admin_list_users, SECURITY DEFINER, reads auth.users email/last_sign_in_at safely): id, email, display name, registered, status, role, last login, last activity, corpus, studied/learned/learning/due, reviews, accuracy, streak, points, positions (week/month/all-time). Search by email/name; filter by registration date, activity, corpus; sort by date, learned, points; server-side pagination.
- User detail: account info, stats, charts, word lists, review history, ranking.
- Actions via RPC with audit log: activate/deactivate (deactivated users are blocked by RLS from writing progress and hidden from the leaderboard), grant/revoke admin (cannot revoke the last admin, cannot act on oneself).
- Corpus analytics: users per corpus, average progress per corpus.
- Never show passwords, hashes or tokens.
- Test with a regular account: every admin RPC returns permission denied via direct API.
```

---

## Сесія 8 — теги й тематична класифікація

```
Implement grammar + topic tagging for ALL words (existing and future).

Data model (per SCHEMA.md): tags(id, slug unique, type: pos|gender|grammar|topic|subtopic, names de/uk/en, description, parent_id nullable) + tag_parents for multi-parent subtopics; tag_assignments(vocab_id, tag_id, source: rule|ai|admin, confidence, status: auto|verified|needs_review, unique(vocab_id, tag_id)); classification_log.
- POS and gender tags are DERIVED from vocabulary.t / vocabulary.a (one source of truth, a view or a trigger-synced assignment). Don't duplicate them as editable data.
- Seed taxonomy: the topics and subtopics from my spec (Tiere→Haustiere/Wildtiere/Vögel/Insekten/Meerestiere, Technologie→Computer/Software/Hardware/Internet/KI, Arbeit→Büro/Bewerbung/Arbeitsvertrag/Arbeitsplatz/Arbeitsmarkt, plus Menschen, Familie, Beruf, Bildung, IT, Gesundheit, Essen, Trinken, Kleidung, Haus, Wohnung, Natur, Umwelt, Verkehr, Reisen, Freizeit, Sport, Politik, Wirtschaft, Verwaltung, Finanzen, Emotionen, Kommunikation, Zeit, Wetter) with de/uk/en names.
- Retro classification of all 12,223 words: YOU (Claude Code) classify them offline in batches of ~300 using de + uk + en + POS + examples. Write tools/classification/batch_NNN.json (vocab_id, tags[], confidence 0–1, note). Resume from the last finished batch if interrupted. Rules: 0–3 topic tags, only if clearly justified; confidence < 0.7 → needs_review; function words usually get no topic. Proposed NEW topics go to tools/classification/proposed_tags.tsv for my approval, never into the taxonomy directly. Import script upserts idempotently, never overwrites status='verified', logs every change.
- Future words: on vocabulary insert/update of de/uk/POS, mark the word "needs_classification". Admin → "Classify pending" runs an Edge Function (classify-words) that calls an LLM API with the key stored in Supabase secrets. Batched and rate-limited. If no key is configured, words stay in needs_review for manual tagging. Never re-tag verified assignments without an explicit admin action.
- Admin → Classification Manager: totals (all/classified/untagged/auto/verified/needs_review, % done), Classify unclassified, Reclassify selected, Review uncertain (quick accept/edit/reject UI, keyboard-friendly), bulk tag/untag, taxonomy tree CRUD (create/edit/move/delete with usage count), export report CSV.
- Users: tag chips on word cards (#Nomen #Maskulin #Tiere #Haustiere), tag tree filter on Vocabulary (AND across groups, OR within a group), active-filter chips + reset, tag search; "Learn this topic" starts get_daily_queue(tag filter). One FSRS state per word regardless of topic sessions.

Report at the end: words classified, needs_review count, top tags distribution, proposed new tags.
```

---

## Сесія 9 — English UI, навігація, брендинг, адаптивність

```
- i18n module: js/i18n/{uk,en}.json, t(key), language selector, persisted in profile (logged in) or localStorage (anon), restored on load. Move ALL hard-coded UI strings, including admin, auth errors and emails' redirect pages. Tag names use their uk/en fields.
- Navigation: Home, Continue Learning, Vocabulary, My Progress, Leaderboard, My Account, + Administration only when is_admin(). Mobile bottom nav / desktop top nav, keyboard accessible, visible focus, ARIA labels, contrast AA.
- Branding: small English banner near the top ("Created by Taras Olenchyn · LinkedIn"), small footer copyright. Keep the bordeaux #7b1e2e identity, don't distract from learning.
- Performance: lazy-load admin/leaderboard code, cache vocabulary in SW/IndexedDB with a version check, Lighthouse mobile ≥ 90 performance and accessibility.
```

---

## Сесія 10 — фінальна перевірка безпеки та деплой

```
Run the full acceptance pass and fix what fails.

1. Run all SQL RLS tests and JS unit tests; paste results into docs/TEST_REPORT.md.
2. Grep the repo and built assets for secrets (service_role, sk-, API keys).
3. Supabase advisors (security + performance) via CLI/dashboard instructions; fix missing RLS, missing indexes on FKs, SECURITY DEFINER functions without a fixed search_path.
4. Browser check on the live GitHub Pages URL (desktop + 375px mobile): register/login/logout/reset, learning session with voice, corpus switch 5k→10k→5k keeps the FSRS state, topic session, leaderboard, admin pages blocked for a user, no console errors.
5. Two-user scenario (I create the second account, tell me when): independent progress, different schedules, no leakage.
6. Final report: features, files, migrations, dependencies (with versions), Supabase setup steps, admin setup, security model, test results, known limitations, Needs Taras.
```
