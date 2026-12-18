# ADR 0001 — Source of truth for vocabulary

Status: accepted (2026-12-18)

## Context

- 12,223 words, 1.8 MB JSON (525 KB gzip). Admins must edit words without a git commit. Users must be able to learn offline.
- PostgREST returns at most 1,000 rows per request by default; a cold full read from the DB is ~13 requests.
- Words 6,351–12,240 were added directly to `data/words.json`. The Google Sheet and `tools/convert.py` no longer describe the full base.

Options:
1. **Static JSON only** (status quo): fast, offline, but every admin edit needs a commit and users never see edits without a redeploy.
2. **Supabase table only**: always current, but 13 paged requests on every cold start and no offline mode on first visit.
3. **Supabase table is the truth, static snapshot is a cache, delta sync on top.**

## Decision

Option 3.

- `public.vocabulary` is the only editable source. IDs are the current `n`; new IDs come from a sequence starting at 12,241. IDs are never reused. Words are never hard-deleted: removal is `status = 'archived'`.
- `tools/export_vocab.py` writes `data/vocab-snapshot.json` (`{snapshot_at, max_id, fields, rows}`, active words only, same columnar format) using the public read access. It is regenerated and committed occasionally (e.g. after bulk imports), not on every edit.
- Client startup: read IndexedDB → if empty, fetch the snapshot (cached by the SW) → then `select … from vocabulary where updated_at > :last_sync order by updated_at, id` in pages of 1,000. Rows with `status <> 'active'` are removed from the local cache. `last_sync` is stored in IndexedDB.
- Admin pages always query the table directly.
- `tools/convert.py` is retired (kept in git history only). `data/words.json` stays until session 3 has imported and verified the table, then is replaced by the snapshot.

## Consequences

- Warm start reads only IndexedDB + one small delta query; cold start costs one gzip download, as today.
- Admin edits are visible to everyone on their next app start.
- `updated_at` must be maintained by trigger and indexed; soft delete is required for deltas to work.
- Proposed words (`status = 'proposed'`) are never in the snapshot and are visible only to admins and their author.
