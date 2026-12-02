import { parseCSV, toCSV } from "./csv.js";
import { schedule, formatInterval, bucket, dayKey, dayStart, DAY, LEARN_AHEAD } from "./srs.js";
import { store, streaks, DEFAULT_SETTINGS } from "./store.js";
import { toneHints, stressHint, speak, canSpeak } from "./pronounce.js";
import { CARD_COLS, detectAndParse } from "./importers.js";
import { ACHIEVEMENTS } from "./achievements.js";
import { normalize, checkTyped, maskText, meaningOptions, wordOptions, hintFor, canType, glossOf, deriveAnswer } from "./quiz.js";

// ---------- state ----------
let decks = [], cards = [], byId = new Map();
let tab = "decks";
let session = null;          // active study session
const $ = sel => document.querySelector(sel);
const view = () => $("#view");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nl = s => esc(s).replace(/\n/g, "<br>");
const tagsOf = c => (c.tags || "").split(/\s+/).filter(Boolean);
const deckByName = name => decks.find(d => d.deck === name);
const deckOf = c => deckByName(c.deck) || { code: "custom", deck: c.deck, tts_lang: "en-US", reading_type: "", color: "#555" };
const S = () => store.data.settings;

// ---------- boot ----------
async function boot() {
  store.load();
  const [deckText, cardText] = await Promise.all([
    fetch("data/decks.csv", { cache: "no-cache" }).then(r => r.text()),
    fetch("data/cards.csv", { cache: "no-cache" }).then(r => r.text()),
  ]);
  decks = parseCSV(deckText);
  rebuildCards(parseCSV(cardText));
  document.querySelectorAll(".tabbar button").forEach(b => b.addEventListener("click", () => go(b.dataset.tab)));
  $("#modal .modal-close").addEventListener("click", closeModal);
  $("#modal").addEventListener("click", e => { if (e.target.id === "modal") closeModal(); });
  document.addEventListener("keydown", onKey);
  updateStreakPill();
  go("decks");
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}

let repoCards = [];
function rebuildCards(fromRepo) {
  if (fromRepo) repoCards = fromRepo;
  const ids = new Set(repoCards.map(c => c.id));
  const keys = new Set(repoCards.map(c => c.deck + "|" + c.front));
  const extra = store.data.customCards.filter(c => !ids.has(c.id) && !keys.has(c.deck + "|" + c.front));
  cards = [...repoCards, ...extra];
  byId = new Map(cards.map(c => [c.id, c]));
  for (const c of extra) if (!deckByName(c.deck)) decks.push({ code: "custom-" + decks.length, deck: c.deck, language: "", tts_lang: "en-US", reading_type: "", color: "#64748b", description: "导入的卡组" });
}

function go(t) {
  tab = t; session = t === "study" ? session : null;
  document.querySelectorAll(".tabbar button").forEach(b => b.classList.toggle("active", b.dataset.tab === t || (t === "study" && b.dataset.tab === "decks")));
  ({ decks: renderDecks, study: renderStudy, browse: renderBrowse, progress: renderProgress, guide: renderGuide, settings: renderSettings })[t]();
  window.scrollTo(0, 0);
}

// ---------- scheduling helpers ----------
const st = id => store.data.srs[id];
function scopeCards(deckCode, tags) {
  return cards.filter(c => (!deckCode || deckOf(c).code === deckCode) &&
    (!tags?.length || tagsOf(c).some(t => tags.includes(t))));
}
function newDoneToday(deckCode) {
  const d = store.today().decks || {};
  return deckCode ? (d[deckCode]?.newCards || 0) : Object.values(d).reduce((a, x) => a + (x.newCards || 0), 0);
}
function counts(list, deckCode) {
  const now = Date.now(), end = dayStart() + DAY;
  let due = 0, learning = 0, fresh = 0;
  for (const c of list) {
    const s = st(c.id);
    if (!s || s.status === "new") fresh++;
    else if (s.status === "review") { if (s.due < end) due++; }
    else if (s.due <= now + LEARN_AHEAD) learning++;
  }
  const limit = deckCode ? S().newPerDay : S().newPerDay * Math.max(1, decks.length);
  const newAvail = Math.max(0, Math.min(fresh, limit - newDoneToday(deckCode)));
  return { due, learning, fresh, newAvail, total: list.length };
}
function buildQueue(deckCode, tags) {
  const list = scopeCards(deckCode, tags), end = dayStart() + DAY;
  const review = [], fresh = [];
  for (const c of list) {
    const s = st(c.id);
    if (!s || s.status === "new") fresh.push(c.id);
    else if (s.status === "review" && s.due < end) review.push(c.id);
  }
  shuffle(review);
  const { newAvail } = counts(list, deckCode);
  return { list: list.map(c => c.id), queue: [...review, ...fresh.slice(0, newAvail)] };
}
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

function nextCardId(skip = new Set()) {
  const now = Date.now(), end = dayStart() + DAY;
  const learningIds = session.list.filter(id => { const s = st(id); return !skip.has(id) && s && (s.status === "learning" || s.status === "relearning"); });
  const dueNow = learningIds.filter(id => st(id).due <= now).sort((a, b) => st(a).due - st(b).due);
  if (dueNow.length) return dueNow[0];
  session.queue = session.queue.filter(id => { const s = st(id); return !s || s.status === "new" || (s.status === "review" && s.due < end); });
  const q = session.queue.find(id => !skip.has(id));
  if (q) return q;
  const ahead = learningIds.filter(id => st(id).due <= now + LEARN_AHEAD).sort((a, b) => st(a).due - st(b).due);
  return ahead[0] || null;
}

// ---------- decks view ----------
function renderDecks() {
  $("#title").textContent = "词卡";
  const all = counts(cards, null);
  const today = store.today();
  const goal = S().dailyGoal;
  let html = `
  <section class="hero">
    <div>
      <div class="muted">今日复习</div>
      <div class="big">${today.reviews}<span class="muted"> / ${goal}</span></div>
      <div class="bar"><i style="width:${Math.min(100, today.reviews / goal * 100)}%"></i></div>
    </div>
    <div class="hero-right">
      ${today.checkedIn ? `<span class="badge ok">✅ 已打卡</span>` : `<span class="badge">还没打卡</span>`}
      <button class="btn primary" id="study-all" ${all.due + all.learning + all.newAvail ? "" : "disabled"}>学习全部 · ${all.due + all.learning + all.newAvail}</button>
    </div>
  </section>
  <section class="panel mode-panel"><div class="muted small">学习模式</div>${modePicker()}</section>
  <section class="deck-list">`;
  for (const d of decks) {
    const tags = store.data.deckFilters[d.code] || [];
    const list = scopeCards(d.code, tags);
    const total = scopeCards(d.code).length;
    const c = counts(list, d.code);
    html += `
    <article class="deck" style="--deck:${d.color}">
      <div class="deck-main" data-study="${d.code}">
        <div class="deck-name">${esc(d.deck)}</div>
        <div class="deck-desc muted">${esc(d.description || "")} · 共 ${total} 张</div>
        <div class="deck-counts">
          <span class="c-due" title="今天到期">${c.due + c.learning} 复习</span>
          <span class="c-new" title="今天可学的新卡">${c.newAvail} 新卡</span>
        </div>
        ${tags.length ? `<div class="filter-note">🏷️ 只学：${tags.map(t => `<span class="tag sm">${esc(t)}</span>`).join("")}</div>` : ""}
      </div>
      <button class="icon-btn" data-filter="${d.code}" title="按标签筛选" ${total ? "" : "disabled"}>🏷️</button>
    </article>`;
  }
  html += `</section>
  ${cards.length < 200 ? `<p class="muted small center">卡片来自仓库里的 data/cards.csv。在「设置」里可以导入 Anki 导出的文件。</p>` : ""}`;
  view().innerHTML = html;
  $("#study-all")?.addEventListener("click", () => startSession(null, []));
  bindModePicker(renderDecks);
  view().querySelectorAll("[data-study]").forEach(el => el.addEventListener("click", () => {
    const code = el.dataset.study;
    startSession(code, store.data.deckFilters[code] || []);
  }));
  view().querySelectorAll("[data-filter]").forEach(el => el.addEventListener("click", () => openTagFilter(el.dataset.filter)));
}

