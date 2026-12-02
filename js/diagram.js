// Mermaid diagrams on knowledge cards.
// A card's `image` column may list diagrams/<name>.mmd (several: "|"-separated). knowledgeBack() writes a
// placeholder <div class="diagram" data-src=… data-lang=…>; a MutationObserver renders it here, so every
// view that shows a card back gets diagrams without extra calls.
// Bilingual labels: inside a double-quoted Mermaid label write "English¦中文". EN shows the left part,
// 中 the right part, 双语 both on two lines. A line "%% caption: English¦中文" adds a caption under the diagram.
// Mermaid itself is vendored (vendor/mermaid) and loaded only when the first diagram is shown, so the
// service worker can cache it for offline use.

let mermaidP = null;
const sources = new Map();
let seq = 0;

const dark = () => matchMedia("(prefers-color-scheme: dark)").matches;

// Shared with scripts/check_diagrams.py so the check renders exactly what the phone shows.
export function mermaidConfig(isDark = false) {
  return {
    startOnLoad: false, securityLevel: "strict", theme: isDark ? "dark" : "default",
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
    flowchart: { htmlLabels: true, useMaxWidth: true, padding: 8, nodeSpacing: 24, rankSpacing: 32, wrappingWidth: 130, minNodeWidth: 40 },
    sequence: { useMaxWidth: true, mirrorActors: false, actorMargin: 30, width: 120, noteMargin: 8, messageMargin: 30 },
  };
}

function loadMermaid() {
  if (!mermaidP) mermaidP = import("../vendor/mermaid/mermaid.esm.min.mjs").then(m => {
    const mm = m.default;
    mm.initialize(mermaidConfig(dark()));
    return mm;
  });
  return mermaidP;
}

function pick(text, lang, joiner = "<br/>") {
  const [en, zh = ""] = text.split("¦");
  if (lang === "en" || !zh) return en.trim();
  if (lang === "zh") return zh.trim();
  return `${en.trim()}${joiner}${zh.trim()}`;
}

function diagramType(src) {
  const body = src.replace(/^---\n[\s\S]*?\n---\n/, "").split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("%%"));
  return (body[0] || "").split(/\s+/)[0];
}

// Replace "en¦zh" inside double-quoted labels; quotes without ¦ are left alone.
// Sequence diagrams show quotes literally, so they are dropped there; xychart can't break lines, so " / ".
export function localize(src, lang) {
  const type = diagramType(src);
  const seq = type === "sequenceDiagram", xy = type.startsWith("xychart");
  return src.replace(/"([^"\n]*¦[^"\n]*)"/g, (_, inner) => {
    const t = pick(inner, lang, xy ? " / " : "<br/>");
    return seq ? t : `"${t}"`;
  });
}

export function captionOf(src, lang) {
  const m = src.match(/^%%\s*caption:\s*(.+)$/m);
  return m ? pick(m[1], lang).replace(/<br\/>/g, " · ") : "";
}

async function fetchSource(path) {
  if (!sources.has(path)) sources.set(path, fetch(path).then(r => {
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.text();
  }));
  return sources.get(path);
}

async function render(el) {
  el.dataset.done = "1";
  const path = el.dataset.src, lang = el.dataset.lang || "both";
  try {
    const [mm, src] = await Promise.all([loadMermaid(), fetchSource(path)]);
    const { svg } = await mm.render(`mmd-${++seq}`, localize(src, lang));
    const cap = captionOf(src, lang);
    el.innerHTML = `<div class="diagram-svg" role="button" tabindex="0" title="点击放大">${svg}</div>` +
      (cap ? `<div class="diagram-cap">${cap.replace(/</g, "&lt;")}</div>` : "") +
      `<div class="diagram-hint">点击放大 · tap to zoom</div>`;
  } catch (e) {
    el.innerHTML = `<div class="diagram-err">图示加载失败：${String(e.message || e).replace(/</g, "&lt;")}</div>`;
  }
}

function openZoom(svgBox) {
  const svg = svgBox.querySelector("svg");
  if (!svg) return;
  const natural = parseFloat(svg.style.maxWidth) || svg.getBoundingClientRect().width;
  // open at natural size (text at its designed size), or fitted to the screen if the diagram is narrower
  let scale = Math.max(1, (innerWidth - 32) / natural);
  const ov = document.createElement("div");
  ov.className = "diagram-zoom";
  ov.innerHTML = `<div class="dz-bar"><button data-z="-">－</button><button data-z="+">＋</button><button data-z="x">✕ 关闭</button></div><div class="dz-body"></div>`;
  const body = ov.querySelector(".dz-body"), copy = svg.cloneNode(true);
  copy.removeAttribute("style");
  copy.removeAttribute("width");
  const apply = () => { copy.style.width = `${natural * scale}px`; copy.style.maxWidth = "none"; copy.style.height = "auto"; };
  apply();
  body.appendChild(copy);
  ov.addEventListener("click", e => {
    const z = e.target.dataset?.z;
    if (z === "+") { scale = Math.min(6, scale * 1.4); apply(); }
    else if (z === "-") { scale = Math.max(0.4, scale / 1.4); apply(); }
    else if (z === "x" || e.target === ov) ov.remove();
  });
  const esc = e => { if (e.key === "Escape") { ov.remove(); removeEventListener("keydown", esc); } };
  addEventListener("keydown", esc);
  document.body.appendChild(ov);
}

let inited = false;
export function initDiagrams() {
  if (inited) return;
  inited = true;
  const scan = root => root.querySelectorAll?.(".diagram[data-src]:not([data-done])").forEach(render);
  new MutationObserver(muts => { for (const m of muts) m.addedNodes.forEach(n => { if (n.nodeType === 1) { if (n.matches(".diagram[data-src]:not([data-done])")) render(n); scan(n); } }); })
    .observe(document.body, { childList: true, subtree: true });
  scan(document);
  document.addEventListener("click", e => {
    const box = e.target.closest?.(".diagram-svg");
    if (box) openZoom(box);
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Enter" && e.target.classList?.contains("diagram-svg")) { e.stopPropagation(); openZoom(e.target); }
  }, true);
}

// HTML placeholder for a card's diagrams (image column entries ending in .mmd).
export function diagramField(image, lang) {
  const paths = String(image || "").split("|").map(s => s.trim()).filter(p => p.endsWith(".mmd"));
  if (!paths.length) return "";
  return `<div class="field"><div class="label">图示</div>${paths.map(p => `<div class="diagram" data-src="${p.replace(/"/g, "")}" data-lang="${lang}"><div class="muted small">图示加载中…</div></div>`).join("")}</div>`;
}
