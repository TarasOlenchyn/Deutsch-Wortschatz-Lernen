// #learn: Active Recall (ARCHITECTURE §2.4). German word (+ article, pronunciation) →
// type or dictate the translation → check (normalize.js; a near miss is "close", never
// auto-accepted) → answer, alternatives, example → rate Again / Hard / Good / Easy
// (keys 1–4) with "≈" interval previews from the local ts-fsrs. Signed in, the rating goes
// to the review queue and on to submit-review; the next card appears immediately.
import * as vocab from '../data/vocab.js';
import * as progress from '../data/progress.js';
import * as tags from '../data/tags.js';
import * as lists from '../data/lists.js';
import { getState } from '../core/auth.js';
import { t, getLang } from '../core/i18n.js';
import { loadJson, saveJson } from '../core/settings.js';
import { esc, toast } from '../core/dom.js';
import { speak, speakBtn, speakText } from '../core/speech.js';
import { checkAnswer, expectedFor, splitAlternatives } from './normalize.js';
import { LEARN_AHEAD_MS, mixQueue } from './queue.js';
import * as voice from './voice.js';
import { syncLine } from '../views/home.js';
import { headHtml, lvlChip, posLabel, rankHtml } from '../views/vocab.js';
import { trLang, fmtDateTime } from '../views/ui.js';

const RATINGS = [
  { r: 1, key: 'again', cls: 'bad' },
  { r: 2, key: 'hard', cls: 'hard' },
  { r: 3, key: 'good', cls: 'ok' },
  { r: 4, key: 'easy', cls: 'easy' },
];

let el = null;
let st = null;
let cleanup = [];

function ivl(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return t('learn.ivl.min', { n: m });
  const h = Math.round(m / 60);
  if (h < 24) return t('learn.ivl.hour', { n: h });
  const d = Math.round(h / 24);
  if (d < 31) return t('learn.ivl.day', { n: d });
  const mo = Math.round(d / 30.4);
  if (mo < 12) return t('learn.ivl.month', { n: mo });
  return t('learn.ivl.year', { n: (Math.round(d / 36.5) / 10).toLocaleString() });
}

function pickNext() {
  const now = Date.now();
  st.relearn.sort((a, b) => a.due - b.due);
  if (st.relearn.length && st.relearn[0].due <= now) return st.relearn.shift();
  while (st.queue.length) {
    const x = st.queue.shift();
    if (vocab.get(x.id)) return x;
  }
  if (st.relearn.length && st.relearn[0].due <= now + LEARN_AHEAD_MS) return st.relearn.shift();
  return null;
}

function next() {
  stopVoice();
  st.cur = pickNext();
  st.phase = 'ask'; st.input = ''; st.usedVoice = false; st.check = null; st.previews = null; st.hinted = false;
  if (!st.cur) { if (st.exhausted) renderDone(); else loadMore(); return; }
  st.seen.add(st.cur.id);
  renderAsk();
}

/**
 * Session 11b (Taras: «ВЧИТИ ЗАВЖДИ ГОТОВИЙ ДО ВИВЧЕННЯ НОВИХ СЛІВ»): when today's portion is
 * finished, the next portion of new words follows at once (daily new-word limit = portion
 * size). The done screen appears only when no unseen word is left (or nothing loads offline).
 */
async function loadMore() {
  const s = st, my = renderSeq;
  el.innerHTML = `<div class="flash-wrap recall">${header()}<div class="loading">${esc(t('common.loading'))}</div></div>`;
  let q = [];
  if (s.review) q = learnedPortion(s.seen);
  else try { q = await progress.dailyQueue({ limit: 200, tagIds: s.tagIds, list: s.list, more: true }); }
  catch (e) { console.warn('learn: next portion', e); }
  if (s !== st || my !== renderSeq) return;
  const skip = new Set([...s.seen, ...s.relearn.map(x => x.id)]);
  const fresh = mixQueue(q.filter(x => !skip.has(x.vocab_id)));
  if (!fresh.length) { s.exhausted = true; next(); return; }
  s.queue = fresh.map(x => ({ id: x.vocab_id, kind: x.kind }));
  s.more = !s.review;
  next();
}

/**
 * «Повторити вивчені» (#learn/review, Taras 2026-12-19: «має бути змога повторювати вже вивчені
 * слова»): learned words, the ones whose review comes soonest first, 20 at a time. A normal FSRS
 * grade (early review): the server stores it with was_due = false, so it gives no points; «Знову»
 * honestly lowers the word's stability.
 */
