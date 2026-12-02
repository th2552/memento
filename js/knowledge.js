// Knowledge decks (non-language content): bilingual knowledge points, each with 1–3 quiz questions.
// Data: data/cards/<code>.csv (points) + data/questions/<code>.csv (questions). See CLAUDE.md.

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const list = s => (s || "").split("|").map(x => x.trim()).filter(Boolean);
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// Bilingual text by the viewer's choice: "both" (English, Chinese underneath), "en" or "zh".
export function bi(en, zh, lang, { block = true } = {}) {
  if (lang === "en" || !zh) return esc(en || zh);
  if (lang === "zh") return esc(zh || en);
  return block ? `${esc(en)}<span class="zh">${esc(zh)}</span>` : `${esc(en)} <span class="zh-inline">${esc(zh)}</span>`;
}
// A prompt with ___ drawn as a blank line.
export function blanked(text) {
  return esc(text).replace(/_{3,}/g, '<span class="blank"></span>');
}

export function langToggle(lang) {
  const opt = (id, label) => `<button class="lang-btn ${lang === id ? "on" : ""}" data-klang="${id}">${label}</button>`;
  return `<span class="lang-toggle">${opt("both", "双语")}${opt("en", "EN")}${opt("zh", "中")}</span>`;
}

export function pickQuestion(card, rotation = 0) {
  const qs = card.questions || [];
  return qs.length ? qs[rotation % qs.length] : null;
}

export function answerForms(q) {
  return [...list(q.answer), ...list(q.answer_zh)];
}

