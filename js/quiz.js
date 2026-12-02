// Quiz helpers: answer checking, hiding the answer inside clues, and multiple-choice options.

// Lowercase, strip accents, punctuation, spaces and hyphens so "Self effacing" == "self-effacing"
// and "raison detre" == "raison d'être". Chinese/Japanese characters are kept as they are.
export function normalize(s) {
  return String(s || "")
    .normalize("NFKD").replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\s\-–—_'’"“”.,，。、!！?？:：;；()（）\[\]【】「」『』《》〈〉~～〜·・…\/]/g, "");
}

export function answersOf(card) {
  return (card.answer || "").split("|").map(a => a.trim()).filter(Boolean);
}

export function canType(card) { return answersOf(card).length > 0; }

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

// Returns "correct", "close" (one typo in a longer Latin-script answer) or "wrong".
export function checkTyped(input, card) {
  const got = normalize(input);
  if (!got) return "wrong";
  const targets = answersOf(card).map(normalize);
  if (targets.includes(got)) return "correct";
  const latin = /^[a-z0-9]+$/.test(got);
  if (latin && targets.some(t => t.length >= 5 && levenshtein(got, t) <= (t.length >= 10 ? 2 : 1))) return "close";
  return "wrong";
}

const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Hide every form of the answer inside clue text (meaning, example...) so the prompt doesn't give it away.
export function maskText(text, card) {
  if (!text) return text;
  const forms = new Set([...answersOf(card), card.front.replace(/（[^）]*）|\([^)]*\)/g, "").trim()]);
  let out = text;
  const sorted = [...forms].filter(f => f && f.length >= 1).sort((a, b) => b.length - a.length);
  const GAPS = "[\\s，,、。！!？?；;：:·・\\-—–“”\"‘’「」]*";
  for (const f of sorted) {
    if (/^[A-Za-z]/.test(f)) {
      // English: also hide inflected forms (capitulate → capitulated) and hyphen/space variants (cloak-and-dagger)
      const words = f.split(/[\s\-]+/).filter(Boolean);
      if (words.length === 1 && f.length >= 4) {
        const stem = f.replace(/(e|y)$/i, "");
        out = out.replace(new RegExp(`\\b${escRe(stem)}[a-z]*`, "gi"), "＿＿");
      } else out = out.replace(new RegExp(words.map(escRe).join("[\\s\\-]+"), "gi"), "＿＿");
    } else {
      // CJK: ignore punctuation between characters (捡了芝麻，丢了西瓜 == 捡了芝麻丢了西瓜)
      const chars = [...f.replace(/[\s，,、。！!？?；;：:·・\-—–]/g, "")];
      if (chars.length) out = out.replace(new RegExp(chars.map(escRe).join(GAPS), "g"), "＿＿");
      // Japanese: also the stem without trailing kana (眩しい → 眩しくて)
      const stem = f.replace(/[ぁ-ゖ]+$/, "");
      if (stem && stem !== f && /[\u4e00-\u9fff]/.test(stem)) out = out.replace(new RegExp(`${escRe(stem)}[ぁ-ゖ]*`, "g"), "＿＿");
    }
  }
  return out;
}

export function hintFor(card) {
  const a = answersOf(card)[0] || "";
  const chars = [...a];
  return chars.map((c, i) => (i === 0 || /[\s\-'’]/.test(c)) ? c : "＿").join(" ");
}

function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const topics = c => (c.tags || "").split(/\s+/).filter(t => t.startsWith("topic::"));

// Pick wrong options: same deck first (same topic preferred), then any deck of the same language.
function pickOthers(card, pool, keyFn, n) {
  const mine = keyFn(card), seen = new Set([mine]);
  const t = new Set(topics(card));
  const same = pool.filter(c => c.id !== card.id && c.deck === card.deck);
  const sameTopic = shuffle(same.filter(c => topics(c).some(x => t.has(x))));
  const rest = shuffle(same.filter(c => !topics(c).some(x => t.has(x))));
  const others = shuffle(pool.filter(c => c.deck !== card.deck));
  const out = [];
  for (const c of [...sameTopic.slice(0, 2), ...rest, ...sameTopic.slice(2), ...others]) {
    const k = keyFn(c);
    if (!k || seen.has(k)) continue;
    seen.add(k); out.push(k);
    if (out.length >= n) break;
  }
  return out;
}

// "What does this mean?" — options are short glosses.
export function meaningOptions(card, pool) {
  const correct = glossOf(card);
  return shuffle([{ text: correct, correct: true }, ...pickOthers(card, pool, glossOf, 3).map(text => ({ text, correct: false }))]);
}

// "Which word fits?" — options are words. Uses the card's own confusables first.
export function wordOptions(card, pool) {
  const clean = c => c.front.replace(/（[^）]*）|\([^)]*\)/g, "").trim() || c.front;
  const correct = clean(card);
  const own = (card.distractors || "").split("|").map(s => s.trim()).filter(s => s && s !== correct);
  const fill = pickOthers(card, pool, clean, 3);
  const wrong = [...new Set([...shuffle(own), ...fill])].filter(w => w !== correct).slice(0, 3);
  return shuffle([{ text: correct, correct: true }, ...wrong.map(text => ({ text, correct: false }))]);
}

export function glossOf(card) {
  if (card.gloss) return card.gloss;
  const src = (card.deck.startsWith("English") ? card.meaning : (card.english || card.meaning) || "").split("\n")[0];
  return src.length > 60 ? src.split(/[;；]/)[0].slice(0, 60) : src;
}

export function deriveAnswer(card) {
  const f = card.front.replace(/（[^）]*）|\([^)]*\)/g, "").trim();
  if (/ vs |……|\.\.\./.test(f)) return "";
  return f.split(/\s+\/\s+/).join("|");
}
