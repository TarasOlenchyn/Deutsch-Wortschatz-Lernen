// Device settings in localStorage ('dwl.settings'): theme, pronunciation, and the learning
// settings of the anonymous mode. Corpus default «Усі слова» since session 13 (platform philosophy). Signed-in users take learning settings from their profile.
// Old Leitner keys (intervals, maxReviews, …) stay stored: the import of old progress reads
// `intervals`, nothing else uses them any more.

const KEY = 'dwl.settings';
export const DEFAULTS = { newPerDay: 10, dailyGoal: 20, corpus: 'all', trLang: 'uk', theme: 'auto', audio: 'auto', rate: 0.9 };

export function readSettings() {
  try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { return Object.assign({}, DEFAULTS); }
}

export function setSetting(key, value) {
  const s = readSettings();
  s[key] = value;
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { console.warn('settings: not saved', e); }
  if (key === 'theme') applyTheme();
  window.dispatchEvent(new CustomEvent('dwl:settings', { detail: { key, value } }));
  return s;
}

export function applyTheme() {
  const t = readSettings().theme;
  const dark = t === 'dark' || (t === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
}

export function initTheme() {
  applyTheme();
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.addEventListener('click', () => {
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    setSetting('theme', dark ? 'light' : 'dark');
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
}

/** Small JSON helpers for other dwl.* keys. */
export function loadJson(key, def) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : def; } catch (e) { return def; }
}
export function saveJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { console.warn('storage: not saved', key, e); return false; }
}
