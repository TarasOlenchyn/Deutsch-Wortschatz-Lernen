-- Session 13: public word lists («Добірки») and «Усі слова» as the default corpus.
-- Platform philosophy (Taras, 2026-12-19, docs/ROADMAP.md): stage 1 is the whole language;
-- word sets come from users; lists are a public section everyone can browse and learn from.
-- Decisions (Taras, 2026-12-19): anonymous visitors may browse public lists; a public list
-- shows its author's display name; an admin may only hide a list (reversible, logged),
-- never delete or edit it.
--
-- * user_lists gets is_public / published_at (set by the owner through set_list_public)
--   and hidden_at / hidden_reason (set by an admin through admin_hide_list).
-- * Reading other users' lists goes only through SECURITY DEFINER RPCs (public_lists,
--   public_list): the tables stay owner-only under RLS, and no author user_id leaves the DB.
-- * copy_list copies a visible list into the caller's own lists.
-- * get_list_queue also serves public lists (it now runs as definer; every read in it is
--   scoped to auth.uid() or to the visible list).
-- * profiles.corpus_size defaults to NULL («Усі слова») for new accounts; existing rows
--   keep their value.
-- Placed after session 11 (20261219160000 / 160050 / 160100). Idempotent.

-- 1. Columns ------------------------------------------------------------------------------

alter table public.user_lists add column if not exists is_public     boolean not null default false;
alter table public.user_lists add column if not exists published_at  timestamptz;
alter table public.user_lists add column if not exists hidden_at     timestamptz;
alter table public.user_lists add column if not exists hidden_reason text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ul_hidden_reason') then
    alter table public.user_lists add constraint ul_hidden_reason
      check (hidden_reason is null or char_length(hidden_reason) between 1 and 300);
  end if;
end;
$$;

comment on column public.user_lists.is_public is 'Owner published the list (set_list_public). Visible to all unless hidden_at is set.';
comment on column public.user_lists.hidden_at is 'Set by an admin (admin_hide_list): the list is not shown publicly and cannot be republished.';
comment on table public.user_lists is
  'Named word lists of one user (session 12). Owner-only RLS; public lists are read through public_lists/public_list (session 13).';

create index if not exists ul_public_idx on public.user_lists (published_at desc, id desc)
  where is_public and hidden_at is null;

-- Grants stay as in 20261219150100: the owner may only change `name` directly. The new
-- columns change only through the RPCs below. Re-stated here so a re-run keeps them exact.
revoke all on table public.user_lists from public, anon, authenticated;
grant select, insert, delete on table public.user_lists to authenticated;
grant update (name)          on table public.user_lists to authenticated;
grant all on table public.user_lists to service_role;

-- Audit log: two new admin actions.
alter table public.admin_audit_log drop constraint if exists admin_audit_action;
alter table public.admin_audit_log add constraint admin_audit_action
  check (action in ('set_status', 'set_role', 'hide_list', 'unhide_list'));

-- 2. Visibility helper (internal) ------------------------------------------------------------
-- A list is visible to the caller when it is the caller's own, when it is public, not
-- hidden and its author's account is active, or when the caller is an admin.

create or replace function public.user_list_visible(p_list_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.user_lists l
      join public.profiles p on p.id = l.user_id
     where l.id = p_list_id
       and (l.user_id = (select auth.uid())
            or (l.is_public and l.hidden_at is null and p.status = 'active')
            or (select public.is_admin())));
$$;
revoke execute on function public.user_list_visible(bigint) from public, anon, authenticated;
grant  execute on function public.user_list_visible(bigint) to service_role;

-- 3. Owner: publish / unpublish ------------------------------------------------------------

