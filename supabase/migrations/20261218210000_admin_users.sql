-- Session 7: admin users. docs/SCHEMA.md §2.8, §3, §4; docs/ROADMAP.md row 7.
--
-- * admin_audit_log: append-only, written only by admin_set_status() / admin_set_role().
-- * profiles_keep_admin trigger: the last active admin can never lose role or status,
--   whatever the path (RPC, SQL editor, a race between two admins).
-- * admin_list_users / admin_user_detail / admin_audit_list / admin_corpus_stats (read)
--   and admin_set_status / admin_set_role (write).
--
-- Every admin_* function is SECURITY DEFINER with search_path = '', is executable by
-- `authenticated` only (anon gets 42501 from the missing EXECUTE grant) and checks
-- is_admin() itself, raising 42501 for everyone else. E-mail and last_sign_in_at are read
-- from auth.users inside these functions only; no password hash, token or other auth
-- column ever leaves them.
--
-- Own error codes (SQLSTATE, mapped to texts in js/core/errors.js):
--   DW001  an admin tried to change their own role or status
--   DW002  the change would leave no active admin

-- 1. Audit log ------------------------------------------------------------------
-- Deviation from SCHEMA §2.8 (which said "actor_id not null" and "on delete set null"
-- at the same time): actor_id is nullable, so deleting an account keeps the audit rows.

create table if not exists public.admin_audit_log (
  id             bigint generated always as identity primary key,
  actor_id       uuid references public.profiles (id) on delete set null,
  target_user_id uuid references public.profiles (id) on delete set null,
  action         text not null,
  details        jsonb not null default '{}'::jsonb,
  at             timestamptz not null default now(),
  constraint admin_audit_action check (action in ('set_status', 'set_role')),
  constraint admin_audit_details_size check (pg_column_size(details) < 4096)
);

comment on table public.admin_audit_log is
  'Append-only log of admin actions on accounts; rows come only from admin_set_status/admin_set_role.';

create index if not exists admin_audit_target_idx on public.admin_audit_log (target_user_id, at desc);
create index if not exists admin_audit_at_idx     on public.admin_audit_log (at desc);
create index if not exists admin_audit_actor_idx  on public.admin_audit_log (actor_id, at desc);

-- Append-only, also for postgres: no DELETE; UPDATE only when the foreign keys set an
-- actor/target to NULL because that account was deleted.
create or replace function public.admin_audit_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'admin_audit_log is append-only' using errcode = '42501';
  end if;
  if new.id = old.id and new.action = old.action and new.details = old.details and new.at = old.at
     and (new.actor_id is not distinct from old.actor_id or new.actor_id is null)
     and (new.target_user_id is not distinct from old.target_user_id or new.target_user_id is null) then
    return new;
  end if;
  raise exception 'admin_audit_log is append-only' using errcode = '42501';
end;
$$;

drop trigger if exists admin_audit_immutable on public.admin_audit_log;
create trigger admin_audit_immutable
  before update or delete on public.admin_audit_log
  for each row execute function public.admin_audit_immutable();

revoke all on table public.admin_audit_log from public, anon, authenticated;
grant select on table public.admin_audit_log to authenticated;
grant all on table public.admin_audit_log to service_role;

alter table public.admin_audit_log enable row level security;

drop policy if exists admin_audit_select_admin on public.admin_audit_log;
create policy admin_audit_select_admin
  on public.admin_audit_log
  for select
  to authenticated
  using ((select public.is_admin()));

-- 2. The last active admin stays an active admin -----------------------------------

create or replace function public.profiles_keep_admin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.role = 'admin' and old.status = 'active'
     and (new.role <> 'admin' or new.status <> 'active')
     and not exists (select 1 from public.profiles p
                      where p.id <> old.id and p.role = 'admin' and p.status = 'active') then
    raise exception 'the last active admin cannot be demoted or deactivated' using errcode = 'DW002';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_keep_admin on public.profiles;
create trigger profiles_keep_admin
  before update of role, status on public.profiles
  for each row execute function public.profiles_keep_admin();

-- 3. Shared helpers (internal, not executable by clients) ---------------------------

