// Spaced repetition: an SM-2 variant close to Anki's default scheduler.
// Ratings: 1 = 忘了 (Again), 2 = 困难 (Hard), 3 = 记得 (Good), 4 = 简单 (Easy).

export const MIN = 60 * 1000;
export const DAY = 24 * 60 * MIN;
export const DAY_CUTOFF_HOURS = 4;          // a new study day starts at 04:00 local time
const LEARN_STEPS = [1, 10];                // minutes
const RELEARN_STEPS = [10];                 // minutes
const GRADUATE_IVL = 1, EASY_IVL = 4;       // days
const START_EASE = 2.5, MIN_EASE = 1.3, MAX_IVL = 36500;
export const LEARN_AHEAD = 20 * MIN;

// Start of the current study day (04:00 local) as a timestamp.
export function dayStart(now = Date.now()) {
  const d = new Date(now - DAY_CUTOFF_HOURS * 60 * MIN);
  d.setHours(0, 0, 0, 0);
  return d.getTime() + DAY_CUTOFF_HOURS * 60 * MIN;
}
export function dayKey(now = Date.now()) {
  const d = new Date(now - DAY_CUTOFF_HOURS * 60 * MIN);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function newState() {
  return { status: "new", due: 0, ivl: 0, ease: START_EASE, reps: 0, lapses: 0, step: 0, last: 0 };
}

const dueInDays = (days, now) => dayStart(now) + days * DAY;
const clampIvl = d => Math.min(MAX_IVL, Math.max(1, Math.round(d)));

export function schedule(prev, rating, now = Date.now()) {
  const s = { ...(prev || newState()) };
  s.reps += 1; s.last = now;

  if (s.status === "new" || s.status === "learning") {
    s.status = "learning";
    if (rating === 1) { s.step = 0; s.due = now + LEARN_STEPS[0] * MIN; }
    else if (rating === 2) {
      const m = s.step === 0 ? (LEARN_STEPS[0] + (LEARN_STEPS[1] ?? LEARN_STEPS[0])) / 2 : LEARN_STEPS[s.step];
      s.due = now + m * MIN;
    } else if (rating === 3) {
      s.step += 1;
      if (s.step >= LEARN_STEPS.length) { s.status = "review"; s.ivl = GRADUATE_IVL; s.due = dueInDays(s.ivl, now); s.step = 0; }
      else s.due = now + LEARN_STEPS[s.step] * MIN;
    } else { s.status = "review"; s.ivl = EASY_IVL; s.due = dueInDays(s.ivl, now); s.step = 0; }
    return s;
  }

  if (s.status === "relearning") {
    if (rating === 1) s.due = now + RELEARN_STEPS[0] * MIN;
    else if (rating === 2) s.due = now + RELEARN_STEPS[0] * 1.5 * MIN;
    else { s.status = "review"; s.ivl = clampIvl(s.ivl + (rating === 4 ? 1 : 0)); s.due = dueInDays(s.ivl, now); }
    return s;
  }

  // review
  const overdue = Math.max(0, Math.floor((dayStart(now) - dayStart(s.due)) / DAY));
  if (rating === 1) {
    s.lapses += 1; s.ease = Math.max(MIN_EASE, s.ease - 0.2);
    s.ivl = clampIvl(s.ivl * 0.2); s.status = "relearning"; s.step = 0; s.due = now + RELEARN_STEPS[0] * MIN;
  } else if (rating === 2) {
    s.ease = Math.max(MIN_EASE, s.ease - 0.15);
    s.ivl = clampIvl(Math.max(s.ivl + 1, (s.ivl + overdue / 4) * 1.2)); s.due = dueInDays(s.ivl, now);
  } else if (rating === 3) {
    s.ivl = clampIvl(Math.max(s.ivl + 1, (s.ivl + overdue / 2) * s.ease)); s.due = dueInDays(s.ivl, now);
  } else {
    s.ease += 0.15;
    s.ivl = clampIvl(Math.max(s.ivl + 2, (s.ivl + overdue) * s.ease * 1.3)); s.due = dueInDays(s.ivl, now);
  }
  return s;
}

export function formatInterval(ms) {
  if (ms < 60 * MIN) return `${Math.max(1, Math.round(ms / MIN))}分钟`;
  if (ms < DAY) return `${Math.round(ms / (60 * MIN))}小时`;
  const d = Math.round(ms / DAY);
  if (d < 31) return `${d}天`;
  if (d < 365) return `${(d / 30).toFixed(d < 300 ? 1 : 0).replace(/\.0$/, "")}个月`;
  return `${(d / 365).toFixed(1).replace(/\.0$/, "")}年`;
}

// Card maturity buckets used in stats.
export function bucket(state) {
  if (!state || state.status === "new") return "new";
  if (state.status !== "review") return "learning";
  return state.ivl >= 21 ? "mature" : "young";
}
