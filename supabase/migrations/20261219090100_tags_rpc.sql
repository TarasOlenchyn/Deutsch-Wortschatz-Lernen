-- Session 8: tag functions. docs/SCHEMA.md §3; docs/ROADMAP.md row 8.
--
-- Public:
--   tag_descendants(int[])        tag ids plus all their subtopics (parent_id ∪ tag_parents)
--   vocab_tag_map()               topic/grammar tag → word ids (auto + verified, active words) for the client cache
--   get_daily_queue(p_tag_ids, …) the session-4 queue, now with the tag filter
-- Internal (postgres / SQL editor only, used by tools/classification/import.py --sql):
--   classification_import(rows, batch, model, dry_run)
-- Admin (SECURITY DEFINER, authenticated only, is_admin() → 42501):
--   admin_classification_import, admin_tag_stats, admin_tag_save, admin_tag_delete,
--   admin_tag_assign, admin_tag_review, admin_tag_words, admin_tag_mark_pending,
--   admin_classification_log_list
--
-- Own error codes (js/core/errors.js):
--   DW003  the tag is still used by words (delete needs a reassignment target)
--   DW004  the tag still has subtopics
--
-- Filter semantics (Vocabulary page and get_daily_queue): tags are grouped by kind —
-- part of speech, gender, topic (topic + subtopic, each with all its subtopics), grammar.
-- A word matches when it matches at least one tag of EVERY group that has tags
-- (AND across groups, OR within a group). Only assignments with status auto or verified
-- count for learners; needs_review stays visible to admins only in the manager.

-- 1. tag_descendants ------------------------------------------------------------------

create or replace function public.tag_descendants(p_ids int[])
returns int[]
language sql
stable
security invoker
set search_path = ''
as $$
  with recursive down(id) as (
    select unnest(coalesce(p_ids, '{}'::int[]))
    union
    select x.child from down join (
      select t.id as child, t.parent_id as pid from public.tags t where t.parent_id is not null
      union all
      select tp.tag_id, tp.parent_id from public.tag_parents tp) x on x.pid = down.id
  )
  select coalesce(array_agg(id order by id), '{}'::int[]) from down;
$$;

grant execute on function public.tag_descendants(int[]) to anon, authenticated, service_role;

-- 2. vocab_tag_map --------------------------------------------------------------------

create or replace function public.vocab_tag_map()
returns table (tag_id int, vocab_ids int[])
language sql
stable
security invoker
set search_path = ''
as $$
  select a.tag_id, array_agg(a.vocab_id order by a.vocab_id)
  from public.tag_assignments a
  join public.vocabulary v on v.id = a.vocab_id and v.status = 'active'
  where a.status in ('auto', 'verified')
  group by a.tag_id
  order by a.tag_id;
$$;

grant execute on function public.vocab_tag_map() to anon, authenticated, service_role;

-- 3. Word filter helper ----------------------------------------------------------------
-- Splits tag ids into the groups described above. Unknown ids → 22023.

create or replace function public.tag_filter_groups(p_tag_ids int[])
returns table (pos_values text[], gender_values text[], topic_ids int[], grammar_ids int[])
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  ids int[] := array(select distinct x from unnest(coalesce(p_tag_ids, '{}'::int[])) x where x is not null);
  n   int;
  tp  int[];
begin
  select count(*) into n from public.tags t where t.id = any(ids);
  if n <> cardinality(ids) then
    raise exception 'unknown tag id' using errcode = '22023';
  end if;
  pos_values    := array(select t.rule_value from public.tags t where t.id = any(ids) and t.type = 'pos');
  gender_values := array(select t.rule_value from public.tags t where t.id = any(ids) and t.type = 'gender');
  tp            := array(select t.id from public.tags t where t.id = any(ids) and t.type in ('topic', 'subtopic'));
  topic_ids     := case when cardinality(tp) > 0 then public.tag_descendants(tp) else '{}'::int[] end;
  grammar_ids   := array(select t.id from public.tags t where t.id = any(ids) and t.type = 'grammar');
  return next;
end;
$$;

grant execute on function public.tag_filter_groups(int[]) to anon, authenticated, service_role;

