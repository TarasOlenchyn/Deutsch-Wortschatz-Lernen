# Database schema (Supabase Postgres)

Status: approved design (session 1). Implemented by migrations in `supabase/migrations/` from session 2 on. Every table has RLS enabled. Every SECURITY DEFINER function sets `search_path = ''` and uses schema-qualified names.

Roles used below: **anon** (not logged in), **USER** (`authenticated`, `profiles.status = 'active'`), **ADMIN** (`is_admin()`), **service** (`service_role`, Edge Functions only; bypasses RLS).

## 1. Types

```sql
create type public.app_role        as enum ('user', 'admin');
create type public.account_status  as enum ('active', 'deactivated');
create type public.cefr_level      as enum ('A1', 'A2', 'B1', 'B2', 'B2+', 'C1', 'C2');
create type public.vocab_status    as enum ('active', 'proposed', 'rejected', 'archived');
create type public.rank_source     as enum ('derewo', 'derived', 'manual');
create type public.audit_action    as enum ('insert', 'update', 'delete', 'approve', 'reject', 'archive', 'restore');
create type public.points_event    as enum ('learned', 'review', 'daily_goal', 'streak7');
create type public.tag_type        as enum ('pos', 'gender', 'grammar', 'topic', 'subtopic');
create type public.tag_source      as enum ('rule', 'ai', 'admin');
create type public.tag_status      as enum ('auto', 'verified', 'needs_review');
-- FSRS state and rating are smallint with CHECKs (ts-fsrs numeric values):
--   state 0 New, 1 Learning, 2 Review, 3 Relearning; rating 1 Again, 2 Hard, 3 Good, 4 Easy
```

## 2. Tables

### 2.1 `profiles`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | FK `auth.users(id) on delete cascade` |
| `display_name` | text not null | `check (char_length(display_name) between 1 and 40)`; default from email local part at signup |
| `role` | app_role not null default `'user'` | changed only by `admin_set_role()` |
| `status` | account_status not null default `'active'` | changed only by `admin_set_status()` |
| `leaderboard_visible` | boolean not null default true | |
| `corpus_size` | int null default NULL (5000 before session 13; existing rows keep their value) | `check (corpus_size in (5000,7000,10000,15000))`; NULL = All words |
| `ui_language` | text not null default `'uk'` | `check (ui_language in ('uk','en'))` |
| `translation_language` | text not null default `'uk'` | `check (… in ('uk','en','both'))` |
| `daily_new_limit` | int not null default 10 | `check (between 5 and 50)` |
| `daily_goal` | int not null default 20 | `check (between 5 and 500)`, graded reviews/day |
| `tz` | text not null default `'Europe/Berlin'` | validated against `pg_timezone_names` by trigger |
| `prefs` | jsonb not null default `'{}'` | UI-only: theme, audio, rate, practice configs, quiz records; `check (pg_column_size(prefs) < 16384)` |
| `local_migrated_at` | timestamptz null | set by `import-local-progress` |
| `created_at`, `updated_at` | timestamptz not null default now() | `updated_at` by trigger |

- Created by trigger `on_auth_user_created` (AFTER INSERT on `auth.users`, SECURITY DEFINER).
- Column privileges: `revoke update on profiles from authenticated; grant update (display_name, leaderboard_visible, corpus_size, ui_language, translation_language, daily_new_limit, daily_goal, tz, prefs) on profiles to authenticated;` so `role`, `status`, `local_migrated_at` cannot be changed by a user even on their own row.
- Indexes: PK; `(role) where role = 'admin'`; `(status)`.

### 2.2 `vocabulary`

