-- Test for get_my_stats() and the word history read (session 5, docs/SCHEMA.md §3–5).
--
-- Run as `postgres`: Dashboard → SQL Editor → Run (confirm "Run query"), or
-- `supabase db query --remote -f supabase/tests/rls_my_stats.sql`.
-- Two throw-away users; A gets one Good review via apply_review() (as the Edge
-- Function would), B gets nothing. Everything is deleted at the end; a failed
-- check raises and rolls the whole block back. Success = "rls_my_stats: PASS".

do $$
declare
  a      uuid := gen_random_uuid();
  b      uuid := gen_random_uuid();
  v1     int;
  res    jsonb;
  st     jsonb;
  n      int;
  checks int := 0;
  t0     timestamptz := now();
begin
  select id into v1 from public.vocabulary
   where status = 'active' and freq_rank <= 5000 order by freq_rank, id limit 1;
  if v1 is null then raise exception 'SETUP: need an active word with freq_rank <= 5000'; end if;

  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'rls-stats-a-' || a || '@example.invalid', '{}'::jsonb, now(), now()),
    (b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'rls-stats-b-' || b || '@example.invalid', '{}'::jsonb, now(), now());

  res := public.apply_review(a, v1, 0,
    jsonb_build_object('due', t0 + interval '10 minutes', 'stability', 2.3065, 'difficulty', 2.1181,
      'elapsed_days', 0, 'scheduled_days', 0, 'learning_steps', 1, 'reps', 1, 'lapses', 0,
      'state', 1, 'last_review', t0),
    jsonb_build_object('client_review_id', gen_random_uuid(), 'reviewed_at', t0, 'rating', 3,
      'typed_answer', 'test', 'was_correct', true, 'answer_mode', 'typed'));
  if res ->> 'status' <> 'ok' then raise exception 'SETUP: apply_review returned %', res; end if;

  -- As A ----------------------------------------------------------------------
  perform set_config('request.jwt.claims', jsonb_build_object('sub', a, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  set local role authenticated;

  st := public.get_my_stats(30);
  -- 1. Own numbers.
  if (st #>> '{corpus,studied}')::int <> 1 or (st #>> '{corpus,learning}')::int <> 1
     or (st #>> '{overall,studied}')::int <> 1 then
    raise exception 'FAIL 1: counts %', st -> 'corpus';
  end if;
  if (st #>> '{corpus,unstudied}')::int <> (st #>> '{corpus,total}')::int - 1 then
    raise exception 'FAIL 1b: unstudied %', st -> 'corpus';
  end if;
  if (st #>> '{day,reviews}')::int <> 1 or (st #>> '{totals,reviews_total}')::int <> 1 then
    raise exception 'FAIL 1c: today/totals % %', st -> 'day', st -> 'totals';
  end if;
  if (st #>> '{accuracy,all_reviews}')::int <> 1 or (st #>> '{accuracy,all_correct}')::int <> 1
     or (st #>> '{accuracy,typed_correct}')::int <> 1 then
    raise exception 'FAIL 1d: accuracy %', st -> 'accuracy';
  end if;
  if jsonb_array_length(st -> 'series') <> 30 or (st -> 'series' -> 29 ->> 'reviews')::int <> 1 then
    raise exception 'FAIL 1e: series length % / last %', jsonb_array_length(st -> 'series'), st -> 'series' -> 29;
  end if;
  checks := checks + 5;

  -- 2. p_days is clamped to 1..400.
  if jsonb_array_length(public.get_my_stats(5000) -> 'series') <> 400 then raise exception 'FAIL 2: no clamp'; end if;
  if jsonb_array_length(public.get_my_stats(0) -> 'series') <> 1 then raise exception 'FAIL 2b: no clamp'; end if;
  checks := checks + 1;

  -- 3. Word history: A reads own history of the word, typed answer included.
  select count(*) into n from public.review_history where vocab_id = v1 and typed_answer = 'test';
  if n <> 1 then raise exception 'FAIL 3: A history rows %', n; end if;
  checks := checks + 1;

  -- As B ----------------------------------------------------------------------
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', b, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', b::text, true);
  set local role authenticated;

  -- 4. B sees only own (empty) numbers and none of A's history.
  st := public.get_my_stats(30);
  if (st #>> '{overall,studied}')::int <> 0 or (st #>> '{accuracy,all_reviews}')::int <> 0
     or (st #>> '{totals,reviews_total}')::int <> 0 or (st #>> '{day,reviews}')::int <> 0 then
    raise exception 'FAIL 4: B sees foreign numbers %', st;
  end if;
  select count(*) into n from public.review_history where vocab_id = v1;
  if n <> 0 then raise exception 'FAIL 4b: B reads A history'; end if;
  checks := checks + 2;

  -- Anonymous -----------------------------------------------------------------
  reset role;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;

  -- 5. anon gets no stats.
  begin
    perform public.get_my_stats(30);
    raise exception 'FAIL 5: anon got stats';
  exception when insufficient_privilege then null;
  end;
  checks := checks + 1;

  -- Cleanup ------------------------------------------------------------------
  reset role;
  delete from auth.users where id in (a, b);
  select count(*) into n from public.review_history where user_id in (a, b);
  if n <> 0 then raise exception 'FAIL cleanup'; end if;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  raise notice 'rls_my_stats: % checks passed', checks;
end
$$;

select 'rls_my_stats: PASS' as result;
