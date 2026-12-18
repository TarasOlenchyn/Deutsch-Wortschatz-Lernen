# ADR 0005 — FSRS runs on the server (Edge Function `submit-review`)

Status: accepted (2026-12-18)

## Context

CLAUDE.md: points, statistics and streaks are computed server-side and never trusted from the client. ts-fsrs is JavaScript; Postgres cannot run it, and a SQL re-implementation of FSRS is forbidden. If the browser computed the new card and sent it, anyone could post `stability = 100` and collect "learned" points.

Alternatives considered:
- Client computes, DB checks plausibility: needs FSRS bounds in SQL (a partial FSRS), still forgeable within bounds.
- PL/v8 in Postgres: not available on current Supabase projects.

## Decision

- Edge Function `submit-review` (Deno, `npm:ts-fsrs@5.4.2`, same parameters as ADR 0002) is the only scheduler for logged-in users.
- Request: `POST { reviews: [ { client_review_id, vocab_id, rating 1–4, reviewed_at, typed_answer?, was_correct?, answer_mode } ] }`, 1–100 items, processed in order.
- Steps per item:
  1. Verify the JWT; reject if `profiles.status <> 'active'`.
  2. Load the current card (or `createEmptyCard`).
  3. Clamp `reviewed_at` to `[coalesce(last_review, now() − 7 days), now()]`.
  4. `scheduler.next(card, reviewed_at, rating)`.
  5. Call `apply_review(user_id, vocab_id, expected_reps, card_after, review_meta)` with the service role.
- `apply_review()` (SECURITY DEFINER, `search_path = ''`, EXECUTE granted to `service_role` only), in one transaction:
  - upserts `user_word_progress` only if `reps = expected_reps` (optimistic lock; on conflict the function reloads and retries once);
  - inserts `review_history` (`UNIQUE (user_id, client_review_id)` makes replays no-ops);
  - updates `daily_activity` and `user_stats`;
  - inserts `points_ledger` rows (ADR 0004).
- `import-local-progress` (also an Edge Function) applies the migration mapping from ARCHITECTURE.md §2.6 and replays anonymous review logs through ts-fsrs. It awards no points.
- The client uses ts-fsrs only for previews and anonymous mode, and queues ratings in IndexedDB so the UI never waits on the network.

## Consequences

- One extra hop per rating (~150–300 ms, hidden by the queue). Edge Function invocations count against the Supabase quota (one per batch).
- Service-role key lives only in Supabase function secrets.
- Offline ratings are accepted later with their real time, bounded to ≤ 7 days before arrival if the card has no earlier review.