-- 4. get_daily_queue with the tag filter ------------------------------------------------
-- Same order and limits as session 4 (ARCHITECTURE §2.4); p_tag_ids NULL or empty = all
-- words. With tags, reviews and new words are both limited to matching words; the corpus
-- setting and the daily new-word limit still apply. One FSRS state per word: a topic
-- session uses the same cards as the normal queue.

create or replace function public.get_daily_queue(p_tag_ids int[] default null, p_limit int default 100)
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
  use_tags  boolean := coalesce(cardinality(p_tag_ids), 0) > 0;
  g_pos     text[] := '{}';
  g_gender  text[] := '{}';
  g_topic   int[]  := '{}';
  g_grammar int[]  := '{}';
begin
  if uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  select p.tz, p.corpus_size, p.daily_new_limit into prof from public.profiles p where p.id = uid;
  if not found then
    raise exception 'profile not found' using errcode = '42501';
  end if;
  if use_tags then
    select f.pos_values, f.gender_values, f.topic_ids, f.grammar_ids
      into g_pos, g_gender, g_topic, g_grammar
      from public.tag_filter_groups(p_tag_ids) f;
  end if;
  day_start := public.local_day_start(t_now, prof.tz);
  day_end   := public.local_day_end(t_now, prof.tz);

  select greatest(0, prof.daily_new_limit - count(*))::int into new_left
    from public.user_word_progress u
   where u.user_id = uid and u.source = 'review' and u.first_reviewed_at >= day_start;

  return query
  with words as (
    select v.id, v.freq_rank
    from public.vocabulary v
    where v.status = 'active'
      and (prof.corpus_size is null or v.freq_rank <= prof.corpus_size)
      and (not use_tags or (
            (cardinality(g_pos) = 0 or v.pos = any(g_pos))
        and (cardinality(g_gender) = 0 or v.article = any(g_gender))
        and (cardinality(g_topic) = 0 or exists (
              select 1 from public.tag_assignments a
              where a.vocab_id = v.id and a.tag_id = any(g_topic) and a.status in ('auto', 'verified')))
        and (cardinality(g_grammar) = 0 or exists (
              select 1 from public.tag_assignments a
              where a.vocab_id = v.id and a.tag_id = any(g_grammar) and a.status in ('auto', 'verified')))))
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

revoke execute on function public.get_daily_queue(int[], int) from public, anon;
grant  execute on function public.get_daily_queue(int[], int) to authenticated, service_role;

-- 5. Import of offline / AI classification ----------------------------------------------
-- p_rows: [{"vocab_id": 12, "tags": ["tiere", "haustiere"], "confidence": 0.9,
--           "tag_confidence": {"haustiere": 0.6}, "note": "…"}, …]
-- Per word, for the topic/subtopic/grammar tags in "tags":
--   * new → insert (source ai; status needs_review when confidence < 0.7, else auto);
--   * existing verified or admin-made assignment → never touched;
--   * existing ai assignment → updated only when confidence/status/batch differ;
--   * a tag an admin rejected for this word (classification_log action reject) → skipped.
-- AI assignments (not verified) of this word that are no longer in "tags" are removed.
-- The word is marked classified (needs_classification = false).
-- Unknown slugs (e.g. not yet approved proposals) and non-active words are counted, skipped.
-- Every change is written to classification_log by the trigger. Idempotent: the same rows
-- twice → the second run changes nothing. p_dry_run: count only, write nothing.

create or replace function public.classification_import(p_rows jsonb, p_batch text, p_model text default null,
                                                        p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
  r        jsonb;
  v_vid    int;
  v_conf   numeric;
  v_tconf  jsonb;
  v_slug   text;
  v_tid    int;
  v_c      numeric(3, 2);
  v_st     public.tag_status;
  v_want   int[];
  cur      record;
  c_words int := 0; c_skip int := 0; c_add int := 0; c_upd int := 0; c_del int := 0; c_same int := 0;
  c_ver int := 0; c_adm int := 0; c_rej int := 0; c_unknown int := 0; c_marked int := 0;
  unknown  text[] := '{}';
begin
  if p_batch is null or p_batch !~ '^[a-z0-9_-]{1,60}$' then
    raise exception 'batch id must match [a-z0-9_-]{1,60}' using errcode = '22023';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) > 2000 then
    raise exception 'at most 2000 rows per call' using errcode = '22023';
  end if;
  perform set_config('dwl.class_action', '', true);
  perform set_config('dwl.class_model', coalesce(left(p_model, 100), ''), true);

  for r in select e from jsonb_array_elements(p_rows) e loop
    v_vid := (r ->> 'vocab_id')::int;
    if v_vid is null or not exists (select 1 from public.vocabulary v where v.id = v_vid and v.status = 'active') then
      c_skip := c_skip + 1;
      continue;
    end if;
    c_words := c_words + 1;
    v_conf  := coalesce((r ->> 'confidence')::numeric, 0);
    v_tconf := case when jsonb_typeof(r -> 'tag_confidence') = 'object' then r -> 'tag_confidence' else '{}'::jsonb end;
    v_want  := '{}';

    for v_slug in select jsonb_array_elements_text(case when jsonb_typeof(r -> 'tags') = 'array' then r -> 'tags' else '[]'::jsonb end) loop
      select t.id into v_tid from public.tags t where t.slug = v_slug and t.type in ('topic', 'subtopic', 'grammar');
      if v_tid is null then
        c_unknown := c_unknown + 1;
        if not (v_slug = any(unknown)) and cardinality(unknown) < 50 then unknown := unknown || v_slug; end if;
        continue;
      end if;
      v_want := v_want || v_tid;
      v_c  := round(least(greatest(coalesce((v_tconf ->> v_slug)::numeric, v_conf), 0), 1), 2);
      v_st := case when v_c < 0.7 then 'needs_review' else 'auto' end;
      select a.* into cur from public.tag_assignments a where a.vocab_id = v_vid and a.tag_id = v_tid;
      if found then
        if cur.status = 'verified' then
          c_ver := c_ver + 1;
        elsif cur.source = 'admin' then
          c_adm := c_adm + 1;
        elsif (cur.confidence, cur.status, cur.source, cur.batch_id) is not distinct from (v_c, v_st, 'ai'::public.tag_source, p_batch) then
          c_same := c_same + 1;
        else
          c_upd := c_upd + 1;
          if not p_dry_run then
            update public.tag_assignments a
               set source = 'ai', confidence = v_c, status = v_st, batch_id = p_batch, assigned_by = null
             where a.vocab_id = v_vid and a.tag_id = v_tid;
          end if;
        end if;
      elsif exists (select 1 from public.classification_log l
                    where l.vocab_id = v_vid and l.tag_id = v_tid and l.action = 'reject') then
        c_rej := c_rej + 1;
      else
        c_add := c_add + 1;
        if not p_dry_run then
          insert into public.tag_assignments (vocab_id, tag_id, source, confidence, status, batch_id)
          values (v_vid, v_tid, 'ai', v_c, v_st, p_batch);
        end if;
      end if;
    end loop;

    for cur in
      select a.tag_id from public.tag_assignments a join public.tags t on t.id = a.tag_id
      where a.vocab_id = v_vid and t.type in ('topic', 'subtopic', 'grammar')
        and a.source = 'ai' and a.status <> 'verified' and not (a.tag_id = any(v_want))
    loop
      c_del := c_del + 1;
      if not p_dry_run then
        delete from public.tag_assignments a where a.vocab_id = v_vid and a.tag_id = cur.tag_id;
      end if;
    end loop;

    if exists (select 1 from public.vocabulary v where v.id = v_vid and v.needs_classification) then
      c_marked := c_marked + 1;
      if not p_dry_run then
        update public.vocabulary v set needs_classification = false where v.id = v_vid;
      end if;
    end if;
  end loop;

  perform set_config('dwl.class_model', '', true);
  return jsonb_build_object('batch', p_batch, 'dry_run', p_dry_run, 'words', c_words, 'skipped_words', c_skip,
    'added', c_add, 'updated', c_upd, 'removed', c_del, 'unchanged', c_same, 'kept_verified', c_ver,
    'kept_admin', c_adm, 'skipped_rejected', c_rej, 'unknown_tags', c_unknown, 'unknown_slugs', to_jsonb(unknown),
    'marked_classified', c_marked);
end;
$$;

revoke execute on function public.classification_import(jsonb, text, text, boolean) from public, anon, authenticated;

create or replace function public.admin_classification_import(p_rows jsonb, p_batch text, p_model text default null,
                                                              p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  return public.classification_import(p_rows, p_batch, p_model, p_dry_run);
end;
$$;

revoke execute on function public.admin_classification_import(jsonb, text, text, boolean) from public, anon;
grant  execute on function public.admin_classification_import(jsonb, text, text, boolean) to authenticated;

-- 6. Admin: totals and taxonomy ------------------------------------------------------------

create or replace function public.admin_tag_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  res jsonb;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  with act as (
    select v.id, v.pos, v.article, v.needs_classification from public.vocabulary v where v.status = 'active'
  ), asg as (
    select a.* from public.tag_assignments a
    join act on act.id = a.vocab_id
    join public.tags t on t.id = a.tag_id and t.type in ('topic', 'subtopic', 'grammar')
  ), usage as (
    select t.id,
      case when t.type = 'pos' then (select count(*) from act where act.pos = t.rule_value)
           when t.type = 'gender' then (select count(*) from act where act.article = t.rule_value)
           else (select count(*) from asg where asg.tag_id = t.id) end as total,
      (select count(*) from asg where asg.tag_id = t.id and asg.status = 'auto') as auto,
      (select count(*) from asg where asg.tag_id = t.id and asg.status = 'verified') as verified,
      (select count(*) from asg where asg.tag_id = t.id and asg.status = 'needs_review') as needs_review
    from public.tags t
  )
  select jsonb_build_object(
    'words', (select count(*) from act),
    'classified', (select count(*) from act where not act.needs_classification),
    'pending', (select count(*) from act where act.needs_classification),
    'tagged', (select count(distinct vocab_id) from asg),
    'untagged', (select count(*) from act where not exists (select 1 from asg where asg.vocab_id = act.id)),
    'words_needs_review', (select count(distinct vocab_id) from asg where asg.status = 'needs_review'),
    'assignments', jsonb_build_object(
      'total', (select count(*) from asg),
      'auto', (select count(*) from asg where status = 'auto'),
      'verified', (select count(*) from asg where status = 'verified'),
      'needs_review', (select count(*) from asg where status = 'needs_review')),
    'batches', coalesce((select jsonb_agg(jsonb_build_object('batch_id', b.batch_id, 'n', b.n) order by b.batch_id)
                         from (select batch_id, count(*) n from asg where batch_id is not null group by batch_id) b), '[]'::jsonb),
    'tags', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'slug', t.slug, 'type', t.type, 'name_de', t.name_de, 'name_uk', t.name_uk, 'name_en', t.name_en,
        'description', t.description, 'parent_id', t.parent_id, 'sort_order', t.sort_order,
        'extra_parents', coalesce((select jsonb_agg(tp.parent_id order by tp.parent_id) from public.tag_parents tp where tp.tag_id = t.id), '[]'::jsonb),
        'usage', u.total, 'auto', u.auto, 'verified', u.verified, 'needs_review', u.needs_review)
        order by t.type, t.sort_order, t.slug)
      from public.tags t join usage u on u.id = t.id), '[]'::jsonb)
  ) into res;
  return res;