-- Points per player and period, for positions (same rules as leaderboard_rows():
-- ranked = visible and active and points > 0; week/month in Europe/Berlin).
create or replace function public.admin_period_points()
returns table (user_id uuid, visible boolean, active boolean, p_week int, p_month int, p_all int)
language sql
stable
security definer
set search_path = ''
as $$
  with since as (
    select public.leaderboard_since('week') as w, public.leaderboard_since('month') as m
  )
  select p.id, p.leaderboard_visible, p.status = 'active',
         coalesce((select sum(l.points) from public.points_ledger l, since
                    where l.user_id = p.id and l.occurred_at >= since.w), 0)::int,
         coalesce((select sum(l.points) from public.points_ledger l, since
                    where l.user_id = p.id and l.occurred_at >= since.m), 0)::int,
         coalesce((select s.points_total from public.user_stats s where s.user_id = p.id), 0)
    from public.profiles p;
$$;

revoke execute on function public.admin_period_points() from public, anon, authenticated;

-- Position of one player given everybody's points (NULL with 0 points or deactivated;
-- hidden players get the place they would have, like my_leaderboard_position()).
-- p_all: [{u: user id, r: ranked (visible and active), w/m/a: points of week/month/all}],
-- p_key: 'w', 'm' or 'a'.
create or replace function public.admin_pos(p_points int, p_active boolean, p_user uuid, p_all jsonb, p_key text)
returns int
language sql
immutable
set search_path = ''
as $$
  select case when p_points > 0 and p_active then
    1 + (select count(*) from jsonb_array_elements(p_all) e
          where (e ->> 'u')::uuid <> p_user and (e ->> 'r')::boolean and (e ->> p_key)::int > p_points)::int
  end;
$$;

revoke execute on function public.admin_pos(int, boolean, uuid, jsonb, text) from public, anon, authenticated;

