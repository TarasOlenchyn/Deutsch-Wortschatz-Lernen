# ADR 0006 — Product defaults and data policy decided in session 1

Status: accepted (2026-12-18)

| # | Topic | Decision | Deviation from PROMPTS.md |
|---|---|---|---|
| 1 | Daily new cards | `daily_new_limit` default **10**, range 5–50. Migrated users keep their `dwl.settings.newPerDay`. Reason: with FSRS each new card costs ~8–10 reviews in its first month; 20/day reaches 150–200 reviews/day within a month. | Session 4 says default 20. |
| 2 | Daily goal | `profiles.daily_goal` = graded reviews per day, default 20, range 5–500. Needed for the +20 award and streaks (ADR 0004). | Session 6 does not define it. |
| 3 | Corpus | Rank-based `freq_rank ≤ N`, real size shown; default 5000; `NULL` = All words (CORPORA.md). | — |
| 4 | Practice modes | Cards, Test, Quiz stay as "Практика". They never change FSRS state or points. Quiz records sync to `profiles.prefs`. | Not mentioned in the spec. |
| 5 | Local custom words | Migrated as proposals (`status = 'proposed'`). Local overrides are not migrated; JSON backup offered. | — |
| 6 | IPA | Filled from a Wiktionary dump (CC BY-SA, attributed in DATA_SOURCES.md). Unmatched words stay empty. | New session 8b. |
| 7 | Examples | Generated in batches, stored with `'example'` in `unverified_fields`, shown with a small "не перевірено" marker, verified by admin over time. Never shown without the marker until verified. | New session 8b. |
| 8 | Levels | Keep `B2+`. Schema enum allows A1–C2; B2/C1 split only by importing a source list (e.g. Goethe C1), never guessed. | Commit messages say A1–C1. |
| 9 | DeReWo | Claude downloads the archive from the IDS Mannheim page in session 3 into git-ignored `tools/derewo/`. | — |
| 10 | Streak bonus | +50 at every 7th consecutive goal day (7, 14, 21 …). | Session 6 says "once per streak week"; this is that, made precise. |
| 11 | i18n | `js/core/i18n.js` and `i18n/{uk,en}.json` are created in session 2; every new string goes through it from then on. Session 9 migrates the remaining legacy strings. | Session 9 creates i18n. |
| 12 | Leaderboard visibility | `leaderboard_visible` default `true`, shown as a checkbox at registration; only `display_name` is ever exposed. | — |