end;
$$;

revoke execute on function public.admin_tag_stats() from public, anon;
grant  execute on function public.admin_tag_stats() to authenticated;

-- Create (no id) or edit a tag. p: {id?, slug, type, name_de, name_uk, name_en, description,
-- parent_id, extra_parents: [ids], sort_order}. pos/gender tags cannot be created; for them
-- only names, description and sort order change.
create or replace function public.admin_tag_save(p jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id   int := nullif(p ->> 'id', '')::int;
  v_type public.tag_type;
  v_old  record;
  v_par  int := nullif(p ->> 'parent_id', '')::int;
  x      int;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if v_id is null then
    v_type := (p ->> 'type')::public.tag_type;
    if v_type in ('pos', 'gender') then
      raise exception 'part-of-speech and gender tags are fixed' using errcode = '22023';
    end if;
    insert into public.tags (slug, type, name_de, name_uk, name_en, description, parent_id, sort_order)
    values (p ->> 'slug', v_type, p ->> 'name_de', p ->> 'name_uk', p ->> 'name_en', p ->> 'description',
            v_par, coalesce((p ->> 'sort_order')::int, 0))
    returning id into v_id;
  else
    select * into v_old from public.tags t where t.id = v_id for update;
    if not found then
      raise exception 'tag not found' using errcode = 'P0002';
    end if;
    if v_old.type in ('pos', 'gender') then
      update public.tags t set name_de = coalesce(p ->> 'name_de', t.name_de), name_uk = coalesce(p ->> 'name_uk', t.name_uk),
             name_en = coalesce(p ->> 'name_en', t.name_en), description = p ->> 'description',
             sort_order = coalesce((p ->> 'sort_order')::int, t.sort_order)
       where t.id = v_id;
      return v_id;
    end if;
    v_type := coalesce((p ->> 'type')::public.tag_type, v_old.type);
    if v_type in ('pos', 'gender') then
      raise exception 'a tag cannot become a part-of-speech or gender tag' using errcode = '22023';
    end if;
    update public.tags t set slug = coalesce(p ->> 'slug', t.slug), type = v_type,
           name_de = coalesce(p ->> 'name_de', t.name_de), name_uk = coalesce(p ->> 'name_uk', t.name_uk),
           name_en = coalesce(p ->> 'name_en', t.name_en), description = p ->> 'description',
           parent_id = v_par, sort_order = coalesce((p ->> 'sort_order')::int, t.sort_order)
     where t.id = v_id;
  end if;
  if p ? 'extra_parents' then
    delete from public.tag_parents tp where tp.tag_id = v_id;
    if v_type = 'subtopic' then
      for x in select distinct (e)::int from jsonb_array_elements_text(coalesce(p -> 'extra_parents', '[]'::jsonb)) e loop
        if x is distinct from v_par then
          insert into public.tag_parents (tag_id, parent_id) values (v_id, x);
        end if;
      end loop;
    end if;
  end if;
  return v_id;
end;
$$;

revoke execute on function public.admin_tag_save(jsonb) from public, anon;
grant  execute on function public.admin_tag_save(jsonb) to authenticated;

-- Delete a tag. Used by words → DW003 unless p_reassign_to names another topic/subtopic/
-- grammar tag: its assignments then move there (as admin assignments; already present →
-- just removed). Subtopics → DW004 (move or delete them first). pos/gender: never.
create or replace function public.admin_tag_delete(p_tag_id int, p_reassign_to int default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t      record;
  tgt    record;
  moved  int := 0;
  n      int;
  uid    uuid := (select auth.uid());
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  select * into t from public.tags x where x.id = p_tag_id for update;
  if not found then
    raise exception 'tag not found' using errcode = 'P0002';
  end if;
  if t.type in ('pos', 'gender') then
    raise exception 'part-of-speech and gender tags are fixed' using errcode = '22023';
  end if;
  if exists (select 1 from public.tags x where x.parent_id = p_tag_id) then
    raise exception 'tag has subtopics' using errcode = 'DW004';
  end if;
  select count(*) into n from public.tag_assignments a where a.tag_id = p_tag_id;
  if n > 0 then
    if p_reassign_to is null then
      raise exception 'tag is used by % words', n using errcode = 'DW003';
    end if;
    select * into tgt from public.tags x where x.id = p_reassign_to;
    if not found or tgt.id = p_tag_id or tgt.type not in ('topic', 'subtopic', 'grammar') then
      raise exception 'invalid reassignment target' using errcode = '22023';
    end if;
    insert into public.tag_assignments (vocab_id, tag_id, source, confidence, status, assigned_by, batch_id)
    select a.vocab_id, p_reassign_to, 'admin', a.confidence, a.status, uid, a.batch_id
      from public.tag_assignments a
     where a.tag_id = p_tag_id
       and not exists (select 1 from public.tag_assignments b where b.vocab_id = a.vocab_id and b.tag_id = p_reassign_to);
    get diagnostics moved = row_count;
    delete from public.tag_assignments a where a.tag_id = p_tag_id;
  end if;
  delete from public.tags x where x.id = p_tag_id;
  return jsonb_build_object('deleted', p_tag_id, 'moved', moved, 'removed', n);
end;
$$;

revoke execute on function public.admin_tag_delete(int, int) from public, anon;
grant  execute on function public.admin_tag_delete(int, int) to authenticated;

-- 7. Admin: assignments ------------------------------------------------------------------

-- Bulk tag (p_remove false): admin assignment, status verified (an explicit admin action, so
-- it also confirms an existing AI tag). Bulk untag (p_remove true): logged as reject, so a
-- later import never adds the tag to these words again.
create or replace function public.admin_tag_assign(p_vocab_ids int[], p_tag_ids int[], p_remove boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  n   int := 0;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_vocab_ids), 0) = 0 or coalesce(cardinality(p_tag_ids), 0) = 0 then
    return jsonb_build_object('changed', 0);
  end if;
  if cardinality(p_vocab_ids) > 2000 or cardinality(p_tag_ids) > 20 then
    raise exception 'at most 2000 words and 20 tags per call' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_tag_ids) x left join public.tags t on t.id = x
             where t.id is null or t.type in ('pos', 'gender')) then
    raise exception 'unknown or derived tag' using errcode = '22023';
  end if;
  if p_remove then
    perform set_config('dwl.class_action', 'reject', true);
    delete from public.tag_assignments a where a.vocab_id = any(p_vocab_ids) and a.tag_id = any(p_tag_ids);
    get diagnostics n = row_count;
  else
    perform set_config('dwl.class_action', 'accept', true);
    insert into public.tag_assignments (vocab_id, tag_id, source, confidence, status, assigned_by)
    select v.id, t.x, 'admin', null, 'verified', uid
      from public.vocabulary v cross join unnest(p_tag_ids) t(x)
     where v.id = any(p_vocab_ids) and v.status in ('active', 'proposed')
    on conflict (vocab_id, tag_id) do update
      set status = 'verified', assigned_by = excluded.assigned_by
      where public.tag_assignments.status <> 'verified';
    get diagnostics n = row_count;
  end if;
  perform set_config('dwl.class_action', '', true);
  return jsonb_build_object('changed', n);
