-- Test for the session-6 points (ADR 0004, docs/SCORING.md).
--
-- Run as `postgres`: `supabase db query --remote -f supabase/tests/points_idempotency.sql`
-- (or Dashboard → SQL Editor). One throw-away user with daily_goal 5 and six earlier goal
-- days; reviews go through apply_review() exactly as the Edge Function calls it. Everything
-- is deleted at the end; a failed check raises and rolls the block back.
-- Success = "points_idempotency: PASS". Avoid running it within ~10 minutes after midnight
-- Europe/Berlin (the reviews must fall on one local day).

create or replace function pg_temp.card(p_due timestamptz, p_stab float8, p_reps int, p_state int, p_at timestamptz)
returns jsonb language sql as $$
  select jsonb_build_object('due', p_due, 'stability', p_stab, 'difficulty', 5.0, 'elapsed_days', 1,
    'scheduled_days', 1, 'learning_steps', 0, 'reps', p_reps, 'lapses', 0, 'state', p_state, 'last_review', p_at);
$$;

create or replace function pg_temp.meta(p_rid uuid, p_rating int, p_at timestamptz)
returns jsonb language sql as $$
  select jsonb_build_object('client_review_id', p_rid, 'reviewed_at', p_at, 'rating', p_rating, 'answer_mode', 'none');
$$;

do $$
declare
  a      uuid := gen_random_uuid();
  v      int[];
  t0     timestamptz := now() - interval '10 minutes';
  today  date := ((now() - interval '10 minutes') at time zone 'Europe/Berlin')::date;
  rid1   uuid := gen_random_uuid();
  res    jsonb;
  n      int;
  total  int;
  checks int := 0;
  fc     jsonb;
  fm     jsonb;
