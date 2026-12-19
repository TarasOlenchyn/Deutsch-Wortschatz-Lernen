-- Session 8: tags and topic classification — tables, view, triggers, seed taxonomy.
-- docs/SCHEMA.md §2.9–2.11, §4; docs/ROADMAP.md row 8; PROMPTS.md «Сесія 8».
--
-- * tags / tag_parents: the taxonomy (pos, gender, grammar, topic, subtopic). A subtopic has
--   one primary parent (tags.parent_id, for the tree) and may have extra parents
--   (tag_parents), e.g. «Software» under «Technologie» and «IT».
-- * POS and gender are DERIVED, never stored as assignments: tags of type pos/gender carry
--   the vocabulary value they stand for in `rule_value` ('Substantiv', 'der', …) and the view
--   vocab_tags adds them from vocabulary.pos / vocabulary.article. A trigger refuses
--   manual assignments of such tags. (Deviation from SCHEMA §2.9: the extra column
--   rule_value replaces a hard-coded slug ↔ value mapping.)
-- * tag_assignments: topic/subtopic/grammar tags per word, source rule|ai|admin, confidence,
--   status auto|verified|needs_review. AI assignments with confidence < 0.7 are always
--   needs_review (trigger).
-- * classification_log: append-only; EVERY insert/update/delete of tag_assignments is
--   logged by a trigger, whatever the path (import, admin RPC, SQL editor).
-- * vocabulary: needs_classification is set on insert and on changes of lemma/uk/pos
--   (session-3 trigger, restated here); a change of needs_classification alone no longer
--   moves updated_at, so marking words classified does not make every client re-download
--   the vocabulary (ADR 0001 delta sync).
--
-- Idempotent: tables/indexes "if not exists", functions "create or replace", policies
-- dropped and recreated, seed rows "on conflict do nothing" (admin edits are kept).

-- 1. tags -------------------------------------------------------------------------

create table if not exists public.tags (
  id          int generated always as identity primary key,
  slug        text not null unique,
  type        public.tag_type not null,
  name_de     text not null,
  name_uk     text not null,
  name_en     text not null,
  description text,
  parent_id   int references public.tags (id) on delete restrict,
  rule_value  text,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint tags_slug_format check (slug ~ '^[a-z0-9-]+$' and char_length(slug) <= 60),
  constraint tags_names_len check (char_length(name_de) between 1 and 80 and char_length(name_uk) between 1 and 80
                                   and char_length(name_en) between 1 and 80),
  constraint tags_description_len check (description is null or char_length(description) <= 500),
  constraint tags_rule_value check ((rule_value is not null) = (type in ('pos', 'gender'))),
  constraint tags_parent_self check (parent_id is null or parent_id <> id)
);

comment on table public.tags is 'Tag taxonomy. pos/gender tags are derived from vocabulary (rule_value), never assigned.';
comment on column public.tags.rule_value is 'pos: vocabulary.pos value; gender: vocabulary.article value. NULL for other types.';

create index if not exists tags_type_idx   on public.tags (type);
create index if not exists tags_parent_idx on public.tags (parent_id);
create unique index if not exists tags_rule_value_uq on public.tags (type, rule_value) where rule_value is not null;

create table if not exists public.tag_parents (
  tag_id    int not null references public.tags (id) on delete cascade,
  parent_id int not null references public.tags (id) on delete cascade,
  primary key (tag_id, parent_id),
  constraint tag_parents_self check (tag_id <> parent_id)
);

create index if not exists tag_parents_parent_idx on public.tag_parents (parent_id);

-- Structure rules: topics are roots; a subtopic needs a topic/subtopic parent; pos, gender
-- and grammar tags have no parent; no cycles over parent_id ∪ tag_parents.
create or replace function public.tags_check_tree()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  p_type public.tag_type;
  cyc    boolean;
