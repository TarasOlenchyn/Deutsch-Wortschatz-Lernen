-- Security invariants for the whole public schema (session 10) and the fixes of
-- migration 20261219120000_security_hardening.sql. Check 9: public lists (session 13).
--
-- Run as `postgres`: `supabase db query --remote -f supabase/tests/security.sql`.
-- Checks 1–7 only read the catalog. Check 8 creates two throw-away users inside a
-- subtransaction that is always rolled back, so nothing stays behind.
-- Success = "security: PASS". A failed check raises "FAIL n: …".

create or replace function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
end;
$$;

do $$
declare
  ok_marker constant text := 'security: rollback after success';
  checks int := 0;
  bad    text;
  adm    uuid := gen_random_uuid();
  usr    uuid := gen_random_uuid();
  tag    text := left(replace(gen_random_uuid()::text, '-', ''), 8);
  j      jsonb;
  n      int;
  -- Write privileges signed-in users may hold; RLS policies limit each one to admins
  -- (profiles: own row, safe columns only).
  allowed_auth_writes text[] := array[
    'profiles:UPDATE',
    'user_lists:INSERT', 'user_lists:UPDATE', 'user_lists:DELETE',   -- session 12, owner-only RLS
    'user_list_items:INSERT', 'user_list_items:DELETE',
    'tags:INSERT', 'tags:UPDATE', 'tags:DELETE',
    'tag_parents:INSERT', 'tag_parents:UPDATE', 'tag_parents:DELETE',
    'tag_assignments:INSERT', 'tag_assignments:UPDATE', 'tag_assignments:DELETE',
    'vocabulary:INSERT', 'vocabulary:UPDATE'];
  internal_fns text[] := array['apply_review', 'apply_migration', 'award_points', 'leaderboard_rows',
    'classification_import', 'recompute_streak', 'handle_new_user', 'admin_period_points',
    'vocab_require_admin', 'vocabulary_audit', 'tag_assignments_log',
    'user_list_visible', 'user_lists_limit'];                         -- session 13 / 12
  -- Session 13: the only list RPCs anonymous visitors may call (browse public lists);
  -- everything else about lists needs a signed-in user.
  anon_list_fns  text[] := array['public_lists', 'public_list'];
  auth_list_fns  text[] := array['public_lists', 'public_list', 'set_list_public', 'copy_list',
    'get_list_queue', 'admin_hide_list'];
