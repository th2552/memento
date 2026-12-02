# 词卡 Flashcards

A small flashcard app for Chinese, English, Japanese and Cantonese vocabulary. It runs entirely in the browser and is hosted on GitHub Pages.

**Features**
- Three study modes. **过一遍 + 测验** (default): first mark each card 我知道 or 不太熟, then get tested: type the words you knew; for the rest, multiple choice and then typing. Wrong answers repeat until correct. **只测验** skips the first phase. **只过一遍** skips the quiz
- Spaced repetition scheduled like Anki
- Pronunciation on every card: pinyin, IPA, Jyutping or kana, plus an easy respelling, tone hints and 🔊 text-to-speech
- A memory picture for every card, kept in `images/`
- Daily check-in with streaks, a 20-week calendar heatmap, a 30-day chart, a 7-day forecast and per-deck mastery
- 22 achievements to unlock
- Filter by tag within each deck, plus search in Browse
- Export / import of learning progress (JSON) and cards (CSV, or an Anki plain-text export)
- Settings and progress are stored on each device; to move them to another device, export and import a JSON backup
- Works offline and can be installed on the home screen ("Add to Home Screen")

**Data:** the cards live in `data/cards.csv`, one row per card. Pictures are in `images/`, and the CSV stores the path to each picture. See [CLAUDE.md](CLAUDE.md) for the card format and the rules for adding cards.

**Run locally:** `python3 -m http.server`, then open http://localhost:8000

**Deploy:** in the repo go to Settings → Pages → Build and deployment → Deploy from a branch → `main` / root.