function tagCounts(list) {
  const m = new Map();
  for (const c of list) for (const t of tagsOf(c)) m.set(t, (m.get(t) || 0) + 1);
  return [...m.entries()].sort((a, b) => (b[0].startsWith("topic::") - a[0].startsWith("topic::")) || b[1] - a[1] || a[0].localeCompare(b[0]));
}

function openTagFilter(code) {
  const d = decks.find(x => x.code === code);
  const sel = new Set(store.data.deckFilters[code] || []);
  const render = () => {
    const tc = tagCounts(scopeCards(code));
    $("#modal-body").innerHTML = `
      <h2>${esc(d.deck)} · 标签筛选</h2>
      <p class="muted small">选中的标签之间是「或」：卡片带任意一个选中标签就会被学习。不选 = 全部。</p>
      <div class="chips">${tc.map(([t, n]) => `<button class="chip ${sel.has(t) ? "on" : ""}" data-t="${esc(t)}">${esc(t)} <small>${n}</small></button>`).join("")}</div>
      <div class="row gap">
        <button class="btn" id="tf-clear">清除</button>
        <button class="btn primary" id="tf-save">保存（${sel.size ? scopeCards(code, [...sel]).length : scopeCards(code).length} 张）</button>
      </div>`;
    $("#modal-body").querySelectorAll(".chip").forEach(b => b.addEventListener("click", () => { sel.has(b.dataset.t) ? sel.delete(b.dataset.t) : sel.add(b.dataset.t); render(); }));
    $("#tf-clear").onclick = () => { sel.clear(); render(); };
    $("#tf-save").onclick = () => { store.data.deckFilters[code] = [...sel]; store.save(); closeModal(); renderDecks(); };
  };
  render(); openModal();
}

// ---------- study ----------
// Study modes (Settings → 学习模式):
//   both       过一遍 + 测验 (default): phase 1 — see each word, 我知道 → next, 不太熟 → see the full card;
//              phase 2 — 我知道 cards: type the word from its meaning (cloze); 不太熟 cards: multiple choice.
//              Wrong answers go to the back of phase 2 until correct. The first test of a card sets its rating.
//   quizOnly   只测验: skip phase 1 — studied cards → typing, new cards → multiple choice.
//   reviewOnly 只过一遍: skip phase 2 — 我知道 counts as 记得, 不太熟 as 忘了 (the card comes back soon).
const MODES = [
  { id: "both", name: "过一遍 + 测验", desc: "先过一遍，再测验（默认）" },
  { id: "quizOnly", name: "只测验", desc: "跳过「过一遍」，直接考" },
  { id: "reviewOnly", name: "只过一遍", desc: "跳过测验，自己判断会不会" },
];
const mode = () => MODES.some(m => m.id === S().studyMode) ? S().studyMode : "both";

function startSession(deckCode, tags) {
  const { list, queue } = buildQueue(deckCode, tags);
  session = { deckCode, tags, list, queue, current: null, shownAt: 0, done: 0,
              round: null, roundNo: 0, result: null, hintLevel: 0, options: null, qundo: null };
  tab = "study"; go("study");
}

// Collect the next round: learning cards that are due (or nearly), then the day's queue.
function buildRound() {
  const now = Date.now(), end = dayStart() + DAY;
  const learning = session.list.filter(id => { const s = st(id); return s && (s.status === "learning" || s.status === "relearning") && s.due <= now + LEARN_AHEAD; })
    .sort((a, b) => st(a).due - st(b).due);
  session.queue = session.queue.filter(id => { const s = st(id); return !s || s.status === "new" || (s.status === "review" && s.due < end); });
  const size = S().roundSize > 0 ? S().roundSize : Infinity;
  const ids = [...new Set([...learning, ...session.queue])].slice(0, size);
  if (!ids.length) return null;
  const taken = new Set(ids);
  session.queue = session.queue.filter(id => !taken.has(id));
  session.roundNo++;
  if (mode() === "quizOnly") {
    // straight to the quiz: cards she has studied before → type the word; brand-new ones → multiple choice
    const p2 = shuffle(ids.map(id => { const c = byId.get(id), x = st(id);
      const unsure = !x || x.status === "new";   // brand-new words are treated like 不太熟
      const type = unsure ? "mcq" : canType(c) ? "type" : "which";
      return { id, type, rated: false, unsure }; }));
    return { phase: 2, p1: ids, i: ids.length, choice: {}, revealed: false, p2, total2: p2.length };
  }
  return { phase: 1, p1: ids, i: 0, choice: {}, revealed: false, p2: [], total2: 0 };
}

function renderStudy() {
  if (!session) return go("decks");
  const d = session.deckCode ? decks.find(x => x.code === session.deckCode) : null;
  $("#title").textContent = d ? d.deck : "全部卡组";
  if (!session.round || (session.round.phase === 2 && !session.round.p2.length)) session.round = buildRound();
  session.current = !session.round ? null
    : session.round.phase === 1 ? session.round.p1[session.round.i] : session.round.p2[0].id;
  if (!session.current) {
    const t = store.today();
    view().innerHTML = `
      <section class="done">
        <div class="done-emoji">🎉</div>
        <h2>这一组学完了！</h2>
        <p>本次复习 ${session.done} 张 · 今天共 ${t.reviews} 张</p>
        ${t.checkedIn ? `<p class="badge ok">✅ 今日已打卡</p>` : `<button class="btn primary" id="checkin">完成今日打卡</button>`}
        <div class="row gap center">
          ${session.qundo ? `<button class="btn" id="undo">↩︎ 撤销上一步</button>` : ""}
          <button class="btn" id="back">返回卡组</button>
        </div>
      </section>`;
    $("#back").onclick = () => go("decks");
    $("#checkin")?.addEventListener("click", () => { checkIn(); renderStudy(); });
    $("#undo")?.addEventListener("click", undo);
    return;
  }
  session.shownAt = Date.now();
  session.hintLevel = 0; session.result = null; session.options = null;
  drawQuiz();
  window.scrollTo(0, 0);
}

