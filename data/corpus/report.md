# Corpus pipeline report (tools/corpus/build.py)

Generated from the live vocabulary dump (18766 rows) and DeReWo v-ww-bll-320000g-2012-12-31-1.0. Rerun: see docs/CORPORA.md §5.

## 1. Re-match of the active words

| Result | Words |
|---|---|
| same | 11,978 |
| unranked | 201 |
| changed | 22 |
| newly ranked | 13 |
| no match now (old rank kept, flagged) | 9 |

| Rule | Words |
|---|---|
| lemma | 11,933 |
| no DeReWo entry | 208 |
| listed form | 46 |
| derived: singular of a plural form | 15 |
| derived: pronoun form | 8 |
| derived: base lemma of an inflected form | 6 |
| variant spelling | 5 |
| weak match only (old rank kept, flagged) | 2 |

20 largest rank changes (old → new; DeReWo entry):

- id 27 *ihnen* (Pronomen): 319252 → 25 (`sie` )
- id 275 *dich* (Pronomen): 316963 → 187 (`du` )
- id 169 *einiger, einige, einiges* (Pronomen): 312785 → 164 (`einige(r,s)` )
- id 4689 *vordere, vorderer, vorderes* (Adjektiv): 310373 → 4740 (`vordere(r,s)` )
- id 52 *mich* (Pronomen): 294709 → 35 (`ich` )
- id 38 *dies, dieser, diese, dieses* (Pronomen): 293209 → 26 (`dies(e,er,es)` )
- id 9158 *Inlineskaten* (Substantiv): 274403 → 39274 (`Inlineskate` )
- id 4779 *spitze* (Adjektiv): 149888 → 6002 (`spitz` )
- id 6602 *Nudeln* (Substantiv): 125150 → 13225 (`Nudel` )
- id 8841 *Zinsen* (Substantiv): 67878 → 3023 (`Zins` )
- id 7441 *kontra* (Präposition): 7314 → 16182 (`kontra` PREP)
- id 1650 *äußerer, äußere, äußeres* (Adjektiv): 11768 → 4270 (`äußere(r,s)` )
- id 7695 *beladen* (Verb): 11065 → 17238 (`beladen` V)
- id 11185 *drauflos* (Adverb): 35329 → 40782 (`drauflos` ADV)
- id 390 *rechter, rechte, rechtes* (Adjektiv): 3815 → 585 (`recht` )
- id 77 *der, die, das Erste* (Substantiv): 1 → 2850 (`Erste` )
- id 9277 *heran* (Adverb): 3994 → 6424 (`heran` ADV)
- id 2015 *dritte* (Numerale): 2479 → 349 (`dritte(r,s)` NUM)
- id 7496 *herunter* (Adverb): 7947 → 9804 (`herunter` ADV)
- id 78 *erste* (Numerale): 2850 → 1204 (`erste(r,s)` )

## 2. TOP 20000 (cleaned DeReWo list)

- The 20,000th word is DeReWo line 21,593; 20,000 entries counted.
- Excluded DeReWo entries up to that line: 1,593.

| Exclusion reason | Entries |
|---|---|
| not in Wiktionary | 1,032 |
| inflected form (Wiktionary has only a form entry) | 408 |
| proper noun (Wiktionary has only a name entry) | 57 |
| verb particle (VRZ) | 25 |
| no usable Wiktionary entry | 22 |
| multi-form DeReWo entry not in the base (review by hand) | 13 |
| contraction (preposition + article) | 13 |
| corpus artifact | 11 |
| abbreviation or number | 10 |
| same lemma+POS+article already in the base (other status or other match) | 1 |
| abbreviation (Wiktionary) | 1 |

| Action | Status | Rows |
|---|---|---|
| insert | active | 592 |
| insert | proposed | 4,654 |
| reject | rejected | 482 |
| update | active | 998 |
| update | proposed | 5,063 |

Flags on the new active words: level 1,590, uk 1,590, en 1,560, article 57, pos 5

## 3. Dictionary after the import (predicted)

- Active words with a rank: 13,612; source ranks shared by homographs: 63.
- Corpus sizes are then exact: TOP 5,000 = 5,000, TOP 7,000 = 7,000, TOP 10,000 = 10,000, TOP 15,000 = 13,612, TOP 20,000 = 13,612.
