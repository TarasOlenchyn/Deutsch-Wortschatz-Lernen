# Corpora and frequency data

Facts computed from `data/words.json` at commit 3d1f4d6 (12,223 words). Rank `fr` = position in DeReWo `v-ww-bll-320000g-2012-12-31-1.0` (1 = most frequent).

## 1. Counts

| Rank filter | Words |
|---|---|
| `fr ≤ 1000` | 957 |
| `fr ≤ 2000` | 1,891 |
| `fr ≤ 3000` | 2,755 |
| **`fr ≤ 5000`** | **4,168** |
| **`fr ≤ 7000`** | **5,266** |
| **`fr ≤ 10000`** | **6,448** |
| **`fr ≤ 15000`** | **7,699** |
| `fr ≤ 20000` | 8,505 |
| `fr ≤ 50000` | 10,557 |
| `fr ≤ 100000` | 11,442 |
| `fr > 15000` | 4,284 |
| no rank | 240 |
| highest rank | 326,872 |

- 49 ranks are shared by two words each (homographs such as *der/die Leiter*). Ties are ordered by `id`.
- By level inside `fr ≤ 5000`: A1 680, A2 513, B1 1,292, B2+ 1,683.
- `fr > 15000` by level: A1 230, A2 320, B1 1,424, B2+ 2,310. So TOP-15000 alone would hide 2,000+ B1/B2+ textbook words: the "All words" option is required.
- Unranked by POS: Substantiv 169, Adjektiv 26, Pronomen 17, Numerale 8, Verb 6, Interjektion 6, Konjunktion 5, Adverb 3.

## 2. How corpora work (approved)

- `profiles.corpus_size ∈ {5000, 7000, 10000, 15000}` or `NULL` = All words. Default 5000.
- Rank-based: a word is in corpus N if `1 ≤ freq_rank ≤ N`. "All words" includes every active word, ranked or not.
- The selector always shows the real size, e.g. "TOP 5000 · 4,168 слів", computed live by `get_corpus_counts()`.
- New-card order: `freq_rank ASC NULLS LAST, level, id`.
- Changing the corpus never touches `user_word_progress`. Cards outside the corpus are hidden from queues and lists, keep their state and points, and reappear when the corpus grows.
- When missing frequent lemmas are approved (session 3), corpora grow toward their nominal size automatically; no user action needed.

## 3. Filling rank gaps

1. **Derived ranks** for the 240 unranked words, written with `rank_source = 'derived'` and flagged `rank` in `unverified_fields`:
   - multi-form entries ("jeder, jede, jedes", "unterer, untere, unteres") → rank of the base lemma in DeReWo;
   - comparatives/superlatives ("besser", "bester, beste, bestes") → rank of the positive form only if DeReWo lists the form separately; otherwise left `NULL`;
   - pronoun forms ("deren", "denen", "wem") → rank of the DeReWo lemma they belong to.
2. **Left unranked**: proper nouns ("Deutschland"), multi-word phrases ("um… zu"), anything without an unambiguous DeReWo match. They live only in "All words".
3. **Missing frequent lemmas**: DeReWo lemmas with rank ≤ 15,000 that are not in the base, excluding proper nouns, abbreviations and inflected forms, go to `data/missing_top15000.tsv` with a proposed translation and confidence, and into the admin queue as `status = 'proposed'`. Nothing is imported automatically.
4. The DeReWo source file is downloaded from the IDS Mannheim page in session 3 into `tools/derewo/` (git-ignored); version, SHA-256 and licence (CC BY-NC 3.0) go to `docs/DATA_SOURCES.md`.

## 4. Results of session 3 (`tools/derewo_gaps.py`, 2026-12-18)

- The old `tools/derewo.py` split DeReWo entries such as `jede(r,s)` or `kein(e,er,es)` at the comma, so their forms never matched. The new parser expands them (`jede(r,s)` → jede, jeder, jedes; `der/die/dasselbe` → derselbe, dieselbe, dasselbe).
- **Derived ranks: 26** of the 240 unranked words (`data/derived_ranks.tsv`): multi-form entries (jeder, welcher, letzter, weiterer → `weiter`, hintere → `hinter` ADJ, derselbe, derjenige …), forms listed by DeReWo (kein, äußerst, jegliche, irgendein, sämtlich, zweite, vierte, sechste, bester → `best(e,er,es)`), pronoun forms (deren, dessen, denen → der/die/das PRON; wem → wer; ein paar → paar PRON). Comparatives without their own DeReWo entry (besser, schlimmer, lieber) and ambiguous stems (unterer: DeReWo has `unter` only as ADV/PREP; achte: `acht` is the cardinal) stay `NULL`.
- **Still unranked: 214** (proper nouns, phrases like "um… zu", prefixes like "Haupt-", new loanwords, plural-only nouns). They are in "All words" only.
- **Missing TOP-15000 lemmas: 6,543** proposals (`data/missing_top15000.tsv`), 662 excluded automatically; 181 carry translations from `tools/candidates.tsv`, the rest have none and wait for the admin. See [DATA_SOURCES.md](DATA_SOURCES.md).
- Rank counts after the import: 25 of the 26 derived ranks are ≤ 5000 (only *bester* is above), so `fr ≤ 5000` grows from 4,168 to 4,193 active words; `get_corpus_counts()` (session 4) shows the live numbers.

