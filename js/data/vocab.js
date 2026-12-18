// Vocabulary cache (ADR 0001): IndexedDB → static snapshot → delta sync with Supabase.
// public.vocabulary is the source of truth; data/vocab-snapshot.json is only a cache.
// Loaded as its own module script (and imported by main.js under the same URL), so the
// legacy app gets its words even if the auth shell fails to start. supabase-js is imported
// lazily, only for the delta sync.

export const SNAPSHOT_VERSION = 1; // bump with every new data/vocab-snapshot.json (and sw.js CACHE)
const SNAPSHOT_URL = `data/vocab-snapshot.json?v=${SNAPSHOT_VERSION}`;
export const FIELDS = ['id', 'lemma', 'article', 'plural', 'pos', 'level', 'importance', 'uk', 'en', 'alt_uk', 'alt_en', 'ipa',
  'praeteritum', 'perfekt', 'steigerung', 'rektion', 'example_de', 'example_uk', 'notes',
  'freq_rank', 'freq_class', 'rank_source', 'unverified_fields'];
const FIELDS_SIG = FIELDS.join(',');
const DB_NAME = 'dwl-vocab';
const DB_VERSION = 1;
const PAGE = 1000;
const OVERLAP_MS = 120000;      // re-read the last 2 minutes: rows committed late are not missed
const WAIT_FOR_SYNC_MS = 1500;  // how long load() waits for a small delta before answering

const words = new Map();        // id → word object (column names as in the database)
const listeners = new Set();
let loadPromise = null;
let syncPromise = null;
let meta = { cursor: null, cursorId: 0, fields: FIELDS_SIG, syncedAt: null };
let dbp = null;

// ---- IndexedDB (rows stored as arrays in FIELDS order, key = id) --------------

function openDb() {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    if (!('indexedDB' in self)) { resolve(null); return; }
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { resolve(null); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('vocab')) db.createObjectStore('vocab');
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { console.warn('vocab: IndexedDB unavailable', req.error); resolve(null); };
    req.onblocked = () => resolve(null);
  });
  return dbp;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function idbReadAll() {
  const db = await openDb();
  if (!db) return null;
  const tx = db.transaction(['vocab', 'meta'], 'readonly');
  const rowsReq = tx.objectStore('vocab').getAll();
  const metaReq = tx.objectStore('meta').get('state');
  await done(tx);
  return { rows: rowsReq.result || [], meta: metaReq.result || null };
}

async function idbWrite(puts, deletes, newMeta, clear = false) {
  const db = await openDb();
  if (!db) return;
  const tx = db.transaction(['vocab', 'meta'], 'readwrite');
  const store = tx.objectStore('vocab');
  if (clear) store.clear();
  for (const w of puts) store.put(toArray(w), w.id);
  for (const id of deletes) store.delete(id);
  tx.objectStore('meta').put(newMeta, 'state');
  await done(tx);
}

// ---- Row helpers ----------------------------------------------------------------

function toArray(w) { return FIELDS.map(f => w[f] ?? null); }

