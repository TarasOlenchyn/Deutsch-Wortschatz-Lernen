// "Мої добірки" (session 12): named word lists of the signed-in user (tables user_lists and
// user_list_items, owner-only RLS; migration 20261219150000_user_lists.sql). Anonymous
// users have no lists. When the tables are not in the database yet, available() is false
// and the UI hides the feature instead of showing errors.
import { supabase } from '../core/supabase.js';
import { getState, onAuthChange } from '../core/auth.js';

export const MAX_LISTS = 50;
export const MAX_ITEMS = 2000;

let lists = [];             // [{ id, name, created_at, items: Set(vocab ids) }]
let loadedFor = null;       // user id the lists belong to
let missing = false;        // tables not migrated
let loadP = null;
const listeners = new Set();

export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }

onAuthChange(({ userChanged }) => { if (userChanged) { lists = []; loadedFor = null; loadP = null; emit(); } });

function uid() { const s = getState(); return s.session && s.user ? s.user.id : null; }
const isMissing = e => !!e && (e.code === 'PGRST205' || e.code === '42P01');

/** Signed in and the tables exist (known after load()). */
export function available() { return !!uid() && !missing; }

export function load() {
  const me = uid();
  if (!me) return Promise.resolve([]);
  if (loadedFor === me && loadP) return loadP;
  loadedFor = me;
  loadP = (async () => {
    const [l, i] = await Promise.all([
      supabase.from('user_lists').select('id, name, created_at').order('created_at'),
      fetchItems(),
    ]);
    if (isMissing(l.error) || isMissing(i.error)) { missing = true; lists = []; emit(); return lists; }
    if (l.error) throw l.error;
    if (i.error) throw i.error;
    if (loadedFor !== me) return lists;
    const by = new Map(l.data.map(x => [x.id, { ...x, items: new Set() }]));
    for (const r of i.data) { const x = by.get(r.list_id); if (x) x.items.add(r.vocab_id); }
    lists = [...by.values()];
    missing = false;
    emit();
    return lists;
  })().catch(e => { loadP = null; throw e; });
  return loadP;
}

/** All own items in pages of 1000 (RLS returns only the own lists' rows). */
async function fetchItems() {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const r = await supabase.from('user_list_items').select('list_id, vocab_id').order('list_id').order('vocab_id').range(from, from + 999);
    if (r.error) return r;
    out.push(...r.data);
    if (r.data.length < 1000) break;
  }
  return { data: out, error: null };
}

export function all() { return lists; }
export function get(id) { return lists.find(l => l.id === +id) || null; }
export function listsOf(vocabId) { return lists.filter(l => l.items.has(+vocabId)); }

export async function create(name, vocabIds = []) {
  const { data, error } = await supabase.from('user_lists').insert({ name: name.trim() }).select('id, name, created_at').single();
  if (error) throw error;
  const l = { ...data, items: new Set() };
  lists.push(l);
  if (vocabIds.length) await add(l.id, vocabIds);
  emit();
  return l;
}

export async function rename(id, name) {
  const { error } = await supabase.from('user_lists').update({ name: name.trim() }).eq('id', id);
  if (error) throw error;
  const l = get(id); if (l) l.name = name.trim();
  emit();
}

export async function remove(id) {
  const { error } = await supabase.from('user_lists').delete().eq('id', id);
  if (error) throw error;
  lists = lists.filter(l => l.id !== +id);
  emit();
}

/** Add words (duplicates are ignored); returns how many were new. */
export async function add(id, vocabIds) {
  const l = get(id);
  if (!l) return 0;
  const fresh = [...new Set(vocabIds.map(Number))].filter(v => !l.items.has(v)).slice(0, MAX_ITEMS - l.items.size);
  for (let i = 0; i < fresh.length; i += 500) {
    const rows = fresh.slice(i, i + 500).map(v => ({ list_id: l.id, vocab_id: v }));
    const { error } = await supabase.from('user_list_items').upsert(rows, { onConflict: 'list_id,vocab_id', ignoreDuplicates: true });
    if (error) throw error;
    rows.forEach(r => l.items.add(r.vocab_id));
  }
  emit();
  return fresh.length;
}

export async function removeItem(id, vocabId) {
  const { error } = await supabase.from('user_list_items').delete().eq('list_id', id).eq('vocab_id', vocabId);
  if (error) throw error;
  const l = get(id); if (l) l.items.delete(+vocabId);
  emit();
}
