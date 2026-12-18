-- Test for leaderboard() and my_leaderboard_position() (session 6, ADR 0004, SCHEMA §3–4).
--
-- Run as `postgres`: `supabase db query --remote -f supabase/tests/rls_leaderboard.sql`.
-- Four throw-away users with unique names: A visible (points this week and 40 days ago),
-- B hidden, C visible but deactivated, D visible without points. Points are written with
-- award_points() (what apply_review does). Everything is deleted at the end.
-- Success = "rls_leaderboard: PASS".

do $$
declare
  a      uuid := gen_random_uuid();
  b      uuid := gen_random_uuid();
  c      uuid := gen_random_uuid();
  d      uuid := gen_random_uuid();
  tag    text := left(replace(gen_random_uuid()::text, '-', ''), 8);
  na     text := 'lbtest-A-' || tag;
  nb     text := 'lbtest-B-' || tag;
  nc     text := 'lbtest-C-' || tag;
  nd     text := 'lbtest-D-' || tag;
  today  date := (now() at time zone 'Europe/Berlin')::date;
  r      record;
  j      jsonb;
  n      int;
  checks int := 0;
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  select x, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'lbtest-' || x || '@example.invalid', '{}'::jsonb, now(), now()
    from unnest(array[a, b, c, d]) x;
  update public.profiles set display_name = na where id = a;
  update public.profiles set display_name = nb, leaderboard_visible = false where id = b;
  update public.profiles set display_name = nc where id = c;
  update public.profiles set display_name = nd where id = d;

  perform public.award_points(a, 'review',     'review:1:' || today, 30, null, null, today, now());
  perform public.award_points(a, 'daily_goal', 'goal:old',          100, null, null, today - 40, now() - interval '40 days');
  perform public.award_points(b, 'daily_goal', 'goal:' || today,     50, null, null, today, now());
  perform public.award_points(c, 'daily_goal', 'goal:' || today,    500, null, null, today, now());
  update public.profiles set status = 'deactivated' where id = c;

  -- Anonymous ---------------------------------------------------------------------
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;

  -- 1. All time: A with 130; hidden B, deactivated C and point-less D are not listed.
  select * into r from public.leaderboard('all', 100) l where l.display_name = na;
  if not found or r.points <> 130 or r.is_me then raise exception 'FAIL 1: A all-time %', r; end if;
  select count(*) into n from public.leaderboard('all', 100) l where l.display_name in (nb, nc, nd);
  if n <> 0 then raise exception 'FAIL 1b: hidden/deactivated/zero user listed'; end if;
  checks := checks + 1;

  -- 2. Only position, name and numbers leave the database: no id, no e-mail.
  select to_jsonb(l) into j from public.leaderboard('all', 100) l where l.display_name = na;
  if (select array_agg(k order by k) from jsonb_object_keys(j) k)
     <> array['active_days', 'display_name', 'is_me', 'learned', 'points', 'pos', 'streak'] then
    raise exception 'FAIL 2: columns %', j;
  end if;
  checks := checks + 1;

  -- 3. Week and month count only points in the period (the 100 from 40 days ago drop out).
  select points into n from public.leaderboard('week', 100) l where l.display_name = na;
  if n is distinct from 30 then raise exception 'FAIL 3: week %', n; end if;
  select points into n from public.leaderboard('month', 100) l where l.display_name = na;
  if n is distinct from 30 then raise exception 'FAIL 3b: month %', n; end if;
  checks := checks + 1;

  -- 4. anon: no own position, no internal rows, no ledger; bad period rejected.
  begin
    perform public.my_leaderboard_position('week');
    raise exception 'FAIL 4: anon got a position';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.leaderboard_rows('all', null);
    raise exception 'FAIL 4b: anon called leaderboard_rows';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.points_ledger;
    raise exception 'FAIL 4c: anon read points_ledger';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.leaderboard('year', 10);
    raise exception 'FAIL 4d: bad period accepted';
  exception when invalid_parameter_value then null;
  end;
  checks := checks + 1;

  -- As A ----------------------------------------------------------------------------
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', a, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', a::text, true);
  set local role authenticated;

  -- 5. A's row is marked as own; the position RPC agrees with the board.
  select * into r from public.leaderboard('all', 100) l where l.is_me;
  if not found or r.display_name <> na then raise exception 'FAIL 5: is_me %', r; end if;
  select pos into n from public.my_leaderboard_position('all');
  if n is distinct from r.pos then raise exception 'FAIL 5b: position % vs board %', n, r.pos; end if;
  -- A sees only own ledger rows.
  select count(*) into n from public.points_ledger;
  if n <> 2 then raise exception 'FAIL 5c: A sees % ledger rows', n; end if;
  checks := checks + 1;

  -- As B (hidden) -------------------------------------------------------------------
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', b, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', b::text, true);
  set local role authenticated;

  -- 6. Hidden B is not on the board, not even for B, but gets an own position.
  select count(*) into n from public.leaderboard('week', 100) l where l.display_name = nb or l.is_me;
  if n <> 0 then raise exception 'FAIL 6: hidden user on the board'; end if;
  select * into r from public.my_leaderboard_position('week');
  if not found or r.visible or not r.active or r.points <> 50 or r.display_name <> nb then
    raise exception 'FAIL 6b: own row %', r;
  end if;
  select 1 + count(*) into n from public.leaderboard('week', 100) l where l.points > 50;
  if r.pos is distinct from n then raise exception 'FAIL 6c: pos % expected %', r.pos, n; end if;
  checks := checks + 1;

  -- As C (deactivated) --------------------------------------------------------------
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', c, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', c::text, true);
  set local role authenticated;

  -- 7. Own numbers, but no position.
  select * into r from public.my_leaderboard_position('all');
  if not found or r.active or r.pos is not null or r.points <> 500 then raise exception 'FAIL 7: %', r; end if;
  checks := checks + 1;

  -- As D (no points) ----------------------------------------------------------------
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', d, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', d::text, true);
  set local role authenticated;

  -- 8. Zero points: row with pos NULL; D cannot award itself points.
  select * into r from public.my_leaderboard_position('week');
  if not found or r.pos is not null or r.points <> 0 or not r.visible then raise exception 'FAIL 8: %', r; end if;
  begin
    perform public.award_points(d, 'review', 'forged', 1000, null, null, today, now());
    raise exception 'FAIL 8b: user awarded points';
  exception when insufficient_privilege then null;
  end;
  checks := checks + 1;

  -- Cleanup ------------------------------------------------------------------------
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  delete from auth.users where id in (a, b, c, d);
  select count(*) into n from public.points_ledger where user_id in (a, b, c, d);
  if n <> 0 then raise exception 'FAIL cleanup'; end if;
  raise notice 'rls_leaderboard: % checks passed', checks;
end
$$;

select 'rls_leaderboard: PASS' as result;