const REVIEW_PORTION = 20;
function learnedPortion(seen) {
  const out = [];
  for (const [id, c] of progress.allCards()) {
    if (seen.has(id) || !vocab.get(id) || progress.status(id) !== 'learned') continue;
    out.push({ vocab_id: id, kind: 'repeat', due: Date.parse(c.due) || 0 });
  }
  return out.sort((a, b) => a.due - b.due || a.vocab_id - b.vocab_id).slice(0, REVIEW_PORTION);
}
function learnedCount() {
  let n = 0;
  for (const id of progress.allCards().keys()) if (vocab.get(id) && progress.status(id) === 'learned') n++;
  return n;
}

function stopVoice() { if (st && st.stopVoice) { st.stopVoice(); st.stopVoice = null; } }

function header() {
  const left = st.queue.length + st.relearn.length + (st.cur ? 1 : 0);
  const pct = st.done + left ? Math.round(100 * st.done / (st.done + left)) : 100;
  // One counter over the bar (UI pass 2026-12-19): «Сьогодні: 51 / 66».
  return `<div class="row learn-head"><b>${esc(t('learn.title'))}</b><span class="spacer"></span>
      <span class="muted learn-today" title="${esc(t('learn.progress', { done: st.done, left }))}">${esc(t('learn.today', { done: st.done, total: st.done + left }))}</span>
      ${reviewBtn()}</div>
    <div class="progress"><i style="width:${pct}%"></i></div>`;
}

/** Below the word card, so on a phone the word is the first thing seen (session 11b UI pass). */
function footer() {
  const anon = progress.getMode() === 'local' && !loadJson('dwl.anonHidden', false);
  return `<div class="learn-foot">${syncLine()}
    <a class="learn-total muted small" href="${progress.getMode() === 'remote' ? '#progress' : '#stats'}">${esc(learnedLine())}</a>
    ${helpCard()}
    ${anon ? `<div class="msg msg-info small anon-note row" id="anon-note" role="status"><span>${esc(t('learn.anon'))} <a href="#login">${esc(t('nav.login'))}</a></span>
      <span class="spacer"></span><button type="button" class="icon-btn small" data-anon-hide aria-label="${esc(t('learn.anonHide'))}" title="${esc(t('learn.anonHide'))}">✕</button></div>` : ''}</div>`;
}

/** «Повторити вивчені» with the count (Taras 2026-12-19: «має кидатись в очі»); an outline with a soft
 *  yellow fill since the UI pass, so it no longer outshines «Перевірити». */
function reviewBtn() {
  const n = st.review ? 0 : learnedCount();
  if (!n) return '';
  const loc = getLang() === 'en' ? 'en-GB' : 'uk-UA';
  return `<a class="btn small review-btn" href="#learn/review">🔁 ${esc(t('learn.review.btn'))}
      <span class="review-n">${n.toLocaleString(loc)}</span></a>`;
}

function wordHead(w) {
  const kind = st.cur.kind || 'new';
  const plural = w.pos === 'Substantiv' && w.plural ? (w.plural === '-' ? t('learn.singularOnly') : 'Pl. die ' + w.plural) : '';
  return `<div class="row recall-meta"><span class="chip kind-${esc(kind)}">${esc(t('learn.kind.' + kind))}</span>
      <span class="chip recall-rank">${rankNo(w)}</span>
      <span class="spacer"></span>${lvlChip(w.level)}<span class="chip">${esc(posLabel(w.pos))}</span></div>
    <div class="recall-word"><span lang="de">${headHtml(w)}</span>${speakBtn(speakText(w))}</div>
    ${plural ? `<div class="muted recall-sub" lang="de">${esc(plural)}</div>` : ''}`;
}

/** «№59» with a plain tooltip (the «#» read as unclear); «≈№» when the rank is derived. */
function rankNo(w) {
  if (!w.freq_rank) return rankHtml(w);
  const derived = w.rank_source === 'derived';
  const loc = getLang() === 'en' ? 'en-GB' : 'uk-UA';
  return `<span class="rank${derived ? ' derived' : ''}" title="${esc(t(derived ? 'vocab.rankDerived' : 'learn.rankNo'))}">${derived ? '≈' : ''}${esc(t('learn.rankNum', { n: w.freq_rank.toLocaleString(loc) }))}</span>`;
}

