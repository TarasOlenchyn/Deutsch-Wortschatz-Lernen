// #practice/quiz (was #quiz): speed games with multiple choice. Records stay in this browser
// (dwl.quiz; syncing them to profiles.prefs is a later step). No FSRS effect.
import { t } from '../../core/i18n.js';
import { toast } from '../../core/dom.js';
import { loadJson, saveJson } from '../../core/settings.js';
import { speak, speakText } from '../../core/speech.js';
import { openWord } from '../word-detail.js';
import { esc, opts, fmtDate, today, LEVELS } from '../ui.js';
import { words, wordByNr, ensureProgress, makeQuestion, inSet, startList, keys } from './common.js';

const QUIZ_GAMES = () => [
  ['time', t('quiz.game.time')], ['survival', t('quiz.game.survival')], ['sprint', t('quiz.game.sprint')],
];
const QUIZ_TYPES = () => [
  ['mix', t('quiz.type.mix')], ['mc', 'DE → UK'], ['mc-de', 'UK → DE'], ['mc-en', 'DE → EN'], ['art', t('quiz.type.art')],
];

let el = null;
let cfg = null;
let rec = null;
let Q = null;
let tick = null;
let nav = null;
let cleanup = [];

function pool() {
  return words().filter(w => {
    if (!w.uk) return false;
    if (cfg.lvl && w.l !== cfg.lvl) return false;
    if (cfg.set !== 'all' && !inSet(w, cfg.set)) return false;
    if (cfg.type === 'art' && !(w.t === 'Substantiv' && w.a && !/,/.test(w.w))) return false;
    if (cfg.type === 'mc-en' && !w.en) return false;
    return true;
  });
}

function next() {
  const p = Q.pool;
  let w, type = cfg.type;
  for (let tries = 0; tries < 50; tries++) {
    w = p[Math.floor(Math.random() * p.length)];
    if (!Q.used.has(w.n)) break;
  }
  Q.used.add(w.n);
  if (type === 'mix') {
    const o = ['mc', 'mc-de'];
    if (w.en) o.push('mc-en');
    if (w.t === 'Substantiv' && w.a && !/,/.test(w.w)) o.push('art', 'art');
    type = o[Math.floor(Math.random() * o.length)];
  }
  Q.q = makeQuestion(w, type, p);
  Q.qStart = Date.now();
  Q.locked = false;
}

function start() {
  const p = pool();
  if (p.length < 8) { toast(t('quiz.tooFew')); return; }
  Q = { pool: p, used: new Set(), score: 0, streak: 0, bestStreak: 0, correct: 0, total: 0, lives: 3, start: Date.now(), mistakes: [], over: false, fb: null };
  next();
  renderQuiz();
  clearInterval(tick);
  tick = setInterval(timer, 100);
}

function timer() {
  if (!Q || Q.over || !el) { clearInterval(tick); return; }
  const now = Date.now();
  const bar = el.querySelector('#qz-bar');
  const lbl = el.querySelector('#qz-time');
  if (cfg.game === 'time') {
    const left = Math.max(0, 60000 - (now - Q.start));
    if (bar) bar.style.width = (100 * left / 60000) + '%';
    if (lbl) lbl.textContent = Math.ceil(left / 1000) + t('quiz.sec');
    if (!left) end();
  } else if (cfg.game === 'survival') {
    if (Q.locked) return;
    const left = Math.max(0, 10000 - (now - Q.qStart));
    if (bar) bar.style.width = (100 * left / 10000) + '%';
    if (lbl) lbl.textContent = Math.ceil(left / 1000) + t('quiz.sec');
    if (!left) quizAnswer(null);
  } else {
    const sec = (now - Q.start) / 1000;
    if (lbl) lbl.textContent = sec.toFixed(1) + t('quiz.sec');
    if (bar) bar.style.width = (100 * Q.total / 20) + '%';
  }
}