begin
  new.slug := lower(btrim(new.slug));
  new.name_de := btrim(new.name_de);
  new.name_uk := btrim(new.name_uk);
  new.name_en := btrim(new.name_en);
  new.description := nullif(btrim(new.description), '');
  if tg_op = 'UPDATE' then
    new.updated_at := now();
    new.created_at := old.created_at;
    if old.type in ('pos', 'gender') and (new.type is distinct from old.type or new.slug is distinct from old.slug
                                          or new.rule_value is distinct from old.rule_value) then
      raise exception 'slug, type and rule of a derived tag cannot change' using errcode = '22023';
    end if;
    if new.type is distinct from old.type and old.type not in ('pos', 'gender') and new.type in ('pos', 'gender') then
      raise exception 'a tag cannot become a derived pos/gender tag' using errcode = '22023';
    end if;
  end if;
  if new.type = 'subtopic' and new.parent_id is null then
    raise exception 'a subtopic needs a parent' using errcode = '22023';
  end if;
  if new.type in ('pos', 'gender', 'grammar', 'topic') and new.parent_id is not null then
    raise exception 'only subtopics have a parent' using errcode = '22023';
  end if;
  if new.parent_id is not null then
    select type into p_type from public.tags where id = new.parent_id;
    if p_type not in ('topic', 'subtopic') then
      raise exception 'the parent must be a topic or subtopic' using errcode = '22023';
    end if;
    if tg_op = 'UPDATE' then
      with recursive up(id) as (
        select new.parent_id
        union
        select x.pid from up join (
          select t.id, t.parent_id as pid from public.tags t where t.parent_id is not null
          union all
          select tp.tag_id, tp.parent_id from public.tag_parents tp) x on x.id = up.id
      )
      select exists (select 1 from up where id = new.id) into cyc;
      if cyc then
        raise exception 'this parent would create a cycle' using errcode = '22023';
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists tags_check_tree on public.tags;
create trigger tags_check_tree
  before insert or update on public.tags
  for each row execute function public.tags_check_tree();

create or replace function public.tag_parents_check()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  c_type public.tag_type;
  p_type public.tag_type;
  cyc    boolean;
begin
  select type into c_type from public.tags where id = new.tag_id;
  select type into p_type from public.tags where id = new.parent_id;
  if c_type <> 'subtopic' or p_type not in ('topic', 'subtopic') then
    raise exception 'extra parents link a subtopic to a topic or subtopic' using errcode = '22023';
  end if;
  with recursive up(id) as (
    select new.parent_id
    union
    select x.pid from up join (
      select t.id, t.parent_id as pid from public.tags t where t.parent_id is not null
      union all
      select tp.tag_id, tp.parent_id from public.tag_parents tp) x on x.id = up.id
  )
  select exists (select 1 from up where id = new.tag_id) into cyc;
  if cyc then
    raise exception 'this parent would create a cycle' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists tag_parents_check on public.tag_parents;
create trigger tag_parents_check
  before insert or update on public.tag_parents
  for each row execute function public.tag_parents_check();

-- 2. tag_assignments --------------------------------------------------------------

create table if not exists public.tag_assignments (
  vocab_id    int not null references public.vocabulary (id) on delete restrict,
  tag_id      int not null references public.tags (id) on delete restrict,
  source      public.tag_source not null,
  confidence  numeric(3, 2),
  status      public.tag_status not null,
  assigned_by uuid references public.profiles (id) on delete set null,
  batch_id    text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (vocab_id, tag_id),
  constraint tag_assignments_confidence check (confidence is null or confidence between 0 and 1),
  constraint tag_assignments_batch_len check (batch_id is null or char_length(batch_id) <= 60)
);

create index if not exists tag_assignments_tag_idx    on public.tag_assignments (tag_id);
create index if not exists tag_assignments_status_idx on public.tag_assignments (status) where status <> 'verified';

create or replace function public.tag_assignments_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  t public.tag_type;
begin
  select type into t from public.tags where id = new.tag_id;
  if t in ('pos', 'gender') then
    raise exception 'part of speech and gender are derived from the word; they cannot be assigned'
      using errcode = '22023';
  end if;
  if new.source = 'ai' and new.status = 'auto' and coalesce(new.confidence, 0) < 0.7 then
    new.status := 'needs_review';
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

drop trigger if exists tag_assignments_before_write on public.tag_assignments;
create trigger tag_assignments_before_write
  before insert or update on public.tag_assignments
  for each row execute function public.tag_assignments_before_write();

-- 3. classification_log (append-only) ----------------------------------------------

