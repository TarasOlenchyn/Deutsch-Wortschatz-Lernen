// Tags (session 8): the taxonomy (tags + tag_parents, readable by everyone) and the topic
// assignments learners see (vocab_tag_map(): only status auto/verified, active words).
// Part of speech and gender are not stored per word: they are derived from vocabulary.pos /
// vocabulary.article through tags.rule_value, exactly like the view public.vocab_tags.
// Cached in localStorage so the Vocabulary filter works offline; refreshed in the background
// at most every 30 minutes (or on demand after an admin change).
import { supabase } from '../core/supabase.js';
import { getLang } from '../core/i18n.js';

const LS_KEY = 'dwl.tags.v1';
const MAX_AGE = 30 * 60 * 1000;
export const GROUPS = ['pos', 'gender', 'topic', 'grammar'];

let data = null;            // { tags: [...], parents: [[tag, parent]…], map: {tagId: [vocabIds]}, at }
let index = null;           // derived lookups
let loadP = null;
const listeners = new Set();

function readCache() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (e) { return null; }
}
function writeCache(d) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(d)); } catch (e) { /* quota: keep in memory only */ }
}

function build(d) {
  const byId = new Map(d.tags.map(t => [t.id, t]));
  const children = new Map();          // parent id → child ids (parent_id and tag_parents)
  const addChild = (p, c) => { if (!children.has(p)) children.set(p, []); if (!children.get(p).includes(c)) children.get(p).push(c); };
  for (const t of d.tags) if (t.parent_id) addChild(t.parent_id, t.id);
  for (const [c, p] of d.parents) addChild(p, c);
  const wordTags = new Map();          // vocab id → Set(tag ids), stored assignments only
  for (const [tid, ids] of Object.entries(d.map)) {
    for (const v of ids) {
      if (!wordTags.has(v)) wordTags.set(v, new Set());
      wordTags.get(v).add(+tid);
    }
  }
  const posTag = new Map(), genderTag = new Map();
  for (const t of d.tags) {
    if (t.type === 'pos') posTag.set(t.rule_value, t);
    if (t.type === 'gender') genderTag.set(t.rule_value, t);
  }
  index = { byId, children, wordTags, posTag, genderTag };
}

async function fetchRemote() {
  const [tg, tp, mp] = await Promise.all([
    supabase.from('tags').select('id, slug, type, name_de, name_uk, name_en, parent_id, rule_value, sort_order').order('sort_order').order('slug'),
    supabase.from('tag_parents').select('tag_id, parent_id'),
    supabase.rpc('vocab_tag_map'),
  ]);
  const err = tg.error || tp.error || mp.error;
  if (err) throw err;
  const map = {};
  for (const r of mp.data || []) map[r.tag_id] = r.vocab_ids || [];
  return { tags: tg.data || [], parents: (tp.data || []).map(r => [r.tag_id, r.parent_id]), map, at: Date.now() };
}

/** Fetch now (after admin changes, or when the cache is old). Resolves to true on success. */
export async function refresh() {
  try {
    const d = await fetchRemote();
    data = d; build(d); writeCache(d);
    listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
    return true;
  } catch (e) {
    console.warn('tags: refresh failed', e);
    return false;
  }
}

/** Load the cache (fast), refresh in the background when it is old. Never throws. */
export function load() {
  if (!loadP) {
    loadP = (async () => {
      const c = readCache();
      if (c && Array.isArray(c.tags)) {
        data = c; build(c);
        if (Date.now() - (c.at || 0) > MAX_AGE) refresh();
      } else {
        await refresh();
        if (!data) { data = { tags: [], parents: [], map: {}, at: 0 }; build(data); }
      }
      return data;
    })();
  }
  return loadP;
}

export function ready() { return !!index; }
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function all() { return data ? data.tags : []; }
export function get(id) { return index ? index.byId.get(+id) || null : null; }
export function bySlug(slug) { return all().find(t => t.slug === slug) || null; }

/** Name in the interface language (uk/en), else German. */
export function name(t) {
  if (!t) return '';
  return (getLang() === 'en' ? t.name_en : t.name_uk) || t.name_de || t.slug;
}

/** Filter group of a tag: subtopics belong to the topic group. */
export function group(t) { return t.type === 'subtopic' ? 'topic' : t.type; }

/** Topics with their subtopics (a subtopic with an extra parent appears under both). */
export function tree() {
  if (!index) return [];
  const sort = (a, b) => (a.sort_order - b.sort_order) || name(a).localeCompare(name(b));
  return all().filter(t => t.type === 'topic').sort(sort).map(t => ({
    tag: t,
    children: (index.children.get(t.id) || []).map(id => index.byId.get(id)).filter(Boolean).sort(sort),
  }));
}

/** ids plus all their subtopics (recursive), as a Set. */
export function descendants(ids) {
  const out = new Set();
  const stack = [...ids].map(Number);
  while (stack.length) {
    const id = stack.pop();
    if (out.has(id)) continue;
    out.add(id);
    for (const c of (index && index.children.get(id)) || []) stack.push(c);
  }
  return out;
}

/** Tags of a word: derived POS + gender first, then stored topic/grammar tags. */
export function forWord(w) {
  if (!index || !w) return [];
  const out = [];
  const p = index.posTag.get(w.pos); if (p) out.push(p);
  const g = index.genderTag.get(w.article); if (g) out.push(g);
  const sort = (a, b) => (a.type === b.type ? 0 : a.type === 'grammar' ? 1 : -1) || a.sort_order - b.sort_order;
  const own = [...(index.wordTags.get(w.id) || [])].map(id => index.byId.get(id)).filter(Boolean).sort(sort);
  return out.concat(own);
}

/**
 * Compile selected tag ids into a predicate over words, with the same rules as
 * public.get_daily_queue(): AND across groups (pos, gender, topic, grammar), OR inside a
 * group; a topic also matches its subtopics. Unknown ids are ignored. null = no filter.
 */
export function matcher(ids) {
  if (!index || !ids || !ids.length) return null;
  const sel = { pos: new Set(), gender: new Set(), topic: new Set(), grammar: new Set() };
  for (const id of ids) {
    const t = index.byId.get(+id);
    if (!t) continue;
    if (t.type === 'pos' || t.type === 'gender') sel[t.type].add(t.rule_value);
    else for (const d of descendants([t.id])) sel[group(t)].add(d);
  }
  const has = (w, set) => { const own = index.wordTags.get(w.id); if (!own) return false; for (const x of own) if (set.has(x)) return true; return false; };
  if (!sel.pos.size && !sel.gender.size && !sel.topic.size && !sel.grammar.size) return null;
  return w => (!sel.pos.size || sel.pos.has(w.pos)) &&
    (!sel.gender.size || sel.gender.has(w.article)) &&
    (!sel.topic.size || has(w, sel.topic)) &&
    (!sel.grammar.size || has(w, sel.grammar));
}

/** Number of words per tag id, a topic counting the words of its subtopics too (each word once). */
export function counts(words) {
  const n = new Map();
  if (!index) return n;
  const ids = new Set(words.map(w => w.id));
  for (const t of data.tags) {
    if (t.type === 'pos' || t.type === 'gender') continue;
    const seen = new Set();
    for (const d of descendants([t.id])) for (const v of data.map[d] || []) if (ids.has(v)) seen.add(v);
    n.set(t.id, seen.size);
  }
  return n;
}
