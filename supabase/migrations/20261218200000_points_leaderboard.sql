-- Session 6: leaderboard points (ADR 0004, docs/SCHEMA.md §2.6, docs/SCORING.md).
--   points_ledger          append-only, UNIQUE (user_id, event_key); read own (RLS), no client writes
--   award_points()         internal, INSERT … ON CONFLICT DO NOTHING + user_stats.points_total
--   apply_review()         = session-4 version + the awards (same transaction)
--   leaderboard()          all / month / week (Europe/Berlin), display_name only, anon + authenticated
--   my_leaderboard_position() own row, also when hidden from the board
-- Points start with this migration: earlier reviews are not back-filled (ADR 0004: awards
-- happen only inside apply_review). Idempotent (if not exists / create or replace).

-- 1. points_ledger ---------------------------------------------------------------------------

create table if not exists public.points_ledger (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  event_type  public.points_event not null,
  event_key   text not null,
  points      int not null,
  vocab_id    int references public.vocabulary (id),
  review_id   bigint references public.review_history (id),
  local_date  date not null,
  occurred_at timestamptz not null,
  created_at  timestamptz not null default now(),
  constraint pl_points_positive check (points > 0),
  constraint pl_event_key_len check (char_length(event_key) between 1 and 100),
  constraint pl_user_event_key unique (user_id, event_key)
);

comment on table public.points_ledger is
  'Leaderboard points, one row per awarded event (ADR 0004). Written only by apply_review() via award_points().';
comment on column public.points_ledger.occurred_at is 'Review time (not arrival time): weekly/monthly boards use it.';

create index if not exists pl_occurred_idx      on public.points_ledger (occurred_at);
create index if not exists pl_user_occurred_idx on public.points_ledger (user_id, occurred_at);
create index if not exists pl_review_idx        on public.points_ledger (review_id);
create index if not exists pl_vocab_idx         on public.points_ledger (vocab_id);
-- Learned words per period on the board.
create index if not exists uwp_learned_at_idx on public.user_word_progress (learned_at) where learned_at is not null;

-- Rows are never changed (deletes only by the cascade when an account is deleted).
create or replace function public.points_ledger_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'points_ledger rows cannot be changed' using errcode = '42501';
end;
$$;

drop trigger if exists points_ledger_no_update on public.points_ledger;
create trigger points_ledger_no_update
  before update on public.points_ledger
  for each row execute function public.points_ledger_immutable();

revoke all on table public.points_ledger from public, anon, authenticated;
grant select on table public.points_ledger to authenticated;
grant all on table public.points_ledger to service_role;

alter table public.points_ledger enable row level security;

drop policy if exists pl_select_own_or_admin on public.points_ledger;
create policy pl_select_own_or_admin on public.points_ledger
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
-- No insert/update/delete policies or grants: only award_points() (SECURITY DEFINER) writes.

-- 2. award_points ----------------------------------------------------------------------------
-- Returns the points actually added: p_points for a new event, 0 when the key exists.

create or replace function public.award_points(p_user uuid, p_type public.points_event, p_key text,
                                               p_points int, p_vocab_id int, p_review_id bigint,
                                               p_local_date date, p_at timestamptz)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  insert into public.points_ledger (user_id, event_type, event_key, points, vocab_id, review_id, local_date, occurred_at)
  values (p_user, p_type, p_key, p_points, p_vocab_id, p_review_id, p_local_date, p_at)
  on conflict (user_id, event_key) do nothing;
  get diagnostics n = row_count;
  if n = 0 then
    return 0;
  end if;
  insert into public.user_stats (user_id) values (p_user) on conflict (user_id) do nothing;
  update public.user_stats s set points_total = s.points_total + p_points, updated_at = now()
   where s.user_id = p_user;
  return p_points;
end;
$$;

revoke execute on function public.award_points(uuid, public.points_event, text, int, int, bigint, date, timestamptz)
  from public, anon, authenticated;

comment on column public.user_stats.points_total is 'Sum of points_ledger.points, maintained by award_points().';

-- 3. apply_review (session 4 + points) ---------------------------------------------------------
-- Unchanged except: declarations v_points/st/k, the award block before the return, and
-- "points" (awarded by this review) in the result.