/** First letter of the main translation in the learner's translation language, or '' if none. */
function hintLetter(w) {
  const tl = trLang();
  const main = tl === 'en' ? (w.en || w.uk) : w.uk;
  const first = splitAlternatives(main || '')[0] || '';
  const m = /[\p{L}\p{N}]/u.exec(first);
  return m ? m[0].toLocaleUpperCase() : '';
}

function renderAsk() {
  const w = vocab.get(st.cur.id);
  const tl = trLang();
  const hint = hintLetter(w);
  el.innerHTML = `<div class="flash-wrap recall">${header()}
    <div class="card recall-card">
      ${wordHead(w)}
      <form id="r-form" class="test-input recall-form" autocomplete="off">
        <input id="r-ans" type="text" lang="${tl === 'en' ? 'en' : 'uk'}" autocapitalize="off" spellcheck="false" maxlength="200"
          aria-label="${esc(t('learn.answerLabel'))}" placeholder="${esc(t(tl === 'en' ? 'learn.placeholder.en' : 'learn.placeholder.uk'))}">
        <button type="button" class="btn" id="r-mic" title="${esc(t('learn.mic'))}" aria-label="${esc(t('learn.mic'))}" aria-pressed="false">🎤</button>
        <button class="btn primary" type="submit">${esc(t('learn.check'))} <span class="kbd">Enter</span></button>
      </form>
      <div class="row recall-actions">
        <div id="r-voice" class="muted small recall-voice" aria-live="polite"></div>
        <span class="spacer"></span>
        ${hint ? `<button type="button" class="btn small" id="r-hint" title="${esc(t('learn.hintTitle'))}">💡 ${esc(t('learn.hint'))}</button>` : ''}
        <button type="button" class="btn small dunno" id="r-dunno">${esc(t('learn.dontKnow'))} <span class="kbd">Esc</span></button>
      </div>
    </div>
    ${footer()}</div>`;
  const inp = el.querySelector('#r-ans');
  inp.focus();
  inp.addEventListener('input', () => { inp.classList.remove('interim'); });
  el.querySelector('#r-form').addEventListener('submit', e => { e.preventDefault(); check(inp.value, false); });
  el.querySelector('#r-dunno').addEventListener('click', () => check('', true));
  el.querySelector('#r-mic').addEventListener('click', () => toggleVoice(inp));
  const hb = el.querySelector('#r-hint');
  if (hb) hb.addEventListener('click', () => {
    st.hinted = true;
    hb.disabled = true;
    hb.textContent = '💡 ' + t('learn.hintShown', { letter: hint });
    inp.focus();
  });
}

function toggleVoice(inp) {
  const msg = el.querySelector('#r-voice');
  const btn = el.querySelector('#r-mic');
  if (st.stopVoice) { stopVoice(); return; }
  if (!voice.supported()) { msg.textContent = t('voice.err.unsupported'); return; }
  msg.textContent = t('voice.listening');
  btn.classList.add('on');
  btn.setAttribute('aria-pressed', 'true');
  st.stopVoice = voice.listen({
    lang: trLang() === 'en' ? 'en-US' : 'uk-UA',
    onInterim: text => { inp.value = text; inp.classList.add('interim'); },
    onFinal: text => {
      inp.value = text; inp.classList.remove('interim');
      st.usedVoice = true;
      msg.textContent = t('voice.done');
      inp.focus();
    },
    onError: code => { inp.classList.remove('interim'); msg.textContent = t('voice.err.' + code); },
    onEnd: () => { st.stopVoice = null; if (btn.isConnected) { btn.classList.remove('on'); btn.setAttribute('aria-pressed', 'false'); } },
  });
}

async function check(value, dunno) {
  stopVoice();
  const w = vocab.get(st.cur.id);
  const exp = expectedFor(w, trLang());
  st.input = dunno ? '' : String(value || '').trim();
  st.check = dunno || !st.input ? { result: 'none', match: null } : checkAnswer(st.input, exp.list, exp.lang);
  st.answerMode = !st.input ? 'none' : st.usedVoice ? 'voice' : 'typed';
  st.phase = 'answer';
  const s = st;
  let pv = null;
  try { pv = await progress.preview(s.cur.id, new Date()); } catch (e) { pv = null; }
  if (st !== s || !el) return;
  s.previews = pv;
  if (s.phase === 'answer') renderAnswer();
}