create table if not exists public.classification_log (
  id         bigint generated always as identity primary key,
  vocab_id   int not null references public.vocabulary (id),
  tag_id     int references public.tags (id) on delete set null,
  action     text not null,
  source     public.tag_source not null,
  old        jsonb,
  new        jsonb,
  confidence numeric(3, 2),
  batch_id   text,
  model      text,
  actor_id   uuid references public.profiles (id) on delete set null,
  at         timestamptz not null default now(),
  constraint classification_log_action check (action in ('add', 'remove', 'update', 'accept', 'reject'))
);

comment on table public.classification_log is
  'Append-only. Every change of tag_assignments, written by trigger. action reject = an admin refused the tag; imports never re-add it.';

create index if not exists classification_log_vocab_idx on public.classification_log (vocab_id, at desc);
create index if not exists classification_log_batch_idx on public.classification_log (batch_id);
create index if not exists classification_log_at_idx    on public.classification_log (at desc);
create index if not exists classification_log_reject_idx on public.classification_log (vocab_id, tag_id) where action = 'reject';

create or replace function public.classification_log_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'classification_log is append-only' using errcode = '42501';
  end if;
  -- Only the foreign keys may null tag_id / actor_id (tag or account deleted).
  if new.id = old.id and new.vocab_id = old.vocab_id and new.action = old.action and new.source = old.source
     and new.old is not distinct from old.old and new.new is not distinct from old.new and new.at = old.at
     and new.batch_id is not distinct from old.batch_id and new.model is not distinct from old.model
     and new.confidence is not distinct from old.confidence
     and (new.tag_id is not distinct from old.tag_id or new.tag_id is null)
     and (new.actor_id is not distinct from old.actor_id or new.actor_id is null) then
    return new;
  end if;
  raise exception 'classification_log is append-only' using errcode = '42501';
end;
$$;

drop trigger if exists classification_log_immutable on public.classification_log;
create trigger classification_log_immutable
  before update or delete on public.classification_log
  for each row execute function public.classification_log_immutable();

-- Logging trigger. The RPCs say what they are doing with set_config(…, true):
--   dwl.class_action  'accept' | 'reject' (otherwise add/update/remove from the operation)
--   dwl.class_model   model name of an AI batch
create or replace function public.tag_assignments_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  act   text := nullif(current_setting('dwl.class_action', true), '');
  mdl   text := nullif(current_setting('dwl.class_model', true), '');
begin
  if actor is not null and not exists (select 1 from public.profiles where id = actor) then
    actor := null;
  end if;
  if tg_op = 'INSERT' then
    insert into public.classification_log (vocab_id, tag_id, action, source, old, new, confidence, batch_id, model, actor_id)
    values (new.vocab_id, new.tag_id, 'add', new.source, null,
            jsonb_build_object('status', new.status, 'confidence', new.confidence, 'source', new.source),
            new.confidence, new.batch_id, mdl, actor);
    return new;
  elsif tg_op = 'UPDATE' then
    if (new.status, new.confidence, new.source, new.batch_id) is not distinct from
       (old.status, old.confidence, old.source, old.batch_id) then
      return new;
    end if;
    insert into public.classification_log (vocab_id, tag_id, action, source, old, new, confidence, batch_id, model, actor_id)
    values (new.vocab_id, new.tag_id,
            case when act = 'accept' then 'accept' else 'update' end, new.source,
            jsonb_build_object('status', old.status, 'confidence', old.confidence, 'source', old.source, 'batch_id', old.batch_id),
            jsonb_build_object('status', new.status, 'confidence', new.confidence, 'source', new.source, 'batch_id', new.batch_id),
            new.confidence, new.batch_id, mdl, actor);
    return new;
  else
    insert into public.classification_log (vocab_id, tag_id, action, source, old, new, confidence, batch_id, model, actor_id)
    values (old.vocab_id, old.tag_id,
            case when act = 'reject' then 'reject' else 'remove' end,
            case when act is not null or actor is not null then 'admin'::public.tag_source else old.source end,
            jsonb_build_object('status', old.status, 'confidence', old.confidence, 'source', old.source, 'batch_id', old.batch_id),
            null, old.confidence, old.batch_id, mdl, actor);
    return old;
  end if;
end;
$$;

revoke execute on function public.tag_assignments_log() from public, anon, authenticated;

drop trigger if exists tag_assignments_log on public.tag_assignments;
create trigger tag_assignments_log
  after insert or update or delete on public.tag_assignments
  for each row execute function public.tag_assignments_log();

