-- Test for session 8: tags, tag assignments, classification import, admin tag RPCs,
-- get_daily_queue tag filter (SCHEMA §2.9–2.11, §3, §4; ROADMAP row 8).
--
-- Run as `postgres`: `supabase db query --remote --yes -f supabase/tests/tags.sql`
-- (or paste into the Dashboard SQL Editor → Run → confirm the warning).
-- Two throw-away users (ADM admin, USR regular) and throw-away tags (slugs zz-…). The whole
-- test runs inside a subtransaction that is always rolled back at the end: no user, tag,
-- assignment or (append-only) log row stays behind. Real words are only borrowed inside
-- that subtransaction.
-- Success = "tags: PASS". A failed check raises "FAIL n: …".

create or replace function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
end;
$$;

do $$
declare
  adm     uuid := gen_random_uuid();
  usr     uuid := gen_random_uuid();
  tag     text := left(replace(gen_random_uuid()::text, '-', ''), 8);
  v1      int;
  v2      int;
  v1_pos  text;
  v1_art  text;
  ta      int;  -- test topic A
  tb      int;  -- test subtopic B (under A)
  tc      int;  -- test topic C
  td      int;  -- test topic D (delete / reassign)
  t_pos   int;
  j       jsonb;
  r       record;
  n       int;
  n2      int;
  ts      timestamptz;
  checks  int := 0;
  calls   text[] := array[
    'select public.admin_classification_import(''[]''::jsonb, ''x'')',
    'select public.admin_tag_stats()',
    'select public.admin_tag_save(''{"slug":"zz-x","type":"topic","name_de":"x","name_uk":"x","name_en":"x"}''::jsonb)',
    'select public.admin_tag_delete(1)',
    'select public.admin_tag_assign(array[1], array[1])',
    'select public.admin_tag_review(''[]''::jsonb)',
    'select public.admin_tag_words()',
    'select public.admin_tag_mark_pending(array[1])',
    'select public.admin_classification_log_list()',
    'select public.classification_import(''[]''::jsonb, ''x'')'];
  c       text;
