-- Session 2: profiles, signup trigger, role helpers, column grants, RLS.
-- Design: docs/SCHEMA.md §2.1, §3, §4. Idempotent where Postgres allows it.

-- 1. Table ------------------------------------------------------------------

create table if not exists public.profiles (
  id                   uuid primary key references auth.users (id) on delete cascade,
  display_name         text not null,
  role                 public.app_role not null default 'user',
  status               public.account_status not null default 'active',
  leaderboard_visible  boolean not null default true,
  corpus_size          int default 5000,
  ui_language          text not null default 'uk',
  translation_language text not null default 'uk',
  daily_new_limit      int not null default 10,
  daily_goal           int not null default 20,
  tz                   text not null default 'Europe/Berlin',
  prefs                jsonb not null default '{}'::jsonb,
  local_migrated_at    timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint profiles_display_name_len  check (char_length(btrim(display_name)) between 1 and 40),
  constraint profiles_corpus_size       check (corpus_size in (5000, 7000, 10000, 15000)),
  constraint profiles_ui_language       check (ui_language in ('uk', 'en')),
  constraint profiles_translation_lang  check (translation_language in ('uk', 'en', 'both')),
  constraint profiles_daily_new_limit   check (daily_new_limit between 5 and 50),
  constraint profiles_daily_goal        check (daily_goal between 5 and 500),
  constraint profiles_prefs_size        check (pg_column_size(prefs) < 16384)
);

comment on table public.profiles is 'One row per auth user. role/status/local_migrated_at are not writable by users (column grants).';
comment on column public.profiles.corpus_size is 'Rank-based corpus (freq_rank <= N). NULL = all words.';

create index if not exists profiles_admin_idx  on public.profiles (role) where role = 'admin';
create index if not exists profiles_status_idx on public.profiles (status);

-- 2. Row triggers -------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.profiles_validate_tz()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.tz) then
    raise exception 'invalid time zone: %', new.tz using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists profiles_validate_tz on public.profiles;
create trigger profiles_validate_tz
  before insert or update of tz on public.profiles
  for each row execute function public.profiles_validate_tz();

-- 3. Signup trigger on auth.users --------------------------------------------
-- Only harmless fields are taken from user-supplied metadata; role and status
-- always come from the column defaults.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta  jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  dname text;
  lang  text;
  board boolean;
begin
  dname := btrim(coalesce(nullif(btrim(meta ->> 'display_name'), ''),
                          nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
                          'user'));
  dname := btrim(left(dname, 40));
  if dname = '' then
    dname := 'user';
  end if;

  lang := case when meta ->> 'ui_language' in ('uk', 'en') then meta ->> 'ui_language' else 'uk' end;
  board := case when meta ->> 'leaderboard_visible' in ('true', 'false')
                then (meta ->> 'leaderboard_visible')::boolean else true end;

  insert into public.profiles (id, display_name, ui_language, leaderboard_visible)
  values (new.id, dname, lang, board)
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Users who signed up before this migration get a profile too.
insert into public.profiles (id, display_name)
select u.id,
       coalesce(nullif(btrim(left(split_part(coalesce(u.email, ''), '@', 1), 40)), ''), 'user')
from auth.users u
on conflict (id) do nothing;

-- 4. Role helpers -------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.role = 'admin'
      and p.status = 'active'
  );
$$;

create or replace function public.is_active()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.status = 'active' from public.profiles p where p.id = (select auth.uid())),
    false
  );
$$;

revoke execute on function public.is_admin()  from public;
revoke execute on function public.is_active() from public, anon;
grant  execute on function public.is_admin()  to anon, authenticated, service_role;
grant  execute on function public.is_active() to authenticated, service_role;

-- 5. Privileges (column-level) ------------------------------------------------
-- Users may update only these columns, even on their own row.

revoke all on table public.profiles from public, anon, authenticated;
grant select on table public.profiles to authenticated;
grant update (display_name, leaderboard_visible, corpus_size, ui_language,
              translation_language, daily_new_limit, daily_goal, tz, prefs)
  on table public.profiles to authenticated;
grant all on table public.profiles to service_role;

-- 6. Row level security (SCHEMA.md §4) ---------------------------------------

alter table public.profiles enable row level security;

drop policy if exists profiles_select_own_or_admin on public.profiles;
create policy profiles_select_own_or_admin
  on public.profiles
  for select
  to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists profiles_update_own_active on public.profiles;
create policy profiles_update_own_active
  on public.profiles
  for update
  to authenticated
  using (id = (select auth.uid()) and (select public.is_active()))
  with check (id = (select auth.uid()) and (select public.is_active()));

-- No insert policy (rows come from the trigger), no delete policy (account
-- deletion goes through the Auth admin API and cascades). Admin writes go
-- through admin_set_role()/admin_set_status() RPCs (session 7).
