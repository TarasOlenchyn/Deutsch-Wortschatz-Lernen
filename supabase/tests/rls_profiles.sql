-- RLS test for public.profiles (docs/SCHEMA.md §4, §5).
--
-- Run as the `postgres` role: paste into Dashboard → SQL Editor → Run,
-- or `psql "$DB_URL" -f supabase/tests/rls_profiles.sql`.
--
-- It creates two throw-away auth users, impersonates them through the same
-- role + JWT claims PostgREST uses, and deletes them again at the end.
-- Any failed check raises an exception, so the whole block (test users
-- included) is rolled back and the error names the failed check.
-- Success = the final row "rls_profiles: PASS" (the NOTICE gives the count).

do $$
declare
  a     uuid := gen_random_uuid();
  b     uuid := gen_random_uuid();
  n     int;
  txt   text;
  ok    boolean;
  checks int := 0;
begin
  -- Setup (as postgres) -------------------------------------------------------
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'rls-test-a-' || a || '@example.invalid',
     jsonb_build_object('display_name', 'Tester A', 'leaderboard_visible', 'false', 'role', 'admin'),
     now(), now()),
    (b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'rls-test-b-' || b || '@example.invalid', '{}'::jsonb, now(), now());

  -- 1. Trigger created both profiles with safe defaults (corpus_size NULL = «Усі слова» since 20261219170000); metadata "role" ignored.
  select count(*) into n from public.profiles
   where id in (a, b) and role = 'user' and status = 'active'
     and corpus_size is null and daily_new_limit = 10 and daily_goal = 20 and tz = 'Europe/Berlin';
  if n <> 2 then raise exception 'FAIL 1: trigger defaults (got % rows)', n; end if;
  select display_name into txt from public.profiles where id = a;
  if txt <> 'Tester A' then raise exception 'FAIL 1b: display_name from metadata (got %)', txt; end if;
  select leaderboard_visible into ok from public.profiles where id = a;
  if ok then raise exception 'FAIL 1c: leaderboard_visible from metadata'; end if;
  select display_name into txt from public.profiles where id = b;
  if txt <> left('rls-test-b-' || b::text, 40) then
    raise exception 'FAIL 1d: display_name from email (got %)', txt;
  end if;
  checks := checks + 4;

  -- Act as user A -------------------------------------------------------------
  perform set_config('request.jwt.claims', jsonb_build_object('sub', a, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  set local role authenticated;

  -- 2. A sees only their own row.
  select count(*) into n from public.profiles where id in (a, b);
  if n <> 1 then raise exception 'FAIL 2: A sees % rows, expected 1', n; end if;
  select count(*) into n from public.profiles where id = b;
  if n <> 0 then raise exception 'FAIL 2b: A can read B'; end if;
  checks := checks + 2;

  -- 3. A cannot update B (RLS filters the row: 0 rows affected).
  update public.profiles set display_name = 'hacked by A' where id = b;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 3: A updated B (% rows)', n; end if;
  checks := checks + 1;

  -- 4–6. A cannot set own role / status / local_migrated_at (column grants).
  begin
    update public.profiles set role = 'admin' where id = a;
    raise exception 'FAIL 4: A changed own role';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set status = 'deactivated' where id = a;
    raise exception 'FAIL 5: A changed own status';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set local_migrated_at = now() where id = a;
    raise exception 'FAIL 6: A changed own local_migrated_at';
  exception when insufficient_privilege then null;
  end;
  checks := checks + 3;

  -- 7. A cannot insert or delete profiles.
  begin
    insert into public.profiles (id, display_name) values (gen_random_uuid(), 'x');
    raise exception 'FAIL 7: A inserted a profile';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.profiles where id = b;
    raise exception 'FAIL 7b: A deleted a profile';
  exception when insufficient_privilege then null;
  end;
  checks := checks + 1;

  -- 8. A can update own allowed columns.
  update public.profiles set display_name = 'Tester A2', daily_new_limit = 15, tz = 'Europe/Vienna' where id = a;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL 8: A could not update own row'; end if;
  checks := checks + 1;

  -- 9. Invalid values are rejected by constraints / tz trigger.
  begin
    update public.profiles set daily_new_limit = 51 where id = a;
    raise exception 'FAIL 9: daily_new_limit 51 accepted';
  exception when check_violation then null;
  end;
  begin
    update public.profiles set tz = 'Mars/Olympus' where id = a;
    raise exception 'FAIL 9b: invalid tz accepted';
  exception when invalid_parameter_value then null;
  end;
  checks := checks + 1;

  -- 10. A is not admin.
  if public.is_admin() then raise exception 'FAIL 10: is_admin() true for A'; end if;
  checks := checks + 1;

  -- Anonymous ----------------------------------------------------------------
  reset role;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;

  -- 11. anon cannot read profiles.
  begin
    select count(*) into n from public.profiles;
    raise exception 'FAIL 11: anon read profiles';
  exception when insufficient_privilege then null;
  end;
  checks := checks + 1;

  -- Deactivated user B ---------------------------------------------------------
  reset role;
  update public.profiles set status = 'deactivated' where id = b;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', b, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', b::text, true);
  set local role authenticated;

  -- 12. B can still read own row but not write it.
  select count(*) into n from public.profiles where id = b;
  if n <> 1 then raise exception 'FAIL 12: deactivated B cannot read own row'; end if;
  update public.profiles set display_name = 'B again' where id = b;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 12b: deactivated B updated own row'; end if;
  checks := checks + 1;

  -- Admin A ------------------------------------------------------------------
  reset role;
  update public.profiles set role = 'admin' where id = a;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', a, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  set local role authenticated;

  -- 13. Admin reads all rows, still cannot change role via table update.
  if not public.is_admin() then raise exception 'FAIL 13: is_admin() false for admin A'; end if;
  select count(*) into n from public.profiles where id in (a, b);
  if n <> 2 then raise exception 'FAIL 13b: admin A sees % rows, expected 2', n; end if;
  begin
    update public.profiles set role = 'user' where id = b;
    raise exception 'FAIL 13c: admin changed role by table update';
  exception when insufficient_privilege then null;
  end;
  checks := checks + 1;

  -- Verify B's row was never changed by A (as postgres).
  reset role;
  select display_name into txt from public.profiles where id = b;
  if txt = 'hacked by A' or txt = 'B again' then raise exception 'FAIL 3b: B row was modified'; end if;
  checks := checks + 1;

  -- Cleanup ------------------------------------------------------------------
  delete from auth.users where id in (a, b);   -- cascades to profiles
  select count(*) into n from public.profiles where id in (a, b);
  if n <> 0 then raise exception 'FAIL cleanup: profiles not cascaded'; end if;

  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  raise notice 'rls_profiles: % checks passed', checks;
end
$$;

select 'rls_profiles: PASS' as result;