-- 4. vocabulary: needs_classification ------------------------------------------------
-- Same function as in 20261218170000_vocabulary.sql, plus: INSERT always marks the word
-- as needing classification, and an UPDATE that changes nothing but needs_classification
-- keeps updated_at (no delta-sync churn when the import marks words classified).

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

  if tg_op = 'INSERT' then
    new.needs_classification := true;
  else
    new.created_at := old.created_at;
    if new.lemma is distinct from old.lemma or new.uk is distinct from old.uk or new.pos is distinct from old.pos then
      new.needs_classification := true;
    end if;
    if (to_jsonb(new) - array['needs_classification', 'updated_at']) = (to_jsonb(old) - array['needs_classification', 'updated_at']) then
      new.updated_at := old.updated_at;
    else
      new.updated_at := now();
    end if;
  end if;
  return new;
end;
$$;

-- 5. View vocab_tags: assignments ∪ derived POS and gender ------------------------------
-- security_invoker: callers see exactly what RLS on vocabulary / tag_assignments allows.

create or replace view public.vocab_tags
with (security_invoker = true) as
  select a.vocab_id, a.tag_id, a.source, a.confidence, a.status
    from public.tag_assignments a
  union all
  select v.id, t.id, 'rule'::public.tag_source, 1.00::numeric(3, 2), 'verified'::public.tag_status
    from public.vocabulary v
    join public.tags t on t.type = 'pos' and t.rule_value = v.pos
  union all
  select v.id, t.id, 'rule'::public.tag_source, 1.00::numeric(3, 2), 'verified'::public.tag_status
    from public.vocabulary v
    join public.tags t on t.type = 'gender' and t.rule_value = v.article;

comment on view public.vocab_tags is 'Tags per word: tag_assignments plus POS/gender derived from vocabulary.pos/article.';

-- 6. Privileges and RLS (SCHEMA §4) --------------------------------------------------

revoke all on table public.tags from public, anon, authenticated;
grant select on table public.tags to anon, authenticated;
grant insert (slug, type, name_de, name_uk, name_en, description, parent_id, sort_order),
      update (slug, type, name_de, name_uk, name_en, description, parent_id, sort_order),
      delete on table public.tags to authenticated;
grant all on table public.tags to service_role;

revoke all on table public.tag_parents from public, anon, authenticated;
grant select on table public.tag_parents to anon, authenticated;
grant insert, update, delete on table public.tag_parents to authenticated;
grant all on table public.tag_parents to service_role;

revoke all on table public.tag_assignments from public, anon, authenticated;
grant select on table public.tag_assignments to anon, authenticated;
grant insert (vocab_id, tag_id, source, confidence, status, assigned_by, batch_id),
      update (source, confidence, status, assigned_by, batch_id),
      delete on table public.tag_assignments to authenticated;
grant all on table public.tag_assignments to service_role;

revoke all on table public.classification_log from public, anon, authenticated;
grant select on table public.classification_log to authenticated;
grant select on table public.classification_log to service_role;

revoke all on table public.vocab_tags from public, anon, authenticated;
grant select on table public.vocab_tags to anon, authenticated, service_role;

alter table public.tags enable row level security;
alter table public.tag_parents enable row level security;
alter table public.tag_assignments enable row level security;
alter table public.classification_log enable row level security;

drop policy if exists tags_select_all on public.tags;
create policy tags_select_all on public.tags for select to anon, authenticated using (true);
drop policy if exists tags_insert_admin on public.tags;
create policy tags_insert_admin on public.tags for insert to authenticated with check ((select public.is_admin()));
drop policy if exists tags_update_admin on public.tags;
create policy tags_update_admin on public.tags for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists tags_delete_admin on public.tags;
create policy tags_delete_admin on public.tags for delete to authenticated using ((select public.is_admin()));

drop policy if exists tag_parents_select_all on public.tag_parents;
create policy tag_parents_select_all on public.tag_parents for select to anon, authenticated using (true);
drop policy if exists tag_parents_insert_admin on public.tag_parents;
create policy tag_parents_insert_admin on public.tag_parents for insert to authenticated with check ((select public.is_admin()));
drop policy if exists tag_parents_update_admin on public.tag_parents;
create policy tag_parents_update_admin on public.tag_parents for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists tag_parents_delete_admin on public.tag_parents;
create policy tag_parents_delete_admin on public.tag_parents for delete to authenticated using ((select public.is_admin()));

