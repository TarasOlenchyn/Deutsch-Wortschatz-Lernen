-- Session 4: learning RPCs.
--   apply_review()     service role only (Edge Function submit-review), ADR 0005
--   apply_migration()  service role only (Edge Function import-local-progress), ARCHITECTURE §2.6
--   get_daily_queue()  signed-in users, queue order per ARCHITECTURE §2.4
--   get_corpus_counts() everyone; per-user numbers for signed-in callers
-- No points yet: points_ledger and its awards arrive in session 6 (ADR 0004).
-- Idempotent (create or replace).

-- 0. Helpers ---------------------------------------------------------------------

-- Start of the local day that contains p_at, in time zone p_tz (DST-safe).
create or replace function public.local_day_start(p_at timestamptz, p_tz text)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((p_at at time zone p_tz)::date)::timestamp at time zone p_tz;
$$;

create or replace function public.local_day_end(p_at timestamptz, p_tz text)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select (((p_at at time zone p_tz)::date + 1))::timestamp at time zone p_tz;
$$;

grant execute on function public.local_day_start(timestamptz, text) to anon, authenticated, service_role;
grant execute on function public.local_day_end(timestamptz, text)   to anon, authenticated, service_role;

-- Streak = latest run of consecutive local days with goal_reached (ADR 0004).
-- Recomputed from daily_activity, so out-of-order offline replays stay correct.
create or replace function public.recompute_streak(p_user uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  with g as (
    select d.local_date, d.local_date - (row_number() over (order by d.local_date))::int as grp
    from public.daily_activity d
    where d.user_id = p_user and d.goal_reached
  ), runs as (
    select g.grp, min(g.local_date) as start_d, max(g.local_date) as end_d, count(*)::int as len
    from g group by g.grp
  ), latest as (
    select r.start_d, r.end_d, r.len from runs r order by r.end_d desc limit 1
  )
  update public.user_stats s set
    streak_current = coalesce((select l.len from latest l), 0),
    streak_start   = (select l.start_d from latest l),
    last_goal_date = (select l.end_d from latest l),
    streak_best    = greatest(s.streak_best, coalesce((select max(r.len) from runs r), 0)),
    updated_at     = now()
  where s.user_id = p_user;
$$;

revoke execute on function public.recompute_streak(uuid) from public, anon, authenticated;

-- 1. apply_review ---------------------------------------------------------------------
-- p_card   = the card computed by ts-fsrs in the Edge Function (Card fields, ISO dates).
-- p_review = { client_review_id, reviewed_at (already clamped), rating, typed_answer,
--              was_correct, answer_mode }.
-- Returns { status: ok | duplicate | conflict | invalid, card?, review_id?, reason? }.
-- conflict = the stored card moved on (reps <> p_expected_reps): the caller reloads,
-- recomputes and retries. One transaction: progress, history and summaries never diverge.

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

  -- Session 6 inserts points_ledger rows here (ADR 0004). Nothing is awarded yet.

  return jsonb_build_object('status', 'ok', 'review_id', v_hist_id, 'local_date', v_local,
                            'card', to_jsonb(out_row));
end;
$$;

revoke execute on function public.apply_review(uuid, int, int, jsonb, jsonb) from public, anon, authenticated;
grant  execute on function public.apply_review(uuid, int, int, jsonb, jsonb) to service_role;

-- 2. apply_migration ---------------------------------------------------------------
-- p_cards: array of cards already mapped by import-local-progress (Leitner mapping and
-- replayed anonymous logs, ARCHITECTURE §2.6): { vocab_id, due, stability, difficulty,
-- elapsed_days, scheduled_days, learning_steps, reps, lapses, state, last_review,
-- first_reviewed_at }. Existing server cards are never overwritten. No history, no points.
-- Runs once per account (profiles.local_migrated_at).

create or replace function public.apply_migration(p_user uuid, p_cards jsonb, p_new_limit int default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  prof      record;
  n_total   int;
  n_known   int;
  n_ins     int;
begin
  select p.id, p.status, p.local_migrated_at into prof
    from public.profiles p where p.id = p_user for update;
  if not found or prof.status <> 'active' then
    raise exception 'account is not active' using errcode = '42501';
  end if;
  if prof.local_migrated_at is not null then
    return jsonb_build_object('status', 'already', 'at', prof.local_migrated_at);
  end if;
  if p_cards is null or jsonb_typeof(p_cards) <> 'array' then
    raise exception 'p_cards must be an array' using errcode = '22023';
  end if;
  n_total := jsonb_array_length(p_cards);
  if n_total > 20000 then
    raise exception 'too many cards (max 20000)' using errcode = '22023';
  end if;

  with m as (
    select distinct on (x.vocab_id) x.*
    from jsonb_to_recordset(p_cards) as x(vocab_id int, due timestamptz, stability double precision,
         difficulty double precision, elapsed_days int, scheduled_days int, learning_steps int,
         reps int, lapses int, state smallint, last_review timestamptz, first_reviewed_at timestamptz)
    where x.vocab_id is not null
    order by x.vocab_id, x.last_review desc nulls last
  )
  select count(*) into n_known
    from m join public.vocabulary v on v.id = m.vocab_id and v.status = 'active';

  insert into public.user_word_progress
    (user_id, vocab_id, due, stability, difficulty, elapsed_days, scheduled_days, learning_steps,
     reps, lapses, state, last_review, first_reviewed_at, learned_at, source)
  select p_user, m.vocab_id, m.due, m.stability, m.difficulty,
         coalesce(m.elapsed_days, 0), coalesce(m.scheduled_days, 0), coalesce(m.learning_steps, 0),
         coalesce(m.reps, 0), coalesce(m.lapses, 0), m.state, m.last_review,
         coalesce(m.first_reviewed_at, m.last_review, now()),
         case when m.state = 2 and m.stability >= 21 then coalesce(m.last_review, now()) end,
         'migration'
  from (
    select distinct on (x.vocab_id) x.*
    from jsonb_to_recordset(p_cards) as x(vocab_id int, due timestamptz, stability double precision,
         difficulty double precision, elapsed_days int, scheduled_days int, learning_steps int,
         reps int, lapses int, state smallint, last_review timestamptz, first_reviewed_at timestamptz)
    where x.vocab_id is not null
    order by x.vocab_id, x.last_review desc nulls last
  ) m
  join public.vocabulary v on v.id = m.vocab_id and v.status = 'active'
  where m.due is not null and m.state between 1 and 3
  on conflict (user_id, vocab_id) do nothing;
  get diagnostics n_ins = row_count;

  update public.profiles p set
    local_migrated_at = now(),
    daily_new_limit   = coalesce(least(50, greatest(5, p_new_limit)), p.daily_new_limit)
  where p.id = p_user;

  insert into public.user_stats (user_id) values (p_user) on conflict (user_id) do nothing;
  update public.user_stats s set
    learned_count = (select count(*) from public.user_word_progress u
                     where u.user_id = p_user and u.learned_at is not null),
    updated_at = now()
  where s.user_id = p_user;

  return jsonb_build_object('status', 'ok', 'received', n_total, 'imported', n_ins,
                            'existing', n_known - n_ins, 'unknown', n_total - n_known);
end;
$$;

revoke execute on function public.apply_migration(uuid, jsonb, int) from public, anon, authenticated;
grant  execute on function public.apply_migration(uuid, jsonb, int) to service_role;

-- 3. get_daily_queue -------------------------------------------------------------------
-- Order (ARCHITECTURE §2.4):
--   1. reviews (state 2) due before the end of the user's local day, most overdue first
--      (kind 'overdue' = due before today, 'due' = due today);
--   2. learning / relearning cards due within 20 minutes ('learning');
--   3. new words by frequency rank, up to daily_new_limit minus new cards introduced
--      today ('new').
-- Corpus filter: freq_rank <= profiles.corpus_size (NULL = all words). Out-of-corpus
-- cards are hidden from the queue but kept. p_tag_ids is reserved for session 8.

create or replace function public.get_daily_queue(p_tag_ids int[] default null, p_limit int default 100)
returns table (vocab_id int, kind text, due timestamptz, state smallint)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid       uuid := (select auth.uid());
  prof      record;
  t_now     timestamptz := now();
  day_start timestamptz;
  day_end   timestamptz;
  lim       int := least(greatest(coalesce(p_limit, 100), 1), 500);
  new_left  int;
begin
  if uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if p_tag_ids is not null then
    raise exception 'tag filter is not available yet (session 8)' using errcode = '0A000';
  end if;
  select p.tz, p.corpus_size, p.daily_new_limit into prof from public.profiles p where p.id = uid;
  if not found then
    raise exception 'profile not found' using errcode = '42501';
  end if;
  day_start := public.local_day_start(t_now, prof.tz);
  day_end   := public.local_day_end(t_now, prof.tz);

  select greatest(0, prof.daily_new_limit - count(*))::int into new_left
    from public.user_word_progress u
   where u.user_id = uid and u.source = 'review' and u.first_reviewed_at >= day_start;

  return query
  with prog as (
    select u.vocab_id, u.due, u.state
    from public.user_word_progress u
    join public.vocabulary v on v.id = u.vocab_id and v.status = 'active'
     and (prof.corpus_size is null or v.freq_rank <= prof.corpus_size)
    where u.user_id = uid
  ), q as (
    select p.vocab_id, case when p.due < day_start then 'overdue' else 'due' end as kind,
           p.due, p.state, 1 as grp, extract(epoch from p.due)::double precision as ord
    from prog p where p.state = 2 and p.due < day_end
    union all
    select p.vocab_id, 'learning', p.due, p.state, 2, extract(epoch from p.due)::double precision
    from prog p where p.state in (1, 3) and p.due <= t_now + interval '20 minutes'
    union all
    select n.id, 'new', null::timestamptz, 0::smallint, 3, n.ord
    from (
      select v.id, (row_number() over (order by v.freq_rank nulls last, v.id))::double precision as ord
      from public.vocabulary v
      where v.status = 'active'
        and (prof.corpus_size is null or v.freq_rank <= prof.corpus_size)
        and not exists (select 1 from public.user_word_progress u where u.user_id = uid and u.vocab_id = v.id)
      order by v.freq_rank nulls last, v.id
      limit new_left
    ) n
  )
  select q.vocab_id, q.kind, q.due, q.state from q order by q.grp, q.ord, q.vocab_id limit lim;
end;
$$;

revoke execute on function public.get_daily_queue(int[], int) from public, anon;
grant  execute on function public.get_daily_queue(int[], int) to authenticated, service_role;

-- 4. get_corpus_counts --------------------------------------------------------------------
-- Active words per corpus (5000, 7000, 10000, 15000, NULL = all). For a signed-in caller
-- also studied (has a card), learning (state 1/3), learned (state 2, stability >= 21) and
-- unstudied. RLS limits the progress rows to the caller's own.

create or replace function public.get_corpus_counts()
returns table (corpus_size int, total int, studied int, learning int, learned int, unstudied int)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    return query
    select c.n, count(v.id)::int, 0, 0, 0, count(v.id)::int
    from (values (5000), (7000), (10000), (15000), (null::int)) as c(n)
    left join public.vocabulary v on v.status = 'active' and (c.n is null or v.freq_rank <= c.n)
    group by c.n
    order by c.n nulls last;
  else
    return query
    select c.n, count(v.id)::int, count(u.vocab_id)::int,
           (count(u.vocab_id) filter (where u.state in (1, 3)))::int,
           (count(u.vocab_id) filter (where u.state = 2 and u.stability >= 21))::int,
           (count(v.id) - count(u.vocab_id))::int
    from (values (5000), (7000), (10000), (15000), (null::int)) as c(n)
    left join public.vocabulary v on v.status = 'active' and (c.n is null or v.freq_rank <= c.n)
    left join public.user_word_progress u on u.user_id = uid and u.vocab_id = v.id
    group by c.n
    order by c.n nulls last;
  end if;
end;
$$;

revoke execute on function public.get_corpus_counts() from public;
grant  execute on function public.get_corpus_counts() to anon, authenticated, service_role;
