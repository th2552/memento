import { parseCSV, toCSV } from "./csv.js";
import { schedule, formatInterval, bucket, dayKey, dayStart, DAY, LEARN_AHEAD } from "./srs.js";
import { store, streaks, DEFAULT_SETTINGS } from "./store.js";
import { toneHints, stressHint, speak, canSpeak } from "./pronounce.js";
import { CARD_COLS, detectAndParse } from "./importers.js";
import { ACHIEVEMENTS } from "./achievements.js";
import { normalize, checkTyped, maskText, meaningOptions, wordOptions, hintFor, canType, glossOf, deriveAnswer } from "./quiz.js";
import { initDiagrams } from "./diagram.js";
import { bi, list, langToggle, pickQuestion, answerForms, knowledgeFront, knowledgeBack, questionView, recognitionOptions, searchText, sourceOf, checkCode } from "./knowledge.js";

// ---------- state ----------
let decks = [], cards = [], byId = new Map(), folderNames = new Map();
let tab = "decks";
let session = null;          // active study session
const $ = sel => document.querySelector(sel);
const view = () => $("#view");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nl = s => esc(s).replace(/\n/g, "<br>");
const tagsOf = c => (c.tags || "").split(/\s+/).filter(Boolean);
const deckByName = name => decks.find(d => d.deck === name);
const deckOf = c => deckByName(c.deck) || deckByName(RENAMED[c.deck]) || { code: "custom", deck: c.deck, kind: "language", tts_lang: "en-US", reading_type: "", color: "#555" };
// decks renamed on 2026-12-03 (cards imported in the browser before that keep the old names)
// earlier deck names → current ones (cards imported from old progress files / Anki keep their old deck name)
const RENAMED = {
  "Chinese Other Words": "1. 中文词语",
  "Chinese Words": "1. 中文词语",
  "Chinese Slang": "2. 中文俚语",
  "Chinese Idioms 成语": "3. 成语",
  "Chinese Phrases 俗语": "4. 俗语",
  "Chinese Words for Work": "5. 工作词汇",
  "Chinese Music Terms": "6. 音乐术语",
  "5. Chinese Words for Work": "5. 工作词汇",
  "2. Chinese Slang": "2. 中文俚语",
  "4. Chinese Phrases 俗语": "4. 俗语",
  "3. Chinese Idioms 成语": "3. 成语",
  "1. Chinese Words": "1. 中文词语",
  "6. Chinese Music Terms": "6. 音乐术语" };
const byName = (a, b) => a.deck.localeCompare(b.deck, "en", { numeric: true, sensitivity: "base" });
const deckPath = d => { const t = folderTagsOf(d)[0]; return (t ? folderPath(t) + " › " : "") + d.deck; };
// alphabetical by the English folder path + deck name (the Chinese folder names are only for display)
const deckSortKey = d => { const t = folderTagsOf(d)[0]; return (t ? prefixes(t).map(x => folderNames.get(x)?.name_en || x).join(" / ") + " / " : "") + d.deck; };
const byPath = (x, y) => deckSortKey(x).localeCompare(deckSortKey(y), "en", { numeric: true, sensitivity: "base" });
const isK = c => c?.kind === "knowledge";
const isKDeck = d => d?.kind === "knowledge" || d?.kind === "leetcode";   // leetcode problems reuse the knowledge mechanics
const K_POINT_COLS = ["id", "deck", "title_en", "title_zh", "path_en", "path_zh", "keywords_en", "keywords_zh", "points_en", "points_zh", "explanation_en", "explanation_zh", "source", "tags", "image"];
const LC_COLS = ["id", "deck", "number", "title_en", "title_zh", "difficulty", "url", "alt_url", "keywords_en", "keywords_zh", "points_en", "points_zh", "explanation_en", "explanation_zh", "code_lang", "code", "source", "tags", "image"];
const K_QUESTION_COLS = ["id", "card_id", "qtype", "prompt_en", "prompt_zh", "answer", "answer_zh", "choices_en", "choices_zh", "hint_en", "hint_zh", "quote", "quote_zh"];
const KL = () => S().kLang || "both";
const S = () => store.data.settings;

// ---------- boot ----------
async function boot() {
  store.load();
  const get = path => fetch(path, { cache: "no-cache" }).then(r => r.ok ? r.text() : "");
  const [deckText, folderText, dailyText, movedText] = await Promise.all([get("data/decks.csv"), get("data/folders.csv"), get("data/daily.json"), get("data/moved_ids.csv")]);
  movedIds = parseCSV(movedText).filter(r => r.old_id && r.new_id);
  migrateMovedIds();
  try { const j = JSON.parse(dailyText); daily = { default: Number.isInteger(j.default) ? Math.max(0, j.default) : 10, folders: j.folders || {} }; } catch { /* keep defaults */ }
  decks = parseCSV(deckText);
  folderNames = new Map(parseCSV(folderText).map(f => [f.tag, f]));
  // one card file per deck; knowledge decks also have a questions file
  const loaded = await Promise.all(decks.map(async d => {
    const rows = parseCSV(await get(`data/cards/${d.code}.csv`));
    if (!isKDeck(d)) return rows.map(c => ({ ...c, kind: "language" }));
    const qs = rows.length ? parseCSV(await get(`data/questions/${d.code}.csv`)) : [];
    if (d.kind === "leetcode") {   // path = the category folder
      const tag = (d.tags || "").split(/\s+/).find(t => t.includes("::")) || "";
      return rows.map(c => ({ ...c, kind: "knowledge", lc: true, path_en: d.deck, path_zh: folderNames.get(tag)?.name_zh || d.deck,
                              front: `${c.number}. ${c.title_en}`, questions: qs.filter(q => q.card_id === c.id) }));
    }
    return rows.map(c => ({ ...c, kind: "knowledge", front: c.title_en, questions: qs.filter(q => q.card_id === c.id) }));
  }));
  rebuildCards(loaded.flat());
  document.querySelectorAll(".tabbar button").forEach(b => b.addEventListener("click", () => go(b.dataset.tab)));
  $("#modal .modal-close").addEventListener("click", closeModal);
  $("#modal").addEventListener("click", e => { if (e.target.id === "modal") closeModal(); });
  document.addEventListener("keydown", onKey);
  updateStreakPill();
  go("decks");
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}

// Cards moved to another deck get a new id (data/moved_ids.csv); carry their progress over.
let movedIds = [];
function migrateMovedIds() {
  let n = 0;
  for (const { old_id, new_id } of movedIds) for (const key of ["srs", "qrot"]) {
    const m = store.data[key];
    if (!m || !(old_id in m)) continue;
    if (!(new_id in m)) m[new_id] = m[old_id];
    delete m[old_id]; n++;
  }
  if (n) store.save();
  return n;
}