begin
  -- 1. Every table in public has row level security. ------------------------------------
  select string_agg(c.relname, ', ') into bad
    from pg_class c join pg_namespace s on s.oid = c.relnamespace
   where s.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  if bad is not null then raise exception 'FAIL 1: tables without RLS: %', bad; end if;
  checks := checks + 1;

  -- 2. Every view in public runs with the caller's rights (security_invoker). -----------
  select string_agg(c.relname, ', ') into bad
    from pg_class c join pg_namespace s on s.oid = c.relnamespace
   where s.nspname = 'public' and c.relkind in ('v', 'm')
     and not coalesce(c.reloptions @> array['security_invoker=true'], false);
  if bad is not null then raise exception 'FAIL 2: views without security_invoker: %', bad; end if;
  checks := checks + 1;

  -- 3. Every function in public has a fixed search_path (SECURITY DEFINER or not). ------
  select string_agg(p.proname, ', ') into bad
    from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public'
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%');
  if bad is not null then raise exception 'FAIL 3: functions without fixed search_path: %', bad; end if;
  checks := checks + 1;

  -- 4. anon cannot write anything; authenticated only the expected (RLS-guarded) writes.
  select string_agg(c.relname || ':' || pr, ', ') into bad
    from pg_class c join pg_namespace s on s.oid = c.relnamespace
   cross join unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) pr
   where s.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
     and (has_table_privilege('anon', c.oid, pr)
          or (pr in ('INSERT', 'UPDATE') and has_any_column_privilege('anon', c.oid, pr)));
  if bad is not null then raise exception 'FAIL 4a: anon can write: %', bad; end if;
  select string_agg(c.relname || ':' || pr, ', ') into bad
    from pg_class c join pg_namespace s on s.oid = c.relnamespace
   cross join unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) pr
   where s.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
     and (has_table_privilege('authenticated', c.oid, pr)
          or (pr in ('INSERT', 'UPDATE') and has_any_column_privilege('authenticated', c.oid, pr)))
     and not (c.relname || ':' || pr) = any (allowed_auth_writes);
  if bad is not null then raise exception 'FAIL 4b: unexpected write grants for authenticated: %', bad; end if;
  select string_agg(c.relname, ', ') into bad
    from pg_class c join pg_namespace s on s.oid = c.relnamespace
   where s.nspname = 'public' and c.relkind = 'S'
     and (has_sequence_privilege('anon', c.oid, 'USAGE')
          -- vocabulary_id_seq: admins insert words directly (RLS vocabulary_insert_admin);
          -- a refused insert by anyone else can at most leave a gap in new ids.
          or (has_sequence_privilege('authenticated', c.oid, 'USAGE') and c.relname <> 'vocabulary_id_seq'));
  if bad is not null then raise exception 'FAIL 4c: sequences usable by clients: %', bad; end if;
  checks := checks + 1;

  -- 5. Every foreign key in public has an index whose leading columns are the FK columns.
  select string_agg(con.conrelid::regclass || '.' || con.conname, ', ') into bad
    from pg_constraint con join pg_namespace s on s.oid = con.connamespace
   where s.nspname = 'public' and con.contype = 'f'
     and not exists (
       select 1 from pg_index i
        where i.indrelid = con.conrelid
          and (string_to_array(i.indkey::text, ' ')::int2[])[1:cardinality(con.conkey)] @> con.conkey
          and (string_to_array(i.indkey::text, ' ')::int2[])[1:cardinality(con.conkey)] <@ con.conkey);
  if bad is not null then raise exception 'FAIL 5: foreign keys without covering index: %', bad; end if;
  checks := checks + 1;

  -- 6. Internal functions are not callable through the API; no admin_* RPC is callable by anon.
  select string_agg(p.proname, ', ') into bad
    from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname = any (internal_fns)
     and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  if bad is not null then raise exception 'FAIL 6a: internal functions executable by clients: %', bad; end if;
  select string_agg(p.proname, ', ') into bad
    from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname like 'admin\_%' and p.proname <> 'admin_pos'
     and p.prorettype <> 'trigger'::regtype   -- trigger functions cannot be called directly
     and has_function_privilege('anon', p.oid, 'EXECUTE');
  if bad is not null then raise exception 'FAIL 6b: admin functions executable by anon: %', bad; end if;
  checks := checks + 1;

  -- 7. Every SECURITY DEFINER admin_* RPC callable by signed-in users checks is_admin()
  --    (directly or through vocab_require_admin) in its body.
  select string_agg(p.proname, ', ') into bad
    from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.prosecdef and p.proname like 'admin\_%'
     and has_function_privilege('authenticated', p.oid, 'EXECUTE')
     and p.prosrc not like '%public.is_admin()%' and p.prosrc not like '%public.vocab_require_admin()%';
  if bad is not null then raise exception 'FAIL 7: admin RPCs without an is_admin() check: %', bad; end if;
  checks := checks + 1;

  -- 9. List RPCs (session 13): anon may only browse; signed-in users reach the list RPCs;
  --    every list RPC that reads other users' lists runs as definer with a fixed search_path.
  select string_agg(p.proname, ', ') into bad
    from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname = any (auth_list_fns)
     and has_function_privilege('anon', p.oid, 'EXECUTE') and not p.proname = any (anon_list_fns);
  if bad is not null then raise exception 'FAIL 9a: list RPCs executable by anon: %', bad; end if;
  select count(*) into n
    from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname = any (auth_list_fns) and p.prosecdef
     and has_function_privilege('authenticated', p.oid, 'EXECUTE');
  if n <> cardinality(auth_list_fns) then raise exception 'FAIL 9b: % of % list RPCs are definer + callable by users', n, cardinality(auth_list_fns); end if;
  if has_table_privilege('anon', 'public.user_lists', 'SELECT') or has_table_privilege('anon', 'public.user_list_items', 'SELECT') then
    raise exception 'FAIL 9c: anon can read the list tables';
  end if;
  if has_column_privilege('authenticated', 'public.user_lists', 'is_public', 'UPDATE')
     or has_column_privilege('authenticated', 'public.user_lists', 'hidden_at', 'UPDATE') then
    raise exception 'FAIL 9d: users can write is_public / hidden_at directly';
  end if;
  checks := checks + 1;

  -- 8. Behaviour: the admin_vocab_* RPCs still work for an admin after the revoke of
  --    vocab_require_admin, and refuse a regular user. Rolled back at the end.
  begin
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
    select x, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
           'sectest-' || tag || '-' || k || '@example.invalid', '{}'::jsonb, now(), now()
      from unnest(array[adm, usr], array['adm', 'usr']) as u(x, k);
    update public.profiles set role = 'admin' where id = adm;

    perform pg_temp.as_user(usr);
    set local role authenticated;
    begin
      perform public.vocab_require_admin();
      raise exception 'FAIL 8a: user could call vocab_require_admin()';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.admin_vocab_stats();
      raise exception 'FAIL 8b: user ran admin_vocab_stats()';
    exception when insufficient_privilege then null;
    end;
    reset role;

    perform pg_temp.as_user(adm);
    set local role authenticated;
    select to_jsonb(x) into j from public.admin_vocab_stats() x;
    if j is null then raise exception 'FAIL 8c: admin_vocab_stats() returned nothing for an admin'; end if;
    select count(*) into n from public.admin_vocab_search('haus') limit 1;
    reset role;
    checks := checks + 1;

    raise exception '%', ok_marker;
  exception when raise_exception then
    if sqlerrm <> ok_marker then raise; end if;
  end;

  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  select count(*) into n from auth.users where email like 'sectest-' || tag || '%';
  if n <> 0 then raise exception 'FAIL cleanup: test users left'; end if;
  if checks <> 9 then raise exception 'FAIL: only % checks ran', checks; end if;
  raise notice 'security: % checks passed (test users rolled back)', checks;
end
$$;

select 'security: PASS' as result;
