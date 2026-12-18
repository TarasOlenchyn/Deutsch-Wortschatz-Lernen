# ADR 0003 — Routing and page structure without a framework

Status: accepted (2026-12-18)

## Context

New pages: learn, account, progress, leaderboard, admin (users, vocabulary, classification), auth (login, register, reset). Hosting is classic GitHub Pages under `/Deutsch-Wortschatz-Lernen/` with no build. `js/app.js` is a 1,600-line IIFE.

A framework (Preact/Lit via CDN) would add reactivity, but the app is mostly lists and forms rendered from data, the team is one person + Claude, and CLAUDE.md asks for vanilla JS unless justified. Nothing here needs a virtual DOM; long lists need windowing, which a framework would not give for free either.

## Decision

- **No framework, no bundler.** Native ES modules (`<script type="module" src="js/main.js">`) and one `<script type="importmap">` with pinned CDN URLs (`ts-fsrs@5.4.2`, `@supabase/supabase-js` exact 2.x version chosen in session 2).
- **Hash routing stays** (GitHub Pages has no SPA fallback for deep paths). Route table in `js/core/router.js`:

  | Route | View module | Guard |
  |---|---|---|
  | `#home` (default) | views/home.js | — |
  | `#learn`, `#learn/tag/:slug` | learn/recall.js | — (anonymous = local) |
  | `#words`, `#word/:id` | views/words.js | — |
  | `#practice/cards`, `#practice/test`, `#practice/quiz` | views/practice/*.js | — |
  | `#progress` | views/progress.js | session |
  | `#account` | views/account.js | session |
  | `#leaderboard` | views/leaderboard.js (lazy) | — (own position needs session) |
  | `#admin/users`, `#admin/vocab`, `#admin/tags` | admin/*.js (lazy) | session + `is_admin()` |
  | `#login`, `#register`, `#reset` | views/auth/*.js | — |

  Old routes (`#today`, `#cards`, `#test`, `#quiz`, `#stats`, `#add`, `#settings`) redirect to their new equivalents.
- Lazy loading: `await import('./admin/users.js')` on first visit. Admin and leaderboard code is never loaded for other users.
- Guards in the UI only hide navigation; access is enforced by RLS/RPC (SCHEMA.md §4).
- Auth links use `?token_hash=…&type=…` query parameters, consumed by `main.js` before the router starts, then removed with `history.replaceState`.
- Views export `render(ctx)` and `destroy()`; shared helpers in `js/core/dom.js`. Lists over 500 rows use simple windowing (fixed row height, render visible slice).

## Consequences

- Splitting `app.js` into modules is mechanical and can be done view by view (session 4 onward). Classic-script `forms.js` becomes an ES module.
- Import maps are supported in all current browsers (Safari ≥ 16.4); older browsers are out of scope.
- The SW must pre-cache cross-origin CDN modules for offline use.
