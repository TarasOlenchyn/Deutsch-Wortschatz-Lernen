-- Session 11: corpus pipeline. Schema part (the data follows in 20261219160100_corpus_20k_data.sql).
-- Design: docs/CORPORA.md §5, docs/adr/0007-dictionary-position.md. Idempotent: safe to run twice.
--
-- 1. Backup of public.vocabulary before anything changes (schema "backup", not exposed by the API).
-- 2. vocabulary.source_rank = the line of the word's entry in DeReWo (the old meaning of freq_rank).
--    freq_rank becomes the gap-free position of an active word in our dictionary, 1…N, ordered by
--    (source_rank, id); recomputed by trigger whenever status or source_rank change. Corpora
--    (freq_rank <= N), the "#N" in the app and the new-card order keep working unchanged and now
--    mean "the N most frequent words of our dictionary".
-- 3. Corpus TOP 20000 (profiles check, get_corpus_counts, admin_list_users, admin_corpus_stats).
-- 4. Admin CSV import is retired (Taras, 2026-12-19): new words come only from the corpus pipeline
--    (tools/corpus/); admins correct, approve, archive. admin_vocab_import is no longer callable.
-- 5. The audit trigger ignores freq_rank (derived from source_rank, which is audited), so a
--    recomputation does not write thousands of audit rows.
-- Nothing here touches user_word_progress or review_history; no vocabulary id changes.

-- 1. Backup -----------------------------------------------------------------------------------

create schema if not exists backup;
revoke all on schema backup from public, anon, authenticated;

do $$
begin
  if to_regclass('backup.vocabulary_20261219') is null then
    create table backup.vocabulary_20261219 as table public.vocabulary;
    comment on table backup.vocabulary_20261219 is 'Copy of public.vocabulary before session 11 (corpus pipeline).';
  end if;
end;
$$;

revoke all on table backup.vocabulary_20261219 from public, anon, authenticated;
alter table backup.vocabulary_20261219 enable row level security;  -- no policies: API roles see nothing

-- 2. source_rank and the dictionary position ---------------------------------------------------

alter table public.vocabulary add column if not exists source_rank int;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'vocabulary_source_rank') then
    alter table public.vocabulary add constraint vocabulary_source_rank check (source_rank > 0);
  end if;
end;
$$;

comment on column public.vocabulary.source_rank is
  'Line of the word''s entry in DeReWo v-ww-bll-320000g-2012-12-31-1.0 (1 = most frequent). Homographs DeReWo does not split share it.';
comment on column public.vocabulary.freq_rank is
  'Derived: position among active words ordered by (source_rank, id), 1…N without gaps. Set by vocab_recompute_positions().';

-- First run only: the old freq_rank was the DeReWo line, keep it as source_rank.
do $$
begin
  if not exists (select 1 from public.vocabulary where source_rank is not null) then
    perform set_config('dwl.audit_source', 'import', true);
    update public.vocabulary set source_rank = freq_rank where freq_rank is not null;
  end if;
end;
$$;

create index if not exists vocabulary_source_rank_idx on public.vocabulary (source_rank, id) where status = 'active';

create or replace function public.vocab_recompute_positions()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
  m int;
begin
  perform set_config('dwl.audit_source', 'import', true);
  update public.vocabulary v set freq_rank = p.pos
  from (select id, (row_number() over (order by source_rank, id))::int as pos
          from public.vocabulary
         where status = 'active' and source_rank is not null) p
  where v.id = p.id and v.freq_rank is distinct from p.pos;
  get diagnostics n = row_count;
  update public.vocabulary set freq_rank = null
  where freq_rank is not null and (status <> 'active' or source_rank is null);
  get diagnostics m = row_count;
  return n + m;
end;
$$;

revoke execute on function public.vocab_recompute_positions() from public, anon, authenticated;
grant  execute on function public.vocab_recompute_positions() to service_role;

-- Statement triggers: one recomputation per statement (bulk approvals, imports), not per row.
create or replace function public.vocabulary_positions_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and not exists (select 1 from new_rows where status = 'active') then
    return null;  -- proposals (propose_word) do not move positions
  end if;
  perform public.vocab_recompute_positions();
  return null;
end;
$$;

revoke execute on function public.vocabulary_positions_trigger() from public, anon, authenticated;