function remainingLabel() {
  if (session.round) {
    const r = session.round;
    const later = session.queue.length ? ` · 之后还有 ${session.queue.length}` : "";
    return r.phase === 1 ? `第 ${session.roundNo} 轮 · 过一遍 ${r.i + 1}/${r.p1.length}${later}`
      : `第 ${session.roundNo} 轮 · 测验 剩 ${r.p2.length} 题${later}`;
  }
  const now = Date.now(), end = dayStart() + DAY;
  let n = 0, l = 0;
  for (const id of session.queue) { const s = st(id); if (!s || s.status === "new") n++; else if (s.status === "review" && s.due < end) n++; }
  for (const id of session.list) { const s = st(id); if (s && (s.status === "learning" || s.status === "relearning") && s.due <= now + LEARN_AHEAD) l++; }
  return `剩余 ${n} · 学习中 ${l}`;
}

function cardBack(c) {
  const d = deckOf(c);
  const hints = toneHints(c.reading, d.reading_type);
  const stress = d.language === "en" ? stressHint(c.pronunciation) : "";
  const block = (label, val, cls = "") => val ? `<div class="field ${cls}"><div class="label">${label}</div><div>${nl(val)}</div></div>` : "";
  const lang = d.tts_lang;
  return `
    <div class="pron">
      ${c.reading ? `<div class="reading">${esc(c.reading)}</div>` : ""}
      ${c.pronunciation ? `<div class="say">🗣️ ${esc(c.pronunciation)} ${stress ? `<span class="muted small">（${stress}）</span>` : ""}</div>` : ""}
      ${hints.length ? `<div class="hints">${hints.map(h => `<span class="hint">${esc(h)}</span>`).join("")}</div>` : ""}
      ${canSpeak() ? `<div class="row gap"><button class="btn sm" data-say="${esc(c.front)}" data-lang="${lang}">🔊 读一遍</button><button class="btn sm" data-say="${esc(c.front)}" data-lang="${lang}" data-slow="1">🐢 慢速</button></div>` : ""}
    </div>
    ${c.image ? `<img class="memo" src="${esc(c.image)}" alt="记忆图：${esc(c.front)}" loading="lazy" onerror="this.remove()">` : ""}
    ${block(d.language === "en" ? "Meaning" : d.language === "ja" ? "意味" : "释义", c.meaning)}
    ${block("English", c.english)}
    ${block("中文", c.chinese)}
    ${block("English explanation", c.explanation)}
    ${block("逐字解释", c.breakdown, "breakdown")}
    ${block("你的例句", c.my_example, "example")}
    ${c.example ? `<div class="field example"><div class="label">${d.language === "en" ? "Example" : d.language === "ja" ? "例文" : "例句"} ${canSpeak() ? `<button class="mini" data-say="${esc(c.example.split("／")[0])}" data-lang="${lang}">🔊</button>` : ""}</div><div>${nl(c.example)}</div></div>` : ""}
    ${block("你的记法", c.my_note)}
    <div class="tags">${tagsOf(c).map(t => `<span class="tag sm">${esc(t)}</span>`).join("")}</div>`;
}

function studyTop() {
  return `<div class="study-top"><button class="link" id="quit">← 返回</button><span class="muted small">${remainingLabel()}</span>${session.qundo ? `<button class="link" id="undo">↩︎ 撤销</button>` : "<span></span>"}</div>`;
}
function statusBadge(c) {
  const s = st(c.id);
  return !s || s.status === "new" ? `<span class="badge new">新卡</span>` : s.status === "review" ? `<span class="badge">复习</span>` : `<span class="badge learn">学习中</span>`;
}

// Record a first-attempt rating in the scheduler and today's log.
function applyRating(r) {
  const id = session.current, c = byId.get(id), now = Date.now();
  const prev = st(id);
  const wasNew = !prev || prev.status === "new";
  const t = store.today();
  store.data.srs[id] = schedule(prev, r, now);
  session.queue = session.queue.filter(x => x !== id);
  const code = deckOf(c).code;
  t.reviews++; if (r === 1) t.again++; if (wasNew) t.newCards++;
  t.ms += Math.min(60000, now - session.shownAt);
  t.decks = t.decks || {};
  const dd = (t.decks[code] = t.decks[code] || { reviews: 0, newCards: 0 });
  dd.reviews++; if (wasNew) dd.newCards++;
  t.langs = [...new Set([...(t.langs || []), deckOf(c).language || code])];
  session.done++;
  if (!t.checkedIn && t.reviews >= S().dailyGoal) { t.checkedIn = true; toast("🎯 达成每日目标，已自动打卡！"); }
  store.save();
  checkAchievements();
  updateStreakPill();
}

function undo() {
  if (session?.qundo) undoQuiz();
}

function bindTop() {
  $("#quit").onclick = () => go("decks");
  $("#undo")?.addEventListener("click", undo);
}

// ----- quiz mode (two phases per round) -----
const GAP = 3;   // a missed question comes back after this many others

function cluePanel(c) {
  const d = deckOf(c);
  const m = t => maskText(t, c);
  const line = (label, val) => val ? `<div class="field"><div class="label">${label}</div><div>${nl(m(val))}</div></div>` : "";
  return `
    <div class="clue-main">${esc(m(glossOf(c)))}</div>
    ${d.language !== "en" ? line(d.language === "ja" ? "意味" : "释义", c.meaning) : (normalize(c.meaning) !== normalize(glossOf(c)) ? line("Meaning", c.meaning) : "")}
    ${line("中文", c.chinese)}
    ${line("你的例句", c.my_example)}
    ${line(d.language === "en" ? "Example" : d.language === "ja" ? "例文" : "例句", c.example)}`;
}

function snapshot() {
  const id = session.current;
  session.qundo = { id, srs: st(id) ? { ...st(id) } : undefined, log: JSON.parse(JSON.stringify(store.today())),
                    round: JSON.parse(JSON.stringify(session.round)), roundNo: session.roundNo, queue: [...session.queue], done: session.done };
}

