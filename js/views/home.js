// #home: today's numbers and one primary button into #learn; for new users a short
// "how it works" card (session 12), dismissable (dwl.helpSeen); links into «Слова».
import * as vocab from '../data/vocab.js';
import * as progress from '../data/progress.js';
import { getState } from '../core/auth.js';
import { t, getLang } from '../core/i18n.js';
import { esc } from '../core/dom.js';
import { loadJson, saveJson } from '../core/settings.js';

let off = null;

function corpusName() {
  const n = progress.corpusSize();
  const size = progress.corpusWords().length.toLocaleString(getLang() === 'en' ? 'en-GB' : 'uk-UA');
  return (n ? t('corpus.top', { n: n.toLocaleString() }) : t('corpus.all')) + ' · ' + t('corpus.words', { n: size });
}

export function syncLine() {
  const s = progress.syncInfo();
  if (progress.getMode() !== 'remote') return '';
  if (s.status === 'inactive') return `<div class="msg msg-error" role="alert">${esc(t('sync.inactive'))}</div>`;
  if (!s.pending) return s.error === 'not_migrated' ? `<div class="msg msg-error" role="alert">${esc(t('sync.notMigrated'))}</div>` : '';
  const key = s.status === 'offline' ? 'sync.offline' : s.error === 'not_deployed' ? 'sync.notDeployed' : s.status === 'error' ? 'sync.error' : 'sync.pending';
  return `<div class="msg ${s.status === 'error' ? 'msg-error' : 'msg-info'}" role="status">${esc(t(key, { n: s.pending }))}</div>`;
}

function helpCard() {
  if (loadJson('dwl.helpSeen', false)) return '';
  const step = (n, key) => `<li><b>${n}.</b> ${esc(t(key))}</li>`;
  return `<div class="card help-card" id="home-help"><div class="row"><h2 class="h3">${esc(t('help.card.title'))}</h2><span class="spacer"></span>
      <button type="button" class="icon-btn" id="home-help-x" aria-label="${esc(t('help.card.hide'))}" title="${esc(t('help.card.hide'))}">✕</button></div>
    <ol class="help-steps">${step(1, 'help.card.s1')}${step(2, 'help.card.s2')}${step(3, 'help.card.s3')}${step(4, 'help.card.s4')}</ol>
    <div class="row"><a class="btn small" href="#help">${esc(t('help.card.more'))}</a><button type="button" class="btn small ghost" id="home-help-ok">${esc(t('help.card.ok'))}</button></div></div>`;
}

async function draw(root) {
  const c = progress.counts();
  const act = await progress.todayActivity();
  const signedIn = progress.getMode() === 'remote';
  const now = new Date().toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'uk-UA', { weekday: 'long', day: 'numeric', month: 'long', timeZone: progress.tz() });
  const goalPct = Math.min(100, Math.round(100 * act.reviews / Math.max(1, act.goal)));
  const total = c.newLeft + c.learningNow + c.due + c.overdue;
  // Same counts as the status tabs of «Слова» (all words, not only the corpus).
  const mine = { learned: 0, learning: 0 };
  for (const id of progress.allCards().keys()) {
    const s = progress.status(id);
    if (!vocab.get(id)) continue;
    if (s === 'learned') mine.learned++; else if (s !== 'new') mine.learning++;
  }
  root.innerHTML = `
  <div class="page-head"><div>
    <h1>${esc(t('home.title'))}</h1>
    <div class="muted">${esc(now)} · ${esc(corpusName())}</div>
  </div>
  <a class="btn primary big" href="#learn" id="home-go">▶ ${esc(t('home.continue'))}${total ? ` (${total})` : ''}</a></div>
  ${syncLine()}
  ${helpCard()}
  ${signedIn ? '' : `<div class="msg msg-info" role="status">${esc(t('home.anon'))} <a href="#login">${esc(t('nav.login'))}</a></div>`}
  <div class="card home-today"><h2 class="h3">${esc(t('home.todayTitle'))}</h2>
    <ul class="today-list">
      <li><b>${esc(c.newLeft)}</b> ${esc(t('home.new'))} <span class="muted small">${esc(t('home.newHint', { n: progress.newLimit(), done: c.newToday }))}</span></li>
      <li><b>${esc(c.due + c.overdue + c.learningNow)}</b> ${esc(t('home.due'))}${c.overdue ? ` <span class="muted small">${esc(t('home.overdueHint', { n: c.overdue }))}</span>` : ''}</li>
    </ul>
    <div class="row"><b>${esc(t('home.goal'))}</b><span class="spacer"></span><span class="muted">${esc(t('home.goalOf', { n: act.reviews, goal: act.goal }))}</span></div>
    <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${goalPct}" aria-label="${esc(t('home.goal'))}"><i style="width:${goalPct}%"></i></div>
    <p class="muted small">${esc(t('home.explain'))} <a href="#help/learning">${esc(t('help.link'))}</a></p>
  </div>
  <h2 class="h3 home-sub">${esc(t('home.myWords'))}</h2>
  <div class="grid grid-3 home-words">
    <a class="card home-link" href="#vocab/learned"><b class="home-n">${esc(mine.learned)}</b><span><span class="dot st-5" aria-hidden="true"></span> ${esc(t('wl.status.learned'))} →</span></a>
    <a class="card home-link" href="#vocab/learning"><b class="home-n">${esc(mine.learning)}</b><span><span class="dot st-1" aria-hidden="true"></span> ${esc(t('wl.status.learning'))} →</span></a>
    <a class="card home-link" href="#vocab"><b class="home-n">${esc(vocab.size().toLocaleString(getLang() === 'en' ? 'en-GB' : 'uk-UA'))}</b><span>${esc(t('home.allWords'))} →</span></a>
  </div>
  <p class="muted small"><a href="${signedIn ? '#progress' : '#stats'}">${esc(t('progress.title'))} →</a> · <a href="#help">${esc(t('help.link'))}</a></p>`;
}

export async function render({ root }) {
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  await vocab.load();
  await progress.ensure();
  const el = document.createElement('div');
  root.innerHTML = '';
  root.appendChild(el);
  await draw(el);
  el.addEventListener('click', e => {
    if (e.target.closest('#home-help-x, #home-help-ok')) {
      saveJson('dwl.helpSeen', true);
      const card = el.querySelector('#home-help');
      if (card) card.remove();
      const go = el.querySelector('#home-go');
      if (go) go.focus();
    }
  });
  let pendingDraw = null;
  off = progress.onChange(() => {
    clearTimeout(pendingDraw);
    pendingDraw = setTimeout(() => { if (el.isConnected) draw(el); }, 150);
  });
  if (getState().session) progress.flush().catch(() => {});
}

export function destroy() { if (off) off(); off = null; }
