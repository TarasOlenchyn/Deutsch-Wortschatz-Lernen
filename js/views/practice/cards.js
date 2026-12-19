// #practice/cards (was #cards): self-check flash cards. Counts only; no FSRS effect.
import { t } from '../../core/i18n.js';
import { toast } from '../../core/dom.js';
import { loadJson, saveJson } from '../../core/settings.js';
import { speak, speakBtn, speakText } from '../../core/speech.js';
import { openWord } from '../word-detail.js';
import { esc, opts, headHtml, shuffle, miniList, LEVELS, TYPES, statusOf, statusLabel, lapses } from '../ui.js';
import { setOptions, inSet, words, wordByNr, ensureProgress, takeList, keys } from './common.js';

let el = null;
let cfg = null;
let session = null;
let cleanup = [];

function collect() {
  const okF = w => (!cfg.lvl || w.l === cfg.lvl) && (!cfg.type || w.t === cfg.type);
  let list = words().filter(w => okF(w) && inSet(w, cfg.set));
  if (cfg.set === 'hard') list = list.sort((a, b) => lapses(b.n) - lapses(a.n));
  return list.map(w => w.n);
}

function start(nrs, title) {
  session = { title, queue: nrs.slice(), i: 0, shown: false, res: { good: 0, bad: 0, skip: 0 }, wrong: [] };
}

function renderCard() {
  const s = session;
  if (!s || s.i >= s.queue.length) { renderSetup(s); return; }
  const w = wordByNr(s.queue[s.i]);
  if (!w) { s.i++; renderCard(); return; }
  const dir = cfg.dir;
  const deFront = dir === 'de' || dir === 'de-en';
  const trMode = dir === 'de-en' || dir === 'en' ? 'en' : 'uk';
  const front = deFront ? '<div class="q">' + headHtml(w) + '</div>'
    : '<div class="q small-q">' + esc(trMode === 'en' ? (w.en || w.uk) : w.uk) + '</div>';
  const info = '<div class="info">' + esc(w.t) + ' · ' + esc(w.l || '') + (deFront && w.ipa ? ' · ' + esc(w.ipa) : '') + '</div>';
  const extra = [];
  if (w.t === 'Substantiv' && w.p) extra.push(w.p === '-' ? t('word.singularOnly') : 'Pl.: die ' + esc(w.p));
  if (w.t === 'Verb' && w.prf) extra.push(esc(w.prt) + ' · ' + esc(w.prf));
  if (w.stg) extra.push(esc(w.stg));
  if (w.rek) extra.push(esc(w.rek));
  const back = deFront
    ? '<div>' + esc(trMode === 'en' ? (w.en || w.uk) : w.uk) + '</div>' + (trMode === 'uk' && w.en ? '<div class="extra">EN: ' + esc(w.en) + '</div>' : '')
    : '<div style="font-size:26px;font-weight:700">' + headHtml(w) + ' ' + speakBtn(speakText(w)) + '</div>' + (w.ipa ? '<div class="extra">' + esc(w.ipa) + '</div>' : '');
  const ex = w.bde ? '<div class="extra"><i>' + esc(w.bde) + '</i>' + (w.buk ? '<br>' + esc(w.buk) : '') + '</div>' : '';
  const btns = !s.shown
    ? '<button class="btn primary big" data-c="show">' + esc(t('cards.show')) + ' <span class="kbd">' + esc(t('cards.space')) + '</span></button>'
    : '<button class="btn bad big" data-c="bad">' + esc(t('cards.bad')) + ' <span class="kbd">1</span></button><button class="btn ok big" data-c="good">' + esc(t('cards.good')) + ' <span class="kbd">2</span></button>';
  const st = statusOf(w.n);
  el.innerHTML = '' +
    '<div class="flash-wrap">' +
      '<div class="row"><b>' + esc(s.title || t('practice.cards')) + '</b><span class="spacer"></span><span class="muted">' + (s.i + 1) + ' / ' + s.queue.length + '</span>' +
        '<button class="btn small ghost" data-c="end">' + esc(t('cards.end')) + '</button></div>' +
      '<div class="progress"><i style="width:' + (100 * s.i / s.queue.length) + '%"></i></div>' +
      '<div class="flash">' +
        '<div class="row" style="justify-content:center">' + front + (deFront ? speakBtn(speakText(w)) : '') + '</div>' + info +
        '<div class="muted small">' + esc(statusLabel(st)) + (lapses(w.n) ? ' · ' + esc(t('practice.lapses', { n: lapses(w.n) })) : '') + '</div>' +
        (s.shown ? '<div class="ans">' + back + (extra.length ? '<div class="extra">' + extra.join(' · ') + '</div>' : '') + ex + '</div>' : '') +
      '</div>' +
      '<div class="flash-actions">' + btns + '</div>' +
      '<div class="row" style="justify-content:center;margin-top:10px"><button class="btn small ghost" data-c="skip">' + esc(t('cards.skip')) + '</button>' +
        '<button class="btn small ghost" data-c="info">' + esc(t('cards.info')) + '</button></div>' +
      '<p class="muted small" style="text-align:center">' + esc(t('practice.noEffect')) + '</p>' +
    '</div>';
  if (cfg.autoSpeak && deFront && !s.shown) speak(speakText(w));
  if (cfg.autoSpeak && !deFront && s.shown) speak(speakText(w));
}