| Column | Type | Notes |
|---|---|---|
| `id` | int PK | = current `n`. Default `nextval('vocabulary_id_seq')`, sequence starts at 12241. Never reused. |
| `lemma` | text not null | `w` |
| `article` | text null | `check (article in ('der','die','das'))` |
| `plural` | text null | `p` |
| `pos` | text not null | `t`; `check (pos in ('Substantiv','Verb','Adjektiv','Adverb','Präposition','Pronomen','Konjunktion','Interjektion','Numerale','Artikel','Partikel','Wendung'))` |
| `level` | cefr_level not null | `l` |
| `importance` | smallint null | `h` (Häufigkeit 1–5 from the sheet), `check (between 1 and 5)` |
| `uk` | text not null | primary Ukrainian translation |
| `en` | text null | |
| `alt_uk`, `alt_en` | text[] not null default `'{}'` | alternative translations accepted by Active Recall |
| `ipa` | text null | |
| `praeteritum`, `perfekt` | text null | `prt`, `prf` |
| `steigerung` | text null | `stg` |
| `rektion` | text null | `rek` |
| `example_de`, `example_uk` | text null | `bde`, `buk` |
| `notes` | text null | `no` |
| `freq_rank` | int null | `fr`, `check (freq_rank > 0)` |
| `freq_class` | smallint null | `fk` |
| `rank_source` | rank_source null | `'derewo'` for imported ranks |
| `unverified_fields` | text[] not null default `'{}'` | e.g. `{example,ipa,rank,uk}`; non-empty = needs review |
| `status` | vocab_status not null default `'active'` | |
| `needs_classification` | boolean not null default true | set by trigger when lemma/uk/pos change |
| `search_text` | text not null | folded `lemma article uk en alt_*` (lowercase, ß→ss, unaccent); maintained by trigger |
| `created_by` | uuid null | FK `profiles(id) on delete set null` (proposals) |
| `created_at`, `updated_at` | timestamptz not null default now() | `updated_at` by trigger |

- **Session 3 deviation (implemented):** `pos` and `level` are nullable and `uk` may be empty while `status <> 'active'` (check `vocabulary_active_complete`): DeReWo proposals arrive without translation, POS or level and these are never guessed. An active word always has all three. The unique index uses `coalesce(pos, '')`. Text columns have length limits and `unverified_fields` is limited to `{uk,en,pos,level,article,plural,rank,ipa,example,forms}`.
- Status changes are not column-granted to users; admins change status only through `admin_vocab_set_status()`. Audit source comes from `set_config('dwl.audit_source', …)` in the RPCs (`admin_ui`, `import`, `proposal`).
- The `th` field (empty) is not imported; topics live in `tag_assignments`.
- Unique: `create unique index vocabulary_lemma_pos_article_uq on vocabulary (lower(lemma), pos, coalesce(article,'')) where status in ('active','proposed');` (0 conflicts in current data).
- Indexes: `(freq_rank, id) where status = 'active'`; `(level)`; `(pos)`; `(updated_at, id)` for delta sync; `(status)`; GIN `search_text gin_trgm_ops` (extension `pg_trgm`); `(created_by) where created_by is not null`.
- Trigger `vocabulary_audit` AFTER INSERT/UPDATE/DELETE → `vocabulary_audit_log`. A BEFORE DELETE trigger raises: words are archived, never deleted.

### 2.3 `user_word_progress`

| Column | Type | Notes |
|---|---|---|
| `user_id` | uuid | FK `profiles(id) on delete cascade` |
| `vocab_id` | int | FK `vocabulary(id) on delete restrict` |
| `due` | timestamptz not null | ts-fsrs `Card.due` |
| `stability` | double precision not null | `check (stability >= 0)` |
| `difficulty` | double precision not null | `check (difficulty between 0 and 10)` |
| `elapsed_days` | int not null default 0 | |
| `scheduled_days` | int not null default 0 | |
| `learning_steps` | int not null default 0 | |
| `reps` | int not null default 0 | optimistic lock in `apply_review()` |
| `lapses` | int not null default 0 | |
| `state` | smallint not null | `check (state between 0 and 3)` |
| `last_review` | timestamptz null | |
| `first_reviewed_at` | timestamptz not null | first introduction (new-cards-today count) |
| `learned_at` | timestamptz null | first time `state = 2 and stability >= 21` |
| `source` | text not null default `'review'` | `check (source in ('review','migration'))` |
| `created_at`, `updated_at` | timestamptz not null default now() | |

