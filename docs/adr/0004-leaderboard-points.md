# ADR 0004 — Idempotent leaderboard points in the database

Status: accepted (2026-12-18)

## Context

Points must never be computed or sent by the client. Retries, offline replays and double clicks must not double points.

## Decision

- `points_ledger(user_id, event_type, event_key, points, occurred_at, …)` with **`UNIQUE (user_id, event_key)`**. Every award is `INSERT … ON CONFLICT (user_id, event_key) DO NOTHING`. Rows are never updated or deleted.
- Awards happen only inside `apply_review()` (called by the `submit-review` Edge Function, ADR 0005), in the same transaction as the progress update. No other path can insert (no INSERT grant/policy for `authenticated`).
- Events (values from PROMPTS.md session 6):

  | Event | Points | Condition (all server-side) | `event_key` |
  |---|---|---|---|
  | `learned` | +10 | card reaches `state = 2 AND stability ≥ 21` and `learned_at` was NULL | `learned:{vocab_id}` (once per word, ever) |
  | `review` | +2 | `was_due` (`due_before ≤ reviewed_at`), rating ≥ 2 (Hard), card was not New | `review:{vocab_id}:{local_date}` (max once per card per day) |
  | `daily_goal` | +20 | `daily_activity.reviews` reaches `profiles.daily_goal` that day | `goal:{local_date}` |
  | `streak7` | +50 | current streak length becomes a multiple of 7 (7, 14, 21 …) | `streak7:{streak_start}:{length/7}` |

- No points for Again, for reviews that were not due, for imported/migrated progress, for practice modes, or for deactivated accounts.
- **Streak day** = a local day on which the daily goal was reached. Streak = consecutive streak days ending today or yesterday. A broken streak starts again with a new `streak_start`, so its bonuses are new keys.
- `local_date` = `reviewed_at` in the user's `profiles.tz`. Leaderboard periods use **Europe/Berlin**: ISO week `date_trunc('week', occurred_at AT TIME ZONE 'Europe/Berlin')`, month likewise. `occurred_at` = the review time (not the arrival time), so offline replays land in the right period.
- Reads: `leaderboard(period, limit)` and `my_leaderboard_position(period)` SECURITY DEFINER functions return only position, display_name, points, learned words, streak, active days, for `leaderboard_visible` and `status = 'active'` users (own row always for the caller). A summary table refreshed by trigger is added only if the views get slow (session 6 measures).

## Consequences

- Correctness relies on deterministic keys; re-running any trigger or replay is safe.
- Changing point values later affects only new rows; history stays as awarded.
- `docs/SCORING.md` (session 6) documents the formula for users.
