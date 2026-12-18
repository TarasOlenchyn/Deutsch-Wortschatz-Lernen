# Architecture

Status: approved in session 1 (2026-12-18). Decisions are recorded in [`adr/`](adr/), the database in [`SCHEMA.md`](SCHEMA.md), corpus facts in [`CORPORA.md`](CORPORA.md), the session plan in [`ROADMAP.md`](ROADMAP.md).

## 1. Current state (commit 3d1f4d6)

### 1.1 Files and modules

| File | Size | Role |
|---|---|---|
| `index.html` | 5 KB | Shell, Open Graph tags, top tab bar, `<main id="app">`, modal, toast. Loads `js/forms.js?v=2` and `js/app.js?v=2` as classic scripts. |
| `js/app.js` | 1,603 lines / 109 KB | Whole app in one IIFE: state `S`, data loading, Leitner scheduling, TTS, all views (HTML string templates), hash router, keyboard shortcuts, SW registration. |
| `js/forms.js` | 360 lines | Global `Forms`: rule-based noun/adjective declension, verb conjugation, comparison, `lookupWord()`. Pure functions, no state. |
| `css/style.css` | — | Light/dark themes, bordeaux `#7b1e2e` identity. |
| `sw.js` | 1 KB | `CACHE = 'wortschatz-v4'`. Pre-caches the shell + `data/words.json?v=4` + `data/candidates.json?v=3`. Network-first for same-origin GET, falls back to cache, then `index.html`. Cross-origin requests are not handled. |
| `data/words.json` | 1.8 MB (525 KB gzip) | Columnar: `{fields: [20 names], rows: [[...], ...]}`, 12,223 rows. |
| `data/candidates.json` | 31 KB | 187 frequent words missing from the base (shown on "Додати"). |
| `tools/convert.py` | — | Google Sheet CSV → `words.json`. **Obsolete:** words 6,351+ were added directly to the JSON; re-running it would drop them (see ADR 0001). |
| `tools/derewo.py` | — | Adds DeReWo rank `fr` and class `fk`, rebuilds `candidates.json` from `tools/candidates.tsv`. Needs the DeReWo `.txt` (not in repo). |

### 1.2 Word record (`words.json` fields)

| Field | Meaning | Filled |
|---|---|---|
| `n` | Stable ID (1–12,240, 17 gaps) | 12,223 |
| `w` | Lemma (may hold several forms: "jeder, jede, jedes") | 12,223 |
| `a` | Article `der`/`die`/`das` or empty | 7,359 |
| `p` | Plural | 6,533 |
| `t` | POS (German name: Substantiv, Verb, Adjektiv, Adverb, Numerale, Präposition, Pronomen, Konjunktion, Interjektion, Artikel) | 12,223 |
| `l` | Level A1 / A2 / B1 / B2+ (no C1) | 12,223 |
| `h` | Häufigkeit stars 1–5 (from the original sheet) | 12,223 |
| `uk`, `en` | Translations | 12,223 / 12,217 |
| `ipa` | Pronunciation | 5,320 |
| `prt`, `prf` | Präteritum, Perfekt | 2,361 |
| `stg` | Steigerung | 123 |
| `rek` | Rektion | 233 |
| `bde`, `buk` | Example DE / UK | 273 |
| `th`, `no` | Themes, notes | 0 (empty everywhere) |
| `fr` | DeReWo rank (1 = most frequent) | 11,983 |
| `fk` | DeReWo frequency class (2–29) | 11,981 |

### 1.3 Data flow

1. `loadData()` fetches `data/words.json?v=4`, converts rows to objects, keeps a pristine copy in `S.base`.
2. Applies local edits (`dwl.overrides`), appends local custom words (`dwl.custom`), precomputes the search string `_s` and lookup key `_k`.
3. `route()` renders the view for `location.hash`. Views read `S.words` and `S.progress` and write back through `save()` → `localStorage`.
4. Scheduling is Leitner: stage `s` 0–5, next date = `d + settings.intervals[s]` (default `[0,1,3,7,14,30]` days). New cards for "Сьогодні" are taken by ascending `n`, not by rank.
5. TTS: unofficial Google Translate TTS URL, falls back to `speechSynthesis` (de-DE).

Routes: `#words` (default), `#word/N`, `#today`, `#cards`, `#test`, `#quiz`, `#stats`, `#add`, `#add/N`, `#settings`.

### 1.4 localStorage keys