export function fold(s) {
  return String(s || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function fromArray(a, fields = FIELDS) {
  const w = {};
  fields.forEach((f, i) => { w[f] = a[i] ?? null; });
  return prep(w);
}

function prep(w) {
  w.alt_uk = Array.isArray(w.alt_uk) ? w.alt_uk : [];
  w.alt_en = Array.isArray(w.alt_en) ? w.alt_en : [];
  w.unverified_fields = Array.isArray(w.unverified_fields) ? w.unverified_fields : [];
  w.uk = w.uk || '';
  Object.defineProperty(w, '_s', {
    value: fold([w.lemma, w.article ? w.article + ' ' + w.lemma : '', w.plural, w.uk, w.en,
      w.alt_uk.join(' '), w.alt_en.join(' ')].join(' | ')),
    enumerable: false, writable: true,
  });
  return w;
}

function emit(changed) {
  listeners.forEach(fn => { try { fn(changed); } catch (e) { console.error(e); } });
  try { window.dispatchEvent(new CustomEvent('dwl:vocab-change', { detail: { changed } })); } catch (e) { /* ignore */ }
}

// ---- Public API -----------------------------------------------------------------------

/** All active words, sorted by id. Resolves once local data is there (and a small delta, if quick). */
export function load() {
  if (!loadPromise) loadPromise = doLoad().catch(e => { loadPromise = null; throw e; });
  return loadPromise;
}

async function doLoad() {
  let local = null;
  try { local = await idbReadAll(); } catch (e) { console.warn('vocab: cache read failed', e); }
  if (local && local.rows.length && local.meta && local.meta.fields === FIELDS_SIG) {
    meta = local.meta;
    for (const a of local.rows) { const w = fromArray(a); words.set(w.id, w); }
  } else {
    const res = await fetch(SNAPSHOT_URL);
    if (!res.ok) throw new Error(`vocab snapshot: HTTP ${res.status}`);
    const snap = await res.json();
    for (const a of snap.rows) { const w = fromArray(a, snap.fields); words.set(w.id, w); }
    meta = { cursor: snap.snapshot_at || null, cursorId: snap.cursor_id || 0, fields: FIELDS_SIG,
      syncedAt: null, snapshot: SNAPSHOT_VERSION };
    idbWrite([...words.values()], [], meta, true).catch(e => console.warn('vocab: cache write failed', e));
  }
  const s = sync();
  // A warm start usually has a tiny delta: wait for it briefly so the first render is current.
  if (meta.cursor) await Promise.race([s.catch(() => {}), new Promise(r => setTimeout(r, WAIT_FOR_SYNC_MS))]);
  return list();
}

export function list() { return [...words.values()].sort((a, b) => a.id - b.id); }
export function get(id) { return words.get(+id) || null; }
export function size() { return words.size; }
export function lastSync() { return meta.syncedAt; }
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Pull rows changed since the last sync (keyset on updated_at, id). Never throws to callers of load(). */
export function sync() {
  if (!syncPromise) syncPromise = doSync().finally(() => { syncPromise = null; });
  return syncPromise;
}

async function doSync() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return [];
  const { supabase } = await import('../core/supabase.js');
  let since = meta.cursor;
  let after = meta.cursorId || 0;
  if (since) {
    const ms = Date.parse(since);
    if (!Number.isNaN(ms)) { since = new Date(ms - OVERLAP_MS).toISOString(); after = 0; }
  }
  const changed = [];
  let failed = false;
  for (;;) {
    const { data, error } = await supabase.rpc('vocab_delta', {
      p_since: since || '-infinity', p_after_id: after, p_limit: PAGE,
    });
    if (error) {
      // Table not migrated yet, offline, …: keep the local copy.
      console.warn('vocab: delta sync failed', error.message || error);
      failed = true;
      break;
    }
    if (!data || !data.length) break;
    const puts = [], dels = [];
    for (const r of data) {
      if (r.status === 'active' && r.data) {
        const w = prep(Object.assign({}, r.data));
        const old = words.get(w.id);
        if (!old || JSON.stringify(toArray(old)) !== JSON.stringify(toArray(w))) { words.set(w.id, w); puts.push(w); changed.push(w.id); }
      } else if (words.has(r.id)) {
        words.delete(r.id); dels.push(r.id); changed.push(r.id);
      }
    }
    const last = data[data.length - 1];
    since = last.updated_at; after = last.id;
    // The stored cursor only moves forward.
    if (!meta.cursor || Date.parse(last.updated_at) >= Date.parse(meta.cursor)) { meta.cursor = last.updated_at; meta.cursorId = last.id; }
    await idbWrite(puts, dels, meta).catch(e => console.warn('vocab: cache write failed', e));
    if (data.length < PAGE) break;
  }
  if (!failed) {
    meta.syncedAt = new Date().toISOString();
    await idbWrite([], [], meta).catch(() => {});
  }
  if (changed.length) emit(changed);
  return changed;
}

/** Shape used by the legacy js/app.js (short field names from the old words.json). */
export function toLegacy(w) {
  return {
    n: w.id, w: w.lemma, a: w.article || '', p: w.plural || '', t: w.pos || '', l: w.level || '',
    h: w.importance || 0, uk: w.uk || '', en: w.en || '', ipa: w.ipa || '',
    prt: w.praeteritum || '', prf: w.perfekt || '', stg: w.steigerung || '', rek: w.rektion || '',
    bde: w.example_de || '', buk: w.example_uk || '', th: '', no: w.notes || '',
    fr: w.freq_rank || 0, fk: w.freq_class || 0, alt_uk: w.alt_uk, alt_en: w.alt_en,
  };
}

// Bridge for the classic-script legacy app (js/app.js waits for this).
if (typeof window !== 'undefined') {
  window.DWLVocab = { load: () => load().then(ws => ws.map(toLegacy)), sync, onChange, size };
  window.dispatchEvent(new Event('dwl:vocab'));
}