function answerHtml(w) {
  const tl = trLang();
  const main = tl === 'en' ? (w.en || w.uk) : w.uk;
  const alts = [];
  for (const a of (tl === 'en' ? w.alt_en : w.alt_uk) || []) if (a && !alts.includes(a)) alts.push(a);
  const parts = splitAlternatives(main);
  const other = tl === 'both' ? w.en : tl === 'en' ? w.uk : w.en;
  const ex = w.example_de ? `<div class="example">${speakBtn(w.example_de)}<div><div class="de" lang="de">${esc(w.example_de)}</div>
      <div class="muted">${esc(w.example_uk || '')}</div>
      ${(w.unverified_fields || []).includes('example') ? `<span class="chip unverified">${esc(t('learn.unverified'))}</span>` : ''}</div></div>` : '';
  return `<div class="recall-answer">
      <div class="recall-tr">${esc(main || '—')}</div>
      ${parts.length > 1 ? `<div class="muted small">${esc(t('learn.variants', { n: parts.length }))}</div>` : ''}
      ${alts.length ? `<div class="row recall-alts"><span class="muted small">${esc(t('learn.alternatives'))}</span>${alts.map(a => `<span class="chip">${esc(a)}</span>`).join('')}</div>` : ''}
      ${other ? `<div class="muted">${esc(tl === 'en' ? 'UK' : 'EN')}: ${esc(other)}</div>` : ''}
      ${(w.unverified_fields || []).includes('uk') ? `<span class="chip unverified">${esc(t('learn.unverifiedTr'))}</span>` : ''}
      ${ex}
    </div>`;
}

function renderAnswer() {
  const w = vocab.get(st.cur.id);
  const c = st.check;
  const fb = {
    correct: `<div class="feedback ok">✓ ${esc(t('learn.correct'))}</div>`,
    close: `<div class="feedback close">≈ ${esc(t('learn.close', { match: c.match || '' }))}</div>`,
    wrong: `<div class="feedback bad">✗ ${esc(t('learn.wrong'))}</div>`,
    empty: '', none: '',
  }[c.result];
  const suggest = c.result === 'correct' ? (st.hinted ? 2 : 3) : c.result === 'wrong' || c.result === 'none' ? 1 : 0;
  const now = Date.now();
  const btns = RATINGS.map(({ r, key, cls }) => {
    const due = st.previews ? st.previews[r] : null;
    const label = due ? ivl(due.getTime() - now) : '';
    return `<button class="btn big rate-${key} ${cls}${suggest === r ? ' suggest' : ''}" data-rate="${r}">
      <span>${esc(t('learn.rate.' + key))}</span>${label ? `<small>${esc(label)}</small>` : ''}<span class="kbd">${r}</span></button>`;
  }).join('');
  el.innerHTML = `<div class="flash-wrap recall">${header()}
    <div class="card recall-card">
      ${wordHead(w)}
      ${st.input ? `<div class="recall-given">${esc(t(st.answerMode === 'voice' ? 'learn.yourVoice' : 'learn.yourAnswer'))}: <b>${esc(st.input)}</b></div>` : ''}
      ${fb}
      ${st.hinted && st.input ? `<p class="muted small">💡 ${esc(t('learn.hintUsed'))}</p>` : ''}
      ${answerHtml(w)}
      <div class="rate-row" role="group" aria-label="${esc(t('learn.rateLabel'))}">${btns}</div>
      <p class="muted small">${esc(t(c.result === 'close' ? 'learn.closeHint' : 'learn.rateHint'))}</p>
      <div class="row"><button type="button" class="btn small ghost" id="r-info">${esc(t('learn.details'))}</button></div>
    </div>${footer()}</div>`;
  el.querySelectorAll('[data-rate]').forEach(b => b.addEventListener('click', () => rate(+b.getAttribute('data-rate'))));
  el.querySelector('#r-info').addEventListener('click', async () => {
    const [{ ready }, { openWord }] = await Promise.all([import('../data/words.js'), import('../views/word-detail.js')]);
    await ready();
    openWord(w.id, [w.id]);
  });
  const first = el.querySelector('.rate-row .suggest') || el.querySelector('.rate-row button');
  if (first) first.focus({ preventScroll: true });
  if (c.result === 'correct') speak(speakText(w));
}

