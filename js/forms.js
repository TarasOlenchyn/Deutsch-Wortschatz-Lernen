/* Генерація граматичних форм: відмінювання іменників і прикметників,
   дієвідмінювання дієслів, ступені порівняння.
   Форми будуються за правилами з даних таблиці (Plural, Präteritum, Perfekt, Steigerung).
   Для нерегулярних випадків правила можуть помилятися — тому в інтерфейсі
   поруч завжди є посилання на Duden / DWDS / Verbformen. */
(function (global) {
  'use strict';

  const PERSONS = ['ich', 'du', 'er/sie/es', 'wir', 'ihr', 'sie/Sie'];
  const REFL = ['mich', 'dich', 'sich', 'uns', 'euch', 'sich'];
  const CASES = ['Nominativ', 'Akkusativ', 'Dativ', 'Genitiv'];

  /* ---------- допоміжне ---------- */
  function firstAlt(s) {
    return String(s || '').split(/\s*\/\s*|,\s*/)[0].trim();
  }
  function stripParensChars(s) {
    return String(s || '').replace(/[()]/g, '');
  }
  /* Слово для пошуку в словниках */
  function lookupWord(w) {
    let s = String(w || '').split(',')[0];
    s = s.replace(/\(sich\)\s*/g, '').replace(/^sich\s+/, '');
    s = stripParensChars(s).replace(/\s+/g, ' ').trim();
    return s;
  }

  /* ---------- дієслова ---------- */
  // Сильні дієслова зі зміною голосної в Präsens: [du, er, Imperativ du]
  const STRONG = {
    fahren: ['fährst', 'fährt'], tragen: ['trägst', 'trägt'], schlagen: ['schlägst', 'schlägt'],
    graben: ['gräbst', 'gräbt'], laden: ['lädst', 'lädt'], waschen: ['wäschst', 'wäscht'],
    wachsen: ['wächst', 'wächst'], fallen: ['fällst', 'fällt'], halten: ['hältst', 'hält'],
    lassen: ['lässt', 'lässt'], raten: ['rätst', 'rät'], braten: ['brätst', 'brät'],
    schlafen: ['schläfst', 'schläft'], laufen: ['läufst', 'läuft'], saufen: ['säufst', 'säuft'],
    fangen: ['fängst', 'fängt'], stoßen: ['stößt', 'stößt'], blasen: ['bläst', 'bläst'],
    backen: ['bäckst', 'bäckt'], gebären: ['gebierst', 'gebiert'],
    geben: ['gibst', 'gibt', 'gib'], nehmen: ['nimmst', 'nimmt', 'nimm'], helfen: ['hilfst', 'hilft', 'hilf'],
    sprechen: ['sprichst', 'spricht', 'sprich'], treffen: ['triffst', 'trifft', 'triff'],
    essen: ['isst', 'isst', 'iss'], vergessen: ['vergisst', 'vergisst', 'vergiss'],
    fressen: ['frisst', 'frisst', 'friss'], messen: ['misst', 'misst', 'miss'],
    werfen: ['wirfst', 'wirft', 'wirf'], sterben: ['stirbst', 'stirbt', 'stirb'],
    brechen: ['brichst', 'bricht', 'brich'], treten: ['trittst', 'tritt', 'tritt'],
    gelten: ['giltst', 'gilt', 'gilt'], werben: ['wirbst', 'wirbt', 'wirb'],
    verderben: ['verdirbst', 'verdirbt', 'verdirb'], stechen: ['stichst', 'sticht', 'stich'],
    erschrecken: ['erschrickst', 'erschrickt', 'erschrick'], schmelzen: ['schmilzt', 'schmilzt', 'schmilz'],
    bergen: ['birgst', 'birgt', 'birg'], fechten: ['fichtst', 'ficht', 'ficht'],
    flechten: ['flichtst', 'flicht', 'flicht'], quellen: ['quillst', 'quillt', 'quill'],
    schwellen: ['schwillst', 'schwillt', 'schwill'], erlöschen: ['erlischst', 'erlischt', 'erlisch'],
    sehen: ['siehst', 'sieht', 'sieh'], lesen: ['liest', 'liest', 'lies'],
    empfehlen: ['empfiehlst', 'empfiehlt', 'empfiehl'], befehlen: ['befiehlst', 'befiehlt', 'befiehl'],
    stehlen: ['stiehlst', 'stiehlt', 'stiehl'], geschehen: ['geschiehst', 'geschieht', 'geschieh'],
  };
  // Повністю нерегулярні в Präsens
  const IRREG = {
    sein: ['bin', 'bist', 'ist', 'sind', 'seid', 'sind'],
    haben: ['habe', 'hast', 'hat', 'haben', 'habt', 'haben'],
    werden: ['werde', 'wirst', 'wird', 'werden', 'werdet', 'werden'],
    wissen: ['weiß', 'weißt', 'weiß', 'wissen', 'wisst', 'wissen'],
    tun: ['tue', 'tust', 'tut', 'tun', 'tut', 'tun'],
    können: ['kann', 'kannst', 'kann', 'können', 'könnt', 'können'],
    müssen: ['muss', 'musst', 'muss', 'müssen', 'müsst', 'müssen'],
    dürfen: ['darf', 'darfst', 'darf', 'dürfen', 'dürft', 'dürfen'],
    wollen: ['will', 'willst', 'will', 'wollen', 'wollt', 'wollen'],
    sollen: ['soll', 'sollst', 'soll', 'sollen', 'sollt', 'sollen'],
    mögen: ['mag', 'magst', 'mag', 'mögen', 'mögt', 'mögen'],
    möchten: ['möchte', 'möchtest', 'möchte', 'möchten', 'möchtet', 'möchten'],
  };
  const IRREG_IMP = {
    sein: ['sei', 'seid', 'seien Sie'], haben: ['hab(e)', 'habt', 'haben Sie'],
    werden: ['werde', 'werdet', 'werden Sie'], wissen: ['wisse', 'wisst', 'wissen Sie'],
    tun: ['tu(e)', 'tut', 'tun Sie'],
  };
  const INSEP = ['miss', 'emp', 'ent', 'ver', 'zer', 'be', 'ge', 'er', 'über', 'unter', 'um', 'durch', 'wider', 'hinter', 'voll'];

  function findBase(table, inf) {
    if (table[inf]) return { base: inf, pre: '' };
    // зняти невідокремлювані префікси (ver+lassen, be+halten, über+sehen ...)
    for (const p of INSEP) {
      if (inf.startsWith(p) && inf.length > p.length + 2) {
        const rest = inf.slice(p.length);
        const r = findBase(table, rest);
        if (r) return { base: r.base, pre: p + r.pre };
      }
    }
    return null;
  }

  function parseVerb(word) {
    const raw = String(word.w || '').trim();
    const reflexive = /(^|\s|\()sich(\)|\s)/.test(raw) ? (/\(sich\)/.test(raw) ? 'optional' : 'yes') : '';
    let inf = raw.split(',')[0].replace(/\(sich\)\s*/g, '').replace(/^sich\s+/, '');
    inf = stripParensChars(inf).trim();
    if (!inf || /\s/.test(inf) || !/^[a-zäöüß]+n$/.test(inf)) return null; // багатослівні — не генеруємо

    const prtRaw = String(word.prt || '').replace(/\(sich\)|\bsich\b/g, ' ');
    const prtFirst = String(prtRaw.split('/')[0] || '').trim().split(/\s+/).filter(Boolean);
    let sepPrefix = '';
    if (prtFirst.length === 2 && inf.startsWith(prtFirst[1])) sepPrefix = prtFirst[1];
    const prt3 = prtFirst[0] || '';

    const prfRaw = String(word.prf || '').replace(/\(sich\)|\bsich\b/g, ' ').trim();
    const prfParts = prfRaw.split(/\s+/).filter(Boolean);
    let aux = 'haben', auxAlt = '';
    if (prfParts.length) {
      const a = prfParts[0];
      if (a.startsWith('ist')) aux = 'sein';
      if (a.includes('/')) auxAlt = aux === 'sein' ? 'haben' : 'sein';
    }
    const partizip = prfParts.length > 1 ? prfParts.slice(1).join(' ').split('/')[0].trim() : '';

    return { inf, base: sepPrefix ? inf.slice(sepPrefix.length) : inf, sep: sepPrefix, reflexive, prt3, aux, auxAlt, partizip };
  }

  function needsE(stem) {
    return /[dt]$/.test(stem) || /[^aeiouäöülrhm][mn]$/.test(stem) && !/(mm|nn)$/.test(stem);
  }

  function praesensForms(base) {
    if (IRREG[base]) return IRREG[base].slice();
    const ir = findBase(IRREG, base);
    if (ir) return IRREG[ir.base].map(f => ir.pre + f.replace(/^/, ''));
    let stem, ich, wir;
    if (/[ae]ln$/.test(base) && /eln$/.test(base)) { // lächeln
      stem = base.slice(0, -1); ich = base.slice(0, -3) + 'le'; wir = base;
    } else if (/ern$/.test(base)) { // wandern
      stem = base.slice(0, -1); ich = stem + 'e'; wir = base;
    } else if (/en$/.test(base)) {
      stem = base.slice(0, -2); ich = stem + 'e'; wir = base;
    } else { // tun, sein ... (вже оброблено)
      stem = base.slice(0, -1); ich = stem + 'e'; wir = base;
    }
    const e = needsE(stem) ? 'e' : '';
    const sib = /(s|ß|x|z)$/.test(stem);
    let du = stem + e + (sib ? 't' : 'st');
    let er = stem + e + 't';
    const ihr = stem + e + 't';
    const st = findBase(STRONG, base);
    if (st) {
      const f = STRONG[st.base];
      du = st.pre + f[0]; er = st.pre + f[1];
    }
    return [ich, du, er, wir, ihr, wir];
  }

  function imperativForms(v) {
    const base = v.base;
    if (IRREG_IMP[base]) return IRREG_IMP[base].slice();
    if (IRREG[base]) return null; // модальні дієслова не мають наказового способу
    let du;
    const st = findBase(STRONG, base);
    if (st && STRONG[st.base][2]) du = st.pre + STRONG[st.base][2];
    else {
      const p = praesensForms(base);
      if (/eln$/.test(base)) du = base.slice(0, -3) + 'le';
      else if (/ern$/.test(base)) du = base.slice(0, -1) + 'e';
      else {
        const stem = base.replace(/e?n$/, '');
        du = needsE(stem) ? stem + 'e' : stem + '(e)';
      }
      void p;
    }
    const ihr = praesensForms(base)[4];
    return [du, ihr, base + ' Sie'];
  }

  function praeteritumForms(f) {
    if (!f) return null;
    if (/e$/.test(f)) return [f, f + 'st', f, f + 'n', f + 't', f + 'n'];
    const dt = /[dt]$/.test(f), sib = /(s|ß|z|x)$/.test(f);
    return [f, f + (dt || sib ? 'est' : 'st'), f, f + 'en', f + (dt ? 'et' : 't'), f + 'en'];
  }

  // Збирає речення: дієслово + рефлексивний займенник + відокремлюваний префікс
  function joinV(i, verb, v, tail) {
    const parts = [verb];
    if (v.reflexive) parts.push(v.reflexive === 'optional' ? '(' + REFL[i] + ')' : REFL[i]);
    if (tail) parts.push(tail);
    return parts.join(' ');
  }

  function conjugate(word) {
    const v = parseVerb(word);
    if (!v) return null;
    const res = { info: v, tenses: [] };

    const pr = praesensForms(v.base);
    res.tenses.push({
      name: 'Präsens',
      rows: PERSONS.map((p, i) => [p, joinV(i, pr[i], v, v.sep)]),
    });

    const pt = praeteritumForms(v.prt3);
    if (pt) res.tenses.push({
      name: 'Präteritum',
      rows: PERSONS.map((p, i) => [p, joinV(i, pt[i], v, v.sep)]),
    });

    if (v.partizip) {
      const auxP = v.aux === 'sein' ? IRREG.sein : IRREG.haben;
      const auxPq = v.aux === 'sein' ? ['war', 'warst', 'war', 'waren', 'wart', 'waren'] : ['hatte', 'hattest', 'hatte', 'hatten', 'hattet', 'hatten'];
      const auxAlt = v.auxAlt || ''; // the UI shows "also with …" (i18n forms.auxAlt)
      res.tenses.push({ name: 'Perfekt', auxAlt, rows: PERSONS.map((p, i) => [p, joinV(i, auxP[i], v, v.partizip)]) });
      res.tenses.push({ name: 'Plusquamperfekt', auxAlt, rows: PERSONS.map((p, i) => [p, joinV(i, auxPq[i], v, v.partizip)]) });
    }

    const fut = IRREG.werden;
    res.tenses.push({ name: 'Futur I', rows: PERSONS.map((p, i) => [p, joinV(i, fut[i], v, v.inf)]) });

    const imp = imperativForms(v);
    if (!imp) { res.partizip1 = v.inf + 'd'; return res; }
    const tailImp = (idx, refl) => {
      const t = [];
      if (v.reflexive) t.push(v.reflexive === 'optional' ? '(' + refl + ')' : refl);
      if (v.sep) t.push(v.sep);
      return t.length ? ' ' + t.join(' ') : '';
    };
    res.tenses.push({
      name: 'Imperativ',
      rows: [
        ['du', imp[0] + tailImp(0, 'dich') + '!'],
        ['ihr', imp[1] + tailImp(1, 'euch') + '!'],
        ['Sie', imp[2] + tailImp(2, 'sich') + '!'],
      ],
    });

    res.partizip1 = v.inf + 'd';
    return res;
  }

  /* ---------- іменники ---------- */
  const WEAK_SUFFIX = /(e|ent|ant|ist|oge|at|et|it|af|aph|ot|nom|soph|ad|urg)$/;
  const WEAK_WORDS = ['Mensch', 'Herr', 'Held', 'Bär', 'Fürst', 'Graf', 'Prinz', 'Narr', 'Christ', 'Ochse', 'Bauer', 'Nachbar', 'Kunde', 'Experte', 'Zeuge', 'Fotograf', 'Automat', 'Kamerad'];
  const NOT_WEAK = { Staat: 1, See: 1, Typ: 1, Strahl: 1, Schmerz: 1, Muskel: 1, Vetter: 1, Stachel: 1 };
  const NS_WORDS = { Name: 1, Gedanke: 1, Glaube: 1, Buchstabe: 1, Wille: 1, Friede: 1, Funke: 1, Same: 1, Haufe: 1 };

  function parsePlural(sg, p) {
    let s = String(p || '').trim();
    if (!s || s === '-' || s === '–') return { pl: '', rare: false };
    let rare = false;
    if (/^\(.*\)$/.test(s)) { rare = true; s = s.slice(1, -1); }
    s = s.split(/\s*\/\s*|,\s*/)[0].trim();
    if (s.startsWith('-')) s = sg + s.slice(1);
    s = stripParensChars(s);
    return { pl: s, rare };
  }

  function genitiveSg(sg) {
    if (/(nis)$/.test(sg)) return sg + 'ses';
    if (/(us|ismus|os)$/.test(sg) && sg.length > 4) return sg; // des Rhythmus, des Kosmos
    if (/(s|ß|x|z|tz|sch)$/.test(sg)) return sg + 'es';
    const syll = (sg.toLowerCase().match(/[aeiouäöüy]+/g) || []).length;
    if (/[aeiouäöüy]$/.test(sg) || syll > 1) return sg + 's';
    return sg + '(e)s';
  }

  function declineNoun(word) {
    const art = word.a;
    if (!art) return null;
    const head = String(word.w || '').split(',')[0].trim();
    if (!/^[A-ZÄÖÜ][A-Za-zÄÖÜäöüß-]*$/.test(head)) {
      // прикметникові іменники: Beamte(r), Angeklagte(r)
      const m = head.match(/^([A-ZÄÖÜ][a-zäöüß]+e)\(r\)$/);
      if (!m) return null;
      return declineAdjNoun(m[1], art);
    }
    const sg = head;
    const { pl, rare } = parsePlural(sg, word.p);
    // прикметникові іменники: der/die Deutsche, Pl. Deutsche(n)
    if (/^[A-ZÄÖÜ][a-zäöüß]+e\(n\)$/.test(String(word.p || '').trim()) && art !== 'das') return declineAdjNoun(sg, art);

    let n = sg, a = sg, d = sg, g = sg;
    let type = 'strong';
    if (art === 'der') {
      const isWeak = WEAK_WORDS.includes(sg) || (!NOT_WEAK[sg] && pl && (pl === sg + 'n' || pl === sg + 'en') && WEAK_SUFFIX.test(sg));
      const ns = Object.keys(NS_WORDS).find(k => sg === k || sg.endsWith(k.toLowerCase()));
      if (ns) { a = d = sg + 'n'; g = sg + 'ns'; type = 'n-ns'; }
      else if (isWeak) {
        const add = sg === 'Herr' ? 'n' : (/e$/.test(sg) || /(er|ar)$/.test(sg) && sg !== 'Bär' ? 'n' : 'en');
        a = d = g = sg + add; type = 'weak';
      } else g = genitiveSg(sg);
    } else if (art === 'das') {
      if (sg === 'Herz') { d = 'Herzen'; g = 'Herzens'; }
      else g = genitiveSg(sg);
    }
    const sgArt = { der: ['der', 'den', 'dem', 'des'], die: ['die', 'die', 'der', 'der'], das: ['das', 'das', 'dem', 'des'] }[art];
    const plRows = pl ? [
      'die ' + pl, 'die ' + pl,
      'den ' + (/[ns]$/.test(pl) || /[aiouy]$/.test(pl) ? pl : pl + 'n'),
      'der ' + pl,
    ] : null;
    return {
      type, rare,
      rows: CASES.map((c, i) => [c, sgArt[i] + ' ' + [n, a, d, g][i], plRows ? plRows[i] : '—']),
    };
  }

  function declineAdjNoun(sg, art) {
    const base = sg.replace(/e$/, '');
    const art2 = art === 'die' ? 'die' : 'der';
    const sgArt = art2 === 'der' ? ['der', 'den', 'dem', 'des'] : ['die', 'die', 'der', 'der'];
    const sgEnd = art2 === 'der' ? ['e', 'en', 'en', 'en'] : ['e', 'e', 'en', 'en'];
    const plArt = ['die', 'die', 'den', 'der'];
    return {
      type: 'adj', rare: false,
      rows: CASES.map((c, i) => [c, sgArt[i] + ' ' + base + sgEnd[i], plArt[i] + ' ' + base + 'en']),
    };
  }

  /* ---------- прикметники ---------- */
  function adjStem(a) {
    if (a === 'hoch') return 'hoh';
    if (/[^e]el$/.test(a)) return a.slice(0, -2) + 'l';     // dunkel → dunkl
    if (/(eu|au)er$/.test(a)) return a.slice(0, -2) + 'r';   // teuer → teur
    if (/e$/.test(a)) return a.slice(0, -1);                  // leise → leis
    return a;
  }

  function comparison(word) {
    const a = String(word.w || '').trim();
    const given = String(word.stg || '').trim();
    if (given) {
      const m = given.split(/\s*[–-]\s*/);
      return { pos: a, comp: m[0] || '', sup: m[1] || '', generated: false };
    }
    if (!/^[a-zäöüß]+$/.test(a)) return null;
    let comp;
    if (/e$/.test(a)) comp = a + 'r';
    else comp = adjStem(a) + 'er';
    let sup;
    if (/(isch|end)$/.test(a)) sup = a + 'sten';
    else if (/(d|t|s|ß|x|z|sch)$/.test(a) || /[aeiouäöü]$/.test(a) && a.length <= 4) sup = a + 'esten';
    else sup = a.replace(/e$/, '') + (/e$/.test(a) ? 'esten' : 'sten');
    return { pos: a, comp, sup: 'am ' + sup, generated: true };
  }

  function declineAdj(word) {
    const a = String(word.w || '').trim();
    if (!/^[a-zäöüß]+$/.test(a)) return null;
    const s = adjStem(a);
    const head = ['', 'Maskulin', 'Feminin', 'Neutrum', 'Plural'];
    const mk = (arts, ends) => CASES.map((c, i) => [c].concat(arts[i].map((ar, j) => (ar ? ar + ' ' : '') + s + ends[i][j])));
    return {
      head,
      tables: [
        { key: 'weak', name: 'schwach', rows: mk(
          [['der', 'die', 'das', 'die'], ['den', 'die', 'das', 'die'], ['dem', 'der', 'dem', 'den'], ['des', 'der', 'des', 'der']],
          [['e', 'e', 'e', 'en'], ['en', 'e', 'e', 'en'], ['en', 'en', 'en', 'en'], ['en', 'en', 'en', 'en']]) },
        { key: 'mixed', name: 'gemischt', rows: mk(
          [['ein', 'eine', 'ein', 'keine'], ['einen', 'eine', 'ein', 'keine'], ['einem', 'einer', 'einem', 'keinen'], ['eines', 'einer', 'eines', 'keiner']],
          [['er', 'e', 'es', 'en'], ['en', 'e', 'es', 'en'], ['en', 'en', 'en', 'en'], ['en', 'en', 'en', 'en']]) },
        { key: 'strong', name: 'stark', rows: mk(
          [['', '', '', ''], ['', '', '', ''], ['', '', '', ''], ['', '', '', '']],
          [['er', 'e', 'es', 'e'], ['en', 'e', 'es', 'e'], ['em', 'er', 'em', 'en'], ['en', 'er', 'en', 'er']]) },
      ],
    };
  }

  global.Forms = { conjugate, declineNoun, declineAdj, comparison, parsePlural, lookupWord, PERSONS };
})(window);
