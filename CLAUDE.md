# CLAUDE.md — Flashcard repo guide

This repo is a static flashcard web app (GitHub Pages) plus the **source data** for every deck.
There are **two kinds of deck, each with its own template**. Decide which one you are working on first:

| kind | what it is | template | how cards are made |
|---|---|---|---|
| `language` | vocabulary she is learning: Chinese, English, Japanese, Cantonese words, slang, idioms | **Vocab template** (below) | from her word lists / Anki, by hand following the rules below |
| `knowledge` | anything else: tech, system design, interview prep, articles, docs | **Knowledge template** (below) — bilingual EN/中文 knowledge points + quiz questions | with the `learn-from-content` skill (`.claude/skills/learn-from-content/`) |
| `leetcode` | LeetCode problems, one deck per NeetCode category | **LeetCode template** (below) — knowledge mechanics + Java solution with fill-in blanks | from her solutions / Notion notes (Leetcode page) |

Never mix them: a vocabulary word never goes into a knowledge deck, and the learn-from-content skill is never used for vocabulary.
After any change run `python3 scripts/validate.py` (must report 0 errors).

## Layout

```
data/decks.csv              ← deck index: code, name, kind, language, TTS voice, colour, tags (→ folders), source
data/folders.csv            ← display names (中文 / English) and order for hierarchical folder tags
data/moved_ids.csv          ← cards moved between decks (old id → new id); the app migrates their progress
data/daily.json             ← default new cards per day for each second-level folder (学习全部 can override for today)
data/cards/<code>.csv       ← one file per deck: vocab cards (language) or knowledge points (knowledge)
data/questions/<code>.csv   ← quiz questions, knowledge decks only (1–3 per knowledge point)
data/image_specs.csv        ← memory-picture recipe per vocab card: id, emoji, caption
images/<id>.svg             ← generated memory pictures (vocab cards)
diagrams/<name>.mmd         ← Mermaid diagrams for knowledge cards (see "Diagrams" below)
vendor/mermaid/             ← vendored Mermaid ESM build, loaded only when a card with a diagram is shown
scripts/validate.py         ← checks everything against this file
scripts/make_images.py      ← draws images/<id>.svg from image_specs.csv (--missing = only new ones)
scripts/anki_to_csv.py      ← appends vocab cards from an Anki "Notes in Plain Text" export
scripts/check_diagrams.py   ← renders every diagram in headless Chromium (EN / 中 / 双语), reports errors and phone-width problems
.claude/skills/learn-from-content/  ← skill that turns an article/doc/URL into a knowledge deck
index.html, css/, js/       ← the app (no build step; loads data/ at runtime)
```

## Daily new cards (data/daily.json)