drop policy if exists tag_assignments_select_anon on public.tag_assignments;
create policy tag_assignments_select_anon on public.tag_assignments for select to anon
  using (exists (select 1 from public.vocabulary v where v.id = vocab_id and v.status = 'active'));
drop policy if exists tag_assignments_select_auth on public.tag_assignments;
create policy tag_assignments_select_auth on public.tag_assignments for select to authenticated
  using (exists (select 1 from public.vocabulary v where v.id = vocab_id and v.status = 'active')
         or (select public.is_admin()));
drop policy if exists tag_assignments_insert_admin on public.tag_assignments;
create policy tag_assignments_insert_admin on public.tag_assignments for insert to authenticated
  with check ((select public.is_admin()));
drop policy if exists tag_assignments_update_admin on public.tag_assignments;
create policy tag_assignments_update_admin on public.tag_assignments for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists tag_assignments_delete_admin on public.tag_assignments;
create policy tag_assignments_delete_admin on public.tag_assignments for delete to authenticated
  using ((select public.is_admin()));

drop policy if exists classification_log_select_admin on public.classification_log;
create policy classification_log_select_admin on public.classification_log for select to authenticated
  using ((select public.is_admin()));

-- 7. Seed taxonomy (PROMPTS.md «Сесія 8») ---------------------------------------------
-- on conflict do nothing: re-running never overwrites names an admin has edited.

insert into public.tags (slug, type, name_de, name_uk, name_en, rule_value, sort_order) values
  ('pos-substantiv',   'pos', 'Nomen',        'Іменник',         'Noun',         'Substantiv',   1),
  ('pos-verb',         'pos', 'Verb',         'Дієслово',        'Verb',         'Verb',         2),
  ('pos-adjektiv',     'pos', 'Adjektiv',     'Прикметник',      'Adjective',    'Adjektiv',     3),
  ('pos-adverb',       'pos', 'Adverb',       'Прислівник',      'Adverb',       'Adverb',       4),
  ('pos-praeposition', 'pos', 'Präposition',  'Прийменник',      'Preposition',  'Präposition',  5),
  ('pos-pronomen',     'pos', 'Pronomen',     'Займенник',       'Pronoun',      'Pronomen',     6),
  ('pos-konjunktion',  'pos', 'Konjunktion',  'Сполучник',       'Conjunction',  'Konjunktion',  7),
  ('pos-interjektion', 'pos', 'Interjektion', 'Вигук',           'Interjection', 'Interjektion', 8),
  ('pos-numerale',     'pos', 'Numerale',     'Числівник',       'Numeral',      'Numerale',     9),
  ('pos-artikel',      'pos', 'Artikel',      'Артикль',         'Article',      'Artikel',      10),
  ('pos-partikel',     'pos', 'Partikel',     'Частка',          'Particle',     'Partikel',     11),
  ('pos-wendung',      'pos', 'Wendung',      'Зворот',          'Phrase',       'Wendung',      12),
  ('gender-m', 'gender', 'Maskulin', 'Чоловічий рід', 'Masculine', 'der', 1),
  ('gender-f', 'gender', 'Feminin',  'Жіночий рід',   'Feminine',  'die', 2),
  ('gender-n', 'gender', 'Neutrum',  'Середній рід',  'Neuter',    'das', 3)
on conflict (slug) do nothing;