| Key | Format |
|---|---|
| `dwl.progress` | `{ [n]: { s: 0–5 stage, d: 'YYYY-MM-DD' last rating, f: error count, first: 'YYYY-MM-DD' first studied } }` |
| `dwl.custom` | `[ { n, w, a, p, t, l, h, uk, en, ipa, prt, prf, stg, rek, bde, buk, th, no } ]`, `n` = max existing + 1 at creation time |
| `dwl.overrides` | `{ [n]: { field: value } }`, local edits of built-in words |
| `dwl.settings` | `{ newPerDay: 10, maxReviews: 50, newLevel, newType, newTheme, intervals: [0,1,3,7,14,30], trLang: 'uk'\|'en'\|'both', theme: 'auto'\|'light'\|'dark', audio: 'auto'\|'browser', rate: 0.9 }` |
| `dwl.log` | `{ 'YYYY-MM-DD': ratings that day }` |
| `dwl.tests` | `[ { d: date, m: mode, s: score, t: total } ]`, last 50 |
| `dwl.quiz` | `{ 'game\|type': { best, d, streak }, _history: [ { d, g, t, s, c, n } ] (last 50) }` |
| `dwl.filter` | `{ q, lvl, type, status, theme, sort, dir }` |
| `dwl.cardcfg` | `{ set, dir, lvl, type, count, shuffle, autoSpeak }` |
| `dwl.testcfg` | `{ mode, lvl, set, count }` |
| `dwl.quizcfg` | `{ game, type, lvl, set }` |
| `dwl.candHidden` | `[ lemma ]` hidden candidates |

Settings → "Резервна копія" exports/imports `{progress, custom, overrides, settings, log, tests}` as JSON.

### 1.5 Known issues found in the audit

- `index.html` meta still says "6000+ слів"; README says 6,350 words and 449 candidates (actual: 12,223 and 187).
- Custom-word IDs (`max+1`) will collide with future shared vocabulary IDs (12,241+).
- Only 273 words have examples; 6,903 have no IPA; no themes.
- Level "B2+" mixes B2 and C1 material (6,150 words).

## 2. Target state

### 2.1 Overview

```
GitHub Pages (static, no build)                    Supabase (EU)
┌───────────────────────────────┐   HTTPS   ┌─────────────────────────────────────┐
│ index.html + importmap        │──────────▶│ Auth (email+password, token_hash)   │
│ js/main.js  router + guards   │  anon key │ PostgREST: RLS-protected tables     │
│ views/*  admin/* (lazy)       │◀──────────│   read: vocabulary, own progress,   │
│ IndexedDB: vocab cache,       │           │   stats, leaderboard RPCs           │
│   offline review queue,       │──────────▶│ Edge Function submit-review         │
│   anonymous FSRS cards        │   JWT     │   ts-fsrs@5.4.2 → apply_review() RPC │
│ sw.js: shell + CDN modules    │           │   (service role, one transaction)   │
└───────────────────────────────┘           │ Triggers: audit log, points, stats  │
                                            └─────────────────────────────────────┘
```

### 2.2 Principles

- No bundler, no framework. ES modules loaded natively; third-party code via a pinned `<script type="importmap">` (ADR 0003).
- Postgres is the source of truth for vocabulary; a static snapshot is only a cache (ADR 0001).
- The browser never writes progress, history, points or stats tables. Ratings go to the `submit-review` Edge Function, which runs ts-fsrs and calls one SECURITY DEFINER RPC (ADR 0002, 0005).
- Points are an append-only ledger with a unique event key per user (ADR 0004).
- All UI strings through `js/core/i18n.js` with `i18n/uk.json` and `i18n/en.json` from session 2 on. Interface language (`ui_language`) and translation language (`translation_language`) are separate settings.

### 2.3 Frontend modules

```
index.html            shell, importmap, nav, <main id="app">
js/main.js            bootstrap: config, i18n, auth session, vocab load, router start
js/config.js          SUPABASE_URL + publishable key only (config.example.js committed)
js/core/
  router.js           hash routes with meta { auth, admin, lazy }
  supabase.js         createClient, auth helpers (verifyOtp token_hash flow)
  i18n.js             t(key, vars), language switch, persisted in profile / localStorage
  db.js               IndexedDB wrapper (stores: vocab, meta, cards, queue)
  dom.js              esc(), html helpers, toast, modal
js/data/
  vocab.js            snapshot + delta sync (ADR 0001), search index, corpus filter
  progress.js         adapter: LocalProgress (anonymous, IndexedDB) | RemoteProgress (Supabase)
  migrate.js          old localStorage → FSRS (one-time, see 2.6)
js/learn/
  fsrs.js             the only import of ts-fsrs; scheduler config shared with the Edge Function
  queue.js            local queue for anonymous mode; get_daily_queue RPC when logged in
  normalize.js        answer normalisation (unit-tested with node --test)
  recall.js           Active Recall view (type/voice → check → rate 1–4)
  voice.js            Web Speech API uk-UA
js/views/             words, word-detail, home, practice/{cards,test,quiz}, progress, account,
                      leaderboard, auth/{login,register,reset}
js/admin/             users, vocab, classification (lazy-loaded, route guarded)
js/forms.js           converted to an ES module, logic unchanged
i18n/uk.json, i18n/en.json
supabase/migrations/  timestamped SQL
supabase/functions/   submit-review, import-local-progress, classify-words (optional)
supabase/tests/       RLS tests (pgTAP-style SQL run as two users)
tests/                node --test unit tests
```

