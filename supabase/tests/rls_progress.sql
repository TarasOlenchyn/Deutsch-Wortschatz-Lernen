-- RLS test for the learning progress tables (docs/SCHEMA.md §2.3–2.5, §4; session 4).
--
-- Run as the `postgres` role: paste into Dashboard → SQL Editor → Run
-- (confirm the "destructive operation" warning with "Run query"),
-- or `psql "$DB_URL" -f supabase/tests/rls_progress.sql`.
--
-- It creates two throw-away auth users, writes progress for them through
-- apply_review() / apply_migration() exactly as the Edge Functions do (the
-- service role calls them; here postgres does), then impersonates the users
-- through the same role + JWT claims PostgREST uses. At the end the users are
-- deleted again (cascades to their progress). Any failed check raises an
-- exception, so the whole block is rolled back and the error names the check.
-- Success = the final row "rls_progress: PASS" (the NOTICE gives the count).
--
-- The cards passed to apply_review() are fixed sample values in the shape the
-- Edge Function sends (ts-fsrs Card as JSON); the scheduler itself is tested in
-- the browser (tests/index.html).

do $$
declare
  a      uuid := gen_random_uuid();
  b      uuid := gen_random_uuid();
  v1     int;
  v2     int;
  n      int;
  res    jsonb;
  due_a  timestamptz;
  due_b  timestamptz;
  rid_a  uuid := gen_random_uuid();
  checks int := 0;
  t0     timestamptz := now();
