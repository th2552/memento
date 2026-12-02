# CLAUDE.md — Flashcard repo guide

This repo is a static flashcard web app (GitHub Pages) plus the **source data** for every card.
When asked to add, fix or import cards, follow the rules below exactly, then run `python3 scripts/validate.py`.

## Layout

```
data/cards.csv         ← source of truth: one row per card (plain text, UTF-8, RFC 4180 CSV)
data/decks.csv         ← deck list: code, name, language, TTS voice, reading type, colour
data/image_specs.csv   ← memory-picture recipe per card: id, emoji, caption
images/<id>.svg        ← generated memory picture for each card (path stored in cards.csv `image`)
scripts/make_images.py ← draws images/<id>.svg from image_specs.csv  (--missing = only new ones)
scripts/anki_to_csv.py ← appends cards from an Anki "Notes in Plain Text" export
scripts/validate.py    ← checks cards.csv against the rules below
index.html, css/, js/  ← the app (no build step; loads data/*.csv at runtime)
```

Settings and learning progress (spaced-repetition state, daily check-ins, achievements) are **not** in the repo:
they live in each browser's localStorage, per device. They move between devices only through the app's
export / import of a progress JSON file (Settings → 学习进度).

## Decks

| code | deck (exact name) | language | reading field holds |
|---|---|---|---|
| zh-work | Chinese Words for Work | zh | pinyin with tone marks |
| zh-slang | Chinese Slang | zh | pinyin |
| zh-phrase | Chinese Phrases 俗语 | zh | pinyin, spaced per character |
| zh-other | Chinese Other Words | zh | pinyin |
| en-word | English Words | en | /IPA/ |
| en-phrase | English Phrases | en | (optional) /IPA/ |
| ja-word | Japanese Words | ja | hiragana/katakana reading |
| yue-word | Cantonese Words | yue | Jyutping with tone numbers |

A new deck needs a row in `data/decks.csv` first.

## cards.csv columns (all plain text — no HTML; use a real newline inside a quoted field for line breaks)