create or replace function public.apply_review(p_user uuid,
                                               p_vocab_id int,
                                               p_expected_reps int,
                                               p_card jsonb,
                                               p_review jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  prof        record;
  cur         public.user_word_progress%rowtype;
  out_row     public.user_word_progress%rowtype;
  has_cur     boolean;
  rid         uuid;
  t_review    timestamptz;
  v_rating    smallint;
  v_mode      text;
  v_typed     text;
  v_correct   boolean;
  v_local     date;
  v_state     smallint;
  v_stab      double precision;
  v_reps      int;
  v_learned   boolean;
  v_newly     boolean := false;
  v_was_due   boolean := false;
  v_state_bef smallint := 0;
  v_hist_id   bigint;
  da_prev     record;
  da_goal     boolean;
  v_points    int := 0;
  st          record;
  k           int;
begin
  select p.id, p.status, p.tz, p.daily_goal into prof from public.profiles p where p.id = p_user;
  if not found or prof.status <> 'active' then
    raise exception 'account is not active' using errcode = '42501';
  end if;

  begin
    rid      := (p_review ->> 'client_review_id')::uuid;
    t_review := (p_review ->> 'reviewed_at')::timestamptz;
    v_rating := (p_review ->> 'rating')::smallint;
    v_correct := (p_review ->> 'was_correct')::boolean;
    v_state  := (p_card ->> 'state')::smallint;
    v_stab   := (p_card ->> 'stability')::double precision;
    v_reps   := (p_card ->> 'reps')::int;
  exception when others then
    return jsonb_build_object('status', 'invalid', 'reason', 'bad_input');
  end;
  v_mode  := coalesce(nullif(p_review ->> 'answer_mode', ''), 'none');
  v_typed := left(nullif(p_review ->> 'typed_answer', ''), 200);

  if rid is null or t_review is null or v_rating is null or v_rating not between 1 and 4
     or v_mode not in ('typed', 'voice', 'none') or t_review > now() + interval '1 minute'
     or v_reps is null or v_reps <> p_expected_reps + 1 then
    return jsonb_build_object('status', 'invalid', 'reason', 'bad_input');
  end if;
  if not exists (select 1 from public.vocabulary v where v.id = p_vocab_id and v.status in ('active', 'archived')) then
    return jsonb_build_object('status', 'invalid', 'reason', 'unknown_word');
  end if;

  -- Replay of a review that was already applied: no-op.
  if exists (select 1 from public.review_history h where h.user_id = p_user and h.client_review_id = rid) then
    select * into cur from public.user_word_progress u where u.user_id = p_user and u.vocab_id = p_vocab_id;
    return jsonb_build_object('status', 'duplicate', 'card', to_jsonb(cur));
  end if;

  select * into cur from public.user_word_progress u
   where u.user_id = p_user and u.vocab_id = p_vocab_id
   for update;
  has_cur := found;
  if (has_cur and cur.reps <> p_expected_reps) or (not has_cur and p_expected_reps <> 0) then
    return jsonb_build_object('status', 'conflict', 'card', case when has_cur then to_jsonb(cur) end);
  end if;

  v_local   := (t_review at time zone prof.tz)::date;
  v_learned := v_state = 2 and v_stab >= 21;
  if has_cur then
    v_state_bef := cur.state;
    -- "Due" = due on or before the local day of the review (same rule as get_daily_queue).
    v_was_due := cur.state <> 0 and cur.due < public.local_day_end(t_review, prof.tz);
  end if;

  begin
    if has_cur then
      update public.user_word_progress u set
        due            = (p_card ->> 'due')::timestamptz,
        stability      = v_stab,
        difficulty     = (p_card ->> 'difficulty')::double precision,
        elapsed_days   = (p_card ->> 'elapsed_days')::int,
        scheduled_days = (p_card ->> 'scheduled_days')::int,
        learning_steps = coalesce((p_card ->> 'learning_steps')::int, 0),
        reps           = (p_card ->> 'reps')::int,
        lapses         = (p_card ->> 'lapses')::int,
        state          = v_state,
        last_review    = (p_card ->> 'last_review')::timestamptz,
        learned_at     = coalesce(u.learned_at, case when v_learned then t_review end)
      where u.user_id = p_user and u.vocab_id = p_vocab_id and u.reps = p_expected_reps
      returning * into out_row;
      if not found then
        return jsonb_build_object('status', 'conflict');
      end if;
      v_newly := cur.learned_at is null and v_learned;
    else
      insert into public.user_word_progress as u
        (user_id, vocab_id, due, stability, difficulty, elapsed_days, scheduled_days, learning_steps,
         reps, lapses, state, last_review, first_reviewed_at, learned_at, source)
      values
        (p_user, p_vocab_id, (p_card ->> 'due')::timestamptz, v_stab, (p_card ->> 'difficulty')::double precision,
         (p_card ->> 'elapsed_days')::int, (p_card ->> 'scheduled_days')::int,
         coalesce((p_card ->> 'learning_steps')::int, 0), (p_card ->> 'reps')::int, (p_card ->> 'lapses')::int,
         v_state, (p_card ->> 'last_review')::timestamptz, t_review,
         case when v_learned then t_review end, 'review')
      on conflict (user_id, vocab_id) do nothing
      returning * into out_row;
      if not found then
        return jsonb_build_object('status', 'conflict');
      end if;
      v_newly := v_learned;
    end if;

    insert into public.review_history
      (user_id, vocab_id, client_review_id, reviewed_at, local_date, rating,
       state_before, state_after, due_before, due_after,
       stability_before, stability_after, difficulty_before, difficulty_after,
       elapsed_days, scheduled_days, was_due, typed_answer, was_correct, answer_mode)
    values
      (p_user, p_vocab_id, rid, t_review, v_local, v_rating,
       v_state_bef, out_row.state, case when has_cur then cur.due end, out_row.due,
       case when has_cur then cur.stability end, out_row.stability,
       case when has_cur then cur.difficulty end, out_row.difficulty,
       out_row.elapsed_days, out_row.scheduled_days, v_was_due, v_typed, v_correct, v_mode)
    returning id into v_hist_id;
  exception when unique_violation then
    -- A concurrent replay of the same client_review_id won the race; this attempt is rolled back.
    return jsonb_build_object('status', 'duplicate');
  end;

  -- Daily summary in the user's time zone.
  select d.reviews, d.goal_reached into da_prev
    from public.daily_activity d where d.user_id = p_user and d.local_date = v_local;

  insert into public.daily_activity as d (user_id, local_date, reviews, correct, again, new_cards, goal_reached, updated_at)
  values (p_user, v_local, 1, (v_rating >= 2)::int, (v_rating = 1)::int, (v_state_bef = 0)::int,
          1 >= prof.daily_goal, now())
  on conflict (user_id, local_date) do update set
    reviews      = d.reviews + 1,
    correct      = d.correct + excluded.correct,
    again        = d.again + excluded.again,
    new_cards    = d.new_cards + excluded.new_cards,
    goal_reached = d.goal_reached or d.reviews + 1 >= prof.daily_goal,
    updated_at   = now()
  returning d.goal_reached into da_goal;

  insert into public.user_stats (user_id) values (p_user) on conflict (user_id) do nothing;
  update public.user_stats s set
    reviews_total = s.reviews_total + 1,
    learned_count = s.learned_count + v_newly::int,
    active_days   = s.active_days + (da_prev.reviews is null)::int,
    updated_at    = now()
  where s.user_id = p_user;

  if da_goal and not coalesce(da_prev.goal_reached, false) then
    perform public.recompute_streak(p_user);
  end if;

  -- Points (session 6, ADR 0004, docs/SCORING.md). Every award is keyed, so replays,
  -- retries and recomputations can never add a second row for the same event.
  -- review: a due card (not new) answered Hard/Good/Easy; at most once per card and local day.
  if v_was_due and v_rating >= 2 and v_state_bef <> 0 then
    v_points := v_points + public.award_points(p_user, 'review', 'review:' || p_vocab_id || ':' || v_local, 2,
                                               p_vocab_id, v_hist_id, v_local, t_review);
  end if;
  -- learned: first time the word reaches Review with stability >= 21 days (once per word, ever).
  if v_newly then
    v_points := v_points + public.award_points(p_user, 'learned', 'learned:' || p_vocab_id, 10,
                                               p_vocab_id, v_hist_id, v_local, t_review);
  end if;
  -- daily_goal and streak7: only on the review that reaches the goal of its local day.
  if da_goal and not coalesce(da_prev.goal_reached, false) then
    v_points := v_points + public.award_points(p_user, 'daily_goal', 'goal:' || v_local, 20,
                                               null, v_hist_id, v_local, t_review);
    select s.streak_current, s.streak_start, s.last_goal_date into st
      from public.user_stats s where s.user_id = p_user;
    -- Every 7th consecutive goal day (7, 14, 21 …) of the run this day belongs to.
    if st.streak_start is not null and v_local between st.streak_start and st.last_goal_date then
      for k in 1 .. (st.streak_current / 7) loop
        v_points := v_points + public.award_points(p_user, 'streak7',
                      'streak7:' || st.streak_start || ':' || k, 50, null, v_hist_id, v_local, t_review);
      end loop;
    end if;
  end if;

  return jsonb_build_object('status', 'ok', 'review_id', v_hist_id, 'local_date', v_local,
                            'points', v_points,
                            'card', to_jsonb(out_row));
end;
$$;

revoke execute on function public.apply_review(uuid, int, int, jsonb, jsonb) from public, anon, authenticated;
grant  execute on function public.apply_review(uuid, int, int, jsonb, jsonb) to service_role;

-- 4. Leaderboard ---------------------------------------------------------------------------------
-- Periods: 'all', 'month', 'week' (ISO week, Monday 00:00 Europe/Berlin). Columns per player:
--   points      sum of points_ledger.points with occurred_at in the period (all: user_stats.points_total)
--   learned     words whose learned_at falls in the period (all: every learned word)
--   streak      current streak (goal days in a row ending today or yesterday, user tz); not per period
--   active_days days with at least one rating in the period (the user's local days)
-- Ranked: leaderboard_visible and status = 'active' and points > 0. Ties share a position.

create or replace function public.leaderboard_since(p_period text)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
begin
  case p_period
    when 'all'   then return null;
    when 'month' then return date_trunc('month', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin';
    when 'week'  then return date_trunc('week',  now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin';
    else raise exception 'period must be all, month or week' using errcode = '22023';
  end case;
end;
$$;

grant execute on function public.leaderboard_since(text) to anon, authenticated, service_role;

-- Internal: ranked players of a period plus, if given, one extra user (the caller) whatever
-- their visibility. Returns user ids, so nobody but the two functions below may call it.
create or replace function public.leaderboard_rows(p_period text, p_include uuid)
returns table (user_id uuid, display_name text, visible boolean, active boolean,
               points int, learned int, streak int, active_days int)
language sql
stable
security definer
set search_path = ''
as $$
  with b as (
    select public.leaderboard_since(p_period) as since
  ), pts as (
    select s.user_id, s.points_total as points
      from public.user_stats s, b
     where b.since is null and s.points_total > 0
    union all
    select l.user_id, sum(l.points)::int
      from public.points_ledger l, b
     where b.since is not null and l.occurred_at >= b.since
     group by l.user_id
  ), cand as (
    select p.id, p.display_name, p.leaderboard_visible, p.status = 'active' as active, p.tz,
           coalesce(x.points, 0) as points
      from public.profiles p
      left join pts x on x.user_id = p.id
     where (x.points > 0 and p.leaderboard_visible and p.status = 'active')
        or p.id = p_include
  )
  select c.id, c.display_name, c.leaderboard_visible, c.active, c.points,
         (select count(*) from public.user_word_progress u
           where u.user_id = c.id and u.learned_at is not null
             and (b.since is null or u.learned_at >= b.since))::int,
         coalesce((select case when s.last_goal_date >= (now() at time zone c.tz)::date - 1
                               then s.streak_current else 0 end
                     from public.user_stats s where s.user_id = c.id), 0),
         (select count(*) from public.daily_activity d
           where d.user_id = c.id and d.reviews > 0
             and (b.since is null or d.local_date >= (b.since at time zone 'Europe/Berlin')::date))::int
    from cand c, b;
$$;

revoke execute on function public.leaderboard_rows(text, uuid) from public, anon, authenticated;

-- Public board: never ids or e-mails; is_me marks the caller's own row (only if visible).
create or replace function public.leaderboard(p_period text default 'week', p_limit int default 50)
returns table (pos int, display_name text, points int, learned int, streak int, active_days int, is_me boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select (rank() over (order by r.points desc))::int, r.display_name, r.points, r.learned, r.streak,
         r.active_days, r.user_id is not distinct from (select auth.uid())
    from public.leaderboard_rows(p_period, null) r
   order by r.points desc, r.learned desc, r.display_name, r.user_id
   limit least(greatest(coalesce(p_limit, 50), 1), 100);
$$;

revoke execute on function public.leaderboard(text, int) from public;
grant  execute on function public.leaderboard(text, int) to anon, authenticated, service_role;

-- The caller's own row, also when hidden from others. pos = where the caller stands among
-- the ranked players (1 + players with more points); NULL with 0 points or a deactivated
-- account. ranked = number of ranked players including the caller if they have points.
create or replace function public.my_leaderboard_position(p_period text default 'week')
returns table (pos int, display_name text, points int, learned int, streak int, active_days int,
               visible boolean, active boolean, ranked int, period_start timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  return query
  with r as (
    select * from public.leaderboard_rows(p_period, uid)
  ), me as (
    select * from r where r.user_id = uid
  )
  select case when me.points > 0 and me.active
              then 1 + (select count(*) from r o where o.user_id <> uid and o.visible and o.active
                          and o.points > me.points)::int end,
         me.display_name, me.points, me.learned, me.streak, me.active_days, me.visible, me.active,
         ((select count(*) from r o where o.user_id <> uid and o.visible and o.active and o.points > 0)
           + (me.points > 0 and me.active)::int)::int,
         public.leaderboard_since(p_period)
    from me;
end;
$$;

revoke execute on function public.my_leaderboard_position(text) from public, anon;
grant  execute on function public.my_leaderboard_position(text) to authenticated, service_role;
