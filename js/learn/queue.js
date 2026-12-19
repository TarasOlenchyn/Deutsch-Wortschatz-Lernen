// Daily queue ordering in the browser: anonymous mode, and the offline fallback for
// signed-in users. Mirrors public.get_daily_queue() (supabase/migrations/…_progress_rpc.sql):
//   1. reviews (state 2) due before the end of the local day, most overdue first
//      (kind 'overdue' if due before today, else 'due');
//   2. learning / relearning cards due within 20 minutes ('learning');
//   3. new words ('new'), up to newLimit minus the new cards introduced today: taken from the
//      next max(3 × that number, 30) unseen words by frequency rank, in a pseudo-random order
//      that depends on the seed (user + day), so the start is not always «der, die, das».
//      The server hashes with md5, this fallback with FNV-1a: same rule, different picks.
// mixQueue() then spreads the new cards between the reviews.
// Pure functions, no imports (tests/queue.test.js).

export const LEARN_AHEAD_MS = 20 * 60 * 1000;

const ms = v => (v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v));

/**
 * @param {object} o
 * @param {Iterable<object>} o.cards  cards with vocab_id, state, due, first_reviewed_at, source
 * @param {Array<{id:number, freq_rank:number|null}>} o.words  active words of the corpus
 * @param {number|Date} o.now
 * @param {number|Date} o.dayStart  start of the local day
 * @param {number|Date} o.dayEnd    end of the local day (exclusive)
 * @param {number} o.newLimit
 * @param {number} [o.limit=100]
 * @param {string} [o.seed='']  e.g. user id + local date; same seed → same order
 * @param {boolean} [o.more=false]  next portion: up to newLimit new words even after today's limit
 * @returns {Array<{vocab_id:number, kind:string, due:string|null, state:number}>}
 */
export function buildQueue({ cards, words, now, dayStart, dayEnd, newLimit, limit = 100, seed = '', more = false }) {
  const tNow = ms(now), tStart = ms(dayStart), tEnd = ms(dayEnd);
  const inCorpus = new Set(words.map(w => w.id));
  const seen = new Set();
  const reviews = [], learning = [];
  let newToday = 0;
  for (const c of cards) {
    seen.add(c.vocab_id);
    if (c.source !== 'migration' && c.first_reviewed_at && ms(c.first_reviewed_at) >= tStart) newToday++;
    if (!inCorpus.has(c.vocab_id)) continue;
    const due = ms(c.due);
    if (c.state === 2 && due < tEnd) reviews.push({ vocab_id: c.vocab_id, kind: due < tStart ? 'overdue' : 'due', due, state: 2 });
    else if ((c.state === 1 || c.state === 3) && due <= tNow + LEARN_AHEAD_MS) learning.push({ vocab_id: c.vocab_id, kind: 'learning', due, state: c.state });
  }
  const byDue = (a, b) => a.due - b.due || a.vocab_id - b.vocab_id;
  reviews.sort(byDue);
  learning.sort(byDue);

  // Session 11b: «Вчити» never stops — with `more` the next portion of newLimit new words.
  const newLeft = more ? Math.max(0, newLimit | 0) : Math.max(0, (newLimit | 0) - newToday);
  const fresh = newLeft ? pickNew(words.filter(w => !seen.has(w.id)), newLeft, seed)
    .map(w => ({ vocab_id: w.id, kind: 'new', due: null, state: 0 })) : [];

  const iso = x => ({ ...x, due: x.due == null ? null : new Date(x.due).toISOString() });
  return [...reviews, ...learning].map(iso).concat(fresh).slice(0, Math.max(1, limit));
}

/** n words from the next max(3n, 30) by rank, ordered by hash(seed + id). */
export function pickNew(unseen, n, seed = '') {
  const win = unseen.sort(byRank).slice(0, Math.max(n * 3, 30));
  const h = new Map(win.map(w => [w.id, fnv(`${seed}:${w.id}`)]));
  return win.sort((a, b) => h.get(a.id) - h.get(b.id) || a.id - b.id).slice(0, n);
}

function fnv(str) {
  let x = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 0x01000193); }
  return x >>> 0;
}

/**
 * Session order: learning cards first (they are due within minutes), then reviews with the
 * new cards spread evenly between them (instead of all new words at the end).
 * Input and output: [{ vocab_id, kind, … }].
 */
export function mixQueue(q) {
  const learning = q.filter(x => x.kind === 'learning');
  const rev = q.filter(x => x.kind === 'overdue' || x.kind === 'due');
  const fresh = q.filter(x => x.kind === 'new');
  const other = q.filter(x => !['learning', 'overdue', 'due', 'new'].includes(x.kind));
  const out = [...learning];
  if (!fresh.length) return out.concat(rev, other);
  const step = (rev.length + 1) / fresh.length;
  let r = 0;
  fresh.forEach((f, i) => {
    const until = Math.min(rev.length, Math.floor(step * i));
    while (r < until) out.push(rev[r++]);
    out.push(f);
  });
  return out.concat(rev.slice(r), other);
}

export function byRank(a, b) {
  const ra = a.freq_rank == null ? Infinity : a.freq_rank;
  const rb = b.freq_rank == null ? Infinity : b.freq_rank;
  return ra - rb || a.id - b.id;
}

/** Counts for the home page (same rules as the queue, without the limit). */
export function queueCounts({ cards, words, now, dayStart, dayEnd, newLimit }) {
  const tNow = ms(now), tStart = ms(dayStart), tEnd = ms(dayEnd);
  const inCorpus = new Set(words.map(w => w.id));
  const out = { overdue: 0, due: 0, learning: 0, learningNow: 0, review: 0, learned: 0, studied: 0, newToday: 0, newLeft: 0, unstudied: 0 };
  let studiedInCorpus = 0;
  for (const c of cards) {
    if (c.source !== 'migration' && c.first_reviewed_at && ms(c.first_reviewed_at) >= tStart) out.newToday++;
    if (!inCorpus.has(c.vocab_id)) continue;
    studiedInCorpus++;
    const due = ms(c.due);
    if (c.state === 2) {
      out.review++;
      if (c.stability >= 21) out.learned++;
      if (due < tStart) out.overdue++;
      else if (due < tEnd) out.due++;
    } else if (c.state === 1 || c.state === 3) {
      out.learning++;
      if (due <= tNow + LEARN_AHEAD_MS) out.learningNow++;
    }
  }
  out.studied = studiedInCorpus;
  out.unstudied = Math.max(0, words.length - studiedInCorpus);
  out.newLeft = Math.min(out.unstudied, Math.max(0, (newLimit | 0) - out.newToday));
  return out;
}
