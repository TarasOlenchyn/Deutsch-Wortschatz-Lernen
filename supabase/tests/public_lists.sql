-- Test for session 13: public word lists and the «Усі слова» default corpus, migration
-- 20261219170000_public_lists.sql.
--
-- Run as `postgres` after the migration: `supabase db query --remote --yes -f supabase/tests/public_lists.sql`
-- (or paste into the Dashboard SQL Editor → Run → confirm the warning).
-- Three throw-away users: A (owner), B (another user), M (admin). Everything runs inside a
-- subtransaction that is always rolled back: no user, list, item or audit row stays behind.
-- Real words are only referenced. Success = "public_lists: PASS". A failure raises "FAIL n: …".

create or replace function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
end;
$$;

create or replace function pg_temp.as_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

do $$
declare
  ua     uuid := gen_random_uuid();
  ub     uuid := gen_random_uuid();
  um     uuid := gen_random_uuid();
  tag    text := left(replace(gen_random_uuid()::text, '-', ''), 8);
  lname  text;
  v1     int;
  v2     int;
  la     bigint;
  lp     bigint;   -- A's private list
  lc     bigint;   -- B's copy
  j      jsonb;
  n      int;
  checks int := 0;
begin
  lname := 'PLtest ' || tag;
  select v.id into v1 from public.vocabulary v where v.status = 'active' order by v.freq_rank nulls last, v.id limit 1;
  select v.id into v2 from public.vocabulary v where v.status = 'active' order by v.freq_rank nulls last, v.id offset 1 limit 1;
  if v1 is null or v2 is null then raise exception 'FAIL 0: need two active words'; end if;

  begin -- everything below is rolled back at the end (errcode DW999)
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
    select x, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
           'pltest-' || tag || '-' || k || '@example.invalid', jsonb_build_object('display_name', 'PL ' || k), now(), now()
      from unnest(array[ua, ub, um], array['a', 'b', 'm']) as u(x, k);
    update public.profiles set role = 'admin' where id = um;

    -- 1. New accounts get «Усі слова» (corpus_size NULL). --------------------------------------
    select count(*) into n from public.profiles where id in (ua, ub, um) and corpus_size is null;
    if n <> 3 then raise exception 'FAIL 1: % of 3 new profiles have corpus_size NULL', n; end if;
    checks := checks + 1;

    -- 2. A creates a list; it is private until published; publishing needs words. ---------------
    perform pg_temp.as_user(ua);
    set local role authenticated;
    insert into public.user_lists (name) values (lname) returning id into la;
    insert into public.user_lists (name) values (lname || ' private') returning id into lp;
    insert into public.user_list_items (list_id, vocab_id) values (lp, v1);
    begin
      perform public.set_list_public(la, true);
      raise exception 'FAIL 2: empty list published';
    exception when sqlstate '22023' then null;
    end;
    insert into public.user_list_items (list_id, vocab_id) values (la, v1), (la, v2);
    begin
      update public.user_lists set is_public = true where id = la;
      raise exception 'FAIL 2b: is_public written directly';
    exception when insufficient_privilege then null;
    end;
    j := public.set_list_public(la, true);
    if not (j ->> 'is_public')::boolean or j ->> 'published_at' is null then raise exception 'FAIL 2c: %', j; end if;
    reset role;
    checks := checks + 1;

    -- 3. B cannot publish A's list; anon and B see it through the RPCs, not the tables. --------
    perform pg_temp.as_user(ub);
    set local role authenticated;
    begin
      perform public.set_list_public(lp, true);
      raise exception 'FAIL 3: B published A''s list';
    exception when insufficient_privilege then null;
    end;
    select count(*) into n from public.user_lists where id = la;
    if n <> 0 then raise exception 'FAIL 3b: B reads A''s list from the table'; end if;
    j := public.public_lists(lname, 50, 0);
    if (j ->> 'total')::int <> 1 or j #>> '{rows,0,author}' <> 'PL a' or (j #>> '{rows,0,words}')::int <> 2
       or (j #>> '{rows,0,own}')::boolean or j #> '{rows,0}' ? 'hidden_reason' then
      raise exception 'FAIL 3c: public_lists for B: %', j;
    end if;
    j := public.public_list(la);
    if jsonb_array_length(j -> 'words') <> 2 or (j ->> 'own')::boolean or j ? 'user_id' then raise exception 'FAIL 3d: %', j; end if;
    begin
      perform public.public_list(lp);
      raise exception 'FAIL 3e: B opened A''s private list';
    exception when insufficient_privilege then null;
    end;
    select count(*) into n from public.get_list_queue(la, 100) q where q.kind = 'new';
    if n <> 2 then raise exception 'FAIL 3f: B''s queue of the public list has % new words', n; end if;
    begin
      perform public.get_list_queue(lp, 10);
      raise exception 'FAIL 3g: B read the queue of A''s private list';
    exception when insufficient_privilege then null;
    end;
    reset role;

    perform pg_temp.as_anon();
    set local role anon;
    j := public.public_lists(lname, 50, 0);
    if (j ->> 'total')::int <> 1 then raise exception 'FAIL 3h: anon sees % lists', j ->> 'total'; end if;
    j := public.public_list(la);
    if jsonb_array_length(j -> 'words') <> 2 then raise exception 'FAIL 3i: anon list %', j; end if;
    begin
      perform public.copy_list(la);
      raise exception 'FAIL 3j: anon copied';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.get_list_queue(la, 10);
      raise exception 'FAIL 3k: anon ran get_list_queue';
    exception when insufficient_privilege then null;
    end;
    begin
      perform 1 from public.user_lists limit 1;
      raise exception 'FAIL 3l: anon reads user_lists';
    exception when insufficient_privilege then null;
    end;
    reset role;
    checks := checks + 1;

    -- 4. B copies the list: a new own list with the same words; A's list is unchanged. ---------
    perform pg_temp.as_user(ub);
    set local role authenticated;
    lc := public.copy_list(la);
    select count(*) into n from public.user_list_items where list_id = lc;
    if n <> 2 or (select name from public.user_lists where id = lc) <> lname or (select is_public from public.user_lists where id = lc) then
      raise exception 'FAIL 4: copy has % items', n;
    end if;
    -- A copy is the copier's own list (owner-only RLS): B can rename it, A cannot see it.
    update public.user_lists set name = lname || ' (B)' where id = lc;
    begin
      perform public.copy_list(lp);
      raise exception 'FAIL 4b: B copied A''s private list';
    exception when insufficient_privilege then null;
    end;
    reset role;
    if (select user_id from public.user_lists where id = lc) <> ub then raise exception 'FAIL 4c: copy owner'; end if;
    select count(*) into n from public.user_list_items where list_id = la;
    if n <> 2 then raise exception 'FAIL 4d: source list changed'; end if;
    checks := checks + 1;

    -- 5. Moderation: B cannot hide; the admin hides with a reason; the list leaves the public ---
    --    section, A sees the reason, cannot republish, and the action is logged.
    perform pg_temp.as_user(ub);
    set local role authenticated;
    begin
      perform public.admin_hide_list(la, true, 'spam');
      raise exception 'FAIL 5: B hid a list';
    exception when insufficient_privilege then null;
    end;
    reset role;
    perform pg_temp.as_user(um);
    set local role authenticated;
    begin
      perform public.admin_hide_list(la, true, '  ');
      raise exception 'FAIL 5b: hidden without a reason';
    exception when sqlstate '22023' then null;
    end;
    perform public.admin_hide_list(la, true, 'test reason');
    j := public.public_lists(lname, 50, 0, true);
    if (j ->> 'total')::int <> 1 or j #>> '{rows,0,hidden_reason}' <> 'test reason' then raise exception 'FAIL 5c: admin hidden view %', j; end if;
    reset role;
    if not exists (select 1 from public.admin_audit_log a where a.actor_id = um and a.target_user_id = ua
                    and a.action = 'hide_list' and (a.details ->> 'list_id')::bigint = la) then
      raise exception 'FAIL 5d: hide not logged';
    end if;
    perform pg_temp.as_user(ub);
    set local role authenticated;
    j := public.public_lists(lname, 50, 0, true);   -- p_hidden is ignored for non-admins
    if (j ->> 'total')::int <> 0 then raise exception 'FAIL 5e: B still sees the hidden list'; end if;
    begin
      perform public.public_list(la);
      raise exception 'FAIL 5f: B opened the hidden list';
    exception when insufficient_privilege then null;
    end;
    reset role;
    perform pg_temp.as_user(ua);
    set local role authenticated;
    j := public.public_list(la);
    if not (j ->> 'hidden')::boolean or j ->> 'hidden_reason' <> 'test reason' then raise exception 'FAIL 5g: owner view %', j; end if;
    perform public.set_list_public(la, false);
    begin
      perform public.set_list_public(la, true);
      raise exception 'FAIL 5h: hidden list republished';
    exception when insufficient_privilege then null;
    end;
    reset role;
    perform pg_temp.as_user(um);
    set local role authenticated;
    perform public.admin_hide_list(la, false);
    reset role;
    perform pg_temp.as_user(ua);
    set local role authenticated;
    perform public.set_list_public(la, true);
    reset role;
    perform pg_temp.as_anon();
    set local role anon;
    j := public.public_lists(lname, 50, 0);
    if (j ->> 'total')::int <> 1 then raise exception 'FAIL 5i: unhidden list not public again'; end if;
    reset role;
    checks := checks + 1;

    -- 6. A deactivated author's lists leave the public section. -----------------------------------
    update public.profiles set status = 'deactivated' where id = ua;
    perform pg_temp.as_anon();
    set local role anon;
    j := public.public_lists(lname, 50, 0);
    if (j ->> 'total')::int <> 0 then raise exception 'FAIL 6: deactivated author''s list still public'; end if;
    reset role;
    checks := checks + 1;

    raise exception using errcode = 'DW999', message = 'rollback';
  exception when sqlstate 'DW999' then null;
  end;

  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  select count(*) into n from auth.users where id in (ua, ub, um);
  if n <> 0 then raise exception 'FAIL cleanup: test users left'; end if;
  if checks <> 6 then raise exception 'FAIL: only % checks ran', checks; end if;
  raise notice 'public_lists: % checks passed', checks;
end
$$;

select 'public_lists: PASS' as result;
