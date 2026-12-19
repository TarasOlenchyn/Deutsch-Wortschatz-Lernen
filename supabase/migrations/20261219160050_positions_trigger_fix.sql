-- Session 11 fix: vocabulary_positions_trigger() referenced the transition table new_rows in the
-- same expression as the tg_op test. PL/pgSQL plans the whole expression, so the UPDATE trigger
-- (which has no transition table) failed with 42P01 "relation new_rows does not exist".
-- The transition table is now read only inside the INSERT branch.

create or replace function public.vocabulary_positions_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from new_rows where status = 'active') then
      return null;  -- proposals (propose_word) do not move positions
    end if;
  end if;
  perform public.vocab_recompute_positions();
  return null;
end;
$$;

revoke execute on function public.vocabulary_positions_trigger() from public, anon, authenticated;