- PK `(user_id, vocab_id)`.
- Indexes: `(user_id, due)`; `(user_id, state)`; `(user_id, first_reviewed_at)`; `(vocab_id)` (FK).

### 2.4 `review_history` (append-only)

| Column | Type | Notes |
|---|---|---|
| `id` | bigint identity PK | |
| `user_id` | uuid not null | FK `profiles(id) on delete cascade` |
| `vocab_id` | int not null | FK `vocabulary(id) on delete restrict` |
| `client_review_id` | uuid not null | from the client queue |
| `reviewed_at` | timestamptz not null | clamped by the Edge Function |
| `received_at` | timestamptz not null default now() | |
| `local_date` | date not null | `reviewed_at` in `profiles.tz` |
| `rating` | smallint not null | `check (rating between 1 and 4)` |
| `state_before`, `state_after` | smallint not null | |
| `due_before` | timestamptz null | NULL for a new card |
| `due_after` | timestamptz not null | |
| `stability_before`, `stability_after` | double precision | |
| `difficulty_before`, `difficulty_after` | double precision | |
| `elapsed_days`, `scheduled_days` | int not null | |
| `was_due` | boolean not null | card was not new and `due_before` < end of the review's local day (user tz) — same rule as `get_daily_queue()` |
| `typed_answer` | text null | `check (char_length(typed_answer) <= 200)` |
| `was_correct` | boolean null | result of the answer check |
| `answer_mode` | text not null | `check (answer_mode in ('typed','voice','none'))` |

- Unique `(user_id, client_review_id)`.
- Indexes: `(user_id, reviewed_at desc)`; `(user_id, vocab_id, reviewed_at)`; `(user_id, local_date)`; `(vocab_id)`.

### 2.5 `daily_activity` and `user_stats` (server-maintained summaries)

`daily_activity`: PK `(user_id, local_date)`; `reviews int`, `correct int`, `again int`, `new_cards int`, `goal_reached boolean`, `updated_at`. FK `profiles on delete cascade`.

`user_stats`: PK `user_id`; `streak_current int`, `streak_start date`, `streak_best int`, `last_goal_date date`, `points_total int`, `learned_count int`, `reviews_total int`, `active_days int`, `updated_at`. FK `profiles on delete cascade`.

Both are written only by `apply_review()`. Index `daily_activity (local_date)`.

### 2.6 `points_ledger` (append-only)

| Column | Type | Notes |
|---|---|---|
| `id` | bigint identity PK | |
| `user_id` | uuid not null | FK `profiles(id) on delete cascade` |
| `event_type` | points_event not null | |
| `event_key` | text not null | see ADR 0004 |
| `points` | int not null | `check (points > 0)` |
| `vocab_id` | int null | FK `vocabulary(id)` |
| `review_id` | bigint null | FK `review_history(id)` |
| `local_date` | date not null | |
| `occurred_at` | timestamptz not null | review time, used for weekly/monthly boards |
| `created_at` | timestamptz not null default now() | |

- Unique `(user_id, event_key)`.
- Indexes: `(occurred_at)`; `(user_id, occurred_at)`; `(review_id)`; `(vocab_id)`.

### 2.7 `vocabulary_audit_log` (append-only)

`id bigint identity PK`, `vocab_id int not null` FK `vocabulary(id)`, `actor_id uuid null` FK `profiles(id) on delete set null` (`auth.uid()`, NULL for service imports), `action audit_action not null`, `changed_fields text[]`, `old_row jsonb`, `new_row jsonb`, `source text` (`'admin_ui'`, `'import'`, `'proposal'`), `at timestamptz default now()`.
Indexes: `(vocab_id, at desc)`, `(actor_id, at desc)`, `(at desc)`.

