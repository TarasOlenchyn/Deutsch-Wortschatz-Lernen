// «Як це працює» (#help, #help/<section>), session 12: one page that says where each
// function is and what it does — learning (FSRS), the word list, the word card, own lists,
// where the words come from, free practice. All text via i18n (help.*).
import { t } from '../core/i18n.js';
import { esc } from '../core/dom.js';
import { getState } from '../core/auth.js';

// [section id, paragraph count, [link href, link label key] …]
const SECTIONS = [
  ['learning', 6, [['#learn', 'help.go.learn'], ['#settings', 'help.go.settings', 'anon'], ['#account', 'help.go.settings', 'auth']]],
  ['words', 3, [['#vocab', 'help.go.words'], ['#vocab/learned', 'help.go.learned']]],
  ['wcard', 2, []],
  ['lists', 6, [['#vocab', 'help.go.words'], ['#lists', 'pl.title']]],
  ['source', 4, [['#add', 'help.go.add']]],
  ['practice', 2, [['#practice/cards', 'nav.cards'], ['#practice/test', 'nav.test'], ['#practice/quiz', 'nav.quiz']]],
];
// Where is what: [place label key, route, what it does key]
const WHERE = [
  ['nav.home', '#home', 'help.where.home'],
  ['nav.learn', '#learn', 'help.where.learn'],
  ['nav.vocab', '#vocab', 'help.where.words'],
  ['nav.lists', '#lists', 'help.where.lists'],
  ['nav.stats', '#progress', 'help.where.progress'],
  ['nav.leaderboard', '#leaderboard', 'help.where.leaderboard'],
  ['nav.account', '#account', 'help.where.account'],
];
const RATINGS = ['again', 'hard', 'good', 'easy'];

export async function render({ root, arg }) {
  const signedIn = !!getState().session;
  const where = WHERE.map(([label, href, what]) => {
    const h = href === '#progress' && !signedIn ? '#stats' : href === '#account' && !signedIn ? '#settings' : href;
    return `<tr><th scope="row"><a href="${h}">${esc(t(label))}</a></th><td>${esc(t(what))}</td></tr>`;
  }).join('');
  const sec = ([id, n, links]) => {
    const ps = [];
    for (let i = 1; i <= n; i++) ps.push(`<p>${esc(t(`help.${id}.p${i}`))}</p>`);
    const rates = id === 'learning' ? `<dl class="help-rates">${RATINGS.map(r =>
      `<dt><span class="rate-tag rate-${r}">${esc(t('learn.rate.' + r))}</span></dt><dd>${esc(t('help.rate.' + r))}</dd>`).join('')}</dl>` : '';
    const ls = links.filter(l => !l[2] || (l[2] === 'auth') === signedIn)
      .map(([href, key]) => `<a class="btn small" href="${href}">${esc(t(key))}</a>`).join('');
    return `<section class="card help-sec" id="help-${id}" tabindex="-1" aria-labelledby="help-${id}-h">
      <h2 id="help-${id}-h">${esc(t(`help.${id}.title`))}</h2>
      ${ps.slice(0, 2).join('')}${rates}${ps.slice(2).join('')}
      ${ls ? `<div class="row">${ls}</div>` : ''}</section>`;
  };
  root.innerHTML = `<div class="help-page">
    <div class="page-head"><div><h1>${esc(t('help.title'))}</h1><div class="muted">${esc(t('help.subtitle'))}</div></div></div>
    <nav class="card help-toc" aria-label="${esc(t('help.toc'))}"><ol>
      <li><a href="#help/where">${esc(t('help.where.title'))}</a></li>
      ${SECTIONS.map(([id]) => `<li><a href="#help/${id}">${esc(t(`help.${id}.title`))}</a></li>`).join('')}
    </ol></nav>
    <section class="card help-sec" id="help-where" tabindex="-1" aria-labelledby="help-where-h">
      <h2 id="help-where-h">${esc(t('help.where.title'))}</h2>
      <div class="table-wrap"><table class="stats help-where"><tbody>${where}</tbody></table></div>
    </section>
    ${SECTIONS.map(sec).join('')}
  </div>`;
  if (arg) {
    const target = root.querySelector('#help-' + CSS.escape(arg));
    if (target) { target.scrollIntoView({ block: 'start' }); target.focus({ preventScroll: true }); }
  }
}

export function destroy() {}