begin
  select array_agg(id order by freq_rank, id) into v from (
    select id, freq_rank from public.vocabulary where status = 'active' order by freq_rank nulls last, id limit 5) x;
  if array_length(v, 1) <> 5 then raise exception 'SETUP: need 5 active words'; end if;

  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values (a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'points-a-' || a || '@example.invalid', '{}'::jsonb, now(), now());
  update public.profiles set daily_goal = 5, tz = 'Europe/Berlin' where id = a;

  -- Cards: v1 due review (not learned yet), v2 due review, v3 not due (in 5 days),
  -- v4 none (new word), v5 due and already learned earlier.
  insert into public.user_word_progress (user_id, vocab_id, due, stability, difficulty, reps, state, last_review,
                                         first_reviewed_at, learned_at, source)
  values (a, v[1], t0 - interval '1 day', 15, 5, 5, 2, t0 - interval '16 days', t0 - interval '60 days', null, 'review'),
         (a, v[2], t0 - interval '1 day', 10, 5, 5, 2, t0 - interval '11 days', t0 - interval '60 days', null, 'review'),
         (a, v[3], t0 + interval '5 days', 10, 5, 5, 2, t0 - interval '5 days', t0 - interval '60 days', null, 'review'),
         (a, v[5], t0 - interval '1 day', 30, 5, 5, 2, t0 - interval '31 days', t0 - interval '90 days', t0 - interval '31 days', 'review');
  -- Six earlier goal days in a row → today's goal makes a 7-day streak.
  insert into public.daily_activity (user_id, local_date, reviews, correct, goal_reached)
  select a, today - g, 5, 5, true from generate_series(1, 6) g;
  insert into public.user_stats (user_id) values (a);
  perform public.recompute_streak(a);

  -- 1. Due review, Good, card becomes learned → +2 review, +10 learned.
  --    (due_after in the past, so check 2 can review the same card again today.)
  res := public.apply_review(a, v[1], 5, pg_temp.card(t0 - interval '1 hour', 25, 6, 2, t0), pg_temp.meta(rid1, 3, t0));
  if res ->> 'status' <> 'ok' or (res ->> 'points')::int <> 12 then raise exception 'FAIL 1: %', res; end if;
  checks := checks + 1;

  -- 2. Same client_review_id again (offline replay / double submit) → duplicate, no points.
  res := public.apply_review(a, v[1], 5, pg_temp.card(t0 - interval '1 hour', 25, 6, 2, t0), pg_temp.meta(rid1, 3, t0));
  if res ->> 'status' <> 'duplicate' or res ? 'points' then raise exception 'FAIL 2: %', res; end if;
  select count(*) into n from public.points_ledger where user_id = a;
  if n <> 2 then raise exception 'FAIL 2b: % ledger rows after replay', n; end if;
  checks := checks + 1;

  -- 3. Same card, due again, reviewed a second time the same day → no second review award,
  --    no second learned award.
  res := public.apply_review(a, v[1], 6, pg_temp.card(t0 + interval '30 days', 26, 7, 2, t0 + interval '1 minute'),
                             pg_temp.meta(gen_random_uuid(), 3, t0 + interval '1 minute'));
  if res ->> 'status' <> 'ok' or (res ->> 'points')::int <> 0 then raise exception 'FAIL 3: %', res; end if;
  checks := checks + 1;

  -- 4. Again on a due card → 0.
  res := public.apply_review(a, v[2], 5, pg_temp.card(t0 + interval '10 minutes', 3, 6, 3, t0 + interval '2 minutes'),
                             pg_temp.meta(gen_random_uuid(), 1, t0 + interval '2 minutes'));
  if res ->> 'status' <> 'ok' or (res ->> 'points')::int <> 0 then raise exception 'FAIL 4: %', res; end if;
  checks := checks + 1;

  -- 5. Good on a card that was not due → 0.
  res := public.apply_review(a, v[3], 5, pg_temp.card(t0 + interval '12 days', 12, 6, 2, t0 + interval '3 minutes'),
                             pg_temp.meta(gen_random_uuid(), 3, t0 + interval '3 minutes'));
  if res ->> 'status' <> 'ok' or (res ->> 'points')::int <> 0 then raise exception 'FAIL 5: %', res; end if;
  checks := checks + 1;

  -- 6. A new word (5th rating today = daily goal 5) → no review award, +20 goal, +50 streak.
  res := public.apply_review(a, v[4], 0, pg_temp.card(t0 + interval '14 minutes', 2.3, 1, 1, t0 + interval '4 minutes'),
                             pg_temp.meta(gen_random_uuid(), 3, t0 + interval '4 minutes'));
  if res ->> 'status' <> 'ok' or (res ->> 'points')::int <> 70 then raise exception 'FAIL 6: %', res; end if;
  select count(*) into n from public.points_ledger
   where user_id = a and event_key = 'streak7:' || (today - 6) || ':1' and points = 50;
  if n <> 1 then raise exception 'FAIL 6b: streak7 row missing'; end if;
  checks := checks + 1;

  -- 7. Due review of a word learned before → +2 only (learned once per word, ever); the goal
  --    is not awarded twice.
  res := public.apply_review(a, v[5], 5, pg_temp.card(t0 + interval '60 days', 40, 6, 2, t0 + interval '5 minutes'),
                             pg_temp.meta(gen_random_uuid(), 4, t0 + interval '5 minutes'));
  if res ->> 'status' <> 'ok' or (res ->> 'points')::int <> 2 then raise exception 'FAIL 7: %', res; end if;
  checks := checks + 1;

  -- 8. Ledger and total agree: 2 + 10 + 20 + 50 + 2 = 84 in 5 rows.
  select count(*), sum(points) into n, total from public.points_ledger where user_id = a;
  if n <> 5 or total <> 84 then raise exception 'FAIL 8: % rows, % points', n, total; end if;
  if (select points_total from public.user_stats where user_id = a) <> 84 then raise exception 'FAIL 8b: points_total'; end if;
  checks := checks + 1;

  -- 9. The same event key again → 0 added, total unchanged.
  if public.award_points(a, 'daily_goal', 'goal:' || today, 20, null, null, today, now()) <> 0
     or (select points_total from public.user_stats where user_id = a) <> 84 then
    raise exception 'FAIL 9: event key awarded twice';
  end if;
  checks := checks + 1;

  -- 10. Ledger rows cannot be changed (even by postgres).
  begin
    update public.points_ledger set points = 1000 where user_id = a;
    raise exception 'FAIL 10: ledger update allowed';
  exception when insufficient_privilege then null;
  end;
  checks := checks + 1;

  -- 11. As the user: reads own rows; cannot insert, update or award directly.
  fc := pg_temp.card(now(), 50, 7, 2, now());
  fm := pg_temp.meta(gen_random_uuid(), 4, now());
  perform set_config('request.jwt.claims', jsonb_build_object('sub', a, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  set local role authenticated;
  select count(*) into n from public.points_ledger;
  if n <> 5 then raise exception 'FAIL 11: user sees % rows', n; end if;
  begin
    insert into public.points_ledger (user_id, event_type, event_key, points, local_date, occurred_at)
    values (a, 'review', 'forged:1', 1000, today, now());
    raise exception 'FAIL 11b: user inserted points';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.award_points(a, 'review', 'forged:2', 1000, null, null, today, now());
    raise exception 'FAIL 11c: user called award_points';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.apply_review(a, v[2], 6, fc, fm);
    raise exception 'FAIL 11d: user called apply_review';
  exception when insufficient_privilege then null;
  end;
  checks := checks + 1;
  reset role;

  -- 12. Deactivated account → apply_review refuses, no points.
  update public.profiles set status = 'deactivated' where id = a;
  begin
    perform public.apply_review(a, v[2], 6, pg_temp.card(t0 + interval '1 day', 4, 7, 2, t0 + interval '6 minutes'),
                                pg_temp.meta(gen_random_uuid(), 3, t0 + interval '6 minutes'));
    raise exception 'FAIL 12: deactivated user reviewed';
  exception when insufficient_privilege then null;
  end;
  if (select points_total from public.user_stats where user_id = a) <> 84 then raise exception 'FAIL 12b'; end if;
  checks := checks + 1;

  -- Cleanup ------------------------------------------------------------------
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  delete from auth.users where id = a;
  select count(*) into n from public.points_ledger where user_id = a;
  if n <> 0 then raise exception 'FAIL cleanup'; end if;
  raise notice 'points_idempotency: % checks passed', checks;
end
$$;

select 'points_idempotency: PASS' as result;