drop trigger if exists vocabulary_positions_ins on public.vocabulary;
create trigger vocabulary_positions_ins
  after insert on public.vocabulary
  referencing new table as new_rows
  for each statement execute function public.vocabulary_positions_trigger();

drop trigger if exists vocabulary_positions_upd on public.vocabulary;
create trigger vocabulary_positions_upd
  after update of status, source_rank on public.vocabulary
  for each statement execute function public.vocabulary_positions_trigger();

-- Admins edit source_rank (column grants); freq_rank stays writable only for older pages,
-- the trigger above overwrites it anyway.
grant insert (source_rank) on table public.vocabulary to authenticated;
grant update (source_rank) on table public.vocabulary to authenticated;

-- 5. Audit trigger without freq_rank (same function as 20261218170000, one key more ignored)
create or replace function public.vocabulary_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  o       jsonb;
  n       jsonb;
  changed text[];
  act     public.audit_action;
  actor   uuid := (select auth.uid());
  src     text;
begin
  src := coalesce(nullif(current_setting('dwl.audit_source', true), ''),
                  case when actor is null then 'import' else 'admin_ui' end);
  if actor is not null and not exists (select 1 from public.profiles where id = actor) then
    actor := null;
  end if;

  if tg_op = 'INSERT' then
    n := to_jsonb(new) - 'search_text';
    insert into public.vocabulary_audit_log (vocab_id, actor_id, action, changed_fields, old_row, new_row, source)
    values (new.id, actor, 'insert', null, null, n, src);
    return new;
  end if;

  o := to_jsonb(old) - 'search_text';
  n := to_jsonb(new) - 'search_text';
  select array_agg(k order by k) into changed
  from jsonb_object_keys(n) k
  where k not in ('updated_at', 'needs_classification', 'freq_rank') and (o -> k) is distinct from (n -> k);
  if changed is null then
    return new; -- nothing but bookkeeping changed
  end if;

  act := case
    when old.status = new.status then 'update'
    when old.status = 'proposed' and new.status = 'active' then 'approve'
    when new.status = 'rejected' then 'reject'
    when new.status = 'archived' then 'archive'
    else 'restore'
  end;
  insert into public.vocabulary_audit_log (vocab_id, actor_id, action, changed_fields, old_row, new_row, source)
  values (new.id, actor, act, changed, o, n, src);
  return new;
end;
$$;

-- Admin edit: rank input goes to source_rank (same function as 20261218170100 otherwise)

create or replace function public.admin_vocab_save(p jsonb)
returns public.vocabulary
language plpgsql
security definer
set search_path = ''
as $$
declare
  r   public.vocabulary;
  vid int := nullif(p ->> 'id', '')::int;
  -- The source rank (DeReWo line) is what an admin edits; freq_rank is the derived position.
  -- 'freq_rank' is still accepted from older admin pages and means the source rank.
  has_src boolean := p ? 'source_rank' or p ? 'freq_rank';
  src int := nullif(coalesce(p ->> 'source_rank', p ->> 'freq_rank'), '')::int;
