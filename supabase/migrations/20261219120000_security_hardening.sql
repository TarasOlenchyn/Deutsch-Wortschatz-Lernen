-- Session 10: fixes from the Supabase advisors (security + performance), 2026-12-19.
-- Idempotent: safe to run more than once. No data is changed.
--
-- 1. Covering indexes for the three foreign keys the performance advisor lists as
--    unindexed (lint 0001). They are used when a tag or an account is deleted
--    (ON DELETE SET NULL has to find the referencing rows) and by the admin log views.
-- 2. vocab_require_admin() is an internal guard called only from the SECURITY DEFINER
--    admin_vocab_* RPCs (they run as the owner, so they keep working). Signed-in users
--    no longer get it as a REST endpoint (/rest/v1/rpc/vocab_require_admin).
--
-- Checked and left as they are (see docs/TEST_REPORT.md):
-- * "SECURITY DEFINER function executable by anon/authenticated" for is_admin, is_active,
--   leaderboard, my_leaderboard_position, vocab_delta, propose_word and every admin_* RPC:
--   these are the public API by design; each admin_* RPC checks is_admin() and raises 42501
--   (supabase/tests/admin_rpc.sql, tags.sql, rls_vocabulary.sql).
-- * "Unused index": the database has one real user so far; the indexes serve the queue,
--   statistics and admin queries once there is traffic.
-- * "Leaked password protection": an Auth setting in the dashboard, not SQL.

create index if not exists classification_log_actor_idx   on public.classification_log (actor_id);
create index if not exists classification_log_tag_idx     on public.classification_log (tag_id);
create index if not exists tag_assignments_assigned_by_idx on public.tag_assignments (assigned_by);

revoke execute on function public.vocab_require_admin() from public, anon, authenticated;
grant  execute on function public.vocab_require_admin() to service_role;
