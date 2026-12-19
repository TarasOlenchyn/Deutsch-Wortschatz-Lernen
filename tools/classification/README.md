# Offline word classification (session 8)

Topic tags for the active vocabulary, assigned by Claude in a Claude Code session (no API key,
no Edge Function). Part of speech and gender are **not** classified here: the database derives
them from `vocabulary.pos` / `vocabulary.article` (`tags.rule_value`, view `vocab_tags`).

## Files

| File | What it is |
|---|---|
| `prepare.py` | splits an export of the active words into `input/batch_NNN.tsv` (git-ignored). Batch NNN = ids `(NNN-1)*300+1 … NNN*300` (41 batches for ids 1–12240) |
| `view.py N` | prints batch N compactly (id, word, POS, uk, en) for classifying |
| `src/batch_NNN.txt` | the decisions, one line per word (format below). Written by Claude; the source of truth |
| `build.py` | validates `src/*.txt` against the taxonomy in the migration and writes `batch_NNN.json` + `proposed_tags.tsv`. `--status` = done / todo / next batch |
| `batch_NNN.json` | `{batch, model, id_range, words, created, items: [{vocab_id, lemma, pos, tags, confidence, tag_confidence?, proposed_tags?, note}]}` |
| `proposals_meta.tsv` | names (de/uk/en) and reasons of proposed NEW topics |
| `proposed_tags.tsv` | proposals with word counts and example ids (generated). **Not imported** until Taras creates the tag |
| `import.py` | imports the JSON batches (see below) |

### Line format of `src/batch_NNN.txt`

```
<id> slug slug~0.6 +proposal @0.8 ! note
```

- `slug`: an existing topic/subtopic slug (max 3). `~0.6` = confidence of that tag only.
- `+slug`: a proposed new topic from `proposals_meta.tsv` (kept in `proposed_tags`).
- `@0.8`: confidence of the whole line (default 0.9 with tags, 0.85 without).
- `! note`: free note. Ids that are missing from a line are not in the batch (gaps in the ids).
- A line without tags = classified, no topic (function words, abstract words).

Rules used: 0–3 topic tags, only when clearly justified; a tag with confidence < 0.7 arrives
as `needs_review` (DB trigger); function words usually get no topic; no new slugs invented
outside `proposals_meta.tsv`.

## Resume

```
python -X utf8 tools/classification/build.py --status
python -X utf8 tools/classification/view.py 17      # the next batch
# write src/batch_017.txt, then
python -X utf8 tools/classification/build.py
```

The input TSVs come from a read-only export: `supabase db query --remote --read-only --output-format json
"select id, lemma, article, pos, uk, en, example_de from vocabulary where status='active' order by id"
> vocab_raw.json`, then `python -X utf8 tools/classification/prepare.py vocab_raw.json`.

## Import (after the session 8 migrations are applied)

Idempotent and safe to repeat: `classification_import()` never overwrites `verified` or admin
tags, never re-adds a tag an admin rejected, removes only AI tags that a newer batch no longer
proposes, and logs every change in `classification_log`.

```
python -X utf8 tools/classification/import.py                  # check the files only
python -X utf8 tools/classification/import.py --apply --dry-run-db   # sign in as admin, DB counts only
python -X utf8 tools/classification/import.py --apply          # import all batches
python -X utf8 tools/classification/import.py --apply --batches 17-20
```

Alternative without a password prompt: `import.py --sql import.sql` writes one SQL file;
run it with `supabase db query --remote --yes -f import.sql` (or paste it into the SQL editor).

After a proposal is approved (tag created in Admin → Класифікація → Дерево тегів with the same
slug), `import.py --apply --with-proposals` adds those tags to the words as `needs_review`.