function quizAnswer(a) {
  if (!Q || Q.locked || Q.over) return;
  Q.locked = true;
  const q = Q.q;
  const ok = a !== null && !!q.check(a);
  Q.total++;
  if (ok) {
    Q.correct++; Q.streak++; Q.bestStreak = Math.max(Q.bestStreak, Q.streak);
    Q.score += 10 * Math.min(5, 1 + Math.floor(Q.streak / 5));
  } else {
    Q.streak = 0;
    Q.mistakes.push({ n: q.n, prompt: q.prompt, answer: q.answer });
    if (cfg.game === 'survival') Q.lives--;
  }
  Q.fb = { ok, a };
  renderQuiz();
  if (ok && (q.mode === 'art' || q.mode === 'mc-de')) speak(speakText(wordByNr(q.n)));
  setTimeout(() => {
    if (!Q || Q.over || !el) return;
    if ((cfg.game === 'survival' && Q.lives <= 0) || (cfg.game === 'sprint' && Q.total >= 20)) { end(); return; }
    Q.fb = null; next(); renderQuiz();
  }, ok ? 450 : 1400);
}

function end() {
  if (!Q || Q.over) return;
  Q.over = true; clearInterval(tick);
  Q.secs = (Date.now() - Q.start) / 1000;
  if (cfg.game === 'sprint') Q.score += Math.max(0, Math.round(120 - Q.secs)) * (Q.correct / 20 >= 0.5 ? 1 : 0);
  const key = cfg.game + '|' + cfg.type;
  const prev = rec[key];
  Q.record = !prev || Q.score > prev.best;
  if (Q.record && Q.score > 0) rec[key] = { best: Q.score, d: today(), streak: Q.bestStreak };
  rec._history = (rec._history || []).concat([{ d: today(), g: cfg.game, t: cfg.type, s: Q.score, c: Q.correct, n: Q.total }]).slice(-50);
  saveJson('dwl.quiz', rec);
  renderQuiz();
}

function renderQuiz() {
  if (!el) return;
  if (!Q) { renderSetup(); return; }
  if (Q.over) { renderResult(); return; }
  const q = Q.q, fb = Q.fb;
  const mult = Math.min(5, 1 + Math.floor(Q.streak / 5));
  el.innerHTML = '' +
    '<div class="flash-wrap">' +
      '<div class="quiz-hud">' +
        '<div><b>' + Q.score + '</b><span>' + esc(t('quiz.points')) + '</span></div>' +
        '<div><b>' + (Q.streak ? '🔥 ' + Q.streak : '0') + '</b><span>' + esc(t('quiz.streak')) + '' + (mult > 1 ? ' · ×' + mult : '') + '</span></div>' +
        (cfg.game === 'survival' ? '<div><b>' + '❤️'.repeat(Math.max(0, Q.lives)) + '<span style="opacity:.25">' + '❤️'.repeat(3 - Math.max(0, Q.lives)) + '</span></b><span>' + esc(t('quiz.lives')) + '</span></div>' : '') +
        (cfg.game === 'sprint' ? '<div><b>' + Q.total + ' / 20</b><span>' + esc(t('quiz.questions')) + '</span></div>' : '') +
        '<div><b id="qz-time">…</b><span>' + esc(t('quiz.time')) + '</span></div>' +
        '<button class="btn small ghost" id="qz-stop">' + esc(t('quiz.stop')) + '</button>' +
      '</div>' +
      '<div class="progress"><i id="qz-bar" style="width:100%"></i></div>' +
      '<div class="card quiz-card' + (fb ? (fb.ok ? ' flash-ok' : ' flash-bad') : '') + '">' +
        '<div class="test-q">' + q.prompt + '</div>' +
        '<div class="test-hint">' + esc({ mc: t('quiz.hint.mc'), 'mc-de': t('quiz.hint.mcDe'), 'mc-en': t('quiz.hint.mcEn'), art: t('quiz.hint.art') + q.hint }[q.mode] || '').replace(/&amp;/g, '&') + '</div>' +
        '<div class="choices' + (q.mode === 'art' ? ' art3' : '') + '">' + q.choices.map((c, i) => {
          let cls = 'btn';
          if (fb) {
            if (q.check(c.n)) cls += ' ok';
            else if (String(c.n) === String(fb.a)) cls += ' bad';
          }
          return '<button class="' + cls + '" data-qa="' + esc(c.n) + '"' + (fb ? ' disabled' : '') + '><span class="kbd">' + (i + 1) + '</span> ' + c.html + '</button>';
        }).join('') + '</div>' +
        (fb && !fb.ok ? '<div class="feedback bad">' + (fb.a === null ? t('quiz.timeUp') : '✗ ') + '' + esc(t('quiz.right')) + '<b>' + esc(q.answer) + '</b></div>' : '') +
      '</div>' +
    '</div>';
  el.querySelectorAll('[data-qa]').forEach(b => b.addEventListener('click', () => quizAnswer(b.getAttribute('data-qa'))));
  el.querySelector('#qz-stop').addEventListener('click', end);
  timer();
}

