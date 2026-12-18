-- Session 4: learning progress tables (FSRS cards, review history, daily summaries).
-- Design: docs/SCHEMA.md §2.3–2.5, §4; ADR 0002, 0005.
-- Users read only their own rows (admins read all). Nobody but the service role
-- writes: all writes go through apply_review() / apply_migration(), which only the
-- Edge Functions submit-review and import-local-progress call. Idempotent.

-- 1. user_word_progress (one ts-fsrs 5.4.2 Card per user and word) ---------------

create table if not exists public.user_word_progress (
  user_id           uuid not null references public.profiles (id) on delete cascade,
  vocab_id          int  not null references public.vocabulary (id) on delete restrict,
  due               timestamptz not null,
  stability         double precision not null,
  difficulty        double precision not null,
  elapsed_days      int not null default 0,
  scheduled_days    int not null default 0,
  learning_steps    int not null default 0,
  reps              int not null default 0,
  lapses            int not null default 0,
  state             smallint not null,
  last_review       timestamptz,
  first_reviewed_at timestamptz not null,
  learned_at        timestamptz,
  source            text not null default 'review',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  primary key (user_id, vocab_id),
  constraint uwp_stability   check (stability >= 0),
  constraint uwp_difficulty  check (difficulty between 0 and 10),
  constraint uwp_counts      check (elapsed_days >= 0 and scheduled_days >= 0 and learning_steps >= 0
                                    and reps >= 0 and lapses >= 0),
  constraint uwp_state       check (state between 0 and 3),
  constraint uwp_source      check (source in ('review', 'migration'))
);

comment on table public.user_word_progress is
  'FSRS card per (user, word), ts-fsrs 5.4.2 fields. Written only by apply_review()/apply_migration() (service role).';
comment on column public.user_word_progress.reps is 'Optimistic lock: apply_review() updates only if reps = expected.';
comment on column public.user_word_progress.learned_at is 'First time state = 2 (Review) and stability >= 21 days.';

create index if not exists uwp_user_due_idx   on public.user_word_progress (user_id, due);
create index if not exists uwp_user_state_idx on public.user_word_progress (user_id, state);
create index if not exists uwp_user_first_idx on public.user_word_progress (user_id, first_reviewed_at);
create index if not exists uwp_vocab_idx      on public.user_word_progress (vocab_id);

drop trigger if exists uwp_set_updated_at on public.user_word_progress;
create trigger uwp_set_updated_at
  before update on public.user_word_progress
  for each row execute function public.set_updated_at();

-- 2. review_history (append-only) ---------------------------------------------------

create table if not exists public.review_history (
  id                bigint generated always as identity primary key,
  user_id           uuid not null references public.profiles (id) on delete cascade,
  vocab_id          int  not null references public.vocabulary (id) on delete restrict,
  client_review_id  uuid not null,
  reviewed_at       timestamptz not null,
  received_at       timestamptz not null default now(),
  local_date        date not null,
  rating            smallint not null,
  state_before      smallint not null,
  state_after       smallint not null,
  due_before        timestamptz,
  due_after         timestamptz not null,
  stability_before  double precision,
  stability_after   double precision,
  difficulty_before double precision,
  difficulty_after  double precision,
  elapsed_days      int not null,
  scheduled_days    int not null,
  was_due           boolean not null,
  typed_answer      text,
  was_correct       boolean,
  answer_mode       text not null,
  constraint rh_rating       check (rating between 1 and 4),
  constraint rh_states       check (state_before between 0 and 3 and state_after between 0 and 3),
  constraint rh_typed_answer check (char_length(typed_answer) <= 200),
  constraint rh_answer_mode  check (answer_mode in ('typed', 'voice', 'none')),
  constraint rh_client_review_uq unique (user_id, client_review_id)
);

comment on table public.review_history is
  'One row per graded Active Recall review. Append-only; replays with the same client_review_id are no-ops.';

