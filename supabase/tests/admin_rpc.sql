-- Test for the session-7 admin RPCs (SCHEMA §2.8, §3, §4; ROADMAP row 7).
--
-- Run as `postgres`: `supabase db query --remote -f supabase/tests/admin_rpc.sql`.
-- Four throw-away users: ADM and ADM2 (admins), USR (regular), VIC (regular, gets
-- points and a card). The whole test runs inside a subtransaction that is always rolled
-- back at the end, so nothing stays behind — not the users and not the (append-only)
-- audit rows the actions write. Real accounts are only read (step 9 demotes the other
-- admins *inside* that subtransaction to prove the last-admin rule; it is never
-- committed, and the admin set is compared before and after).
-- Success = "admin_rpc: PASS". A failed check raises "FAIL n: …".

create or replace function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
end;
$$;

create or replace function pg_temp.card(p_due timestamptz, p_stab float8, p_reps int, p_state int, p_at timestamptz)
returns jsonb language sql as $$
  select jsonb_build_object('due', p_due, 'stability', p_stab, 'difficulty', 5.0, 'elapsed_days', 0,
    'scheduled_days', 0, 'learning_steps', 0, 'reps', p_reps, 'lapses', 0, 'state', p_state, 'last_review', p_at);
$$;

create or replace function pg_temp.meta(p_rid uuid, p_rating int, p_at timestamptz)
returns jsonb language sql as $$
  select jsonb_build_object('client_review_id', p_rid, 'reviewed_at', p_at, 'rating', p_rating, 'answer_mode', 'none');
$$;

do $$
declare
  adm     uuid := gen_random_uuid();
  adm2    uuid := gen_random_uuid();
  usr     uuid := gen_random_uuid();
  vic     uuid := gen_random_uuid();
  tag     text := left(replace(gen_random_uuid()::text, '-', ''), 8);
  today   date := (now() at time zone 'Europe/Berlin')::date;
  t0      timestamptz := now() - interval '2 minutes';
  admins0 uuid[];
  admins1 uuid[];
  v1      int;
  j       jsonb;
  r       record;
  n       int;
  checks  int := 0;
  calls   text[] := array[
    'select public.admin_list_users()',
    'select public.admin_user_detail(''00000000-0000-0000-0000-000000000000'')',
    'select public.admin_set_status(''00000000-0000-0000-0000-000000000000'', ''deactivated'')',
    'select public.admin_set_role(''00000000-0000-0000-0000-000000000000'', ''admin'')',
    'select public.admin_audit_list()',
    'select public.admin_corpus_stats()'];
  c       text;
  forbidden text[] := array['encrypted_password', 'password', 'confirmation_token', 'recovery_token',
                            'email_change_token_new', 'email_change_token_current', 'reauthentication_token',
                            'phone_change_token', 'raw_app_meta_data', 'raw_user_meta_data', 'token'];