async function rate(r) {
  const s = st;
  if (!s || s.busy || s.phase !== 'answer') return;
  s.busy = true;
  const id = s.cur.id;
  const c = s.check;
  let rec;
  try {
    rec = await progress.rate(id, r, {
      typed_answer: s.input || null,
      // With a hint a right answer is not a clean «correct» (null, like a near miss) — UI pass 2026-12-19.
      was_correct: c.result === 'correct' ? (s.hinted ? null : true) : c.result === 'close' ? null : false,
      answer_mode: s.answerMode,
    });
  } catch (e) {
    console.error(e);
    toast(t('learn.rateFailed'));
    s.busy = false;
    return;
  }
  s.busy = false;
  if (st !== s) return; // the page was left while saving; the rating itself is stored
  s.done++;
  if (r === 1) s.again++;
  if (rec.state === 1 || rec.state === 3) {
    const due = Date.parse(rec.due);
    if (due - Date.now() <= LEARN_AHEAD_MS) s.relearn.push({ id, kind: 'learning', due });
  }
  next();
}

function nextDue() {
  const now = Date.now();
  const inCorpus = new Set(progress.corpusWords().map(w => w.id));
  let min = Infinity;
  for (const c of progress.allCards().values()) {
    if (!inCorpus.has(c.vocab_id)) continue;
    const d = Date.parse(c.due);
    if (d > now && d < min) min = d;
  }
  return Number.isFinite(min) ? new Date(min).toISOString() : null;
}

/** «Вивчено X з N» (session 11b: «Головна» merged into «Вчити»; same status as «Слова»). */
function learnedLine() {
  let learned = 0;
  for (const id of progress.allCards().keys()) if (vocab.get(id) && progress.status(id) === 'learned') learned++;
  const loc = getLang() === 'en' ? 'en-GB' : 'uk-UA';
  return t('me.ofAll', { n: learned.toLocaleString(loc), total: vocab.size().toLocaleString(loc) });
}

/** First visit only: four steps of how learning works (dismissed for good with ✕ / OK). */
function helpCard() {
  if (loadJson('dwl.helpSeen', false)) return '';
  const step = (n, key) => `<li><b>${n}.</b> ${esc(t(key))}</li>`;
  return `<div class="card help-card" id="learn-help"><div class="row"><h2 class="h3">${esc(t('help.card.title'))}</h2><span class="spacer"></span>
      <button type="button" class="icon-btn" data-help-ok aria-label="${esc(t('help.card.hide'))}" title="${esc(t('help.card.hide'))}">✕</button></div>
    <ol class="help-steps">${step(1, 'help.card.s1')}${step(2, 'help.card.s2')}${step(3, 'help.card.s3')}${step(4, 'help.card.s4')}</ol>
    <div class="row"><button type="button" class="btn small" data-help-ok>${esc(t('help.card.ok'))}</button></div></div>`;
}

function renderDone() {
  if (st.review) {
    el.innerHTML = `<div class="flash-wrap recall">${header()}
    <div class="card" style="text-align:center">
      <div style="font-size:42px" aria-hidden="true">${st.done ? '🎉' : '✅'}</div>
      <h2>${esc(t(st.done ? 'learn.review.doneTitle' : 'learn.review.none'))}</h2>
      ${st.done ? `<p>${esc(t('learn.doneText', { n: st.done, again: st.again }))}</p>` : ''}
      <div class="row" style="justify-content:center"><a class="btn primary" href="#learn">▶ ${esc(t('learn.title'))}</a></div>
    </div>${footer()}</div>`;
    return;
  }
  const nd = nextDue();
  el.innerHTML = `<div class="flash-wrap recall">${header()}
    <div class="card" style="text-align:center">
      <div style="font-size:42px" aria-hidden="true">${st.done ? '🎉' : '✅'}</div>
      <h2>${esc(t(st.done ? 'learn.doneTitle' : 'learn.nothingTitle'))}</h2>
      <p>${esc(st.done ? t('learn.doneText', { n: st.done, again: st.again }) : t('learn.nothing'))}</p>
      ${nd ? `<p class="muted">${esc(t('learn.nextDue', { at: fmtDateTime(nd) }))}</p>` : ''}
      <div class="row" style="justify-content:center">
        <a class="btn primary" href="#vocab/learning">${esc(t('learn.seeWords'))}</a>
      </div>
    </div>${footer()}</div>`;
}

let renderSeq = 0;