### 2.4 Learning flow (logged in)

1. `get_daily_queue()` RPC returns, in order: overdue reviews (most overdue first), learning/relearning cards, then new cards by `freq_rank` up to `daily_new_limit` minus new cards already introduced today (user's time zone). Filtered by corpus and optional tag filter.
2. Active Recall: show German (+article, TTS) → user types or dictates Ukrainian → `normalize.js` checks → show answer, alternatives, example (if any) → user rates Again/Hard/Good/Easy. Interval previews come from local ts-fsrs (same version and parameters as the server; fuzz can make the real interval differ by a day, previews are labelled "≈").
3. The rating is put into the IndexedDB `queue` store with a `client_review_id` (UUID) and sent to `submit-review`. The UI moves on immediately.
4. `submit-review` validates the JWT and account status, loads the card, clamps `reviewed_at` to `[last_review, now]`, computes the next card with ts-fsrs, calls `apply_review()` which in one transaction upserts `user_word_progress`, inserts `review_history`, updates `daily_activity` / `user_stats` and inserts `points_ledger` rows. Replays with the same `client_review_id` are no-ops.
5. Offline: the queue is flushed in order when the connection returns (batch endpoint, max 100 per call).

### 2.5 Anonymous mode

Works without an account and offline. Uses the same ts-fsrs scheduler locally, stores cards and a review log in IndexedDB. No points, no leaderboard. Practice modes (Cards, Test, Quiz) work in both modes and never change FSRS state or points.

### 2.6 Migration of existing local progress

On first login on a device with old `dwl.*` data (or anonymous FSRS data), the app shows "Import your offline progress into this account?" with counts.

- Leitner cards (`dwl.progress`): converted by `import-local-progress` on the server with this mapping, `I = settings.intervals[s]`, `last_review = d 12:00 user tz`, `due = last_review + I days`:

  | Stage `s` | FSRS state | stability | difficulty | reps | lapses |
  |---|---|---|---|---|---|
  | 0 / missing | not imported | — | — | — | — |
  | 1–2 | Learning (1) | `max(I, 1)` | `min(10, 5 + 0.5·f)` | `s` | `f` |
  | 3–5 | Review (2) | `max(I, 1)` | `min(10, 5 + 0.5·f)` | `s` | `f` |

  `I` = the user's Leitner interval of stage `s` (`dwl.settings.intervals`, default 1/3/7/14/30 days, as in the old app); `last_review` = the stage date at 12:00 in the user's time zone; `due = last_review + I days`. Implemented once in `supabase/functions/_shared/cards.js`, used by both the browser (anonymous conversion) and the Edge Function.

- Anonymous FSRS cards with a local review log: the server replays the log through ts-fsrs (it never trusts the local card).
- Imported cards get `source = 'migration'`, produce no `review_history` rows of type review and **no points**. Later genuine reviews earn points normally.
- Custom words (`dwl.custom`) are submitted as proposals (`vocabulary.status = 'proposed'`, `created_by = user`). Their local progress stays local until an admin approves; the client then re-maps the local `n` to the new ID and imports.
- Overrides (`dwl.overrides`) are not migrated. The user is offered the JSON backup download first.
- Server flag `profiles.local_migrated_at` plus local flag `dwl.migrated = <user_id>` prevent a second run. `daily_new_limit` is taken from `dwl.settings.newPerDay` if present.

### 2.7 Authentication

- Email + password via Supabase Auth. Confirmation and recovery emails use the `token_hash` template link (`{{ .SiteURL }}?token_hash={{ .TokenHash }}&type=recovery`), handled by `verifyOtp()` before the router starts. This works across devices (unlike PKCE) and keeps tokens out of the `#` used by the router.
- A new `auth.users` row creates a `profiles` row by trigger (role `user`, status `active`).
- Route guards in the UI are convenience only; every table and RPC enforces access in the database (SCHEMA.md §4).

### 2.8 Caching

- `sw.js`: pre-cache shell, i18n files, the vocab snapshot and the pinned CDN modules (cross-origin, opaque-safe). Supabase API calls are never cached by the SW.
- IndexedDB holds the vocabulary (snapshot + deltas), the review queue and anonymous cards.
- Asset changes bump `?v=N` and `CACHE` as before.