end;
$$;

revoke execute on function public.admin_tag_assign(int[], int[], boolean) from public, anon;
grant  execute on function public.admin_tag_assign(int[], int[], boolean) to authenticated;

-- Review: p_items = [{"vocab_id": 1, "tag_id": 2, "action": "accept" | "reject"}, …].
create or replace function public.admin_tag_review(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid  uuid := (select auth.uid());
  it   jsonb;
  acc  int := 0;
  rej  int := 0;
  n    int;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 1000 then
    raise exception 'items must be a JSON array of at most 1000 entries' using errcode = '22023';
  end if;
  for it in select e from jsonb_array_elements(p_items) e loop
    if it ->> 'action' = 'accept' then
      perform set_config('dwl.class_action', 'accept', true);
      update public.tag_assignments a set status = 'verified', assigned_by = uid
       where a.vocab_id = (it ->> 'vocab_id')::int and a.tag_id = (it ->> 'tag_id')::int and a.status <> 'verified';
      get diagnostics n = row_count;
      acc := acc + n;
    elsif it ->> 'action' = 'reject' then
      perform set_config('dwl.class_action', 'reject', true);
      delete from public.tag_assignments a
       where a.vocab_id = (it ->> 'vocab_id')::int and a.tag_id = (it ->> 'tag_id')::int;
      get diagnostics n = row_count;
      rej := rej + n;
    else
      raise exception 'action must be accept or reject' using errcode = '22023';
    end if;
  end loop;
  perform set_config('dwl.class_action', '', true);
  return jsonb_build_object('accepted', acc, 'rejected', rej);
end;
$$;

revoke execute on function public.admin_tag_review(jsonb) from public, anon;
grant  execute on function public.admin_tag_review(jsonb) to authenticated;

-- Word lists for the manager. p_view: review (has a needs_review tag), untagged (no topic/
-- grammar tag), pending (needs_classification), tag (has p_tag_id or one of its subtopics,
-- any status), all. p_q searches lemma/translations (vocab_fold), or an id.
create or replace function public.admin_tag_words(p_view text default 'review', p_tag_id int default null,
                                                  p_q text default null, p_limit int default 50, p_offset int default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_lim int := least(greatest(coalesce(p_limit, 50), 1), 1000);
  v_off int := greatest(coalesce(p_offset, 0), 0);
  q     text := nullif(btrim(coalesce(p_q, '')), '');
  q_id  int;
  tids  int[];
  res   jsonb;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_view not in ('review', 'untagged', 'pending', 'tag', 'all') then
    raise exception 'unknown view %', p_view using errcode = '22023';
  end if;
  if p_tag_id is not null then
    tids := public.tag_descendants(array[p_tag_id]);
  end if;
  if p_view = 'tag' and tids is null then
    raise exception 'tag view needs a tag' using errcode = '22023';
  end if;
  if q ~ '^[0-9]{1,9}$' then q_id := q::int; end if;
  if q is not null then q := '%' || public.vocab_fold(left(q, 100)) || '%'; end if;

  with base as (
    select v.* from public.vocabulary v
    where v.status = 'active'
      and (q is null or v.search_text like q or v.id = q_id)
      and case p_view
        when 'review' then exists (select 1 from public.tag_assignments a where a.vocab_id = v.id and a.status = 'needs_review'
                                   and (tids is null or a.tag_id = any(tids)))
        when 'untagged' then not exists (select 1 from public.tag_assignments a join public.tags t on t.id = a.tag_id
                                         where a.vocab_id = v.id and t.type in ('topic', 'subtopic', 'grammar'))
        when 'pending' then v.needs_classification
        when 'tag' then exists (select 1 from public.tag_assignments a where a.vocab_id = v.id and a.tag_id = any(tids))
        else (tids is null or exists (select 1 from public.tag_assignments a where a.vocab_id = v.id and a.tag_id = any(tids)))
      end
  ), page as (
    select * from base order by freq_rank nulls last, id limit v_lim offset v_off
  )
  select jsonb_build_object(
    'total', (select count(*) from base),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'lemma', p.lemma, 'article', p.article, 'pos', p.pos, 'level', p.level, 'uk', p.uk, 'en', p.en,
        'freq_rank', p.freq_rank, 'example_de', p.example_de, 'needs_classification', p.needs_classification,
        'tags', coalesce((select jsonb_agg(jsonb_build_object('tag_id', a.tag_id, 'slug', t.slug, 'status', a.status,
                    'source', a.source, 'confidence', a.confidence, 'batch_id', a.batch_id) order by t.type, t.sort_order)
                  from public.tag_assignments a join public.tags t on t.id = a.tag_id where a.vocab_id = p.id), '[]'::jsonb))
        order by p.freq_rank nulls last, p.id) from page p), '[]'::jsonb)
  ) into res;
  return res;