`{"default": 10, "folders": {"<folder tag>": <whole number ≥ 0>, …}}` — how many **new** cards per study day a folder may introduce, shared by all decks in it. A deck counts toward the **deepest listed prefix** of its first folder tag (so `"leetcode": 3` covers all 18 LeetCode category decks), otherwise its second-level folder (e.g. `language::chinese` covers zh-work, zh-slang, zh-phrase, zh-chengyu, zh-other, zh-music; the decks take turns). A deck counts toward the folder of its first folder tag, cut to two levels (`tech::ai::integration` → `tech::ai`). `0` pauses a folder; folders not listed use `default`; due reviews are never capped. When a deck adds a new second-level folder, add its row here. The validator checks the tags and numbers.
These are the defaults: 学习全部 opens a sheet where she can change the numbers **for today only** (saved in that day's progress log as `newOverride`); 设置 › 每天新卡 shows the values.

Settings and learning progress (spaced-repetition state, daily review log) are **not** in the repo:
they live in each browser's localStorage and move between devices only through the app's progress JSON export/import.

## Decks, folders and tags (data/decks.csv, data/folders.csv)

`decks.csv` columns: `code,deck,kind,language,tts_lang,reading_type,color,tags,description,source_title,source_url,source_date`

- `code`: kebab-case, unique, never renamed (card ids start with it). Knowledge decks: `<area>-<topic>-<short>`, e.g. `tech-sd-keytech`.
- `tags`: space-separated.
  - **Folder tags** contain `::` and build the folder tree: `language::chinese` → 语言 › 中文, `tech::system-design` → 技术 › 系统设计. A deck with two folder tags shows up in both folders.
  - **Flat tags** (no `::`, e.g. `interview`, `work`, `slang`) are filter chips only.
  - Every prefix of a folder tag needs a row in `folders.csv` (`tag,name_zh,name_en,order`). Folder names are shown in Chinese; tags stay English kebab-case.
  - Don't create a sub-folder that will only ever hold one deck unless she asks — the app already collapses single-folder chains into one row (e.g. 技术 › AI › 集成 when 技术 › AI holds nothing else), so deep tags are fine, but prefer reusing existing folders.
- `source_title`, `source_url`, `source_date`: required for knowledge decks (the original article / file / URL); empty for language decks.

Current folders: 语言 › 中文 / 英文 / 日语 / 粤语 (`language::chinese|english|japanese|cantonese`); 技术 › 系统设计 / AI (`tech::system-design|ai`); LeetCode › 18 NeetCode categories (`leetcode::arrays-hashing` … `leetcode::math-geometry`, one deck `lc-<category>` each).

---

## Vocab template (kind = language)

| code | deck (exact name) | language | reading field holds |
|---|---|---|---|
| zh-work | 5. 工作词汇 | zh | pinyin with tone marks |
| zh-slang | 2. 中文俚语 | zh | pinyin |
| zh-phrase | 4. 俗语 | zh | pinyin, spaced per character |
| zh-chengyu | 3. 成语 | zh | pinyin, spaced per character |
| zh-other | 1. 中文词语 | zh | pinyin |
| zh-music | 6. 音乐术语 | zh | pinyin |
| en-word | English Words | en | /IPA/ |
| en-phrase | English Phrases | en | (optional) /IPA/ |
| ja-word | Japanese Words | ja | hiragana/katakana reading |
| yue-word | Cantonese Words | yue | Jyutping with tone numbers |

### data/cards/<code>.csv columns (plain text, no HTML; real newlines inside quoted fields for line breaks)

`id,deck,front,answer,reading,pronunciation,meaning,english,gloss,chinese,explanation,my_example,example,breakdown,my_note,tags,distractors,source,image`

| column | meaning |
|---|---|
| id | `<deck code>-<4-digit number>`, e.g. `zh-work-0042`. Never renumber or reuse ids (progress is keyed on them). Next id = highest number in that deck + 1, also counting ids moved out of it (see `data/moved_ids.csv`). To move a card to another deck: give it the next id there, rename its image, update `image_specs.csv`, and add `old_id,new_id,date` to `data/moved_ids.csv` — the app then carries its progress over. |
| deck | exact deck name from decks.csv (Chinese decks have Chinese names; old English names are mapped in `RENAMED` in js/app.js and `ANKI_DECK_ALIASES` in scripts/anki_to_csv.py) |
| front | the word / phrase exactly as it should be learned (correct form — fix her typos silently, **no "注意" notes**). If she asked "what is X in Chinese", the front is the Chinese term, not "X 的中文". |
| answer | what she types in the reverse test, `\|`-separated accepted forms (see Quiz fields) |
| reading | pronunciation in the deck's reading system |
| pronunciation | English → respelling with the stressed syllable in CAPS (`OH-dee-us`); Japanese → Hepburn romaji with macrons; Chinese/Cantonese → empty (the app derives tone hints) |
| meaning | definition in the card's own language (释义 in Chinese for zh & yue, 意味 for ja, English for en) |
| english | English translation (all non-English cards) |
| gloss | short answer for multiple choice (≤ ~60 chars, no trailing period); must not contain the word itself |
| chinese | 中文 translation (Japanese cards; optional elsewhere) |
| explanation | English explanation (required for every Chinese card) |
| my_example | her own example sentence(s), if she gave one |
| example | an example sentence written by Claude (always include one) |
| breakdown | 逐字解释 for 成语/俗语/idioms/poetry: one line per character `字 pīnyīn：中文意思 — English`, last line `直译：…` |
| my_note | her own romanisation / memory hint (e.g. Cantonese "Dap shui") |
| tags | `learning-notes`, the list tag (e.g. `list-2`) and ≥1 `topic::<topic>` |
| distractors | optional `\|`-separated confusable wrong words for "which word fits?" questions |
| source | where the word came from, if known (URL or title). Empty for her current word lists — there is no source for them. |
| image | `images/<id>.svg` |

Required per deck: **Chinese** front, reading, meaning, english, explanation, example, topic tag (zh-phrase and zh-chengyu also breakdown) · **English Words** front, /IPA/ reading, respelling, meaning, example · **English Phrases** front, meaning, example (+ pronunciation for foreign words) · **Japanese** front, kana, romaji, 意味, english, chinese, example · **Cantonese** front (Traditional, as written in HK), Jyutping, Mandarin 释义, english, written-Cantonese example, my_note. All: `answer` (unless a contrast card) and `gloss`.

### Vocab quiz fields

- **Typing**: the app shows gloss / meaning / chinese / examples with every form of the answer blanked (＿＿) and she types the word. `answer` = bare word(s), no brackets/notes/"……"; list variants: synonyms (`卷|内卷`), English pronoun variants, Japanese kanji **and** kana (`眩しい|まぶしい`), Cantonese Traditional **and** Simplified (`疊水|叠水`). Matching ignores case, spaces, hyphens, punctuation and accents. Write `example` so the answer appears in it literally.
- **Contrast cards** (`架构 vs 组织 vs 机构`, `斜杠 / 反斜杠`) and patterns (`以……为单位`) have an empty `answer` → "which word fits?" with options; give them good `distractors`.
- **Multiple choice**: four `gloss`es from the same deck (same `topic::` preferred), so glosses must be short and distinct.

### Rules when adding vocab from her notes

1. Duplicates (same deck + front): don't add a row — append her example to `my_example`, keep Claude's `example`.
2. Corrections: correct form in `front`, no correction notes.
3. Accuracy: cross-check meanings, readings, tones with more than one source; if unverifiable, leave it out and list it for her.
4. Every vocab card gets a memory picture: a row in `data/image_specs.csv` (2–4 emoji depicting the meaning/example + a ≤10-character Chinese caption), then `python3 scripts/make_images.py --missing`.
5. Fill the quiz fields; run the validator.

Which Chinese deck: four-character 成语 → zh-chengyu; longer sayings, 歇后语, poem lines (and a saying she also looked up in its short form) → zh-phrase; work/tech terms → zh-work; internet/colloquial/dialect words → zh-slang; music → zh-music; everything else → zh-other. Single characters are not added unless she asks.

Anki import: `python3 scripts/anki_to_csv.py export.txt [--dry-run]` appends to `data/cards/<code>.csv` and derives `answer`/`gloss` — review them, add image specs, validate.

---

## Knowledge template (kind = knowledge) — bilingual

Made with the **learn-from-content** skill. Everything she reads is **bilingual, English + 简体中文, field by field**, and fill-in-the-blank accepts **either language**.
A deck = several **knowledge points** (cards); each point has **1–3 quiz questions**. The spaced-repetition schedule is per point; each review asks the next question in rotation.

### data/cards/<code>.csv — knowledge points

`id,deck,title_en,title_zh,path_en,path_zh,keywords_en,keywords_zh,points_en,points_zh,explanation_en,explanation_zh,source,tags,image`

| column | meaning |
|---|---|
| id | `<deck code>-0001`, next = highest + 1, never reused |
| title_en / title_zh | the concept, e.g. `Indexes` / `索引` |
| path_en / path_zh | topic › subtopic it belongs to (usually the source section), e.g. `Relational Databases` / `关系型数据库` |
| keywords_en / keywords_zh | **2–5 cues shown on the front**, `\|`-separated, same count and order in both columns. **Max 3 English words / 8 汉字 each.** They hint at the content **but must never contain an answer** to this point's fill-blank or multiple-choice questions (validator checks). E.g. `Two data structures`, not `B-Tree or hash table`. |
| points_en / points_zh | the key facts for the back, `\|`-separated, same count in both — fuller than the keywords |
| explanation_en / explanation_zh | 1–3 sentences of context / why it matters |
| source | only if this point comes from a different source than the deck's |
| tags | ≥1 `topic::<topic>` (thematic, reused across sections) |
| image | optional: `diagrams/<name>.mmd` (several: `\|`-separated), shown under 要点 on the back. Several cards may share one diagram |

### Diagrams (diagrams/<name>.mmd)

Mermaid source, rendered in the browser by `js/diagram.js` (back of the card only — the front must not give answers away). Rules:
- **Bilingual labels**: write every label as `"English¦中文"` inside double quotes — nodes `A["Risk router¦风险路由"]`, edge labels `-->|"tier¦等级"|`, sequence messages `S->>P: "charge¦扣款"`, participants `participant S as "Service¦服务"`. The app shows the side matching the card's EN / 中 toggle, both on two lines in 双语 (xychart joins with " / ").
- Optional caption line: `%% caption: English¦中文`.
- **Phone first**: `flowchart TD`, short labels (≈4 words a line), ≤ ~12 nodes; stack groups vertically (`A ~~~ B`). Tapping a diagram opens it full screen with zoom.
- Redraw diagrams from her notes (ASCII art, screenshots) in Mermaid; never copy a copyrighted figure as an image.
- Name files by topic with a deck prefix (`cr-agent-loop.mmd`, `ag-component-eval.mmd`).
- Check: `python3 scripts/validate.py` (file exists, diagram type, quotes) and `python3 scripts/check_diagrams.py [--shots DIR] [names…]` (needs `pip install playwright && playwright install chromium`) — must report 0 problems.

### data/questions/<code>.csv — quiz questions

`id,card_id,qtype,prompt_en,prompt_zh,answer,answer_zh,choices_en,choices_zh,hint_en,hint_zh,quote,quote_zh`

| qtype | prompt | answer / answer_zh | choices |
|---|---|---|---|
| `fill_blank` | sentence with `___` in **both** prompts | accepted forms `\|`-separated: English in `answer`, Chinese in `answer_zh` — include common alternative translations (`哈希表\|散列表`), since either language counts | — |
| `mcq` | question | `answer` = the correct `choices_en` item, `answer_zh` = the matching `choices_zh` item | `choices_en` / `choices_zh`, same count and order |
| `true_false` | statement | `answer` = `true` or `false` | — |
| `short_answer` | question | model answer in both | — (self-graded) |
| `flashcard` | question / term | answer in both; optional `hint_en` / `hint_zh` | — (self-graded) |

- `id`: `<deck code>-q001…`; `card_id` = the knowledge point it tests.
- `quote`: proof for the answer. **Verbatim** text copied from the source when the source is her own notes/files or openly licensed — never paraphrased or translated; `quote_zh`: its Chinese translation, shown as 「译文（非原文）」. If the source is Chinese, `quote` stays Chinese and `quote_zh` holds the English translation.
- **Copyrighted third-party sources** (published articles, courses, books, paid sites): don't copy their text into the repo (it is public). Put a section locator in `quote` — `§ <section heading as in the source>` — and its Chinese in `quote_zh` (`§ 负载均衡器`); the app shows it as 原文位置 next to the source link. Write `points`/`explanation` in your own words.
- Keep technical terms that are normally left in English (Kafka, CDN, B-Tree, TTL, ADR) in English inside the Chinese text; use one consistent translation per term across the deck.

### How the app uses them

① 过一遍: front = path › title + keywords; 不太熟 shows the full back (points, diagram, explanation, source with quotes). ② 测验: 我知道 → the question in its own format; 不太熟 → for fill-blank / short-answer / flashcard questions first a "which answer fits?" choice, then the real question; mcq / true-false are asked directly. 双语 / EN / 中 toggle on every knowledge card.

---

## LeetCode template (kind = leetcode)

One deck per NeetCode category (`lc-<category>`, folder tag `leetcode::<category>`, deck name = the English category). Cards are problems; they reuse the knowledge mechanics (过一遍 + 测验, rotation, 双语 toggle, ratings). Notes and code come from **her** solutions and Notion notes (Notion › Leetcode); if a solution is written by Claude, say so in `source` and test it (compile + the LeetCode examples) before adding.

### data/cards/lc-<category>.csv

`id,deck,number,title_en,title_zh,difficulty,url,alt_url,keywords_en,keywords_zh,points_en,points_zh,explanation_en,explanation_zh,code_lang,code,source,tags,image`

| column | meaning |
|---|---|
| number / title_en / title_zh | LeetCode number, English title, the leetcode.cn Chinese title (`1`, `Two Sum`, `两数之和`) |
| difficulty | `Easy` / `Medium` / `Hard` |
| url / alt_url | `https://leetcode.com/problems/<slug>/` and `https://leetcode.cn/problems/<slug>/` (or a NeetCode link) |
| keywords_en / keywords_zh | optional; the front is the title + links |
| points_en / points_zh | the solving notes, `\|`-separated, same count: brute force vs optimal complexity, then guiding questions with their answers (`How do you find the other number? → target − nums[i]`). The quiz's 💡 reveals them one by one |
| explanation_en / explanation_zh | optional one-line intuition or worked example |
| code_lang / code | `java` and the full solution (real newlines, 4-space indent). Wrap the **crucial parts** in `⟦…⟧` — conditions, the key update/return lines; not the loop headers, signatures or plain variable setup. Alternatives inside a blank: `⟦a‖b⟧` |
| source | where the notes/code came from (`her notes`, `Notion: …`, `code by Claude`) |
| tags | ≥1 `topic::` (`topic::hash-map`, `topic::two-pointers`, `topic::dynamic-programming` …) |

### data/questions/lc-<category>.csv

Usually one `code_fill` question per problem (`prompt_en` = `Fill in the missing code`, `prompt_zh` = `补全缺失的代码`; answer/choices/quote empty — the blanks come from the card's `code`). Other knowledge qtypes may be added (1–3 per problem), e.g. an `mcq` on complexity.

In the app: the code is shown with an input per blank; matching ignores whitespace and a trailing `;`. 💡 first reveals the notes, then fills blanks one at a time (→ 困难). If a blank differs from the reference she sees it and can choose 我的写法也对 (equivalent code) or 算错. The back shows notes + full code with the quiz parts highlighted.

---

## App notes

- Library (卡组库 tab): search decks (name, description, tags, folder, source), filter sheet (folders, flat tags, kind, status), folder tree from tags, list view. Per-deck card-tag filter (🏷️).
- Study modes (`settings.studyMode`): `both` 过一遍 + 测验 (default), `quizOnly` 只测验 (new cards → multiple choice), `reviewOnly` 只过一遍 (我知道 → 记得, 不太熟 → 忘了). `roundSize` = cards per round: phase 1 for those N cards, then phase 2 for the same N, then the next N (0 = the whole day's cards in one round).
- Ratings from a card's first test in phase 2: typed correctly → 记得 (太简单 → 简单); typed with a hint → 困难; choice / true-false / self-graded correct → 记得; wrong → 忘了. 不太熟 cards always count as 忘了 and must pass the real question before they leave the round. Retries don't change the schedule. Logic: `js/app.js` (study + knowledge sections), `js/quiz.js` (vocab), `js/knowledge.js` (knowledge).
- Spaced repetition: SM-2 variant (`js/srs.js`) — learning steps 1 / 10 min, graduate 1 day, Easy 4 days, ease 2.5 (min 1.3). A study day starts at 04:00.
- Progress storage (localStorage, export/import): `js/store.js`. There is no daily check-in, streak or achievement feature (removed 2026-12).
- Text-to-speech: device voices (`tts_lang` in decks.csv; Cantonese = zh-HK).
- Deploy: GitHub Pages from `main` root. `.nojekyll` must stay. No build step.
