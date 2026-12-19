-- Session 11b: split the card «der, die, das Erste» (id 77) into one card per gender
-- (Taras, 2026-12-19: «картку … der, die, das Erste треба виправити і розділити їх в окремі картки»).
--
-- * id 77 stays (IDs are never deleted or renumbered; its review history and progress stay
--   with it) and becomes «der Erste» — its example «Er war der Erste im Ziel.» is masculine.
-- * Two new cards: «die Erste» and «das Erste». Same DeReWo line (source_rank 2850) as the
--   combined entry, so both get the same rank source. Their translations and examples are
--   written by Claude and marked unverified («не перевірено»).
-- * Idempotent: the update only touches id 77 while it still has the combined lemma; the
--   inserts skip a card that already exists (lemma + article + pos).
-- The audit trigger records the changes (source 'import'); freq_rank is recomputed by the
-- vocabulary_positions triggers.

select set_config('dwl.audit_source', 'import', true);

-- Backup of the row before the change (schema "backup", as in 20261219160000).
create schema if not exists backup;
revoke all on schema backup from public, anon, authenticated;
do $$
begin
  if to_regclass('backup.vocabulary_77_20261219') is null then
    create table backup.vocabulary_77_20261219 as select * from public.vocabulary where id = 77;
    comment on table backup.vocabulary_77_20261219 is 'Card 77 «der, die, das Erste» before the split (session 11b).';
  end if;
end;
$$;
revoke all on table backup.vocabulary_77_20261219 from public, anon, authenticated;

update public.vocabulary
   set lemma = 'Erste',
       article = 'der',
       uk = 'перший (про людину)',
       plural = 'Ersten',
       unverified_fields = (select array_agg(distinct f) from unnest(coalesce(unverified_fields, '{}') || array['uk']) f),
       notes = concat_ws('; ', nullif(notes, ''), 'split from «der, die, das Erste» (session 11b)')
 where id = 77 and lemma = 'der, die, das Erste';

insert into public.vocabulary
  (lemma, article, pos, level, uk, en, plural, ipa, example_de, example_uk,
   freq_class, source_rank, rank_source, importance, status, unverified_fields, notes, needs_classification)
select x.lemma, x.article, 'Substantiv', s.level, x.uk, x.en, 'Ersten', s.ipa, x.example_de, x.example_uk,
       s.freq_class, s.source_rank, s.rank_source, s.importance, 'active',
       array['uk', 'en', 'example'], 'split from «der, die, das Erste» (session 11b); uk: Claude, not verified', true
  from (values
    ('Erste', 'die', 'перша (про людину)', 'the first (person, feminine)',
     'Sie war die Erste, die angerufen hat.', 'Вона першою зателефонувала.'),
    ('Erste', 'das', 'перше; найперше (про річ, подію)', 'the first (thing)',
     'Das Erste, was ich sah, war das Meer.', 'Перше, що я побачив, було море.')
  ) as x(lemma, article, uk, en, example_de, example_uk)
  cross join (select level, ipa, freq_class, source_rank, rank_source, importance
                from public.vocabulary where id = 77) s
 where not exists (select 1 from public.vocabulary v
                    where v.lemma = x.lemma and v.article = x.article and v.pos = 'Substantiv');
