-- Session 3: vocabulary RPCs: delta sync, proposals, admin functions.
-- Every admin_* function checks is_admin() itself and raises 42501 otherwise
-- (UI guards are convenience only). All SECURITY DEFINER functions use search_path = ''.

-- 1. Row shape for admin RPC input --------------------------------------------
-- Text fields from a jsonb object; arrays accept a JSON array or a "a; b, c" string.

create or replace function public.vocab_text_array(p jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case
    when p is null or jsonb_typeof(p) = 'null' then '{}'::text[]
    when jsonb_typeof(p) = 'array' then coalesce(array(select btrim(x) from jsonb_array_elements_text(p) x where btrim(x) <> ''), '{}')
    else coalesce(array(select btrim(x) from regexp_split_to_table(p #>> '{}', '\s*[;,/]\s*') x where btrim(x) <> ''), '{}')
  end;
$$;

-- 2. Delta sync for the client cache (ADR 0001) ----------------------------------
-- Keyset pagination on (updated_at, id): a bulk import gives thousands of rows the
-- same updated_at, so "updated_at > last" alone would skip rows between pages.
-- Archived words come back with data = null so clients can drop them; proposed and
-- rejected words are never returned (they stay private).

create or replace function public.vocab_delta(p_since timestamptz default '-infinity',
                                              p_after_id int default 0,
                                              p_limit int default 1000)
returns table (id int, status public.vocab_status, updated_at timestamptz, data jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id, v.status, v.updated_at,
         case when v.status = 'active'
              then to_jsonb(v) - array['search_text', 'status', 'created_by', 'needs_classification',
                                       'created_at', 'updated_at']
         end
  from public.vocabulary v
  where v.status in ('active', 'archived')
    and (v.updated_at, v.id) > (coalesce(p_since, '-infinity'::timestamptz), coalesce(p_after_id, 0))
  order by v.updated_at, v.id
  limit least(greatest(coalesce(p_limit, 1000), 1), 1000);
$$;

revoke execute on function public.vocab_delta(timestamptz, int, int) from public;
grant execute on function public.vocab_delta(timestamptz, int, int) to anon, authenticated, service_role;

-- 3. Proposals by users (SCHEMA.md §3) -------------------------------------------

create or replace function public.propose_word(p jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid    uuid := (select auth.uid());
  new_id int;
begin
  if uid is null or not public.is_active() then
    raise exception 'only active signed-in users can propose words' using errcode = '42501';
  end if;
  if (select count(*) from public.vocabulary
      where created_by = uid and created_at > now() - interval '1 day') >= 50 then
    raise exception 'proposal limit reached (50 per day)' using errcode = '54000';
  end if;
  if coalesce(btrim(p ->> 'lemma'), '') = '' then
    raise exception 'lemma is required' using errcode = '23502';
  end if;

  perform set_config('dwl.audit_source', 'proposal', true);
  insert into public.vocabulary (lemma, article, plural, pos, level, uk, en, alt_uk, alt_en,
                                 praeteritum, perfekt, example_de, example_uk, notes,
                                 status, created_by)
  values (p ->> 'lemma', p ->> 'article', p ->> 'plural', p ->> 'pos', (nullif(p ->> 'level', ''))::public.cefr_level,
          coalesce(p ->> 'uk', ''), p ->> 'en',
          public.vocab_text_array(p -> 'alt_uk'), public.vocab_text_array(p -> 'alt_en'),
          p ->> 'praeteritum', p ->> 'perfekt', p ->> 'example_de', p ->> 'example_uk', p ->> 'notes',
          'proposed', uid)
  returning id into new_id;
  return new_id;
end;
$$;

revoke execute on function public.propose_word(jsonb) from public, anon;
grant execute on function public.propose_word(jsonb) to authenticated;

-- 4. Admin guard ------------------------------------------------------------------

create or replace function public.vocab_require_admin()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
end;
$$;

revoke execute on function public.vocab_require_admin() from public, anon;
grant execute on function public.vocab_require_admin() to authenticated;

-- 5. Admin: search / list ----------------------------------------------------------
-- p_view: 'all' | 'duplicates' (same lemma more than once among active/proposed)
--         | 'incomplete' (active, missing en or rank, or unverified fields) | 'proposed'.
-- Supports PostgREST order/range/count on top (returns setof vocabulary).

create or replace function public.admin_vocab_search(p_q text default null,
                                                     p_view text default 'all',
                                                     p_status public.vocab_status default null,
                                                     p_pos text default null,
                                                     p_level public.cefr_level default null,
                                                     p_rank_min int default null,
                                                     p_rank_max int default null)
returns setof public.vocabulary
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  q text := nullif(public.vocab_fold(btrim(coalesce(p_q, ''))), '');
begin
  perform public.vocab_require_admin();
  return query
  select v.* from public.vocabulary v
  where (q is null or v.search_text like '%' || q || '%' or v.id::text = q)
    and (p_status is null or v.status = p_status)
    and (p_pos is null or v.pos = p_pos)
    and (p_level is null or v.level = p_level)
    and (p_rank_min is null or v.freq_rank >= p_rank_min)
    and (p_rank_max is null or v.freq_rank <= p_rank_max)
    and case coalesce(p_view, 'all')
      when 'proposed' then v.status = 'proposed'
      when 'incomplete' then v.status = 'active'
        and (v.en is null or v.freq_rank is null or cardinality(v.unverified_fields) > 0)
      when 'duplicates' then v.status in ('active', 'proposed') and exists (
        select 1 from public.vocabulary d
        where lower(d.lemma) = lower(v.lemma) and d.id <> v.id and d.status in ('active', 'proposed'))
      else true
    end;
end;
$$;

revoke execute on function public.admin_vocab_search(text, text, public.vocab_status, text, public.cefr_level, int, int) from public, anon;
grant execute on function public.admin_vocab_search(text, text, public.vocab_status, text, public.cefr_level, int, int) to authenticated;

create or replace function public.admin_vocab_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r jsonb;
begin
  perform public.vocab_require_admin();
  select jsonb_build_object(
    'active',     count(*) filter (where status = 'active'),
    'proposed',   count(*) filter (where status = 'proposed'),
    'rejected',   count(*) filter (where status = 'rejected'),
    'archived',   count(*) filter (where status = 'archived'),
    'incomplete', count(*) filter (where status = 'active'
                                   and (en is null or freq_rank is null or cardinality(unverified_fields) > 0)),
    'max_id',     max(id))
  into r from public.vocabulary;
  return r;
end;
$$;

revoke execute on function public.admin_vocab_stats() from public, anon;
grant execute on function public.admin_vocab_stats() to authenticated;

create or replace function public.admin_vocab_history(p_id int)
returns table (at timestamptz, action public.audit_action, source text, actor text,
               changed_fields text[], old_row jsonb, new_row jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.vocab_require_admin();
  return query
  select a.at, a.action, a.source, p.display_name, a.changed_fields, a.old_row, a.new_row
  from public.vocabulary_audit_log a
  left join public.profiles p on p.id = a.actor_id
  where a.vocab_id = p_id
  order by a.at desc, a.id desc
  limit 100;
end;
$$;

revoke execute on function public.admin_vocab_history(int) from public, anon;
grant execute on function public.admin_vocab_history(int) to authenticated;

-- 6. Admin: create / edit one word ---------------------------------------------------
-- p without "id" → new active word (id from the sequence). With "id" → update; only the
-- keys present in p change. Status is not changed here (admin_vocab_set_status).

create or replace function public.admin_vocab_save(p jsonb)
returns public.vocabulary
language plpgsql
security definer
set search_path = ''
as $$
declare
  r   public.vocabulary;
  vid int := nullif(p ->> 'id', '')::int;
begin
  perform public.vocab_require_admin();
  perform set_config('dwl.audit_source', 'admin_ui', true);

  if vid is null then
    insert into public.vocabulary (lemma, article, plural, pos, level, importance, uk, en, alt_uk, alt_en, ipa,
                                   praeteritum, perfekt, steigerung, rektion, example_de, example_uk, notes,
                                   freq_rank, freq_class, rank_source, unverified_fields, created_by)
    values (p ->> 'lemma', p ->> 'article', p ->> 'plural', p ->> 'pos', (nullif(p ->> 'level', ''))::public.cefr_level,
            (nullif(p ->> 'importance', ''))::smallint, coalesce(p ->> 'uk', ''), p ->> 'en',
            public.vocab_text_array(p -> 'alt_uk'), public.vocab_text_array(p -> 'alt_en'), p ->> 'ipa',
            p ->> 'praeteritum', p ->> 'perfekt', p ->> 'steigerung', p ->> 'rektion',
            p ->> 'example_de', p ->> 'example_uk', p ->> 'notes',
            (nullif(p ->> 'freq_rank', ''))::int, (nullif(p ->> 'freq_class', ''))::smallint,
            case when nullif(p ->> 'freq_rank', '') is not null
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
    freq_rank   = case when p ? 'freq_rank'   then (nullif(p ->> 'freq_rank', ''))::int else v.freq_rank end,
    freq_class  = case when p ? 'freq_class'  then (nullif(p ->> 'freq_class', ''))::smallint else v.freq_class end,
    rank_source = case
                    when p ? 'rank_source' then (nullif(p ->> 'rank_source', ''))::public.rank_source
                    when p ? 'freq_rank' and (nullif(p ->> 'freq_rank', ''))::int is distinct from v.freq_rank
                      then case when nullif(p ->> 'freq_rank', '') is null then null else 'manual'::public.rank_source end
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

revoke execute on function public.admin_vocab_save(jsonb) from public, anon;
grant execute on function public.admin_vocab_save(jsonb) to authenticated;

-- 7. Admin: status transitions (approve / reject / archive / restore) -----------------
-- Allowed: proposed → active | rejected | archived; active → archived;
--          archived → active; rejected → proposed. Others are skipped.
-- Approve skips words that are not complete (pos, level, uk). Returns the changed ids.

create or replace function public.admin_vocab_set_status(p_ids int[], p_status public.vocab_status)
returns int[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  done int[];
begin
  perform public.vocab_require_admin();
  perform set_config('dwl.audit_source', 'admin_ui', true);
  if cardinality(p_ids) > 2000 then
    raise exception 'at most 2000 ids per call' using errcode = '54000';
  end if;
  with upd as (
    update public.vocabulary v set status = p_status
    where v.id = any (p_ids)
      and (   (v.status = 'proposed' and p_status in ('active', 'rejected', 'archived'))
           or (v.status = 'active'   and p_status = 'archived')
           or (v.status = 'archived' and p_status = 'active')
           or (v.status = 'rejected' and p_status = 'proposed'))
      and (p_status <> 'active' or (v.pos is not null and v.level is not null and btrim(v.uk) <> ''))
      -- approving/restoring must not collide with another active/proposed word
      and (p_status not in ('active', 'proposed') or not exists (
            select 1 from public.vocabulary d
            where d.id <> v.id and d.status in ('active', 'proposed')
              and lower(d.lemma) = lower(v.lemma) and coalesce(d.pos, '') = coalesce(v.pos, '')
              and coalesce(d.article, '') = coalesce(v.article, '')))
    returning v.id
  )
  select coalesce(array_agg(id order by id), '{}') into done from upd;
  return done;
end;
$$;

revoke execute on function public.admin_vocab_set_status(int[], public.vocab_status) from public, anon;
grant execute on function public.admin_vocab_set_status(int[], public.vocab_status) to authenticated;

-- 8. Admin: bulk import of new words (CSV/TSV in the admin page, DeReWo proposals) -----
-- p_rows: [{lemma, article, plural, pos, level, uk, en, alt_uk, alt_en, ipa, praeteritum,
--           perfekt, steigerung, rektion, example_de, example_uk, notes, freq_rank,
--           freq_class, rank_source, unverified_fields}, …] (max 2000).
-- A row is a duplicate when a word with the same lower(lemma) + pos + article exists in
-- any status (so rejected proposals are not proposed again). p_dry_run = preview only.
-- Returns [{i, result: new|duplicate|invalid, id, status, reason}].

create or replace function public.admin_vocab_import(p_rows jsonb,
                                                     p_status public.vocab_status default 'proposed',
                                                     p_dry_run boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  rec    jsonb;
  i      int := 0;
  res    jsonb := '[]'::jsonb;
  dup    record;
  new_id int;
  lem    text;
  pos_   text;
  art    text;
  seen   text[] := '{}';
  k      text;
begin
  perform public.vocab_require_admin();
  perform set_config('dwl.audit_source', 'import', true);
  if p_status not in ('active', 'proposed') then
    raise exception 'import status must be active or proposed' using errcode = '22023';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then
    raise exception 'p_rows must be an array of at most 2000 rows' using errcode = '54000';
  end if;

  for rec in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    lem  := btrim(coalesce(rec ->> 'lemma', ''));
    pos_ := nullif(btrim(coalesce(rec ->> 'pos', '')), '');
    art  := nullif(btrim(coalesce(rec ->> 'article', '')), '');
    k    := lower(lem) || '|' || coalesce(pos_, '') || '|' || coalesce(art, '');

    if lem = '' then
      res := res || jsonb_build_object('i', i, 'result', 'invalid', 'reason', 'lemma');
      continue;
    end if;
    if k = any (seen) then
      res := res || jsonb_build_object('i', i, 'result', 'duplicate', 'reason', 'file');
      continue;
    end if;
    seen := seen || k;

    select v.id, v.status into dup from public.vocabulary v
    where lower(v.lemma) = lower(lem) and coalesce(v.pos, '') = coalesce(pos_, '')
      and coalesce(v.article, '') = coalesce(art, '')
    order by (v.status = 'active') desc, v.id
    limit 1;
    if found then
      res := res || jsonb_build_object('i', i, 'result', 'duplicate', 'id', dup.id, 'status', dup.status);
      continue;
    end if;

    if p_status = 'active' and (pos_ is null or nullif(rec ->> 'level', '') is null
                                or coalesce(btrim(rec ->> 'uk'), '') = '') then
      res := res || jsonb_build_object('i', i, 'result', 'invalid', 'reason', 'incomplete');
      continue;
    end if;

    if p_dry_run then
      res := res || jsonb_build_object('i', i, 'result', 'new');
      continue;
    end if;

    begin
      insert into public.vocabulary (lemma, article, plural, pos, level, importance, uk, en, alt_uk, alt_en, ipa,
                                     praeteritum, perfekt, steigerung, rektion, example_de, example_uk, notes,
                                     freq_rank, freq_class, rank_source, unverified_fields, status, created_by)
      values (lem, art, rec ->> 'plural', pos_, (nullif(rec ->> 'level', ''))::public.cefr_level,
              (nullif(rec ->> 'importance', ''))::smallint, coalesce(rec ->> 'uk', ''), rec ->> 'en',
              public.vocab_text_array(rec -> 'alt_uk'), public.vocab_text_array(rec -> 'alt_en'), rec ->> 'ipa',
              rec ->> 'praeteritum', rec ->> 'perfekt', rec ->> 'steigerung', rec ->> 'rektion',
              rec ->> 'example_de', rec ->> 'example_uk', rec ->> 'notes',
              (nullif(rec ->> 'freq_rank', ''))::int, (nullif(rec ->> 'freq_class', ''))::smallint,
              case when nullif(rec ->> 'freq_rank', '') is not null
                   then coalesce((nullif(rec ->> 'rank_source', ''))::public.rank_source, 'manual') end,
              public.vocab_text_array(rec -> 'unverified_fields'), p_status, (select auth.uid()))
      returning id into new_id;
      res := res || jsonb_build_object('i', i, 'result', 'new', 'id', new_id);
    exception
      when check_violation or invalid_text_representation or not_null_violation
           or numeric_value_out_of_range or unique_violation then
        res := res || jsonb_build_object('i', i, 'result', 'invalid', 'reason', sqlerrm);
    end;
  end loop;
  return res;
end;
$$;

revoke execute on function public.admin_vocab_import(jsonb, public.vocab_status, boolean) from public, anon;
grant execute on function public.admin_vocab_import(jsonb, public.vocab_status, boolean) to authenticated;

-- 9. Admin: one-time import of the existing base with its ids (tools/import_vocab.py) --
-- Keeps id = words.json "n" (only ids below 12241 are accepted). Existing rows are left
-- alone unless p_overwrite = true, so re-running the import never undoes admin edits.
-- Returns {inserted, updated, unchanged, skipped}.

create or replace function public.admin_vocab_import_base(p_rows jsonb, p_overwrite boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ins int := 0;
  upd int := 0;
  total int;
begin
  perform public.vocab_require_admin();
  perform set_config('dwl.audit_source', 'import', true);
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then
    raise exception 'p_rows must be an array of at most 2000 rows' using errcode = '54000';
  end if;
  total := jsonb_array_length(p_rows);
  if exists (select 1 from jsonb_array_elements(p_rows) r
             where (r ->> 'id') is null or (r ->> 'id')::int not between 1 and 12240) then
    raise exception 'base import accepts only ids 1–12240' using errcode = '22023';
  end if;

  create temporary table if not exists pg_temp.vocab_import_rows (like public.vocabulary including defaults) on commit drop;
  truncate pg_temp.vocab_import_rows;
  insert into pg_temp.vocab_import_rows (id, lemma, article, plural, pos, level, importance, uk, en, alt_uk, alt_en,
                                         ipa, praeteritum, perfekt, steigerung, rektion, example_de, example_uk,
                                         notes, freq_rank, freq_class, rank_source, unverified_fields, status)
  select (r ->> 'id')::int, r ->> 'lemma', nullif(r ->> 'article', ''), nullif(r ->> 'plural', ''), r ->> 'pos',
         (r ->> 'level')::public.cefr_level, (nullif(r ->> 'importance', ''))::smallint, coalesce(r ->> 'uk', ''),
         nullif(r ->> 'en', ''), public.vocab_text_array(r -> 'alt_uk'), public.vocab_text_array(r -> 'alt_en'),
         nullif(r ->> 'ipa', ''), nullif(r ->> 'praeteritum', ''), nullif(r ->> 'perfekt', ''),
         nullif(r ->> 'steigerung', ''), nullif(r ->> 'rektion', ''), nullif(r ->> 'example_de', ''),
         nullif(r ->> 'example_uk', ''), nullif(r ->> 'notes', ''),
         (nullif(r ->> 'freq_rank', ''))::int, (nullif(r ->> 'freq_class', ''))::smallint,
         (nullif(r ->> 'rank_source', ''))::public.rank_source, public.vocab_text_array(r -> 'unverified_fields'),
         'active'
  from jsonb_array_elements(p_rows) r;

  insert into public.vocabulary (id, lemma, article, plural, pos, level, importance, uk, en, alt_uk, alt_en, ipa,
                                 praeteritum, perfekt, steigerung, rektion, example_de, example_uk, notes,
                                 freq_rank, freq_class, rank_source, unverified_fields, status)
  select id, lemma, article, plural, pos, level, importance, uk, en, alt_uk, alt_en, ipa,
         praeteritum, perfekt, steigerung, rektion, example_de, example_uk, notes,
         freq_rank, freq_class, rank_source, unverified_fields, status
  from pg_temp.vocab_import_rows
  on conflict (id) do nothing;
  get diagnostics ins = row_count;

  if p_overwrite then
    update public.vocabulary v set
      lemma = t.lemma, article = t.article, plural = t.plural, pos = t.pos, level = t.level,
      importance = t.importance, uk = t.uk, en = t.en, alt_uk = t.alt_uk, alt_en = t.alt_en, ipa = t.ipa,
      praeteritum = t.praeteritum, perfekt = t.perfekt, steigerung = t.steigerung, rektion = t.rektion,
      example_de = t.example_de, example_uk = t.example_uk, notes = t.notes, freq_rank = t.freq_rank,
      freq_class = t.freq_class, rank_source = t.rank_source, unverified_fields = t.unverified_fields
    from pg_temp.vocab_import_rows t
    where v.id = t.id
      and (v.lemma, v.article, v.plural, v.pos, v.level, v.importance, v.uk, v.en, v.alt_uk, v.alt_en, v.ipa,
           v.praeteritum, v.perfekt, v.steigerung, v.rektion, v.example_de, v.example_uk, v.notes,
           v.freq_rank, v.freq_class, v.rank_source, v.unverified_fields)
          is distinct from
          (t.lemma, t.article, t.plural, t.pos, t.level, t.importance, t.uk, t.en, t.alt_uk, t.alt_en, t.ipa,
           t.praeteritum, t.perfekt, t.steigerung, t.rektion, t.example_de, t.example_uk, t.notes,
           t.freq_rank, t.freq_class, t.rank_source, t.unverified_fields);
    get diagnostics upd = row_count;
  end if;

  return jsonb_build_object('inserted', ins, 'updated', upd, 'unchanged', total - ins - upd);
end;
$$;

revoke execute on function public.admin_vocab_import_base(jsonb, boolean) from public, anon;
grant execute on function public.admin_vocab_import_base(jsonb, boolean) to authenticated;
