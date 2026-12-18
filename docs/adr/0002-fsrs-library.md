# ADR 0002 — FSRS library

Status: accepted (2026-12-18)

## Context

The spec forbids a hand-written FSRS. The frontend has no bundler. The same scheduler must run in the browser (interval preview, anonymous mode) and on the server (authoritative scheduling, ADR 0005).

Checked on 2026-12-18 in a browser page with no build step:

| Version | Published | Dependencies | Result |
|---|---|---|---|
| `ts-fsrs@5.4.2` | 2026-09-01 | none, single ESM file | `import … from 'https://cdn.jsdelivr.net/npm/ts-fsrs@5.4.2/+esm'` works; `fsrs()`, `createEmptyCard()`, `repeat()`, `next()` OK |
| `ts-fsrs@6.0.1` | 2026-11-22 | `@open-spaced-repetition/srs-kit@1.0.1` (5 extra module requests) | works, identical schedules; classic `Card`/`FSRS` API marked deprecated |

Test: new card, Good at 2026-12-18 10:00Z → due 10:10Z (learning step); Good again at due → due 2026-12-20 10:10Z, state Review, stability 2.31. Same in both versions.

## Decision

- Pin **`ts-fsrs@5.4.2`** (MIT).
  - Browser: importmap entry `"ts-fsrs": "https://cdn.jsdelivr.net/npm/ts-fsrs@5.4.2/+esm"`, imported only from `js/learn/fsrs.js`, cached by the SW.
  - Edge Function (Deno): `import { fsrs } from 'npm:ts-fsrs@5.4.2'`.
- Shared parameters (one constant in both places): `request_retention 0.9`, `maximum_interval 36500`, `enable_fuzz true`, `enable_short_term true`, `learning_steps ['1m','10m']`, `relearning_steps ['10m']`, default weights.
- Stored card fields (per ts-fsrs 5.4.2 `Card`): `due, stability, difficulty, elapsed_days, scheduled_days, learning_steps, reps, lapses, state (0 New, 1 Learning, 2 Review, 3 Relearning), last_review`.
- "Learned" = `state = 2 AND stability >= 21` (days).

## Consequences

- Version bumps must change the browser pin and the Edge Function import in the same commit.
- Moving to 6.x is a later ADR. The stored card format is the same minus `elapsed_days` (deprecated in 6.x), so no data migration is expected.
- With fuzz on, the previewed interval may differ from the server's by about a day; previews are labelled "≈".
