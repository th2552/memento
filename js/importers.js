// Import cards from (a) this repo's CSV format or (b) an Anki "Notes in Plain Text" export.
import { parseCSV, parseDelimited } from "./csv.js";

import { deriveAnswer, glossOf } from "./quiz.js";

export const CARD_COLS = ["id", "deck", "front", "answer", "reading", "pronunciation", "meaning", "english", "gloss", "chinese",
  "explanation", "my_example", "example", "breakdown", "my_note", "tags", "distractors", "source", "image"];

// Fill quiz fields for cards that come without them.
function withQuizFields(card, hadAnswerColumn) {
  if (!hadAnswerColumn) card.answer = deriveAnswer(card);
  if (!card.gloss) card.gloss = glossOf(card);
  return card;
}

const LABELS = {
  "释义": "meaning", "意味": "meaning", "meaning": "meaning",
  "english": "english", "中文": "chinese",
  "你的例句": "my_example", "例句": "example", "例文": "example", "example": "example",
  "你的记法": "my_note", "备注": "my_note",
};

export function hash(s) {
  let h = 2166136261;
  for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

const stripTags = s => s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
const brToNl = s => (s || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/?(div|p)[^>]*>/gi, "\n");

export function parseBack(backHtml) {
  const out = {};
  const lines = brToNl(backHtml).split("\n");
  let i = 0;
  while (i < lines.length && !stripTags(lines[i])) i++;
  // The first line is the reading unless it is a labelled line.
  const first = stripTags(lines[i] || "");
  if (first && !/^[^：:]{1,8}[：:]/.test(first)) {
    const m = first.match(/^(.*?)[（(]\s*([A-Za-zāēīōūĀĒĪŌŪ' \-]+)\s*[）)]$/);
    if (m && /[\u3040-\u30ff]/.test(m[1])) { out.reading = m[1].trim(); out.pronunciation = m[2].trim(); } else out.reading = first;
    i++;
  }
  let lastKey = null;
  for (; i < lines.length; i++) {
    const t = stripTags(lines[i]);
    if (!t) continue;
    const m = t.match(/^([^：:]{1,12})[：:]\s*(.*)$/);
    const key = m && LABELS[m[1].trim().toLowerCase()] ? LABELS[m[1].trim().toLowerCase()] : null;
    if (key) { out[key] = out[key] ? out[key] + "\n" + m[2] : m[2]; lastKey = key; }
    else if (lastKey) out[lastKey] += "\n" + t;
    else out.meaning = out.meaning ? out.meaning + "\n" + t : t;
  }
  return out;
}

export function parseAnkiText(text, deckByName) {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const meta = { separator: "\t", html: true };
  const body = [];
  for (const l of lines) {
    const m = l.match(/^#([a-z ]+):(.*)$/i);
    if (m && body.length === 0) meta[m[1].trim().toLowerCase()] = m[2].trim();
    else body.push(l);
  }
  const sepWord = { tab: "\t", comma: ",", semicolon: ";", pipe: "|", space: " " };
  const sep = sepWord[meta.separator] ?? meta.separator ?? "\t";
  const col = name => meta[`${name} column`] ? parseInt(meta[`${name} column`], 10) - 1 : -1;
  const deckCol = col("deck"), tagsCol = col("tags"), guidCol = col("guid"), ntCol = col("notetype");
  const special = new Set([deckCol, tagsCol, guidCol, ntCol].filter(x => x >= 0));
  const rows = parseDelimited(body.join("\n"), sep).filter(r => r.some(c => c.trim()));
  const cards = [];
  for (const r of rows) {
    const fields = r.filter((_, k) => !special.has(k));
    const [front, back = "", engExp = "", breakdown = ""] = fields;
    if (!stripTags(front || "")) continue;
    const deck = deckCol >= 0 ? r[deckCol].split("::").pop().trim() : "Imported";
    const card = Object.fromEntries(CARD_COLS.map(c => [c, ""]));
    Object.assign(card, parseBack(back));
    card.front = stripTags(front);
    card.deck = deck;
    const multi = html => brToNl(html).split("\n").map(stripTags).filter(Boolean).join("\n");
    card.explanation = multi(engExp);
    card.breakdown = multi(breakdown);
    // Japanese/Cantonese cards keep the English translation in the "English Explanation" field.
    if (!card.english && card.explanation && card.explanation.length < 80 && !/[.;]\s+\S+\s+\S+\s+\S+/.test(card.explanation) && /^(ja|yue)/.test(deckByName(deck)?.code || "")) {
      card.english = card.explanation; card.explanation = "";
    }
    if (card.explanation && card.explanation === card.english) card.explanation = "";
    card.tags = tagsCol >= 0 ? r[tagsCol].trim() : "";
    const code = deckByName(deck)?.code || "custom";
    card.id = `${code}-u${hash(deck + "|" + card.front)}`;
    cards.push(withQuizFields(card, false));
  }
  return cards;
}

export function parseRepoCSV(text, deckByName) {
  return parseCSV(text).filter(r => r.front).map(r => {
    const hadAnswer = "answer" in r;
    const card = Object.fromEntries(CARD_COLS.map(c => [c, r[c] ?? ""]));
    if (!card.id) card.id = `${deckByName(card.deck)?.code || "custom"}-u${hash(card.deck + "|" + card.front)}`;
    return withQuizFields(card, hadAnswer);
  });
}

export function detectAndParse(text, filename, deckByName) {
  const isAnki = /^#separator:|^#html:/m.test(text.slice(0, 500)) || /\.txt$/i.test(filename);
  return isAnki ? parseAnkiText(text, deckByName) : parseRepoCSV(text, deckByName);
}