### 2.8 `admin_audit_log` (append-only, session 7)

`id bigint identity PK`, `actor_id uuid null` (nullable so audit rows survive account deletion), `target_user_id uuid null`, `action text not null` (`set_status`, `set_role`), `details jsonb` (< 4 KB), `at timestamptz default now()`. FKs to `profiles on delete set null`. Indexes `(target_user_id, at desc)`, `(at desc)`, `(actor_id, at desc)`. UPDATE/DELETE refused by trigger. Trigger `profiles_keep_admin` on `profiles`: the last active admin can never be demoted or deactivated, on any path (DW002).

### 2.9 `tags`, `tag_parents`

`tags`: `id int identity PK`, `slug text not null unique` (`check (slug ~ '^[a-z0-9-]+$')`), `type tag_type not null`, `name_de`, `name_uk`, `name_en text not null`, `description text`, `parent_id int null` FK `tags(id) on delete restrict` (primary parent, for the tree), `rule_value text null` (session 8: non-null exactly for `pos`/`gender` tags, the `vocabulary.pos` / `vocabulary.article` value the tag stands for, unique per type; not insertable by clients), `sort_order int default 0`, `created_at`, `updated_at`.
Indexes: `(type)`, `(parent_id)`.
Trigger `tags_check_tree`: a subtopic needs a parent, only subtopics have parents, a parent is a topic/subtopic, no cycles; slug, type and rule of `pos`/`gender` tags are immutable. `tag_parents_check` applies the same rules to extra parents.
Seed (migration `20261219090000_tags.sql`, `on conflict do nothing`): 12 POS tags, 3 gender tags, 28 topics, 15 subtopics (Tiere → Haustiere/Wildtiere/Vögel/Insekten/Meerestiere; Technologie → Computer/Software/Hardware/Internet/KI, also under IT; Arbeit → Büro/Bewerbung/Arbeitsvertrag/Arbeitsplatz/Arbeitsmarkt).

`tag_parents` (extra parents for multi-parent subtopics): PK `(tag_id, parent_id)`, both FK `tags(id) on delete cascade`, `check (tag_id <> parent_id)`. Index `(parent_id)`.

POS and gender tags exist as rows (`type in ('pos','gender')`, slugs like `pos-substantiv`, `gender-m`) for names and filtering, but are **derived**: view `vocab_tags` (security_invoker) = `tag_assignments` ∪ rows computed from `vocabulary.pos` / `vocabulary.article` through `rule_value`. A trigger rejects assignments of `pos`/`gender` tags (22023).

`vocabulary.needs_classification` (session 8 trigger): `true` on insert and whenever `lemma`, `uk` or `pos` change; an update that only changes `needs_classification` keeps `updated_at` (no client cache churn). The import sets it to `false`.

### 2.10 `tag_assignments`

| Column | Type | Notes |
|---|---|---|
| `vocab_id` | int | FK `vocabulary(id) on delete restrict` |
| `tag_id` | int | FK `tags(id) on delete restrict` (taxonomy delete needs usage 0 or explicit reassign RPC) |
| `source` | tag_source not null | |
| `confidence` | numeric(3,2) null | `check (between 0 and 1)` |
| `status` | tag_status not null | `needs_review` when confidence < 0.7 |
| `assigned_by` | uuid null | FK `profiles on delete set null` |
| `batch_id` | text null | e.g. `batch_012` |
| `created_at`, `updated_at` | timestamptz | |

