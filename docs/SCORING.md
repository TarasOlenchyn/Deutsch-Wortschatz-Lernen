# Scoring (leaderboard points)

Decision: [ADR 0004](adr/0004-leaderboard-points.md). Implemented in session 6 (`supabase/migrations/20261218200000_points_leaderboard.sql`). The same rules are shown to users at the bottom of the «Рейтинг» page.

## Where points come from

Points are written only by the database: `apply_review()` (called by the `submit-review` Edge Function with the service role) calls `award_points()` in the same transaction as the progress update. The browser never sends points; `anon`/`authenticated` have no INSERT/UPDATE/DELETE on `points_ledger` and cannot execute `award_points()` or `apply_review()`.

Every award is one row in `points_ledger` with a deterministic `event_key` and `UNIQUE (user_id, event_key)`; the insert is `ON CONFLICT DO NOTHING`. A replay of the same rating (same `client_review_id`) is stopped even earlier by `review_history`. So double clicks, retries and offline replays can never add points twice. `user_stats.points_total` is increased only when a row was actually inserted.

## Events

| Event | Points | Condition (evaluated on the server) | `event_key` |
|---|---|---|---|
| `learned` | +10 | the card reaches review state (2) with stability ≥ 21 days and the word had no `learned_at` yet | `learned:{vocab_id}` — once per word, ever |
| `review` | +2 | the card was not new, was due (`due_before` before the end of the review's local day in `profiles.tz`, same rule as the daily queue) and the rating is Hard, Good or Easy | `review:{vocab_id}:{local_date}` — at most once per card per day |
| `daily_goal` | +20 | this rating makes `daily_activity.reviews` reach `profiles.daily_goal` on its local day | `goal:{local_date}` |
| `streak7` | +50 | after the goal day, the current run of consecutive goal days has length 7, 14, 21 … | `streak7:{streak_start}:{n}` with n = length / 7 |

No points for: Again, not-due reviews, the first rating of a new word (it can earn `learned` later), practice modes (cards / test / quiz, which never call `apply_review`), progress imported by `import-local-progress` (`apply_migration` awards nothing; words imported as learned already have `learned_at`), deactivated accounts (`apply_review` raises 42501).

Details:
- A streak day is a local day with the daily goal reached; the streak is recomputed from `daily_activity` (`recompute_streak()`), so an offline rating for an earlier day is counted correctly. When such a replay joins two runs, the joined run has a new `streak_start` and gets its own bonuses for every multiple of 7 it covers (rare: replays are limited to 7 days).
- Changing point values later affects only new rows; awarded rows are never changed (an UPDATE trigger refuses even for `postgres`). Rows disappear only when the account is deleted (cascade).
- Points start with this migration (18 Dec 2026). Ratings before it are not back-filled.

## Boards

`leaderboard(p_period, p_limit)` (anon + authenticated) and `my_leaderboard_position(p_period)` (authenticated), both SECURITY DEFINER with `search_path = ''`.

| | |
|---|---|
| Periods | `week` = since Monday 00:00 Europe/Berlin (ISO week), `month` = since the 1st 00:00 Europe/Berlin, `all` |
| Points | sum of `points_ledger.points` with `occurred_at` (the rating time, not the arrival time) in the period; `all` uses `user_stats.points_total` |
| Learned | words whose `learned_at` falls in the period (`all`: every learned word, also imported ones) |
| Streak | current streak (goal days in a row ending today or yesterday in the user's time zone); the same in every period |
| Active days | the user's local days with at least one rating in the period |
| Ranked | `leaderboard_visible = true`, `status = 'active'`, points > 0 in the period; ties share a rank (`rank()`), ordered by points, then learned words, then name |
| Exposed | position, `display_name`, points, learned, streak, active days, `is_me`; never user id or e-mail |
| Own row | `my_leaderboard_position` always returns the caller's row, also when hidden; `pos` = 1 + ranked players with more points, NULL with 0 points or a deactivated account; `ranked` = number of ranked players (including the caller if they have points) |

Speed: no summary table yet. Measured on the live database (18 Dec 2026, few users): `leaderboard('all', 50)` 11 ms, `leaderboard('week', 50)` 7 ms. Indexes: `points_ledger (occurred_at)`, `(user_id, occurred_at)`, `user_word_progress (learned_at) where learned_at is not null`. A trigger-maintained summary table (ADR 0004) is the next step if the boards get slow.

Tests: `supabase/tests/points_idempotency.sql`, `supabase/tests/rls_leaderboard.sql`.
