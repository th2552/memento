---
name: learn-from-content
description: Use when the user wants to turn an article, PDF, Word doc, slide deck, webpage or plain text into flashcards and quiz questions in her memento flashcard app — for non-language content only (tech, system design, interview prep, any subject). Trigger phrases like "make flashcards from this", "quiz me on this article", "turn this into a deck", or /learn-from-content. Not for vocabulary or language learning — those use the vocab template in the repo's CLAUDE.md.
---

# /learn-from-content

Turn a source (file or URL) into a **bilingual (English + 简体中文) knowledge deck** in the memento repo (github.com/th2552/memento): knowledge points with keyword cues, each with 1–3 quiz questions backed by a verbatim quote (own notes) or a § section locator (copyrighted sources).

```
/learn-from-content <file-or-url> [folder tag, e.g. tech::system-design]
```

`<skill-dir>` = the folder this SKILL.md is in. Run scripts with `python3` (or `python` where `python3` isn't on PATH).

## Step 0 — Repo and template

Work inside the memento repo (the folder with `data/decks.csv` and `CLAUDE.md`). If the current folder isn't it, ask for its path or clone it. `git pull` first — the repo may have changed.
Read the **Knowledge template** section of `CLAUDE.md` — it is the exact schema. This skill never writes vocabulary cards: if the source is a word list or the user wants to learn words/phrases of a language, stop and use the Vocab template instead.

## Step 1 — Extract clean text

```
python3 "<skill-dir>/scripts/extract.py" "<source>" [--out <path>]
```

Handles PDF, DOCX, PPTX, HTML, URLs and plain text/markdown; strips boilerplate; warns when the result looks thin (e.g. client-rendered or gated pages). Read the summary; if thin, open the output and judge it before continuing — never write questions off garbled or near-empty text, and tell the user which sections had no usable content. Note the printed "Source link" (URL, or `file://` URI for a local file) for `source_url`.

## Step 2 — Read in full and outline

Read the entire extracted text before writing. Outline: sections in document order (→ `path_en/zh`), the key concepts in each (→ knowledge points), and 3–8 cross-cutting topics (→ `topic::` tags; thematic, not positional).

## Step 3 — Plan the deck

- `code`: kebab-case `<area>-<topic>-<short>` (e.g. `tech-sd-keytech`), unique in `data/decks.csv`. Regenerating the same source → reuse its code and keep existing ids for unchanged points.
- Folder tag(s): reuse existing ones in `data/folders.csv` (or the one the user named). Add a `folders.csv` row (`tag,name_zh,name_en,order`) only for a genuinely new folder; avoid making a sub-folder for a single deck unless asked.
- Flat tags (e.g. `interview`), colour, `description` (Chinese, one line), `source_title`, `source_url`, `source_date` (today, YYYY-MM-DD).

## Step 4 — Write knowledge points (`data/cards/<code>.csv`)

One row per concept — not per sentence and not per question. Volume follows source density (a short note: 2–4 points; a long guide: 15–30). For each:
- `title_en/zh`, `path_en/zh` (its section).
- `keywords_en/zh`: 2–5 cues, **≤3 English words / ≤8 汉字 each**, same count in both. They prompt recall **without containing any answer** to this point's fill-blank or multiple-choice questions.
- `points_en/zh`: the key facts (fuller than keywords), same count in both.
- `explanation_en/zh`: 1–3 sentences of context.
- `tags`: 1–2 `topic::` tags.
- `image` (optional): when the source has a diagram (Mermaid, ASCII art, a screenshot of a flow or chart) that explains a point, redraw it as `diagrams/<deck-prefix>-<topic>.mmd` with bilingual `"English¦中文"` labels and put the path here. Follow the **Diagrams** rules in CLAUDE.md (phone-first `flowchart TD`, short labels) and run `python3 scripts/check_diagrams.py <names>` until it reports 0 problems.

## Step 5 — Write questions (`data/questions/<code>.csv`)

1–3 per point, mixing `fill_blank`, `mcq`, `true_false`, `short_answer`, `flashcard` (skip a type the source doesn't support — no filler). Every question:
- bilingual prompt (`prompt_en`, `prompt_zh`); fill-blank prompts have `___` in both;
- `quote`: for her own notes/files, copied **verbatim** from the extracted text — check it with a literal search; `quote_zh`: its translation (never presented as the original). For copyrighted third-party sources, `§ <section heading>` / `§ <中文标题>` instead, with points in your own words (see quality-bar.md);
- answers per CLAUDE.md: fill-blank accepted forms in **both** languages (`answer` English forms, `answer_zh` Chinese forms incl. common alternative translations); mcq `choices_en/zh` in matching order with `answer`/`answer_zh` = the correct items; true/false `true|false`; short-answer / flashcard model answers in both languages.

See `references/quality-bar.md` before writing.

## Step 6 — Register, validate, publish

1. Add the deck row to `data/decks.csv` (`kind` = `knowledge`, `language` = `en`, `tts_lang` = `en-US`).
2. `python3 scripts/validate.py` → fix until 0 errors.
3. `git pull`, then commit only the new/changed deck files (`data/decks.csv`, `data/folders.csv` if changed, `data/cards/<code>.csv`, `data/questions/<code>.csv`) and push. GitHub Pages updates within a minute or two.
4. Tell the user: deck name, folder, number of knowledge points and questions, and any sections that had no usable content.
