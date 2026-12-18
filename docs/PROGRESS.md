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
