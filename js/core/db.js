// IndexedDB for the learning engine (ARCHITECTURE §2.3). Database 'dwl-learn':
//   cards  key vocab_id          anonymous ts-fsrs cards (this device only)
//   log    key seq (auto)        anonymous review log (replayed by the server on import)
//   queue  key client_review_id  ratings of signed-in users waiting for submit-review
//   remote key [user_id, vocab_id] local copy of the user's server cards (offline start)
//   meta   key string            small flags
// Falls back to memory when IndexedDB is unavailable (private mode in some browsers):
// the app keeps working, data then lasts only for the open tab.

const NAME = 'dwl-learn';
const VERSION = 1;
let dbp = null;
const mem = { cards: new Map(), log: new Map(), queue: new Map(), remote: new Map(), meta: new Map() };
let memSeq = 0;

function open() {
  if (dbp) return dbp;
  dbp = new Promise(resolve => {
    if (typeof indexedDB === 'undefined') { resolve(null); return; }
    let req;
    try { req = indexedDB.open(NAME, VERSION); } catch (e) { resolve(null); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('cards')) db.createObjectStore('cards');
      if (!db.objectStoreNames.contains('log')) db.createObjectStore('log', { keyPath: 'seq', autoIncrement: true });
      if (!db.objectStoreNames.contains('queue')) {
        const q = db.createObjectStore('queue', { keyPath: 'client_review_id' });
        q.createIndex('by_user', 'user_id');
      }
      if (!db.objectStoreNames.contains('remote')) {
        const r = db.createObjectStore('remote', { keyPath: ['user_id', 'vocab_id'] });
        r.createIndex('by_user', 'user_id');
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { console.warn('learn db: IndexedDB unavailable', req.error); resolve(null); };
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

// Memory fallback keys are JSON.stringify(primary key), like the IndexedDB keys.
function memKey(store, value) {
  if (store === 'queue') return JSON.stringify(value.client_review_id);
  if (store === 'remote') return JSON.stringify([value.user_id, value.vocab_id]);
  if (store === 'log') { value.seq = value.seq || ++memSeq; return JSON.stringify(value.seq); }
  throw new Error('memKey: store ' + store + ' needs explicit keys');
}

/** All values of a store, or of an index value (e.g. getAll('queue', 'by_user', uid)). */
export async function getAll(store, index, value) {
  const db = await open();
  if (!db) {
    const all = [...mem[store].values()];
    return index ? all.filter(v => v.user_id === value) : all;
  }
  const tx = db.transaction(store, 'readonly');
  const os = tx.objectStore(store);
  const req = index ? os.index(index).getAll(value) : os.getAll();
  await done(tx);
  return req.result || [];
}

export async function get(store, key) {
  const db = await open();
  if (!db) return mem[store].get(JSON.stringify(key));
  const tx = db.transaction(store, 'readonly');
  const req = tx.objectStore(store).get(key);
  await done(tx);
  return req.result;
}

/** Put several values in one transaction. For stores without keyPath pass [key, value] pairs. */
export async function putMany(store, items, { withKeys = false } = {}) {
  const db = await open();
  if (!db) {
    for (const it of items) {
      if (withKeys) mem[store].set(JSON.stringify(it[0]), it[1]);
      else mem[store].set(memKey(store, it), it);
    }
    return;
  }
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  for (const it of items) { if (withKeys) os.put(it[1], it[0]); else os.put(it); }
  await done(tx);
}

export function put(store, value, key) {
  return key === undefined ? putMany(store, [value]) : putMany(store, [[key, value]], { withKeys: true });
}

export async function delMany(store, keys) {
  const db = await open();
  if (!db) { for (const k of keys) mem[store].delete(JSON.stringify(k)); return; }
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  for (const k of keys) os.delete(k);
  await done(tx);
}

export function del(store, key) { return delMany(store, [key]); }

/** Remove all rows of one user from an indexed store (remote cache refresh). */
export async function clearUser(store, userId) {
  const db = await open();
  if (!db) { for (const [k, v] of mem[store]) if (v.user_id === userId) mem[store].delete(k); return; }
  const tx = db.transaction(store, 'readwrite');
  const idx = tx.objectStore(store).index('by_user');
  const req = idx.openKeyCursor(IDBKeyRange.only(userId));
  req.onsuccess = () => {
    const cur = req.result;
    if (cur) { tx.objectStore(store).delete(cur.primaryKey); cur.continue(); }
  };
  await done(tx);
}

export async function persistent() { return !!(await open()); }

/** Empty a whole store (used only by the backup restore, after a backup download). */
export async function clearStore(store) {
  const db = await open();
  if (!db) { mem[store].clear(); return; }
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).clear();
  await done(tx);
}