PK `(vocab_id, tag_id)`. Indexes: `(tag_id)`, `(status) where status <> 'verified'`. Imports never overwrite `status = 'verified'` or `source = 'admin'` rows and never re-add a tag an admin rejected (`classification_log` action `reject`). Trigger `tag_assignments_before_write`: `ai` + `auto` with confidence < 0.7 → `needs_review`. Trigger `tag_assignments_log` writes every insert/update/delete to `classification_log` (action from `dwl.class_action`: accept/reject, else add/update/remove). Learners see only `auto` and `verified` (`vocab_tag_map()`).

### 2.11 `classification_log` (append-only)

`id bigint identity PK`, `vocab_id int not null` FK `vocabulary`, `tag_id int null` FK `tags on delete set null`, `action text not null` (`add`, `remove`, `update`, `accept`, `reject`), `source tag_source not null`, `old jsonb`, `new jsonb`, `confidence numeric(3,2)`, `batch_id text`, `model text null`, `actor_id uuid null` FK `profiles on delete set null`, `at timestamptz default now()`. Indexes: `(vocab_id, at desc)`, `(batch_id)`, `(at desc)`.

### 2.12 `user_lists`, `user_list_items` (session 12, «Мої добірки»)

`user_lists`: `id bigint identity PK`, `user_id uuid not null default auth.uid()` FK `profiles on delete cascade`, `name text not null` (1–60 characters after trim), `created_at`, `updated_at` (trigger). Index `(user_id)`.
`user_list_items`: PK `(list_id, vocab_id)`, `list_id` FK `user_lists on delete cascade`, `vocab_id int` FK `vocabulary on delete restrict`, `added_at`. Index `(vocab_id)`.
Limits (trigger `user_lists_limit()`, errcode 54000): 50 lists per user, 2,000 words per list. Only active words can be added. Clients may update only `name`; no TRUNCATE/REFERENCES/TRIGGER. Migrations `20261219150000_user_lists.sql`, `20261219150100_user_lists_grants.sql` (exact grants).

Session 13 (public lists, migration `20261219170000_public_lists.sql`): `is_public boolean not null default false`, `published_at timestamptz`, `hidden_at timestamptz`, `hidden_reason text` (1–300 characters). Partial index `(published_at desc, id desc) where is_public and hidden_at is null`. These columns change only through `set_list_public` (owner) and `admin_hide_list` (admin); the tables stay owner-only under RLS and other users' lists are read only through `public_lists` / `public_list` (no author `user_id` is returned). A list is *visible* to a caller when it is their own, or public, not hidden and its author's account is active, or the caller is an admin (`user_list_visible()`, internal). `admin_audit_log.action` also allows `hide_list`, `unhide_list`.

## 3. Functions