function action(c) {
  const s = session;
  if (!s) return;
  const n = s.queue[s.i];
  if (c === 'show') { s.shown = true; renderCard(); return; }
  if (c === 'end') { s.i = s.queue.length; renderCard(); return; }
  if (c === 'info') { openWord(n, s.queue); return; }
  if (c === 'skip') s.res.skip++;
  else if (c === 'good') s.res.good++;
  else if (c === 'bad') { s.res.bad++; s.wrong.push(n); s.queue.push(n); } // once more at the end of the session
  else return;
  s.i++; s.shown = false;
  renderCard();
}

function renderSetup(done) {
  const r = done && done.queue.length ? done.res : null;
  el.innerHTML = '' +
    '<div class="page-head"><div><h1>' + esc(t('cards.title')) + '</h1><div class="muted">' + esc(t('cards.subtitle')) + '</div></div></div>' +
    '<p class="muted">' + esc(t('practice.noEffectLong')) + '</p>' +
    (r ? '<div class="card" style="margin-bottom:14px"><h2>' + esc(t('cards.doneTitle')) + '</h2><div class="row">' +
      '<span class="chip">' + esc(t('cards.resGood')) + '' + r.good + '</span><span class="chip">' + esc(t('cards.resBad')) + '' + r.bad + '</span>' +
      '<span class="chip">' + esc(t('cards.resSkip')) + '' + r.skip + '</span></div>' +
      (done.wrong.length ? '<h3 style="margin-top:12px">' + esc(t('cards.wrong')) + '</h3>' + miniList([...new Set(done.wrong)].map(n => wordByNr(n)).filter(Boolean)) : '') + '</div>' : '') +
    '<div class="card"><div class="form-grid">' +
      '<label class="field span2">' + esc(t('cards.set')) + '<select id="c-set">' + opts(setOptions(), cfg.set) + '</select></label>' +
      '<label class="field span2">' + esc(t('cards.dir')) + '<select id="c-dir">' + opts([['de', 'DE → UK'], ['uk', 'UK → DE'], ['de-en', 'DE → EN'], ['en', 'EN → DE']], cfg.dir) + '</select></label>' +
      '<label class="field">' + esc(t('words.level')) + '<select id="c-lvl">' + opts([['', t('cards.all')]].concat(LEVELS), cfg.lvl) + '</select></label>' +
      '<label class="field">' + esc(t('words.pos')) + '<select id="c-type">' + opts([['', t('cards.all')]].concat(TYPES), cfg.type) + '</select></label>' +
      '<label class="field">' + esc(t('cards.count')) + '<select id="c-count">' + opts([[10, '10'], [20, '20'], [30, '30'], [50, '50'], [100, '100'], [0, t('cards.all')]], cfg.count) + '</select></label>' +
      '<div class="field" style="justify-content:flex-end"><label class="check"><input type="checkbox" id="c-shuffle"' + (cfg.shuffle ? ' checked' : '') + '> ' + esc(t('cards.shuffle')) + '</label>' +
        '<label class="check"><input type="checkbox" id="c-speak"' + (cfg.autoSpeak ? ' checked' : '') + '> ' + esc(t('cards.autoSpeak')) + '</label></div>' +
    '</div><div class="row" style="margin-top:14px"><span class="muted" id="c-avail"></span><span class="spacer"></span>' +
      '<button class="btn primary big" id="c-start">' + esc(t('cards.start')) + '</button></div></div>' +
    '<p class="muted small" style="text-align:center">' + esc(t('cards.keys')) + ' <span class="kbd">' + esc(t('cards.space')) + '</span> ' + esc(t('cards.keyShow')) + ' · <span class="kbd">1</span> ' + esc(t('cards.keyBad')) + ' · <span class="kbd">2</span> ' + esc(t('cards.keyGood')) + ' · <span class="kbd">→</span> ' + esc(t('cards.keySkip')) + '</p>';
  const avail = () => { el.querySelector('#c-avail').textContent = t('cards.avail') + collect().length; };
  const bind = (id, key, fn) => el.querySelector('#' + id).addEventListener('change', e => { cfg[key] = fn(e.target); saveJson('dwl.cardcfg', cfg); avail(); });
  bind('c-set', 'set', x => x.value); bind('c-dir', 'dir', x => x.value); bind('c-lvl', 'lvl', x => x.value); bind('c-type', 'type', x => x.value);
  bind('c-count', 'count', x => +x.value); bind('c-shuffle', 'shuffle', x => x.checked); bind('c-speak', 'autoSpeak', x => x.checked);
  avail();
  el.querySelector('#c-start').addEventListener('click', () => {
    let list = collect();
    if (!list.length) { toast(t('practice.emptySet')); return; }
    if (cfg.shuffle) shuffle(list);
    if (cfg.count) list = list.slice(0, cfg.count);
    start(list, setOptions().find(x => x[0] === cfg.set)[1]);
    renderCard();
  });
}

