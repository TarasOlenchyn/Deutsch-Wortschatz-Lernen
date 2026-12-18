-- Session 3: vocabulary table, search text, audit log, delete protection, RLS.
-- Design: docs/SCHEMA.md §2.2, §2.7, §4; ADR 0001. Idempotent where Postgres allows it.
--
-- Deviation from SCHEMA.md §2.2 (documented in SCHEMA.md): pos and level are nullable and uk may
-- be empty, but only while a word is not active (DeReWo proposals arrive without a translation,
-- POS or level, which are never guessed). An active word must have all three.

-- 1. Extensions (Supabase keeps them in the "extensions" schema) ------------

create extension if not exists pg_trgm  with schema extensions;
create extension if not exists unaccent with schema extensions;

-- 2. Folding used for search_text and for search queries ---------------------
-- lower case, ß → ss, accents removed (unaccent). Same function on both sides of a search.

create or replace function public.vocab_fold(p text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select lower(extensions.unaccent('extensions.unaccent'::regdictionary,
                                   replace(replace(coalesce(p, ''), 'ß', 'ss'), 'ẞ', 'ss')));
$$;

grant execute on function public.vocab_fold(text) to anon, authenticated, service_role;

-- 3. Table ------------------------------------------------------------------

-- New words get ids from 12241 on; 1–12240 are the existing ids (words.json "n").
create sequence if not exists public.vocabulary_id_seq as int start with 12241 minvalue 12241;

create table if not exists public.vocabulary (
  id                   int primary key default nextval('public.vocabulary_id_seq'),
  lemma                text not null,
  article              text,
  plural               text,
  pos                  text,
  level                public.cefr_level,
  importance           smallint,
  uk                   text not null default '',
  en                   text,
  alt_uk               text[] not null default '{}',
  alt_en               text[] not null default '{}',
  ipa                  text,
  praeteritum          text,
  perfekt              text,
  steigerung           text,
  rektion              text,
  example_de           text,
  example_uk           text,
  notes                text,
  freq_rank            int,
  freq_class           smallint,
  rank_source          public.rank_source,
  unverified_fields    text[] not null default '{}',
  status               public.vocab_status not null default 'active',
  needs_classification boolean not null default true,
  search_text          text not null default '',
  created_by           uuid references public.profiles (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint vocabulary_lemma_len      check (char_length(btrim(lemma)) between 1 and 120),
  constraint vocabulary_article        check (article in ('der', 'die', 'das')),
  constraint vocabulary_pos            check (pos in ('Substantiv', 'Verb', 'Adjektiv', 'Adverb', 'Präposition',
                                                      'Pronomen', 'Konjunktion', 'Interjektion', 'Numerale',
                                                      'Artikel', 'Partikel', 'Wendung')),
  constraint vocabulary_importance     check (importance between 1 and 5),
  constraint vocabulary_freq_rank      check (freq_rank > 0),
  constraint vocabulary_freq_class     check (freq_class between 0 and 40),
  constraint vocabulary_active_complete check (status <> 'active'
                                              or (pos is not null and level is not null and btrim(uk) <> '')),
  constraint vocabulary_text_len       check (char_length(uk) <= 500 and char_length(coalesce(en, '')) <= 500
                                              and char_length(coalesce(plural, '')) <= 200
                                              and char_length(coalesce(ipa, '')) <= 200
                                              and char_length(coalesce(praeteritum, '')) <= 200
                                              and char_length(coalesce(perfekt, '')) <= 200
                                              and char_length(coalesce(steigerung, '')) <= 200
                                              and char_length(coalesce(rektion, '')) <= 500
                                              and char_length(coalesce(example_de, '')) <= 1000
                                              and char_length(coalesce(example_uk, '')) <= 1000
                                              and char_length(coalesce(notes, '')) <= 2000),
  constraint vocabulary_alt_len        check (cardinality(alt_uk) <= 20 and cardinality(alt_en) <= 20),
  constraint vocabulary_unverified     check (unverified_fields <@ array['uk', 'en', 'pos', 'level', 'article',
                                              'plural', 'rank', 'ipa', 'example', 'forms']::text[])
);

alter sequence public.vocabulary_id_seq owned by public.vocabulary.id;

comment on table public.vocabulary is 'Shared vocabulary (ADR 0001). Never deleted: archive instead. id = words.json n; new ids from 12241.';
comment on column public.vocabulary.search_text is 'vocab_fold(lemma, article+lemma, plural, uk, en, alt_*), maintained by trigger.';
comment on column public.vocabulary.unverified_fields is 'Fields that still need a human check; non-empty = needs review.';

-- 4. Indexes (SCHEMA.md §2.2) ------------------------------------------------

create unique index if not exists vocabulary_lemma_pos_article_uq
  on public.vocabulary (lower(lemma), coalesce(pos, ''), coalesce(article, ''))
  where status in ('active', 'proposed');
create index if not exists vocabulary_rank_idx     on public.vocabulary (freq_rank, id) where status = 'active';
create index if not exists vocabulary_level_idx    on public.vocabulary (level);
create index if not exists vocabulary_pos_idx      on public.vocabulary (pos);
create index if not exists vocabulary_updated_idx  on public.vocabulary (updated_at, id);
create index if not exists vocabulary_status_idx   on public.vocabulary (status);
create index if not exists vocabulary_lower_lemma_idx on public.vocabulary (lower(lemma));
create index if not exists vocabulary_search_trgm  on public.vocabulary using gin (search_text extensions.gin_trgm_ops);
create index if not exists vocabulary_created_by_idx on public.vocabulary (created_by) where created_by is not null;

-- 5. Row trigger: clean text, search_text, updated_at, needs_classification --

create or replace function public.vocabulary_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.lemma       := btrim(new.lemma);
  new.article     := nullif(btrim(new.article), '');
  new.plural      := nullif(btrim(new.plural), '');
  new.pos         := nullif(btrim(new.pos), '');
  new.uk          := btrim(coalesce(new.uk, ''));
  new.en          := nullif(btrim(new.en), '');
  new.ipa         := nullif(btrim(new.ipa), '');
  new.praeteritum := nullif(btrim(new.praeteritum), '');
  new.perfekt     := nullif(btrim(new.perfekt), '');
  new.steigerung  := nullif(btrim(new.steigerung), '');
  new.rektion     := nullif(btrim(new.rektion), '');
  new.example_de  := nullif(btrim(new.example_de), '');
  new.example_uk  := nullif(btrim(new.example_uk), '');
  new.notes       := nullif(btrim(new.notes), '');
  new.alt_uk      := coalesce(array(select distinct btrim(x) from unnest(new.alt_uk) x where btrim(x) <> ''), '{}');
  new.alt_en      := coalesce(array(select distinct btrim(x) from unnest(new.alt_en) x where btrim(x) <> ''), '{}');
  new.unverified_fields := coalesce(array(select distinct x from unnest(new.unverified_fields) x order by x), '{}');

  new.search_text := public.vocab_fold(concat_ws(' ',
    new.lemma,
    case when new.article is not null then new.article || ' ' || new.lemma end,
    new.plural, new.uk, new.en,
    array_to_string(new.alt_uk, ' '), array_to_string(new.alt_en, ' ')));

  if tg_op = 'UPDATE' then
    new.updated_at := now();
    new.created_at := old.created_at;
    if new.lemma is distinct from old.lemma or new.uk is distinct from old.uk or new.pos is distinct from old.pos then
      new.needs_classification := true;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists vocabulary_before_write on public.vocabulary;
create trigger vocabulary_before_write
  before insert or update on public.vocabulary
  for each row execute function public.vocabulary_before_write();

-- 6. Words are never deleted (CLAUDE.md): archive instead --------------------

create or replace function public.vocabulary_block_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'vocabulary rows are never deleted; set status = ''archived'' instead'
    using errcode = '42501';
end;
$$;

drop trigger if exists vocabulary_block_delete on public.vocabulary;
create trigger vocabulary_block_delete
  before delete on public.vocabulary
  for each row execute function public.vocabulary_block_delete();

drop trigger if exists vocabulary_block_truncate on public.vocabulary;
create trigger vocabulary_block_truncate
  before truncate on public.vocabulary
  for each statement execute function public.vocabulary_block_delete();

-- 7. Audit log (SCHEMA.md §2.7), append-only, written only by the trigger ----

create table if not exists public.vocabulary_audit_log (
  id             bigint generated always as identity primary key,
  vocab_id       int not null references public.vocabulary (id),
  actor_id       uuid references public.profiles (id) on delete set null,
  action         public.audit_action not null,
  changed_fields text[],
  old_row        jsonb,
  new_row        jsonb,
  source         text not null,
  at             timestamptz not null default now(),
  constraint vocabulary_audit_source check (source in ('admin_ui', 'import', 'proposal'))
);

create index if not exists vocabulary_audit_vocab_idx on public.vocabulary_audit_log (vocab_id, at desc);
create index if not exists vocabulary_audit_actor_idx on public.vocabulary_audit_log (actor_id, at desc);
create index if not exists vocabulary_audit_at_idx    on public.vocabulary_audit_log (at desc);

-- Source: set by the RPCs with set_config('dwl.audit_source', …, true); otherwise
-- 'admin_ui' for a signed-in caller and 'import' for direct database sessions.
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
  where k not in ('updated_at', 'needs_classification') and (o -> k) is distinct from (n -> k);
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

revoke execute on function public.vocabulary_audit() from public, anon, authenticated;

drop trigger if exists vocabulary_audit on public.vocabulary;
create trigger vocabulary_audit
  after insert or update on public.vocabulary
  for each row execute function public.vocabulary_audit();

-- 8. Privileges ----------------------------------------------------------------
-- Everyone may read (RLS narrows it). Writes: admins only (RLS), and only content
-- columns; status changes go through admin_vocab_set_status() so they are audited
-- with the right action. No delete for anyone.

revoke all on table public.vocabulary from public, anon, authenticated;
grant select on table public.vocabulary to anon, authenticated;
grant insert (lemma, article, plural, pos, level, importance, uk, en, alt_uk, alt_en, ipa, praeteritum, perfekt,
              steigerung, rektion, example_de, example_uk, notes, freq_rank, freq_class, rank_source, unverified_fields)
  on table public.vocabulary to authenticated;
grant update (lemma, article, plural, pos, level, importance, uk, en, alt_uk, alt_en, ipa, praeteritum, perfekt,
              steigerung, rektion, example_de, example_uk, notes, freq_rank, freq_class, rank_source, unverified_fields)
  on table public.vocabulary to authenticated;
revoke all on sequence public.vocabulary_id_seq from public, anon, authenticated;
grant usage on sequence public.vocabulary_id_seq to authenticated;
grant all on table public.vocabulary to service_role;
grant all on sequence public.vocabulary_id_seq to service_role;

revoke all on table public.vocabulary_audit_log from public, anon, authenticated;
grant select on table public.vocabulary_audit_log to authenticated;
grant select on table public.vocabulary_audit_log to service_role;

-- 9. Row level security (SCHEMA.md §4) -----------------------------------------

alter table public.vocabulary enable row level security;
alter table public.vocabulary_audit_log enable row level security;

drop policy if exists vocabulary_select_anon on public.vocabulary;
create policy vocabulary_select_anon
  on public.vocabulary
  for select
  to anon
  using (status = 'active');

drop policy if exists vocabulary_select_auth on public.vocabulary;
create policy vocabulary_select_auth
  on public.vocabulary
  for select
  to authenticated
  using (status = 'active'
         or (created_by = (select auth.uid()) and status in ('proposed', 'rejected'))
         or (select public.is_admin()));

drop policy if exists vocabulary_insert_admin on public.vocabulary;
create policy vocabulary_insert_admin
  on public.vocabulary
  for insert
  to authenticated
  with check ((select public.is_admin()));

drop policy if exists vocabulary_update_admin on public.vocabulary;
create policy vocabulary_update_admin
  on public.vocabulary
  for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- No delete policy: words are archived (trigger above blocks deletes anyway).

drop policy if exists vocabulary_audit_select_admin on public.vocabulary_audit_log;
create policy vocabulary_audit_select_admin
  on public.vocabulary_audit_log
  for select
  to authenticated
  using ((select public.is_admin()));
