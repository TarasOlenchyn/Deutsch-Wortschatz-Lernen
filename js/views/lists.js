// «Добірки» (#lists, #lists/<id>), session 13: the public section of word lists made by
// users (platform philosophy, docs/ROADMAP.md). Everyone, also anonymous visitors, browses
// the published lists and opens one; learning goes through #learn/list/<id> (the account
// queue get_list_queue when signed in, the local queue otherwise); signed-in users copy a
// list into «Мої добірки». Owners publish their own list from «Слова» → 📁 → manage.
// Admins see the hidden lists and hide / unhide a list (admin_hide_list checks is_admin()).
import { t } from '../core/i18n.js';
import { esc, toast } from '../core/dom.js';
import { supabase } from '../core/supabase.js';
import { getState } from '../core/auth.js';
import { errorText } from '../core/errors.js';
import * as vocab from '../data/vocab.js';
import * as lists from '../data/lists.js';
import { locale, fmtDate, headHtml, trHtml, speakBtn, speakText, dotHtml } from './ui.js';

const PAGE = 30;
let S = null;
const num = n => Number(n || 0).toLocaleString(locale());

let adminFor = null, adminP = null;
/** Display only: the database checks is_admin() in every admin RPC. */
function isAdmin() {
  const st = getState();
  const uid = st.session && st.user ? st.user.id : null;
  if (!uid) return Promise.resolve(false);
  if (adminFor !== uid) {
    adminFor = uid;
    adminP = supabase.rpc('is_admin').then(r => r.data === true, () => false);
  }
  return adminP;
}

export async function render({ root, arg, navigate }) {
  const id = /^\d+$/.test(arg) ? +arg : null;
  S = { root, navigate, q: '', offset: 0, hidden: false, seq: 0, admin: await isAdmin() };
  if (id != null) return renderOne(id);
  return renderBrowse();
}

// ---- Browse --------------------------------------------------------------------------------

async function renderBrowse() {
  const st = S;
  const signedIn = !!getState().session;
  st.root.innerHTML = `
  <div class="page-head"><div><h1>${esc(t('pl.title'))}</h1>
    <div class="muted small">${esc(t('pl.subtitle'))} · <a href="#help/lists">${esc(t('help.link'))}</a></div></div></div>
  <div class="card row pl-tools">
    <input type="search" id="pl-q" maxlength="60" placeholder="${esc(t('pl.search'))}" aria-label="${esc(t('pl.search'))}" autocomplete="off">
    ${st.admin ? `<label class="row small"><input type="checkbox" id="pl-hidden"> ${esc(t('pl.admin.showHidden'))}</label>` : ''}
  </div>
  <p class="muted small">${esc(signedIn ? t('pl.publishHint') : t('pl.anonHint'))}</p>
  <div id="pl-rows"><div class="loading">${esc(t('common.loading'))}</div></div>
  <div class="row av-pager" id="pl-pager"></div>`;
  let timer = null;
  st.root.querySelector('#pl-q').addEventListener('input', e => {
    clearTimeout(timer);
    timer = setTimeout(() => { st.q = e.target.value.trim(); st.offset = 0; loadPage(); }, 250);
  });
  const hid = st.root.querySelector('#pl-hidden');
  if (hid) hid.addEventListener('change', () => { st.hidden = hid.checked; st.offset = 0; loadPage(); });
  st.root.querySelector('#pl-pager').addEventListener('click', e => {
    const b = e.target.closest('[data-page]');
    if (!b) return;
    st.offset = Math.max(0, st.offset + (b.dataset.page === 'next' ? PAGE : -PAGE));
    loadPage();
  });
  await loadPage();
}

async function loadPage() {
  const st = S;
  const my = ++st.seq;
  let data = null, err = null;
  try { data = await lists.browse({ q: st.q, limit: PAGE, offset: st.offset, hidden: st.hidden }); } catch (e) { err = e; }
  if (st !== S || my !== st.seq || !st.root.isConnected) return;
  const box = st.root.querySelector('#pl-rows');
  const pager = st.root.querySelector('#pl-pager');
  if (err || !data) {
    box.innerHTML = `<div class="msg msg-error" role="alert">${esc(err ? errorText(err) : t('pl.unavailable'))}</div>`;
    pager.innerHTML = '';
    return;
  }
  if (!data.rows.length) {
    box.innerHTML = `<div class="card"><p class="muted">${esc(st.q ? t('pl.noMatch') : t('pl.empty'))}</p></div>`;
    pager.innerHTML = '';
    return;
  }
  box.innerHTML = `<ul class="pl-list">${data.rows.map(r => `<li class="card">
      <a class="pl-name" href="#lists/${r.id}">📁 ${esc(r.name)}</a>
      ${r.own ? `<span class="chip">${esc(t('pl.mine'))}</span>` : ''}
      <div class="muted small">${esc(t('pl.meta', { author: r.author, n: num(r.words), date: fmtDate(r.published_at) }))}</div>
      ${r.hidden_reason ? `<div class="msg msg-error small">${esc(t('pl.hiddenBy', { reason: r.hidden_reason }))}</div>` : ''}
    </li>`).join('')}</ul>`;
  const from = st.offset + 1, to = st.offset + data.rows.length;
  pager.innerHTML = data.total > PAGE ? `<span class="muted">${esc(t('au.range', { from: num(from), to: num(to), total: num(data.total) }))}</span>
    <span class="spacer"></span>
    <button class="btn small" type="button" data-page="prev"${st.offset <= 0 ? ' disabled' : ''}>${esc(t('au.prev'))}</button>
    <button class="btn small" type="button" data-page="next"${to >= data.total ? ' disabled' : ''}>${esc(t('au.next'))}</button>`
    : `<span class="muted small">${esc(t('pl.count', { n: num(data.total) }))}</span>`;
}