## 5. Corpus pipeline (session 11, 2026-12-19, [ADR 0007](adr/0007-dictionary-position.md))

Supersedes §1–§4 for numbering and the 20k growth. Sources and licences: [DATA_SOURCES.md](DATA_SOURCES.md) "Corpus pipeline sources".

**Two numbers per word**
- `source_rank` = line in DeReWo (evidence; audited; the admin may correct it).
- `freq_rank` = gap-free **dictionary position** 1…N among active words, ordered by `(source_rank, id)`; recomputed by `vocab_recompute_positions()` from triggers after insert and after changes of `status` / `source_rank`. Homographs (same DeReWo line) get consecutive positions, the older id first. Inactive or unranked words have no position. Corpus N = the N most frequent words of our dictionary; clients keep filtering `freq_rank <= N`.

**Rerun** (all inputs git-ignored under `tools/sources/`, `tools/derewo/`):
1. `python -X utf8 tools/corpus/wiktionary.py` — Wiktionary dumps → `tools/sources/lexicon.json.gz`.
2. `python -X utf8 tools/corpus/dump_vocab.py` — read-only dump of the live vocabulary (Supabase CLI, linked main checkout).
3. `python -X utf8 tools/corpus/build.py` — re-match, clean, grow → `data/corpus/{rematch,candidates,excluded}.tsv`, `report.md`. Manual decisions: `tools/corpus/review.tsv`.
4. `python -X utf8 tools/corpus/make_sql.py` — → `supabase/migrations/20261219160100_corpus_20k_data.sql` (generated, idempotent).
5. `python -X utf8 tools/corpus/audit.py` — card completeness → `data/corpus/audit.md`.

**Matching rules** (`build.py`, `match_word`)
- Lemma keys: `(sich)`, `pl.`, `der, die, das X` → `X`; multi-form entries (`jeder, jede, jedes`, DeReWo `jede(r,s)`) share one key set.
- Candidates must fit the POS (DeReWo tag if any; `Pronomen` → PRON, then DET; `Partikel`/`Interjektion` → ADV); the best (lowest) line wins.
- Pronoun forms (`ihnen` → `sie`, `mich` → `ich`, `deren` → `der`) and plural-only nouns (`Zinsen` → `Zins`) take the lemma's line as `derived`.
- DeReWo tail entries (class ≥ 20) are weak evidence: a stem rule tries the base adjective/numeral; when only a tail entry or a derived rank matches and the old rank was better, the old rank is kept and flagged `rank` (`innere`, `nächste`).
- Variant spellings (`Email`) count only if no other word of the same POS has that spelling.
- Article fix: a lemma that lists its own articles (id 77 *der, die, das Erste*) has no `article`; only nouns have one.

**Growth to 20,000**: walk the cleaned DeReWo list (excluded: not in Wiktionary, inflected forms, proper nouns, VRZ particles, contractions, artifacts, abbreviations) until 20,000 entries are covered by an active word or a candidate. New data come from Wiktionary only (uk ≤ 3 words of the first senses, en, gender → article, plural, verb forms); level `B2+`, flags `level`, `uk`, `en` (+ `article`/`pos` when missing or ambiguous). With a Ukrainian translation → active + «не перевірено»; without → `proposed` with a note (Taras, 2026-12-19). Homographs of an active word, words absent from both check corpora and the 54 manual demotions in `review.tsv` stay proposed.

**Results** (dump of 2026-12-19, 18,766 rows)
- Re-match of 12,223 active words: 11,978 same, 22 changed, 13 newly ranked, 9 kept + flagged, 201 unranked. Fixed: id 77 1 → 2850, *erste* 2850 → 1204, *dies-* 293,209 → 26, *ihnen* → 25, *Zinsen* → *Zins* 3023.
- TOP 20,000 ends at DeReWo line 21,593; 1,593 entries excluded with reasons (`excluded.tsv`).
- Import: 592 new active + 998 old proposals approved (all flagged), 4,654 new + 5,063 old proposals stay proposed (9,334 without a Ukrainian translation), 482 old proposals rejected with reason. Nothing deleted.
- Predicted after import: 13,612 active ranked words; TOP 5,000 / 7,000 / 10,000 exact; TOP 15,000 and 20,000 = 13,612 until the proposals get translations.
- Card audit (`audit.md`, 12,223 active before import): IPA missing 56 %, examples missing 98 %, topic missing 43 %, plural missing 7 %; level, article, verb forms complete. 611 level-vs-frequency hints (e.g. *Staat* B2+ at rank < 500).
