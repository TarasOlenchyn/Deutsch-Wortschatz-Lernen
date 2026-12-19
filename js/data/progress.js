// Learning progress adapter (ARCHITECTURE §2.3–2.5).
//   local  (not signed in): ts-fsrs in the browser, cards + review log in IndexedDB.
//   remote (signed in):     the server is the source of truth. Ratings go into the
//          IndexedDB queue with a client_review_id and are sent to the Edge Function
//          submit-review in batches (≤ 100); the UI never waits. The user's server cards
//          are cached in IndexedDB for offline starts; pending ratings are shown on top
//          of them with the same ts-fsrs parameters until the server confirms.
// The browser never writes progress tables directly (RLS forbids it anyway).
import * as db from '../core/db.js';
import { supabase } from '../core/supabase.js';
import { getState, onAuthChange } from '../core/auth.js';
import * as vocab from './vocab.js';
import * as tags from './tags.js';
import { buildQueue, queueCounts } from '../learn/queue.js';
import { dayRange, localDate } from '../../supabase/functions/_shared/cards.js';
import { readSettings } from '../core/settings.js';
import { convertLeitnerLocal } from './migrate.js';

const COLS = 'vocab_id, due, stability, difficulty, elapsed_days, scheduled_days, learning_steps, reps, lapses, state, last_review, first_reviewed_at, learned_at, source';
const BATCH = 100;

let mode = 'local';
let uid = null;
let loadP = null;
const server = new Map();   // remote: confirmed server cards
const cards = new Map();    // what the UI shows: server/local cards + pending overlay
let pending = [];           // remote: queued ratings of this user, in order
let sync = { status: 'idle', error: null, at: null };
let todayRemote = null;     // { date, reviews, again, new_cards } from daily_activity
const listeners = new Set();
let fsrsP = null;
let seq = 0;

const fsrs = () => (fsrsP || (fsrsP = import('../learn/fsrs.js').catch(e => { fsrsP = null; throw e; })));