function drawQuiz() {
  const r = session.round, c = byId.get(session.current), d = deckOf(c);
  const topics = tagsOf(c).filter(t => t.startsWith("topic::"));
  const item = r.phase === 2 ? r.p2[0] : null;
  const badge = r.phase === 1 ? `<span class="badge">① 过一遍</span>${statusBadge(c)}`
    : item.rated ? `<span class="badge learn">🔁 再来一次 · 答对才能过</span>` : `<span class="badge new">② 测验</span>`;
  const meta = `<div class="card-meta">${badge}<span class="muted small">${esc(c.deck)}</span>${topics.map(t => `<span class="tag sm">${esc(t.replace("topic::", "#"))}</span>`).join("")}</div>`;
  const front = `<div class="front ${c.front.length > 14 ? "long" : ""}">${esc(c.front)}</div>
      ${canSpeak() ? `<button class="btn sm ghost" data-say="${esc(c.front)}" data-lang="${d.tts_lang}">🔊</button>` : ""}`;
  let body = "", bar = "";

  if (r.phase === 1) {
    if (!r.revealed) {
      body = `${front}${S().imageOnFront && c.image ? `<img class="memo small-img" src="${esc(c.image)}" alt="" onerror="this.remove()">` : ""}
        <p class="muted small center">你知道这个词吗？</p>`;
      bar = `<div class="ask-row">
        <button class="btn wide unsure" id="q-unsure">🤔 不太熟 <kbd>1</kbd></button>
        <button class="btn primary wide" id="q-know">🙂 我知道 <kbd>2</kbd></button></div>`;
    } else {
      body = `${front}<div class="back">${cardBack(c)}</div>`;
      bar = `<button class="btn primary wide" id="q-next">下一个 <kbd>Enter</kbd></button>`;
    }
  } else if (item.type === "mcq") {
    session.options = session.options || meaningOptions(c, cards);
    body = `${front}
      <p class="muted small center">选出正确的意思</p>
      <div class="options">${session.options.map((o, i) => `<button class="opt" data-i="${i}"><b>${i + 1}</b> ${esc(o.text)}</button>`).join("")}</div>`;
  } else if (item.type === "which") {
    session.options = session.options || wordOptions(c, cards);
    body = `${cluePanel(c)}
      <p class="muted small center">哪个词符合上面的意思？</p>
      <div class="options">${session.options.map((o, i) => `<button class="opt" data-i="${i}"><b>${i + 1}</b> ${esc(o.text)}</button>`).join("")}</div>`;
  } else {
    const h = session.hintLevel;
    body = `${cluePanel(c)}
      <form id="type-form" class="type-form" autocomplete="off">
        <input id="type-in" lang="${esc(d.tts_lang)}" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="写出这个词…" enterkeyhint="done">
        <button class="btn primary" type="submit">检查</button>
      </form>
      <div class="hint-row">
        ${h >= 1 ? `<span class="hint big-hint">${esc(hintFor(c))}</span>` : ""}
        ${h >= 2 && c.reading ? `<span class="hint big-hint">${esc(c.reading)}</span>` : ""}
      </div>
      <div class="row gap center">
        ${h < 2 ? `<button class="btn sm" id="q-hint">💡 提示${h ? "（读音）" : ""}</button>` : ""}
        <button class="btn sm" id="q-giveup">😶 想不起来</button>
      </div>`;
  }

  view().innerHTML = `${studyTop()}
    <article class="flashcard quiz" style="--deck:${d.color}">${meta}${body}
      <div id="result"></div>
    </article>
    <div class="answer-bar" id="answer-bar">${bar}</div>`;
  bindTop();
  bindSpeak(view());

  if (r.phase === 1) {
    $("#q-know")?.addEventListener("click", () => phase1(true));
    $("#q-unsure")?.addEventListener("click", () => phase1(false));
    $("#q-next")?.addEventListener("click", phase1Next);
  } else if (item.type === "mcq" || item.type === "which") {
    view().querySelectorAll(".opt").forEach(b => b.addEventListener("click", () => quizPick(+b.dataset.i)));
  } else {
    const inp = $("#type-in");
    setTimeout(() => inp.focus(), 50);
    $("#type-form").onsubmit = e => { e.preventDefault(); quizTyped(inp.value); };
    $("#q-hint")?.addEventListener("click", () => { session.hintLevel++; const v = inp.value; drawQuiz(); $("#type-in").value = v; });
    $("#q-giveup").onclick = () => quizTyped("");
  }
}

function phase1(know) {
  const r = session.round, id = session.current;
  snapshot();
  r.choice[id] = know ? "know" : "unsure";
  if (mode() === "reviewOnly") applyRating(know ? 3 : 1);   // no quiz: her own call sets the rating
  if (know) phase1Next();
  else { r.revealed = true; drawQuiz(); window.scrollTo(0, 0); }
}

function phase1Next() {
  const r = session.round;
  r.revealed = false;
  r.i++;
  if (r.i >= r.p1.length && mode() === "reviewOnly") { session.round = null; return renderStudy(); }
  if (r.i >= r.p1.length) {
    // build phase 2: 我知道 → type (or pick the word if it can't be typed); 不太熟 → multiple choice
    r.p2 = shuffle(r.p1.map(id => {
      const c = byId.get(id);
      const unsure = r.choice[id] !== "know";
      const type = unsure ? "mcq" : canType(c) ? "type" : "which";
      return { id, type, rated: false, unsure };
    }));
    r.total2 = r.p2.length;
    r.phase = 2;
    const nKnow = r.p1.filter(id => r.choice[id] === "know").length;
    view().innerHTML = `${studyTop()}
      <section class="done">
        <div class="done-emoji">📝</div>
        <h2>过完一遍了，开始测验</h2>
        <p>${nKnow} 个「我知道」→ 看意思写出这个词<br>${r.p1.length - nKnow} 个「不太熟」→ 先选择题，再写一次</p>
        <p class="muted small">答错的题会排到后面，答对才算过。</p>
        <button class="btn primary" id="start-quiz">开始测验 <kbd>Enter</kbd></button>
      </section>`;
    bindTop();
    session.current = null;
    session.result = "interlude";
    session.resultButtons = [["", "", () => renderStudy()]];
    $("#start-quiz").onclick = () => renderStudy();
    return;
  }
  renderStudy();
}

function quizPick(i) {
  if (session.result) return;
  const ok = session.options[i].correct;
  view().querySelectorAll(".opt").forEach((b, k) => {
    b.disabled = true;
    if (session.options[k].correct) b.classList.add("right");
    else if (k === i) b.classList.add("wrong");
  });
  settle(ok ? "correct" : "wrong");
}

function quizTyped(value) {
  if (session.result) return;
  const verdict = checkTyped(value, byId.get(session.current));
  const inp = $("#type-in");
  if (inp) { inp.disabled = true; inp.classList.add(verdict); inp.blur(); }
  $("#type-form button")?.setAttribute("disabled", "");
  settle(verdict, value);
}