function recordsHtml() {
  const rows = QUIZ_GAMES().map(g => '<tr><td>' + esc(g[1].split(' — ')[0]) + '</td>' + QUIZ_TYPES().map(x => {
    const r = rec[g[0] + '|' + x[0]];
    return '<td>' + (r ? '<b>' + r.best + '</b><div class="muted small">' + fmtDate(r.d) + '</div>' : '<span class="muted">—</span>') + '</td>';
  }).join('') + '</tr>').join('');
  return '<div class="card" style="margin-top:14px"><h3>' + esc(t('quiz.records')) + '</h3><div style="overflow-x:auto"><table class="stats"><tr><th></th>' +
    QUIZ_TYPES().map(x => '<th>' + esc(x[1]) + '</th>').join('') + '</tr>' + rows + '</table></div></div>';
}

function renderSetup() {
  el.innerHTML = '' +
    '<div class="page-head"><div><h1>' + esc(t('quiz.title')) + '</h1><div class="muted">' + esc(t('quiz.subtitle')) + '</div></div></div>' +
    '<p class="muted">' + esc(t('practice.noEffectLong')) + '</p>' +
    '<div class="card"><div class="form-grid">' +
      '<label class="field span2">' + esc(t('quiz.game')) + '<select id="qz-game">' + opts(QUIZ_GAMES(), cfg.game) + '</select></label>' +
      '<label class="field span2">' + esc(t('quiz.type')) + '<select id="qz-type">' + opts(QUIZ_TYPES(), cfg.type) + '</select></label>' +
      '<label class="field span2">' + esc(t('words.level')) + '<select id="qz-lvl">' + opts([['', t('cards.all')]].concat(LEVELS), cfg.lvl) + '</select></label>' +
      '<label class="field span2">' + esc(t('test.words')) + '<select id="qz-set">' + opts([['all', t('practice.set.all')], ['studied', t('practice.set.studied')], ['hard', t('practice.set.hard')]], cfg.set) + '</select></label>' +
    '</div><div class="row" style="margin-top:14px"><span class="muted" id="qz-avail"></span><span class="spacer"></span>' +
      '<button class="btn primary big" id="qz-start">' + esc(t('quiz.start')) + '</button></div></div>' +
    '<p class="muted small" style="text-align:center">' + esc(t('quiz.keys1')) + ' <span class="kbd">1</span>–<span class="kbd">4</span> ' + esc(t('quiz.keys2')) + '</p>' +
    recordsHtml();
  const avail = () => { el.querySelector('#qz-avail').textContent = t('quiz.avail') + pool().length; };
  ['game', 'type', 'lvl', 'set'].forEach(k => el.querySelector('#qz-' + k).addEventListener('change', e => { cfg[k] = e.target.value; saveJson('dwl.quizcfg', cfg); avail(); }));
  avail();
  el.querySelector('#qz-start').addEventListener('click', start);
}