create or replace function public.set_list_public(p_list_id bigint, p_public boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  l   record;
begin
  if uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if not (select public.is_active()) then
    raise exception 'account is not active' using errcode = '42501';
  end if;
  select * into l from public.user_lists where id = p_list_id and user_id = uid for update;
  if not found then
    raise exception 'list not found' using errcode = '42501';
  end if;
  if coalesce(p_public, false) then
    if l.hidden_at is not null then
      raise exception 'list hidden by a moderator' using errcode = '42501';
    end if;
    if not exists (select 1 from public.user_list_items i join public.vocabulary v on v.id = i.vocab_id and v.status = 'active'
                    where i.list_id = p_list_id) then
      raise exception 'list is empty' using errcode = '22023';
    end if;
  end if;
  update public.user_lists
     set is_public    = coalesce(p_public, false),
         published_at = case when coalesce(p_public, false) then coalesce(l.published_at, now()) else null end
   where id = p_list_id
   returning is_public, published_at into l.is_public, l.published_at;
  return jsonb_build_object('id', p_list_id, 'is_public', l.is_public, 'published_at', l.published_at);
end;
$$;
revoke execute on function public.set_list_public(bigint, boolean) from public, anon;
grant  execute on function public.set_list_public(bigint, boolean) to authenticated, service_role;

-- 4. Everyone: browse public lists ------------------------------------------------------------
-- {"total": n, "rows": [{id, name, author, words, published_at, own, hidden_at?, hidden_reason?}]}
-- Newest first, optional name search. p_hidden = true lists the hidden lists instead (admins
-- only; for everyone else it is ignored).

create or replace function public.public_lists(p_q text default null, p_limit int default 50,
                                               p_offset int default 0, p_hidden boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid   uuid := (select auth.uid());
  adm   boolean := coalesce(p_hidden, false) and (select public.is_admin());
  lim   int := least(greatest(coalesce(p_limit, 50), 1), 100);
  off   int := greatest(coalesce(p_offset, 0), 0);
  pat   text;
  res   jsonb;
begin
  if p_q is not null and btrim(p_q) <> '' then
    pat := '%' || replace(replace(replace(left(btrim(p_q), 60), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  with base as (
    select l.id, l.name, l.user_id, l.published_at, l.hidden_at, l.hidden_reason, p.display_name
      from public.user_lists l
      join public.profiles p on p.id = l.user_id
     where l.is_public
       and (case when adm then l.hidden_at is not null else l.hidden_at is null and p.status = 'active' end)
       and (pat is null or l.name ilike pat)
  ), page as (
    select b.*,
           (select count(*) from public.user_list_items i join public.vocabulary v on v.id = i.vocab_id and v.status = 'active'
             where i.list_id = b.id)::int as words
      from base b
     order by b.published_at desc nulls last, b.id desc
     limit lim offset off
  )
  select jsonb_build_object(
           'total', (select count(*) from base),
           'rows', coalesce((select jsonb_agg(jsonb_build_object(
                       'id', g.id, 'name', g.name, 'author', g.display_name, 'words', g.words,
                       'published_at', g.published_at, 'own', g.user_id = uid)
                       || case when adm then jsonb_build_object('hidden_at', g.hidden_at, 'hidden_reason', g.hidden_reason)
                               else '{}'::jsonb end
                       order by g.published_at desc nulls last, g.id desc) from page g), '[]'::jsonb))
    into res;
  return res;
end;
$$;
revoke execute on function public.public_lists(text, int, int, boolean) from public;
grant  execute on function public.public_lists(text, int, int, boolean) to anon, authenticated, service_role;

-- 5. Everyone: one list with its words ---------------------------------------------------------
-- {id, name, author, published_at, is_public, own, hidden, hidden_reason (owner/admin), words: [vocab ids by rank]}

create or replace function public.public_list(p_list_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  l   record;
  own boolean;
begin
  if not public.user_list_visible(p_list_id) then
    raise exception 'list not found' using errcode = '42501';
  end if;
  select l2.id, l2.name, l2.user_id, l2.is_public, l2.published_at, l2.hidden_at, l2.hidden_reason, p.display_name
    into l
    from public.user_lists l2 join public.profiles p on p.id = l2.user_id
   where l2.id = p_list_id;
  own := l.user_id = uid;
  return jsonb_build_object(
    'id', l.id, 'name', l.name, 'author', l.display_name, 'published_at', l.published_at,
    'is_public', l.is_public, 'own', own, 'hidden', l.hidden_at is not null,
    'hidden_reason', case when own or (select public.is_admin()) then l.hidden_reason end,
    'words', coalesce((select jsonb_agg(v.id order by v.freq_rank nulls last, v.id)
                         from public.user_list_items i
                         join public.vocabulary v on v.id = i.vocab_id and v.status = 'active'
                        where i.list_id = p_list_id), '[]'::jsonb));
end;
$$;
revoke execute on function public.public_list(bigint) from public;
grant  execute on function public.public_list(bigint) to anon, authenticated, service_role;

-- 6. Signed in: copy a visible list into the own lists ---------------------------------------
-- Limits of session 12 apply (50 lists per user, 2000 words per list: errcode 54000).

create or replace function public.copy_list(p_list_id bigint, p_name text default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid    uuid := (select auth.uid());
  src    text;
  new_id bigint;
begin
  if uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if not (select public.is_active()) then
    raise exception 'account is not active' using errcode = '42501';
  end if;
  if not public.user_list_visible(p_list_id) then
    raise exception 'list not found' using errcode = '42501';
  end if;
  select l.name into src from public.user_lists l where l.id = p_list_id;
  insert into public.user_lists (user_id, name)
  values (uid, left(btrim(coalesce(nullif(btrim(p_name), ''), src)), 60))
  returning id into new_id;
  insert into public.user_list_items (list_id, vocab_id)
  select new_id, i.vocab_id
    from public.user_list_items i
    join public.vocabulary v on v.id = i.vocab_id and v.status = 'active'
   where i.list_id = p_list_id
   order by v.freq_rank nulls last, v.id
   limit 2000;
  return new_id;
end;
$$;
revoke execute on function public.copy_list(bigint, text) from public, anon;
grant  execute on function public.copy_list(bigint, text) to authenticated, service_role;

-- 7. Admin: hide / unhide a list (moderation) ---------------------------------------------------
-- Hiding needs a reason (1–300 characters). The owner keeps the list as a private list and
-- sees the reason; set_list_public refuses to republish it while hidden. Logged in
-- admin_audit_log (target = the list owner).

create or replace function public.admin_hide_list(p_list_id bigint, p_hidden boolean, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor  uuid := (select auth.uid());
  l      record;
  reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not (select public.is_admin()) then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select * into l from public.user_lists where id = p_list_id for update;
  if not found then
    raise exception 'list not found' using errcode = 'P0002';
  end if;
  if coalesce(p_hidden, false) then
    if reason is null or char_length(reason) > 300 then
      raise exception 'reason required (1–300 characters)' using errcode = '22023';
    end if;
    update public.user_lists set hidden_at = now(), hidden_reason = reason where id = p_list_id;
  else
    update public.user_lists set hidden_at = null, hidden_reason = null where id = p_list_id;
  end if;
  insert into public.admin_audit_log (actor_id, target_user_id, action, details)
  values (actor, l.user_id, case when coalesce(p_hidden, false) then 'hide_list' else 'unhide_list' end,
          jsonb_build_object('list_id', l.id, 'list_name', l.name, 'reason', reason,
                             'old', l.hidden_at is not null, 'new', coalesce(p_hidden, false)));
  return jsonb_build_object('id', p_list_id, 'hidden', coalesce(p_hidden, false));
end;
$$;
revoke execute on function public.admin_hide_list(bigint, boolean, text) from public, anon;
grant  execute on function public.admin_hide_list(bigint, boolean, text) to authenticated, service_role;

-- 8. get_list_queue: own lists and visible public lists ----------------------------------------
-- Same body as session 12 except the visibility check; runs as definer because the list
-- items of another user are not readable under RLS. All progress reads use auth.uid().

create or replace function public.get_list_queue(p_list_id bigint, p_limit int default 100)
returns table (vocab_id int, kind text, due timestamptz, state smallint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  uid       uuid := (select auth.uid());
  prof      record;
  t_now     timestamptz := now();
  day_start timestamptz;
  day_end   timestamptz;
  lim       int := least(greatest(coalesce(p_limit, 100), 1), 500);
  new_left  int;
begin
  if uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if not public.user_list_visible(p_list_id) then
    raise exception 'list not found' using errcode = '42501';
  end if;
  select p.tz, p.daily_new_limit into prof from public.profiles p where p.id = uid;
  if not found then
    raise exception 'profile not found' using errcode = '42501';
  end if;
  day_start := public.local_day_start(t_now, prof.tz);
  day_end   := public.local_day_end(t_now, prof.tz);

  select greatest(0, prof.daily_new_limit - count(*))::int into new_left
    from public.user_word_progress u
   where u.user_id = uid and u.source = 'review' and u.first_reviewed_at >= day_start;

  return query
  with words as (
    select v.id, v.freq_rank
    from public.user_list_items i
    join public.vocabulary v on v.id = i.vocab_id and v.status = 'active'
    where i.list_id = p_list_id
  ), prog as (
    select u.vocab_id, u.due, u.state
    from public.user_word_progress u
    join words w on w.id = u.vocab_id
    where u.user_id = uid
  ), q as (
    select p.vocab_id, case when p.due < day_start then 'overdue' else 'due' end as kind,
           p.due, p.state, 1 as grp, extract(epoch from p.due)::double precision as ord
    from prog p where p.state = 2 and p.due < day_end
    union all
    select p.vocab_id, 'learning', p.due, p.state, 2, extract(epoch from p.due)::double precision
    from prog p where p.state in (1, 3) and p.due <= t_now + interval '20 minutes'
    union all
    select n.id, 'new', null::timestamptz, 0::smallint, 3, n.ord
    from (
      select w.id, (row_number() over (order by w.freq_rank nulls last, w.id))::double precision as ord
      from words w
      where not exists (select 1 from public.user_word_progress u where u.user_id = uid and u.vocab_id = w.id)
      order by w.freq_rank nulls last, w.id
      limit new_left
    ) n
  )
  select q.vocab_id, q.kind, q.due, q.state from q order by q.grp, q.ord, q.vocab_id limit lim;
end;
$$;
revoke execute on function public.get_list_queue(bigint, int) from public, anon;
grant  execute on function public.get_list_queue(bigint, int) to authenticated, service_role;

-- 9. Default corpus = «Усі слова» for new accounts ---------------------------------------------
-- handle_new_user() does not set corpus_size, so new profiles take the column default.
-- Existing profiles keep the corpus they have (no update).

alter table public.profiles alter column corpus_size set default null;
comment on column public.profiles.corpus_size is
  'Rank-based corpus (freq_rank <= N). NULL = all words (default for new accounts since session 13).';