insert into public.tags (slug, type, name_de, name_uk, name_en, sort_order) values
  ('menschen',      'topic', 'Menschen',      'Люди',                 'People',              1),
  ('familie',       'topic', 'Familie',       'Сім''я',               'Family',              2),
  ('emotionen',     'topic', 'Emotionen',     'Емоції',               'Emotions',            3),
  ('kommunikation', 'topic', 'Kommunikation', 'Спілкування',          'Communication',       4),
  ('gesundheit',    'topic', 'Gesundheit',    'Здоров''я',            'Health',              5),
  ('essen',         'topic', 'Essen',         'Їжа',                  'Food',                6),
  ('trinken',       'topic', 'Trinken',       'Напої',                'Drinks',              7),
  ('kleidung',      'topic', 'Kleidung',      'Одяг',                 'Clothing',            8),
  ('haus',          'topic', 'Haus',          'Дім',                  'House and home',      9),
  ('wohnung',       'topic', 'Wohnung',       'Житло',                'Flat and housing',    10),
  ('arbeit',        'topic', 'Arbeit',        'Робота',               'Work',                11),
  ('beruf',         'topic', 'Beruf',         'Професії',             'Occupations',         12),
  ('bildung',       'topic', 'Bildung',       'Освіта',               'Education',           13),
  ('technologie',   'topic', 'Technologie',   'Технології',           'Technology',          14),
  ('it',            'topic', 'IT',            'ІТ',                   'IT',                  15),
  ('tiere',         'topic', 'Tiere',         'Тварини',              'Animals',             16),
  ('natur',         'topic', 'Natur',         'Природа',              'Nature',              17),
  ('umwelt',        'topic', 'Umwelt',        'Довкілля',             'Environment',         18),
  ('wetter',        'topic', 'Wetter',        'Погода',               'Weather',             19),
  ('verkehr',       'topic', 'Verkehr',       'Транспорт',            'Transport and traffic', 20),
  ('reisen',        'topic', 'Reisen',        'Подорожі',             'Travel',              21),
  ('freizeit',      'topic', 'Freizeit',      'Дозвілля',             'Leisure',             22),
  ('sport',         'topic', 'Sport',         'Спорт',                'Sport',               23),
  ('politik',       'topic', 'Politik',       'Політика',             'Politics',            24),
  ('wirtschaft',    'topic', 'Wirtschaft',    'Економіка',            'Economy',             25),
  ('finanzen',      'topic', 'Finanzen',      'Фінанси',              'Finance',             26),
  ('verwaltung',    'topic', 'Verwaltung',    'Установи й документи', 'Public administration', 27),
  ('zeit',          'topic', 'Zeit',          'Час',                  'Time',                28)
on conflict (slug) do nothing;

insert into public.tags (slug, type, name_de, name_uk, name_en, parent_id, sort_order)
select s.slug, 'subtopic', s.de, s.uk, s.en, p.id, s.ord
from (values
  ('haustiere',       'tiere',       'Haustiere',       'Домашні тварини',          'Pets and farm animals', 1),
  ('wildtiere',       'tiere',       'Wildtiere',       'Дикі тварини',             'Wild animals',          2),
  ('voegel',          'tiere',       'Vögel',           'Птахи',                    'Birds',                 3),
  ('insekten',        'tiere',       'Insekten',        'Комахи',                   'Insects',               4),
  ('meerestiere',     'tiere',       'Meerestiere',     'Морські тварини',          'Sea animals',           5),
  ('computer',        'technologie', 'Computer',        'Комп''ютер',               'Computers',             1),
  ('software',        'technologie', 'Software',        'Програмне забезпечення',   'Software',              2),
  ('hardware',        'technologie', 'Hardware',        'Апаратне забезпечення',    'Hardware',              3),
  ('internet',        'technologie', 'Internet',        'Інтернет',                 'Internet',              4),
  ('ki',              'technologie', 'KI',              'Штучний інтелект',         'AI',                    5),
  ('buero',           'arbeit',      'Büro',            'Офіс',                     'Office',                1),
  ('bewerbung',       'arbeit',      'Bewerbung',       'Пошук роботи й заявка',    'Job application',       2),
  ('arbeitsvertrag',  'arbeit',      'Arbeitsvertrag',  'Трудовий договір',         'Employment contract',   3),
  ('arbeitsplatz',    'arbeit',      'Arbeitsplatz',    'Робоче місце',             'Workplace',             4),
  ('arbeitsmarkt',    'arbeit',      'Arbeitsmarkt',    'Ринок праці',              'Labour market',         5)
) as s(slug, parent, de, uk, en, ord)
join public.tags p on p.slug = s.parent
on conflict (slug) do nothing;

-- Computer, software, hardware, internet and AI also belong to «IT».
insert into public.tag_parents (tag_id, parent_id)
select c.id, p.id
from public.tags c, public.tags p
where c.slug in ('computer', 'software', 'hardware', 'internet', 'ki') and p.slug = 'it'
on conflict do nothing;