-- 4. admin_list_users ----------------------------------------------------------------
-- Filters (NULL = any): p_search (part of e-mail or display name, or an exact id),
-- p_status, p_role, p_corpus ('5000','7000','10000','15000','all'), p_from / p_to
-- (registration date, Europe/Berlin, inclusive), p_activity ('active7', 'active30',
-- 'inactive30' = no rating in 30 days incl. never, 'never').
-- Sort: created | last_sign_in | last_activity | name | email | studied | learned |
-- reviews | points | streak; p_dir asc|desc; NULLs last. Paging: p_limit 1–200, p_offset.
-- Returns {"total": n, "rows": [...]}; positions only for the rows of the page.
-- Card counts follow SCHEMA §6 (learned = state 2 and stability >= 21; due = review card
-- due before the end of the user's local day).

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
  if p_corpus is not null and p_corpus not in ('5000', '7000', '10000', '15000', 'all') then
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

revoke execute on function public.admin_list_users(text, public.account_status, public.app_role, text, date, date,
                                                   text, text, text, int, int) from public, anon;
grant  execute on function public.admin_list_users(text, public.account_status, public.app_role, text, date, date,
                                                   text, text, text, int, int) to authenticated, service_role;

-- 5. admin_user_detail ---------------------------------------------------------------
-- Account, statistics (SCHEMA §6), positions, daily series of p_days (1–400) in the
-- user's time zone, the 300 most recently reviewed cards, the last 100 ratings and the
-- admin audit history of this account. P0002 for an unknown id.

create or replace function public.admin_user_detail(p_user uuid, p_days int default 90)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  prof   public.profiles%rowtype;
  usr    record;
  days   int := least(greatest(coalesce(p_days, 90), 1), 400);
  ltoday date;
  dstart timestamptz;
  dend   timestamptz;
  allpts jsonb;
  me     record;
  res    jsonb;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select * into prof from public.profiles where id = p_user;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
  select u.email::text as email, u.created_at, u.last_sign_in_at, u.email_confirmed_at
    into usr from auth.users u where u.id = p_user;

  ltoday := (now() at time zone prof.tz)::date;
  dstart := ltoday::timestamp at time zone prof.tz;
  dend   := (ltoday + 1)::timestamp at time zone prof.tz;

  select coalesce(jsonb_agg(jsonb_build_object('u', x.user_id, 'r', x.visible and x.active, 'w', x.p_week,
                                               'm', x.p_month, 'a', x.p_all)), '[]'::jsonb)
    into allpts
    from public.admin_period_points() x;
  select (e ->> 'w')::int as w, (e ->> 'm')::int as m, (e ->> 'a')::int as a
    into me
    from jsonb_array_elements(allpts) e where (e ->> 'u')::uuid = p_user;

  select jsonb_build_object(
    'account', jsonb_build_object(
      'id', prof.id, 'email', usr.email, 'confirmed', usr.email_confirmed_at is not null,
      'display_name', prof.display_name, 'role', prof.role, 'status', prof.status,
      'created_at', prof.created_at, 'last_sign_in_at', usr.last_sign_in_at,
      'ui_language', prof.ui_language, 'translation_language', prof.translation_language,
      'corpus_size', prof.corpus_size, 'daily_new_limit', prof.daily_new_limit,
      'daily_goal', prof.daily_goal, 'tz', prof.tz, 'leaderboard_visible', prof.leaderboard_visible,
      'local_migrated_at', prof.local_migrated_at, 'is_self', prof.id = (select auth.uid())),
    'stats', (
      select jsonb_build_object(
        'studied', count(*),
        'learning', count(*) filter (where w.state in (1, 3)),
        'review', count(*) filter (where w.state = 2 and w.stability < 21),
        'learned', count(*) filter (where w.state = 2 and w.stability >= 21),
        'due_today', count(*) filter (where w.state = 2 and w.due < dend),
        'overdue', count(*) filter (where w.state = 2 and w.due < dstart),
        'learning_now', count(*) filter (where w.state in (1, 3) and w.due <= now()),
        'migrated', count(*) filter (where w.source = 'migration'),
        'corpus_total', (select count(*) from public.vocabulary v
                          where v.status = 'active' and (prof.corpus_size is null or v.freq_rank <= prof.corpus_size)),
        'corpus_studied', count(*) filter (where prof.corpus_size is null or v.freq_rank <= prof.corpus_size),
        'corpus_learned', count(*) filter (where (prof.corpus_size is null or v.freq_rank <= prof.corpus_size)
                                              and w.state = 2 and w.stability >= 21))
        from public.user_word_progress w
        left join public.vocabulary v on v.id = w.vocab_id
       where w.user_id = p_user
    ) || (
      select jsonb_build_object(
        'reviews_total', count(*),
        'accuracy', round(100.0 * count(*) filter (where h.rating >= 2) / nullif(count(*), 0), 1),
        'typed_accuracy', round(100.0 * count(*) filter (where h.typed_answer is not null and h.was_correct)
                                / nullif(count(*) filter (where h.typed_answer is not null), 0), 1),
        'first_activity', min(h.reviewed_at), 'last_activity', max(h.reviewed_at),
        'today', count(*) filter (where h.local_date = ltoday))
        from public.review_history h
       where h.user_id = p_user
    ) || coalesce((
      select jsonb_build_object(
        'streak', case when st.last_goal_date >= ltoday - 1 then st.streak_current else 0 end,
        'streak_best', st.streak_best, 'active_days', st.active_days, 'points', st.points_total,
        'learned_ever', st.learned_count)
        from public.user_stats st where st.user_id = p_user
    ), jsonb_build_object('streak', 0, 'streak_best', 0, 'active_days', 0, 'points', 0, 'learned_ever', 0)),
    'ranking', jsonb_build_object(
      'week',  jsonb_build_object('points', coalesce(me.w, 0),
                 'pos', public.admin_pos(coalesce(me.w, 0), prof.status = 'active', p_user,
                          allpts, 'w'),
                 'ranked', (select count(*) from jsonb_array_elements(allpts) e where (e->>'r')::boolean and (e->>'w')::int > 0)),
      'month', jsonb_build_object('points', coalesce(me.m, 0),
                 'pos', public.admin_pos(coalesce(me.m, 0), prof.status = 'active', p_user,
                          allpts, 'm'),
                 'ranked', (select count(*) from jsonb_array_elements(allpts) e where (e->>'r')::boolean and (e->>'m')::int > 0)),
      'all',   jsonb_build_object('points', coalesce(me.a, 0),
                 'pos', public.admin_pos(coalesce(me.a, 0), prof.status = 'active', p_user,
                          allpts, 'a'),
                 'ranked', (select count(*) from jsonb_array_elements(allpts) e where (e->>'r')::boolean and (e->>'a')::int > 0))),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('date', d.local_date, 'reviews', d.reviews, 'correct', d.correct,
                                          'again', d.again, 'new_cards', d.new_cards, 'goal', d.goal_reached)
                       order by d.local_date)
        from public.daily_activity d
       where d.user_id = p_user and d.local_date > ltoday - days and d.local_date <= ltoday
    ), '[]'::jsonb),
    'days', days,
    'today', ltoday,
    'words', coalesce((
      select jsonb_agg(x.j order by x.lr desc nulls last, x.vid)
        from (select w.vocab_id as vid, w.last_review as lr,
                     jsonb_build_object('vocab_id', w.vocab_id, 'lemma', v.lemma, 'article', v.article, 'uk', v.uk,
                                        'en', v.en, 'freq_rank', v.freq_rank, 'state', w.state,
                                        'stability', round(w.stability::numeric, 2), 'due', w.due,
                                        'reps', w.reps, 'lapses', w.lapses, 'last_review', w.last_review,
                                        'learned_at', w.learned_at, 'source', w.source) as j
                from public.user_word_progress w
                left join public.vocabulary v on v.id = w.vocab_id
               where w.user_id = p_user
               order by w.last_review desc nulls last, w.vocab_id
               limit 300) x
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(x.j order by x.at desc, x.id desc)
        from (select h.id, h.reviewed_at as at,
                     jsonb_build_object('reviewed_at', h.reviewed_at, 'vocab_id', h.vocab_id, 'lemma', v.lemma,
                                        'article', v.article, 'rating', h.rating, 'typed_answer', h.typed_answer,
                                        'was_correct', h.was_correct, 'answer_mode', h.answer_mode,
                                        'state_before', h.state_before, 'state_after', h.state_after,
                                        'scheduled_days', h.scheduled_days, 'was_due', h.was_due) as j
                from public.review_history h
                left join public.vocabulary v on v.id = h.vocab_id
               where h.user_id = p_user
               order by h.reviewed_at desc, h.id desc
               limit 100) x
    ), '[]'::jsonb),
    'audit', coalesce((
      select jsonb_agg(x.j order by x.at desc, x.id desc)
        from (select a.id, a.at,
                     jsonb_build_object('id', a.id, 'at', a.at, 'action', a.action, 'details', a.details,
                                        'actor_id', a.actor_id, 'actor_name', ap.display_name) as j
                from public.admin_audit_log a
                left join public.profiles ap on ap.id = a.actor_id
               where a.target_user_id = p_user
               order by a.at desc, a.id desc
               limit 50) x
    ), '[]'::jsonb)
  ) into res;

  return res;