// First attempt sets the rating; a wrong answer sends the question to the back of phase 2.
function settle(verdict, typed = "") {
  const c = byId.get(session.current), r = session.round, item = r.p2[0];
  const first = !item.rated;
  session.result = verdict;
  const rate = n => { snapshot(); if (first) applyRating(n); item.rated = true; };
  const pass = () => { r.p2.shift(); };
  const retry = (type = item.type) => { r.p2.shift(); item.type = type; r.p2.splice(Math.min(GAP, r.p2.length), 0, item); };
  // 不太熟 cards always count as 忘了 (they come back soon), and must be typed correctly before they pass
  const unsureRate = n => item.unsure ? 1 : n;
  const go2 = fn => () => { fn(); renderStudy(); };
  let msg = "", buttons = [];

  // a wrong typing answer on a 不太熟 card goes back to multiple choice first
  const typeMiss = () => retry(item.unsure ? "mcq" : "type");
  if (item.type === "type") {
    if (verdict === "correct") {
      msg = session.hintLevel ? "✅ 对了（用了提示）" : first ? "✅ 完全正确！" : "🎉 写对了，过关！";
      buttons = first && !session.hintLevel
        ? [["太简单了", "", go2(() => { rate(4); pass(); })], ["继续 · 记得", "primary", go2(() => { rate(3); pass(); })]]
        : [["继续", "primary", go2(() => { rate(2); pass(); })]];
    } else if (verdict === "close") {
      msg = `🤏 差一点：你写的是「${esc(typed)}」`;
      buttons = [["算错，再练", "", go2(() => { rate(1); typeMiss(); })], ["只是打错字，算对", "primary", go2(() => { rate(3); pass(); })]];
    } else {
      msg = typed ? `❌ 不对，你写的是「${esc(typed)}」` : "❌ 没写出来";
      buttons = [["继续（稍后再考）", "primary", go2(() => { rate(1); typeMiss(); })]];
    }
  } else {
    const thenType = item.unsure && canType(c);
    if (verdict === "correct") {
      msg = thenType ? "✅ 选对了！过几张再请你把它写出来。" : first ? "✅ 选对了！" : "🎉 这次对了，过关！";
      buttons = [["继续", "primary", go2(() => { rate(unsureRate(item.type === "mcq" ? 2 : 3)); thenType ? retry("type") : pass(); })]];
    } else {
      msg = "❌ 选错了，稍后再考";
      buttons = [["继续", "primary", go2(() => { rate(1); retry(); })]];
    }
  }
  $("#result").innerHTML = `<div class="feedback ${verdict}">${msg}</div>${item.type === "mcq" ? "" : `<div class="answer-reveal">${esc(c.front)}</div>`}<div class="back">${cardBack(c)}</div>`;
  bindSpeak($("#result"));
  $("#answer-bar").innerHTML = `<div class="result-row">${buttons.map(([t, cls], i) => `<button class="btn ${cls} wide" data-b="${i}">${t}${i === buttons.length - 1 ? " <kbd>Enter</kbd>" : ""}</button>`).join("")}</div>`;
  $("#answer-bar").querySelectorAll("[data-b]").forEach(b => b.addEventListener("click", buttons[+b.dataset.b][2]));
  session.resultButtons = buttons;
  $("#result").scrollIntoView({ behavior: "smooth", block: "start" });
}

function undoQuiz() {
  const u = session.qundo;
  if (u.srs) store.data.srs[u.id] = u.srs; else delete store.data.srs[u.id];
  store.data.log[dayKey()] = u.log;
  session.round = u.round; session.roundNo = u.roundNo; session.queue = u.queue; session.done = u.done; session.qundo = null;
  store.save(); updateStreakPill();
  session.current = u.round.phase === 1 ? u.round.p1[u.round.i] : u.round.p2[0]?.id;
  session.result = null; session.hintLevel = 0; session.options = null; session.shownAt = Date.now();
  if (!session.current) return renderStudy();
  drawQuiz();
}

function onKey(e) {
  if (tab !== "study" || !session || (!session.current && session.result !== "interlude")) return;
  if (e.target.matches("input,textarea,select") && !e.target.disabled) return;
  if (session.result) {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); const b = session.resultButtons; b[b.length - 1][2](); }
    return;
  }
  const r = session.round;
  if (r?.phase === 1) {
    if (r.revealed) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); phase1Next(); } }
    else if (e.key === "1") phase1(false); else if (e.key === "2") phase1(true);
  } else if (r?.phase === 2 && r.p2[0]?.type !== "type" && ["1", "2", "3", "4"].includes(e.key)) quizPick(+e.key - 1);
}

function bindSpeak(root) {
  root.querySelectorAll("[data-say]").forEach(b => b.addEventListener("click", ev => {
    ev.stopPropagation();
    const rate = (b.dataset.slow ? 0.55 : 1) * S().ttsRate;
    const ok = speak(b.dataset.say, b.dataset.lang, rate);
    if (!ok) toast(`这台设备没有 ${b.dataset.lang} 语音，可在系统设置里下载。`);
  }));
}

// ---------- check-in & achievements ----------
function checkIn() {
  const t = store.today();
  if (t.reviews < 1) { toast("先复习至少 1 张卡再打卡"); return; }
  if (!t.checkedIn) { t.checkedIn = true; store.save(); toast("✅ 打卡成功！"); checkAchievements(); updateStreakPill(); }
}

function statsCtx() {
  const log = store.data.log, t = store.today();
  const s = streaks(log);
  let learned = 0, mature = 0;
  for (const c of cards) { const b = bucket(st(c.id)); if (b !== "new") learned++; if (b === "mature") mature++; }
  const deckCompleted = decks.some(d => { const l = scopeCards(d.code); return l.length >= 10 && l.every(c => bucket(st(c.id)) !== "new"); });
  return {
    totalReviews: Object.values(log).reduce((a, x) => a + (x.reviews || 0), 0),
    bestStreak: s.best, checkinDays: s.total, learned, mature, today: t, goal: S().dailyGoal,
    languagesToday: (t.langs || []).length, hour: new Date().getHours(), deckCompleted,
  };
}

function checkAchievements() {
  const ctx = statsCtx(), got = store.data.achievements;
  let changed = false;
  for (const a of ACHIEVEMENTS) if (!got[a.id] && a.test(ctx)) { got[a.id] = new Date().toISOString(); changed = true; toast(`${a.icon} 解锁成就：${a.name}`, 4000); }
  if (changed) store.save();
}

function updateStreakPill() {
  const s = streaks(store.data.log);
  $("#streak-pill").textContent = `🔥 ${s.current}`;
  $("#streak-pill").classList.toggle("lit", store.today().checkedIn);
}