let repoCards = [];
function rebuildCards(fromRepo) {
  if (fromRepo) repoCards = fromRepo;
  const ids = new Set(repoCards.map(c => c.id));
  const keys = new Set(repoCards.map(c => c.deck + "|" + c.front));
  const extra = store.data.customCards.filter(c => !ids.has(c.id) && !keys.has(c.deck + "|" + c.front));
  cards = [...repoCards, ...extra];
  byId = new Map(cards.map(c => [c.id, c]));
  for (const c of extra) c.kind = "language";
  for (const c of extra) if (!deckByName(c.deck) && !deckByName(RENAMED[c.deck])) decks.push({ code: "custom-" + decks.length, deck: c.deck, kind: "language", language: "", tts_lang: "en-US", reading_type: "", color: "#64748b", tags: "imported", description: "导入的卡组" });
}

function go(t) {
  tab = t; session = t === "study" ? session : null;
  document.querySelectorAll(".tabbar button").forEach(b => b.classList.toggle("active", b.dataset.tab === t || (t === "study" && b.dataset.tab === "decks")));
  ({ decks: renderDecks, study: renderStudy, browse: renderBrowse, progress: renderProgress, guide: renderGuide, settings: renderSettings })[t]();
  window.scrollTo(0, 0);
}

// ---------- scheduling helpers ----------
const st = id => store.data.srs[id];
// deckCode: one code, an array of codes, or null for every deck
const inScope = (c, deckCode) => !deckCode || (Array.isArray(deckCode) ? deckCode.includes(deckOf(c).code) : deckOf(c).code === deckCode);
function scopeCards(deckCode, tags) {
  return cards.filter(c => inScope(c, deckCode) && (!tags?.length || tagsOf(c).some(t => tags.includes(t))));
}
// Daily new-card quota per second-level folder (语言 › 中文, 技术 › 系统设计 …), hard-coded in data/daily.json.
// 学习全部 lets her override the numbers for today (saved in today's log as newOverride).
let daily = { default: 10, folders: {} };
// A deck's quota folder: the deepest prefix of its first folder tag listed in daily.json, else its second-level folder.
const quotaKey = d => {
  const t = (d.tags || "").split(/\s+/).find(x => x.includes("::"));
  if (!t) return "";
  const parts = t.split("::");
  for (let i = parts.length; i > 0; i--) { const k = parts.slice(0, i).join("::"); if (Number.isInteger(daily.folders?.[k])) return k; }
  return parts.slice(0, 2).join("::");
};
const quotaDefault = k => Number.isInteger(daily.folders[k]) ? Math.max(0, daily.folders[k]) : daily.default;
const quotaOverride = () => store.today().newOverride || {};
const quotaOf = k => Number.isInteger(quotaOverride()[k]) ? Math.max(0, quotaOverride()[k]) : quotaDefault(k);
const newDoneFolder = k => decks.filter(d => quotaKey(d) === k).reduce((a, d) => a + (store.today().decks?.[d.code]?.newCards || 0), 0);
const newLeftFolder = k => Math.max(0, quotaOf(k) - newDoneFolder(k));
const quotaLabel = k => k ? folderPath(k) : "未归类";
function interleave(arrs) {
  const out = [];
  for (let i = 0; arrs.some(a => i < a.length); i++) for (const a of arrs) if (i < a.length) out.push(a[i]);
  return out;
}
// Today's new cards from a card list: each folder gives up to its remaining quota, decks inside a folder take turns.
function newPlan(list) {
  const byFolder = new Map();
  for (const c of list) {
    const s = st(c.id); if (s && s.status !== "new") continue;
    const d = deckOf(c), k = quotaKey(d);
    const f = byFolder.get(k) || byFolder.set(k, new Map()).get(k);
    (f.get(d.code) || f.set(d.code, []).get(d.code)).push(c.id);
  }
  return interleave([...byFolder].map(([k, f]) => interleave([...f.values()]).slice(0, newLeftFolder(k))));
}
function counts(list) {
  const now = Date.now(), end = dayStart() + DAY;
  let due = 0, learning = 0, fresh = 0;
  for (const c of list) {
    const s = st(c.id);
    if (!s || s.status === "new") fresh++;
    else if (s.status === "review") { if (s.due < end) due++; }
    else if (s.due <= now + LEARN_AHEAD) learning++;
  }
  return { due, learning, fresh, newAvail: newPlan(list).length, total: list.length };
}
// cards for a set of decks, each with its own saved card-tag filter
const scopeDecks = codes => codes.flatMap(k => scopeCards(k, store.data.deckFilters[k] || []));
// deckCode: one code (uses `tags`), an array of codes or null = every deck (each uses its own saved card-tag filter)
function buildQueue(deckCode, tags) {
  const list = typeof deckCode === "string" ? scopeCards(deckCode, tags) : scopeDecks(deckCode || decks.map(d => d.code));
  const end = dayStart() + DAY;
  const review = [];
  for (const c of list) { const s = st(c.id); if (s && s.status === "review" && s.due < end) review.push(c.id); }
  shuffle(review);
  return { list: list.map(c => c.id), queue: [...review, ...newPlan(list)] };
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

// ---------- library (卡组库): search, folders from hierarchical deck tags, filters ----------
const lib = () => (store.data.library ||= { view: "folders", folders: [], tags: [], kind: "", status: [], collapsed: [] });
let libQuery = "";
const deckTags = d => (d.tags || "").split(/\s+/).filter(Boolean);
const folderTagsOf = d => deckTags(d).filter(t => t.includes("::") || folderNames.has(t));
const flatTagsOf = d => deckTags(d).filter(t => !t.includes("::") && !folderNames.has(t));
const prefixes = tag => tag.split("::").map((_, i, a) => a.slice(0, i + 1).join("::"));
const folderLabel = tag => folderNames.get(tag)?.name_zh || tag.split("::").pop();
const folderPath = tag => prefixes(tag).map(folderLabel).join(" › ");
const folderOrder = tag => +(folderNames.get(tag)?.order || 99);

function deckStats(d) {
  const sel = store.data.deckFilters[d.code] || [];
  const c = counts(scopeCards(d.code, sel));
  const total = scopeCards(d.code).length;
  const learned = scopeCards(d.code).filter(x => bucket(st(x.id)) !== "new").length;
  return { due: c.due + c.learning, newAvail: c.newAvail, total, done: total > 0 && learned === total };
}
function deckMatches(d, q) {
  const L = lib(), stats = deckStats(d);
  if (L.kind && d.kind !== L.kind) return false;
  if (L.folders.length && !folderTagsOf(d).some(t => L.folders.some(f => t === f || t.startsWith(f + "::")))) return false;
  if (L.tags.length && !flatTagsOf(d).some(t => L.tags.includes(t))) return false;
  for (const s of L.status) {
    if (s === "due" && !stats.due) return false;
    if (s === "new" && !stats.newAvail) return false;
    if (s === "source" && !(d.source_title || d.source_url)) return false;
    if (s === "done" && !stats.done) return false;
  }
  if (q) {
    const hay = [d.deck, d.description, d.tags, d.source_title, d.source_url, ...folderTagsOf(d).map(t => folderPath(t) + " " + prefixes(t).map(p => folderNames.get(p)?.name_en || "").join(" "))].join(" ").toLowerCase();
    if (!q.toLowerCase().split(/\s+/).every(w => hay.includes(w))) return false;
  }
  return true;
}
const filterCount = () => { const L = lib(); return L.folders.length + L.tags.length + (L.kind ? 1 : 0) + L.status.length; };
const hl = (text, q) => {
  const t = esc(text);
  if (!q) return t;
  const words = q.trim().split(/\s+/).filter(Boolean).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return words.length ? t.replace(new RegExp(`(${words.join("|")})`, "gi"), "<mark>$1</mark>") : t;
};

function deckRow(d, { indent = 0, showPath = false, q = "" } = {}) {
  const s = deckStats(d), sel = store.data.deckFilters[d.code] || [];
  const unit = d.kind === "leetcode" ? "题" : d.kind === "knowledge" ? "个知识点" : "张";
  const src = d.kind === "knowledge" && (d.source_url || d.source_title)
    ? " · " + esc(/^https?:/.test(d.source_url) ? new URL(d.source_url).hostname.replace(/^www\./, "") : "本地笔记") : "";
  const path = showPath ? folderTagsOf(d).map(folderPath).join("；") : "";
  return `<div class="deck-row" style="--deck:${d.color};--indent:${indent}px">
      <button class="deck-open" data-study="${d.code}">
        <span class="deck-bar"></span>
        <span class="deck-text">
          ${path ? `<span class="deck-path">${hl(path, q)}</span>` : ""}
          <span class="deck-name">${hl(d.deck, q)}</span>
          <span class="deck-sub">${s.total} ${unit}${src}${sel.length ? ` · 只学 ${sel.length} 个标签` : ""}</span>
        </span>
        <span class="deck-nums">${s.due ? `<b class="c-due" title="今天到期">${s.due}</b>` : ""}${s.newAvail ? `<b class="c-new" title="今天可学的新卡">${s.newAvail}</b>` : ""}</span>
      </button>
      <button class="icon-btn sm" data-filter="${d.code}" aria-label="按卡片标签筛选 ${esc(d.deck)}" ${s.total ? "" : "disabled"}>🏷️</button>
    </div>`;
}

function buildTree(list) {
  const nodes = new Map();
  const node = tag => nodes.get(tag) || (nodes.set(tag, { tag, children: new Set(), decks: [] }), nodes.get(tag));
  for (const d of list) for (const t of folderTagsOf(d)) {
    const ps = prefixes(t);
    ps.forEach((p, i) => { node(p); if (i) node(ps[i - 1]).children.add(p); });
    node(t).decks.push(d);
  }
  const roots = [...nodes.keys()].filter(t => !t.includes("::"));
  const unfiled = list.filter(d => !folderTagsOf(d).length);
  return { nodes, roots, unfiled };
}
function treeDecks(nodes, tag, acc = new Set()) {
  const n = nodes.get(tag); n.decks.forEach(d => acc.add(d)); n.children.forEach(c => treeDecks(nodes, c, acc)); return acc;
}
function renderNode(nodes, tag, depth) {
  // merge single-folder chains (技术 › AI › 集成 shown as one row when nothing else is in between)
  let n = nodes.get(tag); const labels = [folderLabel(tag)];
  while (depth > 0 && n.decks.length === 0 && n.children.size === 1) { n = nodes.get([...n.children][0]); labels.push(folderLabel(n.tag)); }
  const all = [...treeDecks(nodes, n.tag)];
  const due = all.reduce((a, d) => a + deckStats(d).due, 0);
  const closed = lib().collapsed.includes(n.tag);
  const kids = [...n.children].sort((a, b) => folderOrder(a) - folderOrder(b) || folderLabel(a).localeCompare(folderLabel(b)));
  return `<div class="folder ${depth ? "sub" : "top"}">
      <button class="folder-head" data-fold="${esc(n.tag)}" aria-expanded="${!closed}" style="--indent:${depth * 22}px">
        <span class="chev">${closed ? "▸" : "▾"}</span>
        <svg class="folder-ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="2" aria-hidden="true"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"></path></svg>
        <span class="folder-name">${labels.map(esc).join(' <span class="muted">›</span> ')}</span>
        <span class="folder-meta">${all.length} 组${due ? ` · ${due} 到期` : ""}</span>
      </button>
      ${closed ? "" : kids.map(k => renderNode(nodes, k, depth + 1)).join("") + [...n.decks].sort(byName).map(d => deckRow(d, { indent: depth * 22 + 22 })).join("")}
    </div>`;
}

function renderDecks() {
  $("#title").textContent = "卡组库";
  const L = lib(), q = libQuery.trim();
  const shown = decks.filter(d => deckMatches(d, q));
  const today = store.today(), goal = S().dailyGoal;
  const heroC = counts(scopeDecks(shown.map(d => d.code)));
  const allDue = heroC.due + heroC.learning + heroC.newAvail;
  const roots = [...new Set(decks.flatMap(d => folderTagsOf(d).map(t => t.split("::")[0])))].sort((a, b) => folderOrder(a) - folderOrder(b));
  const flat = [...new Set(decks.flatMap(flatTagsOf))].sort();
  const chip = (kind, val, label) => {
    const on = kind === "status" ? L.status.includes(val) : kind === "folder" ? L.folders.includes(val) : L.tags.includes(val);
    return `<button class="chip ${on ? "on" : ""}" data-quick="${kind}:${esc(val)}">${esc(label)}</button>`;
  };
  let body;
  if (q) {
    const folderHits = [...folderNames.keys()].filter(t => (folderPath(t) + " " + (folderNames.get(t)?.name_en || "")).toLowerCase().includes(q.toLowerCase()));
    body = `<p class="muted small">卡组 · ${shown.length} 个结果</p>
      <div class="deck-group">${shown.map(d => deckRow(d, { showPath: true, q })).join("") || `<p class="muted small pad">没有匹配的卡组</p>`}</div>
      ${folderHits.length ? `<p class="muted small">文件夹 · ${folderHits.length} 个结果</p><div class="deck-group">${folderHits.map(t => `<button class="folder-hit" data-gofolder="${esc(t)}">📁 ${hl(folderPath(t), q)}</button>`).join("")}</div>` : ""}
      <p class="muted small pad">搜索范围：卡组名、描述、标签、文件夹、来源。想找某个词，到「浏览」页搜卡片内容。</p>`;
  } else if (L.view === "list") {
    body = `<div class="deck-group">${[...shown].sort(byPath).map(d => deckRow(d, { showPath: true })).join("") || `<p class="muted small pad">没有符合筛选条件的卡组</p>`}</div>`;
  } else {
    const { nodes, roots: rs, unfiled } = buildTree(shown);
    body = rs.sort((a, b) => folderOrder(a) - folderOrder(b)).map(t => `<div class="deck-group">${renderNode(nodes, t, 0)}</div>`).join("")
      + (unfiled.length ? `<div class="deck-group"><div class="folder-head static"><span class="folder-name">未归类</span></div>${[...unfiled].sort(byName).map(d => deckRow(d, { indent: 22 })).join("")}</div>` : "")
      + (shown.length ? "" : `<p class="muted small pad">没有符合筛选条件的卡组</p>`);
  }
  view().innerHTML = `
  <div class="lib-search">
    <label class="search-box"><span aria-hidden="true">🔍</span><input id="lib-q" type="search" placeholder="搜索卡组、标签、来源…" value="${esc(libQuery)}" aria-label="搜索卡组"></label>
    <button class="btn filter-btn ${filterCount() ? "on" : ""}" id="lib-filter" aria-label="筛选">筛选${filterCount() ? ` <span class="count">${filterCount()}</span>` : ""}</button>
  </div>
  <div class="chips quick">${chip("status", "due", "有到期")}${roots.map(r => chip("folder", r, folderLabel(r))).join("")}${flat.slice(0, 4).map(t => chip("tag", t, t)).join("")}</div>
  <section class="hero">
    <div>
      <div class="muted small">今日复习 ${today.reviews} / ${goal}${today.checkedIn ? " · ✅ 已打卡" : ""}</div>
      <div class="big">${allDue} <span class="muted">张可学 · ${shown.length} 个卡组</span></div>
      <div class="bar"><i style="width:${Math.min(100, today.reviews / goal * 100)}%"></i></div>
    </div>
    <button class="btn primary" id="study-all" ${allDue ? "" : "disabled"}>${shown.length === decks.length ? "学习全部" : "学习筛选结果"}</button>
  </section>
  <section class="panel mode-panel"><div class="muted small">学习模式</div>${modePicker()}</section>
  ${q ? "" : `<div class="lib-bar"><span class="muted small">${L.view === "list" ? "列表" : "文件夹 · 按标签自动归类"}</span>
    <span class="seg"><button class="seg-btn ${L.view !== "list" ? "on" : ""}" data-view="folders">文件夹</button><button class="seg-btn ${L.view === "list" ? "on" : ""}" data-view="list">列表</button></span></div>`}
  ${body}`;

  const inp = $("#lib-q");
  inp.oninput = () => { libQuery = inp.value; clearTimeout(renderDecks.t); renderDecks.t = setTimeout(() => { renderDecks(); const i = $("#lib-q"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 200); };
  $("#lib-filter").onclick = openLibraryFilter;
  $("#study-all")?.addEventListener("click", () => openStudyAll(shown));
  bindModePicker(renderDecks);
  view().querySelectorAll("[data-quick]").forEach(b => b.onclick = () => {
    const [kind, val] = b.dataset.quick.split(/:(.*)/s);
    const key = kind === "status" ? "status" : kind === "folder" ? "folders" : "tags";
    L[key] = L[key].includes(val) ? L[key].filter(x => x !== val) : [...L[key], val];
    store.save(); renderDecks();
  });
  view().querySelectorAll("[data-view]").forEach(b => b.onclick = () => { L.view = b.dataset.view; store.save(); renderDecks(); });
  view().querySelectorAll("[data-fold]").forEach(b => b.onclick = () => {
    const t = b.dataset.fold;
    L.collapsed = L.collapsed.includes(t) ? L.collapsed.filter(x => x !== t) : [...L.collapsed, t];
    store.save(); renderDecks();
  });
  view().querySelectorAll("[data-gofolder]").forEach(b => b.onclick = () => { L.folders = [b.dataset.gofolder]; libQuery = ""; L.view = "folders"; store.save(); renderDecks(); });
  view().querySelectorAll("[data-study]").forEach(el => el.addEventListener("click", () => {
    const code = el.dataset.study;
    startSession(code, store.data.deckFilters[code] || []);
  }));
  view().querySelectorAll("[data-filter]").forEach(el => el.addEventListener("click", () => openTagFilter(el.dataset.filter)));
}

function openLibraryFilter() {
  const L = lib();
  const draft = { folders: [...L.folders], tags: [...L.tags], kind: L.kind, status: [...L.status] };
  const allFolders = [...new Set(decks.flatMap(d => folderTagsOf(d).flatMap(prefixes)))]
    .sort((a, b) => prefixes(a).map(p => String(folderOrder(p)).padStart(3, "0") + folderLabel(p)).join("/").localeCompare(prefixes(b).map(p => String(folderOrder(p)).padStart(3, "0") + folderLabel(p)).join("/")));
  const flat = [...new Set(decks.flatMap(flatTagsOf))].sort();
  const render = () => {
    const saved = { ...lib() }; Object.assign(lib(), draft);
    const n = decks.filter(d => deckMatches(d, libQuery.trim())).length;
    Object.assign(lib(), saved);
    const toggle = (arr, v) => arr.includes(v) ? "on" : "";
    $("#modal-body").innerHTML = `
      <h2>筛选卡组</h2>
      <div class="filter-sec"><div class="label">文件夹（来自卡组的层级标签）</div>
        ${allFolders.map(t => `<label class="fold-check" style="--depth:${t.split("::").length - 1}"><input type="checkbox" data-ff="${esc(t)}" ${draft.folders.includes(t) ? "checked" : ""}><span>${esc(folderLabel(t))}</span><small class="muted">${esc(t)}</small></label>`).join("")}
      </div>
      ${flat.length ? `<div class="filter-sec"><div class="label">其他标签</div><div class="chips">${flat.map(t => `<button class="chip ${toggle(draft.tags, t)}" data-ft="${esc(t)}">${esc(t)}</button>`).join("")}</div></div>` : ""}
      <div class="filter-sec"><div class="label">卡组类型</div>
        <div class="seg wide">${[["", "全部"], ["language", "语言词汇"], ["knowledge", "知识问答"]].map(([k, l]) => `<button class="seg-btn ${draft.kind === k ? "on" : ""}" data-fk="${k}">${l}</button>`).join("")}</div></div>
      <div class="filter-sec"><div class="label">状态</div><div class="chips">${[["due", "有到期"], ["new", "有新卡"], ["source", "有来源"], ["done", "全部学过"]].map(([k, l]) => `<button class="chip ${toggle(draft.status, k)}" data-fs="${k}">${l}</button>`).join("")}</div></div>
      <p class="muted small">同一类里多选 = 或；不同类之间 = 且。选中父文件夹会包含所有子文件夹。</p>
      <div class="row gap"><button class="btn" id="ff-reset">重置</button><button class="btn primary wide" id="ff-apply">显示 ${n} 个卡组</button></div>`;
    const tog = (arr, v) => arr.includes(v) ? arr.splice(arr.indexOf(v), 1) : arr.push(v);
    $("#modal-body").querySelectorAll("[data-ff]").forEach(b => b.onchange = () => { tog(draft.folders, b.dataset.ff); render(); });
    $("#modal-body").querySelectorAll("[data-ft]").forEach(b => b.onclick = () => { tog(draft.tags, b.dataset.ft); render(); });
    $("#modal-body").querySelectorAll("[data-fs]").forEach(b => b.onclick = () => { tog(draft.status, b.dataset.fs); render(); });
    $("#modal-body").querySelectorAll("[data-fk]").forEach(b => b.onclick = () => { draft.kind = b.dataset.fk; render(); });
    $("#ff-reset").onclick = () => { draft.folders = []; draft.tags = []; draft.kind = ""; draft.status = []; render(); };
    $("#ff-apply").onclick = () => { Object.assign(L, draft); store.save(); closeModal(); renderDecks(); };
  };
  render(); openModal();
}

// 学习全部: confirm today's new-card numbers per folder (defaults from data/daily.json, editable for today)
function openStudyAll(shown) {
  const codes = shown.map(d => d.code);
  const keys = [...new Set(shown.map(quotaKey))].sort((a, b) => (folderOrder(a.split("::")[0]) - folderOrder(b.split("::")[0])) || (folderOrder(a) - folderOrder(b)));
  const draft = Object.fromEntries(keys.map(k => [k, quotaOf(k)]));
  const render = () => {
    const saved = store.today().newOverride; store.today().newOverride = { ...(saved || {}), ...draft };
    const c = counts(scopeDecks(codes));
    const perFolder = Object.fromEntries(keys.map(k => [k, newPlan(scopeDecks(shown.filter(d => quotaKey(d) === k).map(d => d.code))).length]));
    store.today().newOverride = saved; if (!saved) delete store.today().newOverride;
    $("#modal-body").innerHTML = `
      <h2>${shown.length === decks.length ? "学习全部" : "学习筛选结果"}</h2>
      <p class="muted small">每天新卡按文件夹设置，默认值来自 <code>data/daily.json</code>。在这里改只对今天有效。</p>
      <table class="daily-table quota-edit">
        <thead><tr><th>文件夹</th><th>今天已学</th><th>每天新卡</th><th>这次</th></tr></thead>
        <tbody>${keys.map(k => `<tr>
          <td>${esc(quotaLabel(k))}${draft[k] !== quotaDefault(k) ? `<div class="muted small">默认 ${quotaDefault(k)}</div>` : ""}</td>
          <td>${newDoneFolder(k)}</td>
          <td><span class="stepper"><button class="btn sm" data-q="${esc(k)}" data-d="-1" aria-label="减少">−</button><input type="number" min="0" max="500" inputmode="numeric" data-qi="${esc(k)}" value="${draft[k]}"><button class="btn sm" data-q="${esc(k)}" data-d="1" aria-label="增加">＋</button></span></td>
          <td>${perFolder[k]}</td></tr>`).join("")}</tbody>
      </table>
      <p class="muted small">「这次」= 今天还会出现的新卡（扣掉今天已学的）。到期复习的旧卡另算：${c.due + c.learning} 张。</p>
      <div class="row gap"><button class="btn" id="qa-reset">恢复默认</button><button class="btn primary wide" id="qa-start" ${c.due + c.learning + c.newAvail ? "" : "disabled"}>开始（${c.newAvail} 新 + ${c.due + c.learning} 复习）</button></div>`;
    $("#modal-body").querySelectorAll("[data-q]").forEach(b => b.onclick = () => { const k = b.dataset.q; draft[k] = Math.max(0, Math.min(500, draft[k] + +b.dataset.d)); render(); });
    $("#modal-body").querySelectorAll("[data-qi]").forEach(i => i.onchange = () => { draft[i.dataset.qi] = Math.max(0, Math.min(500, parseInt(i.value, 10) || 0)); render(); });
    $("#qa-reset").onclick = () => { keys.forEach(k => draft[k] = quotaDefault(k)); render(); };
    $("#qa-start").onclick = () => {
      const o = { ...(store.today().newOverride || {}) };
      for (const k of keys) { if (draft[k] === quotaDefault(k)) delete o[k]; else o[k] = draft[k]; }
      if (Object.keys(o).length) store.today().newOverride = o; else delete store.today().newOverride;
      store.save(); closeModal();
      startSession(shown.length === decks.length ? null : codes, []);
    };
  };
  render(); openModal();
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
    const p2 = shuffle(ids.map(id => { const x = st(id);
      return makeItem(id, !x || x.status === "new"); }));   // brand-new cards are treated like 不太熟
    return { phase: 2, p1: ids, i: ids.length, choice: {}, revealed: false, p2, total2: p2.length };
  }
  return { phase: 1, p1: ids, i: 0, choice: {}, revealed: false, p2: [], total2: 0 };
}

function renderStudy() {
  if (!session) return go("decks");
  const d = typeof session.deckCode === "string" ? decks.find(x => x.code === session.deckCode) : null;
  $("#title").textContent = d ? d.deck : Array.isArray(session.deckCode) ? `${session.deckCode.length} 个卡组` : "全部卡组";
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
  session.hintLevel = 0; session.result = null; session.options = null; session.kRevealed = false; session.lastSettle = null; session.codeTyped = null; session.codeCheck = null;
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
  if (!isK(c)) t.langs = [...new Set([...(t.langs || []), deckOf(c).language || code])];
  const it = session.round?.phase === 2 ? session.round.p2[0] : null;
  if (isK(c) && it?.qid) { const rot = store.data.qrot || (store.data.qrot = {}); rot[id] = (rot[id] || 0) + 1; }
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

// ----- knowledge cards in the quiz -----
// Phase 1 shows topic › subtopic + keyword cues; 不太熟 shows the full back.
// Phase 2 asks one of the card's questions (rotating between reviews) in its own format.
// 不太熟 cards whose question isn't already multiple choice first get a "which answer fits?" step ("krec").
const SELF_GRADED = ["short_answer", "flashcard"];
function kItem(c, unsure) {
  const q = pickQuestion(c, (store.data.qrot || {})[c.id] || 0);
  const type = unsure && q && (q.qtype === "fill_blank" || SELF_GRADED.includes(q.qtype)) ? "krec" : "kq";
  return { id: c.id, type, rated: false, unsure, qid: q?.id };
}
function vItem(c, unsure) {
  return { id: c.id, type: unsure ? "mcq" : canType(c) ? "type" : "which", rated: false, unsure };
}
const makeItem = (id, unsure) => { const c = byId.get(id); return isK(c) ? kItem(c, unsure) : vItem(c, unsure); };
const curQ = (c, item) => (c.questions || []).find(q => q.id === item?.qid);

function drawKnowledge() {
  const r = session.round, c = byId.get(session.current), d = deckOf(c), lang = KL();
  const item = r.phase === 2 ? r.p2[0] : null, q = curQ(c, item);
  const badge = r.phase === 1 ? `<span class="badge">① 过一遍</span>${statusBadge(c)}`
    : item.rated ? `<span class="badge learn">🔁 再来一次 · 答对才能过</span>` : `<span class="badge new">② 测验${q ? " · " + ({ fill_blank: "填空", mcq: "选择", true_false: "判断", short_answer: "简答", flashcard: "问答", code_fill: "补全代码" }[q.qtype] || "") : ""}</span>`;
  const meta = `<div class="card-meta k-meta">${badge}<span class="muted small">${esc(c.deck)}</span>${langToggle(lang)}</div>`;
  let body = "", bar = "";
  if (r.phase === 1) {
    if (!r.revealed) {
      body = c.lc ? knowledgeFront(c, lang) : `${knowledgeFront(c, lang)}<p class="muted small">关键词只是提示，不会直接给出答案。能把每一点讲清楚，就算「知道」。</p>`;
      bar = `<div class="ask-row"><button class="btn wide unsure" id="q-unsure">🤔 不太熟 <kbd>1</kbd></button><button class="btn primary wide" id="q-know">🙂 我知道 <kbd>2</kbd></button></div>`;
    } else {
      body = `<div class="back">${knowledgeBack(c, d, lang)}</div>`;
      bar = `<button class="btn primary wide" id="q-next">下一个 <kbd>Enter</kbd></button>`;
    }
  } else if (item.type === "krec") {
    session.options = session.options || recognitionOptions(q, cards.filter(x => x.deck === c.deck).flatMap(x => x.questions || []));
    body = `<div class="k-tag muted small">知识点：${bi(c.title_en, c.title_zh, lang, { block: false })}</div>
      <div class="k-prompt">${lang === "zh" ? esc(q.prompt_zh) : esc(q.prompt_en)}</div>${lang === "both" ? `<div class="k-prompt zh">${esc(q.prompt_zh)}</div>` : ""}
      <p class="muted small center">哪个是正确答案？</p>
      <div class="options">${session.options.map((o, i) => `<button class="opt" data-i="${i}"><b>${i + 1}</b> ${bi(o.en, o.zh, lang)}</button>`).join("")}</div>`;
  } else {
    const v = questionView(q, lang, { options: session.options, hintLevel: session.hintLevel, revealed: session.kRevealed, card: c, typed: session.codeTyped, check: session.codeCheck });
    session.options = v.options;
    body = q.qtype === "code_fill" ? v.html
      : `<div class="k-tag muted small">知识点：${bi(c.title_en, c.title_zh, lang, { block: false })}${c.questions.length > 1 ? ` · 第 ${c.questions.indexOf(q) + 1}/${c.questions.length} 题` : ""}</div>${v.html}`;
    if (SELF_GRADED.includes(q.qtype) && session.kRevealed && !session.result)
      bar = `<div class="ask-row"><button class="btn wide unsure" id="q-selfno">没答对 <kbd>1</kbd></button><button class="btn primary wide" id="q-selfyes">答对了 <kbd>2</kbd></button></div>`;
  }
  view().innerHTML = `${studyTop()}
    <article class="flashcard quiz knowledge" style="--deck:${d.color}">${meta}${body}<div id="result"></div></article>
    <div class="answer-bar" id="answer-bar">${bar}</div>`;
  bindTop();
  view().querySelectorAll("[data-klang]").forEach(b => b.onclick = () => {
    S().kLang = b.dataset.klang; store.save();
    const last = session.lastSettle; drawKnowledge();
    if (session.result && last) settleK(last.verdict, last.typed, true);
  });
  if (r.phase === 1) {
    $("#q-know")?.addEventListener("click", () => phase1(true));
    $("#q-unsure")?.addEventListener("click", () => phase1(false));
    $("#q-next")?.addEventListener("click", phase1Next);
    return;
  }
  view().querySelectorAll(".opt").forEach(b => b.addEventListener("click", () => kPick(+b.dataset.i)));
  const inp = $("#type-in");
  if (inp) {
    setTimeout(() => inp.focus(), 50);
    $("#type-form").onsubmit = e => { e.preventDefault(); kTyped(inp.value); };
    $("#q-giveup")?.addEventListener("click", () => kTyped(""));
  }
  const cform = $("#code-form");
  if (cform) {
    const ins = [...cform.querySelectorAll(".code-in:not([disabled])")];
    if (!session.result && ins.length) setTimeout(() => (ins.find(x => !x.value) || ins[0]).focus({ preventScroll: true }), 50);
    cform.onsubmit = e => { e.preventDefault(); kCode(false); };
    $("#q-giveup")?.addEventListener("click", () => kCode(true));
    $("#q-hint")?.addEventListener("click", () => { session.codeTyped = codeValues(); session.hintLevel++; drawKnowledge(); });
  } else
  $("#q-hint")?.addEventListener("click", () => { session.hintLevel++; const v = inp?.value; drawKnowledge(); if (inp) $("#type-in").value = v || ""; });
  $("#q-reveal")?.addEventListener("click", kReveal);
  $("#q-selfyes")?.addEventListener("click", () => settleK("correct"));
  $("#q-selfno")?.addEventListener("click", () => settleK("wrong"));
}
function kReveal() { session.kRevealed = true; drawKnowledge(); }
// code_fill: one value per blank (blanks revealed by hints count as given)
function codeValues() {
  const out = [...(session.codeTyped || [])];
  view().querySelectorAll("#code-form .code-in").forEach(x => { out[+x.dataset.blank] = x.value; });
  return out;
}
function kCode(giveUp) {
  if (session.result) return;
  const c = byId.get(session.current);
  const typed = giveUp ? [] : codeValues();
  const check = checkCode(c.code, typed);
  session.codeTyped = typed; session.codeCheck = check;
  const wrong = check.filter(x => !x.ok).length;
  drawKnowledge();
  settleK(giveUp ? "giveup" : wrong ? "wrong" : "correct", String(wrong));
}
function kPick(i) {
  if (session.result) return;
  view().querySelectorAll(".opt").forEach((b, k) => {
    b.disabled = true;
    if (session.options[k].correct) b.classList.add("right"); else if (k === i) b.classList.add("wrong");
  });
  settleK(session.options[i].correct ? "correct" : "wrong");
}
function kTyped(value) {
  if (session.result) return;
  const c = byId.get(session.current), q = curQ(c, session.round.p2[0]);
  const verdict = checkTyped(value, { answer: answerForms(q).join("|"), front: "" });
  const inp = $("#type-in");
  if (inp) { inp.disabled = true; inp.classList.add(verdict); inp.blur(); }
  $("#type-form button")?.setAttribute("disabled", "");
  settleK(verdict, value);
}

function settleK(verdict, typed = "", redraw = false) {
  const c = byId.get(session.current), d = deckOf(c), r = session.round, item = r.p2[0], q = curQ(c, item), lang = KL();
  const first = !item.rated;
  session.result = verdict; session.lastSettle = { verdict, typed };
  const rate = n => { snapshot(); if (first) applyRating(item.unsure ? 1 : n); item.rated = true; };
  const pass = () => { r.p2.shift(); };
  const retry = type => { r.p2.shift(); item.type = type; r.p2.splice(Math.min(GAP, r.p2.length), 0, item); };
  const go2 = fn => () => { fn(); session.lastSettle = null; renderStudy(); };
  const missType = item.unsure ? "krec" : "kq";
  let msg = "", buttons = [];
  if (item.type === "krec") {
    if (verdict === "correct") { msg = "✅ 选对了！过几题再考原题。"; buttons = [["继续", "primary", go2(() => { rate(1); retry("kq"); })]]; }
    else { msg = "❌ 选错了，稍后再考"; buttons = [["继续", "primary", go2(() => { rate(1); retry("krec"); })]]; }
  } else if (q.qtype === "fill_blank") {
    if (verdict === "correct") {
      msg = session.hintLevel ? "✅ 对了（用了提示）" : !first ? "🎉 写对了，过关！" : typed && /[一-鿿]/.test(typed) ? "✅ 完全正确！中文答案也算对" : "✅ 完全正确！";
      buttons = first && !session.hintLevel && !item.unsure
        ? [["太简单了", "", go2(() => { rate(4); pass(); })], ["继续 · 记得", "primary", go2(() => { rate(3); pass(); })]]
        : [["继续", "primary", go2(() => { rate(2); pass(); })]];
    } else if (verdict === "close") {
      msg = `🤏 差一点：你写的是「${esc(typed)}」`;
      buttons = [["算错，再练", "", go2(() => { rate(1); retry(missType); })], ["只是打错字，算对", "primary", go2(() => { rate(3); pass(); })]];
    } else {
      msg = typed ? `❌ 不对，你写的是「${esc(typed)}」` : "❌ 没写出来";
      buttons = [["继续（稍后再考）", "primary", go2(() => { rate(1); retry(missType); })]];
    }
  } else if (q.qtype === "code_fill") {
    const hinted = session.hintLevel > 0;
    if (verdict === "correct") {
      msg = hinted ? "✅ 全部写对（用了提示）" : !first ? "🎉 写对了，过关！" : "✅ 全部写对！";
      buttons = first && !hinted && !item.unsure
        ? [["太简单了", "", go2(() => { rate(4); pass(); })], ["继续 · 记得", "primary", go2(() => { rate(3); pass(); })]]
        : [["继续", "primary", go2(() => { rate(hinted ? 2 : 3); pass(); })]];
    } else if (verdict === "wrong") {
      msg = `❌ 有 ${typed} 处和参考答案不一样（红色，箭头后是参考答案）。写法不同但逻辑等价的话，可以算对。`;
      buttons = [["算错，稍后再考", "", go2(() => { rate(1); retry("kq"); })], ["我的写法也对", "primary", go2(() => { rate(hinted ? 2 : 3); pass(); })]];
    } else {
      msg = "没关系，看一下思路和代码，稍后再考";
      buttons = [["继续（稍后再考）", "primary", go2(() => { rate(1); retry("kq"); })]];
    }
  } else if (SELF_GRADED.includes(q.qtype)) {
    if (verdict === "correct") { msg = first ? "✅ 答对了" : "🎉 这次答对了，过关！"; buttons = [["继续", "primary", go2(() => { rate(3); pass(); })]]; }
    else { msg = "没关系，看一下要点，稍后再考"; buttons = [["继续", "primary", go2(() => { rate(1); retry(missType); })]]; }
  } else {
    if (verdict === "correct") { msg = first ? "✅ 选对了！" : "🎉 这次对了，过关！"; buttons = [["继续", "primary", go2(() => { rate(3); pass(); })]]; }
    else { msg = "❌ 选错了，稍后再考"; buttons = [["继续", "primary", go2(() => { rate(1); retry("kq"); })]]; }
  }
  const ans = item.type === "kq" && q.qtype === "fill_blank"
    ? `<div class="answer-reveal">${bi(list(q.answer)[0], list(q.answer_zh)[0], lang, { block: false })}</div>` : "";
  $("#result").innerHTML = `<div class="feedback ${verdict}">${msg}</div>${ans}<div class="back">${knowledgeBack(c, d, lang, q)}</div>`;
  $("#answer-bar").innerHTML = `<div class="result-row">${buttons.map(([t, cls], i) => `<button class="btn ${cls} wide" data-b="${i}">${t}${i === buttons.length - 1 ? " <kbd>Enter</kbd>" : ""}</button>`).join("")}</div>`;
  $("#answer-bar").querySelectorAll("[data-b]").forEach(b => b.addEventListener("click", buttons[+b.dataset.b][2]));
  session.resultButtons = buttons;
  if (!redraw) $("#result").scrollIntoView({ behavior: "smooth", block: "start" });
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
  if (isK(byId.get(session.current))) return drawKnowledge();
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
    r.p2 = shuffle(r.p1.map(id => makeItem(id, r.choice[id] !== "know")));
    r.total2 = r.p2.length;
    r.phase = 2;
    const nKnow = r.p1.filter(id => r.choice[id] === "know").length;
    view().innerHTML = `${studyTop()}
      <section class="done">
        <div class="done-emoji">📝</div>
        <h2>过完一遍了，开始测验</h2>
        <p>${nKnow} 个「我知道」→ 直接考（词汇卡看意思写出这个词，知识卡按原题型作答）<br>${r.p1.length - nKnow} 个「不太熟」→ 先选择题，再考一次</p>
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
  session.result = null; session.hintLevel = 0; session.options = null; session.kRevealed = false; session.lastSettle = null; session.codeTyped = null; session.codeCheck = null; session.shownAt = Date.now();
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
  } else if (r?.phase === 2 && isK(byId.get(session.current))) {
    const item = r.p2[0], q = curQ(byId.get(session.current), item);
    if (item.type === "kq" && SELF_GRADED.includes(q.qtype)) {
      if (!session.kRevealed && (e.key === " " || e.key === "Enter")) { e.preventDefault(); kReveal(); }
      else if (session.kRevealed && e.key === "1") settleK("wrong"); else if (session.kRevealed && e.key === "2") settleK("correct");
    } else if (session.options && ["1", "2", "3", "4"].includes(e.key) && +e.key <= session.options.length) kPick(+e.key - 1);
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
  const list = scopeCards(b.deck || null, b.tags).filter(c => !q || (isK(c) ? searchText(c) : [c.front, c.reading, c.meaning, c.english, c.chinese, c.example, c.my_example].join(" ")).toLowerCase().includes(q));
  view().innerHTML = `
    <div class="toolbar">
      <select id="b-deck"><option value="">全部卡组（${cards.length}）</option>${[...decks].sort(byPath).map(d => `<option value="${d.code}" ${d.code === b.deck ? "selected" : ""}>${esc(deckPath(d))}（${scopeCards(d.code).length}）</option>`).join("")}</select>
      <input id="b-q" type="search" placeholder="搜索词、知识点、释义、例句…" value="${esc(b.q)}">
    </div>
    <details class="tagbox" ${b.tags.length ? "open" : ""}><summary>🏷️ 标签筛选 ${b.tags.length ? `（已选 ${b.tags.length}）` : ""}</summary>
      <div class="chips">${tc.map(([t, n]) => `<button class="chip ${b.tags.includes(t) ? "on" : ""}" data-t="${esc(t)}">${esc(t)} <small>${n}</small></button>`).join("")}</div>
    </details>
    <p class="muted small">${list.length} 张</p>
    <ul class="card-list">${list.slice(0, 400).map(c => {
      const bk = bucket(st(c.id)), s = st(c.id);
      return `<li data-id="${esc(c.id)}" style="--deck:${deckOf(c).color}">
        <div class="cl-front">${esc(c.front)}</div>
        <div class="cl-sub muted">${esc((isK(c) ? `${c.title_zh} · ${c.path_en}` : (c.english || c.meaning || "")).split("\n")[0].slice(0, 70))}</div>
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
    ${isK(c) ? "" : `<div class="front modal-front ${c.front.length > 8 ? "long" : ""}">${esc(c.front)}</div>`}
    <div class="muted small">${esc(c.deck)} · ${esc(c.id)}</div>
    <div class="back">${isK(c) ? knowledgeBack(c, deckOf(c), KL()) + `<details class="qlist"><summary>这个知识点的测验题（${c.questions.length}）</summary><ol>${c.questions.map(q => `<li>${esc(q.prompt_en)}<span class="zh">${esc(q.prompt_zh)}</span></li>`).join("")}</ol></details>` : cardBack(c)}</div>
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
    <label class="field-row">每轮张数（0 = 今天的卡一轮做完） <input type="number" min="0" max="500" id="s-round" value="${s.roundSize || 0}"></label>
    <p class="small muted">一轮 = 先把这几张「过一遍」，再把同样这几张「测验」，然后开始下一轮。设成 10：看 10 张 → 测这 10 张 → 下 10 张。0 = 今天要学的卡全部看完才开始测验。</p>
    <label class="field-row">每日复习目标（达到自动打卡） <input type="number" min="1" max="500" id="s-goal" value="${s.dailyGoal}"></label>
    <label class="field-row">朗读速度 <input type="range" min="0.5" max="1.2" step="0.05" id="s-rate" value="${s.ttsRate}"><span id="s-rate-v">${s.ttsRate}</span></label>
    <label class="field-row">正面也显示记忆图 <input type="checkbox" id="s-img" ${s.imageOnFront ? "checked" : ""}></label>
  </section>
  <section class="panel">
    <h3>每天新卡</h3>
    <p class="small muted">按文件夹设置每天最多引入几张新卡，同一文件夹里的卡组轮流出。到期复习的旧卡不受限制。默认值写在仓库的 <code>data/daily.json</code>（改文件、推送后所有设备生效）；点「学习全部」时可以只改今天的数字。</p>
    <table class="daily-table">
      <thead><tr><th>文件夹</th><th>每天</th><th>今天已学</th><th>未学</th></tr></thead>
      <tbody>${[...new Set(decks.map(quotaKey))].sort((a, b) => (folderOrder(a.split("::")[0]) - folderOrder(b.split("::")[0])) || (folderOrder(a) - folderOrder(b))).map(k => {
        const ds = decks.filter(d => quotaKey(d) === k), q = quotaOf(k), def = quotaDefault(k);
        const left = ds.flatMap(d => scopeCards(d.code)).filter(c => { const x = st(c.id); return !x || x.status === "new"; }).length;
        return `<tr class="${q ? "" : "off"}"><td>${esc(quotaLabel(k))}<div class="muted small">${ds.length} 个卡组${k in daily.folders ? "" : " · 用 default"}</div></td><td>${q || "暂停"}${q !== def ? `<div class="muted small">今天改过（默认 ${def}）</div>` : ""}</td><td>${newDoneFolder(k)}</td><td>${left}</td></tr>`; }).join("")}</tbody>
    </table>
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
    <p class="small muted">导入支持：① 本仓库格式的 CSV；② Anki「纯文本笔记」导出的 .txt（勾选包含 HTML、牌组名、标签）。导入的词汇卡存在这个浏览器里；导出 CSV 后放进仓库的 data/cards/，就会出现在所有设备上。知识卡组由 learn-from-content 技能生成。</p>
    <div class="row gap wrap">
      <select id="exp-deck" aria-label="选择要导出的卡组">${decks.map(d => `<option value="${d.code}">${esc(d.deck)}</option>`).join("")}</select>
      <button class="btn" id="exp-csv">⬇️ 导出这个卡组 CSV</button>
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
      store.replace(d); migrateMovedIds(); rebuildCards(); updateStreakPill(); toast("✅ 进度已导入"); renderSettings();
    } catch (err) { toast("导入失败：" + err.message); }
  };
  $("#exp-csv").onclick = () => {
    const d = decks.find(x => x.code === $("#exp-deck").value), mine = cards.filter(c => c.deck === d.deck);
    if (!isKDeck(d)) return download(`${d.code}.csv`, toCSV(mine, CARD_COLS), "text/csv");
    // knowledge deck: the points file and the questions file, same columns as in the repo
    download(`${d.code}.csv`, toCSV(mine, d.kind === "leetcode" ? LC_COLS : K_POINT_COLS), "text/csv");
    setTimeout(() => download(`${d.code}-questions.csv`, toCSV(mine.flatMap(c => c.questions), K_QUESTION_COLS), "text/csv"), 400);
  };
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

initDiagrams();
boot().catch(err => { console.error(err); view().innerHTML = `<p class="panel">加载卡片失败：${esc(err.message)}</p>`; });
