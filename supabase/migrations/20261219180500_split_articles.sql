-- Session 11b: split card #1 «der, die, das» (definite article) into one card per gender
-- (Taras, 2026-12-19: «der, die, das / перше слово потрібно розділи на окремі картки»).
--
-- * id 1 stays (IDs are never deleted or renumbered; its review history and progress stay
--   with it) and becomes «der». Its example «Der Hund und die Katze …» starts with «der».
-- * Two new cards: «die» and «das». Same DeReWo line (source_rank 1) as the combined
--   entry. Their translations and examples are written by Claude and marked unverified
--   («не перевірено»); the reworded uk of id 1 is marked unverified too.
-- * Card #2 «der, die, das» (Pronomen, relative/demonstrative) is not touched.
-- * article stays NULL: these cards ARE the articles (no «der der»), and vocab_tags would
--   otherwise derive a noun gender for them.
-- * Idempotent: the update only touches id 1 while it still has the combined lemma; the
--   inserts skip a card that already exists (lemma + pos 'Artikel').
-- The audit trigger records the changes (source 'import'); freq_rank is recomputed by the
-- vocabulary_positions triggers.

select set_config('dwl.audit_source', 'import', true);

-- Backup of the row before the change (schema "backup", as in 20261219180100).
create schema if not exists backup;
revoke all on schema backup from public, anon, authenticated;
do $$
begin
  if to_regclass('backup.vocabulary_1_20261219') is null then
    create table backup.vocabulary_1_20261219 as select * from public.vocabulary where id = 1;
    comment on table backup.vocabulary_1_20261219 is 'Card 1 «der, die, das» (Artikel) before the split (session 11b).';
  end if;
end;
$$;
revoke all on table backup.vocabulary_1_20261219 from public, anon, authenticated;

update public.vocabulary
   set lemma = 'der',
       uk = 'означений артикль чоловічого роду',
       en = 'the (masculine)',
       ipa = '[deːɐ̯]',
       unverified_fields = (select array_agg(distinct f) from unnest(coalesce(unverified_fields, '{}') || array['uk']) f),
       notes = concat_ws('; ', nullif(notes, ''), 'split from «der, die, das» (session 11b)')
 where id = 1 and lemma = 'der, die, das' and pos = 'Artikel';

insert into public.vocabulary
  (lemma, article, pos, level, uk, en, plural, ipa, example_de, example_uk,
   freq_class, source_rank, rank_source, importance, status, unverified_fields, notes, needs_classification)
select x.lemma, null, 'Artikel', s.level, x.uk, x.en, null, x.ipa, x.example_de, x.example_uk,
       s.freq_class, s.source_rank, s.rank_source, s.importance, 'active',
       array['uk', 'en', 'example'], 'split from «der, die, das» (session 11b); uk: Claude, not verified', true
  from (values
    ('die', 'означений артикль жіночого роду; множини', 'the (feminine; plural)', '[diː]',
     'Die Katze schläft im Garten.', 'Кішка спить у саду.'),
    ('das', 'означений артикль середнього роду', 'the (neuter)', '[das]',
     'Das Kind spielt im Garten.', 'Дитина грається в саду.')
  ) as x(lemma, uk, en, ipa, example_de, example_uk)
  cross join (select level, freq_class, source_rank, rank_source, importance
                from public.vocabulary where id = 1) s
 where not exists (select 1 from public.vocabulary v
                    where v.lemma = x.lemma and v.pos = 'Artikel');
