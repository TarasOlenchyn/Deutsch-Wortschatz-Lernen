# UX audit and simplified information architecture (session 12)

Request (Taras, 2026-12-19): the platform must be simple and obvious. A learner must
understand without help:

1. how learning works;
2. how to see the list of words on the platform;
3. how to see the words they have learned;
4. how to open the card of one word;
5. how to build their own word lists by topic;
6. how and by whom words are added to the platform.

Audited on 2026-12-19 in the local build of `main` (460aad2), anonymous, at 375 px and on
desktop; signed-in paths read from the code (`js/views/progress.js`), not clicked in
Taras's account.

## 1. Findings

### 1.1 Three word lists for one question

| Page | Route | Data | What it shows | Filters |
|---|---|---|---|---|
| «Словник» | `#vocab` (nav) | server vocabulary (`vocab.js`) | all 12,223 words, rank, level, topic | search, POS, level, rank range, topics |
| «Мої слова й прогрес» | `#words` (button on `#vocab`) | legacy copy (`data/words.js`) + local custom words | the same 12,223 words, number `№`, status dot | search, level, POS, **status**, old `th` theme, sort |
| «Мій прогрес» → word lists | `#progress` (signed in only) | own server cards | due / learning / learned / not started | search, level, POS, sort |

The question "where are my learned words?" has three possible answers, none of them on
the page called «Словник». The status filter (learning / learned) exists only on
`#words`, which is reachable only from a small button on `#vocab`. Topic filters exist
only on `#vocab`; `#words` still filters by the old free-text `th` theme.

### 1.2 Three different word cards

| Opened from | Component | Content |
|---|---|---|
| `#vocab` row | `openDialog` in `vocab.js` | translations, forms as text, example, rank, topic tags, link "open the full card" |
| `#words`, `#add`, `#stats`, `#word/:id` | modal in `word-detail.js` | translations, generated declension/conjugation tables, dictionary links, FSRS state, local edit |
| `#progress` row | drawer in `progress.js` | FSRS details and the full review history |

So "open a word" looks different on every page, and the `#vocab` dialog needs a second
click ("open the full card") to reach forms and progress.

### 1.3 Statistics in two places

`#stats` (anonymous, local) and `#progress` (signed in, server) are both labelled
«Мій прогрес» in the nav, which is right, but `#progress` also holds the word lists
(§1.1), which belong to the word list.

### 1.4 Learning is not explained where it happens

- Home says «Інтервальне повторення FSRS: …» in one small paragraph; the words *FSRS*,
  *корпус*, *ліміт нових*, *стабільність* are not explained anywhere in the app.