/** #learn/tags/3,17 → [3, 17] ("Learn this topic" from the Vocabulary page). */
function listIdFromArg(arg) {
  const m = /^list\/(\d+)$/.exec(arg || '');
  return m ? +m[1] : null;
}
function tagIdsFromArg(arg) {
  const m = /^tags\/([0-9,]+)$/.exec(arg || '');
  return m ? m[1].split(',').map(Number).filter(n => n > 0).slice(0, 20) : null;
}

export async function render({ root, arg }) {
  const my = ++renderSeq;
  const tagIds = tagIdsFromArg(arg);
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  await vocab.load();
  await progress.ensure();
  if (my !== renderSeq) return;
  const p = getState().profile;
  if (getState().session && p && p.status !== 'active') {
    root.innerHTML = `<div class="flash-wrap"><div class="msg msg-error" role="alert">${esc(t('account.deactivated'))}</div></div>`;
    return;
  }
  const listId = listIdFromArg(arg);
  let list = null;
  if (listId != null) {
    if (getState().session) await lists.load().catch(e => console.warn('lists', e));
    list = lists.get(listId);
    if (!list) {
      // Session 13: a public list of another user (public_list RPC; anonymous too).
      const pub = await lists.openPublic(listId).catch(e => { console.warn('public list', e); return null; });
      if (pub) list = { id: pub.id, name: pub.name, items: new Set(pub.words) };
    }
    if (my !== renderSeq) return;
    if (!list) { root.innerHTML = `<div class="flash-wrap"><div class="msg msg-error" role="alert">${esc(t('lists.notFound'))}</div><a class="btn" href="#lists">${esc(t('pl.title'))}</a></div>`; return; }
  }
  if (my !== renderSeq) return;
  const review = arg === 'review';
  const q = review ? learnedPortion(new Set()) : mixQueue(await progress.dailyQueue({ limit: 200, tagIds, list }));
  if (my !== renderSeq) return;
  let banner = '';
  if (list) {
    banner = `<div class="card topic-banner row"><span>${esc(t('lists.learning', { name: list.name }))}</span>
      <span class="spacer"></span><a class="btn small" href="#learn">${esc(t('tags.learnAll'))}</a></div>`;
  }
  if (review) {
    banner = `<div class="card topic-banner row"><span>🔁 ${esc(t('learn.review.banner'))}</span>
      <span class="spacer"></span><a class="btn small" href="#learn">${esc(t('tags.learnAll'))}</a></div>`;
  }
  if (tagIds) {
    await tags.load();
    const names = tagIds.map(id => tags.name(tags.get(id))).filter(Boolean);
    banner = `<div class="card topic-banner row"><span>${esc(t('tags.learning', { tags: names.join(' + ') || '—' }))}</span>
      <span class="spacer"></span><a class="btn small" href="#learn">${esc(t('tags.learnAll'))}</a></div>`;
  }
  st = { queue: q.map(x => ({ id: x.vocab_id, kind: x.kind })), relearn: [], done: 0, again: 0, cur: null, phase: 'ask',
    tagIds, list, review, seen: new Set(), more: false, exhausted: false,
    input: '', usedVoice: false, check: null, previews: null, stopVoice: null, busy: false, answerMode: 'none' };
  el = document.createElement('div');
  root.innerHTML = banner;
  root.appendChild(el);
  el.addEventListener('click', e => {
    if (e.target.closest('[data-anon-hide]')) {
      saveJson('dwl.anonHidden', true);
      const n = el.querySelector('#anon-note');
      if (n) n.remove();
      return;
    }
    if (!e.target.closest('[data-help-ok]')) return;
    saveJson('dwl.helpSeen', true);
    const card = el.querySelector('#learn-help');
    if (card) card.remove();
  });
  next();

  const onKey = e => {
    if (!st || !st.cur) return;
    const modal = document.getElementById('modal');
    if (modal && !modal.hidden) return;
    if (st.phase === 'ask') {
      if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); check('', true); }
      return;
    }
    if (st.phase !== 'answer') return;
    if (['1', '2', '3', '4'].includes(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); rate(+e.key); }
  };
  document.addEventListener('keydown', onKey);
  cleanup = [() => document.removeEventListener('keydown', onKey)];
}

export function destroy() {
  renderSeq++;
  stopVoice();
  cleanup.forEach(fn => fn());
  cleanup = [];
  el = null;
  st = null;
}
