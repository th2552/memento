# 词卡 Flashcards

A small flashcard app with two kinds of deck: **vocabulary** decks for Chinese, English, Japanese and Cantonese, and **bilingual (English / 中文) knowledge** decks built from articles and docs, such as system design and AI. It runs entirely in the browser and is hosted on GitHub Pages.

**Features**
- Deck library (卡组库): search decks, browse folders built from deck tags (e.g. 语言 › 中文, 技术 › 系统设计), and filter by folder, tag, deck type or status
- Knowledge decks: each card is one concept with keyword cues on the front, bilingual key points and an explanation on the back, and the source with verbatim quotes. Each card has 1–3 quiz questions (fill-in-the-blank in English or Chinese, multiple choice, true/false, short answer). A 双语 / EN / 中 toggle switches the language
- Three study modes. **过一遍 + 测验** (default): first mark each card 我知道 or 不太熟, then get tested: type the words you knew; for the rest, multiple choice and then typing. Wrong answers repeat until correct. **只测验** skips the first phase. **只过一遍** skips the quiz
- Spaced repetition scheduled like Anki
- LeetCode decks by NeetCode category: problem title and links on the front, solving notes and the solution on the back, and a quiz that asks you to fill in the key lines of code
- A daily learning set built from every deck: default new cards per day for each folder (中文, 英文, 系统设计…) are set in `data/daily.json`, and can be changed for the day when you press 学习全部
- Pronunciation on every card: pinyin, IPA, Jyutping or kana, plus an easy respelling, tone hints and 🔊 text-to-speech
- A memory picture for every card, kept in `images/`
- Daily check-in with streaks, a 20-week calendar heatmap, a 30-day chart, a 7-day forecast and per-deck mastery
- 22 achievements to unlock
- Filter by tag within each deck, plus search in Browse
- Export / import of learning progress (JSON) and cards (CSV, or an Anki plain-text export)
- Settings and progress are stored on each device; to move them to another device, export and import a JSON backup
- Works offline and can be installed on the home screen ("Add to Home Screen")

**Data:** the deck index is `data/decks.csv` and the folder names are in `data/folders.csv`. Each deck has its own file in `data/cards/`, and knowledge decks also have a questions file in `data/questions/`. Default daily new-card numbers per folder are in `data/daily.json`. Vocabulary pictures are in `images/`. See [CLAUDE.md](CLAUDE.md) for both card templates and the rules for adding cards. Knowledge decks are generated with the `learn-from-content` skill in `.claude/skills/`.

**Run locally:** `python3 -m http.server`, then open http://localhost:8000

**Deploy:** in the repo go to Settings → Pages → Build and deployment → Deploy from a branch → `main` / root.
