-- Session 2: enum types from docs/SCHEMA.md §1.
-- Idempotent: each type is created only if it does not exist yet.

do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'app_role') then
    create type public.app_role as enum ('user', 'admin');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'account_status') then
    create type public.account_status as enum ('active', 'deactivated');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'cefr_level') then
    create type public.cefr_level as enum ('A1', 'A2', 'B1', 'B2', 'B2+', 'C1', 'C2');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'vocab_status') then
    create type public.vocab_status as enum ('active', 'proposed', 'rejected', 'archived');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'rank_source') then
    create type public.rank_source as enum ('derewo', 'derived', 'manual');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'audit_action') then
    create type public.audit_action as enum ('insert', 'update', 'delete', 'approve', 'reject', 'archive', 'restore');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'points_event') then
    create type public.points_event as enum ('learned', 'review', 'daily_goal', 'streak7');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'tag_type') then
    create type public.tag_type as enum ('pos', 'gender', 'grammar', 'topic', 'subtopic');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'tag_source') then
    create type public.tag_source as enum ('rule', 'ai', 'admin');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'tag_status') then
    create type public.tag_status as enum ('auto', 'verified', 'needs_review');
  end if;
end
$$;