begin
  select array_agg(id order by id) into admins0 from public.profiles where role = 'admin' and status = 'active';
  select id into v1 from public.vocabulary where status = 'active' order by freq_rank nulls last, id limit 1;

  begin -- everything below is rolled back at the end (errcode DW999)
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
    select x, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
           'admtest-' || tag || '-' || k || '@example.invalid', '{}'::jsonb, now(), now()
      from unnest(array[adm, adm2, usr, vic], array['adm', 'adm2', 'usr', 'vic']) as u(x, k);
    update public.profiles set display_name = 'admtest-' || tag || '-adm',  role = 'admin' where id = adm;
    update public.profiles set display_name = 'admtest-' || tag || '-adm2', role = 'admin' where id = adm2;
    update public.profiles set display_name = 'admtest-' || tag || '-usr' where id = usr;
    update public.profiles set display_name = 'admtest-' || tag || '-vic', corpus_size = 10000 where id = vic;
    perform public.award_points(vic, 'daily_goal', 'goal:' || today, 40, null, null, today, now());

    -- 1. anon: no admin RPC is executable; the audit table is not readable. --------------
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    perform set_config('request.jwt.claim.sub', '', true);
    set local role anon;
    foreach c in array calls loop
      begin
        execute c;
        raise exception 'FAIL 1: anon ran %', c;
      exception when insufficient_privilege then null;
      end;
    end loop;
    begin
      perform count(*) from public.admin_audit_log;
      raise exception 'FAIL 1b: anon read admin_audit_log';
    exception when insufficient_privilege then null;
    end;
    reset role;
    checks := checks + 1;

    -- 2. Regular user: every admin RPC → 42501; audit log empty for them and not writable. -
    perform pg_temp.as_user(usr);
    set local role authenticated;
    foreach c in array calls loop
      begin
        execute c;
        raise exception 'FAIL 2: user ran %', c;
      exception when insufficient_privilege then null;
      end;
    end loop;
    begin
      insert into public.admin_audit_log (actor_id, target_user_id, action) values (usr, usr, 'set_role');
      raise exception 'FAIL 2b: user wrote admin_audit_log';
    exception when insufficient_privilege then null;
    end;
    begin
      update public.profiles set role = 'admin' where id = usr;
      raise exception 'FAIL 2c: user set own role';
    exception when insufficient_privilege then null;
    end;
    reset role;
    checks := checks + 1;

    -- 3. Admin list: search, filters, paging, sort; no secret auth columns. -----------------
    perform pg_temp.as_user(adm);
    set local role authenticated;
    j := public.admin_list_users(p_search => 'admtest-' || tag, p_sort => 'name', p_dir => 'asc');
    if (j ->> 'total')::int <> 4 or jsonb_array_length(j -> 'rows') <> 4 then raise exception 'FAIL 3: %', j; end if;
    if j -> 'rows' -> 0 ->> 'display_name' <> 'admtest-' || tag || '-adm'
       or j -> 'rows' -> 3 ->> 'display_name' <> 'admtest-' || tag || '-vic' then
      raise exception 'FAIL 3b: sort %', j -> 'rows';
    end if;
    if j -> 'rows' -> 3 ->> 'email' <> 'admtest-' || tag || '-vic@example.invalid' then raise exception 'FAIL 3c: email'; end if;
    if exists (select 1 from jsonb_array_elements(j -> 'rows') e, jsonb_object_keys(e) k where k = any(forbidden)) then
      raise exception 'FAIL 3d: secret column in list';
    end if;
    j := public.admin_list_users(p_search => 'admtest-' || tag, p_limit => 2, p_offset => 2, p_sort => 'name', p_dir => 'asc');
    if (j ->> 'total')::int <> 4 or jsonb_array_length(j -> 'rows') <> 2
       or j -> 'rows' -> 0 ->> 'display_name' <> 'admtest-' || tag || '-usr' then
      raise exception 'FAIL 3e: paging %', j;
    end if;
    j := public.admin_list_users(p_search => 'admtest-' || tag, p_role => 'admin');
    if (j ->> 'total')::int <> 2 then raise exception 'FAIL 3f: role filter %', j ->> 'total'; end if;
    j := public.admin_list_users(p_search => 'admtest-' || tag, p_corpus => '10000');
    if (j ->> 'total')::int <> 1 or j -> 'rows' -> 0 ->> 'id' <> vic::text then raise exception 'FAIL 3g: corpus filter'; end if;
    j := public.admin_list_users(p_search => vic::text);
    if (j ->> 'total')::int <> 1 then raise exception 'FAIL 3h: id search'; end if;
    j := public.admin_list_users(p_search => 'admtest-' || tag, p_activity => 'never', p_from => today, p_to => today);
    if (j ->> 'total')::int <> 4 then raise exception 'FAIL 3i: activity/date filter %', j ->> 'total'; end if;
    j := public.admin_list_users(p_search => 'admtest-' || tag, p_sort => 'points', p_dir => 'desc');
    if j -> 'rows' -> 0 ->> 'id' <> vic::text or (j -> 'rows' -> 0 ->> 'points')::int <> 40
       or (j -> 'rows' -> 0 ->> 'pos_all') is null then
      raise exception 'FAIL 3j: points sort / position %', j -> 'rows' -> 0;
    end if;
    begin
      perform public.admin_list_users(p_sort => 'password');
      raise exception 'FAIL 3k: unknown sort accepted';
    exception when invalid_parameter_value then null;
    end;
    checks := checks + 1;

    -- 4. Admin detail: account + stats; no secret columns; unknown id → P0002. -----------
    j := public.admin_user_detail(vic);
    if j -> 'account' ->> 'email' <> 'admtest-' || tag || '-vic@example.invalid'
       or (j -> 'stats' ->> 'points')::int <> 40 or (j -> 'ranking' -> 'all' ->> 'pos') is null
       or (j -> 'account' ->> 'is_self')::boolean then
      raise exception 'FAIL 4: %', j;
    end if;
    if exists (select 1 from jsonb_object_keys(j -> 'account') k where k = any(forbidden)) then
      raise exception 'FAIL 4b: secret column in detail';
    end if;
    begin
      perform public.admin_user_detail(gen_random_uuid());
      raise exception 'FAIL 4c: unknown user';
    exception when no_data_found then null;
    end;
    checks := checks + 1;

    -- 5. Self-action refused (status and role). ------------------------------------------
    begin
      perform public.admin_set_status(adm, 'deactivated');
      raise exception 'FAIL 5: admin deactivated self';
    exception when sqlstate 'DW001' then null;
    end;
    begin
      perform public.admin_set_role(adm, 'user');
      raise exception 'FAIL 5b: admin demoted self';
    exception when sqlstate 'DW001' then null;
    end;
    checks := checks + 1;

    -- 6. Deactivate VIC: audit row; same value again = no change and no row. -------------
    j := public.admin_set_status(vic, 'deactivated', 'test reason');
    if not (j ->> 'changed')::boolean then raise exception 'FAIL 6: %', j; end if;
    j := public.admin_set_status(vic, 'deactivated');
    if (j ->> 'changed')::boolean then raise exception 'FAIL 6b: second call changed'; end if;
    select count(*) into n from public.admin_audit_log
     where target_user_id = vic and actor_id = adm and action = 'set_status'
       and details ->> 'from' = 'active' and details ->> 'to' = 'deactivated' and details ->> 'reason' = 'test reason';
    if n <> 1 then raise exception 'FAIL 6c: % audit rows', n; end if;
    reset role;
    checks := checks + 1;

    -- 7. Deactivated: apply_review refused; not on the leaderboard; no position. ---------
    begin
      perform public.apply_review(vic, v1, 0, pg_temp.card(t0 + interval '10 minutes', 2.3, 1, 1, t0),
                                  pg_temp.meta(gen_random_uuid(), 3, t0));
      raise exception 'FAIL 7: deactivated user reviewed';
    exception when insufficient_privilege then null;
    end;
    select count(*) into n from public.leaderboard('all', 100) l where l.display_name = 'admtest-' || tag || '-vic';
    if n <> 0 then raise exception 'FAIL 7b: deactivated user on the board'; end if;
    perform pg_temp.as_user(adm);
    set local role authenticated;
    j := public.admin_user_detail(vic);
    if j -> 'account' ->> 'status' <> 'deactivated' or (j -> 'ranking' -> 'all' ->> 'pos') is not null then
      raise exception 'FAIL 7c: %', j -> 'ranking';
    end if;
    -- Reactivated → the same review goes through and the board lists VIC again.
    j := public.admin_set_status(vic, 'active');
    if not (j ->> 'changed')::boolean then raise exception 'FAIL 7d: %', j; end if;
    reset role;
    j := public.apply_review(vic, v1, 0, pg_temp.card(t0 + interval '10 minutes', 2.3, 1, 1, t0),
                             pg_temp.meta(gen_random_uuid(), 3, t0));
    if j ->> 'status' <> 'ok' then raise exception 'FAIL 7e: %', j; end if;
    select count(*) into n from public.leaderboard('all', 100) l where l.display_name = 'admtest-' || tag || '-vic';
    if n <> 1 then raise exception 'FAIL 7f: reactivated user missing'; end if;
    checks := checks + 1;

    -- 8. Grant / revoke admin with audit rows; the new admin can use the RPCs. ----------
    perform pg_temp.as_user(adm);
    set local role authenticated;
    j := public.admin_set_role(usr, 'admin');
    if not (j ->> 'changed')::boolean then raise exception 'FAIL 8: %', j; end if;
    reset role;
    perform pg_temp.as_user(usr);
    set local role authenticated;
    if not public.is_admin() then raise exception 'FAIL 8b: usr not admin'; end if;
    perform public.admin_corpus_stats();
    reset role;
    perform pg_temp.as_user(adm);
    set local role authenticated;
    j := public.admin_set_role(usr, 'user', 'revoke');
    if not (j ->> 'changed')::boolean then raise exception 'FAIL 8c: %', j; end if;
    reset role;
    perform pg_temp.as_user(usr);
    set local role authenticated;
    begin
      perform public.admin_corpus_stats();
      raise exception 'FAIL 8d: revoked admin still has access';
    exception when insufficient_privilege then null;
    end;
    reset role;
    select count(*) into n from public.admin_audit_log where target_user_id = usr and action = 'set_role';
    if n <> 2 then raise exception 'FAIL 8e: % role audit rows', n; end if;
    checks := checks + 1;

    -- 9. Last active admin: cannot be demoted or deactivated by any path. ----------------
    --    Inside this (rolled back) block every other admin is demoted, so ADM2 then ADM
    --    are the only ones left.
    update public.profiles set role = 'user' where role = 'admin' and id not in (adm, adm2);
    perform pg_temp.as_user(adm);
    set local role authenticated;
    j := public.admin_set_status(adm2, 'deactivated');   -- another admin remains: allowed
    if not (j ->> 'changed')::boolean then raise exception 'FAIL 9: %', j; end if;
    begin
      perform public.admin_set_role(adm2, 'user');       -- adm2 is no longer active: allowed too
    exception when others then raise exception 'FAIL 9b: % %', sqlstate, sqlerrm;
    end;
    reset role;
    begin
      update public.profiles set role = 'user' where id = adm;
      raise exception 'FAIL 9c: last admin demoted';
    exception when sqlstate 'DW002' then null;
    end;
    begin
      update public.profiles set status = 'deactivated' where id = adm;
      raise exception 'FAIL 9d: last admin deactivated';
    exception when sqlstate 'DW002' then null;
    end;
    -- Via the RPC: with ADM2 an active admin again, ADM2 may demote ADM (one admin is
    -- left), but the remaining last admin ADM2 cannot demote itself.
    update public.profiles set role = 'admin', status = 'active' where id = adm2;
    perform pg_temp.as_user(adm2);
    set local role authenticated;
    j := public.admin_set_role(adm, 'user');             -- two admins: allowed, ADM2 is the last
    if not (j ->> 'changed')::boolean then raise exception 'FAIL 9e: %', j; end if;
    begin
      perform public.admin_set_role(adm2, 'user');
      raise exception 'FAIL 9f: last admin demoted self';
    exception when sqlstate 'DW001' then null;
    end;
    reset role;
    checks := checks + 1;

    -- 10. Audit log: list RPC, admin-only SELECT, append-only even for postgres. ---------
    perform pg_temp.as_user(adm2);
    set local role authenticated;
    j := public.admin_audit_list(p_target => vic);
    if (j ->> 'total')::int <> 2 or j -> 'rows' -> 0 -> 'details' ->> 'to' <> 'active'
       or j -> 'rows' -> 0 ->> 'actor_name' <> 'admtest-' || tag || '-adm' then
      raise exception 'FAIL 10: %', j;
    end if;
    j := public.admin_audit_list(p_action => 'set_role', p_limit => 1);
    if jsonb_array_length(j -> 'rows') <> 1 or (j ->> 'total')::int < 4 then raise exception 'FAIL 10b: %', j; end if;
    select count(*) into n from public.admin_audit_log where target_user_id in (adm, adm2, usr, vic);
    if n < 7 then raise exception 'FAIL 10c: admin sees % rows', n; end if;
    reset role;
    begin
      update public.admin_audit_log set details = '{}'::jsonb where target_user_id = vic;
      raise exception 'FAIL 10d: audit row updated';
    exception when insufficient_privilege then null;
    end;
    begin
      delete from public.admin_audit_log where target_user_id = vic;
      raise exception 'FAIL 10e: audit row deleted';
    exception when insufficient_privilege then null;
    end;
    -- Deleting an account keeps its audit rows (target set to NULL by the foreign key).
    select count(*) into n from public.admin_audit_log where target_user_id = vic;
    delete from auth.users where id = vic;
    if (select count(*) from public.admin_audit_log
         where target_user_id is null and details ->> 'display_name' = 'admtest-' || tag || '-vic') <> n then
      raise exception 'FAIL 10f: audit rows lost on account deletion';
    end if;
    checks := checks + 1;

    -- 11. Corpus analytics: six corpora (5000 … 20000, all; since 20261219160000) with word counts.
    perform pg_temp.as_user(adm2);
    set local role authenticated;
    j := public.admin_corpus_stats();
    if jsonb_array_length(j -> 'corpora') <> 6 or j -> 'corpora' -> 5 ->> 'corpus' <> 'all'
       or (j -> 'corpora' -> 5 ->> 'words')::int < (j -> 'corpora' -> 0 ->> 'words')::int
       or jsonb_array_length(j -> 'series') <> 30 or (j -> 'users' ->> 'total')::int < 3 then
      raise exception 'FAIL 11: %', j - 'series';
    end if;
    reset role;
    checks := checks + 1;

    raise exception using errcode = 'DW999', message = 'rollback';
  exception when sqlstate 'DW999' then null;
  end;

  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  -- Nothing stayed behind; the real admins are unchanged.
  select array_agg(id order by id) into admins1 from public.profiles where role = 'admin' and status = 'active';
  if admins1 is distinct from admins0 then raise exception 'FAIL cleanup: admin set changed'; end if;
  select count(*) into n from auth.users where id in (adm, adm2, usr, vic);
  if n <> 0 then raise exception 'FAIL cleanup: test users left'; end if;
  select count(*) into n from public.admin_audit_log where details ->> 'display_name' like 'admtest-' || tag || '%';
  if n <> 0 then raise exception 'FAIL cleanup: audit rows left'; end if;
  if checks <> 11 then raise exception 'FAIL: only % checks ran', checks; end if;
  raise notice 'admin_rpc: % checks passed', checks;
end
$$;

select 'admin_rpc: PASS' as result;