| Function | Kind | EXECUTE granted to | Purpose |
|---|---|---|---|
| `is_admin()` | SECURITY DEFINER, stable | anon, authenticated | `exists (select 1 from profiles where id = auth.uid() and role = 'admin' and status = 'active')` |
| `is_active()` | SECURITY DEFINER, stable | authenticated | caller's status is active |
| `handle_new_user()` | trigger, SECURITY DEFINER | — | creates `profiles` row |
| `apply_review(…)` | SECURITY DEFINER | service_role | progress + history + stats + points in one transaction (ADR 0005) |
| `apply_migration(…)` | SECURITY DEFINER | service_role | writes imported cards (`source = 'migration'`), sets `local_migrated_at` |
| `get_daily_queue(p_tag_ids int[] default null, p_limit int default 100)` | SECURITY INVOKER | authenticated | queue order per ARCHITECTURE §2.4, scoped by `auth.uid()` |
| `get_list_queue(p_list_id bigint, p_limit int default 100)` | SECURITY DEFINER (since session 13), stable | authenticated | same order and daily new-word limit as `get_daily_queue`, but over the active words of one visible list (own or public), ignoring the corpus; a private list of another user → 42501 (session 12/13) |
| `set_list_public(p_list_id bigint, p_public boolean)` | SECURITY DEFINER | authenticated | owner publishes / unpublishes an own list; refused while hidden (42501) or when the list has no active word (22023) (session 13) |
| `public_lists(p_q text, p_limit int, p_offset int, p_hidden boolean)` | SECURITY DEFINER, stable | anon, authenticated | `{total, rows:[{id, name, author, words, published_at, own}]}` of public, not hidden lists of active authors, newest first, name search; `p_hidden` lists hidden ones for admins only (session 13) |
| `public_list(p_list_id bigint)` | SECURITY DEFINER, stable | anon, authenticated | one visible list with its active word ids by rank; `hidden_reason` only for owner/admin; not visible → 42501 (session 13) |
| `copy_list(p_list_id bigint, p_name text)` | SECURITY DEFINER | authenticated | copies a visible list into the caller's own lists (limits 50/2000 apply) (session 13) |
| `admin_hide_list(p_list_id bigint, p_hidden boolean, p_reason text)` | SECURITY DEFINER | authenticated (checks `is_admin()`) | hide (reason required) / unhide a list; logged in `admin_audit_log` (session 13) |
| `user_list_visible(p_list_id bigint)` | SECURITY DEFINER, internal | service_role | visibility rule shared by the list RPCs (session 13) |
| `get_corpus_counts()` | SECURITY INVOKER | anon, authenticated | per corpus (5000/7000/10000/15000/all): total; for a signed-in caller also studied/learning/learned/unstudied (anon: 0 / total) |
| `get_my_stats(p_days int default 30)` | SECURITY INVOKER, stable | authenticated | "My Progress" (session 5): corpus and overall counts, due/overdue, today vs goal, totals with the live streak, accuracy, daily series of `p_days` (clamped 1–400) in the user's time zone; scoped by `auth.uid()`, raises 42501 without a profile. Definitions: §6 |
| `propose_word(p jsonb)` | SECURITY DEFINER | authenticated | inserts `status = 'proposed'`, `created_by = auth.uid()`; max 50/day/user |
| `award_points(user, type, key, points, vocab_id, review_id, local_date, at)` | SECURITY DEFINER | — (called by `apply_review`) | `INSERT … ON CONFLICT (user_id, event_key) DO NOTHING`; adds to `user_stats.points_total` only for a new row; returns the points added |
| `leaderboard(p_period text default 'week', p_limit int default 50)` | SECURITY DEFINER, stable | anon, authenticated | ADR 0004, `docs/SCORING.md`: periods `week`/`month` (Europe/Berlin)/`all`; returns pos, display_name, points, learned, streak, active_days, is_me; visible + active + points > 0; limit 1–100 |
| `my_leaderboard_position(p_period text default 'week')` | SECURITY DEFINER, stable | authenticated | own row even if hidden: pos (NULL with 0 points or deactivated), numbers, visible, active, ranked, period_start |
| `leaderboard_rows(p_period, p_include uuid)`, `leaderboard_since(p_period)` | SECURITY DEFINER / stable | rows: — (internal); since: all | shared rows of both boards (with user ids, so not callable by clients); period start, 22023 for an unknown period |
| `admin_list_users(…)`, `admin_user_detail(uuid)` | SECURITY DEFINER | authenticated (checks `is_admin()`, raises 42501) | reads `auth.users` email / last_sign_in_at; never hashes or tokens |
| `admin_set_status(uuid, account_status, reason)`, `admin_set_role(uuid, app_role, reason)` | SECURITY DEFINER | authenticated (checks `is_admin()`) | refuses self-action (DW001) and removing the last admin (DW002); writes `admin_audit_log` |
| `admin_audit_list(target, action, limit, offset)`, `admin_corpus_stats()` | SECURITY DEFINER | authenticated (checks `is_admin()`, raises 42501) | audit log page (paged, filters); users and average progress per corpus |
| `vocab_delta(p_since, p_after_id, p_limit)` | SECURITY DEFINER, stable | anon, authenticated | client cache sync (ADR 0001): active rows with data, archived rows as id only, keyset on `(updated_at, id)` |
| `vocab_fold(text)` | immutable | all | lower case, ß→ss, `unaccent`; used for `search_text` and admin search |
| `admin_vocab_search(…)`, `admin_vocab_stats()`, `admin_vocab_history(id)` | SECURITY DEFINER | authenticated (checks `is_admin()`, raises 42501) | admin list views (all / proposed / incomplete / duplicates), counts, audit history |
| `admin_vocab_save(p jsonb)`, `admin_vocab_set_status(int[], vocab_status)` | SECURITY DEFINER | authenticated (checks `is_admin()`) | create/edit; approve / reject / archive / restore with audit rows |
| `admin_vocab_import(rows, status, dry_run)`, `admin_vocab_import_base(rows, overwrite)` | SECURITY DEFINER | authenticated (checks `is_admin()`) | CSV/TSV and proposal import with duplicate check; one-time base import keeping ids 1–12240 |
| `tag_descendants(int[])` | stable | all | ids plus all subtopics (parent_id ∪ tag_parents, recursive) |
| `vocab_tag_map()` | SECURITY DEFINER, stable | anon, authenticated | (tag_id, vocab_ids[]) of `auto`/`verified` assignments on active words: the client tag cache |
| `tag_filter_groups(int[])` | stable | anon, authenticated | splits tag ids into pos values, gender values, topic ids (with descendants), grammar ids; unknown id → 22023. Used by `get_daily_queue`: AND across groups, OR within a group |
| `classification_import(rows, batch, model, dry_run)` | SECURITY DEFINER | — (SQL editor / `db query` only) | idempotent per-word import of the offline classification (see §2.10 rules); returns counts |
| `admin_classification_import(…)`, `admin_tag_stats()`, `admin_tag_save(jsonb)`, `admin_tag_delete(id, reassign_to)`, `admin_tag_assign(vocab_ids, tag_ids, remove)`, `admin_tag_review(items)`, `admin_tag_words(view, tag_id, q, limit, offset)`, `admin_tag_mark_pending(ids)`, `admin_classification_log_list(vocab_id, batch, limit, offset)` | SECURITY DEFINER | authenticated (checks `is_admin()`, raises 42501) | Classification Manager (session 8). Delete of a used tag without reassignment → `DW003`, of a tag with subtopics → `DW004`; pos/gender tags cannot be created/deleted (22023) |

