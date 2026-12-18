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
- The phased plan lives in PROMPTS.md (sessions 0–10); docs/ROADMAP.md tracks it once created.