begin
  perform public.vocab_require_admin();
  perform set_config('dwl.audit_source', 'admin_ui', true);

  if vid is null then
    insert into public.vocabulary (lemma, article, plural, pos, level, importance, uk, en, alt_uk, alt_en, ipa,
                                   praeteritum, perfekt, steigerung, rektion, example_de, example_uk, notes,
                                   source_rank, freq_class, rank_source, unverified_fields, created_by)
    values (p ->> 'lemma', p ->> 'article', p ->> 'plural', p ->> 'pos', (nullif(p ->> 'level', ''))::public.cefr_level,
            (nullif(p ->> 'importance', ''))::smallint, coalesce(p ->> 'uk', ''), p ->> 'en',
            public.vocab_text_array(p -> 'alt_uk'), public.vocab_text_array(p -> 'alt_en'), p ->> 'ipa',
            p ->> 'praeteritum', p ->> 'perfekt', p ->> 'steigerung', p ->> 'rektion',
            p ->> 'example_de', p ->> 'example_uk', p ->> 'notes',
            src, (nullif(p ->> 'freq_class', ''))::smallint,
            case when src is not null
                 then coalesce((nullif(p ->> 'rank_source', ''))::public.rank_source, 'manual') end,
            public.vocab_text_array(p -> 'unverified_fields'), (select auth.uid()))
    returning * into r;
    return r;
  end if;

  update public.vocabulary v set
    lemma       = case when p ? 'lemma'       then p ->> 'lemma' else v.lemma end,
    article     = case when p ? 'article'     then p ->> 'article' else v.article end,
    plural      = case when p ? 'plural'      then p ->> 'plural' else v.plural end,
    pos         = case when p ? 'pos'         then p ->> 'pos' else v.pos end,
    level       = case when p ? 'level'       then (nullif(p ->> 'level', ''))::public.cefr_level else v.level end,
    importance  = case when p ? 'importance'  then (nullif(p ->> 'importance', ''))::smallint else v.importance end,
    uk          = case when p ? 'uk'          then coalesce(p ->> 'uk', '') else v.uk end,
    en          = case when p ? 'en'          then p ->> 'en' else v.en end,
    alt_uk      = case when p ? 'alt_uk'      then public.vocab_text_array(p -> 'alt_uk') else v.alt_uk end,
    alt_en      = case when p ? 'alt_en'      then public.vocab_text_array(p -> 'alt_en') else v.alt_en end,
    ipa         = case when p ? 'ipa'         then p ->> 'ipa' else v.ipa end,
    praeteritum = case when p ? 'praeteritum' then p ->> 'praeteritum' else v.praeteritum end,
    perfekt     = case when p ? 'perfekt'     then p ->> 'perfekt' else v.perfekt end,
    steigerung  = case when p ? 'steigerung'  then p ->> 'steigerung' else v.steigerung end,
    rektion     = case when p ? 'rektion'     then p ->> 'rektion' else v.rektion end,
    example_de  = case when p ? 'example_de'  then p ->> 'example_de' else v.example_de end,
    example_uk  = case when p ? 'example_uk'  then p ->> 'example_uk' else v.example_uk end,
    notes       = case when p ? 'notes'       then p ->> 'notes' else v.notes end,
    source_rank = case when has_src then src else v.source_rank end,
    freq_class  = case when p ? 'freq_class'  then (nullif(p ->> 'freq_class', ''))::smallint else v.freq_class end,
    rank_source = case
                    when p ? 'rank_source' then (nullif(p ->> 'rank_source', ''))::public.rank_source
                    when has_src and src is distinct from v.source_rank
                      then case when src is null then null else 'manual'::public.rank_source end
                    else v.rank_source end,
    unverified_fields = case when p ? 'unverified_fields' then public.vocab_text_array(p -> 'unverified_fields')
                             else v.unverified_fields end
  where v.id = vid
  returning * into r;
  if r.id is null then
    raise exception 'word % not found', vid using errcode = 'P0002';
  end if;
  return r;
end;
$$;

-- 3. Corpus TOP 20000 ----------------------------------------------------------------------------

alter table public.profiles drop constraint if exists profiles_corpus_size;
alter table public.profiles add constraint profiles_corpus_size check (corpus_size in (5000, 7000, 10000, 15000, 20000));

create or replace function public.get_corpus_counts()
returns table (corpus_size int, total int, studied int, learning int, learned int, unstudied int)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    return query
    select c.n, count(v.id)::int, 0, 0, 0, count(v.id)::int
    from (values (5000), (7000), (10000), (15000), (20000), (null::int)) as c(n)
    left join public.vocabulary v on v.status = 'active' and (c.n is null or v.freq_rank <= c.n)
    group by c.n
    order by c.n nulls last;
  else
    return query
    select c.n, count(v.id)::int, count(u.vocab_id)::int,
           (count(u.vocab_id) filter (where u.state in (1, 3)))::int,
           (count(u.vocab_id) filter (where u.state = 2 and u.stability >= 21))::int,
           (count(v.id) - count(u.vocab_id))::int
    from (values (5000), (7000), (10000), (15000), (20000), (null::int)) as c(n)
    left join public.vocabulary v on v.status = 'active' and (c.n is null or v.freq_rank <= c.n)
    left join public.user_word_progress u on u.user_id = uid and u.vocab_id = v.id
    group by c.n
    order by c.n nulls last;
  end if;
end;
$$;

