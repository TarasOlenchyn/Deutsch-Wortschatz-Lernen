// Old local progress (ARCHITECTURE §2.6).
// 1. Anonymous mode: the old Leitner stages (dwl.progress) are converted once into local
//    ts-fsrs cards, after a backup in localStorage['dwl.backup.leitner']. dwl.progress
//    itself is never deleted, so the account import can still use it.
// 2. Account import: the Edge Function import-local-progress maps the Leitner stages and
//    replays the anonymous review log on the server; custom words become proposals
//    (propose_word). Flags: profiles.local_migrated_at (server) and dwl.migrated (device).
import * as db from '../core/db.js';
import { supabase } from '../core/supabase.js';
import { leitnerCards, CUSTOM_ID_BASE } from '../../supabase/functions/_shared/cards.js';
import { loadJson, saveJson } from '../core/settings.js';

const CONVERTED = 'dwl.leitnerConverted';
const MIGRATED = 'dwl.migrated';
const PROPOSED = 'dwl.proposed';

function legacy() {
  const settings = loadJson('dwl.settings', {});
  return {
    progress: loadJson('dwl.progress', {}),
    intervals: Array.isArray(settings.intervals) ? settings.intervals : null,
    newPerDay: settings.newPerDay,
    custom: loadJson('dwl.custom', []),
    overrides: loadJson('dwl.overrides', {}),
  };
}

const browserTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin';

/** One-time Leitner → local FSRS conversion for the anonymous mode. Returns cards written. */
export async function convertLeitnerLocal() {
  if (localStorage.getItem(CONVERTED)) return 0;
  const L = legacy();
  const map = leitnerCards(L.progress, L.intervals, browserTz());
  const at = new Date().toISOString();
  if (!map.size) { saveJson(CONVERTED, { at, cards: 0 }); return 0; }
  // Backup first; without a backup nothing is converted (and nothing is lost).
  const backup = { at, progress: L.progress, settings: loadJson('dwl.settings', {}), log: loadJson('dwl.log', {}) };
  if (!saveJson('dwl.backup.leitner', backup)) return 0;
  const existing = new Set((await db.getAll('cards')).map(c => c.vocab_id));
  const items = [];
  for (const [id, c] of map) {
    if (existing.has(id)) continue;
    items.push([id, { ...c, vocab_id: id, source: 'migration',
      learned_at: c.state === 2 && c.stability >= 21 ? c.last_review : null }]);
  }
  await db.putMany('cards', items, { withKeys: true });
  saveJson(CONVERTED, { at, cards: items.length });
  return items.length;
}

/** What this device could import into the account. */
export async function localSummary() {
  const L = legacy();
  const leitner = leitnerCards(L.progress, L.intervals, browserTz()).size;
  const log = await db.getAll('log');
  const logWords = new Set(log.filter(e => e.vocab_id <= CUSTOM_ID_BASE).map(e => e.vocab_id)).size;
  const proposed = loadJson(PROPOSED, {});
  const custom = (Array.isArray(L.custom) ? L.custom : []).filter(c => c && c.w && !proposed[c.n]).length;
  const overrides = Object.keys(L.overrides || {}).length;
  return { leitner, logWords, logEntries: log.length, custom, overrides, any: leitner + logWords + custom > 0 };
}

export function migratedHere(userId) { return localStorage.getItem(MIGRATED) === userId; }
export function markMigrated(userId) { try { localStorage.setItem(MIGRATED, userId); } catch (e) { /* ignore */ } }

/** Backup file content of all old local data (offered before the import). */
export async function backupJson() {
  const keys = ['dwl.progress', 'dwl.custom', 'dwl.overrides', 'dwl.settings', 'dwl.log', 'dwl.tests', 'dwl.quiz'];
  const out = { app: 'deutsch-wortschatz-lernen', version: 2, exported: new Date().toISOString() };
  for (const k of keys) out[k.slice(4)] = loadJson(k, null);
  out.fsrs_cards = await db.getAll('cards');
  out.fsrs_log = await db.getAll('log');
  return JSON.stringify(out, null, 1);
}

/**
 * Run the import. Returns { status: 'ok' | 'already', result, proposals: { sent, failed, exists, limit } }.
 * Throws on network / server errors (the caller shows the message).
 */
export async function runImport(userId) {
  const L = legacy();
  const log = (await db.getAll('log')).filter(e => e.vocab_id <= CUSTOM_ID_BASE)
    .map(e => ({ vocab_id: e.vocab_id, rating: e.rating, reviewed_at: e.reviewed_at }));
  const progress = {};
  for (const [k, v] of Object.entries(L.progress || {})) if (+k <= CUSTOM_ID_BASE && v && v.s) progress[k] = v;
  const { data, error } = await supabase.functions.invoke('import-local-progress', {
    body: { leitner: { progress, intervals: L.intervals, newPerDay: L.newPerDay }, log },
  });
  let status = 'ok', result = data;
  if (error) {
    const ctx = error.context;
    let body = null;
    if (ctx && typeof ctx.clone === 'function') { try { body = await ctx.clone().json(); } catch (e) { /* ignore */ } }
    if (ctx && ctx.status === 409 && body && body.status === 'already') { status = 'already'; result = body; }
    else throw Object.assign(new Error((body && body.error) || error.message || 'import_failed'), { code: body && body.error, status: ctx && ctx.status });
  }
  markMigrated(userId);
  const proposals = await proposeCustomWords();
  return { status, result, proposals };
}

/** Local custom words → proposals (status 'proposed'); at most 50 per day on the server. */
export async function proposeCustomWords() {
  const custom = loadJson('dwl.custom', []);
  const proposed = loadJson(PROPOSED, {});
  let sent = 0, failed = 0, exists = 0, limit = false;
  for (const c of Array.isArray(custom) ? custom : []) {
    if (!c || !c.w || proposed[c.n]) continue;
    const p = {
      lemma: c.w, article: ['der', 'die', 'das'].includes(c.a) ? c.a : null, plural: c.p || null,
      pos: c.t || null, level: c.l || null, uk: c.uk || '', en: c.en || null,
      praeteritum: c.prt || null, perfekt: c.prf || null, example_de: c.bde || null, example_uk: c.buk || null,
      notes: c.no || null,
    };
    const { data, error } = await supabase.rpc('propose_word', { p });
    if (error) {
      if (error.code === '54000') { limit = true; break; }
      if (error.code === '23505') { proposed[c.n] = 'exists'; exists++; saveJson(PROPOSED, proposed); continue; }
      console.warn('propose_word failed', c.w, error);
      failed++;
      continue;
    }
    proposed[c.n] = data;
    sent++;
    saveJson(PROPOSED, proposed);
  }
  return { sent, failed, exists, limit };
}