// ---- One list --------------------------------------------------------------------------------

async function renderOne(id) {
  const st = S;
  st.root.innerHTML = `<div class="loading">${esc(t('common.loading'))}</div>`;
  let l = null, err = null;
  try { [l] = await Promise.all([lists.openPublic(id), vocab.load()]); } catch (e) { err = e; }
  if (st !== S || !st.root.isConnected) return;
  const back = `<a class="btn small ghost" href="#lists">← ${esc(t('pl.title'))}</a>`;
  if (err || !l) {
    st.root.innerHTML = `<div class="flash-wrap"><div class="msg msg-error" role="alert">${esc(err ? errorText(err) : t('lists.notFound'))}</div>${back}</div>`;
    return;
  }
  const signedIn = !!getState().session;
  const words = l.words.map(v => vocab.get(v)).filter(Boolean).map(vocab.toLegacy);
  let note = '';
  if (l.hidden) note = `<div class="msg msg-error">${esc(t('pl.hiddenBy', { reason: l.hidden_reason || '—' }))}</div>`;
  else if (l.own && !l.is_public) note = `<div class="msg msg-info">${esc(t('pl.privateOwn'))}</div>`;
  const actions = [
    words.length ? `<a class="btn primary" href="#learn/list/${l.id}">▶ ${esc(t('lists.learn'))}</a>` : '',
    signedIn && !l.own ? `<button type="button" class="btn" id="pl-copy">＋ ${esc(t('pl.copy'))}</button>` : '',
    l.own ? `<a class="btn" href="#vocab/list/${l.id}">${esc(t('pl.manage'))}</a>` : '',
    st.admin && l.is_public ? `<button type="button" class="btn ghost danger" id="pl-hide">${esc(t(l.hidden ? 'pl.admin.unhide' : 'pl.admin.hide'))}</button>` : '',
  ].filter(Boolean).join('');
  st.root.innerHTML = `
  <div class="row">${back}</div>
  <div class="page-head"><div><h1>📁 ${esc(l.name)}</h1>
    <div class="muted small">${esc(t('pl.meta', { author: l.author, n: num(words.length), date: fmtDate(l.published_at) }))}</div></div></div>
  ${note}
  <div class="row pl-actions">${actions}</div>
  ${!signedIn ? `<p class="muted small">${esc(t('pl.anonLearn'))} <a href="#login/lists/${l.id}">${esc(t('nav.login'))}</a></p>` : ''}
  <div class="card">${words.length ? `<ul class="mini-list pl-words">${words.map(w => `<li>
      ${dotHtml(w.n)}<a class="w" href="#word/${w.n}">${headHtml(w)}</a><span class="t">${trHtml(w)}</span>${speakBtn(speakText(w))}</li>`).join('')}</ul>`
    : `<p class="muted">${esc(t('pl.noWords'))}</p>`}</div>`;

  const copyBtn = st.root.querySelector('#pl-copy');
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    copyBtn.disabled = true;
    try {
      const mine = await lists.copy(l.id);
      toast(t('pl.copied', { name: mine ? mine.name : l.name }));
      if (mine) st.navigate('#vocab/list/' + mine.id);
    } catch (e) {
      copyBtn.disabled = false;
      toast(e && e.code === '54000' ? t('lists.limitLists', { n: lists.MAX_LISTS }) : errorText(e));
    }
  });
  const hideBtn = st.root.querySelector('#pl-hide');
  if (hideBtn) hideBtn.addEventListener('click', async () => {
    let reason = null;
    if (!l.hidden) {
      reason = prompt(t('pl.admin.reason'));
      if (reason == null) return;
      reason = reason.trim();
      if (!reason) { toast(t('pl.admin.reasonNeeded')); return; }
    }
    hideBtn.disabled = true;
    try {
      await lists.adminHide(l.id, !l.hidden, reason);
      toast(t(l.hidden ? 'pl.admin.unhidden' : 'pl.admin.hidden'));
      if (st === S) renderOne(l.id);
    } catch (e) { hideBtn.disabled = false; toast(errorText(e)); }
  });
}

export function destroy() { S = null; }
