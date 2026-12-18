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
