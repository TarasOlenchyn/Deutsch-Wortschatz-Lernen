-- Session 11b simplification (Taras, 2026-12-19: «Так, усе» — remove the corpus choice):
-- every learner learns from «Усі слова». The setting is gone from the interface; here the
-- stored values are cleared so the server queue (get_daily_queue) and the browser agree.
-- Started words, cards and review history are not touched.
-- Backup of the old values first (schema backup, as in 20261219160000). Idempotent.

create schema if not exists backup;
revoke all on schema backup from public, anon, authenticated;

do $$
begin
  if to_regclass('backup.profiles_corpus_20261219') is null then
    create table backup.profiles_corpus_20261219 as
      select id, corpus_size from public.profiles where corpus_size is not null;
    comment on table backup.profiles_corpus_20261219 is
      'profiles.corpus_size before session 11b set it to NULL («Усі слова» for everyone).';
  end if;
end;
$$;
revoke all on table backup.profiles_corpus_20261219 from public, anon, authenticated;

update public.profiles set corpus_size = null where corpus_size is not null;

comment on column public.profiles.corpus_size is
  'Rank-based corpus (freq_rank <= N). Not offered in the interface since session 11b; always NULL = all words.';