Own error codes: `DW001` self-action, `DW002` last admin (session 7), `DW003` tag still used, `DW004` tag has subtopics (session 8).

## 4. RLS policy matrix

S = select, I = insert, U = update, D = delete. "own" = `user_id = auth.uid()` (or `id = auth.uid()` for profiles). "—" = no policy/grant (denied). USER policies also require `is_active()` for every write. Service role bypasses RLS and is used only by Edge Functions.

| Table | anon | USER | ADMIN |
|---|---|---|---|
| `profiles` | — | S own · U own (granted columns only) · I — (trigger) · D — | S all · U via `admin_set_*` RPC only · I — · D — (account deletion via Auth admin API) |
| `vocabulary` | S `status = 'active'` | S active + own proposed/rejected · I/U/D — (`propose_word` RPC) | S all · I · U · D — (archive instead; delete trigger raises) |
| `user_word_progress` | — | S own · I/U/D — (Edge Function) | S all · I/U/D — |
| `review_history` | — | S own · I/U/D — | S all · I/U/D — |
| `daily_activity` | — | S own · I/U/D — | S all · I/U/D — |
| `user_stats` | — | S own · I/U/D — | S all · I/U/D — |
| `points_ledger` | — (boards via RPC) | S own · I/U/D — | S all · I/U/D — |
| `vocabulary_audit_log` | — | — | S · I/U/D — (trigger only) |
| `admin_audit_log` | — | — | S · I/U/D — (RPC only) |
| `tags` | S | S | S · I · U · D (FK restrict while in use) |
| `tag_parents` | S | S | S · I · U · D |
| `tag_assignments` | S (for active words) | S (for active words) | S · I · U · D |
| `classification_log` | — | — | S · I/U/D — (import/Edge Function, trigger) |
| `user_lists` | — | S own · I/U/D own, active account (U: `name` only) | same as USER (no direct admin read; public lists via `public_lists`/`public_list`, moderation via `admin_hide_list`) |
| `user_list_items` | — | S for own lists · I/D for own lists, active account (I: active words only) · U — | same as USER |

