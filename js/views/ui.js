// HTML helpers shared by the views that came from js/app.js. All UI text goes through t().
import { esc } from '../core/dom.js';
import { t, has, getLang } from '../core/i18n.js';
import { getState } from '../core/auth.js';
import { readSettings } from '../core/settings.js';
import * as progress from '../data/progress.js';
import { speakBtn, speakText } from '../core/speech.js';
export { fold } from '../data/vocab.js';
export { esc, speakBtn, speakText };

export const LEVELS = ['A1', 'A2', 'B1', 'B2+'];
export const LVL_ORDER = { A1: 1, A2: 2, B1: 3, 'B2+': 4 };
export const TYPES = ['Substantiv', 'Verb', 'Adjektiv', 'Adverb', 'Präposition', 'Pronomen', 'Konjunktion', 'Interjektion', 'Numerale', 'Artikel', 'Partikel', 'Wendung'];
/** Part of speech in the interface language (the German name stays the value). */
export function posName(p) { return p && has('pos.' + p) ? t('pos.' + p) : (p || ''); }
export const DEREWO_URL = 'https://www.ids-mannheim.de/digspra/kl/projekte/methoden/derewo/';
export const collator = new Intl.Collator('de', { sensitivity: 'base' });

export function pad(n) { return String(n).padStart(2, '0'); }
export function dateStr(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
export function today() { return dateStr(new Date()); }
export function addDays(s, n) { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return dateStr(d); }
export function fmtDate(s) { if (!s) return '—'; const [y, m, d] = String(s).slice(0, 10).split('-'); return d + '.' + m + '.' + y; }
export function locale() { return getLang() === 'en' ? 'en-GB' : 'uk-UA'; }
export function fmtDateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export function opts(list, val, labelFn) {
  return list.map(o => {
    const v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : (labelFn ? labelFn(o) : o);
    return '<option value="' + esc(v) + '"' + (String(v) === String(val) ? ' selected' : '') + '>' + esc(l) + '</option>';
  }).join('');
}

/** Translation language: profile setting when signed in, else the device setting. */
export function trLang() {
  const p = getState().profile;
  if (p && p.translation_language) return p.translation_language;
  return readSettings().trLang || 'uk';
}

export function headHtml(w) {
  const word = esc(w.w);
  if (w.a) return '<span class="art ' + esc(w.a) + '">' + esc(w.a) + '</span> <span class="' + esc(w.a) + '">' + word + '</span>';
  return word;
}
export function trHtml(w, mode) {
  mode = mode || trLang();
  if (mode === 'en') return esc(w.en || w.uk);
  if (mode === 'both') return esc(w.uk) + (w.en ? '<span class="en">' + esc(w.en) + '</span>' : '');
  return esc(w.uk || w.en);
}
export function lvlChip(l) { return l ? '<span class="chip lvl-' + esc(String(l).replace('+', '')) + '">' + esc(l) + '</span>' : ''; }
export function stars(h) { return h ? '★'.repeat(h) + '<span style="opacity:.25">' + '★'.repeat(5 - h) + '</span>' : ''; }
export function pluralText(w) {
  if (w.t !== 'Substantiv') return '';
  const p = String(w.p || '').trim();
  if (!p) return '';
  if (p === '-') return t('word.singularOnly');
  return 'Pl. die ' + p;
}

// ---- FSRS status of a word (replaces the old Leitner stages) ---------------------------

export const STATUS_DOT = { new: 0, learning: 1, review: 3, learned: 5 };
export const STATUS_ORDER = { new: 0, learning: 1, review: 2, learned: 3 };
export function statusOf(n) { return progress.status(n); }
export function statusLabel(st) { return t('status.' + st); }
export function dotHtml(n) {
  const st = statusOf(n);
  return '<span class="dot st-' + STATUS_DOT[st] + '" title="' + esc(statusLabel(st)) + '"></span>';
}
export function lapses(n) { const c = progress.card(n); return c ? c.lapses : 0; }

/** Due for review today (reviews before the end of the local day, learning cards due now). */
export function isDue(n) {
  const c = progress.card(n);
  if (!c) return false;
  const d = progress.today();
  const due = Date.parse(c.due);
  if (c.state === 2) return due < d.end.getTime();
  return (c.state === 1 || c.state === 3) && due <= Date.now() + 20 * 60000;
}

export function miniList(words, extra) {
  if (!words.length) return '';
  return '<ul class="mini-list" data-list="' + words.map(w => w.n).join(',') + '">' + words.map(w =>
    '<li data-open="' + w.n + '">' + dotHtml(w.n) + '<span class="w">' + headHtml(w) + '</span><span class="t">' + esc(w.uk) + '</span>' +
    (extra ? extra(w) : '') + speakBtn(speakText(w)) + '</li>').join('') + '</ul>';
}

/**
 * Tabs of «Я» (session 11b simplification): Progress · Leaderboard · Account (signed in) or
 * Settings (anonymous). One menu item instead of three; each tab stays its own route.
 */
export function meTabs(active) {
  const signed = !!getState().session;
  const tabs = [
    ['progress', signed ? '#progress' : '#stats', 'nav.stats'],
    ['leaderboard', '#leaderboard', 'nav.leaderboard'],
    ['account', signed ? '#account' : '#settings', signed ? 'nav.account' : 'nav.settings'],
  ];
  return `<nav class="status-tabs me-tabs" aria-label="${esc(t('nav.me'))}">${tabs.map(([k, href, key]) =>
    `<a href="${href}" class="${k === active ? 'on' : ''}"${k === active ? ' aria-current="page"' : ''}>${esc(t(key))}</a>`).join('')}</nav>`;
}