begin
  -- Setup (as postgres) -------------------------------------------------------
  select id into v1 from public.vocabulary
   where status = 'active' and freq_rank <= 5000 order by freq_rank, id limit 1;
  select id into v2 from public.vocabulary
   where status = 'active' and id <> v1 order by freq_rank nulls last, id limit 1;
  if v1 is null or v2 is null then raise exception 'SETUP: need two active words in public.vocabulary'; end if;

  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'rls-progress-a-' || a || '@example.invalid', '{}'::jsonb, now(), now()),
    (b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'rls-progress-b-' || b || '@example.invalid', '{}'::jsonb, now(), now());

  -- 1. A rates v1 "Good" and B rates v1 "Again": one word, two users, two dues.
  res := public.apply_review(a, v1, 0,
    jsonb_build_object('due', t0 + interval '10 minutes', 'stability', 2.3065, 'difficulty', 2.1181,
      'elapsed_days', 0, 'scheduled_days', 0, 'learning_steps', 1, 'reps', 1, 'lapses', 0,
      'state', 1, 'last_review', t0),
    jsonb_build_object('client_review_id', rid_a, 'reviewed_at', t0, 'rating', 3,
      'typed_answer', 'test', 'was_correct', true, 'answer_mode', 'typed'));
  if res ->> 'status' <> 'ok' then raise exception 'FAIL 1: apply_review A returned %', res; end if;
  res := public.apply_review(b, v1, 0,
    jsonb_build_object('due', t0 + interval '1 minute', 'stability', 0.212, 'difficulty', 6.4133,
      'elapsed_days', 0, 'scheduled_days', 0, 'learning_steps', 0, 'reps', 1, 'lapses', 0,
      'state', 1, 'last_review', t0),
    jsonb_build_object('client_review_id', gen_random_uuid(), 'reviewed_at', t0, 'rating', 1,
      'typed_answer', null, 'was_correct', false, 'answer_mode', 'none'));
  if res ->> 'status' <> 'ok' then raise exception 'FAIL 1b: apply_review B returned %', res; end if;
  select due into due_a from public.user_word_progress where user_id = a and vocab_id = v1;
  select due into due_b from public.user_word_progress where user_id = b and vocab_id = v1;
  if due_a is null or due_b is null or due_a = due_b then
    raise exception 'FAIL 1c: dues not per user (A %, B %)', due_a, due_b;
  end if;
  checks := checks + 3;

  -- 2. Same client_review_id again = duplicate, nothing written twice.
  res := public.apply_review(a, v1, 0,
    jsonb_build_object('due', t0 + interval '10 minutes', 'stability', 2.3065, 'difficulty', 2.1181,
      'elapsed_days', 0, 'scheduled_days', 0, 'learning_steps', 1, 'reps', 1, 'lapses', 0,
      'state', 1, 'last_review', t0),
    jsonb_build_object('client_review_id', rid_a, 'reviewed_at', t0, 'rating', 3,
      'was_correct', true, 'answer_mode', 'typed'));
  if res ->> 'status' <> 'duplicate' then raise exception 'FAIL 2: replay returned %', res; end if;
  select count(*) into n from public.review_history where user_id = a;
  if n <> 1 then raise exception 'FAIL 2b: A has % history rows, expected 1', n; end if;
  checks := checks + 2;

  -- 3. Stale expected reps (another device moved on) = conflict, nothing written.
  res := public.apply_review(a, v1, 0,
    jsonb_build_object('due', t0 + interval '1 day', 'stability', 3, 'difficulty', 2,
      'elapsed_days', 0, 'scheduled_days', 1, 'learning_steps', 0, 'reps', 1, 'lapses', 0,
      'state', 2, 'last_review', t0),
    jsonb_build_object('client_review_id', gen_random_uuid(), 'reviewed_at', t0, 'rating', 4,
      'answer_mode', 'none'));
  if res ->> 'status' <> 'conflict' then raise exception 'FAIL 3: stale reps returned %', res; end if;
  -- Card reps must be expected + 1; a future review time is rejected.
  res := public.apply_review(a, v2, 0,
    jsonb_build_object('due', t0, 'stability', 1, 'difficulty', 5, 'elapsed_days', 0, 'scheduled_days', 0,
      'learning_steps', 0, 'reps', 5, 'lapses', 0, 'state', 1, 'last_review', t0),
    jsonb_build_object('client_review_id', gen_random_uuid(), 'reviewed_at', t0, 'rating', 3, 'answer_mode', 'none'));
  if res ->> 'status' <> 'invalid' then raise exception 'FAIL 3b: wrong reps returned %', res; end if;
  res := public.apply_review(a, v2, 0,
    jsonb_build_object('due', t0, 'stability', 1, 'difficulty', 5, 'elapsed_days', 0, 'scheduled_days', 0,
      'learning_steps', 0, 'reps', 1, 'lapses', 0, 'state', 1, 'last_review', t0),
    jsonb_build_object('client_review_id', gen_random_uuid(), 'reviewed_at', t0 + interval '1 hour',
      'rating', 3, 'answer_mode', 'none'));
  if res ->> 'status' <> 'invalid' then raise exception 'FAIL 3c: future review returned %', res; end if;
  checks := checks + 3;

  -- 4. Summaries are maintained by the server.
  select reviews into n from public.daily_activity where user_id = a;
  if n is distinct from 1 then raise exception 'FAIL 4: daily_activity.reviews = %', n; end if;
  select reviews_total into n from public.user_stats where user_id = a;
  if n is distinct from 1 then raise exception 'FAIL 4b: user_stats.reviews_total = %', n; end if;
  select again into n from public.daily_activity where user_id = b;
  if n is distinct from 1 then raise exception 'FAIL 4c: B daily_activity.again = %', n; end if;
  checks := checks + 3;

  -- 5. review_history is append-only, even for postgres.
  begin
    update public.review_history set rating = 4 where user_id = a;
    raise exception 'FAIL 5: review_history updated';
  exception when insufficient_privilege then null;
  end;
  checks := checks + 1;

  -- 6. apply_migration: once per account, existing cards are kept.
  res := public.apply_migration(a, jsonb_build_array(
    jsonb_build_object('vocab_id', v1, 'due', t0 + interval '5 days', 'stability', 5, 'difficulty', 6,
      'elapsed_days', 0, 'scheduled_days', 5, 'learning_steps', 0, 'reps', 3, 'lapses', 0, 'state', 2,
      'last_review', t0 - interval '1 day', 'first_reviewed_at', t0 - interval '10 days'),
    jsonb_build_object('vocab_id', v2, 'due', t0 + interval '5 days', 'stability', 5, 'difficulty', 6,
      'elapsed_days', 0, 'scheduled_days', 5, 'learning_steps', 0, 'reps', 3, 'lapses', 0, 'state', 2,
      'last_review', t0 - interval '1 day', 'first_reviewed_at', t0 - interval '10 days')));
  if res ->> 'status' <> 'ok' or (res ->> 'imported')::int <> 1 or (res ->> 'existing')::int <> 1 then
    raise exception 'FAIL 6: apply_migration returned %', res;
  end if;
  select due into due_b from public.user_word_progress where user_id = a and vocab_id = v1;
  if due_b <> due_a then raise exception 'FAIL 6b: migration overwrote a reviewed card'; end if;
  select count(*) into n from public.profiles where id = a and local_migrated_at is not null;
  if n <> 1 then raise exception 'FAIL 6c: local_migrated_at not set'; end if;
  res := public.apply_migration(a, '[]'::jsonb);
  if res ->> 'status' <> 'already' then raise exception 'FAIL 6d: second migration returned %', res; end if;
  checks := checks + 4;

  -- Act as user A -------------------------------------------------------------
  perform set_config('request.jwt.claims', jsonb_build_object('sub', a, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  set local role authenticated;

  -- 7. A reads only own rows in all four tables.
  select count(*) into n from public.user_word_progress;
  if n <> 2 then raise exception 'FAIL 7: A sees % progress rows, expected 2', n; end if;
  select count(*) into n from public.user_word_progress where user_id = b;
  if n <> 0 then raise exception 'FAIL 7b: A reads B progress'; end if;
  select count(*) into n from public.review_history where user_id <> a;
  if n <> 0 then raise exception 'FAIL 7c: A reads foreign history'; end if;
  select count(*) into n from public.daily_activity where user_id <> a;
  if n <> 0 then raise exception 'FAIL 7d: A reads foreign daily_activity'; end if;
  select count(*) into n from public.user_stats where user_id <> a;
  if n <> 0 then raise exception 'FAIL 7e: A reads foreign user_stats'; end if;
  checks := checks + 5;

  -- 8. A cannot write any progress table directly (no grants).
  begin
    insert into public.user_word_progress (user_id, vocab_id, due, stability, difficulty, state, first_reviewed_at)
    values (a, v2, now(), 100, 1, 2, now());
    raise exception 'FAIL 8: A inserted progress';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.user_word_progress set stability = 999, due = now() + interval '10 years' where user_id = a;
    raise exception 'FAIL 8b: A updated own progress';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.user_word_progress where user_id = a;
    raise exception 'FAIL 8c: A deleted own progress';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.review_history (user_id, vocab_id, client_review_id, reviewed_at, local_date, rating,
      state_before, state_after, due_after, elapsed_days, scheduled_days, was_due, answer_mode)
    values (a, v1, gen_random_uuid(), now(), current_date, 4, 0, 2, now(), 0, 0, false, 'none');
    raise exception 'FAIL 8d: A inserted history';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.review_history where user_id = a;
    raise exception 'FAIL 8e: A deleted history';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.daily_activity set reviews = 1000 where user_id = a;
    raise exception 'FAIL 8f: A updated daily_activity';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.daily_activity (user_id, local_date, reviews) values (a, current_date + 1, 500);
    raise exception 'FAIL 8g: A inserted daily_activity';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.user_stats set points_total = 1000000, streak_current = 365 where user_id = a;
    raise exception 'FAIL 8h: A updated user_stats';
  exception when insufficient_privilege then null;
  end;
  checks := checks + 8;

  -- 9. A cannot call the write RPCs (service role only).
  begin
    perform public.apply_review(a, v2, 0, '{}'::jsonb, '{}'::jsonb);
    raise exception 'FAIL 9: A executed apply_review';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.apply_migration(a, '[]'::jsonb);
    raise exception 'FAIL 9b: A executed apply_migration';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.recompute_streak(a);
    raise exception 'FAIL 9c: A executed recompute_streak';
  exception when insufficient_privilege then null;
  end;
  checks := checks + 3;

  -- 10. get_daily_queue: own cards only, new words within the daily limit.
  select count(*) into n from public.get_daily_queue();
  if n = 0 then raise exception 'FAIL 10: empty queue for A'; end if;
  select count(*) into n from public.get_daily_queue() q where q.kind = 'new' and q.vocab_id in (v1, v2);
  if n <> 0 then raise exception 'FAIL 10b: started word offered as new'; end if;
  select count(*) into n from public.get_daily_queue() q where q.kind = 'new';
  if n > 10 then raise exception 'FAIL 10c: % new words, daily limit is 10', n; end if;
  checks := checks + 3;

  -- 10d (session 11b, 20261219180400): p_more = the next portion even after today's limit,
  -- never more than one portion, never a started word.
  select count(*) into n from public.get_daily_queue(null, 100, true) q where q.kind = 'new';
  if n < 1 or n > 10 then raise exception 'FAIL 10d: % new words with p_more', n; end if;
  select count(*) into n from public.get_daily_queue(null, 100, true) q where q.kind = 'new' and q.vocab_id in (v1, v2);
  if n <> 0 then raise exception 'FAIL 10e: started word offered as new with p_more'; end if;
  checks := checks + 2;

  -- 11. get_corpus_counts sees A's started word in the top-5000 corpus.
  select studied into n from public.get_corpus_counts() c where c.corpus_size = 5000;
  if n is distinct from 2 and n is distinct from 1 then
    raise exception 'FAIL 11: corpus 5000 studied = %', n;
  end if;
  checks := checks + 1;

  -- Anonymous ----------------------------------------------------------------
  reset role;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;

  -- 12. anon reads none of the progress tables and has no queue.
  begin
    select count(*) into n from public.user_word_progress;
    raise exception 'FAIL 12: anon read user_word_progress';
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from public.review_history;
    raise exception 'FAIL 12b: anon read review_history';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.get_daily_queue();
    raise exception 'FAIL 12c: anon got a daily queue';
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from public.get_corpus_counts();
  if n <> 6 then raise exception 'FAIL 12d: anon corpus counts returned % rows', n; end if;  -- 5k 7k 10k 15k 20k all
  checks := checks + 4;

  -- Deactivated user B ---------------------------------------------------------
  reset role;
  update public.profiles set status = 'deactivated' where id = b;

  -- 13. A deactivated account cannot submit reviews or import progress.
  begin
    perform public.apply_review(b, v2, 0,
      jsonb_build_object('due', t0, 'stability', 1, 'difficulty', 5, 'elapsed_days', 0, 'scheduled_days', 0,
        'learning_steps', 0, 'reps', 1, 'lapses', 0, 'state', 1, 'last_review', t0),
      jsonb_build_object('client_review_id', gen_random_uuid(), 'reviewed_at', t0, 'rating', 3, 'answer_mode', 'none'));
    raise exception 'FAIL 13: deactivated B submitted a review';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.apply_migration(b, '[]'::jsonb);
    raise exception 'FAIL 13b: deactivated B imported progress';
  exception when insufficient_privilege then null;
  end;
  checks := checks + 2;

  -- Cleanup ------------------------------------------------------------------
  delete from auth.users where id in (a, b);   -- cascades to profiles and all progress rows
  select count(*) into n from public.user_word_progress where user_id in (a, b);
  if n <> 0 then raise exception 'FAIL cleanup: progress not cascaded'; end if;
  select count(*) into n from public.review_history where user_id in (a, b);
  if n <> 0 then raise exception 'FAIL cleanup: history not cascaded'; end if;

  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  raise notice 'rls_progress: % checks passed', checks;
end
$$;

select 'rls_progress: PASS' as result;
