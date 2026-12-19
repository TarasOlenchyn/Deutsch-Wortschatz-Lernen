// i18n core: t(key, vars), language switch, static [data-i18n] markup.
// Dictionaries: i18n/uk.json, i18n/en.json (flat "a.b.c" keys).
// Interface language only — the translation language of words is a separate setting.

export const LANGS = ['uk', 'en'];
const FALLBACK = 'uk';
const LS_KEY = 'dwl.uiLang';
const VERSION = '17';

const dicts = {};
let lang = FALLBACK;
const listeners = new Set();

function initialLang() {
  try {
    const saved = localStorage.getItem(LS_KEY);
    if (LANGS.includes(saved)) return saved;
  } catch (e) { /* storage blocked */ }
  const nav = (navigator.language || '').toLowerCase();
  return nav.startsWith('en') ? 'en' : FALLBACK;
}

async function loadDict(l) {
  if (dicts[l]) return dicts[l];
  const res = await fetch(`i18n/${l}.json?v=${VERSION}`);
  if (!res.ok) throw new Error(`i18n ${l}: HTTP ${res.status}`);
  dicts[l] = await res.json();
  return dicts[l];
}

export async function initI18n() {
  const l = initialLang();
  if (l !== FALLBACK) {
    // Both dictionaries carry every key; the fallback only loads in the background.
    try { await loadDict(l); lang = l; loadDict(FALLBACK).catch(e => console.warn(e)); }
    catch (e) { console.error(e); await loadDict(FALLBACK); lang = FALLBACK; }
  } else {
    await loadDict(FALLBACK);
    lang = l;
  }
  document.documentElement.lang = lang;
  applyStatic();
}

export function getLang() { return lang; }

/** Switch the interface language. Resolves once the dictionary is loaded. */
export async function setLang(l) {
  if (!LANGS.includes(l)) return;
  await loadDict(l);
  const changed = l !== lang;
  lang = l;
  try { localStorage.setItem(LS_KEY, l); } catch (e) { /* ignore */ }
  document.documentElement.lang = l;
  applyStatic();
  if (changed) listeners.forEach(fn => { try { fn(l); } catch (e) { console.error(e); } });
}

export function onLangChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function has(key) {
  return key in (dicts[lang] || {}) || key in (dicts[FALLBACK] || {});
}

/** Translate a key; {name} placeholders are replaced from vars. Missing keys return the key. */
export function t(key, vars) {
  let s = (dicts[lang] && dicts[lang][key]) ?? (dicts[FALLBACK] && dicts[FALLBACK][key]);
  if (s == null) { console.warn('i18n: missing key', key); s = key; }
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

/** Fill elements marked with data-i18n / data-i18n-title / data-i18n-aria (shell markup). */
export function applyStatic(root = document) {
  root.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = t(el.dataset.i18nTitle); });
  root.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
}
