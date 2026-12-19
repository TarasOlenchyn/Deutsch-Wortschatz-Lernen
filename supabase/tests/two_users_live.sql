-- Two real accounts: independent progress, different schedules, no leakage (session 10).
--
-- READ-ONLY. Run as `postgres` after both accounts have rated some words:
--   supabase db query --remote -f supabase/tests/two_users_live.sql
-- The block switches the transaction to read-only first, so it cannot change anything.
--
-- Accounts: U2 = the most recently registered active non-admin account that has
-- reviews; U1 = the active admin with the most reviews (Taras). Everything is checked
-- through the same role and JWT claims PostgREST uses for U2 (a regular user; an admin
-- may read everyone by design, SCHEMA.md §4) and for U1 where only own data matters
-- (get_daily_queue, get_my_stats are scoped by auth.uid(), not by role).
-- Success = "two_users_live: PASS" plus a summary row. "NOT READY …" = a second
-- account with reviews does not exist yet. A failed check raises "FAIL n: …".

create or replace function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
end;
$$;

create temp table if not exists pg_temp.two_users_result (k text, v text);

do $$
declare
  u1 uuid; u2 uuid;
  n1 int; n2 int; h1 int; h2 int;
  shared int; shared_diff int; n int;
  q1 int[]; q2 int[];
  s jsonb;
  checks int := 0;
begin
  perform set_config('transaction_read_only', 'on', true);   -- nothing below can write
  delete from pg_temp.two_users_result;

  select p.id into u2 from public.profiles p
   where p.role = 'user' and p.status = 'active'
     and exists (select 1 from public.review_history h where h.user_id = p.id)
   order by p.created_at desc limit 1;
  select p.id into u1 from public.profiles p
   where p.role = 'admin' and p.status = 'active' and p.id is distinct from u2
   order by (select count(*) from public.review_history h where h.user_id = p.id) desc, p.created_at limit 1;
  if u1 is null or u2 is null then
    insert into pg_temp.two_users_result values ('status', 'NOT READY: need an active admin and a second (non-admin) account with at least one rating');
    return;
  end if;

  select count(*) into n1 from public.user_word_progress where user_id = u1;
  select count(*) into n2 from public.user_word_progress where user_id = u2;
  select count(*) into h1 from public.review_history where user_id = u1;
  select count(*) into h2 from public.review_history where user_id = u2;
  select count(*), count(*) filter (where a.due <> b.due or a.stability <> b.stability or a.reps <> b.reps)
    into shared, shared_diff
    from public.user_word_progress a join public.user_word_progress b using (vocab_id)
   where a.user_id = u1 and b.user_id = u2;

  -- 1. U2 (regular user) sees only own rows in every per-user table. ------------------
  perform pg_temp.as_user(u2);
  set local role authenticated;
  select count(*) into n from public.profiles where id <> u2;
  if n <> 0 then raise exception 'FAIL 1a: U2 sees % other profiles', n; end if;
  select count(*) into n from public.user_word_progress where user_id <> u2;
  if n <> 0 then raise exception 'FAIL 1b: U2 sees % cards of others', n; end if;
  select count(*) into n from public.review_history where user_id <> u2;
  if n <> 0 then raise exception 'FAIL 1c: U2 sees % reviews of others', n; end if;
  select count(*) into n from public.daily_activity where user_id <> u2;
  if n <> 0 then raise exception 'FAIL 1d: U2 sees % daily rows of others', n; end if;
  select count(*) into n from public.user_stats where user_id <> u2;
  if n <> 0 then raise exception 'FAIL 1e: U2 sees % stats rows of others', n; end if;
  select count(*) into n from public.points_ledger where user_id <> u2;
  if n <> 0 then raise exception 'FAIL 1f: U2 sees % ledger rows of others', n; end if;
  select count(*) into n from public.user_word_progress;
  if n <> n2 then raise exception 'FAIL 1g: U2 sees % own cards, database has %', n, n2; end if;
  checks := checks + 1;

  -- 2. U2's statistics are U2's own. --------------------------------------------------
  s := public.get_my_stats(30);
  if (s -> 'overall' ->> 'studied')::int <> n2 then
    raise exception 'FAIL 2: get_my_stats for U2 says % studied, U2 has % cards', s -> 'overall' ->> 'studied', n2;
  end if;
  checks := checks + 1;

  -- 3. U2 cannot call admin RPCs. -----------------------------------------------------
  begin
    perform public.admin_list_users();
    raise exception 'FAIL 3: U2 ran admin_list_users()';
  exception when insufficient_privilege then null;
  end;
  checks := checks + 1;

  select array_agg(vocab_id order by ord) into q2
    from (select vocab_id, row_number() over () ord from public.get_daily_queue(null, 100)) x;
  reset role;

  -- 4. U1's queue and stats come from U1's own cards. --------------------------------
  perform pg_temp.as_user(u1);
  set local role authenticated;
  select array_agg(vocab_id order by ord) into q1
    from (select vocab_id, row_number() over () ord from public.get_daily_queue(null, 100)) x;
  s := public.get_my_stats(30);
  if (s -> 'overall' ->> 'studied')::int <> n1 then
    raise exception 'FAIL 4: get_my_stats for U1 says % studied, U1 has % cards', s -> 'overall' ->> 'studied', n1;
  end if;
  reset role;
  checks := checks + 1;

  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);

  insert into pg_temp.two_users_result values
    ('status', 'two_users_live: PASS (' || checks || ' checks)'),
    ('U1 (admin) cards / reviews', n1 || ' / ' || h1),
    ('U2 (user) cards / reviews', n2 || ' / ' || h2),
    ('words studied by both', shared::text),
    ('… of them with a different schedule (due, stability or reps)', shared_diff::text),
    ('queues identical (first 100)', (coalesce(q1, '{}') = coalesce(q2, '{}'))::text),
    ('U1 queue first 10', coalesce(array_to_string(q1[1:10], ','), '')),
    ('U2 queue first 10', coalesce(array_to_string(q2[1:10], ','), ''));
end
$$;

select k as check, v as result from pg_temp.two_users_result;
