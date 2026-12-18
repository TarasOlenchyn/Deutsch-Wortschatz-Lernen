-- RLS test for public.vocabulary and its RPCs (docs/SCHEMA.md §4, §5).
--
-- Run as the `postgres` role: paste into Dashboard → SQL Editor → Run
-- (the editor warns about "destructive operations": confirm with "Run query").
--
-- It creates throw-away auth users and test words, impersonates them through the
-- same role + JWT claims PostgREST uses, and undoes everything at the end:
-- vocabulary rows can never be deleted, so all checks run inside an inner block that
-- is rolled back on purpose (only a few sequence numbers are used up, ids are never reused).
-- Any failed check raises "FAIL n: …" and nothing is kept either.
-- Success = the final row "rls_vocabulary: PASS" (the NOTICE gives the count).

do $$
declare
  ok_marker constant text := 'rls_vocabulary: rollback after success';
  checks int := 0;
begin
  begin
    declare
      a      uuid := gen_random_uuid();   -- regular user
      b      uuid := gen_random_uuid();   -- admin
      tag    text := 'rlstest' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
      w_act  int; w_prop_a int; w_rej_a int; w_prop_b int; w_arch int; w_new int;
      n      int;
      n2     int;
      n3     int;
      txt    text;
      ids    int[];
      j      jsonb;
      rec    record;
    begin
      -- Setup (as postgres) -----------------------------------------------------
      insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
      values
        (a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'rls-vocab-a-' || a || '@example.invalid', '{}'::jsonb, now(), now()),
        (b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'rls-vocab-b-' || b || '@example.invalid', '{}'::jsonb, now(), now());
      update public.profiles set role = 'admin' where id = b;

      insert into public.vocabulary (lemma, pos, level, uk, en, status)
      values (tag || '-Straße', 'Substantiv', 'A1', 'вулиця', 'street', 'active') returning id into w_act;
      insert into public.vocabulary (lemma, pos, level, uk, status, created_by)
      values (tag || '-prop-a', 'Verb', 'B1', 'пропозиція А', 'proposed', a) returning id into w_prop_a;
      insert into public.vocabulary (lemma, uk, status, created_by)
      values (tag || '-rej-a', '', 'rejected', a) returning id into w_rej_a;
      insert into public.vocabulary (lemma, uk, status, created_by)
      values (tag || '-prop-b', '', 'proposed', b) returning id into w_prop_b;
      insert into public.vocabulary (lemma, pos, level, uk, status)
      values (tag || '-arch', 'Adverb', 'A2', 'архів', 'archived') returning id into w_arch;

      -- 1. New ids come from the sequence (>= 12241); search_text is folded.
      if w_act < 12241 then raise exception 'FAIL 1: new id % < 12241', w_act; end if;
      select search_text into txt from public.vocabulary where id = w_act;
      if position('strasse' in txt) = 0 or position('вулиця' in txt) = 0 then
        raise exception 'FAIL 1b: search_text not folded (%)', txt;
      end if;
      checks := checks + 2;

      -- 2. An active word needs pos, level and uk.
      begin
        insert into public.vocabulary (lemma, uk, status) values (tag || '-incomplete', '', 'active');
        raise exception 'FAIL 2: incomplete active word accepted';
      exception when check_violation then null;
      end;
      checks := checks + 1;

      -- 3. Delete is blocked even for postgres (archive instead).
      begin
        delete from public.vocabulary where id = w_arch;
        raise exception 'FAIL 3: delete was not blocked';
      exception when insufficient_privilege then null;
      end;
      checks := checks + 1;

      -- 4. Inserts as postgres were audited with source 'import'.
      select count(*) into n from public.vocabulary_audit_log
       where vocab_id in (w_act, w_prop_a, w_rej_a, w_prop_b, w_arch) and action = 'insert' and source = 'import';
      if n <> 5 then raise exception 'FAIL 4: % insert audit rows, expected 5', n; end if;
      checks := checks + 1;

      -- Anonymous ------------------------------------------------------------------
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      perform set_config('request.jwt.claim.sub', '', true);
      set local role anon;

      -- 5. anon sees only active words.
      select count(*) into n from public.vocabulary where lemma like tag || '%';
      if n <> 1 then raise exception 'FAIL 5: anon sees % test words, expected 1', n; end if;
      checks := checks + 1;

      -- 6. anon cannot write.
      begin
        insert into public.vocabulary (lemma, pos, level, uk) values (tag || '-anon', 'Verb', 'A1', 'x');
        raise exception 'FAIL 6: anon inserted';
      exception when insufficient_privilege then null;
      end;
      begin
        update public.vocabulary set uk = 'hacked' where id = w_act;
        raise exception 'FAIL 6b: anon updated';
      exception when insufficient_privilege then null;
      end;
      begin
        delete from public.vocabulary where id = w_act;
        raise exception 'FAIL 6c: anon deleted';
      exception when insufficient_privilege then null;
      end;
      begin
        perform public.propose_word(jsonb_build_object('lemma', tag || '-anon'));
        raise exception 'FAIL 6d: anon proposed a word';
      exception when insufficient_privilege then null;
      end;
      checks := checks + 4;

      -- 7. Delta sync: active rows with data, archived rows without data, no proposals.
      select count(*) filter (where d.id = w_act and d.data ->> 'uk' = 'вулиця'),
             count(*) filter (where d.id = w_arch and d.data is null),
             count(*) filter (where d.id in (w_prop_a, w_rej_a, w_prop_b))
        into n, n2, n3
      from public.vocab_delta(now() - interval '1 minute', 0, 1000) d;
      if n <> 1 or n2 <> 1 or n3 <> 0 then
        raise exception 'FAIL 7: vocab_delta active=% archived=% private=%', n, n2, n3;
      end if;
      select count(*) into n from public.vocab_delta(now() - interval '1 minute', 0, 1000) d where (d.data -> 'search_text') is not null or (d.data -> 'created_by') is not null or (d.data -> 'status') is not null;
      if n <> 0 then raise exception 'FAIL 7b: vocab_delta exposes internal columns'; end if;
      checks := checks + 2;

      -- 8. anon cannot read the audit log or call admin RPCs.
      begin
        select count(*) into n from public.vocabulary_audit_log;
        raise exception 'FAIL 8: anon read the audit log';
      exception when insufficient_privilege then null;
      end;
      begin
        perform public.admin_vocab_stats();
        raise exception 'FAIL 8b: anon called admin_vocab_stats';
      exception when insufficient_privilege then null;
      end;
      checks := checks + 2;

      -- Regular user A ---------------------------------------------------------------
      reset role;
      perform set_config('request.jwt.claims', jsonb_build_object('sub', a, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', a::text, true);
      set local role authenticated;

      -- 9. A sees active + own proposed/rejected, not B's proposal or archived words.
      select count(*) into n from public.vocabulary where lemma like tag || '%';
      if n <> 3 then raise exception 'FAIL 9: A sees % test words, expected 3', n; end if;
      select count(*) into n from public.vocabulary where id in (w_prop_b, w_arch);
      if n <> 0 then raise exception 'FAIL 9b: A sees another user''s proposal or an archived word'; end if;
      checks := checks + 2;

      -- 10. Direct REST writes by A are rejected (same statements PostgREST runs).
      begin
        insert into public.vocabulary (lemma, pos, level, uk) values (tag || '-by-a', 'Verb', 'A1', 'x');
        raise exception 'FAIL 10: A inserted a word';
      exception when insufficient_privilege then null;   -- RLS: new row violates policy
      end;
      update public.vocabulary set uk = 'hacked by A' where id = w_act;
      get diagnostics n = row_count;
      if n <> 0 then raise exception 'FAIL 10b: A updated an active word'; end if;
      update public.vocabulary set uk = 'own edit' where id = w_prop_a;
      get diagnostics n = row_count;
      if n <> 0 then raise exception 'FAIL 10c: A updated own proposal directly'; end if;
      begin
        update public.vocabulary set status = 'active' where id = w_prop_a;
        raise exception 'FAIL 10d: A changed a status';
      exception when insufficient_privilege then null;
      end;
      begin
        delete from public.vocabulary where id = w_act;
        raise exception 'FAIL 10e: A deleted a word';
      exception when insufficient_privilege then null;
      end;
      begin
        insert into public.vocabulary_audit_log (vocab_id, action, source) values (w_act, 'update', 'admin_ui');
        raise exception 'FAIL 10f: A wrote the audit log';
      exception when insufficient_privilege then null;
      end;
      checks := checks + 6;

      -- 11. A cannot read the audit log (RLS: 0 rows) or call any admin RPC.
      select count(*) into n from public.vocabulary_audit_log;
      if n <> 0 then raise exception 'FAIL 11: A reads % audit rows', n; end if;
      begin
        perform public.admin_vocab_save(jsonb_build_object('id', w_act, 'uk', 'hacked'));
        raise exception 'FAIL 11b: A called admin_vocab_save';
      exception when insufficient_privilege then null;
      end;
      begin
        perform public.admin_vocab_set_status(array[w_prop_a], 'active');
        raise exception 'FAIL 11c: A called admin_vocab_set_status';
      exception when insufficient_privilege then null;
      end;
      begin
        perform public.admin_vocab_import(jsonb_build_array(jsonb_build_object('lemma', tag || '-imp')), 'active', false);
        raise exception 'FAIL 11d: A called admin_vocab_import';
      exception when insufficient_privilege then null;
      end;
      begin
        perform public.admin_vocab_import_base(jsonb_build_array(jsonb_build_object('id', 1)), true);
        raise exception 'FAIL 11e: A called admin_vocab_import_base';
      exception when insufficient_privilege then null;
      end;
      begin
        perform count(*) from public.admin_vocab_search(tag);
        raise exception 'FAIL 11f: A called admin_vocab_search';
      exception when insufficient_privilege then null;
      end;
      checks := checks + 6;

      -- 12. A can propose a word: status proposed, created_by A, visible to A only.
      w_new := public.propose_word(jsonb_build_object('lemma', tag || '-vorschlag', 'pos', 'Substantiv',
                                                      'article', 'der', 'uk', 'пропозиція', 'level', 'B1'));
      select count(*) into n from public.vocabulary where id = w_new and status = 'proposed' and created_by = a;
      if n <> 1 then raise exception 'FAIL 12: proposal not visible as proposed/own'; end if;
      checks := checks + 1;

      -- Deactivated A ---------------------------------------------------------------
      reset role;
      update public.profiles set status = 'deactivated' where id = a;
      set local role authenticated;
      -- 13. A deactivated user cannot propose.
      begin
        perform public.propose_word(jsonb_build_object('lemma', tag || '-deact'));
        raise exception 'FAIL 13: deactivated user proposed';
      exception when insufficient_privilege then null;
      end;
      checks := checks + 1;

      -- Admin B --------------------------------------------------------------------
      reset role;
      perform set_config('request.jwt.claims', jsonb_build_object('sub', b, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', b::text, true);
      set local role authenticated;

      -- 14. Admin sees every test word.
      select count(*) into n from public.vocabulary where lemma like tag || '%';
      if n <> 6 then raise exception 'FAIL 14: admin sees % test words, expected 6', n; end if;
      checks := checks + 1;

      -- 15. Admin edit via RPC → audit row (actor B, update, changed_fields {uk}).
      perform public.admin_vocab_save(jsonb_build_object('id', w_act, 'uk', 'вулиця, шлях'));
      select count(*) into n from public.vocabulary_audit_log
       where vocab_id = w_act and actor_id = b and action = 'update' and source = 'admin_ui'
         and changed_fields = array['uk'] and old_row ->> 'uk' = 'вулиця' and new_row ->> 'uk' = 'вулиця, шлях';
      if n <> 1 then raise exception 'FAIL 15: admin edit not audited correctly'; end if;
      checks := checks + 1;

      -- 16. Direct table update by admin is allowed and audited too.
      update public.vocabulary set en = 'street, road' where id = w_act;
      get diagnostics n = row_count;
      if n <> 1 then raise exception 'FAIL 16: admin direct update affected % rows', n; end if;
      select count(*) into n from public.vocabulary_audit_log
       where vocab_id = w_act and actor_id = b and changed_fields = array['en'];
      if n <> 1 then raise exception 'FAIL 16b: admin direct update not audited'; end if;
      checks := checks + 2;

      -- 17. Status transitions: approve, reject, archive; incomplete proposals are skipped.
      ids := public.admin_vocab_set_status(array[w_prop_a, w_prop_b], 'active');
      if ids <> array[w_prop_a] then raise exception 'FAIL 17: approve returned %', ids; end if;
      ids := public.admin_vocab_set_status(array[w_prop_b], 'rejected');
      if ids <> array[w_prop_b] then raise exception 'FAIL 17b: reject returned %', ids; end if;
      ids := public.admin_vocab_set_status(array[w_act], 'archived');
      if ids <> array[w_act] then raise exception 'FAIL 17c: archive returned %', ids; end if;
      select count(*) into n from public.vocabulary_audit_log
       where actor_id = b and ((vocab_id = w_prop_a and action = 'approve')
                            or (vocab_id = w_prop_b and action = 'reject')
                            or (vocab_id = w_act and action = 'archive'));
      if n <> 3 then raise exception 'FAIL 17d: % status audit rows, expected 3', n; end if;
      checks := checks + 4;

      -- 18. Admin cannot delete either.
      begin
        delete from public.vocabulary where id = w_arch;
        raise exception 'FAIL 18: admin deleted a word';
      exception when insufficient_privilege then null;
      end;
      checks := checks + 1;

      -- 19. Import preview: duplicate of an existing word, new word, invalid row.
      j := public.admin_vocab_import(jsonb_build_array(
             jsonb_build_object('lemma', tag || '-prop-a', 'pos', 'Verb'),
             jsonb_build_object('lemma', tag || '-neu', 'pos', 'Adjektiv', 'level', 'A2', 'uk', 'новий'),
             jsonb_build_object('lemma', '')), 'active', true);
      if j -> 0 ->> 'result' <> 'duplicate' or j -> 1 ->> 'result' <> 'new' or j -> 2 ->> 'result' <> 'invalid' then
        raise exception 'FAIL 19: import preview %', j;
      end if;
      select count(*) into n from public.vocabulary where lemma = tag || '-neu';
      if n <> 0 then raise exception 'FAIL 19b: dry run inserted a row'; end if;
      checks := checks + 2;

      -- 20. Base import rejects ids outside 1–12240.
      begin
        perform public.admin_vocab_import_base(jsonb_build_array(jsonb_build_object('id', 99999, 'lemma', 'x')), false);
        raise exception 'FAIL 20: base import accepted id 99999';
      exception when invalid_parameter_value then null;
      end;
      checks := checks + 1;

      -- 21. The admin reads the audit log; search finds the test words.
      select count(*) into n from public.vocabulary_audit_log where vocab_id = w_act;
      if n < 4 then raise exception 'FAIL 21: admin sees % audit rows for the test word', n; end if;
      select count(*) into n from public.admin_vocab_search(tag || '-strasse');
      if n <> 1 then raise exception 'FAIL 21b: admin search (folded ß) found % rows', n; end if;
      checks := checks + 2;

      reset role;
      perform set_config('request.jwt.claims', '', true);
      perform set_config('request.jwt.claim.sub', '', true);
    end;
    raise exception using message = ok_marker;
  exception when raise_exception then
    if sqlerrm <> ok_marker then raise; end if;   -- a FAIL n: … message
  end;
  raise notice 'rls_vocabulary: % checks passed (test data rolled back)', checks;
end
$$;

select 'rls_vocabulary: PASS' as result;