| column | meaning |
|---|---|
| id | `<deck code>-<4-digit number>`, e.g. `zh-work-0042`. Never renumber or reuse ids (progress is keyed on them). Next id = highest number in that deck + 1. |
| deck | exact deck name from decks.csv |
| front | the word / phrase exactly as it should be learned (correct form — fix the user's typos silently, **no "注意" notes**). If she asked "what is X in Chinese", the front is the Chinese term, not "X 的中文". |
| answer | **what she must type in the reverse test** (shown the meaning, type the word). `\|`-separated accepted forms. See "Quiz fields" below. |
| reading | pronunciation in the deck's reading system (see table above) |
| pronunciation | pronunciation guide: English → respelling with the stressed syllable in CAPS (`OH-dee-us`); Japanese → Hepburn romaji with macrons (`zetsubōteki`); Chinese/Cantonese → leave empty (the app derives tone hints from the reading) |
| meaning | definition **in the card's own language** (释义 in Chinese for zh & yue, 意味 in Japanese for ja, English for en) |
| english | English translation (all non-English cards) |
| gloss | **short answer for multiple choice** (≤ ~60 chars, no trailing period): the English translation for zh / yue / ja cards, the core English definition for en cards. Must not contain the word itself. |
| chinese | 中文 translation (Japanese cards; optional elsewhere) |
| explanation | **English explanation** — a fuller English explanation of the meaning/usage (required for every Chinese card) |
| my_example | the user's own example sentence(s) from her notes, if she gave one |
| example | an example sentence written by Claude (always include one, even when my_example exists) |
| breakdown | 逐字解释 for 俗语/idioms/poetry: one line per character `字 pīnyīn：中文意思 — English`, last line `直译：…` |
| my_note | the user's own romanisation / memory hint (e.g. her Cantonese spelling "Dap shui") |
| distractors | optional `\|`-separated **wrong words** she could confuse with this one (near-synonyms, look-alikes, same-topic terms), used in "which word fits?" questions |
| tags | space-separated: always `learning-notes`, the list tag (e.g. `list-2`, `work-terms-list`) and at least one `topic::<topic>` (e.g. `topic::deployment`, `topic::query`, `topic::emotion`) |
| image | `images/<id>.svg` |

### Required fields per deck (enforced by validate.py)

All decks: `answer` (unless the card is a contrast card, see below) and `gloss`.

- **Chinese (zh-*)**: front, reading, meaning, english, explanation, example, ≥1 `topic::` tag. zh-phrase also needs breakdown.
- **English Words**: front, reading (/IPA/), pronunciation (respelling), meaning, example.
- **English Phrases**: front, meaning, example; pronunciation for foreign/tricky words (Latin, French, names).
- **Japanese**: front, reading (kana), pronunciation (romaji), meaning (日本語), english, chinese, example.
- **Cantonese**: front (Traditional characters as written in HK), reading (Jyutping), meaning (Mandarin 释义), english, example (in written Cantonese), my_note (her romanisation, if given).

### Quiz fields (answer, gloss, distractors)

The app's default study mode is a quiz, so every card must work as a question:

Study happens in rounds of two phases: **① 过一遍** — she sees each word and taps 我知道 (move on, nothing shown) or 不太熟 (the full card is shown); **② 测验** — 我知道 cards are tested by typing, 不太熟 cards by multiple choice and then typing; wrong answers go to the back of phase 2 until correct. The study mode can skip either phase (see App notes). So every card needs:

- **Typing (fill in the blank)**: the app shows `gloss`, `meaning`, `chinese`, `my_example` and `example` with every form of the answer replaced by ＿＿ (punctuation-insensitive), and she types the word.
  - `answer` = the bare word(s) as she would type them: no brackets, notes, "……" or "XX". E.g. front `拿下（来）` → answer `拿下|拿下来`; front `合盖（电脑）` → `合盖`.
  - List every acceptable variant: synonyms joined in the front with " / " (`卷|内卷`), English pronoun variants (`rest on one's laurels|rest on his laurels|…`), Japanese kanji **and** kana (`眩しい|まぶしい`), Cantonese Traditional **and** Simplified (`疊水|叠水`).
  - Matching ignores case, spaces, hyphens, punctuation and accents, so don't list those variations. English answers also accept one typo (with her confirmation).
  - **Contrast cards** (`架构 vs 组织 vs 机构`, `斜杠 / 反斜杠`, `请求 / 响应`) and patterns (`以……为单位`) have an empty `answer`: instead of typing, the app asks "which word fits?" with options. Give these cards good `distractors`.
  - Write the `example` so the answer appears in it literally (that's what gets blanked into a cloze). `gloss` and `meaning` must not give the word away (no "X 就是 X" definitions).
- **Multiple choice (word → meaning)**: four `gloss`es — this card's and three from the same deck, preferring the same `topic::`. So glosses must be short, distinct from each other and accurate on their own.
- **"Which word fits?"**: four words — the front plus `distractors` and same-deck words, so `distractors` should be genuinely confusable words.

### Example rows

```csv
id,deck,front,answer,reading,pronunciation,meaning,english,gloss,chinese,explanation,my_example,example,breakdown,my_note,tags,distractors,image
zh-other-0021,Chinese Other Words,性价比,性价比,xìngjiàbǐ,,性能与价格之比。性价比高：花同样的钱得到更多。,value for money; cost-performance ratio,value for money; cost-performance ratio,,How much quality or performance you get for the price.,性价比很高。,这款笔记本性价比很高，五千块就能带动大部分游戏。,,,learning-notes list-2 topic::shopping,,images/zh-other-0021.svg
en-word-0001,English Words,odious,odious,/ˈoʊdiəs/,OH-dee-us,extremely unpleasant; repugnant.,,extremely unpleasant; repugnant,,,,He found the task of firing his own friend odious.,,,learning-notes list-2 topic::character,,images/en-word-0001.svg
yue-word-0001,Cantonese Words,疊水,疊水|叠水,daap6 seoi2,,有钱、手头宽裕，花钱大方。,flush with cash; well-off; free-spending,flush with cash; well-off; free-spending,,,,佢最近好疊水，成日請大家食飯。,,Dap shui (generous),learning-notes list-2 topic::money,,images/yue-word-0001.svg
zh-work-0079,Chinese Words for Work,斜杠 / 反斜杠,,xiégàng / fǎnxiégàng,斜杠是 /，反斜杠是 \。,slash / backslash,slash / backslash,,"Slash (/) leans right, backslash (\) leans left.",,路径在 Windows 里用反斜杠，在 Linux 里用斜杠。,,,learning-notes topic::symbols,竖线|波浪号|下划线,images/zh-work-0079.svg
```

## Rules when adding cards from the user's notes

1. **Duplicates**: if `deck + front` already exists, do not add a new row — append her example to `my_example` (newline-separated) and keep Claude's `example`.
2. **Corrections**: write the correct character/spelling in `front`; do not add correction notes.
3. **Accuracy**: cross-check meanings, readings and tones with more than one source. If a word can't be verified (unknown slang, unclear romanisation), don't guess — leave it out and list it for the user.
4. Every card needs a memory picture: add a row to `data/image_specs.csv` (`id,emoji,caption`) with 2–4 emoji that depict the meaning or the example sentence and a short Chinese caption (≤ 10 characters), then run `python3 scripts/make_images.py --missing`. To use a real picture instead, put the file in `images/` and point the card's `image` column at it (png/jpg/webp/svg all work).
5. Fill the quiz fields (`answer`, `gloss`, optional `distractors`) as described above, and make sure the answer appears literally in `example`.
6. Run `python3 scripts/validate.py` — it must report 0 errors before committing.

## Importing from Anki

```
python3 scripts/anki_to_csv.py ~/Downloads/export.txt --dry-run   # preview
python3 scripts/anki_to_csv.py ~/Downloads/export.txt             # append to data/cards.csv
```
It also derives `answer` and `gloss` automatically — review them (brackets, contrast cards, Japanese kana / Cantonese Simplified variants) before committing. It understands the Anki Back-field layout used in her decks (`<b>reading</b><br><br><b>释义：</b>…<br><b>English：</b>…<br><b>你的例句：</b>…<br><b>例句：</b>…`) and the extra Anki fields "English Explanation" and "Character Breakdown". Afterwards add image specs and validate.

## App notes

- Study modes (`settings.studyMode` in localStorage; picker on the deck list and in Settings):
  - `both` — **过一遍 + 测验** (default): phase 1 then phase 2 as above.
  - `quizOnly` — **只测验**: skips phase 1; studied cards → typing, new cards → multiple choice.
  - `reviewOnly` — **只过一遍**: skips phase 2; 我知道 → 记得, 不太熟 → 忘了 (comes back soon).
  Other settings: `roundSize` (cards per round, 0 = everything due), `newPerDay`, `dailyGoal`, `ttsRate`, `imageOnFront`; plus `deckFilters` (deck code → selected tags).
  Ratings from a card's first test in phase 2: typed correctly → 记得 (or 太简单 → 简单); typed with a hint → 困难; "which word" correct → 记得; wrong → 忘了. **不太熟 cards (and brand-new cards in 只测验) always count as 忘了**, and after picking the right meaning they must also type the word correctly before they pass (a wrong typing answer sends them back to multiple choice). Retries don't change the schedule. Logic in `js/app.js` (study section) and `js/quiz.js`.
- Spaced repetition: SM-2 variant (`js/srs.js`) — learning steps 1 min / 10 min, graduate to 1 day, Easy 4 days, ease 2.5 (min 1.3). A study day starts at 04:00.
- Daily check-in: automatic when the daily goal is reached, or manual after ≥ 1 review. Streaks/achievements in `js/store.js` and `js/achievements.js`.
- Tag filter: per deck on the deck list (🏷️), and in Browse.
- Text-to-speech uses the device's voices (`tts_lang` in decks.csv; Cantonese = zh-HK).
- Deploy: GitHub Pages from the `main` branch root. `.nojekyll` must stay. No build step.