end;
$$;

revoke execute on function public.admin_tag_words(text, int, text, int, int) from public, anon;
grant  execute on function public.admin_tag_words(text, int, text, int, int) to authenticated;

-- "Reclassify selected": mark words as needing classification again. Their assignments
-- stay until the next classification run replaces the AI ones (verified ones stay anyway).
create or replace function public.admin_tag_mark_pending(p_vocab_ids int[])
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_vocab_ids), 0) > 5000 then
    raise exception 'at most 5000 words per call' using errcode = '22023';
  end if;
  update public.vocabulary v set needs_classification = true
   where v.id = any(coalesce(p_vocab_ids, '{}')) and v.status = 'active' and not v.needs_classification;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke execute on function public.admin_tag_mark_pending(int[]) from public, anon;
grant  execute on function public.admin_tag_mark_pending(int[]) to authenticated;

create or replace function public.admin_classification_log_list(p_vocab_id int default null, p_batch text default null,
                                                                p_limit int default 50, p_offset int default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_lim int := least(greatest(coalesce(p_limit, 50), 1), 500);
  v_off int := greatest(coalesce(p_offset, 0), 0);
  res   jsonb;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  with base as (
    select l.* from public.classification_log l
    where (p_vocab_id is null or l.vocab_id = p_vocab_id) and (p_batch is null or l.batch_id = p_batch)
  ), page as (
    select * from base order by at desc, id desc limit v_lim offset v_off
  )
  select jsonb_build_object(
    'total', (select count(*) from base),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'vocab_id', p.vocab_id, 'lemma', v.lemma, 'tag_id', p.tag_id, 'slug', t.slug, 'action', p.action,
        'source', p.source, 'old', p.old, 'new', p.new, 'confidence', p.confidence, 'batch_id', p.batch_id,
        'model', p.model, 'actor', pr.display_name, 'at', p.at) order by p.at desc, p.id desc)
      from page p join public.vocabulary v on v.id = p.vocab_id
      left join public.tags t on t.id = p.tag_id left join public.profiles pr on pr.id = p.actor_id), '[]'::jsonb)
  ) into res;
  return res;
end;
$$;

revoke execute on function public.admin_classification_log_list(int, text, int, int) from public, anon;
grant  execute on function public.admin_classification_log_list(int, text, int, int) to authenticated;
