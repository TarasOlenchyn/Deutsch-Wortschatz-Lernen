// Card <-> JSON conversion and the Leitner → FSRS mapping (ARCHITECTURE §2.6).
// Pure functions, no imports: used by the browser (anonymous mode conversion) and by
// the Edge Function import-local-progress, so both apply exactly the same mapping.

export const CUSTOM_ID_BASE = 1000000;          // local custom words use ids above this
export const DEFAULT_INTERVALS = [0, 1, 3, 7, 14, 30];
const DAY_MS = 86400000;

/** Stored row / JSON card (ISO strings) → ts-fsrs Card (Date objects). */
export function cardFromRow(r) {
  const c = {
    due: new Date(r.due),
    stability: Number(r.stability),
    difficulty: Number(r.difficulty),
    elapsed_days: r.elapsed_days | 0,
    scheduled_days: r.scheduled_days | 0,
    learning_steps: r.learning_steps | 0,
    reps: r.reps | 0,
    lapses: r.lapses | 0,
    state: r.state | 0,
  };
  if (r.last_review) c.last_review = new Date(r.last_review);
  return c;
}

/** ts-fsrs Card → JSON (ISO strings), the shape apply_review()/apply_migration() expect. */
export function cardToJson(c) {
  const iso = d => (d instanceof Date ? d : new Date(d)).toISOString();
  return {
    due: iso(c.due),
    stability: c.stability,
    difficulty: c.difficulty,
    elapsed_days: c.elapsed_days | 0,
    scheduled_days: c.scheduled_days | 0,
    learning_steps: c.learning_steps | 0,
    reps: c.reps | 0,
    lapses: c.lapses | 0,
    state: c.state | 0,
    last_review: c.last_review ? iso(c.last_review) : null,
  };
}

// ---- Time zones (no library: Intl only) -------------------------------------------

/** Offset of time zone tz from UTC at instant ms, in ms (e.g. +3600000 for CET). */
export function tzOffsetMs(ms, tz) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p = {};
  for (const part of dtf.formatToParts(new Date(ms))) p[part.type] = part.value;
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** 'YYYY-MM-DD' local wall-clock time hh:mm in tz → Date (DST-safe). */
export function zonedTime(dateStr, hh, mm, tz) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off = tzOffsetMs(guess, tz);
  let t = guess - off;
  const off2 = tzOffsetMs(t, tz);
  if (off2 !== off) t = guess - off2;
  return new Date(t);
}

/** Local calendar date of instant `at` in tz, as 'YYYY-MM-DD'. */
export function localDate(at, tz) {
  const dtf = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  return dtf.format(at instanceof Date ? at : new Date(at));
}

export function addDaysStr(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Start and end (exclusive) of the local day containing `at`, in tz. */
export function dayRange(at, tz) {
  const ds = localDate(at, tz);
  return { date: ds, start: zonedTime(ds, 0, 0, tz), end: zonedTime(addDaysStr(ds, 1), 0, 0, tz) };
}

export function validTz(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; }
}

// ---- Leitner → FSRS (ARCHITECTURE §2.6) --------------------------------------------
// Old dwl.progress entry { s: stage 0–5, d: 'YYYY-MM-DD' last rating, f: errors, first }.
// I = intervals[s] (days), last_review = d 12:00 in the user's time zone, due = last_review + I.
//   stage 0 / missing → not imported
//   stage 1–2 → Learning (1), stability max(I, 1)
//   stage 3–5 → Review (2),   stability I (at least 1 if the user had set 0)
//   difficulty min(10, 5 + 0.5·f), reps s, lapses f

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function leitnerToCard(entry, intervals, tz) {
  if (!entry || typeof entry !== 'object') return null;
  const s = Number(entry.s);
  if (!Number.isInteger(s) || s < 1 || s > 5) return null;
  if (typeof entry.d !== 'string' || !DATE_RE.test(entry.d)) return null;
  let I = Array.isArray(intervals) ? Number(intervals[s]) : NaN;
  if (!Number.isFinite(I) || I < 0) I = DEFAULT_INTERVALS[s];
  I = Math.min(Math.round(I), 36500);
  const f = Math.max(0, Math.min(1000, Math.floor(Number(entry.f) || 0)));
  const last = zonedTime(entry.d, 12, 0, tz);
  if (Number.isNaN(last.getTime())) return null;
  const first = typeof entry.first === 'string' && DATE_RE.test(entry.first) && entry.first <= entry.d
    ? zonedTime(entry.first, 12, 0, tz) : last;
  return {
    due: new Date(last.getTime() + I * DAY_MS).toISOString(),
    stability: Math.max(I, 1),
    difficulty: Math.min(10, 5 + 0.5 * f),
    elapsed_days: 0,
    scheduled_days: I,
    learning_steps: 0,
    reps: s,
    lapses: f,
    state: s <= 2 ? 1 : 2,
    last_review: last.toISOString(),
    first_reviewed_at: first.toISOString(),
  };
}

/** All importable Leitner cards of dwl.progress (shared vocabulary ids only). */
export function leitnerCards(progress, intervals, tz) {
  const out = new Map();
  if (!progress || typeof progress !== 'object') return out;
  for (const [k, e] of Object.entries(progress)) {
    const id = Number(k);
    if (!Number.isInteger(id) || id < 1 || id > CUSTOM_ID_BASE) continue;
    const c = leitnerToCard(e, intervals, tz);
    if (c) out.set(id, c);
  }
  return out;
}
