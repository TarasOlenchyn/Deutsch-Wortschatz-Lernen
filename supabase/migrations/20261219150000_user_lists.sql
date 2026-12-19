-- Session 12: user-owned word lists ("Мої добірки"), docs/UX.md §4, SCHEMA §2.12.
-- A signed-in user groups words into named lists (e.g. built from a topic filter) and
-- learns one list with the normal FSRS queue. Lists are private: only the owner reads or
-- writes them (RLS, no admin read). Vocabulary and progress are not touched.
-- Idempotent: safe to run more than once.

-- 1. Tables -----------------------------------------------------------------------------

create table if not exists public.user_lists (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name       text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ul_name check (char_length(btrim(name)) between 1 and 60)
);
comment on table public.user_lists is 'Named word lists of one user (session 12). Owner-only (RLS).';

create table if not exists public.user_list_items (
  list_id  bigint not null references public.user_lists (id) on delete cascade,
  vocab_id int    not null references public.vocabulary (id) on delete restrict,
  added_at timestamptz not null default now(),
  primary key (list_id, vocab_id)
);
comment on table public.user_list_items is 'Words of a user list. Access follows the list owner (RLS).';

create index if not exists ul_user_idx   on public.user_lists (user_id);
create index if not exists uli_vocab_idx on public.user_list_items (vocab_id);

drop trigger if exists ul_set_updated_at on public.user_lists;
create trigger ul_set_updated_at
  before update on public.user_lists
  for each row execute function public.set_updated_at();

-- 2. Limits (also protect the free tier): 50 lists per user, 2000 words per list. ----------

create or replace function public.user_lists_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'user_lists' then
    if (select count(*) from public.user_lists l where l.user_id = new.user_id) >= 50 then
      raise exception 'list limit reached (50 lists)' using errcode = '54000';
    end if;
  else
    if (select count(*) from public.user_list_items i where i.list_id = new.list_id) >= 2000 then
      raise exception 'list size limit reached (2000 words)' using errcode = '54000';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.user_lists_limit() from public, anon, authenticated;

drop trigger if exists ul_limit on public.user_lists;
create trigger ul_limit before insert on public.user_lists
  for each row execute function public.user_lists_limit();
drop trigger if exists uli_limit on public.user_list_items;
create trigger uli_limit before insert on public.user_list_items
  for each row execute function public.user_lists_limit();

-- 3. Grants and RLS ------------------------------------------------------------------------

revoke all on table public.user_lists      from anon;
revoke all on table public.user_list_items from anon;
grant select, insert, update, delete on table public.user_lists      to authenticated;
grant select, insert, delete         on table public.user_list_items to authenticated;
grant all on table public.user_lists      to service_role;
grant all on table public.user_list_items to service_role;
-- The owner may only rename a list; user_id and timestamps stay as they are.
revoke update on table public.user_lists from authenticated;
grant update (name) on table public.user_lists to authenticated;

alter table public.user_lists      enable row level security;
alter table public.user_list_items enable row level security;

-- Read: own rows. Write: own rows and an active account (like every other USER write path).
drop policy if exists ul_select on public.user_lists;
create policy ul_select on public.user_lists for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists ul_insert on public.user_lists;
create policy ul_insert on public.user_lists for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_active()));
drop policy if exists ul_update on public.user_lists;
create policy ul_update on public.user_lists for update to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active()))
  with check (user_id = (select auth.uid()) and (select public.is_active()));
drop policy if exists ul_delete on public.user_lists;
create policy ul_delete on public.user_lists for delete to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active()));

drop policy if exists uli_select on public.user_list_items;
create policy uli_select on public.user_list_items for select to authenticated
  using (exists (select 1 from public.user_lists l where l.id = list_id and l.user_id = (select auth.uid())));
drop policy if exists uli_insert on public.user_list_items;
create policy uli_insert on public.user_list_items for insert to authenticated
  with check (exists (select 1 from public.user_lists l where l.id = list_id and l.user_id = (select auth.uid()))
              and (select public.is_active())
              and exists (select 1 from public.vocabulary v where v.id = vocab_id and v.status = 'active'));
drop policy if exists uli_delete on public.user_list_items;
create policy uli_delete on public.user_list_items for delete to authenticated
  using (exists (select 1 from public.user_lists l where l.id = list_id and l.user_id = (select auth.uid()))
         and (select public.is_active()));

-- 4. get_list_queue: today's queue for the words of one own list --------------------------
-- Same order and daily new-word limit as get_daily_queue (overdue/due → learning → new by
-- rank), but the words are the list's active words, whatever the corpus setting: the user
-- picked them. New cards of a list count against the same daily limit.

create or replace function public.get_list_queue(p_list_id bigint, p_limit int default 100)
returns table (vocab_id int, kind text, due timestamptz, state smallint)
language plpgsql
stable
security invoker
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
  -- RLS already hides other users' lists; say so explicitly instead of an empty queue.
  if not exists (select 1 from public.user_lists l where l.id = p_list_id and l.user_id = uid) then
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
