-- Session 11b: less predictable new words in «Вчити» (Taras, 2026-12-19: «розділ вчити має бути
-- більш адаптивним та непередбачуваним а не завжди починатись з der die das»).
--
-- Before: new words were the next N unseen words strictly by frequency rank, so every new
-- account started with «der, die, das», «und», «sein» … in the same order.
-- Now: the candidates are the next W unseen words by rank (W = max(3 × new words left, 30)),
-- and today's N new words are picked from that window in a per-user, per-day pseudo-random
-- order (md5 of user id + local day start + word id). Frequent words still come first overall
-- (the window moves forward with progress), but the order differs between users and days.
-- The order is stable within one day, so reloading the page does not reshuffle.
-- Reviews and learning cards are unchanged (FSRS due order). The browser spreads the new
-- cards between the reviews (js/learn/queue.js mixQueue).
--
-- Only the "new" branch of get_daily_queue / get_list_queue changes; everything else is the
-- body of 20261219090100 (§4) and 20261219170000 (§8). Idempotent (create or replace).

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
  win       int;
  seed      text;
  use_tags  boolean := coalesce(cardinality(p_tag_ids), 0) > 0;
  g_pos     text[] := '{}';
  g_gender  text[] := '{}';
  g_topic   int[]  := '{}';
  g_grammar int[]  := '{}';
begin
  if uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  select p.tz, p.corpus_size, p.daily_new_limit into prof from public.profiles p where p.id = uid;
  if not found then
    raise exception 'profile not found' using errcode = '42501';
  end if;
  if use_tags then
    select f.pos_values, f.gender_values, f.topic_ids, f.grammar_ids
      into g_pos, g_gender, g_topic, g_grammar
      from public.tag_filter_groups(p_tag_ids) f;
  end if;
  day_start := public.local_day_start(t_now, prof.tz);
  day_end   := public.local_day_end(t_now, prof.tz);

  select greatest(0, prof.daily_new_limit - count(*))::int into new_left
    from public.user_word_progress u
   where u.user_id = uid and u.source = 'review' and u.first_reviewed_at >= day_start;
  win  := greatest(new_left * 3, 30);
  seed := uid::text || ':' || day_start::text || ':';

  return query
  with words as (
    select v.id, v.freq_rank
    from public.vocabulary v
    where v.status = 'active'
      and (prof.corpus_size is null or v.freq_rank <= prof.corpus_size)
      and (not use_tags or (
            (cardinality(g_pos) = 0 or v.pos = any(g_pos))
        and (cardinality(g_gender) = 0 or v.article = any(g_gender))
        and (cardinality(g_topic) = 0 or exists (
              select 1 from public.tag_assignments a
              where a.vocab_id = v.id and a.tag_id = any(g_topic) and a.status in ('auto', 'verified')))
        and (cardinality(g_grammar) = 0 or exists (
              select 1 from public.tag_assignments a
              where a.vocab_id = v.id and a.tag_id = any(g_grammar) and a.status in ('auto', 'verified')))))
  ), prog as (
    select u.vocab_id, u.due, u.state
    from public.user_word_progress u
    join words w on w.id = u.vocab_id
    where u.user_id = uid
  ), cand as (
    select w.id
    from words w
    where new_left > 0
      and not exists (select 1 from public.user_word_progress u where u.user_id = uid and u.vocab_id = w.id)
    order by w.freq_rank nulls last, w.id
    limit win
  ), q as (
    select p.vocab_id, case when p.due < day_start then 'overdue' else 'due' end as kind,
           p.due, p.state, 1 as grp, extract(epoch from p.due)::double precision as ord, '' as tie
    from prog p where p.state = 2 and p.due < day_end
    union all
    select p.vocab_id, 'learning', p.due, p.state, 2, extract(epoch from p.due)::double precision, ''
    from prog p where p.state in (1, 3) and p.due <= t_now + interval '20 minutes'
    union all
    select n.id, 'new', null::timestamptz, 0::smallint, 3, 0::double precision, n.h
    from (
      select c.id, md5(seed || c.id::text) as h
      from cand c
      order by 2, c.id
      limit new_left
    ) n
  )
  select q.vocab_id, q.kind, q.due, q.state from q order by q.grp, q.ord, q.tie, q.vocab_id limit lim;
end;
$$;

revoke execute on function public.get_daily_queue(int[], int) from public, anon;
grant  execute on function public.get_daily_queue(int[], int) to authenticated, service_role;

create or replace function public.get_list_queue(p_list_id bigint, p_limit int default 100)
returns table (vocab_id int, kind text, due timestamptz, state smallint)
language plpgsql
stable
security definer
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
  win       int;
  seed      text;
begin
  if uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if not public.user_list_visible(p_list_id) then
    raise exception 'list not found' using errcode = '42501';
  end if;
  select p.tz, p.daily_new_limit into prof from public.profiles p where p.id = uid;
  if not found then
    raise exception 'profile not found' using errcode = '42501';
  end if;
  day_start := public.local_day_start(t_now, prof.tz);
  day_end   := public.local_day_end(t_now, prof.tz);

  select greatest(0, prof.daily_new_limit - count(*))::int into new_left
    from public.user_word_progress u
   where u.user_id = uid and u.source = 'review' and u.first_reviewed_at >= day_start;
  win  := greatest(new_left * 3, 30);
  seed := uid::text || ':' || day_start::text || ':';

  return query
  with words as (
    select v.id, v.freq_rank
    from public.user_list_items i
    join public.vocabulary v on v.id = i.vocab_id and v.status = 'active'
    where i.list_id = p_list_id
  ), prog as (
    select u.vocab_id, u.due, u.state
    from public.user_word_progress u
    join words w on w.id = u.vocab_id
    where u.user_id = uid
  ), cand as (
    select w.id
    from words w
    where new_left > 0
      and not exists (select 1 from public.user_word_progress u where u.user_id = uid and u.vocab_id = w.id)
    order by w.freq_rank nulls last, w.id
    limit win
  ), q as (
    select p.vocab_id, case when p.due < day_start then 'overdue' else 'due' end as kind,
           p.due, p.state, 1 as grp, extract(epoch from p.due)::double precision as ord, '' as tie
    from prog p where p.state = 2 and p.due < day_end
    union all
    select p.vocab_id, 'learning', p.due, p.state, 2, extract(epoch from p.due)::double precision, ''
    from prog p where p.state in (1, 3) and p.due <= t_now + interval '20 minutes'
    union all
    select n.id, 'new', null::timestamptz, 0::smallint, 3, 0::double precision, n.h
    from (
      select c.id, md5(seed || c.id::text) as h
      from cand c
      order by 2, c.id
      limit new_left
    ) n
  )
  select q.vocab_id, q.kind, q.due, q.state from q order by q.grp, q.ord, q.tie, q.vocab_id limit lim;
end;
$$;
revoke execute on function public.get_list_queue(bigint, int) from public, anon;
grant  execute on function public.get_list_queue(bigint, int) to authenticated, service_role;