create or replace function public.admin_list_users(p_search   text default null,
                                                   p_status   public.account_status default null,
                                                   p_role     public.app_role default null,
                                                   p_corpus   text default null,
                                                   p_from     date default null,
                                                   p_to       date default null,
                                                   p_activity text default null,
                                                   p_sort     text default 'created',
                                                   p_dir      text default 'desc',
                                                   p_limit    int default 50,
                                                   p_offset   int default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  q      text := nullif(btrim(coalesce(p_search, '')), '');
  q_id   uuid;
  v_lim  int := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_off  int := greatest(coalesce(p_offset, 0), 0);
  srt    text := coalesce(p_sort, 'created');
  asc_   boolean := lower(coalesce(p_dir, 'desc')) = 'asc';
  allpts jsonb;
  res    jsonb;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if srt not in ('created', 'last_sign_in', 'last_activity', 'name', 'email', 'studied', 'learned',
                 'reviews', 'points', 'streak') then
    raise exception 'unknown sort %', srt using errcode = '22023';
  end if;
  if p_corpus is not null and p_corpus not in ('5000', '7000', '10000', '15000', '20000', 'all') then
    raise exception 'unknown corpus %', p_corpus using errcode = '22023';
  end if;
  if p_activity is not null and p_activity not in ('active7', 'active30', 'inactive30', 'never') then
    raise exception 'unknown activity filter %', p_activity using errcode = '22023';
  end if;
  if q ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    q_id := q::uuid;
  end if;
  if q is not null then
    q := lower(left(q, 100));
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('u', x.user_id, 'r', x.visible and x.active, 'w', x.p_week,
                                               'm', x.p_month, 'a', x.p_all)), '[]'::jsonb)
    into allpts
    from public.admin_period_points() x;

  with base as (
    select p.id, u.email::text as email, p.display_name, p.role, p.status, p.created_at,
           u.last_sign_in_at, u.email_confirmed_at is not null as confirmed,
           p.corpus_size, p.leaderboard_visible, p.tz,
           (select max(h.reviewed_at) from public.review_history h where h.user_id = p.id) as last_activity
      from public.profiles p
      join auth.users u on u.id = p.id
     where (p_status is null or p.status = p_status)
       and (p_role is null or p.role = p_role)
       and (p_corpus is null
            or (p_corpus = 'all' and p.corpus_size is null)
            or (p_corpus <> 'all' and p.corpus_size = p_corpus::int))
       and (p_from is null or (p.created_at at time zone 'Europe/Berlin')::date >= p_from)
       and (p_to is null or (p.created_at at time zone 'Europe/Berlin')::date <= p_to)
       and (q is null or p.id = q_id
            or strpos(lower(coalesce(u.email, '')), q) > 0
            or strpos(lower(p.display_name), q) > 0)
  ), f as (
    select b.*
      from base b
     where p_activity is null
        or (p_activity = 'active7'    and b.last_activity >= now() - interval '7 days')
        or (p_activity = 'active30'   and b.last_activity >= now() - interval '30 days')
        or (p_activity = 'inactive30' and (b.last_activity is null or b.last_activity < now() - interval '30 days'))
        or (p_activity = 'never'      and b.last_activity is null)
  ), s as (
    select f.*,
           c.studied, c.learning, c.learned, c.due,
           coalesce(st.reviews_total, 0) as reviews,
           coalesce(st.points_total, 0) as points,
           coalesce(case when st.last_goal_date >= (now() at time zone f.tz)::date - 1
                         then st.streak_current else 0 end, 0) as streak,
           coalesce(st.streak_best, 0) as streak_best,
           coalesce(st.active_days, 0) as active_days
      from f
      left join public.user_stats st on st.user_id = f.id
      cross join lateral (
        select count(*)::int as studied,
               (count(*) filter (where w.state in (1, 3)))::int as learning,
               (count(*) filter (where w.state = 2 and w.stability >= 21))::int as learned,
               (count(*) filter (where w.state = 2 and w.due <
                  ((date_trunc('day', now() at time zone f.tz) + interval '1 day') at time zone f.tz)))::int as due
          from public.user_word_progress w
         where w.user_id = f.id
      ) c
  ), o as (
    select s.*, count(*) over () as total_count,
           case srt
             when 'created'       then extract(epoch from s.created_at)
             when 'last_sign_in'  then extract(epoch from s.last_sign_in_at)
             when 'last_activity' then extract(epoch from s.last_activity)
             when 'studied'       then s.studied
             when 'learned'       then s.learned
             when 'reviews'       then s.reviews
             when 'points'        then s.points
             when 'streak'        then s.streak
           end::numeric as nkey,
           case srt when 'name' then lower(s.display_name) when 'email' then lower(s.email) end as tkey
      from s
  ), page as (
    select o.*
      from o
     order by case when asc_ then o.nkey end asc nulls last,
              case when not asc_ then o.nkey end desc nulls last,
              case when asc_ then o.tkey end asc nulls last,
              case when not asc_ then o.tkey end desc nulls last,
              o.created_at desc, o.id
     limit v_lim offset v_off
  )
  select jsonb_build_object(
           'total', coalesce((select max(total_count) from o), 0),
           'rows', coalesce(jsonb_agg(jsonb_build_object(
              'id', pg.id, 'email', pg.email, 'display_name', pg.display_name,
              'role', pg.role, 'status', pg.status, 'confirmed', pg.confirmed,
              'created_at', pg.created_at, 'last_sign_in_at', pg.last_sign_in_at,
              'last_activity', pg.last_activity, 'corpus_size', pg.corpus_size,
              'leaderboard_visible', pg.leaderboard_visible,
              'studied', pg.studied, 'learning', pg.learning, 'learned', pg.learned, 'due', pg.due,
              'reviews', pg.reviews,
              'accuracy', (select round(100.0 * count(*) filter (where h.rating >= 2) / nullif(count(*), 0), 1)
                             from public.review_history h where h.user_id = pg.id),
              'streak', pg.streak, 'streak_best', pg.streak_best, 'active_days', pg.active_days,
              'points', pg.points,
              'pos_week',  public.admin_pos(pp.w, pp.act, pg.id, allpts, 'w'),
              'pos_month', public.admin_pos(pp.m, pp.act, pg.id, allpts, 'm'),
              'pos_all',   public.admin_pos(pp.a, pp.act, pg.id, allpts, 'a'),
              'is_self', pg.id = (select auth.uid()))
            order by case when asc_ then pg.nkey end asc nulls last,
                     case when not asc_ then pg.nkey end desc nulls last,
                     case when asc_ then pg.tkey end asc nulls last,
                     case when not asc_ then pg.tkey end desc nulls last,
                     pg.created_at desc, pg.id), '[]'::jsonb))
    into res
    from page pg
    left join lateral (
      select coalesce((e ->> 'w')::int, 0) as w, coalesce((e ->> 'm')::int, 0) as m,
             coalesce((e ->> 'a')::int, 0) as a, (pg.status = 'active') as act
        from jsonb_array_elements(allpts) e
       where (e ->> 'u')::uuid = pg.id
    ) pp on true;

  return res;
