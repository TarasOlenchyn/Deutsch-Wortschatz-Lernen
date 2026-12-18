-- Session 5 fix: typed accuracy counts only reviews with an actual answer ("I don't know"
-- is stored as was_correct = false without typed_answer and must not count as a typing error).
-- Same function as 20261218190000_my_stats.sql otherwise.
-- "My Progress" numbers and series for the signed-in user (docs/SCHEMA.md §3).
-- SECURITY INVOKER: RLS limits every progress row to the caller's own (auth.uid()).
-- Idempotent (create or replace).
--
-- Definitions (also in docs/SCHEMA.md §5):
--   studied   = the word has a card (any state);
--   learning  = state 1 (Learning) or 3 (Relearning);
--   learned   = state 2 (Review) and stability >= 21 days;
--   review    = state 2 and stability < 21 (consolidating, not yet learned);
--   unstudied = active words of the corpus without a card;
--   overdue   = state 2, due before the start of today (user tz);
--   due today = state 2, due today (user tz); learning_now = state 1/3, due now;
--   accuracy  = share of reviews rated Hard, Good or Easy (not Again);
--   typed accuracy = share of typed/voice answers (typed_answer present) the checker found correct;
--   streak    = consecutive local days with the daily goal reached; it is still alive
--               while the goal was reached yesterday or today, else 0.
-- Corpus = active words with freq_rank <= profiles.corpus_size (NULL = all words).

create or replace function public.get_my_stats(p_days int default 30)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  uid      uuid := (select auth.uid());
  prof     record;
  t_now    timestamptz := now();
  d_start  timestamptz;
  d_end    timestamptz;
  today    date;
  n_days   int := least(greatest(coalesce(p_days, 30), 1), 400);
  corpus   jsonb;
  overall  jsonb;
  due_j    jsonb;
  today_j  jsonb;
  totals   jsonb;
  acc      jsonb;
  series   jsonb;
begin
  if uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  select p.tz, p.corpus_size, p.daily_goal, p.daily_new_limit into prof
    from public.profiles p where p.id = uid;
  if not found then
    raise exception 'profile not found' using errcode = '42501';
  end if;
  d_start := public.local_day_start(t_now, prof.tz);
  d_end   := public.local_day_end(t_now, prof.tz);
  today   := (t_now at time zone prof.tz)::date;

  -- Corpus and overall counts.
  with u as (
    select u.state, u.stability, u.due,
           (prof.corpus_size is null or v.freq_rank <= prof.corpus_size) as in_corpus
    from public.user_word_progress u
    join public.vocabulary v on v.id = u.vocab_id and v.status = 'active'
    where u.user_id = uid
  )
  select
    jsonb_build_object(
      'total',     (select count(*) from public.vocabulary v
                     where v.status = 'active' and (prof.corpus_size is null or v.freq_rank <= prof.corpus_size)),
      'studied',   count(*) filter (where in_corpus),
      'learning',  count(*) filter (where in_corpus and state in (1, 3)),
      'review',    count(*) filter (where in_corpus and state = 2 and stability < 21),
      'learned',   count(*) filter (where in_corpus and state = 2 and stability >= 21)),
    jsonb_build_object(
      'total',      (select count(*) from public.vocabulary v where v.status = 'active'),
      'studied',    count(*),
      'learning',   count(*) filter (where state = 1),
      'relearning', count(*) filter (where state = 3),
      'review',     count(*) filter (where state = 2 and stability < 21),
      'learned',    count(*) filter (where state = 2 and stability >= 21)),
    jsonb_build_object(
      'overdue',      count(*) filter (where in_corpus and state = 2 and due < d_start),
      'due_today',    count(*) filter (where in_corpus and state = 2 and due >= d_start and due < d_end),
      'learning_now', count(*) filter (where in_corpus and state in (1, 3) and due <= t_now))
  into corpus, overall, due_j
  from u;
  corpus := corpus || jsonb_build_object('unstudied', (corpus ->> 'total')::int - (corpus ->> 'studied')::int);

  -- Today (local day).
  select jsonb_build_object(
           'date', today,
           'reviews', coalesce(max(d.reviews), 0), 'correct', coalesce(max(d.correct), 0),
           'again', coalesce(max(d.again), 0), 'new_cards', coalesce(max(d.new_cards), 0),
           'goal', prof.daily_goal, 'goal_reached', coalesce(bool_or(d.goal_reached), false))
    into today_j
    from public.daily_activity d
   where d.user_id = uid and d.local_date = today;

  -- Totals and the live streak.
  select jsonb_build_object(
           'reviews_total', coalesce(s.reviews_total, 0),
           'learned_count', coalesce(s.learned_count, 0),
           'active_days',   coalesce(s.active_days, 0),
           'streak_current', case when s.last_goal_date >= today - 1 then coalesce(s.streak_current, 0) else 0 end,
           'streak_best',   coalesce(s.streak_best, 0),
           'last_goal_date', s.last_goal_date)
    into totals
    from (select 1) one
    left join public.user_stats s on s.user_id = uid;

  -- Accuracy: whole history and the chosen period.
  select jsonb_build_object(
           'all_reviews',    count(*),
           'all_correct',    count(*) filter (where h.rating >= 2),
           'period_reviews', count(*) filter (where h.local_date > today - n_days),
           'period_correct', count(*) filter (where h.local_date > today - n_days and h.rating >= 2),
           'typed_total',    count(*) filter (where h.typed_answer is not null and h.was_correct is not null),
           'typed_correct',  count(*) filter (where h.typed_answer is not null and h.was_correct))
    into acc
    from public.review_history h
   where h.user_id = uid;

  -- Daily series for the last n_days local days (zeros included).
  select jsonb_agg(jsonb_build_object(
           'd', g.d::date, 'reviews', coalesce(d.reviews, 0), 'correct', coalesce(d.correct, 0),
           'again', coalesce(d.again, 0), 'new_cards', coalesce(d.new_cards, 0),
           'goal', coalesce(d.goal_reached, false)) order by g.d)
    into series
    from generate_series(today - (n_days - 1), today, interval '1 day') as g(d)
    left join public.daily_activity d on d.user_id = uid and d.local_date = g.d::date;

  return jsonb_build_object(
    'tz', prof.tz, 'today', today, 'corpus_size', prof.corpus_size,
    'daily_goal', prof.daily_goal, 'daily_new_limit', prof.daily_new_limit,
    'corpus', corpus, 'overall', overall, 'due', due_j, 'day', today_j,
    'totals', totals, 'accuracy', acc, 'days', n_days, 'series', coalesce(series, '[]'::jsonb));
end;
$$;

revoke execute on function public.get_my_stats(int) from public, anon;
grant  execute on function public.get_my_stats(int) to authenticated, service_role;

comment on function public.get_my_stats(int) is
  'My Progress dashboard for auth.uid(): corpus/overall counts, due, today, totals, live streak, accuracy, daily series (1-400 days).';