function emit() { listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function getMode() { return mode; }
export function userId() { return uid; }
export function syncInfo() { return { ...sync, pending: pending.length }; }
function setSync(status, error = null) {
  const changed = sync.status !== status || sync.error !== error;
  sync = { status, error, at: status === 'idle' ? new Date().toISOString() : sync.at };
  if (changed) emit();
}

// ---- Settings that depend on the mode ------------------------------------------------

function profile() { return mode === 'remote' ? getState().profile : null; }
export function tz() {
  const p = profile();
  return (p && p.tz) || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin';
}
export function newLimit() {
  const p = profile();
  if (p) return p.daily_new_limit;
  const n = Number(readSettings().newPerDay);
  return Number.isFinite(n) ? Math.min(50, Math.max(5, Math.round(n))) : 10;
}
export function dailyGoal() {
  const p = profile();
  if (p) return p.daily_goal;
  const n = Number(readSettings().dailyGoal);
  return Number.isFinite(n) ? Math.min(500, Math.max(5, Math.round(n))) : 20;
}
/**
 * Rank-based corpus size, null = all words. Session 11b: the corpus choice is gone from the
 * interface («Усі слова» for everyone, migration 20261219180300 clears profiles.corpus_size);
 * a value still stored in an old profile or device setting is ignored.
 */
export function corpusSize() { return null; }
export function today(now = new Date()) { return dayRange(now, tz()); }

let corpusCache = { key: '', list: [] };
/** Active words inside the corpus (freq_rank <= N; all words when N is null). */
export function corpusWords() {
  const n = corpusSize();
  const key = n + ':' + vocab.size() + ':' + (vocab.lastSync() || '');
  if (corpusCache.key !== key) {
    corpusCache = { key, list: vocab.list().filter(w => n == null || (w.freq_rank != null && w.freq_rank <= n)) };
  }
  return corpusCache.list;
}

// ---- Loading ----------------------------------------------------------------------------

/** Load progress for the current auth state (re-runs when the user changes). */
export function ensure() {
  if (!loadP) loadP = load().catch(e => { console.error('progress: load failed', e); loadP = null; throw e; });
  return loadP;
}

onAuthChange(({ userChanged }) => { if (userChanged) { loadP = null; ensure().catch(() => {}); } });

async function load() {
  const st = getState();
  server.clear(); cards.clear(); pending = []; todayRemote = null;
  if (st.session && st.user) {
    mode = 'remote'; uid = st.user.id;
    for (const r of await db.getAll('remote', 'by_user', uid)) { const c = clean(r); server.set(c.vocab_id, c); cards.set(c.vocab_id, c); }
    pending = (await db.getAll('queue', 'by_user', uid)).sort((a, b) => a.seq - b.seq);
    await overlay(new Set(pending.map(p => p.vocab_id)));
    emit();
    refreshRemote().then(() => flush()).catch(e => console.warn('progress: refresh failed', e));
  } else {
    mode = 'local'; uid = null;
    try { await convertLeitnerLocal(); } catch (e) { console.warn('progress: Leitner conversion skipped', e); }
    for (const c of await db.getAll('cards')) cards.set(c.vocab_id, c);
    emit();
  }
}

function clean(r) {
  const c = {};
  for (const k of COLS.split(', ')) c[k] = r[k] ?? null;
  return c;
}

/** Re-read all own cards from the server (keyset pages of 1000) and refresh the cache. */
export async function refreshRemote() {
  if (mode !== 'remote' || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  const user = uid;
  const rows = [];
  let after = 0;
  for (;;) {
    const { data, error } = await supabase.from('user_word_progress').select(COLS)
      .eq('user_id', user).gt('vocab_id', after).order('vocab_id').limit(1000);
    if (error) { setSync('error', error.code === 'PGRST205' || error.code === '42P01' ? 'not_migrated' : (error.message || 'load')); return; }
    rows.push(...data);
    if (data.length < 1000) break;
    after = data[data.length - 1].vocab_id;
  }
  if (user !== uid) return;
  server.clear(); cards.clear();
  for (const r of rows) { const c = clean(r); server.set(c.vocab_id, c); cards.set(c.vocab_id, c); }
  await db.clearUser('remote', user);
  await db.putMany('remote', rows.map(r => ({ ...clean(r), user_id: user })));
  await overlay(new Set(pending.map(p => p.vocab_id)));
  await loadTodayRemote();
  emit();
}

/** Show pending ratings on top of the server cards (same ts-fsrs, so the UI is current). */
async function overlay(ids) {
  if (!ids.size) return;
  let F;
  try { F = await fsrs(); } catch (e) { return; } // ts-fsrs not loadable offline: show server state
  for (const id of ids) {
    let c = server.get(id) || null;
    if (c) cards.set(id, c); else cards.delete(id);
    for (const p of pending) {
      if (p.vocab_id !== id) continue;
      const nc = F.next(c, new Date(p.reviewed_at), p.rating);
      c = { ...nc, vocab_id: id, source: c ? c.source : 'review', learned_at: (c && c.learned_at) || (F.isLearned(nc) ? p.reviewed_at : null), _pending: true };
      cards.set(id, c);
    }
  }
}

// ---- Reading ------------------------------------------------------------------------------

export function card(id) { return cards.get(+id) || null; }
export function allCards() { return cards; }

/** 'new' | 'learning' | 'review' | 'learned' */
export function status(id) {
  const c = cards.get(+id);
  if (!c || c.state === 0) return 'new';
  if (c.state === 1 || c.state === 3) return 'learning';
  return c.stability >= 21 ? 'learned' : 'review';
}

export function counts(now = new Date()) {
  const d = today(now);
  return queueCounts({ cards: cards.values(), words: corpusWords(), now, dayStart: d.start, dayEnd: d.end, newLimit: newLimit() });
}

/** Today's graded reviews: { reviews, again, newCards, goal }. */
export async function todayActivity() {
  const d = today();
  if (mode === 'local') {
    const log = await db.getAll('log');
    const t = log.filter(e => e.local_date === d.date);
    return { reviews: t.length, again: t.filter(e => e.rating === 1).length, newCards: t.filter(e => e.state_before === 0).length, goal: dailyGoal() };
  }
  if (!todayRemote || todayRemote.date !== d.date) await loadTodayRemote();
  const p = pending.filter(e => e.local_date === d.date);
  const base = todayRemote && todayRemote.date === d.date ? todayRemote : { reviews: 0, again: 0, new_cards: 0 };
  return {
    reviews: base.reviews + p.length,
    again: base.again + p.filter(e => e.rating === 1).length,
    newCards: base.new_cards + p.filter(e => e.new_card).length,
    goal: dailyGoal(),
  };
}

async function loadTodayRemote() {
  if (mode !== 'remote' || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  const d = today();
  const { data, error } = await supabase.from('daily_activity').select('local_date, reviews, again, new_cards')
    .eq('user_id', uid).eq('local_date', d.date).maybeSingle();
  if (!error) todayRemote = { date: d.date, reviews: data ? data.reviews : 0, again: data ? data.again : 0, new_cards: data ? data.new_cards : 0 };
}

/** Random id of this browser, for the local new-word order of anonymous users. */
function deviceSeed() {
  try {
    let v = localStorage.getItem('dwl.seed');
    if (!v) { v = Math.random().toString(36).slice(2, 10); localStorage.setItem('dwl.seed', v); }
    return v;
  } catch { return 'local'; }
}

/**
 * Today's queue as [{ vocab_id, kind }]. Signed in and online with nothing pending:
 * the get_daily_queue RPC; otherwise the same ordering computed locally.
 * list: a user list from js/data/lists.js ({ id, items }) → get_list_queue.
 */
export async function dailyQueue({ limit = 100, tagIds = null, list = null, more = false } = {}) {
  await ensure();
  const ids = tagIds && tagIds.length ? tagIds.map(Number).filter(Number.isInteger) : null;
  if (mode === 'remote' && navigator.onLine !== false) {
    await flush().catch(() => {});
    if (!pending.length) {
      const args = { p_limit: limit };
      if (ids) args.p_tag_ids = ids;
      if (list) args.p_list_id = list.id;
      if (more) args.p_more = true;
      const { data, error } = await supabase.rpc(list ? 'get_list_queue' : 'get_daily_queue', args);
      if (!error && Array.isArray(data)) return data.filter(r => vocab.get(r.vocab_id));
      console.warn('progress: get_daily_queue failed, using the local order', error);
    }
  }
  // Local order, same rules: a tag filter narrows the words; buildQueue then skips the cards
  // of other words but still counts every new card of today against the daily limit.
  // A user list (session 12): its own words, whatever the corpus setting.
  let words = list ? [...list.items].map(id => vocab.get(id)).filter(Boolean) : corpusWords();
  if (ids) {
    await tags.load();
    const m = tags.matcher(ids);
    if (m) words = words.filter(m);
  }
  const d = today();
  return buildQueue({ cards: cards.values(), words, now: Date.now(), dayStart: d.start, dayEnd: d.end, newLimit: newLimit(), limit,
    seed: `${uid || deviceSeed()}:${d.date}`, more });
}

// ---- Rating ----------------------------------------------------------------------------------

function uuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Interval previews for the rating buttons: { 1: Date, 2: Date, 3: Date, 4: Date }. */
export async function preview(id, at = new Date()) {
  const F = await fsrs();
  return F.preview(card(id), at);
}

/**
 * Grade a word (Active Recall only; practice modes never call this).
 * meta: { typed_answer, was_correct, answer_mode: 'typed' | 'voice' | 'none' }
 */
export async function rate(vocabId, rating, meta = {}) {
  vocabId = +vocabId;
  const F = await fsrs();
  const at = new Date();
  const base = cards.get(vocabId) || null;
  const nc = F.next(base, at, rating);
  const rec = { ...nc, vocab_id: vocabId, source: base ? base.source : 'review',
    learned_at: (base && base.learned_at) || (F.isLearned(nc) ? at.toISOString() : null) };
  const day = localDate(at, tz());
  const answer = typeof meta.typed_answer === 'string' && meta.typed_answer.trim() ? meta.typed_answer.trim().slice(0, 200) : null;
  if (mode === 'local') {
    await db.put('cards', rec, vocabId);
    await db.putMany('log', [{ vocab_id: vocabId, rating, reviewed_at: at.toISOString(), local_date: day,
      state_before: base ? base.state : 0, state_after: nc.state, due_after: nc.due,
      typed_answer: answer, was_correct: meta.was_correct ?? null, answer_mode: meta.answer_mode || 'none' }]);
    cards.set(vocabId, rec);
  } else {
    const item = { client_review_id: uuid(), user_id: uid, vocab_id: vocabId, rating, reviewed_at: at.toISOString(),
      typed_answer: answer, was_correct: meta.was_correct ?? null, answer_mode: meta.answer_mode || 'none',
      seq: Date.now() * 1000 + (seq++ % 1000), local_date: day, new_card: !base };
    await db.put('queue', item);
    pending.push(item);
    cards.set(vocabId, { ...rec, _pending: true });
    scheduleFlush(0);
  }
  emit();
  return rec;
}

// ---- Sending the queue ------------------------------------------------------------------------

let flushing = null;
let timer = null;
let backoff = 0;

function scheduleFlush(ms) {
  clearTimeout(timer);
  timer = setTimeout(() => { flush().catch(() => {}); }, ms);
}

export function flush() {
  if (!flushing) flushing = doFlush().finally(() => { flushing = null; });
  return flushing;
}

const wire = p => ({ client_review_id: p.client_review_id, vocab_id: p.vocab_id, rating: p.rating, reviewed_at: p.reviewed_at,
  typed_answer: p.typed_answer, was_correct: p.was_correct, answer_mode: p.answer_mode });

async function doFlush() {
  if (mode !== 'remote') return;
  if (!pending.length) { if (sync.status !== 'inactive') setSync('idle'); return; }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { setSync('offline'); return; }
  const user = uid;
  while (pending.length && uid === user) {
    const batch = pending.slice(0, BATCH);
    setSync('syncing');
    let data;
    try {
      const res = await supabase.functions.invoke('submit-review', { body: { reviews: batch.map(wire) } });
      if (res.error) throw res.error;
      data = res.data;
    } catch (e) {
      await flushFailed(e);
      return;
    }
    if (uid !== user) return;
    const done = [];
    const touched = new Set();
    let stop = false;
    for (const r of (data && data.results) || []) {
      const item = batch.find(b => b.client_review_id === r.client_review_id);
      if (!item) continue;
      if (r.status === 'ok' || r.status === 'duplicate' || r.status === 'invalid') {
        if (r.status === 'invalid') console.warn('submit-review rejected a rating', r.reason, item);
        done.push(item);
        touched.add(item.vocab_id);
        if (r.card) { const c = clean(r.card); server.set(c.vocab_id, c); }
      } else { stop = true; if (r.status === 'forbidden') setSync('inactive', 'account_inactive'); break; }
    }
    if (done.length) {
      const ids = new Set(done.map(d => d.client_review_id));
      pending = pending.filter(p => !ids.has(p.client_review_id));
      await db.delMany('queue', [...ids]);
      await db.putMany('remote', [...touched].filter(id => server.has(id)).map(id => ({ ...server.get(id), user_id: user })));
      await overlay(touched);
      todayRemote = null;
      emit();
    }
    if (stop || !done.length) {
      if (sync.status !== 'inactive') { setSync('error', 'retry'); retryLater(); }
      return;
    }
  }
  backoff = 0;
  setSync('idle');
}

async function flushFailed(e) {
  let status = 0, code = '';
  if (e && e.context && typeof e.context.status === 'number') {
    status = e.context.status;
    try { code = (await e.context.clone().json()).error || ''; } catch (x) { /* not JSON */ }
  }
  if (status === 403 && code === 'account_inactive') { setSync('inactive', code); return; }
  if (status === 404) { setSync('error', 'not_deployed'); retryLater(60000); return; }
  if (!status) { setSync('offline', 'network'); retryLater(); return; }
  setSync('error', code || String(status));
  retryLater();
}

function retryLater(min = 5000) {
  backoff = Math.min(60000, Math.max(min, backoff * 2 || min));
  scheduleFlush(backoff);
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { backoff = 0; flush().catch(() => {}); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && pending.length) flush().catch(() => {}); });
}

/** Local data of this device (anonymous mode) for the import dialog. */
export async function localLog() { return db.getAll('log'); }
export async function localCards() { return db.getAll('cards'); }