export function sourceOf(card, deck) {
  const own = (card.source || "").trim();
  if (own) return { title: own.replace(/^https?:\/\//, "").slice(0, 80), url: /^https?:|^file:/.test(own) ? own : "", date: "" };
  return { title: deck.source_title || deck.source_url || "", url: deck.source_url || "", date: deck.source_date || "" };
}

// A quote is either verbatim source text (+ its translation) or a section locator "§ Section" (copyrighted sources).
const isLoc = q => /^§/.test((q.quote || "").trim());
function quoteHtml(quotes) {
  const verbatim = quotes.filter(q => !isLoc(q));
  const locs = [...new Map(quotes.filter(isLoc).map(q => [q.quote.trim(), q])).values()];
  return verbatim.map(q => `<blockquote>“${esc(q.quote)}”</blockquote>${q.quote_zh ? `<div class="quote-zh"><b>译文（非原文）</b>：${esc(q.quote_zh)}</div>` : ""}`).join("")
    + locs.map(q => `<div class="source-loc"><b>原文位置</b>：${esc(q.quote.replace(/^§\s*/, ""))}${q.quote_zh ? ` <span class="zh">（${esc(q.quote_zh.replace(/^§\s*/, ""))}）</span>` : ""}</div>`).join("");
}

export function sourceBlock(card, deck, quotes = []) {
  const s = sourceOf(card, deck);
  if (!s.title && !quotes.length) return "";
  const web = /^https?:/.test(s.url);
  return `<section class="source-box" aria-label="来源">
    <div class="source-head"><b>来源</b><span>${esc(s.date)}</span></div>
    ${quoteHtml(quotes)}
    ${s.title ? (web ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)} ↗</a>` : `<div class="source-title">${esc(s.title)}</div>`) : ""}
  </section>`;
}

// Phase 1 front: topic › subtopic, title, keyword cues (never the answers).
export function knowledgeFront(c, lang) {
  const ke = list(c.keywords_en), kz = list(c.keywords_zh);
  return `
    <div class="k-path">${bi(c.path_en, c.path_zh, lang, { block: false })} ›</div>
    <h2 class="k-title">${bi(c.title_en, c.title_zh, lang, { block: false })}</h2>
    <ul class="k-keywords">${ke.map((k, i) => `<li><span>${bi(k, kz[i], lang)}</span></li>`).join("")}</ul>`;
}

// Back: key points, explanation, source with verbatim quotes (+ translation) or section locators, tags.
export function knowledgeBack(c, deck, lang, q = null) {
  const pe = list(c.points_en), pz = list(c.points_zh);
  const quotes = q ? [q] : (c.questions || []).filter(x => x.quote);
  const n = (c.questions || []).length;
  return `
    <div class="k-path">${bi(c.path_en, c.path_zh, lang, { block: false })} ›</div>
    <h2 class="k-title sm">${bi(c.title_en, c.title_zh, lang, { block: false })}</h2>
    <div class="field"><div class="label">要点</div><ul class="k-points">${pe.map((p, i) => `<li>${bi(p, pz[i], lang)}</li>`).join("")}</ul></div>
    ${c.explanation_en || c.explanation_zh ? `<div class="field"><div class="label">解释</div><div class="k-expl">${bi(c.explanation_en, c.explanation_zh, lang)}</div></div>` : ""}
    ${sourceBlock(c, deck, quotes)}
    ${n > 1 ? `<p class="muted small">这个知识点共 ${n} 道题，下次复习换另一道</p>` : ""}
    <div class="tags">${(c.tags || "").split(/\s+/).filter(Boolean).map(t => `<span class="tag sm">${esc(t)}</span>`).join("")}</div>`;
}

// The question itself (phase 2). Returns { html, options } — options for mcq / true_false.
export function questionView(q, lang, state) {
  const prompt = `<div class="k-prompt">${lang === "zh" ? blanked(q.prompt_zh) : blanked(q.prompt_en)}</div>
    ${lang === "both" && q.prompt_zh ? `<div class="k-prompt zh">${blanked(q.prompt_zh)}</div>` : ""}`;
  if (q.qtype === "mcq") {
    const ce = list(q.choices_en), cz = list(q.choices_zh);
    const options = state.options || shuffle(ce.map((en, i) => ({ en, zh: cz[i] || "", correct: en === q.answer })));
    return { options, html: `${prompt}<div class="options">${options.map((o, i) => `<button class="opt" data-i="${i}"><b>${i + 1}</b> ${bi(o.en, o.zh, lang)}</button>`).join("")}</div>` };
  }
  if (q.qtype === "true_false") {
    const options = state.options || [{ en: "True", zh: "对", correct: q.answer === "true" }, { en: "False", zh: "错", correct: q.answer === "false" }];
    return { options, html: `${prompt}<div class="options tf">${options.map((o, i) => `<button class="opt" data-i="${i}"><b>${i + 1}</b> ${bi(o.en, o.zh, lang, { block: false })}</button>`).join("")}</div>` };
  }
  if (q.qtype === "fill_blank") {
    return { options: null, html: `${prompt}
      <form id="type-form" class="type-form" autocomplete="off">
        <input id="type-in" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="英文或中文都可以" enterkeyhint="done">
        <button class="btn primary" type="submit">检查</button>
      </form>
      <div class="hint-row">${state.hintLevel ? `<span class="hint big-hint">${esc(hintOf(q))}</span>` : ""}</div>
      <div class="row gap center">
        ${state.hintLevel ? "" : `<button class="btn sm" id="q-hint">💡 提示（首字母）</button>`}
        <button class="btn sm" id="q-giveup">😶 想不起来</button>
      </div>` };
  }
  // short_answer / flashcard: think, reveal the model answer, grade yourself
  const hint = q.qtype === "flashcard" && (q.hint_en || q.hint_zh) && state.hintLevel ? `<div class="hint-row"><span class="hint">${bi(q.hint_en, q.hint_zh, lang, { block: false })}</span></div>` : "";
  return { options: null, html: `${prompt}${hint}
    ${state.revealed ? `<div class="field model"><div class="label">参考答案</div><div>${bi(q.answer, q.answer_zh, lang)}</div></div>`
      : `<p class="muted small center">先在心里（或纸上）答一遍，再看参考答案。</p>
         <div class="row gap center">
           ${q.qtype === "flashcard" && (q.hint_en || q.hint_zh) && !state.hintLevel ? `<button class="btn sm" id="q-hint">💡 提示</button>` : ""}
           <button class="btn primary" id="q-reveal">显示参考答案 <kbd>空格</kbd></button>
         </div>`}` };
}

function hintOf(q) {
  const a = list(q.answer)[0] || list(q.answer_zh)[0] || "";
  return [...a].map((ch, i) => (i === 0 || /[\s\-'’]/.test(ch)) ? ch : "＿").join(" ");
}

// Recognition step for 不太熟 cards whose question isn't multiple choice:
// "which answer fits?" with the correct answer and answers of other questions in the deck.
export function recognitionOptions(q, deckQuestions) {
  const short = s => (s || "").length > 90 ? s.slice(0, 88) + "…" : s;
  const label = x => x.qtype === "fill_blank" ? { en: list(x.answer)[0], zh: list(x.answer_zh)[0] } : { en: short(x.answer), zh: short(x.answer_zh) };
  const sameKind = x => (q.qtype === "fill_blank") === (x.qtype === "fill_blank");
  const mine = label(q);
  const pool = shuffle(deckQuestions.filter(x => x.id !== q.id && ["fill_blank", "short_answer", "flashcard"].includes(x.qtype)));
  const seen = new Set([mine.en]), wrong = [];
  for (const x of [...pool.filter(sameKind), ...pool.filter(x => !sameKind(x))]) {
    const l = label(x);
    if (!l.en || seen.has(l.en)) continue;
    seen.add(l.en); wrong.push({ ...l, correct: false });
    if (wrong.length >= 3) break;
  }
  return shuffle([{ ...mine, correct: true }, ...wrong]);
}

export function searchText(c) {
  return [c.title_en, c.title_zh, c.path_en, c.path_zh, c.keywords_en, c.keywords_zh, c.points_en, c.points_zh, c.explanation_en, c.explanation_zh].join(" ");
}
