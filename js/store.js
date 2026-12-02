// Learning progress lives in this browser's localStorage. Export/import moves it between devices.
import { dayKey } from "./srs.js";

const KEY = "flashcards.v1";
export const DEFAULT_SETTINGS = { studyMode: "both", roundSize: 0, newPerDay: 20, dailyGoal: 30, ttsRate: 0.9, imageOnFront: false };

function blank() {
  return { version: 1, srs: {}, log: {}, achievements: {}, settings: { ...DEFAULT_SETTINGS },
           customCards: [], deckFilters: {}, createdAt: new Date().toISOString() };
}

export const store = {
  data: blank(),
  load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const d = JSON.parse(raw);
        this.data = { ...blank(), ...d, settings: { ...DEFAULT_SETTINGS, ...(d.settings || {}) } };
        const st = this.data.settings;
        if (d.settings && !d.settings.studyMode) {   // migrate older settings (mode: quiz/flip, phase1: ask/always/skip)
          st.studyMode = st.mode === "flip" ? "reviewOnly" : st.phase1 === "skip" ? "quizOnly" : "both";
        }
        delete st.mode; delete st.phase1;
        delete this.data.remoteLogs; delete this.data.resetAt; delete this.data.settingsUpdatedAt; delete this.data.deviceNames;
      }
      // the old cross-device sync is gone: drop any GitHub token it may have stored on this device
      localStorage.removeItem("flashcards.sync"); localStorage.removeItem("flashcards.device");
    } catch (e) { console.warn("load failed", e); }
    return this.data;
  },
  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); }
    catch (e) { console.warn("save failed", e); alert("保存失败：浏览器存储空间不足或被禁用。请先导出备份。"); }
  },
  today() {
    const k = dayKey();
    if (!this.data.log[k]) this.data.log[k] = { reviews: 0, again: 0, newCards: 0, ms: 0, checkedIn: false, decks: {} };
    return this.data.log[k];
  },
  replace(d) { this.data = { ...blank(), ...d, settings: { ...DEFAULT_SETTINGS, ...(d.settings || {}) } }; this.save(); },
  reset() { const keep = { settings: this.data.settings, customCards: this.data.customCards }; this.data = { ...blank(), ...keep }; this.save(); },
};

// Streak = consecutive checked-in days ending today (or yesterday, if today isn't checked in yet).
export function streaks(log) {
  const days = Object.keys(log).filter(k => log[k].checkedIn).sort();
  const set = new Set(days);
  const step = (k, delta) => { const d = new Date(k + "T12:00:00"); d.setDate(d.getDate() + delta); return d.toISOString().slice(0, 10); };
  let cur = 0, k = dayKey();
  if (!set.has(k)) k = step(k, -1);
  while (set.has(k)) { cur++; k = step(k, -1); }
  let best = 0, run = 0, prev = null;
  for (const d of days) { run = prev && step(prev, 1) === d ? run + 1 : 1; best = Math.max(best, run); prev = d; }
  return { current: cur, best, total: days.length };
}