end;
$$;

revoke execute on function public.admin_user_detail(uuid, int) from public, anon;
grant  execute on function public.admin_user_detail(uuid, int) to authenticated, service_role;

-- 6. Write actions ---------------------------------------------------------------------
-- Order inside both: admin check → lock every active admin row (serialises two admins
-- acting at the same time) → admin check again (the caller may just have been demoted)
-- → self check → lock the target → change + audit row in the same transaction.
-- Setting the value the account already has changes nothing and writes no audit row.

create or replace function public.admin_set_status(p_user uuid, p_status public.account_status,
                                                   p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  prof  public.profiles%rowtype;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  perform 1 from public.profiles where role = 'admin' and status = 'active' order by id for update;
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_status is null then
    raise exception 'status is required' using errcode = '22023';
  end if;
  if p_user = actor then
    raise exception 'admins cannot change their own status' using errcode = 'DW001';
  end if;
  select * into prof from public.profiles where id = p_user for update;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
  if prof.status = p_status then
    return jsonb_build_object('changed', false, 'status', prof.status);
  end if;

  update public.profiles set status = p_status where id = p_user;  -- profiles_keep_admin may raise DW002
  insert into public.admin_audit_log (actor_id, target_user_id, action, details)
  values (actor, p_user, 'set_status',
          jsonb_strip_nulls(jsonb_build_object('from', prof.status, 'to', p_status,
                                               'display_name', prof.display_name,
                                               'reason', nullif(btrim(left(coalesce(p_reason, ''), 300)), ''))));
  return jsonb_build_object('changed', true, 'status', p_status);
end;
$$;

revoke execute on function public.admin_set_status(uuid, public.account_status, text) from public, anon;
grant  execute on function public.admin_set_status(uuid, public.account_status, text) to authenticated, service_role;

create or replace function public.admin_set_role(p_user uuid, p_role public.app_role, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  prof  public.profiles%rowtype;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  perform 1 from public.profiles where role = 'admin' and status = 'active' order by id for update;
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_role is null then
    raise exception 'role is required' using errcode = '22023';
  end if;
  if p_user = actor then
    raise exception 'admins cannot change their own role' using errcode = 'DW001';
  end if;
  select * into prof from public.profiles where id = p_user for update;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
  if prof.role = p_role then
    return jsonb_build_object('changed', false, 'role', prof.role);
  end if;

  update public.profiles set role = p_role where id = p_user;  -- profiles_keep_admin may raise DW002
  insert into public.admin_audit_log (actor_id, target_user_id, action, details)
  values (actor, p_user, 'set_role',
          jsonb_strip_nulls(jsonb_build_object('from', prof.role, 'to', p_role,
                                               'display_name', prof.display_name,
                                               'reason', nullif(btrim(left(coalesce(p_reason, ''), 300)), ''))));
  return jsonb_build_object('changed', true, 'role', p_role);
end;
$$;

revoke execute on function public.admin_set_role(uuid, public.app_role, text) from public, anon;
grant  execute on function public.admin_set_role(uuid, public.app_role, text) to authenticated, service_role;

-- 7. admin_audit_list ------------------------------------------------------------------
-- Newest first, optional target and action filter; {"total": n, "rows": [...]} with the
-- current display names of actor and target (the name at the time is in details).

create or replace function public.admin_audit_list(p_target uuid default null, p_action text default null,
                                                   p_limit int default 50, p_offset int default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_lim int := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_off int := greatest(coalesce(p_offset, 0), 0);
  res jsonb;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  with f as (
    select a.*
      from public.admin_audit_log a
     where (p_target is null or a.target_user_id = p_target)
       and (p_action is null or a.action = p_action)
  ), pg as (
    select f.* from f order by f.at desc, f.id desc limit v_lim offset v_off
  )
  select jsonb_build_object(
           'total', (select count(*) from f),
           'rows', coalesce((select jsonb_agg(jsonb_build_object(
                       'id', pg.id, 'at', pg.at, 'action', pg.action, 'details', pg.details,
                       'actor_id', pg.actor_id, 'actor_name', ap.display_name,
                       'target_user_id', pg.target_user_id, 'target_name', tp.display_name)
                     order by pg.at desc, pg.id desc)
                       from pg
                       left join public.profiles ap on ap.id = pg.actor_id
                       left join public.profiles tp on tp.id = pg.target_user_id), '[]'::jsonb))
    into res;
  return res;
end;
$$;

revoke execute on function public.admin_audit_list(uuid, text, int, int) from public, anon;
grant  execute on function public.admin_audit_list(uuid, text, int, int) to authenticated, service_role;

-- 8. admin_corpus_stats ------------------------------------------------------------------
-- Users and progress per corpus (5000/7000/10000/15000/all): words in the corpus, users
-- who chose it (active / deactivated / active in 30 days), average studied and learned
-- words of the corpus per user of that corpus, average learned share, and how many
-- corpus words anybody (any user) has studied / learned. Plus account totals, a 30-day
-- series (ratings and sign-ups per day, Europe/Berlin) and the 10 words with the most
-- "Again" ratings in the last 30 days.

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
    values (5000, 1), (7000, 2), (10000, 3), (15000, 4), (null::int, 5)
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

revoke execute on function public.admin_corpus_stats() from public, anon;
grant  execute on function public.admin_corpus_stats() to authenticated, service_role;