end;
$$;

create or replace function public.admin_corpus_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  btoday date := (now() at time zone 'Europe/Berlin')::date;
  res    jsonb;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;

  with corp(c, ord) as (
    values (5000, 1), (7000, 2), (10000, 3), (15000, 4), (20000, 5), (null::int, 6)
  ), words as (
    select corp.ord, count(v.id)::int as n
      from corp
      left join public.vocabulary v on v.status = 'active' and (corp.c is null or v.freq_rank <= corp.c)
     group by corp.ord
  ), act as (
    select h.user_id from public.review_history h
     where h.reviewed_at >= now() - interval '30 days' group by h.user_id
  ), per_user as (
    select p.id, p.corpus_size, p.status, (a.user_id is not null) as active30,
           (select count(*) from public.user_word_progress w
              join public.vocabulary v on v.id = w.vocab_id
             where w.user_id = p.id and (p.corpus_size is null or v.freq_rank <= p.corpus_size))::int as studied,
           (select count(*) from public.user_word_progress w
              join public.vocabulary v on v.id = w.vocab_id
             where w.user_id = p.id and (p.corpus_size is null or v.freq_rank <= p.corpus_size)
               and w.state = 2 and w.stability >= 21)::int as learned
      from public.profiles p
      left join act a on a.user_id = p.id
  ), cover as (
    select corp.ord,
           count(distinct w.vocab_id)::int as studied_any,
           (count(distinct w.vocab_id) filter (where w.state = 2 and w.stability >= 21))::int as learned_any
      from corp
      left join public.vocabulary v on v.status = 'active' and (corp.c is null or v.freq_rank <= corp.c)
      left join public.user_word_progress w on w.vocab_id = v.id
     group by corp.ord
  ), per_corpus as (
    select corp.ord, corp.c, wd.n as words,
           count(pu.id)::int as users,
           (count(pu.id) filter (where pu.status = 'active'))::int as users_active,
           (count(pu.id) filter (where pu.active30))::int as active30,
           round(avg(pu.studied), 1) as avg_studied,
           round(avg(pu.learned), 1) as avg_learned,
           round(100.0 * avg(pu.learned) / nullif(wd.n, 0), 2) as avg_learned_pct,
           cv.studied_any, cv.learned_any
      from corp
      join words wd on wd.ord = corp.ord
      join cover cv on cv.ord = corp.ord
      left join per_user pu on pu.corpus_size is not distinct from corp.c
     group by corp.ord, corp.c, wd.n, cv.studied_any, cv.learned_any
  )
  select jsonb_build_object(
    'corpora', (select jsonb_agg(jsonb_build_object(
                  'corpus', coalesce(pc.c::text, 'all'), 'words', pc.words, 'users', pc.users,
                  'users_active', pc.users_active, 'active30', pc.active30,
                  'avg_studied', coalesce(pc.avg_studied, 0), 'avg_learned', coalesce(pc.avg_learned, 0),
                  'avg_learned_pct', coalesce(pc.avg_learned_pct, 0),
                  'studied_any', pc.studied_any, 'learned_any', pc.learned_any) order by pc.ord)
                  from per_corpus pc),
    'users', (select jsonb_build_object(
                'total', count(*),
                'active', count(*) filter (where p.status = 'active'),
                'deactivated', count(*) filter (where p.status = 'deactivated'),
                'admins', count(*) filter (where p.role = 'admin' and p.status = 'active'),
                'hidden', count(*) filter (where not p.leaderboard_visible),
                'new7', count(*) filter (where p.created_at >= now() - interval '7 days'),
                'new30', count(*) filter (where p.created_at >= now() - interval '30 days'),
                'with_progress', count(*) filter (where exists (select 1 from public.user_word_progress w where w.user_id = p.id)),
                'active7', count(*) filter (where exists (select 1 from public.review_history h
                                                           where h.user_id = p.id and h.reviewed_at >= now() - interval '7 days')),
                'active30', count(*) filter (where exists (select 1 from public.review_history h
                                                            where h.user_id = p.id and h.reviewed_at >= now() - interval '30 days')))
                from public.profiles p),
    'reviews', (select jsonb_build_object(
                  'total', count(*),
                  'last7', count(*) filter (where h.reviewed_at >= now() - interval '7 days'),
                  'last30', count(*) filter (where h.reviewed_at >= now() - interval '30 days'),
                  'accuracy', round(100.0 * count(*) filter (where h.rating >= 2) / nullif(count(*), 0), 1))
                  from public.review_history h),
    'series', (select jsonb_agg(jsonb_build_object('date', d.day, 'reviews', coalesce(r.n, 0),
                                                   'signups', coalesce(su.n, 0)) order by d.day)
                 from (select (btoday - k) as day from generate_series(0, 29) k) d
                 left join (select (h.reviewed_at at time zone 'Europe/Berlin')::date as day, count(*)::int as n
                              from public.review_history h
                             where h.reviewed_at >= now() - interval '31 days' group by 1) r on r.day = d.day
                 left join (select (p.created_at at time zone 'Europe/Berlin')::date as day, count(*)::int as n
                              from public.profiles p
                             where p.created_at >= now() - interval '31 days' group by 1) su on su.day = d.day),
    'hard_words', coalesce((select jsonb_agg(jsonb_build_object(
                     'vocab_id', x.vocab_id, 'lemma', v.lemma, 'article', v.article, 'uk', v.uk,
                     'again', x.again, 'reviews', x.reviews, 'users', x.users) order by x.again desc, x.reviews desc, x.vocab_id)
                     from (select h.vocab_id,
                                  (count(*) filter (where h.rating = 1))::int as again,
                                  count(*)::int as reviews, count(distinct h.user_id)::int as users
                             from public.review_history h
                            where h.reviewed_at >= now() - interval '30 days'
                            group by h.vocab_id
                           having count(*) filter (where h.rating = 1) > 0
                            order by 2 desc, 3 desc, 1
                            limit 10) x
                     join public.vocabulary v on v.id = x.vocab_id), '[]'::jsonb)
  ) into res;
  return res;
end;
$$;

-- 4. CSV import retired: words come from the corpus pipeline (tools/corpus/) ----------------------

revoke execute on function public.admin_vocab_import(jsonb, public.vocab_status, boolean) from authenticated;

-- 6. Positions now (the data migration recomputes again after its changes) ----------------------

select public.vocab_recompute_positions();
