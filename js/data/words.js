// Word list in the short field names of the old app (n, w, a, p, t, l, …) for the views
// that came from js/app.js (#words, #add, practice, stats, word dialog). Shared words come
// from js/data/vocab.js; local edits (dwl.overrides) and local custom words (dwl.custom,
// ids 1,000,001+) are applied on top. Both stay on this device.
import * as vocab from './vocab.js';
import { loadJson, saveJson } from '../core/settings.js';
import { fold } from './vocab.js';

export const CUSTOM_BASE = 1000000;
export const S = {
  words: [], byNr: new Map(), base: new Map(),
  custom: loadJson('dwl.custom', []),
  over: loadJson('dwl.overrides', {}),
  version: 0,
};
let readyP = null;

export function ready() {
  if (!readyP) readyP = build().catch(e => { readyP = null; throw e; });
  return readyP;
}

async function build() {
  remapCustomIds();
  await vocab.load();
  rebuild();
  vocab.onChange(() => rebuild());
}

function rebuild() {
  S.words = []; S.byNr.clear(); S.base.clear();
  for (const v of vocab.list()) {
    const w = vocab.toLegacy(v);
    S.base.set(w.n, Object.assign({}, w));
    S.words.push(w);
  }
  for (const [n, o] of Object.entries(S.over)) {
    const w = S.words.find(x => x.n === +n);
    if (w) Object.assign(w, o, { edited: true });
  }
  for (const c of S.custom) S.words.push(Object.assign({}, c, { custom: true }));
  S.words.forEach(prep);
  S.words.forEach(w => S.byNr.set(w.n, w));
  S.version++;
}

export function prep(w) {
  w.h = +w.h || 0;
  w.fr = +w.fr || 0; w.fk = +w.fk || 0;
  w._k = (window.Forms ? window.Forms.lookupWord(w.w) : String(w.w)).toLowerCase();
  w._s = fold([w.w, w.a ? w.a + ' ' + w.w : '', w.uk, w.en, w.p, w.th, w.no].join(' | '));
}

// Local custom words used ids max+1, which collide with shared ids from 12241 on.
// Move them (and their old progress) to 1,000,001+ once; a backup is kept first.
function remapCustomIds() {
  const old = S.custom.filter(c => +c.n <= CUSTOM_BASE);
  if (!old.length) return;
  const progress = loadJson('dwl.progress', {});
  if (!saveJson('dwl.backup.customRemap', { at: new Date().toISOString(), custom: S.custom, progress })) return;
  let next = nextCustomNr();
  for (const c of old) {
    const from = c.n, to = next++;
    c.n = to;
    if (progress[from]) { progress[to] = progress[from]; delete progress[from]; }
  }
  saveJson('dwl.custom', S.custom);
  saveJson('dwl.progress', progress);
}

export function nextCustomNr() { return S.custom.reduce((m, c) => Math.max(m, +c.n || 0), CUSTOM_BASE) + 1; }
export function saveCustom() { saveJson('dwl.custom', S.custom); S.version++; }
export function saveOver() { saveJson('dwl.overrides', S.over); S.version++; }

export function addCustomWord(data) {
  const nw = Object.assign({ n: nextCustomNr() }, data);
  S.custom.push(nw); saveCustom();
  const obj = Object.assign({}, nw, { custom: true }); prep(obj);
  S.words.push(obj); S.byNr.set(obj.n, obj);
  return obj;
}

export function themes(collator) {
  const set = new Set();
  S.words.forEach(w => String(w.th || '').split(/\s*,\s*/).forEach(t => t && set.add(t)));
  return [...set].sort(collator.compare);
}
