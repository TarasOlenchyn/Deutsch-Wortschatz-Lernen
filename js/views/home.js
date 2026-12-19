// #home: «Продовжити вивчення слів» — today's numbers and one primary button into #learn.
import * as vocab from '../data/vocab.js';
import * as progress from '../data/progress.js';
import { getState } from '../core/auth.js';
import { t, getLang } from '../core/i18n.js';
import { esc } from '../core/dom.js';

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

async function draw(root) {
  const c = progress.counts();
  const act = await progress.todayActivity();
  const signedIn = progress.getMode() === 'remote';
  const now = new Date().toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'uk-UA', { weekday: 'long', day: 'numeric', month: 'long', timeZone: progress.tz() });
  const goalPct = Math.min(100, Math.round(100 * act.reviews / Math.max(1, act.goal)));
  const total = c.newLeft + c.learningNow + c.due + c.overdue;
  const tile = (n, label, hint) => `<div class="tile"><b>${esc(n)}</b><span>${esc(label)}</span>${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</div>`;
  root.innerHTML = `
  <div class="page-head"><div>
    <h1>${esc(t('home.title'))}</h1>
    <div class="muted">${esc(now)} · ${esc(corpusName())}</div>
  </div>
  <a class="btn primary big" href="#learn" id="home-go">▶ ${esc(t('home.continue'))}${total ? ` (${total})` : ''}</a></div>
  ${syncLine()}
  ${signedIn ? '' : `<div class="msg msg-info" role="status">${esc(t('home.anon'))} <a href="#login">${esc(t('nav.login'))}</a></div>`}
  <div class="stat-tiles">
    ${tile(c.newLeft, t('home.new'), t('home.newHint', { n: progress.newLimit(), done: c.newToday }))}
    ${tile(c.learning, t('home.learning'), c.learningNow ? t('home.learningNow', { n: c.learningNow }) : '')}
    ${tile(c.due, t('home.due'))}
    ${tile(c.overdue, t('home.overdue'))}
    ${tile(act.reviews + ' / ' + act.goal, t('home.today'), t('home.todayHint', { again: act.again }))}
  </div>
  <div class="card home-goal"><div class="row"><b>${esc(t('home.goal'))}</b><span class="spacer"></span><span class="muted">${goalPct}%</span></div>
    <div class="progress"><i style="width:${goalPct}%"></i></div>
    <p class="muted small">${esc(t('home.explain'))}</p>
  </div>
  <div class="grid grid-3" style="margin-top:14px">
    <a class="card home-link" href="#practice/cards"><h2 class="h3">🃏 ${esc(t('nav.cards'))}</h2><p class="muted small">${esc(t('home.practiceHint'))}</p></a>
    <a class="card home-link" href="#practice/test"><h2 class="h3">✍️ ${esc(t('nav.test'))}</h2><p class="muted small">${esc(t('home.practiceHint'))}</p></a>
    <a class="card home-link" href="#practice/quiz"><h2 class="h3">🎯 ${esc(t('nav.quiz'))}</h2><p class="muted small">${esc(t('home.practiceHint'))}</p></a>
  </div>
  <p class="muted small">${esc(t('home.stats', { studied: c.studied, learned: c.learned, unstudied: c.unstudied }))}
    ${signedIn ? ` · <a href="#progress">${esc(t('progress.title'))} →</a>` : ''}</p>`;
}

export async function render({ root }) {
  root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  await vocab.load();
  await progress.ensure();
  const el = document.createElement('div');
  root.innerHTML = '';
  root.appendChild(el);
  await draw(el);
  let pendingDraw = null;
  off = progress.onChange(() => {
    clearTimeout(pendingDraw);
    pendingDraw = setTimeout(() => { if (el.isConnected) draw(el); }, 150);
  });
  if (getState().session) progress.flush().catch(() => {});
}

export function destroy() { if (off) off(); off = null; }
