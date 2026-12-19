-- Session 11 go-live check (read-only): supabase db query --remote --read-only -f supabase/tests/corpus_positions.sql
-- Every line must say PASS.

with a as (
  select id, freq_rank, source_rank, row_number() over (order by source_rank, id) as expect
  from public.vocabulary where status = 'active' and source_rank is not null
)
select 'positions 1..N without gaps, ordered by (source_rank, id)' as check_name,
       case when bool_and(freq_rank = expect) and count(*) = max(freq_rank) then 'PASS' else 'FAIL' end as result,
       count(*) as active_ranked
from a
union all
select 'no position on inactive or unranked words',
       case when count(*) = 0 then 'PASS' else 'FAIL' end, count(*)
from public.vocabulary where freq_rank is not null and (status <> 'active' or source_rank is null)
union all
select 'no word lost: every backed-up id still exists',
       case when count(*) = 0 then 'PASS' else 'FAIL' end, count(*)
from backup.vocabulary_20261219 b where not exists (select 1 from public.vocabulary v where v.id = b.id)
union all
select 'no active word deactivated by the import',
       case when count(*) = 0 then 'PASS' else 'FAIL' end, count(*)
from backup.vocabulary_20261219 b join public.vocabulary v on v.id = b.id
where b.status = 'active' and v.status <> 'active'
union all
select 'id 77 (der, die, das Erste) is no longer ranked like the article',
       case when (select source_rank from public.vocabulary where id = 77) = 2850 then 'PASS' else 'FAIL' end, 1
union all
select 'id 77 is «der Erste» after the split (20261219180100)',
       case when (select lemma || '/' || article from public.vocabulary where id = 77) = 'Erste/der' then 'PASS' else 'FAIL' end, 1
union all
select 'card 1 split into der / die / das articles (20261219180500)',
       case when (select count(*) from public.vocabulary where pos = 'Artikel' and article is null
                   and status = 'active' and lemma in ('der', 'die', 'das')) = 3
             and (select lemma from public.vocabulary where id = 1) = 'der' then 'PASS' else 'FAIL' end, 1
union all
select 'articles only on nouns',
       case when count(*) = 0 then 'PASS' else 'FAIL' end, count(*)
from public.vocabulary where article is not null and pos is not null and pos <> 'Substantiv'
union all
select 'every card still points to an existing word',
       case when count(*) = 0 then 'PASS' else 'FAIL' end, count(*)
from public.user_word_progress p where not exists (select 1 from public.vocabulary v where v.id = p.vocab_id);