Deactivated users: every USER write path requires `is_active()`, the Edge Functions reject them, and `leaderboard()` excludes them. They can still sign in and read their own data.

## 5. Tests (written with the migrations)

- `supabase/tests/rls_profiles.sql`: user A cannot read/update user B; cannot set own `role`/`status`.
- `supabase/tests/rls_vocabulary.sql`: user insert/update/delete via REST rejected; anon sees only active words.
- `supabase/tests/public_lists.sql` (session 13): new profiles get corpus NULL; publish needs words and goes only through the RPC; another user and anon browse/open/learn a public list but not a private one; anon cannot copy or use the queue; copy is an own list; only an admin hides (with reason, logged), owner sees the reason and cannot republish; unhide restores; a deactivated author's lists leave the public section.
- `supabase/tests/user_lists.sql` (session 12): anon has no access; owner creates, renames, fills and deletes; another user sees and changes nothing; `get_list_queue` includes out-of-corpus words and shares the daily new-word limit; 50-list limit.
- `supabase/tests/rls_progress.sql`: user cannot insert/update progress, history, points directly; sees only own rows.
- `supabase/tests/points_idempotency.sql`: same `client_review_id` / event twice → one ledger row; every award rule and every no-points case (session 6).
- `supabase/tests/rls_leaderboard.sql`: hidden, deactivated and zero-point users not on the board; only public columns; own row for a hidden user; anon denied own position and ledger (session 6).
- `supabase/tests/rls_my_stats.sql`: `get_my_stats` counts only the caller's rows (A sees own numbers, B zeros), `p_days` clamped, anon denied.
- `supabase/tests/admin_rpc.sql`: every `admin_*` RPC raises 42501 for a regular user; last admin cannot be demoted.
- `supabase/tests/tags.sql` (session 8): seed; anon/regular user 42501 on every tag admin RPC and on `classification_import`, no direct writes; derived POS/gender; import rules (needs_review < 0.7, idempotent, dry run, verified/admin kept, rejected not re-added); queue tag filter (descendants, AND/OR, unknown → 22023); taxonomy CRUD (cycle, DW003, DW004, reassign); log append-only; `needs_classification` trigger.

## 6. Progress definitions (session 5, `get_my_stats`)

- **Studied / started**: the word has a `user_word_progress` row (any state, also imported cards).
- **Learning**: state 1 (learning) or 3 (relearning).
- **Review (consolidating)**: state 2 with stability < 21 days.
- **Learned**: state 2 (review) **and** stability ≥ 21 days (same rule as `learned_at`).
- **Not studied**: words of the chosen corpus (`freq_rank <= corpus_size`, or all active words) without a card.
- **Due today**: review cards (state 2) due before the end of the local day; **overdue**: due before the start of the local day. Learning cards due now are reported separately (`learning_now`).
- **Accuracy**: share of ratings Hard/Good/Easy (rating ≥ 2) among all ratings. **Typed accuracy**: among reviews with a typed or spoken answer (`typed_answer` present), share the checker marked correct; "I don't know" is not counted.
- **Streak**: consecutive local days with the daily goal reached (`user_stats`, recomputed by `apply_review`); shown as 0 when the last goal day is older than yesterday.
- Days and "today" use `profiles.timezone`. The client only aggregates the returned daily series into weeks/months for charts.
