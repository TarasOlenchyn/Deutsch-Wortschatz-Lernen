# Data sources and licences

## Vocabulary base (`public.vocabulary`, ids 1–12240)

- Origin: the Google Sheet «VOCABEO APP» (words 1–6350) and textbook / Goethe word lists added directly to `data/words.json` (6351–12240). Translations, levels, forms and examples come from these lists; nothing in session 3 changed them.
- Imported once with `tools/import_vocab.py` (id = `n`). From then on the database is the source of truth (ADR 0001); `data/words.json` stays in the repo until the import is verified, then is replaced by `data/vocab-snapshot.json`.

## DeReWo frequency list

| | |
|---|---|
| Name | Korpusbasierte Wortgrundformenliste DeReWo, `v-ww-bll-320000g-2012-12-31-1.0` |
| Publisher | © Institut für Deutsche Sprache, Programmbereich Korpuslinguistik, Mannheim, 2013 |
| Page | https://www.ids-mannheim.de/digspra/kl/projekte/methoden/derewo/ |
| File | https://www.ids-mannheim.de/fileadmin/kl/derewo/derewo-v-ww-bll-320000g-2012-12-31-1.0.zip (downloaded 2026-12-18) |
| SHA-256 (zip) | `0a5ef56e03e2847a752e80749dea1d258cd41e2c8db017dc1610a7f48040acaf` |
| SHA-256 (`.txt` inside) | `7feb313675d2bf44bcd6bd59a2c4f1d0454885f8692cb15cad0cd9ecb1774ca5` |
| Entries | 326,946 lemmas; rank = line position (1 = most frequent), plus frequency class 0–29 |
| Licence | [CC BY-NC 3.0](https://creativecommons.org/licenses/by-nc/3.0/deed.de): attribution, **no commercial use** |
| Local copy | `tools/derewo/` (git-ignored; download again from the URL above) |

The licence requires naming the IDS and linking the licence wherever ranks are shown (site footer does this) and forbids commercial use of the ranks: revisit before any monetisation (ROADMAP risks).

### What is derived from it

- `freq_rank`, `freq_class` with `rank_source = 'derewo'`: 11,983 words (computed in an earlier session by the old `tools/derewo.py`).
- `data/derived_ranks.tsv` (`tools/derewo_gaps.py`): 26 words without a direct match get the rank of the DeReWo lemma they belong to (rules in [CORPORA.md §3](CORPORA.md)); imported with `rank_source = 'derived'` and `'rank'` in `unverified_fields`. 214 words stay unranked (proper nouns, phrases, prefixes such as "Haupt-", modern loanwords, plural-only nouns without an unambiguous match).
- `data/missing_top15000.tsv`: 6,543 DeReWo lemmas with rank ≤ 15,000 that are not in the base, after removing abbreviations, contractions (zum, beim…), capitalised forms of base words, Partizip I/II of base verbs, verb particles and Wikipedia artifacts (662 removed; list in `tools/derewo/report.txt`). Proper nouns cannot be detected automatically and remain in the list for the admin to reject.
  - 181 rows have uk/en/POS/level from `tools/candidates.tsv` (the earlier candidate list, `confidence = medium`, still flagged `uk,en,level`).
  - 6,362 rows have **no translation** (`confidence = none`): translations are never guessed. POS comes from the DeReWo tag, or "Substantiv" for capitalised lemmas (flagged `pos`).
  - All rows are imported only as `status = 'proposed'` (admin queue); nothing becomes active automatically.

To rebuild after a new DeReWo download: `python tools/derewo_gaps.py tools/derewo/derewo-v-ww-bll-320000g-2012-12-31-1.0.txt`.

## Candidate list (`tools/candidates.tsv`, `data/candidates.json`)

449 frequent words prepared in an earlier session with translations; 187 are still shown on the legacy "Додати" page. Used as the translation source for the matching proposals above.

## Corpus pipeline sources (session 11, downloaded 2026-12-19)

All files live in git-ignored `tools/sources/` (DeReWo in `tools/derewo/`). Re-download from the URLs; the SHA-256 identify the exact versions used for `data/corpus/`.

| Source | Use | Licence | File / SHA-256 |
|---|---|---|---|
| **DeReWo** (above) | the only rank source: `source_rank` = line of the entry | CC BY-NC 3.0 | `.txt` `7feb3136…74ca5` |
| **German Wiktionary** via wiktextract / kaikki.org — https://kaikki.org/dictionary/downloads/de/de-extract.jsonl.gz | POS, gender → article, plural, Präteritum, Perfekt, uk and en translations of new words; detects names, inflected forms, abbreviations | Wiktionary text: CC BY-SA 4.0 (and GFDL). Extraction: Ylonen, *Wiktextract*, LREC 2022 | `de-extract.jsonl.gz` `39ea5598…f24c5` |
| **English Wiktionary**, German entries, via kaikki.org — https://kaikki.org/dictionary/German/kaikki.org-dictionary-German.jsonl.gz | English gloss when the German edition has no English translation; second check for names/forms | CC BY-SA 4.0 (and GFDL) | `kaikki-German.jsonl.gz` `e16ea346…b520` |
| **Leipzig Corpora Collection**, `deu_news_2023_1M` — https://downloads.wortschatz-leipzig.de/corpora/deu_news_2023_1M.tar.gz | check only: a new word that occurs neither here nor in OpenSubtitles is not activated; `leipzig_pm` (per million) in the TSVs | terms on https://wortschatz.uni-leipzig.de/en/usage — page blocks automated reading, **to be confirmed by Taras** (see PROGRESS "Needs Taras"); no Leipzig numbers are shown in the app | `.tar.gz` `392065f3…1ba` |
| **OpenSubtitles 2018** word list by hermitdave/FrequencyWords — https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/de/de_50k.txt | check only (spoken language), `subtitles_pm` | content CC BY-SA 4.0, code MIT | `de_50k.txt` `d9e50546…705b` |

Attribution: the app already names DeReWo/IDS wherever ranks are shown. Translations, genders and plurals of words added in session 11 come from Wiktionary (CC BY-SA 4.0): the "Джерела" footer/help must name Wiktionary next to DeReWo (done in `i18n` `footer.*`, see PROGRESS session 11).

What was derived (details and rules: [CORPORA.md §5](CORPORA.md)): `data/corpus/rematch.tsv` (every existing word re-matched), `data/corpus/candidates.tsv` (new words, filled proposals, rejections), `data/corpus/excluded.tsv` (DeReWo entries that are not words to learn, with the reason), `data/corpus/report.md`, `data/corpus/audit.md|tsv` (card completeness). `data/missing_top15000.tsv` and `data/derived_ranks.tsv` are superseded by these files (kept for history).