begin
  select v.id, v.pos, v.article into v1, v1_pos, v1_art from public.vocabulary v
   where v.status = 'active' and v.pos = 'Substantiv' and v.article is not null order by v.id limit 1;
  select v.id into v2 from public.vocabulary v where v.status = 'active' and v.id <> v1 order by v.id limit 1;
  if v1 is null or v2 is null then raise exception 'FAIL 0: need two active words'; end if;

  begin -- everything below is rolled back at the end (errcode DW999)
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
    select x, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
           'tagtest-' || tag || '-' || k || '@example.invalid', '{}'::jsonb, now(), now()
      from unnest(array[adm, usr], array['adm', 'usr']) as u(x, k);
    update public.profiles set display_name = 'tagtest-' || tag || '-adm', role = 'admin' where id = adm;
    update public.profiles set display_name = 'tagtest-' || tag || '-usr', corpus_size = null, daily_new_limit = 50 where id = usr;

    insert into public.tags (slug, type, name_de, name_uk, name_en) values ('zz-a-' || tag, 'topic', 'A', 'A', 'A') returning id into ta;
    insert into public.tags (slug, type, name_de, name_uk, name_en, parent_id) values ('zz-b-' || tag, 'subtopic', 'B', 'B', 'B', ta) returning id into tb;
    insert into public.tags (slug, type, name_de, name_uk, name_en) values ('zz-c-' || tag, 'topic', 'C', 'C', 'C') returning id into tc;
    insert into public.tags (slug, type, name_de, name_uk, name_en) values ('zz-d-' || tag, 'topic', 'D', 'D', 'D') returning id into td;
    select id into t_pos from public.tags where type = 'pos' and rule_value = v1_pos;
    -- Start the two borrowed words from a clean slate (real assignments come back with the rollback).
    delete from public.tag_assignments where vocab_id in (v1, v2);

    -- 1. Seed taxonomy is there; anon reads tags but cannot write or read the log. ---------
    select count(*) into n from public.tags where type in ('topic', 'subtopic') and slug not like 'zz-%';
    if n < 43 then raise exception 'FAIL 1: only % seeded topics/subtopics', n; end if;
    select count(*) into n from public.tags where type = 'pos';
    select count(*) into n2 from public.tags where type = 'gender';
    if n <> 12 or n2 <> 3 then raise exception 'FAIL 1b: pos % gender %', n, n2; end if;
    if not exists (select 1 from public.tag_parents tp join public.tags c on c.id = tp.tag_id join public.tags p on p.id = tp.parent_id
                   where c.slug = 'software' and p.slug = 'it') then
      raise exception 'FAIL 1c: software is not also under IT';
    end if;
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    perform set_config('request.jwt.claim.sub', '', true);
    set local role anon;
    select count(*) into n from public.tags;
    if n < 58 then raise exception 'FAIL 1d: anon sees % tags', n; end if;
    perform count(*) from public.tag_parents;
    perform count(*) from public.vocab_tags where vocab_id = v1;
    begin
      insert into public.tags (slug, type, name_de, name_uk, name_en) values ('zz-anon', 'topic', 'x', 'x', 'x');
      raise exception 'FAIL 1e: anon inserted a tag';
    exception when insufficient_privilege then null;
    end;
    begin
      perform count(*) from public.classification_log;
      raise exception 'FAIL 1f: anon read classification_log';
    exception when insufficient_privilege then null;
    end;
    foreach c in array calls loop
      begin
        execute c;
        raise exception 'FAIL 1g: anon ran %', c;
      exception when insufficient_privilege then null;
      end;
    end loop;
    reset role;
    checks := checks + 1;

    -- 2. Regular user: every admin RPC and the internal import → 42501; no direct writes. ---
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
      insert into public.tags (slug, type, name_de, name_uk, name_en) values ('zz-usr-' || tag, 'topic', 'x', 'x', 'x');
      raise exception 'FAIL 2b: user inserted a tag';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.tag_assignments (vocab_id, tag_id, source, status) values (v1, ta, 'admin', 'verified');
      raise exception 'FAIL 2c: user assigned a tag';
    exception when insufficient_privilege then null;
    end;
    update public.tags set name_uk = 'hacked' where id = ta;
    get diagnostics n = row_count;
    delete from public.tags where id = tc;
    get diagnostics n2 = row_count;
    if n <> 0 or n2 <> 0 then raise exception 'FAIL 2d: user changed tags (% / %)', n, n2; end if;
    select count(*) into n from public.classification_log;
    if n <> 0 then raise exception 'FAIL 2e: user sees % log rows', n; end if;
    reset role;
    checks := checks + 1;

    -- 3. POS and gender are derived, never assignable. --------------------------------------
    if not exists (select 1 from public.vocab_tags where vocab_id = v1 and tag_id = t_pos and source = 'rule' and status = 'verified') then
      raise exception 'FAIL 3: no derived POS tag';
    end if;
    if not exists (select 1 from public.vocab_tags vt join public.tags t on t.id = vt.tag_id
                   where vt.vocab_id = v1 and t.type = 'gender' and t.rule_value = v1_art) then
      raise exception 'FAIL 3b: no derived gender tag';
    end if;
    begin
      insert into public.tag_assignments (vocab_id, tag_id, source, status) values (v1, t_pos, 'admin', 'verified');
      raise exception 'FAIL 3c: POS tag assigned manually';
    exception when invalid_parameter_value then null;
    end;
    checks := checks + 1;

    -- 4. Import: confidence < 0.7 → needs_review; word marked classified; idempotent. ---------
    update public.vocabulary set needs_classification = true where id in (v1, v2);
    j := public.classification_import(jsonb_build_array(
           jsonb_build_object('vocab_id', v1, 'tags', jsonb_build_array('zz-a-' || tag, 'zz-b-' || tag, 'zz-nope'),
                              'confidence', 0.9, 'tag_confidence', jsonb_build_object('zz-b-' || tag, 0.5)),
           jsonb_build_object('vocab_id', 2147483000, 'tags', '[]'::jsonb, 'confidence', 1)),
         'zz_test_1', 'test-model');
    if (j ->> 'added')::int <> 2 or (j ->> 'unknown_tags')::int <> 1 or (j ->> 'skipped_words')::int <> 1
       or (j ->> 'marked_classified')::int <> 1 then
      raise exception 'FAIL 4: %', j;
    end if;
    select status into r from public.tag_assignments where vocab_id = v1 and tag_id = ta;
    if r.status <> 'auto' then raise exception 'FAIL 4b: A is %', r.status; end if;
    select status into r from public.tag_assignments where vocab_id = v1 and tag_id = tb;
    if r.status <> 'needs_review' then raise exception 'FAIL 4c: B is %', r.status; end if;
    if (select needs_classification from public.vocabulary where id = v1) then raise exception 'FAIL 4d: still pending'; end if;
    select count(*) into n from public.classification_log where vocab_id = v1 and batch_id = 'zz_test_1' and action = 'add' and model = 'test-model';
    if n <> 2 then raise exception 'FAIL 4e: % add log rows', n; end if;
    j := public.classification_import(jsonb_build_array(
           jsonb_build_object('vocab_id', v1, 'tags', jsonb_build_array('zz-a-' || tag, 'zz-b-' || tag),
                              'confidence', 0.9, 'tag_confidence', jsonb_build_object('zz-b-' || tag, 0.5))),
         'zz_test_1', 'test-model');
    select count(*) into n2 from public.classification_log where vocab_id = v1 and tag_id in (ta, tb, tc, td);
    if (j ->> 'unchanged')::int <> 2 or (j ->> 'added')::int + (j ->> 'updated')::int + (j ->> 'removed')::int <> 0 or n2 <> 2 then
      raise exception 'FAIL 4f: re-import changed something % (log %)', j, n2;
    end if;
    j := public.classification_import(jsonb_build_array(jsonb_build_object('vocab_id', v1, 'tags', jsonb_build_array('zz-c-' || tag), 'confidence', 0.95)),
         'zz_test_dry', null, true);
    if (j ->> 'added')::int <> 1 or exists (select 1 from public.tag_assignments where vocab_id = v1 and tag_id = tc) then
      raise exception 'FAIL 4g: dry run wrote %', j;
    end if;
    checks := checks + 1;

    -- 5. learners see auto/verified only; the map and the view follow RLS. --------------------
    perform pg_temp.as_user(usr);
    set local role authenticated;
    select count(*) into n from public.vocab_tag_map() m where m.tag_id = ta and v1 = any(m.vocab_ids);
    select count(*) into n2 from public.vocab_tag_map() m where m.tag_id = tb;
    if n <> 1 or n2 <> 0 then raise exception 'FAIL 5: map A % B %', n, n2; end if;
    reset role;
    checks := checks + 1;

    -- 6. Admin accepts B; later imports never overwrite or remove a verified tag. ------------
    perform pg_temp.as_user(adm);
    set local role authenticated;
    j := public.admin_tag_review(jsonb_build_array(jsonb_build_object('vocab_id', v1, 'tag_id', tb, 'action', 'accept')));
    if (j ->> 'accepted')::int <> 1 then raise exception 'FAIL 6: %', j; end if;
    reset role;
    if not exists (select 1 from public.classification_log where vocab_id = v1 and tag_id = tb and action = 'accept' and actor_id = adm) then
      raise exception 'FAIL 6b: accept not logged';
    end if;
    -- B missing from the rows → stays; A updated.
    j := public.classification_import(jsonb_build_array(jsonb_build_object('vocab_id', v1, 'tags', jsonb_build_array('zz-a-' || tag), 'confidence', 0.8)), 'zz_test_2');
    if (j ->> 'updated')::int <> 1 or (j ->> 'removed')::int <> 0 then raise exception 'FAIL 6c: %', j; end if;
    -- B with a low confidence → kept verified, unchanged; A no longer wanted → removed.
    j := public.classification_import(jsonb_build_array(jsonb_build_object('vocab_id', v1, 'tags', jsonb_build_array('zz-b-' || tag), 'confidence', 0.3)), 'zz_test_3');
    if (j ->> 'kept_verified')::int <> 1 or (j ->> 'removed')::int <> 1 then raise exception 'FAIL 6d: %', j; end if;
    select * into r from public.tag_assignments where vocab_id = v1 and tag_id = tb;
    if r.status <> 'verified' or r.batch_id <> 'zz_test_1' or r.confidence <> 0.5 then
      raise exception 'FAIL 6e: verified tag was overwritten (% % %)', r.status, r.batch_id, r.confidence;
    end if;
    if exists (select 1 from public.tag_assignments where vocab_id = v1 and tag_id = ta) then raise exception 'FAIL 6f: A not removed'; end if;
    checks := checks + 1;

    -- 7. Rejected tags are never re-added; admin tags are never touched by imports. ----------
    j := public.classification_import(jsonb_build_array(jsonb_build_object('vocab_id', v1, 'tags', jsonb_build_array('zz-b-' || tag, 'zz-c-' || tag), 'confidence', 0.9)), 'zz_test_4');
    perform pg_temp.as_user(adm);
    set local role authenticated;
    j := public.admin_tag_review(jsonb_build_array(jsonb_build_object('vocab_id', v1, 'tag_id', tc, 'action', 'reject')));
    if (j ->> 'rejected')::int <> 1 then raise exception 'FAIL 7: %', j; end if;
    j := public.admin_tag_assign(array[v2], array[td]);
    if (j ->> 'changed')::int <> 1 then raise exception 'FAIL 7b: %', j; end if;
    begin
      perform public.admin_tag_assign(array[v2], array[t_pos]);
      raise exception 'FAIL 7c: admin assigned a POS tag';
    exception when invalid_parameter_value then null;
    end;
    reset role;
    j := public.classification_import(jsonb_build_array(
           jsonb_build_object('vocab_id', v1, 'tags', jsonb_build_array('zz-b-' || tag, 'zz-c-' || tag), 'confidence', 0.9),
           jsonb_build_object('vocab_id', v2, 'tags', '[]'::jsonb, 'confidence', 0.9)), 'zz_test_5');
    if (j ->> 'skipped_rejected')::int <> 1 or (j ->> 'removed')::int <> 0
       or exists (select 1 from public.tag_assignments where vocab_id = v1 and tag_id = tc)
       or not exists (select 1 from public.tag_assignments where vocab_id = v2 and tag_id = td and source = 'admin' and status = 'verified') then
      raise exception 'FAIL 7d: %', j;
    end if;
    checks := checks + 1;

    -- 8. get_daily_queue with a tag filter: only matching words; unknown tag → 22023. ---------
    j := public.classification_import(jsonb_build_array(jsonb_build_object('vocab_id', v1, 'tags', jsonb_build_array('zz-b-' || tag, 'zz-a-' || tag), 'confidence', 0.9)), 'zz_test_6');
    perform pg_temp.as_user(usr);
    set local role authenticated;
    select count(*), count(*) filter (where q.vocab_id = v1) into n, n2 from public.get_daily_queue(array[ta]) q;
    if n <> 1 or n2 <> 1 then raise exception 'FAIL 8: topic A queue % / %', n, n2; end if;
    -- A has subtopic B: filtering by A includes words tagged only with B (descendants).
    select count(*) into n from public.get_daily_queue(array[ta, t_pos]) q;   -- AND across groups
    if n <> 1 then raise exception 'FAIL 8b: topic+pos %', n; end if;
    select count(*) into n from public.get_daily_queue(array[td]) q;          -- v2 only
    select count(*) into n2 from public.get_daily_queue(array[td, ta]) q;     -- OR within the topic group
    if n <> 1 or n2 <> 2 then raise exception 'FAIL 8c: % / %', n, n2; end if;
    select count(*) into n from public.get_daily_queue(array[]::int[]) q;     -- empty = no filter
    if n < 2 then raise exception 'FAIL 8d: empty filter %', n; end if;
    begin
      perform * from public.get_daily_queue(array[2147483000]);
      raise exception 'FAIL 8e: unknown tag accepted';
    exception when invalid_parameter_value then null;
    end;
    reset role;
    checks := checks + 1;

    -- 9. Taxonomy CRUD: cycles refused, delete rules, reassignment. ----------------------------
    perform pg_temp.as_user(adm);
    set local role authenticated;
    n := public.admin_tag_save(jsonb_build_object('slug', 'zz-e-' || tag, 'type', 'subtopic', 'name_de', 'E', 'name_uk', 'Е',
                                                   'name_en', 'E', 'parent_id', tb, 'extra_parents', jsonb_build_array(tc)));
    if not exists (select 1 from public.tag_parents where tag_id = n and parent_id = tc) then raise exception 'FAIL 9: extra parent'; end if;
    if not (n = any(public.tag_descendants(array[ta]))) or not (n = any(public.tag_descendants(array[tc]))) then
      raise exception 'FAIL 9b: descendants';
    end if;
    begin
      perform public.admin_tag_save(jsonb_build_object('id', tb, 'type', 'subtopic', 'parent_id', n));
      raise exception 'FAIL 9c: cycle accepted';
    exception when invalid_parameter_value then null;
    end;
    begin
      perform public.admin_tag_save(jsonb_build_object('slug', 'zz-pos-' || tag, 'type', 'pos', 'name_de', 'x', 'name_uk', 'x', 'name_en', 'x'));
      raise exception 'FAIL 9d: pos tag created';
    exception when invalid_parameter_value then null;
    end;
    begin
      perform public.admin_tag_delete(ta);
      raise exception 'FAIL 9e: tag with subtopics deleted';
    exception when sqlstate 'DW004' then null;
    end;
    begin
      perform public.admin_tag_delete(td);
      raise exception 'FAIL 9f: used tag deleted';
    exception when sqlstate 'DW003' then null;
    end;
    j := public.admin_tag_delete(td, tc);
    if (j ->> 'moved')::int <> 1 or exists (select 1 from public.tags where id = td)
       or not exists (select 1 from public.tag_assignments where vocab_id = v2 and tag_id = tc) then
      raise exception 'FAIL 9g: %', j;
    end if;
    begin
      perform public.admin_tag_delete(t_pos);
      raise exception 'FAIL 9h: pos tag deleted';
    exception when invalid_parameter_value then null;
    end;
    reset role;
    checks := checks + 1;

    -- 10. classification_log is append-only, also for postgres. --------------------------------
    begin
      update public.classification_log set action = 'remove' where vocab_id = v1 and action = 'add';
      raise exception 'FAIL 10: log updated';
    exception when insufficient_privilege then null;
    end;
    begin
      delete from public.classification_log where vocab_id = v1;
      raise exception 'FAIL 10b: log deleted';
    exception when insufficient_privilege then null;
    end;
    checks := checks + 1;

    -- 11. needs_classification trigger; flag-only changes keep updated_at. ---------------------
    update public.vocabulary set needs_classification = false where id = v1;
    select updated_at into ts from public.vocabulary where id = v1;
    perform pg_sleep(0.01);
    update public.vocabulary set needs_classification = true where id = v1;
    if (select updated_at from public.vocabulary where id = v1) <> ts then raise exception 'FAIL 11: flag moved updated_at'; end if;
    update public.vocabulary set needs_classification = false where id = v1;
    update public.vocabulary set uk = uk || ' (test)' where id = v1;
    if not (select needs_classification from public.vocabulary where id = v1) then raise exception 'FAIL 11b: uk change not pending'; end if;
    checks := checks + 1;

    -- 12. Admin lists and stats. -----------------------------------------------------------------
    perform pg_temp.as_user(adm);
    set local role authenticated;
    j := public.admin_tag_words('tag', tb, null, 10, 0);
    if (j ->> 'total')::int <> 1 or (j -> 'rows' -> 0 ->> 'id')::int <> v1 then raise exception 'FAIL 12: %', j; end if;
    j := public.admin_tag_stats();
    if (j ->> 'words')::int < 2 or (j ->> 'classified')::int + (j ->> 'pending')::int <> (j ->> 'words')::int
       or jsonb_array_length(j -> 'tags') < 58 then
      raise exception 'FAIL 12b: %', j - 'tags';
    end if;
    j := public.admin_classification_log_list(v1, null, 5, 0);
    if (j ->> 'total')::int < 5 or jsonb_array_length(j -> 'rows') <> 5 then raise exception 'FAIL 12c: %', j ->> 'total'; end if;
    n := public.admin_tag_mark_pending(array[v2]);
    if not (select needs_classification from public.vocabulary where id = v2) then raise exception 'FAIL 12d: not pending'; end if;
    reset role;
    checks := checks + 1;

    raise exception using errcode = 'DW999', message = 'rollback';
  exception when sqlstate 'DW999' then null;
  end;

  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  select count(*) into n from auth.users where id in (adm, usr);
  if n <> 0 then raise exception 'FAIL cleanup: test users left'; end if;
  select count(*) into n from public.tags where slug like 'zz-%-' || tag;
  if n <> 0 then raise exception 'FAIL cleanup: test tags left'; end if;
  select count(*) into n from public.classification_log where batch_id like 'zz_test_%';
  if n <> 0 then raise exception 'FAIL cleanup: log rows left'; end if;
  if checks <> 12 then raise exception 'FAIL: only % checks ran', checks; end if;
  raise notice 'tags: % checks passed', checks;
end
$$;

select 'tags: PASS' as result;
