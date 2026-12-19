-- Test for session 12: user-owned word lists ("Мої добірки"), migration
-- 20261219150000_user_lists.sql (SCHEMA §2.12).
--
-- Run as `postgres` after the migration: `supabase db query --remote --yes -f supabase/tests/user_lists.sql`
-- (or paste into the Dashboard SQL Editor → Run → confirm the warning).
-- Two throw-away users (A and B). Everything runs inside a subtransaction that is always
-- rolled back: no user, list or item stays behind. Real words are only referenced.
-- Success = "user_lists: PASS". A failed check raises "FAIL n: …".

create or replace function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
end;
$$;

do $$
declare
  ua     uuid := gen_random_uuid();
  ub     uuid := gen_random_uuid();
  tag    text := left(replace(gen_random_uuid()::text, '-', ''), 8);
  v1     int;
  v2     int;
  v_out  int;   -- an active word outside a 5000 corpus (or any second-tier word)
  v_arch int;   -- a non-active word, if any
  la     bigint;
  lb     bigint;
  n      int;
  checks int := 0;
begin
  select v.id into v1 from public.vocabulary v where v.status = 'active' and v.freq_rank is not null order by v.freq_rank, v.id limit 1;
  select v.id into v2 from public.vocabulary v where v.status = 'active' and v.id <> v1 order by v.freq_rank nulls last, v.id offset 1 limit 1;
  select v.id into v_out from public.vocabulary v where v.status = 'active' and v.freq_rank > 5000 order by v.freq_rank limit 1;
  select v.id into v_arch from public.vocabulary v where v.status <> 'active' order by v.id limit 1;
  if v1 is null or v2 is null or v_out is null then raise exception 'FAIL 0: need active words'; end if;

  begin -- everything below is rolled back at the end (errcode DW999)
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
    select x, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
           'listtest-' || tag || '-' || k || '@example.invalid', '{}'::jsonb, now(), now()
      from unnest(array[ua, ub], array['a', 'b']) as u(x, k);
    update public.profiles set corpus_size = 5000, daily_new_limit = 10 where id in (ua, ub);

    -- 1. anon: no access at all. ------------------------------------------------------------
    set local role anon;
    begin
      perform 1 from public.user_lists limit 1;
      raise exception 'FAIL 1: anon read user_lists';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.get_list_queue(1, 10);
      raise exception 'FAIL 1b: anon ran get_list_queue';
    exception when insufficient_privilege then null;
    end;
    reset role;
    checks := checks + 1;

    -- 2. A creates a list (user_id from auth.uid()), adds words, renames it. -------------------
    perform pg_temp.as_user(ua);
    set local role authenticated;
    insert into public.user_lists (name) values ('Essen') returning id into la;
    if (select user_id from public.user_lists where id = la) <> ua then raise exception 'FAIL 2: owner not set'; end if;
    insert into public.user_list_items (list_id, vocab_id) values (la, v1), (la, v2), (la, v_out);
    insert into public.user_list_items (list_id, vocab_id) values (la, v1) on conflict do nothing;
    select count(*) into n from public.user_list_items where list_id = la;
    if n <> 3 then raise exception 'FAIL 2b: % items', n; end if;
    update public.user_lists set name = 'Essen und Trinken' where id = la;
    if (select name from public.user_lists where id = la) <> 'Essen und Trinken' then raise exception 'FAIL 2c: rename'; end if;
    begin
      update public.user_lists set user_id = ub where id = la;
      raise exception 'FAIL 2d: owner changed';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.user_lists (name) values ('   ');
      raise exception 'FAIL 2e: empty name accepted';
    exception when check_violation then null;
    end;
    if v_arch is not null then
      begin
        insert into public.user_list_items (list_id, vocab_id) values (la, v_arch);
        raise exception 'FAIL 2f: non-active word added';
      exception when insufficient_privilege then null;
      end;
    end if;
    reset role;
    checks := checks + 1;

    -- 3. B sees nothing of A and cannot write into A's list. ----------------------------------
    perform pg_temp.as_user(ub);
    set local role authenticated;
    select count(*) into n from public.user_lists where id = la;
    if n <> 0 then raise exception 'FAIL 3: B sees A''s list'; end if;
    select count(*) into n from public.user_list_items where list_id = la;
    if n <> 0 then raise exception 'FAIL 3b: B sees A''s items'; end if;
    begin
      insert into public.user_list_items (list_id, vocab_id) values (la, v2);
      raise exception 'FAIL 3c: B added to A''s list';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.user_lists (user_id, name) values (ua, 'fake');
      raise exception 'FAIL 3d: B created a list for A';
    exception when insufficient_privilege then null;
    end;
    update public.user_lists set name = 'hacked' where id = la;
    delete from public.user_list_items where list_id = la;
    delete from public.user_lists where id = la;
    begin
      perform public.get_list_queue(la, 10);
      raise exception 'FAIL 3e: B read A''s queue';
    exception when insufficient_privilege then null;
    end;
    reset role;
    select count(*) into n from public.user_list_items where list_id = la;
    if n <> 3 or (select name from public.user_lists where id = la) <> 'Essen und Trinken' then
      raise exception 'FAIL 3f: B changed A''s list (% items)', n;
    end if;
    checks := checks + 1;

    -- 4. Queue: the list's words, also outside the corpus, new words by rank. -----------------
    perform pg_temp.as_user(ua);
    set local role authenticated;
    select count(*) into n from public.get_list_queue(la, 100) q where q.kind = 'new';
    if n <> 3 then raise exception 'FAIL 4: % new words in the list queue', n; end if;
    if not exists (select 1 from public.get_list_queue(la, 100) q where q.vocab_id = v_out) then
      raise exception 'FAIL 4b: out-of-corpus word missing';
    end if;
    -- Session 11b (20261219180200): new words come in a daily shuffled order, not strictly by
    -- rank; a limit of 1 still returns one of the list's words.
    if (select q.vocab_id from public.get_list_queue(la, 1) q) not in (select vocab_id from public.user_list_items where list_id = la) then
      raise exception 'FAIL 4c: limit 1 returned a word outside the list';
    end if;
    reset role;
    update public.profiles set daily_new_limit = 5 where id = ua;
    insert into public.user_word_progress (user_id, vocab_id, due, stability, difficulty, state, first_reviewed_at, source)
    select ua, v.id, now() + interval '3 days', 3, 5, 2, now(), 'review'
      from public.vocabulary v where v.status = 'active' and v.id not in (v1, v2, v_out) order by v.id limit 4;
    perform pg_temp.as_user(ua);
    set local role authenticated;
    select count(*) into n from public.get_list_queue(la, 100) q where q.kind = 'new';
    if n <> 1 then raise exception 'FAIL 4d: daily limit not shared (% new)', n; end if;
    reset role;
    checks := checks + 1;

    -- 5. Delete cascades to the items; the limit of 50 lists holds. ----------------------------
    perform pg_temp.as_user(ua);
    set local role authenticated;
    insert into public.user_lists (name) values ('tmp') returning id into lb;
    insert into public.user_list_items (list_id, vocab_id) values (lb, v1);
    delete from public.user_lists where id = lb;
    reset role;
    if exists (select 1 from public.user_list_items where list_id = lb) then raise exception 'FAIL 5: items left'; end if;
    perform pg_temp.as_user(ua);
    set local role authenticated;
    insert into public.user_lists (name) select 'L' || g from generate_series(1, 49) g; -- 1 + 49 = 50
    begin
      insert into public.user_lists (name) values ('one too many');
      raise exception 'FAIL 5b: 51st list accepted';
    exception when sqlstate '54000' then null;
    end;
    reset role;
    checks := checks + 1;

    raise exception using errcode = 'DW999', message = 'rollback';
  exception when sqlstate 'DW999' then null;
  end;

  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  select count(*) into n from auth.users where id in (ua, ub);
  if n <> 0 then raise exception 'FAIL cleanup: test users left'; end if;
  if checks <> 5 then raise exception 'FAIL: only % checks ran', checks; end if;
  raise notice 'user_lists: % checks passed', checks;
end
$$;

select 'user_lists: PASS' as result;
