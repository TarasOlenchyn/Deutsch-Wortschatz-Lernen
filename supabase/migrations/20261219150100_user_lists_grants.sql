-- Session 12 fix: exact grants on the «Мої добірки» tables.
-- 20261219150000_user_lists.sql granted the needed rights but did not revoke Supabase's
-- default privileges, so `authenticated` also had TRUNCATE (which bypasses RLS),
-- REFERENCES and TRIGGER, and table-wide UPDATE on user_list_items. Found by
-- supabase/tests/security.sql right after the migration (tables were still empty).
-- Same pattern as every other table: revoke all, then grant exactly what RLS guards.
-- Idempotent.

revoke all on table public.user_lists      from public, anon, authenticated;
revoke all on table public.user_list_items from public, anon, authenticated;

grant select, insert, delete on table public.user_lists      to authenticated;
grant update (name)          on table public.user_lists      to authenticated;
grant select, insert, delete on table public.user_list_items to authenticated;

grant all on table public.user_lists      to service_role;
grant all on table public.user_list_items to service_role;

-- The identity sequence needs no client grant (identity values are generated internally).
revoke all on sequence public.user_lists_id_seq from public, anon, authenticated;
