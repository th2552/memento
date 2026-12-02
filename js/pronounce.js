// Pronunciation helpers: tone hints for pinyin / jyutping, stress hint for English, and text-to-speech.

const PINYIN_TONES = { "āēīōūǖ": 1, "áéíóúǘ": 2, "ǎěǐǒǔǚ": 3, "àèìòùǜ": 4 };
const TONE_NAME_ZH = { 1: "一声 ˉ 高平", 2: "二声 ˊ 上扬", 3: "三声 ˇ 先降后升", 4: "四声 ˋ 下降" };
const JYUT_TONES = { 1: "高平 55", 2: "高升 35", 3: "中平 33", 4: "低降 21", 5: "低升 23", 6: "低平 22" };

export function pinyinTones(reading) {
  const out = [];
  for (const ch of reading.normalize("NFC")) {
    for (const [set, t] of Object.entries(PINYIN_TONES)) if (set.includes(ch)) out.push(t);
  }
  return out;
}

export function toneHints(reading, type) {
  if (!reading) return [];
  if (type === "pinyin") {
    const tones = pinyinTones(reading);
    return tones.length ? [`声调：${tones.join(" · ")}`, ...[...new Set(tones)].sort().map(t => `${t} = ${TONE_NAME_ZH[t]}`)] : [];
  }
  if (type === "jyutping") {
    const sylls = reading.match(/[a-z]+[1-6]/gi) || [];
    return sylls.map(s => `${s} → ${JYUT_TONES[s.slice(-1)]}`);
  }
  return [];
}

export function stressHint(respelling) {
  return /[A-Z]{2,}/.test(respelling || "") ? "大写的音节重读" : "";
}

// ---- Text to speech (Web Speech API; voices depend on the device) ----
let voices = [];
function loadVoices() { voices = window.speechSynthesis ? speechSynthesis.getVoices() : []; }
if (window.speechSynthesis) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }

function pickVoice(lang) {
  if (!voices.length) loadVoices();
  const l = lang.toLowerCase();
  const exact = voices.filter(v => v.lang.toLowerCase().replace("_", "-") === l);
  if (l === "zh-hk") {
    const yue = voices.filter(v => /yue|hk|cantonese|粤|粵/i.test(v.lang + " " + v.name));
    return yue[0] || exact[0] || null;
  }
  const prefix = voices.filter(v => v.lang.toLowerCase().startsWith(l.split("-")[0]));
  return exact.find(v => v.localService) || exact[0] || prefix[0] || null;
}

export function canSpeak() { return "speechSynthesis" in window; }

export function speak(text, lang, rate = 0.9) {
  if (!canSpeak() || !text) return false;
  const clean = text.replace(/[〜～~]/g, "").replace(/\(.*?\)|（.*?）/g, "").trim();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(clean);
  u.lang = lang; u.rate = rate;
  const v = pickVoice(lang);
  if (v) u.voice = v;
  speechSynthesis.speak(u);
  return !!v || voices.length === 0;
}
