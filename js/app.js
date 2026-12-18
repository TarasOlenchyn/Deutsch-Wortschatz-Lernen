/* Deutsch Wortschatz lernen — логіка додатку.
   Дані: словник із Supabase (public.vocabulary) через js/data/vocab.js
   (IndexedDB + data/vocab-snapshot.json + дельта-синхронізація, ADR 0001).
   Прогрес, власні слова й правки зберігаються в localStorage. */
(function () {
  'use strict';

  /* =====================================================================
     Константи і стан
     ===================================================================== */
  const LS = {
    progress: 'dwl.progress', custom: 'dwl.custom', over: 'dwl.overrides',
    settings: 'dwl.settings', log: 'dwl.log', tests: 'dwl.tests', filter: 'dwl.filter',
  };
  const DEFAULTS = {
    newPerDay: 10, maxReviews: 50, newLevel: '', newType: '', newTheme: '',
    intervals: [0, 1, 3, 7, 14, 30], trLang: 'uk', theme: 'auto', audio: 'auto', rate: 0.9,
  };
  const FIELDS = ['n', 'w', 'a', 'p', 't', 'l', 'h', 'uk', 'en', 'ipa', 'prt', 'prf', 'stg', 'rek', 'bde', 'buk', 'th', 'no'];
  const EDITABLE = FIELDS.filter(f => f !== 'n');
  const DEREWO_URL = 'https://www.ids-mannheim.de/digspra/kl/projekte/methoden/derewo/';
  const LEVELS = ['A1', 'A2', 'B1', 'B2+'];
  const LVL_ORDER = { A1: 1, A2: 2, B1: 3, 'B2+': 4 };
  const TYPES = ['Substantiv', 'Verb', 'Adjektiv', 'Adverb', 'Präposition', 'Pronomen', 'Konjunktion', 'Interjektion', 'Numerale', 'Artikel', 'Partikel', 'Wendung'];
  const TYPE_UK = {
    Substantiv: 'іменник', Verb: 'дієслово', Adjektiv: 'прикметник', Adverb: 'прислівник', Präposition: 'прийменник',
    Pronomen: 'займенник', Konjunktion: 'сполучник', Interjektion: 'вигук', Numerale: 'числівник', Artikel: 'артикль',
    Partikel: 'частка', Wendung: 'зворот',
  };
  const STATUS = ['Neu', 'Lerne', 'Lerne', 'Festigen', 'Festigen', 'Kann ich'];
  const STATUS_UK = { Neu: 'нове', Lerne: 'вчу', Festigen: 'закріплюю', 'Kann ich': 'знаю' };

  const S = {
    words: [], byNr: new Map(), base: new Map(),
    progress: load(LS.progress, {}), custom: load(LS.custom, []), over: load(LS.over, {}),
    settings: Object.assign({}, DEFAULTS, load(LS.settings, {})),
    log: load(LS.log, {}), tests: load(LS.tests, []),
    filter: Object.assign({ q: '', lvl: '', type: '', status: '', theme: '', sort: 'nr', dir: 1 }, load(LS.filter, {})),
    shown: 100, listCache: null, modalList: null, session: null, test: null, view: '',
  };
  const collator = new Intl.Collator('de', { sensitivity: 'base' });
  const $app = document.getElementById('app');

  /* =====================================================================
     Утиліти
     ===================================================================== */
  function load(k, def) {
    try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; }
  }
  function save(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('Не вдалося зберегти дані в браузері'); }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function dateStr(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return dateStr(new Date()); }
  function addDays(s, n) { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return dateStr(d); }
  function fmtDate(s) { if (!s) return '—'; const [y, m, d] = s.split('-'); return d + '.' + m + '.' + y; }
  function fold(s) {
    return String(s || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, 2600);
  }
  function opts(list, val, labelFn) {
    return list.map(o => {
      const v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : (labelFn ? labelFn(o) : o);
      return '<option value="' + esc(v) + '"' + (String(v) === String(val) ? ' selected' : '') + '>' + esc(l) + '</option>';
    }).join('');
  }
  function download(name, text, type) {
    const blob = new Blob([text], { type: type || 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* =====================================================================
     Дані
     ===================================================================== */
  // Words come from js/data/vocab.js (module script); it announces itself with 'dwl:vocab'.
  function vocabWords() {
    return new Promise((resolve, reject) => {
      const go = () => window.DWLVocab.load().then(resolve, reject);
      if (window.DWLVocab) { go(); return; }
      window.addEventListener('dwl:vocab', go, { once: true });
      setTimeout(() => { if (!window.DWLVocab) reject(new Error('js/data/vocab.js did not load')); }, 20000);
    });
  }
  // Local custom words used ids max+1, which collide with shared ids from 12241 on.
  // Move them (and their progress) to 1,000,001+ once; a backup is kept first.
  const CUSTOM_BASE = 1000000;
  function remapCustomIds() {
    const old = S.custom.filter(c => +c.n <= CUSTOM_BASE);
    if (!old.length) return;
    try {
      localStorage.setItem('dwl.backup.customRemap', JSON.stringify({ at: new Date().toISOString(), custom: S.custom, progress: S.progress }));
    } catch (e) { console.warn('custom remap: no backup possible, skipped', e); return; }
    let next = nextCustomNr();
    for (const c of old) {
      const from = c.n, to = next++;
      c.n = to;
      if (S.progress[from]) { S.progress[to] = S.progress[from]; delete S.progress[from]; }
    }
    save(LS.custom, S.custom); save(LS.progress, S.progress);
  }
  function nextCustomNr() { return S.custom.reduce((m, c) => Math.max(m, +c.n || 0), CUSTOM_BASE) + 1; }

  async function loadData() {
    remapCustomIds();
    const list = await vocabWords();
    for (const w of list) {
      S.base.set(w.n, Object.assign({}, w));
      S.words.push(w);
    }
    for (const [n, o] of Object.entries(S.over)) {
      const w = S.words.find(x => x.n === +n);
      if (w) Object.assign(w, o, { edited: true });
    }
    for (const c of S.custom) S.words.push(Object.assign({}, c, { custom: true }));
    S.words.forEach(prep);
    S.words.forEach(w => S.byNr.set(w.n, w));
  }
  function prep(w) {
    w.h = +w.h || 0;
    w.fr = +w.fr || 0; w.fk = +w.fk || 0;
    w._k = Forms.lookupWord(w.w).toLowerCase();
    w._s = fold([w.w, w.a ? w.a + ' ' + w.w : '', w.uk, w.en, w.p, w.th, w.no].join(' | '));
  }
  function themes() {
    const set = new Set();
    S.words.forEach(w => String(w.th || '').split(/\s*,\s*/).forEach(t => t && set.add(t)));
    return [...set].sort(collator.compare);
  }

  /* =====================================================================
     Інтервальне повторення (як у таблиці: Stufe 0–5)
     ===================================================================== */
  function prog(n) { return S.progress[n] || null; }
  function stage(n) { const p = prog(n); return p && p.s ? p.s : 0; }
  function errors(n) { const p = prog(n); return p && p.f ? p.f : 0; }
  function nextDate(n) {
    const p = prog(n);
    if (!p || !p.s || !p.d) return '';
    return addDays(p.d, +S.settings.intervals[p.s] || 0);
  }
  function isDue(n) { const d = nextDate(n); return !!d && d <= today(); }
  function statusOf(n) { return STATUS[stage(n)] || 'Neu'; }

  function rate(n, kind) {
    const t = today();
    const p = Object.assign({ s: 0, d: '', f: 0 }, S.progress[n] || {});
    if (kind === 'reset') { delete S.progress[n]; save(LS.progress, S.progress); afterRate(); return; }
    if (kind === 'new') { p.s = 1; p.first = p.first || t; }
    else if (kind === 'known') { p.s = 5; p.first = p.first || t; }
    else if (kind === 'good') { p.s = Math.min(5, (p.s || 0) + 1); p.first = p.first || t; }
    else if (kind === 'bad') { p.s = 1; p.f = (p.f || 0) + 1; p.first = p.first || t; }
    else if (kind === 'error') { p.f = (p.f || 0) + 1; save(LS.progress, Object.assign(S.progress, { [n]: p })); return; }
    p.d = t;
    S.progress[n] = p;
    S.log[t] = (S.log[t] || 0) + 1;
    save(LS.progress, S.progress); save(LS.log, S.log);
    afterRate();
  }
  function afterRate() { S.listCache = null; updateBadge(); }

  function todayPlan() {
    const t = today();
    const due = S.words.filter(w => isDue(w.n)).sort((a, b) => nextDate(a.n).localeCompare(nextDate(b.n)) || a.n - b.n);
    let reviewedToday = 0, newToday = 0, learning = 0, known = 0;
    for (const [, p] of Object.entries(S.progress)) {
      if (p.d === t) reviewedToday++;
      if (p.first === t) newToday++;
      if (p.s >= 1 && p.s <= 4) learning++;
      if (p.s === 5) known++;
    }
    const st = S.settings;
    const remainingNew = Math.max(0, (+st.newPerDay || 0) - newToday);
    const newList = S.words.filter(w => !stage(w.n)
      && (!st.newLevel || w.l === st.newLevel)
      && (!st.newType || w.t === st.newType)
      && (!st.newTheme || String(w.th || '').split(/\s*,\s*/).includes(st.newTheme)))
      .sort((a, b) => a.n - b.n).slice(0, remainingNew);
    return { due: due.slice(0, +st.maxReviews || 50), dueTotal: due.length, newList, reviewedToday, newToday, learning, known };
  }
  function updateBadge() {
    const b = document.getElementById('badge-today');
    const p = todayPlan();
    const n = p.due.length + p.newList.length;
    b.hidden = !n; b.textContent = n;
  }

  /* =====================================================================
     Вимова
     ===================================================================== */
  let germanVoice = null;
  function pickVoice() {
    if (!('speechSynthesis' in window)) return;
    const vs = speechSynthesis.getVoices();
    germanVoice = vs.find(v => /^de(-|_)DE/i.test(v.lang) && /google|natural|online/i.test(v.name))
      || vs.find(v => /^de(-|_)DE/i.test(v.lang)) || vs.find(v => /^de/i.test(v.lang)) || null;
  }
  if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }

  function browserSpeak(text) {
    if (!('speechSynthesis' in window)) { toast('Браузер не підтримує синтез мовлення'); return; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'de-DE'; u.rate = +S.settings.rate || 0.9;
    if (germanVoice) u.voice = germanVoice;
    speechSynthesis.speak(u);
  }
  let audioEl = null;
  function speak(text) {
    text = String(text || '').replace(/\(sich\)/g, 'sich').replace(/[()]/g, '').trim().slice(0, 190);
    if (!text) return;
    if (S.settings.audio === 'browser') return browserSpeak(text);
    try {
      if (audioEl) audioEl.pause();
      audioEl = new Audio('https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=de&ttsspeed=' +
        (+S.settings.rate < 0.8 ? '0.24' : '1') + '&q=' + encodeURIComponent(text));
      audioEl.onerror = () => browserSpeak(text);
      const pr = audioEl.play();
      if (pr && pr.catch) pr.catch(() => browserSpeak(text));
    } catch (e) { browserSpeak(text); }
  }
  function speakText(w) {
    const head = String(w.w).split(',')[0].trim();
    return w.a ? w.a + ' ' + head : head;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-speak]');
    if (b) { e.stopPropagation(); e.preventDefault(); speak(b.getAttribute('data-speak')); }
  });
  function speakBtn(text, title) {
    return '<button class="speak" type="button" title="' + esc(title || 'Вимова') + '" data-speak="' + esc(text) + '">🔊</button>';
  }

  /* =====================================================================
     Відображення слова
     ===================================================================== */
  function headHtml(w) {
    const word = esc(w.w);
    if (w.a) return '<span class="art ' + w.a + '">' + w.a + '</span> <span class="' + w.a + '">' + word + '</span>';
    return word;
  }
  function trHtml(w, mode) {
    mode = mode || S.settings.trLang;
    if (mode === 'en') return esc(w.en || w.uk);
    if (mode === 'both') return esc(w.uk) + (w.en ? '<span class="en">' + esc(w.en) + '</span>' : '');
    return esc(w.uk || w.en);
  }
  function lvlChip(l) { return l ? '<span class="chip lvl-' + esc(String(l).replace('+', '')) + '">' + esc(l) + '</span>' : ''; }
  function stars(h) { return h ? '★'.repeat(h) + '<span style="opacity:.25">' + '★'.repeat(5 - h) + '</span>' : ''; }
  function pluralText(w) {
    if (w.t !== 'Substantiv') return '';
    const p = String(w.p || '').trim();
    if (!p) return '';
    if (p === '-') return 'тільки однина';
    return 'Pl. die ' + p;
  }

  function dictLinks(w) {
    const q = Forms.lookupWord(w.w);
    const e = encodeURIComponent(q);
    const L = [
      ['Duden', 'тлумачення, граматика', 'https://www.duden.de/suchen/dudenonline/' + e],
      ['DWDS', 'словник, корпус, частотність', 'https://www.dwds.de/wb/' + e],
      ['Google Translate', 'переклад і вимова 🔊', 'https://translate.google.com/?sl=de&tl=uk&text=' + encodeURIComponent(speakText(w)) + '&op=translate'],
      ['Wiktionary', 'усі форми слова', 'https://de.wiktionary.org/wiki/' + e],
    ];
    if (w.t === 'Verb') L.push(['Verbformen', 'дієвідмінювання', 'https://www.verbformen.de/konjugation/?w=' + e]);
    else if (w.t === 'Substantiv') L.push(['Verbformen', 'відмінювання', 'https://www.verbformen.de/deklination/substantive/?w=' + e]);
    else if (w.t === 'Adjektiv') L.push(['Verbformen', 'відмінювання, ступені', 'https://www.verbformen.de/deklination/adjektive/?w=' + e]);
    L.push(
      ['Glosbe', 'DE → UK приклади', 'https://glosbe.com/de/uk/' + e],
      ['Reverso Context', 'речення в контексті', 'https://context.reverso.net/translation/german-english/' + e],
      ['Linguee', 'DE ↔ EN приклади', 'https://www.linguee.com/german-english/search?query=' + e],
      ['Forvo', 'вимова носіями', 'https://forvo.com/word/' + e + '/#de'],
      ['Leipzig Corpora', 'частотність', 'https://corpora.uni-leipzig.de/de/res?corpusId=deu_news_2024&word=' + e],
      ['Google Images', 'картинки', 'https://www.google.com/search?tbm=isch&q=' + e],
    );
    return '<div class="links">' + L.map(l => '<a href="' + l[2] + '" target="_blank" rel="noopener">' + esc(l[0]) + ' <b>' + esc(l[1]) + '</b></a>').join('') + '</div>';
  }

  function table(head, rows) {
    return '<table class="ftab">' + (head ? '<tr>' + head.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr>' : '') +
      rows.map(r => '<tr>' + r.map(c => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</table>';
  }
  function tabbed(id, items) {
    // items: [{name, html}]
    return '<div class="forms-tabs" data-tabs="' + id + '">' + items.map((it, i) =>
      '<button type="button" data-tab="' + i + '" class="' + (i ? '' : 'on') + '">' + esc(it.name) + '</button>').join('') + '</div>' +
      items.map((it, i) => '<div data-pane="' + id + '-' + i + '"' + (i ? ' hidden' : '') + '>' + it.html + '</div>').join('');
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('.forms-tabs button');
    if (!b) return;
    const box = b.parentElement, id = box.getAttribute('data-tabs');
    box.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    const root = box.parentElement;
    root.querySelectorAll('[data-pane^="' + id + '-"]').forEach(p => { p.hidden = p.getAttribute('data-pane') !== id + '-' + b.getAttribute('data-tab'); });
  });

  function formsHtml(w) {
    const NOTE = '<div class="gen-note">Форми згенеровано автоматично за правилами граматики — для рідкісних і нерегулярних слів перевіряйте в Duden / Verbformen.</div>';
    if (w.t === 'Substantiv') {
      const d = Forms.declineNoun(w);
      let h = '<div class="kv" style="margin-bottom:8px"><dt>Однина</dt><dd>' + headHtml(w) + '</dd><dt>Множина</dt><dd>' +
        (w.p && w.p !== '-' ? '<span class="art die">die</span> ' + esc(w.p) : '<span class="muted">немає (тільки однина)</span>') + '</dd></div>';
      if (d) h += table(['Відмінок', 'Однина', 'Множина'], d.rows) +
        (d.type === 'weak' ? '<div class="gen-note">Слабка відміна (n-Deklination): -(e)n у всіх відмінках, крім Nominativ.</div>' : '') +
        (d.type === 'adj' ? '<div class="gen-note">Іменник відмінюється як прикметник (з неозначеним артиклем: ein ' + esc(String(w.w).replace(/\(r\)$/, '')) + (w.a === 'der' ? 'r' : '') + ').</div>' : '') +
        (d.rare ? '<div class="gen-note">Множина вживається рідко.</div>' : '') + NOTE;
      return h;
    }
    if (w.t === 'Verb') {
      const c = Forms.conjugate(w);
      let h = '<div class="kv" style="margin-bottom:8px"><dt>Infinitiv</dt><dd><b>' + esc(w.w) + '</b></dd>' +
        '<dt>Präteritum</dt><dd>' + esc(w.prt || '—') + '</dd><dt>Perfekt</dt><dd>' + esc(w.prf || '—') + '</dd>' +
        (c ? '<dt>Partizip I</dt><dd>' + esc(c.partizip1) + '</dd>' : '') + '</div>';
      if (c) h += tabbed('v' + w.n, c.tenses.map(t => ({ name: t.name, html: (t.note ? '<div class="gen-note">' + esc(t.note) + '</div>' : '') + table(null, t.rows) }))) + NOTE;
      return h;
    }
    if (w.t === 'Adjektiv') {
      const c = Forms.comparison(w);
      const d = Forms.declineAdj(w);
      let h = '';
      if (c) h += '<div class="kv" style="margin-bottom:8px"><dt>Positiv</dt><dd><b>' + esc(c.pos) + '</b></dd><dt>Komparativ</dt><dd>' + esc(c.comp) +
        '</dd><dt>Superlativ</dt><dd>' + esc(c.sup) + '</dd></div>' +
        (c.generated ? '<div class="gen-note">Ступені порівняння згенеровано (без можливого умлауту: alt → älter). Деякі прикметники не мають ступенів.</div>' : '');
      if (d) h += tabbed('a' + w.n, d.tables.map(t => ({ name: t.name, html: table(d.head, t.rows) }))) + NOTE;
      return h;
    }
    return '';
  }

  function wordDetail(w) {
    const n = w.n, p = prog(n) || {};
    const st = stage(n);
    const forms = formsHtml(w);
    const list = S.modalList || [];
    const idx = list.indexOf(n);
    const nav = list.length > 1 && idx >= 0 ?
      '<button class="btn small" data-act="prev" ' + (idx <= 0 ? 'disabled' : '') + ' title="Попереднє (←)">←</button>' +
      '<span class="muted small">' + (idx + 1) + ' / ' + list.length + '</span>' +
      '<button class="btn small" data-act="next" ' + (idx >= list.length - 1 ? 'disabled' : '') + ' title="Наступне (→)">→</button>' : '';
    return '' +
      '<div class="wd-head">' +
        '<div style="min-width:0">' +
          '<div class="row"><h2 class="wd-title">' + headHtml(w) + '</h2>' + speakBtn(speakText(w)) + '</div>' +
          '<div class="wd-sub">' +
            '<span>№ ' + n + '</span>' + lvlChip(w.l) + '<span class="chip">' + esc(w.t) + (TYPE_UK[w.t] ? ' · ' + TYPE_UK[w.t] : '') + '</span>' +
            (w.custom ? '<span class="chip mine">моє слово</span>' : '') + (w.edited ? '<span class="chip mine">змінено</span>' : '') +
            (w.ipa ? '<span>' + esc(w.ipa) + '</span>' : '') +
            (w.h ? '<span class="freq" style="color:var(--accent)" title="Частотність (1–5)">' + stars(w.h) + '</span>' : '') +
            (w.fr ? '<a class="small" href="' + DEREWO_URL + '" target="_blank" rel="noopener" title="Ранг у частотному списку DeReWo (IDS Mannheim): місце серед 326 946 лем, частотний клас ' + w.fk + '">DeReWo № ' + w.fr + ' · клас ' + w.fk + '</a>' : '') +
            (pluralText(w) ? '<span>' + esc(pluralText(w)) + '</span>' : '') +
          '</div>' +
        '</div>' +
        '<div class="row wd-close">' + nav + '<button class="btn small" data-close title="Закрити (Esc)">✕</button></div>' +
      '</div>' +

      '<div class="wd-section"><h3>Переклад</h3><div class="tr-grid">' +
        '<b>UK</b><div>' + esc(w.uk || '—') + '</div><b>EN</b><div>' + esc(w.en || '—') + '</div></div></div>' +

      (w.bde ? '<div class="wd-section"><h3>Приклад</h3><div class="example">' + speakBtn(w.bde) +
        '<div><div class="de">' + esc(w.bde) + '</div><div class="muted">' + esc(w.buk || '') + '</div></div></div></div>' : '') +

      (w.rek || w.th || w.no ? '<div class="wd-section"><dl class="kv">' +
        (w.rek ? '<dt>Керування (Rektion)</dt><dd>' + esc(w.rek) + '</dd>' : '') +
        (w.th ? '<dt>Тема</dt><dd>' + esc(w.th) + '</dd>' : '') +
        (w.no ? '<dt>Нотатка</dt><dd>' + esc(w.no) + '</dd>' : '') + '</dl></div>' : '') +

      (forms ? '<div class="wd-section"><h3>Форми слова</h3>' + forms + '</div>' : '') +

      '<div class="wd-section"><h3>Словники та вимова</h3>' + dictLinks(w) + '</div>' +

      '<div class="wd-section"><h3>Мій прогрес</h3>' +
        '<div class="srs-box">' +
          '<div><b>' + STATUS[st] + '</b><span>' + STATUS_UK[STATUS[st]] + ' · Stufe ' + st + '</span><div class="stage-bar" style="margin-top:4px">' +
            [1, 2, 3, 4, 5].map(i => '<i class="' + (i <= st ? 'on' : '') + '"></i>').join('') + '</div></div>' +
          '<div><b>' + fmtDate(p.d) + '</b><span>востаннє повторено</span></div>' +
          '<div><b>' + fmtDate(nextDate(n)) + '</b><span>наступне повторення</span></div>' +
          '<div><b style="color:' + (errors(n) >= 3 ? 'var(--bad)' : 'inherit') + '">' + errors(n) + '</b><span>помилок (Fehler)</span></div>' +
        '</div>' +
        '<div class="row">' +
          (st ? '<button class="btn ok" data-rate="good">✓ Згадав (Stufe +1)</button><button class="btn bad" data-rate="bad">✗ Помилився</button>'
              : '<button class="btn primary" data-rate="new">📖 Вивчив (Stufe 1)</button><button class="btn" data-rate="known">Вже знаю (Kann ich)</button>') +
          (st ? '<button class="btn ghost small" data-rate="reset">Скинути прогрес</button>' : '') +
          '<span class="spacer"></span>' +
          '<a class="btn small" href="#add/' + n + '">✎ Редагувати</a>' +
          (w.custom ? '<button class="btn small" data-act="delete">🗑 Видалити</button>' : '') +
          (w.edited ? '<button class="btn small" data-act="revert">↺ Повернути оригінал</button>' : '') +
        '</div>' +
      '</div>';
  }

  /* =====================================================================
     Модальне вікно
     ===================================================================== */
  const $modal = document.getElementById('modal');
  const $mbox = document.getElementById('modal-box');
  let modalNr = null;
  function openWord(n, list) {
    const w = S.byNr.get(+n);
    if (!w) return;
    if (list) S.modalList = list;
    modalNr = w.n;
    $mbox.innerHTML = wordDetail(w);
    $modal.hidden = false;
    document.body.style.overflow = 'hidden';
    $modal.scrollTop = 0;
  }
  function closeModal() {
    $modal.hidden = true; modalNr = null; document.body.style.overflow = '';
  }
  function stepModal(d) {
    const list = S.modalList || [];
    const i = list.indexOf(modalNr);
    if (i < 0) return;
    const j = i + d;
    if (j >= 0 && j < list.length) openWord(list[j]);
  }
  $modal.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) { closeModal(); return; }
    const r = e.target.closest('[data-rate]');
    if (r && modalNr != null) {
      const kind = r.getAttribute('data-rate');
      if (kind === 'reset' && !confirm('Скинути прогрес цього слова?')) return;
      rate(modalNr, kind);
      openWord(modalNr);
      refreshView();
      toast({ new: 'Слово додано до вивчення', known: 'Позначено як «Kann ich»', good: 'Stufe +1', bad: 'Stufe 1, Fehler +1', reset: 'Прогрес скинуто' }[kind] || '');
      return;
    }
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const act = a.getAttribute('data-act');
    if (act === 'prev') stepModal(-1);
    if (act === 'next') stepModal(1);
    if (act === 'delete') deleteCustom(modalNr);
    if (act === 'revert') revertWord(modalNr);
  });
  $mbox.addEventListener('click', e => {
    if (e.target.closest('a[href^="#add/"]')) closeModal();
  });

  /* =====================================================================
     Вкладка «Слова»
     ===================================================================== */
  function filteredWords() {
    if (S.listCache) return S.listCache;
    const f = S.filter;
    const q = fold(f.q.trim());
    const qNum = /^\d+$/.test(f.q.trim()) ? +f.q.trim() : null;
    let list = S.words.filter(w => {
      if (f.lvl && w.l !== f.lvl) return false;
      if (f.type && w.t !== f.type) return false;
      if (f.theme && !String(w.th || '').split(/\s*,\s*/).includes(f.theme)) return false;
      if (f.status) {
        const st = stage(w.n);
        if (f.status === 'neu' && st !== 0) return false;
        if (f.status === 'lerne' && !(st === 1 || st === 2)) return false;
        if (f.status === 'festigen' && !(st === 3 || st === 4)) return false;
        if (f.status === 'kann' && st !== 5) return false;
        if (f.status === 'due' && !isDue(w.n)) return false;
        if (f.status === 'hard' && errors(w.n) < 2) return false;
        if (f.status === 'mine' && !w.custom) return false;
        if (f.status === 'edited' && !w.edited) return false;
        if (f.status === 'noforms' && !(w.t === 'Verb' && !w.prf)) return false;
      }
      if (q) {
        if (qNum !== null) return w.n === qNum || w._s.includes(q);
        return w._s.includes(q);
      }
      return true;
    });
    const cmp = {
      nr: (a, b) => a.n - b.n,
      alpha: (a, b) => collator.compare(a._k, b._k) || a.n - b.n,
      level: (a, b) => (LVL_ORDER[a.l] || 9) - (LVL_ORDER[b.l] || 9) || a.n - b.n,
      freq: (a, b) => b.h - a.h || a.n - b.n,
      rank: (a, b) => (a.fr || 1e9) - (b.fr || 1e9) || a.n - b.n,
      errors: (a, b) => errors(b.n) - errors(a.n) || a.n - b.n,
      stage: (a, b) => stage(b.n) - stage(a.n) || a.n - b.n,
    }[f.sort] || ((a, b) => a.n - b.n);
    list.sort(cmp);
    if (f.dir < 0) list.reverse();
    // при пошуку — точні збіги першими
    if (q && f.sort === 'nr') {
      const exact = list.filter(w => fold(w._k) === q);
      if (exact.length) list = exact.concat(list.filter(w => fold(w._k) !== q));
    }
    S.listCache = list;
    return list;
  }

  function renderWords() {
    const f = S.filter;
    $app.innerHTML = '' +
      '<div class="page-head"><div><h1>Словник</h1><div class="muted">Німецька лексика A1–B2+ з перекладом, формами слів і посиланнями на словники</div></div></div>' +
      '<div class="toolbar">' +
        '<div class="search-box"><input type="search" id="f-q" placeholder="🔎 Пошук: слово, переклад, номер…  (клавіша /)" value="' + esc(f.q) + '"></div>' +
        '<select id="f-lvl" title="Рівень">' + opts([['', 'Усі рівні']].concat(LEVELS), f.lvl) + '</select>' +
        '<select id="f-type" title="Частина мови">' + opts([['', 'Усі частини мови']].concat(TYPES.map(t => [t, t + (TYPE_UK[t] ? ' — ' + TYPE_UK[t] : '')])), f.type) + '</select>' +
        '<select id="f-status" title="Статус">' + opts([['', 'Усі статуси'], ['neu', 'Neu — нові'], ['lerne', 'Lerne — вчу'], ['festigen', 'Festigen — закріплюю'],
          ['kann', 'Kann ich — знаю'], ['due', 'Повторити сьогодні'], ['hard', 'Важкі (Fehler ≥ 2)'], ['mine', 'Мої слова'], ['edited', 'Змінені мною']], f.status) + '</select>' +
        '<select id="f-theme" title="Тема">' + opts([['', 'Усі теми']].concat(themes()), f.theme) + '</select>' +
        '<select id="f-sort" title="Сортування">' + opts([['nr', 'За номером'], ['alpha', 'За алфавітом'], ['level', 'За рівнем'], ['freq', 'За частотністю (1–5)'], ['rank', 'За рангом DeReWo'],
          ['stage', 'За прогресом'], ['errors', 'За помилками']], f.sort) + '</select>' +
        '<button class="btn" id="f-dir" title="Напрям сортування">' + (f.dir > 0 ? '↑ А→Я' : '↓ Я→А') + '</button>' +
      '</div>' +
      '<div class="list-meta"><span class="muted" id="count"></span>' +
        '<div class="row"><span class="muted small">Переклад:</span><div class="seg" id="tr-seg">' +
          [['uk', 'UK'], ['en', 'EN'], ['both', 'UK + EN']].map(x => '<button data-v="' + x[0] + '" class="' + (S.settings.trLang === x[0] ? 'on' : '') + '">' + x[1] + '</button>').join('') +
        '</div><button class="btn small" id="f-cards" title="Вчити поточний список картками">🃏 Вчити цей список</button>' +
        '<button class="btn small ghost" id="f-reset">Скинути фільтри</button></div></div>' +
      '<div class="wlist" id="wlist"></div>';

    const upd = () => { save(LS.filter, S.filter); S.listCache = null; S.shown = 100; renderList(); };
    let tq;
    document.getElementById('f-q').addEventListener('input', e => { clearTimeout(tq); tq = setTimeout(() => { f.q = e.target.value; upd(); }, 140); });
    ['lvl', 'type', 'status', 'theme', 'sort'].forEach(k => document.getElementById('f-' + k).addEventListener('change', e => { f[k] = e.target.value; upd(); }));
    document.getElementById('f-dir').addEventListener('click', e => { f.dir = -f.dir; e.target.textContent = f.dir > 0 ? '↑ А→Я' : '↓ Я→А'; upd(); });
    document.getElementById('f-reset').addEventListener('click', () => { Object.assign(f, { q: '', lvl: '', type: '', status: '', theme: '', sort: 'nr', dir: 1 }); save(LS.filter, f); S.listCache = null; renderWords(); });
    document.getElementById('tr-seg').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      S.settings.trLang = b.getAttribute('data-v'); save(LS.settings, S.settings);
      document.querySelectorAll('#tr-seg button').forEach(x => x.classList.toggle('on', x === b));
      renderList();
    });
    document.getElementById('f-cards').addEventListener('click', () => {
      const list = filteredWords().map(w => w.n);
      if (!list.length) return toast('Список порожній');
      startSession('list', list.slice(0, 50), 'Поточний список (' + Math.min(50, list.length) + ')');
      location.hash = '#cards';
    });
    renderList();
  }

  function rowHtml(w) {
    const st = stage(w.n);
    return '<div class="wrow" data-n="' + w.n + '">' +
      '<div class="nr"><span class="dot st-' + st + '" title="' + STATUS[st] + '"></span>' + w.n + '</div>' +
      '<div class="w">' + headHtml(w) + (w.t === 'Substantiv' && w.p && w.p !== '-' ? '<span class="pl">Pl. ' + esc(w.p) + '</span>' :
        (w.t === 'Verb' && w.prf ? '<span class="pl">' + esc(w.prt) + ' · ' + esc(w.prf) + '</span>' : '')) + '</div>' +
      '<div class="tr">' + trHtml(w) + '</div>' +
      '<div class="meta"><span class="chip">' + esc(w.t) + '</span></div>' +
      '<div class="meta">' + lvlChip(w.l) + (w.custom ? '<span class="chip mine">моє</span>' : '') + '<span class="freq">' + stars(w.h) + '</span></div>' +
      speakBtn(speakText(w)) +
      '</div>';
  }

  let moreObserver = null;
  function renderList() {
    const list = filteredWords();
    const box = document.getElementById('wlist');
    if (!box) return;
    document.getElementById('count').textContent = 'Знайдено слів: ' + list.length + (list.length !== S.words.length ? ' з ' + S.words.length : '');
    if (!list.length) { box.innerHTML = '<div class="empty">Нічого не знайдено. <a href="#add">Додати нове слово?</a></div>'; return; }
    const part = list.slice(0, S.shown);
    box.innerHTML = part.map(rowHtml).join('') +
      (list.length > S.shown ? '<div class="more" id="more"><button class="btn">Показати ще (' + (list.length - S.shown) + ')</button></div>' : '');
    const more = document.getElementById('more');
    if (moreObserver) moreObserver.disconnect();
    if (more) {
      more.querySelector('button').addEventListener('click', showMore);
      moreObserver = new IntersectionObserver(es => { if (es.some(x => x.isIntersecting)) showMore(); }, { rootMargin: '400px' });
      moreObserver.observe(more);
    }
  }
  function showMore() {
    const list = filteredWords();
    const box = document.getElementById('wlist');
    const more = document.getElementById('more');
    if (!box || !more) return;
    const from = S.shown; S.shown += 200;
    more.insertAdjacentHTML('beforebegin', list.slice(from, S.shown).map(rowHtml).join(''));
    if (list.length <= S.shown) { moreObserver && moreObserver.disconnect(); more.remove(); }
    else more.querySelector('button').textContent = 'Показати ще (' + (list.length - S.shown) + ')';
  }
  $app.addEventListener('click', e => {
    const r = e.target.closest('.wrow');
    if (r && !e.target.closest('[data-speak]')) openWord(+r.getAttribute('data-n'), filteredWords().map(w => w.n));
    const li = e.target.closest('[data-open]');
    if (li && !e.target.closest('[data-speak]')) {
      const listAttr = li.closest('[data-list]');
      const list = listAttr ? listAttr.getAttribute('data-list').split(',').map(Number) : null;
      openWord(+li.getAttribute('data-open'), list);
    }
  });

  /* =====================================================================
     Вкладка «Сьогодні»
     ===================================================================== */
  function miniList(words, extra) {
    if (!words.length) return '';
    return '<ul class="mini-list" data-list="' + words.map(w => w.n).join(',') + '">' + words.map(w =>
      '<li data-open="' + w.n + '"><span class="dot st-' + stage(w.n) + '"></span><span class="w">' + headHtml(w) + '</span><span class="t">' + esc(w.uk) + '</span>' +
      (extra ? extra(w) : '') + speakBtn(speakText(w)) + '</li>').join('') + '</ul>';
  }
  function renderToday() {
    const p = todayPlan();
    const st = S.settings;
    const total = S.words.length;
    $app.innerHTML = '' +
      '<div class="page-head"><div><h1>Heute lernen — план на сьогодні</h1><div class="muted">' +
        new Date().toLocaleDateString('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' }) + '</div></div>' +
        '<button class="btn primary big" id="go-today"' + (p.due.length + p.newList.length ? '' : ' disabled') + '>▶ Почати заняття (' + (p.due.length + p.newList.length) + ')</button></div>' +
      '<div class="stat-tiles">' +
        '<div class="tile"><b>' + p.dueTotal + '</b><span>повторити сьогодні</span></div>' +
        '<div class="tile"><b>' + p.reviewedToday + '</b><span>вже повторено сьогодні</span></div>' +
        '<div class="tile"><b>' + p.learning + '</b><span>вчу зараз (Stufe 1–4)</span></div>' +
        '<div class="tile"><b>' + p.known + '</b><span>знаю (Stufe 5)</span></div>' +
        '<div class="tile"><b>' + total + '</b><span>всього слів</span></div>' +
      '</div>' +
      '<div class="grid grid-2">' +
        '<div class="card"><div class="row" style="margin-bottom:8px"><h2 style="margin:0">🔁 Повторити</h2><span class="spacer"></span>' +
          '<button class="btn small" id="go-due"' + (p.due.length ? '' : ' disabled') + '>Повторити картками</button></div>' +
          (p.due.length ? miniList(p.due, w => '<span class="chip">Stufe ' + stage(w.n) + '</span>') : '<div class="empty">Сьогодні немає слів на повтор 🎉</div>') +
          (p.dueTotal > p.due.length ? '<div class="muted small" style="margin-top:6px">Показано ' + p.due.length + ' з ' + p.dueTotal + ' (ліміт у налаштуваннях)</div>' : '') +
        '</div>' +
        '<div class="card"><div class="row" style="margin-bottom:8px"><h2 style="margin:0">🆕 Нові слова</h2><span class="spacer"></span>' +
          '<button class="btn small" id="go-new"' + (p.newList.length ? '' : ' disabled') + '>Вчити картками</button></div>' +
          '<div class="muted small" style="margin-bottom:6px">Ліміт: ' + st.newPerDay + ' на день · вже почато сьогодні: ' + p.newToday +
            (st.newLevel ? ' · рівень ' + esc(st.newLevel) : '') + (st.newType ? ' · ' + esc(st.newType) : '') + (st.newTheme ? ' · тема «' + esc(st.newTheme) + '»' : '') +
            ' · <a href="#settings">змінити</a></div>' +
          (p.newList.length ? miniList(p.newList, w => lvlChip(w.l)) : '<div class="empty">Ліміт нових слів на сьогодні вичерпано 👏</div>') +
        '</div>' +
      '</div>' +
      '<div class="card" style="margin-top:14px"><h3>Як вчитися щодня</h3><ol class="muted" style="margin:0;padding-left:20px">' +
        '<li>Натисніть «Почати заняття»: спочатку повторення, потім нові слова.</li>' +
        '<li>Нове слово: «Вчу» → Stufe 1. «Вже знаю» → одразу Kann ich.</li>' +
        '<li>Повторення: згадали → Stufe +1; помилились → Stufe 1 і Fehler +1.</li>' +
        '<li>Інтервали повторення: Stufe 1 → ' + st.intervals[1] + ' дн., 2 → ' + st.intervals[2] + ', 3 → ' + st.intervals[3] + ', 4 → ' + st.intervals[4] + ', 5 → ' + st.intervals[5] + ' днів.</li>' +
        '<li>Колір слова: <span class="der art">der</span> — чоловічий, <span class="die art">die</span> — жіночий/множина, <span class="das art">das</span> — середній рід.</li>' +
      '</ol></div>';
    const go = (kind, list, title) => { startSession(kind, list, title); location.hash = '#cards'; };
    document.getElementById('go-today').addEventListener('click', () => go('today', p.due.map(w => w.n).concat(p.newList.map(w => w.n)), 'Заняття на сьогодні'));
    document.getElementById('go-due').addEventListener('click', () => go('due', p.due.map(w => w.n), 'Повторення'));
    document.getElementById('go-new').addEventListener('click', () => go('new', p.newList.map(w => w.n), 'Нові слова'));
  }

  /* =====================================================================
     Вкладка «Картки»
     ===================================================================== */
  const CARD_SETS = [
    ['today', 'Сьогодні (повтор + нові)'], ['due', 'На повтор сьогодні'], ['new', 'Нові (ще не вчив)'],
    ['learning', 'Вчу (Stufe 1–4)'], ['hard', 'Важкі (Fehler ≥ 2)'], ['known', 'Знаю (Kann ich)'], ['all', 'Усі слова'], ['mine', 'Мої слова'],
  ];
  const cardCfg = Object.assign({ set: 'today', dir: 'de', lvl: '', type: '', count: 20, shuffle: true, autoSpeak: false }, load('dwl.cardcfg', {}));

  function collectSet(set) {
    const lvl = cardCfg.lvl, type = cardCfg.type;
    const okF = w => (!lvl || w.l === lvl) && (!type || w.t === type);
    let list;
    if (set === 'today') { const p = todayPlan(); list = p.due.concat(p.newList).filter(okF); }
    else if (set === 'due') list = todayPlan().due.filter(okF);
    else if (set === 'new') list = S.words.filter(w => !stage(w.n) && okF(w));
    else if (set === 'learning') list = S.words.filter(w => stage(w.n) >= 1 && stage(w.n) <= 4 && okF(w));
    else if (set === 'hard') list = S.words.filter(w => errors(w.n) >= 2 && okF(w)).sort((a, b) => errors(b.n) - errors(a.n));
    else if (set === 'known') list = S.words.filter(w => stage(w.n) === 5 && okF(w));
    else if (set === 'mine') list = S.words.filter(w => w.custom && okF(w));
    else list = S.words.filter(okF);
    return list.map(w => w.n);
  }
  function startSession(kind, nrs, title) {
    S.session = { kind, title, queue: nrs.slice(), i: 0, shown: false, res: { good: 0, bad: 0, new: 0, known: 0, skip: 0 }, wrong: [] };
  }

  function renderCards() {
    const s = S.session;
    if (!s || s.i >= s.queue.length) { renderCardSetup(s); return; }
    const w = S.byNr.get(s.queue[s.i]);
    if (!w) { s.i++; renderCards(); return; }
    const st = stage(w.n);
    const dir = cardCfg.dir;
    const deFront = dir === 'de' || dir === 'de-en';
    const trMode = dir === 'de-en' || dir === 'en' ? 'en' : 'uk';
    const front = deFront ? '<div class="q">' + headHtml(w) + '</div>'
      : '<div class="q small-q">' + esc(trMode === 'en' ? (w.en || w.uk) : w.uk) + '</div>';
    const info = '<div class="info">' + esc(w.t) + ' · ' + esc(w.l || '') + (deFront && w.ipa ? ' · ' + esc(w.ipa) : '') + '</div>';
    const extra = [];
    if (w.t === 'Substantiv' && w.p) extra.push(w.p === '-' ? 'тільки однина' : 'Pl.: die ' + esc(w.p));
    if (w.t === 'Verb' && w.prf) extra.push(esc(w.prt) + ' · ' + esc(w.prf));
    if (w.stg) extra.push(esc(w.stg));
    if (w.rek) extra.push(esc(w.rek));
    const back = deFront
      ? '<div>' + esc(trMode === 'en' ? (w.en || w.uk) : w.uk) + '</div>' + (trMode === 'uk' && w.en ? '<div class="extra">EN: ' + esc(w.en) + '</div>' : '')
      : '<div style="font-size:26px;font-weight:700">' + headHtml(w) + ' ' + speakBtn(speakText(w)) + '</div>' + (w.ipa ? '<div class="extra">' + esc(w.ipa) + '</div>' : '');
    const ex = w.bde ? '<div class="extra"><i>' + esc(w.bde) + '</i>' + (w.buk ? '<br>' + esc(w.buk) : '') + '</div>' : '';
    const btns = !s.shown
      ? '<button class="btn primary big" data-c="show">Показати відповідь <span class="kbd">Пробіл</span></button>'
      : (st === 0
        ? '<button class="btn primary big" data-c="new">📖 Вчу (Stufe 1) <span class="kbd">1</span></button><button class="btn big" data-c="known">Вже знаю <span class="kbd">2</span></button>'
        : '<button class="btn bad big" data-c="bad">✗ Не згадав <span class="kbd">1</span></button><button class="btn ok big" data-c="good">✓ Згадав <span class="kbd">2</span></button>');
    $app.innerHTML = '' +
      '<div class="flash-wrap">' +
        '<div class="row"><b>' + esc(s.title || 'Картки') + '</b><span class="spacer"></span><span class="muted">' + (s.i + 1) + ' / ' + s.queue.length + '</span>' +
          '<button class="btn small ghost" data-c="end">Завершити</button></div>' +
        '<div class="progress"><i style="width:' + (100 * s.i / s.queue.length) + '%"></i></div>' +
        '<div class="flash">' +
          '<div class="row" style="justify-content:center">' + front + (deFront ? speakBtn(speakText(w)) : '') + '</div>' + info +
          '<div class="muted small">' + (st ? 'Stufe ' + st + (errors(w.n) ? ' · помилок: ' + errors(w.n) : '') : '🆕 нове слово') + '</div>' +
          (s.shown ? '<div class="ans">' + back + (extra.length ? '<div class="extra">' + extra.join(' · ') + '</div>' : '') + ex + '</div>' : '') +
        '</div>' +
        '<div class="flash-actions">' + btns + '</div>' +
        '<div class="row" style="justify-content:center;margin-top:10px"><button class="btn small ghost" data-c="skip">Пропустити →</button>' +
          '<button class="btn small ghost" data-c="info">Детальніше про слово</button></div>' +
      '</div>';
    if (cardCfg.autoSpeak && deFront && !s.shown) speak(speakText(w));
    if (cardCfg.autoSpeak && !deFront && s.shown) speak(speakText(w));
  }

  function cardAction(c) {
    const s = S.session;
    if (!s) return;
    const n = s.queue[s.i];
    if (c === 'show') { s.shown = true; renderCards(); return; }
    if (c === 'end') { s.i = s.queue.length; renderCards(); return; }
    if (c === 'info') { openWord(n, s.queue); return; }
    if (c === 'skip') { s.res.skip++; }
    else if (['new', 'known', 'good', 'bad'].includes(c)) {
      rate(n, c); s.res[c]++;
      if (c === 'bad') { s.wrong.push(n); s.queue.push(n); } // повторити ще раз в кінці сесії
    } else return;
    s.i++; s.shown = false;
    renderCards();
  }
  $app.addEventListener('click', e => {
    const b = e.target.closest('[data-c]');
    if (b && S.view === 'cards') cardAction(b.getAttribute('data-c'));
  });

  function renderCardSetup(done) {
    const r = done && done.queue.length ? done.res : null;
    $app.innerHTML = '' +
      '<div class="page-head"><div><h1>Karten — картки для самоперевірки</h1><div class="muted">Спершу згадайте відповідь вголос, потім перевірте себе.</div></div></div>' +
      (r ? '<div class="card" style="margin-bottom:14px"><h2>Заняття завершено 🎉</h2><div class="row">' +
        '<span class="chip">Згадав: ' + r.good + '</span><span class="chip">Не згадав: ' + r.bad + '</span>' +
        '<span class="chip">Нових почато: ' + r.new + '</span><span class="chip">Вже знав: ' + r.known + '</span><span class="chip">Пропущено: ' + r.skip + '</span></div>' +
        (done.wrong.length ? '<h3 style="margin-top:12px">Слова з помилками</h3>' + miniList([...new Set(done.wrong)].map(n => S.byNr.get(n)).filter(Boolean)) : '') + '</div>' : '') +
      '<div class="card"><div class="form-grid">' +
        '<label class="field span2">Набір карток<select id="c-set">' + opts(CARD_SETS, cardCfg.set) + '</select></label>' +
        '<label class="field span2">Напрям<select id="c-dir">' + opts([['de', 'DE → UK'], ['uk', 'UK → DE'], ['de-en', 'DE → EN'], ['en', 'EN → DE']], cardCfg.dir) + '</select></label>' +
        '<label class="field">Рівень<select id="c-lvl">' + opts([['', 'Усі']].concat(LEVELS), cardCfg.lvl) + '</select></label>' +
        '<label class="field">Частина мови<select id="c-type">' + opts([['', 'Усі']].concat(TYPES), cardCfg.type) + '</select></label>' +
        '<label class="field">Кількість<select id="c-count">' + opts([[10, '10'], [20, '20'], [30, '30'], [50, '50'], [100, '100'], [0, 'Усі']], cardCfg.count) + '</select></label>' +
        '<div class="field" style="justify-content:flex-end"><label class="check"><input type="checkbox" id="c-shuffle"' + (cardCfg.shuffle ? ' checked' : '') + '> Перемішати</label>' +
          '<label class="check"><input type="checkbox" id="c-speak"' + (cardCfg.autoSpeak ? ' checked' : '') + '> Автовимова</label></div>' +
      '</div><div class="row" style="margin-top:14px"><span class="muted" id="c-avail"></span><span class="spacer"></span>' +
        '<button class="btn primary big" id="c-start">▶ Почати</button></div></div>' +
      '<p class="muted small" style="text-align:center">Клавіші: <span class="kbd">Пробіл</span> показати відповідь · <span class="kbd">1</span> не згадав / вчу · <span class="kbd">2</span> згадав / знаю · <span class="kbd">→</span> пропустити</p>';
    const avail = () => {
      document.getElementById('c-avail').textContent = 'Доступно карток: ' + collectSet(cardCfg.set).length;
    };
    const bind = (id, key, fn) => document.getElementById(id).addEventListener('change', e => { cardCfg[key] = fn(e.target); save('dwl.cardcfg', cardCfg); avail(); });
    bind('c-set', 'set', t => t.value); bind('c-dir', 'dir', t => t.value); bind('c-lvl', 'lvl', t => t.value); bind('c-type', 'type', t => t.value);
    bind('c-count', 'count', t => +t.value); bind('c-shuffle', 'shuffle', t => t.checked); bind('c-speak', 'autoSpeak', t => t.checked);
    avail();
    document.getElementById('c-start').addEventListener('click', () => {
      let list = collectSet(cardCfg.set);
      if (!list.length) return toast('У цьому наборі немає слів');
      if (cardCfg.shuffle && cardCfg.set !== 'today') shuffle(list);
      if (cardCfg.count) list = list.slice(0, cardCfg.count);
      startSession(cardCfg.set, list, CARD_SETS.find(x => x[0] === cardCfg.set)[1]);
      renderCards();
    });
  }

  /* =====================================================================
     Вкладка «Тест»
     ===================================================================== */
  const TEST_MODES = [
    ['de-uk', 'DE → UK (напишіть переклад)'], ['uk-de', 'UK → DE (слово з артиклем)'], ['de-en', 'DE → EN (напишіть переклад)'],
    ['mc', 'Вибір з 4 варіантів (DE → UK)'], ['mc-de', 'Вибір з 4 варіантів (UK → DE)'], ['art', 'Артикль: der / die / das'],
    ['plural', 'Множина іменників'], ['praet', 'Präteritum дієслів'], ['perfekt', 'Perfekt дієслів'],
  ];
  const testCfg = Object.assign({ mode: 'de-uk', lvl: '', set: 'all', count: 20 }, load('dwl.testcfg', {}));

  function normDe(s) {
    return String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .replace(/[.,!?;:"«»„“]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function normTr(s) {
    return String(s || '').toLowerCase().replace(/[’'ʼ`]/g, '').replace(/ё/g, 'е')
      .replace(/[.,!?;:"«»„“]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(to|a|an|the) /, '');
  }
  function lev(a, b) {
    if (Math.abs(a.length - b.length) > 1) return 2;
    const m = a.length, n = b.length, d = [];
    for (let i = 0; i <= m; i++) { d[i] = [i]; }
    for (let j = 0; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  }
  function trVariants(s) {
    const noPar = String(s || '').replace(/\([^)]*\)/g, ' ');
    return noPar.split(/[;,/]/).map(normTr).filter(Boolean).concat([normTr(s)]);
  }
  function checkTr(ans, expected) {
    const a = normTr(ans);
    if (!a) return false;
    return trVariants(expected).some(v => v === a || (a.length >= 5 && lev(a, v) <= 1));
  }
  function deVariants(w) {
    return String(w.w).split(',').map(x => Forms.lookupWord(x)).filter(Boolean);
  }
  function stripSich(s) { return String(s || '').replace(/\(sich\)|\bsich\b/g, ' ').replace(/\s+/g, ' ').trim(); }

  function makeQuestion(w, mode, pool) {
    const q = { n: w.n, mode };
    if (mode === 'de-uk' || mode === 'de-en') {
      q.prompt = headHtml(w); q.hint = w.t + ' · ' + (w.l || '');
      q.answer = mode === 'de-en' ? w.en : w.uk;
      q.check = a => checkTr(a, q.answer);
    } else if (mode === 'uk-de') {
      q.prompt = esc(w.uk); q.hint = w.t + (w.t === 'Substantiv' ? ' — напишіть з артиклем' : '');
      const vars = deVariants(w);
      q.answer = (w.a ? w.a + ' ' : '') + vars[0];
      q.check = a => {
        const x = normDe(a);
        if (w.a) return vars.some(v => x === normDe(w.a + ' ' + v));
        return vars.some(v => x === normDe(v)) || normDe(w.w) === x;
      };
    } else if (mode === 'mc' || mode === 'mc-de' || mode === 'mc-en') {
      const tr = mode === 'mc-en' ? 'en' : 'uk';
      const same = pool.filter(x => x.t === w.t && x.n !== w.n && x[tr] && x[tr] !== w[tr] && x.w !== w.w);
      const others = shuffle(same.slice()).slice(0, 3);
      const all = shuffle([w].concat(others));
      q.prompt = mode === 'mc-de' ? esc(w.uk) : headHtml(w); q.hint = w.t;
      q.choices = all.map(x => ({ n: x.n, html: mode === 'mc-de' ? headHtml(x) : esc(x[tr]) }));
      q.answer = mode === 'mc-de' ? (w.a ? w.a + ' ' : '') + w.w : w[tr];
      q.check = a => +a === w.n;
    } else if (mode === 'art') {
      q.prompt = esc(String(w.w).split(',')[0]); q.hint = esc(w.uk);
      q.choices = ['der', 'die', 'das'].map(x => ({ n: x, html: '<span class="' + x + '">' + x + '</span>' }));
      q.answer = w.a; q.check = a => a === w.a;
    } else if (mode === 'plural') {
      q.prompt = headHtml(w); q.hint = esc(w.uk) + ' — форма множини (без артикля)';
      const vars = String(w.p).replace(/^\(|\)$/g, '').split(/\s*\/\s*|,\s*/).map(v => v.startsWith('-') ? String(w.w).split(',')[0] + v.slice(1) : v)
        .map(v => v.replace(/\((\w+)\)/, '$1'));
      q.answer = 'die ' + w.p;
      q.check = a => { const x = normDe(a).replace(/^die /, ''); return vars.some(v => normDe(v) === x); };
    } else if (mode === 'praet') {
      q.prompt = esc(w.w); q.hint = esc(w.uk) + ' — 3-тя особа однини (er/sie/es)';
      const vars = stripSich(w.prt).split('/').map(normDe);
      q.answer = w.prt;
      q.check = a => vars.includes(normDe(stripSich(a).replace(/^(er|sie|es) /i, '')));
    } else if (mode === 'perfekt') {
      q.prompt = esc(w.w); q.hint = esc(w.uk) + ' — напр. «ist gegangen»';
      const t = stripSich(w.prf).split(' ');
      const aux = t[0].split('/'), parts = t.slice(1).join(' ').split('/').map(x => normDe(x));
      q.answer = w.prf;
      q.check = a => { const x = normDe(stripSich(a).replace(/^(er|sie|es) /i, '')).split(' '); return aux.includes(x[0]) && parts.includes(x.slice(1).join(' ')); };
    }
    return q;
  }

  function testPool() {
    const c = testCfg;
    return S.words.filter(w => {
      if (c.lvl && w.l !== c.lvl) return false;
      const st = stage(w.n);
      if (c.set === 'learned' && !st) return false;
      if (c.set === 'new' && st) return false;
      if (c.set === 'hard' && errors(w.n) < 2) return false;
      if (c.mode === 'art' || c.mode === 'plural') {
        if (w.t !== 'Substantiv' || !w.a || /,/.test(w.w)) return false;
        if (c.mode === 'plural' && (!w.p || w.p === '-' || /^\(/.test(w.p))) return false;
      }
      if ((c.mode === 'praet' || c.mode === 'perfekt') && (w.t !== 'Verb' || !w.prf)) return false;
      if (c.mode === 'de-en' && !w.en) return false;
      return !!w.uk;
    });
  }

  function renderTest() {
    const T = S.test;
    if (!T) return renderTestSetup();
    if (T.i >= T.qs.length) return renderTestResult();
    const q = T.qs[T.i];
    const fb = T.fb;
    $app.innerHTML = '' +
      '<div class="flash-wrap">' +
        '<div class="row"><b>' + esc(TEST_MODES.find(m => m[0] === T.mode)[1]) + '</b><span class="spacer"></span>' +
          '<span class="muted">Питання ' + (T.i + 1) + ' / ' + T.qs.length + ' · ✓ ' + T.score + '</span><button class="btn small ghost" id="t-stop">Завершити</button></div>' +
        '<div class="progress"><i style="width:' + (100 * T.i / T.qs.length) + '%"></i></div>' +
        '<div class="card">' +
          '<div class="test-q">' + q.prompt + '</div><div class="test-hint">' + esc(q.hint).replace(/&lt;|&gt;/g, '') + '</div>' +
          (q.choices
            ? '<div class="choices' + (q.mode === 'art' ? ' art3' : '') + '">' + q.choices.map((c, i) => '<button class="btn" data-ch="' + esc(c.n) + '"' + (fb ? ' disabled' : '') + '>' +
              (q.mode !== 'art' ? '<span class="kbd">' + (i + 1) + '</span> ' : '') + c.html + '</button>').join('') + '</div>'
            : '<form class="test-input" id="t-form" autocomplete="off"><input type="text" id="t-ans" autocapitalize="off" spellcheck="false" placeholder="Ваша відповідь…"' +
              (fb ? ' disabled value="' + esc(fb.given) + '"' : '') + '><button class="btn primary"' + (fb ? ' disabled' : '') + '>Перевірити</button></form>' +
              (!fb && /de|praet|perfekt|plural/.test(q.mode) ? '<div class="row" style="margin-top:6px">' + ['ä', 'ö', 'ü', 'ß', 'Ä', 'Ö', 'Ü'].map(c => '<button class="btn small" data-ins="' + c + '">' + c + '</button>').join('') + '</div>' : '')) +
          (fb ? '<div class="feedback ' + (fb.ok ? 'ok' : 'bad') + '">' + (fb.ok ? '✓ Правильно! ' : '✗ Неправильно. ') + 'Відповідь: <b>' + esc(q.answer) + '</b></div>' +
            '<div class="row" style="margin-top:12px"><button class="btn small ghost" data-open="' + q.n + '">Про слово</button><span class="spacer"></span>' +
            (!fb.ok && !q.choices ? '<button class="btn small" id="t-accept">Зарахувати як правильну</button>' : '') +
            '<button class="btn primary" id="t-next">Далі <span class="kbd">Enter</span></button></div>' : '') +
        '</div>' +
      '</div>';
    const inp = document.getElementById('t-ans');
    if (inp && !fb) inp.focus();
    const form = document.getElementById('t-form');
    if (form) form.addEventListener('submit', e => { e.preventDefault(); answer(inp.value); });
    document.querySelectorAll('[data-ins]').forEach(b => b.addEventListener('click', () => {
      const c = b.getAttribute('data-ins'); const s = inp.selectionStart; inp.value = inp.value.slice(0, s) + c + inp.value.slice(inp.selectionEnd);
      inp.focus(); inp.setSelectionRange(s + 1, s + 1);
    }));
    document.querySelectorAll('[data-ch]').forEach(b => b.addEventListener('click', () => answer(b.getAttribute('data-ch'))));
    const nx = document.getElementById('t-next');
    if (nx) { nx.addEventListener('click', nextQ); nx.focus(); }
    const ac = document.getElementById('t-accept');
    if (ac) ac.addEventListener('click', () => { T.fb.ok = true; T.results[T.i].ok = true; T.score++; nextQ(); });
    document.getElementById('t-stop').addEventListener('click', () => { T.qs = T.qs.slice(0, T.i + (fb ? 1 : 0)); T.i = T.qs.length; renderTest(); });
  }
  function answer(a) {
    const T = S.test, q = T.qs[T.i];
    const ok = !!q.check(a);
    let given = a;
    if (q.choices) { const c = q.choices.find(c => String(c.n) === String(a)); given = c ? c.html.replace(/<[^>]+>/g, '') : a; }
    T.fb = { ok, given };
    if (ok) T.score++;
    T.results[T.i] = { n: q.n, given, ok, answer: q.answer, prompt: q.prompt };
    renderTest();
    if (q.mode === 'art' || q.mode === 'uk-de' || q.mode === 'mc-de') speak(speakText(S.byNr.get(q.n)));
  }
  function nextQ() { S.test.i++; S.test.fb = null; renderTest(); }

  function renderTestSetup() {
    $app.innerHTML = '' +
      '<div class="page-head"><div><h1>Test — перевір себе</h1><div class="muted">Письмові відповіді, вибір варіанта, артиклі, множина та форми дієслів.</div></div></div>' +
      '<div class="card"><div class="form-grid">' +
        '<label class="field span2">Режим<select id="t-mode">' + opts(TEST_MODES, testCfg.mode) + '</select></label>' +
        '<label class="field">Рівень<select id="t-lvl">' + opts([['', 'Усі']].concat(LEVELS), testCfg.lvl) + '</select></label>' +
        '<label class="field">Кількість питань<select id="t-count">' + opts([[10, '10'], [20, '20'], [30, '30'], [50, '50']], testCfg.count) + '</select></label>' +
        '<label class="field span2">Слова<select id="t-set">' + opts([['all', 'Усі'], ['learned', 'Тільки ті, що вчу/знаю'], ['new', 'Тільки нові'], ['hard', 'Важкі (Fehler ≥ 2)']], testCfg.set) + '</select></label>' +
        '<div class="field span2" style="justify-content:flex-end"><span class="muted" id="t-avail"></span></div>' +
      '</div><div class="row" style="margin-top:14px"><span class="spacer"></span><button class="btn primary big" id="t-start">▶ Почати тест</button></div></div>' +
      testHistoryHtml();
    const avail = () => { document.getElementById('t-avail').textContent = 'Доступно слів для тесту: ' + testPool().length; };
    ['mode', 'lvl', 'count', 'set'].forEach(k => document.getElementById('t-' + k).addEventListener('change', e => {
      testCfg[k] = k === 'count' ? +e.target.value : e.target.value; save('dwl.testcfg', testCfg); avail();
    }));
    avail();
    document.getElementById('t-start').addEventListener('click', () => {
      const pool = testPool();
      if (pool.length < 4) return toast('Замало слів для тесту з такими фільтрами');
      const qs = shuffle(pool.slice()).slice(0, testCfg.count).map(w => makeQuestion(w, testCfg.mode, pool));
      S.test = { mode: testCfg.mode, qs, i: 0, score: 0, results: [], fb: null };
      renderTest();
    });
  }
  function testHistoryHtml() {
    if (!S.tests.length) return '';
    return '<div class="card" style="margin-top:14px"><h3>Останні тести</h3><table class="stats"><tr><th>Дата</th><th>Режим</th><th>Результат</th></tr>' +
      S.tests.slice(-10).reverse().map(t => '<tr><td>' + fmtDate(t.d) + '</td><td>' + esc((TEST_MODES.find(m => m[0] === t.m) || [0, t.m])[1]) + '</td><td>' +
        t.s + ' / ' + t.t + ' (' + Math.round(100 * t.s / t.t) + '%)</td></tr>').join('') + '</table></div>';
  }
  function renderTestResult() {
    const T = S.test;
    const total = T.results.length;
    if (!T.saved && total) {
      S.tests.push({ d: today(), m: T.mode, s: T.score, t: total }); S.tests = S.tests.slice(-50); save(LS.tests, S.tests); T.saved = true;
    }
    const wrong = T.results.filter(r => !r.ok);
    $app.innerHTML = '' +
      '<div class="page-head"><div><h1>Результат: ' + T.score + ' / ' + total + (total ? ' (' + Math.round(100 * T.score / total) + '%)' : '') + '</h1>' +
        '<div class="muted">' + esc(TEST_MODES.find(m => m[0] === T.mode)[1]) + '</div></div>' +
        '<div class="row">' + (wrong.length ? '<button class="btn" id="t-mark">Позначити помилки (Fehler +1)</button><button class="btn" id="t-learn">Вчити помилки картками</button>' : '') +
        '<button class="btn primary" id="t-again">Новий тест</button></div></div>' +
      '<div class="card"><table class="res-table"><tr><th>#</th><th>Питання</th><th>Ваша відповідь</th><th>Правильно</th><th></th></tr>' +
        T.results.map((r, i) => '<tr><td>' + (i + 1) + '</td><td>' + r.prompt + '</td><td>' + esc(r.given || '—') + '</td><td>' + esc(r.answer) + '</td><td class="' +
          (r.ok ? 'res-ok">✓' : 'res-bad">✗') + '</td></tr>').join('') + '</table></div>';
    document.getElementById('t-again').addEventListener('click', () => { S.test = null; renderTest(); });
    const mk = document.getElementById('t-mark');
    if (mk) mk.addEventListener('click', () => { wrong.forEach(r => rate(r.n, 'error')); mk.disabled = true; toast('Помилки додано до лічильника Fehler'); });
    const ln = document.getElementById('t-learn');
    if (ln) ln.addEventListener('click', () => { startSession('list', wrong.map(r => r.n), 'Помилки з тесту'); location.hash = '#cards'; });
  }

  /* =====================================================================
     Вкладка «Статистика»
     ===================================================================== */
  function renderStats() {
    const groups = (key, keys) => keys.map(k => {
      const ws = S.words.filter(w => w[key] === k);
      const c = [0, 0, 0, 0];
      ws.forEach(w => { const s = stage(w.n); c[s === 0 ? 0 : s <= 2 ? 1 : s <= 4 ? 2 : 3]++; });
      return { k, c, total: ws.length };
    }).filter(g => g.total);
    const colors = ['var(--st-neu)', 'var(--st-lerne)', 'var(--st-festigen)', 'var(--st-kann)'];
    const gTable = (title, gs) => '<div class="card"><h3>' + title + '</h3><table class="stats"><tr><th></th><th>Neu</th><th>Lerne</th><th>Festigen</th><th>Kann ich</th><th>Всього</th><th>Знаю</th><th></th></tr>' +
      gs.map(g => '<tr><td>' + esc(g.k) + '</td>' + g.c.map(x => '<td>' + x + '</td>').join('') + '<td>' + g.total + '</td><td>' + (100 * g.c[3] / g.total).toFixed(1) + '%</td><td><div class="stack">' +
        g.c.map((x, i) => '<i style="width:' + (100 * x / g.total) + '%;background:' + colors[i] + '"></i>').join('') + '</div></td></tr>').join('') + '</table></div>';
    const tot = [0, 0, 0, 0];
    S.words.forEach(w => { const s = stage(w.n); tot[s === 0 ? 0 : s <= 2 ? 1 : s <= 4 ? 2 : 3]++; });
    const N = S.words.length;
    const days = [];
    for (let i = 13; i >= 0; i--) { const d = addDays(today(), -i); days.push([d, S.log[d] || 0]); }
    const maxD = Math.max(1, ...days.map(d => d[1]));
    const week = days.slice(-7).reduce((s, d) => s + d[1], 0);
    const hard = S.words.filter(w => errors(w.n) > 0).sort((a, b) => errors(b.n) - errors(a.n)).slice(0, 10);
    const errTotal = Object.values(S.progress).reduce((s, p) => s + (p.f || 0), 0);
    const fill = (f, filter) => { const ws = S.words.filter(filter || (() => true)); return [ws.filter(w => w[f]).length, ws.length]; };
    const comp = [
      ['Вимова (IPA)', fill('ipa')], ['Приклади речень', fill('bde')], ['Переклад EN', fill('en')],
      ['Präteritum / Perfekt', fill('prf', w => w.t === 'Verb')], ['Steigerung', fill('stg', w => w.t === 'Adjektiv')], ['Rektion', fill('rek')],
    ];
    const wd = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
    $app.innerHTML = '' +
      '<div class="page-head"><div><h1>Statistik — твій прогрес</h1></div><div class="legend">' +
        ['Neu', 'Lerne', 'Festigen', 'Kann ich'].map((l, i) => '<span><i class="dot" style="background:' + colors[i] + '"></i>' + l + '</span>').join('') + '</div></div>' +
      '<div class="stat-tiles">' +
        '<div class="tile"><b>' + N + '</b><span>всього слів</span></div>' +
        '<div class="tile"><b>' + (100 * (N - tot[0]) / N).toFixed(1) + '%</b><span>почав вчити</span></div>' +
        '<div class="tile"><b>' + (100 * tot[3] / N).toFixed(1) + '%</b><span>знаю (Kann ich)</span></div>' +
        '<div class="tile"><b>' + week + '</b><span>повторень за 7 днів</span></div>' +
        '<div class="tile"><b>' + errTotal + '</b><span>помилок усього</span></div>' +
      '</div>' +
      '<div class="card" style="margin-bottom:14px"><h3>Загальний прогрес</h3><div class="stack" style="height:16px">' +
        tot.map((x, i) => '<i style="width:' + (100 * x / N) + '%;background:' + colors[i] + '" title="' + x + '"></i>').join('') + '</div>' +
        '<div class="legend" style="margin-top:8px">' + ['Neu', 'Lerne', 'Festigen', 'Kann ich'].map((l, i) => '<span>' + l + ': <b>' + tot[i] + '</b></span>').join('') + '</div></div>' +
      '<div class="grid grid-2">' +
        gTable('За рівнем (Niveau)', groups('l', LEVELS)) +
        gTable('За частиною мови (Wortart)', groups('t', TYPES)) +
        '<div class="card"><h3>Активність за 14 днів</h3><div class="bars">' + days.map(([d, c]) =>
          '<div class="b" title="' + fmtDate(d) + ': ' + c + '"><em>' + (c || '') + '</em><i style="height:' + (100 * c / maxD) + '%"></i><span>' +
          wd[new Date(d + 'T12:00').getDay()] + ' ' + d.slice(8) + '</span></div>').join('') + '</div></div>' +
        '<div class="card"><h3>Найважчі слова (Top 10)</h3>' + (hard.length ? miniList(hard, w => '<span class="res-bad">' + errors(w.n) + '</span>') : '<div class="empty">Поки немає помилок</div>') + '</div>' +
        '<div class="card"><h3>Повнота даних</h3><table class="stats"><tr><th></th><th>Заповнено</th><th>з</th><th>%</th></tr>' +
          comp.map(([l, [a, b]]) => '<tr><td>' + l + '</td><td>' + a + '</td><td>' + b + '</td><td>' + (b ? (100 * a / b).toFixed(1) : 0) + '%</td></tr>').join('') + '</table></div>' +
        '<div>' + (testHistoryHtml() || '<div class="card"><h3>Тести</h3><div class="empty">Ще не було тестів. <a href="#test">Пройти тест</a></div></div>') + '</div>' +
      '</div>';
  }

  /* =====================================================================
     Вкладка «Додати / редагувати»
     ===================================================================== */
  function renderAdd(editNr) {
    const w = editNr ? S.byNr.get(+editNr) : null;
    const v = w || { t: 'Substantiv', l: 'A1', h: 3 };
    const f = (id, label, cls, extra) => '<label class="field ' + (cls || '') + '">' + label + '<input type="text" id="a-' + id + '" value="' + esc(v[id] || '') + '"' + (extra || '') + '></label>';
    const mine = S.words.filter(x => x.custom);
    $app.innerHTML = '' +
      '<div class="page-head"><div><h1>' + (w ? 'Редагувати слово № ' + w.n : 'Додати нове слово') + '</h1><div class="muted">' +
        (w && !w.custom ? 'Зміни зберігаються у вашому браузері поверх оригінальної таблиці; оригінал можна повернути.' : 'Нові слова отримують наступний номер і з\'являються в усіх розділах.') + '</div></div>' +
        (w ? '<a class="btn" href="#add">+ Нове слово</a>' : '') + '</div>' +
      '<form class="card" id="add-form" autocomplete="off"><div class="form-grid">' +
        f('w', 'Слово (Wort) *', 'span2', ' required placeholder="напр. Hund / gehen / schön"') +
        '<label class="field">Артикль<select id="a-a">' + opts([['', '—'], 'der', 'die', 'das'], v.a || '') + '</select></label>' +
        f('p', 'Множина (Plural)', '', ' placeholder="Hunde, - (немає), -en"') +
        '<label class="field">Частина мови *<select id="a-t">' + opts(TYPES, v.t) + '</select></label>' +
        '<label class="field">Рівень<select id="a-l">' + opts(LEVELS, v.l || 'A1') + '</select></label>' +
        '<label class="field">Частотність (1–5)<select id="a-h">' + opts([1, 2, 3, 4, 5], v.h || 3) + '</select></label>' +
        f('ipa', 'Вимова (IPA)', '', ' placeholder="[hʊnt]"') +
        f('uk', 'Переклад українською *', 'span2', ' required') +
        f('en', 'Переклад англійською', 'span2') +
        f('prt', 'Präteritum (er/sie/es)', '', ' placeholder="ging / machte auf"') +
        f('prf', 'Perfekt', '', ' placeholder="ist gegangen"') +
        f('stg', 'Steigerung', '', ' placeholder="schöner – am schönsten"') +
        f('rek', 'Керування (Rektion)', '', ' placeholder="auf + Akk."') +
        f('bde', 'Приклад (DE)', 'span2') + f('buk', 'Приклад (UK)', 'span2') +
        '<label class="field span2">Тема<input type="text" id="a-th" list="themes" value="' + esc(v.th || '') + '" placeholder="напр. Їжа, Робота"><datalist id="themes">' + themes().map(t => '<option value="' + esc(t) + '">').join('') + '</datalist></label>' +
        f('no', 'Нотатка', 'span2') +
        '<div class="span4" id="a-dup"></div>' +
        '<div class="span4 row"><span class="muted small">Підглянути у словниках:</span>' +
          ['Duden', 'DWDS', 'Google Translate', 'Wiktionary', 'Verbformen'].map(x => '<button type="button" class="btn small" data-look="' + x + '">' + x + '</button>').join('') +
          '<button type="button" class="btn small" id="a-auto" title="Заповнити Präteritum/Perfekt для слабкого дієслова або Steigerung">⚡ Автоформи</button>' +
          '<button type="button" class="btn small" id="a-say">🔊</button></div>' +
      '</div><div class="row" style="margin-top:14px"><span class="spacer"></span>' +
        (w ? '<button type="button" class="btn" id="a-cancel">Скасувати</button>' : '') +
        '<button class="btn primary big">' + (w ? '💾 Зберегти зміни' : '➕ Додати слово') + '</button></div></form>' +
      '<div class="card" style="margin-top:14px"><div class="row"><h2 style="margin:0">Мої слова (' + mine.length + ')</h2><span class="spacer"></span>' +
        (mine.length ? '<button class="btn small" id="a-cards">🃏 Вчити картками</button>' : '') + '</div>' +
        (mine.length ? miniList(mine.slice().reverse(), x => '<a class="btn small" href="#add/' + x.n + '">✎</a>') : '<div class="empty">Ви ще не додали власних слів.</div>') + '</div>' +
      (w ? '' : '<div class="card" style="margin-top:14px" id="cand-box"><div class="empty">Завантаження пропозицій…</div></div>');

    const val = id => document.getElementById('a-' + id).value.trim();
    const dupCheck = () => {
      const k = Forms.lookupWord(val('w')).toLowerCase();
      const d = k ? S.words.filter(x => x._k === k && (!w || x.n !== w.n)) : [];
      document.getElementById('a-dup').innerHTML = d.length ? '<div class="warn">⚠ Таке слово вже є: ' + d.map(x =>
        '<a href="#" data-open="' + x.n + '">№ ' + x.n + ' ' + esc(x.w) + ' (' + esc(x.t) + ')</a>').join(', ') + '. Можна все одно додати (наприклад, інше значення).</div>' : '';
    };
    document.getElementById('a-w').addEventListener('input', dupCheck); dupCheck();
    document.getElementById('a-dup').addEventListener('click', e => e.preventDefault());
    document.querySelectorAll('[data-look]').forEach(b => b.addEventListener('click', () => {
      const tmp = { w: val('w') || 'Wort', a: val('a'), t: val('t') };
      const div = document.createElement('div'); div.innerHTML = dictLinks(tmp);
      const a = [...div.querySelectorAll('a')].find(x => x.textContent.startsWith(b.getAttribute('data-look')));
      if (a) window.open(a.href, '_blank', 'noopener');
    }));
    document.getElementById('a-say').addEventListener('click', () => speak((val('a') ? val('a') + ' ' : '') + val('w')));
    document.getElementById('a-auto').addEventListener('click', () => {
      const t = val('t'), word = val('w').replace(/^sich\s+/, '');
      if (t === 'Verb' && word) {
        const stem = word.replace(/e?n$/, '');
        const insep = /^(be|ge|er|ver|zer|ent|emp|miss)/.test(word) || /ieren$/.test(word);
        const e = /[dt]$/.test(stem) || /[^aeiouäöülrh][mn]$/.test(stem) ? 'e' : '';
        if (!val('prt')) document.getElementById('a-prt').value = stem + e + 'te';
        if (!val('prf')) document.getElementById('a-prf').value = 'hat ' + (insep ? '' : 'ge') + stem + e + 't';
        toast('Заповнено як для слабкого дієслова — перевірте!');
      } else if (t === 'Adjektiv' && word) {
        const c = Forms.comparison({ w: word });
        if (c && !val('stg')) document.getElementById('a-stg').value = c.comp + ' – ' + c.sup;
        toast('Ступені порівняння згенеровано — перевірте умлаут');
      } else toast('Автоформи доступні для дієслів і прикметників');
    });
    const cancel = document.getElementById('a-cancel');
    if (cancel) cancel.addEventListener('click', () => history.back());
    if (!w) renderCandidates();
    const cards = document.getElementById('a-cards');
    if (cards) cards.addEventListener('click', () => { startSession('mine', mine.map(x => x.n), 'Мої слова'); location.hash = '#cards'; });

    document.getElementById('add-form').addEventListener('submit', e => {
      e.preventDefault();
      const data = {};
      EDITABLE.forEach(k => { data[k] = k === 'h' ? +val(k) : val(k); });
      if (!data.w || !data.uk) return toast('Заповніть слово і переклад');
      if (data.t !== 'Substantiv') data.a = data.a || '';
      if (w && w.custom) {
        Object.assign(w, data); prep(w);
        S.custom = S.custom.map(c => c.n === w.n ? Object.assign({}, c, data) : c);
        save(LS.custom, S.custom);
        toast('Зміни збережено');
      } else if (w) {
        const orig = S.base.get(w.n), diff = {};
        EDITABLE.forEach(k => { if (String(orig[k] == null ? '' : orig[k]) !== String(data[k])) diff[k] = data[k]; });
        Object.assign(w, orig, diff, { edited: Object.keys(diff).length > 0 }); prep(w);
        if (Object.keys(diff).length) S.over[w.n] = diff; else delete S.over[w.n];
        save(LS.over, S.over);
        toast('Зміни збережено');
      } else {
        const nw = Object.assign({ n: nextCustomNr() }, data, S.pendingRank || {});
        S.pendingRank = null;
        S.custom.push(nw); save(LS.custom, S.custom);
        const obj = Object.assign({}, nw, { custom: true }); prep(obj);
        S.words.push(obj); S.byNr.set(obj.n, obj);
        toast('Слово № ' + obj.n + ' додано');
        S.listCache = null;
        renderAdd();
        openWord(obj.n, [obj.n]);
        return;
      }
      S.listCache = null;
      openWord(w.n);
      renderAdd(w.n);
    });
  }
  function deleteCustom(n) {
    const w = S.byNr.get(n);
    if (!w || !w.custom || !confirm('Видалити слово «' + w.w + '»? Його прогрес теж буде видалено.')) return;
    S.custom = S.custom.filter(c => c.n !== n); save(LS.custom, S.custom);
    S.words = S.words.filter(x => x.n !== n); S.byNr.delete(n);
    delete S.progress[n]; save(LS.progress, S.progress);
    S.listCache = null; closeModal(); refreshView(); toast('Слово видалено');
  }
  function revertWord(n) {
    const w = S.byNr.get(n), orig = S.base.get(n);
    if (!w || !orig || !confirm('Повернути оригінальні дані зі словника?')) return;
    EDITABLE.forEach(k => { w[k] = orig[k]; }); w.edited = false; prep(w);
    delete S.over[n]; save(LS.over, S.over);
    S.listCache = null; openWord(n); refreshView(); toast('Оригінал повернуто');
  }

  /* =====================================================================
     Пропозиції з частотного словника DeReWo
     ===================================================================== */
  let CANDS = null;
  let candHidden = load('dwl.candHidden', []);
  const candCfg = { lvl: '', type: '', show: 30 };

  function addCustomWord(data) {
    const nw = Object.assign({ n: nextCustomNr() }, data);
    S.custom.push(nw); save(LS.custom, S.custom);
    const obj = Object.assign({}, nw, { custom: true }); prep(obj);
    S.words.push(obj); S.byNr.set(obj.n, obj);
    S.listCache = null;
    return obj;
  }
  function candToWord(c) {
    const d = {};
    EDITABLE.forEach(k => { d[k] = c[k] == null ? '' : c[k]; });
    d.h = +c.h || 3; d.fr = c.fr; d.fk = c.fk;
    d.no = 'Додано з частотного списку DeReWo';
    return d;
  }
  async function renderCandidates() {
    const box = document.getElementById('cand-box');
    if (!box) return;
    if (!CANDS) {
      try { CANDS = await fetch('data/candidates.json?v=3').then(r => r.json()); }
      catch (e) { box.innerHTML = '<div class="empty">Не вдалося завантажити пропозиції</div>'; return; }
    }
    const have = new Set(S.words.map(w => w._k));
    const all = CANDS.filter(c => !have.has(Forms.lookupWord(c.w).toLowerCase()) && !candHidden.includes(c.w));
    const list = all.filter(c => (!candCfg.lvl || c.l === candCfg.lvl) && (!candCfg.type || c.t === candCfg.type));
    const part = list.slice(0, candCfg.show);
    box.innerHTML = '' +
      '<div class="row" style="margin-bottom:6px"><h2 style="margin:0">💡 Пропозиції: частотні слова, яких немає у словнику (' + all.length + ')</h2></div>' +
      '<p class="muted small" style="margin:0 0 10px">Ваш словник зіставлено з частотним списком <a href="' + DEREWO_URL + '" target="_blank" rel="noopener">DeReWo</a> ' +
        '(Institut für Deutsche Sprache, Mannheim; CC BY-NC 3.0): для ' + S.words.filter(w => w.fr).length + ' слів визначено ранг. ' +
        'Нижче — загальновживані слова з першої ~8000 лем, яких бракує. Переклади, рівні й форми підготовлені автоматично (Claude) — перегляньте перед додаванням. ' +
        'Додані слова потрапляють у «Мої слова».</p>' +
      '<div class="row" style="margin-bottom:8px">' +
        '<select id="cd-lvl">' + opts([['', 'Усі рівні']].concat(LEVELS), candCfg.lvl) + '</select>' +
        '<select id="cd-type">' + opts([['', 'Усі частини мови'], 'Substantiv', 'Verb', 'Adjektiv', 'Adverb', 'Präposition', 'Konjunktion', 'Pronomen'], candCfg.type) + '</select>' +
        '<span class="spacer"></span>' +
        (part.length ? '<button class="btn small primary" id="cd-all">➕ Додати всі показані (' + part.length + ')</button>' : '') +
        (candHidden.length ? '<button class="btn small ghost" id="cd-unhide">Повернути приховані (' + candHidden.length + ')</button>' : '') +
      '</div>' +
      (part.length ? '<table class="res-table"><tr><th>DeReWo</th><th>Слово</th><th>Переклад</th><th></th></tr>' + part.map(c =>
        '<tr><td class="muted">№ ' + c.fr + '</td>' +
        '<td><b>' + headHtml(c) + '</b>' + (c.p && c.p !== '-' ? '<div class="muted small">Pl. ' + esc(c.p) + '</div>' : '') +
          (c.prf ? '<div class="muted small">' + esc(c.prt) + ' · ' + esc(c.prf) + '</div>' : '') +
          '<div class="row" style="gap:4px;margin-top:2px"><span class="chip">' + esc(c.t) + '</span>' + lvlChip(c.l) + '</div></td>' +
        '<td>' + esc(c.uk) + '<div class="muted small">' + esc(c.en) + '</div></td>' +
        '<td style="white-space:nowrap">' + speakBtn(speakText(c)) +
          ' <a class="btn small ghost" href="https://www.duden.de/suchen/dudenonline/' + encodeURIComponent(c.w) + '" target="_blank" rel="noopener" title="Перевірити в Duden">Duden</a>' +
          ' <button class="btn small" data-cadd="' + esc(c.w) + '">➕</button>' +
          ' <button class="btn small ghost" data-chide="' + esc(c.w) + '" title="Приховати">✕</button></td></tr>').join('') + '</table>'
        : '<div class="empty">Немає пропозицій з такими фільтрами.</div>') +
      (list.length > part.length ? '<div class="more"><button class="btn" id="cd-more">Показати ще (' + (list.length - part.length) + ')</button></div>' : '');

    const re = () => renderCandidates();
    document.getElementById('cd-lvl').addEventListener('change', e => { candCfg.lvl = e.target.value; candCfg.show = 30; re(); });
    document.getElementById('cd-type').addEventListener('change', e => { candCfg.type = e.target.value; candCfg.show = 30; re(); });
    const more = document.getElementById('cd-more'); if (more) more.addEventListener('click', () => { candCfg.show += 50; re(); });
    const un = document.getElementById('cd-unhide'); if (un) un.addEventListener('click', () => { candHidden = []; save('dwl.candHidden', candHidden); re(); });
    const addAll = document.getElementById('cd-all');
    if (addAll) addAll.addEventListener('click', () => {
      if (!confirm('Додати ' + part.length + ' слів до «Мої слова»?')) return;
      part.forEach(c => addCustomWord(candToWord(c)));
      toast('Додано слів: ' + part.length); renderAdd();
    });
    box.querySelectorAll('[data-cadd]').forEach(b => b.addEventListener('click', () => {
      const c = CANDS.find(x => x.w === b.getAttribute('data-cadd'));
      const o = addCustomWord(candToWord(c));
      toast('Слово № ' + o.n + ' «' + o.w + '» додано'); renderAdd();
    }));
    box.querySelectorAll('[data-chide]').forEach(b => b.addEventListener('click', () => {
      candHidden.push(b.getAttribute('data-chide')); save('dwl.candHidden', candHidden); re();
    }));
  }

  /* =====================================================================
     Вкладка «Квіз»
     ===================================================================== */
  const QUIZ_GAMES = [
    ['time', '⏱ На час — 60 секунд'], ['survival', '❤️ Виживання — 3 життя, 10 с на питання'], ['sprint', '⚡ Спринт — 20 питань якнайшвидше'],
  ];
  const QUIZ_TYPES = [
    ['mix', 'Змішані питання'], ['mc', 'DE → UK'], ['mc-de', 'UK → DE'], ['mc-en', 'DE → EN'], ['art', 'Артикль der / die / das'],
  ];
  const quizCfg = Object.assign({ game: 'time', type: 'mix', lvl: '', set: 'all' }, load('dwl.quizcfg', {}));
  let quizRec = load('dwl.quiz', {});
  let Q = null;

  function quizPool() {
    return S.words.filter(w => {
      if (!w.uk) return false;
      if (quizCfg.lvl && w.l !== quizCfg.lvl) return false;
      if (quizCfg.set === 'learned' && !stage(w.n)) return false;
      if (quizCfg.set === 'hard' && errors(w.n) < 2) return false;
      if (quizCfg.type === 'art' && !(w.t === 'Substantiv' && w.a && !/,/.test(w.w))) return false;
      if (quizCfg.type === 'mc-en' && !w.en) return false;
      return true;
    });
  }
  function quizNext() {
    const pool = Q.pool;
    let w, type = quizCfg.type;
    for (let tries = 0; tries < 50; tries++) {
      w = pool[Math.floor(Math.random() * pool.length)];
      if (!Q.used.has(w.n)) break;
    }
    Q.used.add(w.n);
    if (type === 'mix') {
      const opts2 = ['mc', 'mc-de'];
      if (w.en) opts2.push('mc-en');
      if (w.t === 'Substantiv' && w.a && !/,/.test(w.w)) opts2.push('art', 'art');
      type = opts2[Math.floor(Math.random() * opts2.length)];
    }
    Q.q = makeQuestion(w, type, pool);
    Q.qStart = Date.now();
    Q.locked = false;
  }
  function quizStart() {
    const pool = quizPool();
    if (pool.length < 8) return toast('Замало слів для квізу з такими фільтрами');
    Q = { pool, used: new Set(), score: 0, streak: 0, bestStreak: 0, correct: 0, total: 0, lives: 3, start: Date.now(), mistakes: [], over: false, fb: null };
    quizNext();
    renderQuiz();
    clearInterval(quizTick);
    quizTick = setInterval(quizTimer, 100);
  }
  let quizTick = null;
  function quizTimer() {
    if (!Q || Q.over) { clearInterval(quizTick); return; }
    if (S.view !== 'quiz') { clearInterval(quizTick); Q = null; return; }
    const now = Date.now();
    const bar = document.getElementById('qz-bar');
    const lbl = document.getElementById('qz-time');
    if (quizCfg.game === 'time') {
      const left = Math.max(0, 60000 - (now - Q.start));
      if (bar) bar.style.width = (100 * left / 60000) + '%';
      if (lbl) lbl.textContent = Math.ceil(left / 1000) + ' с';
      if (!left) quizEnd();
    } else if (quizCfg.game === 'survival') {
      if (Q.locked) return;
      const left = Math.max(0, 10000 - (now - Q.qStart));
      if (bar) bar.style.width = (100 * left / 10000) + '%';
      if (lbl) lbl.textContent = Math.ceil(left / 1000) + ' с';
      if (!left) quizAnswer(null);
    } else {
      const sec = (now - Q.start) / 1000;
      if (lbl) lbl.textContent = sec.toFixed(1) + ' с';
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
      const mult = Math.min(5, 1 + Math.floor(Q.streak / 5));
      Q.score += 10 * mult;
    } else {
      Q.streak = 0;
      Q.mistakes.push({ n: q.n, prompt: q.prompt, answer: q.answer });
      if (quizCfg.game === 'survival') Q.lives--;
    }
    Q.fb = { ok, a };
    renderQuiz();
    if (ok && (q.mode === 'art' || q.mode === 'mc-de')) speak(speakText(S.byNr.get(q.n)));
    setTimeout(() => {
      if (!Q || Q.over) return;
      if ((quizCfg.game === 'survival' && Q.lives <= 0) || (quizCfg.game === 'sprint' && Q.total >= 20)) return quizEnd();
      Q.fb = null; quizNext(); renderQuiz();
    }, ok ? 450 : 1400);
  }
  function quizEnd() {
    if (!Q || Q.over) return;
    Q.over = true; clearInterval(quizTick);
    Q.secs = (Date.now() - Q.start) / 1000;
    if (quizCfg.game === 'sprint') Q.score += Math.max(0, Math.round(120 - Q.secs)) * (Q.correct / 20 >= 0.5 ? 1 : 0);
    const key = quizCfg.game + '|' + quizCfg.type;
    const prev = quizRec[key];
    Q.record = !prev || Q.score > prev.best;
    if (Q.record && Q.score > 0) quizRec[key] = { best: Q.score, d: today(), streak: Q.bestStreak };
    quizRec._history = (quizRec._history || []).concat([{ d: today(), g: quizCfg.game, t: quizCfg.type, s: Q.score, c: Q.correct, n: Q.total }]).slice(-50);
    save('dwl.quiz', quizRec);
    S.log[today()] = (S.log[today()] || 0); save(LS.log, S.log);
    renderQuiz();
  }

  function renderQuiz() {
    if (!Q) return renderQuizSetup();
    if (Q.over) return renderQuizResult();
    const q = Q.q, fb = Q.fb;
    const mult = Math.min(5, 1 + Math.floor(Q.streak / 5));
    $app.innerHTML = '' +
      '<div class="flash-wrap">' +
        '<div class="quiz-hud">' +
          '<div><b>' + Q.score + '</b><span>очки</span></div>' +
          '<div><b>' + (Q.streak ? '🔥 ' + Q.streak : '0') + '</b><span>серія' + (mult > 1 ? ' · ×' + mult : '') + '</span></div>' +
          (quizCfg.game === 'survival' ? '<div><b>' + '❤️'.repeat(Math.max(0, Q.lives)) + '<span style="opacity:.25">' + '❤️'.repeat(3 - Math.max(0, Q.lives)) + '</span></b><span>життя</span></div>' : '') +
          (quizCfg.game === 'sprint' ? '<div><b>' + Q.total + ' / 20</b><span>питань</span></div>' : '') +
          '<div><b id="qz-time">…</b><span>час</span></div>' +
          '<button class="btn small ghost" id="qz-stop">Стоп</button>' +
        '</div>' +
        '<div class="progress"><i id="qz-bar" style="width:100%"></i></div>' +
        '<div class="card quiz-card' + (fb ? (fb.ok ? ' flash-ok' : ' flash-bad') : '') + '">' +
          '<div class="test-q">' + q.prompt + '</div>' +
          '<div class="test-hint">' + esc({ mc: 'Оберіть переклад', 'mc-de': 'Оберіть німецьке слово', 'mc-en': 'Choose the translation', art: 'Оберіть артикль: ' + q.hint }[q.mode] || '').replace(/&amp;/g, '&') + '</div>' +
          '<div class="choices' + (q.mode === 'art' ? ' art3' : '') + '">' + q.choices.map((c, i) => {
            let cls = 'btn';
            if (fb) {
              if (q.check(c.n)) cls += ' ok';
              else if (String(c.n) === String(fb.a)) cls += ' bad';
            }
            return '<button class="' + cls + '" data-qa="' + esc(c.n) + '"' + (fb ? ' disabled' : '') + '><span class="kbd">' + (i + 1) + '</span> ' + c.html + '</button>';
          }).join('') + '</div>' +
          (fb && !fb.ok ? '<div class="feedback bad">' + (fb.a === null ? '⏰ Час вийшов. ' : '✗ ') + 'Правильно: <b>' + esc(q.answer) + '</b></div>' : '') +
        '</div>' +
      '</div>';
    document.querySelectorAll('[data-qa]').forEach(b => b.addEventListener('click', () => quizAnswer(b.getAttribute('data-qa'))));
    document.getElementById('qz-stop').addEventListener('click', quizEnd);
    quizTimer();
  }

  function quizRecordsHtml() {
    const rows = QUIZ_GAMES.map(g => '<tr><td>' + esc(g[1].split(' — ')[0]) + '</td>' + QUIZ_TYPES.map(t => {
      const r = quizRec[g[0] + '|' + t[0]];
      return '<td>' + (r ? '<b>' + r.best + '</b><div class="muted small">' + fmtDate(r.d) + '</div>' : '<span class="muted">—</span>') + '</td>';
    }).join('') + '</tr>').join('');
    return '<div class="card" style="margin-top:14px"><h3>🏆 Мої рекорди</h3><div style="overflow-x:auto"><table class="stats"><tr><th></th>' +
      QUIZ_TYPES.map(t => '<th>' + esc(t[1]) + '</th>').join('') + '</tr>' + rows + '</table></div></div>';
  }
  function renderQuizSetup() {
    $app.innerHTML = '' +
      '<div class="page-head"><div><h1>🎯 Квіз — тренування на швидкість</h1><div class="muted">Обирайте правильну відповідь з варіантів. Серія з 5 правильних відповідей підвищує множник очок (до ×5).</div></div></div>' +
      '<div class="card"><div class="form-grid">' +
        '<label class="field span2">Гра<select id="qz-game">' + opts(QUIZ_GAMES, quizCfg.game) + '</select></label>' +
        '<label class="field span2">Тип питань<select id="qz-type">' + opts(QUIZ_TYPES, quizCfg.type) + '</select></label>' +
        '<label class="field span2">Рівень<select id="qz-lvl">' + opts([['', 'Усі']].concat(LEVELS), quizCfg.lvl) + '</select></label>' +
        '<label class="field span2">Слова<select id="qz-set">' + opts([['all', 'Усі'], ['learned', 'Тільки ті, що вчу/знаю'], ['hard', 'Важкі (Fehler ≥ 2)']], quizCfg.set) + '</select></label>' +
      '</div><div class="row" style="margin-top:14px"><span class="muted" id="qz-avail"></span><span class="spacer"></span>' +
        '<button class="btn primary big" id="qz-start">▶ Грати</button></div></div>' +
      '<p class="muted small" style="text-align:center">Клавіші <span class="kbd">1</span>–<span class="kbd">4</span> — вибір відповіді.</p>' +
      quizRecordsHtml();
    const avail = () => { document.getElementById('qz-avail').textContent = 'Слів для квізу: ' + quizPool().length; };
    ['game', 'type', 'lvl', 'set'].forEach(k => document.getElementById('qz-' + k).addEventListener('change', e => { quizCfg[k] = e.target.value; save('dwl.quizcfg', quizCfg); avail(); }));
    avail();
    document.getElementById('qz-start').addEventListener('click', quizStart);
  }
  function renderQuizResult() {
    const key = quizCfg.game + '|' + quizCfg.type;
    const best = quizRec[key];
    const uniq = [...new Map(Q.mistakes.map(m => [m.n, m])).values()];
    $app.innerHTML = '' +
      '<div class="flash-wrap"><div class="card" style="text-align:center">' +
        (Q.record && Q.score > 0 ? '<div style="font-size:42px">🏆</div><h2>Новий рекорд!</h2>' : '<div style="font-size:42px">🎯</div><h2>Гру завершено</h2>') +
        '<div class="quiz-hud" style="justify-content:center">' +
          '<div><b>' + Q.score + '</b><span>очки</span></div>' +
          '<div><b>' + Q.correct + ' / ' + Q.total + '</b><span>правильно</span></div>' +
          '<div><b>🔥 ' + Q.bestStreak + '</b><span>найдовша серія</span></div>' +
          '<div><b>' + Math.round(Q.secs) + ' с</b><span>час</span></div>' +
          '<div><b>' + (best ? best.best : 0) + '</b><span>рекорд</span></div>' +
        '</div>' +
        '<div class="row" style="justify-content:center;margin-top:12px">' +
          '<button class="btn primary big" id="qz-again">↻ Ще раз</button>' +
          '<button class="btn big" id="qz-setup">Налаштування</button>' +
          (uniq.length ? '<button class="btn big" id="qz-learn">🃏 Вчити помилки</button>' : '') +
        '</div></div>' +
      (uniq.length ? '<div class="card" style="margin-top:14px"><h3>Помилки</h3><table class="res-table">' + uniq.map(m =>
        '<tr><td>' + m.prompt + '</td><td><b>' + esc(m.answer) + '</b></td><td><button class="btn small ghost" data-open="' + m.n + '">Про слово</button></td></tr>').join('') +
        '</table><div class="row" style="margin-top:8px"><button class="btn small" id="qz-mark">Позначити як важкі (Fehler +1)</button></div></div>' : '') +
      '</div>';
    document.getElementById('qz-again').addEventListener('click', quizStart);
    document.getElementById('qz-setup').addEventListener('click', () => { Q = null; renderQuiz(); });
    const ln = document.getElementById('qz-learn');
    if (ln) ln.addEventListener('click', () => { startSession('list', uniq.map(m => m.n), 'Помилки з квізу'); Q = null; location.hash = '#cards'; });
    const mk = document.getElementById('qz-mark');
    if (mk) mk.addEventListener('click', () => { uniq.forEach(m => rate(m.n, 'error')); mk.disabled = true; toast('Fehler +1 для ' + uniq.length + ' слів'); });
  }

  /* =====================================================================
     Вкладка «Налаштування»
     ===================================================================== */
  function renderSettings() {
    const st = S.settings;
    $app.innerHTML = '' +
      '<div class="page-head"><div><h1>Налаштування</h1></div></div>' +
      '<div class="grid grid-2">' +
        '<div class="card"><h2>Щоденне навчання</h2><div class="form-grid">' +
          '<label class="field span2">Нових слів на день<input type="number" min="0" max="200" id="s-newPerDay" value="' + st.newPerDay + '"></label>' +
          '<label class="field span2">Макс. повторень на день<input type="number" min="1" max="1000" id="s-maxReviews" value="' + st.maxReviews + '"></label>' +
          '<label class="field span2">Нові слова: рівень<select id="s-newLevel">' + opts([['', 'Усі']].concat(LEVELS), st.newLevel) + '</select></label>' +
          '<label class="field span2">Нові слова: частина мови<select id="s-newType">' + opts([['', 'Усі']].concat(TYPES), st.newType) + '</select></label>' +
          '<label class="field span4">Нові слова: тема<select id="s-newTheme">' + opts([['', 'Усі']].concat(themes()), st.newTheme) + '</select></label>' +
        '</div><h3 style="margin-top:16px">Інтервали повторення (днів)</h3><div class="form-grid">' +
          [1, 2, 3, 4, 5].map(i => '<label class="field">Stufe ' + i + '<input type="number" min="0" max="365" data-int="' + i + '" value="' + st.intervals[i] + '"></label>').join('') +
        '</div></div>' +
        '<div class="card"><h2>Вигляд і вимова</h2><div class="form-grid">' +
          '<label class="field span2">Мова перекладу у списку<select id="s-trLang">' + opts([['uk', 'Українська'], ['en', 'English'], ['both', 'Обидві']], st.trLang) + '</select></label>' +
          '<label class="field span2">Тема<select id="s-theme">' + opts([['auto', 'Як у системі'], ['light', 'Світла'], ['dark', 'Темна']], st.theme) + '</select></label>' +
          '<label class="field span2">Джерело вимови<select id="s-audio">' + opts([['auto', 'Google Translate (якщо недоступно — браузер)'], ['browser', 'Голос браузера']], st.audio) + '</select></label>' +
          '<label class="field span2">Швидкість мовлення<select id="s-rate">' + opts([[0.6, 'Повільно'], [0.9, 'Нормально'], [1.1, 'Швидко']], st.rate) + '</select></label>' +
          '<div class="span4 row"><button class="btn small" type="button" data-speak="Guten Tag! Wie geht es dir?">🔊 Перевірити вимову</button></div>' +
        '</div></div>' +
        '<div class="card"><h2>Резервна копія</h2><p class="muted">Прогрес, власні слова і правки зберігаються лише в цьому браузері. Збережіть копію, щоб перенести на інший пристрій.</p>' +
          '<div class="row"><button class="btn primary" id="s-export">⬇ Експорт (JSON)</button>' +
          '<label class="btn">⬆ Імпорт (JSON)<input type="file" id="s-import" accept=".json,application/json" hidden></label>' +
          '<button class="btn" id="s-csv">⬇ Уся таблиця (CSV)</button></div>' +
          '<p class="muted small">CSV має ті самі колонки, що й аркуш «Wörter» у Google-таблиці (разом зі Stufe, датами та помилками) — його можна імпортувати назад у таблицю.</p></div>' +
        '<div class="card"><h2>Скидання</h2><p class="muted">Обережно: цю дію не можна скасувати (якщо немає резервної копії).</p>' +
          '<div class="row"><button class="btn" id="s-reset-progress">Скинути весь прогрес</button><button class="btn" id="s-reset-all">Видалити все (прогрес, мої слова, правки)</button></div></div>' +
      '</div>';
    const saveSt = () => { save(LS.settings, S.settings); updateBadge(); applyTheme(); };
    ['newPerDay', 'maxReviews'].forEach(k => document.getElementById('s-' + k).addEventListener('change', e => { st[k] = Math.max(0, +e.target.value || 0); saveSt(); }));
    ['newLevel', 'newType', 'newTheme', 'trLang', 'theme', 'audio'].forEach(k => document.getElementById('s-' + k).addEventListener('change', e => { st[k] = e.target.value; saveSt(); }));
    document.getElementById('s-rate').addEventListener('change', e => { st.rate = +e.target.value; saveSt(); });
    document.querySelectorAll('[data-int]').forEach(inp => inp.addEventListener('change', () => {
      st.intervals = st.intervals.slice(); st.intervals[+inp.getAttribute('data-int')] = Math.max(0, +inp.value || 0); saveSt();
    }));
    document.getElementById('s-export').addEventListener('click', () => {
      const data = { app: 'deutsch-wortschatz-lernen', version: 1, exported: new Date().toISOString(),
        progress: S.progress, custom: S.custom, overrides: S.over, settings: S.settings, log: S.log, tests: S.tests };
      download('wortschatz-backup-' + today() + '.json', JSON.stringify(data, null, 1));
    });
    document.getElementById('s-import').addEventListener('change', e => {
      const file = e.target.files[0]; if (!file) return;
      file.text().then(txt => {
        const d = JSON.parse(txt);
        if (d.app !== 'deutsch-wortschatz-lernen') throw new Error('format');
        if (!confirm('Замінити поточні дані даними з файлу від ' + fmtDate(String(d.exported || '').slice(0, 10)) + '?')) return;
        save(LS.progress, d.progress || {}); save(LS.custom, d.custom || []); save(LS.over, d.overrides || {});
        save(LS.settings, d.settings || {}); save(LS.log, d.log || {}); save(LS.tests, d.tests || []);
        location.reload();
      }).catch(() => toast('Не вдалося прочитати файл резервної копії'));
    });
    document.getElementById('s-csv').addEventListener('click', exportCsv);
    document.getElementById('s-reset-progress').addEventListener('click', () => {
      if (!confirm('Скинути прогрес усіх слів? Це не можна скасувати.')) return;
      S.progress = {}; S.log = {}; save(LS.progress, {}); save(LS.log, {}); afterRate(); toast('Прогрес скинуто');
    });
    document.getElementById('s-reset-all').addEventListener('click', () => {
      if (!confirm('Видалити весь прогрес, власні слова і правки? Це не можна скасувати.')) return;
      Object.values(LS).forEach(k => localStorage.removeItem(k)); location.reload();
    });
  }
  function exportCsv() {
    const head = ['Nr.', 'Wort', 'Artikel', 'Plural', 'Wortart', 'Niveau', 'Häufigkeit (1–5)', 'Übersetzung (UK)', 'Übersetzung (EN)', 'Aussprache',
      'Stufe', 'Zuletzt wiederholt', 'Fehler', 'Nächste Wiederholung', 'Status', 'Präteritum', 'Perfekt', 'Steigerung', 'Rektion', 'Beispiel (DE)', 'Beispiel (UK)', 'Thema', 'Notiz', 'DeReWo-Rang', 'DeReWo-Klasse'];
    const q = v => { const s = String(v == null ? '' : v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const rows = S.words.slice().sort((a, b) => a.n - b.n).map(w => {
      const p = prog(w.n) || {};
      return [w.n, w.w, w.a, w.p, w.t, w.l, w.h, w.uk, w.en, w.ipa, p.s || '', p.d ? fmtDate(p.d) : '', p.f || '', nextDate(w.n) ? fmtDate(nextDate(w.n)) : '',
        statusOf(w.n), w.prt, w.prf, w.stg, w.rek, w.bde, w.buk, w.th, w.no, w.fr || '', w.fk || ''].map(q).join(',');
    });
    download('woerter-' + today() + '.csv', '\ufeff' + [head.map(q).join(',')].concat(rows).join('\r\n'), 'text/csv;charset=utf-8');
  }

  /* =====================================================================
     Тема, маршрутизація, клавіатура
     ===================================================================== */
  function applyTheme() {
    const t = S.settings.theme;
    const dark = t === 'dark' || (t === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  }
  document.getElementById('theme-toggle').addEventListener('click', () => {
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    S.settings.theme = dark ? 'light' : 'dark'; save(LS.settings, S.settings); applyTheme();
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  applyTheme();

  function route() {
    const h = (location.hash || '#words').slice(1);
    const [view, arg] = h.split('/');
    // Routes of the new module shell (js/main.js, js/core/router.js) are rendered there.
    if (window.DWLRouter && window.DWLRouter.owns(view)) { S.view = ''; closeModal(); markTab(''); return; }
    const views = { words: renderWords, today: renderToday, cards: renderCards, test: renderTest, quiz: renderQuiz, stats: renderStats, add: () => renderAdd(arg), settings: renderSettings };
    if (view === 'word' && arg) { if (S.view !== 'words') { S.view = 'words'; renderWords(); markTab('words'); } openWord(+arg, filteredWords().map(w => w.n)); return; }
    const fn = views[view] || renderWords;
    S.view = views[view] ? view : 'words';
    if (S.view !== 'test' && S.test && S.test.i >= S.test.qs.length) S.test = null;
    closeModal();
    fn();
    markTab(S.view);
    window.scrollTo(0, 0);
  }
  function markTab(v) {
    document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('active', a.getAttribute('data-view') === v));
  }
  function refreshView() {
    const y = window.scrollY;
    if (S.view === 'words') renderList();
    else if (S.view === 'today') renderToday();
    else if (S.view === 'stats') renderStats();
    else return;
    window.scrollTo(0, y);
  }
  window.addEventListener('hashchange', route);

  // Bridge for the new shell: the account page keeps legacy settings in step.
  window.LegacyApp = {
    setSetting(key, value) {
      if (!(key in DEFAULTS)) return;
      S.settings[key] = value; save(LS.settings, S.settings);
      if (S.view === 'today') renderToday();
    },
  };

  document.addEventListener('keydown', e => {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
    if (!$modal.hidden) {
      if (e.key === 'Escape') closeModal();
      else if (!typing && e.key === 'ArrowLeft') stepModal(-1);
      else if (!typing && e.key === 'ArrowRight') stepModal(1);
      return;
    }
    if (typing) return;
    if (S.view === 'words' && e.key === '/') { e.preventDefault(); const q = document.getElementById('f-q'); if (q) q.focus(); }
    if (S.view === 'cards' && S.session && S.session.i < S.session.queue.length) {
      const s = S.session, st = stage(s.queue[s.i]);
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!s.shown) cardAction('show'); }
      else if (e.key === '1' && s.shown) cardAction(st ? 'bad' : 'new');
      else if (e.key === '2' && s.shown) cardAction(st ? 'good' : 'known');
      else if (e.key === 'ArrowRight') cardAction('skip');
    }
    if (S.view === 'quiz' && Q && !Q.over && !Q.locked && ['1', '2', '3', '4'].includes(e.key)) {
      const c = Q.q.choices[+e.key - 1]; if (c) quizAnswer(String(c.n));
    }
    if (S.view === 'test' && S.test && S.test.i < S.test.qs.length) {
      const q = S.test.qs[S.test.i];
      if (S.test.fb && e.key === 'Enter') { e.preventDefault(); nextQ(); }
      else if (!S.test.fb && q.choices) {
        const i = q.mode === 'art' ? { d: -1 }[e.key] : +e.key - 1;
        if (q.mode === 'art' && ['1', '2', '3'].includes(e.key)) answer(q.choices[+e.key - 1].n);
        else if (i >= 0 && i < q.choices.length) answer(q.choices[i].n);
      }
    }
  });

  /* =====================================================================
     Старт
     ===================================================================== */
  loadData().then(() => {
    updateBadge();
    route();
  }).catch(err => {
    console.error(err);
    $app.innerHTML = '<div class="empty">Не вдалося завантажити словник. Оновіть сторінку.</div>';
  });

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