export async function render({ root }) {
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  await Promise.all([import('../../data/words.js').then(m => m.ready()), ensureProgress()]);
  cfg = Object.assign({ set: 'due', dir: 'de', lvl: '', type: '', count: 20, shuffle: true, autoSpeak: false }, loadJson('dwl.cardcfg', {}));
  if (!setOptions().some(x => x[0] === cfg.set)) cfg.set = 'due';
  el = document.createElement('div');
  root.innerHTML = '';
  root.appendChild(el);
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-c]');
    if (b) { action(b.getAttribute('data-c')); return; }
    const li = e.target.closest('[data-open]');
    if (li && !e.target.closest('[data-speak]')) {
      const box = li.closest('[data-list]');
      openWord(+li.getAttribute('data-open'), box ? box.getAttribute('data-list').split(',').map(Number) : null);
    }
  });
  const h = takeList();
  if (h) start(h.nrs, h.title); else if (session && session.i >= session.queue.length) session = null;
  renderCard();
  cleanup = [keys(e => {
    const s = session;
    if (!s || s.i >= s.queue.length) return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!s.shown) action('show'); }
    else if (e.key === '1' && s.shown) action('bad');
    else if (e.key === '2' && s.shown) action('good');
    else if (e.key === 'ArrowRight') action('skip');
  })];
}

export function destroy() { cleanup.forEach(fn => fn()); cleanup = []; el = null; }