- `#learn` starts the session at once; there is no "what will happen" line.
- Home shows three tiles «Картки / Тест / Квіз» with the same hint, at the same weight as
  the main button, but they are free practice and never change the FSRS schedule
  (ADR 0006 #4). Nothing says so.
- The corpus («Топ 5 000 · 4 193 слів») is visible only as a sub-line on Home; how to
  change it (Settings / Account) is not linked.

### 1.5 Own lists by topic

There are 28 topics + 15 subtopics (`tags`) and «Вчити цю тему» (`#learn/tags/<ids>`)
on `#vocab`, but the button only appears after opening the «Теми» panel and ticking a
topic. There is no user-owned list (no table for it).

### 1.6 Where words come from

Nothing in the app says it. Facts (code + ROADMAP session 11):
- The word base is platform content: built by the project from frequency dictionaries
  (DeReWo, CC BY-NC) and imported; admins review and curate it in «Адміністрування».
- `#add` («Додати нове слово», button on `#vocab`) adds a word **only in this browser**
  (`dwl.custom`), and can edit shared words **only locally** (`dwl.overrides`). When an
  anonymous user later signs in, the import dialog sends their custom words to the server
  as proposals (`propose_word`, status `proposed`, max 50/day); an admin may approve them.
- A signed-in user who adds a word in `#add` keeps it local; it is not proposed (the
  import runs once). That is a gap, not a feature to build now: session 11 decides the
  fate of `propose_word` and admin word entry.

### 1.7 Smaller issues

- Nav label «Вчити далі» (long) vs short «Вчити»; «Словник» suggests a dictionary, not
  "my words".
- `#vocab` filter row at 375 px takes the whole first screen (5 selects before the
  first word).
- `#words` shows the internal id (`№ 77`) and DeReWo stars; `#vocab` shows `#rank`.

## 2. Proposed information architecture

Six nav items stay (bottom bar on mobile); labels and roles change.

| Nav (uk / en) | Route | Purpose |
|---|---|---|
| Головна / Home | `#home` | today's numbers, one big «Вчити» button, «Як це працює» card for new users |
| Вчити / Learn | `#learn` | the FSRS session (unchanged); short "how it works" line; free practice (Картки / Тест / Квіз) moves here as a secondary block on the start/done screen |
| **Слова / Words** | `#vocab` | **the one word list**: status tabs Усі · Вивчаю · Вивчені · Нові (не почато) · На сьогодні, then search, topic, level, part of speech; a topic filter shows «Вчити ці слова» |
| Прогрес / Progress | `#progress` (signed in) / `#stats` (anonymous) | numbers and charts only; the word lists move to «Слова» (links with counts: «Вивчені: 12 →») |
| Рейтинг / Leaderboard | `#leaderboard` | unchanged |
| Акаунт / Account | `#account` / `#settings` | unchanged |

Plus a help page **«Як це працює» / "How it works"** (`#help`), linked from Home, from the
start of `#learn`, from «Слова» and from the footer, with sections:
1. Як проходить навчання (show word → type/say translation → check → rate Знову / Важко /
   Добре / Легко → FSRS picks the next date; intervals grow when you remember).
2. Ліміт нових слів, денна мета, корпус (where to change them).
3. Коли слово «вивчене» (Review state and stability ≥ 21 days) and what «Вивчаю»,
   «Нові» mean.
4. Список слів і картка слова.
5. Теми і власні добірки.
6. Звідки беруться слова (project-built corpus, admins curate, users can suggest words).
7. Вправи (Картки / Тест / Квіз) do not change the schedule or points.

**One word card**: the `word-detail.js` modal becomes the only card (header, translations,
example, topic chips that filter the list, forms tables, dictionary links, FSRS state;
signed in: a «Історія повторень» section loaded on demand). `#vocab`, `#progress`,
`#stats`, `#add` and `#word/:id` all open it.

**Retired routes**: `#words` redirects to `#vocab` (status filter kept in the URL-free
local filter), old bookmarks keep working.

**Adding words** (`#add`): stays reachable from the help page and from an empty search
(«Не знайшли слово?»), renamed «Своє слово (лише на цьому пристрої)», with the honest
explanation above. No new admin features (session 11).

## 3. Decisions asked from Taras

1. Approve the IA above (labels, one list, one card, help page).
2. Own lists by topic: (a) topics + «Вчити ці слова» + filters are enough for now, or
   (b) build user-owned lists («Мої добірки»: name, add/remove words from the card, learn
   a list) — needs a migration (`user_lists`, `user_list_items`, RLS owner-only) and a
   `get_daily_queue` parameter.
3. `#add` local words: keep as «Своє слово (лише на цьому пристрої)» or hide until
   session 11.

## 4. Decisions (Taras, 2026-12-19) and what was built

1. IA approved as proposed.
2. Own lists: **new feature «Мої добірки»** (user-owned lists).
3. `#add`: kept, with an honest explanation («Своє слово», this device only).
4. Added later the same day: remove functions that duplicate others or bring no value;
   everything must say clearly *where* a function is and *what* it does.

### 4.1 Where is what (the same table is on the «Як це працює» page)

| Place (nav) | Route | What it does |
|---|---|---|
| Головна / Home | `#home` | today's plan (new words left, reviews due), daily goal, links «Вивчені» / «Вивчаю» / «Усі слова»; a 4-step "how to learn" card until dismissed |
| Вчити / Learn | `#learn` | the FSRS session; one-line explanation; free practice (Картки / Тест / Квіз) under the first card and on the done screen |
| Слова / Words | `#vocab` | the one word list: status tabs Усі · Вивчаю · Вивчені · Нові · На сьогодні (with counts), search, «Теми», «Мої добірки», «Фільтри» (part of speech, level, frequency, sort); «Вчити цю тему» / «Вчити цю добірку», «Зберегти як добірку», «Картки з цих слів» |
| Прогрес / Progress | `#progress` (signed in), `#stats` (anonymous) | numbers and charts only; the state legend links into «Слова» |
| Рейтинг / Leaderboard | `#leaderboard` | unchanged |
| Акаунт / Account | `#account`, `#settings` | unchanged (limit, goal, corpus, language, theme) |
| ? (top bar), footer | `#help`, `#help/<section>` | «Як це працює»: where is what, learning and ratings, word list, word card, topics and lists, where words come from, free practice |
| (from help, empty search) | `#add` | «Своє слово»: a word kept in this browser only |
| any word | `#vocab/<id>`, `#word/<id>` | the one word card: translation, example, topic chips (→ filtered list), «Мої добірки», forms, dictionaries, progress, review history (signed in, on demand) |

### 4.2 Removed or merged

| Before | Now | Why |
|---|---|---|
| `#words` «Мої слова й прогрес» (second copy of the list) | redirect to `#vocab`; its status filter is the tabs | duplicate list |
| word lists + drawer in `#progress` | status tabs in «Слова»; history in the word card | duplicate list and card |
| short dialog on `#vocab` + drawer on `#progress` | the `word-detail.js` card everywhere | three cards → one |
| practice tiles on Home | block in «Вчити» | practice is secondary, does not change the schedule |
| five stat tiles on Home | one «План на сьогодні» card | same numbers as «Прогрес» |
| DeReWo candidate list on `#add` | removed | the word base is platform content (ROADMAP session 11 grows it to 20,000) |
| local editing of shared words («Редагувати») | removed; words edited earlier can still be reverted | the shared dictionary is curated by admins |
| "data completeness" table on `#stats` | removed | admin information, not for learners |
| custom rank range, sort by id / "new first" / "recent" | removed (Top N corpus filter and three sorts stay) | rarely useful, cluttered the filter row |
| frequency stars field on `#add` | removed | had no effect on learning |

### 4.3 Own lists («Мої добірки»)

Signed-in only (anonymous users see an explanation and a link to sign in). Create from the
current filter («Зберегти як добірку», e.g. a topic + level) or empty; add/remove single
words from the word card; pick a list in «Слова» to see it with the status tabs; rename or
delete; «Вчити цю добірку» → `#learn/list/<id>` → `get_list_queue` (same order and daily
new-word limit as the main queue, corpus ignored). Tables `user_lists`, `user_list_items`
(SCHEMA §2.12), owner-only RLS, test `supabase/tests/user_lists.sql`. Until the migration
is applied the client hides the feature (missing table → `available() = false`).
