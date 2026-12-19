// German pronunciation: unofficial Google Translate TTS with the browser's speechSynthesis
// (de-DE) as fallback (ROADMAP risk: the Google endpoint may break any time).
import { readSettings } from './settings.js';
import { t } from './i18n.js';
import { esc, toast } from './dom.js';

let germanVoice = null;
function pickVoice() {
  if (!('speechSynthesis' in window)) return;
  const vs = speechSynthesis.getVoices();
  germanVoice = vs.find(v => /^de(-|_)DE/i.test(v.lang) && /google|natural|online/i.test(v.name))
    || vs.find(v => /^de(-|_)DE/i.test(v.lang)) || vs.find(v => /^de/i.test(v.lang)) || null;
}
if (typeof window !== 'undefined' && 'speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }

function browserSpeak(text) {
  if (!('speechSynthesis' in window)) { toast(t('speech.unsupported')); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'de-DE';
  u.rate = +readSettings().rate || 0.9;
  if (germanVoice) u.voice = germanVoice;
  speechSynthesis.speak(u);
}

let audioEl = null;
export function speak(text) {
  text = String(text || '').replace(/\(sich\)/g, 'sich').replace(/[()]/g, '').trim().slice(0, 190);
  if (!text) return;
  const s = readSettings();
  if (s.audio === 'browser') { browserSpeak(text); return; }
  try {
    if (audioEl) audioEl.pause();
    audioEl = new Audio('https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=de&ttsspeed=' +
      (+s.rate < 0.8 ? '0.24' : '1') + '&q=' + encodeURIComponent(text));
    audioEl.onerror = () => browserSpeak(text);
    const pr = audioEl.play();
    if (pr && pr.catch) pr.catch(() => browserSpeak(text));
  } catch (e) { browserSpeak(text); }
}

/** Text to pronounce: article + first form of the lemma. Accepts legacy (w/a) and DB (lemma/article) shapes. */
export function speakText(w) {
  const lemma = w.lemma != null ? w.lemma : w.w;
  const art = w.article != null ? w.article : w.a;
  const full = String(lemma || '').trim();
  // A lemma that starts with its article ("der, die, das Erste") is spoken as written.
  if (/^(der|die|das)(?![a-zäöüß])/i.test(full)) return full;
  const head = full.split(',')[0].trim();
  return art ? art + ' ' + head : head;
}

export function speakBtn(text, title) {
  return `<button class="speak" type="button" title="${esc(title || t('speech.title'))}" aria-label="${esc(title || t('speech.title'))}" data-speak="${esc(text)}">🔊</button>`;
}

// One delegated handler for every [data-speak] button in the app.
if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-speak]');
    if (b) { e.stopPropagation(); e.preventDefault(); speak(b.getAttribute('data-speak')); }
  });
}