create index if not exists rh_user_time_idx       on public.review_history (user_id, reviewed_at desc);
create index if not exists rh_user_vocab_time_idx on public.review_history (user_id, vocab_id, reviewed_at);
create index if not exists rh_user_date_idx       on public.review_history (user_id, local_date);
create index if not exists rh_vocab_idx           on public.review_history (vocab_id);

-- Append-only: updates are blocked for everyone. DELETE is granted to nobody but the
-- service role; rows go away only with their profile (on delete cascade).
create or replace function public.review_history_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'review_history is append-only' using errcode = '42501';
end;
$$;

drop trigger if exists review_history_no_update on public.review_history;
create trigger review_history_no_update
  before update on public.review_history
  for each row execute function public.review_history_immutable();

-- 3. daily_activity and user_stats (server-maintained summaries) --------------------

create table if not exists public.daily_activity (
  user_id      uuid not null references public.profiles (id) on delete cascade,
  local_date   date not null,
  reviews      int not null default 0,
  correct      int not null default 0,
  again        int not null default 0,
  new_cards    int not null default 0,
  goal_reached boolean not null default false,
  updated_at   timestamptz not null default now(),
  primary key (user_id, local_date),
  constraint da_counts check (reviews >= 0 and correct >= 0 and again >= 0 and new_cards >= 0)
);

comment on column public.daily_activity.correct is 'Reviews rated Hard, Good or Easy (rating >= 2).';
comment on column public.daily_activity.goal_reached is 'reviews >= profiles.daily_goal on that local day.';

create index if not exists da_date_idx on public.daily_activity (local_date);

create table if not exists public.user_stats (
  user_id        uuid primary key references public.profiles (id) on delete cascade,
  streak_current int not null default 0,
  streak_start   date,
  streak_best    int not null default 0,
  last_goal_date date,
  points_total   int not null default 0,
  learned_count  int not null default 0,
  reviews_total  int not null default 0,
  active_days    int not null default 0,
  updated_at     timestamptz not null default now()
);

comment on column public.user_stats.streak_current is
  'Length of the latest run of consecutive goal days (ending at last_goal_date). Shown as a streak only if last_goal_date is today or yesterday.';
comment on column public.user_stats.points_total is 'Filled from points_ledger in session 6; 0 until then.';

-- 4. Privileges: read own (RLS), no writes for anon/authenticated ------------------

revoke all on table public.user_word_progress from public, anon, authenticated;
revoke all on table public.review_history     from public, anon, authenticated;
revoke all on table public.daily_activity     from public, anon, authenticated;
revoke all on table public.user_stats         from public, anon, authenticated;

grant select on table public.user_word_progress to authenticated;
grant select on table public.review_history     to authenticated;
grant select on table public.daily_activity     to authenticated;
grant select on table public.user_stats         to authenticated;

grant all on table public.user_word_progress to service_role;
grant all on table public.review_history     to service_role;
grant all on table public.daily_activity     to service_role;
grant all on table public.user_stats         to service_role;

-- 5. Row level security (SCHEMA.md §4) -------------------------------------------

alter table public.user_word_progress enable row level security;
alter table public.review_history     enable row level security;
alter table public.daily_activity     enable row level security;
alter table public.user_stats         enable row level security;

drop policy if exists uwp_select_own_or_admin on public.user_word_progress;
create policy uwp_select_own_or_admin on public.user_word_progress
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists rh_select_own_or_admin on public.review_history;
create policy rh_select_own_or_admin on public.review_history
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists da_select_own_or_admin on public.daily_activity;
create policy da_select_own_or_admin on public.daily_activity
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists us_select_own_or_admin on public.user_stats;
create policy us_select_own_or_admin on public.user_stats
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

-- No insert/update/delete policies: with RLS on and no grants, direct writes fail
-- for anon and authenticated. The service role bypasses RLS (Edge Functions only).
