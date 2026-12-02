# Quality bar

- **Quotes: verbatim or a locator.** For the user's own notes/files (or openly licensed text), every question's `quote` must match the extracted text exactly (literal search); never fabricate, paraphrase or translate a quote — translations go in `quote_zh`, shown as 译文. For copyrighted third-party sources (articles, courses, books, paid sites) don't copy text into the public repo: use `§ <section heading>` in `quote` and the Chinese heading in `quote_zh`, and write points in your own words.
- **Volume matches source density.** Spread points and questions across all sections in proportion; don't front-load the first section.
- **No filler.** Don't add a question type just to have one of each. A section with no real content gets no points — say so to the user.
- **Topics are thematic, sections are positional.** `path_en/zh` = where in the source; `topic::` tags = which concept, reused across sections.
- **Keywords are cues, not answers.** A keyword that contains (or translates) a fill-blank or mcq answer makes the quiz pointless — the validator rejects it.
- **Bilingual, consistently.** Every learner-facing field has English and 简体中文 with the same meaning. Keep terms normally left in English (Kafka, CDN, B-Tree, TTL, ADR, PR) in English inside the Chinese; translate each other term one way throughout the deck, and list its common alternative translations in fill-blank `answer_zh` so either is accepted.
- **Accurate translations.** Translate meaning, not word by word; if a term has no settled Chinese translation, keep the English and add a short Chinese gloss in `points_zh`.