// ---------- browse ----------
let browseState = { deck: "", tags: [], q: "" };
function renderBrowse() {
  $("#title").textContent = "浏览卡片";
  const b = browseState;
  const scoped = scopeCards(b.deck || null);
  const tc = tagCounts(scoped);
  const q = b.q.trim().toLowerCase();
  const list = scopeCards(b.deck || null, b.tags).filter(c => !q || [c.front, c.reading, c.meaning, c.english, c.chinese, c.example, c.my_example].join(" ").toLowerCase().includes(q));
  view().innerHTML = `
    <div class="toolbar">
      <select id="b-deck"><option value="">全部卡组（${cards.length}）</option>${decks.map(d => `<option value="${d.code}" ${d.code === b.deck ? "selected" : ""}>${esc(d.deck)}（${scopeCards(d.code).length}）</option>`).join("")}</select>
      <input id="b-q" type="search" placeholder="搜索词、释义、例句…" value="${esc(b.q)}">
    </div>
    <details class="tagbox" ${b.tags.length ? "open" : ""}><summary>🏷️ 标签筛选 ${b.tags.length ? `（已选 ${b.tags.length}）` : ""}</summary>
      <div class="chips">${tc.map(([t, n]) => `<button class="chip ${b.tags.includes(t) ? "on" : ""}" data-t="${esc(t)}">${esc(t)} <small>${n}</small></button>`).join("")}</div>
    </details>
    <p class="muted small">${list.length} 张</p>
    <ul class="card-list">${list.slice(0, 400).map(c => {
      const bk = bucket(st(c.id)), s = st(c.id);
      return `<li data-id="${esc(c.id)}" style="--deck:${deckOf(c).color}">
        <div class="cl-front">${esc(c.front)}</div>
        <div class="cl-sub muted">${esc((c.english || c.meaning || "").split("\n")[0].slice(0, 70))}</div>
        <span class="st st-${bk}">${{ new: "新", learning: "学习中", young: "复习", mature: "熟练" }[bk]}${s && s.status === "review" ? ` · ${formatInterval(s.due - Date.now() > 0 ? s.due - Date.now() : 0)}后` : ""}</span>
      </li>`;
    }).join("")}</ul>`;
  $("#b-deck").onchange = e => { b.deck = e.target.value; b.tags = []; renderBrowse(); };
  $("#b-q").oninput = e => { b.q = e.target.value; clearTimeout(renderBrowse.t); renderBrowse.t = setTimeout(() => { renderBrowse(); const i = $("#b-q"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); };
  view().querySelectorAll(".chip").forEach(x => x.addEventListener("click", () => { const t = x.dataset.t; b.tags = b.tags.includes(t) ? b.tags.filter(y => y !== t) : [...b.tags, t]; renderBrowse(); }));
  view().querySelectorAll(".card-list li").forEach(li => li.addEventListener("click", () => showCardModal(li.dataset.id)));
}

function showCardModal(id) {
  const c = byId.get(id), s = st(id);
  $("#modal-body").innerHTML = `
    <div class="front modal-front ${c.front.length > 8 ? "long" : ""}">${esc(c.front)}</div>
    <div class="muted small">${esc(c.deck)} · ${esc(c.id)}</div>
    <div class="back">${cardBack(c)}</div>
    <div class="srs-info small muted">${s && s.status !== "new" ? `状态：${s.status} · 间隔 ${s.ivl} 天 · 难度系数 ${s.ease.toFixed(2)} · 复习 ${s.reps} 次 · 忘记 ${s.lapses} 次 · 下次：${new Date(s.due).toLocaleString("zh-CN")}` : "还没学过"}</div>
    <div class="row gap"><button class="btn" id="reset-card" ${s ? "" : "disabled"}>重置这张卡的进度</button></div>`;
  bindSpeak($("#modal-body"));
  $("#reset-card").onclick = () => { if (confirm("把这张卡变回新卡？")) { delete store.data.srs[id]; store.save(); closeModal(); renderBrowse(); } };
  openModal();
}

// ---------- progress ----------
function renderProgress() {
  $("#title").textContent = "进度与成就";
  const log = store.data.log, t = store.today(), s = streaks(log), ctx = statsCtx(), goal = S().dailyGoal;
  // heatmap: last 20 weeks, aligned to weeks starting Monday
  const days = 7 * 20, cells = [];
  const base = new Date(dayKey() + "T12:00:00");
  const offset = (base.getDay() + 6) % 7;
  for (let i = days - 7 + offset; i >= -(6 - offset); i--) {
    const d = new Date(base); d.setDate(d.getDate() - i);
    const k = d.toISOString().slice(0, 10), e = log[k];
    const n = e?.reviews || 0, lvl = n === 0 ? 0 : n < goal / 3 ? 1 : n < goal ? 2 : n < goal * 2 ? 3 : 4;
    cells.push(i < 0 ? `<i class="future"></i>` : `<i class="l${lvl} ${e?.checkedIn ? "chk" : ""}" title="${k}：${n} 张${e?.checkedIn ? " · 已打卡" : ""}"></i>`);
  }
  // last 30 days bars
  const bars = [];
  let r30 = 0, a30 = 0;
  for (let i = 29; i >= 0; i--) {
    const d = new Date(base); d.setDate(d.getDate() - i);
    const k = d.toISOString().slice(0, 10), n = log[k]?.reviews || 0;
    r30 += n; a30 += log[k]?.again || 0;
    bars.push({ k, n });
  }
  const maxBar = Math.max(goal, ...bars.map(b => b.n));
  // forecast 7 days
  const fc = Array(7).fill(0), start = dayStart();
  for (const c of cards) { const x = st(c.id); if (x && x.status === "review") { const di = Math.max(0, Math.floor((x.due - start) / DAY)); if (di < 7) fc[di]++; } }
  const deckRows = decks.map(d => {
    const b = { new: 0, learning: 0, young: 0, mature: 0 };
    for (const c of scopeCards(d.code)) b[bucket(st(c.id))]++;
    const tot = b.new + b.learning + b.young + b.mature;
    return tot ? `<tr><td><span class="dot" style="background:${d.color}"></span>${esc(d.deck)}</td><td>${b.new}</td><td>${b.learning}</td><td>${b.young}</td><td>${b.mature}</td><td><div class="stack">${["mature", "young", "learning"].map(k => `<i class="${k}" style="width:${b[k] / tot * 100}%"></i>`).join("")}</div></td></tr>` : "";
  }).join("");
  const got = store.data.achievements;
  view().innerHTML = `
    <section class="stats-grid">
      <div class="stat"><div class="big">🔥 ${s.current}</div><div class="muted small">连续打卡</div></div>
      <div class="stat"><div class="big">${s.best}</div><div class="muted small">最长连续</div></div>
      <div class="stat"><div class="big">${s.total}</div><div class="muted small">累计打卡天数</div></div>
      <div class="stat"><div class="big">${ctx.totalReviews}</div><div class="muted small">累计复习</div></div>
    </section>
    <section class="panel">
      <h3>今日打卡</h3>
      <div class="row between"><span>${t.reviews} / ${goal} 张 · 新学 ${t.newCards} · 用时 ${Math.round(t.ms / 60000)} 分钟</span>
      ${t.checkedIn ? `<span class="badge ok">✅ 已打卡</span>` : `<button class="btn primary sm" id="checkin" ${t.reviews ? "" : "disabled"}>打卡</button>`}</div>
      <div class="bar"><i style="width:${Math.min(100, t.reviews / goal * 100)}%"></i></div>
      <p class="muted small">达到每日目标会自动打卡；没达到也可以手动打卡（至少复习 1 张）。</p>
    </section>
    <section class="panel">
      <h3>打卡日历 <span class="muted small">（近 20 周，绿点 = 已打卡）</span></h3>
      <div class="heatmap">${cells.join("")}</div>
    </section>
    <section class="panel">
      <h3>近 30 天复习量 <span class="muted small">记住率 ${r30 ? Math.round((1 - a30 / r30) * 100) : "–"}%</span></h3>
      <div class="bars">${bars.map(b => `<i style="height:${b.n / maxBar * 100}%" title="${b.k}：${b.n}"></i>`).join("")}<span class="goal-line" style="bottom:${goal / maxBar * 100}%"></span></div>
    </section>
    <section class="panel">
      <h3>未来 7 天到期</h3>
      <div class="forecast">${fc.map((n, i) => `<div><b>${n}</b><span class="muted small">${i === 0 ? "今天" : i === 1 ? "明天" : `+${i}天`}</span></div>`).join("")}</div>
    </section>
    <section class="panel">
      <h3>各卡组掌握情况</h3>
      <table class="deck-table"><thead><tr><th>卡组</th><th>新</th><th>学习中</th><th>复习</th><th>熟练</th><th></th></tr></thead><tbody>${deckRows || `<tr><td colspan="6" class="muted">还没有卡片</td></tr>`}</tbody></table>
      <p class="muted small">熟练 = 复习间隔 ≥ 21 天。</p>
    </section>
    <section class="panel">
      <h3>成就 <span class="muted small">${Object.keys(got).length} / ${ACHIEVEMENTS.length}</span></h3>
      <div class="achievements">${ACHIEVEMENTS.map(a => `<div class="ach ${got[a.id] ? "got" : ""}"><div class="ach-icon">${got[a.id] ? a.icon : "🔒"}</div><div><b>${a.name}</b><div class="muted small">${a.desc}${got[a.id] ? ` · ${got[a.id].slice(0, 10)}` : ""}</div></div></div>`).join("")}</div>
    </section>`;
  $("#checkin")?.addEventListener("click", () => { checkIn(); renderProgress(); });
}

// ---------- pronunciation guide ----------
function renderGuide() {
  $("#title").textContent = "发音指南";
  const sayBtn = (txt, lang, label = txt) => canSpeak() ? `<button class="mini" data-say="${esc(txt)}" data-lang="${lang}">🔊 ${esc(label)}</button>` : esc(label);
  view().innerHTML = `
  <section class="panel guide">
    <h3>普通话 · 拼音声调</h3>
    <table><tr><th>声调</th><th>符号</th><th>调值</th><th>例子</th></tr>
      <tr><td>一声</td><td>ā</td><td>55 高平</td><td>${sayBtn("妈", "zh-CN", "妈 mā")}</td></tr>
      <tr><td>二声</td><td>á</td><td>35 上扬</td><td>${sayBtn("麻", "zh-CN", "麻 má")}</td></tr>
      <tr><td>三声</td><td>ǎ</td><td>214 先降后升</td><td>${sayBtn("马", "zh-CN", "马 mǎ")}</td></tr>
      <tr><td>四声</td><td>à</td><td>51 下降</td><td>${sayBtn("骂", "zh-CN", "骂 mà")}</td></tr>
      <tr><td>轻声</td><td>a</td><td>短而轻</td><td>${sayBtn("吗", "zh-CN", "吗 ma")}</td></tr></table>
    <p class="small muted">变调：两个三声相连，第一个读二声（你好 → ní hǎo）；「一」「不」在四声前读二声（一个 yí gè，不是 bú shì）。卡片上的声调提示按拼音上标的调号显示。</p>
  </section>
  <section class="panel guide">
    <h3>粤语 · 粤拼（Jyutping）六声</h3>
    <table><tr><th>声</th><th>调值</th><th>描述</th><th>例子</th></tr>
      <tr><td>1</td><td>55</td><td>高平</td><td>${sayBtn("詩", "zh-HK", "詩 si1")}</td></tr>
      <tr><td>2</td><td>35</td><td>高升</td><td>${sayBtn("史", "zh-HK", "史 si2")}</td></tr>
      <tr><td>3</td><td>33</td><td>中平</td><td>${sayBtn("試", "zh-HK", "試 si3")}</td></tr>
      <tr><td>4</td><td>21</td><td>低降</td><td>${sayBtn("時", "zh-HK", "時 si4")}</td></tr>
      <tr><td>5</td><td>23</td><td>低升</td><td>${sayBtn("市", "zh-HK", "市 si5")}</td></tr>
      <tr><td>6</td><td>22</td><td>低平</td><td>${sayBtn("事", "zh-HK", "事 si6")}</td></tr></table>
    <p class="small muted">和拼音不同的拼法：<b>z</b> ≈ 拼音 z/zh，<b>c</b> ≈ c/ch，<b>j</b> = 英语 y（jau = 有的 yau），<b>aa</b> 是长 a、<b>a</b> 是短 a，<b>eo / oe</b> ≈ 德语 ö，<b>yu</b> ≈ 拼音 ü。以 p / t / k 结尾的是入声，要短促收住（如 daap6、dak1）。</p>
  </section>
  <section class="panel guide">
    <h3>日语 · 读法</h3>
    <ul class="small">
      <li>卡片显示假名读音和罗马字。长音 <b>ō / ū</b>（おう、うう）要拉长一拍：今後 kongo，大食い ōgui。</li>
      <li>促音 <b>っ</b> 停顿一拍：切羽詰まってる sep-pa tsu-mat-teru，ぶっ飛ぶ but-tobu。</li>
      <li>拨音 <b>ん</b> 自己占一拍。</li>
      <li>日语是高低音调（pitch accent），不是重音。跟着 🔊 模仿最快。</li>
    </ul>
    <p>${sayBtn("こんばんは、宿泊している者なんですが", "ja-JP", "试听：宿泊している者なんですが")}</p>
  </section>
  <section class="panel guide">
    <h3>英语 · IPA 和简易读法</h3>
    <p class="small">卡片上有两种：<b>/IPA/</b> 国际音标，和 <b>🗣️ 简易读法</b>（例如 OH-dee-us，大写的音节重读）。</p>
    <table class="ipa"><tr><th>符号</th><th>像</th><th>符号</th><th>像</th></tr>
      <tr><td>ˈ</td><td>后面的音节重读</td><td>ˌ</td><td>次重读</td></tr>
      <tr><td>ə</td><td>a<b>bout</b> 的 a（弱读）</td><td>ʌ</td><td>c<b>u</b>p</td></tr>
      <tr><td>ɪ</td><td>s<b>i</b>t</td><td>iː</td><td>s<b>ee</b></td></tr>
      <tr><td>æ</td><td>c<b>a</b>t</td><td>ɑː</td><td>f<b>a</b>ther</td></tr>
      <tr><td>ɒ</td><td>h<b>o</b>t（英）</td><td>ɔː</td><td>l<b>aw</b></td></tr>
      <tr><td>ʊ</td><td>b<b>oo</b>k</td><td>uː</td><td>f<b>oo</b>d</td></tr>
      <tr><td>ɜː</td><td>b<b>ir</b>d</td><td>ɛ / e</td><td>b<b>e</b>d</td></tr>
      <tr><td>eɪ</td><td>d<b>ay</b></td><td>aɪ</td><td>m<b>y</b></td></tr>
      <tr><td>oʊ / əʊ</td><td>g<b>o</b></td><td>aʊ</td><td>n<b>ow</b></td></tr>
      <tr><td>θ</td><td><b>th</b>in</td><td>ð</td><td><b>th</b>is</td></tr>
      <tr><td>ʃ</td><td><b>sh</b>e</td><td>ʒ</td><td>vi<b>s</b>ion</td></tr>
      <tr><td>tʃ</td><td><b>ch</b>ip</td><td>dʒ</td><td><b>j</b>am</td></tr>
      <tr><td>ŋ</td><td>si<b>ng</b></td><td>j</td><td><b>y</b>es</td></tr></table>
    <p>${sayBtn("ineluctable", "en-US")} ${sayBtn("synecdoche", "en-US")} ${sayBtn("joie de vivre", "fr-FR", "joie de vivre（法语）")}</p>
  </section>
  <p class="small muted center">🔊 用的是设备自带语音。没有粤语或日语语音的话，可以在系统设置里下载（iPhone：设置 → 辅助功能 → 朗读内容 → 声音）。</p>`;
  bindSpeak(view());
}

// ---------- settings / import / export ----------
function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function modePicker() {
  return `<div class="mode-pick">${MODES.map(m => `<button class="mode-btn ${mode() === m.id ? "on" : ""}" data-mode="${m.id}"><b>${m.name}</b><small>${m.desc}</small></button>`).join("")}</div>`;
}
function bindModePicker(rerender) {
  view().querySelectorAll("[data-mode]").forEach(b => b.onclick = () => { S().studyMode = b.dataset.mode; settingsChanged(); rerender(); });
}
function settingsChanged() { store.save(); }

function renderSettings() {
  $("#title").textContent = "设置";
  const s = S();
  view().innerHTML = `
  <section class="panel">
    <h3>学习设置</h3>
    <div class="field-row col"><span>学习模式</span>${modePicker()}</div>
    <p class="small muted">① 过一遍：「我知道」直接下一个，「不太熟」先看答案。② 测验：「我知道」的看意思写出这个词；「不太熟」的先做选择题、选对后再写一次，并记为「忘了」让它很快再出现。答错的排到后面直到答对。<br>设置和学习进度都只保存在这台设备的浏览器里。</p>
    <label class="field-row">测验每轮张数（0 = 全部一轮） <input type="number" min="0" max="500" id="s-round" value="${s.roundSize || 0}"></label>
    <label class="field-row">每个卡组每天新卡 <input type="number" min="0" max="200" id="s-new" value="${s.newPerDay}"></label>
    <label class="field-row">每日复习目标（达到自动打卡） <input type="number" min="1" max="500" id="s-goal" value="${s.dailyGoal}"></label>
    <label class="field-row">朗读速度 <input type="range" min="0.5" max="1.2" step="0.05" id="s-rate" value="${s.ttsRate}"><span id="s-rate-v">${s.ttsRate}</span></label>
    <label class="field-row">正面也显示记忆图 <input type="checkbox" id="s-img" ${s.imageOnFront ? "checked" : ""}></label>
  </section>
  <section class="panel">
    <h3>学习进度（备份 / 换设备）</h3>
    <p class="small muted">进度只保存在这个浏览器里。换手机或清缓存前，先导出备份，再在新设备导入。</p>
    <div class="row gap wrap">
      <button class="btn" id="exp-prog">⬇️ 导出进度 JSON</button>
      <label class="btn">⬆️ 导入进度 JSON<input type="file" accept=".json,application/json" id="imp-prog" hidden></label>
    </div>
  </section>
  <section class="panel">
    <h3>卡片</h3>
    <p class="small muted">导入支持：① 本仓库格式的 CSV；② Anki「纯文本笔记」导出的 .txt（勾选包含 HTML、牌组名、标签）。导入的卡片存在这个浏览器里；导出 CSV 后放进仓库的 data/cards.csv，就会出现在所有设备上。</p>
    <div class="row gap wrap">
      <button class="btn" id="exp-csv">⬇️ 导出全部卡片 CSV</button>
      <label class="btn">⬆️ 导入卡片<input type="file" accept=".csv,.txt,text/csv,text/plain" id="imp-cards" hidden></label>
    </div>
    <p class="small muted">仓库卡片 ${repoCards.length} 张 · 导入卡片 ${store.data.customCards.length} 张</p>
    ${store.data.customCards.length ? `<button class="btn danger sm" id="clear-custom">删除所有导入的卡片</button>` : ""}
  </section>
  <section class="panel">
    <h3>危险操作</h3>
    <button class="btn danger" id="reset-all">重置全部学习进度</button>
  </section>
  <p class="small muted center">数据格式和添加卡片的规则见仓库里的 CLAUDE.md</p>`;
  const num = (id, key, min, max) => $(id).onchange = e => { s[key] = Math.min(max, Math.max(min, parseInt(e.target.value, 10) || DEFAULT_SETTINGS[key])); settingsChanged(); };
  bindModePicker(renderSettings);
  num("#s-new", "newPerDay", 0, 200);
  $("#s-round").onchange = e => { s.roundSize = Math.max(0, parseInt(e.target.value, 10) || 0); settingsChanged(); };
  num("#s-goal", "dailyGoal", 1, 500);
  $("#s-rate").oninput = e => { s.ttsRate = +e.target.value; $("#s-rate-v").textContent = s.ttsRate; };
  $("#s-rate").onchange = () => settingsChanged();
  $("#s-img").onchange = e => { s.imageOnFront = e.target.checked; settingsChanged(); };
  $("#exp-prog").onclick = () => download(`flashcards-progress-${dayKey()}.json`, JSON.stringify({ ...store.data, exportedAt: new Date().toISOString() }, null, 1), "application/json");
  $("#imp-prog").onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (!d.srs || !d.log) throw new Error("不是进度文件");
      if (!confirm(`用这个备份覆盖当前进度？\n备份里有 ${Object.keys(d.srs).length} 张卡的记录、${Object.keys(d.log).length} 天的日志。`)) return;
      store.replace(d); rebuildCards(); updateStreakPill(); toast("✅ 进度已导入"); renderSettings();
    } catch (err) { toast("导入失败：" + err.message); }
  };
  $("#exp-csv").onclick = () => download(`cards-${dayKey()}.csv`, toCSV(cards, CARD_COLS), "text/csv");
  $("#imp-cards").onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const incoming = detectAndParse(await f.text(), f.name, deckByName);
      const have = new Set(cards.map(c => c.deck + "|" + c.front));
      const fresh = incoming.filter(c => !have.has(c.deck + "|" + c.front));
      store.data.customCards.push(...fresh); store.save(); rebuildCards();
      toast(`✅ 导入 ${fresh.length} 张，跳过重复 ${incoming.length - fresh.length} 张`, 4000); renderSettings();
    } catch (err) { console.error(err); toast("导入失败：" + err.message); }
  };
  $("#clear-custom")?.addEventListener("click", () => { if (confirm("删除所有导入的卡片？（仓库里的卡不受影响）")) { store.data.customCards = []; store.save(); rebuildCards(repoCards); renderSettings(); } });
  $("#reset-all").onclick = () => { if (confirm("确定清空所有复习记录、打卡和成就？建议先导出备份。")) { store.reset(); updateStreakPill(); toast("已重置"); renderSettings(); } };
}

// ---------- modal & toast ----------
function openModal() { $("#modal").classList.remove("hidden"); document.body.classList.add("modal-open"); }
function closeModal() { $("#modal").classList.add("hidden"); document.body.classList.remove("modal-open"); if (window.speechSynthesis) speechSynthesis.cancel(); }
function toast(msg, ms = 2500) {
  const el = document.createElement("div"); el.className = "toast"; el.textContent = msg;
  $("#toasts").appendChild(el); setTimeout(() => el.classList.add("out"), ms); setTimeout(() => el.remove(), ms + 400);
}

boot().catch(err => { console.error(err); view().innerHTML = `<p class="panel">加载卡片失败：${esc(err.message)}</p>`; });