function renderResult() {
  const best = rec[cfg.game + '|' + cfg.type];
  const uniq = [...new Map(Q.mistakes.map(m => [m.n, m])).values()];
  el.innerHTML = '' +
    '<div class="flash-wrap"><div class="card" style="text-align:center">' +
      (Q.record && Q.score > 0 ? '<div style="font-size:42px">🏆</div><h2>' + esc(t('quiz.record')) + '</h2>' : '<div style="font-size:42px">🎯</div><h2>' + esc(t('quiz.over')) + '</h2>') +
      '<div class="quiz-hud" style="justify-content:center">' +
        '<div><b>' + Q.score + '</b><span>' + esc(t('quiz.points')) + '</span></div>' +
        '<div><b>' + Q.correct + ' / ' + Q.total + '</b><span>' + esc(t('quiz.correct')) + '</span></div>' +
        '<div><b>🔥 ' + Q.bestStreak + '</b><span>' + esc(t('quiz.bestStreak')) + '</span></div>' +
        '<div><b>' + Math.round(Q.secs) + '' + esc(t('quiz.sec')) + '</b><span>' + esc(t('quiz.time')) + '</span></div>' +
        '<div><b>' + (best ? best.best : 0) + '</b><span>' + esc(t('quiz.best')) + '</span></div>' +
      '</div>' +
      '<div class="row" style="justify-content:center;margin-top:12px">' +
        '<button class="btn primary big" id="qz-again">' + esc(t('quiz.again')) + '</button>' +
        '<button class="btn big" id="qz-setup">' + esc(t('quiz.setup')) + '</button>' +
        (uniq.length ? '<button class="btn big" id="qz-learn">🃏 ' + esc(t('practice.mistakesAsCards')) + '</button>' : '') +
      '</div></div>' +
    (uniq.length ? '<div class="card" style="margin-top:14px"><h3>' + esc(t('quiz.mistakes')) + '</h3><table class="res-table">' + uniq.map(m =>
      '<tr><td>' + m.prompt + '</td><td><b>' + esc(m.answer) + '</b></td><td><button class="btn small ghost" data-open="' + m.n + '">' + esc(t('test.aboutWord')) + '</button></td></tr>').join('') +
      '</table></div>' : '') +
    '</div>';
  el.querySelector('#qz-again').addEventListener('click', start);
  el.querySelector('#qz-setup').addEventListener('click', () => { Q = null; renderQuiz(); });
  const ln = el.querySelector('#qz-learn');
  if (ln) ln.addEventListener('click', () => { startList(uniq.map(m => m.n), t('practice.mistakesQuiz')); Q = null; nav('#practice/cards'); });
}

export async function render({ root, navigate }) {
  nav = navigate;
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  await Promise.all([import('../../data/words.js').then(m => m.ready()), ensureProgress()]);
  cfg = Object.assign({ game: 'time', type: 'mix', lvl: '', set: 'all' }, loadJson('dwl.quizcfg', {}));
  if (cfg.set === 'learned') cfg.set = 'studied';
  rec = loadJson('dwl.quiz', {});
  Q = null;
  el = document.createElement('div');
  root.innerHTML = '';
  root.appendChild(el);
  el.addEventListener('click', e => {
    const li = e.target.closest('[data-open]');
    if (li) openWord(+li.getAttribute('data-open'));
  });
  renderQuiz();
  cleanup = [keys(e => {
    if (Q && !Q.over && !Q.locked && ['1', '2', '3', '4'].includes(e.key)) {
      const c = Q.q.choices[+e.key - 1]; if (c) quizAnswer(String(c.n));
    }
  })];
}

export function destroy() { cleanup.forEach(fn => fn()); cleanup = []; clearInterval(tick); Q = null; el = null; }
