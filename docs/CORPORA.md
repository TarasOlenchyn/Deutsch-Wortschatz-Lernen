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
